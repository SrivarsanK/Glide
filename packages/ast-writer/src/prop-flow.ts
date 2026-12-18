/**
 * Property-sensitive Must-Flow def-use analysis for React component props.
 * Anchors resolution exclusively to an enclosing component's first parameter
 * (`params[0]`) and tracks `className` forwarding and rest-spread exclusions.
 */

import traverseModule, { type Binding, type NodePath, type Scope } from '@babel/traverse';
import * as t from '@babel/types';
import { parseTSX, type ExternalSymbolResolver } from '@srivarsank/core';

type TraverseFn = typeof traverseModule.default;
const traverse = ((traverseModule as unknown as { default?: TraverseFn }).default ?? traverseModule) as unknown as TraverseFn;

interface LoadedExternalAst {
  ast: t.File;
  onMutate?: () => void;
}

export interface CvaResolutionContext {
  resolveExternalSymbol?: ExternalSymbolResolver;
  loadExternalAst?: (file: string, source: string) => LoadedExternalAst;
}

export type CvaDefinitionResult =
  | {
      kind: 'resolved';
      call: t.CallExpression;
      usedElsewhere: boolean;
      externalFile?: string;
      chainFiles?: string[];
      scope?: PropScope;
      onMutate?: () => void;
    }
  | { kind: 'blocked'; reason: string };

const MAX_HOPS = 6;
const MUTATING_OBJECT_CALLS = new Set(['assign', 'defineProperty', 'defineProperties']);
const MUTATING_REFLECT_CALLS = new Set(['set', 'deleteProperty', 'defineProperty']);

export const CLASS_HELPERS = new Set(['cn', 'clsx', 'cx', 'classnames', 'classNames', 'twMerge', 'twJoin']);

/** Scope lookup interface used by AST class-expression and prop-flow helpers. */
export interface PropScope {
  getBinding(name: string): Binding | undefined;
}

export type PropOrigin =
  | { kind: 'whole-props' }
  | { kind: 'rest-props'; omitted: ReadonlySet<string> }
  | { kind: 'prop'; name: string; defaultValue?: string | number | boolean; hasDynamicDefault?: boolean }
  | { kind: 'class-passthrough' }
  | { kind: 'unknown' };

export type CvaCallValue =
  | { kind: 'literal'; value: string | number | boolean }
  | { kind: 'null' }
  | { kind: 'undefined' }
  | Extract<PropOrigin, { kind: 'prop' }>
  | { kind: 'unknown' };

export interface ComponentPropContext {
  paramOrigins: Map<Binding, PropOrigin>;
}

export type CallSiteField =
  | { kind: 'absent' }
  | { kind: 'expr'; expr: t.Expression }
  | { kind: 'props'; before: CallSiteField }
  | { kind: 'unknown' };

export type SpreadClassification = 'omits' | 'props' | 'unknown';

interface PatternPropBinding {
  key: string;
  binding: Binding;
  defaultValue?: string | number | boolean;
  hasDynamicDefault?: boolean;
}

interface PatternBindings {
  props: PatternPropBinding[];
  rest: { binding: Binding; omitted: Set<string> } | null;
  hasComputedKey: boolean;
}

/** Unwrap TypeScript type casts, non-null assertions, and parentheses around an AST node. */
export function unwrapTS(node: t.Node | null | undefined): t.Node | null {
  let cur = node ?? null;
  while (
    t.isTSAsExpression(cur)
    || t.isTSSatisfiesExpression(cur)
    || t.isTSTypeAssertion(cur)
    || t.isTSNonNullExpression(cur)
    || t.isParenthesizedExpression(cur)
  ) {
    cur = cur.expression;
  }
  return cur;
}

/** Static property key name for an ObjectProperty, or `null` for computed/unsupported keys. */
export function propertyName(prop: t.ObjectProperty): string | null {
  if (prop.computed) return null;
  if (t.isIdentifier(prop.key)) return prop.key.name;
  if (t.isStringLiteral(prop.key)) return prop.key.value;
  if (t.isNumericLiteral(prop.key)) return String(prop.key.value);
  return null;
}

