import { afterEach, expect, test } from 'vitest';
import WebSocket from 'ws';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import * as net from 'node:net';
import { createServer as createHttpServer, request as httpRequest, type IncomingMessage } from 'node:http';
import { createServer, type ViteDevServer } from 'vite';
import { GlideServer, isDevServerUpgrade, rewriteProxiedHtml } from '../../packages/server/src/ws-server.js';
import { connectLocal } from './ws-client.js';

// Vite's HMR client connects to the page's host. Through the preview proxy that
// is Glide's editor port, so Glide must hand those sockets to the dev server.
let server: GlideServer | undefined;
let vite: ViteDevServer | undefined;
let root: string | undefined;
afterEach(async () => {
  await server?.stop();
  await vite?.close();
  if (root) fs.rmSync(root, { recursive: true, force: true });
  server = vite = root = undefined;
});

async function startPair() {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'glide-hmr-'));
  fs.writeFileSync(path.join(root, 'index.html'), '<html><body></body></html>');
  vite = await createServer({ root, configFile: false, logLevel: 'silent', server: { host: '127.0.0.1', port: 0 } });
  await vite.listen();
  const targetPort = (vite.httpServer!.address() as { port: number }).port;
  server = new GlideServer(0, targetPort);
  await server.start();
  const port = ((server as any).server.address() as { port: number }).port;
  return { port, token: vite.config.webSocketToken };
}

function opened(client: WebSocket): Promise<string> {
  return new Promise(resolve => {
    client.once('open', () => resolve('open'));
    client.once('unexpected-response', (_req, res) => resolve(`refused ${res.statusCode}`));
    client.once('error', () => resolve('error'));
  });
}

test('routes Vite subprotocols and other paths to the dev server, and the editor socket to Glide', () => {
  const upgrade = (url: string, protocol?: string) => ({ url, headers: protocol ? { 'sec-websocket-protocol': protocol } : {} }) as IncomingMessage;
  expect(isDevServerUpgrade(upgrade('/'))).toBe(false);
  expect(isDevServerUpgrade(upgrade('/?session=1'))).toBe(false);
  expect(isDevServerUpgrade(upgrade('/?token=abc', 'vite-hmr'))).toBe(true);
  expect(isDevServerUpgrade(upgrade('/', 'vite-ping'))).toBe(true);
  expect(isDevServerUpgrade(upgrade('/', 'other, vite-hmr'))).toBe(true);
  expect(isDevServerUpgrade(upgrade('/_next/webpack-hmr'))).toBe(true);
});

test('an HMR socket on the preview origin reaches Vite in both directions', async () => {
  const { port, token } = await startPair();
  const client = new WebSocket(`ws://localhost:${port}/?token=${token}`, 'vite-hmr', { origin: `http://localhost:${port}` });
  const first = new Promise<any>(resolve => client.once('message', data => resolve(JSON.parse(String(data)))));
  expect(await opened(client)).toBe('open');
  expect(client.protocol).toBe('vite-hmr');
  expect(await first).toEqual({ type: 'connected' });

  const fromClient = new Promise<unknown>(resolve => vite!.ws.on('glide:test-up', data => resolve(data)));
  client.send(JSON.stringify({ type: 'custom', event: 'glide:test-up', data: { n: 1 } }));
  expect(await fromClient).toEqual({ n: 1 });

  const toClient = new Promise<any>(resolve => client.once('message', data => resolve(JSON.parse(String(data)))));
  vite!.ws.send({ type: 'custom', event: 'glide:test-down', data: { n: 2 } });
  expect(await toClient).toEqual({ type: 'custom', event: 'glide:test-down', data: { n: 2 } });
  client.close();
});

test('refuses dev-server WebSocket upgrades on the editor origin', async () => {
  const { port, token } = await startPair();
  let reached = false;
  vite!.ws.on('connection', () => { reached = true; });
  const client = new WebSocket(`ws://127.0.0.1:${port}/?token=${token}`, 'vite-hmr', { origin: `http://127.0.0.1:${port}` });
  expect(await opened(client)).toBe('refused 404');
  expect(reached).toBe(false);
});

test("Vite's restart ping reaches Vite on the preview origin", async () => {
  const { port } = await startPair();
  const ping = new WebSocket(`ws://localhost:${port}/`, 'vite-ping', { origin: `http://localhost:${port}` });
  expect(await opened(ping)).toBe('open');
  // Vite closes a ping socket as soon as it opens.
  expect(await new Promise<number>(resolve => ping.once('close', resolve))).toBe(1000);
});

