import traverseModule, { type NodePath } from '@babel/traverse';
import * as t from '@babel/types';
import { parse as recastParse, print as recastPrint } from 'recast';
import { mutateStructure, structuralKinds, type StructuralChange } from './structure.js';
import { mutateProp, setAttribute } from './props.js';
import { layoutStyles } from './layout.js';
import { readClassExpression, type BindingScope, type VariantOption } from './class-expression.js';
import { attributeNamed, mutateClass, mutateStyle, releaseTransition, staticClassValue } from './element-mutate.js';
import { createTsParser, printEditedResult } from './jsx-print.js';
import { DEFAULT_THEME, getNewClass, updateClassString } from './tailwind-class-plan.js';
import {
  assertTransitionResult,
  checkTransitionName,
  clearNullTransitionName,
  computeNodeHash,
  formattingWhitespace,
  mutationVariants,
  parseSourceRef,
  parseTSX,
  transitionNameOf,
  type ClassTarget,
  type ExternalSymbolResolver,
  type JsAnimationDetection,
  type MutationScope,
  type TailwindTheme,
} from '@srivarsank/core';

export { computeNodeHash, updateClassString };

type TraverseFn = typeof traverseModule.default;
const traverse = ((traverseModule as unknown as { default?: TraverseFn }).default ?? traverseModule) as unknown as TraverseFn;
export function findJSXElementAt(
  sourceCode: string,
  line: number,
  column: number,
  filePath?: string,
): t.JSXOpeningElement | null {
  const ast = parseTSX(sourceCode, { filePath });

  let targetNode: t.JSXOpeningElement | null = null;

  t.traverseFast(ast, item => {
    if (targetNode || !t.isJSXOpeningElement(item)) return;
    const loc = item.loc;
    if (loc && loc.start.line === line && loc.start.column === column - 1) {
      targetNode = item;
    }
  });

  return targetNode;
}

/** The JSX element whose `<` is at this 1-based position, or null when the column is not that bracket. */
export function jsxElementRange(
  sourceCode: string,
  line: number,
  column: number,
  filePath?: string,
): { name: string; start: number; end: number; startLine: number; startColumn: number; endLine: number; endColumn: number } | null {
  let ast: t.File;
  try {
    ast = parseTSX(sourceCode, { filePath });
  } catch {
    return null;
  }
  let found: { name: string; start: number; end: number; startLine: number; startColumn: number; endLine: number; endColumn: number } | null = null;
  t.traverseFast(ast, item => {
    if (found || !t.isJSXElement(item)) return;
    const opening = item.openingElement;
    const loc = opening?.loc;
    if (!loc || loc.start.line !== line || loc.start.column !== column - 1) return;
    if (typeof opening.start !== 'number') return;
    const id = opening.name;
    const name = id?.type === 'JSXIdentifier' ? String(id.name) : '';
    const end = typeof item.end === 'number' ? item.end : (typeof opening.end === 'number' ? opening.end : opening.start);
    const nodeLoc = item.loc;
    const endLine = nodeLoc?.end?.line ?? loc.end?.line ?? line;
    const endColumn = (nodeLoc?.end?.column ?? loc.end?.column ?? loc.start.column) + 1;
    found = {
      name,
      start: opening.start,
      end,
      startLine: loc.start.line,
      startColumn: loc.start.column + 1,
      endLine,
      endColumn,
    };
  });
  return found;
}

export interface JSXMutation extends MutationScope {
  line: number;
  column: number;
  hash?: string;
  change: StructuralChange & MutationScope & { property?: string; value?: any; scope?: string; layoutPosition?: string;
    /** Explicit edit target discriminating element vs cva base vs cva variant. */
    classTarget?: ClassTarget;
    /** Edit one cva variant option instead of the element's own classes. */
    variant?: VariantOption;
    /** Color token the user picked. It wins over an earlier token with the same value. */
    token?: string;
    tokens?: Record<string, string>; };
}

