import { afterEach, expect, test } from 'vitest';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import {
  SVG_INLINE_LIMIT_BYTES,
  classifyClipboardPayload,
  extractGlideClipboardToken,
  plainTextToJsx,
  sanitizeClipboardMarkup,
  wrapGlideClipboardHtml,
} from '../../packages/core/src/clipboard.js';
import { transformJSXBatch } from '../../packages/ast-writer/src/writer.js';
import { saveUploadedAssetBuffer } from '../../packages/server/src/assets.js';
import { HistoryStore } from '../../packages/server/src/history-manager.js';
import { MutationService, contentDigest } from '../../packages/server/src/mutation-service.js';
import { GlideServer } from '../../packages/server/src/ws-server.js';
import { DEFAULT_CONFIG } from '../../packages/core/src/config.js';
import WebSocket from 'ws';
import { declarations, listener, run } from './editor-script.js';

const tempRoots: string[] = [];
afterEach(() => {
  for (const dir of tempRoots.splice(0)) fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
});

const app = 'const App = () => (\n  <main>\n    <p>Hello</p>\n  </main>\n);\n';
const at = (code: string, needle: string) => {
  const index = code.indexOf(needle);
  const before = code.slice(0, index);
  return { line: before.split('\n').length, column: index - before.lastIndexOf('\n') };
};

test('clipboard classification follows E8 priority and verifies Glide copy via marker nonce, not plain text', () => {
  const token = 'tok_12345678abcd';
  const wrapped = wrapGlideClipboardHtml('<div>Hi</div>', token);
  expect(extractGlideClipboardToken(wrapped)).toBe(token);
  expect(extractGlideClipboardToken('<div>Hi</div>')).toBeNull();

  // Matching nonce wins over everything else (even if image/text also present).
  expect(classifyClipboardPayload({ html: wrapped, text: '<div />', hasImage: true, glideToken: token }))
    .toEqual({ kind: 'glide-internal' });

  // External image whose text happens to match Glide's last copy still classifies as image (no nonce!).
  expect(classifyClipboardPayload({ html: '<div>Hi</div>', text: '<div>Hi</div>', hasImage: true, glideToken: token }))
    .toEqual({ kind: 'image' });

  // Wrong or stale nonce is not treated as internal.
  expect(classifyClipboardPayload({ html: wrapGlideClipboardHtml('<div>Hi</div>', 'other_token_999'), text: 'Hi', glideToken: token }))
    .toEqual({ kind: 'html', content: wrapGlideClipboardHtml('<div>Hi</div>', 'other_token_999') });

  // SVG beats HTML and text, and flags large SVGs over SVG_INLINE_LIMIT_BYTES.
  const smallSvg = '<svg viewBox="0 0 24 24"><path d="M 0 0 L 10 10" /></svg>';
  expect(classifyClipboardPayload({ text: smallSvg, html: '<span>ignored</span>' }))
    .toEqual({ kind: 'svg', content: smallSvg, large: false });

  const largeSvg = `<svg viewBox="0 0 24 24"><path d="M 0 0 ${'L 1 1 '.repeat(900)}" /></svg>`;
  expect(Buffer.byteLength(largeSvg, 'utf8')).toBeGreaterThan(SVG_INLINE_LIMIT_BYTES);
  expect(classifyClipboardPayload({ svg: largeSvg })).toEqual({ kind: 'svg', content: largeSvg, large: true });

  expect(classifyClipboardPayload({ html: '<p>Hello</p>', text: 'Hello' })).toEqual({ kind: 'html', content: '<p>Hello</p>' });
  expect(classifyClipboardPayload({ text: 'Just text' })).toEqual({ kind: 'text', content: 'Just text' });
  expect(classifyClipboardPayload({ text: '   ' })).toBeNull();
});

