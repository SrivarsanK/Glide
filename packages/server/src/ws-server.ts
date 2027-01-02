import { WebSocketServer, WebSocket } from 'ws';
import { createServer, Server, type IncomingMessage, type ServerResponse } from 'http';
import type { Duplex } from 'stream';
import { Server as TlsServer } from 'node:tls';
import * as fs from 'fs';
import { randomBytes, randomUUID, timingSafeEqual } from 'node:crypto';
import { buildComponentTree, parseSourceRef, sameContent, GlideConfig, DEFAULT_CONFIG, loadTailwindTheme, isIgnoredWatchPath, themeConfigFile, themePanel, sanitizeClipboardMarkup, projectStylesheets, animationTokens, extractAnimationClasses, readPlainCssAnimation, readV4Animation, formatErrorMessage, formatGlideLog, isGlideDebug, sourceKind, type InspectedAnimation } from '@srivarsank/core';
import * as path from 'path';
import chokidar, { type FSWatcher } from 'chokidar';
import { parseJSXElements, listWorkspaceObjects, readV3Animation } from '@srivarsank/ast-writer';
import { HistoryStore, type RestoreOrigin } from './history-manager.js';
import { forgetModuleUses } from './module-class-uses.js';
import { MutationService, isThemeChange, type MutationOperation } from './mutation-service.js';
import type { OutsideSave, Place } from './revisions.js';
import { summarizeMutationForLog } from './mutation-log.js';
import { handleMcp } from './mcp.js';
import { ProjectPaths } from './project-paths.js';
import { trustedRequest } from './session-security.js';
import type { ResolvedSource } from './source-map-resolve.js';
import { saveUploadedAssetBuffer } from './assets.js';
import { openDocument } from './source-document.js';
import { maintainRegistryFile } from './registry-file.js';
import { buildGlideBridgeInlineScript, isDevServerUpgrade, parsePathname, proxyUpgradeToDevServer, rewriteProxiedHtml, stripProxyPrefix } from './standalone-proxy.js';
import {
  assessOwnerSource, checkOwnerEditError, loadOwnerModuleFromServer, ownerKeyFor, ownerProofFor, putBounded as putBoundedEntry, UNKNOWN_OWNER,
} from './next-owner.js';
import { createGlideRequestHandler, loopbackLiteral } from './http-routes.js';
import { afterCommit, dispatchGlideWsMessage, type AnyEdit, type GlideWsContext, type MutationMessage } from './ws-protocol.js';
import { parseEnvelope, parseRequest, sendMessage } from './ws-messages.js';
import type { EditCallback, EditChange, MutationResult, MutationScope, ServerMessage } from '@srivarsank/core';

export function findProjectEntryFile(projectDir: string): string | null {
  let preservedFallback: string | null = null;
  try {
    const regPath = path.join(projectDir, 'glide-components.json');
    if (fs.existsSync(regPath)) {
      const reg = JSON.parse(fs.readFileSync(regPath, 'utf-8'));
      const hasPreservedBuckets = Boolean(
        reg && typeof reg === 'object'
        && reg.incomplete && typeof reg.incomplete === 'object'
        && reg.incomplete.preservedFrom !== undefined,
      );
      if (reg && Array.isArray(reg.buckets) && reg.buckets.length > 0) {
        if (!hasPreservedBuckets) {
          if (typeof reg.buckets[0]?.file === 'string' && fs.existsSync(reg.buckets[0].file)) {
            return reg.buckets[0].file;
          }
        } else {
          const existing = reg.buckets.find((b: { file?: unknown } | null) => typeof b?.file === 'string' && fs.existsSync(b.file));
          if (existing?.file) {
            preservedFallback = existing.file;
          }
        }
      }
    }
  } catch {}

  // Next.js serves root `app/` and ignores `src/app/` when both exist (matching listRoutes).
  const activeAppRel = fs.existsSync(path.resolve(projectDir, 'app'))
    ? 'app'
    : fs.existsSync(path.resolve(projectDir, 'src/app'))
      ? 'src/app'
      : null;

  const candidates = [
    'src/App.tsx',
    'src/App.jsx',
    'src/App.vue',
    'src/App.svelte',
    'src/routes/+page.svelte',
    'src/pages/index.astro',
    ...(activeAppRel ? [`${activeAppRel}/page.tsx`, `${activeAppRel}/page.jsx`] : []),
    'src/main.tsx',
    'src/main.jsx',
    'src/index.tsx',
    'src/index.jsx',
    'index.html'
  ];

  for (const rel of candidates) {
    const full = path.resolve(projectDir, rel);
    if (fs.existsSync(full)) {
      return full;
    }
  }

  return preservedFallback;
}

export { buildGlideBridgeInlineScript, rewriteProxiedHtml, isDevServerUpgrade };


function normalizePathKey(filePath: string): string {
  let resolved = path.resolve(filePath);
  try { resolved = fs.realpathSync.native(resolved); } catch {}
  return resolved.replace(/\\/g, '/').toLowerCase();
}

/**
 * The editor saves text on every keystroke. Keystrokes in one word of one element share a key, so
 * history merges them into one undo step; the first letter of the next word starts a new step.
 */
function typingStep(operations: MutationOperation[]): { squashKey?: string } {
  const [op] = operations;
  if (operations.length !== 1 || op.change?.type !== 'text' || typeof op.change.value !== 'string') return {};
  const words = op.change.value.trimEnd().split(/\s+/).length;
  return { squashKey: `text:${op.filePath}:${op.line}:${op.column}:${words}` };
}

export { isIgnoredWatchPath };

