import { Plugin } from 'vite';
import * as babel from '@babel/core';
import * as path from 'path';
import { isSkippedJSXOpeningElement } from '@srivarsank/babel-plugin';
import { loadConfigFromDisk, detectProjectMeta, detectStackInfo, DEFAULT_CONFIG, buildBridgeScript, buildBridgeScriptTag, extractCspNonce, findAstroFrontmatterEnd, parseTSX, relaxCspHeaderValue, stampHTMLTemplate as stampTemplate, formatDisplayHost, formatErrorMessage, formatViteGlideLine, formatGlideLog, formatCliStatus, isGlideDebug, openUrlInBrowser, type GlideConfig, type ProjectMeta } from '@srivarsank/core';
import { GlideServer, readInstalledGlideVersion } from '@srivarsank/server';

export { buildBridgeScript };

const wrappedServers = new WeakSet<object>();
const serverEditorErrors = new WeakMap<object, string>();

function hostedEndpoint(
  httpServer: { address: () => string | { address: string; port: number } | null },
  server: { config: { server: { port?: number; https?: unknown } } },
): { address: string | { address: string; port: number } | null; port: number; scheme: 'http' | 'https' } {
  const address = httpServer.address();
  const port = address && typeof address === 'object' ? address.port : (Number(server.config.server.port) || 5173);
  const scheme = server.config.server.https ? 'https' : 'http';
  return { address, port, scheme };
}

function resolveHostedEditorUrl(
  server: { resolvedUrls?: { local?: string[]; network?: string[] } | null; config: { server: { port?: number; https?: unknown; host?: string | boolean } } },
  httpServer: { address: () => string | { address: string; port: number } | null },
  glideConfig: GlideConfig,
): string {
  const tryBase = (candidate: string | undefined): string | null => {
    if (!candidate) return null;
    try {
      const parsed = new URL('/__glide/', candidate);
      if (parsed.protocol === 'http:' || parsed.protocol === 'https:') return parsed.href;
    } catch { /* ignore invalid URL */ }
    return null;
  };
  const fromLocal = tryBase(server.resolvedUrls?.local?.[0]);
  if (fromLocal) return fromLocal;
  if (glideConfig.remoteAccess) {
    const fromNetwork = tryBase(server.resolvedUrls?.network?.[0]);
    if (fromNetwork) return fromNetwork;
  }
  const { address, port, scheme } = hostedEndpoint(httpServer, server);
  const rawHost = address && typeof address === 'object' && address.address
    ? address.address
    : (typeof server.config.server.host === 'string' ? server.config.server.host : undefined);
  return `${scheme}://${formatDisplayHost(rawHost)}:${port}/__glide/`;
}

function resolveHostedLoopbackUrl(
  httpServer: { address: () => string | { address: string; port: number } | null },
  server: { config: { server: { port?: number; https?: unknown } } },
  glideConfig: GlideConfig,
): string {
  const { address, port, scheme } = hostedEndpoint(httpServer, server);
  const host = glideConfig.remoteAccess ? 'localhost' : address && typeof address === 'object' && address.address === '::1' ? '[::1]' : '127.0.0.1';
  return `${scheme}://${host}:${port}/__glide/`;
}

const traverse = (babel as any).default?.traverse ?? babel.traverse;
const VLQ_CHARS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';

function encodeVlq(value: number): string {
  let vlq = value < 0 ? ((-value) << 1) + 1 : value << 1;
  let out = '';
  do {
    let digit = vlq & 31;
    vlq >>>= 5;
    if (vlq > 0) digit |= 32;
    out += VLQ_CHARS[digit];
  } while (vlq > 0);
  return out;
}

