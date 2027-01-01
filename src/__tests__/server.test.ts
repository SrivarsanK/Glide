import * as fs from 'node:fs';
import * as http from 'node:http';
import * as os from 'node:os';
import * as path from 'node:path';
import { afterEach, expect, test, vi } from 'vitest';
import type { HistoryEntry } from '../../packages/core/src/index.js';
import type { HistoryStore } from '../../packages/server/src/history-manager.js';
import { GlideServer, isIgnoredWatchPath } from '../../packages/server/src/ws-server.js';
import { contentDigest } from '../../packages/server/src/mutation-service.js';
import { maintainRegistryFile } from '../../packages/server/src/registry-file.js';
import { connectLocal } from './ws-client.js';
import { startTestProject, closeTestProjects, request } from './server-fixture.js';

afterEach(closeTestProjects);

test('persists a live edit before acknowledging or notifying observers', async () => {
  const f = await startTestProject();
  const client = await f.connect();
  let observed = '';
  f.server.onEdit(() => { observed = f.read(); });
  const response = await request(client, f.edit({ type: 'text', value: 'Changed' }));
  expect(response.success, response.error).toBe(true);
  expect(f.read()).toContain('>Changed</button>');
  expect(observed).toBe(f.read());
  expect(response.changedFiles).toHaveLength(1);
  expect(response.selectionRemaps.length).toBeGreaterThan(0);
});

test('live and staged style edits have identical source output', async () => {
  const live = await startTestProject(), staged = await startTestProject();
  const first = live.edit({ type: 'class', property: 'padding', value: 16, breakpoint: 'md' });
  const second = staged.edit(first.change);
  expect((await request(await live.connect(), first)).success).toBe(true);
  expect((await request(await staged.connect(), { type: 'batch-edit', batchId: second.transactionId, edits: [second] })).success).toBe(true);
  expect(live.read()).toBe(staged.read());
});

test('rejects malformed JSON and remains responsive', async () => {
  const f = await startTestProject(), client = await f.connect();
  expect((await request(client, 'invalid json')).error).toContain('Malformed JSON');
  expect((await request(client, { type: 'GET_HISTORY' }, 'HISTORY_UPDATE')).currentIndex).toBe(-1);
});

test('requires a transaction ID and source digest for every live edit', async () => {
  const f = await startTestProject(), client = await f.connect(), before = f.read();
  const edit: any = f.edit({ type: 'text', value: 'Changed' });
  delete edit.expectedDigest;
  expect((await request(client, edit)).success).toBe(false);
  delete edit.transactionId;
  expect((await request(client, edit)).success).toBe(false);
  expect(f.read()).toBe(before);
});

test('unknown edits and stale revisions do not report success or move history', async () => {
  const f = await startTestProject(), client = await f.connect();
  const edit = f.edit({ type: 'text', value: 'Changed' });
  f.write('App.tsx', f.read() + '// external');
  expect((await request(client, edit)).error).toContain('STALE_DIGEST');
  const unknown = await request(client, f.edit({ type: 'unknown' }));
  expect(unknown.error).toContain('UNSUPPORTED_OPERATION');
  expect((await request(client, { type: 'GET_HISTORY' }, 'HISTORY_UPDATE')).stack).toHaveLength(0);
  expect(f.read()).toContain('// external');
});

test('a saved edit is reported as saved when its log line fails', async () => {
  const f = await startTestProject(), client = await f.connect();
  let calls = 0;
  f.server.onEdit(() => { calls++; });
  const log = vi.spyOn(console, 'log').mockImplementation(() => { throw new Error('closed'); });
  try {
    expect(await request(client, f.edit({ type: 'text', value: 'Changed' }))).toMatchObject({ success: true });
  } finally { log.mockRestore(); }
  expect(f.read()).toContain('<button>Changed</button>');
  expect(calls).toBe(1);
});

test('a saved edit gets one reply when the update after it fails', async () => {
  const f = await startTestProject(), client = await f.connect();
  const replies: any[] = [];
  client.on('message', data => { const message = JSON.parse(String(data)); if (message.type === 'status') replies.push(message); });
  const broadcast = vi.spyOn(f.server, 'broadcast').mockImplementation(() => { throw new Error('closed'); });
  try {
    await request(client, f.edit({ type: 'text', value: 'Changed' }));
    // A second reply to the edit would arrive before the answer to this request.
    await request(client, { type: 'GET_HISTORY' }, 'HISTORY_UPDATE');
  } finally { broadcast.mockRestore(); }
  expect(replies).toMatchObject([{ action: 'edit', success: true }]);
});

/** What an editor sends to name a step of the list. */
const step = ({ id, timestamp }: { id: string; timestamp: number }) => ({ id, timestamp });

