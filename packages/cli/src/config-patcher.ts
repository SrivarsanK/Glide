/**
 * Pure, formatting-preserving AST patcher for Vite and Astro configs.
 * Performs zero filesystem I/O: all inputs and outputs are strings and discriminated results.
 */
import traverseModule, { type Binding } from '@babel/traverse';
import * as t from '@babel/types';
import { parseTSX } from '@srivarsank/core';

export type ConfigKind = 'vite' | 'astro';
export type ModuleSyntax = 'esm' | 'cjs';

export type ConfigPatchResult =
  | { status: 'patched'; code: string; action: 'added-to-plugins' | 'created-plugins' | 'created-vite-block' }
  | { status: 'already-configured' }
  | { status: 'manual-required'; reason: string; snippet: string };

const GLIDE_VITE_PLUGIN_SPECIFIER = '@srivarsank/glide/vite-plugin';
const GLIDE_EXPORT_NAME = 'glideSourceStamping';

type TraverseFn = typeof traverseModule.default;
const traverse = ((traverseModule as unknown as { default?: TraverseFn }).default ?? traverseModule) as unknown as TraverseFn;

interface SpliceEdit {
  start: number;
  end: number;
  text: string;
}

interface ExistingGlideImport {
  /** Where the file declares a name for the plugin function. */
  named: t.Identifier[];
  /** Where the file declares a name for the whole module. */
  namespaces: t.Identifier[];
  /** Existing ESM named import declaration from `@srivarsank/glide/vite-plugin` we can append to. */
  namedImportNode?: t.ImportDeclaration;
  /** End offset of an existing CJS `require(...)` binding so TDZ ordering can be verified. */
  cjsDeclEnd?: number;
}

function detectEol(source: string): '\r\n' | '\n' {
  return source.includes('\r\n') ? '\r\n' : '\n';
}

function detectQuote(source: string, body: t.Statement[]): "'" | '"' {
  for (const stmt of body) {
    if (t.isImportDeclaration(stmt) && typeof stmt.source.start === 'number') {
      const ch = source[stmt.source.start];
      if (ch === '"' || ch === "'") return ch;
    }
  }
  return "'";
}

function detectSemi(source: string, body: t.Statement[]): ';' | '' {
  for (const stmt of body) {
    if (t.isImportDeclaration(stmt) && typeof stmt.end === 'number') {
      const slice = source.slice(stmt.start ?? 0, stmt.end).trimEnd();
      return slice.endsWith(';') ? ';' : '';
    }
  }
  return ';';
}

function lineIndentAt(source: string, offset: number): string {
  const lineStart = source.lastIndexOf('\n', Math.max(0, offset - 1)) + 1;
  let i = lineStart;
  while (i < source.length && (source[i] === ' ' || source[i] === '\t')) i++;
  return source.slice(lineStart, i);
}

function detectIndentUnit(source: string): string {
  const match = /\n([ \t]+)\S/.exec(source);
  if (!match) return '  ';
  return match[1].startsWith('\t') ? '\t' : match[1].length >= 4 ? '    ' : '  ';
}

export function manualSnippet(kind: ConfigKind, syntax: ModuleSyntax): string {
  const importLine = syntax === 'cjs'
    ? `const { ${GLIDE_EXPORT_NAME} } = require('${GLIDE_VITE_PLUGIN_SPECIFIER}');`
    : `import { ${GLIDE_EXPORT_NAME} } from '${GLIDE_VITE_PLUGIN_SPECIFIER}';`;
  const pluginLine = kind === 'astro'
    ? `vite: { plugins: [${GLIDE_EXPORT_NAME}()] }`
    : `plugins: [/* your existing plugins */, ${GLIDE_EXPORT_NAME}()]`;
  return `${importLine}\n// ...\n${pluginLine}`;
}

function unwrapTsWrapper(node: t.Node): t.Expression | null {
  if (
    t.isTSAsExpression(node)
    || t.isTSSatisfiesExpression(node)
    || t.isTSTypeAssertion(node)
    || t.isTSNonNullExpression(node)
    || t.isParenthesizedExpression(node)
  ) {
    return node.expression;
  }
  return null;
}

function forEachChildNode(node: t.Node, visit: (child: t.Node) => void): void {
  for (const key of t.VISITOR_KEYS[node.type] ?? []) {
    const value = (node as unknown as Record<string, unknown>)[key];
    if (Array.isArray(value)) {
      for (const item of value) {
        if (item && typeof item === 'object' && 'type' in item) visit(item as t.Node);
      }
    } else if (value && typeof value === 'object' && 'type' in value) {
      visit(value as t.Node);
    }
  }
}

function unwrapExpression(expr: t.Expression | t.Node | null | undefined): t.Expression | null {
  let current = expr;
  for (let depth = 0; depth < 12 && current; depth++) {
    const inner = unwrapTsWrapper(current);
    if (!inner) break;
    current = inner;
  }
  return current && t.isExpression(current) ? current : null;
}

function isDefineConfigCall(expr: t.CallExpression): boolean {
  if (t.isIdentifier(expr.callee, { name: 'defineConfig' })) return true;
  if (t.isMemberExpression(expr.callee) && !expr.callee.computed && t.isIdentifier(expr.callee.property, { name: 'defineConfig' })) {
    return true;
  }
  return false;
}

