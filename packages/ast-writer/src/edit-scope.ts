/**
 * Facts the editor needs to offer edit scopes for a component instance: whether
 * an element passes its component's className through, and which cva base/variant
 * scopes it renders with.
 */

import traverseModule, { type NodePath } from '@babel/traverse';
import * as t from '@babel/types';
import { parseTSX, type ClassTarget, type ExternalSymbolResolver } from '@srivarsank/core';
import { readClassExpression, type VariantOption } from './class-expression.js';
import { hasOverridingSpread } from './element-mutate.js';
import { callSiteField, CLASS_HELPERS, createComponentPropContext, cvaDefinition, effectiveObjectProperties, elementForwardsClassName, resolveCvaCallValue, resolvePropOrigin, type CallSiteField, type ComponentPropContext, type CvaResolutionContext, type PropScope } from './prop-flow.js';

type TraverseFn = typeof traverseModule.default;
const traverse = ((traverseModule as unknown as { default?: TraverseFn }).default ?? traverseModule) as unknown as TraverseFn;

function elementAt(source: string, line: number, column: number, filePath?: string): NodePath<t.JSXElement> {
  const ast = parseTSX(source, { filePath });
  let found: NodePath<t.JSXElement> | null = null;
  traverse(ast, { JSXElement(path: NodePath<t.JSXElement>) {
    const start = path.node.loc?.start;
    if (start?.line === line && start.column === column - 1) { found = path; path.stop(); }
  } });
  if (!found) throw new Error(`NODE_NOT_FOUND: No JSX element exists at ${line}:${column}.`);
  return found;
}

/**
 * Whether the element at line:column applies the className its component receives,
 * as `cn(base, className)`, `props.className` or a `{...props}` spread do. A class
 * added where the component is used only reaches the element when this holds.
 */
export function forwardsClassName(
  source: string,
  line: number,
  column: number,
  filePath?: string,
  componentName?: string,
  resolveExternalSymbol?: ExternalSymbolResolver,
): boolean {
  const external: CvaResolutionContext | undefined = resolveExternalSymbol ? { resolveExternalSymbol } : undefined;
  return elementForwardsClassName(elementAt(source, line, column, filePath), componentName, external);
}

export interface ActiveVariant extends VariantOption {
  /** The cva definition, such as `buttonVariants`. */
  definition: string;
  /** Other code uses the definition too, so the option changes there as well. */
  shared: boolean;
}

export interface ActiveCvaScope {
  target: Exclude<ClassTarget, { kind: 'element' }>;
  definition: string;
  externalFile?: string;
  chainFiles?: string[];
  shared: boolean;
  disabledReason?: string;
}

/** Inspect local and cross-file cva base/variant scopes active on the element at line:column. */
export function activeCvaScopes(
  source: string,
  line: number,
  column: number,
  props: Record<string, unknown>,
  options: {
    filePath?: string;
    componentName?: string;
    resolveExternalSymbol?: ExternalSymbolResolver;
  } = {},
): ActiveCvaScope[] {
  const element = elementAt(source, line, column, options.filePath);
  const attrPath = element.get('openingElement').get('attributes').find(
    (attr): attr is NodePath<t.JSXAttribute> => attr.isJSXAttribute() && t.isJSXIdentifier(attr.node.name, { name: 'className' }),
  );
  const valuePath = attrPath?.get('value');
  if (!valuePath || !valuePath.isJSXExpressionContainer()) return [];
  const exprPath = valuePath.get('expression');
  if (exprPath.isJSXEmptyExpression()) return [];
  const ctx = createComponentPropContext(element, options.componentName);

  const parsedExternalAsts = new Map<string, t.File>();
  const external: CvaResolutionContext | undefined = options.resolveExternalSymbol
    ? {
        resolveExternalSymbol: options.resolveExternalSymbol,
        loadExternalAst: (file, extSource) => {
          let ast = parsedExternalAsts.get(file);
          if (!ast) {
            ast = parseTSX(extSource, { filePath: file });
            parsedExternalAsts.set(file, ast);
          }
          return { ast };
        },
      }
    : undefined;

  const classExpr = readClassExpression(exprPath.node, element.scope, external, options.filePath);
  const editable = classExpr.pieces;
  const spreadDisabled = classExpr.blockedBySpread || hasOverridingSpread(element.node.openingElement, 'className', element.scope)
    ? { disabledReason: 'className may come from a spread attribute' }
    : {};
  const result: ActiveCvaScope[] = [];
  const seenBases = new Set<t.Node>();
  const seenVariants = new Set<string>();
  const seenBlocked = new Set<string>();

  const inspectCall = (callPath: NodePath<t.CallExpression>) => {
    const node = callPath.node;
    if (!t.isIdentifier(node.callee)) return;
    const defName = node.callee.name;
    if (CLASS_HELPERS.has(defName)) return;
    const definition = cvaDefinition(defName, callPath.scope, external, options.filePath);
    if (definition?.kind === 'blocked') {
      if (!seenBlocked.has(defName)) {
        seenBlocked.add(defName);
        result.push({
          target: { kind: 'cva-base', definition: defName },
          definition: defName,
          shared: true,
          disabledReason: definition.reason,
        });
      }
    } else if (definition?.kind === 'resolved') {
      const extMeta = {
        ...(definition.externalFile ? { externalFile: definition.externalFile } : {}),
        ...(definition.chainFiles?.length ? { chainFiles: definition.chainFiles } : {}),
      };
      if (!seenBases.has(definition.call)) {
        seenBases.add(definition.call);
        if (definition.usedElsewhere && editable.some(piece =>
          piece.fromCva && piece.cvaBase && !piece.condition && piece.cvaDefinition === defName && piece.cvaCall === definition.call)) {
          result.push({
            target: { kind: 'cva-base', definition: defName },
            definition: defName,
            ...extMeta,
            shared: true,
            ...spreadDisabled,
          });
        }
      }
      for (const option of optionsOf(node, definition.call, callPath.scope, ctx, props)) {
        const isEditable = editable.some(piece => piece.variant?.group === option.group
          && piece.variant.option === option.option
          && piece.cvaDefinition === defName
          && piece.cvaCall === definition.call);
        if (!isEditable) continue;
        const variantKey = JSON.stringify([defName, option.group, option.option]);
        if (seenVariants.has(variantKey)) continue;
        seenVariants.add(variantKey);
        result.push({
          target: { kind: 'cva-variant', definition: defName, group: option.group, option: option.option },
          definition: defName,
          ...extMeta,
          shared: definition.usedElsewhere,
          ...spreadDisabled,
        });
      }
    }
  };
  if (exprPath.isCallExpression()) inspectCall(exprPath);
  exprPath.traverse({
    Function(path: NodePath<t.Function>) { path.skip(); },
    CallExpression(callPath: NodePath<t.CallExpression>) { inspectCall(callPath); },
  });
  return result;
}

