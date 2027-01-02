import { afterEach, expect, test, vi } from 'vitest';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import * as http from 'node:http';
import { pathToFileURL } from 'node:url';
import { handleMcp, parseReference } from '../../packages/server/src/mcp.js';
import { MutationService, contentDigest } from '../../packages/server/src/mutation-service.js';
import { ProjectPaths } from '../../packages/server/src/project-paths.js';
import { GlideServer } from '../../packages/server/src/ws-server.js';
import { offlineMcpReply, MCP_TOOLS } from '../../packages/core/src/mcp-tools.js';
import { DEFAULT_CONFIG } from '../../packages/core/src/config.js';
import { connectLocal } from './ws-client.js';

const roots: string[] = [];
let server: GlideServer | undefined;
afterEach(async () => {
  await server?.stop(); server = undefined;
  for (const root of roots.splice(0)) fs.rmSync(root, { recursive: true, force: true });
});
function project(code = 'const App = () => (\n  <main>\n    <h1 className="text-lg">Hi</h1>\n  </main>\n);\n') {
  const root = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'glide-mcp-')));
  roots.push(root);
  fs.writeFileSync(path.join(root, 'package.json'), JSON.stringify({ dependencies: { react: '19' } }));
  fs.writeFileSync(path.join(root, 'App.tsx'), code);
  const ctx = { paths: new ProjectPaths(root), mutations: new MutationService(root), entryFile: () => path.join(root, 'App.tsx'),
    lastRead: new Map<string, string>(),
    askEditor: async () => { throw new Error('NO_EDITOR: Open the Glide editor so the agent can see the live page.'); } };
  return { root, ctx, read: () => fs.readFileSync(path.join(root, 'App.tsx'), 'utf8') };
}
const call = async (ctx: any, name: string, args: unknown = {}) => {
  const reply: any = await handleMcp({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }, ctx);
  return { error: !!reply.result.isError, text: reply.result.content[0].text as string, data: reply.result.isError ? null : JSON.parse(reply.result.content[0].text) };
};