function findSingleReturnExpression(block: t.BlockStatement): t.Expression | null {
  const returns: t.ReturnStatement[] = [];
  const walk = (node: t.Node | null | undefined) => {
    if (!node || t.isFunction(node)) return;
    if (t.isReturnStatement(node)) {
      returns.push(node);
      return;
    }
    forEachChildNode(node, walk);
  };
  for (const stmt of block.body) walk(stmt);
  if (returns.length !== 1 || !returns[0].argument) return null;
  return unwrapExpression(returns[0].argument);
}

interface ResolvedBinding {
  init: t.Expression;
  stmtStart: number;
}

type Bindings = Map<t.Identifier, Binding>;

/** Find the variable behind each name in the file, by the scope rules of the language. */
function collectBindings(ast: t.File): Bindings {
  const bindings: Bindings = new Map();
  traverse(ast, {
    Identifier(path) {
      const binding = path.isReferencedIdentifier() ? path.scope.getBinding(path.node.name) : undefined;
      if (binding) bindings.set(path.node, binding);
    },
  });
  return bindings;
}

/** The first value of a name, when it is a variable of the file itself and not of a function or a block. */
function resolveIdentifierBinding(identifier: t.Identifier, bindings: Bindings): ResolvedBinding | null {
  const binding = bindings.get(identifier);
  if (!binding?.scope.path.isProgram() || !binding.path.isVariableDeclarator()) return null;
  const { id, init } = binding.path.node;
  return t.isIdentifier(id) && init ? { init, stmtStart: binding.path.parent.start ?? 0 } : null;
}

function rootIdentifierOf(node: t.Node | null | undefined): t.Identifier | null {
  let cur = node;
  for (let depth = 0; depth < 16 && cur; depth++) {
    if (t.isIdentifier(cur)) return cur;
    if (t.isMemberExpression(cur) || t.isOptionalMemberExpression(cur)) {
      cur = cur.object;
      continue;
    }
    const inner = unwrapTsWrapper(cur);
    if (!inner) break;
    cur = inner;
  }
  return null;
}

function lvalMutates(node: t.Node | null | undefined, isTarget: (node: t.Node | null | undefined) => boolean): boolean {
  if (!node) return false;
  if (isTarget(node)) return true;
  if (t.isAssignmentPattern(node)) return lvalMutates(node.left, isTarget);
  if (t.isRestElement(node)) return lvalMutates(node.argument, isTarget);
  if (t.isArrayPattern(node)) return node.elements.some(el => lvalMutates(el, isTarget));
  if (t.isObjectPattern(node)) {
    return node.properties.some(prop =>
      t.isRestElement(prop) ? lvalMutates(prop.argument, isTarget) : lvalMutates(prop.value, isTarget),
    );
  }
  return false;
}

/** Detect reassignments, property writes, deletes, mutating method calls, or helper calls on the variable behind `identifier`. */
function identifierIsMutated(identifier: t.Identifier, body: t.Statement[], bindings: Bindings): boolean {
  const binding = bindings.get(identifier);
  if (!binding) return false;
  if (binding.constantViolations.length > 0) return true;
  const isTarget = (node: t.Node | null | undefined) => {
    const root = rootIdentifierOf(node);
    return root !== null && bindings.get(root) === binding;
  };
  let mutated = false;
  const walk = (node: t.Node | null | undefined) => {
    if (!node || mutated) return;
    if (t.isAssignmentExpression(node) && lvalMutates(node.left, isTarget)) {
      mutated = true;
      return;
    }
    if (t.isUpdateExpression(node) && isTarget(node.argument)) {
      mutated = true;
      return;
    }
    if (t.isUnaryExpression(node, { operator: 'delete' }) && isTarget(node.argument)) {
      mutated = true;
      return;
    }
    if ((t.isForInStatement(node) || t.isForOfStatement(node)) && !t.isVariableDeclaration(node.left) && lvalMutates(node.left, isTarget)) {
      mutated = true;
      return;
    }
    if (t.isCallExpression(node)) {
      if ((t.isMemberExpression(node.callee) || t.isOptionalMemberExpression(node.callee)) && isTarget(node.callee.object)) {
        mutated = true;
        return;
      }
      if (!isDefineConfigCall(node) && node.arguments.some(arg => isTarget(arg))) {
        mutated = true;
        return;
      }
    }

    forEachChildNode(node, walk);
  };
  for (const stmt of body) walk(stmt);
  return mutated;
}

type ConfigTargetResult =
  | { status: 'ok'; obj: t.ObjectExpression; firstUseStmtStart: number }
  | { status: 'manual'; reason: string };

