import { beforeEach, expect, test } from 'vitest';
import type { ServerMessage, SourceEdit } from '../../packages/core/src/index.js';
import { registerSourceAlias, setFileDigest } from '../../packages/overlay/src/editor/file-versions.js';
import { createStaging } from '../../packages/overlay/src/editor/staging.js';
import { createMutationScope } from '../../packages/overlay/src/mutation-scope.js';
import { createSourceMapping } from '../../packages/overlay/src/source-mapping.js';
import { declarations, run } from './editor-script.js';

const text = (value: string) => ({ type: 'text', value });
const color = (value: string) => ({ type: 'class', property: 'color', value });

function setup() {
  const page = { sent: [] as any[], posted: [] as any[], toasts: [] as string[], counts: [] as number[], open: true, stagedMode: true, pseudoState: '' };
  const element = () => ({ style: { display: '' }, textContent: '' }) as HTMLElement;
  const dom = { bar: element(), count: element(), previewLabel: element() };
  const mapping = createSourceMapping();
  const staging = createStaging({
    dom,
    scope: createMutationScope(() => ({ pseudoState: page.pseudoState })),
    transport: { isOpen: () => page.open, send: message => { page.sent.push(message); return true; } },
    parse: source => mapping.parse(source, 'App.tsx'),
    post: (message, breakpoint, frame) => { page.posted.push([message, breakpoint, frame]); },
    breakpoints: () => null,
    stagedMode: () => page.stagedMode,
    toast: (_kind, message) => { page.toasts.push(message); },
    counted: count => { page.counts.push(count); },
  });
  const bar = () => (dom.bar.style.display === 'none' ? 'hidden' : `${dom.count.textContent}, ${dom.previewLabel.textContent}`);
  const reply = (extra: Partial<ServerMessage<'status'>> = {}) =>
    staging.settle({ type: 'status', action: 'batch-edit', transactionId: page.sent.at(-1).batchId, success: true, ...extra });
  const sentTypes = () => page.sent.map(message => message.edits.map((edit: any) => edit.change.type));
  return { staging, page, bar, reply, sentTypes };
}

/** A save as the server reports it: the files with their versions, and the elements that are still there. The reply to this tab's own names no actor. */
const save = (actor: 'you' | 'agent' | 'external' | undefined, files: [string, string, string][], kept: string[] = [], extra: Partial<ServerMessage<'source-saved'>> = {}) => ({
  type: 'source-saved' as const, actor, transactionId: 't', success: true, operationResults: [], deletedSourceIds: [],
  changedFiles: files.map(([path, oldDigest, newDigest]) => ({ path, relativePath: '', oldDigest, newDigest, revisionId: '' })),
  selectionRemaps: kept.map(oldSourceId => ({ oldSourceId, oldHash: '', newHash: '', newDigest: '', newCoordinates: { line: 1, column: 1 } })), ...extra,
});

beforeEach(() => { setFileDigest('App.tsx', 'a1'); setFileDigest('Card.tsx', 'c1'); setFileDigest('variants.ts', 'v1'); });

test('the Apply bar counts what is staged, and Discard empties it', () => {
  const { staging, page, bar } = setup();
  staging.stage('App.tsx:2:1', color('red'));
  expect(bar()).toBe('1 change staged, Before');
  staging.stage('App.tsx:2:1', color('blue'));
  expect(bar()).toBe('1 change staged, Before');
  staging.stage('App.tsx:3:1', text('Hi'));
  expect(bar()).toBe('2 changes staged, Before');

  staging.togglePreview();
  expect(bar()).toBe('2 changes staged, After');
  page.posted.length = 0;
  staging.discard();
  expect([bar(), staging.count(), page.counts.at(-1)]).toEqual(['hidden', 0, 0]);
  expect(page.posted.map(([message]) => message.type)).toEqual(['glide:clear-preview']);
  expect(page.toasts).toEqual(['Discarded all staged changes']);

  // The next edit leaves Before, so it shows on the page.
  staging.stage('App.tsx:2:1', color('red'));
  expect(bar()).toBe('1 change staged, Before');
});

