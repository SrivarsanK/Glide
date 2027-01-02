import traverseModule, { type NodePath } from '@babel/traverse';
import * as t from '@babel/types';
import { clampShapeCount, clampShapeInner, parseTSX, polygonPoints, type PropValue, type SourceProp, type SourceProps } from '@srivarsank/core';

type TraverseFn = typeof traverseModule.default;
const traverse = ((traverseModule as unknown as { default?: TraverseFn }).default ?? traverseModule) as unknown as TraverseFn;

function literal(value: t.Node | null | undefined): PropValue | undefined {
  if (value === null || value === undefined) return true; // JSX shorthand boolean
  if (t.isJSXExpressionContainer(value)) return literal(value.expression);
  if (t.isStringLiteral(value) || t.isNumericLiteral(value) || t.isBooleanLiteral(value)) return value.value;
  if (t.isUnaryExpression(value, { operator: '-' }) && t.isNumericLiteral(value.argument)) return -value.argument.value;
  return undefined;
}

/** React writes true and false into these as text. Any other attribute is there or it is not. */
const TEXT_BOOLEAN = /^(?:(?:aria|data)-|(?:contenteditable|draggable|spellcheck|autoreverse|externalresourcesrequired|focusable|preservealpha)$)/;

/** The attributes that an element always has, by their names in HTML. */
export function fixedAttributes({ openingElement }: t.JSXElement): Record<string, string> {
  let found: Record<string, string> = {};
  for (const attr of openingElement.attributes) {
    // What comes later can replace a value.
    if (!t.isJSXAttribute(attr)) found = {};
    else if (t.isJSXIdentifier(attr.name)) {
      const lower = attr.name.name.toLowerCase(), name = lower === 'htmlfor' ? 'for' : lower, value = literal(attr.value);
      const bare = typeof value === 'boolean' && !TEXT_BOOLEAN.test(name);
      delete found[name];
      if (value !== undefined && !(bare && !value)) found[name] = bare ? '' : String(value);
    }
  }
  return found;
}

