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
  sourceKind,
  SVG_INLINE_LIMIT_BYTES,
  themeConfigFile,
  themePanel,
  type AnimationFormat,
  type ClientMessage,
  type ComponentTreeNode,
  type GlideConfig,
  type InspectedAnimation,
  type MutationResult,
  type ServerMessage,
  type SourceEdit,
  type WorkspaceObject,
} from '@srivarsank/core';
import { inspectJSXProps, jsxElementRange, listWorkspaceObjects } from '@srivarsank/ast-writer';
import type { HistoryStore } from './history-manager.js';
import { refPlace, type MutationOperation, type MutationService } from './mutation-service.js';
import { handleInspectScopes } from './edit-scopes.js';
import type { Place } from './revisions.js';
import type { ProjectPaths } from './project-paths.js';
import { resolveOwnerSource, type ResolvedSource } from './source-map-resolve.js';
import { checkOwnerEditError, ownerProofFor } from './next-owner.js';
import { checkBranchName, finalizeEditorChanges, publishBranch } from './editor-git.js';
import { formatRelativeProjectPath } from './mutation-log.js';
import { listProjectAssets, saveUploadedAssetBuffer } from './assets.js';
import { findTemplateElementRange, isTemplateFile } from './template-mutations.js';
import { sendMessage, type parseRequest } from './ws-messages.js';

const execFileAsync = promisify(execFile);

/** An edit from the editor, or one the server builds from another message, which can also set a theme token. */
export type AnyEdit = Omit<SourceEdit, 'change'> & { change: MutationOperation['change'] };
export type MutationMessage = ({ type: 'edit'; transactionId?: string } & AnyEdit) | ClientMessage<'batch-edit' | 'insert' | 'reorder' | 'reparent' | 'group' | 'ungroup' | 'arrange'>;