test('HTML sanitizer strips scripts, handlers, comments, and unsafe URLs while converting to JSX', () => {
  const dirty = `
    <!-- secret comment -->
    <div class="card  p-4" data-gl-source="x:1:1" onclick="alert(1)" style="background-color: #fff; font-size: 14px; background-image: url(javascript:alert(1)); behavior: url(evil.htc)">
      <script>alert('xss')</script>
      <label for="email">Email {test}</label>
      <a href="javascript:alert(1)" target="_blank">Bad</a>
      <a href="https://example.com" target="_blank">Good</a>
      <img src="data:image/svg+xml,<svg onload=alert(1)>" alt="bad" />
      <img src="https://example.com/a.png" alt="ok" width="100" height="50" />
    </div>
  `;
  const { jsx, count } = sanitizeClipboardMarkup(dirty, 'html');
  expect(count).toBe(1);
  expect(jsx).toContain('className="card p-4"');
  expect(jsx).toContain('htmlFor="email"');
  expect(jsx).toContain('backgroundColor: "#fff"');
  expect(jsx).toContain('fontSize: "14px"');
  expect(jsx).toContain('href="https://example.com"');
  expect(jsx).toContain('rel="noopener noreferrer"');
  expect(jsx).toContain('src="https://example.com/a.png"');
  expect(jsx).not.toContain('script');
  expect(jsx).not.toContain('onclick');
  expect(jsx).not.toContain('javascript:');
  expect(jsx).not.toContain('data-gl-source');
  expect(jsx).not.toContain('secret comment');
  expect(jsx).not.toContain('data:image');

  const inserted = transformJSXBatch(app, [{ ...at(app, '<main'), change: { type: 'insert-markup', markup: jsx } as any }]).code;
  expect(inserted).toContain('className="card p-4"');
  expect(inserted).toContain('htmlFor="email"');

  expect(() => sanitizeClipboardMarkup('<script>alert(1)</script><!-- only -->', 'html')).toThrow(/no safe elements/);
});

test('SVG sanitizer converts kebab-case attributes to camelCase, allows curved paths, and blocks foreignObject/external urls', () => {
  const figmaSvg = `
    <?xml version="1.0" encoding="UTF-8"?>
    <!-- Figma copy -->
    <svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24" fill="none" onload="alert(1)">
      <defs>
        <linearGradient id="grad1" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stop-color="#0ea5e9" stop-opacity="1" />
        </linearGradient>
      </defs>
      <foreignObject><script>alert(1)</script></foreignObject>
      <use href="https://evil.example/x.svg#a" />
      <path d="M2 12 C 4 4, 20 4, 22 12 Z" stroke="url(#grad1)" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" fill="url(https://evil.example/#p)" />
    </svg>
  `;
  const { jsx, svgXml } = sanitizeClipboardMarkup(figmaSvg, 'svg');
  expect(jsx).toContain('viewBox="0 0 24 24"');
  expect(jsx).toContain('strokeWidth="2"');
  expect(jsx).toContain('strokeLinecap="round"');
  expect(jsx).toContain('strokeLinejoin="round"');
  expect(jsx).toContain('stopColor="#0ea5e9"');
  expect(jsx).toContain('gradientUnits="userSpaceOnUse"');
  expect(jsx).toContain('stroke="url(#grad1)"');
  expect(jsx).not.toContain('foreignObject');
  expect(jsx).not.toContain('<use');
  expect(jsx).not.toContain('evil.example');
  expect(jsx).not.toContain('onload');
  expect(jsx).not.toContain('Figma copy');

  expect(svgXml).toContain('xmlns="http://www.w3.org/2000/svg"');
  expect(svgXml).toContain('stroke-width="2"');
  expect(svgXml).not.toContain('foreignObject');

  const inserted = transformJSXBatch(app, [{ ...at(app, '<main'), change: { type: 'insert-markup', markup: jsx } as any }]).code;
  expect(inserted).toContain('<linearGradient');
  expect(inserted).toContain('strokeWidth="2"');
  expect(inserted).toContain('d="M2 12 C 4 4, 20 4, 22 12 Z"');
});

test('multi-element paste inserts all elements in one transaction and placement="after" inserts after a non-container', () => {
  const { jsx, count } = sanitizeClipboardMarkup('<h2>Heading</h2><p>Body copy</p>', 'html');
  expect(count).toBe(2);
  expect(jsx).toBe('<><h2>Heading</h2><p>Body copy</p></>');

  const inside = transformJSXBatch(app, [{ ...at(app, '<main'), change: { type: 'insert-markup', markup: jsx } as any }]).code;
  expect(inside).toContain('<h2>Heading</h2>');
  expect(inside).toContain('<p>Body copy</p>');

  const after = transformJSXBatch(app, [{ ...at(app, '<p>Hello'), change: { type: 'insert-markup', markup: jsx, placement: 'after' } as any }]).code;
  expect(after.indexOf('<p>Hello</p>')).toBeLessThan(after.indexOf('<h2>Heading</h2>'));
  expect(after.indexOf('<h2>Heading</h2>')).toBeLessThan(after.indexOf('<p>Body copy</p>'));
});