/**
 * Analyze object literal properties left-to-right: `effective` drops entries shadowed by
 * duplicates, spreads, or computed keys, while `overwritten` records keys replaced by a later literal key.
 */
export function analyzeObjectProperties(obj: t.ObjectExpression): {
  effective: Map<string, t.ObjectProperty>;
  overwritten: Set<t.ObjectProperty>;
} {
  const effective = new Map<string, t.ObjectProperty>();
  const lastByKey = new Map<string, t.ObjectProperty>();
  const overwritten = new Set<t.ObjectProperty>();
  for (const prop of obj.properties) {
    if (!t.isObjectProperty(prop) || prop.computed) {
      effective.clear();
      continue;
    }
    const key = propertyName(prop);
    if (key === null) {
      effective.clear();
      continue;
    }
    const prev = lastByKey.get(key);
    if (prev) overwritten.add(prev);
    lastByKey.set(key, prop);
    effective.set(key, prop);
  }
  return { effective, overwritten };
}

/**
 * Effective static properties of an object literal left-to-right, discarding entries
 * shadowed by duplicate keys or later spreads/computed properties.
 */
export function effectiveObjectProperties(obj: t.ObjectExpression): Map<string, t.ObjectProperty> {
  return analyzeObjectProperties(obj).effective;
}

function isCvaCallee(callee: t.Node | null | undefined, scope?: PropScope): boolean {
  const inner = unwrapTS(callee);
  if (!t.isIdentifier(inner)) return false;
  const binding = scope?.getBinding(inner.name);
  if (!binding) return inner.name === 'cva';
  if (binding.path.isImportSpecifier() && binding.path.parentPath?.isImportDeclaration()) {
    const source = binding.path.parentPath.node.source.value;
    if (source !== 'class-variance-authority' && source !== 'cva') return false;
    const imported = binding.path.node.imported;
    const importedName = t.isIdentifier(imported) ? imported.name : imported.value;
    return importedName === 'cva';
  }
  if (binding.path.isImportDefaultSpecifier() && binding.path.parentPath?.isImportDeclaration()) {
    const source = binding.path.parentPath.node.source.value;
    return source === 'cva' || source === 'class-variance-authority';
  }
  return false;
}

function bindingCvaCall(binding: Binding | undefined, scope: PropScope): t.CallExpression | null {
  if (!binding?.constant) return null;
  const decl = binding.path.node;
  if (!t.isVariableDeclarator(decl)) return null;
  const init = unwrapTS(decl.init);
  return t.isCallExpression(init) && isCvaCallee(init.callee, scope) ? init : null;
}

function findExportedCvaInAst(
  ast: t.File,
  exportName: string,
  onMutate?: () => void,
): { call: t.CallExpression; scope: Scope; onMutate?: () => void } | null {
  let programPath: NodePath<t.Program> | null = null;
  traverse(ast, {
    Program(p: NodePath<t.Program>) {
      programPath = p;
      p.stop();
    },
  });
  if (!programPath) return null;
  const scope = (programPath as NodePath<t.Program>).scope;

  let call: t.CallExpression | null = null;
  for (const stmt of ast.program.body) {
    if (exportName === 'default' && t.isExportDefaultDeclaration(stmt)) {
      const decl = unwrapTS(stmt.declaration);
      if (t.isIdentifier(decl)) {
        call = bindingCvaCall(scope.getBinding(decl.name), scope);
      } else if (t.isCallExpression(decl) && isCvaCallee(decl.callee, scope)) {
        call = decl;
      }
      if (call) break;
    } else if (t.isExportNamedDeclaration(stmt) && stmt.exportKind !== 'type' && !stmt.source) {
      if (exportName !== 'default' && t.isVariableDeclaration(stmt.declaration)) {
        for (const d of stmt.declaration.declarations) {
          if (!t.isIdentifier(d.id, { name: exportName })) continue;
          call = bindingCvaCall(scope.getBinding(exportName), scope);
          if (call) break;
        }
        if (call) break;
      }
      for (const spec of stmt.specifiers) {
        if (!t.isExportSpecifier(spec) || spec.exportKind === 'type') continue;
        const exported = t.isIdentifier(spec.exported) ? spec.exported.name : spec.exported.value;
        if (exported !== exportName) continue;
        call = bindingCvaCall(scope.getBinding(spec.local.name), scope);
        if (call) break;
      }
      if (call) break;
    }
  }

  return call ? { call, scope, onMutate } : null;
}