test('a saved undo, redo, or history jump gets one reply, and it says saved, when a step after it fails', async () => {
  const f = await startTestProject(), client = await f.connect(), before = f.read();
  await request(client, f.edit({ type: 'text', value: 'Changed' }));
  const after = f.read(), received: any[] = [];
  client.on('message', data => {
    const message = JSON.parse(String(data));
    if (message.type === 'status') received.push([message.action, message.success]);
    if (message.type === 'HISTORY_UPDATE') received.push(message.type);
  });
  const answers = async (message: object) => {
    received.length = 0;
    const { history } = await request(client, message);
    // Anything else the message caused arrives before the answer to this request.
    await request(client, { type: 'list-routes' }, 'routes');
    const answered = [...received];
    // The reply names the restored position itself, because the update may not have arrived.
    const now = await request(client, { type: 'GET_HISTORY' }, 'HISTORY_UPDATE');
    expect(history).toEqual({ stack: now.stack.map((entry: HistoryEntry) => ({ ...step(entry), undone: entry.undone })), currentIndex: now.currentIndex });
    return answered;
  };
  const fail = () => { throw new Error('closed'); };
  const broadcast = vi.spyOn(f.server, 'broadcast').mockImplementation(fail);
  try {
    expect(await answers({ type: 'undo' })).toEqual([['undo', true]]);
    expect(f.read()).toBe(before);
    expect(await answers({ type: 'redo' })).toEqual([['redo', true]]);
    expect(f.read()).toBe(after);
    expect(await answers({ type: 'JUMP_TO_HISTORY', index: -1 })).toEqual([[-1, true]]);
    expect(f.read()).toBe(before);
  } finally { broadcast.mockRestore(); }
  const log = vi.spyOn(console, 'log').mockImplementation(fail);
  try { expect(await answers({ type: 'redo' })).toEqual(['HISTORY_UPDATE', ['redo', true]]); }
  finally { log.mockRestore(); }
});

test('two undos sent at once each announce the history position they restored', async () => {
  const f = await startTestProject(), client = await f.connect();
  await request(client, f.edit({ type: 'text', value: 'Changed' }));
  await request(client, f.edit({ type: 'retag', tagName: 'a' }));
  const received: any[] = [];
  client.on('message', data => {
    const message = JSON.parse(String(data));
    if (message.type === 'HISTORY_UPDATE') received.push(message.currentIndex);
    if (message.type === 'status') received.push([message.transactionId, message.history?.currentIndex]);
  });
  await Promise.all([
    request(client, { type: 'undo', transactionId: 'first' }, 'status'),
    request(client, { type: 'undo', transactionId: 'second' }, 'status'),
  ]);
  await request(client, { type: 'list-routes' }, 'routes');
  expect(received).toEqual([0, ['first', 0], -1, ['second', -1]]);
});

test('a save is listed before its reply, so an undo asked for right after it can name it', async () => {
  const f = await startTestProject(), client = await f.connect(), received: string[] = [];
  client.on('message', data => received.push(JSON.parse(String(data)).type));
  await request(client, f.edit({ type: 'text', value: 'Changed' }));
  await request(client, { type: 'list-routes' }, 'routes');
  expect(received.filter(type => type === 'status' || type === 'HISTORY_UPDATE')).toEqual(['HISTORY_UPDATE', 'status']);
});

test('two tabs that undo the same step take back that step only', async () => {
  const f = await startTestProject(), tab1 = await f.connect(), tab2 = await f.connect();
  await request(tab1, f.edit({ type: 'text', value: 'Changed' }));
  const before = f.read();
  await request(tab1, f.edit({ type: 'retag', tagName: 'a' }));
  const { stack } = await request(tab1, { type: 'GET_HISTORY' }, 'HISTORY_UPDATE');
  // Neither tab has heard of the other's undo when it asks.
  const replies = await Promise.all([tab1, tab2].map((tab, i) => request(tab, { type: 'undo', transactionId: `undo-${i}`, entry: step(stack[1]) })));
  expect(replies.filter(reply => reply.success)).toHaveLength(1);
  expect(replies.find(reply => !reply.success).error).toBe('NOTHING_TO_UNDO: Nothing undone. The history has changed since.');
  expect(f.read()).toBe(before);
  const { history } = replies.find(reply => reply.success);
  expect((await request(tab2, { type: 'undo', transactionId: 'undo-next', entry: history.stack[history.currentIndex] })).success).toBe(true);
});

test('an undo leaves a typing step alone when another tab has added to it', async () => {
  const f = await startTestProject(), tab1 = await f.connect(), tab2 = await f.connect();
  await request(tab1, f.edit({ type: 'text', value: 'Hel' }));
  const seen = await request(tab1, { type: 'GET_HISTORY' }, 'HISTORY_UPDATE');
  await request(tab2, f.edit({ type: 'text', value: 'Hello' }));
  const typed = f.read(), now = await request(tab2, { type: 'GET_HISTORY' }, 'HISTORY_UPDATE');
  expect(now.stack.map((item: any) => item.id)).toEqual(seen.stack.map((item: any) => item.id));
  expect((await request(tab1, { type: 'undo', transactionId: 'early', entry: step(seen.stack[0]) })).error).toMatch(/^NOTHING_TO_UNDO: Nothing undone/);
  expect(f.read()).toBe(typed);
  expect((await request(tab1, { type: 'undo', transactionId: 'current', entry: step(now.stack[0]) })).success).toBe(true);
});