test('plain text paste escapes JSX braces and HTML entity sequences safely', () => {
  const jsx = plainTextToJsx('Price {USD} < $100');
  const inserted = transformJSXBatch(app, [{ ...at(app, '<main'), change: { type: 'insert-markup', markup: jsx } as any }]).code;
  expect(inserted).toContain('Price {USD} < $100');

  const entityJsx = plainTextToJsx('Use &lt;div&gt; &amp; &copy;');
  expect(entityJsx).toBe('<p>{"Use &lt;div&gt; &amp; &copy;"}</p>');
  const insertedEntity = transformJSXBatch(app, [{ ...at(app, '<main'), change: { type: 'insert-markup', markup: entityJsx } as any }]).code;
  expect(insertedEntity).toContain('Use &lt;div&gt; &amp; &copy;');
});

test('saveUploadedAssetBuffer writes unique files safely and rejects disallowed extensions', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'glide-e8-assets-'));
  tempRoots.push(root);
  const png = Buffer.from([0x89, 0x50, 0x4e, 0x47]);
  const first = saveUploadedAssetBuffer(root, png, 'shot.png');
  const second = saveUploadedAssetBuffer(root, png, 'shot.png');
  expect(first).toBe('/assets/shot.png');
  expect(second).toMatch(/^\/assets\/shot-[0-9a-f]{8}\.png$/);
  expect(() => saveUploadedAssetBuffer(root, png, 'bad.svg')).toThrow(/Unsupported asset/);
  expect(saveUploadedAssetBuffer(root, Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"/>'), 'icon.svg', { allowSvg: true }))
    .toBe('/assets/icon.svg');
  expect(() => saveUploadedAssetBuffer(root, png, '../escape.png')).toThrow(/plain filenames/);
});