function resolveConfigTarget(body: t.Statement[], bindings: Bindings): ConfigTargetResult {
  let rootExpr: t.Expression | null = null;
  let firstUseStmtStart = 0;
  for (const stmt of body) {
    if (t.isExportDefaultDeclaration(stmt)) {
      firstUseStmtStart = typeof stmt.start === 'number' ? stmt.start : 0;
      if (t.isExpression(stmt.declaration)) {
        rootExpr = stmt.declaration;
      } else if (t.isFunctionDeclaration(stmt.declaration)) {
        rootExpr = findSingleReturnExpression(stmt.declaration.body);
      }
      break;
    }
    if (
      t.isExpressionStatement(stmt)
      && t.isAssignmentExpression(stmt.expression, { operator: '=' })
      && t.isMemberExpression(stmt.expression.left)
      && !stmt.expression.left.computed
      && (
        (t.isIdentifier(stmt.expression.left.object, { name: 'module' })
          && t.isIdentifier(stmt.expression.left.property, { name: 'exports' }))
        || (t.isIdentifier(stmt.expression.left.object, { name: 'exports' })
          && t.isIdentifier(stmt.expression.left.property, { name: 'default' }))
      )
    ) {
      firstUseStmtStart = typeof stmt.start === 'number' ? stmt.start : 0;
      rootExpr = stmt.expression.right;
    }
  }

  let current = unwrapExpression(rootExpr);
  const visitedNames = new Set<string>();
  for (let depth = 0; depth < 8 && current; depth++) {
    if (t.isObjectExpression(current)) return { status: 'ok', obj: current, firstUseStmtStart };
    if (t.isIdentifier(current)) {
      if (visitedNames.has(current.name)) {
        return { status: 'manual', reason: 'Config export is dynamic or uses a custom helper that setup cannot patch safely.' };
      }
      visitedNames.add(current.name);
      if (identifierIsMutated(current, body, bindings)) {
        return {
          status: 'manual',
          reason: `The exported config variable "${current.name}" is modified after initialization; setup cannot patch it safely.`,
        };
      }
      const binding = resolveIdentifierBinding(current, bindings);
      if (!binding) {
        return { status: 'manual', reason: 'Config export is dynamic or uses a custom helper that setup cannot patch safely.' };
      }
      firstUseStmtStart = Math.min(firstUseStmtStart, binding.stmtStart);
      current = unwrapExpression(binding.init);
      continue;
    }
    if (t.isCallExpression(current) && isDefineConfigCall(current) && current.arguments.length >= 1) {
      const first = current.arguments[0];
      if (!t.isExpression(first)) {
        return { status: 'manual', reason: 'Config export is dynamic or uses a custom helper that setup cannot patch safely.' };
      }
      current = unwrapExpression(first);
      continue;
    }
    if (t.isArrowFunctionExpression(current)) {
      current = t.isBlockStatement(current.body)
        ? findSingleReturnExpression(current.body)
        : unwrapExpression(current.body);
      continue;
    }
    if (t.isFunctionExpression(current)) {
      current = findSingleReturnExpression(current.body);
      continue;
    }
    return { status: 'manual', reason: 'Config export is dynamic or uses a custom helper that setup cannot patch safely.' };
  }
  return current && t.isObjectExpression(current)
    ? { status: 'ok', obj: current, firstUseStmtStart }
    : { status: 'manual', reason: 'Config export is dynamic or uses a custom helper that setup cannot patch safely.' };
}

type PropertyLookupResult =
  | { status: 'found'; prop: t.ObjectProperty }
  | { status: 'missing' }
  | { status: 'ambiguous'; reason: string };

function staticPropertyKeyName(key: t.Node, computed: boolean): string | null {
  if (!computed) {
    if (t.isIdentifier(key)) return key.name;
    if (t.isStringLiteral(key)) return key.value;
    if (t.isNumericLiteral(key)) return String(key.value);
    return null;
  }
  const keyExpr = unwrapExpression(key);
  if (!keyExpr) return null;
  if (t.isStringLiteral(keyExpr)) return keyExpr.value;
  if (t.isNumericLiteral(keyExpr)) return String(keyExpr.value);
  if (t.isTemplateLiteral(keyExpr) && keyExpr.expressions.length === 0 && keyExpr.quasis.length === 1) {
    return keyExpr.quasis[0].value.cooked ?? keyExpr.quasis[0].value.raw;
  }
  return null;
}

function lookupObjectProperty(obj: t.ObjectExpression, keyName: string): PropertyLookupResult {
  const matches: t.ObjectProperty[] = [];
  for (const prop of obj.properties) {
    if (t.isSpreadElement(prop)) {
      return { status: 'ambiguous', reason: 'The config object uses a spread; setup cannot patch it safely.' };
    }
    if (t.isObjectMethod(prop)) {
      const name = staticPropertyKeyName(prop.key, prop.computed);
      if (name === null) {
        return { status: 'ambiguous', reason: 'The config object uses a computed property key; setup cannot patch it safely.' };
      }
      if (name === keyName) {
        return { status: 'ambiguous', reason: `The \`${keyName}\` property is defined as a method or accessor; setup cannot patch it safely.` };
      }
      continue;
    }
    if (t.isObjectProperty(prop)) {
      const name = staticPropertyKeyName(prop.key, prop.computed);
      if (name === null) {
        return { status: 'ambiguous', reason: 'The config object uses a computed property key; setup cannot patch it safely.' };
      }
      if (name === keyName) matches.push(prop);
    }
  }
  if (matches.length > 1) {
    return { status: 'ambiguous', reason: `The config object defines duplicate \`${keyName}\` properties; setup cannot patch it safely.` };
  }
  if (matches.length === 1) return { status: 'found', prop: matches[0] };
  return { status: 'missing' };
}