test('speaks MCP: initialize, tools/list, notifications and unknown methods', async () => {
  const { ctx } = project();
  const init: any = await handleMcp({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-03-26' } }, ctx as any);
  expect(init.result).toMatchObject({ protocolVersion: '2025-03-26', capabilities: { tools: {} }, serverInfo: { name: 'glide' } });
  expect(await handleMcp({ jsonrpc: '2.0', method: 'notifications/initialized' }, ctx as any)).toBeNull();
  const list: any = await handleMcp([{ jsonrpc: '2.0', id: 2, method: 'tools/list' }, { jsonrpc: '2.0', method: 'notifications/x' }], ctx as any);
  expect(list).toHaveLength(1);
  expect(list[0].result.tools.map((tool: any) => tool.name)).toEqual(MCP_TOOLS.map(tool => tool.name));
  expect(await handleMcp({ jsonrpc: '2.0', id: 3, method: 'resources/list' }, ctx as any)).toMatchObject({ error: { code: -32601 } });
});

test('reads the tree and an element, then edits through the safe write path', async () => {
  const { ctx, read } = project();
  const tree = await call(ctx, 'get_tree', { file: 'App.tsx' });
  const heading = tree.data.elements[0].children[0];
  expect(heading).toMatchObject({ name: 'h1', source: 'App.tsx:3:5', className: 'text-lg' });
  const source = await call(ctx, 'get_source', { source: heading.source });
  expect(source.data).toMatchObject({ code: '<h1 className="text-lg">Hi</h1>', digest: contentDigest(read()) });
  // No Tailwind theme in this project, so styles are written inline, like the editor would.
  const styled = await call(ctx, 'update_styles', { source: heading.source, styles: { color: '#ff0000' }, expectedDigest: source.data.digest });
  expect(styled.error, styled.text).toBe(false);
  expect(read()).toMatch(/color: "#ff0000"/);
  expect((await call(ctx, 'set_text', { source: heading.source, text: 'Hello' })).error).toBe(false);
  expect(read()).toContain('>Hello</h1>');
});

test('an edit without a version uses the one the agent last read, never the one on disk now', async () => {
  const { root, ctx, read } = project('const App = () => (\n  <main>\n    <h1>Hi</h1>\n    <p>Body</p>\n    <p>Foot</p>\n  </main>\n);\n');
  const file = path.join(root, 'App.tsx');
  // The user saves a line above the element between the agent's read and its edit.
  for (const readTool of [{ name: 'get_source', args: { source: 'App.tsx:4:5' } }, { name: 'get_tree', args: { file: 'App.tsx' } }]) {
    const before = read();
    expect((await call(ctx, readTool.name, readTool.args)).error).toBe(false);
    fs.writeFileSync(file, before.replace('    <h1>', '    <nav>Menu</nav>\n    <h1>'));
    const saved = read();
    const refused = await call(ctx, 'update_styles', { source: 'App.tsx:4:5', styles: { width: '9px' } });
    // Its old position holds another element now, so reading that again would send the retry to the wrong one.
    expect(refused.text).toMatch(/STALE_NODE.*get_tree/s);
    expect(refused.text).not.toMatch(/get_source/);
    expect(read()).toBe(saved);
    fs.writeFileSync(file, before);
  }
  // Its own edits keep working in a row while no element moves, and stop once one does.
  expect((await call(ctx, 'get_tree', { file: 'App.tsx' })).error).toBe(false);
  expect((await call(ctx, 'set_text', { source: 'App.tsx:4:5', text: 'One' })).error).toBe(false);
  expect((await call(ctx, 'set_text', { source: 'App.tsx:5:5', text: 'Two' })).error).toBe(false);
  expect((await call(ctx, 'delete_element', { source: 'App.tsx:3:5' })).error).toBe(false);
  expect((await call(ctx, 'set_text', { source: 'App.tsx:4:5', text: 'Three' })).text).toMatch(/STALE_NODE/);
  expect(read()).toContain('<p>One</p>');
  expect(read()).toContain('<p>Two</p>');
  // The tree gives it the new place.
  expect((await call(ctx, 'get_tree', { file: 'App.tsx' })).data.elements[0].children[0]).toMatchObject({ text: 'One', source: 'App.tsx:3:5' });
  expect((await call(ctx, 'set_text', { source: 'App.tsx:3:5', text: 'Three' })).error).toBe(false);
  expect(read()).toContain('<p>Three</p>');
});

test('edit refusals come back as readable tool errors', async () => {
  const { ctx, root } = project();
  const stale = await call(ctx, 'update_styles', { source: 'App.tsx:3:5', styles: { color: 'red' }, expectedDigest: 'old' });
  expect(stale).toMatchObject({ error: true });
  expect(stale.text).toMatch(/STALE_DIGEST.*get_tree/s);
  expect((await call(ctx, 'get_source', { source: 'App.tsx:99:1' })).text).toMatch(/INVALID_TARGET/);
  fs.writeFileSync(path.join(root, 'Broken.tsx'), 'const a = <p>');
  expect((await call(ctx, 'get_source', { source: 'Broken.tsx:1:11' })).text).toMatch(/Unexpected token/);
  expect((await call(ctx, 'get_source', { source: '../outside.tsx:1:1' })).error).toBe(true);
  expect((await call(ctx, 'get_selection')).text).toMatch(/NO_EDITOR/);
  expect(() => parseReference('App.tsx')).toThrow(/INVALID_TARGET/);
  // A missing text is a mistake, not a request to empty the element.
  expect((await call(ctx, 'set_text', { source: 'App.tsx:3:5' })).text).toMatch(/text is a string/);
});

test('template source returns exact element slices across HTML, Vue, Svelte, and Astro, and a saved edit is announced', async () => {
  const { root, ctx } = project();
  fs.writeFileSync(path.join(root, 'index.html'), '<main>\n  <p>Hi</p>\n  <p>Other</p>\n</main>\n');
  fs.writeFileSync(path.join(root, 'App.vue'), '<template>\n  <section><span>Vue</span></section>\n</template>\n');
  fs.writeFileSync(path.join(root, 'App.svelte'), '<article><b>Svelte</b></article>\n');
  fs.writeFileSync(path.join(root, 'Page.astro'), '---\nconst x = 1;\n---\n<footer>Astro</footer>\n');
  fs.writeFileSync(path.join(root, 'styles.css'), '.a { color: red; }\n.b { color: blue; }\n');

  const html = await call(ctx, 'get_source', { source: 'index.html:2:3' });
  expect(html.data).toMatchObject({ source: 'index.html:2:3', code: '<p>Hi</p>' });
  expect(html.data.excerpt).toBeUndefined();

  const vue = await call(ctx, 'get_source', { source: 'App.vue:2:3' });
  expect(vue.data).toMatchObject({ source: 'App.vue:2:3', code: '<section><span>Vue</span></section>' });
  expect(vue.data.excerpt).toBeUndefined();

  const svelte = await call(ctx, 'get_source', { source: 'App.svelte:1:1' });
  expect(svelte.data).toMatchObject({ source: 'App.svelte:1:1', code: '<article><b>Svelte</b></article>' });
  expect(svelte.data.excerpt).toBeUndefined();

  const astro = await call(ctx, 'get_source', { source: 'Page.astro:4:1' });
  expect(astro.data).toMatchObject({ source: 'Page.astro:4:1', code: '<footer>Astro</footer>' });
  expect(astro.data.excerpt).toBeUndefined();

  expect((await call(ctx, 'get_source', { source: 'App.vue:99:1' })).text).toMatch(/INVALID_TARGET/);

  const css = await call(ctx, 'get_source', { source: 'styles.css:1:1' });
  expect(css.data).toMatchObject({ excerpt: { fromLine: 1, toLine: 3 } });

  const committed: string[] = [];
  const edited = await call({ ...ctx, committed: (files: string[]) => committed.push(...files.map(file => path.basename(file))) }, 'set_text', { source: 'App.tsx:3:5', text: 'Yo' });
  expect(edited.error, edited.text).toBe(false);
  expect(committed).toEqual(['App.tsx']);
});

test('the HTTP endpoint needs the run-file token and refuses browsers', async () => {
  const { root } = project();
  server = new GlideServer(7984, 5173, DEFAULT_CONFIG, root);
  await server.start();
  const run = JSON.parse(fs.readFileSync(path.join(root, 'node_modules/.cache/glide/mcp.json'), 'utf8'));
  expect(run.url).toBe('http://127.0.0.1:7984/__glide/mcp');
  const post = (headers: Record<string, string>) => fetch(run.url, { method: 'POST', headers: { 'content-type': 'application/json', ...headers },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' }) });
  expect((await post({})).status).toBe(401);
  expect((await post({ authorization: 'Bearer nope' })).status).toBe(401);
  expect((await post({ authorization: `Bearer ${run.token}`, origin: 'http://127.0.0.1:7984' })).status).toBe(403);
  const ok = await post({ authorization: `Bearer ${run.token}` });
  expect(ok.status).toBe(200);
  expect((await ok.json()).result.tools.length).toBe(MCP_TOOLS.length);
  // A character split across two network chunks arrives whole.
  const body = Buffer.from(JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'set_text', arguments: { source: 'App.tsx:3:5', text: 'Café' } } }));
  const split = body.indexOf(Buffer.from('é')) + 1;
  const status = await new Promise<number>((resolve, reject) => {
    const request = http.request(run.url, { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${run.token}` } },
      response => { response.resume(); resolve(response.statusCode!); });
    request.on('error', reject);
    request.write(body.subarray(0, split));
    setTimeout(() => request.end(body.subarray(split)), 50);
  });
  expect(status).toBe(200);
  expect(fs.readFileSync(path.join(root, 'App.tsx'), 'utf8')).toContain('>Café</h1>');
  await server.stop(); server = undefined;
  expect(fs.existsSync(path.join(root, 'node_modules/.cache/glide/mcp.json'))).toBe(false);
}, 15000);

test('capture_screenshot returns an image, and both live tools refuse without an editor', async () => {
  const { ctx } = project();
  expect((await call(ctx, 'capture_screenshot')).text).toMatch(/NO_EDITOR/);
  expect((await call(ctx, 'inspect_element', { source: 'App.tsx:3:5' })).text).toMatch(/NO_EDITOR/);
  expect((await call(ctx, 'inspect_element', {})).text).toMatch(/INVALID_TARGET/);
  const png = 'iVBORw0KGgo=';
  const seeing = { ...ctx, askEditor: async (query: string) => query === 'screenshot'
    ? { image: png, mimeType: 'image/png', file: 'App.tsx:3:5', label: 'h1', width: 120, height: 40 }
    : { source: 'App.tsx:3:5', box: { x: 1, y: 2, width: 3, height: 4 }, styles: { display: 'block' }, childCount: 0 } };
  const reply: any = await handleMcp({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'capture_screenshot', arguments: { source: 'App.tsx:3:5' } } }, seeing as any);
  expect(reply.result.isError).toBeUndefined();
  expect(reply.result.content[0]).toEqual({ type: 'image', data: png, mimeType: 'image/png' });
  expect(JSON.parse(reply.result.content[1].text)).toMatchObject({ file: 'App.tsx:3:5', label: 'h1', width: 120, height: 40 });
  expect((await call(seeing, 'inspect_element', { source: 'App.tsx:3:5' })).data).toMatchObject({ childCount: 0, box: { width: 3 } });
  const broken = { ...ctx, askEditor: async () => ({ error: 'The capture failed. A cross-origin image can block the canvas.' }) };
  expect((await call(broken, 'capture_screenshot')).text).toMatch(/cross-origin/);
});

test.each([false, true])('open editors hear of the step an agent edit made, then what it moved, then the new tree (history update lost: %s)', async lost => {
  const { root } = project();
  const file = path.join(root, 'App.tsx'), before = fs.readFileSync(file, 'utf8');
  server = new GlideServer(7996, 5173, DEFAULT_CONFIG, root);
  await server.start();
  const run = JSON.parse(fs.readFileSync(path.join(root, 'node_modules/.cache/glide/mcp.json'), 'utf8'));
  const editor = await connectLocal(7996);
  if (lost) {
    const broadcast = server.broadcast.bind(server);
    vi.spyOn(server, 'broadcast').mockImplementation(message => { if (message.type === 'HISTORY_UPDATE') throw new Error('closed'); broadcast(message); });
  }
  const messages: any[] = [];
  const tree = new Promise<any>(resolve => editor.on('message', data => {
    const message = JSON.parse(String(data));
    messages.push(message);
    if (message.type === 'tree') resolve(message);
  }));
  // The next variant starts a server on the same port, and must not get this connection.
  const reply = await fetch(run.url, { method: 'POST', headers: { connection: 'close', 'content-type': 'application/json', authorization: `Bearer ${run.token}` },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'delete_element', arguments: { source: 'App.tsx:3:5' } } }) });
  expect((await reply.json()).result.isError).toBeUndefined();
  const { digest } = await tree;
  const order = messages.map(message => message.type).filter(type => ['HISTORY_UPDATE', 'source-saved', 'tree'].includes(type));
  expect(order).toEqual([...(lost ? [] : ['HISTORY_UPDATE']), 'source-saved', 'tree']);
  const update = messages.find(message => message.type === 'HISTORY_UPDATE');
  if (!lost) expect(update.stack[update.currentIndex]).toMatchObject({
    diffs: [{ before, after: fs.readFileSync(file, 'utf8') }], deletedSourceIds: expect.arrayContaining([expect.stringMatching(/App\.tsx:3:5$/)]),
  });
  expect(messages.find(message => message.type === 'source-saved')).toMatchObject({
    actor: 'agent', success: true, changedFiles: [{ relativePath: 'App.tsx', oldDigest: contentDigest(before), newDigest: digest }],
    deletedSourceIds: expect.arrayContaining([expect.stringMatching(/App\.tsx:3:5$/)]),
  });
  editor.close();
}, 15000);

test('a fake editor returns the screenshot through agent-query', async () => {
  const { root } = project();
  server = new GlideServer(7991, 5173, DEFAULT_CONFIG, root);
  await server.start();
  const editor = await connectLocal(7991);
  const asked = new Promise<any>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('The editor was not asked.')), 3000);
    editor.on('message', data => {
      const message = JSON.parse(String(data));
      if (message.type !== 'agent-query') return;
      clearTimeout(timer);
      resolve(message);
    });
  });
  const run = JSON.parse(fs.readFileSync(path.join(root, 'node_modules/.cache/glide/mcp.json'), 'utf8'));
  const pending = fetch(run.url, { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${run.token}` },
    body: JSON.stringify({ jsonrpc: '2.0', id: 4, method: 'tools/call', params: { name: 'capture_screenshot', arguments: { source: 'App.tsx:3:5', scale: 2 } } }) });
  const query = await asked;
  expect(query).toMatchObject({ query: 'screenshot', payload: { source: 'App.tsx:3:5', scale: 2 } });
  editor.send(JSON.stringify({ type: 'agent-query-result', id: query.id, result: {
    image: 'iVBORw0KGgo=', mimeType: 'image/png', file: 'App.tsx:3:5', label: 'h1', width: 1568, height: 400 } }));
  const reply: any = await (await pending).json();
  expect(reply.result.content[0]).toEqual({ type: 'image', data: 'iVBORw0KGgo=', mimeType: 'image/png' });
  expect(JSON.parse(reply.result.content[1].text).width).toBe(1568);
  editor.close();
  await server.stop(); server = undefined;
}, 15000);

test('without a running Glide, `glide mcp` still lists the tools', () => {
  expect(offlineMcpReply({ jsonrpc: '2.0', id: 1, method: 'tools/list' }, '2.0.4', '/p')).toMatchObject({ result: { tools: MCP_TOOLS } });
  expect(offlineMcpReply({ jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'get_tree' } }, '2.0.4', '/p'))
    .toMatchObject({ result: { isError: true } });
  expect(offlineMcpReply({ jsonrpc: '2.0', method: 'notifications/initialized' }, '2.0.4', '/p')).toBeNull();
});

test('agents can set attributes, retag into links, duplicate, move, extract and read the guide', async () => {
  const { ctx, read } = project('const App = () => (\n  <main>\n    <section>\n      <div>Go</div>\n    </section>\n    <aside />\n  </main>\n);\n');
  expect((await call(ctx, 'set_attribute', { source: 'App.tsx:4:7', name: 'title', value: 'Start' })).error).toBe(false);
  expect(read()).toContain('<div title="Start">Go</div>');
  expect((await call(ctx, 'set_attribute', { source: 'App.tsx:4:7', name: 'href', value: 'javascript:alert(1)' })).text).toMatch(/INVALID_PROP/);
  const link = await call(ctx, 'retag', { source: 'App.tsx:4:7', tag: 'a', attributes: { href: '/pricing' } });
  expect(link.error, link.text).toBe(false);
  expect(read()).toContain('<a title="Start" href="/pricing">Go</a>');
  expect((await call(ctx, 'duplicate_element', { source: 'App.tsx:4:7' })).error).toBe(false);
  expect(read().match(/>Go<\/a>/g)).toHaveLength(2);
  const tree = await call(ctx, 'get_tree', { file: 'App.tsx' });
  const aside = tree.data.elements[0].children.find((node: any) => node.name === 'aside');
  const moved = await call(ctx, 'move_element', { source: 'App.tsx:4:7', parent: aside.source });
  expect(moved.error, moved.text).toBe(false);
  expect(read()).toMatch(/<aside>\s*<a /);
  const after = await call(ctx, 'get_tree', { file: 'App.tsx' });
  const section = after.data.elements[0].children.find((node: any) => node.name === 'section');
  expect((await call(ctx, 'extract_component', { source: section.source, name: 'Hero' })).error).toBe(false);
  expect(read()).toContain('function Hero()');
  expect((await call(ctx, 'get_guide')).text).toMatch(/literal/);
});

test('agents build a section from static markup', async () => {
  const { ctx, read } = project();
  const tree = await call(ctx, 'get_tree', { file: 'App.tsx' });
  const main = tree.data.elements[0];
  const added = await call(ctx, 'insert_markup', { source: main.source, markup: '<section className="p-8"><h2>Pricing</h2></section>' });
  expect(added.error, added.text).toBe(false);
  expect(read()).toMatch(/<h1 className="text-lg">Hi<\/h1>\s*<section className="p-8">\s*<h2>Pricing<\/h2>/);
  expect((await call(ctx, 'insert_markup', { source: main.source, markup: '<Card />' })).text).toMatch(/not an element Glide inserts/);
});

test('parseReference parses remapped references with trailing all-digit hashes and Windows drive paths', () => {
  expect(parseReference('src/App.vue:5:3:00000000')).toEqual({ file: 'src/App.vue', line: 5, column: 3 });
  expect(parseReference('C:/repo/src/App.tsx:12:5:deadbeef')).toEqual({ file: 'C:/repo/src/App.tsx', line: 12, column: 5 });
  expect(() => parseReference('src/App.tsx:0:1')).toThrow(/INVALID_TARGET/);
});

test('a live tool refuses a supplied source that is not a reference, and sends both spellings once', async () => {
  const { ctx } = project();
  const asked: unknown[] = [];
  const absolute = `${path.resolve(ctx.paths.root, 'App.tsx').split(path.sep).join('/')}:3:5`;
  const live = { ...ctx, askEditor: async (query: string, payload: any) => {
    asked.push(payload?.sources);
    if (!payload?.sources?.includes(absolute)) return { error: 'INVALID_TARGET: No element on the page has that source.' };
    return query === 'screenshot' ? { image: 'iVBORw0KGgo=', mimeType: 'image/png', width: 1, height: 1 } : { source: absolute, box: {}, styles: {}, childCount: 0 };
  } };
  expect((await call(live, 'capture_screenshot', { source: '' })).text).toMatch(/INVALID_TARGET/);
  expect((await call(live, 'capture_screenshot', { source: 7 })).text).toMatch(/INVALID_TARGET/);
  expect(asked).toEqual([]);
  const inspected = await call(live, 'inspect_element', { source: 'App.tsx:3:5' });
  expect(inspected.data, inspected.text).toMatchObject({ source: absolute });
  const shot: any = await handleMcp({ jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'capture_screenshot', arguments: { source: 'App.tsx:3:5' } } }, live as any);
  expect(shot.result.isError).toBeUndefined();
  expect(asked).toEqual([['App.tsx:3:5', absolute], ['App.tsx:3:5', absolute]]);
  let misses = 0;
  const gone = { ...ctx, askEditor: async () => { misses += 1; return { error: 'INVALID_TARGET: That element was deleted.' }; } };
  expect((await call(gone, 'inspect_element', { source: 'App.tsx:3:5' })).text).toMatch(/deleted/);
  expect(misses).toBe(1);
});

