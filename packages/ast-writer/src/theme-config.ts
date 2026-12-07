/**
 * Edit one color or font in a Tailwind v3 `theme.extend` object.
 * Only a static object (`module.exports = { … }` or `export default { … }`,
 * optionally `satisfies` or `as`) can be changed. A spread or a computed key is refused.
 */

import { parse as babelParse } from '@babel/parser';
import * as t from '@babel/types';
import { parse as recastParse } from 'recast';
import * as babelParser from 'recast/parsers/babel.js';
import getBabelOptions from 'recast/parsers/_babel_options.js';
import { animationTokens, checkedThemeToken, colorVariableRef, parseAnimationShorthand, type AnimationSpec, type ThemeTokenWrite } from '@srivarsank/core';
import { printEdited } from './writer.js';

const configParser = {
  parse(source: string, options?: any) {
    const getOpts = (getBabelOptions as any).default || getBabelOptions;
    const babelOptions = getOpts(options);
    babelOptions.plugins = babelOptions.plugins.filter((plugin: string) => plugin !== 'flow');
    babelOptions.plugins.push('typescript');
    return babelParser.parser.parse(source, babelOptions);
  },
};

const REFUSED = 'UNSUPPORTED_OPERATION: Only a static Tailwind config object can be edited.';

function unwrap(node: t.Node): t.Node {
  if (t.isTSSatisfiesExpression(node) || t.isTSAsExpression(node) || t.isParenthesizedExpression(node)) return unwrap(node.expression);
  return node;
}

function keyName(key: t.Node): string | null {
  if (t.isIdentifier(key)) return key.name;
  if (t.isStringLiteral(key)) return key.value;
  if (t.isNumericLiteral(key)) return String(key.value);
  return null;
}

function keyNode(key: string): t.Identifier | t.StringLiteral | t.NumericLiteral {
  if (/^[A-Za-z_$][\w$]*$/.test(key)) return t.identifier(key);
  if (/^(0|[1-9]\d*)$/.test(key)) return t.numericLiteral(Number(key));
  return t.stringLiteral(key);
}

function assertPlain(obj: t.ObjectExpression): void {
  for (const prop of obj.properties) {
    if (prop.type === 'SpreadElement') throw new Error('UNSUPPORTED_OPERATION: A Tailwind config that spreads another object cannot be edited.');
    if (prop.type !== 'ObjectProperty' || prop.computed || keyName(prop.key) === null) throw new Error(REFUSED);
  }
}

function findProp(obj: t.ObjectExpression, name: string): t.ObjectProperty | undefined {
  let found: t.ObjectProperty | undefined;
  for (const prop of obj.properties) {
    if (prop.type === 'ObjectProperty' && !prop.computed && keyName(prop.key) === name) found = prop;
  }
  return found;
}

function asObject(node: t.Node | null | undefined): t.ObjectExpression | null {
  if (!node) return null;
  const inner = unwrap(node);
  return t.isObjectExpression(inner) ? inner : null;
}

function ensureObject(obj: t.ObjectExpression, key: string): t.ObjectExpression {
  assertPlain(obj);
  const prop = findProp(obj, key);
  if (!prop) {
    const child = t.objectExpression([]);
    obj.properties.push(t.objectProperty(t.identifier(key), child));
    return child;
  }
  const child = asObject(prop.value);
  if (!child) throw new Error(REFUSED);
  assertPlain(child);
  return child;
}

function splitFontStack(stack: string): string[] {
  const items: string[] = [];
  for (const match of stack.matchAll(/"([^"\\\n]*)"|'([^'\\\n]*)'|([A-Za-z_][\w-]*)/g)) {
    items.push(match[1] ?? match[2] ?? match[3]);
  }
  return items;
}