/**
 * The cva variant options the element at line:column renders with, from the props
 * its component received and the definition's defaultVariants.
 */
export function activeVariants(
  source: string,
  line: number,
  column: number,
  props: Record<string, unknown>,
  filePath?: string,
  componentName?: string,
  resolveExternalSymbol?: ExternalSymbolResolver,
): ActiveVariant[] {
  return activeCvaScopes(source, line, column, props, { filePath, componentName, resolveExternalSymbol })
    .filter((entry): entry is ActiveCvaScope & { target: Extract<ClassTarget, { kind: 'cva-variant' }> } =>
      entry.target.kind === 'cva-variant')
    .map(entry => ({
      group: entry.target.group,
      option: entry.target.option,
      definition: entry.definition,
      shared: entry.shared,
    }));
}

function defaultVariantValue(defaults: t.Expression | t.PatternLike | undefined, name: string): unknown {
  if (!t.isObjectExpression(defaults)) return undefined;
  const fallback = effectiveObjectProperties(defaults).get(name)?.value;
  if (t.isStringLiteral(fallback) || t.isNumericLiteral(fallback) || t.isBooleanLiteral(fallback)) return fallback.value;
  return undefined;
}

function optionsOf(
  callSite: t.CallExpression,
  definition: t.CallExpression,
  scope: PropScope,
  ctx: ComponentPropContext | null,
  props: Record<string, unknown>,
): VariantOption[] {
  const config = definition.arguments[1];
  if (!t.isObjectExpression(config)) return [];
  const effectiveConfig = effectiveObjectProperties(config);
  const variants = effectiveConfig.get('variants')?.value;
  const defaults = effectiveConfig.get('defaultVariants')?.value;
  if (!t.isObjectExpression(variants)) return [];
  const options: VariantOption[] = [];
  const callArg = callSite.arguments[0];
  const classifySpread = (key: string) => (arg: t.Expression) => {
    if (!ctx) return 'unknown' as const;
    const origin = resolvePropOrigin(arg, scope, ctx, false);
    if (origin.kind === 'whole-props') return 'props' as const;
    if (origin.kind === 'rest-props') return origin.omitted.has(key) ? 'omits' as const : 'props' as const;
    return 'unknown' as const;
  };
  const evalField = (field: CallSiteField, name: string): unknown => {
    switch (field.kind) {
      case 'absent':
        return defaultVariantValue(defaults, name);
      case 'unknown':
        return undefined;
      case 'props':
        return props[name] !== undefined ? props[name] : evalField(field.before, name);
      case 'expr': {
        const resolved = resolveCvaCallValue(field.expr, scope, ctx);
        if (resolved.kind === 'literal') return resolved.value;
        if (resolved.kind === 'null' || resolved.kind === 'unknown') return undefined;
        if (resolved.kind === 'undefined') return defaultVariantValue(defaults, name);
        const raw = props[resolved.name];
        if (raw !== undefined) return raw;
        if (resolved.hasDynamicDefault) return undefined;
        if (resolved.defaultValue !== undefined) return resolved.defaultValue;
        return defaultVariantValue(defaults, name);
      }
    }
  };

  for (const [name, group] of effectiveObjectProperties(variants)) {
    if (!t.isObjectExpression(group.value)) continue;
    const field = callSiteField(callArg, name, classifySpread(name));
    const value = evalField(field, name);
    if (value !== undefined && ['string', 'number', 'boolean'].includes(typeof value)) {
      options.push({ group: name, option: String(value) });
    }
  }
  return options;
}
