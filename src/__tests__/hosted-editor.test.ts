import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { createServer, request, type Server } from 'node:http';
import { afterEach, expect, test, vi } from 'vitest';
import { createServer as createViteServer } from 'vite';
import WebSocket, { WebSocketServer } from 'ws';
import { GlideServer } from '../../packages/server/src/ws-server.js';
import { DEFAULT_CONFIG, stripAnsi } from '../../packages/core/src/index.js';
import { glideSourceStamping } from '../../packages/vite-plugin/src/index.js';

const cleanups: (() => Promise<void> | void)[] = [];
afterEach(async () => { for (const cleanup of cleanups.splice(0).reverse()) await cleanup(); });

/** A stand-in dev server: answers "app" and runs its own HMR socket, like Vite. */
async function devServer() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'glide-hosted-'));
  fs.writeFileSync(path.join(root, 'App.tsx'), 'export const App = () => <main>A</main>;\n');
  let glideMiddleware: ((req: any, res: any, next: () => void) => void) | null = null;
  const http: Server = createServer((req, res) => {
    const app = () => { res.writeHead(200, { 'Content-Type': 'text/plain' }); res.end('app'); };
    glideMiddleware ? glideMiddleware(req, res, app) : app();
  });
  const hmr = new WebSocketServer({ noServer: true });
  hmr.on('connection', ws => ws.send('hmr-connected'));
  http.on('upgrade', (req, socket, head) => {
    if (new URL(req.url || '/', 'http://localhost').pathname === '/') hmr.handleUpgrade(req, socket, head, ws => hmr.emit('connection', ws, req));
  });
  await new Promise<void>(resolve => http.listen(0, '127.0.0.1', resolve));
  const port = (http.address() as any).port as number;
  const glide = new GlideServer(port, port, DEFAULT_CONFIG, root);
  glideMiddleware = await glide.attach(http);
  cleanups.push(() => { fs.rmSync(root, { recursive: true, force: true }); });
  cleanups.push(() => new Promise<void>(resolve => {
    for (const client of hmr.clients) client.terminate();
    hmr.close();
    http.closeAllConnections();
    http.close(() => resolve());
  }));
  cleanups.push(() => glide.stop());
  return { http, glide, port, root, origin: `http://127.0.0.1:${port}`, app: `http://localhost:${port}` };
}

function get(url: string, headers: Record<string, string> = {}): Promise<{ status: number; body: string; location?: string; headers: Record<string, string | string[] | undefined> }> {
  return new Promise((resolve, reject) => {
    const req = request(url, { headers: { Connection: 'close', ...headers } }, res => {
      let body = '';
      res.on('data', chunk => { body += chunk; });
      res.on('end', () => resolve({
        status: res.statusCode!,
        body,
        headers: res.headers,
        ...(res.headers.location ? { location: res.headers.location } : {}),
      }));
    });
    req.on('error', reject);
    req.end();
  });
}

/** An open socket, with its first message captured from the start so a greeting is not missed. */
function open(url: string, origin: string): Promise<WebSocket & { first: Promise<string> }> {
  const ws = new WebSocket(url, { origin }) as WebSocket & { first: Promise<string> };
  ws.first = new Promise(resolve => ws.once('message', data => resolve(String(data))));
  return new Promise((resolve, reject) => { ws.once('open', () => resolve(ws)); ws.once('error', reject); });
}

test('attached to a dev server, Glide serves only its own paths and leaves the app to the server', async () => {
  const { origin, app, port } = await devServer();
  const editor = await get(origin + '/__glide/');
  expect(editor.status).toBe(200);
  const boot = JSON.parse(editor.body.match(/<script id="__glide_boot__" type="application\/json">([\s\S]*?)<\/script>/)![1]);
  expect(boot.socketPath).toBe('/__glide/ws');
  expect(boot.appBase).toBe('');
  expect(boot.hosted).toBe(true);
  expect((await get(origin + '/__glide')).status).toBe(200);
  expect((await get(origin + '/__glide_assets__/lucide.js')).status).toBe(200);
  // App routes live on the app's "localhost" origin; requesting them on the loopback-IP editor origin redirects away.
  expect(await get(app + '/')).toMatchObject({ status: 200, body: 'app' });
  expect(await get(app + '/src/App.tsx')).toMatchObject({ status: 200, body: 'app' });
  expect(await get(origin + '/')).toMatchObject({ status: 302, location: `http://localhost:${port}/` });
  expect(await get(origin + '/src/App.tsx')).toMatchObject({ status: 302, location: `http://localhost:${port}/src/App.tsx` });
  expect((await get(origin + '/__glide/unknown')).status).toBe(404);
  expect((await get(origin + '/__glide/', { Host: 'evil.test' })).status).toBe(403);
});

