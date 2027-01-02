import { expect, test } from 'vitest';
import { declarations, servedStaging, servedTransport } from './editor-script.js';
import { createMutationScope } from '../../packages/overlay/src/mutation-scope.js';
import { createMutationTransport } from '../../packages/overlay/src/mutation-transport.js';
import { createSourceMapping } from '../../packages/overlay/src/source-mapping.js';
import * as vm from 'node:vm';

function fixture() {
  const sent: any[] = [], errors: string[] = [], rejected: string[] = [];
  let id = 0;
  const transport = createMutationTransport({ send: value => sent.push(JSON.parse(value)), digest: () => 'before',
    currentFile: () => 'App.tsx', id: () => `tx-${++id}`, error: value => errors.push(value),
    rejected: value => rejected.push(value), mapping: createSourceMapping() });
  const edit = (column = 5, previewVersion?: number) => transport.send(JSON.stringify({ type: 'edit', file: 'App.tsx', line: 1, column, previewVersion, change: { type: 'text', value: 'New' } }));
  transport.connected();
  return { transport, sent, errors, rejected, edit };
}
test('serializes edits, and retries the exact transaction on reconnect', () => {
  const f = fixture();
  f.edit(); f.edit();
  expect(f.sent).toHaveLength(1);
  f.transport.disconnected();
  f.transport.connected();
  expect(f.sent[1]).toEqual(f.sent[0]);
  f.transport.accept({ type: 'status', transactionId: 'tx-1', success: true });
  expect(f.sent[2].batchId).toBe('tx-2');
  expect(f.errors).toEqual([]);
});
test('does not commit queued changes after a rejected revision', () => {
  const f = fixture(); f.edit(); f.edit();
  f.transport.accept({ type: 'status', transactionId: 'tx-1', success: false });
  expect(f.sent).toHaveLength(1);
  expect(f.transport.pending()).toBe(0);
  expect(f.errors[0]).toContain('cancelled');
  expect(f.rejected).toEqual(['tx-2']);
});
test('an edit that was saved before its answer was lost keeps its preview, and the edits after it still go out', () => {
  const f = fixture(); f.edit(5, 7); f.edit();
  expect(f.transport.accept({ type: 'status', transactionId: 'tx-1', success: false, error: 'ALREADY_SAVED: This was saved before.' }))
    .toMatchObject({ accepted: true, savedVersions: [7], rolledBackVersions: [] });
  expect(f.sent.map(message => message.batchId)).toEqual(['tx-1', 'tx-2']);
  expect([f.errors, f.rejected]).toEqual([[], []]);
});
test('names the files of a stale-digest rejection so the editor can reload them', () => {
  const stale: string[][] = [];
  const transport = createMutationTransport({ send: () => {}, digest: () => 'before', currentFile: () => 'App.tsx', id: () => 'tx-1',
    error: () => {}, stale: files => stale.push(files), mapping: createSourceMapping() });
  transport.connected();
  transport.send(JSON.stringify({ type: 'edit', file: 'src/App.vue', line: 1, column: 5, change: { type: 'text', value: 'New' } }));
  transport.accept({ type: 'status', transactionId: 'tx-1', success: false, error: 'STALE_DIGEST: File changed before operation tx-1:0.' });
  expect(stale).toEqual([['src/App.vue']]);
});
test('normalizes structural controls and preserves paste destination', () => {
  const f = fixture();
  f.transport.send(JSON.stringify({ type: 'reparent', file: 'App.tsx', sourceId: 'App.tsx:2:4', newParentId: 'App.tsx:1:1' }));
  expect(f.sent[0].edits[0]).toMatchObject({ line: 2, column: 4, expectedDigest: 'before', change: { type: 'reparent', parentId: 'App.tsx:1:1' } });
});
test('keeps staged retry identifiers and rejects history while source writes are pending', () => {
  const f = fixture();
  const batch = JSON.stringify({ type: 'batch-edit', batchId: 'staged', edits: [{ file: 'App.tsx', line: 1, column: 1, expectedDigest: 'captured', change: { type: 'text', value: 'New' } }] });
  f.transport.send(batch); f.transport.send(batch);
  expect(f.sent[1]).toEqual(f.sent[0]);
  expect(f.sent[0].edits[0].expectedDigest).toBe('captured');
  f.transport.send(JSON.stringify({ type: 'undo' }));
  expect(f.errors[0]).toContain('Wait');
});

