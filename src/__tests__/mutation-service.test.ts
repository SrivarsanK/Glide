import { afterEach, describe, expect, test, vi } from 'vitest';
import * as fs from 'node:fs';
import * as path from 'node:path';
import * as os from 'node:os';
import { MutationService, contentDigest, matchesSideEffectDigestKey, type MutationOperation } from '../../packages/server/src/mutation-service.js';
import { HistoryStore } from '../../packages/server/src/history-manager.js';
import { assessOwnerSource, checkOwnerEditError, ownerKeyFor } from '../../packages/server/src/next-owner.js';
import { listWorkspaceObjects, transformJSXBatch } from '../../packages/ast-writer/src/index.js';
import { ProjectPaths, buildComponentTree, computeNodeHash, parseTSX, resolveComponentDefinition, sourceKind } from '../../packages/core/src/index.js';

const roots: string[] = [];
afterEach(() => { for (const root of roots.splice(0)) fs.rmSync(root, { recursive: true, force: true }); });
function fixture(rename?: typeof fs.renameSync) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'glide-transaction-'));
  roots.push(root);
  const source = 'const A = () => <button className="p-2">A</button>;';
  for (const file of ['A.tsx', 'B.tsx']) fs.writeFileSync(path.join(root, file), source);
  const history: unknown[] = [];
  const service = new MutationService(root, { rename, onPersist: diffs => { history.push(diffs); } });
  const operation = (file: string, id: string): MutationOperation => ({
    operationId: id, filePath: file, expectedDigest: contentDigest(source), line: 1,
    column: source.indexOf('<button') + 1, change: { type: 'class', property: 'padding', value: 16 },
  });
  const read = (file: string) => fs.readFileSync(path.join(root, file), 'utf8');
  return { root, source, service, operation, read, history };
}