function jsxNodes(ast: t.File): t.JSXElement[] {
  const nodes: t.JSXElement[] = [];
  t.traverseFast(ast, item => { if (t.isJSXElement(item)) nodes.push(item); });
  return nodes;
}

function elementNeedsScope(node: t.JSXElement): boolean {
  return node.openingElement.attributes.some(attr =>
    t.isJSXSpreadAttribute(attr)
    || (t.isJSXAttribute(attr)
      && t.isJSXIdentifier(attr.name, { name: 'className' })
      && t.isJSXExpressionContainer(attr.value)
      && !t.isStringLiteral(attr.value.expression)
      && !t.isJSXEmptyExpression(attr.value.expression)));
}

interface JSXFileBatch {
  filePath?: string;
  source: string;
  operations: JSXMutation[];
  jsx?: boolean;
  resolveExternalSymbol?: ExternalSymbolResolver;
}

interface PrimaryFileState {
  isPrimary: true;
  batch: JSXFileBatch;
  ast: t.File;
  untouchedAst: t.File;
  nodes: t.JSXElement[];
  originalNodes: t.JSXElement[];
  scopes: Map<t.JSXElement, BindingScope>;
  located: Array<{ node: t.JSXElement; original: t.JSXElement }>;
  named: Map<t.JSXElement, string>;
  classTouchedNodes: Set<t.JSXElement>;
  dirty: boolean;
  resolve: (id: string) => t.JSXElement;
  externalCtx?: {
    resolveExternalSymbol?: ExternalSymbolResolver;
    loadExternalAst: (file: string, source: string) => { ast: t.File; onMutate?: () => void };
    filePath?: string;
  };
}

interface ExternalFileState {
  isPrimary: false;
  file: string;
  source: string;
  ast: t.File;
  untouchedAst: t.File;
  nodes: t.JSXElement[];
  originalNodes: t.JSXElement[];
  dirty: boolean;
}

type TransactionFileState = PrimaryFileState | ExternalFileState;

function mapJsxNodes(
  source: string,
  ast: t.File,
  nodes: t.JSXElement[],
  originalNodes: t.JSXElement[],
  printedCode: string,
  printedAst: t.File | null,
  parseOpts: { jsx?: boolean; filePath?: string },
  expectedStaticClasses?: Map<t.JSXElement, string>,
) {
  const survivingNodes = jsxNodes(ast);
  const checked = printedAst ?? parseTSX(printedCode, parseOpts);
  const checkedNodes: t.JSXElement[] = [];
  const locations: { line: number; column: number; hash: string }[] = [];
  t.traverseFast(checked, item => {
    if (!t.isJSXElement(item)) return;
    checkedNodes.push(item);
    locations.push({
      line: item.loc!.start.line,
      column: item.loc!.start.column + 1,
      hash: computeNodeHash(printedCode.slice(item.start!, item.end!)),
    });
  });
  if (locations.length !== survivingNodes.length) throw new Error('INVALID_OUTPUT: The printed JSX structure changed unexpectedly.');
  if (expectedStaticClasses) {
    for (const [node, expected] of expectedStaticClasses) {
      const idx = survivingNodes.indexOf(node);
      if (idx >= 0 && staticClassValue(attributeNamed(checkedNodes[idx], 'className')) !== expected) {
        throw new Error('INVALID_OUTPUT: The printed className did not match the requested value.');
      }
    }
  }
  return {
    removed: originalNodes.flatMap((node, index) => survivingNodes.includes(nodes[index]) ? [] : [{
      line: node.loc!.start.line, column: node.loc!.start.column + 1,
    }]),
    created: survivingNodes.flatMap((node, index) => nodes.includes(node) ? [] : [{ line: locations[index].line, column: locations[index].column }]),
    remaps: originalNodes.flatMap((node, index) => {
      const next = survivingNodes.indexOf(nodes[index]);
      if (next < 0) return [];
      return [{
        oldLine: node.loc!.start.line, oldColumn: node.loc!.start.column + 1,
        oldHash: computeNodeHash(source.slice(node.start!, node.end!)),
        newHash: locations[next].hash,
        newCoordinates: { line: locations[next].line, column: locations[next].column },
      }];
    }),
  };
}