test('a queued edit keeps the version and the places it was made on, so the server can follow all of them', () => {
  const versions: Record<string, string> = { 'App.tsx': 'a1', 'variants.ts': 'v1' };
  const sent: any[] = []; // any: whatever the transport put on the wire, parsed back
  const errors: string[] = [];
  let id = 0;
  const transport = createMutationTransport({ send: value => sent.push(JSON.parse(value)), digest: file => versions[file],
    currentFile: () => 'App.tsx', id: () => `tx-${++id}`, error: value => errors.push(value), mapping: createSourceMapping() });
  transport.connected();
  const change = { type: 'paste', source: 'App.tsx:1:9', parentId: 'App.tsx:1:1', siblingId: 'App.tsx:4:1', sources: ['App.tsx:1:9'] };
  transport.send(JSON.stringify({ type: 'edit', file: 'App.tsx', line: 1, column: 9, change: { type: 'delete' } }));
  transport.send(JSON.stringify({ type: 'edit', file: 'App.tsx', line: 1, column: 5, hash: 'cccccccc', sideEffectFiles: ['variants.ts'], change }));

  // The first save moved and deleted what the second one names.
  Object.assign(versions, { 'App.tsx': 'a2', 'variants.ts': 'v2' });
  transport.accept({ type: 'status', transactionId: 'tx-1', success: true, deletedSourceIds: ['App.tsx:1:9'],
    changedFiles: [{ path: 'App.tsx', relativePath: 'App.tsx', oldDigest: 'a1', newDigest: 'a2', revisionId: '' }],
    selectionRemaps: [{ oldSourceId: 'App.tsx:1:5', oldHash: 'aaaaaaaa', newHash: 'bbbbbbbb', newDigest: 'a2', newCoordinates: { line: 2, column: 7 } }] });
  expect(sent[1].edits).toEqual([{ type: 'edit', file: 'App.tsx', line: 1, column: 5, hash: 'cccccccc', operationId: 'tx-2:0',
    expectedDigest: 'a1', sideEffectDigests: { 'variants.ts': 'v1' }, change }]);
  expect(errors).toEqual([]);
});

test('the served transport releases a cancelled Apply without discarding staged changes', () => {
  const context = vm.createContext({ createSourceMapping, createMutationScope });
  vm.runInContext(`
    ${declarations('normalizePathSlash', 'sameSourceFile', 'getFileDigest', 'parseSource')}
    const sourceMapping = createSourceMapping();
    const ownerProofs = new Map(), mutationScope = createMutationScope(() => ({}));
    const fileDigests = new Map([['App.tsx', 'before']]), sourceFileAliases = new Map();
    let currentFile = 'App.tsx';
    const crypto = { randomUUID: () => 'live', getRandomValues: values => values };
    function showToast() {} const artboards = { post() {}, breakpoints: () => null };
    ${servedTransport()}
    ${servedStaging()}
    staging.stage('App.tsx:1:1', { type: 'text', value: 'New' });
    transport.send({ type: 'edit', file: 'App.tsx', line: 1, column: 1, change: { type: 'text', value: 'New' } });
    staging.apply();
    const queued = sent.length;
    receive({ type: 'status', transactionId: 'edit:live', success: false });
    const cancelled = [staging.count(), stagingBar['staging-count'].textContent, sent.length];
    staging.apply();
  `, context);
  expect(vm.runInContext('[queued, cancelled, sent.map(message => message.batchId)]', context))
    .toEqual([1, [1, '1 change staged', 1], ['edit:live', 'batch:live']]);
});

test('serializes theme messages behind source edits and blocks history while theme is in flight', () => {
  const sent: any[] = [], errors: string[] = [];
  let seq = 0;
  const transport = createMutationTransport({
    send: value => sent.push(JSON.parse(value)),
    digest: () => 'before',
    currentFile: () => 'App.tsx',
    id: () => `tx-${++seq}`,
    error: msg => errors.push(msg),
    mapping: createSourceMapping(),
  });
  transport.connected();
  transport.send(JSON.stringify({ type: 'edit', file: 'App.tsx', line: 1, column: 5, change: { type: 'text', value: 'A' } }));
  transport.send(JSON.stringify({ type: 'theme', kind: 'color', name: 'brand', value: '#ff0000' }));
  transport.send(JSON.stringify({ type: 'edit', file: 'App.tsx', line: 1, column: 5, change: { type: 'text', value: 'B' } }));
  expect(sent).toHaveLength(1);

  transport.accept({ type: 'status', transactionId: 'tx-1', success: true });
  expect(sent).toHaveLength(2);
  expect(sent[1]).toEqual({ type: 'theme', transactionId: 'tx-2', kind: 'color', name: 'brand', value: '#ff0000' });

  transport.send(JSON.stringify({ type: 'undo' }));
  expect(errors[0]).toContain('Wait');

  transport.accept({ type: 'status', transactionId: 'tx-2', success: true });
  expect(sent).toHaveLength(3);
  expect(sent[2].batchId).toBe('tx-3');
});