function findExistingGlideImport(body: t.Statement[]): ExistingGlideImport {
  const result: ExistingGlideImport = { named: [], namespaces: [] };
  for (const stmt of body) {
    if (
      t.isImportDeclaration(stmt)
      && stmt.source.value === GLIDE_VITE_PLUGIN_SPECIFIER
      && stmt.importKind !== 'type'
    ) {
      for (const spec of stmt.specifiers) {
        if (t.isImportSpecifier(spec) && spec.importKind !== 'type') {
          const importedName = t.isIdentifier(spec.imported) ? spec.imported.name : spec.imported.value;
          if (importedName === GLIDE_EXPORT_NAME) {
            result.named.push(spec.local);
          }
        } else if (t.isImportNamespaceSpecifier(spec)) {
          result.namespaces.push(spec.local);
        }
      }
      if (result.named.length === 0 && !result.namedImportNode && stmt.specifiers.some(s => t.isImportSpecifier(s))) {
        result.namedImportNode = stmt;
      }
    }
    if (t.isVariableDeclaration(stmt)) {
      for (const decl of stmt.declarations) {
        if (
          !t.isCallExpression(decl.init)
          || !t.isIdentifier(decl.init.callee, { name: 'require' })
          || decl.init.arguments.length !== 1
          || !t.isStringLiteral(decl.init.arguments[0], { value: GLIDE_VITE_PLUGIN_SPECIFIER })
        ) {
          continue;
        }
        if (t.isObjectPattern(decl.id)) {
          for (const prop of decl.id.properties) {
            if (
              t.isObjectProperty(prop)
              && !prop.computed
              && (t.isIdentifier(prop.key, { name: GLIDE_EXPORT_NAME }) || t.isStringLiteral(prop.key, { value: GLIDE_EXPORT_NAME }))
              && t.isIdentifier(prop.value)
            ) {
              result.named.push(prop.value);
              if (typeof stmt.end === 'number') result.cjsDeclEnd = stmt.end;
            }
          }
        } else if (t.isIdentifier(decl.id)) {
          result.namespaces.push(decl.id);
          if (typeof stmt.end === 'number') result.cjsDeclEnd = stmt.end;
        }
      }
    }
  }
  return result;
}

/** Whether the file loads Glide by an `import()` or a `require()` that `findExistingGlideImport` does not read. */
function loadsGlideElsewhere(ast: t.File, existing: ExistingGlideImport): boolean {
  let calls = 0;
  t.traverseFast(ast, node => {
    if (t.isCallExpression(node) && t.isStringLiteral(node.arguments[0], { value: GLIDE_VITE_PLUGIN_SPECIFIER })) calls++;
  });
  return calls > (existing.cjsDeclEnd === undefined ? 0 : 1);
}

/** The declaration that `name` stands for inside `object`. */
function declarationAt(ast: t.File, object: t.ObjectExpression, name: string): t.Identifier | undefined {
  let declaration: t.Identifier | undefined;
  traverse(ast, {
    ObjectExpression(path) {
      if (path.node === object) declaration = path.scope.getBinding(name)?.identifier;
    },
  });
  return declaration;
}

function isDirectGlideCall(node: t.Expression, existing: ExistingGlideImport, bindings: Bindings): boolean {
  if (!t.isCallExpression(node)) return false;
  const { callee } = node;
  const standsFor = (name: t.Node, declarations: t.Identifier[]) => t.isIdentifier(name)
    && declarations.some(declaration => declaration === bindings.get(name)?.identifier);
  return standsFor(callee, existing.named)
    || (t.isMemberExpression(callee) && !callee.computed
      && t.isIdentifier(callee.property, { name: GLIDE_EXPORT_NAME }) && standsFor(callee.object, existing.namespaces));
}

type GlidePresence = 'present' | 'absent' | 'unresolved';

function combineGlidePresence(items: GlidePresence[]): GlidePresence {
  if (items.includes('present')) return 'present';
  if (items.includes('unresolved')) return 'unresolved';
  return 'absent';
}

/** Whether `node` uses the Glide import, also through the variables and functions of the file that it names. */
function reachesGlide(node: t.Node, body: t.Statement[], existing: ExistingGlideImport, bindings: Bindings, seen = new Set<Binding>()): boolean {
  for (const [identifier, binding] of bindings) {
    if (identifier.start! < node.start! || identifier.end! > node.end!) continue;
    if (existing.named.includes(binding.identifier) || existing.namespaces.includes(binding.identifier)) return true;
    if (seen.has(binding)) continue;
    seen.add(binding);
    // A list that changes later can get Glide then.
    if (binding.path.isVariableDeclarator() && identifierIsMutated(identifier, body, bindings)) return true;
    if (reachesGlide(binding.path.node, body, existing, bindings, seen)) return true;
  }
  return false;
}