test('the editor socket shares the dev server with its HMR socket and still needs the session token', async () => {
  const { origin } = await devServer();
  const boot = JSON.parse((await get(origin + '/__glide/')).body.match(/<script id="__glide_boot__" type="application\/json">([\s\S]*?)<\/script>/)![1]);
  const token = boot.sessionToken as string;
  const hmr = await open(origin.replace('http', 'ws') + '/', origin);
  expect(await hmr.first).toBe('hmr-connected');
  const editor = await open(origin.replace('http', 'ws') + '/__glide/ws', origin);
  editor.send(JSON.stringify({ type: 'hello', token }));
  expect(JSON.parse(await editor.first)).toMatchObject({ type: 'authenticated', success: true, tailwind: false });
  const stranger = await open(origin.replace('http', 'ws') + '/__glide/ws', origin);
  const refused = new Promise(resolve => stranger.once('close', code => resolve(code)));
  stranger.send(JSON.stringify({ type: 'hello', token: 'wrong' }));
  expect(await refused).toBe(1008);
  // A page on another origin cannot open the editor socket.
  await expect(open(origin.replace('http', 'ws') + '/__glide/ws', 'http://evil.test')).rejects.toThrow();
  hmr.close(); editor.close();
});

test('stopping Glide leaves the dev server and its HMR socket running', async () => {
  const { origin, glide } = await devServer();
  await glide.stop();
  expect(await get(origin + '/')).toMatchObject({ status: 200, body: 'app' });
  const hmr = await open(origin.replace('http', 'ws') + '/', origin);
  expect(await hmr.first).toBe('hmr-connected');
  hmr.close();
});

test('attached to a dev server, Glide writes the component registry that the glide command would', async () => {
  const { root, glide } = await devServer();
  const registry = JSON.parse(fs.readFileSync(path.join(root, 'glide-components.json'), 'utf8'));
  expect(registry.buckets.map((bucket: { name: string }) => bucket.name)).toContain('App');
  // Stopping Glide stops the registry watcher too: a later source change leaves the file as it is.
  await glide.stop();
  const before = fs.readFileSync(path.join(root, 'glide-components.json'), 'utf8');
  fs.writeFileSync(path.join(root, 'Other.tsx'), 'export const Other = () => <p>B</p>;\n');
  await new Promise(resolve => setTimeout(resolve, 900));
  expect(fs.readFileSync(path.join(root, 'glide-components.json'), 'utf8')).toBe(before);
});

test('the Vite plugin stops the editor when Vite closes, even if the server never listened', async () => {
  const { glideSourceStamping } = await import('../../packages/vite-plugin/src/index.js');
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'glide-close-'));
  cleanups.push(() => { fs.rmSync(root, { recursive: true, force: true }); });
  fs.writeFileSync(path.join(root, 'App.tsx'), 'export const App = () => <main>A</main>;\n');
  const plugin = glideSourceStamping() as any;
  plugin.configResolved({ command: 'serve', root });
  const http = createServer();
  let stops = 0;
  const original = GlideServer.prototype.stop;
  GlideServer.prototype.stop = async function (this: GlideServer) { stops++; return original.call(this); };
  cleanups.push(() => { GlideServer.prototype.stop = original; });
  plugin.configureServer({ httpServer: http, middlewares: { use() {} }, config: { server: { port: 0 }, logger: { info() {}, error() {} } } });
  await plugin.closeBundle();
  http.emit('close');
  await new Promise(resolve => setTimeout(resolve, 50));
  expect(stops).toBe(1);
});