test('Apply saves ordinary edits together, then each structural one by itself, and reports them all once', () => {
  const { staging, page, bar, reply, sentTypes } = setup();
  staging.stage('App.tsx:2:1', { type: 'delete' });
  staging.stage('App.tsx:3:1', text('Hi'));
  staging.stage('App.tsx:4:1', { type: 'duplicate' });
  staging.stage('App.tsx:5:1', color('red'));
  page.posted.length = 0;

  staging.apply();
  expect(sentTypes()).toEqual([['text', 'class']]);
  expect(page.sent[0].edits[0]).toMatchObject({ file: 'App.tsx', line: 3, column: 1, expectedDigest: 'a1', change: { value: 'Hi' } });
  expect(page.toasts).toEqual(['Waiting for source persistence']);

  expect(reply({ count: 2 })).toBe(true);
  expect(bar()).toBe('2 changes staged, Before');
  staging.applyRest();
  expect(reply({ count: 1 })).toBe(true);
  staging.applyRest();
  expect(sentTypes()).toEqual([['text', 'class'], ['delete'], ['duplicate']]);
  expect(page.posted).toEqual([]);

  expect(reply({ count: 1 })).toBe(false);
  expect(bar()).toBe('hidden');
  expect(page.posted.map(([message]) => message.type)).toEqual(['glide:clear-preview']);
  expect(page.toasts).toEqual(['Waiting for source persistence', 'Applied 4 source changes']);
});

test('while a batch is on its way nothing else is staged or discarded, and Apply sends the same batch again', () => {
  const { staging, page, reply } = setup();
  staging.stage('App.tsx:2:1', color('red'), null, false, ['variants.ts']);
  staging.apply();
  expect(staging.stage('App.tsx:3:1', text('late'))).toBe(false);
  staging.discard();
  staging.apply();
  expect(page.sent[1]).toEqual(page.sent[0]);
  expect([staging.count(), page.toasts.at(-1)]).toEqual([1, 'Wait for the current source changes to finish.']);

  // Another save meanwhile moves the edit, not the batch that already left with it.
  const left = structuredClone(page.sent[0]);
  staging.remap(save('you', [['variants.ts', 'v1', 'v2']]), source => source);
  staging.apply();
  expect(page.sent[2]).toEqual(left);

  // Someone else's reply is not this batch's.
  expect(reply({ transactionId: 'other' })).toBe(false);
  expect(staging.stage('App.tsx:3:1', text('late'))).toBe(false);

  // A refused save keeps the edits, so they can be applied again.
  reply({ success: false });
  expect(staging.count()).toBe(1);
  expect(staging.stage('App.tsx:3:1', text('late'))).toBe(true);
});

test('a batch that was saved before its answer was lost leaves the bar, and the rest still goes out', () => {
  const { staging, page, bar, reply } = setup();
  staging.stage('App.tsx:2:1', color('red'));
  staging.stage('App.tsx:4:1', { type: 'delete' });
  staging.apply();
  // After the reconnect only a tree tells of the new version, and nothing says where the elements went.
  setFileDigest('App.tsx', 'a2');
  expect(reply({ success: false, error: 'ALREADY_SAVED: This was saved before.' })).toBe(true);
  expect(staging.count()).toBe(1);
  staging.applyRest();
  // The server follows it from its own version.
  expect(page.sent[1].edits).toMatchObject([{ line: 4, expectedDigest: 'a1', change: { type: 'delete' } }]);
  reply();
  expect([bar(), page.toasts.at(-1)]).toEqual(['hidden', 'Applied 2 source changes']);
});

test('an applied edit leaves the bar when another save moved its element before the reply came', () => {
  const { staging, page, bar, reply } = setup();
  staging.stage('App.tsx:2:1', color('red'));
  staging.stage('App.tsx:4:1', { type: 'delete' });
  staging.apply();
  setFileDigest('App.tsx', 'a2');
  staging.remap(save('external', [['App.tsx', 'a1', 'a2']], ['App.tsx:2:1', 'App.tsx:4:1']), source => source.replace('2:1', '3:1').replace('4:1', '5:1'));
  expect(reply({ count: 1 })).toBe(true);
  expect(bar()).toBe('1 change staged, Before');
  staging.applyRest();
  expect(page.sent[1].edits).toMatchObject([{ line: 5, change: { type: 'delete' } }]);
  reply({ count: 1 });
  expect(bar()).toBe('hidden');
});

test('a batch the transport could not send stops waiting for a reply', () => {
  const { staging, page } = setup();
  staging.stage('App.tsx:2:1', color('red'));
  staging.apply();
  staging.rejected('other');
  expect(staging.stage('App.tsx:3:1', text('Hi'))).toBe(false);
  staging.rejected(page.sent[0].batchId);
  expect(staging.stage('App.tsx:3:1', text('Hi'))).toBe(true);
});

