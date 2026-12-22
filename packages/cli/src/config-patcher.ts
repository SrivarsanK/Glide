/**
 * Pure, formatting-preserving AST patcher for Vite/Astro configs and `.gitignore`.
 * Performs zero filesystem I/O: all inputs and outputs are strings and discriminated results.
 */
import * as t from '@babel/types';
import { parseTSX } from '@srivarsank/core';

export type ConfigKind = 'vite' | 'astro';
export type ModuleSyntax = 'esm' | 'cjs';

export type ConfigPatchResult =
  | { status: 'patched'; code: string; action: 'added-to-plugins' | 'created-plugins' | 'created-vite-block' }
  | { status: 'already-configured' }
  | { status: 'manual-required'; reason: string; snippet: string };

export type GitignorePatchResult =
  | { status: 'updated'; content: string }
  | { status: 'already-ignored' };

const GLIDE_VITE_PLUGIN_SPECIFIER = '@srivarsank/glide/vite-plugin';
const GLIDE_EXPORT_NAME = 'glideSourceStamping';
const REGISTRY_FILE = 'glide-components.json';

interface SpliceEdit {
  start: number;
  end: number;
  text: string;
}

interface ExistingGlideImport {
  localName?: string;
  namespaceName?: string;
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

function manualSnippet(kind: ConfigKind, syntax: ModuleSyntax): string {
  const importLine = syntax === 'cjs'
    ? `const { ${GLIDE_EXPORT_NAME} } = require('${GLIDE_VITE_PLUGIN_SPECIFIER}');`
    : `import { ${GLIDE_EXPORT_NAME} } from '${GLIDE_VITE_PLUGIN_SPECIFIER}';`;
  const pluginLine = kind === 'astro'
    ? `vite: { plugins: [${GLIDE_EXPORT_NAME}()] }`
    : `plugins: [/* your existing plugins */, ${GLIDE_EXPORT_NAME}()]`;
  return `${importLine}\n// ...\n${pluginLine}`;
}

function unwrapExpression(expr: t.Expression | t.Node | null | undefined): t.Expression | null {
  let current = expr;
  for (let depth = 0; depth < 12 && current; depth++) {
    if (
      t.isTSAsExpression(current)
      || t.isTSSatisfiesExpression(current)
      || t.isTSTypeAssertion(current)
      || t.isTSNonNullExpression(current)
      || t.isParenthesizedExpression(current)
    ) {
      current = current.expression;
      continue;
    }
    break;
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
    if (!node) return;
    if (t.isFunction(node)) return;
    if (t.isReturnStatement(node)) {
      returns.push(node);
      return;
    }
    for (const key of t.VISITOR_KEYS[node.type] ?? []) {
      const value = (node as unknown as Record<string, unknown>)[key];
      if (Array.isArray(value)) {
        for (const item of value) {
          if (item && typeof item === 'object' && 'type' in item) walk(item as t.Node);
        }
      } else if (value && typeof value === 'object' && 'type' in value) {
        walk(value as t.Node);
      }
    }
  };
  for (const stmt of block.body) walk(stmt);
  if (returns.length !== 1 || !returns[0].argument) return null;
  return unwrapExpression(returns[0].argument);
}

interface ResolvedBinding {
  init: t.Expression;
  stmtStart: number;
}

function resolveIdentifierBinding(name: string, body: t.Statement[]): ResolvedBinding | null {
  const matches: ResolvedBinding[] = [];
  for (const stmt of body) {
    const decl = t.isExportNamedDeclaration(stmt) ? stmt.declaration : stmt;
    if (!t.isVariableDeclaration(decl)) continue;
    for (const item of decl.declarations) {
      if (t.isIdentifier(item.id, { name }) && item.init) {
        matches.push({ init: item.init, stmtStart: typeof stmt.start === 'number' ? stmt.start : 0 });
      }
    }
  }
  return matches.length === 1 ? matches[0] : null;
}

function patternBindsName(pattern: t.Node | null | undefined, name: string): boolean {
  if (!pattern) return false;
  if (t.isIdentifier(pattern)) return pattern.name === name;
  if (t.isAssignmentPattern(pattern)) return patternBindsName(pattern.left, name);
  if (t.isRestElement(pattern)) return patternBindsName(pattern.argument, name);
  if (t.isArrayPattern(pattern)) return pattern.elements.some(el => patternBindsName(el, name));
  if (t.isObjectPattern(pattern)) {
    return pattern.properties.some(prop =>
      t.isRestElement(prop) ? patternBindsName(prop.argument, name) : patternBindsName(prop.value, name),
    );
  }
  return false;
}

function blockDeclaresName(stmts: t.Statement[], name: string): boolean {
  for (const stmt of stmts) {
    if (t.isVariableDeclaration(stmt)) {
      if (stmt.declarations.some(d => patternBindsName(d.id, name))) return true;
    } else if ((t.isFunctionDeclaration(stmt) || t.isClassDeclaration(stmt)) && stmt.id?.name === name) {
      return true;
    }
  }
  return false;
}

function rootIdentifierOf(node: t.Node | null | undefined): string | null {
  let cur = node;
  for (let depth = 0; depth < 16 && cur; depth++) {
    if (t.isIdentifier(cur)) return cur.name;
    if (t.isMemberExpression(cur) || t.isOptionalMemberExpression(cur)) {
      cur = cur.object;
      continue;
    }
    if (
      t.isTSAsExpression(cur)
      || t.isTSSatisfiesExpression(cur)
      || t.isTSTypeAssertion(cur)
      || t.isTSNonNullExpression(cur)
      || t.isParenthesizedExpression(cur)
    ) {
      cur = cur.expression;
      continue;
    }
    break;
  }
  return null;
}

function lvalMutatesName(node: t.Node | null | undefined, name: string): boolean {
  if (!node) return false;
  if (rootIdentifierOf(node) === name) return true;
  if (t.isAssignmentPattern(node)) return lvalMutatesName(node.left, name);
  if (t.isRestElement(node)) return lvalMutatesName(node.argument, name);
  if (t.isArrayPattern(node)) return node.elements.some(el => lvalMutatesName(el, name));
  if (t.isObjectPattern(node)) {
    return node.properties.some(prop =>
      t.isRestElement(prop) ? lvalMutatesName(prop.argument, name) : lvalMutatesName(prop.value, name),
    );
  }
  return false;
}

/** Detect reassignments, property writes, deletes, mutating method calls, or helper calls targeting `name`. */
function identifierIsMutated(name: string, body: t.Statement[]): boolean {
  let mutated = false;
  const walk = (node: t.Node | null | undefined) => {
    if (!node || mutated) return;
    if (t.isFunction(node) && node.params.some(param => patternBindsName(param, name))) return;
    if (t.isBlockStatement(node) && blockDeclaresName(node.body, name)) return;
    if (t.isCatchClause(node) && patternBindsName(node.param, name)) return;

    if (t.isAssignmentExpression(node) && lvalMutatesName(node.left, name)) {
      mutated = true;
      return;
    }
    if (t.isUpdateExpression(node) && rootIdentifierOf(node.argument) === name) {
      mutated = true;
      return;
    }
    if (t.isUnaryExpression(node, { operator: 'delete' }) && rootIdentifierOf(node.argument) === name) {
      mutated = true;
      return;
    }
    if ((t.isForInStatement(node) || t.isForOfStatement(node)) && !t.isVariableDeclaration(node.left) && lvalMutatesName(node.left, name)) {
      mutated = true;
      return;
    }
    if (t.isCallExpression(node)) {
      if ((t.isMemberExpression(node.callee) || t.isOptionalMemberExpression(node.callee)) && rootIdentifierOf(node.callee.object) === name) {
        mutated = true;
        return;
      }
      if (!isDefineConfigCall(node) && node.arguments.some(arg => rootIdentifierOf(arg) === name)) {
        mutated = true;
        return;
      }
    }

    for (const key of t.VISITOR_KEYS[node.type] ?? []) {
      const value = (node as unknown as Record<string, unknown>)[key];
      if (Array.isArray(value)) {
        for (const item of value) {
          if (item && typeof item === 'object' && 'type' in item) walk(item as t.Node);
        }
      } else if (value && typeof value === 'object' && 'type' in value) {
        walk(value as t.Node);
      }
    }
  };
  for (const stmt of body) walk(stmt);
  return mutated;
}

type ConfigTargetResult =
  | { status: 'ok'; obj: t.ObjectExpression; firstUseStmtStart: number }
  | { status: 'manual'; reason: string };

function resolveConfigTarget(body: t.Statement[]): ConfigTargetResult {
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
      if (identifierIsMutated(current.name, body)) {
        return {
          status: 'manual',
          reason: `The exported config variable "${current.name}" is modified after initialization; setup cannot patch it safely.`,
        };
      }
      const binding = resolveIdentifierBinding(current.name, body);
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
  const result: ExistingGlideImport = {};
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
            result.localName = spec.local.name;
          }
        } else if (t.isImportNamespaceSpecifier(spec)) {
          result.namespaceName = spec.local.name;
        }
      }
      if (!result.localName && !result.namedImportNode && stmt.specifiers.some(s => t.isImportSpecifier(s))) {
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
              result.localName = prop.value.name;
              if (typeof stmt.end === 'number') result.cjsDeclEnd = stmt.end;
            }
          }
        } else if (t.isIdentifier(decl.id)) {
          result.namespaceName = decl.id.name;
          if (typeof stmt.end === 'number') result.cjsDeclEnd = stmt.end;
        }
      }
    }
  }
  return result;
}