test('the editor lives on the loopback IP, so scripts in the app on "localhost" cannot reach it', async () => {
  const { origin, app, port } = await devServer();
  // Asked for by name, the editor page is not served: the browser is sent to the IP origin.
  const byName = await get(app + '/__glide/');
  expect(byName.status).toBe(302);
  expect(byName.location).toBe(`http://127.0.0.1:${port}/__glide/`);
  expect(byName.body).not.toContain('token');
  // The page that holds the token cannot be embedded as a cross-origin resource.
  const page = await get(origin + '/__glide/');
  const token = JSON.parse(page.body.match(/<script id="__glide_boot__" type="application\/json">([\s\S]*?)<\/script>/)![1]).sessionToken as string;
  // A script in the app has the app's origin. It gets no editor socket on either host, even with the token.
  await expect(open(origin.replace('http', 'ws') + '/__glide/ws', app)).rejects.toThrow();
  await expect(open(app.replace('http', 'ws') + '/__glide/ws', app)).rejects.toThrow();
  // The editor's own origin still connects.
  const editor = await open(origin.replace('http', 'ws') + '/__glide/ws', origin);
  editor.send(JSON.stringify({ type: 'hello', token }));
  expect(JSON.parse(await editor.first)).toMatchObject({ type: 'authenticated', success: true });
  editor.close();
  // The preview loads the app from the other origin.
  expect(page.body).toMatch(/appBase = window\.location\.protocol \+ ['"]\/\/localhost['"]/);
});

test('attached to a dev server with CORS middleware, Glide strips Access-Control headers from its own routes only', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'glide-hosted-cors-'));
  fs.writeFileSync(path.join(root, 'App.tsx'), 'export const App = () => <main>A</main>;\n');
  let glideMiddleware: ((req: any, res: any, next: () => void) => void) | null = null;
  const http: Server = createServer((req, res) => {
    // Simulate Vite 8's corsMiddleware running before plugin configureServer middlewares.
    if (req.headers.origin) {
      res.setHeader('Access-Control-Allow-Origin', req.headers.origin);
      res.setHeader('Access-Control-Allow-Credentials', 'true');
    }
    const app = () => { res.writeHead(200, { 'Content-Type': 'text/plain' }); res.end('app'); };
    glideMiddleware ? glideMiddleware(req, res, app) : app();
  });
  await new Promise<void>(resolve => http.listen(0, '127.0.0.1', resolve));
  const port = (http.address() as any).port as number;
  const glide = new GlideServer(port, port, DEFAULT_CONFIG, root);
  glideMiddleware = await glide.attach(http);
  cleanups.push(() => { fs.rmSync(root, { recursive: true, force: true }); });
  cleanups.push(() => new Promise<void>(resolve => { http.closeAllConnections(); http.close(() => resolve()); }));
  cleanups.push(() => glide.stop());

  const origin = `http://127.0.0.1:${port}`;
  const appOrigin = `http://localhost:${port}`;

  const crossOriginEditor = await get(origin + '/__glide/', { Origin: appOrigin });
  expect(crossOriginEditor.status).toBe(403);
  expect(crossOriginEditor.headers['access-control-allow-origin']).toBeUndefined();
  expect(crossOriginEditor.headers['access-control-allow-credentials']).toBeUndefined();

  const sameOriginEditor = await get(origin + '/__glide/', { Origin: origin });
  expect(sameOriginEditor.status).toBe(200);
  expect(sameOriginEditor.headers['access-control-allow-origin']).toBeUndefined();

  const asset = await get(origin + '/__glide_assets__/lucide.js', { Origin: origin });
  expect(asset.status).toBe(200);
  expect(asset.headers['access-control-allow-origin']).toBeUndefined();

  const appRoute = await get(appOrigin + '/App.tsx', { Origin: appOrigin });
  expect(appRoute.status).toBe(200);
  expect(appRoute.headers['access-control-allow-origin']).toBe(appOrigin);

  // App route on the editor's loopback-IP origin redirects to localhost and strips CORS headers.
  const editorHostAppRoute = await get(origin + '/App.tsx', { Origin: appOrigin });
  expect(editorHostAppRoute.status).toBe(302);
  expect(editorHostAppRoute.location).toBe(`${appOrigin}/App.tsx`);
  expect(editorHostAppRoute.headers['access-control-allow-origin']).toBeUndefined();
});

