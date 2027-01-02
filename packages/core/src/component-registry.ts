/**
 * component-registry.ts — Component segregation engine for Glide.
 *
 * Scans a project's source files and groups every discovered JSX/HTML element
 * into isolated `ComponentBucket` entries keyed by component name + file.
 *
 * Each bucket carries:
 *   - component name, file, export type, line/col of the function declaration
 *   - elements array: every JSX/HTML node inside that component
 *   - isRoot flag on the outermost returned element
 *   - co-located CSS / module file paths
 *
 * Supports React (JSX/TSX), Vue SFC, Svelte, plain HTML.
 * buildRegistry() is a static one-shot scan.
 * watchRegistry() adds chokidar-based incremental updates.
 */

import * as fs from 'fs';
import * as path from 'path';
import chokidar, { type FSWatcher } from 'chokidar';
import _traverse, { type NodePath } from '@babel/traverse';
import * as t from '@babel/types';
import parseDOMModule from 'html-dom-parser';
import { isOptionalCompilerError, loadVueCompilerSfc, OptionalCompilerError } from './optional-compiler.js';
import { formatErrorMessage } from './terminal.js';
import type { FrameworkId } from './types.js';
import { detectProjectMeta } from './detect.js';
import { findAstroFrontmatterEnd } from './utils.js';
import { parseTSX } from './tsx-parser.js';

interface RegistryDomNode {
  type?: string;
  name?: string;
  data?: string;
  attribs?: Record<string, string>;
  startIndex?: number | null;
  children?: RegistryDomNode[];
}
type ParseDOMFn = (html: string, options?: { withStartIndices?: boolean }) => RegistryDomNode[];

type TraverseFn = typeof _traverse.default;

// CJS interop
const traverse = ((_traverse as unknown as { default?: TraverseFn }).default ?? _traverse) as unknown as TraverseFn;
const parseDOM = ((parseDOMModule as unknown as { default?: ParseDOMFn }).default ?? parseDOMModule) as ParseDOMFn;

const IGNORED_WATCH_DIRS = new Set([
  'node_modules',
  '.git',
  'dist',
  'build',
  '.next',
  '.svelte-kit',
  '.nuxt',
]);

/** Match ignored directory segments relative to the watched project root. */
export function isIgnoredWatchPath(projectRoot: string, targetPath: string): boolean {
  const relative = path.relative(projectRoot, targetPath);
  if (!relative || relative === '..' || relative.startsWith(`..${path.sep}`) || path.isAbsolute(relative)) {
    return false;
  }
  return relative.split(/[\\/]/).some(part => IGNORED_WATCH_DIRS.has(part.toLowerCase()));
}

// ── Public types ──────────────────────────────────────────────────────────────

export interface RegistryElement {
  /** data-gl-source value or `file:line:col` fallback — stable ID */
  id: string;
  tagName: string;
  line: number;
  column: number;
  /** True when this element is the outermost node returned by the component */
  isRoot: boolean;
  /** Static className tokens (empty when dynamic / unresolvable) */
  classNames: string[];
  /** Trimmed direct text content ≤ 25 chars */
  text?: string;
}

export interface ComponentBucket {
  /** PascalCase/camelCase component name. 'Anonymous' for unnamed exports. */
  name: string;
  /** Absolute path to the source file */
  file: string;
  /** How the component is exported */
  exportType: 'default' | 'named' | 'anonymous' | 'sfc' | 'html';
  /** 1-indexed line of the function/export declaration */
  line: number;
  column: number;
  /** All JSX/HTML elements found inside this component */
  elements: RegistryElement[];
  /** Co-located CSS files in the same directory with the same stem */
  cssFiles: string[];
}

export interface ComponentRegistry {
  projectRoot: string;
  /** ISO timestamp of last build */
  generatedAt: string;
  framework: FrameworkId;
  buckets: ComponentBucket[];
  /** Present when files were skipped because an optional framework compiler was missing or unsupported. */
  incomplete?: {
    reason: string;
    skippedFiles: string[];
    /** ISO timestamp of the prior complete snapshot whose `buckets` were preserved on disk. */
    preservedFrom?: string;
  };
}