test('a stale refusal names the staged edits only when one of their batches was on its way', () => {
  const { staging, page } = setup();
  staging.stage('App.tsx:2:1', color('red'));
  expect(staging.reportStale()).toBe(false);
  expect(page.toasts).toEqual([]);
  staging.apply();
  expect(staging.reportStale()).toBe(true);
  expect(page.toasts.at(-1)).toMatch(/so none were saved/);
});

test('Apply saves the edits it can follow first, and leaves the rest to the server', () => {
  const { staging, page, reply, sentTypes } = setup();
  staging.stage('Card.tsx:4:3', color('red'));
  setFileDigest('Card.tsx', 'c2');
  staging.stage('App.tsx:4:3', text('Hi'));
  staging.stage('App.tsx:5:3', { type: 'delete' });
  staging.apply();
  expect(reply({ count: 1 })).toBe(true);
  staging.applyRest();
  expect(reply({ count: 1 })).toBe(true);
  staging.applyRest();
  expect(sentTypes()).toEqual([['text'], ['delete'], ['class']]);
  // It still names the version it was made on.
  expect(page.sent[2].edits[0]).toMatchObject({ file: 'Card.tsx', expectedDigest: 'c1' });

  expect(staging.reportStale()).toBe(true);
  expect(page.toasts.at(-1)).toMatch(/so the rest were not saved/);
  reply({ success: false, error: 'CONFLICT: This element changed.' });
  expect(staging.count()).toBe(1);
});

test('an edit is refused when its element or a file it writes to is unknown, and Apply needs a connection', () => {
  const { staging, page } = setup();
  expect(staging.stage('nowhere', color('red'))).toBe(false);
  expect(staging.stage('Unknown.tsx:2:1', color('red'))).toBe(false);
  expect(staging.stage('App.tsx:2:1', color('red'), null, false, ['variants.ts', 'unknown.ts'])).toBe(false);
  expect(staging.count()).toBe(0);
  staging.stage('App.tsx:2:1', color('red'));
  page.open = false;
  staging.apply();
  expect(page.sent).toEqual([]);
  expect(page.toasts).toEqual([
    'This element has no editable source mapping.',
    'Source mapping is not ready. Select the element again.',
    'Source mapping is not ready. Select the element again.',
    'WebSocket not connected',
  ]);
});

test('an edit the page reported says that it waits for Apply only in Instant mode', () => {
  const { staging, page } = setup();
  staging.stage('App.tsx:2:1', color('red'), null, true);
  expect(page.toasts).toEqual([]);
  page.stagedMode = false;
  staging.stage('App.tsx:2:1', color('blue'), null, true);
  expect(page.toasts).toEqual(['Edits made on the page are staged. Click Apply to save them.']);
});

test('the bar and Apply say how many edits may be saved, when the file of some has another version', () => {
  const { staging, bar, page } = setup();
  staging.stage('App.tsx:2:1', color('red'));
  staging.stage('Card.tsx:2:1', color('red'));
  staging.stage('Card.tsx:3:1', color('red'), null, false, ['variants.ts']);
  expect(bar()).toBe('3 changes staged, Before');
  setFileDigest('App.tsx', 'a2');
  staging.refresh();
  expect(bar()).toBe('3 changes staged. Apply may save only 2, Before');
  staging.apply();
  expect(page.toasts).toEqual(['Waiting for source persistence. Apply may save only 2']);
  staging.rejected(page.sent.at(-1).batchId);
  setFileDigest('variants.ts', 'v2');
  setFileDigest('Card.tsx', 'c2');
  staging.refresh();
  expect(bar()).toBe('3 changes staged. Apply may save none, Before');
});