function isDirectGlideCall(node: t.Expression, existing: ExistingGlideImport): boolean {
  if (!t.isCallExpression(node)) return false;
  if (existing.localName && t.isIdentifier(node.callee, { name: existing.localName })) return true;
  if (
    existing.namespaceName
    && t.isMemberExpression(node.callee)
    && !node.callee.computed
    && t.isIdentifier(node.callee.object, { name: existing.namespaceName })
    && t.isIdentifier(node.callee.property, { name: GLIDE_EXPORT_NAME })
  ) {
    return true;
  }
  return false;
}

type GlidePresence = 'present' | 'absent' | 'unresolved';

function combineGlidePresence(items: GlidePresence[]): GlidePresence {
  if (items.includes('present')) return 'present';
  if (items.includes('unresolved')) return 'unresolved';
  return 'absent';
}

/** Check whether an expression directly contributes a `glideSourceStamping()` plugin option (never descending into object methods or closures). */
function checkPluginsExprGlide(
  expr: t.Expression | null,
  body: t.Statement[],
  existing: ExistingGlideImport,
  seenIds = new Set<string>(),
): GlidePresence {
  if (!expr || (!existing.localName && !existing.namespaceName)) return 'absent';
  const node = unwrapExpression(expr);
  if (!node) return 'absent';
  if (isDirectGlideCall(node, existing)) return 'present';
  if (t.isAwaitExpression(node)) return checkPluginsExprGlide(node.argument, body, existing, seenIds);
  if (t.isArrayExpression(node)) {
    return combineGlidePresence(node.elements.map(el => {
      if (!el) return 'absent';
      const item = t.isSpreadElement(el) ? el.argument : el;
      return checkPluginsExprGlide(item, body, existing, seenIds);
    }));
  }
  if (t.isConditionalExpression(node)) {
    return combineGlidePresence([
      checkPluginsExprGlide(node.consequent, body, existing, seenIds),
      checkPluginsExprGlide(node.alternate, body, existing, seenIds),
    ]);
  }
  if (t.isLogicalExpression(node)) {
    if (node.operator === '&&') return checkPluginsExprGlide(node.right, body, existing, seenIds);
    return combineGlidePresence([
      checkPluginsExprGlide(node.left, body, existing, seenIds),
      checkPluginsExprGlide(node.right, body, existing, seenIds),
    ]);
  }
  if (t.isIdentifier(node)) {
    if (seenIds.has(node.name)) return 'absent';
    if (identifierIsMutated(node.name, body)) return 'unresolved';
    seenIds.add(node.name);
    const binding = resolveIdentifierBinding(node.name, body);
    return binding ? checkPluginsExprGlide(binding.init, body, existing, seenIds) : 'absent';
  }
  return 'absent';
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
  if (existing.localName || existing.namespaceName) return null;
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

  const last = elements[elements.length - 1];
  if (typeof last.start !== 'number' || typeof last.end !== 'number') return null;
  const multiLine = source.slice(arr.start, arr.end).includes('\n');
  if (!multiLine) {
    return [{ start: last.end, end: last.end, text: `, ${itemText}` }];
  }

  const elemIndent = lineIndentAt(source, last.start);
  const commaPos = findNextCommaOutsideComments(source, last.end, arr.end - 1);
  if (commaPos >= 0) {
    const scan = scanTrailingCommentsOnSameLine(source, commaPos + 1, arr.end - 1);
    return [{ start: scan.pos, end: scan.pos, text: `${eol}${elemIndent}${itemText},` }];
  }
  const scan = scanTrailingCommentsOnSameLine(source, last.end, arr.end - 1);
  if (!scan.consumedComment) {
    return [{ start: last.end, end: last.end, text: `,${eol}${elemIndent}${itemText}` }];
  }
  return [
    { start: last.end, end: last.end, text: ',' },
    { start: scan.pos, end: scan.pos, text: `${eol}${elemIndent}${itemText}` },
  ];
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

  const last = obj.properties[obj.properties.length - 1];
  if (typeof last.start !== 'number' || typeof last.end !== 'number') return null;
  const multiLine = source.slice(obj.start, obj.end).includes('\n');
  if (!multiLine) {
    return [{ start: last.end, end: last.end, text: `, ${propText}` }];
  }

  const propIndent = lineIndentAt(source, last.start);
  const commaPos = findNextCommaOutsideComments(source, last.end, obj.end - 1);
  if (commaPos >= 0) {
    const scan = scanTrailingCommentsOnSameLine(source, commaPos + 1, obj.end - 1);
    return [{ start: scan.pos, end: scan.pos, text: `${eol}${propIndent}${propText},` }];
  }
  const scan = scanTrailingCommentsOnSameLine(source, last.end, obj.end - 1);
  if (!scan.consumedComment) {
    return [{ start: last.end, end: last.end, text: `,${eol}${propIndent}${propText}` }];
  }
  return [
    { start: last.end, end: last.end, text: ',' },
    { start: scan.pos, end: scan.pos, text: `${eol}${propIndent}${propText}` },
  ];
}

