/**
 * Load the project's Tailwind theme: v3 through its own resolveConfig, v4 by
 * reading `@theme` blocks. Falls back to Tailwind's default token names.
 */

import { execFileSync } from 'node:child_process';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { createRequire } from 'node:module';
import postcss, { type Root } from 'postcss';
import { colorVariableRef, defaultTailwindTheme, type TailwindTheme } from './tailwind-tokens.js';
import { parseTSX } from './tsx-parser.js';

const CONFIG_NAMES = ['tailwind.config.js', 'tailwind.config.cjs', 'tailwind.config.mjs', 'tailwind.config.ts',
  'tailwind.config.cts', 'tailwind.config.mts'];
const SKIP_DIRS = new Set(['node_modules', '.git', 'dist', 'build', 'out', 'coverage', '.next', '.nuxt', '.svelte-kit',
  '.astro', '.turbo', '.vercel', '.cache', '.output']);
const RESCAN_MS = 2000;
export const CONVENTIONAL_STYLESHEETS = [
  'src/index.css',
  'src/styles.css',
  'src/app.css',
  'src/style.css',
  'app/globals.css',
  'styles/globals.css',
] as const;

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

const ENTRY_FILES = [
  'index.html',
  'src/main.tsx', 'src/main.ts', 'src/main.jsx', 'src/main.js',
  'src/index.tsx', 'src/index.ts', 'src/index.jsx', 'src/index.js',
  'src/App.tsx', 'src/App.jsx', 'src/App.vue', 'src/App.svelte',
  'src/routes/+layout.svelte', 'src/routes/+page.svelte',
  'src/layouts/Layout.astro', 'src/layouts/BaseLayout.astro', 'src/pages/index.astro',
  'app/layout.tsx', 'app/layout.jsx', 'src/app/layout.tsx', 'src/app/layout.jsx',
  'pages/_app.tsx', 'pages/_app.jsx', 'src/pages/_app.tsx', 'src/pages/_app.jsx',
];

/**
 * Resolve local project stylesheets imported from framework entrypoints in CSS cascade order
 * (imported CSS partials appear before the file that imports them).
 */
