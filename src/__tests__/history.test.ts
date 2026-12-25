import * as crypto from 'node:crypto';
import { describe, expect, test, beforeEach, vi } from 'vitest';
import { HistoryStore } from '../../packages/server/src/history-manager.js';

const sha256 = (value: string) => crypto.createHash('sha256').update(value).digest('hex');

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

    // Perform Undo
    const undoneDiffs = store.undo();
    expect(undoneDiffs).not.toBeNull();
    expect(undoneDiffs![0].file).toBe('src/App.tsx');
    expect(undoneDiffs![0].before).toBe('Initial content');
    expect(store.getState().currentIndex).toBe(-1);

    // Perform Redo
    const redoneDiffs = store.redo();
    expect(redoneDiffs).not.toBeNull();
    expect(redoneDiffs![0].file).toBe('src/App.tsx');
    expect(redoneDiffs![0].after).toBe('First edit');
    expect(store.getState().currentIndex).toBe(0);
  });

  test('should clear redo stack when recording a new change', () => {
    store.push({
      description: 'First edit',
      diffs: [{ file: 'src/App.tsx', before: 'Initial content', after: 'First edit' }]
    });
    store.undo();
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

    const diff1 = store.undo();
    expect(diff1![0].before).toBe('V2');

    const diff2 = store.undo();
    expect(diff2![0].before).toBe('V1');

    const redo1 = store.redo();
    expect(redo1![0].after).toBe('V2');

    const redo2 = store.redo();
    expect(redo2![0].after).toBe('V3');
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

    const undoPlan = store.prepareRestore(-1);
    expect(undoPlan.selectionRemaps).toEqual([
      { oldSourceId: 'C:/repo/src/App.tsx:3:55', oldHash: 'bbbb2222', newHash: 'aaaa1111', newDigest: sha256(before), newCoordinates: { line: 3, column: 40 } },
      { oldSourceId: 'src/App.tsx:3:55', oldHash: 'bbbb2222', newHash: 'aaaa1111', newDigest: sha256(before), newCoordinates: { line: 3, column: 40 } },
    ]);
    expect(undoPlan.deletedSourceIds).toEqual(expect.arrayContaining(['src/App.tsx:3:10', 'C:/repo/src/App.tsx:3:10']));
    expect(undoPlan.createdSourceIds).toEqual(['C:/repo/src/App.tsx:3:20', 'src/App.tsx:3:20']);
    undoPlan.confirm();

    const redoPlan = store.prepareRestore(0);
    expect(redoPlan.selectionRemaps).toEqual([
      { oldSourceId: 'C:/repo/src/App.tsx:3:40', oldHash: 'aaaa1111', newHash: 'bbbb2222', newDigest: sha256(after), newCoordinates: { line: 3, column: 55 } },
      { oldSourceId: 'src/App.tsx:3:40', oldHash: 'aaaa1111', newHash: 'bbbb2222', newDigest: sha256(after), newCoordinates: { line: 3, column: 55 } },
    ]);
    expect(redoPlan.deletedSourceIds).toEqual(['C:/repo/src/App.tsx:3:20', 'src/App.tsx:3:20']);
    expect(redoPlan.createdSourceIds).toEqual(['src/App.tsx:3:10']);
  });

  test('prepareRestore composes chained remaps, create-then-remap, remap-then-delete, and create-then-delete across jumpTo', () => {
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
    store.prepareRestore(-1).confirm();
    const jumpForward = store.prepareRestore(1);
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
    cancelStore.prepareRestore(-1).confirm();
    const cancelled = cancelStore.prepareRestore(1);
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
    const undoPlan = store.prepareRestore(-1);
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

    const undoPlan = store.prepareRestore(-1);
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

  test('markFileDrifted and prepareRestore resolve aliases against projectRoot without matching nested files by suffix', () => {
    const rooted = new HistoryStore('/repo');
    rooted.push({
      description: 'Edit nested App',
      diffs: [{ file: '/repo/nested/App.tsx', aliases: ['nested/App.tsx'], before: 'n0', after: 'n1' }],
    });
    expect(rooted.markFileDrifted('App.tsx', 'root-external')).toBe(false);
    expect(rooted.markFileDrifted('/repo/App.tsx', 'root-external')).toBe(false);
    expect(rooted.getState().stack[0].stale).toBeUndefined();

    rooted.push({
      description: 'Edit root App',
      diffs: [{ file: '/repo/App.tsx', aliases: ['App.tsx'], before: 'r0', after: 'r1' }],
    });
    expect(rooted.markFileDrifted('/repo/nested/App.tsx', 'nested-external')).toBe(true);
    expect(rooted.getState().stack[0].stale).toBe(true);
    expect(rooted.getState().stack[1].stale).toBeUndefined();

    rooted.push({
      description: 'Edit symlink Alias',
      diffs: [{ file: '/repo/src/Actual.tsx', aliases: ['Alias.tsx'], before: 'a0', after: 'a1' }],
      selectionRemaps: [
        { oldSourceId: '/repo/Alias.tsx:1:10', oldHash: 'h1', newHash: 'h2', newDigest: 'd-forward', newCoordinates: { line: 1, column: 10 } },
      ],
    });
    expect(rooted.markFileDrifted('/repo/nested/Alias.tsx', 'other')).toBe(false);
    expect(rooted.getState().stack[2].stale).toBeUndefined();

    const restoreAlias = rooted.prepareRestore(1);
    expect(restoreAlias.selectionRemaps).toEqual([
      { oldSourceId: '/repo/Alias.tsx:1:10', oldHash: 'h2', newHash: 'h1', newDigest: sha256('a0'), newCoordinates: { line: 1, column: 10 } },
    ]);

    const unrooted = new HistoryStore();
    unrooted.push({
      description: 'Edit root App without root',
      diffs: [{ file: '/repo/App.tsx', aliases: ['App.tsx'], before: 'r0', after: 'r1' }],
    });
    expect(unrooted.markFileDrifted('/repo/nested/App.tsx', 'nested-external')).toBe(false);
    expect(unrooted.getState().stack[0].stale).toBeUndefined();
  });
});
