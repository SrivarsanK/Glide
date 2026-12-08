/**
 * Edit one color or font-family token in a Tailwind v4 `@theme` block.
 * PostCSS changes that declaration only, so the rest of the file stays as written.
 */

import * as fs from 'node:fs';
import * as path from 'node:path';
import postcss, { type AtRule, type Declaration, type Root, type Rule } from 'postcss';
import { animationTokens, parseAnimationShorthand, VIEW_TIMELINE_CLASS, VIEW_TIMELINE_RANGE, type AnimationSpec } from './animations.js';
import { colorVariableRef, parseColor } from './tailwind-tokens.js';
import { entryStylesheets, isDarkThemeSelector, projectStylesheets } from './tailwind-theme.js';
import { findMainStylesheet } from './view-transition.js';

const NAME = /^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/;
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
    throw new Error('INVALID_OPERATION: A token name is lowercase letters, digits, and single hyphens.');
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

/** `hsl(var(--x))` stores bare channels; opacity refuses alpha-slot tokens or writes `/ alpha`. */
function hslChannels(color: string, hasAlphaSlot = false): string {
  const rgba = parseColor(color);
  if (!rgba) throw new Error('INVALID_OPERATION: A color token needs a color value.');
  if (rgba.a < 1 && hasAlphaSlot) {
    throw new Error('INVALID_OPERATION: This HSL-channel token controls opacity via Tailwind modifiers; use an opaque color.');
  }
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
  const base = `${n(h)} ${n(s * 100)}% ${n(l * 100)}%`;
  return rgba.a < 1 ? `${base} / ${Math.round(rgba.a * 1000) / 1000}` : base;
}