test('a save moves staged edits with their elements, except those made on another version of the file', () => {
  const { staging, page, reply } = setup();
  registerSourceAlias('C:/repo/variants.ts', 'variants.ts');
  staging.stage('App.tsx:2:1', color('red'), 'Button.tsx:9:1', false, ['variants.ts']);
  staging.stage('App.tsx:5:1', text('gone'));
  staging.stage('Card.tsx:2:1', text('stays'));
  const move = (source: string) => ({ 'App.tsx:2:1': 'App.tsx:3:1:ab12', 'Button.tsx:9:1': 'Button.tsx:8:1:cd34' })[source] ?? source;
  setFileDigest('App.tsx', 'a2');
  setFileDigest('variants.ts', 'v2');
  staging.remap(save(undefined, [['App.tsx', 'a1', 'a2'], ['C:/repo/variants.ts', 'v1', 'v2']], ['App.tsx:2:1'], { deletedSourceIds: ['App.tsx:5:1'] }), move);
  expect([staging.count(), page.counts.at(-1)]).toEqual([2, 2]);

  page.posted.length = 0;
  staging.reconcile();
  expect(page.posted.map(([message]) => message.sourceId ?? message.source)).toEqual([undefined, 'Button.tsx:8:1:cd34', 'Card.tsx:2:1']);
  staging.apply();
  expect(page.sent[0].edits).toMatchObject([
    { file: 'App.tsx', line: 3, column: 1, hash: 'ab12', expectedDigest: 'a2', sideEffectDigests: { 'variants.ts': 'v2' } },
    { file: 'Card.tsx', line: 2, expectedDigest: 'c1' },
  ]);

  // Card.tsx changed (c2) before this save (c3): the staged edit still belongs to c1, whatever this one moved or deleted there.
  staging.rejected(page.sent[0].batchId);
  setFileDigest('Card.tsx', 'c3');
  staging.remap(save(undefined, [['Card.tsx', 'c2', 'c3']], [], { deletedSourceIds: ['Card.tsx:2:1'] }), source => source.startsWith('Card.tsx') ? 'Card.tsx:9:1' : source);
  staging.apply();
  reply({ count: 1 });
  staging.applyRest();
  expect(page.sent.slice(1).map(message => message.edits.map((edit: { file: string; line: number; expectedDigest: string }) => [edit.file, edit.line, edit.expectedDigest])))
    .toEqual([[['App.tsx', 3, 'a2']], [['Card.tsx', 2, 'c1']]]);
});

test('a staged edit outlives saves by an agent, another tab and other programs, and keeps its version when it cannot follow one', () => {
  const definition = { kind: 'cva-base', definition: 'button' };
  const cases: [string, object, ReturnType<typeof save>, string][] = [
    ['moved by an agent', color('red'), save('agent', [['App.tsx', 'a1', 'a2']], ['App.tsx:2:1']), 'a2'],
    ['deleted by an agent', color('red'), save('agent', [['App.tsx', 'a1', 'a2']], [], { deletedSourceIds: ['App.tsx:2:1'] }), 'a1'],
    ['its text set by an agent, new color', color('red'), save('agent', [['App.tsx', 'a1', 'a2']], ['App.tsx:2:1'], { rewrittenSourceIds: ['App.tsx:2:1'] }), 'a2'],
    ['its text set by an agent, new text', text('Hi'), save('agent', [['App.tsx', 'a1', 'a2']], ['App.tsx:2:1'], { rewrittenSourceIds: ['App.tsx:2:1'] }), 'a1'],
    ['moved by another tab', color('red'), save('you', [['App.tsx', 'a1', 'a2']], ['App.tsx:2:1']), 'a2'],
    ['deleted in another tab', color('red'), save('you', [['App.tsx', 'a1', 'a2']], [], { deletedSourceIds: ['App.tsx:2:1'] }), 'a1'],
    ['its text set in another tab, new text', text('Hi'), save('you', [['App.tsx', 'a1', 'a2']], ['App.tsx:2:1'], { rewrittenSourceIds: ['App.tsx:2:1'] }), 'a1'],
    ['moved from outside', color('red'), save('external', [['App.tsx', 'a1', 'a2']], ['App.tsx:2:1']), 'a2'],
    ['changed from outside', color('red'), save('external', [['App.tsx', 'a1', 'a2']], ['App.tsx:2:1'], { rewrittenSourceIds: ['App.tsx:2:1'] }), 'a1'],
    ['gone from outside', color('red'), save('external', [['App.tsx', 'a1', 'a2']], [], { deletedSourceIds: ['App.tsx:2:1'] }), 'a1'],
    ['moved from outside, but the edit is for its cva definition', { ...color('red'), classTarget: definition }, save('external', [['App.tsx', 'a1', 'a2']], ['App.tsx:2:1']), 'a1'],
    ['moved by an agent, and the edit is for its cva definition', { ...color('red'), classTarget: definition }, save('agent', [['App.tsx', 'a1', 'a2']], ['App.tsx:2:1']), 'a2'],
    ['another file changed from outside', color('red'), save('external', [['Card.tsx', 'c1', 'c2']]), 'a1'],
  ];
  for (const [name, change, saved, version] of cases) {
    setFileDigest('App.tsx', 'a1');
    const { staging, page } = setup();
    staging.stage('App.tsx:2:1', change as Parameters<typeof staging.stage>[1]);
    for (const file of saved.changedFiles) setFileDigest(file.path, file.newDigest);
    page.posted.length = 0;
    staging.remap(saved, source => source);
    staging.reconcile();
    // One that stays behind is not drawn on the page, where its line can hold another element.
    const drawn = page.posted.some(([message]) => message.type !== 'glide:clear-preview');
    staging.apply();
    expect([page.sent[0].edits[0].expectedDigest, drawn], name).toEqual([version, version === 'a2' || saved.changedFiles[0].path !== 'App.tsx']);
  }
});

