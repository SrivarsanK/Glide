import type { IncomingMessage, ServerResponse } from 'http';
import { createHash } from 'node:crypto';
import { getEditorHTML } from '@srivarsank/overlay';
import { buildBridgeScript, DEFAULT_CONFIG, formatErrorMessage, formatGlideLog, type GlideConfig } from '@srivarsank/core';
import { trustedRequest } from './session-security.js';
import { getEditorAsset } from './editor-assets.js';
import { fetchNpmUpdateStatus, readBundledChangelog, readInstalledGlideVersion, runPackageUpdate } from './package-updates.js';
import { readProjectAsset } from './assets.js';
import type { ProjectPaths } from './project-paths.js';
import { parsePathname, proxyToDevServer, stripProxyPrefix } from './standalone-proxy.js';

/** `127.0.0.1:5173` or `[::1]:5173`: a loopback address written as an IP, not as a name. */
export function loopbackLiteral(host: string | undefined): boolean {
  return /^(127\.0\.0\.1|\[::1\]):\d+$/.test(host || '');
}

/** Collaborators supplied by `GlideServer` to serve HTTP and proxy routes. */
export interface GlideHttpRouteContext {
  hosted: boolean;
  config: GlideConfig;
  projectPaths: ProjectPaths;
  sessionToken: string;
  getServedPort: () => number;
  getTargetPort: () => number;
  isIsolated: () => boolean;
  isAuthorizedHttp: (req: IncomingMessage) => boolean;
  sendJson: (res: ServerResponse, status: number, body: unknown, extraHeaders?: Record<string, string>) => void;
  handleMcpRequest: (req: IncomingMessage, res: ServerResponse) => Promise<void>;
  handleAssetUpload: (req: IncomingMessage, res: ServerResponse) => Promise<void>;
  isUpdateInFlight: () => boolean;
  setUpdateInFlight: (value: boolean) => void;
}

function stripCorsHeaders(res: ServerResponse): void {
  res.removeHeader('Access-Control-Allow-Origin');
  res.removeHeader('Access-Control-Allow-Credentials');
  res.removeHeader('Access-Control-Allow-Headers');
  res.removeHeader('Access-Control-Allow-Methods');
  res.removeHeader('Access-Control-Expose-Headers');
}

function redirectAppToLocalhost(req: IncomingMessage, res: ServerResponse, rawUrl: string, port: number): void {
  const scheme = (req.socket as { encrypted?: boolean }).encrypted ? 'https' : 'http';
  const safeUrl = rawUrl.startsWith('/') && !rawUrl.startsWith('//') ? rawUrl : '/';
  stripCorsHeaders(res);
  res.writeHead(302, { Location: `${scheme}://localhost:${port}${safeUrl}`, 'Cache-Control': 'no-store' });
  res.end();
}