test("relays Vite's refusal of a bad token", async () => {
  const { port } = await startPair();
  const client = new WebSocket(`ws://localhost:${port}/?token=wrong`, 'vite-hmr', { origin: `http://localhost:${port}` });
  expect(await opened(client)).toBe('refused 400');
});

test('refuses an HMR socket from an untrusted origin before it reaches the dev server', async () => {
  const { port, token } = await startPair();
  let reached = false;
  vite!.ws.on('connection', () => { reached = true; });
  const client = new WebSocket(`ws://localhost:${port}/?token=${token}`, 'vite-hmr', { origin: 'https://untrusted.example' });
  expect(await opened(client)).toBe('refused 403');
  expect(reached).toBe(false);
});

test('the editor socket still authenticates with Glide while HMR is proxied', async () => {
  const { port } = await startPair();
  const editor = await connectLocal(port);
  const reply = new Promise<any>(resolve => editor.once('message', data => resolve(JSON.parse(String(data)))));
  editor.send(JSON.stringify({ type: 'get-tree', file: 'missing.tsx' }));
  expect((await reply).type).toBe('tree');
  editor.close();
});

test('stop closes open proxied sockets instead of waiting on them', async () => {
  const { port, token } = await startPair();
  const client = new WebSocket(`ws://localhost:${port}/?token=${token}`, 'vite-hmr', { origin: `http://localhost:${port}` });
  expect(await opened(client)).toBe('open');
  const closed = new Promise<void>(resolve => client.once('close', () => resolve()));
  await server!.stop();
  server = undefined;
  await closed;
});

test('malformed scheme-relative request URLs return 400 instead of throwing ERR_INVALID_URL', async () => {
  expect(() => isDevServerUpgrade({ url: '//[::1', headers: {} } as IncomingMessage)).not.toThrow();
  const { port } = await startPair();
  const rawResponse = await new Promise<string>((resolve, reject) => {
    const sock = net.connect(port, '127.0.0.1', () => {
      sock.write(`GET //[::1 HTTP/1.1\r\nHost: 127.0.0.1:${port}\r\nConnection: close\r\n\r\n`);
    });
    let data = '';
    sock.on('data', chunk => { data += chunk.toString('utf8'); });
    sock.on('end', () => resolve(data));
    sock.on('error', reject);
  });
  expect(rawResponse).toContain('HTTP/1.1 400');
  // Server remains healthy after the malformed request.
  const editor = await connectLocal(port);
  editor.close();
});

test('HTML proxy avoids double-prefixing /__glide_proxy__/ and preserves double quotes in WebSocket rewrites', async () => {
  const upstream = createHttpServer((_req, res) => {
    res.writeHead(200, { 'Content-Type': 'text/html' });
    const upstreamPort = (upstream.address() as any).port;
    res.end(`<html><head><script src="http://localhost:${upstreamPort}/src/main.tsx"></script><script>new WebSocket("ws://localhost:${upstreamPort}/hmr")</script></head><body>ok</body></html>`);
  });
  await new Promise<void>(resolve => upstream.listen(0, '127.0.0.1', resolve));
  const upstreamPort = (upstream.address() as any).port as number;
  try {
    server = new GlideServer(0, upstreamPort);
    await server.start();
    const port = ((server as any).server.address() as { port: number }).port;
    const html = await new Promise<string>((resolve, reject) => {
      httpRequest(`http://localhost:${port}/__glide_proxy__/`, { headers: { Connection: 'close' } }, res => {
        let body = '';
        res.on('data', chunk => { body += chunk; });
        res.on('end', () => resolve(body));
      }).on('error', reject).end();
    });
    expect(html).toContain('src="/__glide_proxy__/src/main.tsx"');
    expect(html).not.toContain('/__glide_proxy__/__glide_proxy__/');
    expect(html).toContain(`new WebSocket("ws://localhost:${upstreamPort}/hmr")`);
  } finally {
    upstream.closeAllConnections();
    await new Promise<void>(resolve => upstream.close(() => resolve()));
  }
});