export class GlideServer {
  private sessionToken = randomBytes(32).toString('hex');
  /** The editors that gave the token, each with the id of its page. */
  private authenticated = new WeakMap<WebSocket, string>();
  /** The page that each ticket belongs to. A page gets one with every connection, and shows it on the next one. */
  private tickets = new Map<string, string>();
  /** Agents reach Glide over MCP with this token, written to a run file only the user can read. */
  private mcpToken = randomBytes(32).toString('hex');
  private editors = new Set<WebSocket>();
  private agentQueries = new Map<number, (result: unknown) => void>();
  private agentQuerySequence = 0;
  private readonly agentReads = new Map<string, string>();
  private wss: WebSocketServer | null = null;
  private server: Server | null = null;
  private ipv6Server: Server | null = null;
  private port: number;
  private targetPort: number;
  private config: GlideConfig;
  private editCallbacks: EditCallback[] = [];
  private projectPaths: ProjectPaths;
  private mutations: MutationService;
  private history: HistoryStore;
  private announced = new WeakSet<MutationResult>();
  /** file:line:column found from a React fiber, and why that position stays read-only. */
  private ownerReadonly = new Map<string, string>();
  /** The same for older versions of the files, by file and digest. What Undo and Redo can bring back is always kept. */
  private pastReadonly = new Map<string, [place: string, reason: string][]>();
  /** Digest and element hash captured when a fiber position was proved. */
  private ownerProof = new Map<string, { digest: string; hash: string }>();
  private webpackModules = new Map<string, string>();
  private fileGenerations = new Map<string, number>();
  private watcher: FSWatcher | null = null;
  private proxiedSockets = new Set<Duplex>();
  private updateInFlight = false;
  /** Set by attach(): a dev server that serves Glide alongside the app, with no proxy. */
  private hosted: { httpServer: Server; onUpgrade?: (req: IncomingMessage, socket: Duplex, head: Buffer) => void; onListening?: () => void } | null = null;
  private requestHandler: ((req: IncomingMessage, res: ServerResponse, next?: () => void) => void) | null = null;
  private stopRegistry: (() => Promise<void>) | null = null;
  private publishInFlight = false;

  private bumpGeneration(filePath: string): number {
    const normPath = normalizePathKey(filePath), generation = (this.fileGenerations.get(normPath) || 0) + 1;
    this.fileGenerations.set(normPath, generation);
    return generation;
  }

  public broadcast(msg: ServerMessage, except?: WebSocket) {
    if (!this.wss || !this.wss.clients) return;
    const data = JSON.stringify(msg);
    for (const client of this.wss.clients) {
      if (client !== except && client.readyState === WebSocket.OPEN && this.authenticated.has(client)) {
        client.send(data);
      }
    }
  }

  constructor(port = 7777, targetPort = 5173, config: GlideConfig = DEFAULT_CONFIG, projectRoot = process.cwd()) {
    this.projectPaths = new ProjectPaths(projectRoot);
    this.history = new HistoryStore(this.projectPaths.root);
    this.mutations = new MutationService(this.projectPaths.root, {
      onPersist: (diffs, operations, meta) => {
        if (!diffs.length) return;
        for (const diff of diffs) this.bumpGeneration(diff.file);
        this.history.push({ description: 'Apply source changes', diffs, ...typingStep(operations), ...meta });
      },
      onRestore: diffs => {
        for (const diff of diffs) this.bumpGeneration(diff.file);
      },
      onOutsideSave: save => this.announceOutsideSave(save),
      onUnseenSave: file => this.moveReadonly(file),
      keptVersions: () => this.history.versions(),
      needsVersion: file => {
        const prefix = this.ownerPrefix(file);
        return !!prefix && [...this.ownerReadonly.keys(), ...this.pastReadonly.keys()].some(key => key.startsWith(prefix));
      },
      onSaved: (file, moves, from, to, origin) => this.moveReadonly(file, moves, from, to, false, origin),
      readOnlyReason: (file, line, column) => this.ownerReadonly.get(this.ownerKey(file, line, column) ?? ''),
    });
    this.port = port;
    this.targetPort = targetPort;
    this.config = {
      ...config,
      port,
      targetPort
    };
  }

  /**
   * Serve Glide from an existing dev server instead of its own port: the editor at
   * /__glide/, its assets, and the editor socket at /__glide/ws. The dev server keeps
   * serving the app, so the preview loads it directly and its HMR socket is untouched.
   * Returns middleware for every other request to fall through.
   */
  public async attach(httpServer: Server): Promise<(req: IncomingMessage, res: ServerResponse, next: () => void) => void> {
    this.hosted = { httpServer };
    if (httpServer.listening) {
      this.writeMcpRunFile();
    } else {
      const onListening = () => { this.writeMcpRunFile(); };
      this.hosted.onListening = onListening;
      httpServer.once('listening', onListening);
    }
    try {
      await this.start();
    } catch (error) {
      if (this.hosted?.onListening) httpServer.off('listening', this.hosted.onListening);
      if (this.hosted?.onUpgrade) httpServer.off('upgrade', this.hosted.onUpgrade);
      this.hosted = null;
      throw error;
    }
    // The glide command writes the component registry itself; attached, nothing else would.
    this.stopRegistry = maintainRegistryFile(this.projectPaths.root, () => {});
    return (req, res, next) => this.requestHandler ? this.requestHandler(req, res, next) : next();
  }

  /**
   * Without remoteAccess, the editor answers only on the loopback IP (127.0.0.1 or [::1])
   * and the preview loads the app from "localhost" in both hosted and standalone modes.
   * The two are different origins, so scripts in the app cannot read the editor page or
   * its session token. A remoteAccess configuration names its own hosts and keeps one origin.
   */
  private isolated(): boolean {
    return !this.config.remoteAccess;
  }

  private mcpRunFile(): string {
    return path.join(this.projectPaths.root, 'node_modules', '.cache', 'glide', 'mcp.json');
  }