function applyJSXOperation(
  state: PrimaryFileState,
  op: JSXMutation,
  node: t.JSXElement,
  theme: TailwindTheme,
  staticClassOnly: boolean,
): boolean {
  const scope = staticClassOnly ? undefined : state.scopes.get(node);
  const change = {
    ...clearNullTransitionName(op.change),
    breakpoint: op.breakpoint ?? op.change.breakpoint,
    pseudoState: op.pseudoState ?? op.change.pseudoState,
    authoringRepresentation: op.authoringRepresentation ?? op.change.authoringRepresentation,
  };
  const classTargetOrVariant = change.classTarget ?? change.variant;
  const hasCvaTarget = (change.classTarget && change.classTarget.kind !== 'element') || !!change.variant;
  if (hasCvaTarget) {
    const consumesTailwindClass =
      ((change.type === 'class' || change.type === 'multi-class') && change.authoringRepresentation !== 'inline')
      || ((change.type === 'style' || change.type === 'layout') && change.authoringRepresentation === 'tailwind');
    if (!consumesTailwindClass) {
      throw new Error(
        change.authoringRepresentation === 'inline' || change.type === 'style' || change.type === 'layout' || change.type === 'position'
          ? 'UNSUPPORTED_OPERATION: Inline styles cannot target a cva scope.'
          : `UNSUPPORTED_OPERATION: "${change.type}" edits cannot target a cva scope.`,
      );
    }
  }
  const variants = mutationVariants(change, [...theme.breakpoints.keys()]);
  if (variants.length && !['class', 'multi-class', 'style', 'layout'].includes(change.type)) {
    throw new Error('UNSUPPORTED_OPERATION: This style scope needs an authored stylesheet.');
  }
  if (variants.length && change.type === 'style' && change.authoringRepresentation !== 'tailwind') {
    throw new Error('UNSUPPORTED_OPERATION: Scoped styles require Tailwind authoring.');
  }
  let wroteStaticClass = false;
  switch (change.type) {
    case 'prop':
      mutateProp(state.ast, node, change.property, change.value, change.scope);
      if (change.property === 'className') wroteStaticClass = true;
      break;
    case 'attribute':
      setAttribute(state.ast, node, change.property, change.value);
      if (change.property === 'className') wroteStaticClass = true;
      break;
    case 'class':
      if (!change.property) throw new Error('INVALID_OPERATION: Class edits need a property.');
      if (change.authoringRepresentation === 'inline') mutateStyle(node, { [change.property]: change.value }, scope);
      else wroteStaticClass = mutateClass(node, change.property, change.value, change.breakpoint, change.pseudoState, theme, scope, classTargetOrVariant, change.tokens?.[change.property] || change.token, state.externalCtx) !== null;
      if (!hasCvaTarget && releaseTransition(node, change, theme)) wroteStaticClass = true;
      break;
    case 'style':
      if (change.authoringRepresentation === 'tailwind') {
        for (const [property, value] of Object.entries(change.value || {})) {
          if (mutateClass(node, property, value, change.breakpoint, change.pseudoState, theme, scope, classTargetOrVariant, change.tokens?.[property] || change.token, state.externalCtx) !== null) {
            wroteStaticClass = true;
          }
        }
      } else mutateStyle(node, change.value, scope);
      if (!hasCvaTarget && releaseTransition(node, change, theme)) wroteStaticClass = true;
      break;
    case 'layout': {
      const styles = layoutStyles(change.value, change.layoutPosition);
      if (variants.length || change.authoringRepresentation === 'tailwind') {
        if (change.authoringRepresentation !== 'tailwind') throw new Error('UNSUPPORTED_SCOPE: Scoped layout needs Tailwind authoring.');
        for (const [property, value] of Object.entries(styles)) {
          if (mutateClass(node, property, value, change.breakpoint, change.pseudoState, theme, scope, classTargetOrVariant, change.tokens?.[property] || change.token, state.externalCtx) !== null) {
            wroteStaticClass = true;
          }
        }
      } else mutateStyle(node, styles, scope);
      break;
    }
    case 'position':
      if (!change.value || change.value.position !== 'relative' || Object.keys(change.value).some(key => !['position', 'left', 'top'].includes(key))) {
        throw new Error('UNSUPPORTED_OPERATION: Only relative flow-preserving offsets are supported.');
      }
      mutateStyle(node, change.value, scope);
      break;
    case 'multi-class':
      if (!change.value || typeof change.value !== 'object' || Array.isArray(change.value)) throw new Error('INVALID_OPERATION: Expected class properties.');
      if (change.authoringRepresentation === 'inline') mutateStyle(node, change.value, scope);
      else {
        for (const [property, value] of Object.entries(change.value)) {
          if (mutateClass(node, property, value, change.breakpoint, change.pseudoState, theme, scope, classTargetOrVariant, change.tokens?.[property] || change.token, state.externalCtx) !== null) {
            wroteStaticClass = true;
          }
        }
      }
      if (!hasCvaTarget && releaseTransition(node, change, theme)) wroteStaticClass = true;
      break;
    case 'text':
      if (typeof change.value !== 'string') throw new Error('INVALID_OPERATION: Text must be a string.');
      mutateText(node, change.value);
      break;
    default:
      if (!structuralKinds.has(change.type)) throw new Error('UNSUPPORTED_OPERATION: This operation kind is not supported.');
      mutateStructure(state.ast, node, change, state.resolve, (insertedNode, styles) => {
        // Auto follows the project: Tailwind when it has a Tailwind theme, inline styles otherwise.
        const tailwind = change.authoringRepresentation === 'tailwind'
          || (!change.authoringRepresentation && theme.version !== null);
        if (!tailwind) return mutateStyle(insertedNode, styles);
        const classes = Object.entries(styles).map(([property, value]) => getNewClass(property, value, theme));
        mutateClass(insertedNode, 'className', classes.join(' '), undefined, undefined, theme);
      }, state.batch.source);
  }
  return wroteStaticClass;
}

