import vm from 'node:vm';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { parse } from '@babel/parser';
import { expect, test } from 'vitest';
import { getEditorHTML } from '../../packages/overlay/src/editor-html.js';
import { createMutationScope } from '../../packages/overlay/src/mutation-scope.js';
import { createSourceMapping } from '../../packages/overlay/src/source-mapping.js';
import { MutationService, contentDigest } from '../../packages/server/src/mutation-service.js';
import { servedArtboards, servedHistory, servedStaging, stagingAlone } from './editor-script.js';

const script = getEditorHTML().match(/<script>\s*([\s\S]*?)<\/script>/)![1];
// Walked once: one test looks up dozens of pieces, and a walk per lookup took it past its time limit in CI.
const nodes: any[] = [];
(function walk(value: any) {
  if (!value || typeof value !== 'object') return;
  if (value.type) nodes.push(value);
  Object.values(value).forEach(walk);
})(parse(script).program);
function extract(predicate: (node: any) => boolean): string {
  const found = nodes.find(predicate);
  if (!found) throw new Error('Missing served code');
  return script.slice(found.start, found.end);
}
const fn = (name: string) => extract(node => node.type === 'FunctionDeclaration' && node.id?.name === name);
// Reads a stamp the page reports, which can be from before a save.
const pageStamps = extract(node => node.type === 'VariableDeclaration' && node.declarations[0].id.name === 'otherSaves')
  + ['savedSource', 'dropReferences', 'endSelection'].map(fn).join(' ');
const branch = (name: string) => extract(node => node.type === 'IfStatement'
  && node.consequent?.type === 'BlockStatement'
  && new RegExp(`data\\.type === ['"]${name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}['"]`).test(script.slice(node.start, node.consequent.start)));

test('hovering another component never requests its tree or replaces the active file', () => {
  const context = vm.createContext({ createSourceMapping });
  vm.runInContext(`
    let isResizing = false, isDragging = false, hoveredElement = null, hoveredRect = null;
    const calls = [], layers = { hover(source) { calls.push('hover ' + source); }, follow(source) { calls.push('follow ' + source); } };
    function drawOverlay() {}
    const data = { type: 'glide:overlay', isHover: true, source: 'src/Header.tsx:1:1', rect: { x: 0, y: 0, width: 1, height: 1 } };
    (function() { ${branch('glide:overlay')} })();
  `, context);
  // Only following a selection can ask for a tree or open a file.
  expect(vm.runInContext('calls', context)).toEqual(['hover src/Header.tsx:1:1']);
});

test('selection bounds remain live while a persisted position update is pending', () => {
  const context = vm.createContext({ createSourceMapping });
  vm.runInContext(`
    const sourceMapping = createSourceMapping(), ownerProofs = new Map();
    let currentFile = 'App.tsx', isResizing = false, isDragging = false, isPendingPositionUpdate = true;
    let selectedElement, selectedRect, selectedComputedStyles, selectedComputedSource = null, selectedSources = [], selectedRects = [], pendingStampRemaps = [];
    const selectionSnapshots = new Map();
    const layers = { highlight() {} };
    let draws = 0;
    function drawOverlay() { draws++; } function populatePropsFromComputed() {} function commitFocusedField() {}
    ${fn('parseSource')} ${fn('normalizePathSlash')} ${fn('isSourceMatch')} ${fn('isSourceSelected')} ${pageStamps} ${fn('acceptSelection')}
    const data = { type: 'glide:overlay', source: 'App.tsx:1:1', rect: { x: 40, y: 25, width: 200, height: 50 } };
    (function() { ${branch('glide:overlay')} })();
  `, context);
  expect(vm.runInContext('selectedRect.y', context)).toBe(25);
  expect(vm.runInContext('draws', context)).toBe(1);
});

test('deselecting one of two selected elements restores the other one\'s tag, styles, text, and owners', () => {
  const context = vm.createContext({ createSourceMapping });
  vm.runInContext(`
    const sourceMapping = createSourceMapping(), ownerProofs = new Map();
    let currentFile = 'App.tsx', isResizing = false, isDragging = false, isPendingPositionUpdate = false;
    let selectedElement, selectedRect, selectedComputedStyles, selectedComputedSource = null, selectedSources = [], selectedRects = [], pendingStampRemaps = [];
    const selectionSnapshots = new Map(), populated = [];
    const marked = [], layers = { highlight() { marked.push(selectedSources.length); } };
    function drawOverlay() {} function resetEditScope() {} function showNoSelection() {} function commitFocusedField() {}
    function populatePropsFromComputed(styles, rect, text) { populated.push({ styles, rect, text }); }
    ${fn('parseSource')} ${fn('normalizePathSlash')} ${fn('isSourceMatch')} ${fn('isSourceSelected')} ${pageStamps} ${fn('acceptSelection')}
    const rectA = { x: 0, y: 0, width: 100, height: 40 };
    const rectB = { x: 0, y: 50, width: 80, height: 20 };
    acceptSelection({ source: 'App.tsx:1:1', rect: rectA, owners: [{ name: 'Hero' }], computedStyles: { tagName: 'h1', color: 'rgb(10, 20, 30)' }, textContent: 'Title' });
    acceptSelection({ source: 'App.tsx:2:1', rect: rectB, isShift: true, owners: [{ name: 'Card' }], computedStyles: { tagName: 'p', color: 'rgb(99, 0, 0)' }, textContent: 'Body' });
    populated.length = 0;
    let data = { type: 'glide:element-deselected', source: 'App.tsx:2:1' };
    (function() { ${branch('glide:element-deselected')} })();
  `, context);
  expect(vm.runInContext('selectedElement', context)).toMatchObject({ source: 'App.tsx:1:1', tagName: 'h1', owners: [{ name: 'Hero' }] });
  expect(vm.runInContext('selectedComputedStyles', context)).toEqual({ tagName: 'h1', color: 'rgb(10, 20, 30)' });
  expect(vm.runInContext('selectedComputedSource', context)).toBe('App.tsx:1:1');
  expect(vm.runInContext('populated', context)).toEqual([
    { styles: { tagName: 'h1', color: 'rgb(10, 20, 30)' }, rect: { x: 0, y: 0, width: 100, height: 40 }, text: 'Title' },
  ]);
  vm.runInContext(`
    data = { type: 'glide:element-deselected', source: 'App.tsx:1:1' };
    (function() { ${branch('glide:element-deselected')} })();
  `, context);
  expect(vm.runInContext('selectedElement', context)).toBeNull();
  expect(vm.runInContext('selectedComputedStyles', context)).toBeNull();
  expect(vm.runInContext('selectedComputedSource', context)).toBeNull();
  // The Layers panel marks its rows each time, once the selection is the new one.
  expect(vm.runInContext('marked', context)).toEqual([1, 2, 1, 0]);
});