export interface RegistryOptions {
  projectRoot: string;
  /** Explicit list of source files. Omit to auto-discover from srcDir. */
  sourceFiles?: string[];
}

// ── Internal helpers ──────────────────────────────────────────────────────────

const CSS_EXTS = ['.css', '.module.css', '.scss', '.module.scss', '.less'];

function findColocatedCss(filePath: string): string[] {
  const dir = path.dirname(filePath);
  const stem = path.basename(filePath, path.extname(filePath));
  return CSS_EXTS
    .map(ext => path.join(dir, stem + ext))
    .filter(p => fs.existsSync(p));
}

function trimText(raw: string): string | undefined {
  const t = raw.trim();
  if (!t) return undefined;
  return t.length > 25 ? t.slice(0, 22) + '...' : t;
}

function normalizeRegistryPath(filePath: string): string {
  return filePath.replace(/\\/g, '/');
}

function offsetToLineColumn(code: string, offset: number): { line: number; column: number } {
  const safeOffset = Math.max(0, Math.min(offset, code.length));
  const before = code.slice(0, safeOffset);
  const lastNewline = before.lastIndexOf('\n');
  const line = before.split('\n').length;
  const column = safeOffset - lastNewline;
  return { line, column };
}

function blankPreservingNewlines(match: string): string {
  return match.replace(/[^\n]/g, ' ');
}

// ── Source file discovery ─────────────────────────────────────────────────────

const SOURCE_EXTS = new Set(['.jsx', '.tsx', '.vue', '.svelte', '.astro', '.html', '.js', '.ts']);
const IGNORE_DIRS = new Set(['node_modules', '.git', 'dist', 'build', '.next', '.nuxt', 'coverage', '__tests__', 'test', 'tests']);

export function collectSourceFiles(dir: string, extensions: ReadonlySet<string> = SOURCE_EXTS): string[] {
  const results: string[] = [];
  function walk(current: string) {
    let entries: fs.Dirent[];
    try { entries = fs.readdirSync(current, { withFileTypes: true }); } catch { return; }
    for (const entry of entries) {
      if (entry.isDirectory()) {
        if (IGNORE_DIRS.has(entry.name) || entry.name.startsWith('.')) continue;
        walk(path.join(current, entry.name));
      } else if (entry.isFile() && extensions.has(path.extname(entry.name).toLowerCase())) {
        results.push(path.join(current, entry.name));
      }
    }
  }
  walk(dir);
  return results;
}

// ── JSX/TSX: component extraction ────────────────────────────────────────────

interface RawComponent {
  name: string;
  exportType: 'default' | 'named' | 'anonymous';
  line: number;
  column: number;
  functionPath: NodePath;
}