/** Resolve all anchors before mutating, share ASTs across primary and external files, and print each file once. */
export function transformJSXTransaction(
  files: JSXFileBatch[],
  options: { theme?: TailwindTheme } = {},
) {
  return runJSXTransaction(files, options);
}

/** Resolve all locations from the original source. Public columns start at one. */
export function transformJSXBatch(source: string, operations: JSXMutation[], options: { theme?: TailwindTheme; jsx?: boolean; filePath?: string; resolveExternalSymbol?: ExternalSymbolResolver } = {}) {
  return runJSXBatch(source, operations, options);
}

function runJSXBatch(source: string, operations: JSXMutation[], options: { theme?: TailwindTheme; staticClassOnly?: boolean; jsx?: boolean; filePath?: string; resolveExternalSymbol?: ExternalSymbolResolver } = {}) {
  const tx = runJSXTransaction([{
    filePath: options.filePath,
    source,
    operations,
    jsx: options.jsx,
    resolveExternalSymbol: options.resolveExternalSymbol,
  }], { theme: options.theme, staticClassOnly: options.staticClassOnly });
  const primary = tx.files[0];
  return {
    code: primary.code,
    removed: primary.removed,
    created: primary.created,
    remaps: primary.remaps,
    ...(tx.externalEdits.length ? { externalEdits: tx.externalEdits } : {}),
  };
}