/** Server collaborators passed from `GlideServer` into WebSocket protocol handlers. */
export interface GlideWsContext {
  hosted: boolean;
  projectPaths: ProjectPaths;
  history: HistoryStore;
  mutations: MutationService;
  ownerReadonly: Map<string, string>;
  ownerProof: Map<string, { digest: string; hash: string }>;
  agentQueries: Map<number, (result: unknown) => void>;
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
  /** Returns whether this call saved something. */
  /** Whether it saved something new. Undefined when a failed save could not be taken back. */
  handleSourceMutation: (ws: WebSocket, message: MutationMessage) => Promise<boolean | undefined>;
  broadcast: (msg: ServerMessage, except?: WebSocket) => void;
  pageOf: (ws: WebSocket) => string | undefined;
  isNews: (result: MutationResult) => boolean;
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

function pixelSize(value: number | undefined): number | null {
  return value !== undefined && Number.isInteger(value) && value > 0 && value <= 16384 ? value : null;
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

async function handleResolveSource(ws: WebSocket, message: ClientMessage<'resolve-source'>, ctx: GlideWsContext): Promise<void> {
  try {
    const resolved = await resolveOwnerSource({
      frames: message.frames,
      fileName: message.fileName,
      lineNumber: message.lineNumber,
      columnNumber: message.columnNumber,
    }, ctx.projectPaths, url => ctx.loadOwnerModule(url), `http://127.0.0.1:${ctx.getTargetPort()}`);
    if (!resolved) {
      sendMessage(ws, { type: 'source-resolved', requestId: message.requestId, success: false });
      return;
    }
    const stamp = ctx.ownerKey(resolved.file, resolved.line, resolved.column);
    if (!stamp) {
      sendMessage(ws, { type: 'source-resolved', requestId: message.requestId, success: false });
      return;
    }
    const assessed = ctx.assessOwner(resolved, message.tagName);
    // The page still shows an older version, so this says nothing about the element that is at the place now.
    if (typeof assessed === 'string' && ctx.mutations.revisions.isPast(ctx.projectPaths.resolve(resolved.file), resolved.sourcesContent)) {
      sendMessage(ws, { type: 'source-resolved', requestId: message.requestId, success: false });
      return;
    }
    if (typeof assessed === 'string') {
      ctx.ownerProof.delete(stamp);
      ctx.putBounded(ctx.ownerReadonly, stamp, assessed, 500);
    } else {
      ctx.ownerReadonly.delete(stamp);
      ctx.putBounded(ctx.ownerProof, stamp, assessed, 500);
    }
    sendMessage(ws, {
      type: 'source-resolved',
      requestId: message.requestId,
      success: true,
      source: message.source?.slice(0, 2048) ?? '',
      stamp,
      ...(typeof assessed === 'string' ? {} : { digest: assessed.digest, hash: assessed.hash }),
    });
  } catch {
    sendMessage(ws, { type: 'source-resolved', requestId: message.requestId, success: false });
  }
}

async function handleThemeMessage(ws: WebSocket, message: ClientMessage<'theme'>, ctx: GlideWsContext): Promise<void> {
  const root = ctx.projectPaths.root;
  const loaded = loadTailwindTheme(root);
  const absolute = loaded.version === 4
    ? findThemeStylesheet(root, message.kind, message.name)
    : loaded.version === 3 ? themeConfigFile(root) : null;
  if (!absolute) {
    const error = loaded.version === 3
      ? 'UNSUPPORTED_OPERATION: Add a Tailwind config file before creating a theme token.'
      : 'UNSUPPORTED_OPERATION: Add a Tailwind stylesheet before creating a theme token.';
    sendMessage(ws, { type: 'status', action: 'theme', transactionId: message.transactionId, success: false, error });
    return;
  }
  let digest = message.expectedDigest;
  if (!digest) {
    try {
      digest = ctx.mutations.revisions.observe(absolute, fs.readFileSync(absolute, 'utf8'));
    } catch {
      sendMessage(ws, { type: 'status', action: 'theme', transactionId: message.transactionId, success: false, error: 'UNSUPPORTED_OPERATION: The theme file could not be read.' });
      return;
    }
  }
  await ctx.handleSourceMutation(ws, {
    type: 'edit',
    transactionId: message.transactionId || randomUUID(),
    operationId: 'theme',
    file: ctx.projectPaths.relative(absolute),
    line: 1,
    column: 1,
    expectedDigest: digest,
    ...(message.sideEffectDigests ? { sideEffectDigests: message.sideEffectDigests } : {}),
    change: { type: 'theme', kind: message.kind, name: message.name, value: message.value, mode: message.mode },
  });
}

function handleGetTree(ws: WebSocket, message: ClientMessage<'get-tree'>, ctx: GlideWsContext): void {
  const requestedFile = message.file;
  let file: string | null = null;
  try { file = ctx.projectPaths.sourceFile(requestedFile || ctx.findProjectEntryFile()!); } catch {}
  if (file) {
    const code = fs.readFileSync(file, 'utf-8');
    const justSaved = !ctx.mutations.revisions.knows(file) && Date.now() - fs.statSync(file).mtimeMs < 2000;
    const digest = ctx.mutations.revisions.observe(file, code);
    let tree: ComponentTreeNode[];
    try {
      tree = buildComponentTree(code, file);
    } catch (err) {
      sendMessage(ws, { type: 'tree', file, relativeFile: ctx.projectPaths.relative(file), requestedFile, background: message.background, tree: null, error: formatErrorMessage(err) });
      return;
    }
    let workspaceObjects: WorkspaceObject[] = [];
    if (sourceKind(file) === 'jsx') {
      try { workspaceObjects = listWorkspaceObjects(code, file); } catch {}
    }
    const normPath = ctx.normalizePathKey(file);
    sendMessage(ws, {
      type: 'tree',
      file,
      relativeFile: ctx.projectPaths.relative(file),
      requestedFile,
      background: message.background,
      tree,
      workspaceObjects,
      digest,
      generation: ctx.fileGenerations.get(normPath) || 0,
      ...(justSaved ? { justSaved } : {}),
    });
  } else {
    sendMessage(ws, {
      type: 'tree',
      file: requestedFile || null,
      tree: null,
      error: `Invalid or inaccessible file: ${requestedFile}`,
    });
  }
}

function handleElementSource(ws: WebSocket, message: ClientMessage<'get-element-source'>, ctx: GlideWsContext): void {
  try {
    const file = ctx.projectPaths.sourceFile(message.file ?? '');
    const relFile = ctx.projectPaths.relative(file);
    const code = fs.readFileSync(file, 'utf8');
    const { line, column } = message;
    const lines = code.split(/\r?\n/);
    const totalLines = lines.length;
    let snippet = '';
    let span: { start: number; end: number; startLine: number; startColumn: number; endLine: number; endColumn: number };
    if (sourceKind(file) === 'jsx') {
      const range = jsxElementRange(code, line, column, file);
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
    sendMessage(ws, {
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
      digest: ctx.mutations.revisions.observe(file, code),
      ...(includeFile ? { fullCode, truncated } : {}),
    });
  } catch (error: any) {
    sendMessage(ws, { type: 'element-source', requestId: message.requestId, success: false, error: error.message });
  }
}

/** The element an edit names and the version it names it in, once it is clear that the edit can be saved. */
function requireEditTarget(
  file: string,
  message: { line: number; column: number; expectedDigest?: string; hash?: string; siblingId?: string },
  ctx: GlideWsContext,
): { line: number; column: number; expectedDigest: string; hash: string | undefined; now: Place } {
  const { line, column } = message;
  if (!Number.isInteger(line) || line < 1 || !Number.isInteger(column) || column < 1) {
    throw new Error('INVALID_TARGET: Source coordinates are missing.');
  }
  const ownerError = checkOwnerEditError(ctx.projectPaths, ctx.ownerReadonly, ctx.ownerProof, file, line, column, message.expectedDigest);
  if (ownerError) throw new Error(ownerError);
  const proof = ownerProofFor(ctx.ownerProof, ctx.ownerKey(file, line, column), message.expectedDigest);
  const expectedDigest = proof?.digest ?? message.expectedDigest;
  if (!expectedDigest) {
    throw new Error('STALE_DIGEST: File version is required. Reload the source tree and try again.');
  }
  const hash = proof?.hash ?? message.hash;
  ctx.mutations.revisions.observe(file, fs.readFileSync(file, 'utf8'));
  const follow = (place: Place) => ctx.mutations.revisions.follow(file, expectedDigest, 'you', 'attribute', place);
  const now = follow({ line, column, hash }), sibling = refPlace(message.siblingId);
  // A large pasted graphic is saved as a file before the edit, so a sibling that is gone has to refuse the paste here.
  if (sibling) follow(sibling);
  const readOnly = ctx.ownerReadonly.get(ctx.ownerKey(file, now.line, now.column) ?? '');
  if (readOnly) throw new Error(readOnly);
  return { line, column, expectedDigest, hash, now };
}

async function handleClipboardPaste(ws: WebSocket, message: ClientMessage<'clipboard-paste'>, ctx: GlideWsContext): Promise<void> {
  try {
    const file = ctx.projectPaths.sourceFile(message.file);
    if (isTemplateFile(file)) {
      throw new Error('UNSUPPORTED_OPERATION: Pasting into Vue, Svelte, Astro, and HTML templates is not supported yet. Edit in source.');
    }
    const { line, column, expectedDigest, hash } = requireEditTarget(file, message, ctx);
    const { kind, alt = '', content = '' } = message;
    let markup = '', asset = '', uploaded: fs.BigIntStats | undefined;
    if (kind === 'svg') {
      const sanitized = sanitizeClipboardMarkup(content, 'svg');
      if (Buffer.byteLength(content, 'utf8') > SVG_INLINE_LIMIT_BYTES) {
        const graphic = saveUploadedAssetBuffer(ctx.projectPaths.root, Buffer.from(sanitized.svgXml!, 'utf8'), 'pasted-graphic.svg', { allowSvg: true });
        asset = ctx.projectPaths.resolve(`public${graphic}`, false);
        uploaded = fs.statSync(asset, { bigint: true });
        markup = `<img src=${jsxStringAttr(graphic)} alt=${jsxStringAttr(alt)} />`;
      } else {
        markup = sanitized.jsx;
      }
    } else if (kind === 'html') {
      markup = sanitizeClipboardMarkup(content, 'html').jsx;
    } else if (kind === 'text') {
      markup = plainTextToJsx(content);
    } else {
      const url = message.url ?? '';
      if (!/^\/assets\/[A-Za-z0-9._~%-]+$/.test(url)) {
        throw new Error('INVALID_ASSET: Pasted image URL must point to /assets/.');
      }
      markup = `<img src=${jsxStringAttr(url)} alt=${jsxStringAttr(alt)} />`;
    }
    const saved = await ctx.handleSourceMutation(ws, {
      type: 'edit',
      transactionId: message.transactionId || randomUUID(),
      operationId: 'clipboard-paste',
      file: message.file,
      line,
      column,
      expectedDigest,
      hash,
      change: {
        type: 'insert-markup',
        markup,
        placement: message.placement ?? 'inside',
        siblingId: message.siblingId,
        position: message.position,
      },
    });
    // The paste was refused, or an earlier try of the same request saved it with a file of its own. A failed save that could
    // not be taken back leaves the markup in the source, whatever its file is called now.
    if (uploaded && saved === false) {
      const now = fs.statSync(asset, { bigint: true, throwIfNoEntry: false });
      // Another program can have put a file of its own there since, also one with the same content.
      // shortcut: it still can between this check and the removal, because Node has no call that does both. Upgrade when it gets one.
      if (now?.ino === uploaded.ino && now.mtimeNs === uploaded.mtimeNs) fs.rmSync(asset);
    }
  } catch (error: any) {
    sendMessage(ws, {
      type: 'status',
      action: 'clipboard-paste',
      ...(message.transactionId ? { transactionId: message.transactionId } : {}),
      success: false,
      error: error.message,
    });
  }
}

async function handleInsertAsset(ws: WebSocket, message: ClientMessage<'insert-asset'>, ctx: GlideWsContext): Promise<void> {
  try {
    const file = ctx.projectPaths.sourceFile(message.file);
    if (isTemplateFile(file)) {
      throw new Error('UNSUPPORTED_OPERATION: Inserting new images into Vue, Svelte, Astro, and HTML templates is not supported yet; drop onto an existing <img> to replace its src, or add the tag in source.');
    }
    const { line, column, expectedDigest, hash } = requireEditTarget(file, message, ctx);
    const { webUrl, alt = '' } = message;
    if (!/^\/(?!\/)[A-Za-z0-9._~%/+-]+$/.test(webUrl) || webUrl.includes('..')) {
      throw new Error('INVALID_ASSET: Asset URL must be a safe project-relative static path starting with /.');
    }
    const width = pixelSize(message.width);
    const height = pixelSize(message.height);
    const attrs = [`src=${jsxStringAttr(webUrl)}`, `alt=${jsxStringAttr(alt)}`];
    if (width !== null) attrs.push(`width=${JSON.stringify(String(width))}`);
    if (height !== null) attrs.push(`height=${JSON.stringify(String(height))}`);
    const markup = `<img ${attrs.join(' ')} />`;
    await ctx.handleSourceMutation(ws, {
      type: 'edit',
      transactionId: message.transactionId || randomUUID(),
      operationId: 'insert-asset',
      file: message.file,
      line,
      column,
      expectedDigest,
      hash,
      change: {
        type: 'insert-markup',
        markup,
        placement: message.placement ?? 'inside',
        siblingId: message.siblingId,
        position: message.position,
      },
    });
  } catch (error: any) {
    sendMessage(ws, {
      type: 'status',
      action: 'insert-asset',
      ...(message.transactionId ? { transactionId: message.transactionId } : {}),
      success: false,
      error: error.message,
    });
  }
}

function handleInspectAnimation(ws: WebSocket, message: ClientMessage<'inspect-animation'>, ctx: GlideWsContext): void {
  try {
    const file = ctx.projectPaths.sourceFile(message.file);
    const { line, column } = message;
    if (!Number.isInteger(line) || line < 1 || !Number.isInteger(column) || column < 1) {
      throw new Error('INVALID_TARGET: Source coordinates are missing.');
    }
    const inspected = ctx.inspectAnimationAt(file, line, column);
    const loaded = loadTailwindTheme(ctx.projectPaths.root);
    const projectFormat: AnimationFormat = loaded.version === 4 ? 'tailwind-v4' : loaded.version === 3 ? 'tailwind-v3' : 'css';
    sendMessage(ws, {
      type: 'element-animation',
      requestId: message.requestId,
      success: true,
      source: message.source || `${ctx.projectPaths.relative(file)}:${line}:${column}`,
      projectFormat,
      ...inspected,
    });
  } catch (error: any) {
    sendMessage(ws, {
      type: 'element-animation',
      requestId: message.requestId,
      success: false,
      error: error.message,
    });
  }
}

async function handleApplyAnimation(ws: WebSocket, message: ClientMessage<'apply-animation'>, ctx: GlideWsContext): Promise<void> {
  try {
    const file = ctx.projectPaths.sourceFile(message.file);
    const { line, column, expectedDigest, hash, now } = requireEditTarget(file, message, ctx);
    const inspected = ctx.inspectAnimationAt(file, now.line, now.column);
    if (inspected.jsAnimation) {
      throw new Error(`UNSUPPORTED_OPERATION: ${inspected.jsAnimation.reason} Edit JavaScript animations in source.`);
    }
    const rawAnim = message.animation;
    if (rawAnim === null || rawAnim === undefined || (rawAnim as { trigger?: unknown }).trigger === 'none') {
      await ctx.handleSourceMutation(ws, {
        type: 'edit',
        transactionId: message.transactionId || randomUUID(),
        operationId: 'apply-animation',
        file: message.file,
        line,
        column,
        expectedDigest,
        hash,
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
      hash,
      change: {
        type: 'class',
        property: 'animation',
        value: classValue,
        animationEffect: { spec, format },
      },
    });
  } catch (error: any) {
    sendMessage(ws, {
      type: 'status',
      action: 'apply-animation',
      ...(message.transactionId ? { transactionId: message.transactionId } : {}),
      success: false,
      error: error.message,
    });
  }
}

function handleInspectProps(ws: WebSocket, message: ClientMessage<'inspect-props'>, ctx: GlideWsContext): void {
  try {
    const file = ctx.projectPaths.sourceFile(message.file);
    if (sourceKind(file) !== 'jsx') throw new Error('UNSUPPORTED_ADAPTER: Property editing currently requires JSX or TSX.');
    const code = fs.readFileSync(file, 'utf8');
    const digest = ctx.mutations.revisions.observe(file, code);
    if (digest !== message.expectedDigest) {
      throw new Error('STALE_DIGEST: Reload the source tree and select the authored layer again.');
    }
    sendMessage(ws, {
      type: 'source-props',
      requestId: message.requestId,
      file: message.file,
      line: message.line,
      column: message.column,
      digest,
      success: true,
      ...inspectJSXProps(code, message.line, message.column, file),
    });
  } catch (error: any) {
    sendMessage(ws, { type: 'source-props', requestId: message.requestId, success: false, error: error.message });
  }
}

async function handleResolveComponent(ws: WebSocket, message: ClientMessage<'resolve_component'>, ctx: GlideWsContext): Promise<void> {
  const { componentName, openInEditor: shouldOpen } = message;
  if (!componentName) {
    sendMessage(ws, {
      type: 'resolved_component',
      success: false,
      componentName: '',
      error: 'componentName is required',
    });
    return;
  }
  const file = message.file || ctx.findProjectEntryFile();
  let targetFile: string | null = null;
  if (file) {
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
          sendMessage(ws, {
            type: 'resolved_component',
            success: false,
            componentName,
            error: `Resolved definition for <${componentName}> is outside the project`,
          });
          return;
        }
        const defLine = positiveCoord(def.line);
        const defColumn = positiveCoord(def.column);
        const opened = shouldOpen ? await openInCodeEditor(safeDefFile, defLine, defColumn) : false;

        sendMessage(ws, {
          type: 'resolved_component',
          success: true,
          componentName,
          file: safeDefFile,
          line: defLine,
          column: defColumn,
          isLocal: def.isLocal,
          exportType: def.exportType,
          opened,
        });
      } else {
        sendMessage(ws, {
          type: 'resolved_component',
          success: false,
          componentName,
          error: `Could not resolve definition for component <${componentName}>`,
        });
      }
    } catch (err: any) {
      sendMessage(ws, {
        type: 'resolved_component',
        success: false,
        componentName,
        error: err.message,
      });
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
      sendMessage(ws, {
        type: 'resolved_component',
        success: true,
        componentName,
        file: safeDefFile,
        line: positiveCoord(def.line),
        column: positiveCoord(def.column),
        isLocal: def.isLocal,
        exportType: def.exportType,
        opened: false,
      });
      return;
    }
  } catch {}

  sendMessage(ws, {
    type: 'resolved_component',
    success: false,
    componentName,
    error: `File not found or unsafe: ${file}`,
  });
}

async function handleOpenComponent(ws: WebSocket, message: ClientMessage<'open_component'>, ctx: GlideWsContext): Promise<void> {
  const { file, line, column } = message;
  let targetFile: string | null = null;
  if (file) {
    try { targetFile = ctx.projectPaths.resolve(file); } catch { targetFile = null; }
  }

  if (targetFile) {
    const safeLine = positiveCoord(line);
    const safeColumn = positiveCoord(column);
    const opened = await openInCodeEditor(targetFile, safeLine, safeColumn);
    sendMessage(ws, {
      type: 'open_component_status',
      success: true,
      file: targetFile,
      line: safeLine,
      column: safeColumn,
      opened,
    });
  } else {
    sendMessage(ws, {
      type: 'open_component_status',
      success: false,
      error: `File not found or unsafe path: ${file}`,
    });
  }
}

async function handleGitBranchMessage(ws: WebSocket, message: ClientMessage<'git-branch-create' | 'git-branch-finalize' | 'git-branch-publish'>, ctx: GlideWsContext): Promise<void> {
  if (message.type === 'git-branch-create') {
    const { branchName, projectDir } = message;
    if (!branchName || !checkBranchName(branchName)) {
      sendMessage(ws, {
        type: 'git-status',
        success: false,
        error: 'Invalid branch name format',
        action: 'create',
      });
      return;
    }
    try {
      const startDir = projectDir
        ? ctx.projectPaths.resolve(projectDir)
        : ctx.projectPaths.root;
      const cwd = findGitRoot(startDir);
      console.log(formatGlideLog('git', `create branch ${branchName}`, { detail: cwd }));
      await execFileAsync('git', ['checkout', '-b', branchName], { cwd });
      sendMessage(ws, {
        type: 'git-status',
        success: true,
        branch: branchName,
        action: 'create',
      });
    } catch (err: any) {
      console.error(formatGlideLog('error', `Failed to create git branch ${branchName}: ${formatErrorMessage(err)}`));
      sendMessage(ws, {
        type: 'git-status',
        success: false,
        error: err.message,
        action: 'create',
      });
    }
    return;
  }

  if (message.type === 'git-branch-finalize') {
    const { commitMessage } = message;
    if (!commitMessage) {
      sendMessage(ws, {
        type: 'git-status',
        success: false,
        error: 'Invalid commit message',
        action: 'finalize',
      });
      return;
    }
    console.log(formatGlideLog('git', `commit "${commitMessage}"`, { detail: ctx.projectPaths.root }));
    try {
      const state = ctx.history.getState();
      finalizeEditorChanges(ctx.projectPaths.root,
        state.stack.slice(0, state.currentIndex + 1).flatMap(entry => entry.diffs), commitMessage);
      ctx.history.clear();
      ctx.broadcast({ type: 'HISTORY_UPDATE', ...ctx.history.getState() });
      let branch: string | undefined;
      try {
        const cwd = findGitRoot(ctx.projectPaths.root);
        const { stdout } = await execFileAsync('git', ['rev-parse', '--abbrev-ref', 'HEAD'], { cwd });
        const current = stdout.trim();
        if (current && current !== 'HEAD') branch = current;
      } catch { /* ignore */ }
      sendMessage(ws, {
        type: 'git-status',
        success: true,
        action: 'finalize',
        ...(branch ? { branch } : {}),
      });
    } catch (err: any) {
      console.error(formatGlideLog('error', `Failed to finalize git branch: ${formatErrorMessage(err)}`));
      sendMessage(ws, {
        type: 'git-status',
        success: false,
        error: err.message,
        action: 'finalize',
      });
    }
    return;
  }

  if (ctx.isPublishInFlight()) {
    sendMessage(ws, { type: 'git-status', success: false, action: 'publish', error: 'A branch publish is already in progress.' });
    return;
  }
  ctx.setPublishInFlight(true);
  try {
    const published = await publishBranch(ctx.projectPaths.root);
    sendMessage(ws, {
      type: 'git-status',
      success: true,
      action: 'publish',
      url: published.url,
      ...(published.warning ? { warning: published.warning } : {}),
    });
  } catch (err: any) {
    console.error(formatGlideLog('error', `Failed to publish the branch: ${formatErrorMessage(err)}`));
    sendMessage(ws, { type: 'git-status', success: false, action: 'publish', error: err.message });
  } finally {
    ctx.setPublishInFlight(false);
  }
}

/** Run a step that follows a saved change. Its failure is logged, because it cannot turn the saved change into a failed one. */
export async function afterCommit(name: string, step: () => unknown): Promise<void> {
  try { await step(); }
  catch (error) { console.warn(formatGlideLog('warn', `Post-commit ${name} failed: ${formatErrorMessage(error)}`)); }
}

async function handleHistoryMessage(ws: WebSocket, message: ClientMessage<'undo' | 'UNDO' | 'redo' | 'REDO' | 'JUMP_TO_HISTORY'>, ctx: GlideWsContext): Promise<void> {
  const transactionId = message.transactionId || randomUUID();
  const action = message.type === 'JUMP_TO_HISTORY' ? message.index : message.type.toLowerCase() as 'undo' | 'redo';
  if (action === undefined || (typeof action === 'number' && !Number.isInteger(action))) {
    sendMessage(ws, {
      type: 'status',
      action,
      transactionId,
      success: false,
      error: 'INVALID_HISTORY: JUMP_TO_HISTORY requires an integer index.',
    });
    return;
  }
  try {
    const result = await ctx.mutations.restoreHistory(transactionId, ctx.history, action, 'entry' in message ? message.entry : undefined, ctx.pageOf(ws));
    const outcome = { action, ...result, history: ctx.history.getPosition() };
    if (result.success) {
      const isNews = ctx.isNews(result);
      // No step is awaited, so these updates and the reply go out before the next restore's. The list is first, as for a save.
      void afterCommit('update', () => ctx.broadcast({ type: 'HISTORY_UPDATE', ...ctx.history.getState() }));
      if (isNews) void afterCommit('update', () => ctx.broadcast({ type: 'source-saved', actor: 'you', ...outcome }, ws));
      if (isNews && result.changedFiles.length > 0) void afterCommit('log', () => {
        const firstRelFile = formatRelativeProjectPath(ctx.projectPaths.root, result.changedFiles[0].path);
        console.log(formatGlideLog(action === 'redo' ? 'redo' : 'undo', firstRelFile));
      });
      void afterCommit('theme', () => {
        if (result.changedFiles.some(file => file.path.endsWith('.css') || /tailwind\.config\./i.test(file.path))) {
          ctx.broadcast({ type: 'theme', ...themePanel(loadTailwindTheme(ctx.projectPaths.root)) });
        }
      });
    }
    sendMessage(ws, { type: 'status', ...outcome });
  } catch (err: any) {
    // The editor may have missed an update. With the current list, its next undo names the right step.
    sendMessage(ws, { type: 'HISTORY_UPDATE', ...ctx.history.getState() });
    sendMessage(ws, { type: 'status', action, transactionId, success: false, error: err.message });
  }
}

function handleTargetPort(ws: WebSocket, message: ClientMessage<'set-target-port'>, ctx: GlideWsContext): void {
  const { port } = message;
  const valid = !ctx.hosted && typeof port === 'number' && Number.isInteger(port) && port >= 1 && port <= 65535 && port !== ctx.getServedPort();
  if (valid) {
    ctx.setTargetPort(port);
    ctx.setConfig({ ...ctx.getConfig(), targetPort: port });
    console.log(formatGlideLog('target', `http://localhost:${port}/`));
  }
  sendMessage(ws, {
    type: 'target-port',
    success: valid,
    port: ctx.getTargetPort(),
    ...(valid ? {} : { error: 'INVALID_OPERATION: Give a port from 1 to 65535 that is not the editor port.' }),
  });
}

/** Route an authenticated WebSocket client message to its domain handler. */
export async function dispatchGlideWsMessage(ws: WebSocket, message: ReturnType<typeof parseRequest>, ctx: GlideWsContext): Promise<void> {
  switch (message.type) {
    case 'edit': case 'batch-edit': case 'insert': case 'reorder': case 'reparent': case 'group': case 'ungroup': case 'arrange':
      await ctx.handleSourceMutation(ws, message);
      return;
    case 'resolve-source': return handleResolveSource(ws, message, ctx);
    case 'theme': return handleThemeMessage(ws, message, ctx);
    case 'agent-query-result':
      ctx.agentQueries.get(message.id)?.(message.result);
      ctx.agentQueries.delete(message.id);
      return;
    case 'list-routes': return sendMessage(ws, { type: 'routes', routes: listRoutes(ctx.projectPaths.root) });
    case 'get-tree': return handleGetTree(ws, message, ctx);
    case 'get-element-source': return handleElementSource(ws, message, ctx);
    case 'clipboard-paste': return handleClipboardPaste(ws, message, ctx);
    case 'list-assets':
      try {
        sendMessage(ws, { type: 'assets', requestId: message.requestId, assets: listProjectAssets(ctx.projectPaths.root) });
      } catch (error: any) {
        sendMessage(ws, { type: 'assets', requestId: message.requestId, assets: [], error: error.message });
      }
      return;
    case 'insert-asset': return handleInsertAsset(ws, message, ctx);
    case 'inspect-animation': return handleInspectAnimation(ws, message, ctx);
    case 'apply-animation': return handleApplyAnimation(ws, message, ctx);
    case 'inspect-props': return handleInspectProps(ws, message, ctx);
    case 'inspect-scopes': return handleInspectScopes(ws, message, ctx);
    case 'resolve_component': return handleResolveComponent(ws, message, ctx);
    case 'open_component': return handleOpenComponent(ws, message, ctx);
    case 'git-branch-create': case 'git-branch-finalize': case 'git-branch-publish':
      return handleGitBranchMessage(ws, message, ctx);
    case 'set-target-port': return handleTargetPort(ws, message, ctx);
    case 'undo': case 'UNDO': case 'redo': case 'REDO': case 'JUMP_TO_HISTORY':
      return handleHistoryMessage(ws, message, ctx);
    case 'GET_HISTORY': return sendMessage(ws, { type: 'HISTORY_UPDATE', ...ctx.history.getState() });
    case 'sync':
      // A file that cannot be read gets no answer, because its saves are not known. The editor then waits as it does for a lost one.
      try { await ctx.mutations.revisions.refreshAll(); }
      catch (error) { return console.warn(formatGlideLog('warn', `Cannot look for saves: ${formatErrorMessage(error)}`)); }
      return sendMessage(ws, { type: 'synced', requestId: message.requestId });
    default: message satisfies never;
  }
}
