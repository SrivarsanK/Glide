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

const script = getEditorHTML().match(/<script>\s*([\s\S]*?)<\/script>/)![1];
const ast = parse(script);
function extract(predicate: (node: any) => boolean): string {
  let found: any;
  function walk(node: any) {
    if (!node || typeof node !== 'object' || found) return;
    if (predicate(node)) { found = node; return; }
    for (const value of Object.values(node)) {
      if (Array.isArray(value)) value.forEach(walk);
      else if (value && typeof value === 'object') walk(value);
    }
  }
  walk(ast);
  if (!found) throw new Error('Missing served code');
  return script.slice(found.start, found.end);
}
const fn = (name: string) => extract(node => node.type === 'FunctionDeclaration' && node.id?.name === name);
const branch = (name: string) => extract(node => node.type === 'IfStatement'
  && node.consequent?.type === 'BlockStatement'
  && new RegExp(`data\\.type === ['"]${name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}['"]`).test(script.slice(node.start, node.consequent.start)));

test('Enter in the text field ends the edit instead of writing a line break; Shift+Enter still adds one', () => {
  const textField = extract(node => node.type === 'IfStatement' && node.test.type === 'Identifier' && node.test.name === 'elTextContent');
  const context = vm.createContext({});
  vm.runInContext(`
    const listeners = {};
    const elTextContent = { blurs: 0, addEventListener(type, fn) { (listeners[type] = listeners[type] || []).push(fn); }, blur() { this.blurs++; } };
    const document = { getElementById: () => null };
    function sendEdit() {}
    ${textField}
    function press(shiftKey) {
      const event = { key: 'Enter', shiftKey, isComposing: false, target: elTextContent, prevented: false, preventDefault() { this.prevented = true; } };
      listeners.keydown.forEach(fn => fn(event));
      return event.prevented;
    }
    var enter = press(false), shiftEnter = press(true);
  `, context);
  expect(vm.runInContext('enter', context)).toBe(true);
  expect(vm.runInContext('shiftEnter', context)).toBe(false);
  expect(vm.runInContext('elTextContent.blurs', context)).toBe(1);
});

test('hovering another component never requests its tree or replaces the active file', () => {
  const context = vm.createContext({ createSourceMapping });
  vm.runInContext(`
    const sourceMapping = createSourceMapping(), sourceFileAliases = new Map();
    let currentFile = 'src/App.tsx', layerTree = [{}], lastRequestedTreeFile = null;
    const sent = [], WebSocket = { OPEN: 1 }, socket = { readyState: 1, send(value) { sent.push(value); } };
    ${fn('normalizePathSlash')} ${fn('sameSourceFile')} ${fn('parseSource')} ${fn('updateLayersPanel')}
    for (let i = 0; i < 20; i++) updateLayersPanel({ type: 'glide:element-hovered', source: 'src/Header.tsx:1:1' });
  `, context);
  expect(vm.runInContext('sent.length', context)).toBe(0);
  expect(vm.runInContext('currentFile', context)).toBe('src/App.tsx');
});

