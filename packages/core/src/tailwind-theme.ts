/**
 * Load the project's Tailwind theme: v3 through its own resolveConfig, v4 by
 * reading `@theme` blocks. Falls back to Tailwind's default token names.
 */

import * as fs from 'node:fs';
import * as path from 'node:path';
import { createRequire } from 'node:module';
import postcss, { type Root } from 'postcss';
import { colorVariableRef, defaultTailwindTheme, type TailwindTheme } from './tailwind-tokens.js';

const CONFIG_NAMES = ['tailwind.config.js', 'tailwind.config.cjs', 'tailwind.config.mjs', 'tailwind.config.ts',
  'tailwind.config.cts', 'tailwind.config.mts'];
const SKIP_DIRS = new Set(['node_modules', '.git', 'dist', 'build', 'out', 'coverage', '.next', '.nuxt', '.svelte-kit',
  '.astro', '.turbo', '.vercel', '.cache', '.output']);
const RESCAN_MS = 2000;

interface CacheEntry { theme: TailwindTheme; stamp: string; files: string[]; scannedAt: number }
const cache = new Map<string, CacheEntry>();

function findCssFiles(root: string): string[] {
  const found: string[] = [];
  const walk = (dir: string, depth: number) => {
    if (depth > 6 || found.length >= 300) return;
    let entries: fs.Dirent[];
    try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
    for (const entry of entries) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory() && !SKIP_DIRS.has(entry.name) && !entry.name.startsWith('.')) walk(full, depth + 1);
      else if (entry.isFile() && entry.name.endsWith('.css')) found.push(full);
    }
  };
  walk(root, 0);
  return found.sort();
}

/** Stylesheets under the project, the same walk `loadTailwindTheme` uses. */
export function projectStylesheets(root: string): string[] {
  return findCssFiles(path.resolve(root));
}

function stampOf(files: string[]): string {
  return files.map(file => {
    try { return `${file}@${fs.statSync(file).mtimeMs}`; } catch { return `${file}@-`; }
  }).join('|');
}

function tailwindPackage(root: string): { dir: string; major: number } | null {
  try {
    const pkgPath = createRequire(path.join(root, 'package.json')).resolve('tailwindcss/package.json');
    const major = parseInt(JSON.parse(fs.readFileSync(pkgPath, 'utf8')).version, 10);
    return { dir: path.dirname(pkgPath), major };
  } catch {
    return null;
  }
}

/** Custom properties on `:root` (or `.dark` when `dark` is set) used to resolve `var()`. */
function collectVars(root: Root, vars: Map<string, string>, dark = false): void {
  root.walkRules(rule => {
    const match = dark
      ? rule.selectors.some(selector => selector.trim() === '.dark')
      : rule.selectors.some(selector => /^(:root|html|:host)$/.test(selector.trim()));
    if (!match) return;
    // Skip nested rules (e.g. `.dark { :root }`) and conditional at-rules such as `@media (prefers-color-scheme: dark)`.
    for (let parent = rule.parent; parent && parent.type !== 'root'; parent = parent.parent) {
      if (parent.type === 'rule') return;
      if (parent.type === 'atrule') {
        const name = parent.name.toLowerCase();
        if (name === 'layer') continue;
        if (name === 'media' && (/^\s*(all|screen)\s*$/i.test(parent.params) || /prefers-color-scheme\s*:\s*light/i.test(parent.params))) continue;
        return;
      }
    }
    rule.walkDecls(/^--/, decl => { if (decl.parent === rule) vars.set(decl.prop, decl.value); });
  });
}

function resolveVars(value: string, vars: Map<string, string>, depth = 0): string {
  if (depth > 5 || !value.includes('var(')) return value;
  const next = value.replace(/var\(\s*(--[\w-]+)\s*(?:,\s*([^()]*))?\)/g,
    (whole, name: string, fallback?: string) => vars.get(name) ?? fallback?.trim() ?? whole);
  return next === value ? value : resolveVars(next, vars, depth + 1);
}