test.each([['first', ['App.tsx:2:1', 'App.tsx:4:1']], ['second', ['App.tsx:4:1', 'App.tsx:2:1']]])(
  'an edit of a deleted element and one of the element that took its place both stay staged, with the %s staged first', (_name, order) => {
    const { staging, page, reply } = setup();
    const heard = (from: string, to: string, moves: Record<string, string>, extra = {}) => {
      setFileDigest('App.tsx', to);
      staging.remap(save('you', [['App.tsx', from, to]], Object.keys(moves), extra), source => moves[source.split(':').slice(0, 3).join(':')] ?? source);
    };
    const sent = () => page.sent.at(-1).edits.map((edit: SourceEdit) => [edit.line, edit.expectedDigest, edit.change.value]);
    order.forEach(source => staging.stage(source, color(source === 'App.tsx:2:1' ? 'deleted' : 'kept')));
    heard('a1', 'a2', { 'App.tsx:2:1': 'App.tsx:3:1:ab12', 'App.tsx:4:1': 'App.tsx:5:1:ab12' });
    heard('a2', 'a3', { 'App.tsx:5:1': 'App.tsx:3:1:ab12' }, { deletedSourceIds: ['App.tsx:3:1'] });
    staging.remap(save('agent', [['Other.tsx', 'o1', 'o2']]), source => source);
    expect(staging.count()).toBe(2);
    staging.apply();
    expect(sent()).toEqual([[3, 'a3', 'kept']]);
    staging.rejected(page.sent.at(-1).batchId);

    // A newer value replaces the edit of the element that is there now.
    staging.stage('App.tsx:3:1:ab12', color('newer'));
    staging.apply();
    expect(sent()).toEqual([[3, 'a3', 'newer']]);
    staging.rejected(page.sent.at(-1).batchId);

    // An undo of the delete gives the first element its place back, and a newer value replaces its edit again.
    heard('a3', 'a2', { 'App.tsx:3:1': 'App.tsx:5:1:ab12' });
    staging.stage('App.tsx:3:1:ab12', color('back'));
    staging.apply();
    expect(sent().sort()).toEqual([[3, 'a2', 'back'], [5, 'a2', 'newer']]);
    reply({ count: 2 });
    expect(staging.count()).toBe(0);
  });