function extractJsxComponents(ast: t.File): RawComponent[] {
  const components: RawComponent[] = [];

  traverse(ast, {
    // export default function MyComp() {} | export default () => {}
    ExportDefaultDeclaration(p: NodePath<t.ExportDefaultDeclaration>) {
      const decl = p.node.declaration;
      const loc = (decl.loc ?? p.node.loc)?.start;
      if (!loc) return;
      if (t.isFunctionDeclaration(decl) || t.isArrowFunctionExpression(decl) || t.isFunctionExpression(decl)) {
        components.push({
          name: t.isArrowFunctionExpression(decl) ? 'Default' : (decl.id?.name ?? 'Default'),
          exportType: 'default',
          line: loc.line,
          column: loc.column,
          functionPath: p.get('declaration') as NodePath,
        });
      }
    },

    // export function MyComp() {} | export const MyComp = () => {}
    ExportNamedDeclaration(p: NodePath<t.ExportNamedDeclaration>) {
      const decl = p.node.declaration;
      if (!decl) return;
      if (t.isFunctionDeclaration(decl)) {
        const name = decl.id?.name;
        if (!name || !/^[A-Z]/.test(name)) return;
        const loc = decl.loc?.start;
        if (!loc) return;
        components.push({ name, exportType: 'named', line: loc.line, column: loc.column, functionPath: p.get('declaration') as NodePath });
      } else if (t.isVariableDeclaration(decl)) {
        decl.declarations.forEach((declarator: t.VariableDeclarator, i: number) => {
          const name = t.isIdentifier(declarator.id) ? declarator.id.name : undefined;
          if (!name || !/^[A-Z]/.test(name)) return;
          const init = declarator.init;
          if (!init || (!t.isArrowFunctionExpression(init) && !t.isFunctionExpression(init))) return;
          const loc = declarator.loc?.start;
          if (!loc) return;
          components.push({
            name,
            exportType: 'named',
            line: loc.line,
            column: loc.column,
            functionPath: p.get(`declaration.declarations.${i}.init`) as NodePath,
          });
        });
      }
    },

    // Non-exported PascalCase function declarations
    FunctionDeclaration(p: NodePath<t.FunctionDeclaration>) {
      if (p.parentPath.isExportDefaultDeclaration() || p.parentPath.isExportNamedDeclaration()) return;
      const name = p.node.id?.name;
      if (!name || !/^[A-Z]/.test(name)) return;
      const loc = p.node.loc?.start;
      if (!loc) return;
      components.push({ name, exportType: 'named', line: loc.line, column: loc.column, functionPath: p });
    },

    // Non-exported PascalCase arrow/fn expressions: const MyComp = () => {}
    VariableDeclarator(p: NodePath<t.VariableDeclarator>) {
      if (p.parentPath?.parentPath?.isExportNamedDeclaration()) return;
      const name = t.isIdentifier(p.node.id) ? p.node.id.name : undefined;
      if (!name || !/^[A-Z]/.test(name)) return;
      const init = p.node.init;
      if (!init || (!t.isArrowFunctionExpression(init) && !t.isFunctionExpression(init))) return;
      const loc = p.node.loc?.start;
      if (!loc) return;
      components.push({ name, exportType: 'named', line: loc.line, column: loc.column, functionPath: p.get('init') as NodePath });
    },
  });

  return components;
}

/** Collect all JSX elements inside a function path; mark root element. */
function collectJsxFromFunction(
  functionPath: NodePath,
  filePath: string,
): RegistryElement[] {
  const elements: RegistryElement[] = [];
  let rootNode: t.JSXElement | t.JSXFragment | null = null;

  // Find the outermost JSX returned
  try {
    functionPath.traverse({
      ReturnStatement(retPath: NodePath<t.ReturnStatement>) {
        let p: NodePath | null = retPath.parentPath;
        while (p && p !== functionPath) {
          if (p.isFunction()) return;
          p = p.parentPath;
        }
        const arg = retPath.node.argument;
        if (arg && (t.isJSXElement(arg) || t.isJSXFragment(arg))) {
          if (!rootNode) rootNode = arg;
        }
      },
    });
  } catch { /* traverse errors are non-fatal */ }

  // Arrow fn with JSX body (no block statement)
  if (!rootNode && t.isArrowFunctionExpression(functionPath.node)) {
    const body = functionPath.node.body;
    if (t.isJSXElement(body) || t.isJSXFragment(body)) {
      rootNode = body;
    }
  }

  try {
    functionPath.traverse({
      JSXElement(jsxPath: NodePath<t.JSXElement>) {
        const opening = jsxPath.node.openingElement;
        const loc = jsxPath.node.loc;
        if (!loc) return;
        const line = loc.start.line;
        const column = loc.start.column + 1;

        const nameNode = opening.name;
        let tagName = 'unknown';
        if (t.isJSXIdentifier(nameNode)) {
          tagName = nameNode.name;
        } else if (t.isJSXMemberExpression(nameNode)) {
          const parts: string[] = [];
          let cur: t.JSXIdentifier | t.JSXMemberExpression = nameNode;
          while (t.isJSXMemberExpression(cur)) { parts.unshift(cur.property.name); cur = cur.object; }
          if (t.isJSXIdentifier(cur)) parts.unshift(cur.name);
          tagName = parts.join('.');
        }

        let id = `${normalizeRegistryPath(filePath)}:${line}:${column}`;
        const glAttr = opening.attributes.find(
          (a): a is t.JSXAttribute => t.isJSXAttribute(a) && t.isJSXIdentifier(a.name, { name: 'data-gl-source' })
        );
        if (t.isStringLiteral(glAttr?.value)) id = glAttr.value.value;

        let classNames: string[] = [];
        const clsAttr = opening.attributes.find(
          (a): a is t.JSXAttribute => t.isJSXAttribute(a) && t.isJSXIdentifier(a.name, { name: 'className' })
        );
        if (t.isStringLiteral(clsAttr?.value)) {
          classNames = clsAttr.value.value.split(/\s+/).filter(Boolean);
        }

        let rawText = '';
        for (const child of jsxPath.node.children) {
          if (t.isJSXText(child)) { rawText = child.value; break; }
          if (t.isJSXExpressionContainer(child) && t.isStringLiteral(child.expression)) {
            rawText = child.expression.value; break;
          }
        }

        elements.push({
          id, tagName, line, column,
          isRoot: jsxPath.node === rootNode,
          classNames,
          text: trimText(rawText),
        });
      },
    });
  } catch { /* non-fatal */ }

  return elements;
}