test('a page the preview is redirected to outside the proxy path still gets the bridge; other HTML does not', async () => {
  const upstream = createHttpServer((req, res) => {
    if (req.url === '/') { res.writeHead(302, { Location: '/login' }); res.end(); return; }
    res.writeHead(200, { 'Content-Type': 'text/html' });
    res.end('<html><head></head><body>login</body></html>');
  });
  await new Promise<void>(resolve => upstream.listen(0, '127.0.0.1', resolve));
  try {
    server = new GlideServer(0, (upstream.address() as any).port);
    await server.start();
    const port = ((server as any).server.address() as { port: number }).port;
    const get = (url: string, dest?: string) => new Promise<{ status?: number; location?: string; body: string }>((resolve, reject) => {
      httpRequest(`http://localhost:${port}${url}`, { headers: { Connection: 'close', ...(dest ? { 'Sec-Fetch-Dest': dest } : {}) } }, res => {
        let body = '';
        res.on('data', chunk => { body += chunk; });
        res.on('end', () => resolve({ status: res.statusCode, location: res.headers.location, body }));
      }).on('error', reject).end();
    });
    expect(await get('/__glide_proxy__/', 'iframe')).toMatchObject({ status: 302, location: '/login' });
    const frameLogin = await get('/login', 'iframe');
    expect(frameLogin.body).toContain('src="/__glide_bridge.js"');
    const servedBridge = await get('/__glide_bridge.js');
    expect(servedBridge.status).toBe(200);
    expect(servedBridge.body).toContain('glide:ready');
    expect((await get('/login')).body).not.toContain('/__glide_bridge.js');
    expect((await get('/login', 'empty')).body).not.toContain('/__glide_bridge.js');
  } finally {
    upstream.closeAllConnections();
    await new Promise<void>(resolve => upstream.close(() => resolve()));
  }
});

test('proxy survives mid-body upstream reset without ERR_HTTP_HEADERS_SENT and frames refused chunked WS upgrades cleanly', async () => {
  const upstream = createHttpServer((req, res) => {
    if (req.url === '/reset') {
      res.writeHead(200, { 'Content-Type': 'application/javascript', 'Content-Length': '5000' });
      res.write('console.log(1);');
      // Forcibly reset the TCP socket after headers have been flushed.
      setTimeout(() => req.socket.resetAndDestroy(), 20);
      return;
    }
    res.writeHead(403, { 'Content-Type': 'text/plain' });
    res.write('denied');
    res.end();
  });
  await new Promise<void>(resolve => upstream.listen(0, '127.0.0.1', resolve));
  const upstreamPort = (upstream.address() as any).port as number;
  try {
    server = new GlideServer(0, upstreamPort);
    await server.start();
    const port = ((server as any).server.address() as { port: number }).port;

    // 1. Mid-body upstream TCP RST must not crash the GlideServer process.
    await new Promise<void>(resolve => {
      const req = httpRequest(`http://localhost:${port}/reset`, { headers: { Connection: 'close' } }, res => {
        res.on('data', () => {});
        res.on('end', () => resolve());
        res.on('error', () => resolve());
        res.on('close', () => resolve());
      });
      req.on('error', () => resolve());
      req.end();
    });

    // 2. Refused chunked WS upgrade must NOT advertise Transfer-Encoding: chunked over unchunked body bytes.
    const rawRefusal = await new Promise<string>((resolve, reject) => {
      const sock = net.connect(port, '127.0.0.1', () => {
        sock.write(
          `GET /?token=bad HTTP/1.1\r\n` +
          `Host: localhost:${port}\r\n` +
          `Origin: http://localhost:${port}\r\n` +
          `Upgrade: websocket\r\n` +
          `Connection: Upgrade\r\n` +
          `Sec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==\r\n` +
          `Sec-WebSocket-Version: 13\r\n` +
          `Sec-WebSocket-Protocol: vite-hmr\r\n\r\n`
        );
      });
      let out = '';
      sock.on('data', chunk => { out += chunk.toString('utf8'); });
      sock.on('end', () => resolve(out));
      sock.on('error', reject);
    });
    expect(rawRefusal).toContain('HTTP/1.1 403');
    expect(rawRefusal.toLowerCase()).not.toContain('transfer-encoding: chunked');
    expect(rawRefusal).toContain('denied');
  } finally {
    upstream.closeAllConnections();
    await new Promise<void>(resolve => upstream.close(() => resolve()));
  }
});

