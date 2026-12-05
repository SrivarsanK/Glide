/**
 * Cross-document view transitions for multi-page sites.
 * The rule is plain CSS. A link opts out with data-transition="none"; the editor
 * bridge skips that navigation. A published page does not load the bridge, so a
 * "none" link still cross-fades there until the site runs the same pageswap check.
 */
import * as fs from 'node:fs';
import * as path from 'node:path';
import { projectStylesheets } from './tailwind-theme.js';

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
  const files = projectStylesheets(root);
  const entry = files.find(file => {
    try { return /@import\s+['"]tailwindcss['"]|@tailwind\s+base|@theme\b/.test(fs.readFileSync(file, 'utf8')); }
    catch { return false; }
  });
  if (entry) return entry;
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
  return source.match(new RegExp(pattern, 'g'))?.length ?? 0;
}

/** The opening tag, so a name on a child does not count as this element's own. */
function ownTransitionSource(elementSource: string): string {
  let quote = '';
  let braces = 0;
  for (let i = 0; i < elementSource.length; i++) {
    const ch = elementSource[i];
    if (quote) {
      if (ch === '\\') { i++; continue; }
      if (ch === quote) quote = '';
      continue;
    }
    if (ch === '"' || ch === "'" || ch === '`') { quote = ch; continue; }
    if (ch === '{') { braces++; continue; }
    if (ch === '}') { braces = Math.max(0, braces - 1); continue; }
    if (ch === '>' && braces === 0) return elementSource.slice(0, i + 1);
  }
  return elementSource;
}

/** Refuse a name another element on the page already uses. `elementSource` is the element being edited. */
export function assertTransitionNameFree(source: string, elementSource: string, name: string): void {
  if (name === '') return;
  checkTransitionName(name);
  if (transitionNameUses(source, name) > transitionNameUses(ownTransitionSource(elementSource), name)) {
    throw new Error(`INVALID_PROP: The name "${name}" is already used on this page.`);
  }
}

export interface TransitionClaim { start: number; end: number; name: string }

function ownUses(source: string, start: number, end: number, name: string): number {
  return transitionNameUses(ownTransitionSource(source.slice(start, end)), name);
}

/**
 * Refuse a name another element still uses after this batch. `prior` is the final name of
 * every edited element, one entry each: the last edit wins, and an empty name releases it.
 */
export function assertTransitionClaim(source: string, start: number, end: number, name: string, prior: TransitionClaim[]): void {
  if (name === '') return;
  checkTransitionName(name);
  let extra = transitionNameUses(source, name) - ownUses(source, start, end, name);
  for (const claim of prior) {
    if (claim.start === start && claim.end === end) continue;
    extra += (claim.name === name ? 1 : 0) - ownUses(source, claim.start, claim.end, name);
  }
  if (extra > 0) throw new Error(`INVALID_PROP: The name "${name}" is already used on this page.`);
}
