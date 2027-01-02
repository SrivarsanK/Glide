import * as crypto from 'node:crypto';
import * as path from 'node:path';
import { describe, expect, test, beforeEach, vi } from 'vitest';
import { defaultTailwindTheme, type HistoryRemap } from '../../packages/core/src/index.js';
import { HistoryStore, type HistoryAction } from '../../packages/server/src/history-manager.js';

const sha256 = (value: string) => crypto.createHash('sha256').update(value).digest('hex');

/** Plans an undo, redo or jump on files that still hold what Glide saved last. */
const plan = (store: HistoryStore, action: HistoryAction) =>
  store.prepareRestore(action, {
    read: file => ({ content: store.savedDiffs().filter(diff => diff.file === file).pop()!.after }), savers: () => new Set(), isReplaced: () => false, theme: defaultTailwindTheme,
  });

function step(store: HistoryStore, action: HistoryAction) {
  const { writes, confirm } = plan(store, action);
  confirm();
  return writes;
}

describe('HistoryStore Undo/Redo System', () => {
  let store: HistoryStore;

  beforeEach(() => {
    store = new HistoryStore();
  });

  test('should record changes and support undo/redo', () => {
    store.push({
      description: 'First edit',
      diffs: [{ file: 'src/App.tsx', before: 'Initial content', after: 'First edit' }]
    });

    const state1 = store.getState();
    expect(state1.stack.length).toBe(1);
    expect(state1.currentIndex).toBe(0);

    expect(step(store, 'undo')).toMatchObject([{ file: 'src/App.tsx', before: 'First edit', after: 'Initial content' }]);
    expect(store.getState()).toMatchObject({ currentIndex: -1, stack: [{ actor: 'you', undone: 1 }] });

    expect(step(store, 'redo')).toMatchObject([{ file: 'src/App.tsx', before: 'Initial content', after: 'First edit' }]);
    expect(store.getState().currentIndex).toBe(0);
    expect(store.getState().stack[0].undone).toBeUndefined();
  });

  test('a step names its versions until it is undone in a file that others changed since', () => {
    const file = 'notes.css', a = 'a {}\n', ab = 'a {}\nb {}\n', names = () => store.getState().stack[0].diffs[0].versions;
    store.push({ description: 'Add b', diffs: [{ file, before: a, after: ab, versions: ['one', 'two'] }] });
    const restore = (action: HistoryAction, content: string, version?: string) => {
      const { writes, confirm } = store.prepareRestore(action, { read: () => ({ content, version }), savers: () => new Set(), isReplaced: () => false, theme: defaultTailwindTheme });
      confirm();
      return writes[0].versions;
    };
    expect([restore('undo', ab, 'two'), names()]).toEqual([['two', 'one'], ['one', 'two']]);
    expect([restore('redo', a, 'one'), names()]).toEqual([['one', 'two'], ['one', 'two']]);
    expect([restore('undo', `c {}\n${ab}`), names()]).toEqual([undefined, undefined]);
  });

  test('should clear redo stack when recording a new change', () => {
    store.push({
      description: 'First edit',
      diffs: [{ file: 'src/App.tsx', before: 'Initial content', after: 'First edit' }]
    });
    step(store, 'undo');
    expect(store.getState().currentIndex).toBe(-1);

    store.push({
      description: 'New branch edit',
      diffs: [{ file: 'src/App.tsx', before: 'Initial content', after: 'New branch edit' }]
    });
    expect(store.getState().stack.length).toBe(1);
    expect(store.getState().currentIndex).toBe(0);
  });

  test('should support sequential undos and redos', () => {
    store.push({
      description: 'V1',
      diffs: [{ file: 'src/App.tsx', before: 'Initial content', after: 'V1' }]
    });
    store.push({
      description: 'V2',
      diffs: [{ file: 'src/App.tsx', before: 'V1', after: 'V2' }]
    });
    store.push({
      description: 'V3',
      diffs: [{ file: 'src/App.tsx', before: 'V2', after: 'V3' }]
    });

    expect(store.getState().stack.length).toBe(3);

    expect(['undo', 'undo', 'redo', 'redo'].map(action => step(store, action as HistoryAction)[0].after)).toEqual(['V2', 'V1', 'V2', 'V3']);
  });

  test('a typing step keeps its ID and gets a later time with every save in it, even within one millisecond', () => {
    const clock = vi.spyOn(Date, 'now').mockReturnValue(1000);
    try {
      const store = new HistoryStore();
      const type = (before: string, after: string) => store.push({ description: 'Type', diffs: [{ file: 'App.tsx', before, after }], squashKey: 'text:App.tsx:1:1:1' });
      type('', 'H');
      const [first] = store.getState().stack;
      type('H', 'He');
      type('He', 'Hel');
      expect(store.getState().stack).toMatchObject([{ id: first.id, timestamp: first.timestamp + 2 }]);
      expect(store.getPosition()).toEqual({ stack: [{ id: first.id, timestamp: first.timestamp + 2 }], currentIndex: 0 });
    } finally { clock.mockRestore(); }
  });

  test('typing squash preserves intervening external edits instead of overwriting them', () => {
    store.push({
      description: 'Type H',
      squashKey: 'text:App.tsx:1:1:1',
      diffs: [{ file: 'App.tsx', before: '<p>A</p>', after: '<p>H</p>' }],
    });
    // Contiguous keystroke squashes cleanly.
    store.push({
      description: 'Type Hi',
      squashKey: 'text:App.tsx:1:1:1',
      diffs: [{ file: 'App.tsx', before: '<p>H</p>', after: '<p>Hi</p>' }],
    });
    expect(store.getState().stack).toHaveLength(1);
    expect(store.getState().stack[0].diffs[0]).toEqual({ file: 'App.tsx', before: '<p>A</p>', after: '<p>Hi</p>' });

    // Intervening external edit breaks contiguity (`before !== existing.after`), so it starts a new entry.
    store.push({
      description: 'Type Hi!',
      squashKey: 'text:App.tsx:1:1:1',
      diffs: [{ file: 'App.tsx', before: '// external\n<p>Hi</p>', after: '// external\n<p>Hi!</p>' }],
    });
    expect(store.getState().stack).toHaveLength(2);
    expect(store.getState().stack[1].diffs[0].before).toBe('// external\n<p>Hi</p>');
  });

  test('prepareRestore inverts selectionRemaps, expands createdSourceIds aliases into deletedSourceIds, and restores forward metadata on redo', () => {
    const before = '<main><div/><span/></main>';
    const after = '<main><p/><div/><span/></main>';
    store.push({
      description: 'Edit with aliases',
      diffs: [{ file: 'C:\\repo\\src\\App.tsx', before, after }],
      selectionRemaps: [
        { oldSourceId: 'C:/repo/src/App.tsx:3:40', oldHash: 'aaaa1111', newHash: 'bbbb2222', newDigest: sha256(after), newCoordinates: { line: 3, column: 55 } },
        { oldSourceId: 'src/App.tsx:3:40', oldHash: 'aaaa1111', newHash: 'bbbb2222', newDigest: sha256(after), newCoordinates: { line: 3, column: 55 } },
      ],
      deletedSourceIds: ['C:/repo/src/App.tsx:3:20', 'src/App.tsx:3:20'],
      createdSourceIds: ['src/App.tsx:3:10'],
    });

    const undoPlan = plan(store, -1);
    expect(undoPlan.selectionRemaps).toEqual([
      { oldSourceId: 'C:/repo/src/App.tsx:3:55', oldHash: 'bbbb2222', newHash: 'aaaa1111', newDigest: sha256(before), newCoordinates: { line: 3, column: 40 } },
      { oldSourceId: 'src/App.tsx:3:55', oldHash: 'bbbb2222', newHash: 'aaaa1111', newDigest: sha256(before), newCoordinates: { line: 3, column: 40 } },
    ]);
    expect(undoPlan.deletedSourceIds).toEqual(expect.arrayContaining(['src/App.tsx:3:10', 'C:/repo/src/App.tsx:3:10']));
    expect(undoPlan.createdSourceIds).toEqual(['C:/repo/src/App.tsx:3:20', 'src/App.tsx:3:20']);
    undoPlan.confirm();

    const redoPlan = plan(store, 0);
    expect(redoPlan.selectionRemaps).toEqual([
      { oldSourceId: 'C:/repo/src/App.tsx:3:40', oldHash: 'aaaa1111', newHash: 'bbbb2222', newDigest: sha256(after), newCoordinates: { line: 3, column: 55 } },
      { oldSourceId: 'src/App.tsx:3:40', oldHash: 'aaaa1111', newHash: 'bbbb2222', newDigest: sha256(after), newCoordinates: { line: 3, column: 55 } },
    ]);
    expect(redoPlan.deletedSourceIds).toEqual(['C:/repo/src/App.tsx:3:20', 'src/App.tsx:3:20']);
    expect(redoPlan.createdSourceIds).toEqual(['src/App.tsx:3:10']);
  });

  test('prepareRestore composes chained remaps, create-then-remap, remap-then-delete, and create-then-delete across a jump', () => {
    const s0 = 's0';
    const s1 = 's1';
    const s2 = 's2';
    store.push({
      description: 'Step 1',
      diffs: [{ file: 'C:/repo/App.tsx', before: s0, after: s1 }],
      createdSourceIds: ['App.tsx:1:10'],
      selectionRemaps: [
        { oldSourceId: 'C:/repo/App.tsx:1:20', oldHash: 'h20', newHash: 'h30', newDigest: sha256(s1), newCoordinates: { line: 1, column: 30 } },
        { oldSourceId: 'App.tsx:1:20', oldHash: 'h20', newHash: 'h30', newDigest: sha256(s1), newCoordinates: { line: 1, column: 30 } },
        { oldSourceId: 'C:/repo/App.tsx:1:40', oldHash: 'h40', newHash: 'h50', newDigest: sha256(s1), newCoordinates: { line: 1, column: 50 } },
        { oldSourceId: 'App.tsx:1:40', oldHash: 'h40', newHash: 'h50', newDigest: sha256(s1), newCoordinates: { line: 1, column: 50 } },
      ],
    });
    store.push({
      description: 'Step 2',
      diffs: [{ file: 'C:/repo/App.tsx', before: s1, after: s2 }],
      deletedSourceIds: ['C:/repo/App.tsx:1:30', 'App.tsx:1:30'],
      selectionRemaps: [
        { oldSourceId: 'C:/repo/App.tsx:1:10', oldHash: 'h10', newHash: 'h15', newDigest: sha256(s2), newCoordinates: { line: 1, column: 15 } },
        { oldSourceId: 'App.tsx:1:10', oldHash: 'h10', newHash: 'h15', newDigest: sha256(s2), newCoordinates: { line: 1, column: 15 } },
        { oldSourceId: 'C:/repo/App.tsx:1:50', oldHash: 'h50', newHash: 'h65', newDigest: sha256(s2), newCoordinates: { line: 1, column: 65 } },
        { oldSourceId: 'App.tsx:1:50', oldHash: 'h50', newHash: 'h65', newDigest: sha256(s2), newCoordinates: { line: 1, column: 65 } },
      ],
    });

    // Jump back to initial state, then jump forward across both entries in one step.
    plan(store, -1).confirm();
    const jumpForward = plan(store, 1);
    expect(jumpForward.createdSourceIds).toEqual(['App.tsx:1:15']);
    expect(jumpForward.deletedSourceIds).toEqual(['C:/repo/App.tsx:1:20', 'App.tsx:1:20']);
    expect(jumpForward.selectionRemaps).toEqual([
      { oldSourceId: 'C:/repo/App.tsx:1:40', oldHash: 'h40', newHash: 'h65', newDigest: sha256(s2), newCoordinates: { line: 1, column: 65 } },
      { oldSourceId: 'App.tsx:1:40', oldHash: 'h40', newHash: 'h65', newDigest: sha256(s2), newCoordinates: { line: 1, column: 65 } },
    ]);

    // Net cancellation when a created element is later deleted (both path aliases).
    const cancelStore = new HistoryStore();
    cancelStore.push({
      description: 'Create',
      diffs: [{ file: 'C:/repo/App.tsx', before: s0, after: s1 }],
      createdSourceIds: ['App.tsx:1:10'],
    });
    cancelStore.push({
      description: 'Delete same element',
      diffs: [{ file: 'C:/repo/App.tsx', before: s1, after: s0 }],
      deletedSourceIds: ['C:/repo/App.tsx:1:10', 'App.tsx:1:10'],
    });
    plan(cancelStore, -1).confirm();
    const cancelled = plan(cancelStore, 1);
    expect(cancelled.createdSourceIds).toEqual([]);
    expect(cancelled.deletedSourceIds).toEqual([]);
  });

  test('typing squash composes selectionRemaps across merged keystrokes', () => {
    store.push({
      description: 'Type H',
      squashKey: 'text:App.tsx:1:1:1',
      diffs: [{ file: 'App.tsx', before: '<p>A</p><b/>', after: '<p>Hi</p><b/>' }],
      selectionRemaps: [
        { oldSourceId: 'App.tsx:1:9', oldHash: 'b1', newHash: 'b1', newDigest: 'd1', newCoordinates: { line: 1, column: 10 } },
      ],
    });
    store.push({
      description: 'Type Hi!',
      squashKey: 'text:App.tsx:1:1:1',
      diffs: [{ file: 'App.tsx', before: '<p>Hi</p><b/>', after: '<p>Hi!</p><b/>' }],
      selectionRemaps: [
        { oldSourceId: 'App.tsx:1:10', oldHash: 'b1', newHash: 'b2', newDigest: 'd2', newCoordinates: { line: 1, column: 11 } },
      ],
    });
    const [entry] = store.getState().stack;
    expect(entry.selectionRemaps).toEqual([
      { oldSourceId: 'App.tsx:1:9', oldHash: 'b1', newHash: 'b2', newDigest: 'd2', newCoordinates: { line: 1, column: 11 } },
    ]);
  });

  test('prepareRestore does not stamp unrelated remaps with another single diff before digest', () => {
    const beforeVariants = 'export const v = "a";';
    const afterVariants = 'export const v = "b";';
    const untouchedDigest = sha256('<button className={v()} />');
    store.push({
      description: 'Edit cross-file cva',
      diffs: [{ file: 'src/button-variants.ts', before: beforeVariants, after: afterVariants }],
      selectionRemaps: [
        { oldSourceId: 'src/Button.tsx:1:10', oldHash: 'aaaa1111', newHash: 'bbbb2222', newDigest: untouchedDigest, newCoordinates: { line: 1, column: 10 } },
      ],
    });
    const undoPlan = plan(store, -1);
    expect(undoPlan.selectionRemaps).toEqual([
      { oldSourceId: 'src/Button.tsx:1:10', oldHash: 'bbbb2222', newHash: 'aaaa1111', newDigest: untouchedDigest, newCoordinates: { line: 1, column: 10 } },
    ]);
  });

  test('prepareRestore matches explicit diff aliases while keeping unrelated files excluded', () => {
    const beforeActual = '<div><span>a</span></div>';
    const afterActual = '<div><span>a</span><p>b</p></div>';
    const otherDigest = sha256('<other />');
    store.push({
      description: 'Edit through symlink alias',
      diffs: [{ file: 'C:/repo/src/Actual.tsx', aliases: ['Alias.tsx'], before: beforeActual, after: afterActual }],
      selectionRemaps: [
        { oldSourceId: 'Alias.tsx:1:10', oldHash: 'h1', newHash: 'h2', newDigest: 'd-forward', newCoordinates: { line: 1, column: 10 } },
        { oldSourceId: 'C:/repo/src/Actual.tsx:2:5', oldHash: 'h3', newHash: 'h4', newDigest: 'd-forward', newCoordinates: { line: 2, column: 5 } },
        { oldSourceId: 'src/Other.tsx:1:1', oldHash: 'ho1', newHash: 'ho2', newDigest: otherDigest, newCoordinates: { line: 1, column: 1 } },
      ],
      createdSourceIds: ['Alias.tsx:1:25'],
    });

    const undoPlan = plan(store, -1);
    expect(undoPlan.selectionRemaps).toEqual([
      { oldSourceId: 'Alias.tsx:1:10', oldHash: 'h2', newHash: 'h1', newDigest: sha256(beforeActual), newCoordinates: { line: 1, column: 10 } },
      { oldSourceId: 'C:/repo/src/Actual.tsx:2:5', oldHash: 'h4', newHash: 'h3', newDigest: sha256(beforeActual), newCoordinates: { line: 2, column: 5 } },
      { oldSourceId: 'src/Other.tsx:1:1', oldHash: 'ho2', newHash: 'ho1', newDigest: otherDigest, newCoordinates: { line: 1, column: 1 } },
    ]);
    expect(undoPlan.deletedSourceIds).toEqual(expect.arrayContaining([
      'Alias.tsx:1:25',
      'C:/repo/src/Actual.tsx:1:25',
    ]));
  });

  test('prepareRestore resolves aliases against projectRoot', () => {
    const rooted = new HistoryStore('/repo');
    rooted.push({
      description: 'Edit symlink Alias',
      diffs: [{ file: '/repo/src/Actual.tsx', aliases: ['Alias.tsx'], before: 'a0', after: 'a1' }],
      selectionRemaps: [
        { oldSourceId: '/repo/Alias.tsx:1:10', oldHash: 'h1', newHash: 'h2', newDigest: 'd-forward', newCoordinates: { line: 1, column: 10 } },
      ],
    });
    expect(plan(rooted, -1).selectionRemaps).toEqual([
      { oldSourceId: '/repo/Alias.tsx:1:10', oldHash: 'h2', newHash: 'h1', newDigest: sha256('a0'), newCoordinates: { line: 1, column: 10 } },
    ]);
  });
});

