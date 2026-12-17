import type { WebSocket } from 'ws';
import * as fs from 'fs';
import * as path from 'path';
import { randomUUID } from 'node:crypto';
import { execFile } from 'child_process';
import { promisify } from 'util';
import {
  animationTokens,
  buildComponentTree,
  checkedAnimationSpec,
  CODE_PANEL_MAX_BYTES,
  detectCodeLanguage,
  findThemeStylesheet,
  formatErrorMessage,
  formatGlideLog,
  listRoutes,
  loadTailwindTheme,
  offsetToLineColumn,
  plainTextToJsx,
  resolveComponentDefinition,
  sanitizeClipboardMarkup,
  SVG_INLINE_LIMIT_BYTES,
  themeConfigFile,
  themePanel,
  type AnimationFormat,
  type GlideConfig,
  type InspectedAnimation,
} from '@srivarsank/core';
import { activeVariants, forwardsClassName, inspectJSXProps, jsxElementRange, listWorkspaceObjects } from '@srivarsank/ast-writer';
import type { HistoryStore } from './history-manager.js';
import { contentDigest, type MutationService } from './mutation-service.js';
import type { ProjectPaths } from './project-paths.js';
import { resolveOwnerSource, type ResolvedSource } from './source-map-resolve.js';
import { checkBranchName, finalizeEditorChanges, publishBranch } from './editor-git.js';
import { formatRelativeProjectPath } from './mutation-log.js';
import { listProjectAssets, saveUploadedAssetBuffer } from './assets.js';
import { findTemplateElementRange, isTemplateFile } from './template-mutations.js';

const execFileAsync = promisify(execFile);

const MUTATION_MESSAGE_TYPES = new Set([
  'edit',
  'batch-edit',
  'insert',
  'reorder',
  'reparent',
  'group',
  'ungroup',
  'arrange',
]);

/** Server collaborators passed from `GlideServer` into WebSocket protocol handlers. */
export interface GlideWsContext {
  hosted: boolean;
  projectPaths: ProjectPaths;
  history: HistoryStore;
  mutations: MutationService;
  ownerReadonly: Map<string, string>;
  ownerProof: Map<string, { digest: string; hash: string }>;
  agentQueries: Map<number, (result: any) => void>;
  fileGenerations: Map<string, number>;
  getConfig: () => GlideConfig;
  setConfig: (next: GlideConfig) => void;
  getTargetPort: () => number;
  setTargetPort: (port: number) => void;
  getServedPort: () => number;
  isPublishInFlight: () => boolean;
  setPublishInFlight: (value: boolean) => void;
  normalizePathKey: (filePath: string) => string;
  findProjectEntryFile: () => string | null;
  loadOwnerModule: (url: string) => Promise<string | null>;
  ownerKey: (file: string, line: number, column: number) => string | null;
  assessOwner: (resolved: ResolvedSource, tagName: unknown) => { digest: string; hash: string } | string;
  putBounded: <V>(map: Map<string, V>, key: string, value: V, limit: number) => void;
  inspectAnimationAt: (file: string, line: number, column: number) => InspectedAnimation;
  handleSourceMutation: (ws: WebSocket, message: any) => Promise<void>;
  broadcast: (msg: string | object) => void;
}