/** Create the HTTP request handler serving editor shell, assets, MCP, update endpoints, and app proxy routes. */
export function createGlideRequestHandler(
  ctx: GlideHttpRouteContext,
): (req: IncomingMessage, res: ServerResponse, next?: () => void) => void {
  return (req, res, next) => {
    const url = req.url || '/';
    const pathname = parsePathname(url);
    if (pathname === null) {
      res.writeHead(400, { 'Content-Type': 'text/plain' });
      res.end('Bad Request');
      return;
    }
    const port = ctx.getServedPort();
    // Attached, Glide answers only its own paths; the dev server handles the rest —
    // except on the loopback-IP editor origin, where app routes redirect to "localhost"
    // so app scripts can never execute inside the editor's origin and read sessionToken.
    if (ctx.hosted && next && !pathname.startsWith('/__glide/') && pathname !== '/__glide'
      && !pathname.startsWith('/__glide_assets__/')) {
      if (ctx.isIsolated() && loopbackLiteral(req.headers.host)) {
        redirectAppToLocalhost(req, res, url, port);
        return;
      }
      next();
      return;
    }
    if (ctx.hosted) {
      // Never inherit host dev-server CORS headers (Vite 8 runs corsMiddleware before
      // configureServer hooks) on Glide's editor, MCP, or asset routes.
      stripCorsHeaders(res);
    }
    // The MCP route checks for itself: no Origin (so no browser) and the run file's token. The bridge
    // uses the run file's loopback address, which a remoteAccess host list may not include.
    if (pathname === '/__glide/mcp') {
      ctx.handleMcpRequest(req, res).catch(error => {
        // An aborted upload leaves nothing to answer; anything else gets a 500 instead of a crash.
        if (!res.headersSent && !res.destroyed) { res.writeHead(500); res.end(); }
        if (!req.destroyed) console.warn(formatGlideLog('warn', `MCP request failed: ${formatErrorMessage(error)}`));
      });
      return;
    }
    if (!trustedRequest(req, port, ctx.config.remoteAccess)) {
      res.writeHead(403);
      res.end('Request origin or host is not allowed.');
      return;
    }
    if (pathname === '/__glide/upload-asset') {
      ctx.handleAssetUpload(req, res).catch(error => {
        if (!res.headersSent && !res.destroyed) {
          res.writeHead(400, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: error instanceof Error ? error.message : String(error) }));
        }
      });
      return;
    }
    if (pathname === '/__glide/project-asset') {
      if (req.method !== 'GET' && req.method !== 'HEAD') {
        res.writeHead(405, { Allow: 'GET, HEAD', 'Content-Type': 'text/plain' });
        res.end('Method not allowed.');
        return;
      }
      let relPath = '';
      try { relPath = new URL(url, 'http://localhost').searchParams.get('path') || ''; } catch { relPath = ''; }
      const asset = readProjectAsset(ctx.projectPaths.root, relPath);
      if (!asset) {
        res.writeHead(404, { 'Content-Type': 'text/plain', 'X-Content-Type-Options': 'nosniff', 'Cache-Control': 'no-store' });
        res.end('Asset not found.');
        return;
      }
      const headers: Record<string, string> = {
        'Content-Type': asset.contentType,
        'X-Content-Type-Options': 'nosniff',
        'Cache-Control': 'no-store',
      };
      if (asset.isSvg) {
        headers['Content-Security-Policy'] = "default-src 'none'; sandbox";
      }
      res.writeHead(200, headers);
      res.end(req.method === 'HEAD' ? undefined : asset.body);
      return;
    }
    if (pathname === '/__glide/changelog') {
      if (req.method !== 'GET') {
        return ctx.sendJson(res, 405, { error: 'GET required.' }, { Allow: 'GET' });
      }
      return ctx.sendJson(res, 200, {
        currentVersion: readInstalledGlideVersion(),
        releases: readBundledChangelog(),
      });
    }
    if (pathname === '/__glide/update-check') {
      if (req.method !== 'GET') {
        return ctx.sendJson(res, 405, { error: 'GET required.' }, { Allow: 'GET' });
      }
      if (!ctx.isAuthorizedHttp(req)) {
        return ctx.sendJson(res, 401, { error: 'Missing or invalid session token.' });
      }
      fetchNpmUpdateStatus(readInstalledGlideVersion(), ctx.projectPaths.root)
        .then(result => ctx.sendJson(res, 200, result))
        .catch(error => {
          if (!res.headersSent && !res.destroyed) {
            ctx.sendJson(res, 200, {
              ok: false,
              status: 'offline',
              currentVersion: readInstalledGlideVersion(),
              latestVersion: readInstalledGlideVersion(),
              pendingReleases: [],
              installCommand: 'npm install -D @srivarsank/glide@latest',
              packageManager: 'npm',
              checkedAt: new Date().toISOString(),
              error: error instanceof Error ? error.message : String(error),
            });
          }
        });
      return;
    }
    if (pathname === '/__glide/update-install') {
      if (req.method !== 'POST') {
        return ctx.sendJson(res, 405, { error: 'POST required.' }, { Allow: 'POST' });
      }
      if (!ctx.isAuthorizedHttp(req)) {
        return ctx.sendJson(res, 401, { error: 'Missing or invalid session token.' });
      }
      if (ctx.isUpdateInFlight()) {
        return ctx.sendJson(res, 409, { ok: false, error: 'An update install is already in progress.' });
      }
      ctx.setUpdateInFlight(true);
      runPackageUpdate(ctx.projectPaths.root, readInstalledGlideVersion())
        .then(result => {
          if (!res.headersSent && !res.destroyed) {
            ctx.sendJson(res, result.ok ? 200 : 500, result);
          }
        })
        .catch(error => {
          if (!res.headersSent && !res.destroyed) {
            ctx.sendJson(res, 500, {
              ok: false,
              error: error instanceof Error ? error.message : String(error),
            });
          }
        })
        .finally(() => {
          ctx.setUpdateInFlight(false);
        });
      return;
    }
    if (pathname.startsWith('/__glide_assets__/')) {
      if (ctx.isIsolated() && !loopbackLiteral(req.headers.host)) {
        res.writeHead(404, { 'Content-Type': 'text/plain' });
        res.end('Not found.');
        return;
      }
      try {
        const asset = getEditorAsset(pathname);
        res.writeHead(asset ? 200 : 404, {
          'Content-Type': asset?.contentType || 'text/plain',
          'X-Content-Type-Options': 'nosniff',
        });
        res.end(asset?.body || 'Editor asset not found.');
      } catch {
        res.writeHead(500);
        res.end('Editor asset is missing. Reinstall Glide.');
      }
      return;
    }

    // ── Editor shell: '/' on Glide's own server, '/__glide/' when attached ──
    const shell = ctx.hosted ? ['/__glide', '/__glide/', '/__glide/index.html'] : ['/', '/index.html'];
    if (shell.includes(pathname)) {
      if (ctx.isIsolated() && !loopbackLiteral(req.headers.host)) {
        // Asked for by name ("localhost"): send the browser to the loopback IP origin.
        // Standalone always binds 127.0.0.1; a hosted dev server may bind IPv6 only.
        const local = (req.socket.localAddress || '127.0.0.1').replace(/^::ffff:/, '');
        const address = ctx.hosted && local.includes(':') ? '[::1]' : '127.0.0.1';
        const scheme = (req.socket as { encrypted?: boolean }).encrypted ? 'https' : 'http';
        const targetPath = ctx.hosted ? '/__glide/' : '/';
        res.writeHead(302, { Location: `${scheme}://${address}:${port}${targetPath}`, 'Cache-Control': 'no-store' });
        res.end();
        return;
      }
      res.writeHead(200, {
        'Content-Type': 'text/html; charset=utf-8',
        'X-Frame-Options': 'SAMEORIGIN',
        'Cache-Control': 'no-store',
        'Cross-Origin-Resource-Policy': 'same-origin',
      });
      // The editor keeps artboard layout per project under a hash of the root, so the path itself never reaches the page.
      const projectKey = createHash('sha256').update(ctx.projectPaths.root).digest('hex').slice(0, 16);
      res.end(getEditorHTML(ctx.config, ctx.sessionToken, { hosted: ctx.hosted, projectKey }));
      return;
    }
    if (ctx.hosted) {
      res.writeHead(404, { 'Content-Type': 'text/plain' });
      res.end('Not found.');
      return;
    }

    // Standalone mode: never serve proxied app content on the loopback-IP editor origin.
    if (ctx.isIsolated() && loopbackLiteral(req.headers.host)) {
      redirectAppToLocalhost(req, res, url, port);
      return;
    }

    if (pathname === '/__glide_bridge.js' || pathname === '/__glide_proxy__/__glide_bridge.js') {
      if (req.method !== 'GET' && req.method !== 'HEAD') {
        res.writeHead(405, { Allow: 'GET, HEAD', 'Content-Type': 'text/plain' });
        res.end('Method not allowed.');
        return;
      }
      const sourceAttr = ctx.config.sourceAttribute || 'data-gl-source';
      const hoverAttr = ctx.config.hoverAttribute || 'data-glide-hover';
      const selectedAttr = ctx.config.selectedAttribute || 'data-glide-selected';
      const snapThreshold = typeof ctx.config.snapThresholdPx === 'number' ? ctx.config.snapThresholdPx : DEFAULT_CONFIG.snapThresholdPx;
      const maxGapDetection = typeof ctx.config.maxGapDetection === 'number' ? ctx.config.maxGapDetection : DEFAULT_CONFIG.maxGapDetection;
      const maxDistanceIndicator = typeof ctx.config.maxDistanceIndicator === 'number' ? ctx.config.maxDistanceIndicator : DEFAULT_CONFIG.maxDistanceIndicator;
      const script = buildBridgeScript(sourceAttr, hoverAttr, selectedAttr, snapThreshold, maxGapDetection, maxDistanceIndicator);
      res.writeHead(200, {
        'Content-Type': 'application/javascript; charset=utf-8',
        'Cache-Control': 'no-store',
        'X-Content-Type-Options': 'nosniff',
      });
      res.end(req.method === 'HEAD' ? undefined : script);
      return;
    }

    // ── Proxy route: forward to user's dev server + inject bridge for HTML ──
    if (pathname === '/__glide_proxy__' || pathname.startsWith('/__glide_proxy__/')) {
      const proxyPath = stripProxyPrefix(url, pathname);
      proxyToDevServer(ctx.getTargetPort(), proxyPath, req, res, true);
      return;
    }

    // ── Universal pass-through for all other assets/modules/APIs ─────
    // Any other URL requested by the browser/iframe (e.g. /_astro/..., /@id/..., /src/..., /api/...)
    // is forwarded directly to the dev server without bridge injection — except a page the preview
    // frame navigates to outside the proxy path (a redirect to /login, say), which needs the bridge too.
    const framePage = req.headers['sec-fetch-dest'] === 'iframe';
    proxyToDevServer(ctx.getTargetPort(), url, req, res, framePage);
  };
}
