import * as fs from 'node:fs';
import * as path from 'node:path';
import { afterEach, expect, test } from 'vitest';
import { closeTestProjects, request, startTestProject } from './server-fixture.js';

afterEach(closeTestProjects);

test('a field of the wrong type is refused by name and leaves the file alone', async () => {
  const f = await startTestProject(), client = await f.connect(), before = f.read();
  const edit = f.edit({ type: 'text', value: 'Changed' });
  // The transaction ID lets the editor's queue settle the request instead of waiting forever.
  expect(await request(client, { ...edit, file: 42 })).toEqual({
    type: 'status', action: 'edit', success: false, transactionId: edit.transactionId, error: 'INVALID_MESSAGE: edit.file must be text.',
  });
  const batch = { type: 'batch-edit', batchId: 'b1', edits: [edit, { ...edit, change: { type: 'class', property: ['color'], value: 'red' } }] };
  // The editor lets go of its staged edits only when a reply names both the batch and this action.
  expect(await request(client, batch)).toMatchObject({
    action: 'batch-edit', success: false, transactionId: 'b1', error: 'INVALID_MESSAGE: batch-edit.edits[1].change.property must be text.',
  });
  expect(f.read()).toBe(before);
});

test.each([
  [{ type: 'resolve_component', componentName: 42 }, 'resolve_component.componentName must be text.'],
  [{ type: 'theme', kind: 'size', name: 'brand', value: '#fff' }, 'theme.kind must be one of color, font.'],
  [{ type: 'edit', file: 'App.tsx', line: '1', column: 1, change: { type: 'text' } }, 'edit.line must be a number.'],
  [{ type: 'edit', file: 'App.tsx', line: 1, column: 1, sideEffectDigests: { 'a.ts': 1 }, change: { type: 'text' } }, 'edit.sideEffectDigests.a.ts must be text.'],
  [{ type: 'edit', file: 'App.tsx', line: 1, column: 1, change: 'text' }, 'edit.change must be an object.'],
  [{ type: 'batch-edit', batchId: 'b1', edits: {} }, 'batch-edit.edits must be a list.'],
])('refuses %j', async (message, reason) => {
  const f = await startTestProject(), client = await f.connect();
  expect((await request(client, message)).error).toBe(`INVALID_MESSAGE: ${reason}`);
});

test('a refusal names the request it answers', async () => {
  const f = await startTestProject(), client = await f.connect();
  expect(await request(client, { type: 'get-element-source', requestId: 7, file: 'App.tsx', line: '1', column: 1 })).toEqual({
    type: 'status', action: 'get-element-source', requestId: 7, success: false, error: 'INVALID_MESSAGE: get-element-source.line must be a number.',
  });
});

test('null in an optional field means the field is absent, and a null value still removes an attribute', async () => {
  const f = await startTestProject('const App = () => <main><button title="Go">A</button></main>;'), client = await f.connect();
  const removed = await request(client, { ...f.edit({ type: 'attribute', property: 'title', value: null, siblingId: null }), hash: null, breakpoint: null });
  expect(removed.success, removed.error).toBe(true);
  expect(f.read()).toBe('const App = () => <main><button>A</button></main>;');
});

test('a request the editor sends before any file is open keeps its own reply', async () => {
  const f = await startTestProject(), client = await f.connect();
  const reply = await request(client, { type: 'get-element-source', requestId: 7, file: null, line: 1, column: 1 }, 'element-source');
  expect(reply).toMatchObject({ requestId: 7, success: false, error: expect.stringContaining('INVALID_PATH') });
});

test.each(['nope', 'toString', 'hello'])('answers the unknown type %s', async type => {
  const f = await startTestProject(), client = await f.connect();
  expect((await request(client, { type })).error).toBe(`Unsupported message type: ${type}`);
});

test('a file that has no props to edit is refused before its version is recorded', async () => {
  const f = await startTestProject(), client = await f.connect(), file = path.join(f.root, 'App.vue');
  const { revisions } = (f.server as unknown as { mutations: { revisions: { knows(file: string): boolean } } }).mutations;
  fs.writeFileSync(file, '<template><p>Hi</p></template>\n');
  const reply = await request(client, { type: 'inspect-props', requestId: 8, file: 'App.vue', line: 1, column: 11, expectedDigest: 'old' }, 'source-props');
  expect(reply.error).toMatch(/^UNSUPPORTED_ADAPTER: /);
  await request(client, { type: 'inspect-props', requestId: 9, file: 'App.tsx', line: 1, column: 1 }, 'source-props');
  expect([revisions.knows(file), revisions.knows(path.join(f.root, 'App.tsx'))]).toEqual([false, true]);
});