/** The `cva(base, config)` call a same-file constant or resolved import is bound to. */
export function cvaDefinition(
  name: string,
  scope?: PropScope,
  external?: CvaResolutionContext,
  fromFile?: string,
): CvaDefinitionResult | null {
  const binding = scope?.getBinding(name);
  if (!binding) return null;
  const node = binding.path.node;
  if (t.isVariableDeclarator(node)) {
    if (!binding.constant) return null;
    const declScope = binding.scope;
    const init = unwrapTS(node.init);
    if (!t.isCallExpression(init) || !isCvaCallee(init.callee, declScope)) return null;
    // `VariantProps<typeof buttonVariants>` names the type only; every other reference, export included, uses the classes.
    const uses = binding.referencePaths.filter(ref => !ref.parentPath?.isTSTypeQuery());
    const exported = !!binding.path.parentPath?.parentPath?.isExportNamedDeclaration()
      || binding.referencePaths.some(ref => ref.parentPath?.isExportSpecifier() || ref.parentPath?.isExportDefaultDeclaration());
    return { kind: 'resolved', call: init, usedElsewhere: exported || uses.length !== 1, scope: declScope };
  }
  if (!external?.resolveExternalSymbol) return null;
  if ((binding.path.isImportSpecifier() || binding.path.isImportDefaultSpecifier()) && binding.path.parentPath?.isImportDeclaration()) {
    const specifier = binding.path.parentPath.node.source.value;
    if (specifier === 'class-variance-authority' || specifier === 'cva') return null;
    const importedName = binding.path.isImportDefaultSpecifier()
      ? 'default'
      : t.isIdentifier(binding.path.node.imported)
        ? binding.path.node.imported.name
        : binding.path.node.imported.value;
    const res = external.resolveExternalSymbol(specifier, importedName, fromFile);
    if (!res) return null;
    if (res.kind === 'blocked') return { kind: 'blocked', reason: res.reason };
    const loaded = external.loadExternalAst
      ? external.loadExternalAst(res.file, res.source)
      : { ast: parseTSX(res.source, { filePath: res.file }) };
    const found = findExportedCvaInAst(loaded.ast, res.exportName, loaded.onMutate);
    if (!found) return null;
    return {
      kind: 'resolved',
      call: found.call,
      usedElsewhere: true,
      externalFile: res.file,
      ...(res.chainFiles?.length ? { chainFiles: res.chainFiles } : {}),
      scope: found.scope,
      ...(found.onMutate ? { onMutate: found.onMutate } : {}),
    };
  }
  return null;
}

function staticMemberName(node: t.MemberExpression): string | null {
  if (!node.computed && t.isIdentifier(node.property)) return node.property.name;
  if (node.computed && t.isStringLiteral(node.property)) return node.property.value;
  return null;
}

function isTSWrapperPath(path: NodePath): boolean {
  return path.isTSAsExpression()
    || path.isTSSatisfiesExpression()
    || path.isTSTypeAssertion()
    || path.isTSNonNullExpression()
    || path.isParenthesizedExpression();
}

function skipWrapperParents(path: NodePath): NodePath {
  let cur = path;
  while (cur.parentPath && isTSWrapperPath(cur.parentPath)) {
    cur = cur.parentPath;
  }
  return cur;
}