test('standalone Glide isolates the editor shell on loopback IP from proxied app routes on localhost', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'glide-standalone-iso-'));
  fs.writeFileSync(path.join(root, 'App.tsx'), 'export const App = () => <main>A</main>;\n');
  const upstream = createServer((_req, res) => { res.writeHead(200, { 'Content-Type': 'text/html' }); res.end('<html><body>app</body></html>'); });
  await new Promise<void>(resolve => upstream.listen(0, '127.0.0.1', resolve));
  const targetPort = (upstream.address() as any).port as number;
  const glide = new GlideServer(0, targetPort, DEFAULT_CONFIG, root);
  await glide.start();
  const port = ((glide as any).server.address() as any).port as number;
  cleanups.push(() => { fs.rmSync(root, { recursive: true, force: true }); });
  cleanups.push(() => new Promise<void>(resolve => { upstream.closeAllConnections(); upstream.close(() => resolve()); }));
  cleanups.push(() => glide.stop());

  const origin = `http://127.0.0.1:${port}`;
  const app = `http://localhost:${port}`;

  // Editor shell asked for on "localhost" redirects to loopback IP without exposing the session token.
  const byName = await get(app + '/');
  expect(byName.status).toBe(302);
  expect(byName.location).toBe(`${origin}/`);
  expect(byName.body).not.toContain('token');

  // Editor shell on loopback IP serves the editor pointing its preview iframe to localhost.
  const shell = await get(origin + '/');
  expect(shell.status).toBe(200);
  expect(shell.body).toMatch(/appBase = window\.location\.protocol \+ ['"]\/\/localhost['"]/);

  // Proxied app routes requested on loopback IP redirect to localhost so app scripts cannot share the editor origin.
  const proxyOnIp = await get(origin + '/__glide_proxy__/');
  expect(proxyOnIp.status).toBe(302);
  expect(proxyOnIp.location).toBe(`${app}/__glide_proxy__/`);

  // Proxied app routes on localhost work normally.
  const proxyOnLocalhost = await get(app + '/__glide_proxy__/');
  expect(proxyOnLocalhost.status).toBe(200);
  expect(proxyOnLocalhost.body).toContain('app');

  // Editor WebSocket on localhost (app origin) is refused even with valid origin.
  await expect(open(app.replace('http', 'ws') + '/', app)).rejects.toThrow();
  await expect(open(origin.replace('http', 'ws') + '/', app)).rejects.toThrow();
});