test('requests come from the editor, and resolving one passes its id and note', async () => {
  const { ctx } = project();
  const asked: unknown[] = [];
  const open = [{ id: 'c_1', text: 'Make this blue', source: 'App.tsx:3:5', tag: 'button', className: 'p-2', detached: false }];
  const editor = { ...ctx, askEditor: async (query: string, payload?: any) => {
    asked.push([query, payload]);
    if (query === 'requests') return { requests: open };
    return payload.id === 'c_1' ? { resolved: 'c_1' } : { error: 'INVALID_TARGET: No open request has that id.' };
  } };
  expect((await call(editor, 'get_requests')).data).toEqual({ requests: open });
  expect((await call(editor, 'resolve_request', { id: 'c_1', note: 'Turned it blue' })).data).toEqual({ resolved: 'c_1' });
  expect((await call(editor, 'resolve_request', { id: 'c_9' })).text).toMatch(/INVALID_TARGET/);
  expect((await call(editor, 'resolve_request', {})).text).toMatch(/INVALID_TARGET/);
  expect(asked).toEqual([['requests', undefined], ['resolve-request', { id: 'c_1', note: 'Turned it blue' }], ['resolve-request', { id: 'c_9' }]]);
  const closed = { ...ctx, askEditor: async () => { throw new Error('NO_EDITOR: Open the Glide editor so the agent can see the live page.'); } };
  expect((await call(closed, 'get_requests')).text).toMatch(/NO_EDITOR/);
});