function isWrapperCallee(callee: t.Expression | t.V8IntrinsicIdentifier): boolean {
  const inner = unwrapTS(callee);
  if (t.isIdentifier(inner)) return inner.name === 'forwardRef' || inner.name === 'memo';
  if (t.isMemberExpression(inner) && !inner.computed && t.isIdentifier(inner.object, { name: 'React' })
    && t.isIdentifier(inner.property)) {
    return inner.property.name === 'forwardRef' || inner.property.name === 'memo';
  }
  return false;
}

function candidateComponentInfo(fnPath: NodePath<t.Function>): {
  names: Set<string>;
  qualifies: boolean;
} {
  const names = new Set<string>();
  let isReactWrapper = false;
  let isExportDefault = false;

  if ((fnPath.isFunctionDeclaration() || fnPath.isFunctionExpression()) && fnPath.node.id) {
    names.add(fnPath.node.id.name);
  }

  let cur: NodePath = skipWrapperParents(fnPath);
  while (cur.parentPath) {
    const parent = cur.parentPath;
    if (parent.isCallExpression() && parent.node.arguments[0] === cur.node && isWrapperCallee(parent.node.callee)) {
      isReactWrapper = true;
      cur = skipWrapperParents(parent);
      continue;
    }
    if (parent.isVariableDeclarator() && parent.node.init === cur.node && t.isIdentifier(parent.node.id)) {
      names.add(parent.node.id.name);
    } else if (parent.isExportDefaultDeclaration() && parent.node.declaration === cur.node) {
      isExportDefault = true;
    }
    break;
  }

  const hasUpperName = [...names].some(name => /^[A-Z]/.test(name));
  return { names, qualifies: isReactWrapper || isExportDefault || hasUpperName };
}

function findEnclosingComponent(
  elementPath: NodePath<t.JSXElement>,
  componentName?: string,
): NodePath<t.Function> | null {
  const candidates: Array<{ fn: NodePath<t.Function>; names: Set<string> }> = [];
  let cur: NodePath | null = elementPath.parentPath;
  while (cur) {
    if (cur.isFunction()) {
      const info = candidateComponentInfo(cur);
      if (info.qualifies) candidates.push({ fn: cur, names: info.names });
    }
    cur = cur.parentPath;
  }
  if (!candidates.length) return null;
  if (componentName) {
    const matched = candidates.find(candidate => candidate.names.has(componentName));
    if (matched) return matched.fn;
    return candidates.length === 1 ? candidates[0].fn : null;
  }
  return candidates[0].fn;
}

function isWriteTarget(path: NodePath): boolean {
  let cur = skipWrapperParents(path);
  while (cur.parentPath) {
    const parent = cur.parentPath;
    if (parent.isAssignmentExpression()) return parent.node.left === cur.node;
    if (parent.isUpdateExpression()) return true;
    if (parent.isUnaryExpression({ operator: 'delete' })) return true;
    if (parent.isForInStatement() || parent.isForOfStatement()) return parent.node.left === cur.node;
    if (parent.isArrayPattern() || parent.isRestElement()) {
      cur = skipWrapperParents(parent);
      continue;
    }
    if (parent.isAssignmentPattern()) {
      if (parent.node.left !== cur.node) return false;
      cur = skipWrapperParents(parent);
      continue;
    }
    if (parent.isObjectProperty() && parent.node.value === cur.node && parent.parentPath?.isObjectPattern()) {
      cur = skipWrapperParents(parent.parentPath);
      continue;
    }
    return false;
  }
  return false;
}