function setTokenValue(obj: t.ObjectExpression, key: string, value: string, kind: ThemeTokenWrite['kind']): void {
  assertPlain(obj);
  const prop = findProp(obj, key);
  if (!prop) {
    obj.properties.push(t.objectProperty(keyNode(key), t.stringLiteral(value)));
    return;
  }
  const current = unwrap(prop.value);
  if (t.isStringLiteral(current)) {
    current.value = value;
    if (current.extra) {
      delete current.extra.raw;
      delete current.extra.rawValue;
    }
    return;
  }
  if (kind === 'font' && t.isArrayExpression(current)) {
    for (const element of current.elements) {
      if (!element || element.type === 'SpreadElement' || !t.isStringLiteral(unwrap(element))) {
        throw new Error('UNSUPPORTED_OPERATION: This font family is not a static list of names.');
      }
    }
    current.elements = splitFontStack(value).map(item => t.stringLiteral(item));
    return;
  }
  throw new Error('UNSUPPORTED_OPERATION: This token is not a static string.');
}

function literalString(node: t.Node | null | undefined): string | null {
  if (!node) return null;
  const inner = unwrap(node);
  return t.isStringLiteral(inner) ? inner.value : null;
}

function plainChild(obj: t.ObjectExpression, key: string): t.ObjectExpression | null {
  assertPlain(obj);
  const prop = findProp(obj, key);
  if (!prop) return null;
  const child = asObject(prop.value);
  if (!child) return null;
  assertPlain(child);
  return child;
}

function readToken(group: t.ObjectExpression, name: string): string | null {
  const hyphen = name.indexOf('-');
  if (hyphen > 0) {
    const parent = findProp(group, name.slice(0, hyphen));
    const nested = parent ? asObject(parent.value) : null;
    if (nested) return literalString(findProp(nested, name.slice(hyphen + 1))?.value);
  } else {
    const parent = findProp(group, name);
    const nested = parent ? asObject(parent.value) : null;
    if (nested) return literalString(findProp(nested, 'DEFAULT')?.value);
  }
  return literalString(findProp(group, name)?.value);
}

/** The CSS variable a v3 color token points at, or null when the token is a plain value. */
export function v3ColorVariable(source: string, name: string): { variable: string; channels: boolean } | null {
  try {
    const ast = recastParse(source, { parser: configParser }) as t.File;
    const theme = plainChild(configObject(ast.program), 'theme');
    if (!theme) return null;
    const extend = plainChild(theme, 'extend');
    const extendColors = extend && plainChild(extend, 'colors');
    const fromExtend = extendColors ? readToken(extendColors, name) : null;
    if (fromExtend) return colorVariableRef(fromExtend);
    const baseColors = plainChild(theme, 'colors');
    const fromBase = baseColors ? readToken(baseColors, name) : null;
    return fromBase ? colorVariableRef(fromBase) : null;
  } catch {
    return null;
  }
}

function writeToken(group: t.ObjectExpression, name: string, value: string, kind: ThemeTokenWrite['kind']): void {
  const hyphen = name.indexOf('-');
  if (hyphen > 0) {
    const parent = findProp(group, name.slice(0, hyphen));
    const nested = parent ? asObject(parent.value) : null;
    if (nested) {
      setTokenValue(nested, name.slice(hyphen + 1), value, kind);
      return;
    }
  } else {
    const parent = findProp(group, name);
    const nested = parent ? asObject(parent.value) : null;
    if (nested) {
      setTokenValue(nested, 'DEFAULT', value, kind);
      return;
    }
  }
  setTokenValue(group, name, value, kind);
}

function configObject(program: t.Program): t.ObjectExpression {
  for (const stmt of program.body) {
    if (t.isExpressionStatement(stmt) && t.isAssignmentExpression(stmt.expression, { operator: '=' })) {
      const left = stmt.expression.left;
      const exports = t.isMemberExpression(left) && !left.computed
        && t.isIdentifier(left.object, { name: 'module' }) && t.isIdentifier(left.property, { name: 'exports' });
      if (!exports) continue;
      const obj = asObject(stmt.expression.right);
      if (!obj) throw new Error(REFUSED);
      return obj;
    }
    if (t.isExportDefaultDeclaration(stmt)) {
      const obj = asObject(stmt.declaration as t.Node);
      if (!obj) throw new Error(REFUSED);
      return obj;
    }
  }
  throw new Error(REFUSED);
}

