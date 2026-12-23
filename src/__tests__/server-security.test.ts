import { afterEach, expect, test } from 'vitest';
import WebSocket from 'ws';
import { GlideServer } from '../../packages/server/src/ws-server.js';
import { connectLocal } from './ws-client.js';
import * as fs from 'node:fs';
import * as path from 'node:path';
import * as os from 'node:os';
import { request } from 'node:http';

let server: GlideServer;
const port = 7983;
afterEach(async () => { await server?.stop(); });

test('rejects outside files on every structural mutation route before reading or writing', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'glide-outside-'));
  const file = path.join(root, 'App.tsx');
  const source = 'const App = () => <div><span>A</span><span>B</span></div>;';
  fs.writeFileSync(file, source);
  try {
    server = new GlideServer(port);
    await server.start();
    const client = await connectLocal(port);
    for (const type of ['insert', 'reorder', 'reparent', 'group', 'ungroup', 'arrange']) {
      const response = new Promise<any>(resolve => client.once('message', data => resolve(JSON.parse(String(data)))));
      client.send(JSON.stringify({ type, file, transactionId: `escape-${type}`, expectedDigest: 'not-used',
        targetId: `${file}:1:19`, sourceId: `${file}:1:19`, groupId: `${file}:1:19`, parentId: `${file}:1:19`,
        elementType: 'rectangle', selectedIds: [`${file}:1:19`] }));
      expect(await response).toMatchObject({ type: 'status', success: false, error: expect.stringContaining('INVALID_PATH') });
      expect(fs.readFileSync(file, 'utf8')).toBe(source);
    }
    client.close();
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
}, 15000);

test('binds only to loopback and rejects a foreign Host header', async () => {
  server = new GlideServer(port);
  await server.start();
  expect((server as any).server.address().address).toBe('127.0.0.1');
  const client = new WebSocket(`ws://127.0.0.1:${port}`, { headers: { Host: `untrusted.example:${port}` } });
  const outcome = await new Promise<string>(resolve => {
    client.on('open', () => resolve('open'));
    client.on('error', () => resolve('rejected'));
  });
  client.terminate();
  expect(outcome).toBe('rejected');
});

test('closes an oversized message without reaching callbacks', async () => {
  server = new GlideServer(port);
  let calls = 0;
  server.onEdit(() => { calls++; });
  await server.start();
  const client = await connectLocal(port);
  const closed = new Promise<number>(resolve => client.once('close', resolve));
  client.send('x'.repeat(256 * 1024 + 1));
  expect(await closed).toBe(1009);
  expect(calls).toBe(0);
});

test('does not send broadcasts before authentication', async () => {
  server = new GlideServer(port);
  await server.start();
  const client = new WebSocket(`ws://127.0.0.1:${port}`);
  await new Promise<void>(resolve => client.once('open', resolve));
  const received: unknown[] = [];
  client.on('message', value => received.push(value));
  server.broadcast({ type: 'tree', file: 'private.tsx' });
  client.send(JSON.stringify({ type: 'hello', token: 'wrong' }));
  await new Promise<void>(resolve => client.once('close', () => resolve()));
  expect(received).toHaveLength(1);
  expect(String(received[0])).toContain('UNAUTHORIZED');
});

test('rejects an untrusted browser origin during upgrade', async () => {
  server = new GlideServer(port);
  await server.start();
  const client = new WebSocket(`ws://127.0.0.1:${port}`, { origin: 'https://untrusted.example' });
  const outcome = await new Promise<string>(resolve => {
    client.on('open', () => resolve('open'));
    client.on('error', () => resolve('rejected'));
  });
  client.terminate();
  expect(outcome).toBe('rejected');
});

test('blocks mutation callbacks before a session handshake', async () => {
  server = new GlideServer(port);
  let calls = 0;
  server.onEdit(() => { calls++; });
  await server.start();
  const client = new WebSocket(`ws://127.0.0.1:${port}`);
  await new Promise<void>(resolve => client.on('open', resolve));
  const response = new Promise<any>(resolve => client.once('message', data => resolve(JSON.parse(String(data)))));
  client.send(JSON.stringify({ type: 'edit', file: 'src/App.tsx', line: 1, column: 1, change: { type: 'text', value: 'Unsafe' } }));
  expect((await response).success).toBe(false);
  expect(calls).toBe(0);
  client.terminate();
});

import { trustedRequest } from '../../packages/server/src/session-security.js';
import { getEditorHTML } from '../../packages/overlay/src/editor-html.js';
import { DEFAULT_CONFIG } from '../../packages/core/src/index.js';
import { declarations, fakeElement, parsedMarkup, renderLayers, run } from './editor-script.js';

test('a dev server over TLS accepts its own https origin and still refuses others', () => {
  const req = (origin: string, encrypted: boolean) =>
    ({ headers: { host: 'localhost:5173', origin }, socket: { encrypted } }) as any;
  expect(trustedRequest(req('https://localhost:5173', true), 5173)).toBe(true);
  expect(trustedRequest(req('http://localhost:5173', false), 5173)).toBe(true);
  expect(trustedRequest(req('https://localhost:5173', false), 5173)).toBe(false);
  expect(trustedRequest(req('https://evil.test', true), 5173)).toBe(false);
});