  /** Tells `glide mcp` where this server listens; readable only by the user, because it holds the token. */
  private writeMcpRunFile(): void {
    try {
      const file = this.mcpRunFile();
      fs.mkdirSync(path.dirname(file), { recursive: true });
      // The address the server listens on: a dev server bound to `localhost` may listen on IPv6 only.
      const address = (this.hosted?.httpServer ?? this.server)?.address();
      const ip = address && typeof address === 'object' && !['::', '0.0.0.0'].includes(address.address) ? address.address : '127.0.0.1';
      const host = ip.includes(':') ? `[${ip}]` : ip;
      // An attached HTTPS dev server (a TLS server) answers https only.
      const scheme = this.hosted?.httpServer instanceof TlsServer ? 'https' : 'http';
      fs.writeFileSync(file, JSON.stringify({ url: `${scheme}://${host}:${this.servedPort()}/__glide/mcp`, token: this.mcpToken, pid: process.pid }), { mode: 0o600 });
    } catch (error) {
      console.warn(formatGlideLog('warn', `Could not write the MCP run file: ${formatErrorMessage(error)}`));
    }
  }

  /** The editor answers questions about the live page; the newest open editor is asked. */
  private askEditor(query: string, payload?: unknown): Promise<any> {
    const editor = [...this.editors].pop();
    if (!editor) return Promise.reject(new Error('NO_EDITOR: Open the Glide editor so the agent can see the live page.'));
    const id = ++this.agentQuerySequence;
    return new Promise((resolve, reject) => {
      // Wait up to 10 s for the connected editor to respond to a live page query.
      const timer = setTimeout(() => { this.agentQueries.delete(id); reject(new Error('NO_EDITOR: The Glide editor did not answer.')); }, 10000);
      this.agentQueries.set(id, result => { clearTimeout(timer); resolve(result); });
      sendMessage(editor, { type: 'agent-query', id, query, ...(payload === undefined ? {} : { payload }) });
    });
  }

