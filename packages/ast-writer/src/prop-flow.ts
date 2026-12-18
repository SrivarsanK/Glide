/**
 * Property-sensitive Must-Flow def-use analysis for React component props.
 * Anchors resolution exclusively to an enclosing component's first parameter
 * (`params[0]`) and tracks `className` forwarding and rest-spread exclusions.
 */

import type { NodePath } from '@babel/traverse';
import * as t from '@babel/types';
import { CLASS_HELPERS, cvaDefinition, propertyName, type BindingScope } from './class-expression.js';

const MAX_HOPS = 6;
const MUTATING_OBJECT_CALLS = new Set(['assign', 'defineProperty', 'defineProperties']);
const MUTATING_REFLECT_CALLS = new Set(['set', 'deleteProperty', 'defineProperty']);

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
  | { kind: 'prop'; name: string; defaultValue?: string | number | boolean; hasDynamicDefault?: boolean }
  | { kind: 'unknown' };

export interface ComponentPropContext {
  paramOrigins: Map<any, PropOrigin>;
}

function unwrapTS(node: t.Node | null | undefined): t.Node | null {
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

function staticMemberName(node: t.MemberExpression): string | null {
  if (!node.computed && t.isIdentifier(node.property)) return node.property.name;
  if (node.computed && t.isStringLiteral(node.property)) return node.property.value;
  return null;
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

  if (fnPath.isFunctionDeclaration() && fnPath.node.id) {
    names.add(fnPath.node.id.name);
  } else if (fnPath.isFunctionExpression() && fnPath.node.id) {
    names.add(fnPath.node.id.name);
  }

  let cur: NodePath<t.Node> = fnPath;
  while (cur.parentPath) {
    const parent = cur.parentPath;
    if (parent.isTSAsExpression() || parent.isTSSatisfiesExpression()
      || parent.isTSTypeAssertion() || parent.isParenthesizedExpression()) {
      cur = parent;
      continue;
    }
    if (parent.isCallExpression() && parent.node.arguments[0] === cur.node && isWrapperCallee(parent.node.callee)) {
      isReactWrapper = true;
      cur = parent;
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
  let cur: NodePath<t.Node> | null = elementPath.parentPath;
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
  }
  return candidates[0].fn;
}

/** Skip TS wrapper/parenthesis paths when checking how a reference is used by its parent. */
function skipWrapperParents(ref: NodePath): { child: t.Node; parent: NodePath | null } {
  let child: t.Node = ref.node;
  let parent: NodePath | null = ref.parentPath;
  while (parent && (parent.isTSAsExpression() || parent.isTSSatisfiesExpression()
    || parent.isTSTypeAssertion() || parent.isTSNonNullExpression() || parent.isParenthesizedExpression())) {
    child = parent.node;
    parent = parent.parentPath;
  }
  return { child, parent };
}

/** Require an immutable `const` or `param` binding with no direct or aliased in-place mutations. */
function isSafeImmutableBinding(binding: any, checked = new Set<any>()): boolean {
  if (!binding) return false;
  if (checked.has(binding)) return true;
  if ((binding.kind !== 'const' && binding.kind !== 'param') || binding.constant !== true) return false;
  checked.add(binding);

  for (const ref of binding.referencePaths ?? []) {
    const { child, parent } = skipWrapperParents(ref);
    if (!parent) continue;
    if (parent.isAssignmentExpression() && parent.node.left === child) return false;
    if (parent.isUpdateExpression()) return false;
    if (parent.isMemberExpression() && parent.node.object === child) {
      const grand = parent.parentPath;
      if (grand?.isAssignmentExpression() && grand.node.left === parent.node) return false;
      if (grand?.isUpdateExpression()) return false;
      if (grand?.isUnaryExpression({ operator: 'delete' })) return false;
    }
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

function readPatternBindings(
  pattern: t.ObjectPattern,
  scope: any,
  checkBinding: (binding: any) => boolean,
  onProp: (keyName: string, targetName: string, info: { defaultValue?: string | number | boolean; hasDynamicDefault?: boolean }) => void,
  onRest: (restName: string, omitted: Set<string>, hasComputedKey: boolean) => void,
): void {
  const hasComputedKey = pattern.properties.some(prop => t.isObjectProperty(prop) && prop.computed);
  const staticKeys = new Set<string>();
  const propEntries: Array<{ keyName: string; value: t.Node }> = [];
  let restTarget: t.Identifier | null = null;

  for (const prop of pattern.properties) {
    if (t.isObjectProperty(prop)) {
      if (prop.computed) continue;
      const keyName = propertyName(prop);
      if (!keyName) continue;
      staticKeys.add(keyName);
      propEntries.push({ keyName, value: prop.value });
    } else if (t.isRestElement(prop) && t.isIdentifier(prop.argument)) {
      restTarget = prop.argument;
    }
  }

  for (const { keyName, value } of propEntries) {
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
    if (!binding || !checkBinding(binding)) continue;
    onProp(keyName, target.name, {
      ...(defaultValue !== undefined ? { defaultValue } : {}),
      ...(hasDynamicDefault ? { hasDynamicDefault: true } : {}),
    });
  }

  if (restTarget) {
    const restBinding = scope.getBinding(restTarget.name);
    if (restBinding && checkBinding(restBinding)) {
      onRest(restTarget.name, staticKeys, hasComputedKey);
    }
  }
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

  const paramOrigins = new Map<any, PropOrigin>();
  if (t.isIdentifier(paramPattern)) {
    const binding = fnPath.scope.getBinding(paramPattern.name);
    if (isSafeImmutableBinding(binding)) paramOrigins.set(binding, { kind: 'whole-props' });
  } else if (t.isObjectPattern(paramPattern)) {
    readPatternBindings(
      paramPattern,
      fnPath.scope,
      binding => isSafeImmutableBinding(binding),
      (keyName, targetName, info) => {
        const binding = fnPath.scope.getBinding(targetName);
        if (binding) paramOrigins.set(binding, { kind: 'prop', name: keyName, ...info });
      },
      (restName, omitted, hasComputedKey) => {
        const binding = fnPath.scope.getBinding(restName);
        if (!binding) return;
        paramOrigins.set(binding, hasComputedKey ? { kind: 'unknown' } : { kind: 'rest-props', omitted });
      },
    );
  }
  return { paramOrigins };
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
  scope: BindingScope | any,
  ctx: ComponentPropContext,
  allowClassPassthrough = false,
): PropOrigin {
  const trace = (node: t.Node | null | undefined, curScope: any, hops: number, visited: Set<any>): PropOrigin => {
    if (hops > MAX_HOPS) return { kind: 'unknown' };
    const expr = unwrapTS(node);
    if (!expr) return { kind: 'unknown' };

    if (t.isIdentifier(expr)) {
      const binding = curScope?.getBinding?.(expr.name);
      if (!binding) return { kind: 'unknown' };
      const direct = ctx.paramOrigins.get(binding);
      if (direct) return direct;
      if (visited.has(binding) || !isSafeImmutableBinding(binding)) return { kind: 'unknown' };
      const decl = binding.path?.node;
      if (!t.isVariableDeclarator(decl) || !decl.init) return { kind: 'unknown' };
      const nextVisited = new Set(visited);
      nextVisited.add(binding);
      const initOrigin = trace(decl.init, binding.path.scope, hops + 1, nextVisited);
      if (t.isIdentifier(decl.id, { name: expr.name })) return initOrigin;
      if (!t.isObjectPattern(decl.id)) return { kind: 'unknown' };
      if (initOrigin.kind !== 'whole-props' && initOrigin.kind !== 'rest-props') return { kind: 'unknown' };

      let matched: PropOrigin = { kind: 'unknown' };
      readPatternBindings(
        decl.id,
        binding.path.scope,
        () => true,
        (keyName, targetName, info) => {
          if (targetName !== expr.name) return;
          if (initOrigin.kind === 'rest-props' && initOrigin.omitted.has(keyName)) return;
          matched = { kind: 'prop', name: keyName, ...info };
        },
        (restName, localKeys, hasComputedKey) => {
          if (restName !== expr.name || hasComputedKey) return;
          const omitted = new Set(initOrigin.kind === 'rest-props' ? initOrigin.omitted : []);
          for (const key of localKeys) omitted.add(key);
          matched = { kind: 'rest-props', omitted };
        },
      );
      return matched;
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
      const def = cvaDefinition(expr.callee.name, curScope);
      const arg0 = expr.arguments[0] ? unwrapTS(expr.arguments[0]) : null;
      if (def && t.isObjectExpression(arg0)) {
        let classExpr: t.Expression | null = null;
        let classNameExpr: t.Expression | null = null;
        for (const prop of arg0.properties) {
          if (t.isSpreadElement(prop)) {
            classExpr = null;
            classNameExpr = null;
            continue;
          }
          if (!t.isObjectProperty(prop) || prop.computed) {
            classExpr = null;
            classNameExpr = null;
            continue;
          }
          const key = propertyName(prop);
          if (key === 'class' && t.isExpression(prop.value)) classExpr = prop.value;
          else if (key === 'className' && t.isExpression(prop.value)) classNameExpr = prop.value;
        }
        for (const candidate of [classExpr, classNameExpr]) {
          if (candidate && isClassOrigin(trace(candidate, curScope, hops + 1, visited))) {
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
export function elementForwardsClassName(elementPath: NodePath<t.JSXElement>, componentName?: string): boolean {
  const ctx = createComponentPropContext(elementPath, componentName);
  if (!ctx) return false;
  const attributes = elementPath.get('openingElement').get('attributes');
  for (let i = attributes.length - 1; i >= 0; i--) {
    const attr = attributes[i];
    if (attr.isJSXAttribute() && t.isJSXIdentifier(attr.node.name, { name: 'className' })) {
      if (!t.isJSXExpressionContainer(attr.node.value) || t.isJSXEmptyExpression(attr.node.value.expression)) {
        return false;
      }
      return isClassOrigin(resolvePropOrigin(attr.node.value.expression, attr.scope, ctx, true));
    }
    if (attr.isJSXSpreadAttribute()) {
      const origin = resolvePropOrigin(attr.node.argument, attr.scope, ctx, false);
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
 * Whether a spread attribute traces cleanly through immutable bindings from a rest pattern
 * that statically destructured `name` out, guaranteeing the spread cannot supply `name`.
 */
export function spreadOmitsProp(spread: t.JSXSpreadAttribute, name: string, scope?: BindingScope): boolean {
  const visited = new Set<any>();

  const tracesOmitted = (node: t.Node | null | undefined, curScope: any, hops: number): boolean => {
    if (hops > MAX_HOPS) return false;
    const expr = unwrapTS(node);
    if (!t.isIdentifier(expr) || !curScope) return false;
    const binding = curScope.getBinding(expr.name);
    if (!binding || visited.has(binding) || !isSafeImmutableBinding(binding)) return false;
    visited.add(binding);

    const rawNode = binding.path?.node;
    const paramPattern = t.isAssignmentPattern(rawNode) ? rawNode.left : rawNode;
    if (t.isObjectPattern(paramPattern)) {
      let omittedHere = false;
      let isValidRest = false;
      readPatternBindings(
        paramPattern,
        binding.path.scope,
        () => true,
        () => {},
        (restName, staticKeys, hasComputedKey) => {
          if (restName !== expr.name || hasComputedKey) return;
          isValidRest = true;
          omittedHere = staticKeys.has(name);
        },
      );
      return isValidRest && omittedHere;
    }

    if (!t.isVariableDeclarator(rawNode) || !rawNode.init) return false;
    if (t.isIdentifier(rawNode.id, { name: expr.name })) {
      return tracesOmitted(rawNode.init, binding.path.scope, hops + 1);
    }
    if (!t.isObjectPattern(rawNode.id)) return false;
    let omittedHere = false;
    let isValidRest = false;
    readPatternBindings(
      rawNode.id,
      binding.path.scope,
      () => true,
      () => {},
      (restName, staticKeys, hasComputedKey) => {
        if (restName !== expr.name || hasComputedKey) return;
        isValidRest = true;
        omittedHere = staticKeys.has(name);
      },
    );
    if (!isValidRest) return false;
    if (omittedHere) return true;
    return tracesOmitted(rawNode.init, binding.path.scope, hops + 1);
  };

  return tracesOmitted(spread.argument, scope, 0);
}

/** Resolve an argument expression in a `cva({...})` call to a literal, null/undefined, or component prop source. */
export function resolveCvaCallValue(
  expression: t.Expression,
  scope: BindingScope | any,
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
  if (origin.kind === 'prop') {
    return {
      kind: 'prop',
      name: origin.name,
      ...(origin.defaultValue !== undefined ? { defaultValue: origin.defaultValue } : {}),
      ...(origin.hasDynamicDefault ? { hasDynamicDefault: true } : {}),
    };
  }
  return { kind: 'unknown' };
}