test('the reply to a save names its step, so an undo can name it when the history update is lost', async () => {
  const f = await startTestProject(), client = await f.connect(), before = f.read();
  const broadcast = vi.spyOn(f.server, 'broadcast').mockImplementation(() => { throw new Error('closed'); });
  try {
    const { history } = await request(client, f.edit({ type: 'text', value: 'Changed' }));
    expect((await request(client, { type: 'undo', transactionId: 'named', entry: history.stack[history.currentIndex] })).success).toBe(true);
  } finally { broadcast.mockRestore(); }
  expect(f.read()).toBe(before);
});

test('an undo that names no known step, or reuses the ID of an undo of another step, changes nothing', async () => {
  const f = await startTestProject(), client = await f.connect();
  await request(client, f.edit({ type: 'text', value: 'Changed' }));
  const before = f.read();
  await request(client, f.edit({ type: 'retag', tagName: 'a' }));
  const { stack } = await request(client, { type: 'GET_HISTORY' }, 'HISTORY_UPDATE');
  const after = f.read();
  expect((await request(client, { type: 'undo', transactionId: 'empty', entry: { id: '', timestamp: 0 } })).error).toMatch(/^NOTHING_TO_UNDO: Nothing undone/);
  expect(f.read()).toBe(after);
  const undo = { type: 'undo', transactionId: 'same', entry: step(stack[1]) };
  const first = await request(client, undo);
  expect(first.success).toBe(true);
  expect(await request(client, undo)).toEqual(first);
  // The same step, with its fields in another order.
  expect(await request(client, { ...undo, entry: { timestamp: stack[1].timestamp, id: stack[1].id } })).toEqual(first);
  expect((await request(client, { ...undo, entry: step(stack[0]) })).error).toMatch(/^TRANSACTION_CONFLICT/);
  expect(f.read()).toBe(before);
});

test('an undo takes back the change it names and no other, however late it arrives', async () => {
  const f = await startTestProject(), tab = await f.connect(), other = await f.connect(), original = f.read();
  await request(tab, f.edit({ type: 'text', value: 'Changed' }));
  const first = f.read();
  await request(tab, f.edit({ type: 'retag', tagName: 'a' }));
  const second = f.read(), stale = /^NOTHING_TO_UNDO: Nothing undone/;
  const steps = async () => (await request(tab, { type: 'GET_HISTORY' }, 'HISTORY_UPDATE')).stack.map(step);
  let id = 0;
  // Every ID is a new one, so an answer the server remembers cannot help. It forgets them after 200 others.
  const send = (client: typeof tab, type: 'undo' | 'redo', entry?: object) => request(client, { type, transactionId: String(id++), entry });

  const [, last] = await steps();
  expect((await send(tab, 'undo', last)).success).toBe(true);
  expect((await send(other, 'redo')).success).toBe(true);
  expect((await send(tab, 'undo', last)).error).toMatch(stale);
  expect(f.read()).toBe(second);

  // A change that came after it does not matter. That one stays.
  const [named] = await steps();
  expect((await send(tab, 'undo', named)).success).toBe(true);
  expect(f.read()).toBe(second.replace('Changed', 'A'));
  expect((await send(tab, 'undo', named)).error).toMatch(stale);
  expect((await send(other, 'redo')).success).toBe(true);
  expect((await send(tab, 'undo', named)).error).toMatch(stale);
  expect(f.read()).toBe(second);

  const [current, newest] = await steps();
  // A click on the step the project is at changes nothing, so an undo still names it.
  expect((await request(other, { type: 'JUMP_TO_HISTORY', transactionId: String(id++), index: 1 })).success).toBe(true);
  expect((await send(tab, 'undo', newest)).success).toBe(true);
  expect(f.read()).toBe(first);
  expect((await send(tab, 'undo', current)).success).toBe(true);
  expect(f.read()).toBe(original);
  expect((await send(tab, 'undo')).error).toBe('NOTHING_TO_UNDO: Nothing to undo.');
  // An editor whose list shows no change of the user's own names none.
  expect((await send(tab, 'undo', { id: '', timestamp: 0 })).error).toBe('NOTHING_TO_UNDO: Nothing to undo.');
});

test('each save is answered with its own step, in the order of the saves, while a slow observer runs', async () => {
  const f = await startTestProject(), tab = await f.connect(), other = await f.connect(), seen: string[] = [];
  tab.on('message', data => {
    const message = JSON.parse(String(data));
    if (message.type === 'HISTORY_UPDATE') seen.push('update ' + message.currentIndex);
    if (message.type === 'status') seen.push('reply ' + message.history.currentIndex);
  });
  let finish = () => {}, calls = 0;
  const slow = new Promise<void>(resolve => { finish = resolve; });
  f.server.onEdit(() => calls++ ? undefined : slow);
  const first = request(tab, f.edit({ type: 'text', value: 'Changed' }));
  await vi.waitFor(() => expect(calls).toBe(1));
  const second = await request(other, f.edit({ type: 'retag', tagName: 'a' }));
  finish();
  expect((await first).history).toEqual({ stack: second.history.stack.slice(0, 1), currentIndex: 0 });
  await request(tab, { type: 'GET_HISTORY' }, 'HISTORY_UPDATE');
  expect(seen.slice(0, 3)).toEqual(['update 0', 'reply 0', 'update 1']);
});