type Transition = { selectionRemaps: HistoryRemap[]; deletedSourceIds: string[]; createdSourceIds: string[] };

/** Where two steps in a row lead, worked out by comparing every element of one with every element of the other. */
function joinByScan(first: Transition, second: Transition, root?: string): Transition {
  const parse = (id: string) => {
    const [, file, line, column] = /^(.*):(\d+):(\d+)$/.exec(id) ?? [];
    return file === undefined || !Number(line) || !Number(column) ? null : { file, place: `${Number(line)}:${Number(column)}` };
  };
  const samePath = (a: string, b: string) => {
    const [x, y] = [a, b].map(file => {
      const slashed = file.replace(/\\/g, '/');
      if (!root) return slashed.replace(/^\.\//, '').toLowerCase();
      return path.posix.normalize(/^(\/|[a-z]:\/)/i.test(slashed) ? slashed : `${root}/${slashed}`).toLowerCase();
    });
    return x === y || (!root && !!x && !!y && (x.endsWith(`/${y}`) || y.endsWith(`/${x}`)));
  };
  const same = (a: string, b: string) => {
    const [x, y] = [parse(a), parse(b)];
    return a === b || (!!x && !!y && x.place === y.place && samePath(x.file, y.file));
  };
  const fits = (a: string, b: string) => !a || !b || a === b || a === '00000000' || b === '00000000';
  const middle = ({ oldSourceId, newCoordinates: { line, column } }: HistoryRemap) => `${parse(oldSourceId)!.file}:${line}:${column}`;

  const known = first.selectionRemaps.filter(remap => parse(remap.oldSourceId)), middles = new Set(known.map(middle));
  const usedRemaps = new Set<HistoryRemap>(), usedDeletes = new Set<string>();
  const selectionRemaps: HistoryRemap[] = [], deleted = new Set(first.deletedSourceIds), created: string[] = [];
  for (const one of known) {
    const id = middle(one), ends = second.deletedSourceIds.filter(end => same(end, id));
    if (ends.length) {
      for (const end of ends) if (end === id || !middles.has(end)) usedDeletes.add(end);
      deleted.add(one.oldSourceId);
      continue;
    }
    const near = second.selectionRemaps.filter(({ oldSourceId, oldHash }) => same(oldSourceId, id) && fits(one.newHash, oldHash));
    const next = near.find(remap => remap.oldSourceId === id && !usedRemaps.has(remap)) ?? near.find(remap => remap.oldSourceId === id)
      ?? near.find(remap => !usedRemaps.has(remap)) ?? near[0];
    if (!next) { selectionRemaps.push(one); continue; }
    usedRemaps.add(next);
    for (const remap of second.selectionRemaps) if (same(remap.oldSourceId, id) && !middles.has(remap.oldSourceId)) usedRemaps.add(remap);
    const { oldSourceId, oldHash } = one, { newHash, newDigest, newCoordinates } = next;
    selectionRemaps.push({ oldSourceId, oldHash, newHash, newDigest, newCoordinates, ...(one.rewritten || next.rewritten ? { rewritten: true } : {}) });
  }
  for (const id of first.createdSourceIds) {
    const ends = second.deletedSourceIds.filter(end => same(end, id));
    for (const end of ends) usedDeletes.add(end);
    if (ends.length) continue;
    const near = second.selectionRemaps.filter(({ oldSourceId }) => same(oldSourceId, id)), next = near.find(({ oldSourceId }) => oldSourceId === id) ?? near[0];
    for (const remap of near) usedRemaps.add(remap);
    const file = parse(id)?.file;
    created.push(next && file !== undefined ? `${file}:${next.newCoordinates.line}:${next.newCoordinates.column}` : id);
  }
  return {
    selectionRemaps: [...selectionRemaps, ...second.selectionRemaps.filter(remap => !usedRemaps.has(remap))],
    deletedSourceIds: [...new Set([...deleted, ...second.deletedSourceIds.filter(id => !usedDeletes.has(id))])],
    createdSourceIds: [...new Set([...created, ...second.createdSourceIds])],
  };
}

describe('Two steps in a row', () => {
  test.each([undefined, '/repo', 'C:/repo'])('lead where a comparison of every element says, in the project %s', root => {
    let seed = 1;
    const below = (limit: number) => (seed = seed * 48271 % 2147483647) % limit;
    const pick = <T>(values: T[]) => values[below(values.length)];
    const some = <T>(make: () => T) => Array.from({ length: below(7) }, make);
    const place = () => ({ line: 1 + below(3), column: 1 + below(2) });
    const spellings = ['src/App.tsx', './src/App.tsx', 'src\\App.tsx', 'SRC/app.tsx', 'App.tsx', 'lib/App.tsx', 'lib/../src/App.tsx', '/repo/src/App.tsx', 'C:/repo/src/App.tsx', ''];
    let files = spellings;
    const id = () => { const { line, column } = place(); return below(20) ? `${pick(files)}:${line}:${column}` : pick(['no place', 'App.tsx:0:1']); };
    const hash = () => pick(['', '00000000', 'aaaaaaaa', 'bbbbbbbb', 'cccccccc']);
    let digests = 0;
    const change = (): Transition => ({
      selectionRemaps: some(() => ({
        oldSourceId: id(), oldHash: hash(), newHash: hash(), newDigest: String(digests++), newCoordinates: place(), ...(below(4) ? {} : { rewritten: true }),
      })),
      deletedSourceIds: some(id).slice(0, below(3)), createdSourceIds: some(id),
    });
    for (let i = 0; i < 4000; i++) {
      files = [pick(spellings), pick(spellings), pick(spellings)];
      const store = new HistoryStore(root), [first, second] = [change(), change()];
      // Typing that goes on makes one step of both.
      for (const step of [first, second]) store.push({ description: 'Type', diffs: [], squashKey: 'typing', squashWindowMs: Infinity, ...step });
      const [{ selectionRemaps = [], deletedSourceIds = [], createdSourceIds = [] }] = store.getState().stack;
      expect({ selectionRemaps, deletedSourceIds, createdSourceIds }, JSON.stringify([first, second])).toEqual(joinByScan(first, second, root));
    }
  });

  test('are joined without a scan of the whole page for every element', () => {
    const save = (store: HistoryStore, step: number, squashKey?: string) => store.push({
      description: 'Type', diffs: [{ file: 'App.tsx', before: String(step), after: String(step + 1) }], squashKey,
      selectionRemaps: Array.from({ length: 2000 }, (_, i) => ({
        oldSourceId: `App.tsx:${i + 1}:5`, oldHash: 'aaaaaaaa', newHash: 'aaaaaaaa', newDigest: String(step), newCoordinates: { line: i + 1, column: 5 },
      })),
    });
    const typed = new HistoryStore('/repo'), edited = new HistoryStore('/repo');
    for (let step = 0; step < 10; step++) save(edited, step);
    // Comparing every element with every other one took more than ten seconds.
    for (const run of [() => plan(edited, -1), () => { for (let step = 0; step < 10; step++) save(typed, step, 'typing'); }]) {
      const start = performance.now();
      run();
      expect(performance.now() - start).toBeLessThan(2000);
    }
    expect([edited, typed].map(store => store.getState().stack.length)).toEqual([10, 1]);
  });
});