test('deselecting after a source remap keeps the remaining element\'s snapshot and drops deleted snapshots', () => {
  const context = vm.createContext({ createSourceMapping });
  vm.runInContext(`
    const sourceMapping = createSourceMapping(), ownerProofs = new Map();
    let currentFile = 'App.tsx', isResizing = false, isDragging = false, isPendingPositionUpdate = false;
    let selectedElement, selectedRect, selectedComputedStyles, selectedComputedSource = null, selectedSources = [], selectedRects = [], pendingStampRemaps = [];
    let glideClipboard = null, elementsChanged = false;
    const staging = { remap() {} };
    const selectionSnapshots = new Map(), fileDigests = new Map(), _styleTimers = new Map(), _pendingEdits = [], posted = [];
    const layers = { highlight() {} };
    const primaryPreview = () => ({ contentWindow: { postMessage(message) { posted.push(message.type); } } });
    function drawOverlay() {} function populatePropsFromComputed() {} function commitFocusedField() {} function resetEditScope() {}
    function showNoSelection() {} function clearOverlay() {} function getFileDigest() {} function setFileDigest() {} function trackStaleStamps() {}
    ${fn('parseSource')} ${fn('normalizePathSlash')} ${fn('isSourceMatch')} ${fn('isSourceSelected')} ${fn('applyTransactionMappings')} ${pageStamps} ${fn('acceptSelection')} ${fn('clearEditorSelection')}
    ${servedHistory()}
    const rect = { x: 0, y: 0, width: 10, height: 10 };
    const owners = [{ name: 'Card', source: 'App.tsx:7:1', props: {}, root: true }];
    acceptSelection({ source: 'App.tsx:1:1', rect, owners, computedStyles: { tagName: 'h1', color: 'red' }, textContent: 'Hello' });
    acceptSelection({ source: 'App.tsx:2:1', rect, isShift: true, computedStyles: { tagName: 'p', color: 'blue' }, textContent: 'World' });
    const selectionRemaps = [
      { oldSourceId: 'App.tsx:1:1', oldHash: '', newHash: 'aa11', newCoordinates: { line: 2, column: 1 } },
      { oldSourceId: 'App.tsx:2:1', oldHash: '', newHash: 'bb22', newCoordinates: { line: 3, column: 1 } },
      { oldSourceId: 'App.tsx:7:1', oldHash: '', newHash: 'cc33', newCoordinates: { line: 8, column: 1 } },
    ];
    applyTransactionMappings({ success: true, selectionRemaps });
    const data = { type: 'glide:element-deselected', source: 'App.tsx:3:1:bb22' };
    (function() { ${branch('glide:element-deselected')} })();
  `, context);
  // "This <Card>" is saved at the owner, so the owner moves with the save too.
  expect(vm.runInContext('selectedElement', context)).toMatchObject({ source: 'App.tsx:2:1:aa11', tagName: 'h1', owners: [{ name: 'Card', source: 'App.tsx:8:1:cc33' }] });
  expect(vm.runInContext('selectedComputedStyles', context)).toEqual({ tagName: 'h1', color: 'red' });
  expect(vm.runInContext('selectedComputedSource', context)).toBe('App.tsx:2:1:aa11');
  expect(vm.runInContext('selectionSnapshots.size', context)).toBe(1);
  // Until the page re-renders the save, it reports the owner on its old line as well.
  vm.runInContext(`pendingStampRemaps = selectionRemaps; acceptSelection({ source: 'App.tsx:1:1', rect, owners, refresh: true, computedStyles: { tagName: 'h1', color: 'red' } });`, context);
  expect(vm.runInContext('selectedElement', context)).toMatchObject({ source: 'App.tsx:2:1:aa11', owners: [{ source: 'App.tsx:8:1:cc33' }] });
  vm.runInContext(`applyTransactionMappings({ success: true, deletedSourceIds: ['App.tsx:2:1'] });`, context);
  expect(vm.runInContext('selectionSnapshots.size', context)).toBe(0);
  expect(vm.runInContext('selectedComputedStyles', context)).toBeNull();
  expect(vm.runInContext('selectedComputedSource', context)).toBeNull();
  // Of two, the card of the first is deleted: the second stays, with its own rectangle.
  vm.runInContext(`pendingStampRemaps = [];
    acceptSelection({ source: 'App.tsx:1:1', rect, owners, computedStyles: { tagName: 'h1' } });
    acceptSelection({ source: 'App.tsx:2:1', rect: { ...rect, y: 20 }, isShift: true, computedStyles: { tagName: 'p' } });
    applyTransactionMappings({ success: true, deletedSourceIds: ['App.tsx:7:1'] });`, context);
  expect(vm.runInContext('[selectedElement.source, selectedSources, selectedRects.map(item => item.y)]', context)).toEqual(['App.tsx:2:1', ['App.tsx:2:1'], [20]]);
  // The <Card> it was picked in is deleted. Its line in the component stays, and the page may reuse its element for the next card.
  vm.runInContext(`pendingStampRemaps = []; posted.length = 0; elementsChanged = false;
    acceptSelection({ source: 'App.tsx:1:1', rect, owners, computedStyles: { tagName: 'h1' } });
    applyTransactionMappings({ success: true, deletedSourceIds: ['App.tsx:7:1'] });`, context);
  expect(vm.runInContext('[selectedElement, selectedSources.length, selectionSnapshots.size, elementsChanged]', context)).toEqual([null, 0, 0, true]);
  expect(vm.runInContext('posted', context)).toEqual(['glide:clear-selection']);
});

test('clearing selection empties selectionSnapshots and computed styles', () => {
  const context = vm.createContext({ createSourceMapping });
  vm.runInContext(`
    const sourceMapping = createSourceMapping(), ownerProofs = new Map();
    let currentFile = 'App.tsx', isPendingPositionUpdate = false;
    let selectedElement, selectedRect, selectedComputedStyles, selectedComputedSource = null, selectedSources = [], selectedRects = [], pendingStampRemaps = [];
    const selectionSnapshots = new Map(), marked = [];
    const layers = { highlight() { marked.push(selectedSources.length); } };
    function populatePropsFromComputed() {} function commitFocusedField() {} function clearOverlay() {} function showNoSelection() {}
    ${fn('parseSource')} ${fn('normalizePathSlash')} ${fn('isSourceMatch')} ${fn('isSourceSelected')} ${pageStamps} ${fn('acceptSelection')} ${fn('clearEditorSelection')}
    const rect = { x: 0, y: 0, width: 10, height: 10 };
    acceptSelection({ source: 'App.tsx:1:1', rect, computedStyles: { tagName: 'h1' }, textContent: 'Title' });
    const data = { type: 'glide:clear-selection' };
    (function() { ${branch('glide:clear-selection')} })();
  `, context);
  expect(vm.runInContext('selectionSnapshots.size', context)).toBe(0);
  expect(vm.runInContext('selectedComputedStyles', context)).toBeNull();
  expect(vm.runInContext('selectedComputedSource', context)).toBeNull();
  expect(vm.runInContext('marked', context)).toEqual([1, 0]);
});

test('selecting a drawn object leaves no Layers row marked, although another artboard can list it too', () => {
  const context = vm.createContext({});
  vm.runInContext(`
    let selectedElement = { source: 'App.tsx:1:1' }, selectedSources = ['App.tsx:1:1'], selectedRect, selectedRects, selectedComputedStyles, selectedComputedSource;
    const selectionSnapshots = new Map(), marked = [], layers = { highlight() { marked.push([...selectedSources]); } };
    const primaryPreview = () => null;
    function commitFocusedField() {} function clearOverlay() {} function showNoSelection() {}
    ${fn('selectWorkspaceObject')}
    selectWorkspaceObject('App.tsx:9:3', null);
  `, context);
  expect(vm.runInContext('[marked, selectedSources]', context)).toEqual([[[]], ['App.tsx:9:3']]);
});