test('resolve_component and open_component stay contained inside projectRoot and ignore process.cwd()', async () => {
  const outer = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'glide-contain-')));
  const project = path.join(outer, 'project');
  fs.mkdirSync(project, { recursive: true });
  fs.writeFileSync(path.join(outer, 'Secret.tsx'), 'export function Secret() { return <div />; }\n');
  fs.writeFileSync(path.join(project, 'App.tsx'), "import { Secret } from '../Secret';\nexport const App = () => <Secret />;\n");
  try {
    server = new GlideServer(port, 5173, undefined, project);
    await server.start();
    const client = await connectLocal(port);

    // 1. Relative file that exists in process.cwd() (package.json) does NOT exist in projectRoot.
    const openCwd = new Promise<any>(resolve => client.once('message', d => resolve(JSON.parse(String(d)))));
    client.send(JSON.stringify({ type: 'open_component', file: 'package.json', line: 1, column: 1 }));
    expect(await openCwd).toMatchObject({ type: 'open_component_status', success: false });

    // 2. resolve_component following relative import outside projectRoot must not disclose/open outer file.
    const resolveOut = new Promise<any>(resolve => client.once('message', d => resolve(JSON.parse(String(d)))));
    client.send(JSON.stringify({ type: 'resolve_component', file: 'App.tsx', componentName: 'Secret', openInEditor: false }));
    expect(await resolveOut).toMatchObject({ type: 'resolved_component', success: false });

    // 3. git-branch-create in a temp project with no .git must fail instead of falling back to process.cwd()!
    const gitOut = new Promise<any>(resolve => client.once('message', d => resolve(JSON.parse(String(d)))));
    client.send(JSON.stringify({ type: 'git-branch-create', branchName: 'glide-should-not-create-in-cwd' }));
    expect(await gitOut).toMatchObject({ type: 'git-status', success: false, action: 'create' });

    client.close();
  } finally {
    fs.rmSync(outer, { recursive: true, force: true });
  }
});

// Breaks out of a double-quoted attribute, a single-quoted one, and text content.
const payload = `x" onfocus="alert(1)" autofocus x="'<img src=x onerror=alert(2)>&`;
const injected = (html: string) => parsedMarkup(html)
  .filter(element => element.name === 'img' || Object.keys(element.attributes).some(name => name.startsWith('on') || name === 'autofocus'));

test('escapeHtml escapes every character that can end an attribute or open a tag', () => {
  const escapeHtml = run(`${declarations('escapeHtml')}\nescapeHtml`, {}) as (value: unknown) => string;
  expect(escapeHtml(payload)).toBe('x&quot; onfocus=&quot;alert(1)&quot; autofocus x=&quot;&#039;&lt;img src=x onerror=alert(2)&gt;&amp;');
});

test('a Layers row built from a hostile node keeps its id, name, text, and class inert', () => {
  const { row } = renderLayers([{ id: payload, name: `C${payload}`, text: payload, className: payload, children: [] }]);
  const html = row(payload).innerHTML;
  expect(injected(html)).toEqual([]);
  // Edit, lock, and eye each carry the exact id back, so nothing was dropped to look safe.
  expect(parsedMarkup(html).map(element => element.attributes['data-node-id']).filter(Boolean)).toEqual([payload, payload, payload]);
  expect(parsedMarkup(html).find(element => element.attributes.class?.includes('jump-btn'))?.attributes['data-component-name']).toBe(`C${payload}`);
});

test('a comment card built from a hostile comment keeps its id, author, tag, text, and note inert', () => {
  const created: any[] = [];
  const container = fakeElement();
  run(`${declarations('escapeHtml', 'renderComments')}\nrenderComments();`, {
    document: {
      getElementById: (id: string) => (id === 'comments-container' ? container : null),
      createElement: () => { const element = fakeElement(); created.push(element); return element; },
    },
    canvasComments: [{ id: payload, author: payload, tag: payload, text: payload, kind: 'request', done: { note: payload }, x: 0, y: 0 }],
    activeCommentId: payload, pendingStampRemaps: [], currentFile: 'src/App.tsx',
  });
  const card = created.find(element => element.className === 'comment-card').innerHTML;
  expect(injected(card)).toEqual([]);
  expect(parsedMarkup(card).find(element => element.attributes.class?.includes('comment-resolve-btn'))?.attributes['data-id']).toBe(payload);
});

test('standalone editor assets are served on 127.0.0.1 only and return 404 on localhost', async () => {
  server = new GlideServer(port);
  await server.start();
  const get = (host: string, pathname: string) => new Promise<{ status: number }>((resolve, reject) => {
    const req = request({ host: '127.0.0.1', port, path: pathname, headers: { Host: `${host}:${port}`, Connection: 'close' } }, res => {
      res.resume();
      res.on('end', () => resolve({ status: res.statusCode! }));
    });
    req.on('error', reject);
    req.end();
  });
  expect((await get('127.0.0.1', '/__glide_assets__/lucide.js')).status).toBe(200);
  expect((await get('localhost', '/__glide_assets__/lucide.js')).status).toBe(404);
  const readBoot = (cfg: typeof DEFAULT_CONFIG) => {
    const html = getEditorHTML(cfg, 't');
    const raw = html.match(/<script id="__glide_boot__" type="application\/json">([\s\S]*?)<\/script>/)![1];
    return run(`JSON.parse(raw)`, { raw }) as { localOnly: boolean };
  };
  expect(readBoot(DEFAULT_CONFIG).localOnly).toBe(true);
  expect(readBoot({ ...DEFAULT_CONFIG, remoteAccess: { allowedHosts: ['dev.example'], allowedOrigins: ['http://dev.example'] } }).localOnly).toBe(false);
});