function scanJsxFile(filePath: string): ComponentBucket[] {
  let code: string;
  try { code = fs.readFileSync(filePath, 'utf-8'); } catch { return []; }

  let ast: t.File;
  try {
    ast = parseTSX(code, { filePath });
  } catch { return []; }

  const cssFiles = findColocatedCss(filePath);
  const rawComponents = extractJsxComponents(ast);

  if (rawComponents.length === 0) {
    // No recognizable component functions — collect all JSX as anonymous bucket
    const elements: RegistryElement[] = [];
    traverse(ast, {
      JSXElement(jsxPath: NodePath<t.JSXElement>) {
        const opening = jsxPath.node.openingElement;
        const loc = jsxPath.node.loc;
        if (!loc) return;
        const nameNode = opening.name;
        let tagName = 'unknown';
        if (t.isJSXIdentifier(nameNode)) tagName = nameNode.name;
        let id = `${normalizeRegistryPath(filePath)}:${loc.start.line}:${loc.start.column + 1}`;
        const glAttr = opening.attributes.find((a): a is t.JSXAttribute => t.isJSXAttribute(a) && t.isJSXIdentifier(a.name, { name: 'data-gl-source' }));
        if (t.isStringLiteral(glAttr?.value)) id = glAttr.value.value;
        elements.push({ id, tagName, line: loc.start.line, column: loc.start.column + 1, isRoot: false, classNames: [] });
      },
    });
    if (elements.length === 0) return [];
    elements[0].isRoot = true;
    return [{ name: path.basename(filePath, path.extname(filePath)), file: filePath, exportType: 'anonymous', line: 1, column: 0, elements, cssFiles }];
  }

  return rawComponents.flatMap(comp => {
    try {
      const elements = collectJsxFromFunction(comp.functionPath, filePath);
      if (elements.length === 0) return [];
      return [{ name: comp.name, file: filePath, exportType: comp.exportType, line: comp.line, column: comp.column, elements, cssFiles }];
    } catch { return []; }
  });
}

const SCRIPT_AND_STYLE = new Set(['script', 'style']);
const TEMPLATE_METADATA_TAGS = new Set(['script', 'style', 'head']);

// ── Shared DOM template scanner (Vue, Svelte, Astro, HTML) ───────────────────