function jsxStringAttr(value: string): string {
  return /["'\r\n\\]|&(?:#\d+|#x[0-9a-f]+|[a-z][a-z0-9]*);/i.test(value)
    ? `{${JSON.stringify(value)}}`
    : JSON.stringify(value);
}

/**
 * Walk up from a file path to find the nearest directory containing a `.git` folder.
 * Throws if no Git repository exists for the project instead of falling back to `process.cwd()`.
 */
function findGitRoot(startPath: string): string {
  let dir = fs.statSync(startPath).isDirectory() ? startPath : path.dirname(startPath);
  const root = path.parse(dir).root;
  while (true) {
    if (fs.existsSync(path.join(dir, '.git'))) {
      return dir;
    }
    if (dir === root) break;
    const parent = path.dirname(dir);
    if (parent === dir) break;
    dir = parent;
  }
  throw new Error('GIT_NOT_FOUND: No Git repository found for this project.');
}

function positiveCoord(value: unknown): number {
  return typeof value === 'number' && Number.isInteger(value) && value > 0 ? value : 1;
}

async function openInCodeEditor(file: string, line: number, column: number): Promise<boolean> {
  try {
    await execFileAsync('code', ['-g', `${file}:${line}:${column}`], { timeout: 3000 });
    return true;
  } catch {
    try {
      await execFileAsync('cursor', ['-g', `${file}:${line}:${column}`], { timeout: 3000 });
      return true;
    } catch {
      return false;
    }
  }
}

async function handleResolveSource(ws: WebSocket, message: any, ctx: GlideWsContext): Promise<void> {
  try {
    const resolved = await resolveOwnerSource({
      frames: message.frames,
      fileName: message.fileName,
      lineNumber: message.lineNumber,
      columnNumber: message.columnNumber,
    }, ctx.projectPaths, url => ctx.loadOwnerModule(url), `http://127.0.0.1:${ctx.getTargetPort()}`);
    if (!resolved) {
      ws.send(JSON.stringify({ type: 'source-resolved', requestId: message.requestId, success: false }));
      return;
    }
    const stamp = ctx.ownerKey(resolved.file, resolved.line, resolved.column);
    if (!stamp) {
      ws.send(JSON.stringify({ type: 'source-resolved', requestId: message.requestId, success: false }));
      return;
    }
    const assessed = ctx.assessOwner(resolved, message.tagName);
    const reply: Record<string, unknown> = {
      type: 'source-resolved',
      requestId: message.requestId,
      success: true,
      source: typeof message.source === 'string' ? message.source.slice(0, 2048) : '',
      stamp,
    };
    if (typeof assessed === 'string') {
      ctx.ownerProof.delete(stamp);
      ctx.putBounded(ctx.ownerReadonly, stamp, assessed, 500);
    } else {
      ctx.ownerReadonly.delete(stamp);
      ctx.putBounded(ctx.ownerProof, stamp, assessed, 500);
      reply.digest = assessed.digest;
      reply.hash = assessed.hash;
    }
    ws.send(JSON.stringify(reply));
  } catch {
    ws.send(JSON.stringify({ type: 'source-resolved', requestId: message.requestId, success: false }));
  }
}

async function handleThemeMessage(ws: WebSocket, message: any, ctx: GlideWsContext): Promise<void> {
  const root = ctx.projectPaths.root;
  const loaded = loadTailwindTheme(root);
  const absolute = loaded.version === 4
    ? findThemeStylesheet(root, message.kind, message.name)
    : loaded.version === 3 ? themeConfigFile(root) : null;
  if (!absolute) {
    const error = loaded.version === 3
      ? 'UNSUPPORTED_OPERATION: Add a Tailwind config file before creating a theme token.'
      : 'UNSUPPORTED_OPERATION: Add a Tailwind stylesheet before creating a theme token.';
    ws.send(JSON.stringify({ type: 'status', action: 'theme', transactionId: message.transactionId, success: false, error }));
    return;
  }
  let digest = typeof message.expectedDigest === 'string' && message.expectedDigest ? message.expectedDigest : '';
  if (!digest) {
    try {
      digest = contentDigest(fs.readFileSync(absolute, 'utf8'));
    } catch {
      ws.send(JSON.stringify({ type: 'status', action: 'theme', transactionId: message.transactionId, success: false, error: 'UNSUPPORTED_OPERATION: The theme file could not be read.' }));
      return;
    }
  }
  await ctx.handleSourceMutation(ws, {
    type: 'edit',
    transactionId: message.transactionId || randomUUID(),
    operationId: 'theme',
    file: path.relative(root, absolute),
    line: 1,
    column: 1,
    expectedDigest: digest,
    ...(message.sideEffectDigests ? { sideEffectDigests: message.sideEffectDigests } : {}),
    change: { type: 'theme', kind: message.kind, name: message.name, value: message.value, mode: message.mode },
  });
}

function handleGetTree(ws: WebSocket, message: any, ctx: GlideWsContext): void {
  const requestedFile = message.file;
  let file: string | null = null;
  try { file = ctx.projectPaths.sourceFile(requestedFile || ctx.findProjectEntryFile()!); } catch {}
  if (file) {
    const code = fs.readFileSync(file, 'utf-8');
    const tree = buildComponentTree(code, file);
    const normPath = ctx.normalizePathKey(file);
    ws.send(JSON.stringify({
      type: 'tree',
      file,
      relativeFile: path.relative(ctx.projectPaths.root, file).replace(/\\/g, '/'),
      requestedFile,
      tree,
      workspaceObjects: /\.[jt]sx?$/.test(file) ? listWorkspaceObjects(code, file) : [],
      digest: contentDigest(code),
      generation: ctx.fileGenerations.get(normPath) || 0,
    }));
  } else {
    ws.send(JSON.stringify({
      type: 'tree',
      file: requestedFile || null,
      tree: null,
      error: `Invalid or unaccessible file: ${requestedFile}`,
    }));
  }
}

function handleElementSource(ws: WebSocket, message: any, ctx: GlideWsContext): void {
  try {
    const file = ctx.projectPaths.sourceFile(message.file);
    const relFile = path.relative(ctx.projectPaths.root, file).split(path.sep).join('/');
    const code = fs.readFileSync(file, 'utf8');
    const line = Number(message.line), column = Number(message.column);
    const lines = code.split(/\r?\n/);
    const totalLines = lines.length;
    let snippet = '';
    let span: { start: number; end: number; startLine: number; startColumn: number; endLine: number; endColumn: number };
    if (/\.[jt]sx?$/.test(file)) {
      const range = jsxElementRange(code, line, column);
      if (!range) throw new Error('INVALID_TARGET: No JSX element starts at that position.');
      snippet = code.slice(range.start, range.end);
      span = {
        start: range.start,
        end: range.end,
        startLine: range.startLine,
        startColumn: range.startColumn,
        endLine: range.endLine,
        endColumn: range.endColumn,
      };
    } else {
      const tplRange = findTemplateElementRange(file, code, line, column);
      if (tplRange) {
        snippet = code.slice(tplRange.start, tplRange.end);
        const startPos = offsetToLineColumn(code, tplRange.start);
        const endPos = offsetToLineColumn(code, tplRange.end);
        span = {
          start: tplRange.start,
          end: tplRange.end,
          startLine: startPos.line,
          startColumn: startPos.column,
          endLine: endPos.line,
          endColumn: endPos.column,
        };
      } else {
        const startLine = Math.max(1, Math.min(totalLines, Number.isFinite(line) && line >= 1 ? Math.floor(line) : 1));
        const endLine = Math.min(totalLines, startLine + 19);
        snippet = lines.slice(startLine - 1, endLine).join('\n');
        span = {
          start: 0,
          end: 0,
          startLine,
          startColumn: Math.max(1, Number.isFinite(column) && column >= 1 ? Math.floor(column) : 1),
          endLine,
          endColumn: (lines[endLine - 1]?.length ?? 0) + 1,
        };
      }
    }
    const includeFile = message.includeFile === true;
    let fullCode: string | undefined;
    let truncated = false;
    if (includeFile) {
      if (Buffer.byteLength(code, 'utf8') > CODE_PANEL_MAX_BYTES) {
        truncated = true;
        const kept: string[] = [];
        let bytes = 0;
        for (const l of lines) {
          const nextBytes = Buffer.byteLength(l, 'utf8') + 1;
          if (bytes + nextBytes > CODE_PANEL_MAX_BYTES) break;
          kept.push(l);
          bytes += nextBytes;
        }
        fullCode = kept.join('\n');
      } else {
        fullCode = code;
      }
    }
    ws.send(JSON.stringify({
      type: 'element-source',
      requestId: message.requestId,
      success: true,
      source: message.source || `${relFile}:${line}:${column}`,
      file: message.file,
      relFile,
      line,
      column,
      language: detectCodeLanguage(file),
      span,
      totalLines,
      code: snippet,
      digest: contentDigest(code),
      ...(includeFile ? { fullCode, truncated } : {}),
    }));
  } catch (error: any) {
    ws.send(JSON.stringify({ type: 'element-source', requestId: message.requestId, success: false, error: error.message }));
  }
}

async function handleClipboardPaste(ws: WebSocket, message: any, ctx: GlideWsContext): Promise<void> {
  try {
    const file = ctx.projectPaths.sourceFile(message.file);
    if (isTemplateFile(file)) {
      throw new Error('UNSUPPORTED_OPERATION: Pasting into Vue, Svelte, Astro, and HTML templates is not supported yet. Edit in source.');
    }
    const kind = message.kind;
    const alt = typeof message.alt === 'string' ? message.alt : '';
    let markup = '';
    if (kind === 'svg') {
      const raw = String(message.content ?? '');
      const sanitized = sanitizeClipboardMarkup(raw, 'svg');
      if (Buffer.byteLength(raw, 'utf8') > SVG_INLINE_LIMIT_BYTES) {
        const url = saveUploadedAssetBuffer(ctx.projectPaths.root, Buffer.from(sanitized.svgXml!, 'utf8'), 'pasted-graphic.svg', { allowSvg: true });
        markup = `<img src=${jsxStringAttr(url)} alt=${jsxStringAttr(alt)} />`;
      } else {
        markup = sanitized.jsx;
      }
    } else if (kind === 'html') {
      markup = sanitizeClipboardMarkup(String(message.content ?? ''), 'html').jsx;
    } else if (kind === 'text') {
      markup = plainTextToJsx(String(message.content ?? ''));
    } else if (kind === 'image-url') {
      const url = String(message.url ?? '');
      if (!/^\/assets\/[A-Za-z0-9._~%-]+$/.test(url)) {
        throw new Error('INVALID_ASSET: Pasted image URL must point to /assets/.');
      }
      markup = `<img src=${jsxStringAttr(url)} alt=${jsxStringAttr(alt)} />`;
    } else {
      throw new Error('INVALID_OPERATION: Unknown clipboard paste kind.');
    }
    const expectedDigest = typeof message.expectedDigest === 'string' && message.expectedDigest
      ? message.expectedDigest
      : contentDigest(fs.readFileSync(file, 'utf8'));
    await ctx.handleSourceMutation(ws, {
      type: 'edit',
      transactionId: message.transactionId || randomUUID(),
      operationId: 'clipboard-paste',
      file: message.file,
      line: message.line,
      column: message.column,
      expectedDigest,
      hash: message.hash,
      change: {
        type: 'insert-markup',
        markup,
        placement: message.placement === 'after' ? 'after' : 'inside',
        siblingId: message.siblingId,
        position: message.position,
      },
    });
  } catch (error: any) {
    ws.send(JSON.stringify({ type: 'status', action: 'clipboard-paste', success: false, error: error.message }));
  }
}

async function handleInsertAsset(ws: WebSocket, message: any, ctx: GlideWsContext): Promise<void> {
  try {
    const file = ctx.projectPaths.sourceFile(message.file);
    if (isTemplateFile(file)) {
      throw new Error('UNSUPPORTED_OPERATION: Inserting new images into Vue, Svelte, Astro, and HTML templates is not supported yet; drop onto an existing <img> to replace its src, or add the tag in source.');
    }
    const webUrl = String(message.webUrl ?? '');
    if (!/^\/(?!\/)[A-Za-z0-9._~%/+-]+$/.test(webUrl) || webUrl.includes('..')) {
      throw new Error('INVALID_ASSET: Asset URL must be a safe project-relative static path starting with /.');
    }
    const alt = typeof message.alt === 'string' ? message.alt : '';
    const width = Number.isInteger(message.width) && message.width > 0 && message.width <= 16384 ? message.width : null;
    const height = Number.isInteger(message.height) && message.height > 0 && message.height <= 16384 ? message.height : null;
    const attrs = [`src=${jsxStringAttr(webUrl)}`, `alt=${jsxStringAttr(alt)}`];
    if (width !== null) attrs.push(`width=${JSON.stringify(String(width))}`);
    if (height !== null) attrs.push(`height=${JSON.stringify(String(height))}`);
    const markup = `<img ${attrs.join(' ')} />`;
    const expectedDigest = typeof message.expectedDigest === 'string' && message.expectedDigest
      ? message.expectedDigest
      : contentDigest(fs.readFileSync(file, 'utf8'));
    await ctx.handleSourceMutation(ws, {
      type: 'edit',
      transactionId: message.transactionId || randomUUID(),
      operationId: 'insert-asset',
      file: message.file,
      line: message.line,
      column: message.column,
      expectedDigest,
      hash: message.hash,
      change: {
        type: 'insert-markup',
        markup,
        placement: message.placement === 'after' ? 'after' : 'inside',
        siblingId: message.siblingId,
        position: message.position,
      },
    });
  } catch (error: any) {
    ws.send(JSON.stringify({ type: 'status', action: 'insert-asset', success: false, error: error.message }));
  }
}

function handleInspectAnimation(ws: WebSocket, message: any, ctx: GlideWsContext): void {
  try {
    const file = ctx.projectPaths.sourceFile(message.file);
    const line = Number(message.line), column = Number(message.column);
    if (!Number.isInteger(line) || line < 1 || !Number.isInteger(column) || column < 1) {
      throw new Error('INVALID_TARGET: Source coordinates are missing.');
    }
    const inspected = ctx.inspectAnimationAt(file, line, column);
    const loaded = loadTailwindTheme(ctx.projectPaths.root);
    const projectFormat: AnimationFormat = loaded.version === 4 ? 'tailwind-v4' : loaded.version === 3 ? 'tailwind-v3' : 'css';
    ws.send(JSON.stringify({
      type: 'element-animation',
      requestId: message.requestId,
      success: true,
      source: message.source || `${path.relative(ctx.projectPaths.root, file).split(path.sep).join('/')}:${line}:${column}`,
      projectFormat,
      ...inspected,
    }));
  } catch (error: any) {
    ws.send(JSON.stringify({
      type: 'element-animation',
      requestId: message.requestId,
      success: false,
      error: error.message,
    }));
  }
}

async function handleApplyAnimation(ws: WebSocket, message: any, ctx: GlideWsContext): Promise<void> {
  try {
    const file = ctx.projectPaths.sourceFile(message.file);
    const line = Number(message.line), column = Number(message.column);
    if (!Number.isInteger(line) || line < 1 || !Number.isInteger(column) || column < 1) {
      throw new Error('INVALID_TARGET: Source coordinates are missing.');
    }
    const inspected = ctx.inspectAnimationAt(file, line, column);
    if (inspected.jsAnimation) {
      throw new Error(`UNSUPPORTED_OPERATION: ${inspected.jsAnimation.reason} Edit JavaScript animations in source.`);
    }
    const expectedDigest = typeof message.expectedDigest === 'string' && message.expectedDigest
      ? message.expectedDigest
      : contentDigest(fs.readFileSync(file, 'utf8'));
    const rawAnim = message.animation;
    if (rawAnim === null || rawAnim === undefined || rawAnim.trigger === 'none') {
      await ctx.handleSourceMutation(ws, {
        type: 'edit',
        transactionId: message.transactionId || randomUUID(),
        operationId: 'apply-animation',
        file: message.file,
        line,
        column,
        expectedDigest,
        hash: message.hash,
        change: { type: 'class', property: 'animation', value: '' },
      });
      return;
    }
    const spec = checkedAnimationSpec(rawAnim);
    const loaded = loadTailwindTheme(ctx.projectPaths.root);
    let format: AnimationFormat = loaded.version === 4 ? 'tailwind-v4' : loaded.version === 3 ? 'tailwind-v3' : 'css';
    if (message.authoringRepresentation === 'inline') format = 'css';
    const tokens = animationTokens(spec);
    const classValue = format === 'css' ? tokens.cssClasses : tokens.tailwindClasses;
    await ctx.handleSourceMutation(ws, {
      type: 'edit',
      transactionId: message.transactionId || randomUUID(),
      operationId: 'apply-animation',
      file: message.file,
      line,
      column,
      expectedDigest,
      hash: message.hash,
      change: {
        type: 'class',
        property: 'animation',
        value: classValue,
        animationEffect: { spec, format },
      },
    });
  } catch (error: any) {
    ws.send(JSON.stringify({ type: 'status', action: 'apply-animation', success: false, error: error.message }));
  }
}

function handleInspectProps(ws: WebSocket, message: any, ctx: GlideWsContext): void {
  try {
    const file = ctx.projectPaths.sourceFile(message.file);
    if (!/\.[jt]sx?$/.test(file)) throw new Error('UNSUPPORTED_ADAPTER: Property editing currently requires JSX or TSX.');
    const code = fs.readFileSync(file, 'utf8');
    if (!message.expectedDigest || contentDigest(code) !== message.expectedDigest) {
      throw new Error('STALE_DIGEST: Reload the source tree and select the authored layer again.');
    }
    ws.send(JSON.stringify({
      type: 'source-props',
      requestId: message.requestId,
      file: message.file,
      line: message.line,
      column: message.column,
      digest: contentDigest(code),
      success: true,
      ...inspectJSXProps(code, message.line, message.column),
    }));
  } catch (error: any) {
    ws.send(JSON.stringify({ type: 'source-props', requestId: message.requestId, success: false, error: error.message }));
  }
}

function handleInspectScopes(ws: WebSocket, message: any, ctx: GlideWsContext): void {
  try {
    const levels: any[] = Array.isArray(message.levels) ? message.levels.slice(0, 8) : [];
    if (levels.length < 2 || levels.some(level => typeof level?.file !== 'string'
      || !Number.isInteger(level.line) || !Number.isInteger(level.column))) {
      throw new Error('INVALID_MESSAGE: Edit scopes need the element and at least one component usage.');
    }
    const codes = new Map<string, string>();
    const read = (requested: string) => {
      if (!codes.has(requested)) {
        const file = ctx.projectPaths.sourceFile(requested);
        if (!/\.[jt]sx?$/.test(file)) throw new Error('UNSUPPORTED_ADAPTER: Edit scopes currently require JSX or TSX.');
        codes.set(requested, fs.readFileSync(file, 'utf8'));
      }
      return codes.get(requested)!;
    };
    // A usage edit reaches the element only if every level below it passes className on.
    const forwards = levels.slice(0, -1).map(level => forwardsClassName(read(level.file), level.line, level.column));
    const props = levels[1].props && typeof levels[1].props === 'object' ? levels[1].props : {};
    const variants = activeVariants(read(levels[0].file), levels[0].line, levels[0].column, props);
    levels.forEach(level => read(level.file));
    ws.send(JSON.stringify({
      type: 'edit-scopes',
      requestId: message.requestId,
      success: true,
      forwards,
      variants,
      files: [...codes].map(([file, code]) => ({ file, digest: contentDigest(code) })),
    }));
  } catch (error: any) {
    ws.send(JSON.stringify({ type: 'edit-scopes', requestId: message.requestId, success: false, error: error.message }));
  }
}

async function handleResolveComponent(ws: WebSocket, message: any, ctx: GlideWsContext): Promise<void> {
  let { file, componentName, openInEditor: shouldOpen } = message;
  if (!componentName) {
    ws.send(JSON.stringify({
      type: 'resolved_component',
      success: false,
      componentName: '',
      error: 'componentName is required',
    }));
    return;
  }
  if (!file) {
    file = ctx.findProjectEntryFile();
  }
  let targetFile: string | null = null;
  if (typeof file === 'string' && file) {
    try { targetFile = ctx.projectPaths.resolve(file); } catch { targetFile = null; }
  }

  if (targetFile) {
    try {
      const def = resolveComponentDefinition({
        filepath: targetFile,
        componentName,
        projectRoot: ctx.projectPaths.root,
      });

      if (def) {
        let safeDefFile: string;
        try {
          safeDefFile = ctx.projectPaths.resolve(def.file);
        } catch {
          ws.send(JSON.stringify({
            type: 'resolved_component',
            success: false,
            componentName,
            error: `Resolved definition for <${componentName}> is outside the project`,
          }));
          return;
        }
        const defLine = positiveCoord(def.line);
        const defColumn = positiveCoord(def.column);
        const opened = shouldOpen ? await openInCodeEditor(safeDefFile, defLine, defColumn) : false;

        ws.send(JSON.stringify({
          type: 'resolved_component',
          success: true,
          componentName,
          file: safeDefFile,
          line: defLine,
          column: defColumn,
          isLocal: def.isLocal,
          exportType: def.exportType,
          opened,
        }));
      } else {
        ws.send(JSON.stringify({
          type: 'resolved_component',
          success: false,
          componentName,
          error: `Could not resolve definition for component <${componentName}>`,
        }));
      }
    } catch (err: any) {
      ws.send(JSON.stringify({
        type: 'resolved_component',
        success: false,
        componentName,
        error: err.message,
      }));
    }
    return;
  }

  try {
    const candidateEntry = ctx.findProjectEntryFile() || path.join(ctx.projectPaths.root, 'src', 'App.tsx');
    const safeEntry = ctx.projectPaths.resolve(candidateEntry);
    const def = resolveComponentDefinition({
      filepath: safeEntry,
      componentName,
      projectRoot: ctx.projectPaths.root,
    });
    if (def) {
      const safeDefFile = ctx.projectPaths.resolve(def.file);
      ws.send(JSON.stringify({
        type: 'resolved_component',
        success: true,
        componentName,
        file: safeDefFile,
        line: positiveCoord(def.line),
        column: positiveCoord(def.column),
        isLocal: def.isLocal,
        exportType: def.exportType,
        opened: false,
      }));
      return;
    }
  } catch {}

  ws.send(JSON.stringify({
    type: 'resolved_component',
    success: false,
    componentName,
    error: `File not found or unsafe: ${file}`,
  }));
}

async function handleOpenComponent(ws: WebSocket, message: any, ctx: GlideWsContext): Promise<void> {
  const { file, line, column } = message;
  let targetFile: string | null = null;
  if (typeof file === 'string' && file) {
    try { targetFile = ctx.projectPaths.resolve(file); } catch { targetFile = null; }
  }

  if (targetFile) {
    const safeLine = positiveCoord(line);
    const safeColumn = positiveCoord(column);
    const opened = await openInCodeEditor(targetFile, safeLine, safeColumn);
    ws.send(JSON.stringify({
      type: 'open_component_status',
      success: true,
      file: targetFile,
      line: safeLine,
      column: safeColumn,
      opened,
    }));
  } else {
    ws.send(JSON.stringify({
      type: 'open_component_status',
      success: false,
      error: `File not found or unsafe path: ${file}`,
    }));
  }
}

async function handleGitBranchMessage(ws: WebSocket, message: any, ctx: GlideWsContext): Promise<void> {
  if (message.type === 'git-branch-create') {
    const { branchName, projectDir } = message;
    if (!branchName || typeof branchName !== 'string' || !checkBranchName(branchName)) {
      ws.send(JSON.stringify({
        type: 'git-status',
        success: false,
        error: 'Invalid branch name format',
        action: 'create',
      }));
      return;
    }
    try {
      const startDir = typeof projectDir === 'string' && projectDir
        ? ctx.projectPaths.resolve(projectDir)
        : ctx.projectPaths.root;
      const cwd = findGitRoot(startDir);
      console.log(formatGlideLog('git', `create branch ${branchName}`, { detail: cwd }));
      await execFileAsync('git', ['checkout', '-b', branchName], { cwd });
      ws.send(JSON.stringify({
        type: 'git-status',
        success: true,
        branch: branchName,
        action: 'create',
      }));
    } catch (err: any) {
      console.error(formatGlideLog('error', `Failed to create git branch ${branchName}: ${formatErrorMessage(err)}`));
      ws.send(JSON.stringify({
        type: 'git-status',
        success: false,
        error: err.message,
        action: 'create',
      }));
    }
    return;
  }

  if (message.type === 'git-branch-finalize') {
    const { commitMessage } = message;
    if (!commitMessage || typeof commitMessage !== 'string') {
      ws.send(JSON.stringify({
        type: 'git-status',
        success: false,
        error: 'Invalid commit message',
        action: 'finalize',
      }));
      return;
    }
    console.log(formatGlideLog('git', `commit "${commitMessage}"`, { detail: ctx.projectPaths.root }));
    try {
      const state = ctx.history.getState();
      finalizeEditorChanges(ctx.projectPaths.root,
        state.stack.slice(0, state.currentIndex + 1).flatMap(entry => entry.diffs), commitMessage);
      ctx.history.clear();
      ws.send(JSON.stringify({ type: 'HISTORY_UPDATE', ...ctx.history.getState() }));
      let branch: string | undefined;
      try {
        const cwd = findGitRoot(ctx.projectPaths.root);
        const { stdout } = await execFileAsync('git', ['rev-parse', '--abbrev-ref', 'HEAD'], { cwd });
        const current = stdout.trim();
        if (current && current !== 'HEAD') branch = current;
      } catch { /* ignore */ }
      ws.send(JSON.stringify({
        type: 'git-status',
        success: true,
        action: 'finalize',
        ...(branch ? { branch } : {}),
      }));
    } catch (err: any) {
      console.error(formatGlideLog('error', `Failed to finalize git branch: ${formatErrorMessage(err)}`));
      ws.send(JSON.stringify({
        type: 'git-status',
        success: false,
        error: err.message,
        action: 'finalize',
      }));
    }
    return;
  }

  if (ctx.isPublishInFlight()) {
    ws.send(JSON.stringify({ type: 'git-status', success: false, action: 'publish', error: 'A branch publish is already in progress.' }));
    return;
  }
  ctx.setPublishInFlight(true);
  try {
    const published = await publishBranch(ctx.projectPaths.root);
    ws.send(JSON.stringify({
      type: 'git-status',
      success: true,
      action: 'publish',
      url: published.url,
      ...(published.warning ? { warning: published.warning } : {}),
    }));
  } catch (err: any) {
    console.error(formatGlideLog('error', `Failed to publish the branch: ${formatErrorMessage(err)}`));
    ws.send(JSON.stringify({ type: 'git-status', success: false, action: 'publish', error: err.message }));
  } finally {
    ctx.setPublishInFlight(false);
  }
}

async function handleHistoryMessage(ws: WebSocket, message: any, ctx: GlideWsContext): Promise<void> {
  const transactionId = message.transactionId || randomUUID();
  if (message.type === 'JUMP_TO_HISTORY' && !Number.isInteger(message.index)) {
    ws.send(JSON.stringify({
      type: 'status',
      action: message.index,
      transactionId,
      success: false,
      error: 'INVALID_HISTORY: JUMP_TO_HISTORY requires an integer index.',
    }));
    return;
  }
  const action = message.type === 'JUMP_TO_HISTORY' ? message.index : message.type.toLowerCase();
  try {
    const result = await ctx.mutations.restoreHistory(transactionId, ctx.history, action);
    if (result.success) {
      if (result.changedFiles.length > 0) {
        const firstRelFile = formatRelativeProjectPath(ctx.projectPaths.root, result.changedFiles[0].path);
        console.log(formatGlideLog(action === 'redo' ? 'redo' : 'undo', firstRelFile));
      }
      ws.send(JSON.stringify({ type: 'HISTORY_UPDATE', ...ctx.history.getState() }));
      if (result.changedFiles.some(file => file.path.endsWith('.css') || /tailwind\.config\./i.test(file.path))) {
        ctx.broadcast({ type: 'theme', ...themePanel(loadTailwindTheme(ctx.projectPaths.root)) });
      }
    }
    ws.send(JSON.stringify({ type: 'status', action, ...result }));
  } catch (err: any) {
    ws.send(JSON.stringify({ type: 'status', action, transactionId, success: false, error: err.message }));
  }
}

/** Route an authenticated WebSocket client message to its domain handler. */
export async function dispatchGlideWsMessage(ws: WebSocket, message: any, ctx: GlideWsContext): Promise<void> {
  if (message.type === 'resolve-source') return handleResolveSource(ws, message, ctx);
  if (message.type === 'theme') return handleThemeMessage(ws, message, ctx);
  if (MUTATION_MESSAGE_TYPES.has(message.type)) return ctx.handleSourceMutation(ws, message);

  if (message.type === 'agent-query-result') {
    ctx.agentQueries.get(message.id)?.(message.result);
    ctx.agentQueries.delete(message.id);
    return;
  }
  if (message.type === 'list-routes') {
    ws.send(JSON.stringify({ type: 'routes', routes: listRoutes(ctx.projectPaths.root) }));
    return;
  }
  if (message.type === 'get-tree') return handleGetTree(ws, message, ctx);
  if (message.type === 'get-element-source') return handleElementSource(ws, message, ctx);
  if (message.type === 'clipboard-paste') return handleClipboardPaste(ws, message, ctx);
  if (message.type === 'list-assets') {
    try {
      const assets = listProjectAssets(ctx.projectPaths.root);
      ws.send(JSON.stringify({ type: 'assets', requestId: message.requestId, assets }));
    } catch (error: any) {
      ws.send(JSON.stringify({ type: 'assets', requestId: message.requestId, assets: [], error: error.message }));
    }
    return;
  }
  if (message.type === 'insert-asset') return handleInsertAsset(ws, message, ctx);
  if (message.type === 'inspect-animation') return handleInspectAnimation(ws, message, ctx);
  if (message.type === 'apply-animation') return handleApplyAnimation(ws, message, ctx);
  if (message.type === 'inspect-props') return handleInspectProps(ws, message, ctx);
  if (message.type === 'inspect-scopes') return handleInspectScopes(ws, message, ctx);
  if (message.type === 'resolve_component') return handleResolveComponent(ws, message, ctx);
  if (message.type === 'open_component') return handleOpenComponent(ws, message, ctx);
  if (message.type === 'git-branch-create' || message.type === 'git-branch-finalize' || message.type === 'git-branch-publish') {
    return handleGitBranchMessage(ws, message, ctx);
  }
  if (message.type === 'set-target-port') {
    const port = message.port;
    const valid = !ctx.hosted && Number.isInteger(port) && port >= 1 && port <= 65535 && port !== ctx.getServedPort();
    if (valid) {
      ctx.setTargetPort(port);
      ctx.setConfig({ ...ctx.getConfig(), targetPort: port });
      console.log(formatGlideLog('target', `http://localhost:${port}/`));
    }
    ws.send(JSON.stringify({
      type: 'target-port',
      success: valid,
      port: ctx.getTargetPort(),
      ...(valid ? {} : { error: 'INVALID_OPERATION: Give a port from 1 to 65535 that is not the editor port.' }),
    }));
    return;
  }
  if (['undo', 'UNDO', 'redo', 'REDO', 'JUMP_TO_HISTORY'].includes(message.type)) {
    return handleHistoryMessage(ws, message, ctx);
  }
  if (message.type === 'GET_HISTORY') {
    ws.send(JSON.stringify({ type: 'HISTORY_UPDATE', ...ctx.history.getState() }));
    return;
  }

  ws.send(JSON.stringify({
    type: 'status',
    success: false,
    error: `Unsupported message type: ${message.type}`,
  }));
}
