import { expect, test } from 'vitest';
import { declarations } from './editor-script.js';
import { createMutationTransport } from '../../packages/overlay/src/mutation-transport.js';
import { createSourceMapping } from '../../packages/overlay/src/source-mapping.js';
import { getEditorHTML } from '../../packages/overlay/src/editor-html.js';
import * as vm from 'node:vm';

function fixture() {
  const sent: any[] = [], errors: string[] = [], rejected: string[] = [];
  let id = 0;
  const transport = createMutationTransport({ send: value => sent.push(JSON.parse(value)), digest: () => 'before',
    currentFile: () => 'App.tsx', id: () => `tx-${++id}`, error: value => errors.push(value),
    rejected: value => rejected.push(value), mapping: createSourceMapping() });
  const edit = (column = 5) => transport.send(JSON.stringify({ type: 'edit', file: 'App.tsx', line: 1, column, change: { type: 'text', value: 'New' } }));
  transport.connected();
  return { transport, sent, errors, rejected, edit };
}
test('serializes edits, remaps queued targets, and retries the exact transaction on reconnect', () => {
  const f = fixture();
  f.edit(); f.edit();
  expect(f.sent).toHaveLength(1);
  f.transport.disconnected();
  f.transport.connected();
  expect(f.sent[1]).toEqual(f.sent[0]);
  f.transport.accept({ type: 'status', transactionId: 'tx-1', success: true, selectionRemaps: [
    { oldSourceId: 'App.tsx:1:5', oldHash: 'aaaaaaaa', newHash: 'bbbbbbbb', newDigest: 'after', newCoordinates: { line: 2, column: 7 } },
  ] });
  expect(f.sent[2].edits[0]).toMatchObject({ line: 2, column: 7, hash: 'bbbbbbbb', expectedDigest: 'after' });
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

test.each(['source', 'parentId', 'siblingId', 'sources'])('cancels a queued structural edit when its %s reference was deleted', key => {
  const f = fixture();
  f.edit();
  const ref = 'App.tsx:1:9';
  f.transport.send(JSON.stringify({ type: 'edit', file: 'App.tsx', line: 1, column: 5,
    change: { type: 'paste', [key]: key === 'sources' ? [ref] : ref } }));
  f.transport.accept({ type: 'status', transactionId: 'tx-1', success: true,
    deletedSourceIds: [ref], selectionRemaps: [
      { oldSourceId: 'App.tsx:1:5', oldHash: 'aaaaaaaa', newHash: 'bbbbbbbb', newDigest: 'after', newCoordinates: { line: 1, column: 9 } },
    ] });
  expect(f.sent).toHaveLength(1);
  expect(f.transport.pending()).toBe(0);
  expect(f.errors[0]).toContain('deleted');
});

test('does not attach a fresh digest to a queued reference with a mismatched node hash', () => {
  const f = fixture();
  f.edit();
  f.transport.send(JSON.stringify({ type: 'edit', file: 'App.tsx', line: 1, column: 5, hash: 'cccccccc',
    change: { type: 'text', value: 'Wrong target' } }));
  f.transport.accept({ type: 'status', transactionId: 'tx-1', success: true, selectionRemaps: [
    { oldSourceId: 'App.tsx:1:5', oldHash: 'aaaaaaaa', newHash: 'bbbbbbbb', newDigest: 'after', newCoordinates: { line: 2, column: 7 } },
  ] });
  expect(f.sent).toHaveLength(1);
  expect(f.transport.pending()).toBe(0);
  expect(f.errors[0]).toContain('remapped safely');
});

test('the served transport releases a cancelled Apply without discarding staged changes', () => {
  const script = getEditorHTML().match(/<script>\s*([\s\S]*?)<\/script>/)![1];
  const start = script.indexOf('if (!sourceTransport) sourceTransport =');
  const initializer = script.slice(start, script.indexOf('socket.send =', start));
  const context = vm.createContext({ createSourceMapping });
  vm.runInContext(`
    ${declarations('createMutationTransport', 'normalizePathSlash', 'sameSourceFile', 'getFileDigest')}
    let sourceTransport = null;
    const sourceMapping = createSourceMapping();
    const sent = [], errors = [];
    const socket = { sendRaw: value => sent.push(JSON.parse(value)) };
    const fileDigests = new Map([['App.tsx', 'before']]), sourceFileAliases = new Map();
    let currentFile = 'App.tsx';
    const crypto = { randomUUID: () => 'live' };
    const showToast = (kind, value) => errors.push(value);
    let pendingBatch = { batchId: 'staged' };
    const stagedEdits = new Map([['target', 'unsaved']]);
    let refreshed = false;
    const updateStagingBarUI = () => { refreshed = true; };
    ${initializer}
    sourceTransport.connected();
    const edit = { file: 'App.tsx', line: 1, column: 1, change: { type: 'text', value: 'New' } };
    sourceTransport.send(JSON.stringify({ type: 'edit', ...edit }));
    sourceTransport.send(JSON.stringify({ type: 'batch-edit', batchId: 'staged', edits: [edit] }));
    sourceTransport.accept({ type: 'status', transactionId: 'edit:live', success: false });
    if (pendingBatch !== null || !refreshed || stagedEdits.get('target') !== 'unsaved' || sent.length !== 1) {
      throw new Error('Served Apply state was not preserved and released');
    }
  `, context);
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

  transport.accept({
    type: 'status',
    transactionId: 'tx-1',
    success: true,
    selectionRemaps: [
      { oldSourceId: 'App.tsx:1:5', oldHash: 'aaaaaaaa', newHash: 'bbbbbbbb', newDigest: 'after', newCoordinates: { line: 1, column: 5 } },
    ],
  });
  expect(sent).toHaveLength(2);
  expect(sent[1]).toEqual({ type: 'theme', transactionId: 'tx-2', kind: 'color', name: 'brand', value: '#ff0000' });

  transport.send(JSON.stringify({ type: 'undo' }));
  expect(errors[0]).toContain('Wait');

  transport.accept({ type: 'status', transactionId: 'tx-2', success: true });
  expect(sent).toHaveLength(3);
  expect(sent[2].batchId).toBe('tx-3');
  expect(sent[2].edits[0]).toMatchObject({ hash: 'bbbbbbbb', expectedDigest: 'after' });
});

test('remaps queued edits and deletion checks across file path aliases using sameFile', () => {
  const sent: any[] = [], errors: string[] = [];
  let seq = 0;
  const sameFile = (a: string, b: string) => {
    const na = a.replace(/\\/g, '/').toLowerCase();
    const nb = b.replace(/\\/g, '/').toLowerCase();
    return na === nb || na.endsWith('/' + nb) || nb.endsWith('/' + na);
  };
  const transport = createMutationTransport({
    send: value => sent.push(JSON.parse(value)),
    digest: () => 'before',
    currentFile: () => 'src/App.tsx',
    id: () => `tx-${++seq}`,
    error: msg => errors.push(msg),
    sameFile,
    mapping: createSourceMapping(),
  });
  transport.connected();
  transport.send(JSON.stringify({ type: 'edit', file: 'C:/proj/src/App.tsx', line: 1, column: 5, change: { type: 'text', value: 'One' } }));
  transport.send(JSON.stringify({ type: 'edit', file: 'src/App.tsx', line: 1, column: 5, change: { type: 'text', value: 'Two' } }));
  transport.accept({
    type: 'status',
    transactionId: 'tx-1',
    success: true,
    selectionRemaps: [
      { oldSourceId: 'C:/proj/src/App.tsx:1:5', oldHash: 'aaaaaaaa', newHash: 'bbbbbbbb', newDigest: 'after', newCoordinates: { line: 2, column: 7 } },
    ],
  });
  expect(errors).toEqual([]);
  expect(sent).toHaveLength(2);
  expect(sent[1].edits[0]).toMatchObject({ file: 'src/App.tsx', line: 2, column: 7, hash: 'bbbbbbbb', expectedDigest: 'after' });
});

test('captures sideEffectDigests, refreshes queued digests across saves/undo, and reports stale side-effect files', () => {
  const sent: any[] = [], errors: string[] = [], stale: string[][] = [];
  let seq = 0;
  const digests = new Map<string, string>([
    ['src/Button.tsx', 'btn-1'],
    ['src/button-variants.ts', 'var-1'],
  ]);
  const sameFile = (a: string, b: string) => {
    const na = a.replace(/\\/g, '/').toLowerCase();
    const nb = b.replace(/\\/g, '/').toLowerCase();
    return na === nb || na.endsWith('/' + nb) || nb.endsWith('/' + na);
  };
  const transport = createMutationTransport({
    send: value => sent.push(JSON.parse(value)),
    digest: file => digests.get(file.replace(/\\/g, '/')),
    currentFile: () => 'src/Button.tsx',
    id: () => `tx-${++seq}`,
    error: msg => errors.push(msg),
    stale: files => stale.push(files),
    sameFile,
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
  transport.send(JSON.stringify({
    type: 'edit', file: 'src/Button.tsx', line: 3, column: 10,
    sideEffectFiles: ['src/button-variants.ts'],
    change: { type: 'class', property: 'paddingBottom', value: '12px', classTarget: { kind: 'cva-base', definition: 'buttonVariants' } },
  }));
  expect(sent).toHaveLength(1);
  expect(sent[0].edits[0].sideEffectFiles).toBeUndefined();
  expect(sent[0].edits[0].sideEffectDigests).toEqual({ 'src/button-variants.ts': 'var-1' });

  // Commit changes only button-variants.ts -> queued tx-3 must refresh its sideEffectDigests from changedFiles.
  const activeId = sent[0].batchId;
  transport.accept({
    type: 'status',
    transactionId: activeId,
    success: true,
    changedFiles: [{ path: 'C:/repo/src/button-variants.ts', relativePath: 'src/button-variants.ts', newDigest: 'var-2' }],
    selectionRemaps: [
      { oldSourceId: 'src/Button.tsx:3:10', oldHash: 'aaaa1111', newHash: 'aaaa1111', newDigest: 'btn-1', newCoordinates: { line: 3, column: 10 } },
    ],
  });
  expect(errors).toEqual([]);
  expect(sent).toHaveLength(2);
  expect(sent[1].edits[0].sideEffectDigests).toEqual({ 'src/button-variants.ts': 'var-2' });

  // STALE_DIGEST names both primary file and side-effect files.
  transport.accept({ type: 'status', transactionId: sent[1].batchId, success: false, error: 'STALE_DIGEST: External file drifted.' });
  expect(stale).toEqual([['src/Button.tsx', 'src/button-variants.ts']]);
});

test('remaps queued edits targeting a file modified as an external side effect and keeps untouched primary edits valid without synthetic remaps', () => {
  const sameFile = (a: string, b: string) => {
    const na = a.replace(/\\/g, '/').toLowerCase();
    const nb = b.replace(/\\/g, '/').toLowerCase();
    return na === nb || na.endsWith('/' + nb) || nb.endsWith('/' + na);
  };

  // Case A: primary file is untouched (no selectionRemaps for src/Button.tsx); tx-2 must still transmit with updated sideEffectDigests.
  {
    const sent: any[] = [], errors: string[] = [];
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
      sameFile,
      mapping: createSourceMapping(),
    });
    transport.connected();
    transport.send(JSON.stringify({
      type: 'edit', file: 'src/Button.tsx', line: 3, column: 10,
      sideEffectFiles: ['src/button-variants.ts'],
      change: { type: 'class', property: 'paddingTop', value: '8px', classTarget: { kind: 'cva-base', definition: 'buttonVariants' } },
    }));
    transport.send(JSON.stringify({
      type: 'edit', file: 'src/Button.tsx', line: 3, column: 10,
      sideEffectFiles: ['src/button-variants.ts'],
      change: { type: 'class', property: 'paddingBottom', value: '12px', classTarget: { kind: 'cva-base', definition: 'buttonVariants' } },
    }));
    transport.accept({
      type: 'status',
      transactionId: sent[0].batchId,
      success: true,
      changedFiles: [{ path: 'C:/repo/src/button-variants.ts', relativePath: 'src/button-variants.ts', newDigest: 'var-2' }],
      selectionRemaps: [],
    });
    expect(errors).toEqual([]);
    expect(sent).toHaveLength(2);
    expect(sent[1].edits[0]).toMatchObject({
      file: 'src/Button.tsx',
      line: 3,
      column: 10,
      expectedDigest: 'btn-1',
      sideEffectDigests: { 'src/button-variants.ts': 'var-2' },
    });
  }

  // Case B: tx-1 modifies external JSX file src/Button.tsx; queued tx-2 targeting src/Button.tsx directly must be remapped.
  {
    const sent: any[] = [], errors: string[] = [];
    let seq = 0;
    const digests = new Map<string, string>([
      ['src/IconButton.tsx', 'icon-1'],
      ['src/Button.tsx', 'btn-1'],
    ]);
    const transport = createMutationTransport({
      send: value => sent.push(JSON.parse(value)),
      digest: file => digests.get(file.replace(/\\/g, '/')),
      currentFile: () => 'src/IconButton.tsx',
      id: () => `tx-${++seq}`,
      error: msg => errors.push(msg),
      sameFile,
      mapping: createSourceMapping(),
    });
    transport.connected();
    transport.send(JSON.stringify({
      type: 'edit', file: 'src/IconButton.tsx', line: 4, column: 5,
      sideEffectFiles: ['src/Button.tsx'],
      change: { type: 'class', property: 'paddingTop', value: '8px', classTarget: { kind: 'cva-base', definition: 'sharedBtn' } },
    }));
    transport.send(JSON.stringify({
      type: 'edit', file: 'src/Button.tsx', line: 10, column: 5,
      change: { type: 'class', property: 'marginTop', value: '16px' },
    }));
    transport.accept({
      type: 'status',
      transactionId: sent[0].batchId,
      success: true,
      changedFiles: [{ path: 'C:/repo/src/Button.tsx', relativePath: 'src/Button.tsx', newDigest: 'btn-2' }],
      selectionRemaps: [
        { oldSourceId: 'C:/repo/src/Button.tsx:10:5', oldHash: 'aaaa1111', newHash: 'bbbb2222', newDigest: 'btn-2', newCoordinates: { line: 12, column: 5 } },
      ],
    });
    expect(errors).toEqual([]);
    expect(sent).toHaveLength(2);
    expect(sent[1].edits[0]).toMatchObject({
      file: 'src/Button.tsx',
      line: 12,
      column: 5,
      hash: 'bbbb2222',
      expectedDigest: 'btn-2',
    });
  }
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

  // Case 1: Active request succeeds with merged previewVersions [10, 11]; queued edit [12] fails remap and cancels.
  transport.send(JSON.stringify({
    type: 'edit', file: 'src/App.tsx', line: 1, column: 1, previewVersions: [10, 11],
    change: { type: 'style', value: { color: 'red', padding: '8px' } },
  }));
  transport.send(JSON.stringify({
    type: 'edit', file: 'src/App.tsx', line: 2, column: 1, previewVersion: 12,
    change: { type: 'text', value: 'Cancelled' },
  }));
  // Wire payload must not leak previewVersion or previewVersions.
  expect(sent[0].edits[0].previewVersion).toBeUndefined();
  expect(sent[0].edits[0].previewVersions).toBeUndefined();

  const remapCancelResult = transport.accept({
    type: 'status',
    transactionId: sent[0].batchId,
    success: true,
    changedFiles: [{ path: 'src/App.tsx', newDigest: 'd2' }],
    selectionRemaps: [],
  });
  expect(remapCancelResult).toEqual({
    accepted: true,
    savedVersions: [10, 11],
    rolledBackVersions: [12],
  });
  expect(rejected).toEqual(['tx-2']);

  // Case 2: Immediate edit [20] succeeds without emitting a global cutoff covering an unsent earlier draft (e.g. v19).
  transport.send(JSON.stringify({
    type: 'edit', file: 'src/App.tsx', line: 3, column: 1, previewVersion: 20,
    change: { type: 'text', value: 'Immediate' },
  }));
  const immediateResult = transport.accept({
    type: 'status',
    transactionId: sent[1].batchId,
    success: true,
    changedFiles: [{ path: 'src/App.tsx', newDigest: 'd3' }],
    selectionRemaps: [],
  });
  expect(immediateResult).toEqual({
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
  expect(failResult).toEqual({
    accepted: true,
    savedVersions: [],
    rolledBackVersions: [30, 31],
  });
});