/** Require an immutable const/param binding with no direct or aliased writes; assignment aliases (p = props) and helper calls (strip(props)) stay a known limit. */
function isSafeImmutableBinding(binding: Binding | undefined, checked = new Set<Binding>()): boolean {
  if (!binding) return false;
  if (checked.has(binding)) return true;
  if ((binding.kind !== 'const' && binding.kind !== 'param') || binding.constant !== true) return false;
  checked.add(binding);

  for (const ref of binding.referencePaths) {
    const wrapped = skipWrapperParents(ref);
    const child = wrapped.node;
    const parent = wrapped.parentPath;
    if (!parent) continue;
    if (isWriteTarget(wrapped)) return false;
    if (parent.isMemberExpression() && parent.node.object === child && isWriteTarget(parent)) return false;
    if (parent.isCallExpression() && parent.node.arguments[0] === child) {
      const callee = unwrapTS(parent.node.callee);
      if (t.isMemberExpression(callee) && !callee.computed && t.isIdentifier(callee.object) && t.isIdentifier(callee.property)) {
        if (callee.object.name === 'Object' && MUTATING_OBJECT_CALLS.has(callee.property.name)) return false;
        if (callee.object.name === 'Reflect' && MUTATING_REFLECT_CALLS.has(callee.property.name)) return false;
      }
    }
    if (parent.isVariableDeclarator() && parent.node.init === child && t.isIdentifier(parent.node.id)) {
      const aliasBinding = parent.scope.getBinding(parent.node.id.name);
      if (!isSafeImmutableBinding(aliasBinding, checked)) return false;
    }
  }
  return true;
}

function readPatternBindings(pattern: t.ObjectPattern, scope: Scope): PatternBindings {
  let hasComputedKey = false;
  const staticKeys = new Set<string>();
  const propEntries: Array<{ key: string; value: t.Node }> = [];
  let restTarget: t.Identifier | null = null;

  for (const prop of pattern.properties) {
    if (t.isObjectProperty(prop)) {
      if (prop.computed) {
        hasComputedKey = true;
        continue;
      }
      const key = propertyName(prop);
      if (!key) continue;
      staticKeys.add(key);
      propEntries.push({ key, value: prop.value });
    } else if (t.isRestElement(prop) && t.isIdentifier(prop.argument)) {
      restTarget = prop.argument;
    }
  }

  const props: PatternPropBinding[] = [];
  for (const { key, value } of propEntries) {
    let target = value;
    let defaultValue: string | number | boolean | undefined;
    let hasDynamicDefault = false;
    if (t.isAssignmentPattern(target)) {
      const fallback = unwrapTS(target.right);
      if (t.isStringLiteral(fallback) || t.isNumericLiteral(fallback) || t.isBooleanLiteral(fallback)) {
        defaultValue = fallback.value;
      } else {
        hasDynamicDefault = true;
      }
      target = target.left;
    }
    if (!t.isIdentifier(target)) continue;
    const binding = scope.getBinding(target.name);
    if (!binding) continue;
    props.push({
      key,
      binding,
      ...(defaultValue !== undefined ? { defaultValue } : {}),
      ...(hasDynamicDefault ? { hasDynamicDefault: true } : {}),
    });
  }

  const restBinding = restTarget ? scope.getBinding(restTarget.name) : undefined;
  return {
    props,
    rest: restBinding ? { binding: restBinding, omitted: staticKeys } : null,
    hasComputedKey,
  };
}

/** Build the prop-origin environment anchored exclusively to the enclosing React component's `params[0]`. */
export function createComponentPropContext(
  elementPath: NodePath<t.JSXElement>,
  componentName?: string,
): ComponentPropContext | null {
  const fnPath = findEnclosingComponent(elementPath, componentName);
  if (!fnPath || fnPath.node.params.length === 0) return null;

  const rawParam = fnPath.node.params[0];
  const paramPattern = t.isAssignmentPattern(rawParam) ? rawParam.left : rawParam;
  if (t.isRestElement(paramPattern)) return null;

  const paramOrigins = new Map<Binding, PropOrigin>();
  if (t.isIdentifier(paramPattern)) {
    const binding = fnPath.scope.getBinding(paramPattern.name);
    if (binding && isSafeImmutableBinding(binding)) paramOrigins.set(binding, { kind: 'whole-props' });
  } else if (t.isObjectPattern(paramPattern)) {
    const parsed = readPatternBindings(paramPattern, fnPath.scope);
    for (const entry of parsed.props) {
      if (!isSafeImmutableBinding(entry.binding)) continue;
      paramOrigins.set(entry.binding, {
        kind: 'prop',
        name: entry.key,
        ...(entry.defaultValue !== undefined ? { defaultValue: entry.defaultValue } : {}),
        ...(entry.hasDynamicDefault ? { hasDynamicDefault: true } : {}),
      });
    }
    if (parsed.rest && isSafeImmutableBinding(parsed.rest.binding)) {
      paramOrigins.set(
        parsed.rest.binding,
        parsed.hasComputedKey ? { kind: 'unknown' } : { kind: 'rest-props', omitted: parsed.rest.omitted },
      );
    }
  }
  return { paramOrigins };
}