function describe(ast: t.File, node: t.JSXElement): SourceProps {
  const name = node.openingElement.name;
  const component = t.isJSXIdentifier(name) && /^[A-Z]/.test(name.name);
  const scope = component ? 'call-site' : 'source-element';
  const schema = new Map<string, SourceProp>();
  // Only resolve local function declarations and simple parameter annotations.
  // Imported, generic, inherited and computed schemas remain explicitly unknown.
  traverse(ast, { JSXElement(p: NodePath<t.JSXElement>) {
    if (p.node !== node || !component || !t.isJSXIdentifier(name)) return;
    const binding = p.scope.getBinding(name.name)?.path.node;
    const fn = t.isVariableDeclarator(binding) ? binding.init : binding;
    if (!t.isFunctionDeclaration(fn) && !t.isArrowFunctionExpression(fn) && !t.isFunctionExpression(fn)) return;
    const parameter = fn.params[0];
    let annotation: t.TSType | t.TSInterfaceBody | undefined = parameter && 'typeAnnotation' in parameter && t.isTSTypeAnnotation(parameter.typeAnnotation)
      ? parameter.typeAnnotation.typeAnnotation
      : undefined;
    if (t.isTSTypeReference(annotation) && t.isIdentifier(annotation.typeName)) {
      const matches: Array<t.TSTypeAliasDeclaration | t.TSInterfaceDeclaration> = [];
      const typeName = annotation.typeName.name;
      t.traverseFast(ast, item => {
        if ((t.isTSTypeAliasDeclaration(item) || t.isTSInterfaceDeclaration(item)) && item.id.name === typeName) matches.push(item);
      });
      if (matches.length !== 1) return;
      const declaration = matches[0];
      if (declaration.typeParameters || (t.isTSInterfaceDeclaration(declaration) && declaration.extends?.length)) return;
      annotation = t.isTSTypeAliasDeclaration(declaration) ? declaration.typeAnnotation : declaration.body;
    }
    const members = t.isTSTypeLiteral(annotation) ? annotation.members : t.isTSInterfaceBody(annotation) ? annotation.body : [];
    for (const member of members) {
      if (!t.isTSPropertySignature(member) || member.computed || !t.isIdentifier(member.key)) continue;
      const type = member.typeAnnotation?.typeAnnotation;
      const kind = t.isTSStringKeyword(type) ? 'string' : t.isTSNumberKeyword(type) ? 'number' : t.isTSBooleanKeyword(type) ? 'boolean' : 'unknown';
      const choices = t.isTSUnionType(type) ? type.types.map(item => t.isTSLiteralType(item) ? literal(item.literal) : undefined) : [];
      if (choices.length && choices.every(item => item !== undefined)) schema.set(member.key.name, { name: member.key.name, kind: 'enum', choices: choices as PropValue[] });
      else if (kind !== 'unknown') schema.set(member.key.name, { name: member.key.name, kind });
    }
  } });
  const attributes = node.openingElement.attributes;
  const spread = attributes.some(t.isJSXSpreadAttribute);
  const props = new Map<string, SourceProp>();
  for (const [key, prop] of schema) props.set(key, { ...prop, reason: 'Not authored here; runtime default or inherited value is unknown.' });
  for (const attr of attributes) {
    if (!t.isJSXAttribute(attr) || !t.isJSXIdentifier(attr.name)) continue;
    const key = attr.name.name, value = literal(attr.value);
    const known = schema.get(key);
    props.set(key, { name: key, kind: known?.kind || (value === undefined ? 'dynamic' : typeof value), choices: known?.choices, value,
      reason: value === undefined ? 'Dynamic expression; edit it in source.' : undefined });
  }
  for (const prop of props.values()) {
    if (spread) prop.reason = 'A spread may supply or override this prop; edit it in source.';
    // On HTML elements the attribute editor sets `id`; on components it stays a source-only identity prop.
    if (/^(on[A-Z]|data-gl-)/.test(prop.name) || ['key', 'ref', 'style', 'className', 'dangerouslySetInnerHTML', 'children'].includes(prop.name)
      || (prop.name === 'id' && component)) {
      prop.reason = 'Use the dedicated source control for this property.';
    }
    if (attributes.filter(a => t.isJSXAttribute(a) && t.isJSXIdentifier(a.name, { name: prop.name })).length > 1) prop.reason = 'Duplicate attributes are ambiguous.';
  }
  return { scope, tag: t.isJSXIdentifier(name) ? name.name : 'Component', spread, props: [...props.values()] };
}

export function inspectJSXProps(source: string, line: number, column: number, filePath?: string) {
  const ast = parseTSX(source, { filePath });
  let node: t.JSXElement | undefined;
  t.traverseFast(ast, item => { if (t.isJSXElement(item) && item.loc?.start.line === line && item.loc.start.column === column - 1) node = item; });
  if (!node) throw new Error('INVALID_TARGET: Select an exact authored element.');
  return describe(ast, node);
}

/** HTML attributes the editor may add, change or remove; handlers and identity attributes stay in source. */
const ATTRIBUTES = new Set(['href', 'target', 'rel', 'id', 'type', 'title', 'alt', 'src', 'name', 'placeholder',
  'disabled', 'popover', 'popoverTarget', 'popoverTargetAction', 'role', 'data-transition', 'data-sides', 'data-inner', 'd']);
export const isEditableAttribute = (name: string) => ATTRIBUTES.has(name) || /^aria-[a-z]+$/.test(name);
const URL_SCHEMES: Record<string, Set<string>> = { href: new Set(['http', 'https', 'mailto', 'tel']), src: new Set(['http', 'https']) };

/** An editable attribute as HTML templates spell it (lowercase, `popovertarget`), or null when the editor may not set it. */
export function templateAttributeName(name: string): string | null {
  const lower = name.toLowerCase();
  return [...ATTRIBUTES].some(item => item.toLowerCase() === lower) || /^aria-[a-z]+$/.test(lower) ? lower : null;
}