test.each(['Other.tsx', 'App.tsx'])('dragging over %s preserves file boundaries', destination => {
  const context = vm.createContext({ createSourceMapping, destination });
  vm.runInContext(`
    const sourceMapping = createSourceMapping(), sourceFileAliases = new Map();
    let currentFile = 'UnrelatedPanel.tsx', isDragging = true, isPendingPositionUpdate = false;
    let selectedRect, selectedRects = [{}];
    const sent = [], positions = [], window = {};
    const transport = { isOpen: () => true, send(message) { sent.push(message); } };
    const document = { getElementById() { return null; } };
    function clearTimeout() {} function setTimeout() { return 1; }
    function renderSnapGuides() {} function drawOverlay() {}
    function sendPositionChange(...args) { positions.push(args); }
    ${fn('normalizePathSlash')} ${fn('sameSourceFile')} ${fn('parseSource')}
    const _sg = { isEmpty: false, getById() { return { parent: { id: 'App.tsx:1:1' } }; },
      hitTest() { return { id: destination + ':3:1', tag: 'div', isStamped: true, children: [] }; } };
    const data = { type: 'glide:element-drag-end', source: 'App.tsx:2:1', dx: 20, dy: 30,
      rect: { x: 20, y: 30, width: 100, height: 40 } };
    (function() { ${branch('glide:element-drag-end')} })();
  `, context);
  expect(vm.runInContext('sent.length', context)).toBe(0);
  expect(vm.runInContext('positions.length', context)).toBe(1);
  expect(vm.runInContext('positions[0][3]', context)).toBe(true);
});

test('dropping an element outside the page stages its move to the canvas instead of writing it', () => {
  const context = vm.createContext({ crypto: { randomUUID: () => 'w1' } });
  vm.runInContext(`
    let isDragging = true, isPendingPositionUpdate = false;
    const staged = [], written = [], window = {}, artboards = { highlight() {} };
    const staging = { stage(source, change, previewTarget, fromPage) { staged.push({ source, change, fromPage }); } };
    function mutateWorkspace(...args) { written.push(args); }
    function detachToCanvas(...args) { written.push(args); }
    function clearOverlay() {} function renderSnapGuides() {}
    const data = { type: 'glide:element-drag-end', outsideViewport: true, source: 'App.tsx:2:1', rect: { x: 900.4, y: 30.6, width: 100, height: 40 } };
    (function() { ${branch('glide:element-drag-end')} })();
  `, context);
  expect(vm.runInContext('written.length', context)).toBe(0);
  expect(vm.runInContext('staged', context)).toEqual([
    { source: 'App.tsx:2:1', change: { type: 'detach', workspaceId: 'w1', x: 900, y: 31 }, fromPage: true },
  ]);
});