/** Check whether an expression directly contributes a `glideSourceStamping()` plugin option (never descending into object methods or closures). */
function checkPluginsExprGlide(
  expr: t.Expression | null,
  body: t.Statement[],
  existing: ExistingGlideImport,
  bindings: Bindings,
  seenIds = new Set<string>(),
): GlidePresence {
  if (!expr || existing.named.length + existing.namespaces.length === 0) return 'absent';
  const node = unwrapExpression(expr);
  if (!node) return 'absent';
  if (isDirectGlideCall(node, existing, bindings)) return 'present';
  if (t.isAwaitExpression(node)) return checkPluginsExprGlide(node.argument, body, existing, bindings, seenIds);
  if (t.isArrayExpression(node)) {
    return combineGlidePresence(node.elements.map(el => {
      if (!el) return 'absent';
      const item = t.isSpreadElement(el) ? el.argument : el;
      return checkPluginsExprGlide(item, body, existing, bindings, seenIds);
    }));
  }
  if (t.isConditionalExpression(node)) {
    return combineGlidePresence([
      checkPluginsExprGlide(node.consequent, body, existing, bindings, seenIds),
      checkPluginsExprGlide(node.alternate, body, existing, bindings, seenIds),
    ]);
  }
  if (t.isLogicalExpression(node)) {
    if (node.operator === '&&') return checkPluginsExprGlide(node.right, body, existing, bindings, seenIds);
    return combineGlidePresence([
      checkPluginsExprGlide(node.left, body, existing, bindings, seenIds),
      checkPluginsExprGlide(node.right, body, existing, bindings, seenIds),
    ]);
  }
  if (t.isIdentifier(node)) {
    if (seenIds.has(node.name)) return 'absent';
    if (identifierIsMutated(node, body, bindings)) return 'unresolved';
    seenIds.add(node.name);
    const binding = resolveIdentifierBinding(node, bindings);
    // The file imports Glide, so a value from elsewhere can hold it.
    return binding ? checkPluginsExprGlide(binding.init, body, existing, bindings, seenIds) : 'unresolved';
  }
  if (t.isObjectExpression(node)) {
    return combineGlidePresence(node.properties.map(prop => {
      if (!t.isSpreadElement(prop)) return 'absent';
      const presence = checkPluginsExprGlide(prop.argument, body, existing, bindings, seenIds);
      // Only the plugin itself adds its hooks to the object. A list adds the keys 0, 1 and so on.
      return presence === 'present' && !isDirectGlideCall(prop.argument, existing, bindings) ? 'unresolved' : presence;
    }));
  }
  return reachesGlide(node, body, existing, bindings) ? 'unresolved' : 'absent';
}

function findNextCommaOutsideComments(source: string, from: number, limit: number): number {
  let i = from;
  while (i < limit) {
    const ch = source[i];
    const next = source[i + 1];
    if (ch === ' ' || ch === '\t' || ch === '\r' || ch === '\n') {
      i++;
      continue;
    }
    if (ch === '/' && next === '/') {
      i += 2;
      while (i < limit && source[i] !== '\n') i++;
      continue;
    }
    if (ch === '/' && next === '*') {
      i += 2;
      while (i < limit && !(source[i] === '*' && source[i + 1] === '/')) i++;
      i += 2;
      continue;
    }
    return ch === ',' ? i : -1;
  }
  return -1;
}

interface TrailingLineScan {
  pos: number;
  nextCodePos: number;
  hasCodeAfterOnLine: boolean;
  consumedComment: boolean;
}

/**
 * Advance past horizontal whitespace and complete trailing comments (including multiline `/* ... *\/`
 * blocks) without stepping past a subsequent code token on the same line.
 */
function scanTrailingCommentsOnSameLine(source: string, offset: number, limit: number): TrailingLineScan {
  let i = offset;
  let lastSafe = offset;
  let consumedComment = false;
  while (i < limit) {
    const ch = source[i];
    const next = source[i + 1];
    if (ch === ' ' || ch === '\t') {
      i++;
      continue;
    }
    if (ch === '\r' || ch === '\n') {
      return { pos: lastSafe, nextCodePos: lastSafe, hasCodeAfterOnLine: false, consumedComment };
    }
    if (ch === '/' && next === '/') {
      i += 2;
      while (i < limit && source[i] !== '\r' && source[i] !== '\n') i++;
      return { pos: i, nextCodePos: i, hasCodeAfterOnLine: false, consumedComment: true };
    }
    if (ch === '/' && next === '*') {
      const closeIdx = source.indexOf('*/', i + 2);
      if (closeIdx === -1 || closeIdx + 2 > limit) {
        return { pos: limit, nextCodePos: limit, hasCodeAfterOnLine: false, consumedComment: true };
      }
      i = closeIdx + 2;
      lastSafe = i;
      consumedComment = true;
      continue;
    }
    return { pos: lastSafe, nextCodePos: i, hasCodeAfterOnLine: true, consumedComment };
  }
  return { pos: lastSafe, nextCodePos: lastSafe, hasCodeAfterOnLine: false, consumedComment };
}

