/**
 * Edit one color or font-family token in a Tailwind v4 `@theme` block.
 * PostCSS changes that declaration only, so the rest of the file stays as written.
 */

import * as fs from 'node:fs';
import postcss, { type AtRule, type Declaration, type Root, type Rule } from 'postcss';
import { colorVariableRef, parseColor } from './tailwind-tokens.js';
import { projectStylesheets } from './tailwind-theme.js';
import { findMainStylesheet } from './view-transition.js';

const NAME = /^[a-z][a-z0-9]*(?:-[a-z0-9]+)?$/;
const STACK = /^(?:[A-Za-z_][\w-]*|"[^"\\\n]*"|'[^'\\\n]*')(?:\s*,\s*(?:[A-Za-z_][\w-]*|"[^"\\\n]*"|'[^'\\\n]*'))*$/;

export interface ThemeTokenWrite {
  kind: 'color' | 'font';
  name: string;
  value: string;
  /** Edit the token's `.dark` variable instead of the `:root` one. */
  mode?: 'dark';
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

function directDecl(rule: AtRule | Rule, prop?: string): Declaration | undefined {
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

function inListedScope(rule: Rule): boolean {
  for (let parent = rule.parent; parent && parent.type !== 'root'; parent = parent.parent) {
    if (parent.type === 'rule') return false;
    if (parent.type === 'atrule') {
      const name = parent.name.toLowerCase();
      if (name === 'layer') continue;
      if (name === 'media' && (/^\s*(all|screen)\s*$/i.test(parent.params) || /prefers-color-scheme\s*:\s*light/i.test(parent.params))) continue;
      return false;
    }
  }
  return true;
}

/** `hsl(var(--x))` stores bare channels. shortcut: alpha is dropped, the wrapper keeps `<alpha-value>`. */
function hslChannels(color: string): string {
  const rgba = parseColor(color);
  if (!rgba) throw new Error('INVALID_OPERATION: A color token needs a color value.');
  const r = rgba.r / 255, g = rgba.g / 255, b = rgba.b / 255;
  const max = Math.max(r, g, b), min = Math.min(r, g, b);
  const l = (max + min) / 2;
  let h = 0, s = 0;
  if (max !== min) {
    const d = max - min;
    s = d / (1 - Math.abs(2 * l - 1));
    const sector = max === r ? (g - b) / d + (g < b ? 6 : 0) : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
    h = sector * 60;
  }
  const n = (v: number) => String(Math.round(v * 10) / 10);
  return `${n(h)} ${n(s * 100)}% ${n(l * 100)}%`;
}

/** The CSS variable a v4 `@theme` color token points at, or null when the token is a plain value. */
export function v4ColorVariable(css: string, name: string): { variable: string; channels: boolean } | null {
  let root: Root;
  try { root = postcss.parse(css); } catch { return null; }
  const prop = `--color-${name}`;
  let existing: Declaration | undefined;
  root.walkAtRules('theme', rule => {
    const decl = directDecl(rule, prop);
    if (decl) existing = decl;
  });
  return existing ? colorVariableRef(existing.value) : null;
}

/** The stylesheet that declares this v4 token (or `@theme`), falling back to the project's main stylesheet. */
export function findThemeStylesheet(projectRoot: string, kind?: 'color' | 'font', name?: string): string | null {
  const files = projectStylesheets(projectRoot);
  const prop = (kind === 'color' || kind === 'font') && typeof name === 'string' && name
    ? (kind === 'color' ? `--color-${name}` : `--font-${name}`)
    : null;
  let lastThemeFile: string | null = null;
  for (let i = files.length - 1; i >= 0; i--) {
    let root: Root;
    try { root = postcss.parse(fs.readFileSync(files[i], 'utf8')); } catch { continue; }
    let hasTheme = false;
    let hasProp = false;
    root.walkAtRules('theme', rule => {
      hasTheme = true;
      if (prop && directDecl(rule, prop)) hasProp = true;
    });
    if (hasProp) return files[i];
    if (hasTheme && !lastThemeFile) lastThemeFile = files[i];
  }
  return lastThemeFile ?? findMainStylesheet(projectRoot);
}

/** The stylesheet declaring `--variable` on `:root` (or `.dark`), falling back to the main stylesheet. */
export function findVariableStylesheet(projectRoot: string, variable: string, dark = false): string | null {
  const files = projectStylesheets(projectRoot);
  for (let i = files.length - 1; i >= 0; i--) {
    let root: Root;
    try { root = postcss.parse(fs.readFileSync(files[i], 'utf8')); } catch { continue; }
    let found = false;
    root.walkRules(rule => {
      if (found) return;
      const match = dark
        ? rule.selectors.some(selector => selector.trim() === '.dark')
        : rule.selectors.some(selector => /^(:root|html|:host)$/.test(selector.trim()));
      if (!match || !inListedScope(rule)) return;
      if (directDecl(rule, variable)) found = true;
    });
    if (found) return files[i];
  }
  return findMainStylesheet(projectRoot);
}

/** Replace `--variable` on `:root` or `.dark`. The theme token that points at it stays as written. */
export function writeColorVariable(css: string, variable: string, value: string, options: { dark?: boolean; channels?: boolean }): string {
  const stored = options.channels ? hslChannels(value) : value;
  let root: Root;
  try { root = postcss.parse(css); } catch {
    throw new Error('UNSUPPORTED_OPERATION: This stylesheet could not be parsed.');
  }
  let decl: Declaration | undefined;
  root.walkRules(rule => {
    const match = options.dark
      ? rule.selectors.some(selector => selector.trim() === '.dark')
      : rule.selectors.some(selector => /^(:root|html|:host)$/.test(selector.trim()));
    if (!match || !inListedScope(rule)) return;
    const found = directDecl(rule, variable);
    if (found) decl = found;
  });
  if (!decl) {
    throw new Error(options.dark
      ? `UNSUPPORTED_OPERATION: ${variable} has no .dark value.`
      : `UNSUPPORTED_OPERATION: ${variable} is not declared on :root.`);
  }
  decl.value = stored;
  return root.toString();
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
  if (edit.kind === 'color') {
    const ref = existing ? colorVariableRef(existing.value) : null;
    if (ref || edit.mode === 'dark') {
      if (!ref) throw new Error('UNSUPPORTED_OPERATION: This token has no .dark value.');
      return writeColorVariable(css, ref.variable, value, { dark: edit.mode === 'dark', channels: ref.channels });
    }
  } else if (edit.mode === 'dark') {
    throw new Error('UNSUPPORTED_OPERATION: This token has no .dark value.');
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