function scanDomTemplate(
  filePath: string,
  fullCode: string,
  templateContent: string,
  options: { baseOffset?: number; skipTags?: ReadonlySet<string>; exportType: 'sfc' | 'html'; ext: string },
): ComponentBucket[] {
  if (!templateContent.trim()) return [];
  const dom = parseDOM(templateContent, { withStartIndices: true });
  const elements: RegistryElement[] = [];
  const normalizedFile = normalizeRegistryPath(filePath);
  const baseOffset = options.baseOffset ?? 0;
  let rootFound = false;

  function walk(nodes: RegistryDomNode[], depth = 0) {
    for (const node of nodes) {
      if (node.type !== 'tag' || !node.name) {
        if (node.children) walk(node.children, depth);
        continue;
      }
      if (options.skipTags?.has(node.name.toLowerCase())) continue;
      const pos = typeof node.startIndex === 'number'
        ? offsetToLineColumn(fullCode, baseOffset + node.startIndex)
        : { line: 0, column: 0 };
      const id = node.attribs?.['data-gl-source'] ?? `${normalizedFile}:${pos.line}:${pos.column}`;
      const className = (node.attribs?.['class'] ?? '').split(/\s+/).filter(Boolean);
      let rawText = '';
      for (const c of node.children ?? []) {
        if (c.type === 'text') { rawText = c.data ?? ''; break; }
      }
      const isRoot = !rootFound && depth === 0;
      if (isRoot) rootFound = true;
      elements.push({ id, tagName: node.name, line: pos.line, column: pos.column, isRoot, classNames: className, text: trimText(rawText) });
      if (node.children) walk(node.children, depth + 1);
    }
  }
  walk(dom);
  if (elements.length === 0) return [];
  return [{
    name: path.basename(filePath, options.ext),
    file: filePath,
    exportType: options.exportType,
    line: 1,
    column: 0,
    elements,
    cssFiles: findColocatedCss(filePath),
  }];
}

function scanVueFile(filePath: string): ComponentBucket[] {
  let code: string;
  try { code = fs.readFileSync(filePath, 'utf-8'); } catch { return []; }
  const compiler = loadVueCompilerSfc({ resolveFrom: filePath });
  let template;
  try {
    template = compiler.parse(code).descriptor.template;
  } catch (error) {
    // The compiler returns syntax errors in the file, so a throw is the compiler failing, not a file without components.
    throw new OptionalCompilerError('vue', `UNSUPPORTED_OPERATION: @vue/compiler-sfc failed on ${path.basename(filePath)}: ${formatErrorMessage(error)}`);
  }
  return scanDomTemplate(filePath, code, template?.content ?? '', {
    baseOffset: template?.loc?.start?.offset ?? 0,
    skipTags: SCRIPT_AND_STYLE,
    exportType: 'sfc',
    ext: '.vue',
  });
}

function scanSvelteFile(filePath: string): ComponentBucket[] {
  let code: string;
  try { code = fs.readFileSync(filePath, 'utf-8'); } catch { return []; }
  const stripped = code
    .replace(/<script[\s\S]*?<\/script>/gi, blankPreservingNewlines)
    .replace(/<style[\s\S]*?<\/style>/gi, blankPreservingNewlines);
  return scanDomTemplate(filePath, code, stripped, { exportType: 'sfc', ext: '.svelte' });
}

function scanAstroFile(filePath: string): ComponentBucket[] {
  let code: string;
  try { code = fs.readFileSync(filePath, 'utf-8'); } catch { return []; }
  const fmEnd = findAstroFrontmatterEnd(code);
  const templateCode = fmEnd > 0 ? blankPreservingNewlines(code.slice(0, fmEnd)) + code.slice(fmEnd) : code;
  return scanDomTemplate(filePath, code, templateCode, {
    skipTags: TEMPLATE_METADATA_TAGS,
    exportType: 'sfc',
    ext: '.astro',
  });
}

function scanHtmlFile(filePath: string): ComponentBucket[] {
  let code: string;
  try { code = fs.readFileSync(filePath, 'utf-8'); } catch { return []; }
  return scanDomTemplate(filePath, code, code, {
    skipTags: TEMPLATE_METADATA_TAGS,
    exportType: 'html',
    ext: '.html',
  });
}