/** Walk a `cva` call argument left-to-right to find the last writer of `key`. */
export function callSiteField(
  callArg: t.Node | null | undefined,
  key: string,
  classifySpread: (arg: t.Expression) => SpreadClassification,
): CallSiteField {
  const arg = unwrapTS(callArg);
  if (!arg) return { kind: 'absent' };
  if (!t.isObjectExpression(arg)) {
    if (!t.isExpression(arg)) return { kind: 'unknown' };
    const cls = classifySpread(arg);
    if (cls === 'omits') return { kind: 'absent' };
    if (cls === 'props') return { kind: 'props', before: { kind: 'absent' } };
    return { kind: 'unknown' };
  }

  let state: CallSiteField = { kind: 'absent' };
  for (const prop of arg.properties) {
    if (t.isSpreadElement(prop)) {
      const cls = classifySpread(prop.argument);
      if (cls === 'omits') continue;
      state = cls === 'props' ? { kind: 'props', before: state } : { kind: 'unknown' };
    } else if (t.isObjectProperty(prop)) {
      if (prop.computed) {
        state = { kind: 'unknown' };
      } else if (propertyName(prop) === key) {
        state = t.isExpression(prop.value) ? { kind: 'expr', expr: prop.value } : { kind: 'unknown' };
      }
    } else {
      state = { kind: 'unknown' };
    }
  }
  return state;
}

function isClassOrigin(origin: PropOrigin): boolean {
  return (origin.kind === 'prop' && origin.name === 'className') || origin.kind === 'class-passthrough';
}

function isWhitespaceBoundedInterpolation(quasis: t.TemplateElement[], index: number): boolean {
  const prev = quasis[index]?.value.cooked ?? quasis[index]?.value.raw ?? '';
  const next = quasis[index + 1]?.value.cooked ?? quasis[index + 1]?.value.raw ?? '';
  return (prev === '' || /\s$/.test(prev)) && (next === '' || /^\s/.test(next));
}

