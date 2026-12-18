/**
 * Facts the editor needs to offer edit scopes for a component instance: whether
 * an element passes its component's className through, and which cva variant
 * options it renders with.
 */

import traverseModule, { type NodePath } from '@babel/traverse';
import * as t from '@babel/types';
import { parseTSX } from '@srivarsank/core';
import { cvaDefinition, propertyName, readClassExpression, type BindingScope, type VariantOption } from './class-expression.js';
import { createComponentPropContext, elementForwardsClassName, resolveCvaCallValue, resolvePropOrigin, type ComponentPropContext, type PropOrigin } from './prop-flow.js';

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
): boolean {
  return elementForwardsClassName(elementAt(source, line, column, filePath), componentName);
}

export interface ActiveVariant extends VariantOption {
  /** The cva definition, such as `buttonVariants`. */
  definition: string;
  /** Other code uses the definition too, so the option changes there as well. */
  shared: boolean;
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
): ActiveVariant[] {
  const element = elementAt(source, line, column, filePath);
  const attribute = element.node.openingElement.attributes.find((attr): attr is t.JSXAttribute =>
    t.isJSXAttribute(attr) && t.isJSXIdentifier(attr.name, { name: 'className' }));
  if (!t.isJSXExpressionContainer(attribute?.value) || t.isJSXEmptyExpression(attribute.value.expression)) return [];
  const ctx = createComponentPropContext(element, componentName);
  const result: ActiveVariant[] = [];
  const seen = new Set<t.Node>();
  const visit = (node: t.Node) => {
    if (t.isCallExpression(node) && t.isIdentifier(node.callee)) {
      const definition = cvaDefinition(node.callee.name, element.scope);
      if (definition && !seen.has(definition.call)) {
        seen.add(definition.call);
        result.push(...optionsOf(node, definition.call, element.scope, ctx, props).map(option => ({
          ...option, definition: (node.callee as t.Identifier).name, shared: definition.usedElsewhere })));
      }
    }
    const record = node as unknown as Record<string, unknown>;
    for (const key of t.VISITOR_KEYS[node.type] ?? []) {
      const child = record[key];
      for (const item of Array.isArray(child) ? child : [child]) {
        if (item && typeof item === 'object' && typeof (item as t.Node).type === 'string') visit(item as t.Node);
      }
    }
  };
  visit(attribute.value.expression);
  // Only options that hold a class string can be edited.
  const editable = readClassExpression(attribute.value.expression, element.scope).pieces;
  return result.filter(option => editable.some(piece => piece.variant?.group === option.group && piece.variant.option === option.option));
}

function defaultVariantValue(defaults: t.Expression | t.PatternLike | undefined, name: string): unknown {
  if (!t.isObjectExpression(defaults)) return undefined;
  const fallback = defaults.properties.find((prop): prop is t.ObjectProperty => t.isObjectProperty(prop) && propertyName(prop) === name)?.value;
  if (t.isStringLiteral(fallback) || t.isNumericLiteral(fallback) || t.isBooleanLiteral(fallback)) return fallback.value;
  return undefined;
}

function optionsOf(
  callSite: t.CallExpression,
  definition: t.CallExpression,
  scope: BindingScope,
  ctx: ComponentPropContext | null,
  props: Record<string, unknown>,
): VariantOption[] {
  const config = definition.arguments[1];
  if (!t.isObjectExpression(config)) return [];
  const field = (name: string) => config.properties.find((prop): prop is t.ObjectProperty =>
    t.isObjectProperty(prop) && propertyName(prop) === name)?.value;
  const variants = field('variants'), defaults = field('defaultVariants');
  if (!t.isObjectExpression(variants)) return [];
  const options: VariantOption[] = [];
  const callArg = callSite.arguments[0];

  const resolveSpread = (node: t.Node): PropOrigin => (ctx ? resolvePropOrigin(node, scope, ctx, false) : { kind: 'unknown' });

  for (const group of variants.properties) {
    const name = t.isObjectProperty(group) ? propertyName(group) : null;
    if (!name || !t.isObjectExpression((group as t.ObjectProperty).value)) continue;

    let expr: t.Expression | null = null;
    let unknownOverride = false;
    let passedBySpread: unknown;

    if (t.isObjectExpression(callArg)) {
      for (const prop of callArg.properties) {
        if (t.isObjectProperty(prop)) {
          if (prop.computed) {
            unknownOverride = true;
            expr = null;
            continue;
          }
          if (propertyName(prop) === name && t.isExpression(prop.value)) {
            expr = prop.value;
            unknownOverride = false;
            passedBySpread = undefined;
          }
        } else if (t.isSpreadElement(prop)) {
          const origin = resolveSpread(prop.argument);
          if (origin.kind === 'rest-props' && origin.omitted.has(name)) continue;
          if (origin.kind === 'whole-props' || origin.kind === 'rest-props') {
            if (props[name] !== undefined) {
              passedBySpread = props[name];
              expr = null;
              unknownOverride = false;
            }
          } else {
            unknownOverride = true;
            expr = null;
            passedBySpread = undefined;
          }
        }
      }
    } else if (callArg && t.isExpression(callArg)) {
      const origin = resolveSpread(callArg);
      if (origin.kind === 'whole-props' || origin.kind === 'rest-props') {
        if (!(origin.kind === 'rest-props' && origin.omitted.has(name))) passedBySpread = props[name];
      } else {
        unknownOverride = true;
      }
    }

    let value: unknown;
    if (unknownOverride) {
      value = undefined;
    } else if (passedBySpread !== undefined) {
      value = passedBySpread;
    } else if (expr) {
      const resolved = resolveCvaCallValue(expr, scope, ctx);
      if (resolved.kind === 'literal') value = resolved.value;
      else if (resolved.kind === 'null' || resolved.kind === 'unknown') value = undefined;
      else if (resolved.kind === 'undefined') value = defaultVariantValue(defaults, name);
      else {
        const raw = props[resolved.name];
        if (raw !== undefined) value = raw;
        else if (resolved.hasDynamicDefault) value = undefined;
        else if (resolved.defaultValue !== undefined) value = resolved.defaultValue;
        else value = defaultVariantValue(defaults, name);
      }
    } else {
      value = defaultVariantValue(defaults, name);
    }

    if (value !== undefined && ['string', 'number', 'boolean'].includes(typeof value)) options.push({ group: name, option: String(value) });
  }
  return options;
}