// ── Dispatch ──────────────────────────────────────────────────────────────────

function scanSourceFile(filePath: string): ComponentBucket[] {
  const ext = path.extname(filePath).toLowerCase();
  try {
    if (ext === '.vue') return scanVueFile(filePath);
    if (ext === '.svelte') return scanSvelteFile(filePath);
    if (ext === '.astro') return scanAstroFile(filePath);
    if (ext === '.html') return scanHtmlFile(filePath);
    if (['.jsx', '.tsx', '.js', '.ts'].includes(ext)) return scanJsxFile(filePath);
  } catch (e) {
    if (isOptionalCompilerError(e)) throw e;
    console.warn(`[Glide registry] Failed to scan ${filePath}: ${e}`);
  }
  return [];
}

// ── Public API ────────────────────────────────────────────────────────────────

/**
 * buildRegistry — static one-shot scan.
 *
 * Discovers all component buckets across source files and returns
 * a `ComponentRegistry` ready to be serialised as `glide-components.json`.
 */
export function buildRegistry(opts: RegistryOptions): ComponentRegistry {
  const { projectRoot } = opts;
  const meta = detectProjectMeta(projectRoot);
  const sourceFiles = opts.sourceFiles ?? collectSourceFiles(meta.srcDir);
  const buckets: ComponentBucket[] = [];
  const skippedFiles: string[] = [];
  let incompleteReason: string | null = null;
  for (const file of sourceFiles) {
    try {
      buckets.push(...scanSourceFile(file));
    } catch (err) {
      if (isOptionalCompilerError(err)) {
        skippedFiles.push(normalizeRegistryPath(file));
        incompleteReason ??= err.message;
      } else {
        console.warn(`[Glide registry] Failed to scan ${file}: ${err}`);
      }
    }
  }
  return {
    projectRoot,
    generatedAt: new Date().toISOString(),
    framework: meta.framework,
    buckets,
    ...(incompleteReason ? { incomplete: { reason: incompleteReason, skippedFiles } } : {}),
  };
}

/**
 * watchRegistry — incremental live watcher using chokidar.
 *
 * Calls `onUpdate` with a fresh registry whenever source files change.
 * Returns the chokidar FSWatcher — call `.close()` to stop watching.
 */
export function watchRegistry(
  projectRoot: string,
  onUpdate: (registry: ComponentRegistry) => void,
): FSWatcher {
  const meta = detectProjectMeta(projectRoot);
  const WATCH_EXTS = /\.(jsx|tsx|js|ts|vue|svelte|astro|html)$/i;

  let debounceTimer: ReturnType<typeof setTimeout> | null = null;
  let closed = false;
  function scheduleRebuild() {
    if (closed) return;
    if (debounceTimer) clearTimeout(debounceTimer);
    debounceTimer = setTimeout(() => {
      debounceTimer = null;
      if (closed) return;
      try { onUpdate(buildRegistry({ projectRoot })); } catch (e) {
        console.warn('[Glide registry] Rebuild failed:', e);
      }
    }, 300);
  }

  const watchRoot = meta.srcDir;
  const watcher = chokidar.watch(watchRoot, {
    backend: 'auto',
    ignored: (filePath: string) => isIgnoredWatchPath(watchRoot, filePath),
    persistent: true,
    ignoreInitial: true,
  });

  watcher.on('add',    (p: string) => { if (WATCH_EXTS.test(p)) scheduleRebuild(); });
  watcher.on('change', (p: string) => { if (WATCH_EXTS.test(p)) scheduleRebuild(); });
  watcher.on('unlink', (p: string) => { if (WATCH_EXTS.test(p)) scheduleRebuild(); });
  watcher.on('error',  (err: unknown) => { console.error('[Glide registry] Watcher error:', err); });

  const originalClose = watcher.close.bind(watcher);
  watcher.close = () => {
    closed = true;
    if (debounceTimer) {
      clearTimeout(debounceTimer);
      debounceTimer = null;
    }
    return originalClose();
  };

  return watcher;
}