/** Trace a value expression backward to its `PropOrigin` inside `ctx`. */
export function resolvePropOrigin(
  expression: t.Node | null | undefined,
  scope: PropScope,
  ctx: ComponentPropContext,
  allowClassPassthrough = false,
  external?: CvaResolutionContext,
): PropOrigin {
  const trace = (node: t.Node | null | undefined, curScope: PropScope, hops: number, visited: Set<Binding>): PropOrigin => {
    if (hops > MAX_HOPS) return { kind: 'unknown' };
    const expr = unwrapTS(node);
    if (!expr) return { kind: 'unknown' };

    if (t.isIdentifier(expr)) {
      const binding = curScope.getBinding(expr.name);
      if (!binding) return { kind: 'unknown' };
      const direct = ctx.paramOrigins.get(binding);
      if (direct) return direct;
      if (visited.has(binding) || !isSafeImmutableBinding(binding)) return { kind: 'unknown' };
      const decl = binding.path.node;
      if (!t.isVariableDeclarator(decl) || !decl.init) return { kind: 'unknown' };
      const nextVisited = new Set(visited);
      nextVisited.add(binding);
      const initOrigin = trace(decl.init, binding.path.scope, hops + 1, nextVisited);
      if (t.isIdentifier(decl.id, { name: expr.name })) return initOrigin;
      if (!t.isObjectPattern(decl.id)) return { kind: 'unknown' };
      if (initOrigin.kind !== 'whole-props' && initOrigin.kind !== 'rest-props') return { kind: 'unknown' };

      const parsed = readPatternBindings(decl.id, binding.path.scope);
      const propEntry = parsed.props.find(entry => entry.binding === binding);
      if (propEntry) {
        if (initOrigin.kind === 'rest-props' && initOrigin.omitted.has(propEntry.key)) return { kind: 'unknown' };
        return {
          kind: 'prop',
          name: propEntry.key,
          ...(propEntry.defaultValue !== undefined ? { defaultValue: propEntry.defaultValue } : {}),
          ...(propEntry.hasDynamicDefault ? { hasDynamicDefault: true } : {}),
        };
      }
      if (parsed.rest?.binding === binding && !parsed.hasComputedKey) {
        const omitted = new Set(initOrigin.kind === 'rest-props' ? initOrigin.omitted : []);
        for (const key of parsed.rest.omitted) omitted.add(key);
        return { kind: 'rest-props', omitted };
      }
      return { kind: 'unknown' };
    }

    if (t.isMemberExpression(expr)) {
      const keyName = staticMemberName(expr);
      if (!keyName) return { kind: 'unknown' };
      const objOrigin = trace(expr.object, curScope, hops + 1, visited);
      if (objOrigin.kind === 'whole-props') return { kind: 'prop', name: keyName };
      if (objOrigin.kind === 'rest-props' && !objOrigin.omitted.has(keyName)) return { kind: 'prop', name: keyName };
      return { kind: 'unknown' };
    }

    if (!allowClassPassthrough) return { kind: 'unknown' };

    if (t.isTemplateLiteral(expr)) {
      for (let i = 0; i < expr.expressions.length; i++) {
        if (!isWhitespaceBoundedInterpolation(expr.quasis, i)) continue;
        if (isClassOrigin(trace(expr.expressions[i], curScope, hops + 1, visited))) {
          return { kind: 'class-passthrough' };
        }
      }
      return { kind: 'unknown' };
    }

    if (t.isArrayExpression(expr)) {
      for (const el of expr.elements) {
        if (!el || t.isSpreadElement(el)) continue;
        if (isClassOrigin(trace(el, curScope, hops + 1, visited))) return { kind: 'class-passthrough' };
      }
      return { kind: 'unknown' };
    }

    if (t.isCallExpression(expr) && t.isIdentifier(expr.callee)) {
      if (CLASS_HELPERS.has(expr.callee.name)) {
        for (const arg of expr.arguments) {
          if (t.isSpreadElement(arg) || t.isObjectExpression(arg)) continue;
          if (isClassOrigin(trace(arg, curScope, hops + 1, visited))) return { kind: 'class-passthrough' };
        }
        return { kind: 'unknown' };
      }
      const def = cvaDefinition(expr.callee.name, curScope, external);
      if (def?.kind === 'resolved') {
        for (const key of ['class', 'className'] as const) {
          const field = callSiteField(expr.arguments[0], key, arg => {
            const origin = trace(arg, curScope, hops + 1, visited);
            if (origin.kind === 'whole-props') return 'props';
            if (origin.kind === 'rest-props') return origin.omitted.has(key) ? 'omits' : 'props';
            return 'unknown';
          });
          if (field.kind === 'props' && key === 'className') return { kind: 'class-passthrough' };
          if (field.kind === 'expr' && isClassOrigin(trace(field.expr, curScope, hops + 1, visited))) {
            return { kind: 'class-passthrough' };
          }
        }
      }
      return { kind: 'unknown' };
    }

    return { kind: 'unknown' };
  };

  return trace(expression, scope, 0, new Set());
}

/**
 * Determine whether a component's incoming `className` reaches `elementPath` on all code paths.
 * Scans attributes right-to-left so a later overriding attribute or unstripped spread takes precedence.
 */