test('HTML proxy preserves JSON/JS scripts and comments, rewrites srcset/formaction/poster, and forwards CSP nonces', async () => {
  const sampleHtml = [
    '<!doctype html>',
    '<html>',
    '<head>',
    '<!-- <a href="/in-comment"></a> </head> -->',
    '<link rel="stylesheet" href="/app.css">',
    '<script id="__NEXT_DATA__" type="application/json">{"html":"<a href=\\"/about\\">","src":"/img.png","ws":"new WebSocket(\\"ws://localhost:9999/hmr\\")"}</script>',
    '<script>const tmpl = \'<img src="/logo.png"></head>\';</script>',
    '</head>',
    '<body>',
    '<div data-src="/keep"></div>',
    '<form action="/submit"><button formaction="/alt">Go</button></form>',
    '<video poster="/poster.jpg"><img srcset="/a.png 1x, http://localhost:4321/b.png 2x, /__glide_proxy__/c.png 3x"></video>',
    '</body>',
    '</html>',
  ].join('\n');

  const rewritten = rewriteProxiedHtml(sampleHtml, 4321, '<script src="/__glide_bridge.js" data-glide-bridge="1"></script>');
  expect(rewritten).toContain('<!-- <a href="/in-comment"></a> </head> -->');
  expect(rewritten).toContain('href="/__glide_proxy__/app.css"');
  expect(rewritten).toContain('{"html":"<a href=\\"/about\\">","src":"/img.png","ws":"new WebSocket(\\"ws://localhost:9999/hmr\\")"}');
  expect(rewritten).toContain("const tmpl = '<img src=\"/logo.png\"></head>';");
  expect(rewritten).toContain('<div data-src="/keep"></div>');
  expect(rewritten).toContain('action="/__glide_proxy__/submit"');
  expect(rewritten).toContain('formaction="/__glide_proxy__/alt"');
  expect(rewritten).toContain('poster="/__glide_proxy__/poster.jpg"');
  expect(rewritten).toContain('srcset="/__glide_proxy__/a.png 1x, /__glide_proxy__/b.png 2x, /__glide_proxy__/c.png 3x"');
  expect(rewritten).toContain('<script src="/__glide_bridge.js" data-glide-bridge="1"></script></head>');

  const upstream = createHttpServer((req, res) => {
    if (req.url === '/nonce') {
      res.writeHead(200, {
        'Content-Type': 'text/html',
        'Content-Security-Policy': "frame-ancestors 'none'; script-src 'nonce-abc123' 'strict-dynamic'",
      });
      res.end('<html><head></head><body>ok</body></html>');
      return;
    }
    if (req.url === '/self') {
      res.writeHead(200, {
        'Content-Type': 'text/html',
        'Content-Security-Policy': "default-src 'none'; script-src 'self'",
      });
      res.end('<html><head></head><body>ok</body></html>');
      return;
    }
    res.writeHead(200, {
      'Content-Type': 'text/html',
      'Content-Security-Policy': "script-src 'none'",
    });
    res.end('<html><head></head><body>ok</body></html>');
  });
  await new Promise<void>(resolve => upstream.listen(0, '127.0.0.1', resolve));
  const upstreamPort = (upstream.address() as any).port as number;
  try {
    server = new GlideServer(0, upstreamPort);
    await server.start();
    const port = ((server as any).server.address() as { port: number }).port;
    const getHtml = (p: string) => new Promise<{ csp: string | undefined; body: string }>((resolve, reject) => {
      httpRequest(`http://localhost:${port}/__glide_proxy__${p}`, { headers: { Connection: 'close' } }, res => {
        let body = '';
        res.on('data', chunk => { body += chunk; });
        res.on('end', () => resolve({ csp: res.headers['content-security-policy'] as string | undefined, body }));
      }).on('error', reject).end();
    });

    const nonceRes = await getHtml('/nonce');
    expect(nonceRes.csp).toBe("script-src 'nonce-abc123' 'strict-dynamic'");
    expect(nonceRes.body).toContain('<script src="/__glide_bridge.js" data-glide-bridge="1" nonce="abc123"></script>');

    const selfRes = await getHtml('/self');
    expect(selfRes.csp).toBe("default-src 'none'; script-src 'self'");
    expect(selfRes.body).toContain('<script src="/__glide_bridge.js" data-glide-bridge="1"></script>');

    const noneRes = await getHtml('/none');
    expect(noneRes.csp).toBe("script-src 'self'");
    expect(noneRes.csp).not.toContain('unsafe-inline');
    expect(noneRes.body).toContain('<script src="/__glide_bridge.js" data-glide-bridge="1"></script>');
  } finally {
    upstream.closeAllConnections();
    await new Promise<void>(resolve => upstream.close(() => resolve()));
  }
});
