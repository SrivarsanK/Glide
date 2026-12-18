/**
 * Facts the editor needs to offer edit scopes for a component instance: whether
 * an element passes its component's className through, and which cva variant
 * options it renders with.
 */

import traverseModule, { type NodePath } from '@babel/traverse';
import * as t from '@babel/types';
import { parseTSX } from '@srivarsank/core';
import { cvaDefinition, propertyName, readClassExpression, type BindingScope, type VariantOption } from './class-expression.js';
import { restWithout } from './element-mutate.js';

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

/** A binding that holds the component's props or part of them: a parameter, or a value read from one. */
function fromProps(scope: BindingScope, name: string): boolean {
  const binding = scope.getBinding(name);
  if (!binding) return false;
  if (binding.kind === 'param') return true;
  const node = binding.path?.node;
  return t.isVariableDeclarator(node) && t.isIdentifier(node.init) && scope.getBinding(node.init.name)?.kind === 'param';
}

/**
 * Whether the element at line:column applies the className its component receives,
 * as `cn(base, className)`, `props.className` or a `{...props}` spread do. A class
 * added where the component is used only reaches the element when this holds.
 */
export function forwardsClassName(source: string, line: number, column: number, filePath?: string): boolean {
  const element = elementAt(source, line, column, filePath);
  const attributes = element.get('openingElement').get('attributes');
  const index = attributes.findIndex(attr => attr.isJSXAttribute() && t.isJSXIdentifier(attr.node.name, { name: 'className' }));
  let uses = false;
  if (index >= 0) {
    attributes[index].traverse({
      ReferencedIdentifier(path: NodePath<t.Identifier | t.JSXIdentifier>) {
        if (path.node.name === 'className' && fromProps(path.scope, 'className')) { uses = true; path.stop(); }
      },
      MemberExpression(path: NodePath<t.MemberExpression>) {
        const { object, property, computed } = path.node;
        if (!computed && t.isIdentifier(property, { name: 'className' }) && t.isIdentifier(object) && fromProps(path.scope, object.name)) {
          uses = true; path.stop();
        }
      },
    });
  }
  // A spread after the attribute (or anywhere, without one) passes className on unless it was taken out.
  const spreads = attributes.slice(index + 1).filter((attr): attr is NodePath<t.JSXSpreadAttribute> => attr.isJSXSpreadAttribute());
  return uses || spreads.some(spread => t.isIdentifier(spread.node.argument)
    && fromProps(spread.scope, spread.node.argument.name) && !restWithout(spread.node, 'className', spread.scope));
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
export function activeVariants(source: string, line: number, column: number, props: Record<string, unknown>, filePath?: string): ActiveVariant[] {
  const element = elementAt(source, line, column, filePath);
  const attribute = element.node.openingElement.attributes.find((attr): attr is t.JSXAttribute =>
    t.isJSXAttribute(attr) && t.isJSXIdentifier(attr.name, { name: 'className' }));
  if (!t.isJSXExpressionContainer(attribute?.value) || t.isJSXEmptyExpression(attribute.value.expression)) return [];
  const result: ActiveVariant[] = [];
  const seen = new Set<t.Node>();
  const visit = (node: t.Node) => {
    if (t.isCallExpression(node) && t.isIdentifier(node.callee)) {
      const definition = cvaDefinition(node.callee.name, element.scope);
      if (definition && !seen.has(definition.call)) {
        seen.add(definition.call);
        result.push(...optionsOf(definition.call, props).map(option => ({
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

function optionsOf(call: t.CallExpression, props: Record<string, unknown>): VariantOption[] {
  const config = call.arguments[1];
  if (!t.isObjectExpression(config)) return [];
  const field = (name: string) => config.properties.find((prop): prop is t.ObjectProperty =>
    t.isObjectProperty(prop) && propertyName(prop) === name)?.value;
  const variants = field('variants'), defaults = field('defaultVariants');
  if (!t.isObjectExpression(variants)) return [];
  const options: VariantOption[] = [];
  for (const group of variants.properties) {
    const name = t.isObjectProperty(group) ? propertyName(group) : null;
    if (!name || !t.isObjectExpression((group as t.ObjectProperty).value)) continue;
    let value: unknown = props[name];
    if (value === undefined && t.isObjectExpression(defaults)) {
      const fallback = defaults.properties.find((prop): prop is t.ObjectProperty => t.isObjectProperty(prop) && propertyName(prop) === name)?.value;
      if (t.isStringLiteral(fallback) || t.isNumericLiteral(fallback) || t.isBooleanLiteral(fallback)) value = fallback.value;
    }
    if (value !== undefined && ['string', 'number', 'boolean'].includes(typeof value)) options.push({ group: name, option: String(value) });
  }
  return options;
}