function runJSXTransaction(
  files: JSXFileBatch[],
  options: { theme?: TailwindTheme; staticClassOnly?: boolean } = {},
) {
  const theme = options.theme ?? DEFAULT_THEME;
  const staticClassOnly = !!options.staticClassOnly;
  const astByFile = new Map<string, TransactionFileState>();
  const primaryStates: PrimaryFileState[] = [];
  const sideEffects: Array<{ sourceFile?: string; targetFile: string }> = [];
  const sideEffectKeys = new Set<string>();

  const recordSideEffect = (sourceFile: string | undefined, targetFile: string) => {
    const key = `${sourceFile ?? ''}\0${targetFile}`;
    if (sideEffectKeys.has(key)) return;
    sideEffectKeys.add(key);
    sideEffects.push({ ...(sourceFile ? { sourceFile } : {}), targetFile });
  };

  // Phase 1: Parse every primary file and resolve all anchors against untouched sources before any mutation.
  for (const batch of files) {
    if (batch.operations.some(op => structuralKinds.has(op.change?.type)) && batch.operations.length !== 1) {
      throw new Error('UNSUPPORTED_OPERATION: A structural action must have its own transaction.');
    }
    const parseOpts = { jsx: batch.jsx, filePath: batch.filePath };
    const ast = recastParse(batch.source, { parser: createTsParser(parseOpts) }) as t.File;
    const nodes = jsxNodes(ast);
    // Recast expands leading tabs and normalizes line endings before parsing.
    // Resolve public coordinates and hashes against Babel's untouched input,
    // then pair the structure-identical trees by traversal order.
    const untouchedAst = parseTSX(batch.source, parseOpts);
    const originalNodes = jsxNodes(untouchedAst);
    if (nodes.length !== originalNodes.length) {
      throw new Error('INVALID_OUTPUT: Source JSX tree did not match recast AST.');
    }
    const resolve = (id: string): t.JSXElement => {
      const parsed = parseSourceRef(id, { allowHash: true, allowLocal: true, minCoord: 0 });
      if (!parsed) throw new Error('INVALID_TARGET: An exact source reference is required.');
      const line = parsed.line, column = parsed.column + (parsed.local ? 1 : 0);
      const index = originalNodes.findIndex(node => node.loc?.start.line === line && node.loc.start.column + 1 === column);
      if (index < 0) throw new Error('INVALID_TARGET: The referenced node does not exist.');
      if (parsed.hash && computeNodeHash(batch.source.slice(originalNodes[index].start!, originalNodes[index].end!)) !== parsed.hash) throw new Error('STALE_NODE: The referenced node changed.');
      return nodes[index];
    };
    const located = batch.operations.map(op => {
      const original = originalNodes.find(n => n.loc?.start.line === op.line && n.loc.start.column === op.column - 1);
      if (!original) throw new Error(`NODE_NOT_FOUND: No JSX element exists at ${op.line}:${op.column}.`);
      if (op.hash && op.hash !== 'nohash' && computeNodeHash(batch.source.slice(original.start!, original.end!)) !== op.hash) {
        throw new Error('STALE_NODE: Reference is stale. Read the file again.');
      }
      return { node: nodes[originalNodes.indexOf(original)], original };
    });
    const scopes = new Map<t.JSXElement, BindingScope>();
    if (!staticClassOnly && located.some(({ node }) => elementNeedsScope(node))) {
      traverse(ast, { JSXElement(p: NodePath<t.JSXElement>) { scopes.set(p.node, p.scope); } });
    }
    const named = new Map<t.JSXElement, string>();
    batch.operations.forEach((op, index) => {
      const name = transitionNameOf(op.change);
      if (name === null) return;
      checkTransitionName(name);
      const isCvaTarget = (op.change?.classTarget && op.change.classTarget.kind !== 'element') || !!op.change?.variant;
      if (isCvaTarget) return;
      named.delete(located[index].node);
      named.set(located[index].node, name);
    });
    const state: PrimaryFileState = {
      isPrimary: true,
      batch,
      ast,
      untouchedAst,
      nodes,
      originalNodes,
      scopes,
      located,
      named,
      classTouchedNodes: new Set(),
      dirty: false,
      resolve,
      externalCtx: batch.resolveExternalSymbol
        ? {
            filePath: batch.filePath,
            resolveExternalSymbol: batch.resolveExternalSymbol,
            loadExternalAst: (file, extSource) => {
              let entry = astByFile.get(file);
              if (!entry) {
                const extAst = recastParse(extSource, { parser: createTsParser({ filePath: file }) }) as t.File;
                const extUntouched = parseTSX(extSource, { filePath: file });
                const extNodes = jsxNodes(extAst);
                const extOriginalNodes = jsxNodes(extUntouched);
                if (extNodes.length !== extOriginalNodes.length) {
                  throw new Error('INVALID_OUTPUT: Source JSX tree did not match recast AST.');
                }
                entry = {
                  isPrimary: false,
                  file,
                  source: extSource,
                  ast: extAst,
                  untouchedAst: extUntouched,
                  nodes: extNodes,
                  originalNodes: extOriginalNodes,
                  dirty: false,
                };
                astByFile.set(file, entry);
              }
              return {
                ast: entry.ast,
                onMutate: () => {
                  entry!.dirty = true;
                  recordSideEffect(batch.filePath, file);
                },
              };
            },
          }
        : undefined,
    };
    if (batch.filePath) {
      if (astByFile.has(batch.filePath)) {
        throw new Error(`INVALID_OPERATION: Duplicate file entry for ${batch.filePath}.`);
      }
      astByFile.set(batch.filePath, state);
    }
    primaryStates.push(state);
  }

  // Phase 2: Execute all operations across the shared AST pool.
  for (const state of primaryStates) {
    state.batch.operations.forEach((op, index) => {
      const node = state.located[index].node;
      if (applyJSXOperation(state, op, node, theme, staticClassOnly)) {
        state.classTouchedNodes.add(node);
      }
    });
  }

  // Phase 3: Print every primary and touched external file once and map original coordinates to final bytes.
  const fileResults = primaryStates.map(state => {
    const expectedStaticClasses = new Map<t.JSXElement, string>();
    for (const node of state.classTouchedNodes) {
      const finalClass = staticClassValue(attributeNamed(node, 'className'));
      if (finalClass !== undefined) expectedStaticClasses.set(node, finalClass);
    }
    const parseOpts = { jsx: state.batch.jsx, filePath: state.batch.filePath };
    const printed = printEditedResult(state.batch.source, state.ast, { untouchedAst: state.untouchedAst, ...parseOpts });
    const code = printed.code;
    assertTransitionResult(code, state.named.values(),
      [...state.named].filter(([, name]) => name === '').map(([node]) => recastPrint(node.openingElement).code));
    const mapped = mapJsxNodes(state.batch.source, state.ast, state.nodes, state.originalNodes, code, printed.ast, parseOpts, expectedStaticClasses);
    return {
      filePath: state.batch.filePath,
      code,
      ...mapped,
    };
  });

  const externalEdits: Array<{
    file: string;
    code: string;
    remaps?: Array<{ oldLine: number; oldColumn: number; oldHash: string; newHash: string; newCoordinates: { line: number; column: number } }>;
  }> = [];
  for (const entry of astByFile.values()) {
    if (entry.isPrimary || !entry.dirty) continue;
    const extOpts = { filePath: entry.file };
    const extPrinted = printEditedResult(entry.source, entry.ast, { untouchedAst: entry.untouchedAst, ...extOpts });
    const extMapping = entry.originalNodes.length
      ? mapJsxNodes(entry.source, entry.ast, entry.nodes, entry.originalNodes, extPrinted.code, extPrinted.ast, extOpts)
      : { removed: [], created: [], remaps: [] };
    externalEdits.push({
      file: entry.file,
      code: extPrinted.code,
      ...(extMapping.remaps.length ? { remaps: extMapping.remaps } : {}),
    });
  }

  return { files: fileResults, externalEdits, sideEffects };
}