test('a staged drag-out to the canvas persists on Apply, both alone and alongside other staged edits', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'glide-staged-detach-'));
  const file = path.join(root, 'App.tsx');
  const initial = 'export function App() {\n  return <main><button>Save</button></main>;\n}\n';
  fs.writeFileSync(file, initial, 'utf8');

  interface StagedBatchItem {
    file: string;
    expectedDigest: string;
    line: number;
    column: number;
    hash?: string;
    change: Parameters<MutationService['execute']>[1][number]['change'];
  }
  interface StagedBatchMessage {
    batchId: string;
    edits: StagedBatchItem[];
  }

  const runApplyFlow = async (stageExtraTextEdit: boolean, replayFirstConfirmation = false, agentEditMeanwhile = false) => {
    fs.writeFileSync(file, initial, 'utf8');
    const mutations = new MutationService(root);
    const statusBranch = extract(node =>
      node.type === 'IfStatement'
      && /message\.type === ['"]status['"]/.test(script.slice(node.start, node.consequent.start))
      && script.slice(node.start, node.end).includes('continueStagedApply'));
    const dragEndBranch = branch('glide:element-drag-end');
    const queued: Promise<void>[] = [];
    let uuid = 0;
    let firstStatus: Record<string, unknown> | null = null;
    let replayed = false;

    const context = vm.createContext({
      createSourceMapping,
      createMutationScope,
      crypto: { randomUUID: () => `id-${++uuid}` },
      runServerBatch: (msg: StagedBatchMessage) => {
        const task = (async () => {
          const ops = msg.edits.map((item, index) => ({
            operationId: `${msg.batchId}:${index}`,
            filePath: item.file,
            expectedDigest: item.expectedDigest,
            line: item.line,
            column: item.column,
            hash: item.hash,
            change: item.change,
          }));
          const result = await mutations.execute(msg.batchId, ops);
          const statusMsg = { type: 'status', action: 'batch-edit', ...result, count: result.success ? result.operationResults.length : 0 };
          const deliver = vm.runInContext(`(function(message) { ${statusBranch} })`, context) as (m: Record<string, unknown>) => void;
          if (agentEditMeanwhile && !firstStatus) {
            vm.runInContext(`applyTransactionMappings({ success: true, changedFiles: [{ path: 'Other.tsx', oldDigest: 'o1', newDigest: 'o2' }],
              selectionRemaps: [{ oldSourceId: 'Other.tsx:2:3', oldHash: '', newHash: 'ab12', newDigest: 'o2', newCoordinates: { line: 3, column: 3 } }] })`, context);
          }
          if (!firstStatus) {
            firstStatus = statusMsg;
            deliver(statusMsg);
            // Simulate a replayed confirmation for batch 1 arriving after batch 2 has started (double-clicked Apply).
            if (replayFirstConfirmation && !replayed) {
              replayed = true;
              deliver(firstStatus);
            }
          } else {
            deliver(statusMsg);
          }
        })();
        queued.push(task);
      },
    });

    vm.runInContext(`
      const sourceMapping = createSourceMapping();
      const mutationScope = createMutationScope(() => ({}));
      const sourceFileAliases = new Map(), fileDigests = new Map(), selectionSnapshots = new Map();
      const _styleTimers = new Map(), _pendingEdits = [];
      const toasts = [], sentBatches = [];
      const appliedTransactions = new Set();
      let currentFile = 'App.tsx', stagingModeActive = false, pendingStampRemaps = [];
      let isDragging = true, isPendingPositionUpdate = false;
      let selectedElement = null, selectedSources = [], selectedRects = [], selectedComputedStyles = null, selectedComputedSource = null, glideClipboard = null;
      let duplicateTransaction = null, insertTransaction = null, selectOnRender = null, selectOnRenderTimer = null;
      const workspaceCanvas = { refresh() {} };
      const document = { getElementById: () => null };
      const window = {};
      function primaryPreview() { return null; }
      const artboards = { post() {}, breakpoints: () => null, highlight() {} };
      const livePreview = { scheduleReload() {} };
      function clearOptimisticInIframe() {}
      function clearOverlay() {} function showNoSelection() {} function renderSnapGuides() {}
      function showSaveFlash() {} function trackStaleStamps() {}
      function showToast(kind, text) { toasts.push({ kind, text }); }
      const transport = {
        isOpen: () => true, accept() {}, pending: () => 0,
        send(msg) {
          if (msg.type === 'batch-edit') {
            sentBatches.push(msg);
            runServerBatch(msg);
          }
        },
      };
      ${fn('normalizePathSlash')} ${fn('registerSourceAlias')} ${fn('sameSourceFile')} ${fn('isSourceMatch')} ${fn('setFileDigest')} ${fn('getFileDigest')} ${fn('parseSource')}
      const heldPageMessages = [], classCheck = { saved() {} };
      ${fn('acceptOwnSave')} ${fn('applyTransactionMappings')} ${fn('refreshSelectionPanels')} ${servedStaging()} ${servedHistory()}
      setFileDigest('App.tsx', ${JSON.stringify(contentDigest(initial))});
    `, context);

    if (stageExtraTextEdit) {
      vm.runInContext(`staging.stage('App.tsx:2:16', { type: 'text', value: 'Renamed' }, 'App.tsx:2:16', true);`, context);
    }
    vm.runInContext(`
      const data = { type: 'glide:element-drag-end', outsideViewport: true, source: 'App.tsx:2:16', rect: { x: 900.4, y: 30.6, width: 100, height: 40 } };
      (function() { ${dragEndBranch} })();
    `, context);

    // Before clicking Apply, nothing has been written to disk.
    expect(fs.readFileSync(file, 'utf8')).toBe(initial);
    expect(vm.runInContext('staging.count()', context)).toBe(stageExtraTextEdit ? 2 : 1);

    // Click Apply (passing a click-like event object to verify event arg is not confused with continuation).
    vm.runInContext(`staging.apply({ type: 'click' });`, context);
    while (queued.length) {
      const next = queued.shift()!;
      await next;
    }

    return {
      code: fs.readFileSync(file, 'utf8'),
      remainingStaged: vm.runInContext('staging.count()', context),
      batchCount: vm.runInContext('sentBatches.length', context),
      errors: vm.runInContext('toasts.filter(t => t.kind === "error")', context),
    };
  };

  try {
    const alone = await runApplyFlow(false);
    expect(alone.errors).toEqual([]);
    expect(alone.batchCount).toBe(1);
    expect(alone.remainingStaged).toBe(0);
    expect(alone.code).toMatch(/\{false && <button[\s\S]*data-gl-workspace-id="id-1"[\s\S]*data-gl-workspace-x="900"[\s\S]*data-gl-workspace-y="31"[^>]*>Save<\/button>\}/);

    const mixed = await runApplyFlow(true);
    expect(mixed.errors).toEqual([]);
    expect(mixed.batchCount).toBe(2);
    expect(mixed.remainingStaged).toBe(0);
    expect(mixed.code).toMatch(/\{false && <button[\s\S]*data-gl-workspace-id="id-1"[\s\S]*data-gl-workspace-x="900"[\s\S]*data-gl-workspace-y="31"[^>]*>Renamed<\/button>\}/);

    const replayed = await runApplyFlow(true, true);
    expect(replayed.errors).toEqual([]);
    expect(replayed.batchCount).toBe(2);
    expect(replayed.remainingStaged).toBe(0);
    // An agent saves another file while the first batch is on its way: what was applied still leaves the staging list.
    const { errors, batchCount, remainingStaged, code } = await runApplyFlow(true, false, true);
    expect({ errors, batchCount, remainingStaged, code }).toEqual({ errors: [], batchCount: 2, remainingStaged: 0, code: mixed.code });
    expect(replayed.code).toMatch(/\{false && <button[\s\S]*data-gl-workspace-id="id-1"[\s\S]*data-gl-workspace-x="900"[\s\S]*data-gl-workspace-y="31"[^>]*>Renamed<\/button>\}/);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('workspace mutations carry the file digest the server checks', () => {
  const context = vm.createContext({ createSourceMapping });
  vm.runInContext(`
    const sourceMapping = createSourceMapping(), sourceFileAliases = new Map(), fileDigests = new Map();
    let currentFile = 'src/App.tsx';
    const sent = [], toasts = [];
    const transport = { isOpen: () => true, send(message) { sent.push(message); } };
    function showToast(kind, message) { toasts.push(message); }
    ${fn('normalizePathSlash')} ${fn('sameSourceFile')} ${fn('getFileDigest')} ${fn('parseSource')} ${fn('mutateWorkspace')}
    mutateWorkspace('src/App.tsx:4:7', { type: 'detach', workspaceId: 'one', x: 0, y: 0 });
    fileDigests.set('src/App.tsx', 'abc123');
    mutateWorkspace('src/App.tsx:4:7', { type: 'workspace-position', x: 10, y: 20 });
    // The list of drawn objects is from before the newest save. The container that one is dropped on is named as it is now.
    mutateWorkspace('src/App.tsx:4:7', { type: 'attach' }, 'older');
    mutateWorkspace('src/App.tsx:4:7', { type: 'attach', parentId: 'src/App.tsx:9:3', x: 0, y: 0 }, 'older');
    mutateWorkspace('src/App.tsx:4:7', { type: 'attach', parentId: 'src/App.tsx:9:3', x: 0, y: 0 }, 'abc123');
  `, context);
  expect(vm.runInContext('toasts.length', context)).toBe(2);
  expect(vm.runInContext('sent', context)).toMatchObject([
    { type: 'edit', file: 'src/App.tsx', line: 4, column: 7, expectedDigest: 'abc123', change: { type: 'workspace-position' } },
    { expectedDigest: 'older', change: { type: 'attach' } },
    { expectedDigest: 'abc123', change: { type: 'attach', parentId: 'src/App.tsx:9:3' } },
  ]);
});

test('hand tool uses iframe blocker and Space+drag pans even in select tool', () => {
  expect(script).toMatch(/hand:\s*\{[^}]*needsBlocker:\s*true/);
  expect(script).toMatch(/currentTool === ['"]hand['"]\s*\|\|\s*spaceHeld/);
});

test('drawSelectionBox has no duplicate window resize listeners and resize emits only the dragged axis with smooth min-size clamp', () => {
  const drawBox = fn('drawSelectionBox');
  expect(drawBox).not.toContain('onHandleMove');
  expect(drawBox).not.toContain('onHandleUp');

  // Verify pointermove + pointerup resize math directly from the served editor script
  const moveBranch = extract(node => node.type === 'IfStatement' && script.slice(node.start, node.consequent.start).includes('isResizing && startRect && selectedElement'));
  const upBranch = extract(node => node.type === 'IfStatement' && script.slice(node.start, node.consequent.start).includes('isResizing') && script.slice(node.start, node.end).includes('sendPositionChange'));
  const context = vm.createContext({});
  vm.runInContext(`
    const optimistic = [], committed = [], shown = [], properties = { showBox(box) { shown.push(box); } };
    const blocker = { style: { display: 'block' }, hasPointerCapture: () => false, releasePointerCapture() {} };
    const document = {
      getElementById: (id) => (id === 'iframe-blocker' ? blocker : null),
      createElementNS: () => ({ setAttribute() {}, appendChild() {} }),
    };
    const window = {};
    function clearTimeout() {} function setTimeout() { return 1; }
    function drawOverlay() {}
    function primaryPreview() { return document.getElementById('app-iframe'); }
    function applyOptimisticStyle(src, styles) { optimistic.push({ src, styles }); }
    function sendPositionChange(src, styles) { committed.push({ src, styles }); }
    let zoomLevel = 1, isResizing = true, isPendingPositionUpdate = false;
    let selectedElement = { source: 'App.tsx:2:1' };
    let selectedRect = { x: 100, y: 50, width: 120, height: 21 };
    let selectedRects = [selectedRect];
    let startRect = { x: 100, y: 50, width: 120, height: 21 };
    let startPointerX = 220, startPointerY = 60, resizeInitialLeft = 0, resizeInitialTop = 0;
    let resizeFinalW = 120, resizeFinalH = 21, resizeDir = 'mr';
    let resizePointerId = null;
    // 1. Horizontal-only drag on mr handle (+50px) must emit ONLY width, never height
    let e = { clientX: 270, clientY: 65, pointerId: 1 };
    (function() { ${moveBranch} })();
    (function() { ${upBranch} })();
    // 2. Left handle dragged past min width (dx = +150 on width 120 -> width clamped to 10, left shifted +110)
    isResizing = true; startRect = { x: 100, y: 50, width: 120, height: 21 };
    startPointerX = 100; startPointerY = 60; resizeInitialLeft = 0; resizeInitialTop = 0;
    resizeFinalW = 120; resizeFinalH = 21; resizeDir = 'ml';
    e = { clientX: 250, clientY: 60, pointerId: 2 };
    (function() { ${moveBranch} })();
    (function() { ${upBranch} })();
  `, context);
  const committed = vm.runInContext('committed', context);
  expect(committed[0].styles).toEqual({ width: '170px' });
  expect(committed[1].styles).toEqual({ width: '10px', left: '110px' });
  expect(vm.runInContext('shown', context)).toEqual([{ x: 100, y: 50, width: 170 }, { x: 210, y: 50, width: 10 }]);
});

test('active drag/resize ignores glide:overlay and Escape clears selection cleanly', () => {
  const context = vm.createContext({ createSourceMapping });
  vm.runInContext(`
    const sourceMapping = createSourceMapping();
    let currentFile = 'App.tsx', isResizing = true, isDragging = false;
    let selectedElement = null, selectedRect = null, selectedComputedStyles = null, selectedComputedSource = null;
    let selectedSources = [], selectedRects = [], pendingStampRemaps = [];
    const selectionSnapshots = new Map();
    const layers = { highlight() {} };
    let draws = 0;
    function drawOverlay() { draws++; } function populatePropsFromComputed() {} function commitFocusedField() {}
    ${fn('parseSource')} ${fn('normalizePathSlash')} ${fn('isSourceMatch')} ${fn('isSourceSelected')} ${pageStamps} ${fn('acceptSelection')}
    const data = { type: 'glide:overlay', source: 'App.tsx:1:1', rect: { x: 40, y: 25, width: 200, height: 50 } };
    (function() { ${branch('glide:overlay')} })();
  `, context);
  expect(vm.runInContext('selectedElement', context)).toBeNull();
  expect(vm.runInContext('draws', context)).toBe(0);

  // Escape handler must post glide:clear-selection to iframe and clear layer highlights
  const escapeBranch = extract(node => node.type === 'IfStatement'
    && /key === ['"]Escape['"]/.test(script.slice(node.start, node.consequent.start))
    && script.slice(node.start, node.end).includes('glide:clear-selection'));
  expect(escapeBranch).toContain('glide:clear-selection');
  expect(escapeBranch).toContain('workspaceCanvas.clearSelection');
});

test('inline text edit preserves selectedElement owners/tagName and remaps stale coordinates', () => {
  const inlineBranch = branch('glide:inline-text-edit');
  const context = vm.createContext({ createSourceMapping });
  vm.runInContext(`
    const sourceMapping = createSourceMapping();
    let currentFile = 'App.tsx';
    let pendingStampRemaps = [{ oldSourceId: 'App.tsx:2:1', oldHash: '', newHash: 'abcd', newCoordinates: { line: 4, column: 3 } }];
    let selectedElement = { source: 'App.tsx:4:3:abcd', owners: [{ name: 'Card' }], tagName: 'p' };
    const sent = [];
    ${fn('parseSource')} ${pageStamps}
    function sendEdit(change, fromPage) { sent.push({ selected: selectedElement, change, fromPage }); }
    const data = { type: 'glide:inline-text-edit', source: 'App.tsx:2:1', value: 'Updated' };
    (function() { ${inlineBranch} })();
  `, context);
  const sent = vm.runInContext('sent', context);
  expect(sent).toEqual([{
    selected: { source: 'App.tsx:4:3:abcd', owners: [{ name: 'Card' }], tagName: 'p' },
    change: { type: 'text', value: 'Updated' },
    fromPage: true,
  }]);
  // A click on another element left the text edit open until now: the text goes to its own element, the next edit to that one.
  vm.runInContext(`selectedElement = { source: 'App.tsx:9:3', tagName: 'footer' }; (function() { ${inlineBranch} })();`, context);
  expect(vm.runInContext('[sent[1].selected.source, selectedElement.source]', context)).toEqual(['App.tsx:4:3:abcd', 'App.tsx:9:3']);
});

test('notes saved on the page origin move to the editor once, keeping only well-formed ones', async () => {
  const run = (own: string | null, page: string | null) => {
    const context = vm.createContext({ own, page });
    vm.runInContext(`
      const store = own === null ? {} : { glide_canvas_comments: own };
      const localStorage = { getItem: k => k in store ? store[k] : null, setItem: (k, v) => { store[k] = v; } };
      let canvasComments = own === null ? [] : JSON.parse(own), asked = 0;
      function frameAsk(query) { asked++; return Promise.resolve(query === 'notes' ? page : null); }
      function renderComments() {}
      ${fn('saveComments')}
      let pageNotesAsked = false;
      ${fn('importPageNotes')}
      importPageNotes(); importPageNotes();
    `, context);
    return new Promise(resolve => setTimeout(() => resolve(vm.runInContext('({ asked, saved: store.glide_canvas_comments ?? null })', context))));
  };
  const old = JSON.stringify([{ id: 'c_1', x: 10, y: 20, text: 'Fix header', author: 'Ana' }, { id: 'c_2', x: 'NaN', y: 0, text: 'bad' }, null]);
  expect(await run(null, old)).toEqual({ asked: 1, saved: JSON.stringify([{ id: 'c_1', x: 10, y: 20, text: 'Fix header', author: 'Ana' }]) });
  expect(await run(null, '{"not":"a list"}')).toEqual({ asked: 1, saved: null });
  expect(await run('[]', old)).toEqual({ asked: 0, saved: '[]' });
});

test('edits the page reports wait for Apply even in Instant mode; edits made in the editor still save at once', () => {
  const context = vm.createContext({});
  vm.runInContext(`
    let stagingModeActive = false, selectedElement = { source: 'App.tsx:2:1' }, selectedComputedStyles = null, _editTimer = null, _pendingEdits = [];
    let currentFile = 'App.tsx';
    const staged = [], sent = [], artboards = { post() {} };
    const transport = { isOpen: () => true, send(message) { sent.push(message); } };
    const mutationScope = { capture: change => change };
    const document = { getElementById: () => null };
    function primaryPreview() { return document.getElementById('app-iframe'); }
    function scopedEdit(source, change) { return { source, change }; }
    const staging = { stage(source, change, previewTarget, fromPage) { staged.push({ source, type: change.type, fromPage }); } };
    function parseSource(source) { return { file: 'App.tsx', line: 2, column: 1 }; }
    function applyOptimisticStyle() {}
    function clearTimeout() {} function setTimeout(fn) { fn(); }
    ${fn('sendEdit')} ${fn('flushPendingEdits')} ${fn('sendPositionChange')}
    sendEdit({ type: 'text', value: 'From page' }, true);
    sendPositionChange('App.tsx:2:1', { left: '4px', top: '8px' }, 'static', true);
    sendEdit({ type: 'text', value: 'From editor' });
    sendPositionChange('App.tsx:2:1', { width: '40px' });
  `, context);
  expect(vm.runInContext('staged', context)).toEqual([
    { source: 'App.tsx:2:1', type: 'text', fromPage: true },
    { source: 'App.tsx:2:1', type: 'layout', fromPage: true },
  ]);
  expect(vm.runInContext('sent.map(m => m.change.type)', context)).toEqual(['text', 'layout']);
});

test('preview glide:shortcut messages cannot trigger undo or redo writes, while Escape still works', () => {
  const shortcutBranch = branch('glide:shortcut');
  const context = vm.createContext({});
  vm.runInContext(`
    const sent = [], dispatched = [];
    const transport = { isOpen: () => true, send(message) { sent.push(message); } };
    function showToast() {}
    class KeyboardEvent { constructor(type, init) { this.type = type; this.key = init?.key; } }
    const document = { body: { dispatchEvent(ev) { dispatched.push(ev.key); } } };
    for (const action of ['undo', 'redo', 'escape']) {
      const data = { type: 'glide:shortcut', action };
      (function() { ${shortcutBranch} })();
    }
  `, context);
  expect(vm.runInContext('sent', context)).toEqual([]);
  expect(vm.runInContext('dispatched', context)).toEqual(['Escape']);
});

test('formatCssLength preserves CSS units and unitless line-height without producing 150%px', () => {
  const context = vm.createContext({});
  vm.runInContext(`${fn('formatCssLength')}`, context);
  const fmt = (raw: string, unitless = false) => vm.runInContext('formatCssLength', context)(raw, unitless);
  expect(fmt('150%', true)).toBe('150%');
  expect(fmt('1.5', true)).toBe('1.5');
  expect(fmt('24px', true)).toBe('24px');
  expect(fmt('normal', true)).toBe('normal');
  expect(fmt('16', false)).toBe('16px');
  expect(fmt('-4.5', false)).toBe('-4.5px');
  expect(fmt('1.5rem', false)).toBe('1.5rem');
  expect(fmt('auto', false)).toBe('auto');
  expect(fmt('', false)).toBe('');
});

test('the color popup stays inside the window', () => {
  const context = vm.createContext({});
  vm.runInContext(`
    let _cpTarget = null;
    const popup = { style: { display: 'none', left: '0px', top: '0px' }, offsetHeight: 210, addEventListener() {} };
    const hexInp = { value: '', select() {}, focus() {}, addEventListener() {} };
    const prev = { style: {} };
    const swatch = { style: { background: '#ff0000' } };
    const document = {
      getElementById: (id) => ({ 'glide-color-popup': popup, 'color-popup-hex': hexInp, 'color-popup-preview': prev, 'color-swatch-border': swatch }[id] || null),
      addEventListener() {},
    };
    const window = { innerWidth: 1200, innerHeight: 600 };
    function setTimeout() { return 1; }
    ${fn('createColorPopup')}
    const { openColorPopup } = createColorPopup({});
    openColorPopup({ getBoundingClientRect: () => ({ left: 1050, top: 560, bottom: 580, width: 20, height: 20 }) },
      { swatchId: 'color-swatch-border', styleProp: 'borderColor', hexInputId: 'prop-border-color' });
  `, context);
  const top = parseFloat(vm.runInContext('popup.style.top', context));
  const left = parseFloat(vm.runInContext('popup.style.left', context));
  expect(top).toBeGreaterThanOrEqual(4);
  expect(top + 210).toBeLessThanOrEqual(600);
  expect(left + 220).toBeLessThanOrEqual(1200);
});

test('a save moves staged edits to their new coordinates and version, and drops those of deleted elements', () => {
  const context = vm.createContext({ createSourceMapping });
  vm.runInContext(`
    const sourceMapping = createSourceMapping();
    const sourceFileAliases = new Map(), selectionSnapshots = new Map(), fileDigests = new Map();
    const _styleTimers = new Map(), _pendingEdits = [];
    let currentFile = 'App.tsx', selectedElement = null, selectedRects = [], selectedComputedStyles = null;
    let selectedComputedSource = null, selectedSources = [], glideClipboard = null, pendingStampRemaps = [];
    function clearOverlay() {} function showNoSelection() {} function trackStaleStamps() {}
    ${fn('normalizePathSlash')} ${fn('sameSourceFile')} ${fn('setFileDigest')} ${fn('getFileDigest')} ${fn('parseSource')} ${fn('applyTransactionMappings')}
    ${stagingAlone()}
    ${servedHistory()}
    const width = { type: 'class', property: 'width', value: '9px' }, height = { type: 'class', property: 'height', value: '9px' };
    setFileDigest('App.tsx', 'd1');
    staging.stage('App.tsx:2:1', width);
    staging.stage('App.tsx:5:1', height);
    applyTransactionMappings({
      success: true,
      changedFiles: [{ path: 'App.tsx', oldDigest: 'd1', newDigest: 'd2' }],
      selectionRemaps: [{ oldSourceId: 'App.tsx:2:1', oldHash: '', newHash: 'aa11', newCoordinates: { line: 3, column: 1 } }],
      deletedSourceIds: ['App.tsx:5:1'],
    });
  `, context);
  expect(vm.runInContext('[staging.count(), saves(), shown()]', context)).toEqual([1, [[3, 'aa11', 'd2']], [['App.tsx:3:1:aa11', 'width']]]);

  // Two were made before an outside save (d0). Their lines mean nothing in d2, so this save must not move them,
  // give them its version, or drop one because another element was deleted from its line.
  vm.runInContext(`
    staging.discard();
    setFileDigest('App.tsx', 'd0');
    staging.stage('App.tsx:2:1', width);
    staging.stage('App.tsx:7:1', width);
    setFileDigest('App.tsx', 'd2');
    staging.stage('App.tsx:2:1', height);
    applyTransactionMappings({
      success: true,
      changedFiles: [{ path: 'App.tsx', oldDigest: 'd2', newDigest: 'd3' }],
      selectionRemaps: [{ oldSourceId: 'App.tsx:2:1', oldHash: '', newHash: 'bb22', newDigest: 'd3', newCoordinates: { line: 4, column: 1 } }],
      deletedSourceIds: ['App.tsx:7:1'],
    });
  `, context);
  expect(vm.runInContext('[staging.count(), saves(), shown()]', context)).toEqual([3, [[4, 'bb22', 'd3']], [['App.tsx:4:1:bb22', 'height']]]);
  // Back on d0, those two are where they were made.
  expect(vm.runInContext(`setFileDigest('App.tsx', 'd0'); shown()`, context)).toEqual([['App.tsx:2:1', 'width'], ['App.tsx:7:1', 'width']]);

  // A file the edit also writes to: one made before an outside save there keeps that version, for the server to compare.
  vm.runInContext(`
    staging.discard();
    setFileDigest('variants.ts', 'v1');
    staging.stage('App.tsx:2:1', width, null, false, ['variants.ts']);
    setFileDigest('variants.ts', 'v2');
    staging.stage('App.tsx:2:1', height, null, false, ['variants.ts']);
    applyTransactionMappings({ success: true, changedFiles: [{ path: 'variants.ts', oldDigest: 'v2', newDigest: 'v3' }] });
    applied.length = 0; staging.apply();
    staging.settle({ type: 'status', action: 'batch-edit', transactionId: applied[0].batchId, success: true });
    staging.applyRest();
  `, context);
  expect(vm.runInContext(`applied.map(batch => batch.edits.map(edit => edit.sideEffectDigests['variants.ts']))`, context)).toEqual([['v3'], ['v1']]);
});

test('a new version of a file without a tree is taken from a reply, after the live edits that hold the old one', () => {
  const setDigest = extract(node => node.type === 'ObjectProperty' && node.key.name === 'setDigest');
  const fileDigest = extract(node => node.type === 'IfStatement' && /message\.type === ['"]file-digest['"]/.test(script.slice(node.start, node.consequent.start)));
  const context = vm.createContext({});
  const run = (code: string) => vm.runInContext(code, context);
  run(`
    const sourceFileAliases = new Map(), fileDigests = new Map([['App.tsx', 'a1']]), _styleTimers = new Map(), sent = [];
    let _editTimer = null;
    ${['normalizePathSlash', 'registerSourceAlias', 'sameSourceFile', 'setFileDigest', 'getFileDigest', 'syncFileMetadata', 'flushLiveEdits', 'leaveVersion', 'enterVersion', 'setTreelessDigest'].map(fn).join(' ')}
    const scopeReply = { ${setDigest} };
    const outsideTs = message => { ${fileDigest} };`);
  // The version of a file with a tree moves with the tree, which also settles what holds the old lines.
  run(`scopeReply.setDigest('App.tsx', 'a2'); scopeReply.setDigest('New.tsx', 'n1'); scopeReply.setDigest('variants.ts', 'v1'); scopeReply.setDigest('variants.ts', 'v2')`);
  expect(run(`[getFileDigest('App.tsx'), getFileDigest('New.tsx'), getFileDigest('variants.ts')]`)).toEqual(['a1', 'n1', 'v2']);
  // A live edit of a variant there, still waiting to be sent, leaves first on both ways a new version comes in.
  run(`_styleTimers.set('k', { timer: null, flush() { sent.push(getFileDigest('variants.ts')); } });
    scopeReply.setDigest('variants.ts', 'v2'); scopeReply.setDigest('variants.ts', 'v3'); outsideTs({ type: 'file-digest', file: 'variants.ts', digest: 'v4' })`);
  expect(run(`[sent, getFileDigest('variants.ts')]`)).toEqual([['v2', 'v3'], 'v4']);
});

test('when it connects, the editor asks for every file it knows or has a note in, the open one last, and again for an answer the page waits on', () => {
  const authenticated = extract(node => node.type === 'IfStatement' && /message\.type === ['"]authenticated['"]/.test(script.slice(node.start, node.consequent.start))
    && script.slice(node.start, node.end).includes('list-routes'));
  const context = vm.createContext({});
  vm.runInContext(`
    const sourceFileAliases = new Map([['App.tsx', 'C:/repo/App.tsx']]), sent = [];
    const fileDigests = new Map(['C:/repo/App.tsx', 'App.tsx', 'Card.tsx', 'variants.ts', 'index.css'].map(file => [file, 'v1']));
    const transport = { send(message) { sent.push(message); } }, artboards = { setBreakpoints() {} };
    let currentFile = 'App.tsx', heldPageMessages = [{}], syncId = 4;
    const parseSource = source => (source ? { file: source.split(':')[0] } : null);
    const canvasComments = ['App.tsx:1:1', 'Card.tsx:1:1', 'Nav.tsx:1:1', 'Nav.tsx:2:1', undefined].map(source => ({ source }));
    ${['normalizePathSlash', 'sameSourceFile', 'getFileDigest', 'knownFiles', 'pinFile'].map(fn).join(' ')}
    (message => { ${authenticated} })({ type: 'authenticated' });`, context);
  expect(vm.runInContext('sent', context)).toEqual([
    { type: 'get-tree', file: 'Card.tsx', background: true }, { type: 'get-tree', file: 'Nav.tsx', background: true }, { type: 'get-tree', file: 'App.tsx' }, { type: 'sync', requestId: 4 }, { type: 'list-routes' },
    { type: 'GET_HISTORY' },
  ]);
});

test('a page that lost the selected element in a save is told where it is now, with the rest of the selection', () => {
  const context = vm.createContext({});
  vm.runInContext(`
    const posted = [], primaryPreview = () => ({ contentWindow: { postMessage(message) { posted.push(message); } } });
    let selectedElement = { source: 'App.tsx:9:3' }, selectedSources = ['App.tsx:8:3', 'App.tsx:9:3'];
    const selectionSnapshots = new Map([['App.tsx:8:3', { owners: [{ source: 'App.tsx:20:5' }, { source: 'Page.tsx:4:7' }] }]]);
    function clearEditorSelection() { selectedElement = null; selectedSources = []; }
    ${fn('nameSelection')}
    const receive = data => { ${branch('glide:clear-selection')} };
    receive({ type: 'glide:clear-selection', lost: true });
  `, context);
  expect(vm.runInContext('posted', context)).toEqual([
    { type: 'glide:select-element-by-id', id: 'App.tsx:9:3', refresh: true, lost: true, others: ['App.tsx:8:3', 'App.tsx:9:3'],
      owners: { 'App.tsx:8:3': ['App.tsx:20:5', 'Page.tsx:4:7'], 'App.tsx:9:3': [] } },
  ]);
  expect(vm.runInContext('selectedSources.length', context)).toBe(2);
  // Not there either, or the user cleared it on the page.
  vm.runInContext(`receive({ type: 'glide:clear-selection' }); receive({ type: 'glide:clear-selection', lost: true })`, context);
  expect(vm.runInContext('[selectedElement, posted.length]', context)).toEqual([null, 1]);
});

test('staged Before/After previews style, layout, text, and call-site scope targets on the live DOM element', () => {
  const context = vm.createContext({ createSourceMapping, URL });
  vm.runInContext(`
    const sourceMapping = createSourceMapping();
    const sourceFileAliases = new Map(), fileDigests = new Map();
    const posted = [];
    let currentFile = 'App.tsx';
    const transport = { isOpen: () => false, send() {} };
    const iframe = { src: 'http://localhost:5173/', getAttribute: () => null, contentWindow: { postMessage(msg) { posted.push(msg); } } };
    const window = { location: { href: 'http://localhost:5173/__glide/' } };
    const document = { getElementById: (id) => (id === 'app-iframe' ? iframe : null) };
    const mutationScope = {
      capture: (c) => c,
      entries: (c) => [{ key: c.type + ':' + (c.property || 'val'), change: c }],
    };
    function showToast() {}
    ${fn('normalizePathSlash')} ${fn('sameSourceFile')} ${fn('setFileDigest')} ${fn('getFileDigest')} ${fn('parseSource')}
    ${servedArtboards()} ${servedStaging()}
    setFileDigest('Parent.tsx', 'dig-p');
    setFileDigest('App.tsx', 'dig-a');
    staging.stage('Parent.tsx:10:5', { type: 'style', value: { color: 'red' } }, 'Button.tsx:4:3');
    staging.stage('App.tsx:2:1', { type: 'text', value: 'Updated' }, 'App.tsx:2:1');
    const initialPosted = posted.slice();
    posted.length = 0;
    staging.togglePreview(); // -> before
    const beforePosted = posted.slice();
    posted.length = 0;
    staging.togglePreview(); // -> after
    const afterPosted = posted.slice();
  `, context);
  expect(vm.runInContext('initialPosted', context)).toEqual([
    { type: 'glide:preview-style', sourceId: 'Button.tsx:4:3', styles: { color: 'red' } },
    { type: 'glide:preview-text', source: 'App.tsx:2:1', value: 'Updated' },
  ]);
  expect(vm.runInContext('beforePosted', context)).toEqual([{ type: 'glide:clear-preview', sourceId: undefined }]);
  expect(vm.runInContext('afterPosted', context)).toEqual([
    { type: 'glide:preview-style', sourceId: 'Button.tsx:4:3', styles: { color: 'red' } },
    { type: 'glide:preview-text', source: 'App.tsx:2:1', value: 'Updated' },
  ]);
});

test('Windows drive-letter case normalization, selectedRect x/y coordinates, iframe.onload reset, and component row clear', () => {
  const context = vm.createContext({});
  vm.runInContext(`
    const sourceFileAliases = new Map(), fileDigests = new Map();
    ${fn('normalizePathSlash')} ${fn('sameSourceFile')} ${fn('setFileDigest')} ${fn('getFileDigest')}
    setFileDigest('C:\\\\project\\\\src\\\\App.tsx', 'win-digest');
    const fetchedLower = getFileDigest('c:/project/src/App.tsx');
    const fetchedUpper = getFileDigest('C:/project/src/App.tsx');
  `, context);
  expect(vm.runInContext('fetchedLower', context)).toBe('win-digest');
  expect(vm.runInContext('fetchedUpper', context)).toBe('win-digest');

  // triggerFlyingReaction and #menu-comment must read selectedRect.x/y (not undefined .left/.top)
  const reactionCtx = vm.createContext({});
  vm.runInContext(`
    const spawned = [];
    const document = {
      body: { appendChild(el) { spawned.push(el); } },
      createElement() { return { className: '', textContent: '', style: { setProperty() {} }, addEventListener() {} }; },
    };
    const window = { innerWidth: 1000, innerHeight: 800 };
    const selectedRect = { x: 120, y: 240, width: 80, height: 40 };
    function setTimeout(fn) { fn(); }
    ${fn('triggerFlyingReaction')}
    triggerFlyingReaction('🔥');
  `, reactionCtx);
  const spawned = vm.runInContext('spawned', reactionCtx);
  expect(spawned.length).toBe(4);
  expect(spawned[0].style.left).not.toContain('NaN');
  expect(spawned[0].style.top).not.toContain('NaN');
  expect(script).not.toContain('selectedRect.left + selectedRect.width / 2');

  // A same-URL HMR reload preserves the active inspector.
  expect(fn('_doLoadApp')).toContain('resetNavigationState()');
  expect(branch('glide:ready')).toContain('resetNavigationState()');
});

test('another page starts without a selection or a tree, and a component picked in Layers replaces the selection', () => {
  const context = vm.createContext({});
  vm.runInContext(`
    let selectedElement, selectedSources, selectedRect, selectedRects, selectedComputedStyles, selectedComputedSource, hoveredElement, hoveredRect, isPendingPositionUpdate;
    const selectionSnapshots = new Map(), calls = [];
    const layers = { clear() { calls.push('forget the tree'); }, highlight() { calls.push('mark ' + selectedSources.length); } };
    const primaryPreview = () => ({ contentWindow: { postMessage(message) { calls.push(message.type); } } });
    function resetEditScope() { calls.push('reset the scope'); } function clearOverlay() { calls.push('clear the overlay'); }
    function showNoSelection() { calls.push('empty the inspector'); } function showPropsPanel(name) { calls.push('inspect ' + name); }
    ${fn('resetNavigationState')} ${fn('selectComponent')}
    const select = () => {
      selectedElement = { source: 'App.tsx:1:1' }; selectedSources = ['App.tsx:1:1', 'App.tsx:2:1']; selectedRect = {}; selectedRects = [{}, {}];
      selectedComputedStyles = {}; selectedComputedSource = 'App.tsx:1:1'; selectionSnapshots.set('App.tsx:1:1', {}); calls.length = 0;
    };
    const state = () => [selectedElement, selectedSources, selectedRect, selectedRects, selectedComputedStyles, selectedComputedSource, selectionSnapshots.size];
  `, context);
  vm.runInContext('select(); resetNavigationState()', context);
  expect(vm.runInContext('state()', context)).toEqual([null, [], null, [], null, null, 0]);
  expect(vm.runInContext('calls', context)).toEqual(['forget the tree', 'reset the scope', 'clear the overlay', 'empty the inspector', 'mark 0']);
  vm.runInContext(`select(); selectComponent('App.tsx:9:3', 'Card')`, context);
  expect(vm.runInContext('state()', context)).toEqual([{ source: 'App.tsx:9:3' }, ['App.tsx:9:3'], null, [], null, null, 0]);
  expect(vm.runInContext('calls', context)).toEqual(['reset the scope', 'clear the overlay', 'glide:clear-selection', 'inspect Card']);
});

test('a click on the page commits the focused field to its own element, and a refresh leaves it focused', () => {
  const context = vm.createContext({ createSourceMapping });
  vm.runInContext(`
    const sourceMapping = createSourceMapping(), ownerProofs = new Map();
    let currentFile = 'App.tsx', isPendingPositionUpdate = false;
    let selectedElement, selectedRect, selectedComputedStyles, selectedComputedSource = null, selectedSources = [], selectedRects = [], pendingStampRemaps = [];
    const selectionSnapshots = new Map(), blurs = [];
    const field = { closest: s => (s === '.sidebar-right' ? {} : null), blur() { blurs.push(selectedElement.source); document.activeElement = null; } };
    const document = { activeElement: field }, layers = { highlight() {} };
    function populatePropsFromComputed() {}
    ${fn('commitFocusedField')} ${fn('parseSource')} ${fn('normalizePathSlash')} ${fn('isSourceMatch')} ${fn('isSourceSelected')} ${pageStamps} ${fn('acceptSelection')}
    const rect = { x: 0, y: 0, width: 10, height: 10 };
    selectedElement = { source: 'App.tsx:1:1' }; selectedSources = ['App.tsx:1:1']; selectedRects = [rect];
    acceptSelection({ source: 'App.tsx:1:1', rect, refresh: true, computedStyles: {} });
    var blursAfterRefresh = blurs.length;
    acceptSelection({ source: 'App.tsx:2:1', rect, computedStyles: {} });
  `, context);
  expect(vm.runInContext('blursAfterRefresh', context)).toBe(0);
  // Blurred while the old element was still selected, so its pending value commits there.
  expect(vm.runInContext('blurs', context)).toEqual(['App.tsx:1:1']);
  expect(vm.runInContext('selectedElement.source', context)).toBe('App.tsx:2:1');
});

test('inactive home iframe HMR reload preserves the active mirror overlay', () => {
  const context = vm.createContext({ setTimeout });
  vm.runInContext(`
    let lastLoadedAppUrl = null, lastBridgeHref = 'http://localhost:7777/__glide_proxy__/';
    let selectedRect = { x: 10, y: 20, width: 100, height: 40 };
    let selectedRects = [selectedRect], hoveredRect = null, isPendingPositionUpdate = false;
    let snapObjectEnabled = true, snapPixelEnabled = true, zoomLevel = 1;
    let overlayClears = 0, highlightCalls = 0, navResets = 0;
    const layers = { componentRoots: () => [] };
    const posted = [];
    const homeFrame = {
      src: '',
      attrs: {},
      setAttribute(k, v) { this.attrs[k] = v; },
      contentWindow: { postMessage(msg) { posted.push(msg); } },
      onload: null,
      onerror: null,
    };
    const mirrorFrame = { id: 'mirror-0' };
    let active = mirrorFrame;
    function primaryPreview() { return active; }
    function resetNavigationState() { navResets++; }
    function clearOverlay() { overlayClears++; }
    const artboards = { load() {}, highlight() { highlightCalls++; } };
    ${fn('_doLoadApp')}
    _doLoadApp('http://localhost:7777/__glide_proxy__/', homeFrame, null, null);
    // Reload finishes while a mirror artboard holds the active stage.
    homeFrame.onload();
    var afterInactiveReload = {
      selectedRect,
      selectedRectsCount: selectedRects.length,
      overlayClears,
      highlightCalls,
      navResets,
    };
    // Reload finishes while the home iframe itself holds the active stage.
    active = homeFrame;
    homeFrame.onload();
    var afterActiveReload = {
      selectedRect,
      selectedRectsCount: selectedRects.length,
      overlayClears,
    };
  `, context);

  expect(vm.runInContext('afterInactiveReload', context)).toEqual({
    selectedRect: { x: 10, y: 20, width: 100, height: 40 },
    selectedRectsCount: 1,
    overlayClears: 0,
    highlightCalls: 1,
    navResets: 0,
  });
  expect(vm.runInContext('afterActiveReload', context)).toEqual({
    selectedRect: null,
    selectedRectsCount: 0,
    overlayClears: 1,
  });
});

test('non-tree messages such as source-props and element-source never overwrite a known file digest', () => {
  const context = vm.createContext({ createSourceMapping });
  vm.runInContext(`
    const sourceMapping = createSourceMapping(), sourceFileAliases = new Map(), fileDigests = new Map();
    const pendingElementSources = new Map();
    let currentFile = 'App.tsx';
    const sourceProps = { accept() {} };
    function acceptEditScopes() {}
    ${fn('normalizePathSlash')} ${fn('sameSourceFile')} ${fn('setFileDigest')} ${fn('getFileDigest')} ${fn('handleServerMessage')}
    setFileDigest('App.tsx', 'digest-b');
    handleServerMessage({ type: 'source-props', requestId: 1, file: 'App.tsx', digest: 'digest-a', success: true, props: [] });
    handleServerMessage({ type: 'element-source', requestId: 2, file: 'App.tsx', digest: 'digest-c', success: true, code: '<p />' });
  `, context);
  expect(vm.runInContext(`getFileDigest('App.tsx')`, context)).toBe('digest-b');
});