test('the first edit of an element that took the place of another one leaves the edit of that other one staged', () => {
  const { staging, page, reply } = setup();
  const heard = (from: string, to: string, moves: Record<string, string>, extra = {}, actor: Parameters<typeof save>[0] = 'agent') => {
    setFileDigest('App.tsx', to);
    staging.remap(save(actor, [['App.tsx', from, to]], Object.keys(moves), extra), source => moves[source.split(':').slice(0, 3).join(':')] ?? source);
  };
  const sent = () => page.sent.at(-1).edits.map((edit: SourceEdit) => [edit.line, edit.expectedDigest, edit.change.value]).sort();
  staging.stage('App.tsx:2:1', color('first'));
  // Another program changed what stands there, so nothing says that it is still the same element.
  heard('a1', 'a2', { 'App.tsx:2:1': 'App.tsx:2:1:ab12' }, { rewrittenSourceIds: ['App.tsx:2:1'] }, 'external');
  staging.stage('App.tsx:2:1:ab12', color('gone'));
  expect(staging.count()).toBe(2);
  heard('a2', 'a3', { 'App.tsx:2:1': 'App.tsx:2:1:cd34' }, { rewrittenSourceIds: ['App.tsx:2:1'] }, 'external');

  // Now the element is deleted, and the next one moves up to its line.
  heard('a3', 'a4', { 'App.tsx:5:1': 'App.tsx:2:1:ef56' }, { deletedSourceIds: ['App.tsx:2:1'] });
  staging.stage('App.tsx:2:1:ef56', color('other'));
  staging.stage('App.tsx:2:1:ef56', color('newer'));
  staging.remap(save('agent', [['Other.tsx', 'o1', 'o2']]), source => source);
  heard('a4', 'a5', { 'App.tsx:2:1': 'App.tsx:3:1:ef56' });
  staging.apply();
  expect(sent()).toEqual([[3, 'a5', 'newer']]);
  reply({ count: 1 });
  staging.applyRest();
  expect(sent()).toEqual([[2, 'a1', 'first'], [2, 'a2', 'gone']]);
  staging.rejected(page.sent.at(-1).batchId);

  // Back at its version, the element is at that line again, and a newer value replaces its edit.
  heard('a5', 'a2', {});
  staging.stage('App.tsx:2:1', color('back'));
  staging.apply();
  expect(sent()).toEqual([[2, 'a2', 'back']]);
});

const REPLACED = 'Replaced a staged change that was made on an older version of App.tsx.';

test('an edit whose version is back does not lose its place to one from a version in between that was missed', () => {
  const { staging, page } = setup();
  staging.stage('App.tsx:2:1', color('first'));
  setFileDigest('App.tsx', 'a2');
  staging.remap(save('agent', [['App.tsx', 'a1', 'a2']], ['App.tsx:5:1'], { deletedSourceIds: ['App.tsx:2:1'] }), source => source.replace(':5:1', ':2:1:ab12'));
  staging.stage('App.tsx:2:1:ab12', color('between'));
  // The editor did not hear of the save that led to a3.
  setFileDigest('App.tsx', 'a1');
  staging.remap(save('agent', [['App.tsx', 'a3', 'a1']], ['App.tsx:2:1']), source => source);
  expect(staging.count()).toBe(2);
  staging.apply();
  expect(page.sent[0].edits.map((edit: SourceEdit) => [edit.expectedDigest, edit.change.value])).toEqual([['a1', 'first']]);
});

test('an edit whose version is back goes along with the next save, so a newer value replaces it', () => {
  const { staging, page } = setup();
  staging.stage('App.tsx:2:1', color('old'));
  setFileDigest('App.tsx', 'a2');
  staging.remap(save('agent', [['App.tsx', 'a1', 'a2']], [], { deletedSourceIds: ['App.tsx:2:1'] }), source => source);
  setFileDigest('App.tsx', 'a1');
  staging.remap(save('you', [['App.tsx', 'a2', 'a1']], []), source => source);
  setFileDigest('App.tsx', 'a3');
  staging.remap(save('agent', [['App.tsx', 'a1', 'a3']], ['App.tsx:2:1']), source => source.replace(':2:1', ':5:1'));
  staging.stage('App.tsx:5:1', color('new'));
  expect(staging.count()).toBe(1);
  staging.apply();
  expect(page.sent[0].edits.map((edit: SourceEdit) => [edit.line, edit.expectedDigest, edit.change.value])).toEqual([[5, 'a3', 'new']]);
});

test('an edit of an element that was replaced stays on its version, also when the page learns from a tree that the file is back', () => {
  for (const heard of [true, false]) {
    setFileDigest('App.tsx', 'a1');
    const { staging, page, reply } = setup();
    staging.stage('App.tsx:2:1', color('old'));
    if (heard) {
      staging.remap(save('external', [['App.tsx', 'a1', 'a2']], [], { deletedSourceIds: ['App.tsx:2:1'] }), source => source);
      staging.remap(save('external', [['App.tsx', 'a2', 'a1~x']], []), source => source);
    }
    setFileDigest('App.tsx', 'a1~x');
    staging.stage('App.tsx:2:1', { type: 'class', property: 'width', value: '1px' });
    setFileDigest('App.tsx', 'a3');
    staging.remap(save('external', [['App.tsx', 'a1~x', 'a3']], ['App.tsx:2:1']), source => source.replace(':2:1', ':5:1'));
    staging.apply();
    reply({ count: 1 });
    staging.apply();
    expect(page.sent.map(batch => batch.edits.map((edit: SourceEdit) => [edit.line, edit.expectedDigest]))).toEqual([[[5, 'a3']], [[2, 'a1']]]);
  }
});