  private async handleMcpRequest(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const send = (status: number, body?: unknown) => {
      res.writeHead(status, body === undefined ? {} : { 'Content-Type': 'application/json' });
      res.end(body === undefined ? undefined : JSON.stringify(body));
    };
    // Agents are not browsers: any page that sends an Origin is refused, whatever its host.
    if (req.headers.origin !== undefined) return send(403, { error: 'Browser requests are not accepted.' });
    if (req.method !== 'POST') { res.setHeader('Allow', 'POST'); return send(405); }
    const auth = Buffer.from(String(req.headers.authorization ?? ''));
    const expected = Buffer.from(`Bearer ${this.mcpToken}`);
    if (auth.length !== expected.length || !timingSafeEqual(auth, expected)) return send(401, { error: 'Missing or wrong MCP token. Use `glide mcp`.' });
    // Bytes first, decoded once: a character split across two chunks stays one character.
    const chunks: Buffer[] = [];
    let size = 0;
    for await (const chunk of req) {
      size += (chunk as Buffer).length;
      if (size > 1024 * 1024) return send(413);
      chunks.push(chunk as Buffer);
    }
    let body: unknown;
    try { body = JSON.parse(Buffer.concat(chunks).toString('utf8')); } catch { return send(400, { jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error' } }); }
    // Presence: open editors show which tool the agent runs, and on which element.
    for (const item of (Array.isArray(body) ? body : [body]) as any[]) {
      if (item?.method === 'tools/call' && typeof item.params?.name === 'string') {
        const sourceArg = typeof item.params.arguments?.source === 'string' ? item.params.arguments.source : undefined;
        this.broadcast({ type: 'agent-activity', tool: item.params.name, source: sourceArg ?? null });
        console.log(formatGlideLog('mcp', item.params.name, { detail: sourceArg }));
      }
    }
    const reply = await handleMcp(body, { paths: this.projectPaths, mutations: this.mutations, lastRead: this.agentReads,
      entryFile: () => findProjectEntryFile(this.projectPaths.root), askEditor: (query, payload) => this.askEditor(query, payload),
      committed: (files, result) => {
        // First, as for a save: the editor may act on the list as soon as it hears of the edit.
        void afterCommit('update', () => this.broadcast({ type: 'HISTORY_UPDATE', ...this.history.getState() }));
        this.broadcast({ ...result, type: 'source-saved', actor: 'agent' });
        for (const file of files) this.announceDrift(file);
      },
      ownerEditError: (file, line, column, expectedDigest) => this.ownerEditError(file, line, column, expectedDigest),
      ownerProof: (file, line, column, expectedDigest) => this.ownerProofFor(file, line, column, expectedDigest) });
    if (reply === null) return send(202);
    send(200, reply);
  }

  private isAuthorizedHttp(req: IncomingMessage): boolean {
    const token = Buffer.from(String(req.headers['x-glide-token'] ?? ''));
    const expected = Buffer.from(this.sessionToken);
    return token.length === expected.length && timingSafeEqual(token, expected);
  }

  private sendJson(res: ServerResponse, status: number, body: unknown, extraHeaders: Record<string, string> = {}): void {
    res.writeHead(status, {
      'Content-Type': 'application/json',
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
      ...extraHeaders,
    });
    res.end(JSON.stringify(body));
  }

  /** Save a pasted or uploaded asset from the authenticated editor under `public/assets/`. */
  private async handleAssetUpload(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const send = (status: number, body: unknown) => this.sendJson(res, status, body);
    if (req.method !== 'POST') { res.setHeader('Allow', 'POST'); return send(405, { error: 'POST required.' }); }
    if (!this.isAuthorizedHttp(req)) {
      return send(401, { error: 'Missing or invalid session token.' });
    }
    const chunks: Buffer[] = [];
    let size = 0;
    const maxBody = 14 * 1024 * 1024;
    for await (const chunk of req) {
      size += (chunk as Buffer).length;
      if (size > maxBody) return send(413, { error: 'Asset payload too large.' });
      chunks.push(chunk as Buffer);
    }
    let body: { fileName?: unknown; dataBase64?: unknown };
    try { body = JSON.parse(Buffer.concat(chunks).toString('utf8')); }
    catch { return send(400, { error: 'Invalid JSON payload.' }); }
    if (typeof body?.fileName !== 'string' || typeof body?.dataBase64 !== 'string') {
      return send(400, { error: 'fileName and dataBase64 are required.' });
    }
    const ext = path.extname(body.fileName).toLowerCase();
    let bytes: Buffer;
    if (ext === '.svg') {
      const rawSvg = Buffer.from(body.dataBase64, 'base64').toString('utf8');
      const sanitized = sanitizeClipboardMarkup(rawSvg, 'svg');
      bytes = Buffer.from(sanitized.svgXml!, 'utf8');
    } else {
      bytes = Buffer.from(body.dataBase64, 'base64');
    }
    const url = saveUploadedAssetBuffer(this.projectPaths.root, bytes, body.fileName, { allowSvg: ext === '.svg' });
    send(200, { url });
  }

  /** Another program saved a file: tell every editor where its elements went, then send the file's new tree. */
  private announceOutsideSave({ file, content, oldDigest, newDigest, moves, rewritten, gone, created }: OutsideSave): void {
    const relativePath = this.projectPaths.relative(file), names = [file.replace(/\\/g, '/'), relativePath];
    const ids = (places: string[]) => names.flatMap(name => places.map(place => `${name}:${place}`));
    this.history.noteOutsideSave(relativePath);
    this.broadcast({ type: 'HISTORY_UPDATE', ...this.history.getState() });
    this.broadcast({
      type: 'source-saved', actor: 'external', transactionId: randomUUID(), success: true, operationResults: [],
      changedFiles: [{ path: file, relativePath, oldDigest, newDigest, revisionId: randomUUID() }],
      selectionRemaps: names.flatMap(name => [...moves].map(([place, { line, column, hash, oldHash }]) => ({
        oldSourceId: `${name}:${place}`, oldHash, newHash: hash, newDigest, newCoordinates: { line, column },
      }))),
      deletedSourceIds: ids(gone), createdSourceIds: ids(created), rewrittenSourceIds: ids(rewritten),
    });
    const unchanged = new Map([...moves].filter(([place]) => !rewritten.includes(place)));
    this.moveReadonly(file, unchanged, oldDigest, newDigest, true);
    this.announceDrift(file, content);
  }

  /** What the key of every read-only verdict in this file starts with, unless it is outside the project. */
  private ownerPrefix(filePath: string): string | undefined {
    try {
      const canonical = fs.existsSync(filePath) ? fs.realpathSync.native(filePath) : filePath;
      return `${this.projectPaths.relative(this.projectPaths.resolve(canonical, false))}:`;
    } catch { return undefined; }
  }

  /**
   * Takes the read-only verdicts of a saved file along with their elements, or drops them so that they cannot reach other ones.
   * When the file is back at an older version, such as after Redo, the verdicts of that version hold again.
   */
  private moveReadonly(filePath: string, moves?: ReadonlyMap<string, Place>, from?: string, to?: string, outside = false, origin?: RestoreOrigin): void {
    const prefix = this.ownerPrefix(filePath);
    if (!prefix) return;
    const held = [...this.ownerReadonly].filter(([key]) => key.startsWith(prefix));
    for (const [key] of held) this.ownerReadonly.delete(key);
    const at = ({ line, column }: Place) => `${prefix}${line}:${column}`, reached = new Set([...moves?.values() ?? []].map(at));
    for (const [key, reason] of this.pastReadonly.get(prefix + to) ?? []) {
      // A lookup can have found out since then what an element is that was there all the time.
      if (reason !== UNKNOWN_OWNER || !reached.has(key)) this.ownerReadonly.set(key, reason);
    }
    // A merged text is no older version, so only the elements that come back take theirs from the version they come from.
    for (const [key, reason] of (origin && this.pastReadonly.get(prefix + origin.version)) ?? []) {
      const now = origin!.moves.get(key.slice(prefix.length));
      if (now && !reached.has(at(now))) this.ownerReadonly.set(at(now), reason);
    }
    this.pastReadonly.delete(prefix + from);
    if (from && held.length) this.pastReadonly.set(prefix + from, held);
    if (this.pastReadonly.size > 500) {
      const kept = this.history.versions();
      for (const version of this.pastReadonly.keys()) if (!kept.has(version.slice(version.lastIndexOf(':') + 1))) this.pastReadonly.delete(version);
    }
    for (const [key, reason] of held) {
      const now = moves?.get(key.slice(prefix.length));
      // An unknown owner lasts until a lookup finds out or another program saves the file.
      if (now && !(outside && reason === UNKNOWN_OWNER)) this.ownerReadonly.set(at(now), reason);
    }
  }

  /** A source file changed: bump its generation and send open editors the new elements, tree and digest. */
  private announceDrift(filePath: string, content?: string): void {
    const generation = this.bumpGeneration(filePath), justSaved = !this.mutations.revisions.knows(filePath);
    if (isGlideDebug()) {
      console.log(formatGlideLog('debug', `File drift detected on ${filePath}, bumping generation counter to ${generation}`));
    }

    try {
      const diskContent = content ?? (fs.existsSync(filePath) && this.projectPaths.contains(filePath) ? fs.readFileSync(filePath, 'utf-8') : undefined);
      if (diskContent !== undefined) {
        const ext = path.extname(filePath).toLowerCase();
        if (ext === '.css' || /tailwind\.config\./i.test(filePath)) {
          this.broadcast({ type: 'theme', ...themePanel(loadTailwindTheme(this.projectPaths.root)) });
        }
        const kind = sourceKind(filePath);
        if (kind === 'ts' || kind === 'css') {
          this.broadcast({
            type: 'file-digest',
            file: filePath,
            relativeFile: this.projectPaths.relative(filePath),
            digest: this.mutations.revisions.observe(filePath, diskContent),
            generation,
          });
        } else if (kind === 'jsx' || kind === 'template') {
          const code = diskContent;
          if (kind === 'jsx') {
            const elements = parseJSXElements(code, filePath);
            this.broadcast({
              type: 'scene_update',
              file: filePath,
              relativeFile: this.projectPaths.relative(filePath),
              elements,
              generation,
            });
          }

          // Proactively update component tree if valid
          try {
            const tree = buildComponentTree(code, filePath);
            this.broadcast({
              type: 'tree',
              file: filePath,
              relativeFile: this.projectPaths.relative(filePath),
              tree,
              workspaceObjects: kind === 'jsx' ? listWorkspaceObjects(code, filePath) : [],
              digest: this.mutations.revisions.observe(filePath, code),
              generation,
              ...(justSaved ? { justSaved } : {}),
            });
          } catch {}
        }
      }
    } catch (err) {
      console.warn(formatGlideLog('warn', `Failed to parse JSX elements on external drift: ${formatErrorMessage(err)}`));
    }
  }

  private servedPort(): number {
    const address = (this.hosted?.httpServer ?? this.server)?.address();
    return address && typeof address === 'object' ? address.port : this.port;
  }

  public start(): Promise<void> {
    return new Promise((resolve, reject) => {
      try {
        this.history.setLimit(this.config.historyLimit);

        this.requestHandler = createGlideRequestHandler({
          hosted: !!this.hosted,
          config: this.config,
          projectPaths: this.projectPaths,
          sessionToken: this.sessionToken,
          getServedPort: () => this.servedPort(),
          getTargetPort: () => this.targetPort,
          isIsolated: () => this.isolated(),
          isAuthorizedHttp: req => this.isAuthorizedHttp(req),
          sendJson: (res, status, body, extraHeaders) => this.sendJson(res, status, body, extraHeaders),
          handleMcpRequest: (req, res) => this.handleMcpRequest(req, res),
          handleAssetUpload: (req, res) => this.handleAssetUpload(req, res),
          isUpdateInFlight: () => this.updateInFlight,
          setUpdateInFlight: value => { this.updateInFlight = value; },
        });
        if (!this.hosted) this.server = createServer((req, res) => this.requestHandler!(req, res));


        // Start file watcher for drift detection
        const srcPath = this.projectPaths.root;
        this.watcher = chokidar.watch(srcPath, {
          persistent: true,
          followSymlinks: false,
          backend: 'auto',
          ignored: (filePath: string) => isIgnoredWatchPath(srcPath, filePath),
        });
        this.watcher.on('all', (_event, filePath) => { forgetModuleUses(filePath); });
        this.watcher.on('change', (filePath: string) => {
          // The log tells Glide's own saves apart, and announces the others.
          const { revisions } = this.mutations;
          // The next edit or sync tries again when the file cannot be read.
          if (revisions.knows(filePath)) { revisions.refresh(filePath).catch(() => {}); return; }
          this.announceDrift(filePath);
        });
        this.watcher.on('error', (err: any) => {
          console.error(formatGlideLog('error', `Watcher error: ${formatErrorMessage(err)}`));
        });

        let handleStandaloneUpgrade: ((req: IncomingMessage, socket: Duplex, head: Buffer) => void) | null = null;
        if (this.hosted) {
          // Share the dev server: take upgrades on /__glide/ws only, leaving its HMR socket alone.
          const wss = this.wss = new WebSocketServer({ noServer: true, maxPayload: 256 * 1024 });
          this.hosted.onUpgrade = (req, socket, head) => {
            const pathname = parsePathname(req.url);
            if (pathname === null) { socket.end('HTTP/1.1 400 Bad Request\r\nConnection: close\r\n\r\n'); return; }
            if (pathname !== '/__glide/ws') return;
            if (!trustedRequest(req, this.servedPort(), this.config.remoteAccess)) { socket.destroy(); return; }
            // The app's origin ("localhost") gets no editor socket, even with a token.
            if (this.isolated() && !loopbackLiteral(req.headers.host)) { socket.destroy(); return; }
            wss.handleUpgrade(req, socket, head, ws => wss.emit('connection', ws, req));
          };
          this.hosted.httpServer.on('upgrade', this.hosted.onUpgrade);
        } else {
          this.wss = new WebSocketServer({
            noServer: true, maxPayload: 256 * 1024,
            verifyClient: (info: { req: IncomingMessage }) => trustedRequest(info.req, this.servedPort(), this.config.remoteAccess),
          });
          // ── WebSocket routing: the editor's socket, or the dev server's (HMR) ──
          handleStandaloneUpgrade = (req, socket, head) => {
            const pathname = parsePathname(req.url);
            if (pathname === null) {
              socket.end('HTTP/1.1 400 Bad Request\r\nConnection: close\r\n\r\n');
              return;
            }
            if (!isDevServerUpgrade(req)) {
              // The app's origin ("localhost") gets no editor socket, even with a token.
              if (this.isolated() && !loopbackLiteral(req.headers.host)) { socket.destroy(); return; }
              this.wss?.handleUpgrade(req, socket, head, ws => this.wss?.emit('connection', ws, req));
              return;
            }
            if (!trustedRequest(req, this.servedPort(), this.config.remoteAccess)) {
              socket.end('HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n');
              return;
            }
            // Dev-server WebSocket traffic stays on the preview origin ("localhost"), never on the editor's address.
            if (this.isolated() && loopbackLiteral(req.headers.host)) {
              socket.end('HTTP/1.1 404 Not Found\r\nConnection: close\r\n\r\n');
              return;
            }
            const url = req.url || '/';
            const proxyPath = stripProxyPrefix(url, pathname);
            proxyUpgradeToDevServer(this.targetPort, proxyPath, req, socket, head, this.proxiedSockets);
          };
          this.server!.on('upgrade', handleStandaloneUpgrade);
        }

        this.wss.on('connection', (ws: WebSocket) => {
          ws.on('error', (err) => {
            console.error(formatGlideLog('error', `WS client error: ${formatErrorMessage(err)}`));
          });
          const timer = setTimeout(() => { if (!this.authenticated.has(ws)) ws.close(1008, 'Session handshake required.'); }, 5000);
          timer.unref();
          ws.on('close', () => clearTimeout(timer));


          ws.on('message', async (data: string) => {
            let message: ReturnType<typeof parseEnvelope> | undefined;
            try {
              message = parseEnvelope(JSON.parse(data));
              if (!this.authenticated.has(ws)) {
                const token = typeof message.token === 'string' ? Buffer.from(message.token) : Buffer.alloc(0);
                const expected = Buffer.from(this.sessionToken);
                if (message.type !== 'hello' || token.length !== expected.length || !timingSafeEqual(token, expected)) {
                  sendMessage(ws, { type: 'status', success: false, error: 'UNAUTHORIZED: Session handshake required.' });
                  ws.close(1008, 'Session handshake required.');
                  return;
                }
                // Only the page that got a ticket can show it. Without a known one, this is a new page.
                const shown = String(message.ticket), page = this.tickets.get(shown) ?? randomUUID(), ticket = randomUUID();
                // A page has one connection at a time. This one ends the one before, and every ticket but the one it showed.
                for (const editor of this.editors) if (this.authenticated.get(editor) === page) editor.terminate();
                for (const [other, owner] of this.tickets) if (owner === page && other !== shown) this.tickets.delete(other);
                this.putBounded(this.tickets, ticket, page, 1000);
                this.authenticated.set(ws, page);
                this.editors.add(ws);
                ws.on('close', () => this.editors.delete(ws));
                clearTimeout(timer);
                // The editor writes inline styles by default when the project cannot render a Tailwind class.
                const theme = loadTailwindTheme(this.projectPaths.root);
                sendMessage(ws, {
                  type: 'authenticated',
                  success: true,
                  ticket,
                  tailwind: theme.version !== null,
                  breakpoints: theme.version !== null ? [...theme.breakpoints] : [],
                  theme: themePanel(theme),
                });
                // The answer to a ping comes after the page got its new ticket. Until then it can only show the old one again.
                ws.once('pong', () => this.tickets.delete(shown));
                ws.ping();
                return;
              }

              await dispatchGlideWsMessage(ws, parseRequest(message), this.wsProtocolContext());
            } catch (err: any) {
              console.error(formatGlideLog('error', `WebSocket handler error: ${formatErrorMessage(err)}`));
              const transactionId = message?.batchId ?? message?.transactionId;
              const requestId = message?.requestId;
              sendMessage(ws, {
                type: 'status',
                action: message?.type,
                success: false,
                // The editor's queue waits for a reply that names its transaction, and staged edits also need the action.
                ...(typeof transactionId === 'string' ? { transactionId } : {}),
                ...(typeof requestId === 'number' || typeof requestId === 'string' ? { requestId } : {}),
                // Only a parse failure is malformed JSON; other failures keep their own reason.
                error: err instanceof SyntaxError ? `Malformed JSON: ${err.message}` : String(err?.message ?? err),
              });
            }
          });
        });

        let settled = false;
        const cleanupFailedStart = async (err: unknown) => {
          if (settled) return;
          settled = true;
          this.requestHandler = null;
          if (this.watcher) {
            const w = this.watcher;
            this.watcher = null;
            try { await w.close(); } catch {}
          }
          if (this.wss) {
            const wss = this.wss;
            this.wss = null;
            await new Promise<void>(done => wss.close(() => done()));
          }
          this.server = null;
          reject(err);
        };

        this.wss.on('error', (err) => {
          void cleanupFailedStart(err);
        });

        if (this.hosted) {
          settled = true;
          resolve();
          return;
        }
        this.server!.on('error', (err) => {
          console.error(formatGlideLog('error', `HTTP server error: ${formatErrorMessage(err)}`));
          // A listen failure such as EADDRINUSE; close watcher and WS server before rejecting.
          void cleanupFailedStart(err);
        });

        this.server!.listen(this.port, this.config.remoteAccess?.bindAddress ?? '127.0.0.1', () => {
          const finish = () => {
            if (settled) return;
            settled = true;
            this.writeMcpRunFile();
            resolve();
          };
          // "localhost" resolves to ::1 before 127.0.0.1 on Windows and dual-stack hosts.
          // Also listening on ::1 avoids ~300ms IPv6 fallback stalls on every preview HTTP and HMR socket.
          if (!this.isolated()) {
            finish();
            return;
          }
          const ipv6 = createServer((req, res) => this.requestHandler!(req, res));
          if (handleStandaloneUpgrade) ipv6.on('upgrade', handleStandaloneUpgrade);
          const onBindError = () => { finish(); };
          ipv6.once('error', onBindError);
          ipv6.listen({ port: this.servedPort(), host: '::1', ipv6Only: true }, () => {
            ipv6.off('error', onBindError);
            ipv6.on('error', (err) => { console.error(formatGlideLog('error', `HTTP IPv6 server error: ${formatErrorMessage(err)}`)); });
            this.ipv6Server = ipv6;
            finish();
          });
        });
      } catch (err) {
        this.requestHandler = null;
        if (this.watcher) { const w = this.watcher; this.watcher = null; void w.close().catch(() => {}); }
        if (this.wss) { const wss = this.wss; this.wss = null; try { wss.close(); } catch {} }
        this.server = null;
        reject(err);
      }
    });
  }

  public async stop(): Promise<void> {
    this.requestHandler = null;
    try { fs.rmSync(this.mcpRunFile(), { force: true }); } catch {}
    // An attached dev server belongs to its owner; only stop listening for Glide's events on it.
    if (this.hosted?.onUpgrade) this.hosted.httpServer.off('upgrade', this.hosted.onUpgrade);
    if (this.hosted?.onListening) this.hosted.httpServer.off('listening', this.hosted.onListening);
    this.hosted = null;
    if (this.stopRegistry) {
      try { await this.stopRegistry(); } catch (err) { console.error(formatGlideLog('error', `Error closing registry watcher: ${formatErrorMessage(err)}`)); }
      this.stopRegistry = null;
    }
    if (this.watcher) {
      try {
        await this.watcher.close();
      } catch (err) {
        console.error(formatGlideLog('error', `Error closing watcher: ${formatErrorMessage(err)}`));
      }
      this.watcher = null;
    }
    // Proxied dev server sockets would keep the HTTP server from closing.
    for (const socket of this.proxiedSockets) socket.destroy();
    this.proxiedSockets.clear();
    return new Promise((resolve, reject) => {
      if (this.wss) {
        if (this.wss.clients) {
          for (const client of this.wss.clients) {
            try {
              client.terminate();
            } catch {}
          }
        }
        this.wss.close((err) => {
          if (err) {
            reject(err);
            return;
          }
          this.wss = null;
          this.closeHttpServer(resolve, reject);
        });
      } else {
        this.closeHttpServer(resolve, reject);
      }
    });
  }

  private closeHttpServer(resolve: () => void, reject: (err: Error) => void) {
    const servers = [this.server, this.ipv6Server].filter((s): s is Server => !!s);
    this.server = null;
    this.ipv6Server = null;
    if (!servers.length) {
      resolve();
      return;
    }
    Promise.all(servers.map(s => new Promise<void>((res, rej) => {
      s.close(err => err ? rej(err) : res());
      s.closeAllConnections?.();
    }))).then(() => resolve(), reject);
  }


  /** Collaborators exposed by `GlideServer` to the extracted WebSocket protocol router. */
  private wsProtocolContext(): GlideWsContext {
    return {
      hosted: !!this.hosted,
      projectPaths: this.projectPaths,
      history: this.history,
      mutations: this.mutations,
      ownerReadonly: this.ownerReadonly,
      ownerProof: this.ownerProof,
      agentQueries: this.agentQueries,
      fileGenerations: this.fileGenerations,
      getConfig: () => this.config,
      setConfig: next => { this.config = next; },
      getTargetPort: () => this.targetPort,
      setTargetPort: port => { this.targetPort = port; },
      getServedPort: () => this.servedPort(),
      isPublishInFlight: () => this.publishInFlight,
      setPublishInFlight: value => { this.publishInFlight = value; },
      normalizePathKey,
      findProjectEntryFile: () => findProjectEntryFile(this.projectPaths.root),
      loadOwnerModule: url => this.loadOwnerModule(url),
      ownerKey: (file, line, column) => this.ownerKey(file, line, column),
      assessOwner: (resolved, tagName) => this.assessOwner(resolved, tagName),
      putBounded: (map, key, value, limit) => this.putBounded(map, key, value, limit),
      inspectAnimationAt: (file, line, column) => this.inspectAnimationAt(file, line, column),
      handleSourceMutation: (ws, message, beforeSave) => this.handleSourceMutation(ws, message, beforeSave),
      broadcast: (msg, except) => this.broadcast(msg, except),
      pageOf: ws => this.authenticated.get(ws),
      isNews: result => this.isNews(result),
    };
  }

  /** A module named by an owner-stack frame. Loopback HTTP, or a file inside this project's `.next`. */
  private loadOwnerModule(url: string): Promise<string | null> {
    const allowedPorts = new Set<string>();
    if (this.targetPort > 0) allowedPorts.add(String(this.targetPort));
    const served = this.servedPort();
    if (served > 0) allowedPorts.add(String(served));
    return loadOwnerModuleFromServer(this.projectPaths.root, this.webpackModules, allowedPorts, url);
  }

  private putBounded<V>(map: Map<string, V>, key: string, value: V, limit: number): void {
    putBoundedEntry(map, key, value, limit);
  }

  private ownerKey(file: string, line: number, column: number): string | null {
    return ownerKeyFor(this.projectPaths, file, line, column);
  }

  /** The position is the selected tag, and the map's copy of the file still matches disk. */
  private assessOwner(resolved: ResolvedSource, tagName: unknown): { digest: string; hash: string } | string | null {
    let digest: string | undefined;
    try {
      // Seeing an outside save only after this would drop the verdict given here.
      const file = this.projectPaths.resolve(resolved.file);
      digest = this.mutations.revisions.observe(file, fs.readFileSync(file, 'utf8'));
    } catch { /* The assessment names what is wrong with the file. */ }
    const assessed = assessOwnerSource(this.projectPaths, resolved, tagName);
    return assessed && typeof assessed === 'object' && digest && sameContent(digest, assessed.digest) ? { ...assessed, digest } : assessed;
  }

  private ownerProofFor(file: unknown, line: unknown, column: unknown, expectedDigest?: string): { digest: string; hash: string } | null {
    if (typeof file !== 'string' || typeof line !== 'number' || typeof column !== 'number') return null;
    return ownerProofFor(this.ownerProof, this.ownerKey(file, line, column), expectedDigest);
  }

  private ownerEditError(file: unknown, line: unknown, column: unknown, expectedDigest?: string): string | null {
    return checkOwnerEditError(this.projectPaths, this.ownerReadonly, this.ownerProof, file, line, column, expectedDigest);
  }

  /** Inspect an element's authored animation from disk (source file + project CSS/Tailwind config). */
  private inspectAnimationAt(file: string, line: number, column: number): InspectedAnimation {
    const code = fs.readFileSync(file, 'utf8');
    const info = openDocument(file, code).inspectAnimation(line, column);
    if (info.jsAnimation) {
      return {
        animation: null,
        sourceFormat: null,
        className: info.className,
        keyframeName: null,
        jsAnimation: info.jsAnimation,
        customAnimation: null,
      };
    }
    const extracted = extractAnimationClasses(info.className || '');
    const root = this.projectPaths.root;
    if (extracted.tailwindToken) {
      const sheets = projectStylesheets(root);
      for (let i = sheets.length - 1; i >= 0; i--) {
        try {
          const parsed = readV4Animation(fs.readFileSync(sheets[i], 'utf8'), extracted.tailwindToken, extracted.hasViewTimeline);
          if (parsed) {
            return {
              animation: parsed,
              sourceFormat: 'tailwind-v4',
              className: info.className,
              keyframeName: animationTokens(parsed).keyframeName,
              jsAnimation: null,
              customAnimation: extracted.customClass,
            };
          }
        } catch { /* skip unreadable sheet */ }
      }
      const cfg = themeConfigFile(root);
      if (cfg) {
        try {
          const parsed = readV3Animation(fs.readFileSync(cfg, 'utf8'), extracted.tailwindToken, extracted.hasViewTimeline);
          if (parsed) {
            return {
              animation: parsed,
              sourceFormat: 'tailwind-v3',
              className: info.className,
              keyframeName: animationTokens(parsed).keyframeName,
              jsAnimation: null,
              customAnimation: extracted.customClass,
            };
          }
        } catch { /* skip unreadable config */ }
      }
    }
    if (extracted.cssClass) {
      const sheets = projectStylesheets(root);
      for (let i = sheets.length - 1; i >= 0; i--) {
        try {
          const parsed = readPlainCssAnimation(fs.readFileSync(sheets[i], 'utf8'), extracted.cssClass);
          if (parsed) {
            return {
              animation: parsed,
              sourceFormat: 'css',
              className: info.className,
              keyframeName: animationTokens(parsed).keyframeName,
              jsAnimation: null,
              customAnimation: extracted.customClass,
            };
          }
        } catch { /* skip unreadable sheet */ }
      }
    }
    return {
      animation: null,
      sourceFormat: null,
      className: info.className,
      keyframeName: null,
      jsAnimation: null,
      customAnimation: extracted.customClass,
    };
  }

  /** True once for each save. A transaction that is sent again gets the same result again, but the other tabs have heard of it. */
  private isNews(result: MutationResult): boolean {
    if (this.announced.has(result)) return false;
    this.announced.add(result);
    return true;
  }

  private async handleSourceMutation(ws: WebSocket, message: MutationMessage, beforeSave?: () => void): Promise<void> {
    const transactionId = (message.type === 'batch-edit' && message.batchId) || message.transactionId || '';
    let edits: AnyEdit[];
    if (message.type === 'batch-edit') {
      if (!message.edits.length) {
        sendMessage(ws, { type: 'status', action: message.type, transactionId, success: false, error: 'Empty or invalid batch-edit payload' });
        return;
      }
      edits = message.edits;
    } else if (message.type === 'edit') {
      edits = [message];
    } else {
      const target = message.type === 'insert' ? message.parentId
        : message.type === 'group' ? message.selectedIds?.[0]
        : message.sourceId || message.targetId || message.groupId;
      const parsed = parseSourceRef(target, { allowHash: true, allowLocal: true, minCoord: 0 });
      edits = [{ ...message, line: parsed ? parsed.line : 0, column: parsed ? parsed.column + (parsed.local ? 1 : 0) : 0,
        hash: parsed?.hash, change: { ...message, source: target, parentId: message.newParentId || message.parentId, sources: message.selectedIds } }];
    }
    const operations = edits.map((edit, index): MutationOperation => {
      const { file, line, column, hash, sideEffectDigests, ifUnchanged, change } = edit;
      const changeScope: MutationScope = isThemeChange(change) ? {} : change;
      const scope: MutationScope = {
        breakpoint: edit.breakpoint ?? changeScope.breakpoint,
        pseudoState: edit.pseudoState ?? changeScope.pseudoState,
        authoringRepresentation: edit.authoringRepresentation ?? changeScope.authoringRepresentation,
      };
      return { operationId: edit.operationId || `${transactionId}:${index}`, filePath: file, expectedDigest: edit.expectedDigest ?? '',
        line, column, hash, sideEffectDigests, ifUnchanged, ...scope, change: { ...change, ...scope } };
    });
    for (const op of operations) {
      const reason = this.ownerEditError(op.filePath, op.line, op.column, op.expectedDigest);
      if (reason) {
        sendMessage(ws, { type: 'status', action: message.type, transactionId, success: false, error: reason });
        return;
      }
      const proof = this.ownerProofFor(op.filePath, op.line, op.column, op.expectedDigest);
      if (proof) { op.expectedDigest = proof.digest; op.hash = proof.hash; }
    }
    const startedAt = Date.now();
    const result = await this.mutations.execute(transactionId, operations, 'you', this.authenticated.get(ws), beforeSave);
    const saved = result.success && this.isNews(result);
    // The update goes before the reply, as for an undo: the editor may act on the list as soon as it has the reply.
    // Nothing is awaited until all of it is sent: another save could land meanwhile, and this reply would name its step.
    // Every tab also hears of the saves in the order they were made that way.
    if (result.success) void afterCommit('update', () => this.broadcast({ type: 'HISTORY_UPDATE', ...this.history.getState() }));
    sendMessage(ws, { type: 'status', action: message.type, ...result,
      ...(result.success ? { count: result.operationResults.length, history: this.history.getPosition() } : { count: 0 }) });
    if (saved) void afterCommit('update', () => this.broadcast({ ...result, type: 'source-saved', actor: 'you' }, ws));
    if (result.success) void afterCommit('theme', () => {
      const themeFile = result.changedFiles.some(file => file.path.endsWith('.css') || /tailwind\.config\./i.test(file.path));
      if (themeFile) this.broadcast({ type: 'theme', ...themePanel(loadTailwindTheme(this.projectPaths.root)) });
    });
    if (saved) {
      const applied = this.mutations.applied(transactionId);
      if (result.changedFiles.length > 0) {
        await afterCommit('log', () => {
          const { target, detail } = summarizeMutationForLog(applied, result.changedFiles, this.projectPaths.root);
          console.log(formatGlideLog('edit', target, { detail, durationMs: Date.now() - startedAt }));
        });
      }
      for (const op of applied) for (const callback of this.editCallbacks) {
        await afterCommit('observer', () => callback(op.filePath, op.line, op.column, op.change as EditChange, op.hash));
      }
    }
  }

  /** Observe persisted edits. Callbacks must not perform source writes. */
  public onEdit(callback: EditCallback): void {
    this.editCallbacks.push(callback);
  }
}