function mutateText(node: t.JSXElement, newText: string): void {
  const children: t.JSXElement['children'] = node.children;
  const candidates = children.filter(child =>
    (t.isJSXText(child) && child.value.trim() !== '') ||
    (t.isJSXExpressionContainer(child) && t.isStringLiteral(child.expression)));
  if (candidates.length !== 1) {
    throw new Error('UNSUPPORTED_OPERATION: Select one literal text segment. The element has no unique text target.');
  }
  const child = candidates[0];
  if (t.isJSXText(child)) {
    const index = children.indexOf(child);
    const [leadingWs, trailingWs] = formattingWhitespace(child.value, { before: index > 0, after: index < children.length - 1 });
    if (/[&<>{}\r\n]/.test(newText) || newText === '') {
      // A string expression preserves special characters and line breaks.
      const replacement = [
        ...(leadingWs ? [t.jsxText(leadingWs)] : []),
        t.jsxExpressionContainer(t.stringLiteral(newText)),
        ...(trailingWs ? [t.jsxText(trailingWs)] : []),
      ];
      children.splice(children.indexOf(child), 1, ...replacement);
    } else {
      child.value = leadingWs + newText + trailingWs;
    }
  } else if (t.isJSXExpressionContainer(child) && t.isStringLiteral(child.expression)) {
    child.expression.value = newText;
  }
}