test('multi-element paste undoes in one step, large SVG writes asset file, and template paste is refused', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'glide-e8-srv-'));
  tempRoots.push(root);
  const appFile = path.join(root, 'App.tsx');
  const vueFile = path.join(root, 'App.vue');
  fs.writeFileSync(appFile, app);
  fs.writeFileSync(vueFile, '<template><main><p>Hi</p></main></template>\n');

  const store = new HistoryStore();
  const service = new MutationService(root, { onPersist: diffs => store.push({ description: 'Paste', diffs }) });
  const multi = sanitizeClipboardMarkup('<h3>Title</h3><p>Copy</p>', 'html').jsx;
  const applied = await service.execute('paste-1', [{
    operationId: 'paste-1', filePath: 'App.tsx', expectedDigest: contentDigest(app),
    ...at(app, '<main'), change: { type: 'insert-markup', markup: multi },
  }]);
  expect(applied.success).toBe(true);
  expect(fs.readFileSync(appFile, 'utf8')).toContain('<h3>Title</h3>');
  expect(fs.readFileSync(appFile, 'utf8')).toContain('<p>Copy</p>');
  const undone = await service.restoreHistory('undo-paste-1', store, 'undo');
  expect(undone.success).toBe(true);
  expect(fs.readFileSync(appFile, 'utf8')).toBe(app);

  // Live server WS clipboard-paste + get-element-source + authenticated upload-asset
  const server = new GlideServer(0, 5173, DEFAULT_CONFIG, root);
  await server.start();
  try {
    const port = (server as any).servedPort();
    const token = (server as any).sessionToken;

    // Upload route rejects missing token and sanitizes SVG when authenticated.
    const unauth = await fetch(`http://127.0.0.1:${port}/__glide/upload-asset`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ fileName: 'pic.png', dataBase64: Buffer.from([1, 2, 3]).toString('base64') }),
    });
    expect(unauth.status).toBe(401);

    const svgRes = await fetch(`http://127.0.0.1:${port}/__glide/upload-asset`, {
      method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Glide-Token': token },
      body: JSON.stringify({
        fileName: 'hero.svg',
        dataBase64: Buffer.from('<svg viewBox="0 0 10 10"><script>alert(1)</script><rect width="10" height="10"/></svg>').toString('base64'),
      }),
    });
    expect(svgRes.status).toBe(200);
    const uploaded = await svgRes.json() as { url: string };
    expect(uploaded.url).toBe('/assets/hero.svg');
    const savedSvg = fs.readFileSync(path.join(root, 'public/assets/hero.svg'), 'utf8');
    expect(savedSvg).not.toContain('script');
    expect(savedSvg).toContain('<rect');

    const ws = new WebSocket(`ws://127.0.0.1:${port}`, { headers: { Origin: `http://127.0.0.1:${port}` } });
    await new Promise<void>(resolve => ws.once('open', () => resolve()));
    const nextMsg = (pred: (m: any) => boolean) => new Promise<any>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('WS timeout')), 5000);
      const onMsg = (raw: WebSocket.RawData) => {
        const parsed = JSON.parse(raw.toString());
        if (pred(parsed)) { clearTimeout(timer); ws.off('message', onMsg); resolve(parsed); }
      };
      ws.on('message', onMsg);
    });
    const authed = nextMsg(m => m.type === 'authenticated');
    ws.send(JSON.stringify({ type: 'hello', token }));
    await authed;

    // get-element-source returns exact JSX snippet
    const srcPromise = nextMsg(m => m.type === 'element-source' && m.requestId === 1);
    const pPos = at(app, '<p>Hello');
    ws.send(JSON.stringify({ type: 'get-element-source', requestId: 1, file: 'App.tsx', line: pPos.line, column: pPos.column }));
    const srcReply = await srcPromise;
    expect(srcReply.success).toBe(true);
    expect(srcReply.code).toBe('<p>Hello</p>');

    // Template paste is refused cleanly
    const vueRefusal = nextMsg(m => m.type === 'status' && m.action === 'clipboard-paste');
    ws.send(JSON.stringify({ type: 'clipboard-paste', file: 'App.vue', line: 1, column: 11, kind: 'text', content: 'Hi' }));
    expect((await vueRefusal).error).toMatch(/templates is not supported/);

    // Missing or stale digest is refused before writing any large SVG asset to disk
    const bigSvg = `<svg viewBox="0 0 100 100"><script>x()</script><path d="M 0 0 ${'L 1 1 '.repeat(900)}" /></svg>`;
    const mainPos = at(app, '<main');
    const assetsDir = path.join(root, 'public/assets');
    const missingDigest = nextMsg(m => m.type === 'status' && m.action === 'clipboard-paste');
    ws.send(JSON.stringify({
      type: 'clipboard-paste', file: 'App.tsx', line: mainPos.line, column: mainPos.column,
      kind: 'svg', content: bigSvg, alt: 'Missing digest',
    }));
    expect((await missingDigest).error).toMatch(/STALE_DIGEST/);
    expect(fs.readdirSync(assetsDir)).toEqual(['hero.svg']);

    const staleDigest = nextMsg(m => m.type === 'status' && m.action === 'clipboard-paste');
    ws.send(JSON.stringify({
      type: 'clipboard-paste', file: 'App.tsx', line: mainPos.line, column: mainPos.column,
      expectedDigest: '0'.repeat(64), kind: 'svg', content: bigSvg, alt: 'Stale digest',
    }));
    expect((await staleDigest).error).toMatch(/STALE_DIGEST/);
    expect(fs.readdirSync(assetsDir)).toEqual(['hero.svg']);
    expect(fs.readFileSync(appFile, 'utf8')).toBe(app);

    // Large SVG (> 4 KB) saves sanitized asset file and inserts <img> when digest matches
    const pasted = nextMsg(m => m.type === 'status' && m.action === 'edit');
    ws.send(JSON.stringify({
      type: 'clipboard-paste', file: 'App.tsx', line: mainPos.line, column: mainPos.column,
      expectedDigest: contentDigest(app), kind: 'svg', content: bigSvg, alt: 'Large diagram',
    }));
    expect((await pasted).success).toBe(true);
    const afterBig = fs.readFileSync(appFile, 'utf8');
    expect(afterBig).toMatch(/<img src="\/assets\/pasted-graphic.*\.svg" alt="Large diagram" \/>/);
    const assetMatch = afterBig.match(/\/assets\/(pasted-graphic[^"]*\.svg)/);
    expect(assetMatch).toBeTruthy();
    const writtenSvg = fs.readFileSync(path.join(root, 'public/assets', assetMatch![1]), 'utf8');
    expect(writtenSvg).not.toContain('<script');

    ws.close();
  } finally {
    await server.stop();
  }
});