export function elementForwardsClassName(
  elementPath: NodePath<t.JSXElement>,
  componentName?: string,
  external?: CvaResolutionContext,
): boolean {
  const ctx = createComponentPropContext(elementPath, componentName);
  if (!ctx) return false;
  const attributes = elementPath.get('openingElement').get('attributes');
  for (let i = attributes.length - 1; i >= 0; i--) {
    const attr = attributes[i];
    if (attr.isJSXAttribute() && t.isJSXIdentifier(attr.node.name, { name: 'className' })) {
      if (!t.isJSXExpressionContainer(attr.node.value) || t.isJSXEmptyExpression(attr.node.value.expression)) {
        return false;
      }
      return isClassOrigin(resolvePropOrigin(attr.node.value.expression, attr.scope, ctx, true, external));
    }
    if (attr.isJSXSpreadAttribute()) {
      const origin = resolvePropOrigin(attr.node.argument, attr.scope, ctx, false, external);
      if (origin.kind === 'whole-props') return true;
      if (origin.kind === 'rest-props') {
        if (!origin.omitted.has('className')) return true;
        // Stripped rest does not overwrite an earlier explicit className attribute.
        continue;
      }
      return false;
    }
  }
  return false;
}

/**
 * Whether a spread argument traces cleanly through immutable bindings from a rest pattern
 * that statically destructured `name` out, guaranteeing the spread cannot supply `name`.
 */
export function spreadOmitsProp(argument: t.Expression, name: string, scope?: PropScope): boolean {
  const visited = new Set<Binding>();

  const tracesOmitted = (node: t.Node | null | undefined, curScope: PropScope | undefined, hops: number): boolean => {
    if (hops > MAX_HOPS || !curScope) return false;
    const expr = unwrapTS(node);
    if (!t.isIdentifier(expr)) return false;
    const binding = curScope.getBinding(expr.name);
    if (!binding || visited.has(binding) || !isSafeImmutableBinding(binding)) return false;
    visited.add(binding);

    const rawNode = binding.path.node;
    let pattern: t.Node | null = null;
    let nextInit: t.Expression | null = null;
    if (t.isVariableDeclarator(rawNode)) {
      if (!rawNode.init) return false;
      if (t.isIdentifier(rawNode.id, { name: expr.name })) {
        return tracesOmitted(rawNode.init, binding.path.scope, hops + 1);
      }
      pattern = rawNode.id;
      nextInit = rawNode.init;
    } else {
      pattern = t.isAssignmentPattern(rawNode) ? rawNode.left : rawNode;
    }
    if (!t.isObjectPattern(pattern)) return false;

    const parsed = readPatternBindings(pattern, binding.path.scope);
    if (!parsed.rest || parsed.rest.binding !== binding || parsed.hasComputedKey) return false;
    if (parsed.rest.omitted.has(name)) return true;
    return nextInit ? tracesOmitted(nextInit, binding.path.scope, hops + 1) : false;
  };

  return tracesOmitted(argument, scope, 0);
}

/** Resolve an argument expression in a `cva({...})` call to a literal, null/undefined, or component prop source. */
export function resolveCvaCallValue(
  expression: t.Expression,
  scope: PropScope,
  ctx: ComponentPropContext | null,
): CvaCallValue {
  const unwrapped = unwrapTS(expression);
  if (!unwrapped) return { kind: 'unknown' };
  if (t.isStringLiteral(unwrapped) || t.isNumericLiteral(unwrapped) || t.isBooleanLiteral(unwrapped)) {
    return { kind: 'literal', value: unwrapped.value };
  }
  if (t.isNullLiteral(unwrapped)) return { kind: 'null' };
  if (t.isIdentifier(unwrapped, { name: 'undefined' })) return { kind: 'undefined' };
  if (!ctx) return { kind: 'unknown' };
  const origin = resolvePropOrigin(unwrapped, scope, ctx, false);
  return origin.kind === 'prop' ? origin : { kind: 'unknown' };
}