test('a fiber position stays read-only, and a webpack module is read only from .next', async () => {
  const { root, ctx, read } = project();
  const before = read();
  const refused = await call({ ...ctx, ownerEditError: () => 'UNSTAMPED: add glideSourceStamping() to edit this element' },
    'update_styles', { source: 'App.tsx:3:5', styles: { color: 'red' } });
  expect(refused.text).toBe('UNSTAMPED: add glideSourceStamping() to edit this element');
  expect(read()).toBe(before);

  const chunkDir = path.join(root, '.next', 'static');
  fs.mkdirSync(chunkDir, { recursive: true });
  const moduleUrl = 'webpack-internal:///(rsc)/./app/page.tsx';
  fs.writeFileSync(path.join(chunkDir, 'page.js'), `eval("x\\n//# sourceURL=${moduleUrl}\\n")`);
  fs.writeFileSync(path.join(root, 'secret.js'), `//# sourceURL=${moduleUrl}\n`);
  const glide = new GlideServer(0, 5173, DEFAULT_CONFIG, root) as any;
  expect(await glide.loadOwnerModule(moduleUrl)).toContain('eval(');
  expect(await glide.loadOwnerModule('http://evil.example/app.js')).toBeNull();
  expect(await glide.loadOwnerModule('http://127.0.0.1:9222/json')).toBeNull();
  expect(await glide.loadOwnerModule(pathToFileURL(path.join(root, 'secret.js')).href)).toBeNull();
  expect(await glide.loadOwnerModule(pathToFileURL(path.join(chunkDir, 'page.js')).href)).toContain(moduleUrl);
  glide.ownerReadonly.set('App.tsx:3:5', 'UNSTAMPED: add glideSourceStamping() to edit this element');
  expect(glide.ownerEditError('App.tsx', 3, 5)).toBe('UNSTAMPED: add glideSourceStamping() to edit this element');
  expect(glide.ownerEditError('App.tsx', 3, 6)).toBeNull();
  expect(glide.ownerEditError('../outside.tsx', 3, 5)).toBeNull();
});