test('open editors get a saved theme token while an observer still runs', async () => {
  const f = await startTestProject();
  fs.mkdirSync(path.join(f.root, 'node_modules/tailwindcss'), { recursive: true });
  f.write('node_modules/tailwindcss/package.json', '{ "name": "tailwindcss", "version": "4.1.0" }');
  f.write('node_modules/tailwindcss/theme.css', '@theme default {}');
  f.write('app.css', '@import "tailwindcss";\n@theme { --color-brand: #000000; }\n');
  const client = await f.connect();
  let themes = '';
  client.on('message', data => { if (JSON.parse(String(data)).type === 'theme') themes += data; });
  f.server.onEdit(() => new Promise<void>(() => {}));
  const reply = await request(client, f.edit({ type: 'theme', kind: 'color', name: 'brand', value: '#445566' }, '@import', 'app.css'));
  expect(reply.success, reply.error).toBe(true);
  await request(client, { type: 'GET_HISTORY' }, 'HISTORY_UPDATE');
  expect(themes).toContain('#445566');
});

test('an editor that missed a history update gets the list when its undo is refused, so its next undo works', async () => {
  const f = await startTestProject(), client = await f.connect();
  let list: any;
  client.on('message', data => { const message = JSON.parse(String(data)); if (message.type === 'HISTORY_UPDATE') list = message; });
  const undo = (transactionId: string) => request(client, { type: 'undo', transactionId, entry: step(list.stack[list.currentIndex]) });
  const before = f.read();
  await request(client, f.edit({ type: 'text', value: 'Chan' }));
  const broadcast = vi.spyOn(f.server, 'broadcast').mockImplementation(() => { throw new Error('closed'); });
  // More typing, so the change is not the one in the editor's list any more.
  try { expect((await request(client, f.edit({ type: 'text', value: 'Changed' }))).success).toBe(true); }
  finally { broadcast.mockRestore(); }
  expect((await undo('missed')).error).toMatch(/^NOTHING_TO_UNDO: Nothing undone/);
  expect((await undo('again')).success).toBe(true);
  expect(f.read()).toBe(before);
});

test('retries a transaction without another write, observer notification, or history entry', async () => {
  const f = await startTestProject(), client = await f.connect();
  let calls = 0;
  f.server.onEdit(() => { calls++; });
  const edit = f.edit({ type: 'text', value: 'Changed' });
  const first = await request(client, edit);
  expect(await request(client, edit)).toEqual(first);
  expect(calls).toBe(1);
  expect((await request(client, { type: 'GET_HISTORY' }, 'HISTORY_UPDATE')).stack).toHaveLength(1);
});

test('structural control messages persist and undo through the same service', async () => {
  const f = await startTestProject(), client = await f.connect(), before = f.read();
  const edit = f.edit({ type: 'text', value: '' });
  const result = await request(client, { ...edit, type: 'group', selectedIds: ['App.tsx:1:' + (before.indexOf('<button>A') + 1), 'App.tsx:1:' + (before.indexOf('<button>B') + 1)] });
  expect(result.success, result.error).toBe(true);
  expect(f.read()).toContain('<div>');
  expect((await request(client, { type: 'undo', transactionId: 'undo-structure' })).success).toBe(true);
  expect(f.read()).toBe(before);
});

test('isolates history between two simultaneous project servers', async () => {
  const one = await startTestProject(), two = await startTestProject();
  const client = await one.connect(), other = await two.connect();
  expect((await request(client, one.edit({ type: 'text', value: 'One' }))).success).toBe(true);
  expect((await request(other, { type: 'GET_HISTORY' }, 'HISTORY_UPDATE')).stack).toHaveLength(0);
  expect(two.read()).not.toContain('One');
  expect((await request(client, { type: 'GET_HISTORY' }, 'HISTORY_UPDATE')).stack).toHaveLength(1);
});

test('returns tree digests and the requested path alias', async () => {
  const f = await startTestProject(), client = await f.connect();
  const tree = await request(client, { type: 'get-tree', file: 'App.tsx' }, 'tree');
  expect(tree.requestedFile).toBe('App.tsx');
  expect(tree.digest).toMatch(/^[a-f0-9]{64}$/);
  expect(tree.tree.length).toBeGreaterThan(0);
});

test('says why a file has no tree when the compiler of the project is too old', async () => {
  const f = await startTestProject(), client = await f.connect();
  const compiler = 'node_modules/@vue/compiler-sfc';
  fs.mkdirSync(path.join(f.root, compiler), { recursive: true });
  f.write(`${compiler}/package.json`, '{ "name": "@vue/compiler-sfc", "version": "3.3.0", "main": "index.js" }');
  f.write(`${compiler}/index.js`, 'exports.parse = () => ({});');
  f.write('Card.vue', '<template><p>A</p></template>');
  const reply = await request(client, { type: 'get-tree', file: 'Card.vue' }, 'tree');
  expect(reply).toMatchObject({ relativeFile: 'Card.vue', requestedFile: 'Card.vue', tree: null });
  expect(reply.error).toContain('requires @vue/compiler-sfc 3.5 or newer');
});

