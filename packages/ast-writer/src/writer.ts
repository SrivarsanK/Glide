import traverseModule, { type NodePath } from '@babel/traverse';
import _generate from '@babel/generator';
import * as t from '@babel/types';
import { parse as recastParse, print as recastPrint } from 'recast';
import { mutateStructure, structuralKinds, type StructuralChange } from './structure.js';
import { mutateProp, setAttribute } from './props.js';
import { layoutStyles } from './layout.js';
import { readClassExpression, type BindingScope, type ClassPiece, type VariantOption } from './class-expression.js';
import { printEditedResult, tsxParser } from './jsx-print.js';
import { DEFAULT_THEME, getNewClass, isImportantClass, planClassEdit, refuseCenterStroke, updateClassString, type ClassEditPlan } from './tailwind-class-plan.js';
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
  type JsAnimationDetection,
  type MutationScope,
  type TailwindTheme,
} from '@srivarsank/core';

export { computeNodeHash, updateClassString };

type TraverseFn = typeof traverseModule.default;
type GenerateFn = typeof _generate.default;
const traverse = ((traverseModule as unknown as { default?: TraverseFn }).default ?? traverseModule) as unknown as TraverseFn;
const generate = ((_generate as unknown as { default?: GenerateFn }).default ?? _generate) as unknown as GenerateFn;
export function findJSXElementAt(
  sourceCode: string,
  line: number,
  column: number
): t.JSXOpeningElement | null {
  const ast = parseTSX(sourceCode);

  let targetNode: t.JSXOpeningElement | null = null;

  traverse(ast, {
    JSXOpeningElement(path: NodePath<t.JSXOpeningElement>) {
      const loc = path.node.loc;
      if (loc && loc.start.line === line && loc.start.column === column - 1) {
        targetNode = path.node;
        path.stop();
      }
    },
  });

  return targetNode;
}

/** The JSX element whose `<` is at this 1-based position, or null when the column is not that bracket. */
export function jsxElementRange(
  sourceCode: string,
  line: number,
  column: number,
): { name: string; start: number; end: number; startLine: number; startColumn: number; endLine: number; endColumn: number } | null {
  let ast: t.File;
  try {
    ast = parseTSX(sourceCode);
  } catch {
    return null;
  }
  let found: { name: string; start: number; end: number; startLine: number; startColumn: number; endLine: number; endColumn: number } | null = null;
  traverse(ast, {
    JSXElement(path: NodePath<t.JSXElement>) {
      const opening = path.node.openingElement;
      const loc = opening?.loc;
      if (!loc || loc.start.line !== line || loc.start.column !== column - 1) return;
      if (typeof opening.start !== 'number') return;
      const id = opening.name;
      const name = id?.type === 'JSXIdentifier' ? String(id.name) : '';
      const end = typeof path.node.end === 'number' ? path.node.end : (typeof opening.end === 'number' ? opening.end : opening.start);
      const nodeLoc = path.node.loc;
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
      path.stop();
    },
  });
  return found;
}

/** Whether a spread is the rest of an object that already took `name` out, as in `({ className, ...props })`. */
export function restWithout(spread: t.JSXSpreadAttribute, name: string, scope?: BindingScope): boolean {
  if (!t.isIdentifier(spread.argument)) return false;
  const rest = spread.argument.name;
  const binding = scope?.getBinding(rest);
  let pattern = binding?.constant ? binding.path?.node : null;
  if (t.isVariableDeclarator(pattern)) pattern = pattern.id;
  if (t.isAssignmentPattern(pattern)) pattern = pattern.left;
  if (!t.isObjectPattern(pattern)) return false;
  return pattern.properties.some(p => t.isRestElement(p) && t.isIdentifier(p.argument, { name: rest }))
    && pattern.properties.some(p => t.isObjectProperty(p) && !p.computed
      && (t.isIdentifier(p.key, { name }) || t.isStringLiteral(p.key, { value: name })));
}