function spliceWithSourceMap(
  code: string,
  insertions: { pos: number; text: string }[],
  sourceName: string,
): { code: string; map: { version: 3; sources: string[]; names: string[]; mappings: string; sourcesContent: string[] } } {
  const sorted = [...insertions].sort((a, b) => a.pos - b.pos);
  let out = '';
  let last = 0;
  for (const ins of sorted) {
    out += code.slice(last, ins.pos) + ins.text;
    last = ins.pos;
  }
  out += code.slice(last);

  const mappingsLines: string[] = [];
  let insIdx = 0;
  let lineStart = 0;
  let origLine = 0;
  let prevOrigLine = 0;
  let prevOrigCol = 0;

  while (lineStart <= code.length) {
    const nl = code.indexOf('\n', lineStart);
    const lineEnd = nl < 0 ? code.length : nl;
    const segments: string[] = [];
    let prevGenCol = 0;
    let lineDelta = 0;

    segments.push(
      encodeVlq(0 - prevGenCol)
      + encodeVlq(0)
      + encodeVlq(origLine - prevOrigLine)
      + encodeVlq(0 - prevOrigCol),
    );
    prevOrigLine = origLine;
    prevOrigCol = 0;

    while (insIdx < sorted.length && sorted[insIdx].pos <= lineEnd) {
      const ins = sorted[insIdx++];
      const origCol = ins.pos - lineStart;
      const genColAfter = origCol + lineDelta + ins.text.length;
      segments.push(
        encodeVlq(genColAfter - prevGenCol)
        + encodeVlq(0)
        + encodeVlq(origLine - prevOrigLine)
        + encodeVlq(origCol - prevOrigCol),
      );
      prevGenCol = genColAfter;
      prevOrigLine = origLine;
      prevOrigCol = origCol;
      lineDelta += ins.text.length;
    }

    mappingsLines.push(segments.join(','));
    if (nl < 0) break;
    lineStart = nl + 1;
    origLine++;
  }

  return {
    code: out,
    map: {
      version: 3,
      sources: [sourceName],
      names: [],
      mappings: mappingsLines.join(';'),
      sourcesContent: [code],
    },
  };
}

function normalizePath(filePath: string, rootDir: string): string {
  const relativePath = path.relative(rootDir, filePath);
  return relativePath.replace(/\\/g, '/');
}

function findOpeningTagOutsideComments(html: string, pattern: RegExp): { end: number } | null {
  let idx = 0;
  while (idx < html.length) {
    const lt = html.indexOf('<', idx);
    if (lt < 0) break;
    if (html.startsWith('<!--', lt)) {
      const commentEnd = html.indexOf('-->', lt + 4);
      idx = commentEnd < 0 ? html.length : commentEnd + 3;
      continue;
    }
    const slice = html.slice(lt);
    const match = pattern.exec(slice);
    if (match) {
      return { end: lt + match[0].length };
    }
    const rawTag = /^<(script|style|textarea|title)(?=[\s/>])/i.exec(slice);
    if (rawTag) {
      const gt = html.indexOf('>', lt + rawTag[0].length);
      if (gt < 0) break;
      const closeRe = new RegExp(`</${rawTag[1]}\\s*>`, 'ig');
      closeRe.lastIndex = gt + 1;
      const closeMatch = closeRe.exec(html);
      idx = closeMatch ? closeMatch.index + closeMatch[0].length : html.length;
      continue;
    }
    idx = lt + 1;
  }
  return null;
}

function injectIntoHead(html: string, tag: string): string {
  const head = findOpeningTagOutsideComments(html, /^<head(?:\s[^>]*)?>/i);
  if (head) return html.slice(0, head.end) + tag + html.slice(head.end);
  const body = findOpeningTagOutsideComments(html, /^<body(?:\s[^>]*)?>/i);
  if (body) return html.slice(0, body.end) + tag + html.slice(body.end);
  return tag + html;
}

/**
 * `editor: false` skips serving the editor at /__glide/, for projects that run
 * the glide command instead.
 */