/** Replace or add one `theme.extend.colors` or `theme.extend.fontFamily` entry. */
export function writeV3Theme(source: string, edit: ThemeTokenWrite): string {
  const value = checkedThemeToken(edit);
  let ast: t.File;
  try { ast = recastParse(source, { parser: configParser }) as t.File; } catch {
    throw new Error('UNSUPPORTED_OPERATION: This Tailwind config could not be parsed.');
  }
  const group = ensureObject(ensureObject(ensureObject(configObject(ast.program), 'theme'), 'extend'), edit.kind === 'color' ? 'colors' : 'fontFamily');
  writeToken(group, edit.name, value, edit.kind);
  const printed = printEdited(source, ast);
  try { babelParse(printed, { sourceType: 'module', plugins: ['typescript'] }); } catch {
    throw new Error('UNSUPPORTED_OPERATION: The edited Tailwind config could not be parsed.');
  }
  return printed;
}

function buildKeyframeObject(steps: Record<string, Record<string, string>>): t.ObjectExpression {
  return t.objectExpression(
    Object.entries(steps).map(([frameKey, decls]) =>
      t.objectProperty(
        keyNode(frameKey),
        t.objectExpression(
          Object.entries(decls).map(([prop, val]) =>
            t.objectProperty(keyNode(prop), t.stringLiteral(val)),
          ),
        ),
      ),
    ),
  );
}

/** Add or update a Tailwind v3 `theme.extend.animation` and `theme.extend.keyframes` entry. */
export function writeV3Animation(source: string, spec: AnimationSpec): string {
  const tokens = animationTokens(spec);
  let ast: t.File;
  try { ast = recastParse(source, { parser: configParser }) as t.File; } catch {
    throw new Error('UNSUPPORTED_OPERATION: This Tailwind config could not be parsed.');
  }
  const extend = ensureObject(ensureObject(configObject(ast.program), 'theme'), 'extend');
  const animations = ensureObject(extend, 'animation');
  setTokenValue(animations, tokens.tokenName, tokens.cssValue, 'color');
  const keyframes = ensureObject(extend, 'keyframes');
  assertPlain(keyframes);
  if (!findProp(keyframes, tokens.keyframeName)) {
    keyframes.properties.push(t.objectProperty(keyNode(tokens.keyframeName), buildKeyframeObject(tokens.keyframeSteps)));
  }
  const printed = printEdited(source, ast);
  try { babelParse(printed, { sourceType: 'module', plugins: ['typescript'] }); } catch {
    throw new Error('UNSUPPORTED_OPERATION: The edited Tailwind config could not be parsed.');
  }
  return printed;
}

/** Read a Tailwind v3 `theme.extend.animation` (or `theme.animation`) entry back into an AnimationSpec. */
export function readV3Animation(source: string, tokenName: string, hasViewTimeline = false): AnimationSpec | null {
  try {
    const ast = recastParse(source, { parser: configParser }) as t.File;
    const theme = plainChild(configObject(ast.program), 'theme');
    if (!theme) return null;
    const extend = plainChild(theme, 'extend');
    const extendAnim = extend && plainChild(extend, 'animation');
    const fromExtend = extendAnim ? literalString(findProp(extendAnim, tokenName)?.value) : null;
    if (fromExtend) return parseAnimationShorthand(fromExtend, hasViewTimeline);
    const baseAnim = plainChild(theme, 'animation');
    const fromBase = baseAnim ? literalString(findProp(baseAnim, tokenName)?.value) : null;
    return fromBase ? parseAnimationShorthand(fromBase, hasViewTimeline) : null;
  } catch {
    return null;
  }
}