test('real Vite server prints Glide URL after Vite Local line on localhost, respects base and host, and repeats on printUrls', async () => {
  const makeProject = (deps: Record<string, string>) => {
    const root = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'glide-vite-print-')));
    cleanups.push(() => fs.rmSync(root, { recursive: true, force: true }));
    fs.writeFileSync(path.join(root, 'package.json'), JSON.stringify({ name: 'test-app', dependencies: deps }));
    fs.writeFileSync(path.join(root, 'index.html'), '<html><head></head><body><script type="module" src="/App.tsx"></script></body></html>');
    fs.writeFileSync(path.join(root, 'App.tsx'), 'export const App = () => <main>A</main>;\n');
    return root;
  };

  // Default host (localhost) + non-root base
  const root1 = makeProject({ react: '^19.0.0' });
  const vite1 = await createViteServer({
    root: root1,
    base: '/sub/',
    configFile: false,
    logLevel: 'silent',
    optimizeDeps: { noDiscovery: true },
    plugins: [glideSourceStamping()],
    server: { port: 0 },
  });
  cleanups.push(() => vite1.close());
  const logs1: string[] = [];
  const infoSpy1 = vi.spyOn(vite1.config.logger, 'info').mockImplementation((msg: string) => {
    logs1.push(stripAnsi(String(msg)));
  });
  cleanups.push(() => infoSpy1.mockRestore());

  await vite1.listen();
  const port1 = (vite1.httpServer!.address() as any).port as number;
  vite1.printUrls();

  const localIdx = logs1.findIndex(line => line.includes('Local:'));
  const glideIdx = logs1.findIndex(line => line.includes('Glide:'));
  expect(localIdx).toBeGreaterThanOrEqual(0);
  expect(glideIdx).toBeGreaterThan(localIdx);
  expect(logs1[localIdx]).toContain(`http://localhost:${port1}/sub/`);
  expect(logs1[glideIdx]).toContain(`http://localhost:${port1}/__glide/`);
  expect(logs1[glideIdx]).not.toContain('/sub/__glide/');
  expect(logs1[glideIdx]).not.toContain('[::1]');
  expect(logs1[glideIdx]).toContain('React');

  // Re-calling printUrls (e.g. u + enter) prints Glide once more after Local
  logs1.length = 0;
  vite1.printUrls();
  expect(logs1.findIndex(line => line.includes('Glide:'))).toBeGreaterThan(
    logs1.findIndex(line => line.includes('Local:')),
  );

  // Explicit host 127.0.0.1 is matched by Glide
  const root2 = makeProject({});
  const vite2 = await createViteServer({
    root: root2,
    configFile: false,
    logLevel: 'silent',
    optimizeDeps: { noDiscovery: true },
    plugins: [glideSourceStamping()],
    server: { host: '127.0.0.1', port: 0 },
  });
  cleanups.push(() => vite2.close());
  const logs2: string[] = [];
  const infoSpy2 = vi.spyOn(vite2.config.logger, 'info').mockImplementation((msg: string) => {
    logs2.push(stripAnsi(String(msg)));
  });
  cleanups.push(() => infoSpy2.mockRestore());

  await vite2.listen();
  const port2 = (vite2.httpServer!.address() as any).port as number;
  vite2.printUrls();
  const glideLine2 = logs2.find(line => line.includes('Glide:'))!;
  expect(glideLine2).toContain(`http://127.0.0.1:${port2}/__glide/`);
});