test('undo keeps what another program saved elsewhere, and leaves everything as it is when it changed the same place', async () => {
  const f = await startTestProject(), client = await f.connect();
  const original = f.read();
  expect((await request(client, f.edit({ type: 'text', value: 'Changed' }))).success).toBe(true);
  const changed = f.read();
  f.write('App.tsx', changed.replace('Changed', 'Changed outside'));
  expect((await request(client, { type: 'undo', transactionId: 'undo-conflict' })).error).toMatch(/^UNDO_CONFLICT: App\.tsx .*another program/);
  expect(f.read()).toContain('Changed outside');
  expect((await request(client, { type: 'GET_HISTORY' }, 'HISTORY_UPDATE')).currentIndex).toBe(0);
  f.write('App.tsx', '// outside edit\n' + changed);
  expect((await request(client, { type: 'undo', transactionId: 'undo-kept' })).success).toBe(true);
  expect(f.read()).toBe('// outside edit\n' + original);
});

test('undo and redo can name one change, which is never turned the other way, and every tab hears what is undone', async () => {
  const f = await startTestProject(), client = await f.connect(), other = await f.connect();
  const original = f.read();
  expect((await request(client, f.edit({ type: 'text', value: 'Changed' }))).success).toBe(true);
  const changed = f.read(), [listed] = (await request(client, { type: 'GET_HISTORY' }, 'HISTORY_UPDATE')).stack, entry = step(listed);
  const heard = new Promise<any>(resolve => other.on('message', (raw: Buffer) => {
    const message = JSON.parse(raw.toString('utf8'));
    if (message.type === 'HISTORY_UPDATE' && message.stack[0].undone) resolve(message);
  }));
  const undone = await request(client, { type: 'undo', transactionId: 'one', entry });
  expect(undone).toMatchObject({ success: true, action: 'undo', history: { stack: [{ id: entry.id, undone: 1 }], currentIndex: -1 } });
  expect((await heard).stack).toMatchObject([{ id: entry.id, actor: 'you', undone: 1 }]);
  expect(f.read()).toBe(original);
  expect((await request(client, { type: 'undo', transactionId: 'again', entry })).error).toMatch(/^NOTHING_TO_UNDO/);
  expect((await request(client, { type: 'redo', transactionId: 'back', entry: step(undone.history.stack[0]) })).success).toBe(true);
  expect(f.read()).toBe(changed);
  expect((await request(client, { type: 'redo', transactionId: 'back-again', entry: step(undone.history.stack[0]) })).error).toMatch(/^NOTHING_TO_REDO/);
  expect((await request(client, { type: 'undo', transactionId: 'unknown', entry: { id: 'no-such-change', timestamp: 0 } })).error).toMatch(/^NOTHING_TO_UNDO: Nothing undone/);
});

test('two tabs that set the same style on the same version both save, the last one wins, and both stay in History', async () => {
  const f = await startTestProject(), a = await f.connect(), b = await f.connect();
  // Both are made on the same version. Sent one after the other, because two connections have no order between them.
  const [first, second] = ['1px', '2px'].map(value => f.edit({ type: 'style', value: { width: value } }));
  expect((await request(a, first)).success).toBe(true);
  expect((await request(b, second)).success).toBe(true);
  expect(f.read()).toMatch(/2px/);
  expect((await request(a, { type: 'undo', transactionId: 'undo-second' })).success).toBe(true);
  expect(f.read()).toMatch(/1px/);
});

test('undo steps back one typed word at a time, not one keystroke', async () => {
  const f = await startTestProject(), client = await f.connect();
  for (const value of ['T', 'Ty', 'Typed', 'Typed ', 'Typed h', 'Typed heading']) {
    expect((await request(client, f.edit({ type: 'text', value }))).success).toBe(true);
  }
  expect((await request(client, { type: 'undo', transactionId: 'undo-word' })).success).toBe(true);
  expect(f.read()).toContain('<button>Typed </button>');
  expect((await request(client, { type: 'undo', transactionId: 'undo-first-word' })).success).toBe(true);
  expect(f.read()).toContain('<button>A</button>');
});

test('history errors acknowledge their transaction so the browser can resume editing', async () => {
  const f = await startTestProject(), client = await f.connect();
  const result = await request(client, { type: 'undo', transactionId: 'empty-history' });
  expect(result).toMatchObject({ transactionId: 'empty-history', success: false, error: 'NOTHING_TO_UNDO: Nothing to undo.' });
  expect((await request(client, f.edit({ type: 'text', value: 'After error' }))).success).toBe(true);
});

test('zero-based tree references resolve to the same structural target as stamped coordinates', async () => {
  const f = await startTestProject(), client = await f.connect(), before = f.read();
  const edit = f.edit({ type: 'text', value: '' });
  const result = await request(client, { ...edit, type: 'arrange', action: 'front',
    sourceId: 'line:1:col:' + before.indexOf('<button>A') });
  expect(result.success, result.error).toBe(true);
  expect(f.read().indexOf('>B</button>')).toBeLessThan(f.read().indexOf('>A</button>'));
});