function applySplices(source: string, edits: SpliceEdit[]): string {
  const ordered = [...edits].sort((a, b) => b.start - a.start || b.end - a.end);
  let out = source;
  for (const edit of ordered) {
    out = out.slice(0, edit.start) + edit.text + out.slice(edit.end);
  }
  return out;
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
  try {
    ast = parseTSX(source, { jsx: false });
  } catch {
    return { status: 'manual-required', reason: 'Could not parse the config file cleanly.', snippet };
  }

  const body = ast.program.body;
  const existingImport = findExistingGlideImport(body);
  const target = resolveConfigTarget(body);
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

  const callName = existingImport.localName
    ?? (existingImport.namespaceName ? `${existingImport.namespaceName}.${GLIDE_EXPORT_NAME}` : GLIDE_EXPORT_NAME);
  const callExpr = `${callName}()`;
  const eol = detectEol(source);

  let pluginSplices: SpliceEdit[] | null = null;
  let action: 'added-to-plugins' | 'created-plugins' | 'created-vite-block';

  if (kind === 'vite') {
    const pluginsLookup = lookupObjectProperty(rootObj, 'plugins');
    if (pluginsLookup.status === 'ambiguous') {
      return { status: 'manual-required', reason: pluginsLookup.reason, snippet };
    }
    if (pluginsLookup.status === 'found') {
      const pluginsVal = unwrapExpression(pluginsLookup.prop.value);
      const presence = checkPluginsExprGlide(pluginsVal, body, existingImport);
      if (presence === 'present') {
        return { status: 'already-configured' };
      }
      if (presence === 'unresolved') {
        return {
          status: 'manual-required',
          reason: 'A plugin binding in `plugins` is modified after initialization; setup cannot determine whether glideSourceStamping() is already registered.',
          snippet,
        };
      }
      if (!pluginsVal || !t.isArrayExpression(pluginsVal)) {
        return { status: 'manual-required', reason: 'The `plugins` property is not a static array literal.', snippet };
      }
      pluginSplices = buildArrayAppendSplices(source, pluginsVal, callExpr, eol);
      action = 'added-to-plugins';
    } else {
      pluginSplices = buildObjectAppendSplices(source, rootObj, `plugins: [${callExpr}]`, eol);
      action = 'created-plugins';
    }
  } else {
    const viteLookup = lookupObjectProperty(rootObj, 'vite');
    if (viteLookup.status === 'ambiguous') {
      return { status: 'manual-required', reason: viteLookup.reason, snippet };
    }
    if (viteLookup.status === 'found') {
      const viteVal = unwrapExpression(viteLookup.prop.value);
      if (!viteVal || !t.isObjectExpression(viteVal)) {
        if (viteVal && t.isIdentifier(viteVal) && !identifierIsMutated(viteVal.name, body)) {
          const viteBinding = resolveIdentifierBinding(viteVal.name, body);
          const viteObj = unwrapExpression(viteBinding?.init);
          if (viteObj && t.isObjectExpression(viteObj)) {
            const boundPlugins = lookupObjectProperty(viteObj, 'plugins');
            if (
              boundPlugins.status === 'found'
              && checkPluginsExprGlide(unwrapExpression(boundPlugins.prop.value), body, existingImport) === 'present'
            ) {
              return { status: 'already-configured' };
            }
          }
        }
        return { status: 'manual-required', reason: 'The `vite` property in Astro config is not a static object literal.', snippet };
      }
      const pluginsLookup = lookupObjectProperty(viteVal, 'plugins');
      if (pluginsLookup.status === 'ambiguous') {
        return { status: 'manual-required', reason: pluginsLookup.reason, snippet };
      }
      if (pluginsLookup.status === 'found') {
        const pluginsVal = unwrapExpression(pluginsLookup.prop.value);
        const presence = checkPluginsExprGlide(pluginsVal, body, existingImport);
        if (presence === 'present') {
          return { status: 'already-configured' };
        }
        if (presence === 'unresolved') {
          return {
            status: 'manual-required',
            reason: 'A plugin binding in `vite.plugins` is modified after initialization; setup cannot determine whether glideSourceStamping() is already registered.',
            snippet,
          };
        }
        if (!pluginsVal || !t.isArrayExpression(pluginsVal)) {
          return { status: 'manual-required', reason: 'The `vite.plugins` property is not a static array literal.', snippet };
        }
        pluginSplices = buildArrayAppendSplices(source, pluginsVal, callExpr, eol);
        action = 'added-to-plugins';
      } else {
        pluginSplices = buildObjectAppendSplices(source, viteVal, `plugins: [${callExpr}]`, eol);
        action = 'created-plugins';
      }
    } else {
      pluginSplices = buildObjectAppendSplices(source, rootObj, `vite: { plugins: [${callExpr}] }`, eol);
      action = 'created-vite-block';
    }
  }

  if (!pluginSplices) {
    return { status: 'manual-required', reason: 'Could not compute a safe splice position in the config file.', snippet };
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

// ── .gitignore matching & idempotent patching ────────────────────────────────

type GlobToken =
  | { kind: 'star' }
  | { kind: 'any' }
  | { kind: 'lit'; ch: string }
  | { kind: 'class'; negate: boolean; ranges: Array<[string, string]> };

function parseGlobTokens(pattern: string): GlobToken[] {
  const tokens: GlobToken[] = [];
  let hasUnclosedBracket = false;
  for (let i = 0; i < pattern.length; i++) {
    const ch = pattern[i];
    if (ch === '*') {
      if (tokens[tokens.length - 1]?.kind !== 'star') tokens.push({ kind: 'star' });
    } else if (ch === '?') {
      tokens.push({ kind: 'any' });
    } else if (ch === '\\') {
      tokens.push({ kind: 'lit', ch: i + 1 < pattern.length ? pattern[++i] : '\\' });
    } else if (ch === '[' && !hasUnclosedBracket) {
      let j = i + 1;
      let negate = false;
      if (j < pattern.length && (pattern[j] === '!' || pattern[j] === '^')) {
        negate = true;
        j++;
      }
      const ranges: Array<[string, string]> = [];
      const start = j;
      let closed = false;
      while (j < pattern.length) {
        if (pattern[j] === ']' && j > start) {
          closed = true;
          break;
        }
        const lo = pattern[j] === '\\' && j + 1 < pattern.length ? pattern[++j] : pattern[j];
        if (j + 2 < pattern.length && pattern[j + 1] === '-' && pattern[j + 2] !== ']') {
          j += 2;
          const hi = pattern[j] === '\\' && j + 1 < pattern.length ? pattern[++j] : pattern[j];
          ranges.push([lo, hi]);
        } else {
          ranges.push([lo, lo]);
        }
        j++;
      }
      if (closed) {
        tokens.push({ kind: 'class', negate, ranges });
        i = j;
      } else {
        hasUnclosedBracket = true;
        tokens.push({ kind: 'lit', ch: '[' });
      }
    } else {
      tokens.push({ kind: 'lit', ch });
    }
  }
  return tokens;
}

function tokenMatchesChar(tok: GlobToken, ch: string): boolean {
  if (tok.kind === 'any') return true;
  if (tok.kind === 'lit') return tok.ch === ch;
  if (tok.kind === 'class') {
    const inRange = tok.ranges.some(([lo, hi]) => ch >= lo && ch <= hi);
    return tok.negate ? !inRange : inRange;
  }
  return false;
}

function globMatch(pattern: string, text: string): boolean {
  const tokens = parseGlobTokens(pattern);
  let p = 0;
  let ti = 0;
  let star = -1;
  let match = 0;
  while (ti < text.length) {
    if (p < tokens.length && tokens[p].kind !== 'star' && tokenMatchesChar(tokens[p], text[ti])) {
      p++;
      ti++;
    } else if (p < tokens.length && tokens[p].kind === 'star') {
      star = p++;
      match = ti;
    } else if (star !== -1) {
      p = star + 1;
      ti = ++match;
    } else {
      return false;
    }
  }
  while (p < tokens.length && tokens[p].kind === 'star') p++;
  return p === tokens.length;
}

function stripTrailingUnescapedSpaces(rawLine: string): string {
  let end = rawLine.length;
  while (end > 0 && rawLine[end - 1] === ' ') end--;
  if (end === rawLine.length) return rawLine;
  let backslashes = 0;
  for (let i = end - 1; i >= 0 && rawLine[i] === '\\'; i--) backslashes++;
  return backslashes % 2 === 1 ? rawLine.slice(0, end + 1) : rawLine.slice(0, end);
}

function matchesRootFilename(pattern: string, filename: string): boolean {
  if (!pattern || pattern.endsWith('/')) return false;
  let normalized = pattern.startsWith('/') ? pattern.slice(1) : pattern;
  while (normalized.startsWith('**/')) normalized = normalized.slice(3);
  if (!normalized || normalized.includes('/')) return false;
  return globMatch(normalized, filename);
}

/** Whether a `.gitignore` file currently ignores `glide-components.json` at the project root. */
export function isGlideRegistryIgnored(gitignoreContent: string): boolean {
  let ignored = false;
  for (const rawLine of gitignoreContent.split(/\r?\n/)) {
    const line = stripTrailingUnescapedSpaces(rawLine);
    if (!line || line.trim() === '' || line.startsWith('#')) continue;
    const negated = line.startsWith('!');
    const pattern = negated ? line.slice(1) : line;
    if (matchesRootFilename(pattern, REGISTRY_FILE)) {
      ignored = !negated;
    }
  }
  return ignored;
}

/** Idempotently append `glide-components.json` to `.gitignore` content, preserving line endings. */
export function patchGitignoreContent(gitignoreContent: string | null): GitignorePatchResult {
  if (gitignoreContent !== null && isGlideRegistryIgnored(gitignoreContent)) {
    return { status: 'already-ignored' };
  }
  if (!gitignoreContent || gitignoreContent.length === 0) {
    return { status: 'updated', content: `${REGISTRY_FILE}\n` };
  }
  const eol = detectEol(gitignoreContent);
  const separator = gitignoreContent.endsWith('\n') ? '' : eol;
  return { status: 'updated', content: `${gitignoreContent}${separator}${REGISTRY_FILE}${eol}` };
}