function getStaticAttribute(opening: t.JSXOpeningElement, name: string, scope?: BindingScope): t.JSXAttribute | undefined {
  const attributes = opening.attributes.filter((attr): attr is t.JSXAttribute =>
    t.isJSXAttribute(attr) && t.isJSXIdentifier(attr.name, { name }));
  const attr = attributes[0];
  // A spread after the attribute overrides it; a written attribute goes last, after every spread.
  const position = attr ? opening.attributes.indexOf(attr) : -1;
  if (opening.attributes.some((spread, index) => t.isJSXSpreadAttribute(spread) && index > position
    && !restWithout(spread, name, scope))) {
    throw new Error(`UNSUPPORTED_OPERATION: ${name} may come from a spread attribute.`);
  }
  if (attributes.length > 1) {
    throw new Error(`UNSUPPORTED_OPERATION: ${name} has duplicate attributes.`);
  }
  return attr;
}

function classLiteral(attr?: t.JSXAttribute): t.StringLiteral | undefined {
  if (!attr) return undefined;
  if (t.isStringLiteral(attr.value)) return attr.value;
  if (t.isJSXExpressionContainer(attr.value) && t.isStringLiteral(attr.value.expression)) {
    return attr.value.expression;
  }
  throw new Error('UNSUPPORTED_OPERATION: className must be a static string literal.');
}

/**
 * Edit the classes of a cn/clsx/template/cva className. Only classes that always
 * apply are changed; an edit a condition or variant would override is refused.
 */
function mutateClassExpression(expression: t.Expression, property: string, value: any, breakpoint: string | undefined,
  pseudoState: string | undefined, theme: TailwindTheme, scope: BindingScope, variant?: VariantOption, preferred?: string): void {
  if (property === 'className') throw new Error('UNSUPPORTED_OPERATION: Replacing every class needs a static className string.');
  const { pieces, prepend } = readClassExpression(expression, scope);
  if (variant) return mutateVariant(pieces, property, value, breakpoint, pseudoState, theme, variant, preferred);
  const always = pieces.filter(piece => !piece.condition);
  const plan: ClassEditPlan | null = planClassEdit(always.flatMap(piece => piece.tokens.filter(token => !token.partial).map(token => token.name)),
    property, value, breakpoint, pseudoState, theme, preferred);
  if (!plan) return;
  const label = property.replace(/[A-Z]/g, letter => ' ' + letter.toLowerCase());
  for (const piece of pieces) {
    for (const token of piece.tokens) {
      if (token.prefix !== undefined && plan.overlapsPartial(token.prefix)) {
        throw new Error(`UNSUPPORTED_OPERATION: The ${label} depends on a class built at runtime (\`${token.prefix}…\`).`);
      }
      if (piece.condition && !token.partial && plan.overlaps(token.name)) {
        throw new Error(`UNSUPPORTED_OPERATION: The ${label} is also set ${piece.condition}. Edit that case in source.`);
      }
    }
  }
  const modifies = (piece: ClassPiece, name: string) =>
    plan.replaces(name) || (!piece.shared && (plan.subsumes(name) || plan.decompose(name) !== null));
  const holders = always.filter(piece => piece.tokens.some(token => !token.partial && modifies(piece, token.name)));
  const locked = holders.find(piece => piece.lockedBy);
  if (locked) {
    throw new Error(`UNSUPPORTED_OPERATION: The ${label} comes from \`${locked.lockedBy}\`, which other code also uses. Edit it in source.`);
  }
  const target = holders.at(0)
    ?? always.find(piece => piece.canAdd && !piece.shared)
    ?? (prepend ? undefined : always.find(piece => piece.canAdd && !piece.lockedBy));
  // A removal (empty value) adds nothing, so it needs no class string to add to, but only when the classes could be read.
  if (!target && !prepend && (plan.added || !pieces.length)) {
    const lockedBy = always.find(piece => piece.lockedBy)?.lockedBy;
    throw new Error(t.isIdentifier(expression, { name: 'className' })
      ? 'UNSUPPORTED_OPERATION: The classes are passed in through `className`. Edit them where the component is used.'
      : lockedBy
        ? `UNSUPPORTED_OPERATION: The classes come from \`${lockedBy}\`, which other code also uses. Edit it in source.`
        : pieces.length
          ? 'UNSUPPORTED_OPERATION: Every class here depends on a condition, so there is no class string to add to.'
          : `UNSUPPORTED_OPERATION: The classes come from \`${generate(expression).code}\`, which Glide cannot edit.`);
  }
  // A prepended class comes before every other class, so one that sets part of the property would override it.
  const later = !!plan.added && !target && always.flatMap(piece => piece.tokens)
    .find(token => !token.partial && plan.overlaps(token.name) && !plan.replaces(token.name));
  if (later) throw new Error(`UNSUPPORTED_OPERATION: The ${label} is also set by \`${later.name}\`, which would override the new class.`);
  for (const piece of always) {
    const add = piece === target && plan.added ? plan.added : undefined;
    if (piece.shared) piece.rewrite(c => !plan.replaces(c), add);
    else piece.rewrite(c => !plan.replaces(c) && !plan.subsumes(c), add, c => plan.decompose(c));
  }
  if (!target && plan.added) prepend!(plan.added);
}