export function updateClassName(
  sourceCode: string,
  line: number,
  column: number,
  property: string,
  value: any,
  breakpoint?: string,
  expectedHash?: string
): string {
  return runJSXBatch(sourceCode, [{
    line,
    column,
    hash: expectedHash,
    change: { type: 'class', property, value, breakpoint },
  }], { staticClassOnly: true }).code;
}

export function updateJSXText(
  sourceCode: string,
  line: number,
  column: number,
  newText: string,
  expectedHash?: string
): string {
  return transformJSXBatch(sourceCode, [{
    line,
    column,
    hash: expectedHash,
    change: { type: 'text', value: newText },
  }]).code;
}

export function updateJSXStyleProp(
  sourceCode: string,
  line: number,
  column: number,
  styles: Record<string, string>,
  expectedHash?: string
): string {
  return transformJSXBatch(sourceCode, [{
    line,
    column,
    hash: expectedHash,
    change: { type: 'style', value: styles, authoringRepresentation: 'inline' },
  }]).code;
}

const FRAMER_MOTION_PROPS = new Set([
  'initial', 'animate', 'exit', 'whileInView', 'whileHover',
  'whileTap', 'whileFocus', 'whileDrag', 'variants', 'layoutId',
]);

function jsxTagParts(name: t.JSXIdentifier | t.JSXMemberExpression | t.JSXNamespacedName): { root: string; full: string } {
  if (t.isJSXIdentifier(name)) return { root: name.name, full: name.name };
  if (t.isJSXNamespacedName(name)) return { root: name.namespace.name, full: `${name.namespace.name}:${name.name.name}` };
  const parts: string[] = [];
  let current: t.JSXMemberExpression | t.JSXIdentifier = name;
  while (t.isJSXMemberExpression(current)) {
    parts.unshift(current.property.name);
    current = current.object;
  }
  parts.unshift(current.name);
  return { root: current.name, full: parts.join('.') };
}

