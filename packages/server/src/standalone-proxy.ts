import { request as httpRequest, type ClientRequest, type IncomingMessage } from 'http';
import type { Duplex } from 'stream';
import {
  buildBridgeScript,
  buildBridgeScriptTag,
  DEFAULT_CONFIG,
  extractCspNonce,
  formatGlideLog,
  isGlideDebug,
  relaxCspHeaderValue,
  type GlideConfig,
} from '@srivarsank/core';

/** Build an inline `<script data-glide-bridge="1">` tag for HTML proxied in standalone mode. */
export function buildGlideBridgeInlineScript(cfg: GlideConfig): string {
  const sourceAttr = cfg.sourceAttribute || 'data-gl-source';
  const hoverAttr = cfg.hoverAttribute || 'data-glide-hover';
  const selectedAttr = cfg.selectedAttribute || 'data-glide-selected';
  const snapThreshold = typeof cfg.snapThresholdPx === 'number' ? cfg.snapThresholdPx : DEFAULT_CONFIG.snapThresholdPx;
  const maxGapDetection = typeof cfg.maxGapDetection === 'number' ? cfg.maxGapDetection : DEFAULT_CONFIG.maxGapDetection;
  const maxDistanceIndicator = typeof cfg.maxDistanceIndicator === 'number' ? cfg.maxDistanceIndicator : DEFAULT_CONFIG.maxDistanceIndicator;
  const script = buildBridgeScript(sourceAttr, hoverAttr, selectedAttr, snapThreshold, maxGapDetection, maxDistanceIndicator).replace(/<\/script>/gi, '<\\/script>');
  return `<script data-glide-bridge="1">${script}<\/script>`;
}

const SINGLE_URL_ATTRS = new Set(['src', 'href', 'action', 'formaction', 'poster']);
const RAW_TEXT_HTML_TAGS = new Set(['script', 'style', 'textarea', 'title']);
const JS_SCRIPT_MIME_TYPES = new Set([
  '',
  'module',
  'text/javascript',
  'application/javascript',
  'text/ecmascript',
  'application/ecmascript',
]);
const CLOSE_TAG_STICKY_RE = /<\/([A-Za-z][A-Za-z0-9:_-]*)\s*>/y;
const OPEN_TAG_STICKY_RE = /<([A-Za-z][A-Za-z0-9:_-]*)(?=[\s/>])/y;

function rewriteProxyUrl(raw: string, targetPort: number): string {
  const localhostPrefix = `http://localhost:${targetPort}/`;
  const loopbackPrefix = `http://127.0.0.1:${targetPort}/`;
  if (raw.startsWith(localhostPrefix)) return '/__glide_proxy__/' + raw.slice(localhostPrefix.length);
  if (raw.startsWith(loopbackPrefix)) return '/__glide_proxy__/' + raw.slice(loopbackPrefix.length);
  if (raw.startsWith('/') && !raw.startsWith('//') && raw !== '/__glide_proxy__' && !raw.startsWith('/__glide_proxy__/')) {
    return '/__glide_proxy__' + raw;
  }
  return raw;
}

function rewriteSrcset(value: string, targetPort: number): string {
  let out = '';
  let i = 0;
  while (i < value.length) {
    const leadStart = i;
    while (i < value.length && /\s/.test(value[i])) i++;
    out += value.slice(leadStart, i);
    if (i >= value.length) break;
    if (value[i] === ',') {
      out += value[i++];
      continue;
    }

    const urlStart = i;
    const isData = value.slice(urlStart, urlStart + 5).toLowerCase() === 'data:';
    while (i < value.length && !/\s/.test(value[i])) {
      if (value[i] === ',' && !isData) break;
      i++;
    }
    out += rewriteProxyUrl(value.slice(urlStart, i), targetPort);

    if (i < value.length && value[i] !== ',') {
      const descStart = i;
      while (i < value.length && value[i] !== ',') i++;
      out += value.slice(descStart, i);
    }
    if (i < value.length && value[i] === ',') {
      out += ',';
      i++;
    }
  }
  return out;
}

/**
 * Rewrite root-relative and upstream URL attributes on HTML tags to route through `/__glide_proxy__/`,
 * rewrite dev-server HMR `new WebSocket(...)` URLs only inside JS `<script>` bodies, and inject `bridgeTag`
 * without corrupting `<script>` JSON/JS strings or comments.
 */