/** shadcn v3 stores bare `H S% L%` channels; `hsl(var(--x) / <alpha-value>)` resolves to a color. */
function finishColor(value: string, vars: Map<string, string>): string {
  return resolveVars(value.replace(/\s*\/\s*<alpha-value>/g, '').replace(/<alpha-value>/g, '1'), vars);
}

/** A token that points at a variable `.dark` also sets is listed under that same name. */
function recordDarkColors(theme: TailwindTheme, vars: Map<string, string>, darkVars: Map<string, string>): void {
  const darkColors = new Map<string, string>();
  for (const [name, raw] of theme.colors) {
    const ref = colorVariableRef(raw);
    if (!ref) continue;
    const dark = darkVars.get(ref.variable);
    if (dark === undefined) continue;
    const overridden = new Map(vars);
    overridden.set(ref.variable, dark);
    darkColors.set(name, finishColor(raw, overridden));
  }
  if (darkColors.size) theme.darkColors = darkColors;
}

function applyThemeBlocks(css: Root, theme: TailwindTheme, vars: Map<string, string>, isProject: boolean): void {
  css.walkAtRules('theme', rule => {
    rule.each(node => {
      if (node.type !== 'decl' || !node.prop.startsWith('--')) return;
      const { prop, value } = node;
      vars.set(prop, value);
      if (value.trim() === 'initial') {
        if (prop === '--*') { theme.colors.clear(); theme.fontSizes.clear(); theme.fontFamilies.clear(); theme.projectFonts.clear(); theme.breakpoints.clear(); theme.spacing.clear(); delete theme.spacingStep; }
        if (prop === '--color-*') theme.colors.clear();
        if (prop === '--text-*') theme.fontSizes.clear();
        if (prop === '--font-*') { theme.fontFamilies.clear(); theme.projectFonts.clear(); }
        if (prop === '--breakpoint-*') theme.breakpoints.clear();
        if (prop === '--spacing-*' || prop === '--spacing') { theme.spacing.clear(); delete theme.spacingStep; }
        return;
      }
      const token = (prefix: string) => prop.startsWith(prefix) && !prop.slice(prefix.length).includes('--') ? prop.slice(prefix.length) : null;
      const color = token('--color-'), text = token('--text-'), breakpoint = token('--breakpoint-'), font = token('--font-');
      if (color) { theme.colors.set(color, value); if (isProject) theme.projectColors.add(color); }
      else if (text && !text.startsWith('shadow-')) theme.fontSizes.set(text, value);
      // `--font-weight-*` is a weight, and `--font-sans--font-feature-settings` is already excluded by the `--` check.
      else if (font && !font.startsWith('weight-')) { theme.fontFamilies.set(font, value); if (isProject) theme.projectFonts.add(font); }
      else if (breakpoint) theme.breakpoints.set(breakpoint, value);
      else if (prop === '--spacing') theme.spacingStep = value;
    });
  });
}

function loadV4(pkgDir: string | null, cssFiles: string[]): TailwindTheme {
  const theme = defaultTailwindTheme();
  theme.version = 4;
  const vars = new Map<string, string>();
  const defaults = pkgDir ? path.join(pkgDir, 'theme.css') : null;
  if (defaults && fs.existsSync(defaults)) {
    // Replace the bundled name list with the real default palette and scale.
    theme.colors.clear(); theme.fontSizes.clear(); theme.fontFamilies.clear(); theme.breakpoints.clear(); theme.spacing.clear();
    theme.colors.set('inherit', ''); theme.colors.set('current', ''); theme.colors.set('transparent', 'transparent');
    // Tailwind v4 keeps built-in `0` and `px` spacing utilities alongside `--spacing`.
    theme.spacing.set('0', '0px'); theme.spacing.set('px', '1px');
    applyThemeBlocks(postcss.parse(fs.readFileSync(defaults, 'utf8')), theme, vars, false);
  }
  const parsed = cssFiles.flatMap(file => {
    try { return [postcss.parse(fs.readFileSync(file, 'utf8'), { from: file })]; } catch { return []; }
  });
  const darkVars = new Map<string, string>();
  for (const css of parsed) collectVars(css, vars);
  for (const css of parsed) collectVars(css, darkVars, true);
  for (const css of parsed) applyThemeBlocks(css, theme, vars, true);
  recordDarkColors(theme, vars, darkVars);
  for (const [name, value] of theme.colors) theme.colors.set(name, finishColor(value, vars));
  for (const [name, value] of theme.fontSizes) theme.fontSizes.set(name, resolveVars(value, vars));
  for (const [name, value] of theme.fontFamilies) theme.fontFamilies.set(name, resolveVars(value, vars));
  for (const [name, value] of theme.breakpoints) theme.breakpoints.set(name, resolveVars(value, vars));
  if (theme.spacingStep) theme.spacingStep = resolveVars(theme.spacingStep, vars);
  return theme;
}