test('selection bounds remain live while a persisted position update is pending', () => {
  const context = vm.createContext({ createSourceMapping });
  vm.runInContext(`
    const sourceMapping = createSourceMapping(), ownerProofs = new Map();
    let currentFile = 'App.tsx', isResizing = false, isDragging = false, isPendingPositionUpdate = true;
    let selectedElement, selectedRect, selectedComputedStyles, selectedComputedSource = null, selectedSources = [], selectedRects = [], pendingStampRemaps = [];
    const selectionSnapshots = new Map();
    const document = { querySelectorAll() { return []; } };
    let draws = 0;
    function drawOverlay() { draws++; } function populatePropsFromComputed() {} function commitFocusedField() {}
    ${fn('parseSource')} ${fn('normalizePathSlash')} ${fn('isSourceMatch')} ${fn('isSourceSelected')} ${fn('acceptSelection')}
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
    const document = { querySelectorAll() { return []; } };
    function drawOverlay() {} function resetEditScope() {} function showNoSelection() {} function commitFocusedField() {}
    function populatePropsFromComputed(styles, rect, text) { populated.push({ styles, rect, text }); }
    ${fn('parseSource')} ${fn('normalizePathSlash')} ${fn('isSourceMatch')} ${fn('isSourceSelected')} ${fn('acceptSelection')}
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
});

test('deselecting after a source remap keeps the remaining element\'s snapshot and drops deleted snapshots', () => {
  const context = vm.createContext({ createSourceMapping });
  vm.runInContext(`
    const sourceMapping = createSourceMapping(), ownerProofs = new Map();
    let currentFile = 'App.tsx', isResizing = false, isDragging = false, isPendingPositionUpdate = false;
    let selectedElement, selectedRect, selectedComputedStyles, selectedComputedSource = null, selectedSources = [], selectedRects = [], pendingStampRemaps = [];
    let glideClipboard = null, elementsChanged = false;
    const selectionSnapshots = new Map(), fileDigests = new Map(), _styleTimers = new Map(), _pendingEdits = [], posted = [];
    const document = { querySelectorAll() { return []; } };
    const primaryPreview = () => ({ contentWindow: { postMessage(message) { posted.push(message.type); } } });
    function drawOverlay() {} function populatePropsFromComputed() {} function commitFocusedField() {} function resetEditScope() {}
    function showNoSelection() {} function clearOverlay() {} function getFileDigest() {} function setFileDigest() {} function trackStaleStamps() {}
    ${fn('parseSource')} ${fn('normalizePathSlash')} ${fn('isSourceMatch')} ${fn('isSourceSelected')} ${fn('applyTransactionMappings')} ${fn('acceptSelection')} ${fn('clearEditorSelection')}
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
    const selectionSnapshots = new Map();
    const document = { querySelectorAll() { return []; } };
    function populatePropsFromComputed() {} function commitFocusedField() {} function clearOverlay() {} function showNoSelection() {}
    ${fn('parseSource')} ${fn('normalizePathSlash')} ${fn('isSourceMatch')} ${fn('isSourceSelected')} ${fn('acceptSelection')} ${fn('clearEditorSelection')}
    const rect = { x: 0, y: 0, width: 10, height: 10 };
    acceptSelection({ source: 'App.tsx:1:1', rect, computedStyles: { tagName: 'h1' }, textContent: 'Title' });
    const data = { type: 'glide:clear-selection' };
    (function() { ${branch('glide:clear-selection')} })();
  `, context);
  expect(vm.runInContext('selectionSnapshots.size', context)).toBe(0);
  expect(vm.runInContext('selectedComputedStyles', context)).toBeNull();
  expect(vm.runInContext('selectedComputedSource', context)).toBeNull();
});

test('resolved relative and absolute file aliases do not repeatedly reload the tree', () => {
  const context = vm.createContext({ createSourceMapping });
  vm.runInContext(`
    const sourceMapping = createSourceMapping();
    const sourceFileAliases = new Map([['src/App.tsx', 'C:/project/src/App.tsx']]);
    const document = { querySelectorAll() { return []; } };
    let currentFile = 'C:/project/src/App.tsx', layerTree = [{}], lastRequestedTreeFile = null;
    const sent = [], WebSocket = { OPEN: 1 }, socket = { readyState: 1, send(value) { sent.push(value); } };
    ${fn('normalizePathSlash')} ${fn('sameSourceFile')} ${fn('parseSource')} ${fn('updateLayersPanel')}
    for (let i = 0; i < 20; i++) updateLayersPanel({ type: 'glide:element-selected', source: 'src/App.tsx:1:1' });
  `, context);
  expect(vm.runInContext('sent.length', context)).toBe(0);
});

test.each(['Other.tsx', 'App.tsx'])('dragging over %s preserves file boundaries', destination => {
  const context = vm.createContext({ createSourceMapping, destination });
  vm.runInContext(`
    const sourceMapping = createSourceMapping(), sourceFileAliases = new Map();
    let currentFile = 'UnrelatedPanel.tsx', isDragging = true, isPendingPositionUpdate = false;
    let selectedRect, selectedRects = [{}];
    const sent = [], positions = [], window = {}, WebSocket = { OPEN: 1 };
    const socket = { readyState: 1, send(value) { sent.push(JSON.parse(value)); } };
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
    const staged = [], written = [], window = {};
    function stageEdit(source, change, previewTarget, fromPage) { staged.push({ source, change, fromPage }); }
    function mutateWorkspace(...args) { written.push(args); }
    function detachToCanvas(...args) { written.push(args); }
    function clearOverlay() {} function renderSnapGuides() {} function highlightMirrors() {}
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
      const sourceFileAliases = new Map(), fileDigests = new Map(), stagedEdits = new Map(), selectionSnapshots = new Map();
      const _styleTimers = new Map(), _pendingEdits = [];
      const iframeWidth = { current: 1440 }, WebSocket = { OPEN: 1 };
      const STAGED_STRUCTURAL_TYPES = new Set([
        'delete', 'duplicate', 'paste', 'insert', 'group', 'ungroup',
        'reorder', 'reparent', 'arrange', 'detach', 'attach',
        'workspace-position', 'retag', 'extract', 'insert-markup'
      ]);
      const toasts = [], sentBatches = [];
      const appliedTransactions = new Set();
      let currentFile = 'App.tsx', currentGeneration = 1, stagingModeActive = false, pendingStampRemaps = [];
      let pendingBatch = null, stagedAppliedCount = 0, previewState = 'after';
      let isDragging = true, isPendingPositionUpdate = false;
      let selectedElement = null, selectedSources = [], selectedRects = [], selectedComputedStyles = null, selectedComputedSource = null, glideClipboard = null;
      let duplicateTransaction = null, insertTransaction = null, selectOnRender = null, selectOnRenderTimer = null;
      const sourceTransport = { accept() {}, pending: () => 0 };
      const workspaceCanvas = { refresh() {} };
      const document = { getElementById: () => null };
      const window = {};
      function primaryPreview() { return null; }
      ${fn('postToPreviewFrames')}
      function previewStyleInIframe() {} function clearPreviewInIframe() {} function clearOptimisticInIframe() {}
      function clearOverlay() {} function showNoSelection() {} function renderSnapGuides() {} function highlightMirrors() {}
      function updateStagingBarUI() {} function showSaveFlash() {} function releasePageMessages() {} function trackStaleStamps() {}
      function showToast(kind, text) { toasts.push({ kind, text }); }
      const socket = {
        readyState: 1,
        send(raw) {
          const msg = JSON.parse(raw);
          if (msg.type === 'batch-edit') {
            sentBatches.push(msg);
            runServerBatch(msg);
          }
        },
      };
      ${fn('normalizePathSlash')} ${fn('registerSourceAlias')} ${fn('sameSourceFile')} ${fn('isSourceMatch')} ${fn('setFileDigest')} ${fn('getFileDigest')} ${fn('parseSource')}
      ${fn('getStagedCount')} ${fn('stageEdit')} ${fn('applyStagedEdits')} ${fn('applyTransactionMappings')} ${fn('refreshSelectionPanels')}
      setFileDigest('App.tsx', ${JSON.stringify(contentDigest(initial))});
    `, context);

    if (stageExtraTextEdit) {
      vm.runInContext(`stageEdit('App.tsx:2:16', { type: 'text', value: 'Renamed' }, 'App.tsx:2:16', true);`, context);
    }
    vm.runInContext(`
      const data = { type: 'glide:element-drag-end', outsideViewport: true, source: 'App.tsx:2:16', rect: { x: 900.4, y: 30.6, width: 100, height: 40 } };
      (function() { ${dragEndBranch} })();
    `, context);

    // Before clicking Apply, nothing has been written to disk.
    expect(fs.readFileSync(file, 'utf8')).toBe(initial);
    expect(vm.runInContext('getStagedCount()', context)).toBe(stageExtraTextEdit ? 2 : 1);

    // Click Apply (passing a click-like event object to verify event arg is not confused with continuation).
    vm.runInContext(`applyStagedEdits({ type: 'click' });`, context);
    while (queued.length) {
      const next = queued.shift()!;
      await next;
    }

    return {
      code: fs.readFileSync(file, 'utf8'),
      remainingStaged: vm.runInContext('getStagedCount()', context),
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
    const sent = [], toasts = [], WebSocket = { OPEN: 1 };
    const socket = { readyState: 1, send(value) { sent.push(JSON.parse(value)); } };
    function showToast(kind, message) { toasts.push(message); }
    ${fn('normalizePathSlash')} ${fn('sameSourceFile')} ${fn('getFileDigest')} ${fn('parseSource')} ${fn('mutateWorkspace')}
    mutateWorkspace('src/App.tsx:4:7', { type: 'detach', workspaceId: 'one', x: 0, y: 0 });
    fileDigests.set('src/App.tsx', 'abc123');
    mutateWorkspace('src/App.tsx:4:7', { type: 'workspace-position', x: 10, y: 20 });
  `, context);
  expect(vm.runInContext('toasts.length', context)).toBe(1);
  expect(vm.runInContext('sent', context)).toMatchObject([
    { type: 'edit', file: 'src/App.tsx', line: 4, column: 7, expectedDigest: 'abc123', change: { type: 'workspace-position' } },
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
    const optimistic = [], committed = [];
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
});

test('active drag/resize ignores glide:overlay and Escape clears selection cleanly', () => {
  const context = vm.createContext({ createSourceMapping });
  vm.runInContext(`
    const sourceMapping = createSourceMapping();
    let currentFile = 'App.tsx', isResizing = true, isDragging = false;
    let selectedElement = null, selectedRect = null, selectedComputedStyles = null, selectedComputedSource = null;
    let selectedSources = [], selectedRects = [], pendingStampRemaps = [];
    const selectionSnapshots = new Map();
    const document = { querySelectorAll() { return []; } };
    let draws = 0;
    function drawOverlay() { draws++; } function populatePropsFromComputed() {} function commitFocusedField() {}
    ${fn('parseSource')} ${fn('normalizePathSlash')} ${fn('isSourceMatch')} ${fn('isSourceSelected')} ${fn('acceptSelection')}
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
    let currentFile = 'App.tsx', currentGeneration = 1;
    const iframeWidth = { current: 800 }, WebSocket = { OPEN: 1 }, staged = [], sent = [];
    const socket = { readyState: 1, send(value) { sent.push(JSON.parse(value)); } };
    const mutationScope = { capture: change => change };
    const document = { getElementById: () => null };
    function primaryPreview() { return document.getElementById('app-iframe'); }
    function scopedEdit(source, change) { return { source, change }; }
    function stageEdit(source, change, previewTarget, fromPage) { staged.push({ source, type: change.type, fromPage }); }
    function parseSource(source) { return { file: 'App.tsx', line: 2, column: 1 }; }
    function applyOptimisticStyle() {}
    function clearTimeout() {} function setTimeout(fn) { fn(); }
    ${fn('postToPreviewFrames')} ${fn('sendEdit')} ${fn('flushPendingEdits')} ${fn('sendPositionChange')}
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
    const sent = [], dispatched = [], WebSocket = { OPEN: 1 };
    const socket = { readyState: 1, send(value) { sent.push(JSON.parse(value)); } };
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

test('fill mode select stays outside fill-solid-controls, gradType is declared, and fill +/- buttons are wired', () => {
  const html = getEditorHTML();
  const solidStart = html.indexOf('id="fill-solid-controls"');
  const gradStart = html.indexOf('id="fill-gradient-controls"');
  expect(solidStart).toBeGreaterThan(-1);
  expect(gradStart).toBeGreaterThan(solidStart);
  const solidBlock = html.slice(solidStart, gradStart);
  expect(solidBlock).not.toContain('id="fill-mode-select"');
  expect(html).toContain('id="fill-mode-select"');
  expect(script).toMatch(/(?:let|var)\s+gradType\s*=\s*['"]linear['"]/);
  expect(script).toMatch(/getElementById\(['"]btn-add-fill['"]\)/);
  expect(script).toMatch(/getElementById\(['"]btn-remove-fill['"]\)/);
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

test('W/H mode reads authored inlineStyle and Tailwind classes instead of snapping back to fixed', () => {
  const context = vm.createContext({});
  vm.runInContext(`
    const elems = new Map();
    const el = (id) => {
      if (!elems.has(id)) elems.set(id, { id, value: '', disabled: false, style: {}, classList: { toggle() {} }, setAttribute() {} });
      return elems.get(id);
    };
    const document = { activeElement: null, getElementById: el };
    let gradType = 'linear';
    function showPropsPanel() {}
    function setActiveBtn() {}
    function setFillMode() {}
    function rgbToHex(v) { return v || '#000000'; }
    function rotationFromTransform() { return 0; }
    function renderEffects() {}
    ${fn('parsePixels')}
    ${fn('populatePropsFromComputed')}
    populatePropsFromComputed({ width: '240px', height: '40px', inlineStyle: 'width: fit-content; height: 100%;' }, { x: 0, y: 0, width: 240, height: 40 });
    const inlineModes = { w: el('prop-w-mode').value, h: el('prop-h-mode').value };
    populatePropsFromComputed({ width: '240px', height: '40px', className: 'w-full h-fit p-2' }, { x: 0, y: 0, width: 240, height: 40 });
    const classModes = { w: el('prop-w-mode').value, h: el('prop-h-mode').value };
  `, context);
  expect(vm.runInContext('inlineModes', context)).toEqual({ w: 'hug', h: 'fill' });
  expect(vm.runInContext('classModes', context)).toEqual({ w: 'fill', h: 'hug' });
});

test('border swatch binds prop-border-color, section action icons do not collapse, shadows commit boxShadow, and color popup clamps to viewport', () => {
  expect(script).toMatch(/color-swatch-border[\s\S]{0,220}hexInputId:\s*['"]prop-border-color['"]/);
  expect(script).toContain('applyShadowsToElement');
  expect(script).not.toContain('shadow-color-input');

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
      { swatchId: 'color-swatch-border', styleProp: 'borderColor', hexInputId: 'prop-border-color', isGradient: false, isGradEnd: false });
  `, context);
  const top = parseFloat(vm.runInContext('popup.style.top', context));
  const left = parseFloat(vm.runInContext('popup.style.left', context));
  expect(top).toBeGreaterThanOrEqual(4);
  expect(top + 210).toBeLessThanOrEqual(600);
  expect(left + 220).toBeLessThanOrEqual(1200);
});

test('applyTransactionMappings remaps stagedEdits keys, coordinates, and expectedDigest and drops deleted entries', () => {
  const context = vm.createContext({ createSourceMapping });
  vm.runInContext(`
    const sourceMapping = createSourceMapping();
    const sourceFileAliases = new Map(), selectionSnapshots = new Map(), fileDigests = new Map();
    const _styleTimers = new Map(), _pendingEdits = [];
    const stagedEdits = new Map();
    let currentFile = 'App.tsx', selectedElement = null, selectedRects = [], selectedComputedStyles = null;
    let selectedComputedSource = null, selectedSources = [], glideClipboard = null, pendingStampRemaps = [];
    function clearOverlay() {} function showNoSelection() {} function trackStaleStamps() {} function updateStagingBarUI() {}
    ${fn('normalizePathSlash')} ${fn('sameSourceFile')} ${fn('setFileDigest')} ${fn('getFileDigest')} ${fn('parseSource')} ${fn('applyTransactionMappings')}
    stagedEdits.set('App.tsx:2:1', new Map([
      ['k1', { change: { type: 'class', property: 'color', value: 'red' }, parsed: { file: 'App.tsx', line: 2, column: 1, hash: null, expectedDigest: 'd1' }, previewTarget: 'App.tsx:2:1', timestamp: 1 }],
    ]));
    stagedEdits.set('App.tsx:5:1', new Map([
      ['k2', { change: { type: 'class', property: 'padding', value: '8px' }, parsed: { file: 'App.tsx', line: 5, column: 1, hash: null, expectedDigest: 'd1' }, previewTarget: 'App.tsx:5:1', timestamp: 2 }],
    ]));
    applyTransactionMappings({
      success: true,
      changedFiles: [{ path: 'App.tsx', oldDigest: 'd1', newDigest: 'd2' }],
      selectionRemaps: [{ oldSourceId: 'App.tsx:2:1', oldHash: '', newHash: 'aa11', newCoordinates: { line: 3, column: 1 } }],
      deletedSourceIds: ['App.tsx:5:1'],
    });
  `, context);
  expect(vm.runInContext('stagedEdits.has("App.tsx:5:1")', context)).toBe(false);
  expect(vm.runInContext('stagedEdits.has("App.tsx:3:1:aa11")', context)).toBe(true);
  const remappedItem = vm.runInContext('stagedEdits.get("App.tsx:3:1:aa11").get("k1")', context);
  expect(remappedItem.parsed).toMatchObject({ file: 'App.tsx', line: 3, column: 1, hash: 'aa11', expectedDigest: 'd2' });

  // Both were made before an outside save (d0). Their lines mean nothing in d2, so this save must not move them,
  // give them its version, or drop one because another element was deleted from its line.
  vm.runInContext(`
    const staleEdit = line => ({ change: { type: 'class', property: 'width', value: '9px' }, parsed: { file: 'App.tsx', line, column: 1, hash: null, expectedDigest: 'd0' }, previewTarget: 'App.tsx:' + line + ':1', timestamp: 3 });
    stagedEdits.clear();
    stagedEdits.set('App.tsx:2:1', new Map([['stale', staleEdit(2)], ['fresh', { ...staleEdit(2), parsed: { file: 'App.tsx', line: 2, column: 1, hash: null, expectedDigest: 'd2' } }]]));
    stagedEdits.set('App.tsx:7:1', new Map([['stale', staleEdit(7)]]));
    applyTransactionMappings({
      success: true,
      changedFiles: [{ path: 'App.tsx', oldDigest: 'd2', newDigest: 'd3' }],
      selectionRemaps: [{ oldSourceId: 'App.tsx:2:1', oldHash: '', newHash: 'bb22', newDigest: 'd3', newCoordinates: { line: 4, column: 1 } }],
      deletedSourceIds: ['App.tsx:7:1'],
    });
  `, context);
  const staged = JSON.parse(vm.runInContext(`JSON.stringify([...stagedEdits].flatMap(([source, props]) => [...props].map(([key, item]) => [source, key, item.parsed.line, item.parsed.expectedDigest])))`, context));
  expect(staged.sort()).toEqual([
    ['App.tsx:2:1', 'stale', 2, 'd0'],
    ['App.tsx:4:1:bb22', 'fresh', 4, 'd3'],
    ['App.tsx:7:1', 'stale', 7, 'd0'],
  ]);

  // The same for a file an edit also writes to: one made before an outside save there stays stale after a later save.
  vm.runInContext(`
    stagedEdits.clear();
    stagedEdits.set('App.tsx:2:1', new Map(['v1', 'v2'].map(digest => [digest, { ...staleEdit(2), sideEffectDigests: { 'variants.ts': digest } }])));
    applyTransactionMappings({ success: true, changedFiles: [{ path: 'variants.ts', oldDigest: 'v2', newDigest: 'v3' }] });
  `, context);
  expect(JSON.parse(vm.runInContext(`JSON.stringify([...stagedEdits.get('App.tsx:2:1')].map(([was, item]) => [was, item.sideEffectDigests['variants.ts']]))`, context)))
    .toEqual([['v1', 'v1'], ['v2', 'v3']]);
});

test('an agent edit made through Glide carries the selection and staged edits along, unless it was made on a version the editor has not seen', () => {
  const context = vm.createContext({ createSourceMapping });
  vm.runInContext(`
    const sourceMapping = createSourceMapping(), refreshed = [];
    const sourceFileAliases = new Map(), selectionSnapshots = new Map(), fileDigests = new Map(), stagedEdits = new Map();
    const _styleTimers = new Map(), _pendingEdits = [], sourceProps = { request() { refreshed.push('props'); } };
    let currentFile = 'App.tsx', selectedElement = { source: 'App.tsx:4:3' }, selectedSources = ['App.tsx:4:3'], selectedRects = [];
    let selectedComputedStyles = null, selectedComputedSource = null, glideClipboard = null, pendingStampRemaps = [];
    function clearOverlay() {} function showNoSelection() {} function trackStaleStamps() {} function updateStagingBarUI() {}
    function refreshCodePanel() { refreshed.push('code'); } function refreshAnimationPanel() { refreshed.push('animation'); }
    ${['normalizePathSlash', 'registerSourceAlias', 'sameSourceFile', 'setFileDigest', 'getFileDigest', 'parseSource', 'applyTransactionMappings',
      'refreshSelectionPanels', 'acceptAgentEdit'].map(fn).join(' ')}
    setFileDigest('App.tsx', 'd1');
    stagedEdits.set('App.tsx:4:3', new Map([['k', { change: {}, parsed: { file: 'App.tsx', line: 4, column: 3, hash: null, expectedDigest: 'd1' }, previewTarget: 'App.tsx:4:3' }]]));
    const agentEdit = (oldDigest, newDigest, from, to) => acceptAgentEdit({ type: 'agent-edit', success: true, changedFiles: [{ path: 'App.tsx', relativePath: 'App.tsx', oldDigest, newDigest }],
      selectionRemaps: [{ oldSourceId: 'App.tsx:' + from + ':3', oldHash: '', newHash: 'ab12', newDigest, newCoordinates: { line: to, column: 3 } }] });
    const state = () => JSON.stringify([selectedElement.source.split(':')[1], getFileDigest('App.tsx'), [...stagedEdits.values()].map(props => [props.get('k').parsed.line, props.get('k').parsed.expectedDigest])]);
    agentEdit('d1', 'd2', 4, 5);
  `, context);
  const state = () => JSON.parse(vm.runInContext('state()', context));
  expect(state()).toEqual(['5', 'd2', [[5, 'd2']]]);
  expect(vm.runInContext('refreshed.join()', context)).toBe('props,code,animation');

  // An outside save (d3) came first and its tree is still on the way: line 5 here is not line 5 there.
  vm.runInContext(`agentEdit('d3', 'd4', 5, 9)`, context);
  expect(state()).toEqual(['5', 'd2', [[5, 'd2']]]);
});

test('an outside change ends a selection or copy unless the same element is still at its line', () => {
  // Looked up once: each lookup searches the whole editor script.
  const served = ['normalizePathSlash', 'registerSourceAlias', 'sameSourceFile', 'setFileDigest', 'getFileDigest', 'parseSource', 'syncFileMetadata',
    'shouldApplyTree', 'flushLiveEdits', 'flushPendingEdits', 'setTreelessDigest', 'dropMovedReferences', 'acceptTreeMessage', 'pageRendered'].map(fn).join(' ');
  const setDigest = extract(node => node.type === 'ObjectProperty' && node.key.name === 'setDigest');
  const fileDigest = extract(node => node.type === 'IfStatement' && /message\.type === ['"]file-digest['"]/.test(script.slice(node.start, node.consequent.start)));
  const setup = () => {
    const context = vm.createContext({ createSourceMapping });
    vm.runInContext(`
      const sourceMapping = createSourceMapping();
      const sourceFileAliases = new Map(), fileDigests = new Map(), stagedEdits = new Map(), selectionSnapshots = new Map();
      const fileTrees = new Map(), movedFiles = new Map(), _styleTimers = new Map(), _pendingEdits = [], posted = [], sent = [];
      let currentFile = 'App.tsx', selectedElement = null, selectedSources = [], glideClipboard = null, lastRequestedTreeFile = null;
      let pendingStampRemaps = [], elementsChanged = false, selectOnRender = null, _editTimer = null;
      const primaryPreview = () => ({ contentWindow: { postMessage(message) { posted.push(message.type); } } });
      const sourceProps = { request() {} };
      function showToast() {}
      function clearEditorSelection() { selectedElement = null; selectedSources = []; selectionSnapshots.clear(); }
      ${served}
      const scopeReply = { ${setDigest} };
      const outsideTs = message => { ${fileDigest} };
      const node = (line, className) => ({ id: 'line:' + line + ':col:2:' + className.repeat(8), children: [] });
      const tree = (file, digest, ...nodes) => acceptTreeMessage({ type: 'tree', file, digest, tree: nodes });
      const select = (source, owners = [], extra = {}) => { selectedElement = { source, owners, ...extra }; selectedSources = [source]; selectionSnapshots.set(source, { owners }); };
      tree('App.tsx', 'a1', node(3, 'a'), node(4, 'b'));
      tree('Button.tsx', 'b1', node(3, 'a'));
    `, context);
    return (code: string) => vm.runInContext(code, context);
  };

  // A line added above: the selection and the copied element would now point at their neighbours.
  let run = setup();
  run(`select('App.tsx:4:3'); glideClipboard = { source: 'App.tsx:3:3' }; tree('App.tsx', 'a2', node(3, 'd'), node(4, 'a'), node(5, 'b'))`);
  expect(run('[selectedElement, glideClipboard]')).toEqual([null, null]);
  expect(run('posted')).toEqual(['glide:clear-selection']);
  // The page still shows the old lines until it re-renders, so a click in between is dropped too.
  run(`select('App.tsx:4:3'); pageRendered()`);
  expect(run('selectedElement')).toBeNull();
  run(`select('App.tsx:5:3'); pageRendered()`);
  expect(run('selectedElement.source')).toBe('App.tsx:5:3');

  // Two lines swapped: every position is taken as before, by another element.
  run = setup();
  run(`select('App.tsx:4:3'); tree('App.tsx', 'a2', node(3, 'b'), node(4, 'a'))`);
  expect(run('selectedElement')).toBeNull();

  // Glide's own save moved the element from line 3 to 4, then an outside save undid that. The last tree is from before both.
  run = setup();
  run(`setFileDigest('App.tsx', 'a2'); select('App.tsx:4:3'); tree('App.tsx', 'a3', node(3, 'a'), node(4, 'b'))`);
  expect(run('selectedElement')).toBeNull();

  // Two outside saves before the page re-renders, the first one heard of in a reply: a click still uses the lines from before both.
  run = setup();
  run(`acceptTreeMessage({ type: 'tree', file: 'App.tsx', requestedFile: 'App.tsx', digest: 'a2', tree: [node(3, 'd'), node(4, 'a'), node(5, 'b')] });
    tree('App.tsx', 'a3', node(3, 'e'), node(4, 'a'), node(5, 'b')); select('App.tsx:4:3'); pageRendered()`);
  expect(run('selectedElement')).toBeNull();

  // An outside save that moved nothing never re-renders the page. The next render is Glide's own save, and the selection survives it.
  run = setup();
  run(`tree('App.tsx', 'a2', node(3, 'a'), node(4, 'c')); select('App.tsx:4:3'); setFileDigest('App.tsx', 'a3'); pageRendered()`);
  expect(run('selectedElement.source')).toBe('App.tsx:4:3');

  // Template trees name an element by its stamp, and what it holds apart from that. Two links can differ in their href alone.
  for (const [line, hash, kept] of [[5, 'aa', null], [4, 'bb', null], [4, 'aa', 'App.vue:4:3']] as const) {
    run = setup();
    run(`const stamped = (line, hash) => [{ id: 'App.vue:' + line + ':3', name: 'a', text: 'Open', hash, children: [] }];
      acceptTreeMessage({ type: 'tree', file: 'App.vue', digest: 'v1', tree: stamped(4, 'aa') });
      select('App.vue:4:3');
      acceptTreeMessage({ type: 'tree', file: 'App.vue', digest: 'v2', tree: stamped(${line}, '${hash}') })`);
    expect(run('selectedElement && selectedElement.source')).toBe(kept);
  }

  // A component's call site is edited through the file that uses it.
  run = setup();
  run(`select('Button.tsx:3:3', [{ source: 'App.tsx:4:3' }]); tree('App.tsx', 'a2', node(9, 'a'), node(10, 'b'))`);
  expect(run('selectedElement')).toBeNull();

  // A change elsewhere in the file, in another file, or to a drawn object found again by its id: the selection stays.
  run = setup();
  run(`select('App.tsx:4:3'); tree('App.tsx', 'a2', node(3, 'c'), node(4, 'b')); tree('Button.tsx', 'b2', node(8, 'a'))`);
  expect(run('selectedElement.source')).toBe('App.tsx:4:3');
  run(`select('App.tsx:4:3', [], { workspaceId: 'ws-1' }); tree('App.tsx', 'a3', node(8, 'a'))`);
  expect(run('selectedElement.workspaceId')).toBe('ws-1');

  // A live edit still waiting to be sent leaves with the version its line came from.
  run = setup();
  run(`_styleTimers.set('k', { timer: null, flush() { sent.push(getFileDigest('App.tsx')); } }); tree('App.tsx', 'a2', node(9, 'a'))`);
  expect(run('sent')).toEqual(['a1']);
  expect(run(`getFileDigest('App.tsx')`)).toBe('a2');

  // An edit scope reply can read the outside save from disk before its tree arrives. The version still moves with
  // the tree, which also settles the edits and the selection that hold old lines.
  run = setup();
  run(`select('App.tsx:4:3'); _styleTimers.set('k', { timer: null, flush() { sent.push(getFileDigest('App.tsx')); } });
    scopeReply.setDigest('App.tsx', 'a2'); tree('App.tsx', 'a2', node(9, 'a'))`);
  expect(run('[selectedElement, sent]')).toEqual([null, ['a1']]);
  // A file first heard of in a reply takes its version from there, and so does a .ts file, which has no tree.
  run(`scopeReply.setDigest('New.tsx', 'n1'); scopeReply.setDigest('variants.ts', 'v1'); scopeReply.setDigest('variants.ts', 'v2')`);
  expect(run(`[getFileDigest('New.tsx'), getFileDigest('variants.ts')]`)).toEqual(['n1', 'v2']);
  // A live edit of a variant there, still waiting to be sent, leaves first on both ways a new version comes in.
  run(`sent.length = 0; _styleTimers.set('k', { timer: null, flush() { sent.push(getFileDigest('variants.ts')); } });
    scopeReply.setDigest('variants.ts', 'v2'); scopeReply.setDigest('variants.ts', 'v3'); outsideTs({ type: 'file-digest', file: 'variants.ts', digest: 'v4' })`);
  expect(run(`[sent, getFileDigest('variants.ts')]`)).toEqual([['v2', 'v3'], 'v4']);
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

test('Apply saves nothing when the editor already knows that a staged edit is stale', () => {
  const context = vm.createContext({ createSourceMapping, crypto: { randomUUID: () => 'id' } });
  vm.runInContext(`
    const sourceMapping = createSourceMapping(), sourceFileAliases = new Map(), fileDigests = new Map(), stagedEdits = new Map();
    const sent = [], toasts = [], WebSocket = { OPEN: 1 }, iframeWidth = { current: 1440 }, STAGED_STRUCTURAL_TYPES = new Set(['delete']);
    const socket = { readyState: 1, send(raw) { sent.push(JSON.parse(raw).edits.map(edit => edit.change.type)); } };
    let currentFile = 'App.tsx', currentGeneration = 1, pendingBatch = null, stagedAppliedCount = 0;
    function showToast(kind, text) { toasts.push(text); }
    ${['normalizePathSlash', 'sameSourceFile', 'setFileDigest', 'getFileDigest', 'parseSource', 'reportStaleEdits', 'applyStagedEdits'].map(fn).join(' ')}
    const stage = (file, type, expectedDigest, extra = {}) => stagedEdits.set(file + ':4:3', new Map([[type, { change: { type }, parsed: { file, line: 4, column: 3, hash: null, expectedDigest }, ...extra }]]));
    const apply = continuing => { sent.length = toasts.length = 0; pendingBatch = null; applyStagedEdits(continuing); return JSON.stringify([sent, toasts.join()]); };
    setFileDigest('App.tsx', 'a2'); setFileDigest('Card.tsx', 'c1'); setFileDigest('variants.ts', 'v2');
    stage('App.tsx', 'text', 'a2');
  `, context);
  const apply = (code = '', continuing = false) => JSON.parse(vm.runInContext(`${code}; apply(${continuing})`, context)) as [string[][], string];
  const [none, rest] = [/so none were saved/, /so the rest were not saved/];

  // The ordinary edit is fresh and goes first. The delete was staged before an outside save.
  expect(apply(`stage('Card.tsx', 'delete', 'c0')`)).toEqual([[], expect.stringMatching(none)]);
  expect(vm.runInContext('stagedEdits.size', context)).toBe(2);
  expect(apply(`stage('Card.tsx', 'delete', 'c1')`)[0]).toEqual([['text']]);
  // A file the edit also writes to counts too. The editor is not told about every file, and then the server checks.
  expect(apply(`stage('Card.tsx', 'delete', 'c1', { sideEffectDigests: { 'variants.ts': 'v1' } })`)).toEqual([[], expect.stringMatching(none)]);
  expect(apply(`stage('Card.tsx', 'delete', 'c1', { sideEffectDigests: { 'app.css': 's1' } })`)[0]).toEqual([['text']]);
  // The outside save came after the first part was saved.
  expect(apply(`stagedEdits.delete('App.tsx:4:3'); stagedAppliedCount = 1; stage('Card.tsx', 'delete', 'c0')`, true)).toEqual([[], expect.stringMatching(rest)]);
});

test('staged Before/After previews style, layout, text, and call-site scope targets on the live DOM element', () => {
  const context = vm.createContext({ createSourceMapping, URL });
  vm.runInContext(`
    const sourceMapping = createSourceMapping();
    const sourceFileAliases = new Map(), fileDigests = new Map();
    const stagedEdits = new Map();
    const posted = [];
    let currentFile = 'App.tsx', pendingBatch = null, previewState = 'after';
    const iframe = { src: 'http://localhost:5173/', getAttribute: () => null, contentWindow: { postMessage(msg) { posted.push(msg); } } };
    const window = { location: { href: 'http://localhost:5173/__glide/' } };
    const document = { getElementById: (id) => (id === 'app-iframe' ? iframe : null) };
    const mutationScope = {
      capture: (c) => c,
      entries: (c) => [{ key: c.type + ':' + (c.property || 'val'), change: c }],
    };
    function showToast() {} function updateStagingBarUI() {}
    ${fn('normalizePathSlash')} ${fn('sameSourceFile')} ${fn('setFileDigest')} ${fn('getFileDigest')} ${fn('parseSource')}
    var activeArtboard = null;
    ${fn('previewFrameOrigin')} ${fn('homePreview')} ${fn('primaryPreview')} ${fn('postToPreviewFrames')} ${fn('previewStyleInIframe')} ${fn('clearPreviewInIframe')} ${fn('applyStagedPreviews')} ${fn('stageEdit')} ${fn('togglePreviewMode')}
    setFileDigest('Parent.tsx', 'dig-p');
    setFileDigest('App.tsx', 'dig-a');
    stageEdit('Parent.tsx:10:5', { type: 'style', value: { color: 'red' } }, 'Button.tsx:4:3');
    stageEdit('App.tsx:2:1', { type: 'text', value: 'Updated' }, 'App.tsx:2:1');
    const initialPosted = posted.slice();
    posted.length = 0;
    togglePreviewMode(); // -> before
    const beforePosted = posted.slice();
    posted.length = 0;
    togglePreviewMode(); // -> after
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

  // Route navigation resets selection and layerTree (while same-URL HMR reload preserves active inspector)
  const resetNavFn = fn('resetNavigationState');
  expect(resetNavFn).toContain('selectedElement = null');
  expect(resetNavFn).toContain('layerTree = null');
  expect(resetNavFn).toContain('resetEditScope()');
  expect(fn('_doLoadApp')).toContain('resetNavigationState()');
  expect(branch('glide:ready')).toContain('resetNavigationState()');
  const renderLayersFn = fn('renderLayersTree');
  expect(renderLayersFn).toMatch(/if\s*\(isComponent\)\s*\{[\s\S]{0,600}clearOverlay\(\)/);
});

test('a click on the page commits the focused field to its own element, and a refresh leaves it focused', () => {
  const context = vm.createContext({ createSourceMapping });
  vm.runInContext(`
    const sourceMapping = createSourceMapping(), ownerProofs = new Map();
    let currentFile = 'App.tsx', isPendingPositionUpdate = false;
    let selectedElement, selectedRect, selectedComputedStyles, selectedComputedSource = null, selectedSources = [], selectedRects = [], pendingStampRemaps = [];
    const selectionSnapshots = new Map(), blurs = [];
    const field = { closest: s => (s === '.sidebar-right' ? {} : null), blur() { blurs.push(selectedElement.source); document.activeElement = null; } };
    const document = { activeElement: field, querySelectorAll() { return []; } };
    function populatePropsFromComputed() {}
    ${fn('commitFocusedField')} ${fn('parseSource')} ${fn('normalizePathSlash')} ${fn('isSourceMatch')} ${fn('isSourceSelected')} ${fn('acceptSelection')}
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
    let mirrorFollowPrimary = false, snapObjectEnabled = true, snapPixelEnabled = true, zoomLevel = 1;
    let overlayClears = 0, highlightCalls = 0, navResets = 0;
    const componentRootSources = new Set(), routeArtboards = [];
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
    function highlightMirrors() { highlightCalls++; }
    function syncMirrorSrc() {}
    function renderBreakpointMirrors() {}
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
  const wsMessageCall = extract(node =>
    node.type === 'CallExpression'
    && node.callee?.type === 'MemberExpression'
    && node.callee.object?.name === 'socket'
    && node.callee.property?.name === 'addEventListener'
    && node.arguments?.[0]?.value === 'message',
  );
  const context = vm.createContext({ createSourceMapping });
  vm.runInContext(`
    const sourceMapping = createSourceMapping(), sourceFileAliases = new Map(), fileDigests = new Map();
    const pendingElementSources = new Map();
    let currentFile = 'App.tsx';
    const listeners = {};
    const socket = { addEventListener(type, handler) { (listeners[type] = listeners[type] || []).push(handler); } };
    const sourceProps = { accept() {} };
    function acceptEditScopes() {}
    ${fn('normalizePathSlash')} ${fn('sameSourceFile')} ${fn('setFileDigest')} ${fn('getFileDigest')}
    setFileDigest('App.tsx', 'digest-b');
    ${wsMessageCall};
    listeners.message.forEach(handler => handler({ data: JSON.stringify({ type: 'source-props', requestId: 1, file: 'App.tsx', digest: 'digest-a', success: true, props: [] }) }));
    listeners.message.forEach(handler => handler({ data: JSON.stringify({ type: 'element-source', requestId: 2, file: 'App.tsx', digest: 'digest-c', success: true, code: '<p />' }) }));
  `, context);
  expect(vm.runInContext(`getFileDigest('App.tsx')`, context)).toBe('digest-b');
});