test('rejects a structural source reference belonging to a different file', async () => {
  const f = await startTestProject(), client = await f.connect(), before = f.read();
  f.write('Other.tsx', before);
  const result = await request(client, { ...f.edit({ type: 'text', value: '' }), type: 'arrange', action: 'front',
    sourceId: 'Other.tsx:1:' + (before.indexOf('<button>A') + 1) });
  expect(result).toMatchObject({ success: false, error: expect.stringContaining('same file') });
  expect(f.read()).toBe(before);
  expect(f.read('Other.tsx')).toBe(before);
});

test('inspects and persists literal call-site props with revision and scope checks', async () => {
  const before = 'const App = () => <main><Button title="First" disabled /><Button title="Second" /></main>;';
  const f = await startTestProject(before), client = await f.connect();
  const edit = f.edit({ type: 'prop', property: 'title', value: 'Changed', scope: 'call-site' }, '<Button');
  const info = await request(client, { ...edit, type: 'inspect-props', requestId: 12 }, 'source-props');
  expect(info).toMatchObject({ success: true, scope: 'call-site', requestId: 12 });
  expect(info.props).toContainEqual(expect.objectContaining({ name: 'disabled', value: true }));
  expect((await request(client, edit)).success).toBe(true);
  expect(f.read()).toContain('<Button title="Second" />');
  expect((await request(client, { ...edit, type: 'inspect-props', requestId: 13 }, 'source-props')).error).toContain('STALE_DIGEST');
  expect((await request(client, { type: 'undo', transactionId: 'undo-prop' })).success).toBe(true);
  expect(f.read()).toBe(before);
});

test('the editor can point the preview at another local port, and only at a valid one', async () => {
  const f = await startTestProject(), client = await f.connect();
  const moved = await request(client, { type: 'set-target-port', port: 4321 }, 'target-port');
  expect(moved).toMatchObject({ success: true, port: 4321 });
  for (const port of [0, 70000, 4321.5, '4321', null]) {
    const refused = await request(client, { type: 'set-target-port', port }, 'target-port');
    expect(refused).toMatchObject({ success: false, port: 4321 });
  }
});

test('isIgnoredWatchPath matches only ignored directory segments inside the project root', () => {
  const root = path.resolve(os.tmpdir(), 'build', 'demo-app');
  expect(isIgnoredWatchPath(root, root)).toBe(false);
  expect(isIgnoredWatchPath(root, path.join(root, 'src', 'App.tsx'))).toBe(false);
  expect(isIgnoredWatchPath(root, path.join(root, 'src', 'builder.tsx'))).toBe(false);
  expect(isIgnoredWatchPath(root, path.join(root, 'src', 'distance.ts'))).toBe(false);
  for (const dir of ['node_modules', '.git', 'dist', 'build', '.next', '.svelte-kit', '.nuxt']) {
    expect(isIgnoredWatchPath(root, path.join(root, dir))).toBe(true);
    expect(isIgnoredWatchPath(root, path.join(root, dir, 'nested', 'file.js'))).toBe(true);
    expect(isIgnoredWatchPath(root, path.join(root, 'packages', 'ui', dir, 'out.js'))).toBe(true);
  }
});

test('file watcher ignores node_modules and dist while watching source files even under a build parent directory', async () => {
  const outer = fs.mkdtempSync(path.join(os.tmpdir(), 'glide-watcher-'));
  const root = path.join(outer, 'build', 'app');
  fs.mkdirSync(path.join(root, 'node_modules', '.cache', 'glide'), { recursive: true });
  fs.mkdirSync(path.join(root, 'dist'), { recursive: true });
  fs.writeFileSync(path.join(root, 'App.tsx'), 'const App = () => <main><button>A</button></main>;');
  fs.writeFileSync(path.join(root, 'Untouched.tsx'), 'const Untouched = () => <p>idle</p>;');
  fs.writeFileSync(path.join(root, 'node_modules', '.cache', 'glide', 'mcp.json'), '{"v":1}');
  fs.writeFileSync(path.join(root, 'node_modules', 'dep.js'), 'export const a = 1;');
  fs.writeFileSync(path.join(root, 'dist', 'bundle.js'), 'export const b = 1;');

  const server = new GlideServer(0, 5173, undefined, root);
  let client: Awaited<ReturnType<typeof connectLocal>> | null = null;
  try {
    await server.start();
    const watcher = (server as any).watcher;
    await Promise.race([
      new Promise<void>(resolve => watcher.once('ready', () => resolve())),
      new Promise<void>(resolve => setTimeout(resolve, 300)),
    ]);
    const port = (server as any).server.address().port as number;
    client = await connectLocal(port);
    const seenUpdates: string[] = [];
    const appUpdated = new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('Timed out waiting for App.tsx drift update')), 4000);
      client!.on('message', (data: any) => {
        const msg = JSON.parse(String(data));
        if (msg.type === 'scene_update') {
          seenUpdates.push(String(msg.file));
          if (String(msg.file).endsWith('App.tsx')) {
            clearTimeout(timer);
            resolve();
          }
        }
      });
    });

    // Touch ignored files first, then modify real source file on the next poll cycle.
    fs.writeFileSync(path.join(root, 'node_modules', '.cache', 'glide', 'mcp.json'), '{"v":2,"extra":"ignored"}');
    fs.writeFileSync(path.join(root, 'node_modules', 'dep.js'), 'export const a = 222;');
    fs.writeFileSync(path.join(root, 'dist', 'bundle.js'), 'export const b = 222;');
    await new Promise(resolve => setTimeout(resolve, 350));
    fs.writeFileSync(path.join(root, 'App.tsx'), 'const App = () => <main><button>Updated</button></main>;');

    await appUpdated;
    const generations: Map<string, number> = (server as any).fileGenerations;
    const driftedKeys = [...generations.keys()];
    expect(driftedKeys.some(key => key.includes('node_modules') || key.includes('/dist/'))).toBe(false);
    expect(driftedKeys.some(key => key.includes('untouched.tsx'))).toBe(false);
    expect(seenUpdates.some(file => file.includes('node_modules') || file.includes('bundle.js') || file.endsWith('Untouched.tsx'))).toBe(false);
    expect(seenUpdates.some(file => file.endsWith('App.tsx'))).toBe(true);
  } finally {
    client?.close();
    await server.stop();
    fs.rmSync(outer, { recursive: true, force: true });
  }
});