test('Ctrl+V reaches the browser paste event, and pasting the last Glide copy pastes it', async () => {
  const calls: string[] = [];
  const stubs = { triggerCopy: () => calls.push('copy'), triggerPaste: () => calls.push('paste') };
  // With or without a selection, Ctrl+V must not be cancelled: the browser only fires paste if the key goes through.
  for (const selectedElement of [null, { source: 'src/App.tsx:3:5' }]) {
    const onKey = run(`(${listener('keydown', 'triggerCopy')})`, { ...stubs, selectedElement, document: { querySelector: () => null } });
    const press = (key: string) => {
      const event = { key, code: '', ctrlKey: true, metaKey: false, shiftKey: false, altKey: false, target: { closest: () => null }, cancelled: false, preventDefault() { event.cancelled = true; } };
      onKey(event);
      return event.cancelled;
    };
    expect(press('v'), `Ctrl+V with selection ${JSON.stringify(selectedElement)}`).toBe(false);
    if (selectedElement) expect(press('c')).toBe(true);
  }
  expect(calls).toEqual(['copy']);

  const onPaste = run(`(${listener('paste', 'triggerPaste')})`, {
    ...stubs, document: { activeElement: null }, glideClipboard: { token: 'copy-token-1' },
    looksLikeSvgText: () => false, transport: { isOpen: () => false },
  });
  const paste = (html: string) => {
    const event = { cancelled: false, preventDefault() { event.cancelled = true; }, clipboardData: { getData: (type: string) => (type === 'text/html' ? html : '') } };
    return onPaste(event).then(() => event.cancelled);
  };
  expect(await paste('<!--glide-clipboard:copy-token-1--><div>A</div>')).toBe(true);
  expect(calls).toEqual(['copy', 'paste']);
  // Another copy's marker is not Glide's last copy: it is pasted as outside HTML, which waits for the connection.
  expect(await paste('<!--glide-clipboard:other-token--><div>A</div>')).toBe(false);
  expect(calls).toEqual(['copy', 'paste']);
});

test('copying puts the source and the page HTML on the clipboard, marked as the last Glide copy', async () => {
  const asked: unknown[][] = [];
  const written = new Promise<Record<string, Blob>>(resolve => {
    run(`${declarations('triggerCopy')}\ntriggerCopy();`, {
      selectedElement: { source: 'src/App.tsx:3:5' }, glideClipboard: null, Blob,
      crypto: { randomUUID: () => 'copy-token' }, document: { getElementById: () => null }, showToast() {},
      parseSource: () => ({ file: 'src/App.tsx', line: 3, column: 5 }),
      requestElementSource: async () => ({ success: true, code: '<Card />' }),
      frameAsk: async (...args: unknown[]) => { asked.push(args); return args[0] === 'outer-html' ? '<div>Card</div>' : null; },
      ClipboardItem: class { constructor(public items: Record<string, Blob>) {} },
      navigator: { clipboard: { write: async ([item]: [{ items: Record<string, Blob> }]) => resolve(item.items) } },
    });
  });
  const items = await written;
  expect(asked).toEqual([['outer-html', { source: 'src/App.tsx:3:5' }]]);
  expect(await items['text/plain'].text()).toBe('<Card />');
  expect(await items['text/html'].text()).toBe('<!--glide-clipboard:copytoken--><div>Card</div>');
});