export function entryStylesheets(projectRoot: string): string[] {
  const root = path.resolve(projectRoot);
  const rootPrefix = root.endsWith(path.sep) ? root : root + path.sep;
  const isInsideProject = (file: string): boolean => {
    const resolved = path.resolve(file);
    const inRoot = process.platform === 'win32'
      ? resolved.toLowerCase().startsWith(rootPrefix.toLowerCase()) || resolved.toLowerCase() === root.toLowerCase()
      : resolved.startsWith(rootPrefix) || resolved === root;
    return inRoot && !/[\\/]node_modules[\\/]/i.test(resolved);
  };

  const resolveCssRef = (spec: string, fromFile: string): string | null => {
    const clean = spec.split(/[?#]/)[0].trim();
    if (!clean || !clean.toLowerCase().endsWith('.css') || /^(?:[a-z]+:)?\/\//i.test(clean) || clean.startsWith('data:')) {
      return null;
    }
    const candidates: string[] = [];
    if (clean.startsWith('./') || clean.startsWith('../')) {
      candidates.push(path.resolve(path.dirname(fromFile), clean));
    } else if (clean.startsWith('@/') || clean.startsWith('~/')) {
      const sub = clean.slice(2);
      candidates.push(path.resolve(root, 'src', sub), path.resolve(root, sub));
    } else if (clean.startsWith('/')) {
      const sub = clean.slice(1);
      candidates.push(path.resolve(root, sub), path.resolve(root, 'public', sub));
    } else {
      candidates.push(path.resolve(path.dirname(fromFile), clean), path.resolve(root, 'src', clean));
    }
    for (const candidate of candidates) {
      try {
        if (isInsideProject(candidate) && fs.existsSync(candidate) && fs.statSync(candidate).isFile()) {
          return path.resolve(candidate);
        }
      } catch {}
    }
    return null;
  };

  const visitedCss = new Set<string>();
  const ordered: string[] = [];
  const visitCss = (cssFile: string) => {
    const resolved = path.resolve(cssFile);
    const key = resolved.toLowerCase();
    if (visitedCss.has(key) || !isInsideProject(resolved)) return;
    visitedCss.add(key);
    let content = '';
    try { content = fs.readFileSync(resolved, 'utf8'); } catch { return; }
    try {
      const cssRoot = postcss.parse(content, { from: resolved });
      const nestedImports: string[] = [];
      cssRoot.walkAtRules('import', rule => {
        const match = /^(?:url\(\s*)?(?:"([^"]+)"|'([^']+)'|([^)\s;]+))/i.exec(rule.params.trim());
        const spec = match?.[1] ?? match?.[2] ?? match?.[3];
        if (!spec) return;
        const resolvedNested = resolveCssRef(spec, resolved);
        if (resolvedNested) nestedImports.push(resolvedNested);
      });
      for (const nextCss of nestedImports) visitCss(nextCss);
    } catch {}
    ordered.push(resolved);
  };

  for (const rel of ENTRY_FILES) {
    const entryFile = path.resolve(root, rel);
    if (!fs.existsSync(entryFile)) continue;
    let source = '';
    try { source = fs.readFileSync(entryFile, 'utf8'); } catch { continue; }
    const directSpecs: string[] = [];
    const ext = path.extname(entryFile).toLowerCase();
    if (ext === '.html' || ext === '.astro') {
      for (const match of source.matchAll(/<link\b[^>]*>/gi)) {
        const tag = match[0];
        if (!/\brel\s*=\s*(?:"[^"]*\bstylesheet\b[^"]*"|'[^']*\bstylesheet\b[^']*'|stylesheet\b)/i.test(tag)) continue;
        const href = /\bhref\s*=\s*(?:"([^"]+)"|'([^']+)'|([^\s>]+))/i.exec(tag);
        const val = href?.[1] ?? href?.[2] ?? href?.[3];
        if (val) directSpecs.push(val);
      }
    }
    const stripped = source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^\w:])\/\/[^\r\n]*/g, '$1');
    for (const match of stripped.matchAll(/(?:import\s+(?:[^'"]*?\s+from\s+)?|require\s*\(\s*)(["'])([^"']+\.css(?:\?[^"']*)?)\1/g)) {
      directSpecs.push(match[2]);
    }
    for (const spec of directSpecs) {
      const resolved = resolveCssRef(spec, entryFile);
      if (resolved) visitCss(resolved);
    }
  }

  return ordered;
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

const DARK_ATTR_RE = /^(?:html|:root|:host)?\[\s*(?:data-theme|data-mode|data-color-scheme)\s*=\s*(?:"dark"|'dark'|dark)\s*\]$/i;

/** True when a rule selector activates dark-mode CSS variables. */
export function isDarkThemeSelector(selector: string): boolean {
  const trimmed = selector.trim();
  return trimmed === '.dark'
    || trimmed === 'html.dark'
    || trimmed === ':root.dark'
    || trimmed === ':host.dark'
    || /^:host\(\s*\.dark\s*\)$/.test(trimmed)
    || DARK_ATTR_RE.test(trimmed);
}

/** Custom properties on `:root` (or a dark-mode selector when `dark` is set) used to resolve `var()`. */
function collectVars(root: Root, vars: Map<string, string>, dark = false): void {
  root.walkRules(rule => {
    const match = dark
      ? rule.selectors.some(isDarkThemeSelector)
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
  if (depth > 8 || !/var\(/i.test(value)) return value;
  let out = '';
  let i = 0;

  while (i < value.length) {
    const idx = value.slice(i).search(/var\(/i);
    if (idx < 0) {
      out += value.slice(i);
      break;
    }
    const callStart = i + idx;
    if (callStart > 0 && /[A-Za-z0-9_-]/.test(value[callStart - 1])) {
      out += value.slice(i, callStart + 4);
      i = callStart + 4;
      continue;
    }
    out += value.slice(i, callStart);

    let k = callStart + 4;
    let parenDepth = 1;
    let quote = '';
    let firstComma = -1;
    while (k < value.length && parenDepth > 0) {
      const ch = value[k];
      if (quote) {
        if (ch === '\\') { k += 2; continue; }
        if (ch === quote) quote = '';
      } else if (ch === '"' || ch === "'") {
        quote = ch;
      } else if (ch === '(') {
        parenDepth++;
      } else if (ch === ')') {
        parenDepth--;
        if (parenDepth === 0) break;
      } else if (ch === ',' && parenDepth === 1 && firstComma < 0) {
        firstComma = k;
      }
      k++;
    }

    if (parenDepth !== 0) {
      out += value.slice(callStart);
      break;
    }

    const argsEnd = firstComma >= 0 ? firstComma : k;
    const varNameMatch = /^\s*(--[\w-]+)\s*$/.exec(value.slice(callStart + 4, argsEnd));
    const whole = value.slice(callStart, k + 1);
    if (!varNameMatch) {
      out += whole;
      i = k + 1;
      continue;
    }
    const varName = varNameMatch[1];
    if (vars.has(varName)) {
      out += vars.get(varName)!;
    } else if (firstComma >= 0) {
      out += resolveVars(value.slice(firstComma + 1, k).trim(), vars, depth + 1);
    } else {
      out += whole;
    }
    i = k + 1;
  }

  return out === value ? value : resolveVars(out, vars, depth + 1);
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

const UNSTATIC = Symbol('unstatic');
const SUBPROCESS_SAFE_ENV = [
  'PATH', 'Path', 'PATHEXT', 'SYSTEMROOT', 'SystemRoot', 'WINDIR',
  'COMSPEC', 'TEMP', 'TMP', 'HOME', 'USERPROFILE', 'NODE_PATH', 'NODE_ENV',
];

function unwrapConfigExpr(node: any): any {
  while (node && (node.type === 'TSSatisfiesExpression' || node.type === 'TSAsExpression'
    || node.type === 'TSTypeAssertion' || node.type === 'ParenthesizedExpression')) {
    node = node.expression;
  }
  return node;
}

function staticPropertyKey(key: any): string | null {
  if (!key) return null;
  if (key.type === 'Identifier') return key.name;
  if (key.type === 'StringLiteral') return key.value;
  if (key.type === 'NumericLiteral') return String(key.value);
  return null;
}

function evalStaticConfigNode(node: any): unknown {
  const inner = unwrapConfigExpr(node);
  if (!inner) return UNSTATIC;
  if (inner.type === 'StringLiteral' || inner.type === 'NumericLiteral' || inner.type === 'BooleanLiteral') {
    return inner.value;
  }
  if (inner.type === 'NullLiteral') return null;
  if (inner.type === 'TemplateLiteral' && (!inner.expressions || inner.expressions.length === 0) && inner.quasis?.length === 1) {
    return inner.quasis[0].value?.cooked ?? '';
  }
  if (inner.type === 'UnaryExpression' && inner.prefix && (inner.operator === '-' || inner.operator === '+')) {
    const val = evalStaticConfigNode(inner.argument);
    return typeof val === 'number' ? (inner.operator === '-' ? -val : +val) : UNSTATIC;
  }
  if (inner.type === 'ArrayExpression') {
    const out: unknown[] = [];
    for (const el of inner.elements ?? []) {
      if (!el || el.type === 'SpreadElement') return UNSTATIC;
      const val = evalStaticConfigNode(el);
      if (val === UNSTATIC) return UNSTATIC;
      out.push(val);
    }
    return out;
  }
  if (inner.type === 'ObjectExpression') {
    const out: Record<string, unknown> = {};
    for (const prop of inner.properties ?? []) {
      if (prop.type !== 'ObjectProperty' || prop.computed) return UNSTATIC;
      const key = staticPropertyKey(prop.key);
      if (key === null) return UNSTATIC;
      const val = evalStaticConfigNode(prop.value);
      if (val === UNSTATIC) return UNSTATIC;
      Object.defineProperty(out, key, { value: val, enumerable: true, configurable: true, writable: true });
    }
    return out;
  }
  return UNSTATIC;
}

function tryParseStaticV3Config(source: string): Record<string, any> | null {
  let ast: any;
  try {
    ast = parseTSX(source, { jsx: false });
  } catch {
    return null;
  }
  let exportedExpr: any = null;
  for (const stmt of ast.program?.body ?? []) {
    if (!stmt || stmt.type === 'EmptyStatement') continue;
    if (stmt.type === 'TSTypeAliasDeclaration' || stmt.type === 'TSInterfaceDeclaration'
      || stmt.type === 'TSDeclareFunction' || stmt.type === 'TSModuleDeclaration') {
      continue;
    }
    if (stmt.type === 'ImportDeclaration') {
      if (stmt.importKind === 'type' || (stmt.specifiers?.length && stmt.specifiers.every((s: any) => s.importKind === 'type'))) {
        continue;
      }
      return null;
    }
    if (stmt.type === 'ExportDefaultDeclaration') {
      if (exportedExpr !== null) return null;
      exportedExpr = stmt.declaration;
      continue;
    }
    if (stmt.type === 'ExpressionStatement' && stmt.expression?.type === 'AssignmentExpression' && stmt.expression.operator === '=') {
      const left = stmt.expression.left;
      const isModuleExports = left?.type === 'MemberExpression' && !left.computed
        && left.object?.type === 'Identifier' && left.object.name === 'module'
        && left.property?.type === 'Identifier' && left.property.name === 'exports';
      if (!isModuleExports || exportedExpr !== null) return null;
      exportedExpr = stmt.expression.right;
      continue;
    }
    return null;
  }
  if (!exportedExpr) return null;
  const evaluated = evalStaticConfigNode(exportedExpr);
  if (!evaluated || typeof evaluated !== 'object' || Array.isArray(evaluated)) return null;
  const cfg = evaluated as Record<string, any>;
  if (cfg.plugins !== undefined && (!Array.isArray(cfg.plugins) || cfg.plugins.length > 0)) return null;
  if (cfg.presets !== undefined && (!Array.isArray(cfg.presets) || cfg.presets.length > 0)) return null;
  return cfg;
}

interface ExtractedV3ConfigData {
  colors: any;
  fontFamily: any;
  fontWeightTokens: string[];
  fontSize: any;
  spacing: any;
  screens: any;
  ownColors: any;
  ownExtendColors: any;
  ownFonts: any;
  ownExtendFonts: any;
  deps: string[];
}

function loadDynamicV3InSubprocess(pkgDir: string, configPath: string, projectRoot: string): ExtractedV3ConfigData {
  const env: Record<string, string> = {};
  for (const key of SUBPROCESS_SAFE_ENV) {
    if (process.env[key] !== undefined) env[key] = process.env[key]!;
  }
  const loaderScript = [
    "const path = require('node:path');",
    "const { createRequire } = require('node:module');",
    "const [pkgDir, configPath, projectRoot] = process.argv.slice(-3);",
    "const req = createRequire(path.join(pkgDir, 'package.json'));",
    "let loadConfig = null;",
    "try { loadConfig = req('./loadConfig.js'); } catch {}",
    "const loaded = loadConfig ? loadConfig(configPath) : req(configPath);",
    "const config = loaded && loaded.default !== undefined ? loaded.default : loaded;",
    "const resolved = (req('./resolveConfig.js')(config || {}) || {}).theme || {};",
    "function sanitizeColors(val, seen = new WeakSet()) {",
    "  if (typeof val === 'string') return val;",
    "  if (typeof val === 'function') return '';",
    "  if (!val || typeof val !== 'object' || Array.isArray(val) || seen.has(val)) return undefined;",
    "  seen.add(val);",
    "  const out = {};",
    "  try { for (const [k, v] of Object.entries(val)) { const s = sanitizeColors(v, seen); if (s !== undefined) out[k] = s; } }",
    "  finally { seen.delete(val); }",
    "  return out;",
    "}",
    "function sanitizeFonts(val, seen = new WeakSet()) {",
    "  if (typeof val === 'string') return val;",
    "  if (Array.isArray(val)) return val.filter(item => typeof item === 'string');",
    "  if (!val || typeof val !== 'object' || seen.has(val)) return undefined;",
    "  seen.add(val);",
    "  const out = {};",
    "  try { for (const [k, v] of Object.entries(val)) { const s = sanitizeFonts(v, seen); if (s !== undefined) out[k] = s; } }",
    "  finally { seen.delete(val); }",
    "  return out;",
    "}",
    "const fontSize = {};",
    "for (const [k, v] of Object.entries(resolved.fontSize || {})) { const s = Array.isArray(v) ? v[0] : v; if (typeof s === 'string') fontSize[k] = s; }",
    "const spacing = {};",
    "for (const [k, v] of Object.entries(resolved.spacing || {})) { if (typeof v === 'string') spacing[k] = v; }",
    "const screens = {};",
    "for (const [k, v] of Object.entries(resolved.screens || {})) { const m = typeof v === 'string' ? v : (v && typeof v.min === 'string' ? v.min : null); if (m) screens[k] = m; }",
    "const rootResolved = path.resolve(projectRoot).toLowerCase();",
    "const rootPrefix = rootResolved.endsWith(path.sep) ? rootResolved : rootResolved + path.sep;",
    "const deps = [];",
    "for (const key of Object.keys(require.cache)) {",
    "  const abs = path.resolve(key);",
    "  const lower = abs.toLowerCase();",
    "  if ((lower === rootResolved || lower.startsWith(rootPrefix)) && !/[\\\\/]node_modules[\\\\/]/i.test(abs)) deps.push(abs);",
    "}",
    "process.stdout.write(JSON.stringify({",
    "  colors: sanitizeColors(resolved.colors) || {},",
    "  fontFamily: sanitizeFonts(resolved.fontFamily) || {},",
    "  fontWeightTokens: Object.keys(resolved.fontWeight || {}),",
    "  fontSize, spacing, screens,",
    "  ownColors: sanitizeColors(config && config.theme && config.theme.colors) || {},",
    "  ownExtendColors: sanitizeColors(config && config.theme && config.theme.extend && config.theme.extend.colors) || {},",
    "  ownFonts: sanitizeFonts(config && config.theme && config.theme.fontFamily) || {},",
    "  ownExtendFonts: sanitizeFonts(config && config.theme && config.theme.extend && config.theme.extend.fontFamily) || {},",
    "  deps,",
    "}));",
  ].join('\n');

  const raw = execFileSync(process.execPath, ['-e', loaderScript, '--', pkgDir, configPath, projectRoot], {
    timeout: 5000,
    maxBuffer: 4 * 1024 * 1024,
    env,
    cwd: path.dirname(configPath),
    encoding: 'utf8',
    windowsHide: true,
  });
  return JSON.parse(raw) as ExtractedV3ConfigData;
}

function populateV3Theme(data: ExtractedV3ConfigData, cssFiles: string[]): TailwindTheme {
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
    fontWeightTokens: new Set(data.fontWeightTokens),
    spacing: new Map(),
    breakpoints: new Map(),
  };
  flattenColors(data.colors, theme.colors);
  recordDarkColors(theme, vars, darkVars);
  for (const [name, value] of theme.colors) theme.colors.set(name, finishColor(value, vars));
  const own = new Map<string, string>();
  flattenColors(data.ownColors, own);
  flattenColors(data.ownExtendColors, own);
  for (const name of own.keys()) theme.projectColors.add(name);
  flattenFonts(data.fontFamily, theme.fontFamilies);
  for (const [name, value] of theme.fontFamilies) theme.fontFamilies.set(name, resolveVars(value, vars));
  const ownFonts = new Map<string, string>();
  flattenFonts(data.ownFonts, ownFonts);
  flattenFonts(data.ownExtendFonts, ownFonts);
  for (const name of ownFonts.keys()) theme.projectFonts.add(name);
  for (const [name, value] of Object.entries(data.fontSize || {})) {
    const size = Array.isArray(value) ? value[0] : value;
    if (typeof size === 'string') theme.fontSizes.set(name, size);
  }
  for (const [name, value] of Object.entries(data.spacing || {})) {
    if (typeof value === 'string') theme.spacing.set(name, value);
  }
  for (const [name, value] of Object.entries(data.screens || {})) {
    const min = typeof value === 'string' ? value : (value as any)?.min;
    if (typeof min === 'string') theme.breakpoints.set(name, min);
  }
  return theme;
}

function loadV3(
  pkgDir: string,
  configPath: string | undefined,
  cssFiles: string[],
  projectRoot: string,
): { theme: TailwindTheme; extraFiles: string[] } {
  const staticConfig = configPath ? tryParseStaticV3Config(fs.readFileSync(configPath, 'utf8')) : {};
  if (staticConfig !== null) {
    const requireFromTailwind = createRequire(path.join(pkgDir, 'package.json'));
    const resolved = requireFromTailwind('./resolveConfig.js')(staticConfig).theme || {};
    return {
      theme: populateV3Theme({
        colors: resolved.colors,
        fontFamily: resolved.fontFamily,
        fontWeightTokens: Object.keys(resolved.fontWeight || {}),
        fontSize: resolved.fontSize,
        spacing: resolved.spacing,
        screens: resolved.screens,
        ownColors: staticConfig?.theme?.colors,
        ownExtendColors: staticConfig?.theme?.extend?.colors,
        ownFonts: staticConfig?.theme?.fontFamily,
        ownExtendFonts: staticConfig?.theme?.extend?.fontFamily,
        deps: [],
      }, cssFiles),
      extraFiles: [],
    };
  }
  const extracted = loadDynamicV3InSubprocess(pkgDir, configPath!, projectRoot);
  return {
    theme: populateV3Theme(extracted, cssFiles),
    extraFiles: extracted.deps,
  };
}

function build(
  pkg: ReturnType<typeof tailwindPackage>,
  configPath: string | undefined,
  cssFiles: string[],
  projectRoot: string,
): { theme: TailwindTheme; extraFiles: string[] } {
  if (pkg?.major === 3) return loadV3(pkg.dir, configPath, cssFiles, projectRoot);
  const usesV4Css = cssFiles.some(file => {
    try { return /@theme\b|@import\s+['"]tailwindcss['"]/.test(fs.readFileSync(file, 'utf8')); } catch { return false; }
  });
  return {
    theme: pkg?.major === 4 || usesV4Css ? loadV4(pkg?.dir ?? null, cssFiles) : defaultTailwindTheme(),
    extraFiles: [],
  };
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
  const baseFiles = [...(configPath ? [configPath] : []), ...(pkg ? [path.join(pkg.dir, 'package.json')] : []), ...cssFiles];
  const cachedExtra = cached ? cached.files.filter(file => !baseFiles.includes(file)) : [];
  const candidateFiles = cachedExtra.length ? [...baseFiles, ...cachedExtra] : baseFiles;
  if (cached && stampOf(candidateFiles) === cached.stamp) {
    cached.scannedAt = now;
    return cached.theme;
  }
  let files = baseFiles;
  let theme: TailwindTheme;
  try {
    const built = build(pkg, configPath, cssFiles, root);
    theme = built.theme;
    if (built.extraFiles.length) {
      files = [...new Set([...baseFiles, ...built.extraFiles])];
    }
  } catch (error) {
    console.warn('[Glide] Could not read the Tailwind theme; using default token names.', error);
    theme = defaultTailwindTheme();
  }
  cache.set(root, { theme, stamp: stampOf(files), files, scannedAt: now });
  return theme;
}