export function rewriteProxiedHtml(html: string, targetPort: number, bridgeTag: string): string {
  let out = '';
  let i = 0;
  let headClosePos = -1;
  let bodyOpenEnd = -1;

  while (i < html.length) {
    const lt = html.indexOf('<', i);
    if (lt < 0) {
      out += html.slice(i);
      break;
    }
    if (lt > i) {
      out += html.slice(i, lt);
      i = lt;
    }

    if (html.startsWith('<!--', i)) {
      const end = html.indexOf('-->', i + 4);
      const next = end < 0 ? html.length : end + 3;
      out += html.slice(i, next);
      i = next;
      continue;
    }

    if (html[i + 1] === '!' || html[i + 1] === '?') {
      const end = html.indexOf('>', i + 2);
      const next = end < 0 ? html.length : end + 1;
      out += html.slice(i, next);
      i = next;
      continue;
    }

    CLOSE_TAG_STICKY_RE.lastIndex = i;
    const closeMatch = CLOSE_TAG_STICKY_RE.exec(html);
    if (closeMatch) {
      if (closeMatch[1].toLowerCase() === 'head' && headClosePos < 0) {
        headClosePos = out.length;
      }
      out += closeMatch[0];
      i += closeMatch[0].length;
      continue;
    }

    OPEN_TAG_STICKY_RE.lastIndex = i;
    const openMatch = OPEN_TAG_STICKY_RE.exec(html);
    if (!openMatch) {
      out += '<';
      i++;
      continue;
    }

    const tagName = openMatch[1];
    const tagLower = tagName.toLowerCase();
    out += openMatch[0];
    i += openMatch[0].length;

    let selfClosing = false;
    let scriptType = '';
    while (i < html.length) {
      const wsStart = i;
      while (i < html.length && /\s/.test(html[i])) i++;
      out += html.slice(wsStart, i);
      if (i >= html.length) break;

      if (html[i] === '>') {
        out += '>';
        i++;
        break;
      }
      if (html[i] === '/' && html[i + 1] === '>') {
        selfClosing = true;
        out += '/>';
        i += 2;
        break;
      }
      if (html[i] === '/') {
        out += '/';
        i++;
        continue;
      }

      const nameStart = i;
      while (i < html.length && !/[\s=/>"'`]/.test(html[i])) i++;
      const attrName = html.slice(nameStart, i);
      out += attrName;
      if (!attrName) {
        if (i < html.length) {
          out += html[i];
          i++;
        }
        continue;
      }

      const afterNameStart = i;
      while (i < html.length && /\s/.test(html[i])) i++;
      if (html[i] !== '=') {
        out += html.slice(afterNameStart, i);
        continue;
      }
      i++; // '='
      while (i < html.length && /\s/.test(html[i])) i++;
      out += html.slice(afterNameStart, i);
      if (i >= html.length) break;

      const lowerAttr = attrName.toLowerCase();
      const ch = html[i];
      let quote = '';
      let rawVal = '';
      if (ch === '"' || ch === "'") {
        quote = ch;
        i++;
        const valStart = i;
        while (i < html.length && html[i] !== quote) i++;
        rawVal = html.slice(valStart, i);
        if (html[i] === quote) i++;
      } else {
        const valStart = i;
        while (i < html.length && !/[\s>]/.test(html[i])) i++;
        rawVal = html.slice(valStart, i);
      }

      if (tagLower === 'script' && lowerAttr === 'type') {
        scriptType = rawVal.split(';')[0].trim().toLowerCase();
      }

      let nextVal = rawVal;
      if (SINGLE_URL_ATTRS.has(lowerAttr)) {
        nextVal = rewriteProxyUrl(rawVal, targetPort);
      } else if (lowerAttr === 'srcset') {
        nextVal = rewriteSrcset(rawVal, targetPort);
      }
      out += quote + nextVal + (quote ? quote : '');
    }

    if (tagLower === 'body' && bodyOpenEnd < 0) {
      bodyOpenEnd = out.length;
    }

    if (!selfClosing && RAW_TEXT_HTML_TAGS.has(tagLower)) {
      const escapedTag = tagName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      const closeRe = new RegExp(`</${escapedTag}\\s*>`, 'ig');
      closeRe.lastIndex = i;
      const bodyClose = closeRe.exec(html);
      const bodyEnd = bodyClose ? bodyClose.index : html.length;
      let body = html.slice(i, bodyEnd);
      if (tagLower === 'script' && JS_SCRIPT_MIME_TYPES.has(scriptType)) {
        body = body.replace(
          /new WebSocket\((['"])ws:\/\/(?:localhost|127\.0\.0\.1):\d+/g,
          `new WebSocket($1ws://localhost:${targetPort}`,
        );
      }
      out += body;
      if (bodyClose) {
        out += bodyClose[0];
        i = bodyClose.index + bodyClose[0].length;
      } else {
        i = html.length;
      }
    }
  }

  if (!bridgeTag) return out;
  if (headClosePos >= 0) return out.slice(0, headClosePos) + bridgeTag + out.slice(headClosePos);
  if (bodyOpenEnd >= 0) return out.slice(0, bodyOpenEnd) + bridgeTag + out.slice(bodyOpenEnd);
  return bridgeTag + out;
}

/**
 * Proxy a request from the Glide editor to the user's dev server.
 * For HTML responses, inject the Glide bridge script before </head>.
 * For all other assets, pipe through unchanged.
 */
export function proxyToDevServer(
  targetPort: number,
  proxyPath: string,
  req: any,
  res: any,
  injectBridge: boolean,
  useFallback = false,
): void {
  const hostname = useFallback ? '127.0.0.1' : 'localhost';
  const options = {
    hostname,
    port: targetPort,
    path: proxyPath,
    method: req.method || 'GET',
    headers: {
      ...req.headers,
      host: `${hostname}:${targetPort}`,
    },
  };
  // Remove encoding so we get raw bytes (easier to inject text)
  delete options.headers['accept-encoding'];

  const proxyReq = httpRequest(options, (proxyRes) => {
    const contentType = proxyRes.headers['content-type'] || '';
    const isHTML = contentType.includes('text/html');
    const rawCspHeader = proxyRes.headers['content-security-policy'];

    // Strip framing headers so the iframe can load us, and keep external bridge scripts allowed under CSP.
    const outHeaders: Record<string, any> = {};
    for (const [k, v] of Object.entries(proxyRes.headers)) {
      const lk = k.toLowerCase();
      if (lk === 'x-frame-options') continue;
      if (lk === 'content-security-policy' || lk === 'content-security-policy-report-only') {
        const relaxed = relaxCspHeaderValue(v);
        if (relaxed !== null) outHeaders[k] = relaxed;
        continue;
      }
      if (lk === 'content-length' && isHTML) continue; // we'll change length
      outHeaders[k] = v;
    }

    if (isHTML) {
      // Buffer HTML so we can inject
      const chunks: Buffer[] = [];
      proxyRes.on('data', (chunk: Buffer) => chunks.push(chunk));
      proxyRes.on('error', () => { if (!res.writableEnded) res.destroy(); });
      proxyRes.on('aborted', () => { if (!res.writableEnded) res.destroy(); });
      proxyRes.on('end', () => {
        if (res.headersSent || res.writableEnded || res.destroyed) return;
        let html = Buffer.concat(chunks).toString('utf-8');
        const nonce = extractCspNonce(html, rawCspHeader);
        const bridgeTag = injectBridge ? buildBridgeScriptTag({ src: '/__glide_bridge.js', nonce }) : '';
        html = rewriteProxiedHtml(html, targetPort, bridgeTag);
        outHeaders['content-type'] = 'text/html; charset=utf-8';
        res.writeHead(proxyRes.statusCode || 200, outHeaders);
        res.end(html, 'utf-8');
      });
    } else {
      proxyRes.on('error', () => { if (!res.writableEnded) res.destroy(); });
      proxyRes.on('aborted', () => { if (!res.writableEnded) res.destroy(); });
      res.writeHead(proxyRes.statusCode || 200, outHeaders);
      proxyRes.pipe(res);
    }
  });

  res.on('close', () => {
    if (!res.writableEnded) proxyReq.destroy();
  });

  proxyReq.on('error', (err: any) => {
    if (res.headersSent || res.writableEnded || res.destroyed) {
      res.destroy();
      return;
    }
    const bodyless = !req.method || ['GET', 'HEAD', 'OPTIONS'].includes(req.method.toUpperCase());
    if (!useFallback && bodyless && (err.code === 'ECONNREFUSED' || err.code === 'ENOTFOUND')) {
      if (isGlideDebug()) {
        console.log(formatGlideLog('debug', `Retrying connection to dev server via 127.0.0.1:${targetPort}...`));
      }
      return proxyToDevServer(targetPort, proxyPath, req, res, injectBridge, true);
    }
    res.writeHead(502, { 'Content-Type': 'text/plain' });
    res.end('[Glide Proxy] Could not reach dev server: ' + err.message
      + '\n\nStart the dev server of your app. If it uses a different port, type its address (for example http://localhost:4321) in the URL field of the editor and press Enter.');
  });

  if (req.readable) req.pipe(proxyReq); else proxyReq.end();
}

/** Parse a request pathname safely, refusing scheme-relative URLs. */
export function parsePathname(rawUrl: string | undefined): string | null {
  const url = rawUrl || '/';
  if (!url.startsWith('/') || url.startsWith('//')) return null;
  try {
    return new URL(url, 'http://localhost').pathname;
  } catch {
    return null;
  }
}

/** Strip `/__glide_proxy__` from a proxied request URL while preserving query parameters. */
export function stripProxyPrefix(rawUrl: string, pathname: string): string {
  if (pathname !== '/__glide_proxy__' && !pathname.startsWith('/__glide_proxy__/')) return rawUrl;
  const sliced = rawUrl.slice('/__glide_proxy__'.length);
  if (!sliced) return '/';
  return sliced.startsWith('/') ? sliced : `/${sliced}`;
}

/**
 * Glide's own socket is the editor's: path `/` with no subprotocol. Vite's HMR
 * client also connects to the page's host (the editor port) at its HMR base,
 * asking for the `vite-hmr` or `vite-ping` subprotocol, so those and sockets on
 * any other path belong to the dev server.
 */
export function isDevServerUpgrade(req: IncomingMessage): boolean {
  const pathname = parsePathname(req.url);
  if (pathname === null) return false;
  if (pathname !== '/') return true;
  const protocols = String(req.headers['sec-websocket-protocol'] || '').split(',').map(p => p.trim());
  return protocols.includes('vite-hmr') || protocols.includes('vite-ping');
}

function rawResponseHead(statusLine: string, rawHeaders: string[]): string {
  const lines = [statusLine];
  for (let i = 0; i < rawHeaders.length; i += 2) lines.push(`${rawHeaders[i]}: ${rawHeaders[i + 1]}`);
  return lines.join('\r\n') + '\r\n\r\n';
}

/**
 * Proxy a WebSocket upgrade to the user's dev server and pipe both sockets
 * together. Without this the HMR socket reaches Glide's server, which drops it,
 * and Vite's client reloads the preview every time it reconnects.
 */
export function proxyUpgradeToDevServer(
  targetPort: number,
  proxyPath: string,
  req: IncomingMessage,
  socket: Duplex,
  head: Buffer,
  openSockets: Set<Duplex>,
): void {
  let proxyReq: ClientRequest | undefined;
  let upstream: Duplex | undefined;
  let closed = false;
  const close = () => {
    if (closed) return;
    closed = true;
    openSockets.delete(socket);
    proxyReq?.destroy();
    upstream?.destroy();
    socket.destroy();
  };
  openSockets.add(socket);
  socket.on('error', close);
  socket.on('close', close);

  const connect = (hostname: string) => {
    if (closed) return;
    proxyReq = httpRequest({
      hostname,
      port: targetPort,
      path: proxyPath,
      method: 'GET',
      headers: { ...req.headers, host: `${hostname}:${targetPort}` },
    });
    proxyReq.on('upgrade', (proxyRes, proxySocket, proxyHead) => {
      if (closed) { proxySocket.destroy(); return; }
      upstream = proxySocket;
      proxySocket.on('error', close);
      proxySocket.on('close', close);
      socket.write(rawResponseHead('HTTP/1.1 101 Switching Protocols', proxyRes.rawHeaders));
      if (proxyHead.length) socket.write(proxyHead);
      if (head.length) proxySocket.write(head);
      proxySocket.pipe(socket).pipe(proxySocket);
    });
    // The dev server refused the upgrade (bad token, unknown path): relay its answer
    // with explicit Content-Length (never forward Transfer-Encoding: chunked over de-chunked bytes).
    proxyReq.on('response', (proxyRes) => {
      const chunks: Buffer[] = [];
      let totalBytes = 0;
      const maxRefusalBytes = 256 * 1024;
      proxyRes.on('error', close);
      proxyRes.on('aborted', close);
      proxyRes.on('data', (chunk: Buffer) => {
        if (totalBytes < maxRefusalBytes) {
          const remaining = maxRefusalBytes - totalBytes;
          chunks.push(chunk.length > remaining ? chunk.subarray(0, remaining) : chunk);
          totalBytes += chunk.length;
        }
      });
      proxyRes.on('end', () => {
        if (closed || socket.destroyed) return;
        const body = Buffer.concat(chunks);
        const filteredHeaders: string[] = [];
        for (let i = 0; i < proxyRes.rawHeaders.length; i += 2) {
          const name = proxyRes.rawHeaders[i];
          if (['transfer-encoding', 'content-length', 'connection'].includes(name.toLowerCase())) continue;
          filteredHeaders.push(name, proxyRes.rawHeaders[i + 1]);
        }
        filteredHeaders.push('Content-Length', String(body.length), 'Connection', 'close');
        socket.write(rawResponseHead(`HTTP/1.1 ${proxyRes.statusCode || 502} ${proxyRes.statusMessage || ''}`, filteredHeaders));
        if (body.length) socket.write(body);
        socket.end();
      });
    });
    proxyReq.on('error', (err: any) => {
      if (!closed && hostname === 'localhost' && (err.code === 'ECONNREFUSED' || err.code === 'ENOTFOUND')) connect('127.0.0.1');
      else close();
    });
    proxyReq.end();
  };
  connect('localhost');
}