export function glideSourceStamping(options: { editor?: boolean } = {}): Plugin {
  let isDev = false;
  let configReady: Promise<void> = Promise.resolve();
  let configPending = false;
  let rootDir = process.cwd();
  let baseUrl = '/';
  let stampPages = false;
  /** Stops the attached editor once; set while one is running. */
  let stopEditor: (() => Promise<void>) | null = null;
  let projectMeta: ProjectMeta = { framework: 'unknown', metaFramework: 'none', srcDir: '' };
  let glideConfig: GlideConfig = DEFAULT_CONFIG;
  let bridgeScript: string = buildBridgeScript(
    DEFAULT_CONFIG.sourceAttribute,
    DEFAULT_CONFIG.hoverAttribute,
    DEFAULT_CONFIG.selectedAttribute,
    DEFAULT_CONFIG.snapThresholdPx,
    DEFAULT_CONFIG.maxGapDetection,
    DEFAULT_CONFIG.maxDistanceIndicator
  );
  const bridgeUrl = () => (baseUrl.endsWith('/') ? baseUrl : `${baseUrl}/`) + '__glide_bridge.js';

  const stampHTMLTemplate = (code: string, filepath: string) => stampTemplate(code, filepath, glideConfig.sourceAttribute);

  /**
   * Stamp the authored elements of a page, but not <html>, <head> or <body>. Scripts add
   * elements to those at runtime; with a stamp there, each such element would look like
   * an authored one and the editor could not tell the user that it has no source.
   */
  function stampPage(html: string, filepath: string): string {
    const stamped = stampHTMLTemplate(html, filepath);
    const end = (pattern: RegExp) => { const match = pattern.exec(stamped); return match ? match.index + match[0].length : 0; };
    const scaffold = end(/<body\b[^>]*>/i) || end(/<\/head\s*>/i) || end(/<html\b[^>]*>/i);
    const stamp = new RegExp(` ${glideConfig.sourceAttribute.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}="[^"]*"`, 'g');
    return stamped.slice(0, scaffold).replace(stamp, '') + stamped.slice(scaffold);
  }

  return {
    name: 'vite-plugin-glide-source-stamping',
    enforce: 'pre',

    // Remove X-Frame-Options so Glide can embed the app in an iframe.
    // Different ports = different origins; browsers refuse the iframe if this header is set.
    config() {
      return {
        server: {
          headers: {
            'X-Frame-Options': '',          // empty = header not sent
            'Content-Security-Policy': '',  // Glide doesn't need CSP on dev server
          },
          // Vite's default CORS policy already admits localhost origins such as the editor on port 7777.
          // `cors: true` would let any website read the project's source from the dev server.
        },
      };
    },

    configResolved(config) {
      isDev = config.command === 'serve';
      rootDir = config.root || process.cwd();
      baseUrl = typeof config.base === 'string' && config.base.startsWith('/') ? config.base : '/';
      // In a project with no UI framework the HTML pages are the source, so their elements get stamps.
      // With a framework, index.html is only a mount point and stays unmapped.
      try {
        projectMeta = detectProjectMeta(rootDir);
        stampPages = projectMeta.framework === 'unknown';
      } catch {
        projectMeta = { framework: 'unknown', metaFramework: 'none', srcDir: rootDir };
        stampPages = false;
      }
      // Return the promise so Vite awaits glide.config before running configureServer/transform hooks.
      configPending = true;
      try {
        configReady = loadConfigFromDisk(rootDir).then(cfg => {
          glideConfig = cfg;
          bridgeScript = buildBridgeScript(
            cfg.sourceAttribute,
            cfg.hoverAttribute,
            cfg.selectedAttribute,
            cfg.snapThresholdPx,
            cfg.maxGapDetection,
            cfg.maxDistanceIndicator
          );
        }).catch((err: unknown) => {
          console.warn(formatGlideLog('warn', `Failed to load glide.config; using defaults: ${formatErrorMessage(err)}`));
        }).finally(() => {
          configPending = false;
        });
      } catch {
        configPending = false;
        configReady = Promise.resolve();
      }
      return configReady;
    },

    configureServer(server) {
      // The MCP run file holds the agent token. Vite serves files under the root (also as /@fs/...),
      // and its deny list is fixed before plugins see the resolved config, so refuse the path here.
      server.middlewares.use((req, res, next) => {
        let pathname = (req.url || '').split('?')[0];
        try { pathname = decodeURIComponent(pathname); } catch { /* keep the raw path */ }
        if (/\/node_modules\/\.cache\/glide(\/|$)/i.test(path.posix.normalize(pathname.replace(/\\/g, '/')))) {
          res.statusCode = 403;
          res.end('Glide keeps this file private.');
          return;
        }
        next();
      });
      // ── EDITOR AT /__glide/ ──────────────────────────────────────────────
      // Glide's server attaches to this dev server: the editor, its assets and
      // its socket share the app's origin, so the preview needs no proxy and
      // Vite's HMR socket works as it does without Glide.
      if (options.editor !== false && server.httpServer) {
        const httpServer = server.httpServer as import('http').Server;
        let handle: ((req: any, res: any, next: () => void) => void) | null = null;
        let editorError: string | null = null;
        let printedUrls = false;
        let fallbackTimer: ReturnType<typeof setTimeout> | null = null;
        const clearFallbackTimer = () => {
          if (fallbackTimer) {
            clearTimeout(fallbackTimer);
            fallbackTimer = null;
          }
        };
        const printGlideStartupUrl = (targetServer: typeof server, targetHttpServer: import('http').Server) => {
          const currentError = serverEditorErrors.get(targetServer) ?? editorError;
          if (currentError) {
            targetServer.config.logger.error(formatCliStatus('error', `Glide editor unavailable: ${currentError}`));
            return;
          }
          const url = resolveHostedEditorUrl(targetServer, targetHttpServer, glideConfig);
          targetServer.config.logger.info(formatViteGlideLine({
            url,
            stack: detectStackInfo(rootDir, {
              version: readInstalledGlideVersion(),
              mcpReady: true,
              projectMeta,
            }),
          }));
          if (isGlideDebug()) {
            targetServer.config.logger.info(formatGlideLog('debug', `loopback origin ${resolveHostedLoopbackUrl(targetHttpServer, targetServer, glideConfig)}`));
          }
        };
        const glide = configReady.then(() => {
          const port = Number(server.config.server.port) || 5173;
          return new GlideServer(port, port, glideConfig, rootDir);
        });
        const attached = glide
          .then(instance => instance.attach(httpServer).then(middleware => { handle = middleware; return instance; }))
          .catch(error => {
            editorError = formatErrorMessage(error);
            serverEditorErrors.set(server, editorError);
            server.config.logger.error(formatGlideLog('error', `Editor failed to start: ${editorError}`, { includeTimestamp: false }));
            return null;
          });
        server.middlewares.use((req, res, next) => handle ? handle(req, res, next) : next());
        // Vite's server.close() does not always emit 'close' on the HTTP server (for example
        // when it never listened), so closeBundle below stops the editor as well.
        let stopped: Promise<void> | null = null;
        stopEditor = () => {
          clearFallbackTimer();
          return stopped ??= attached
            .then(instance => instance ? instance.stop() : glide.then(i => i.stop()))
            .catch(() => {});
        };
        httpServer.once('close', () => { stopEditor?.(); });
        if (!wrappedServers.has(server)) {
          wrappedServers.add(server);
          if (typeof server.printUrls === 'function') {
            const originalPrintUrls = server.printUrls.bind(server);
            server.printUrls = () => {
              printedUrls = true;
              clearFallbackTimer();
              originalPrintUrls();
              printGlideStartupUrl(server, httpServer);
            };
          }
          // Framework hosts such as Astro call server.listen() without invoking server.printUrls().
          // Fall back shortly after listening so those hosts still print the Glide URL once.
          httpServer.once('listening', () => {
            if (printedUrls || stopped) return;
            fallbackTimer = setTimeout(() => {
              fallbackTimer = null;
              if (printedUrls || stopped || !httpServer.listening) return;
              printedUrls = true;
              printGlideStartupUrl(server, httpServer);
            }, 250);
            fallbackTimer.unref?.();
          });
          if (typeof server.bindCLIShortcuts === 'function') {
            const originalBind = server.bindCLIShortcuts.bind(server);
            let externalGlideShortcutSeen = false;
            const glideShortcut = {
              key: 'g',
              description: 'open Glide editor',
              action: (activeServer?: typeof server) => {
                const targetServer = activeServer ?? server;
                const targetHttpServer = (targetServer.httpServer as import('http').Server | null) ?? httpServer;
                const logger = targetServer.config?.logger ?? server.config?.logger;
                const currentError = serverEditorErrors.get(targetServer);
                if (currentError) {
                  logger?.error?.(formatCliStatus('error', `Glide editor unavailable: ${currentError}`));
                  return;
                }
                const targetUrl = resolveHostedEditorUrl(targetServer, targetHttpServer, glideConfig);
                if (!openUrlInBrowser(targetUrl)) {
                  logger?.warn?.(formatGlideLog('warn', `Could not open browser for ${targetUrl}`));
                }
              },
            };
            server.bindCLIShortcuts = (opts) => {
              const existing = opts?.customShortcuts ?? [];
              const stateShortcuts = ((server as any)._shortcutsState?.options?.customShortcuts ?? []) as Array<{ key?: string }>;
              if (existing.some(shortcut => shortcut.key === 'g' && shortcut !== glideShortcut)) {
                externalGlideShortcutSeen = true;
              }
              const hasExternalGlideKey = externalGlideShortcutSeen
                || stateShortcuts.some(shortcut => shortcut.key === 'g' && shortcut !== glideShortcut);
              const customShortcuts = hasExternalGlideKey ? existing : [glideShortcut, ...existing];
              originalBind({ ...opts, customShortcuts });
            };
          }
        }
      }

      // Serve the runtime bridge as a first-party external script so pages with
      // script-src 'self' or nonce CSP policies load it without 'unsafe-inline'.
      server.middlewares.use((req, res, next) => {
        const pathname = ((req.url || '').split('?')[0]) || '/';
        if (pathname !== bridgeUrl() && pathname !== '/__glide_bridge.js') {
          next();
          return;
        }
        if (req.method !== 'GET' && req.method !== 'HEAD') {
          res.statusCode = 405;
          res.setHeader('Allow', 'GET, HEAD');
          res.end('Method not allowed.');
          return;
        }
        const sendBridge = () => {
          res.statusCode = 200;
          res.setHeader('Content-Type', 'application/javascript; charset=utf-8');
          res.setHeader('Cache-Control', 'no-store');
          res.setHeader('X-Content-Type-Options', 'nosniff');
          res.end(req.method === 'HEAD' ? undefined : bridgeScript);
        };
        if (!configPending) {
          sendBridge();
          return;
        }
        configReady.then(sendBridge, () => {
          res.statusCode = 500;
          res.end('Glide bridge unavailable.');
        });
      });

      // ── IFRAME EMBEDDING FIX ─────────────────────────────────────────────
      // Glide embeds the user's app in an iframe from a different origin
      // (localhost:7777 vs localhost:5173). Browsers block this by default
      // when the embedded page sends X-Frame-Options: SAMEORIGIN or a
      // Content-Security-Policy with a restrictive frame-ancestors directive.
      // Strip framing restrictions and ensure external bridge scripts are permitted.
      server.middlewares.use((_req, res, next) => {
        const originalSetHeader = res.setHeader.bind(res);
        const originalWriteHead = res.writeHead.bind(res);

        // Intercept setHeader to relax framing & script-src restrictions cleanly
        res.setHeader = function(name: string, value: any) {
          const lower = name.toLowerCase();
          if (lower === 'x-frame-options') return res; // drop
          if (lower === 'content-security-policy' || lower === 'content-security-policy-report-only') {
            const relaxed = relaxCspHeaderValue(value);
            if (relaxed === null) {
              res.removeHeader(name);
              return res;
            }
            value = relaxed;
          }
          return originalSetHeader(name, value);
        } as typeof res.setHeader;

        // Also intercept writeHead (some middleware sets headers there)
        res.writeHead = function(statusCode: number, ...args: any[]) {
          if (args.length > 0 && typeof args[args.length - 1] === 'object' && args[args.length - 1] !== null) {
            const headers = args[args.length - 1] as Record<string, any>;
            for (const key of Object.keys(headers)) {
              const lower = key.toLowerCase();
              if (lower === 'x-frame-options') {
                delete headers[key];
              } else if (lower === 'content-security-policy' || lower === 'content-security-policy-report-only') {
                const relaxed = relaxCspHeaderValue(headers[key]);
                if (relaxed === null) delete headers[key];
                else headers[key] = relaxed;
              }
            }
          }
          return originalWriteHead(statusCode, ...args);
        } as typeof res.writeHead;

        next();
      });

    },


    /** Vite runs this when the dev server closes; stop the editor's watchers with it. */
    async closeBundle() {
      const stop = stopEditor;
      stopEditor = null;
      await stop?.();
    },

    transformIndexHtml: {
      // 'pre' gives the page as it is on disk, so stamped positions match the source file.
      order: 'pre',
      handler(html: string, ctx?: { filename?: string }) {
        if (!isDev) return html;
        // Stamp before the bridge goes in: the bridge script would move every later line.
        const page = stampPages && ctx?.filename ? stampPage(html, normalizePath(ctx.filename, rootDir)) : html;
        const nonce = extractCspNonce(page);
        const tag = buildBridgeScriptTag({ src: bridgeUrl(), nonce });
        return injectIntoHead(page, tag);
      },
    },

    transform: {
      // 'pre' runs this before other plugins compile the file. Astro's own plugin comes first in
      // the plugin list; without this, the stamper saw compiled JavaScript and wrote wrong positions.
      order: 'pre',
      handler(code: string, id: string) {
        // Only stamp in development mode (command === 'serve')
        if (!isDev) return null;

        const cleanId = id.split('?')[0];
        // Skip framework virtual script/style modules (extracted TypeScript/CSS,
        // not HTML templates) and Vite asset-modifier queries (?raw, ?url, etc.).
        const queryIndex = id.indexOf('?');
        if (queryIndex !== -1) {
          const params = new URLSearchParams(id.slice(queryIndex + 1));
          const subModuleType = params.get('type');
          if (
            ((params.has('vue') || params.has('svelte') || params.has('astro')) &&
              (subModuleType === 'script' || subModuleType === 'style')) ||
            params.has('raw') ||
            params.has('url') ||
            params.has('inline') ||
            params.has('worker') ||
            params.has('sharedworker')
          ) {
            return null;
          }
        }
        if (cleanId.includes('node_modules')) {
          return null;
        }

        const isJSX = /\.[jt]sx$/.test(cleanId);
        const isHTML = /\.html$/.test(cleanId);
        const isVue = /\.vue$/.test(cleanId);
        const isSvelte = /\.svelte$/.test(cleanId);
        const isAstro = /\.astro$/.test(cleanId);

        if (!isJSX && !isHTML && !isVue && !isSvelte && !isAstro) {
          return null;
        }

        if (isJSX) {
          let ast: any;
          try {
            ast = parseTSX(code);
          } catch {
            return null;
          }

          const rel = normalizePath(cleanId, rootDir);
          const stampPath = rel && !rel.startsWith('..') && !path.isAbsolute(rel)
            ? rel
            : cleanId.replace(/\\/g, '/');
          const sourceAttr = glideConfig.sourceAttribute;
          const insertions: { pos: number; text: string }[] = [];

          traverse(ast, {
            JSXOpeningElement(p: any) {
              if (isSkippedJSXOpeningElement(p)) return;
              const loc = p.node.loc;
              if (!loc) return;
              const attrs: any[] = p.node.attributes ?? [];
              const hasSourceAttr = attrs.some(
                (attr: any) => attr.type === 'JSXAttribute' && attr.name?.name === sourceAttr,
              );
              if (hasSourceAttr) return;
              const anchor = attrs.length
                ? attrs[attrs.length - 1]
                : (p.node.typeParameters ?? p.node.typeArguments ?? p.node.name);
              if (typeof anchor?.end !== 'number') return;
              const rawVal = `${stampPath}:${loc.start.line}:${loc.start.column + 1}`;
              const escaped = rawVal.replace(/&/g, '&amp;').replace(/"/g, '&quot;');
              insertions.push({ pos: anchor.end, text: ` ${sourceAttr}="${escaped}"` });
            },
          });

          const spliced = spliceWithSourceMap(code, insertions, cleanId);

          // Only return the stamped code — bridge is injected via transformIndexHtml
          const hmrInjection = `
  if (import.meta.hot && typeof window !== 'undefined' && window !== window.top) {
    const __glideAfterUpdate = function() {
      if (window.__glide_refresh_pending__) return;
      window.__glide_refresh_pending__ = true;
      var raf = typeof requestAnimationFrame === 'function' ? requestAnimationFrame : function(cb) { setTimeout(cb, 16); };
      raf(function() {
        raf(function() {
          window.__glide_refresh_pending__ = false;
          if (typeof window.__glide_update_selection_node__ === 'function') {
            window.__glide_update_selection_node__();
          }
          if (typeof window.__glide_refresh_selection__ === 'function') {
            window.__glide_refresh_selection__();
          }
        });
      });
    };
    import.meta.hot.on('vite:afterUpdate', __glideAfterUpdate);
    import.meta.hot.dispose(function() {
      import.meta.hot.off('vite:afterUpdate', __glideAfterUpdate);
    });
  }
  `;
          return {
            code: spliced.code + hmrInjection,
            map: spliced.map,
          };
        }

        // For HTML, Vue, Svelte, and Astro templates, stamp them using stampHTMLTemplate
        if (isHTML || isVue || isSvelte || isAstro) {
          const relativePath = normalizePath(cleanId, rootDir);
          let stampedCode = stampHTMLTemplate(code, relativePath);
          // Astro renders its pages itself and never calls transformIndexHtml, so the bridge goes
          // into the page or layout that has the <head>. It is added after stamping: the stamps
          // hold positions in the file on disk. `is:inline` keeps Astro from processing the script.
          if (isAstro) {
            const bodyStart = findAstroFrontmatterEnd(stampedCode);
            const template = stampedCode.slice(bodyStart);
            const head = findOpeningTagOutsideComments(template, /^<head(?:\s[^>]*)?>/i);
            if (head) {
              const nonce = extractCspNonce(template);
              const tag = buildBridgeScriptTag({ src: bridgeUrl(), nonce, isInline: true });
              const insertAt = bodyStart + head.end;
              stampedCode = stampedCode.slice(0, insertAt) + tag + stampedCode.slice(insertAt);
            }
          }
          return {
            code: stampedCode,
            map: null
          };
        }
      return null;
      },
    },
  };
}