function buildImportSplice(
  source: string,
  program: t.Program,
  syntax: ModuleSyntax,
  existing: ExistingGlideImport,
  firstUseStmtStart: number,
  eol: '\r\n' | '\n',
): SpliceEdit | null {
  const { body, directives } = program;
  if (existing.named.length + existing.namespaces.length > 0) return null;
  if (syntax === 'esm' && existing.namedImportNode) {
    const specs = existing.namedImportNode.specifiers.filter((s): s is t.ImportSpecifier => t.isImportSpecifier(s));
    const lastSpec = specs[specs.length - 1];
    if (lastSpec && typeof lastSpec.end === 'number') {
      return { start: lastSpec.end, end: lastSpec.end, text: `, ${GLIDE_EXPORT_NAME}` };
    }
  }

  const quote = detectQuote(source, body);
  const semi = detectSemi(source, body);
  const importLine = syntax === 'cjs'
    ? `const { ${GLIDE_EXPORT_NAME} } = require(${quote}${GLIDE_VITE_PLUGIN_SPECIFIER}${quote})${semi}`
    : `import { ${GLIDE_EXPORT_NAME} } from ${quote}${GLIDE_VITE_PLUGIN_SPECIFIER}${quote}${semi}`;

  let anchorEnd: number | null = null;
  if (syntax === 'esm') {
    for (const stmt of body) {
      if (t.isImportDeclaration(stmt) && typeof stmt.end === 'number') {
        anchorEnd = stmt.end;
      }
    }
  } else {
    for (const stmt of body) {
      if (
        t.isVariableDeclaration(stmt)
        && stmt.declarations.some(d => t.isCallExpression(d.init) && t.isIdentifier(d.init.callee, { name: 'require' }))
        && typeof stmt.end === 'number'
        && stmt.end <= firstUseStmtStart
      ) {
        anchorEnd = stmt.end;
      }
    }
  }

  if (anchorEnd !== null) {
    const scan = scanTrailingCommentsOnSameLine(source, anchorEnd, source.length);
    if (scan.hasCodeAfterOnLine) {
      return { start: scan.pos, end: scan.nextCodePos, text: `${eol}${importLine}${eol}` };
    }
    return { start: scan.pos, end: scan.pos, text: `${eol}${importLine}` };
  }

  const lastDirective = directives[directives.length - 1];
  if (lastDirective && typeof lastDirective.end === 'number') {
    const scan = scanTrailingCommentsOnSameLine(source, lastDirective.end, source.length);
    if (scan.hasCodeAfterOnLine) {
      return { start: scan.pos, end: scan.nextCodePos, text: `${eol}${importLine}${eol}` };
    }
    return { start: scan.pos, end: scan.pos, text: `${eol}${importLine}` };
  }

  let insertPos = 0;
  if (source.startsWith('#!')) {
    const nl = source.indexOf('\n');
    insertPos = nl >= 0 ? nl + 1 : source.length;
  }
  return { start: insertPos, end: insertPos, text: `${importLine}${eol}` };
}

function buildListAppendSplices(
  source: string,
  containerStart: number,
  containerEnd: number,
  last: t.Node,
  itemText: string,
  eol: '\r\n' | '\n',
): SpliceEdit[] | null {
  // The end of a node in parentheses is before the closing one, so an insert there would land inside them.
  if (typeof last.start !== 'number' || typeof last.end !== 'number' || last.extra?.parenthesized) return null;
  if (!source.slice(containerStart, containerEnd).includes('\n')) {
    return [{ start: last.end, end: last.end, text: `, ${itemText}` }];
  }

  const itemIndent = lineIndentAt(source, last.start);
  const commaPos = findNextCommaOutsideComments(source, last.end, containerEnd - 1);
  if (commaPos >= 0) {
    const scan = scanTrailingCommentsOnSameLine(source, commaPos + 1, containerEnd - 1);
    return [{ start: scan.pos, end: scan.pos, text: `${eol}${itemIndent}${itemText},` }];
  }
  const scan = scanTrailingCommentsOnSameLine(source, last.end, containerEnd - 1);
  if (!scan.consumedComment) {
    return [{ start: last.end, end: last.end, text: `,${eol}${itemIndent}${itemText}` }];
  }
  return [
    { start: last.end, end: last.end, text: ',' },
    { start: scan.pos, end: scan.pos, text: `${eol}${itemIndent}${itemText}` },
  ];
}

function buildArrayAppendSplices(
  source: string,
  arr: t.ArrayExpression,
  itemText: string,
  eol: '\r\n' | '\n',
): SpliceEdit[] | null {
  if (typeof arr.start !== 'number' || typeof arr.end !== 'number') return null;
  if (arr.elements.some(el => el === null)) return null;
  const elements = arr.elements.filter((el): el is t.Expression | t.SpreadElement => el !== null);
  if (elements.length === 0) {
    const inner = source.slice(arr.start + 1, arr.end - 1);
    if (!inner.trim()) {
      return [{ start: arr.start + 1, end: arr.end - 1, text: itemText }];
    }
    const prefix = /\s$/.test(inner) ? '' : ' ';
    return [{ start: arr.end - 1, end: arr.end - 1, text: `${prefix}${itemText}` }];
  }
  return buildListAppendSplices(source, arr.start, arr.end, elements[elements.length - 1], itemText, eol);
}

function buildObjectAppendSplices(
  source: string,
  obj: t.ObjectExpression,
  propText: string,
  eol: '\r\n' | '\n',
): SpliceEdit[] | null {
  if (typeof obj.start !== 'number' || typeof obj.end !== 'number') return null;
  if (obj.properties.length === 0) {
    const objIndent = lineIndentAt(source, obj.start);
    const innerIndent = objIndent + detectIndentUnit(source);
    const inner = source.slice(obj.start + 1, obj.end - 1);
    if (!inner.trim()) {
      return [{
        start: obj.start + 1,
        end: obj.end - 1,
        text: `${eol}${innerIndent}${propText},${eol}${objIndent}`,
      }];
    }
    const lead = inner.endsWith('\n') ? '' : eol;
    return [{
      start: obj.end - 1,
      end: obj.end - 1,
      text: `${lead}${innerIndent}${propText},${eol}${objIndent}`,
    }];
  }
  return buildListAppendSplices(source, obj.start, obj.end, obj.properties[obj.properties.length - 1], propText, eol);
}