/** Inspect a JSX element's authored className and check whether it is driven by a JS animation library. */
export function inspectJSXAnimation(
  sourceCode: string,
  line: number,
  column: number,
  filePath?: string,
): { className: string | null; dynamicClassName: boolean; jsAnimation: JsAnimationDetection | null } {
  const ast = parseTSX(sourceCode, { filePath });

  let importsGsap = false;
  let targetPath: NodePath<t.JSXElement> | null = null;
  traverse(ast, {
    ImportDeclaration(p: NodePath<t.ImportDeclaration>) {
      const src = p.node.source?.value;
      if (typeof src === 'string' && (src === 'gsap' || src.startsWith('gsap/') || src === '@gsap/react')) {
        importsGsap = true;
      }
    },
    JSXElement(p: NodePath<t.JSXElement>) {
      const loc = p.node.openingElement?.loc;
      if (loc && loc.start.line === line && loc.start.column === column - 1) {
        targetPath = p;
      }
    },
  });

  const matched = targetPath as NodePath<t.JSXElement> | null;
  if (!matched) {
    throw new Error(`NODE_NOT_FOUND: No JSX element exists at ${line}:${column}.`);
  }

  const opening: t.JSXOpeningElement = matched.node.openingElement;
  const tag = jsxTagParts(opening.name);
  let jsAnimation: JsAnimationDetection | null = null;

  if (t.isJSXMemberExpression(opening.name) && (tag.root === 'motion' || tag.root === 'm' || tag.root === 'animated')) {
    jsAnimation = {
      library: tag.root === 'animated' ? 'motion-js' : 'framer-motion',
      reason: `Element <${tag.full}> is animated in JavaScript.`,
    };
  }

  const motionProps: string[] = [];
  let refName: string | null = null;
  let staticId: string | null = null;
  let classAttr: t.JSXAttribute | undefined;

  for (const attr of opening.attributes) {
    if (!t.isJSXAttribute(attr) || !t.isJSXIdentifier(attr.name)) continue;
    const attrName = attr.name.name;
    if (FRAMER_MOTION_PROPS.has(attrName)) motionProps.push(attrName);
    if (attrName === 'data-aos' && !jsAnimation) {
      jsAnimation = { library: 'motion-js', reason: 'Element is animated by AOS (data-aos).' };
    }
    if (attrName === 'data-gsap' && !jsAnimation) {
      jsAnimation = { library: 'gsap', reason: 'Element is marked for GSAP animation (data-gsap).' };
    }
    if (attrName === 'ref' && t.isJSXExpressionContainer(attr.value) && t.isIdentifier(attr.value.expression)) {
      refName = attr.value.expression.name;
    }
    if (attrName === 'id') {
      if (t.isStringLiteral(attr.value)) staticId = attr.value.value;
      else if (t.isJSXExpressionContainer(attr.value) && t.isStringLiteral(attr.value.expression)) staticId = attr.value.expression.value;
    }
    if (attrName === 'className') classAttr = attr;
  }

  if (!jsAnimation && motionProps.length) {
    jsAnimation = {
      library: 'framer-motion',
      reason: `Element uses Framer Motion animation props (${motionProps.join(', ')}).`,
    };
  }

  if (!jsAnimation && importsGsap) {
    const escapedId = staticId ? staticId.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') : '';
    const escapedRef = refName ? refName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') : '';
    const targetsId = !!escapedId && new RegExp(`['"]#${escapedId}['"]`).test(sourceCode);
    const targetsRef = !!escapedRef && new RegExp(`\\bgsap\\.(?:to|from|fromTo|set)\\s*\\(\\s*${escapedRef}(?:\\.current)?\\b`).test(sourceCode);
    if (targetsId || targetsRef) {
      jsAnimation = {
        library: 'gsap',
        reason: `Element is targeted by GSAP in this file (${targetsRef ? refName : `#${staticId}`}).`,
      };
    }
  }

  let className: string | null = '';
  let dynamicClassName = false;
  if (classAttr) {
    if (t.isStringLiteral(classAttr.value)) {
      className = classAttr.value.value;
    } else if (t.isJSXExpressionContainer(classAttr.value)) {
      const expr = classAttr.value.expression;
      if (t.isStringLiteral(expr)) {
        className = expr.value;
      } else if (t.isExpression(expr)) {
        try {
          const { pieces } = readClassExpression(expr, matched.scope, undefined, filePath);
          className = pieces
            .filter(piece => !piece.condition)
            .flatMap(piece => piece.tokens.filter(tok => !tok.partial).map(tok => tok.name))
            .join(' ');
        } catch {
          className = null;
          dynamicClassName = true;
        }
      }
    }
  }

  return { className, dynamicClassName, jsAnimation };
}