test('a proved fiber position writes once, and a changed file is refused', async () => {
  const { root, ctx, read } = project();
  const glide = new GlideServer(0, 5173, DEFAULT_CONFIG, root) as any;
  const code = read();
  const proof = glide.assessOwner({ file: 'App.tsx', line: 3, column: 5, sourcesContent: code }, 'h1');
  expect(proof).toMatchObject({ digest: contentDigest(code) });
  glide.ownerProof.set('App.tsx:3:5', proof);
  const wired = {
    ...ctx,
    ownerEditError: (file: string, line: number, column: number) => glide.ownerEditError(file, line, column),
    ownerProof: (file: string, line: number, column: number, digest?: string) => glide.ownerProofFor(file, line, column, digest),
  };
  const styled = await call(wired, 'update_styles', { source: 'App.tsx:3:5', styles: { color: 'red' }, expectedDigest: contentDigest(code) });
  expect(styled.error, styled.text).toBe(false);
  expect(read()).toMatch(/color: "red"/);
  const again = await call(wired, 'update_styles', { source: 'App.tsx:3:5', styles: { color: 'blue' } });
  expect(again.text).toBe('STALE_DIGEST: File changed before operation. Select the element again.');
  expect(read()).not.toMatch(/blue/);

  fs.writeFileSync(path.join(root, 'App.tsx'), code.replace('    <h1', '    <h1>Above</h1>\n    <h1'));
  glide.ownerProof.set('App.tsx:3:5', proof);
  const inserted = await call(wired, 'update_styles', { source: 'App.tsx:3:5', styles: { color: 'blue' } });
  expect(inserted.text).toBe('STALE_DIGEST: File changed before operation. Select the element again.');

  fs.writeFileSync(path.join(root, 'App.tsx'), code);
  glide.ownerProof.set('App.tsx:3:5', { digest: proof.digest, hash: '00000000' });
  expect(glide.ownerEditError('App.tsx', 3, 5)).toBe('STALE_NODE: Reference is stale. Select the element again.');
});