/** The checks every writer applies to an attribute value: its type, link schemes and id format. */
export function checkAttributeValue(name: string, value: unknown): string | true | null {
  if (value !== null && value !== true && typeof value !== 'string') throw new Error('INVALID_PROP: An attribute value is text, true, or null to remove it.');
  if (name.toLowerCase() === 'data-transition') {
    if (value !== null && value !== 'none') throw new Error('INVALID_PROP: A page transition is "none", or absent.');
    return value;
  }
  if (typeof value !== 'string') return value;
  // Character references are decoded in attribute text, so `javascript&#58;` would run as `javascript:`.
  // HTML decodes a numeric reference even without its semicolon (`&#58alert`), so any `&#` counts.
  if (URL_SCHEMES[name] && /&(#|[a-z][a-z0-9]*;)/i.test(value)) {
    throw new Error(`INVALID_PROP: Character references are not allowed in ${name}; type the character itself.`);
  }
  // Browsers ignore whitespace and control characters inside a scheme, so `java\nscript:` is still script.
  const scheme = value.replace(/[\x00-\x20]/g, '').match(/^([a-z][a-z0-9+.-]*):/i)?.[1].toLowerCase();
  if (URL_SCHEMES[name] && scheme && !URL_SCHEMES[name].has(scheme)) throw new Error(`INVALID_PROP: ${scheme}: links are not allowed in ${name}.`);
  if (name === 'id' && !/^[A-Za-z][\w-]*$/.test(value)) throw new Error('INVALID_PROP: An id starts with a letter and uses letters, digits, - and _.');
  // shortcut: anchor drags rewrite M/L paths only, upgrade when a path uses curves.
  if (name === 'd' && !/^M -?\d+(?:\.\d+)? -?\d+(?:\.\d+)?(?: L -?\d+(?:\.\d+)? -?\d+(?:\.\d+)?)+$/.test(value)) {
    throw new Error('INVALID_PROP: A pen path is M and L commands.');
  }
  if (name === 'd' && value.split(' L ').length > 128) throw new Error('INVALID_PROP: A pen path is M and L commands.');
  return value;
}

/** Add, change (`string` or `true`) or remove (`null`) an attribute on a plain HTML element. */
export function setAttribute(ast: t.File, node: t.JSXElement, name: string | undefined, value: unknown) {
  const opening = node.openingElement;
  if (!name || !isEditableAttribute(name)) throw new Error(`UNSUPPORTED_OPERATION: ${name} is not an attribute the editor can set. Edit it in source.`);
  if (!t.isJSXIdentifier(opening.name) || !/^[a-z]/.test(opening.name.name)) {
    throw new Error('UNSUPPORTED_OPERATION: Components take props they declare; set this on an HTML element, or add the prop in source.');
  }
  if (opening.attributes.some(t.isJSXSpreadAttribute)) throw new Error('UNSUPPORTED_OPERATION: A spread may supply or override this attribute; edit it in source.');
  checkAttributeValue(name, value);
  // HTML attribute names ignore case, so a hand-written `popovertarget` is the same attribute as `popoverTarget`.
  const named = (key: string) => opening.attributes.filter((a): a is t.JSXAttribute => t.isJSXAttribute(a) && t.isJSXIdentifier(a.name) && a.name.name.toLowerCase() === key.toLowerCase());
  const existing = named(name);
  if (existing.length > 1) throw new Error('UNSUPPORTED_OPERATION: Duplicate attributes are ambiguous.');
  if (existing[0] && literal(existing[0].value) === undefined) throw new Error('UNSUPPORTED_OPERATION: This attribute is computed; edit it in source.');
  if (name === 'id' && typeof value === 'string') {
    t.traverseFast(ast, item => {
      if (t.isJSXAttribute(item) && !existing.includes(item) && t.isJSXIdentifier(item.name, { name: 'id' }) && literal(item.value) === value) {
        throw new Error(`INVALID_PROP: The id "${value}" is already used in this file.`);
      }
    });
  }
  const needsExpression = (text: string) => /["'\r\n]|&(?:#\d+|#x[0-9a-f]+|[a-z][a-z0-9]*);/i.test(text);
  const write = (key: string, next: string | true | null) => {
    const current = named(key)[0];
    if (next === null) { if (current) opening.attributes.splice(opening.attributes.indexOf(current), 1); return; }
    // JSX string attributes do not unescape JS quotes/newlines and decode HTML entities; use an expression container when needed.
    const node = next === true ? null : needsExpression(next) ? t.jsxExpressionContainer(t.stringLiteral(next)) : t.stringLiteral(next);
    if (current) { current.name = t.jsxIdentifier(key); current.value = node; } else opening.attributes.push(t.jsxAttribute(t.jsxIdentifier(key), node));
  };
  let written = value as string | true | null;
  if (name === 'data-sides' && typeof written === 'string') written = String(clampShapeCount(written, 3));
  if (name === 'data-inner' && typeof written === 'string') written = String(clampShapeInner(written));
  write(name, written);
  // One attribute edit redraws the polygon. data-width and data-height stay as inserted.
  if ((name === 'data-sides' || name === 'data-inner') && written !== null && t.isJSXIdentifier(opening.name, { name: 'polygon' })) {
    const text = (key: string) => {
      const found = named(key)[0];
      const read = found ? literal(found.value) : undefined;
      return typeof read === 'string' ? read : undefined;
    };
    const width = Number(text('data-width'));
    const height = Number(text('data-height'));
    const sides = Number(text('data-sides'));
    const inner = text('data-inner');
    if (width > 0 && height > 0 && Number.isFinite(sides)) {
      write('points', polygonPoints(width, height, sides, inner === undefined ? undefined : Number(inner)));
    }
  }
  // A new tab must not get a handle on this page.
  if (name === 'target' && value === '_blank') {
    if (named('rel').length > 1) throw new Error('UNSUPPORTED_OPERATION: Duplicate rel attributes are ambiguous.');
    const rel = named('rel')[0];
    const relValue = rel ? literal(rel.value) : '';
    if (rel && relValue === undefined) throw new Error('UNSUPPORTED_OPERATION: rel is computed; add noopener in source.');
    const tokens = new Set((typeof relValue === 'string' ? relValue : '').split(/\s+/).filter(Boolean));
    write('rel', [...new Set([...tokens, 'noopener', 'noreferrer'])].join(' '));
  }
}

export function mutateProp(ast: t.File, node: t.JSXElement, property: string | undefined, value: unknown, scope?: string) {
  const info = describe(ast, node);
  if (scope !== info.scope) throw new Error('INVALID_SCOPE: Confirm the authored call site or source element scope.');
  // HTML attributes go through the same checks whichever control edits them.
  if (info.scope === 'source-element' && property && isEditableAttribute(property)) {
    // Typed controls send booleans and numbers: `disabled={false}` means no attribute, other values become text.
    const text = value === false ? (property === 'disabled' ? null : 'false') : typeof value === 'number' ? String(value) : value;
    return setAttribute(ast, node, property, text);
  }
  const prop = info.props.find(item => item.name === property);
  if (!prop || prop.reason) throw new Error('UNSUPPORTED_OPERATION: ' + (prop?.reason || 'Only existing literal props are editable.'));
  if (prop.kind === 'enum' ? !prop.choices?.includes(value as PropValue) : typeof value !== prop.kind) throw new Error('INVALID_PROP: The value does not match the authored type.');
  if (typeof value === 'number' && !Number.isFinite(value)) throw new Error('INVALID_PROP: Expected a finite number.');
  const attr = node.openingElement.attributes.find(a => t.isJSXAttribute(a) && t.isJSXIdentifier(a.name, { name: property })) as t.JSXAttribute;
  // Expressions ensure Babel escapes quotes, braces and markup safely.
  attr.value = t.jsxExpressionContainer(t.valueToNode(value as PropValue) as t.Expression);
}