test('a paste says so when the connection ends before it is sent', async () => {
  const paste = async (data: Record<string, string>, files: object[], connected: boolean) => {
    const toasts: string[][] = [];
    await run(`(${listener('paste', 'triggerPaste')})`, {
      // The connection is there when the paste starts, and may be gone once the page or the upload has answered.
      transport: { isOpen: () => true, send: () => connected },
      showToast: (kind: string, message: string) => toasts.push([kind, message]),
      fetch: async () => ({ ok: true, json: async () => ({ url: '/assets/photo.png' }) }),
      readBlobBase64: async () => 'base64', glideSessionToken: 'session-token',
      frameAsk: async () => ({ parentId: 'src/App.tsx:3:5' }), selectedElement: null,
      parseSource: () => ({ file: 'src/App.tsx', line: 3, column: 5 }), requireEditDigest: () => ({ digest: 'digest' }),
      document: { activeElement: null }, window: { prompt: () => 'A photo' }, glideClipboard: null,
      looksLikeSvgText: (text: string) => text.startsWith('<svg') ? text : null,
    })({ preventDefault() {}, clipboardData: { getData: (type: string) => data[type] ?? '', files } });
    return toasts;
  };
  const pastes: [string, Record<string, string>, object[]][] = [
    ['image', {}, [{ name: 'photo.png', type: 'image/png' }]],
    ['SVG', { 'image/svg+xml': '<svg/>' }, []],
    ['HTML', { 'text/html': '<p>Hi</p>' }, []],
    ['text', { 'text/plain': 'Hi' }, []],
  ];
  for (const [what, data, files] of pastes) {
    expect(await paste(data, files, true)).toEqual([['info', `Pasting ${what}...`]]);
    // The uploaded file stays, so the message names it.
    expect(await paste(data, files, false)).toEqual([['error', expect.stringMatching(what === 'image' ? /not connected.*\/assets\/photo\.png/i : /not connected/i)]]);
  }
});

test('a pasted image and files picked in Assets are uploaded with the session token', async () => {
  const uploads: unknown[][] = [], sent: unknown[] = [], toasts: string[][] = [];
  let refreshed = 0;
  const image = { name: 'photo.png', type: 'image/png' }, font = { name: 'body.woff2', type: 'font/woff2' };
  const input = { files: [image, font], value: 'photo.png' };
  const editor = {
    fetch: async (url: string, { method, headers, body }: any) => {
      uploads.push([method, url, headers['X-Glide-Token'], JSON.parse(body)]);
      return { ok: true, json: async () => ({ url: '/assets/' + JSON.parse(body).fileName }) };
    },
    readBlobBase64: async (file: { name: string }) => 'base64 of ' + file.name, glideSessionToken: 'session-token',
    showToast: (kind: string, message: string) => toasts.push([kind, message]),
    transport: { isOpen: () => true, send: (message: object) => sent.push(message) },
    document: { activeElement: null }, window: { prompt: () => 'A photo' }, glideClipboard: null, looksLikeSvgText: () => null,
    selectedElement: { source: 'src/App.tsx:3:5' }, selectedElementTag: () => 'div', PASTE_CONTAINERS: ['div'],
    parseSource: () => ({ file: 'src/App.tsx', line: 3, column: 5 }), getFileDigest: () => 'digest', ownerProofs: new Map(),
    assetUploadInput: input, requestProjectAssets: () => { refreshed++; },
  };
  const upload = (name: string) => ['POST', '/__glide/upload-asset', 'session-token', { fileName: name, dataBase64: 'base64 of ' + name }];

  await run(`${declarations('requireEditDigest')}\n(${listener('paste', 'triggerPaste')})`, editor)({ preventDefault() {}, clipboardData: { getData: () => '', files: [image] } });
  expect(uploads.splice(0)).toEqual([upload('photo.png')]);
  expect(sent).toEqual([{ type: 'clipboard-paste', file: 'src/App.tsx', line: 3, column: 5, expectedDigest: 'digest', placement: 'inside', kind: 'image-url', url: '/assets/photo.png', alt: 'A photo' }]);

  await run(`(${listener('change', 'assetUploadInput.files')})`, editor)();
  expect(uploads).toEqual([upload('photo.png'), upload('body.woff2')]);
  expect(toasts.at(-1)).toEqual(['success', 'Uploaded 2 assets']);
  expect(refreshed).toBe(1);
  // Cleared, so picking the same file again still fires a change.
  expect(input.value).toBe('');
});