function fontStack(value: unknown): string | null {
  if (typeof value === 'string') return value;
  if (!Array.isArray(value)) return null;
  const names = value.filter((item): item is string => typeof item === 'string');
  return names.length ? names.join(', ') : null;
}

function flattenFonts(fonts: any, into: Map<string, string>, prefix = ''): void {
  if (!fonts || typeof fonts !== 'object' || Array.isArray(fonts)) return;
  for (const [key, value] of Object.entries(fonts)) {
    const name = key === 'DEFAULT' ? prefix : prefix ? `${prefix}-${key}` : key;
    if (!name) continue;
    const stack = fontStack(value);
    if (stack !== null) into.set(name, stack);
    else flattenFonts(value, into, name);
  }
}

function flattenColors(colors: any, into: Map<string, string>, prefix = ''): void {
  if (!colors || typeof colors !== 'object') return;
  for (const [key, value] of Object.entries(colors)) {
    const name = key === 'DEFAULT' ? prefix : prefix ? `${prefix}-${key}` : key;
    if (!name) continue;
    if (typeof value === 'string') into.set(name, value);
    else if (typeof value === 'function') into.set(name, '');
    else flattenColors(value, into, name);
  }
}

function loadV3(pkgDir: string, configPath: string | undefined, cssFiles: string[]): TailwindTheme {
  const requireFromTailwind = createRequire(path.join(pkgDir, 'package.json'));
  let config: any = {};
  if (configPath) {
    // Re-read an edited config instead of Node's cached module.
    delete requireFromTailwind.cache[configPath];
    let loadConfig: ((file: string) => any) | null = null;
    try { loadConfig = requireFromTailwind('./loadConfig.js'); } catch { /* Tailwind < 3.3 */ }
    const loaded = loadConfig ? loadConfig(configPath) : requireFromTailwind(configPath);
    config = loaded?.default ?? loaded;
  }
  const resolved = requireFromTailwind('./resolveConfig.js')(config || {}).theme || {};
  const vars = new Map<string, string>();
  const darkVars = new Map<string, string>();
  for (const file of cssFiles) {
    try {
      const css = postcss.parse(fs.readFileSync(file, 'utf8'), { from: file });
      collectVars(css, vars);
      collectVars(css, darkVars, true);
    } catch { /* skip */ }
  }
  const theme: TailwindTheme = {
    version: 3,
    colors: new Map(),
    projectColors: new Set(),
    fontSizes: new Map(),
    fontFamilies: new Map(),
    projectFonts: new Set(),
    spacing: new Map(),
    breakpoints: new Map(),
  };
  flattenColors(resolved.colors, theme.colors);
  recordDarkColors(theme, vars, darkVars);
  for (const [name, value] of theme.colors) theme.colors.set(name, finishColor(value, vars));
  const own = new Map<string, string>();
  flattenColors(config?.theme?.colors, own);
  flattenColors(config?.theme?.extend?.colors, own);
  for (const name of own.keys()) theme.projectColors.add(name);
  flattenFonts(resolved.fontFamily, theme.fontFamilies);
  for (const [name, value] of theme.fontFamilies) theme.fontFamilies.set(name, resolveVars(value, vars));
  const ownFonts = new Map<string, string>();
  flattenFonts(config?.theme?.fontFamily, ownFonts);
  flattenFonts(config?.theme?.extend?.fontFamily, ownFonts);
  for (const name of ownFonts.keys()) theme.projectFonts.add(name);
  for (const [name, value] of Object.entries(resolved.fontSize || {})) {
    const size = Array.isArray(value) ? value[0] : value;
    if (typeof size === 'string') theme.fontSizes.set(name, size);
  }
  for (const [name, value] of Object.entries(resolved.spacing || {})) {
    if (typeof value === 'string') theme.spacing.set(name, value);
  }
  for (const [name, value] of Object.entries(resolved.screens || {})) {
    const min = typeof value === 'string' ? value : (value as any)?.min;
    if (typeof min === 'string') theme.breakpoints.set(name, min);
  }
  return theme;
}

