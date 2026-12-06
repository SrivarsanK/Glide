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
import { checkedThemeToken, colorVariableRef, type ThemeTokenWrite } from '@srivarsank/core';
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

function setString(obj: t.ObjectExpression, key: string, value: string): void {
  assertPlain(obj);
  const prop = findProp(obj, key);
  if (!prop) {
    obj.properties.push(t.objectProperty(keyNode(key), t.stringLiteral(value)));
    return;
  }
  const current = unwrap(prop.value);
  if (!t.isStringLiteral(current)) throw new Error('UNSUPPORTED_OPERATION: This token is not a static string.');
  current.value = value;
  if (current.extra) {
    delete current.extra.raw;
    delete current.extra.rawValue;
  }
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
    const extend = theme && plainChild(theme, 'extend');
    const colors = extend && plainChild(extend, 'colors');
    if (!colors) return null;
    const raw = readToken(colors, name);
    return raw ? colorVariableRef(raw) : null;
  } catch {
    return null;
  }
}

function writeToken(group: t.ObjectExpression, name: string, value: string): void {
  const hyphen = name.indexOf('-');
  if (hyphen > 0) {
    const parent = findProp(group, name.slice(0, hyphen));
    const nested = parent ? asObject(parent.value) : null;
    if (nested) {
      setString(nested, name.slice(hyphen + 1), value);
      return;
    }
  } else {
    const parent = findProp(group, name);
    const nested = parent ? asObject(parent.value) : null;
    if (nested) {
      setString(nested, 'DEFAULT', value);
      return;
    }
  }
  setString(group, name, value);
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
  writeToken(group, edit.name, value);
  const printed = printEdited(source, ast);
  try { babelParse(printed, { sourceType: 'module', plugins: ['typescript'] }); } catch {
    throw new Error('UNSUPPORTED_OPERATION: The edited Tailwind config could not be parsed.');
  }
  return printed;
}