describe('Mutation transactions', () => {
  test.each(['external', 'write-failure', 'success'])('restores history safely: %s', async mode => {
    const f = fixture();
    const store = new HistoryStore();
    let calls = 0;
    const service = new MutationService(f.root, {
      onPersist: diffs => store.push({ description: 'Edit two files', diffs }),
      rename: (from, to) => {
        if (mode === 'write-failure' && ++calls === 4) throw new Error('Injected undo failure.');
        fs.renameSync(from, to);
      },
    });
    const result = await service.execute('edit', [f.operation('A.tsx', 'one'), f.operation('B.tsx', 'two')]);
    expect(result.success).toBe(true);
    const after = f.read('A.tsx');
    if (mode === 'external') fs.writeFileSync(path.join(f.root, 'B.tsx'), '// External edit.\n' + after);
    const expectedB = f.read('B.tsx');
    const restored = await service.restoreHistory('undo', store, 'undo');
    expect(restored.success).toBe(mode === 'success');
    expect(store.getState().currentIndex).toBe(mode === 'success' ? -1 : 0);
    expect(f.read('A.tsx')).toBe(mode === 'success' ? f.source : after);
    expect(f.read('B.tsx')).toBe(mode === 'success' ? f.source : expectedB);
  });

  test('resolves same-line targets before a style insertion changes coordinates', async () => {
    const f = fixture();
    const source = 'const A = () => <><button>A</button><button>B</button></>;';
    fs.writeFileSync(path.join(f.root, 'A.tsx'), source);
    const first = { ...f.operation('A.tsx', 'one'), expectedDigest: contentDigest(source),
      column: source.indexOf('<button') + 1, change: { type: 'style', value: { color: 'red' } } };
    const second = { ...first, operationId: 'two', column: source.lastIndexOf('<button') + 1,
      change: { type: 'text', value: 'Second' } };
    const result = await f.service.execute('same-line', [first, second]);
    expect(result.success).toBe(true);
    expect(f.read('A.tsx')).toContain('>A</button>');
    expect(f.read('A.tsx')).toContain('>Second</button>');
    expect(result.selectionRemaps.filter(remap => remap.oldSourceId.startsWith('A.tsx:'))).toHaveLength(2);
  });

  test('keeps every file and history unchanged when operation two fails', async () => {
    const f = fixture();
    const second = f.operation('B.tsx', 'two');
    second.change.type = 'unknown';
    const result = await f.service.execute('batch', [f.operation('A.tsx', 'one'), second]);
    expect(result.success).toBe(false);
    expect(result.operationResults.every(item => !item.ok)).toBe(true);
    expect(f.read('A.tsx')).toBe(f.source);
    expect(f.read('B.tsx')).toBe(f.source);
    expect(f.history).toHaveLength(0);
  });

  test('retries a rename that Windows refuses while another process has the file open', async () => {
    let calls = 0;
    const f = fixture((from, to) => {
      if (++calls <= 2) throw Object.assign(new Error('EPERM: operation not permitted, rename'), { code: 'EPERM' });
      fs.renameSync(from, to);
    });
    const result = await f.service.execute('busy', [f.operation('A.tsx', 'one')]);
    expect(result.success).toBe(true);
    expect(f.read('A.tsx')).not.toBe(f.source);
  });

  test('says there is nothing to undo or redo instead of reporting a history error', async () => {
    const f = fixture();
    const store = new HistoryStore();
    await expect(f.service.restoreHistory('undo', store, 'undo')).rejects.toThrow(/^NOTHING_TO_UNDO: Nothing to undo\.$/);
    await expect(f.service.restoreHistory('redo', store, 'redo')).rejects.toThrow(/^NOTHING_TO_REDO: Nothing to redo\.$/);
  });

  test('restores file one when the second rename fails', async () => {
    let calls = 0;
    const f = fixture((from, to) => {
      if (++calls === 2) throw new Error('Injected write failure.');
      fs.renameSync(from, to);
    });
    const result = await f.service.execute('batch', [f.operation('A.tsx', 'one'), f.operation('B.tsx', 'two')]);
    expect(result.success).toBe(false);
    expect(f.read('A.tsx')).toBe(f.source);
    expect(f.read('B.tsx')).toBe(f.source);
    expect(f.history).toHaveLength(0);
    expect(fs.readdirSync(f.root).sort()).toEqual(['A.tsx', 'B.tsx']);
  });

  test('returns the same result for a retry without another write', async () => {
    const f = fixture();
    const operations = [f.operation('A.tsx', 'one'), f.operation('B.tsx', 'two')];
    const first = await f.service.execute('batch', operations);
    const second = await f.service.execute('batch', operations);
    expect(first.success).toBe(true);
    expect(second).toEqual(first);
    expect(f.history).toHaveLength(1);
  });

  test('preserves an external edit when the expected digest is stale', async () => {
    const f = fixture();
    fs.writeFileSync(path.join(f.root, 'B.tsx'), '// External edit.\n' + f.source);
    const result = await f.service.execute('batch', [f.operation('A.tsx', 'one'), f.operation('B.tsx', 'two')]);
    expect(result.error).toContain('STALE_DIGEST');
    expect(f.read('A.tsx')).toBe(f.source);
    expect(f.read('B.tsx')).toBe('// External edit.\n' + f.source);
    expect(f.history).toHaveLength(0);
  });

  test('rejects invalid restoreHistory actions without redoing, supports no-op jump, invokes onRestore, and cleans failed rollback temps', async () => {
    const f = fixture();
    const store = new HistoryStore();
    const restoredDiffs: string[] = [];
    const service = new MutationService(f.root, {
      onPersist: diffs => store.push({ description: 'Edit', diffs }),
      onRestore: diffs => restoredDiffs.push(...diffs.map(d => d.file)),
    });
    expect((await service.execute('edit-1', [f.operation('A.tsx', 'one')])).success).toBe(true);
    expect((await service.restoreHistory('undo-1', store, 'undo')).success).toBe(true);
    expect(restoredDiffs).toHaveLength(1);

    // Invalid action must throw INVALID_HISTORY rather than silently running redo.
    await expect(service.restoreHistory('bad-1', store, undefined as any)).rejects.toThrow('INVALID_HISTORY');
    await expect(service.restoreHistory('bad-2', store, 1.5 as any)).rejects.toThrow('INVALID_HISTORY');
    expect(store.getState().currentIndex).toBe(-1);

    // Jumping to the current index is a clean no-op.
    const noop = await service.restoreHistory('noop-1', store, -1);
    expect(noop.success).toBe(true);
    expect(noop.changedFiles).toEqual([]);

    // Failed rollback rename cleans up its recovery temp file instead of leaking `.glide-*.tmp`.
    let calls = 0;
    const f2 = fixture((from, to) => {
      calls++;
      if (calls === 2) throw new Error('Second rename failed');
      if (calls === 3) throw new Error('Rollback rename failed');
      fs.renameSync(from, to);
    });
    const failed = await f2.service.execute('rollback-leak', [f2.operation('A.tsx', 'one'), f2.operation('B.tsx', 'two')]);
    expect(failed.success).toBe(false);
    expect(fs.readdirSync(f2.root).filter(name => name.startsWith('.glide-'))).toEqual([]);
  });

  test('a jump tells for each of its steps where the elements of each file went', async () => {
    const f = fixture(), store = new HistoryStore(), source = 'const A = () => <><b>A</b><i>B</i></>;', next = source.indexOf('<i') + 1;
    for (const file of ['A.tsx', 'B.tsx']) fs.writeFileSync(path.join(f.root, file), source);
    const saves: string[][] = [], versions: string[] = [];
    const service = new MutationService(f.root, {
      onPersist: (diffs, _operations, meta) => store.push({ description: 'Edit', diffs, ...meta }),
      onSaved: (file, moves, from, to) => {
        saves.push([path.basename(file), ...[...moves].filter(([place, at]) => place !== `${at.line}:${at.column}`).map(([place, at]) => `${place} ${at.column}`)]);
        versions.push(from, to);
      },
    });
    const edit = async (...texts: string[]) => {
      const { success } = await service.execute(texts.join(), ['A.tsx', 'B.tsx'].map((file, index) => ({
        ...f.operation(file, file), expectedDigest: contentDigest(f.read(file)), column: source.indexOf('<b') + 1, change: { type: 'text', value: texts[index] },
      })));
      expect(success).toBe(true);
    };
    await edit('AA', 'BBBB');
    await edit('AAA', 'B');
    const [, a, , b, , a2, , b2] = versions.splice(0);
    saves.length = 0;
    expect((await service.restoreHistory('jump', store, -1)).success).toBe(true);
    expect(saves).toEqual([['A.tsx', `1:${next + 2} ${next + 1}`], ['A.tsx', `1:${next + 1} ${next}`], ['B.tsx', `1:${next} ${next + 3}`], ['B.tsx', `1:${next + 3} ${next}`]]);
    expect(versions).toEqual([a2, a, a, contentDigest(source), b2, b, b, contentDigest(source)]);
  });

  test('restoreHistory emits inverted selectionRemaps and deletedSourceIds so stale editor refs keep working on undo and redo', async () => {
    const f = fixture();
    const initial = 'const App = () => <main><button className="p-2">First</button><span>Second</span></main>;';
    fs.writeFileSync(path.join(f.root, 'A.tsx'), initial);
    const store = new HistoryStore();
    const service = new MutationService(f.root, {
      onPersist: (diffs, _operations, meta) => store.push({ description: 'Edit', diffs, ...meta }),
    });

    const edit1 = await service.execute('step-1', [{
      operationId: 'op-1',
      filePath: 'A.tsx',
      expectedDigest: contentDigest(initial),
      line: 1,
      column: initial.indexOf('<button') + 1,
      change: { type: 'class', property: 'marginLeft', value: '160px' },
    }]);
    expect(edit1.success, edit1.error).toBe(true);
    const after1 = f.read('A.tsx');
    const buttonAt1 = edit1.selectionRemaps.find(r => r.oldSourceId === `A.tsx:1:${initial.indexOf('<button') + 1}`)!;
    const spanAt1 = edit1.selectionRemaps.find(r => r.oldSourceId === `A.tsx:1:${initial.indexOf('<span') + 1}`)!;

    const edit2 = await service.execute('step-2', [{
      operationId: 'op-2',
      filePath: 'A.tsx',
      expectedDigest: buttonAt1.newDigest,
      line: buttonAt1.newCoordinates.line,
      column: buttonAt1.newCoordinates.column,
      hash: buttonAt1.newHash,
      change: { type: 'duplicate', source: `A.tsx:${buttonAt1.newCoordinates.line}:${buttonAt1.newCoordinates.column}` },
    }]);
    expect(edit2.success, edit2.error).toBe(true);
    const duplicateId = edit2.createdSourceIds![0];
    const spanAt2 = edit2.selectionRemaps.find(r =>
      r.oldSourceId === `A.tsx:${spanAt1.newCoordinates.line}:${spanAt1.newCoordinates.column}`)!;

    const undo2 = await service.restoreHistory('undo-2', store, 'undo');
    expect(undo2.success, undo2.error).toBe(true);
    expect(undo2.deletedSourceIds).toContain(duplicateId);
    const spanBackTo1 = undo2.selectionRemaps.find(r =>
      r.oldSourceId === `A.tsx:${spanAt2.newCoordinates.line}:${spanAt2.newCoordinates.column}`)!;
    expect(spanBackTo1.newCoordinates).toEqual(spanAt1.newCoordinates);
    expect(spanBackTo1.newDigest).toBe(contentDigest(after1));

    const undo1 = await service.restoreHistory('undo-1', store, 'undo');
    expect(undo1.success, undo1.error).toBe(true);
    const spanBackTo0 = undo1.selectionRemaps.find(r =>
      r.oldSourceId === `A.tsx:${spanBackTo1.newCoordinates.line}:${spanBackTo1.newCoordinates.column}`)!;
    expect(spanBackTo0.newCoordinates).toEqual({ line: 1, column: initial.indexOf('<span') + 1 });
    expect(spanBackTo0.newDigest).toBe(contentDigest(initial));

    // Redo forward restores forward remaps before we execute a fresh edit.
    const redo1 = await service.restoreHistory('redo-1', store, 'redo');
    expect(redo1.success, redo1.error).toBe(true);
    const spanForward1 = redo1.selectionRemaps.find(r =>
      r.oldSourceId === `A.tsx:1:${initial.indexOf('<span') + 1}`)!;
    expect(spanForward1.newCoordinates).toEqual(spanAt1.newCoordinates);

    const followUp = await service.execute('after-redo', [{
      operationId: 'op-3',
      filePath: 'A.tsx',
      expectedDigest: spanForward1.newDigest,
      line: spanForward1.newCoordinates.line,
      column: spanForward1.newCoordinates.column,
      hash: spanForward1.newHash,
      change: { type: 'text', value: 'Updated' },
    }]);
    expect(followUp.success, followUp.error).toBe(true);
    expect(f.read('A.tsx')).toContain('>Updated</span>');
  });

  test('executes and restores JSX files using decorators, accessor, and using bindings without post-check failure', async () => {
    const f = fixture();
    const modern = [
      'function track(_v: any, _ctx: any) {}',
      'class State { @track accessor count = 1; }',
      'export function Widget() {',
      '  using _scope = { [Symbol.dispose]() {} };',
      '  return <div className="p-2">{new State().count}</div>;',
      '}',
      '',
    ].join('\n');
    fs.writeFileSync(path.join(f.root, 'A.tsx'), modern);
    const store = new HistoryStore();
    const service = new MutationService(f.root, {
      onPersist: (diffs, _ops, meta) => store.push({ description: 'Edit', diffs, ...meta }),
    });
    const line = 5;
    const col = modern.split('\n')[line - 1].indexOf('<div') + 1;
    const edited = await service.execute('modern-1', [{
      operationId: 'op-1',
      filePath: 'A.tsx',
      expectedDigest: contentDigest(modern),
      line,
      column: col,
      change: { type: 'class', property: 'padding', value: '16px' },
    }]);
    expect(edited.success, edited.error).toBe(true);
    expect(f.read('A.tsx')).toContain('<div className="p-4">');

    const undone = await service.restoreHistory('modern-undo', store, 'undo');
    expect(undone.success, undone.error).toBe(true);
    expect(f.read('A.tsx')).toBe(modern);
  });

  test('verifies sideEffectDigests on side-effect CSS writes and prunes drifted history cleanly', async () => {
    const f = fixture();
    const cssPath = path.join(f.root, 'src', 'app.css');
    fs.mkdirSync(path.dirname(cssPath), { recursive: true });
    const initialCss = '@import "tailwindcss";\nbody { color: black; }\n';
    fs.writeFileSync(cssPath, initialCss);
    fs.writeFileSync(path.join(f.root, 'src', 'main.tsx'), "import './app.css';\n");

    const jsx = 'export const App = () => <a href="/next">Go</a>;\n';
    fs.writeFileSync(path.join(f.root, 'A.tsx'), jsx);

    const staleSideEffect = await f.service.execute('se-stale', [{
      operationId: 'op-1',
      filePath: 'A.tsx',
      expectedDigest: contentDigest(jsx),
      sideEffectDigests: { 'src/app.css': 'wrong-digest' },
      line: 1,
      column: jsx.indexOf('<a') + 1,
      change: { type: 'attribute', property: 'href', value: '/next', pageTransition: 'dissolve' },
    }]);
    expect(staleSideEffect.success).toBe(false);
    expect(staleSideEffect.error).toContain('STALE_DIGEST');
    expect(fs.readFileSync(f.root + '/A.tsx', 'utf8')).toBe(jsx);
    expect(fs.readFileSync(cssPath, 'utf8')).toBe(initialCss);

    const validSideEffect = await f.service.execute('se-ok', [{
      operationId: 'op-1',
      filePath: 'A.tsx',
      expectedDigest: contentDigest(jsx),
      sideEffectDigests: { 'src/app.css': contentDigest(initialCss) },
      line: 1,
      column: jsx.indexOf('<a') + 1,
      change: { type: 'attribute', property: 'href', value: '/go', pageTransition: 'dissolve' },
    }]);
    expect(validSideEffect.success, validSideEffect.error).toBe(true);
    expect(fs.readFileSync(cssPath, 'utf8')).toContain('@view-transition');

    // HistoryStore drift marking + clearing on revert + pruneStale preserving clean B.tsx edits
    const store = new HistoryStore();
    store.push({ description: 'Edit A1', diffs: [{ file: 'A.tsx', before: 'A0', after: 'A1' }] });
    store.push({ description: 'Edit B1', diffs: [{ file: 'B.tsx', before: 'B0', after: 'B1' }] });
    store.push({ description: 'Edit A2 (redo)', diffs: [{ file: 'A.tsx', before: 'A1', after: 'A2' }] });
    store.undo(); // cursor at index 1 (Edit B1 applied, Edit A2 in redo tail)

    expect(store.markFileDrifted('A.tsx', 'A1-external')).toBe(true);
    const driftedState = store.getState();
    expect(driftedState.stack[0].stale).toBe(true);
    expect(driftedState.stack[1].stale).toBeUndefined();
    expect(driftedState.stack[2].stale).toBe(true);

    // Reverting A.tsx to expected 'A1' clears drift markers.
    expect(store.markFileDrifted('A.tsx', 'A1')).toBe(true);
    expect(store.getState().stack.every(e => !e.stale)).toBe(true);

    // Drifting again and pruning removes stale undo prefix & redo tail while preserving B1!
    expect(store.markFileDrifted('A.tsx', 'A1-external')).toBe(true);
    expect(store.pruneStale()).toBe(2);
    const pruned = store.getState();
    expect(pruned.stack.map(e => e.description)).toEqual(['Edit B1']);
    expect(pruned.currentIndex).toBe(0);
  });

  test('sourceKind classifies every supported extension and matches ProjectPaths writable boundary', () => {
    for (const ext of ['.tsx', '.jsx', '.js', '.mjs', '.cjs']) expect(sourceKind(`file${ext}`)).toBe('jsx');
    for (const ext of ['.ts', '.mts', '.cts']) expect(sourceKind(`file${ext}`)).toBe('ts');
    for (const ext of ['.vue', '.svelte', '.astro', '.html']) expect(sourceKind(`file${ext}`)).toBe('template');
    expect(sourceKind('styles.css')).toBe('css');
    for (const ext of ['.png', '.json', '.md', '']) expect(sourceKind(ext ? `file${ext}` : '')).toBe('other');
  });

  test('matchesSideEffectDigestKey handles Windows case sensitivity and changedFiles includes relativePath', async () => {
    expect(matchesSideEffectDigestKey('C:\\proj\\src\\app.css', 'src/app.css', 'Src\\App.css', true)).toBe(true);
    expect(matchesSideEffectDigestKey('C:\\proj\\src\\app.css', 'src/app.css', 'c:/PROJ/src/app.css', true)).toBe(true);
    expect(matchesSideEffectDigestKey('/proj/src/app.css', 'src/app.css', 'Src/App.css', false)).toBe(false);

    const f = fixture();
    const cssPath = path.join(f.root, 'src', 'app.css');
    fs.mkdirSync(path.dirname(cssPath), { recursive: true });
    const initialCss = '@import "tailwindcss";\nbody { color: black; }\n';
    fs.writeFileSync(cssPath, initialCss);
    fs.writeFileSync(path.join(f.root, 'src', 'main.tsx'), "import './app.css';\n");

    const jsx = 'export const App = () => <a href="/next">Go</a>;\n';
    fs.writeFileSync(path.join(f.root, 'A.tsx'), jsx);

    const ok = await f.service.execute('se-relpath', [{
      operationId: 'op-1',
      filePath: 'A.tsx',
      expectedDigest: contentDigest(jsx),
      sideEffectDigests: { 'src/app.css': contentDigest(initialCss) },
      line: 1,
      column: jsx.indexOf('<a') + 1,
      change: { type: 'attribute', property: 'href', value: '/go', pageTransition: 'dissolve' },
    }]);
    expect(ok.success, ok.error).toBe(true);
    expect(ok.changedFiles.map(item => item.relativePath)).toEqual(expect.arrayContaining(['A.tsx', 'src/app.css']));
    // The editor compares this with the version a staged edit was made against.
    expect(ok.changedFiles.find(item => item.relativePath === 'A.tsx')!.oldDigest).toBe(contentDigest(jsx));
  });

  test('parseTSX and read/write paths use non-JSX TypeScript parsing for .ts/.mts/.cts generic syntax', async () => {
    const genericTs = 'export const id = <T>(value: T): T => <T>value;\nexport function Helper() { return null; }\n';
    expect(() => parseTSX(genericTs)).toThrow();
    expect(() => transformJSXBatch(genericTs, [])).toThrow();

    expect(() => parseTSX(genericTs, { filePath: 'src/variants.ts' })).not.toThrow();
    expect(() => transformJSXBatch(genericTs, [], { filePath: 'src/variants.ts' })).not.toThrow();
    expect(listWorkspaceObjects(genericTs, 'src/variants.mts')).toEqual([]);

    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      expect(buildComponentTree(genericTs, 'src/variants.ts')).toEqual([]);
      expect(warnSpy).not.toHaveBeenCalled();
    } finally {
      warnSpy.mockRestore();
    }

    const f = fixture();
    fs.mkdirSync(path.join(f.root, 'src'), { recursive: true });
    fs.writeFileSync(path.join(f.root, 'src', 'helpers.ts'), genericTs);
    fs.writeFileSync(path.join(f.root, 'src', 'Button.tsx'), 'import { Helper } from "./helpers";\nexport const Button = () => <Helper />;\n');
    const resolved = resolveComponentDefinition({
      filepath: path.join(f.root, 'src', 'Button.tsx'),
      componentName: 'Helper',
      projectRoot: f.root,
    });
    expect(resolved).toMatchObject({ file: path.resolve(f.root, 'src', 'helpers.ts'), line: 2 });

    const mjsBefore = 'export const App = () => <button className="p-2">A</button>;\n';
    fs.writeFileSync(path.join(f.root, 'src', 'Widget.mjs'), mjsBefore);
    const mjsEdit = await f.service.execute('edit-mjs', [{
      operationId: 'op-mjs',
      filePath: 'src/Widget.mjs',
      expectedDigest: contentDigest(mjsBefore),
      line: 1,
      column: mjsBefore.indexOf('<button') + 1,
      change: { type: 'text', value: 'B' },
    }]);
    expect(mjsEdit.success, mjsEdit.error).toBe(true);
    expect(fs.readFileSync(path.join(f.root, 'src', 'Widget.mjs'), 'utf8')).toContain('>B</button>');

    const mtsAfter = 'export const id = <T>(value: T): T => <T>value;\nexport const flag = false;\n';
    const mtsPath = path.join(f.root, 'src', 'variants.mts');
    fs.writeFileSync(mtsPath, mtsAfter);
    const store = new HistoryStore();
    store.push({ description: 'Edit MTS', diffs: [{ file: 'src/variants.mts', before: genericTs, after: mtsAfter }] });
    const restoreMts = await f.service.restoreHistory('undo-mts', store, 'undo');
    expect(restoreMts.success, restoreMts.error).toBe(true);
    expect(fs.readFileSync(mtsPath, 'utf8')).toBe(genericTs);
  });

  test('owner proof validation uses resolved path rather than alias extension', () => {
    const f = fixture();
    const appPath = path.join(f.root, 'App.tsx');
    const code = 'export const App = () => <div />;';
    fs.writeFileSync(appPath, code);
    const paths = new ProjectPaths(f.root);
    const aliasPaths = Object.create(paths, {
      resolve: { value: (target: string, mustExist = true) => target === 'Alias.ts' ? paths.resolve('App.tsx', mustExist) : paths.resolve(target, mustExist) },
    }) as ProjectPaths;

    const column = code.indexOf('<div') + 1;
    const assessed = assessOwnerSource(aliasPaths, { file: 'Alias.ts', line: 1, column, sourcesContent: code }, 'div');
    expect(typeof assessed).toBe('object');
    const proof = assessed as { digest: string; hash: string };
    const key = ownerKeyFor(aliasPaths, 'App.tsx', 1, column)!;
    expect(key).toBe(`App.tsx:1:${column}`);

    const ownerProof = new Map([[key, proof]]);
    const readonly = new Map<string, string>();
    expect(checkOwnerEditError(aliasPaths, readonly, ownerProof, 'Alias.ts', 1, column)).toBeNull();
  });

  test('directory junction edits preserve explicit alias identity through history undo', async () => {
    const f = fixture();
    const srcDir = path.join(f.root, 'src');
    const aliasDir = path.join(f.root, 'alias');
    fs.mkdirSync(srcDir, { recursive: true });
    fs.symlinkSync(srcDir, aliasDir, process.platform === 'win32' ? 'junction' : 'dir');
    const actualFile = path.join(srcDir, 'Actual.tsx');
    const before = 'export const App = () => <div><span>keep</span></div>;\n';
    fs.writeFileSync(actualFile, before);
    const canonicalActual = fs.realpathSync.native(actualFile).replace(/\\/g, '/');

    const store = new HistoryStore();
    const persistedAliases: Array<string[] | undefined> = [];
    const service = new MutationService(f.root, {
      onPersist: (diffs, _ops, meta) => {
        persistedAliases.push(diffs[0]?.aliases);
        store.push({ description: 'Insert child via alias', diffs, ...meta });
      },
    });

    const divCol = before.indexOf('<div') + 1;
    const forward = await service.execute('ins-alias', [{
      operationId: 'op-ins',
      filePath: 'alias/Actual.tsx',
      expectedDigest: contentDigest(before),
      line: 1,
      column: divCol,
      change: { type: 'insert', elementType: 'rectangle', width: 120, height: 80 },
    }]);
    expect(forward.success, forward.error).toBe(true);
    expect(persistedAliases[0]).toContain('alias/Actual.tsx');
    const createdId = forward.createdSourceIds?.[0];
    expect(createdId).toBeDefined();
    const createdCoords = createdId!.split(':').slice(-2).join(':');

    const undo = await service.restoreHistory('undo-alias', store, 'undo');
    expect(undo.success, undo.error).toBe(true);
    expect(fs.readFileSync(actualFile, 'utf8')).toBe(before);
    const expectedBeforeDigest = contentDigest(before);
    expect(undo.selectionRemaps.some(r => r.oldSourceId.startsWith('alias/Actual.tsx:') && r.newDigest === expectedBeforeDigest)).toBe(true);
    expect(undo.selectionRemaps.some(r => r.oldSourceId.startsWith(`${canonicalActual}:`) && r.newDigest === expectedBeforeDigest)).toBe(true);
    expect(undo.deletedSourceIds).toEqual(expect.arrayContaining([
      `alias/Actual.tsx:${createdCoords}`,
      `${canonicalActual}:${createdCoords}`,
    ]));
  });

  test('commits cross-file cva base/variant edits atomically with strict digests, barrel TOCTOU checks, folding, and undo/redo', async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'glide-cross-cva-'));
    roots.push(root);
    fs.mkdirSync(path.join(root, 'src', 'variants'), { recursive: true });
    fs.writeFileSync(path.join(root, 'package.json'), JSON.stringify({ dependencies: { react: '19' } }));
    fs.writeFileSync(path.join(root, 'src', 'styles.css'), '@import "tailwindcss";\n');
    const variantsInitial = [
      'import { cva } from "class-variance-authority";',
      'export const identity = <T>(x: T): T => <T>x;',
      'export const buttonVariants = cva("rounded font-medium", {',
      '  variants: { size: { sm: "h-8", lg: "h-10" } },',
      '  defaultVariants: { size: "sm" },',
      '});',
      'export const badgeVariants = cva("rounded px-2", {',
      '  variants: { tone: { neutral: "bg-slate-100" } },',
      '  defaultVariants: { tone: "neutral" },',
      '});',
      '',
    ].join('\n');
    const barrelInitial = 'export { buttonVariants, badgeVariants } from "./button-variants";\n';
    const buttonInitial = [
      'import { buttonVariants } from "./variants";',
      'const cn = (...xs: unknown[]) => xs.filter(Boolean).join(" ");',
      'export function Button({ className, size }: { className?: string; size?: "sm" | "lg" }) {',
      '  return <button className={cn(buttonVariants({ size, className }), "text-sm")}>Save</button>;',
      '}',
      '',
    ].join('\n');
    const badgeInitial = [
      'import { buttonVariants } from "./variants/button-variants";',
      'export function Badge() {',
      '  return <span className={buttonVariants({ size: "lg" })}>Tag</span>;',
      '}',
      '',
    ].join('\n');

    const variantsPath = path.join(root, 'src', 'variants', 'button-variants.ts');
    const barrelPath = path.join(root, 'src', 'variants', 'index.ts');
    const buttonPath = path.join(root, 'src', 'Button.tsx');
    const badgePath = path.join(root, 'src', 'Badge.tsx');
    fs.writeFileSync(variantsPath, variantsInitial);
    fs.writeFileSync(barrelPath, barrelInitial);
    fs.writeFileSync(buttonPath, buttonInitial);
    fs.writeFileSync(badgePath, badgeInitial);

    const store = new HistoryStore(root);
    const service = new MutationService(root, {
      onPersist: (diffs, operations, meta) => store.push({ description: 'Cross-file cva edit', diffs, ...meta }),
    });
    const btnCol = buttonInitial.split('\n')[3].indexOf('<button') + 1;
    const badgeCol = badgeInitial.split('\n')[2].indexOf('<span') + 1;

    // 1. Missing sideEffectDigests on external cva write is refused (requireDigest) both via barrel and direct import.
    const missingDigest = await service.execute('tx-missing', [{
      operationId: 'op-missing',
      filePath: 'src/Button.tsx',
      expectedDigest: contentDigest(buttonInitial),
      line: 4,
      column: btnCol,
      change: { type: 'class', property: 'paddingTop', value: '16px', classTarget: { kind: 'cva-base', definition: 'buttonVariants' } },
    }]);
    expect(missingDigest.success).toBe(false);
    expect(missingDigest.error).toContain('STALE_DIGEST');
    expect(fs.readFileSync(variantsPath, 'utf8')).toBe(variantsInitial);

    const missingDirect = await service.execute('tx-missing-direct', [{
      operationId: 'op-missing-direct',
      filePath: 'src/Badge.tsx',
      expectedDigest: contentDigest(badgeInitial),
      line: 3,
      column: badgeCol,
      change: { type: 'class', property: 'paddingTop', value: '16px', classTarget: { kind: 'cva-base', definition: 'buttonVariants' } },
    }]);
    expect(missingDirect.success).toBe(false);
    expect(missingDirect.error).toContain('STALE_DIGEST');
    expect(missingDirect.error).toContain('button-variants.ts');
    expect(fs.readFileSync(variantsPath, 'utf8')).toBe(variantsInitial);

    // 2. Omitting or mismatching the intermediate barrel digest triggers STALE_DIGEST TOCTOU protection.
    const staleBarrel = await service.execute('tx-stale-barrel', [{
      operationId: 'op-barrel',
      filePath: 'src/Button.tsx',
      expectedDigest: contentDigest(buttonInitial),
      line: 4,
      column: btnCol,
      sideEffectDigests: {
        'src/variants/button-variants.ts': contentDigest(variantsInitial),
        'src/variants/index.ts': 'wrong-barrel-digest',
      },
      change: { type: 'class', property: 'paddingTop', value: '16px', classTarget: { kind: 'cva-base', definition: 'buttonVariants' } },
    }]);
    expect(staleBarrel.success).toBe(false);
    expect(staleBarrel.error).toContain('STALE_DIGEST');

    // 3. Omitting barrel digest completely also refuses when editing through barrel re-export.
    const missingBarrel = await service.execute('tx-no-barrel', [{
      operationId: 'op-no-barrel',
      filePath: 'src/Button.tsx',
      expectedDigest: contentDigest(buttonInitial),
      line: 4,
      column: btnCol,
      sideEffectDigests: { 'src/variants/button-variants.ts': contentDigest(variantsInitial) },
      change: { type: 'class', property: 'paddingTop', value: '16px', classTarget: { kind: 'cva-base', definition: 'buttonVariants' } },
    }]);
    expect(missingBarrel.success).toBe(false);
    expect(missingBarrel.error).toContain('STALE_DIGEST');

    // 4. Atomic multi-op batch across Button.tsx (own class + variant via barrel) AND Badge.tsx (cva-base direct) folds sequentially.
    const atomic = await service.execute('tx-atomic', [
      {
        operationId: 'op-own',
        filePath: 'src/Button.tsx',
        expectedDigest: contentDigest(buttonInitial),
        line: 4,
        column: btnCol,
        change: { type: 'class', property: 'marginTop', value: '8px', classTarget: { kind: 'element' } },
      },
      {
        operationId: 'op-var',
        filePath: 'src/Button.tsx',
        expectedDigest: contentDigest(buttonInitial),
        line: 4,
        column: btnCol,
        sideEffectDigests: {
          'src/variants/button-variants.ts': contentDigest(variantsInitial),
          'src/variants/index.ts': contentDigest(barrelInitial),
        },
        change: {
          type: 'class',
          property: 'paddingTop',
          value: '12px',
          classTarget: { kind: 'cva-variant', definition: 'buttonVariants', group: 'size', option: 'lg' },
        },
      },
      {
        operationId: 'op-base',
        filePath: 'src/Badge.tsx',
        expectedDigest: contentDigest(badgeInitial),
        line: 3,
        column: badgeCol,
        sideEffectDigests: { 'src/variants/button-variants.ts': contentDigest(variantsInitial) },
        change: { type: 'class', property: 'paddingBottom', value: '16px', classTarget: { kind: 'cva-base', definition: 'buttonVariants' } },
      },
    ]);
    expect(atomic.success, atomic.error).toBe(true);
    expect(atomic.changedFiles.map(f => f.relativePath).sort()).toEqual([
      'src/Button.tsx',
      'src/variants/button-variants.ts',
    ]);
    const buttonAfter = fs.readFileSync(buttonPath, 'utf8');
    const variantsAfter = fs.readFileSync(variantsPath, 'utf8');
    expect(buttonAfter).toContain('mt-2');
    expect(variantsAfter).toContain('pb-4');
    expect(variantsAfter).toContain('h-10 pt-3');
    expect(variantsAfter).toContain('export const identity = <T>(x: T): T => <T>x;');

    // 5. Undo and Redo restore both Button.tsx and button-variants.ts atomically.
    const undo = await service.restoreHistory('tx-undo', store, 'undo');
    expect(undo.success, undo.error).toBe(true);
    expect(fs.readFileSync(buttonPath, 'utf8')).toBe(buttonInitial);
    expect(fs.readFileSync(variantsPath, 'utf8')).toBe(variantsInitial);

    const redo = await service.restoreHistory('tx-redo', store, 'redo');
    expect(redo.success, redo.error).toBe(true);
    expect(fs.readFileSync(buttonPath, 'utf8')).toBe(buttonAfter);
    expect(fs.readFileSync(variantsPath, 'utf8')).toBe(variantsAfter);
  });

  test('commits mixed primary + external cva edits in either order, resolves nested external imports relative to declaring file, and rejects cva targets on templates', async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'glide-coderabbit-srv-'));
    roots.push(root);
    fs.mkdirSync(path.join(root, 'src', 'variants'), { recursive: true });
    fs.writeFileSync(path.join(root, 'package.json'), JSON.stringify({ dependencies: { react: '19' } }));
    fs.writeFileSync(path.join(root, 'src', 'styles.css'), '@import "tailwindcss";\n');

    const themeInitial = [
      'import { cva } from "class-variance-authority";',
      'export const themeVars = cva("rounded font-medium", {',
      '  variants: { size: { sm: "h-8" } },',
      '});',
      'export function ThemeSection() {',
      '  return <section className="p-2">Preview</section>;',
      '}',
      '',
    ].join('\n');
    const buttonInitial = [
      'import { themeVars } from "./Theme";',
      'export function Button() {',
      '  return <button className={themeVars({ size: "sm" })}>Go</button>;',
      '}',
      '',
    ].join('\n');

    const themePath = path.join(root, 'src', 'Theme.tsx');
    const buttonPath = path.join(root, 'src', 'Button.tsx');
    fs.writeFileSync(themePath, themeInitial);
    fs.writeFileSync(buttonPath, buttonInitial);

    const btnCol = buttonInitial.split('\n')[2].indexOf('<button') + 1;
    const secLine = 6;
    const secCol = themeInitial.split('\n')[5].indexOf('<section') + 1;
    const secSnippet = '<section className="p-2">Preview</section>';
    const secHash = computeNodeHash(secSnippet);
    expect(themeInitial.includes(secSnippet)).toBe(true);

    // Major #2: Test both primary file orderings ([Button, Theme] and [Theme, Button]) against original hashes/coordinates.
    for (const order of ['button-first', 'theme-first'] as const) {
      fs.writeFileSync(themePath, themeInitial);
      fs.writeFileSync(buttonPath, buttonInitial);
      const store = new HistoryStore(root);
      const service = new MutationService(root, {
        onPersist: (diffs, _ops, meta) => store.push({ description: 'Mixed tx', diffs, ...meta }),
      });

      const buttonOp: MutationOperation = {
        operationId: 'op-btn-cva',
        filePath: 'src/Button.tsx',
        expectedDigest: contentDigest(buttonInitial),
        line: 3,
        column: btnCol,
        sideEffectDigests: { 'src/Theme.tsx': contentDigest(themeInitial) },
        change: { type: 'class', property: 'paddingTop', value: '12px', classTarget: { kind: 'cva-base', definition: 'themeVars' } },
      };
      const themeOp: MutationOperation = {
        operationId: 'op-theme-direct',
        filePath: 'src/Theme.tsx',
        expectedDigest: contentDigest(themeInitial),
        line: secLine,
        column: secCol,
        hash: secHash,
        change: { type: 'class', property: 'padding', value: '16px', classTarget: { kind: 'element' } },
      };

      const ops = order === 'button-first' ? [buttonOp, themeOp] : [themeOp, buttonOp];
      const res = await service.execute(`tx-${order}`, ops);
      expect(res.success, `${order}: ${res.error}`).toBe(true);
      const themeAfter = fs.readFileSync(themePath, 'utf8');
      expect(themeAfter).toContain('cva("rounded font-medium pt-3"');
      expect(themeAfter).toContain('className="p-4"');
      const secRemap = res.selectionRemaps.find(r => r.oldSourceId === `src/Theme.tsx:${secLine}:${secCol}`);
      expect(secRemap).toBeDefined();
      expect(secRemap!.newDigest).toBe(contentDigest(themeAfter));
      expect(secRemap!.newHash).toBe(computeNodeHash('<section className="p-4">Preview</section>'));

      const undo = await service.restoreHistory(`undo-${order}`, store, 'undo');
      expect(undo.success, undo.error).toBe(true);
      expect(fs.readFileSync(themePath, 'utf8')).toBe(themeInitial);

      // Omitting sideEffectDigests on Button.tsx still refuses even when Theme.tsx is also a primary op.
      const { sideEffectDigests: _omit, ...btnWithoutDigest } = buttonOp;
      const missingRes = await service.execute(`tx-missing-${order}`, [btnWithoutDigest, themeOp]);
      expect(missingRes.success).toBe(false);
      expect(missingRes.error).toContain('STALE_DIGEST');
      expect(fs.readFileSync(themePath, 'utf8')).toBe(themeInitial);
    }

    // Minor #5: Nested import inside an external CVA module resolves relative to that module's directory, not the JSX caller.
    fs.writeFileSync(path.join(root, 'src', 'shared.ts'), 'import { cva } from "class-variance-authority";\nexport const sharedBase = cva("m-2");\n');
    fs.writeFileSync(path.join(root, 'src', 'variants', 'shared.ts'), 'import { cva } from "class-variance-authority";\nexport const sharedBase = cva("px-2");\n');
    const nestedVars = [
      'import { cva } from "class-variance-authority";',
      'import { sharedBase } from "./shared";',
      'export const panelVariants = cva(["rounded", sharedBase()], { variants: { tone: { muted: "opacity-75" } } });',
      '',
    ].join('\n');
    const nestedCaller = [
      'import { panelVariants } from "./variants/panel";',
      'export function Panel() {',
      '  return <div className={panelVariants({ tone: "muted" })} />;',
      '}',
      '',
    ].join('\n');
    const nestedVarsPath = path.join(root, 'src', 'variants', 'panel.ts');
    const nestedCallerPath = path.join(root, 'src', 'Panel.tsx');
    fs.writeFileSync(nestedVarsPath, nestedVars);
    fs.writeFileSync(nestedCallerPath, nestedCaller);

    const nestedService = new MutationService(root);
    const panelCol = nestedCaller.split('\n')[2].indexOf('<div') + 1;
    const conflictRes = await nestedService.execute('tx-nested-conflict', [{
      operationId: 'op-nested',
      filePath: 'src/Panel.tsx',
      expectedDigest: contentDigest(nestedCaller),
      line: 3,
      column: panelCol,
      sideEffectDigests: { 'src/variants/panel.ts': contentDigest(nestedVars) },
      change: { type: 'class', property: 'paddingInline', value: '16px', classTarget: { kind: 'cva-base', definition: 'panelVariants' } },
    }]);
    expect(conflictRes.success).toBe(false);
    expect(conflictRes.error).toContain('px-2');
    expect(fs.readFileSync(nestedVarsPath, 'utf8')).toBe(nestedVars);

    // Minor #15: Template files reject non-element classTarget instead of silently editing element classes.
    const htmlInitial = '<button class="p-2">Save</button>\n';
    const htmlPath = path.join(root, 'index.html');
    fs.writeFileSync(htmlPath, htmlInitial);
    for (const classTarget of [
      { kind: 'cva-base', definition: 'bv' } as const,
      { kind: 'cva-variant', definition: 'bv', group: 'size', option: 'sm' } as const,
    ]) {
      const htmlRes = await nestedService.execute(`tx-html-${classTarget.kind}`, [{
        operationId: `op-${classTarget.kind}`,
        filePath: 'index.html',
        expectedDigest: contentDigest(htmlInitial),
        line: 1,
        column: 1,
        change: { type: 'class', property: 'padding', value: '16px', classTarget },
      }]);
      expect(htmlRes.success).toBe(false);
      expect(htmlRes.error).toContain('UNSUPPORTED_OPERATION');
      expect(fs.readFileSync(htmlPath, 'utf8')).toBe(htmlInitial);
    }

    // R2-Major-4: Refuse combining a direct theme edit and an external CVA edit targeting the same tailwind.config.ts.
    const cfgInitial = [
      'import { cva } from "class-variance-authority";',
      'export const cfgVariants = cva("rounded");',
      'export default {',
      '  theme: { extend: { colors: { brand: "#112233" } } },',
      '};',
      '',
    ].join('\n');
    const cfgCaller = [
      'import { cfgVariants } from "../tailwind.config";',
      'export function CfgBtn() {',
      '  return <button className={cfgVariants()}>Cfg</button>;',
      '}',
      '',
    ].join('\n');
    const cfgPath = path.join(root, 'tailwind.config.ts');
    const cfgCallerPath = path.join(root, 'src', 'CfgBtn.tsx');
    fs.writeFileSync(cfgPath, cfgInitial);
    fs.writeFileSync(cfgCallerPath, cfgCaller);
    const cfgBtnCol = cfgCaller.split('\n')[2].indexOf('<button') + 1;
    const cfgService = new MutationService(root);
    const mixedCfgRes = await cfgService.execute('tx-mixed-cfg', [
      {
        operationId: 'op-cfg-theme',
        filePath: 'tailwind.config.ts',
        expectedDigest: contentDigest(cfgInitial),
        line: 1,
        column: 1,
        change: { type: 'theme', kind: 'color', name: 'brand', value: '#445566' },
      },
      {
        operationId: 'op-cfg-cva',
        filePath: 'src/CfgBtn.tsx',
        expectedDigest: contentDigest(cfgCaller),
        line: 3,
        column: cfgBtnCol,
        sideEffectDigests: { 'tailwind.config.ts': contentDigest(cfgInitial) },
        change: { type: 'class', property: 'paddingTop', value: '8px', classTarget: { kind: 'cva-base', definition: 'cfgVariants' } },
      },
    ]);
    expect(mixedCfgRes.success).toBe(false);
    expect(mixedCfgRes.error).toContain('UNSUPPORTED_OPERATION');
    expect(fs.readFileSync(cfgPath, 'utf8')).toBe(cfgInitial);

    const onlyCfgCva = await cfgService.execute('tx-only-cfg-cva', [{
      operationId: 'op-only-cfg-cva',
      filePath: 'src/CfgBtn.tsx',
      expectedDigest: contentDigest(cfgCaller),
      line: 3,
      column: cfgBtnCol,
      sideEffectDigests: { 'tailwind.config.ts': contentDigest(cfgInitial) },
      change: { type: 'class', property: 'paddingTop', value: '8px', classTarget: { kind: 'cva-base', definition: 'cfgVariants' } },
    }]);
    expect(onlyCfgCva.success, onlyCfgCva.error).toBe(true);
    expect(fs.readFileSync(cfgPath, 'utf8')).toContain('cva("rounded pt-2")');

    // R2-Minor-9: Editing only Button.tsx against a CVA in Theme.tsx with same-line JSX returns remaps for shifted JSX elements in Theme.tsx.
    const sameLineTheme = 'import { cva } from "class-variance-authority";\nexport const slVars = cva("rounded"); export const SlPanel = () => <section className="p-2">SL</section>;\n';
    const sameLineCaller = 'import { slVars } from "./SameLineTheme";\nexport function SlBtn() { return <button className={slVars()}>Go</button>; }\n';
    const slThemePath = path.join(root, 'src', 'SameLineTheme.tsx');
    const slCallerPath = path.join(root, 'src', 'SameLineBtn.tsx');
    fs.writeFileSync(slThemePath, sameLineTheme);
    fs.writeFileSync(slCallerPath, sameLineCaller);
    const oldSlCol = sameLineTheme.split('\n')[1].indexOf('<section') + 1;
    const extRemapStore = new HistoryStore(root);
    const extRemapService = new MutationService(root, {
      onPersist: (diffs, _ops, meta) => extRemapStore.push({ description: 'Ext remap', diffs, ...meta }),
    });
    const extOnlyRes = await extRemapService.execute('tx-ext-remap', [{
      operationId: 'op-ext-remap',
      filePath: 'src/SameLineBtn.tsx',
      expectedDigest: contentDigest(sameLineCaller),
      line: 2,
      column: sameLineCaller.split('\n')[1].indexOf('<button') + 1,
      sideEffectDigests: { 'src/SameLineTheme.tsx': contentDigest(sameLineTheme) },
      change: { type: 'class', property: 'paddingTop', value: '12px', classTarget: { kind: 'cva-base', definition: 'slVars' } },
    }]);
    expect(extOnlyRes.success, extOnlyRes.error).toBe(true);
    const slAfter = fs.readFileSync(slThemePath, 'utf8');
    const newSlCol = slAfter.split('\n')[1].indexOf('<section') + 1;
    expect(newSlCol).toBeGreaterThan(oldSlCol);
    const slRemap = extOnlyRes.selectionRemaps.find(r => r.oldSourceId === `src/SameLineTheme.tsx:2:${oldSlCol}`);
    expect(slRemap).toBeDefined();
    expect(slRemap!.newCoordinates).toEqual({ line: 2, column: newSlCol });
    expect(slRemap!.newDigest).toBe(contentDigest(slAfter));
    expect(slRemap!.newHash).toBe(computeNodeHash('<section className="p-2">SL</section>'));
    const slUndo = await extRemapService.restoreHistory('undo-ext-remap', extRemapStore, 'undo');
    expect(slUndo.success, slUndo.error).toBe(true);
    expect(fs.readFileSync(slThemePath, 'utf8')).toBe(sameLineTheme);
  });
});
