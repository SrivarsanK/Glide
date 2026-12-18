import _generate from '@babel/generator';
import * as t from '@babel/types';
import type { TailwindTheme } from '@srivarsank/core';
import { readClassExpression, type BindingScope, type ClassPiece, type VariantOption } from './class-expression.js';
import { DEFAULT_THEME, getNewClass, isImportantClass, planClassEdit, refuseCenterStroke, updateClassString, type ClassEditPlan } from './tailwind-class-plan.js';

type GenerateFn = typeof _generate.default;
const generate = ((_generate as unknown as { default?: GenerateFn }).default ?? _generate) as unknown as GenerateFn;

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

export function staticClassValue(attr?: t.JSXAttribute): string | undefined {
  if (!attr) return undefined;
  if (t.isStringLiteral(attr.value)) return attr.value.value;
  if (t.isJSXExpressionContainer(attr.value) && t.isStringLiteral(attr.value.expression)) {
    return attr.value.expression.value;
  }
  return undefined;
}

export function attributeNamed(node: t.JSXElement, name: string): t.JSXAttribute | undefined {
  return node.openingElement.attributes.find((attr): attr is t.JSXAttribute =>
    t.isJSXAttribute(attr) && t.isJSXIdentifier(attr.name, { name }));
}

/** With `scope`, className may be a cn/clsx/template/cva expression; without it, only a string. */
export function mutateClass(node: t.JSXElement, property: string, value: any, breakpoint?: string, pseudoState?: string,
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
export function releaseTransition(node: t.JSXElement, change: { type: string; property?: string; value?: unknown; authoringRepresentation?: string }, theme: TailwindTheme): boolean {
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

export function mutateStyle(node: t.JSXElement, styles: Record<string, string>, scope?: BindingScope): void {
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
