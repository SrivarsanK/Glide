/**
 * Cross-document view transitions for multi-page sites.
 * The rule is plain CSS. A link opts out with data-transition="none"; the editor
 * bridge skips that navigation. A published page does not load the bridge, so a
 * "none" link still cross-fades there until the site runs the same pageswap check.
 */
import * as fs from 'node:fs';
import * as path from 'node:path';
import { entryStylesheets, projectStylesheets } from './tailwind-theme.js';

const RULE = '@view-transition {\n  navigation: auto;\n}\n';

/** A comment must not count as the rule, and must not glue the tokens around it together. */
function withoutBlockComments(css: string): string {
  return css.replace(/\/\*[\s\S]*?\*\//g, comment => comment.replace(/[^\n]/g, ' '));
}

/** True when an active `@view-transition` block itself sets `navigation: auto`. */
function hasNavigationAuto(css: string): boolean {
  for (const match of withoutBlockComments(css).matchAll(/@view-transition\b[^{]*\{([^}]*)\}/g)) {
    if (/navigation\s*:\s*auto\b/.test(match[1])) return true;
  }
  return false;
}

/** Append the navigation rule once. The rest of the file stays as written. */
export function ensureViewTransition(css: string): string {
  if (hasNavigationAuto(css)) return css;
  const base = css.length === 0 ? '' : css.endsWith('\n') ? css : css + '\n';
  return base + (base.length ? '\n' : '') + RULE;
}

/**
 * The stylesheet a page transition is written into: the Tailwind entry when there
 * is one, otherwise a conventional global file, otherwise the first project stylesheet.
 */
export function findMainStylesheet(projectRoot: string): string | null {
  const root = path.resolve(projectRoot);
  const isTailwindEntry = (file: string) => {
    try { return /@import\s+['"]tailwindcss['"]|@tailwind\s+base|@theme\b/.test(fs.readFileSync(file, 'utf8')); }
    catch { return false; }
  };
  const entry = entryStylesheets(root);
  if (entry.length) {
    for (let i = entry.length - 1; i >= 0; i--) {
      if (isTailwindEntry(entry[i])) return entry[i];
    }
    return entry[entry.length - 1];
  }
  const files = projectStylesheets(root);
  const twEntry = files.find(isTailwindEntry);
  if (twEntry) return twEntry;
  const preferred = ['src/index.css', 'src/styles.css', 'src/app.css', 'src/style.css', 'app/globals.css', 'styles/globals.css'];
  const known = new Set(preferred.map(rel => path.resolve(root, rel)));
  return files.find(file => known.has(path.resolve(file))) ?? files[0] ?? null;
}

const NAME = /^[A-Za-z][A-Za-z0-9-]*$/;
const RESERVED = new Set(['none', 'default', 'initial', 'inherit', 'unset', 'revert', 'revert-layer']);

/** A view-transition-name shared across pages. Empty clears it. */
export function checkTransitionName(name: string): void {
  if (name === '') return;
  if (!NAME.test(name) || RESERVED.has(name.toLowerCase())) {
    throw new Error('INVALID_OPERATION: A shared element name uses letters, digits and hyphens, and cannot be "none" or "initial".');
  }
}

/** How many times this name is already written, as a class, an inline style, or a JSX style key. */
export function transitionNameUses(source: string, name: string): number {
  const token = name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const pattern = `\\[view-transition-name:${token}\\]|view-transition-name\\s*:\\s*${token}(?![\\w-])|(?:viewTransitionName|['"]viewTransitionName['"])\\s*:\\s*['"]${token}['"]`;
  // A class and an inline style on one opening tag name one element.
  const tags = openingTags(source);
  const owners = new Set<number>();
  let count = 0;
  for (const match of source.matchAll(new RegExp(pattern, 'g'))) {
    // The innermost tag owns it: a JSX element inside an attribute expression is its own element.
    const tag = tags.filter(([start, end]) => start < match.index && match.index < end).sort((a, b) => b[0] - a[0])[0];
    if (tag) {
      if (owners.has(tag[0])) continue;
      owners.add(tag[0]);
    }
    count++;
  }
  return count;
}

/**
 * The [start, end) of each opening tag, including JSX tags inside an attribute expression.
 * Quoted values and {expressions} do not end a tag. A `<` that leaves its expression or meets
 * another unquoted `<` is code, not a tag, and is skipped.
 */
function openingTags(source: string): [number, number][] {
  const tags: [number, number][] = [];
  const isTag = (at: number) => source[at] === '<' && /[A-Za-z]/.test(source[at + 1] || '');
  const scan = (i: number): number => {
    let quote = '', depth = 0;
    const nested: number[] = [];
    for (let j = i + 1; j < source.length; j++) {
      const ch = source[j];
      if (quote) { if (ch === quote) quote = ''; }
      else if (ch === '"' || ch === "'" || (depth > 0 && ch === '`')) quote = ch;
      else if (ch === '{') depth++;
      else if (ch === '}') { if (--depth < 0) return -1; }
      else if (ch === '<') { if (depth === 0) return -1; if (isTag(j)) nested.push(j); }
      else if (depth === 0 && ch === '>') {
        tags.push([i, j + 1]);
        for (const at of nested) scan(at);
        return j + 1;
      }
    }
    return -1;
  };
  for (let i = 0; i < source.length; i++) {
    if (!isTag(i)) continue;
    const end = scan(i);
    if (end > 0) i = end - 1;
  }
  return tags;
}

/**
 * An opening tag without its attributes that cannot set a shared name (title, alt, data-*, ...), quoted or not.
 * HTML attribute names ignore case, so STYLE counts too.
 * shortcut: an expression-valued attribute stays, so its text can still refuse a clear; that only over-refuses.
 */
export function nameSetters(tag: string): string {
  return tag.replace(/\s([^\s=/>{}]+)\s*=\s*("[^"]*"|'[^']*'|[^\s"'=<>`{}]+)/g, (all, name: string) =>
    /^(?:(?:v-bind)?:)?(?:class|className|style)(?:\.[\w-]+)*$|^style:|^class:list$|^v-bind$/i.test(name) ? all : ' ');
}

/** The shared-element name a change sets: a name, '' to clear it, or null when it does not touch one. */
export function transitionNameOf(change: { type: string; property?: string; value?: unknown }): string | null {
  const values = change.value && typeof change.value === 'object' && !Array.isArray(change.value) ? change.value as Record<string, unknown> : null;
  if (change.type === 'class' && change.property === 'viewTransitionName') return change.value == null ? '' : String(change.value);
  if ((change.type === 'style' || change.type === 'multi-class') && values && Object.prototype.hasOwnProperty.call(values, 'viewTransitionName')) {
    return values.viewTransitionName == null ? '' : String(values.viewTransitionName);
  }
  return null;
}

/** The same change with a null name written as '', so a writer clears it instead of writing "null". */
export function clearNullTransitionName<T extends { type: string; property?: string; value?: unknown }>(change: T): T {
  if (transitionNameOf(change) !== '') return change;
  return change.type === 'class' ? { ...change, value: '' } : { ...change, value: { ...(change.value as object), viewTransitionName: '' } };
}

/**
 * A style from a variable, call or spread, a computed key ({ [key]: ... }), a Vue style binding that is not an
 * object, or a v-bind object: any of them may set a name.
 */
// Whitespace and JS comments, which can sit anywhere in an expression. After a gap, a lookahead that refuses
// whitespace and comment starts keeps the regex from backtracking into the middle of that gap.
const GAP = String.raw`(?:\s|\/\*[\s\S]*?\*\/|\/\/[^\n]*\n)*`;
const NOT_OBJECT = String.raw`(?![\s{]|\/[*/])`;
const COMPUTED_STYLE = new RegExp(String.raw`\sstyle\s*=\s*\{${GAP}${NOT_OBJECT}|\s(?:v-bind)?:style(?:\.[\w-]+)*\s*=\s*(["'])${GAP}${NOT_OBJECT}`
  + String.raw`|\{${GAP}\.\.\.|[{,]${GAP}\[|\sv-bind\s*=`, 'i');

/**
 * Check what a batch leaves, not each step: every name it set appears once on the page, and every
 * element it cleared has no name left in its opening tag (a spread or template literal can keep one).
 */
export function assertTransitionResult(code: string, names: Iterable<string>, clearedTags: Iterable<string>): void {
  for (const name of new Set(names)) {
    if (name && transitionNameUses(code, name) > 1) throw new Error(`INVALID_PROP: The name "${name}" is already used on this page.`);
  }
  for (const tag of clearedTags) {
    const setters = nameSetters(tag);
    if (/view-transition-name|viewTransitionName/.test(setters) || COMPUTED_STYLE.test(setters)) {
      throw new Error('UNSUPPORTED_OPERATION: Glide cannot clear this shared name, because an expression sets it or may set it. Edit it in source.');
    }
  }
}