test('an owner position that is not the element stays read-only', async () => {
  const { root, read } = project();
  const glide = new GlideServer(0, 5173, DEFAULT_CONFIG, root) as any;
  const code = read();
  const at = (column: number, tag: string, sourcesContent: string = code) =>
    glide.assessOwner({ file: 'App.tsx', line: 3, column, sourcesContent }, tag);
  expect(at(6, 'h1')).toBe('UNMAPPED_SOURCE: no element starts at that position');
  expect(at(5, 'div')).toBe('UNMAPPED_SOURCE: the source tag is h1');
  expect(at(5, 'h1', 'not the file')).toBeNull();
  expect(glide.assessOwner({ file: 'App.tsx', line: 3, column: 5, sourcesContent: null }, 'h1')).toBeNull();

  const crlf = code.replace(/\n/g, '\r\n');
  fs.writeFileSync(path.join(root, 'App.tsx'), crlf);
  expect(glide.assessOwner({ file: 'App.tsx', line: 3, column: 5, sourcesContent: code }, 'h1').digest).toBe(contentDigest(crlf));

  const card = 'const App = () => (\n  <main>\n    <Card />\n  </main>\n);\n';
  fs.writeFileSync(path.join(root, 'App.tsx'), card);
  expect(glide.assessOwner({ file: 'App.tsx', line: 3, column: 5, sourcesContent: card }, 'div')).toBe('UNMAPPED_SOURCE: a component call site stays read-only');

  const svg = 'const App = () => (\n  <svg>\n    <linearGradient id="g" />\n  </svg>\n);\n';
  fs.writeFileSync(path.join(root, 'App.tsx'), svg);
  expect(glide.assessOwner({ file: 'App.tsx', line: 3, column: 5, sourcesContent: svg }, 'lineargradient')).toMatchObject({ digest: contentDigest(svg) });

  const broken = 'const App = () => (\n  <main>\n    <div>\n';
  fs.writeFileSync(path.join(root, 'App.tsx'), broken);
  expect(glide.assessOwner({ file: 'App.tsx', line: 3, column: 5, sourcesContent: broken }, 'div')).toBe('UNMAPPED_SOURCE: no element starts at that position');

  fs.writeFileSync(path.join(root, 'Other.tsx'), 'export const Other = () => <div />;\n');
  glide.putBounded(glide.ownerReadonly, 'App.tsx:3:5', 'UNMAPPED_SOURCE: old', 500);
  glide.putBounded(glide.ownerReadonly, 'Other.tsx:1:1', 'UNMAPPED_SOURCE: keep', 500);
  glide.mutations.revisions.observe(path.join(root, 'App.tsx'), broken);
  expect(glide.ownerEditError('App.tsx', 3, 5)).toBe('UNMAPPED_SOURCE: old');
  glide.mutations.revisions.observe(path.join(root, 'App.tsx'), svg);
  expect(glide.ownerEditError('App.tsx', 3, 5)).toBeNull();
  expect(glide.ownerEditError('Other.tsx', 1, 1)).toBe('UNMAPPED_SOURCE: keep');
});

