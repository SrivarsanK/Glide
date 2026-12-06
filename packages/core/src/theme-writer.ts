/**
 * Edit one color or font-family token in a Tailwind v4 `@theme` block.
 * PostCSS changes that declaration only, so the rest of the file stays as written.
 */

import postcss, { type AtRule, type Declaration, type Root } from 'postcss';
import { parseColor } from './tailwind-tokens.js';

const NAME = /^[a-z][a-z0-9]*(?:-[a-z0-9]+)?$/;
const STACK = /^(?:[A-Za-z_][\w-]*|"[^"\\\n]*"|'[^'\\\n]*')(?:\s*,\s*(?:[A-Za-z_][\w-]*|"[^"\\\n]*"|'[^'\\\n]*'))*$/;

export interface ThemeTokenWrite {
  kind: 'color' | 'font';
  name: string;
  value: string;
}

/** The value a theme write may store, or an INVALID_OPERATION. */
export function checkedThemeToken(edit: ThemeTokenWrite): string {
  if (edit.kind !== 'color' && edit.kind !== 'font') {
    throw new Error('INVALID_OPERATION: A theme token is a color or a font family.');
  }
  if (typeof edit.name !== 'string' || typeof edit.value !== 'string') {
    throw new Error('INVALID_OPERATION: A theme token needs a name and a value.');
  }
  const weight = edit.kind === 'font' && (edit.name === 'weight' || edit.name.startsWith('weight-'));
  if (weight || !NAME.test(edit.name)) {
    throw new Error('INVALID_OPERATION: A token name is lowercase letters, digits and hyphens, with at most one shade.');
  }
  const value = edit.value.trim();
  if (edit.kind === 'color') {
    if (!parseColor(value)) throw new Error('INVALID_OPERATION: A color token needs a color value.');
    return value;
  }
  if (!STACK.test(value)) throw new Error('INVALID_OPERATION: A font family is a stack of names, not raw CSS.');
  return value;
}

function directDecl(rule: AtRule, prop?: string): Declaration | undefined {
  const nodes = rule.nodes ?? [];
  for (let i = nodes.length - 1; i >= 0; i--) {
    const node = nodes[i];
    if (node.type === 'decl' && (prop === undefined || node.prop === prop)) return node;
  }
  return undefined;
}

function importsTailwind(root: Root): boolean {
  return root.nodes.some(node => node.type === 'atrule' && node.name === 'import' && /['"]tailwindcss['"]/.test(node.params));
}

/** Replace or add one `--color-*` or `--font-*` declaration. */
export function writeV4Theme(css: string, edit: ThemeTokenWrite): string {
  const value = checkedThemeToken(edit);
  const prop = edit.kind === 'color' ? `--color-${edit.name}` : `--font-${edit.name}`;
  let root: Root;
  try { root = postcss.parse(css); } catch {
    throw new Error('UNSUPPORTED_OPERATION: This stylesheet could not be parsed.');
  }
  const themes: AtRule[] = [];
  root.walkAtRules('theme', rule => { themes.push(rule); });
  let existing: Declaration | undefined;
  for (const rule of themes) {
    const decl = directDecl(rule, prop);
    if (decl) existing = decl;
  }
  if (existing) {
    existing.value = value;
    return root.toString();
  }
  // A later top-level @theme wins, so a new token is added there.
  let block: AtRule | undefined;
  for (let i = themes.length - 1; i >= 0; i--) {
    if (themes[i].parent?.type === 'root') { block = themes[i]; break; }
  }
  block ??= themes[0];
  if (!block) {
    if (!importsTailwind(root)) throw new Error('UNSUPPORTED_OPERATION: Add a Tailwind stylesheet before creating a theme token.');
    block = postcss.atRule({ name: 'theme' });
    block.raws.before = '\n\n';
    block.raws.between = ' ';
    block.raws.after = '\n';
    block.raws.semicolon = true;
    root.append(block);
  }
  const sample = directDecl(block);
  const decl = postcss.decl({ prop, value });
  decl.raws.before = sample?.raws.before ?? '\n  ';
  decl.raws.between = sample?.raws.between ?? ': ';
  block.append(decl);
  return root.toString();
}