test('a newer value replaces the staged edit of its own element when the file is back at an older version', () => {
  // The page names an element without a hash. A save adds one.
  for (const hash of ['', ':abc123']) {
    setFileDigest('App.tsx', 'a1');
    const { staging, page } = setup();
    staging.stage('App.tsx:2:1', color('deleted'));
    staging.stage('App.tsx:4:1', color('kept'));
    setFileDigest('App.tsx', 'a2');
    staging.remap(save('you', [['App.tsx', 'a1', 'a2']], ['App.tsx:4:1'], { deletedSourceIds: ['App.tsx:2:1'] }), source => source.replace(':4:1', ':2:1' + hash));
    // The other program changed the element that was kept, so nothing says where that one went.
    setFileDigest('App.tsx', 'a1');
    staging.remap(save('external', [['App.tsx', 'a2', 'a1']], [], { deletedSourceIds: ['App.tsx:2:1'] }), source => source);
    staging.stage('App.tsx:2:1' + hash, color('newer'));
    expect(staging.count()).toBe(2);
    staging.apply();
    const sent = page.sent.map(batch => batch.edits.map((edit: SourceEdit) => [edit.line, edit.expectedDigest, edit.change.value]));
    expect(sent.find(([[, version]]) => version === 'a1')).toEqual([[2, 'a1', 'newer']]);
  }
});

test('a newer value replaces an edit that was set apart when a tree shows the file at its version again', () => {
  const { staging, page } = setup();
  staging.stage('App.tsx:2:1', color('old'));
  setFileDigest('App.tsx', 'a2');
  staging.remap(save('agent', [['App.tsx', 'a1', 'a2']], ['App.tsx:4:1'], { deletedSourceIds: ['App.tsx:2:1'] }), source => source.replace(':4:1', ':2:1'));
  // The editor did not hear of the save that brought the element back.
  setFileDigest('App.tsx', 'a1');
  staging.stage('App.tsx:2:1', color('new'));
  expect(staging.count()).toBe(1);
  staging.apply();
  expect(page.sent[0].edits.map((edit: SourceEdit) => [edit.expectedDigest, edit.change.value])).toEqual([['a1', 'new']]);
});

test('a newer value for an element that a tree shows again does not replace the edit of the one that had its place', () => {
  const { staging, page } = setup();
  staging.stage('App.tsx:2:1', color('old'));
  setFileDigest('App.tsx', 'a2');
  staging.remap(save('agent', [['App.tsx', 'a1', 'a2']], ['App.tsx:4:1'], { deletedSourceIds: ['App.tsx:2:1'] }), source => source.replace(':4:1', ':2:1'));
  staging.stage('App.tsx:2:1', color('other'));
  // The editor did not hear of the save that brought the element back.
  setFileDigest('App.tsx', 'a1');
  staging.stage('App.tsx:2:1', color('new'));
  staging.stage('App.tsx:2:1', color('newest'));
  expect(staging.count()).toBe(2);
  staging.apply();
  expect(page.sent[0].edits.map((edit: SourceEdit) => [edit.expectedDigest, edit.change.value])).toEqual([['a1', 'newest']]);
  staging.settle({ type: 'status', action: 'batch-edit', success: true, count: 1, transactionId: page.sent[0].batchId } as ServerMessage<'status'>);
  staging.applyRest();
  // Nothing says whether it is for another element, so it may only be saved where nobody changed its own.
  expect(page.sent.map(batch => batch.edits.map((edit: SourceEdit) => [edit.expectedDigest, edit.change.value, edit.ifUnchanged])))
    .toEqual([[['a1', 'newest', undefined]], [['a2', 'other', true]]]);
  expect(page.toasts).not.toContain(REPLACED);
});

test('a value that replaces one from a version whose saves were missed says so', () => {
  const { staging, page } = setup();
  staging.stage('App.tsx:2:1', color('old'));
  // Only a tree told the editor of the new version, so nothing says whether this is still the same element.
  setFileDigest('App.tsx', 'a2');
  staging.stage('App.tsx:2:1', color('new'));
  staging.stage('App.tsx:2:1', color('newest'));
  expect(staging.count()).toBe(1);
  expect(page.toasts).toEqual([REPLACED]);
});