test('get_source returns a line excerpt for unclosed HTML tags while keeping complete, void, and invalid targets accurate', async () => {
  const { root, ctx } = project();
  const html = '<ul><li>a<li>b</ul>\n<img src="/a.png" />\n<div>ok</div>\n';
  fs.writeFileSync(path.join(root, 'index.html'), html);

  const partial = await call(ctx, 'get_source', { source: 'index.html:1:5' });
  expect(partial.error).toBe(false);
  expect(partial.data.excerpt).toEqual({ fromLine: 1, toLine: 4 });
  expect(partial.data.code).toContain('<ul><li>a<li>b</ul>');

  const voidEl = await call(ctx, 'get_source', { source: 'index.html:2:1' });
  expect(voidEl.error).toBe(false);
  expect(voidEl.data.excerpt).toBeUndefined();
  expect(voidEl.data.code).toBe('<img src="/a.png" />');

  const wholeEl = await call(ctx, 'get_source', { source: 'index.html:3:1' });
  expect(wholeEl.error).toBe(false);
  expect(wholeEl.data.excerpt).toBeUndefined();
  expect(wholeEl.data.code).toBe('<div>ok</div>');

  const missing = await call(ctx, 'get_source', { source: 'index.html:1:2' });
  expect(missing.error).toBe(true);
  expect(missing.text).toMatch(/INVALID_TARGET/);
});