/** The CSS variable a v4 `@theme` color token points at, or null when the token is a plain value. */
export function v4ColorVariable(css: string, name: string): { variable: string; channels: boolean; hasAlphaSlot: boolean } | null {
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

function orderedStylesheetCandidates(projectRoot: string): string[] {
  const root = path.resolve(projectRoot);
  const entryReverse = [...entryStylesheets(root)].reverse();
  const seen = new Set(entryReverse.map(file => path.resolve(file)));
  const all = projectStylesheets(root).map(file => path.resolve(file));
  const conventional = [
    'src/index.css',
    'src/styles.css',
    'src/app.css',
    'src/style.css',
    'app/globals.css',
    'styles/globals.css',
  ].map(rel => path.resolve(root, rel));
  const conventionalSet = new Set(conventional);
  const out = [...entryReverse];
  const add = (file: string | null) => {
    if (!file) return;
    const resolved = path.resolve(file);
    if (seen.has(resolved) || !all.includes(resolved)) return;
    seen.add(resolved);
    out.push(resolved);
  };
  add(findMainStylesheet(root));
  for (const file of conventional) add(file);
  for (const file of all) if (!conventionalSet.has(file)) add(file);
  return out;
}

/** The stylesheet that declares this v4 token (or `@theme`), falling back to the project's main stylesheet. */
export function findThemeStylesheet(projectRoot: string, kind?: 'color' | 'font', name?: string): string | null {
  const files = orderedStylesheetCandidates(projectRoot);
  const prop = (kind === 'color' || kind === 'font') && typeof name === 'string' && name
    ? (kind === 'color' ? `--color-${name}` : `--font-${name}`)
    : null;
  let firstThemeFile: string | null = null;
  for (const file of files) {
    let root: Root;
    try { root = postcss.parse(fs.readFileSync(file, 'utf8')); } catch { continue; }
    let hasTheme = false;
    let hasProp = false;
    root.walkAtRules('theme', rule => {
      hasTheme = true;
      if (prop && directDecl(rule, prop)) hasProp = true;
    });
    if (hasProp) return file;
    if (hasTheme && !firstThemeFile) firstThemeFile = file;
  }
  return firstThemeFile ?? findMainStylesheet(projectRoot);
}

/** The stylesheet declaring `--variable` on `:root` (or dark selector), falling back to the main stylesheet. */
export function findVariableStylesheet(projectRoot: string, variable: string, dark = false): string | null {
  const files = orderedStylesheetCandidates(projectRoot);
  for (const file of files) {
    let root: Root;
    try { root = postcss.parse(fs.readFileSync(file, 'utf8')); } catch { continue; }
    let found = false;
    root.walkRules(rule => {
      if (found) return;
      const match = dark
        ? rule.selectors.some(isDarkThemeSelector)
        : rule.selectors.some(selector => /^(:root|html|:host)$/.test(selector.trim()));
      if (!match || !inListedScope(rule)) return;
      if (directDecl(rule, variable)) found = true;
    });
    if (found) return file;
  }
  return findMainStylesheet(projectRoot);
}

/** Replace `--variable` on `:root` or `.dark`. The theme token that points at it stays as written. */
export function writeColorVariable(css: string, variable: string, value: string, options: { dark?: boolean; channels?: boolean; hasAlphaSlot?: boolean }): string {
  const stored = options.channels ? hslChannels(value, options.hasAlphaSlot) : value;
  let root: Root;
  try { root = postcss.parse(css); } catch {
    throw new Error('UNSUPPORTED_OPERATION: This stylesheet could not be parsed.');
  }
  let decl: Declaration | undefined;
  root.walkRules(rule => {
    const match = options.dark
      ? rule.selectors.some(isDarkThemeSelector)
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

function ensureThemeBlock(root: Root): AtRule {
  const themes: AtRule[] = [];
  root.walkAtRules('theme', rule => { themes.push(rule); });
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
  return block;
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
      return writeColorVariable(css, ref.variable, value, { dark: edit.mode === 'dark', channels: ref.channels, hasAlphaSlot: ref.hasAlphaSlot });
    }
  } else if (edit.mode === 'dark') {
    throw new Error('UNSUPPORTED_OPERATION: This token has no .dark value.');
  }
  if (existing) {
    existing.value = value;
    return root.toString();
  }
  // A later top-level @theme wins, so a new token is added there.
  const block = ensureThemeBlock(root);
  const sample = directDecl(block);
  const decl = postcss.decl({ prop, value });
  decl.raws.before = sample?.raws.before ?? '\n  ';
  decl.raws.between = sample?.raws.between ?? ': ';
  block.append(decl);
  return root.toString();
}

function appendKeyframesIfMissing(root: Root, name: string, steps: Record<string, Record<string, string>>): void {
  let exists = false;
  root.walkAtRules('keyframes', rule => {
    if (rule.params.trim() === name) exists = true;
  });
  if (exists) return;
  const kf = postcss.atRule({ name: 'keyframes', params: name });
  kf.raws.before = root.nodes.length ? '\n\n' : '';
  kf.raws.between = ' ';
  kf.raws.after = '\n';
  for (const [selector, props] of Object.entries(steps)) {
    const frame = postcss.rule({ selector });
    frame.raws.before = '\n  ';
    frame.raws.between = ' ';
    frame.raws.after = '\n  ';
    frame.raws.semicolon = true;
    for (const [prop, val] of Object.entries(props)) {
      const decl = postcss.decl({ prop, value: val });
      decl.raws.before = '\n    ';
      decl.raws.between = ': ';
      frame.append(decl);
    }
    kf.append(frame);
  }
  root.append(kf);
}

function ensureReducedMotionContainer(root: Root): AtRule {
  let found: AtRule | undefined;
  root.each(node => {
    if (node.type === 'atrule' && node.name.toLowerCase() === 'media'
      && /^\(\s*prefers-reduced-motion\s*:\s*no-preference\s*\)$/i.test(node.params.trim())) {
      found = node;
    }
  });
  if (found) return found;
  const media = postcss.atRule({ name: 'media', params: '(prefers-reduced-motion: no-preference)' });
  media.raws.before = root.nodes.length ? '\n\n' : '';
  media.raws.between = ' ';
  media.raws.after = '\n';
  root.append(media);
  return media;
}

function ensureSupportsViewContainer(parent: AtRule): AtRule {
  let found: AtRule | undefined;
  parent.each(node => {
    if (node.type === 'atrule' && node.name.toLowerCase() === 'supports'
      && /^\(\s*animation-timeline\s*:\s*view\(\)\s*\)$/i.test(node.params.trim())) {
      found = node;
    }
  });
  if (found) return found;
  const supports = postcss.atRule({ name: 'supports', params: '(animation-timeline: view())' });
  supports.raws.before = '\n  ';
  supports.raws.between = ' ';
  supports.raws.after = '\n  ';
  parent.append(supports);
  return supports;
}

function upsertClassRule(container: AtRule, selector: string, decls: Record<string, string>, indent: string): void {
  let target: Rule | undefined;
  container.each(node => {
    if (node.type === 'rule' && node.selectors.some(sel => sel.trim() === selector)) target = node;
  });
  if (!target) {
    target = postcss.rule({ selector });
    target.raws.before = `\n${indent}`;
    target.raws.between = ' ';
    target.raws.after = `\n${indent}`;
    target.raws.semicolon = true;
    container.append(target);
  }
  for (const [prop, value] of Object.entries(decls)) {
    const existing = directDecl(target, prop);
    if (existing) {
      existing.value = value;
    } else {
      const decl = postcss.decl({ prop, value });
      decl.raws.before = `\n${indent}  `;
      decl.raws.between = ': ';
      target.append(decl);
    }
  }
}

function ensureViewTimelineOnRoot(root: Root): void {
  const media = ensureReducedMotionContainer(root);
  const supports = ensureSupportsViewContainer(media);
  upsertClassRule(supports, `.${VIEW_TIMELINE_CLASS}`, {
    'animation-timeline': 'view()',
    'animation-range': VIEW_TIMELINE_RANGE,
  }, '    ');
}

/** Ensure the reduced-motion + `@supports (animation-timeline: view())` helper rule exists in CSS. */
export function ensureViewTimelineRule(css: string): string {
  let root: Root;
  try { root = postcss.parse(css); } catch {
    throw new Error('UNSUPPORTED_OPERATION: This stylesheet could not be parsed.');
  }
  ensureViewTimelineOnRoot(root);
  return root.toString();
}

/** Write a Tailwind v4 animation (`--animate-*` in `@theme`, `@keyframes`, and optional `view()` rule). */
export function writeV4Animation(css: string, spec: AnimationSpec): string {
  const tokens = animationTokens(spec);
  const prop = `--animate-${tokens.tokenName}`;
  let root: Root;
  try { root = postcss.parse(css); } catch {
    throw new Error('UNSUPPORTED_OPERATION: This stylesheet could not be parsed.');
  }
  let existing: Declaration | undefined;
  root.walkAtRules('theme', rule => {
    const decl = directDecl(rule, prop);
    if (decl) existing = decl;
  });
  if (existing) {
    existing.value = tokens.cssValue;
  } else {
    const block = ensureThemeBlock(root);
    const sample = directDecl(block);
    const decl = postcss.decl({ prop, value: tokens.cssValue });
    decl.raws.before = sample?.raws.before ?? '\n  ';
    decl.raws.between = sample?.raws.between ?? ': ';
    block.append(decl);
  }
  appendKeyframesIfMissing(root, tokens.keyframeName, tokens.keyframeSteps);
  if (tokens.spec.trigger === 'in-view') {
    ensureViewTimelineOnRoot(root);
  }
  return root.toString();
}

/** Write a plain CSS animation (`@keyframes` + reduced-motion class rule, plus `@supports` for in-view). */
export function writePlainCssAnimation(css: string, spec: AnimationSpec): string {
  const tokens = animationTokens(spec);
  let root: Root;
  try { root = postcss.parse(css); } catch {
    throw new Error('UNSUPPORTED_OPERATION: This stylesheet could not be parsed.');
  }
  appendKeyframesIfMissing(root, tokens.keyframeName, tokens.keyframeSteps);
  const media = ensureReducedMotionContainer(root);
  if (tokens.spec.trigger === 'in-view') {
    const supports = ensureSupportsViewContainer(media);
    upsertClassRule(supports, `.${tokens.cssClassName}`, {
      animation: tokens.cssValue,
      'animation-timeline': 'view()',
      'animation-range': VIEW_TIMELINE_RANGE,
    }, '    ');
  } else {
    upsertClassRule(media, `.${tokens.cssClassName}`, {
      animation: tokens.cssValue,
    }, '  ');
  }
  return root.toString();
}

/** Read a Tailwind v4 `--animate-<token>` declaration back into an AnimationSpec. */
export function readV4Animation(css: string, tokenName: string, hasViewTimeline = false): AnimationSpec | null {
  let root: Root;
  try { root = postcss.parse(css); } catch { return null; }
  const prop = `--animate-${tokenName}`;
  let existing: Declaration | undefined;
  root.walkAtRules('theme', rule => {
    const decl = directDecl(rule, prop);
    if (decl) existing = decl;
  });
  return existing ? parseAnimationShorthand(existing.value, hasViewTimeline) : null;
}

/** Read a plain CSS `.glide-anim-*` class rule back into an AnimationSpec. */
export function readPlainCssAnimation(css: string, cssClassName: string): AnimationSpec | null {
  let root: Root;
  try { root = postcss.parse(css); } catch { return null; }
  const selector = `.${cssClassName}`;
  let matched: { shorthand: string; hasView: boolean } | null = null;
  root.walkRules(rule => {
    if (!rule.selectors.some(sel => sel.trim() === selector)) return;
    const decl = directDecl(rule, 'animation');
    if (!decl) return;
    let hasView = !!directDecl(rule, 'animation-timeline')?.value.includes('view(');
    for (let parent = rule.parent; parent && parent.type !== 'root'; parent = parent.parent) {
      if (parent.type === 'atrule' && parent.name.toLowerCase() === 'supports' && /animation-timeline\s*:\s*view\(\)/i.test(parent.params)) {
        hasView = true;
      }
    }
    matched = { shorthand: decl.value, hasView };
  });
  if (!matched) return null;
  const found = matched as { shorthand: string; hasView: boolean };
  return parseAnimationShorthand(found.shorthand, found.hasView);
}