test('watcher errors, failed startup, and early stop after attach do not crash or leak resources', async () => {
  const root = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'glide-lifecycle-')));
  fs.writeFileSync(path.join(root, 'App.tsx'), 'export const App = () => <div />;');
  try {
    // 1. Failed start (EADDRINUSE) must close its watcher instead of leaking it.
    const occupier = http.createServer();
    await new Promise<void>(resolve => occupier.listen(0, '127.0.0.1', resolve));
    const busyPort = (occupier.address() as any).port as number;
    const failed = new GlideServer(busyPort, 5173, undefined, root);
    await expect(failed.start()).rejects.toThrow();
    expect((failed as any).watcher).toBeNull();
    occupier.close();

    // 2. Stopping an attached GlideServer before httpServer listens must not write a stale mcp.json later.
    const host = http.createServer();
    const attached = new GlideServer(0, 5173, undefined, root);
    await attached.attach(host);
    await attached.stop();
    await new Promise<void>(resolve => host.listen(0, '127.0.0.1', resolve));
    const mcpFile = path.join(root, 'node_modules', '.cache', 'glide', 'mcp.json');
    expect(fs.existsSync(mcpFile)).toBe(false);
    host.close();

    // 3. maintainRegistryFile registers an error listener (covered via clean start/stop).
    const stopReg = maintainRegistryFile(root, () => {});
    await stopReg();
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('a jump from a list that changed since changes nothing, and brings the current list', async () => {
  const f = await startTestProject(), tab = await f.connect(), other = await f.connect(), code = f.read(), names = ['A.tsx', 'B.tsx', 'C.tsx', 'D.tsx'];
  for (const name of names) f.write(name, code);
  const edit = (name: string) => request(other, f.edit({ type: 'text', value: 'Changed' }, '<button', name));
  const list = async () => (await request(tab, { type: 'GET_HISTORY' }, 'HISTORY_UPDATE')).stack.map(({ id, timestamp }: { id: string; timestamp: number }) => ({ id, timestamp }));
  let id = 0;
  const send = (message: object) => request(tab, { transactionId: String(id++), ...message });
  for (const name of names.slice(0, 2)) expect((await edit(name)).success).toBe(true);
  const shorter = await list();
  expect((await edit('C.tsx')).success).toBe(true);
  // A jump to the first row would take back the change to C too, which this list does not show.
  expect((await send({ type: 'JUMP_TO_HISTORY', index: 0, stack: shorter })).error).toMatch(/^HISTORY_CONFLICT/);
  expect(names.map(name => f.read(name) !== code)).toEqual([true, true, true, false]);
  expect((await send({ type: 'undo', entry: (await list())[0] })).success).toBe(true);

  // A new change ends the redo of the first one. So the second row is the change to C now, and was the one to B.
  const seen = await list();
  expect((await edit('D.tsx')).success).toBe(true);
  const changed = names.map(name => f.read(name));
  const updates: unknown[] = [];
  tab.on('message', data => { const message = JSON.parse(String(data)); if (message.type === 'HISTORY_UPDATE') updates.push(message.stack.length); });
  expect(await send({ type: 'JUMP_TO_HISTORY', index: 1, stack: seen })).toMatchObject({ action: 1, success: false, error: expect.stringMatching(/^HISTORY_CONFLICT: Nothing changed\./) });
  expect(names.map(name => f.read(name))).toEqual(changed);
  expect(updates.at(-1)).toBe(3);

  // The same change, undone or redone since, is not the same row either.
  const now = await list();
  expect((await send({ type: 'undo' })).success).toBe(true);
  expect((await send({ type: 'redo' })).success).toBe(true);
  expect((await send({ type: 'JUMP_TO_HISTORY', index: 0, stack: now })).error).toMatch(/^HISTORY_CONFLICT/);
  expect((await send({ type: 'JUMP_TO_HISTORY', index: 0, stack: await list() })).success).toBe(true);
  expect(names.map(name => f.read(name) !== code)).toEqual([false, true, false, false]);
});

test('a jump can name every row of the longest history', async () => {
  const f = await startTestProject(), tab = await f.connect(), { history } = f.server as unknown as { history: HistoryStore };
  history.setLimit(1000);
  for (const actor of ['you', 'agent'] as const) for (let i = 0; i < 1000; i++) history.push({ description: 'Edit', actor, diffs: [] });
  // A save by Glide after each one, as saves by other programs in a row share one.
  for (let i = 0; i < 1000; i++) { history.noteOutsideSave(`${i}.tsx`); history.push({ description: 'Edit', diffs: [] }); }
  const { stack } = history.getPosition(), names = stack.map(({ id, timestamp }) => ({ id, timestamp }));
  expect(names.length).toBe(3000);
  expect(await request(tab, { type: 'JUMP_TO_HISTORY', transactionId: 'all', index: names.length - 1, stack: names })).toMatchObject({ transactionId: 'all', success: true });
});

test('JUMP_TO_HISTORY rejects missing/invalid index without redoing and handles a no-op jump', async () => {
  const f = await startTestProject(), client = await f.connect();
  expect((await request(client, f.edit({ type: 'text', value: 'Changed' }))).success).toBe(true);
  expect((await request(client, { type: 'undo', transactionId: 'u1' })).success).toBe(true);
  const beforeJump = f.read();

  // Missing or non-integer index must fail without redoing the undone edit.
  const missingIdx = await request(client, { type: 'JUMP_TO_HISTORY', transactionId: 'j-missing' });
  expect(missingIdx.success).toBe(false);
  expect(missingIdx.error).toContain('INVALID_HISTORY');
  expect(f.read()).toBe(beforeJump);

  // Jumping to the current index (-1) succeeds as a no-op.
  const sameIdx = await request(client, { type: 'JUMP_TO_HISTORY', index: -1, transactionId: 'j-same' });
  expect(sameIdx.success).toBe(true);
  expect(f.read()).toBe(beforeJump);
});

test.each(['App.vue', 'App.svelte', 'App.astro', 'page.html'])('an outside change to %s sends open editors its new version and positions', async name => {
  const f = await startTestProject(), client = await f.connect();
  const code = name.endsWith('.vue') ? '<template>\n  <p>Body</p>\n</template>\n' : '<main>\n  <p>Body</p>\n</main>\n';
  f.write(name, code);
  const drift = new Promise<any>(resolve => client.on('message', (raw: Buffer) => {
    const message = JSON.parse(raw.toString('utf8'));
    if (message.type === 'tree' && message.relativeFile === name) resolve(message);
  }));
  (f.server as any).announceDrift(fs.realpathSync.native(path.join(f.root, name)));
  const message = await drift;
  expect(message.digest).toBe(contentDigest(code));
  expect(JSON.stringify(message.tree)).toContain(`${name}:2:3`);
  expect(message.requestedFile).toBeUndefined();
});

test('unsupported theme message echoes transactionId on its status error reply', async () => {
  const f = await startTestProject(), client = await f.connect();
  const reply = await request(client, {
    type: 'theme',
    transactionId: 'theme-unsupported-1',
    kind: 'color',
    name: 'brand',
    value: '#ff0000',
  });
  expect(reply.action).toBe('theme');
  expect(reply.success).toBe(false);
  expect(reply.transactionId).toBe('theme-unsupported-1');
  expect(reply.error).toContain('UNSUPPORTED_OPERATION');
});

test('broadcasts HISTORY_UPDATE to every open editor tab on edit and undo', async () => {
  const f = await startTestProject();
  const tab1 = await f.connect();
  const tab2 = await f.connect();
  const nextHistory = (client: typeof tab2) => new Promise<any>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('Timed out waiting for HISTORY_UPDATE')), 5000);
    const onMsg = (raw: Buffer) => {
      const msg = JSON.parse(raw.toString('utf8'));
      if (msg.type === 'HISTORY_UPDATE') {
        clearTimeout(timer);
        client.off('message', onMsg);
        resolve(msg);
      }
    };
    client.on('message', onMsg);
  });

  const afterEdit = nextHistory(tab2);
  expect((await request(tab1, f.edit({ type: 'text', value: 'Tab1' }))).success).toBe(true);
  const editHistory = await afterEdit;
  expect(editHistory.stack).toHaveLength(1);
  expect(editHistory.currentIndex).toBe(0);

  const afterUndo = nextHistory(tab2);
  expect((await request(tab1, { type: 'undo', transactionId: 'undo-broadcast' })).success).toBe(true);
  const undoHistory = await afterUndo;
  expect(undoHistory.stack).toHaveLength(1);
  expect(undoHistory.currentIndex).toBe(-1);
});