test('a newer text replaces the one that an agent wrote over', () => {
  const { staging, page } = setup();
  staging.stage('App.tsx:2:1', text('old'));
  setFileDigest('App.tsx', 'a2');
  staging.remap(save('agent', [['App.tsx', 'a1', 'a2']], ['App.tsx:2:1'], { rewrittenSourceIds: ['App.tsx:2:1'] }), source => source);
  staging.stage('App.tsx:2:1', text('new'));
  staging.apply();
  expect(page.sent[0].edits.map((edit: SourceEdit) => [edit.expectedDigest, edit.change.value])).toEqual([['a2', 'new']]);
  expect(staging.count()).toBe(1);
});

test('an edit that also writes to a file another program saved goes after the ones that can be saved', () => {
  const { staging, page, reply, sentTypes } = setup();
  staging.stage('App.tsx:4:3', color('red'), null, false, ['variants.ts']);
  staging.stage('App.tsx:5:3', text('Hi'));
  setFileDigest('variants.ts', 'v2');
  staging.apply();
  expect(sentTypes()).toEqual([['text']]);
  expect(reply({ count: 1 })).toBe(true);
  staging.applyRest();
  expect(page.sent[1].edits).toMatchObject([{ change: color('red'), sideEffectDigests: { 'variants.ts': 'v1' } }]);
});

test('a file that an edit also writes to: only a save by Glide moves the edit to its new version', () => {
  for (const [actor, version] of [['agent', 'v2'], ['external', 'v1']] as const) {
    setFileDigest('variants.ts', 'v1');
    const { staging, page } = setup();
    staging.stage('App.tsx:2:1', color('red'), null, false, ['variants.ts']);
    setFileDigest('variants.ts', 'v2');
    staging.remap(save(actor, [['variants.ts', 'v1', 'v2']]), source => source);
    staging.apply();
    expect(page.sent[0].edits[0]).toMatchObject({ expectedDigest: 'a1', sideEffectDigests: { 'variants.ts': version } });
  }
});

test('previews follow the state being edited, and a frame that loads gets them only while After is shown', () => {
  const { staging, page } = setup();
  const frame = {} as HTMLIFrameElement;
  staging.stage('App.tsx:2:1', color('red'));
  page.pseudoState = 'hover';
  staging.stage('App.tsx:2:1', color('blue'));
  const styles = () => page.posted.map(([message, , onlyFrame]) => [message.styles?.color ?? message.type, onlyFrame]);

  page.posted.length = 0;
  staging.replay(frame);
  expect(styles()).toEqual([['red', frame], ['blue', frame]]);
  page.pseudoState = '';
  page.posted.length = 0;
  staging.stage('App.tsx:3:1', color('green'));
  expect(styles()).toEqual([['glide:clear-preview', undefined], ['red', undefined], ['green', undefined]]);

  staging.togglePreview();
  page.posted.length = 0;
  staging.replay(frame);
  staging.reconcile();
  expect(page.posted).toEqual([]);
});

test('switching to Instant mode saves the staged edits, unless some may be refused', () => {
  const { staging, page, reply } = setup();
  const instant = () => run(`${declarations('setWritebackMode')}; let stagingModeActive = true; setWritebackMode('live'); stagingModeActive ? 'staged' : 'instant'`, {
    staging, syncWritebackModeUI() {}, localStorage: { setItem() {} }, showToast: (_kind: string, message: string) => { page.toasts.push(message); },
  });
  expect([instant(), page.sent.length]).toEqual(['instant', 0]);
  staging.stage('Card.tsx:2:1', color('red'));
  page.toasts.length = 0;
  expect([instant(), page.sent.length]).toEqual(['instant', 1]);
  // The reply says how many were saved. Until then none are.
  expect(page.toasts).toEqual([expect.stringContaining('Instant Mode active'), 'Waiting for source persistence']);
  expect(page.toasts.join()).not.toMatch(/applied/i);
  reply();
  staging.stage('App.tsx:2:1', color('red'));
  staging.stage('Card.tsx:2:1', color('red'));
  setFileDigest('App.tsx', 'a2');
  page.toasts.length = 0;
  expect([instant(), page.sent.length, staging.count()]).toEqual(['staged', 1, 2]);
  expect(page.toasts).toEqual(['Some staged changes may be refused. Apply or discard them before switching to Instant.']);
});