function applySplices(source: string, edits: SpliceEdit[]): string {
  const ordered = [...edits].sort((a, b) => b.start - a.start || b.end - a.end);
  let out = source;
  for (const edit of ordered) {
    out = out.slice(0, edit.start) + edit.text + out.slice(edit.end);
  }
  return out;
}

/** Whether Vite/Astro/Node will load this config file as ESM at runtime (required by Glide's ESM-only plugin entry). */
export function isRuntimeEsmConfig(
  fileName: string,
  pkgType: unknown,
  options: { kind?: ConfigKind; syntax?: ModuleSyntax } = {},
): boolean {
  const ext = fileName.slice(fileName.lastIndexOf('.')).toLowerCase();
  if (ext === '.mjs' || ext === '.mts') return true;
  if (ext === '.cjs' || ext === '.cts') return false;
  if (options.kind === 'astro' && options.syntax === 'esm') return true;
  return pkgType === 'module';
}

/** Infer whether a config file uses ESM or CommonJS syntax from extension, AST statements, and package.json type. */
export function detectModuleSyntax(source: string, fileName: string, pkgType: unknown): ModuleSyntax {
  const ext = fileName.slice(fileName.lastIndexOf('.')).toLowerCase();
  if (ext === '.cjs' || ext === '.cts') return 'cjs';
  if (ext === '.mjs' || ext === '.mts' || ext === '.ts') return 'esm';
  try {
    const ast = parseTSX(source, { jsx: false });
    const hasEsm = ast.program.body.some(stmt =>
      t.isImportDeclaration(stmt)
      || t.isExportDefaultDeclaration(stmt)
      || t.isExportNamedDeclaration(stmt)
      || t.isExportAllDeclaration(stmt),
    );
    if (hasEsm) return 'esm';
  } catch {
    // Fall through to package.json type when unparseable.
  }
  if (/\bmodule\.exports\b|\bexports\.default\b/.test(source)) return 'cjs';
  return pkgType === 'module' ? 'esm' : 'cjs';
}

/**
 * Surgically add `glideSourceStamping()` to a Vite or Astro config without reformatting the file.
 * Returns `already-configured` when idempotent, or `manual-required` when the config is too dynamic to patch safely.
 */