/**
 * Edit the class strings of one cva variant option, such as `size: "lg"`. Every
 * element using that option changes. Refused when a class outside the option
 * may win: one under a condition, in another variant group, or on the element itself.
 */
function mutateVariant(pieces: ClassPiece[], property: string, value: any, breakpoint: string | undefined,
  pseudoState: string | undefined, theme: TailwindTheme, variant: VariantOption, preferred?: string): void {
  const own = pieces.filter(piece => piece.variant?.group === variant.group && piece.variant.option === variant.option);
  if (!own.length) throw new Error(`UNSUPPORTED_OPERATION: The \`${variant.group}\` variant has no "${variant.option}" class string.`);
  const plan = planClassEdit(own.flatMap(piece => piece.tokens.filter(token => !token.partial).map(token => token.name)),
    property, value, breakpoint, pseudoState, theme, preferred);
  if (!plan) return;
  const label = property.replace(/[A-Z]/g, letter => ' ' + letter.toLowerCase());
  for (const piece of pieces) {
    const isOwn = own.includes(piece);
    if (!isOwn && piece.variant?.group === variant.group) continue;
    for (const token of piece.tokens) {
      if (token.prefix !== undefined && plan.overlapsPartial(token.prefix)) {
        throw new Error(`UNSUPPORTED_OPERATION: The ${label} depends on a class built at runtime (\`${token.prefix}…\`).`);
      }
      // The variant follows the cva base, so only other variants, conditions, important base rules, and the element's own classes can win.
      if (!isOwn && !token.partial && (piece.condition || !piece.shared || isImportantClass(token.name)) && plan.overlaps(token.name)) {
        throw new Error(`UNSUPPORTED_OPERATION: The ${label} is also set ${piece.condition ?? `by \`${token.name}\` on this element`}. Edit that case in source.`);
      }
    }
  }
  const target = own.find(piece => piece.tokens.some(token => !token.partial
    && (plan.replaces(token.name) || plan.subsumes(token.name) || plan.decompose(token.name) !== null)))
    ?? own.find(piece => piece.canAdd);
  if (!target && plan.added) throw new Error(`UNSUPPORTED_OPERATION: The \`${variant.group}\` variant has no class string to add to.`);
  for (const piece of own) {
    piece.rewrite(c => !plan.replaces(c) && !plan.subsumes(c), piece === target && plan.added ? plan.added : undefined,
      c => plan.decompose(c));
  }
}

const JSX_CLASS_ENTITY_RE = /["\r\n]|&(?:#\d+|#x[0-9a-f]+|[a-z][a-z0-9]+);/i;

function needsClassExpression(text: string, attr?: t.JSXAttribute): boolean {
  if (JSX_CLASS_ENTITY_RE.test(text)) return true;
  const raw = attr && t.isStringLiteral(attr.value) ? attr.value.extra?.raw : undefined;
  return typeof raw === 'string' && raw.startsWith("'") && text.includes("'");
}

function staticClassValue(attr?: t.JSXAttribute): string | undefined {
  if (!attr) return undefined;
  if (t.isStringLiteral(attr.value)) return attr.value.value;
  if (t.isJSXExpressionContainer(attr.value) && t.isStringLiteral(attr.value.expression)) {
    return attr.value.expression.value;
  }
  return undefined;
}

/** With `scope`, className may be a cn/clsx/template/cva expression; without it, only a string. */
function mutateClass(node: t.JSXElement, property: string, value: any, breakpoint?: string, pseudoState?: string,
  theme: TailwindTheme = DEFAULT_THEME, scope?: BindingScope, variant?: VariantOption, preferred?: string): string | null {
  refuseCenterStroke(property, value);
  const showing = String(value).trim() === '';
  if (property !== 'className' && !showing && !getNewClass(property, value, theme)) {
    throw new Error(`UNSUPPORTED_OPERATION: No Tailwind authoring rule for ${property}.`);
  }
  const openingEl = node.openingElement;
  const classAttr = getStaticAttribute(openingEl, 'className', scope);
  const expression = t.isJSXExpressionContainer(classAttr?.value) ? classAttr.value.expression : null;
  if (scope && expression && !t.isStringLiteral(expression) && !t.isJSXEmptyExpression(expression)) {
    mutateClassExpression(expression, property, value, breakpoint, pseudoState, theme, scope, variant, preferred);
    return null;
  }
  if (variant) throw new Error('UNSUPPORTED_OPERATION: Variant edits need a cva className.');
  const literal = classLiteral(classAttr);
  const existingVal = literal?.value ?? '';

  const newVal = updateClassString(existingVal, property, value, breakpoint, pseudoState, theme, preferred);

  // Change only the node selected by its source location.
  if (classAttr && literal) {
    if (t.isStringLiteral(classAttr.value) && needsClassExpression(newVal, classAttr)) {
      classAttr.value = t.jsxExpressionContainer(t.stringLiteral(newVal));
    } else {
      literal.value = newVal;
    }
  } else {
    openingEl.attributes.push(
      t.jsxAttribute(
        t.jsxIdentifier('className'),
        needsClassExpression(newVal) ? t.jsxExpressionContainer(t.stringLiteral(newVal)) : t.stringLiteral(newVal),
      )
    );
  }
  return newVal;
}

export interface JSXMutation extends MutationScope {
  line: number;
  column: number;
  hash?: string;
  change: StructuralChange & MutationScope & { property?: string; value?: any; scope?: string; layoutPosition?: string;
    /** Edit one cva variant option instead of the element's own classes. */
    variant?: VariantOption;
    /** Color token the user picked. It wins over an earlier token with the same value. */
    token?: string;
    tokens?: Record<string, string>; };
}

function attributeNamed(node: t.JSXElement, name: string): t.JSXAttribute | undefined {
  return node.openingElement.attributes.find((attr): attr is t.JSXAttribute =>
    t.isJSXAttribute(attr) && t.isJSXIdentifier(attr.name, { name }));
}

/** Remove a static `viewTransitionName` property and leave every other style expression as it is. */
function dropTransitionName(node: t.JSXElement): void {
  const attr = attributeNamed(node, 'style');
  if (!attr || !t.isJSXExpressionContainer(attr.value) || !t.isObjectExpression(attr.value.expression)) return;
  const props = attr.value.expression.properties;
  const index = props.findIndex(prop => {
    if (!t.isObjectProperty(prop) || prop.computed) return false;
    const key = t.isIdentifier(prop.key) ? prop.key.name : t.isStringLiteral(prop.key) ? prop.key.value : '';
    return key === 'viewTransitionName';
  });
  if (index < 0) return;
  props.splice(index, 1);
  if (props.length === 0) node.openingElement.attributes.splice(node.openingElement.attributes.indexOf(attr), 1);
}

/** An empty shared name drops the class token and the inline property. Neither path may add the attribute it is clearing. */
function releaseTransition(node: t.JSXElement, change: { type: string; property?: string; value?: unknown; authoringRepresentation?: string }, theme: TailwindTheme): boolean {
  const values = change.value && typeof change.value === 'object' && !Array.isArray(change.value) ? change.value as Record<string, unknown> : null;
  const clearing = change.type === 'class' && change.property === 'viewTransitionName'
    ? change.value == null || change.value === ''
    : !!values && (change.type === 'style' || change.type === 'multi-class') && Object.prototype.hasOwnProperty.call(values, 'viewTransitionName') && (values.viewTransitionName == null || values.viewTransitionName === '');
  if (!clearing) return false;
  const wroteClass = change.authoringRepresentation === 'tailwind' || (change.type !== 'style' && change.authoringRepresentation !== 'inline');
  if (wroteClass) {
    dropTransitionName(node);
    return false;
  }
  const attr = attributeNamed(node, 'className');
  const literal = attr && (t.isStringLiteral(attr.value) ? attr.value
    : t.isJSXExpressionContainer(attr.value) && t.isStringLiteral(attr.value.expression) ? attr.value.expression : null);
  return !!literal?.value.includes('[view-transition-name:')
    && mutateClass(node, 'viewTransitionName', '', undefined, undefined, theme) !== null;
}

function jsxNodes(ast: t.File): t.JSXElement[] {
  const nodes: t.JSXElement[] = [];
  traverse(ast, { JSXElement(p: NodePath<t.JSXElement>) { nodes.push(p.node); } });
  return nodes;
}

/** Resolve all locations from the original source. Public columns start at one. */
export function transformJSXBatch(source: string, operations: JSXMutation[], options: { theme?: TailwindTheme } = {}) {
  return runJSXBatch(source, operations, options);
}

function runJSXBatch(source: string, operations: JSXMutation[], options: { theme?: TailwindTheme; staticClassOnly?: boolean } = {}) {
  const theme = options.theme ?? DEFAULT_THEME;
  const ast = recastParse(source, { parser: tsxParser }) as t.File;
  const nodes = jsxNodes(ast);
  // Scopes let class edits resolve `...props` and cva definitions.
  const scopes = new Map<t.JSXElement, BindingScope>();
  traverse(ast, { JSXElement(p: NodePath<t.JSXElement>) { scopes.set(p.node, p.scope); } });
  // Recast expands leading tabs and normalizes line endings before parsing.
  // Resolve public coordinates and hashes against Babel's untouched input,
  // then pair the structure-identical trees by traversal order.
  const untouchedAst = parseTSX(source);
  const originalNodes = jsxNodes(untouchedAst);
  if (nodes.length !== originalNodes.length) {
    throw new Error('INVALID_OUTPUT: Source JSX tree did not match recast AST.');
  }
  if (operations.some(op => structuralKinds.has(op.change?.type)) && operations.length !== 1) {
    throw new Error('UNSUPPORTED_OPERATION: A structural action must have its own transaction.');
  }
  const resolve = (id: string): t.JSXElement => {
    const parsed = parseSourceRef(id, { allowHash: true, allowLocal: true, minCoord: 0 });
    if (!parsed) throw new Error('INVALID_TARGET: An exact source reference is required.');
    const line = parsed.line, column = parsed.column + (parsed.local ? 1 : 0);
    const index = originalNodes.findIndex(node => node.loc?.start.line === line && node.loc.start.column + 1 === column);
    if (index < 0) throw new Error('INVALID_TARGET: The referenced node does not exist.');
    if (parsed.hash && computeNodeHash(source.slice(originalNodes[index].start!, originalNodes[index].end!)) !== parsed.hash) throw new Error('STALE_NODE: The referenced node changed.');
    return nodes[index];
  };
  const located = operations.map(op => {
    const original = originalNodes.find(n => n.loc?.start.line === op.line && n.loc.start.column === op.column - 1);
    if (!original) throw new Error(`NODE_NOT_FOUND: No JSX element exists at ${op.line}:${op.column}.`);
    if (op.hash && op.hash !== 'nohash' && computeNodeHash(source.slice(original.start!, original.end!)) !== op.hash) {
      throw new Error('STALE_NODE: Reference is stale. Read the file again.');
    }
    return { node: nodes[originalNodes.indexOf(original)], original };
  });
  // The last name each element is given; the batch is checked on what it leaves.
  const named = new Map<t.JSXElement, string>();
  operations.forEach((op, index) => {
    const name = transitionNameOf(op.change);
    if (name === null) return;
    checkTransitionName(name);
    named.delete(located[index].node);
    named.set(located[index].node, name);
  });
  const classTouchedNodes = new Set<t.JSXElement>();
  operations.forEach((op, index) => {
    const scope = options.staticClassOnly ? undefined : scopes.get(located[index].node);
    const change = { ...clearNullTransitionName(op.change), breakpoint: op.breakpoint ?? op.change.breakpoint,
      pseudoState: op.pseudoState ?? op.change.pseudoState,
      authoringRepresentation: op.authoringRepresentation ?? op.change.authoringRepresentation };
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
        mutateProp(ast, located[index].node, change.property, change.value, change.scope);
        if (change.property === 'className') wroteStaticClass = true;
        break;
      case 'attribute':
        setAttribute(ast, located[index].node, change.property, change.value);
        if (change.property === 'className') wroteStaticClass = true;
        break;
      case 'class':
        if (!change.property) throw new Error('INVALID_OPERATION: Class edits need a property.');
        if (change.authoringRepresentation === 'inline') mutateStyle(located[index].node, { [change.property]: change.value }, scope);
        else wroteStaticClass = mutateClass(located[index].node, change.property, change.value, change.breakpoint, change.pseudoState, theme, scope, change.variant, change.tokens?.[change.property] || change.token) !== null;
        if (releaseTransition(located[index].node, change, theme)) wroteStaticClass = true;
        break;
      case 'style':
        if (change.authoringRepresentation === 'tailwind') {
          for (const [property, value] of Object.entries(change.value || {})) {
            if (mutateClass(located[index].node, property, value, change.breakpoint, change.pseudoState, theme, scope, change.variant, change.tokens?.[property] || change.token) !== null) {
              wroteStaticClass = true;
            }
          }
        } else mutateStyle(located[index].node, change.value, scope);
        if (releaseTransition(located[index].node, change, theme)) wroteStaticClass = true;
        break;
      case 'layout': {
        const styles = layoutStyles(change.value, change.layoutPosition);
        if (variants.length || change.authoringRepresentation === 'tailwind') {
          if (change.authoringRepresentation !== 'tailwind') throw new Error('UNSUPPORTED_SCOPE: Scoped layout needs Tailwind authoring.');
          for (const [property, value] of Object.entries(styles)) {
            if (mutateClass(located[index].node, property, value, change.breakpoint, change.pseudoState, theme, scope, change.variant, change.tokens?.[property] || change.token) !== null) {
              wroteStaticClass = true;
            }
          }
        } else mutateStyle(located[index].node, styles, scope);
        break;
      }
      case 'position':
        if (!change.value || change.value.position !== 'relative' || Object.keys(change.value).some(key => !['position', 'left', 'top'].includes(key))) {
          throw new Error('UNSUPPORTED_OPERATION: Only relative flow-preserving offsets are supported.');
        }
        mutateStyle(located[index].node, change.value, scope);
        break;
      case 'multi-class':
        if (!change.value || typeof change.value !== 'object' || Array.isArray(change.value)) throw new Error('INVALID_OPERATION: Expected class properties.');
        if (change.authoringRepresentation === 'inline') mutateStyle(located[index].node, change.value, scope);
        else {
          for (const [property, value] of Object.entries(change.value)) {
            if (mutateClass(located[index].node, property, value, change.breakpoint, change.pseudoState, theme, scope, change.variant, change.tokens?.[property] || change.token) !== null) {
              wroteStaticClass = true;
            }
          }
        }
        if (releaseTransition(located[index].node, change, theme)) wroteStaticClass = true;
        break;
      case 'text':
        if (typeof change.value !== 'string') throw new Error('INVALID_OPERATION: Text must be a string.');
        mutateText(located[index].node, change.value);
        break;
      default:
        if (!structuralKinds.has(change.type)) throw new Error('UNSUPPORTED_OPERATION: This operation kind is not supported.');
        mutateStructure(ast, located[index].node, change, resolve, (node, styles) => {
          // Auto follows the project: Tailwind when it has a Tailwind theme, inline styles otherwise.
          const tailwind = change.authoringRepresentation === 'tailwind'
            || (!change.authoringRepresentation && theme.version !== null);
          if (!tailwind) return mutateStyle(node, styles);
          const classes = Object.entries(styles).map(([property, value]) => getNewClass(property, value, theme));
          mutateClass(node, 'className', classes.join(' '), undefined, undefined, theme);
        }, source);
    }
    if (wroteStaticClass) classTouchedNodes.add(located[index].node);
  });
  const expectedStaticClasses = new Map<t.JSXElement, string>();
  for (const node of classTouchedNodes) {
    const finalClass = staticClassValue(attributeNamed(node, 'className'));
    if (finalClass !== undefined) expectedStaticClasses.set(node, finalClass);
  }
  const printed = printEditedResult(source, ast, { untouchedAst });
  const code = printed.code;
  assertTransitionResult(code, named.values(),
    [...named].filter(([, name]) => name === '').map(([node]) => recastPrint(node.openingElement).code));
  const survivingNodes = jsxNodes(ast);
  const checked = printed.ast ?? parseTSX(code);
  const checkedNodes: t.JSXElement[] = [];
  const locations: { line: number; column: number; hash: string }[] = [];
  traverse(checked, { JSXElement(p: NodePath<t.JSXElement>) {
    checkedNodes.push(p.node);
    locations.push({ line: p.node.loc!.start.line, column: p.node.loc!.start.column + 1,
      hash: computeNodeHash(code.slice(p.node.start!, p.node.end!)) });
  } });
  if (locations.length !== survivingNodes.length) throw new Error('INVALID_OUTPUT: The printed JSX structure changed unexpectedly.');
  for (const [node, expected] of expectedStaticClasses) {
    const idx = survivingNodes.indexOf(node);
    if (idx >= 0 && staticClassValue(attributeNamed(checkedNodes[idx], 'className')) !== expected) {
      throw new Error('INVALID_OUTPUT: The printed className did not match the requested value.');
    }
  }
  // Printing a changed node can move every following sibling and descendant.
  // Structure-preserving edits retain traversal order, so map every source node.
  return { code, removed: originalNodes.flatMap((node, index) => survivingNodes.includes(nodes[index]) ? [] : [{
    line: node.loc!.start.line, column: node.loc!.start.column + 1,
  }]),
  // Elements the edit made, such as a duplicate, in document order, so the outermost comes first.
  created: survivingNodes.flatMap((node, index) => nodes.includes(node) ? [] : [{ line: locations[index].line, column: locations[index].column }]),
  remaps: originalNodes.flatMap((node, index) => {
    const next = survivingNodes.indexOf(nodes[index]);
    if (next < 0) return [];
    return [{
    oldLine: node.loc!.start.line, oldColumn: node.loc!.start.column + 1,
    oldHash: computeNodeHash(source.slice(node.start!, node.end!)),
    newHash: locations[next].hash,
    newCoordinates: { line: locations[next].line, column: locations[next].column },
  }]; }) };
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

function mutateStyle(node: t.JSXElement, styles: Record<string, string>, scope?: BindingScope): void {
  for (const [key, val] of Object.entries(styles)) refuseCenterStroke(key, val);
  const openingEl = node.openingElement;
  const styleAttr = getStaticAttribute(openingEl, 'style', scope);
  if (styleAttr) {
    const value = styleAttr.value;
    if (!t.isJSXExpressionContainer(value) || !t.isObjectExpression(value.expression)) {
      throw new Error('UNSUPPORTED_OPERATION: style must be a static object literal.');
    }
    const keys = new Set<string>();
    for (const prop of value.expression.properties) {
      if (!t.isObjectProperty(prop) || prop.computed || prop.shorthand
        || (!t.isIdentifier(prop.key) && !t.isStringLiteral(prop.key))
        || (!t.isStringLiteral(prop.value) && !t.isNumericLiteral(prop.value))) {
        throw new Error('UNSUPPORTED_OPERATION: style has a dynamic property, spread, or computed key.');
      }
      const key = t.isIdentifier(prop.key) ? prop.key.name : prop.key.value;
      if (keys.has(key)) throw new Error('UNSUPPORTED_OPERATION: style has duplicate properties.');
      keys.add(key);
    }
  }

  // An empty value unsets the property, as showing an element unsets `display: none`.
  const unset = new Set(Object.keys(styles).filter(key => styles[key] === ''));
  const keyOf = (p: t.ObjectProperty) => {
    if (t.isIdentifier(p.key)) return p.key.name;
    if (t.isStringLiteral(p.key)) return p.key.value;
    return '';
  };
  const newProperties = Object.entries(styles).filter(([key]) => !unset.has(key)).map(([key, val]) => {
    return t.objectProperty(t.isValidIdentifier(key) ? t.identifier(key) : t.stringLiteral(key), t.stringLiteral(val));
  });

  if (styleAttr) {
    if (styleAttr.value && styleAttr.value.type === 'JSXExpressionContainer' && styleAttr.value.expression.type === 'ObjectExpression') {
      const existingProperties = styleAttr.value.expression.properties.filter((p): p is t.ObjectProperty => t.isObjectProperty(p));
      const display = existingProperties.find(p => keyOf(p) === 'display');
      if (styles.display === 'none' && display && t.isStringLiteral(display.value) && display.value.value !== 'none') {
        throw new Error('UNSUPPORTED_OPERATION: This element sets its own display, which inline hiding would lose. Use Tailwind format, or hide it in source.');
      }
      const mergedProperties = existingProperties.filter(p => !unset.has(keyOf(p)));
      if (!mergedProperties.length && !newProperties.length) {
        openingEl.attributes.splice(openingEl.attributes.indexOf(styleAttr), 1);
        return;
      }
      newProperties.forEach(newProp => {
        const keyName = keyOf(newProp);
        const idx = mergedProperties.findIndex(p => keyOf(p) === keyName);
        if (idx !== -1) {
          mergedProperties[idx].value = newProp.value;
        } else {
          mergedProperties.push(newProp);
        }
      });
      styleAttr.value.expression.properties = mergedProperties;
    } else {
      styleAttr.value = t.jsxExpressionContainer(t.objectExpression(newProperties));
    }
  } else if (newProperties.length) {
    openingEl.attributes.push(
      t.jsxAttribute(
        t.jsxIdentifier('style'),
        t.jsxExpressionContainer(t.objectExpression(newProperties))
      )
    );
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
): { className: string | null; dynamicClassName: boolean; jsAnimation: JsAnimationDetection | null } {
  const ast = parseTSX(sourceCode);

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
          const { pieces } = readClassExpression(expr, matched.scope);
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