test('Vite plugin leaves stdin untouched without bindCLIShortcuts, merges g safely, and respects editor: false & attach errors', async () => {
  const root = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'glide-vite-shortcuts-')));
  cleanups.push(() => fs.rmSync(root, { recursive: true, force: true }));
  fs.writeFileSync(path.join(root, 'index.html'), '<html><head></head><body></body></html>');

  const listenersBefore = process.stdin.listenerCount('data') + process.stdin.listenerCount('keypress');
  const viteDisabled = await createViteServer({
    root,
    configFile: false,
    logLevel: 'silent',
    optimizeDeps: { noDiscovery: true },
    plugins: [glideSourceStamping({ editor: false })],
    server: { host: '127.0.0.1', port: 0 },
  });
  cleanups.push(() => viteDisabled.close());
  const disabledLogs: string[] = [];
  const spyDisabled = vi.spyOn(viteDisabled.config.logger, 'info').mockImplementation((msg: string) => {
    disabledLogs.push(stripAnsi(String(msg)));
  });
  cleanups.push(() => spyDisabled.mockRestore());
  await viteDisabled.listen();
  viteDisabled.printUrls();
  expect(disabledLogs.some(line => line.includes('Glide:'))).toBe(false);
  expect(process.stdin.listenerCount('data') + process.stdin.listenerCount('keypress')).toBe(listenersBefore);

  // Mock bindCLIShortcuts wrapping: merges g without dropping existing shortcuts, respects user-provided g
  const plugin = glideSourceStamping() as any;
  await plugin.configResolved({ command: 'serve', root });
  const http = createServer();
  await new Promise<void>(resolve => http.listen(0, '127.0.0.1', resolve));
  cleanups.push(() => new Promise<void>(resolve => { http.closeAllConnections(); http.close(() => resolve()); }));

  const recordedShortcuts: any[] = [];
  const customAction = vi.fn();
  const mockServer: any = {
    httpServer: http,
    middlewares: { use() {} },
    config: { server: { port: 0 }, logger: { info() {}, warn() {}, error() {} } },
    printUrls() {},
    bindCLIShortcuts(opts?: any) {
      recordedShortcuts.push(opts?.customShortcuts ?? []);
    },
  };
  const stopSpy = vi.spyOn(GlideServer.prototype, 'attach').mockResolvedValueOnce(() => {});
  cleanups.push(() => stopSpy.mockRestore());
  plugin.configureServer(mockServer);
  await new Promise(resolve => setTimeout(resolve, 20));
  mockServer.bindCLIShortcuts({ print: false, customShortcuts: [{ key: 'x', description: 'extra', action() {} }] });
  expect(recordedShortcuts[0].map((s: any) => s.key)).toEqual(['g', 'x']);

  mockServer.bindCLIShortcuts({ print: false, customShortcuts: [{ key: 'g', description: 'user g', action: customAction }] });
  expect(recordedShortcuts[1]).toHaveLength(1);
  expect(recordedShortcuts[1][0].action).toBe(customAction);

  // A subsequent Vite CLI call with empty customShortcuts does not overwrite the earlier plugin's 'g' shortcut.
  mockServer.bindCLIShortcuts({ print: true, customShortcuts: [] });
  expect(recordedShortcuts[2]).toEqual([]);
  await plugin.closeBundle();

  // Attach failure prints unavailable error instead of dead URL, and g + enter logs unavailable instead of opening browser.
  const pluginFail = glideSourceStamping() as any;
  await pluginFail.configResolved({ command: 'serve', root });
  const failAttach = vi.spyOn(GlideServer.prototype, 'attach').mockRejectedValueOnce(new Error('boom attach'));
  cleanups.push(() => failAttach.mockRestore());
  const errors: string[] = [];
  const infos: string[] = [];
  let failShortcuts: any[] = [];
  const failServer: any = {
    httpServer: http,
    middlewares: { use() {} },
    config: {
      server: { port: 0 },
      logger: {
        info(m: string) { infos.push(stripAnsi(String(m))); },
        warn() {},
        error(m: string) { errors.push(stripAnsi(String(m))); },
      },
    },
    printUrls() {},
    bindCLIShortcuts(opts?: any) {
      failShortcuts = opts?.customShortcuts ?? [];
    },
  };
  pluginFail.configureServer(failServer);
  await new Promise(resolve => setTimeout(resolve, 20));
  failServer.printUrls();
  expect(infos.some(m => m.includes('Glide:'))).toBe(false);
  expect(errors.some(m => m.includes('Glide editor unavailable: boom attach'))).toBe(true);
  errors.length = 0;
  failServer.bindCLIShortcuts({ print: false, customShortcuts: [] });
  const gShortcut = failShortcuts.find(s => s.key === 'g');
  expect(gShortcut).toBeDefined();
  gShortcut.action(failServer);
  expect(errors.some(m => m.includes('Glide editor unavailable: boom attach'))).toBe(true);

  // Programmatic hosts (e.g. Astro) that listen without calling printUrls still emit the Glide URL once.
  const viteNoPrintUrls = await createViteServer({
    root,
    configFile: false,
    logLevel: 'silent',
    optimizeDeps: { noDiscovery: true },
    plugins: [glideSourceStamping()],
    server: { host: '127.0.0.1', port: 0 },
  });
  cleanups.push(() => viteNoPrintUrls.close());
  const fallbackLogs: string[] = [];
  const spyFallback = vi.spyOn(viteNoPrintUrls.config.logger, 'info').mockImplementation((msg: string) => {
    fallbackLogs.push(stripAnsi(String(msg)));
  });
  cleanups.push(() => spyFallback.mockRestore());
  await viteNoPrintUrls.listen();
  await new Promise(resolve => setTimeout(resolve, 350));
  const fallbackPort = (viteNoPrintUrls.httpServer!.address() as any).port as number;
  expect(fallbackLogs.filter(m => m.includes('Glide:'))).toHaveLength(1);
  expect(fallbackLogs.find(m => m.includes('Glide:'))).toContain(`http://127.0.0.1:${fallbackPort}/__glide/`);
});