export function patchConfigSource(
  source: string,
  options: { kind: ConfigKind; syntax: ModuleSyntax },
): ConfigPatchResult {
  const { kind, syntax } = options;
  const snippet = manualSnippet(kind, syntax);
  let ast: t.File;
  let bindings: Bindings;
  try {
    ast = parseTSX(source, { jsx: false });
    bindings = collectBindings(ast);
  } catch {
    return { status: 'manual-required', reason: 'Could not parse the config file cleanly.', snippet };
  }

  const body = ast.program.body;
  const existingImport = findExistingGlideImport(body);
  if (loadsGlideElsewhere(ast, existingImport)) {
    return { status: 'manual-required', reason: 'The config loads @srivarsank/glide/vite-plugin with import() or require() in a way that setup cannot follow. Check that the plugins list has the Glide plugin once.', snippet };
  }
  const target = resolveConfigTarget(body, bindings);
  if (target.status === 'manual') {
    return { status: 'manual-required', reason: target.reason, snippet };
  }
  const { obj: rootObj, firstUseStmtStart } = target;

  if (
    syntax === 'cjs'
    && typeof existingImport.cjsDeclEnd === 'number'
    && existingImport.cjsDeclEnd > firstUseStmtStart
  ) {
    return {
      status: 'manual-required',
      reason: 'The existing Glide require() appears after the config object; move it above the export or add glideSourceStamping() manually.',
      snippet,
    };
  }

  const [named] = existingImport.named;
  const [namespace] = existingImport.namespaces;
  const callExpr = !named && namespace ? `${namespace.name}.${GLIDE_EXPORT_NAME}()` : `${named?.name ?? GLIDE_EXPORT_NAME}()`;
  const eol = detectEol(source);

  const planPluginsOnObject = (
    targetObj: t.ObjectExpression,
    propLabel: string,
  ):
    | { status: 'splices'; splices: SpliceEdit[] | null; action: 'added-to-plugins' | 'created-plugins' }
    | { status: 'return'; result: ConfigPatchResult } => {
    const pluginsLookup = lookupObjectProperty(targetObj, 'plugins');
    if (pluginsLookup.status === 'ambiguous') {
      return { status: 'return', result: { status: 'manual-required', reason: pluginsLookup.reason, snippet } };
    }
    if (pluginsLookup.status === 'found') {
      const pluginsVal = unwrapExpression(pluginsLookup.prop.value);
      const presence = checkPluginsExprGlide(pluginsVal, body, existingImport, bindings);
      if (presence === 'present') {
        return { status: 'return', result: { status: 'already-configured' } };
      }
      if (presence === 'unresolved') {
        return {
          status: 'return',
          result: {
            status: 'manual-required',
            reason: `A plugin binding in \`${propLabel}\` is modified after initialization, comes from elsewhere or is behind a function; setup cannot determine whether glideSourceStamping() is already registered.`,
            snippet,
          },
        };
      }
      if (!pluginsVal || !t.isArrayExpression(pluginsVal)) {
        return { status: 'return', result: { status: 'manual-required', reason: `The \`${propLabel}\` property is not a static array literal.`, snippet } };
      }
      return { status: 'splices', splices: buildArrayAppendSplices(source, pluginsVal, callExpr, eol), action: 'added-to-plugins' };
    }
    return { status: 'splices', splices: buildObjectAppendSplices(source, targetObj, `plugins: [${callExpr}]`, eol), action: 'created-plugins' };
  };

  let pluginSplices: SpliceEdit[] | null = null;
  let action: 'added-to-plugins' | 'created-plugins' | 'created-vite-block';

  if (kind === 'vite') {
    const planned = planPluginsOnObject(rootObj, 'plugins');
    if (planned.status === 'return') return planned.result;
    pluginSplices = planned.splices;
    action = planned.action;
  } else {
    const viteLookup = lookupObjectProperty(rootObj, 'vite');
    if (viteLookup.status === 'ambiguous') {
      return { status: 'manual-required', reason: viteLookup.reason, snippet };
    }
    if (viteLookup.status === 'found') {
      const viteVal = unwrapExpression(viteLookup.prop.value);
      if (!viteVal || !t.isObjectExpression(viteVal)) {
        if (viteVal && t.isIdentifier(viteVal) && !identifierIsMutated(viteVal, body, bindings)) {
          const viteBinding = resolveIdentifierBinding(viteVal, bindings);
          const viteObj = unwrapExpression(viteBinding?.init);
          if (viteObj && t.isObjectExpression(viteObj)) {
            const boundPlugins = lookupObjectProperty(viteObj, 'plugins');
            if (
              boundPlugins.status === 'found'
              && checkPluginsExprGlide(unwrapExpression(boundPlugins.prop.value), body, existingImport, bindings) === 'present'
            ) {
              return { status: 'already-configured' };
            }
          }
        }
        return { status: 'manual-required', reason: 'The `vite` property in Astro config is not a static object literal.', snippet };
      }
      const planned = planPluginsOnObject(viteVal, 'vite.plugins');
      if (planned.status === 'return') return planned.result;
      pluginSplices = planned.splices;
      action = planned.action;
    } else {
      pluginSplices = buildObjectAppendSplices(source, rootObj, `vite: { plugins: [${callExpr}] }`, eol);
      action = 'created-vite-block';
    }
  }

  if (!pluginSplices) {
    return { status: 'manual-required', reason: 'Could not compute a safe splice position in the config file.', snippet };
  }

  const declaration = named ?? namespace;
  const usedName = declaration?.name ?? GLIDE_EXPORT_NAME;
  if (declarationAt(ast, rootObj, usedName) !== declaration) {
    return { status: 'manual-required', reason: `The config uses the name ${usedName} for something else, so setup cannot add the Glide plugin under it.`, snippet };
  }

  const edits: SpliceEdit[] = [...pluginSplices];
  const importSplice = buildImportSplice(source, ast.program, syntax, existingImport, firstUseStmtStart, eol);
  if (importSplice) edits.push(importSplice);

  const patched = applySplices(source, edits);
  try {
    parseTSX(patched, { jsx: false });
  } catch {
    return { status: 'manual-required', reason: 'Patched config failed syntax verification; original file left untouched.', snippet };
  }
  return { status: 'patched', code: patched, action };
}

/** Generate a minimal Vite or Astro config when a project has none yet. */
export function createMinimalConfig(kind: ConfigKind, syntax: ModuleSyntax): string {
  if (kind === 'astro') {
    if (syntax === 'cjs') {
      return `const { defineConfig } = require('astro/config');
const { ${GLIDE_EXPORT_NAME} } = require('${GLIDE_VITE_PLUGIN_SPECIFIER}');

module.exports = defineConfig({
  vite: { plugins: [${GLIDE_EXPORT_NAME}()] },
});
`;
    }
    return `import { defineConfig } from 'astro/config';
import { ${GLIDE_EXPORT_NAME} } from '${GLIDE_VITE_PLUGIN_SPECIFIER}';

export default defineConfig({
  vite: { plugins: [${GLIDE_EXPORT_NAME}()] },
});
`;
  }
  if (syntax === 'cjs') {
    return `const { defineConfig } = require('vite');
const { ${GLIDE_EXPORT_NAME} } = require('${GLIDE_VITE_PLUGIN_SPECIFIER}');

module.exports = defineConfig({
  plugins: [${GLIDE_EXPORT_NAME}()],
});
`;
  }
  return `import { defineConfig } from 'vite';
import { ${GLIDE_EXPORT_NAME} } from '${GLIDE_VITE_PLUGIN_SPECIFIER}';

export default defineConfig({
  plugins: [${GLIDE_EXPORT_NAME}()],
});
`;
}