function build(pkg: ReturnType<typeof tailwindPackage>, configPath: string | undefined, cssFiles: string[]): TailwindTheme {
  if (pkg?.major === 3) return loadV3(pkg.dir, configPath, cssFiles);
  const usesV4Css = cssFiles.some(file => {
    try { return /@theme\b|@import\s+['"]tailwindcss['"]/.test(fs.readFileSync(file, 'utf8')); } catch { return false; }
  });
  return pkg?.major === 4 || usesV4Css ? loadV4(pkg?.dir ?? null, cssFiles) : defaultTailwindTheme();
}

export interface ThemePanelToken { name: string; value: string; dark?: string }

/** Project colors and fonts the editor can change, plus the read-only palette. */
export function themePanel(theme: TailwindTheme): { colors: ThemePanelToken[]; fonts: ThemePanelToken[]; palette: ThemePanelToken[] } {
  const listed = (names: Iterable<string>, values: Map<string, string>, dark?: Map<string, string>): ThemePanelToken[] =>
    [...names].flatMap(name => {
      const value = values.get(name);
      if (!value) return [];
      const night = dark?.get(name);
      return [{ name, value, ...(night ? { dark: night } : {}) }];
    });
  return {
    colors: listed(theme.projectColors, theme.colors, theme.darkColors),
    fonts: listed(theme.projectFonts, theme.fontFamilies),
    palette: listed([...theme.colors.keys()].filter(name => !theme.projectColors.has(name) && !['inherit', 'current', 'transparent'].includes(name)), theme.colors),
  };
}

/** A Tailwind v3 config at the project root, when one is there. */
export function themeConfigFile(projectRoot: string): string | null {
  const root = path.resolve(projectRoot);
  return CONFIG_NAMES.map(name => path.join(root, name)).find(file => fs.existsSync(file)) ?? null;
}

/**
 * The project's Tailwind theme. Cached; re-read when the config, the Tailwind
 * package, or a project stylesheet changes. Never throws.
 */
export function loadTailwindTheme(projectRoot: string): TailwindTheme {
  const root = path.resolve(projectRoot);
  const cached = cache.get(root);
  const now = Date.now();
  if (cached && now - cached.scannedAt < RESCAN_MS && stampOf(cached.files) === cached.stamp) return cached.theme;
  const pkg = tailwindPackage(root);
  const configPath = CONFIG_NAMES.map(name => path.join(root, name)).find(file => fs.existsSync(file));
  const cssFiles = findCssFiles(root);
  const files = [...(configPath ? [configPath] : []), ...(pkg ? [path.join(pkg.dir, 'package.json')] : []), ...cssFiles];
  const stamp = stampOf(files);
  if (cached && cached.stamp === stamp) {
    cached.scannedAt = now;
    return cached.theme;
  }
  let theme: TailwindTheme;
  try {
    theme = build(pkg, configPath, cssFiles);
  } catch (error) {
    console.warn('[Glide] Could not read the Tailwind theme; using default token names.', error);
    theme = defaultTailwindTheme();
  }
  cache.set(root, { theme, stamp, files, scannedAt: now });
  return theme;
}