test('get_source reads Svelte SlotElement spans reported by get_tree', async () => {
  const { root, ctx } = project();
  fs.writeFileSync(path.join(root, 'SelfSlot.svelte'), '<script>let n=0;</script>\n<slot />\n');
  const selfTree = await call(ctx, 'get_tree', { file: 'SelfSlot.svelte' });
  expect(selfTree.error).toBe(false);
  expect(selfTree.data.elements).toHaveLength(1);
  expect(selfTree.data.elements[0].source.replace(/\\/g, '/')).toMatch(/SelfSlot\.svelte:2:1$/);
  const selfRes = await call(ctx, 'get_source', { source: selfTree.data.elements[0].source });
  expect(selfRes.error).toBe(false);
  expect(selfRes.data.excerpt).toBeUndefined();
  expect(selfRes.data.code).toBe('<slot />');

  fs.writeFileSync(
    path.join(root, 'App.svelte'),
    '<script>let n=0;</script>\n<slot></slot>\n<slot name="footer"><span>Fallback</span></slot>\n',
  );
  const tree = await call(ctx, 'get_tree', { file: 'App.svelte' });
  expect(tree.error).toBe(false);
  expect(tree.data.elements.map((e: { source: string }) => e.source.replace(/\\/g, '/').split('/').pop())).toEqual([
    'App.svelte:2:1',
    'App.svelte:3:1',
  ]);

  const emptySlot = await call(ctx, 'get_source', { source: 'App.svelte:2:1' });
  expect(emptySlot.error).toBe(false);
  expect(emptySlot.data.excerpt).toBeUndefined();
  expect(emptySlot.data.code).toBe('<slot></slot>');

  const withFallback = await call(ctx, 'get_source', { source: 'App.svelte:3:1' });
  expect(withFallback.error).toBe(false);
  expect(withFallback.data.excerpt).toBeUndefined();
  expect(withFallback.data.code).toBe('<slot name="footer"><span>Fallback</span></slot>');
});

test('MCP update_styles refuses element overrides locked by an imported cva definition and allows non-overlapping classes', async () => {
  const { root, ctx } = project();
  fs.mkdirSync(path.join(root, 'src'), { recursive: true });
  fs.writeFileSync(path.join(root, 'src', 'styles.css'), '@import "tailwindcss";\n');
  const variantsCode = [
    'import { cva } from "class-variance-authority";',
    'export const buttonVariants = cva("rounded p-2", {',
    '  variants: { size: { sm: "h-8", lg: "h-10" } },',
    '  defaultVariants: { size: "sm" },',
    '});',
    '',
  ].join('\n');
  const buttonCode = [
    'import { buttonVariants } from "./button-variants";',
    'const cn = (...xs: unknown[]) => xs.filter(Boolean).join(" ");',
    'export function Button({ size }: { size?: "sm" | "lg" }) {',
    '  return <button className={cn(buttonVariants({ size }), "text-sm")}>Click</button>;',
    '}',
    '',
  ].join('\n');
  fs.writeFileSync(path.join(root, 'src', 'button-variants.ts'), variantsCode);
  fs.writeFileSync(path.join(root, 'src', 'Button.tsx'), buttonCode);
  const col = buttonCode.split('\n')[3].indexOf('<button') + 1;

  const refused = await call(ctx, 'update_styles', {
    source: `src/Button.tsx:4:${col}`,
    styles: { padding: '16px' },
    expectedDigest: contentDigest(buttonCode),
  });
  expect(refused.error).toBe(true);
  expect(refused.text).toContain('UNSUPPORTED_OPERATION');
  expect(refused.text).toContain('buttonVariants');
  expect(fs.readFileSync(path.join(root, 'src', 'Button.tsx'), 'utf8')).toBe(buttonCode);
  expect(fs.readFileSync(path.join(root, 'src', 'button-variants.ts'), 'utf8')).toBe(variantsCode);

  const allowed = await call(ctx, 'update_styles', {
    source: `src/Button.tsx:4:${col}`,
    styles: { marginTop: '16px' },
    expectedDigest: contentDigest(buttonCode),
  });
  expect(allowed.error, allowed.text).toBe(false);
  expect(fs.readFileSync(path.join(root, 'src', 'Button.tsx'), 'utf8')).toContain('mt-4');
  expect(fs.readFileSync(path.join(root, 'src', 'button-variants.ts'), 'utf8')).toBe(variantsCode);
});