test('captures sideEffectDigests, and reports stale side-effect files', () => {
  const sent: any[] = [], errors: string[] = [], stale: string[][] = [];
  let seq = 0;
  const digests = new Map<string, string>([
    ['src/Button.tsx', 'btn-1'],
    ['src/button-variants.ts', 'var-1'],
  ]);
  const transport = createMutationTransport({
    send: value => sent.push(JSON.parse(value)),
    digest: file => digests.get(file.replace(/\\/g, '/')),
    currentFile: () => 'src/Button.tsx',
    id: () => `tx-${++seq}`,
    error: msg => errors.push(msg),
    stale: files => stale.push(files),
    mapping: createSourceMapping(),
  });
  transport.connected();

  // Missing side-effect digest refuses locally before queuing.
  transport.send(JSON.stringify({
    type: 'edit', file: 'src/Button.tsx', line: 3, column: 10,
    sideEffectFiles: ['src/missing-variants.ts'],
    change: { type: 'class', property: 'paddingTop', value: '8px' },
  }));
  expect(sent).toHaveLength(0);
  expect(errors[0]).toContain('Source mapping is not ready');
  errors.length = 0;

  transport.send(JSON.stringify({
    type: 'edit', file: 'src/Button.tsx', line: 3, column: 10,
    sideEffectFiles: ['src/button-variants.ts'],
    change: { type: 'class', property: 'paddingTop', value: '8px', classTarget: { kind: 'cva-base', definition: 'buttonVariants' } },
  }));
  expect(sent).toHaveLength(1);
  expect(sent[0].edits[0].sideEffectFiles).toBeUndefined();
  expect(sent[0].edits[0].sideEffectDigests).toEqual({ 'src/button-variants.ts': 'var-1' });

  // STALE_DIGEST names both primary file and side-effect files.
  transport.accept({ type: 'status', transactionId: sent[0].batchId, success: false, error: 'STALE_DIGEST: External file drifted.' });
  expect(stale).toEqual([['src/Button.tsx', 'src/button-variants.ts']]);
});

test('returns per-request savedVersions and separate rolledBackVersions for cancelled queued edits', () => {
  const sent: any[] = [], errors: string[] = [], rejected: string[] = [];
  let seq = 0;
  const transport = createMutationTransport({
    send: value => sent.push(JSON.parse(value)),
    digest: () => 'd1',
    currentFile: () => 'src/App.tsx',
    id: () => `tx-${++seq}`,
    error: msg => errors.push(msg),
    rejected: id => rejected.push(id),
    mapping: createSourceMapping(),
  });
  transport.connected();

  // Case 1: Active request succeeds with merged previewVersions [10, 11].
  transport.send(JSON.stringify({
    type: 'edit', file: 'src/App.tsx', line: 1, column: 1, previewVersions: [10, 11],
    change: { type: 'style', value: { color: 'red', padding: '8px' } },
  }));
  // Wire payload must not leak previewVersion or previewVersions.
  expect(sent[0].edits[0].previewVersion).toBeUndefined();
  expect(sent[0].edits[0].previewVersions).toBeUndefined();
  expect(transport.accept({ type: 'status', transactionId: sent[0].batchId, success: true }))
    .toMatchObject({ accepted: true, savedVersions: [10, 11], rolledBackVersions: [] });

  // Case 2: Immediate edit [20] succeeds without emitting a global cutoff covering an unsent earlier draft (e.g. v19).
  transport.send(JSON.stringify({
    type: 'edit', file: 'src/App.tsx', line: 3, column: 1, previewVersion: 20,
    change: { type: 'text', value: 'Immediate' },
  }));
  const immediateResult = transport.accept({
    type: 'status',
    transactionId: sent[1].batchId,
    success: true,
  });
  expect(immediateResult).toMatchObject({
    accepted: true,
    savedVersions: [20],
    rolledBackVersions: [],
  });

  // Case 3: Active request [30] fails while queued [31] is pending -> both roll back together.
  transport.send(JSON.stringify({
    type: 'edit', file: 'src/App.tsx', line: 4, column: 1, previewVersion: 30,
    change: { type: 'text', value: 'Fail A' },
  }));
  transport.send(JSON.stringify({
    type: 'edit', file: 'src/App.tsx', line: 5, column: 1, previewVersion: 31,
    change: { type: 'text', value: 'Fail B' },
  }));
  const failResult = transport.accept({
    type: 'status',
    transactionId: sent[2].batchId,
    success: false,
    error: 'STALE_DIGEST: changed',
  });
  expect(rejected).toEqual(['tx-4']);
  expect(failResult).toEqual({
    accepted: true,
    savedVersions: [],
    rolledBackVersions: [30, 31],
  });
});
