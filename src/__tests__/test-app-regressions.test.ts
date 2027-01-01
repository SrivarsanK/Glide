// Regressions found by driving the editor in the five glide-test-apps.
import vm from 'node:vm';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { parse } from '@babel/parser';
import { describe, expect, test } from 'vitest';
import { getEditorHTML } from '../../packages/overlay/src/editor-html.js';
import { createComments } from '../../packages/overlay/src/comments.js';
import { createSourceMapping } from '../../packages/overlay/src/source-mapping.js';
import { createMutationScope } from '../../packages/overlay/src/mutation-scope.js';
import { buildBridgeScript } from '../../packages/vite-plugin/src/index.js';
import { buildGlideBridgeInlineScript } from '../../packages/server/src/ws-server.js';
import { HistoryStore } from '../../packages/server/src/history-manager.js';
import { MutationService } from '../../packages/server/src/mutation-service.js';
import { transformTemplateBatch } from '../../packages/server/src/template-mutations.js';
import { transformJSXBatch } from '../../packages/ast-writer/src/index.js';
import { DEFAULT_CONFIG, loadTailwindTheme } from '../../packages/core/src/index.js';
import { servedHistory } from './editor-script.js';

const declarationCache = new Map<string, Map<string, string>>();

/** Function and variable declarations from a served script, by name. */
function pick(script: string, names: string[]): string {
  let index = declarationCache.get(script);
  if (!index) {
    index = new Map<string, string>();
    const walk = (node: unknown) => {
      if (!node || typeof node !== 'object') return;
      const record = node as {
        type?: string;
        start?: number;
        end?: number;
        id?: { name?: string };
        declarations?: Array<{ id?: { name?: string } }>;
      };
      if (record.type === 'FunctionDeclaration' && record.id?.name && record.start != null && record.end != null) {
        index!.set(record.id.name, script.slice(record.start, record.end));
      }
      if (record.type === 'VariableDeclaration' && Array.isArray(record.declarations) && record.start != null && record.end != null) {
        const slice = script.slice(record.start, record.end);
        for (const decl of record.declarations) {
          if (decl.id?.name) index!.set(decl.id.name, slice);
        }
      }
      for (const value of Object.values(record)) {
        if (Array.isArray(value)) value.forEach(walk);
        else if (value && typeof value === 'object') walk(value);
      }
    };
    walk(parse(script));
    declarationCache.set(script, index);
  }
  const found = new Map<string, string>();
  for (const name of names) {
    const slice = index.get(name);
    if (slice !== undefined) found.set(name, slice);
  }
  expect([...found.keys()].sort()).toEqual([...names].sort());
  return [...new Set(found.values())].join('\n');
}

let cachedEditorScript: string | undefined;
const editorScript = () => (cachedEditorScript ??= getEditorHTML().match(/<script>\s*([\s\S]*?)<\/script>/)![1]);

function editor(names: string[]) {
  const context = vm.createContext({ createSourceMapping, createMutationScope, createComments, setTimeout, clearTimeout });
  vm.runInContext(`
    const sourceMapping = createSourceMapping(), sourceFileAliases = new Map(), fileDigests = new Map(), ownerProofs = new Map(), selectionSnapshots = new Map();
    let currentFile = 'src/App.tsx', editScope = null, representation = '', stagingModeActive = false;
    let selectedElement = null, selectedSources = [], selectedRects = [], selectedRect = null, selectedComputedStyles = null, selectedComputedSource = null;
    const mutationScope = createMutationScope(() => ({ authoringRepresentation: representation || undefined }));
    const sent = [], toasts = [];
    const transport = { isOpen: () => true, send(message) { sent.push(message); } };
    const document = { getElementById: () => null, querySelectorAll: () => [], addEventListener() {} };
    function showToast(kind, message) { toasts.push(message); }
    let glideClipboard = null;
    const staging = { remap() {}, refresh() {} }, layers = { highlight() {}, follow() {} }, studioShell = null;
    function applyOptimisticStyle() {}
    function populatePropsFromComputed() {} function commitFocusedField() {}
    function clearOverlay() {} function saveComments() {}
    function showNoSelection() {}
    function primaryPreview() { return document.getElementById('app-iframe'); }
    ${pick(editorScript(), [...new Set(['normalizePathSlash', 'registerSourceAlias', 'sameSourceFile', 'setFileDigest', 'getFileDigest', ...names])])}
    ${servedHistory()}
  `, context);
  return context;
}
const wait = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));

describe('editor', () => {
  const styleNames = ['normalizePathSlash', 'sameSourceFile', 'parseSource', 'scopedEdit', 'sendStylePropsChange', '_styleTimers'];

  test('quick color edits on three elements each save to their own element', async () => {
    const context = editor(styleNames);
    vm.runInContext(`
      for (const [column, color] of [[5, '#111111'], [40, '#222222'], [75, '#333333']]) {
        selectedElement = { source: 'src/App.tsx:3:' + column };
        sendStylePropsChange(selectedElement.source, { backgroundColor: color });
      }`, context);
    await wait(300);
    expect(vm.runInContext('sent', context).map((m: any) => [m.column, m.change.value.backgroundColor]))
      .toEqual([[5, '#111111'], [40, '#222222'], [75, '#333333']]);
  });

  test('quick edits of two properties on one element save both', async () => {
    const context = editor(styleNames);
    vm.runInContext(`
      selectedElement = { source: 'src/App.tsx:3:5' };
      sendStylePropsChange(selectedElement.source, { color: '#ff0000' });
      sendStylePropsChange(selectedElement.source, { backgroundColor: '#00ff00' });`, context);
    await wait(300);
    const sent = vm.runInContext('sent', context);
    expect(sent).toHaveLength(1);
    expect(sent[0].change.value).toEqual({ color: '#ff0000', backgroundColor: '#00ff00' });
  });

  test('a picked theme color keeps its token name across a merged save', async () => {
    const context = editor(styleNames);
    vm.runInContext(`
      selectedElement = { source: 'src/App.tsx:3:5' };
      selectedComputedStyles = { inlineStyle: '' };
      sendStylePropsChange(selectedElement.source, { color: '#111111' }, { color: 'ink' });
      sendStylePropsChange(selectedElement.source, { backgroundColor: '#0ea5e9' }, { backgroundColor: 'brand-500' });`, context);
    await wait(300);
    const sent = vm.runInContext('sent', context);
    expect(sent).toHaveLength(1);
    expect(sent[0].change.tokens).toEqual({ color: 'ink', backgroundColor: 'brand-500' });
  });

  test('with Auto format, a color edit is written as a Tailwind class unless the element sets it inline', async () => {
    const context = editor(styleNames);
    vm.runInContext(`
      selectedElement = { source: 'src/App.tsx:3:5' };
      selectedComputedStyles = { inlineStyle: '' };
      sendStylePropsChange(selectedElement.source, { color: '#ff0000' });`, context);
    await wait(300);
    vm.runInContext(`
      selectedElement = { source: 'src/App.tsx:9:5' };
      selectedComputedStyles = { inlineStyle: 'width: 200px; background: rgb(253, 230, 138);' };
      sendStylePropsChange(selectedElement.source, { backgroundColor: '#111111' });
      selectedElement = { source: 'src/App.tsx:12:5' };
      selectedComputedStyles = { inlineStyle: '' };
      sendStylePropsChange(selectedElement.source, { width: '250px' });`, context);
    await wait(300);
    expect(vm.runInContext('sent', context).map((m: any) => m.change.type)).toEqual(['multi-class', 'style', 'style']);
  });

  test('a selection refresh from the page keeps a shift-click multi-selection', () => {
    const context = editor(['normalizePathSlash', 'parseSource', 'isSourceMatch', 'isSourceSelected', 'savedSource', 'otherSaves', 'acceptSelection', 'pendingStampRemaps']);
    const rect = { x: 1, y: 1, width: 10, height: 10 };
    const select = (data: object) => vm.runInContext('acceptSelection', context)({ rect, computedStyles: {}, ...data });
    select({ source: 'src/App.tsx:3:5', isShift: false });
    select({ source: 'src/App.tsx:3:40', isShift: true });
    select({ source: 'src/App.tsx:3:40', isShift: false, refresh: true, owners: [{ name: 'Box' }] });
    expect(vm.runInContext('selectedSources', context)).toEqual(['src/App.tsx:3:5', 'src/App.tsx:3:40']);
    expect(vm.runInContext('selectedElement.owners', context)).toEqual([{ name: 'Box' }]);
    // A plain click on one of them still selects only that element.
    select({ source: 'src/App.tsx:3:5', isShift: false });
    expect(vm.runInContext('selectedSources', context)).toEqual(['src/App.tsx:3:5']);
  });

  /** The history as code, when a jump landed on this index. The step right after it was undone last. */
  const stackAt = (steps: object[], index: number) => JSON.stringify(steps.map((step, i) => (i > index ? { ...step, undone: steps.length - i } : step)));
  const saved = ['setFileDigest', 'applyTransactionMappings', 'trackStaleStamps', 'pendingStampRemaps', '_styleTimers', '_pendingEdits', 'pinDigest', 'noteVersions', 'foundNotes', 'isFoundPin', 'isPinChanged', 'isReplaced', 'canBeVersion', 'keepMarks', 'pinFile', 'datePins', 'enterVersion', 'sameContent'];
  const moved = (pairs: [number, number][]) => `{ success: true, changedFiles: [{ path: 'src/App.tsx', newDigest: 'd' }], selectionRemaps: [${
    pairs.map(([from, to]) => `{ oldSourceId: 'src/App.tsx:3:${from}', oldHash: '00000000', newHash: '00000000', newCoordinates: { line: 3, column: ${to} } }`).join(', ')}] }`;

  test('a click on the page before it re-renders a save lands on the saved coordinates', () => {
    const context = editor(['normalizePathSlash', 'sameSourceFile', 'parseSource', 'isSourceMatch', 'isSourceSelected', 'savedSource', 'acceptSelection',
      'pageRendered', 'elementsChanged', 'nameSelection', 'otherSaves', 'justSaved', 'selectOnRender', ...saved]);
    const select = (source: string) => {
      vm.runInContext('acceptSelection', context)({ source, isShift: false, rect: {}, computedStyles: {} });
      return vm.runInContext('parseSource(selectedElement.source).column', context);
    };
    select('src/App.tsx:3:5');
    vm.runInContext(`applyTransactionMappings(${moved([[5, 5], [40, 42], [75, 77]])})`, context);
    expect(select('src/App.tsx:3:40')).toBe(42);
    // A second save before the page re-renders: the page still shows the first coordinates.
    vm.runInContext(`applyTransactionMappings(${moved([[5, 5], [42, 44], [77, 79]])})`, context);
    expect(select('src/App.tsx:3:75')).toBe(79);
    // Once the page has re-rendered, its stamps are current and are not translated again.
    vm.runInContext('pageRendered()', context);
    expect(select('src/App.tsx:3:44')).toBe(44);
  });

  test('an agent query waits for the page to show a pending save, so it reads the saved element', async () => {
    const context = editor(['normalizePathSlash', 'sameSourceFile', 'parseSource', 'pageRendered', 'elementsChanged', 'nameSelection', 'otherSaves', 'justSaved', 'selectOnRender', 'agentWaits', 'renderSettled',
      'replyAgent', 'answerAgent', 'savedSource', ...saved]);
    vm.runInContext(`var asked = []; var frameAsk = async (query, payload) => { asked.push(payload.source); return { source: payload.source }; };`, context);
    vm.runInContext(`applyTransactionMappings(${moved([[40, 42]])})`, context);
    const answered = vm.runInContext(`answerAgent({ id: 1, query: 'inspect', payload: { source: 'src/App.tsx:3:42' } })`, context);
    await wait(120);
    // The page may already show the save before the editor hears of it, so nothing is asked yet.
    expect(vm.runInContext('asked', context)).toEqual([]);
    vm.runInContext('pageRendered()', context);
    await answered;
    expect(vm.runInContext('asked', context)).toEqual(['src/App.tsx:3:42']);
    expect(vm.runInContext('sent', context).at(-1)).toMatchObject({ type: 'agent-query-result', id: 1, result: { source: 'src/App.tsx:3:42' } });

    // A save during the wait moves the element again, and another element takes its old place: the request follows it.
    vm.runInContext(`asked = []; applyTransactionMappings(${moved([[42, 44], [30, 42]])})`, context);
    const followed = vm.runInContext(`answerAgent({ id: 2, query: 'inspect', payload: { source: 'src/App.tsx:3:44' } })`, context);
    await wait(60);
    vm.runInContext(`applyTransactionMappings(${moved([[44, 46], [20, 44]])})`, context);
    vm.runInContext('pageRendered()', context);
    await followed;
    expect(vm.runInContext('asked', context)).toEqual(['src/App.tsx:3:46:00000000']);

    // A save during the wait deletes the element, and another one moves into its place: the request fails.
    vm.runInContext(`asked = []; applyTransactionMappings(${moved([[46, 48]])})`, context);
    const deleted = vm.runInContext(`answerAgent({ id: 3, query: 'inspect', payload: { source: 'src/App.tsx:3:48' } })`, context);
    await wait(60);
    vm.runInContext(`applyTransactionMappings({ success: true, changedFiles: [{ path: 'src/App.tsx', newDigest: 'e' }],
      deletedSourceIds: ['src/App.tsx:3:48'], selectionRemaps: [{ oldSourceId: 'src/App.tsx:3:60', oldHash: '00000000', newHash: '00000000', newCoordinates: { line: 3, column: 48 } }] })`, context);
    vm.runInContext('pageRendered()', context);
    await deleted;
    expect(vm.runInContext('asked', context)).toEqual([]);
    expect(vm.runInContext('sent', context).at(-1)).toMatchObject({ id: 3, result: { error: expect.stringMatching(/^INVALID_TARGET/) } });
  });

  test('a relative agent request matches an absolute deletion and follows an absolute move', async () => {
    const context = editor(['normalizePathSlash', 'sameSourceFile', 'parseSource', 'pageRendered', 'elementsChanged', 'nameSelection', 'otherSaves', 'justSaved', 'selectOnRender', 'agentWaits', 'renderSettled',
      'replyAgent', 'answerAgent', 'savedSource', ...saved]);
    const hold = `{ oldSourceId: 'C:/repo/src/App.tsx:3:10', oldHash: '00000000', newHash: 'cccccccc', newCoordinates: { line: 3, column: 12 } }`;
    vm.runInContext(`var asked = []; var frameAsk = async (query, payload) => { asked.push(payload.source); return String(payload.source).indexOf('C:/repo/') === 0 ? { source: payload.source } : null; };
      applyTransactionMappings({ success: true, changedFiles: [{ path: 'C:/repo/src/App.tsx', newDigest: 'd' }], selectionRemaps: [${hold}] });`, context);
    const deleted = vm.runInContext(`answerAgent({ id: 1, query: 'inspect', payload: { source: 'src/App.tsx:3:48', sources: ['src/App.tsx:3:48', 'C:/repo/src/App.tsx:3:48'] } })`, context);
    await wait(60);
    vm.runInContext(`applyTransactionMappings({ success: true, changedFiles: [{ path: 'C:/repo/src/App.tsx', newDigest: 'e' }],
      deletedSourceIds: ['C:/repo/src/App.tsx:3:48'], selectionRemaps: [{ oldSourceId: 'C:/repo/src/App.tsx:3:60', oldHash: '00000000', newHash: '00000000', newCoordinates: { line: 3, column: 48 } }] })`, context);
    vm.runInContext('pageRendered()', context);
    await deleted;
    expect(vm.runInContext('asked', context)).toEqual([]);
    expect(vm.runInContext('sent', context).at(-1)).toMatchObject({ id: 1, result: { error: expect.stringMatching(/deleted/) } });

    vm.runInContext(`asked = []; applyTransactionMappings({ success: true, changedFiles: [{ path: 'C:/repo/src/App.tsx', newDigest: 'f' }], selectionRemaps: [${hold}] });`, context);
    const followed = vm.runInContext(`answerAgent({ id: 2, query: 'inspect', payload: { source: 'src/App.tsx:3:40', sources: ['src/App.tsx:3:40', 'C:/repo/src/App.tsx:3:40'] } })`, context);
    await wait(60);
    vm.runInContext(`applyTransactionMappings({ success: true, changedFiles: [{ path: 'C:/repo/src/App.tsx', newDigest: 'g' }], selectionRemaps: [
      { oldSourceId: 'C:/repo/src/App.tsx:3:40', oldHash: '00000000', newHash: 'aaaaaaaa', newCoordinates: { line: 3, column: 42 } },
      { oldSourceId: 'C:/repo/src/App.tsx:3:30', oldHash: '00000000', newHash: 'bbbbbbbb', newCoordinates: { line: 3, column: 40 } }
    ] })`, context);
    vm.runInContext('pageRendered()', context);
    await followed;
    expect(vm.runInContext('asked', context)).toEqual(['C:/repo/src/App.tsx:3:42:aaaaaaaa']);
  });

  test('an open note survives a save, and the posted request uses the element where it landed', () => {
    const context = editor(['normalizePathSlash', 'sameSourceFile', 'parseSource', 'commentStore', 'canvasComments', 'activeCommentId',
      'draftAnchor', 'loadComments', 'saveComments', 'isPinLost', 'renderComments', 'openNewCommentComposer', 'escapeHtml', ...saved]);
    vm.runInContext(`
      var nodes = [], focused = null;
      var writing = { selectionStart: 4, selectionEnd: 4, focus() { focused = this; }, setSelectionRange(start, end) { this.range = [start, end]; } };
      var textarea = { value: 'Make it blue', focus() {}, addEventListener() {} };
      var box = { children: [], appendChild(child) { child.removed = false; this.children.push(child); } };
      Object.defineProperty(box, 'innerHTML', { set(value) { this.children = []; }, get() { return ''; } });
      function node() {
        const el = { className: '', style: {}, children: [], handlers: {}, isConnected: true,
          classList: { add(name) { el.className += ' ' + name; } },
          appendChild(child) { this.children.push(child); },
          addEventListener() {},
          querySelector(sel) {
            if (sel === '#comment-text-input') return textarea;
            if (sel === '#comment-author-input') return { value: 'Ana' };
            if (sel === '#comment-request-input') return { checked: true };
            return { addEventListener(type, fn) { el.handlers[sel] = fn; } };
          },
          remove() { this.removed = true; },
          contains(target) { return target === writing; } };
        nodes.push(el);
        return el;
      }
      function setTool() {}
      var frameAsk = async () => ({ tag: 'button', className: 'blue' });
      document.createElement = () => node();
      document.activeElement = writing;
      document.getElementById = id => id === 'comments-container' ? box : nodes.filter(item => item.id === id && !item.removed).pop() || null;
      canvasComments = [{ id: 'c_1', x: 1, y: 2, author: 'Ana', text: 'Hi', timestamp: 1 }];
      const drafting = node();
      drafting.id = 'temp-comment-pin';
      drafting.note = 'typing';
      renderComments();
    `, context);
    const kept = vm.runInContext('box.children[box.children.length - 1]', context);
    expect(kept.note).toBe('typing');
    expect(vm.runInContext('focused', context)).toBe(vm.runInContext('writing', context));
    expect(vm.runInContext('writing.range', context)).toEqual([4, 4]);

    vm.runInContext(`
      openNewCommentComposer(10, 20, { source: 'src/App.tsx:3:10', tag: 'button' });
      const open = nodes.filter(item => item.id === 'temp-comment-pin' && !item.removed).pop();
      open.note = 'still typing';
      canvasComments[0].source = 'src/App.tsx:3:80';
      applyTransactionMappings({ success: true, actor: 'external', rewrittenSourceIds: ['src/App.tsx:3:10'], changedFiles: [{ path: 'src/App.tsx', newDigest: 'd' }], selectionRemaps: [
        { oldSourceId: 'src/App.tsx:3:10', oldHash: '00000000', newHash: 'aaaaaaaa', newCoordinates: { line: 3, column: 12 } }
      ] });
    `, context);
    expect(vm.runInContext(`nodes.filter(item => item.id === 'temp-comment-pin' && !item.removed).pop().note`, context)).toBe('still typing');
    expect(vm.runInContext('draftAnchor.source', context)).toBe('src/App.tsx:3:12:aaaaaaaa');
    // Another tab saved a note while this one was being written.
    let stored = JSON.stringify([{ id: 'c_1', x: 1, y: 2, author: 'Ana', text: 'Hi', timestamp: 1 }, { id: 'c_2', x: 3, y: 4, author: 'Bo', text: 'Elsewhere', timestamp: 2 }]);
    context.localStorage = { getItem: () => stored, setItem: (key: string, value: string) => { if (key === 'glide_canvas_comments') stored = value; } };
    vm.runInContext(`nodes.filter(item => item.handlers['#comment-post-btn']).pop().handlers['#comment-post-btn']({ stopPropagation() {} })`, context);
    expect(vm.runInContext('canvasComments[canvasComments.length - 1]', context)).toMatchObject({
      text: 'Make it blue', source: 'src/App.tsx:3:12:aaaaaaaa', digest: 'd', tag: 'button', kind: 'request', changed: true });
    expect(JSON.parse(stored).map((item: { text: string }) => item.text)).toEqual(['Hi', 'Elsewhere', 'Make it blue']);
    delete context.localStorage;

    vm.runInContext(`
      openNewCommentComposer(4, 5, { source: 'src/App.tsx:3:40', tag: 'div' });
      var openedOn = draftAnchor.digest;
      applyTransactionMappings({ success: true, changedFiles: [{ path: 'src/App.tsx', newDigest: 'e' }],
        deletedSourceIds: ['src/App.tsx:3:40'], selectionRemaps: [
          { oldSourceId: 'src/App.tsx:3:70', oldHash: '00000000', newHash: 'bbbbbbbb', newCoordinates: { line: 3, column: 40 } }
        ] });
      textarea.value = 'This one went away';
      nodes.filter(item => item.handlers['#comment-post-btn']).pop().handlers['#comment-post-btn']({ stopPropagation() {} });
    `, context);
    expect(vm.runInContext('canvasComments[canvasComments.length - 1]', context)).toMatchObject({
      source: 'src/App.tsx:3:40', digest: 'd', tag: 'div', gone: true, kind: 'request', reviveDigest: 'd', goneDigest: 'e' });

    // Only a file whose version is not known yet is asked for.
    const askedFor = (source: string) => vm.runInContext(`sent.length = 0; openNewCommentComposer(1, 2, { source: '${source}', tag: 'div' }); [...sent]`, context);
    expect([askedFor('src/App.tsx:3:40'), askedFor('src/Card.tsx:3:40')]).toEqual([[], [{ type: 'get-tree', file: 'src/Card.tsx', background: true }]]);
    expect(vm.runInContext('openedOn', context)).toBe('d');
  });

  test('the reply to a save asks for the list when it names a step the list does not have', () => {
    const context = editor(['normalizePathSlash', 'sameSourceFile', 'parseSource', 'canvasComments', 'draftAnchor', ...saved]);
    const reply = `applyTransactionMappings({ success: true, action: 'edit', changedFiles: [{ path: 'src/App.tsx', newDigest: 'after' }], selectionRemaps: [],
      history: { stack: [{ id: 'first', timestamp: 1 }, { id: 'saved', timestamp: 2 }], currentIndex: 1 } })`;
    const asked = list => vm.runInContext(`{ const sent = []; transport.send = message => sent.push(message.type); ${list}; ${reply}; sent }`, context);
    expect(asked("historyPanel.show([{ id: 'first', timestamp: 1 }, { id: 'saved', timestamp: 2 }], 1)")).toEqual([]);
    expect(asked("historyPanel.show([{ id: 'first', timestamp: 1 }], 0)")).toEqual(['GET_HISTORY']);
  });

  test('undo of a delete restores that request, and a different file or other elements with the same text do not', () => {
    const context = editor(['normalizePathSlash', 'sameSourceFile', 'parseSource', 'canvasComments', 'draftAnchor', ...saved]);
    const anchor = () => vm.runInContext('({ comment: canvasComments[0], draft: draftAnchor })', context);
    vm.runInContext(`
      canvasComments = [{ id: 'c_2', x: 0, y: 0, author: 'Ana', text: 'Blue', timestamp: 2, source: 'src/App.tsx:3:40', tag: 'button', kind: 'request' }];
      draftAnchor = { source: 'src/App.tsx:3:40', tag: 'button' };
      fileDigests.set('src/App.tsx', 'before');
      applyTransactionMappings({ success: true, changedFiles: [{ path: 'src/App.tsx', newDigest: 'deleted' }],
        deletedSourceIds: ['src/App.tsx:3:40'], selectionRemaps: [] });
    `, context);
    expect(anchor()).toMatchObject({
      comment: { source: 'src/App.tsx:3:40', gone: true, reviveDigest: 'before', goneDigest: 'deleted' },
      draft: { source: 'src/App.tsx:3:40', gone: true, reviveDigest: 'before', goneDigest: 'deleted' }
    });

    vm.runInContext(`applyTransactionMappings({ success: true, action: 'undo', changedFiles: [{ path: 'src/App.tsx', newDigest: 'unrelated' }],
      selectionRemaps: [{ oldSourceId: 'src/App.tsx:3:70', oldHash: '00000000', newHash: 'bbbbbbbb', newCoordinates: { line: 3, column: 40 } }] })`, context);
    expect(anchor().comment).toMatchObject({ source: 'src/App.tsx:3:40', gone: true });
    expect(anchor().draft).toMatchObject({ source: 'src/App.tsx:3:40', gone: true });

    vm.runInContext(`applyTransactionMappings({ success: true, action: 'undo', changedFiles: [{ path: 'src/App.tsx', newDigest: 'before~x' }], selectionRemaps: [] })`, context);
    expect([anchor().comment.gone, anchor().draft.gone]).toEqual([true, true]);

    vm.runInContext(`
      historyPanel.show(${stackAt([{ id: 'move' }, { id: 'delete', deletedSourceIds: ['src/App.tsx:3:40'] }], 0)}, 0);
      applyTransactionMappings({ success: true, action: 'undo', changedFiles: [{ path: 'src/App.tsx', newDigest: 'before' }], selectionRemaps: [] });
    `, context);
    expect(anchor().comment.gone).toBeUndefined();
    expect(anchor().comment).toMatchObject({ source: 'src/App.tsx:3:40', reviveDigest: 'before', goneDigest: 'deleted', goneEntry: 'delete', verifiedEntry: 'move' });
    expect(anchor().draft.gone).toBeUndefined();
    expect(anchor().draft.goneEntry).toBe('delete');

    vm.runInContext(`
      historyPanel.moveTo({ stack: ${stackAt([{ id: 'move' }, { id: 'delete' }], 1)}, currentIndex: 1 });
      applyTransactionMappings({ success: true, action: 'redo', changedFiles: [{ path: 'src/App.tsx', newDigest: 'deleted' }], selectionRemaps: [] });
    `, context);
    expect(vm.runInContext('historyPanel.position()', context)).toMatchObject({ stack: [{ id: 'move', undone: undefined }, { id: 'delete', undone: undefined }], currentIndex: 1 });
    expect(anchor().comment).toMatchObject({ source: 'src/App.tsx:3:40', gone: true });
    expect(anchor().draft).toMatchObject({ source: 'src/App.tsx:3:40', gone: true });
  });

  test('undo of a delete in a file that changed since brings that request back where its element is now', () => {
    const context = editor(['normalizePathSlash', 'sameSourceFile', 'parseSource', 'canvasComments', 'draftAnchor', ...saved]);
    const anchor = () => vm.runInContext('({ comment: canvasComments[0], draft: draftAnchor })', context);
    const save = (version: string, rest: string, revived = '[]') => vm.runInContext(
      `applyTransactionMappings({ success: true, changedFiles: [{ path: 'src/App.tsx', newDigest: '${version}', revived: ${revived} }], selectionRemaps: [], ${rest} })`, context);
    vm.runInContext(`
      canvasComments = [{ id: 'c_9', x: 0, y: 0, author: 'Ana', text: 'Blue', timestamp: 2, source: 'src/App.tsx:3:40', tag: 'button', kind: 'request' }];
      draftAnchor = { source: 'src/App.tsx:3:40', tag: 'button' };
      fileDigests.set('src/App.tsx', 'before');
    `, context);
    save('deleted', "deletedSourceIds: ['src/App.tsx:3:40']");
    save('agent', "createdSourceIds: ['src/App.tsx:3:40']");

    // Another element, one of another version, and a save that is no step in History.
    save('merged', "action: 'undo'", "[{ version: 'before', from: '3:70', to: '5:70' }]");
    save('merged', "action: 'undo'", "[{ version: 'agent', from: '3:40', to: '5:40' }]");
    save('merged', "action: 'edit'", "[{ version: 'before', from: '3:40', to: '5:40' }]");
    expect([anchor().comment.gone, anchor().draft.gone]).toEqual([true, true]);

    save('merged', "action: 'undo'", "[{ version: 'before', from: '3:70', to: '5:70' }, { version: 'before', from: '3:40', to: '5:40' }]");
    expect(anchor().comment).toEqual({ id: 'c_9', x: 0, y: 0, author: 'Ana', text: 'Blue', timestamp: 2, source: 'src/App.tsx:5:40', tag: 'button', kind: 'request', digest: 'merged' });
    expect(anchor().draft).toEqual({ source: 'src/App.tsx:5:40', tag: 'button', digest: 'merged' });

    save('again', "action: 'redo', deletedSourceIds: ['src/App.tsx:5:40']");
    expect(anchor()).toMatchObject({ comment: { gone: true, reviveDigest: 'merged' }, draft: { gone: true, reviveDigest: 'merged' } });
  });

  // D deletes the element of the request. A is a change by an agent to another one.
  test.each([
    ['D, A, undo D, redo D, undo D, undo A', ['D', 'A', '-D', '+D', '-D', '-A']],
    ['A, D, undo D, undo A, redo A', ['A', 'D', '-D', '-A', '+A']],
    ['D, A, undo D, redo D, undo D, back to the start', ['D', 'A', '-D', '+D', '-D', 'start']],
  ])('a request stays on its element while changes to others are undone: %s', async (_name, steps) => {
    const root = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'glide-pin-'))), file = path.join(root, 'src/App.tsx');
    try {
      fs.mkdirSync(path.join(root, 'src'));
      fs.writeFileSync(file, 'const App = () => (\n  <main>\n    <p>Body</p>\n    <footer>Foot</footer>\n  </main>\n);\n');
      const history = new HistoryStore(root), ids: Record<string, string> = {};
      const service = new MutationService(root, { onPersist: (diffs, _operations, meta) => history.push({ description: 'Edit', diffs, ...meta }) });
      const context = editor(['normalizePathSlash', 'sameSourceFile', 'parseSource', 'canvasComments', 'draftAnchor', 'historyListed', ...saved]);
      context.version = service.revisions.observe(file, fs.readFileSync(file, 'utf8'));
      vm.runInContext(`
        canvasComments = [{ id: 'c_1', x: 0, y: 0, author: 'Ana', text: 'Blue', timestamp: 1, source: 'src/App.tsx:3:5', tag: 'p', kind: 'request' }];
        draftAnchor = { source: 'src/App.tsx:3:5', tag: 'p' };
        fileDigests.set('src/App.tsx', version);
      `, context);
      for (const step of steps) {
        const code = fs.readFileSync(file, 'utf8'), entry = history.getState().stack.find(({ id }) => id === ids[step.slice(1)]);
        const named = { id: entry?.id ?? '', timestamp: entry?.timestamp ?? 0 };
        const edit = (tag: string, change: { type: 'delete' } | { type: 'text'; value: string }, actor: 'you' | 'agent') => service.execute(step, [{
          operationId: step, filePath: 'src/App.tsx', expectedDigest: service.revisions.observe(file, code), change,
          line: code.split('\n').findIndex(line => line.includes(`<${tag}`)) + 1, column: 5,
        }], actor);
        const result = step === 'D' ? await edit('p', { type: 'delete' }, 'you') : step === 'A' ? await edit('footer', { type: 'text', value: 'Agent' }, 'agent')
          : await service.restoreHistory(String(Math.random()), history, step === 'start' ? -1 : step[0] === '-' ? { undo: named } : { redo: named });
        expect(result.success, result.error).toBe(true);
        const { stack, currentIndex } = history.getState();
        ids[step] = stack.at(-1)!.id;
        Object.assign(context, { stack, currentIndex, reply: { ...result, action: step.length === 1 ? 'edit' : step[0] === '+' ? 'redo' : step === 'start' ? -1 : 'undo' } });
        vm.runInContext('historyPanel.show(stack, currentIndex); applyTransactionMappings(reply)', context);
        const there = fs.readFileSync(file, 'utf8').includes('<p>');
        expect(vm.runInContext('[canvasComments[0], draftAnchor].map(item => [!item.gone, item.source.slice(0, 15)])', context), step).toEqual([[there, 'src/App.tsx:3:5'], [there, 'src/App.tsx:3:5']]);
      }
    } finally { fs.rmSync(root, { recursive: true, force: true }); }
  });

  test.each([
    ['the element itself', 'at80', '3:80', 'aaaaaaaa', false],
    ['another element', 'at80', '3:12', 'aaaaaaaa', true],
    ['other content at its place', 'at80', '3:80', 'bbbbbbbb', true],
    ['its place in another version', 'other', '3:80', 'aaaaaaaa', true],
  ])('a step back past the change that a revived request was checked at names %s', (_name, oldDigest, place, oldHash, gone) => {
    const context = editor(['normalizePathSlash', 'sameSourceFile', 'parseSource', 'canvasComments', 'draftAnchor', 'historyListed', ...saved]);
    vm.runInContext(`
      canvasComments = [{ id: 'c_1', x: 0, y: 0, author: 'Ana', text: 'Blue', timestamp: 1, source: 'src/App.tsx:3:80:aaaaaaaa', tag: 'p', kind: 'request',
        digest: 'at80', reviveDigest: 'at80', goneEntry: 'delete', verifiedEntry: 'move' }];
      draftAnchor = null;
      historyPanel.show(${stackAt([{ id: 'base' }, { id: 'move' }, { id: 'delete' }], 0)}, 0);
      applyTransactionMappings({ success: true, action: 'undo', changedFiles: [{ path: 'src/App.tsx', oldDigest: '${oldDigest}', newDigest: 'before' }], selectionRemaps: [
        { oldSourceId: 'src/App.tsx:${place}', oldHash: '${oldHash}', newHash: '${oldHash}', newCoordinates: { line: ${Number(place[0])}, column: ${Number(place.slice(2))} } }] });
    `, context);
    expect(vm.runInContext('!!canvasComments[0].gone', context)).toBe(gone);
  });

  test('undo past a revived request detaches it, and the same bytes from another delete do not', () => {
    const context = editor(['normalizePathSlash', 'sameSourceFile', 'parseSource', 'canvasComments', 'draftAnchor',
      'historyListed', ...saved]);
    const anchor = () => vm.runInContext('({ comment: canvasComments[0], draft: draftAnchor })', context);
    const stack = (index: number) => stackAt([{ id: 'base' }, { id: 'move' }, { id: 'delete', deletedSourceIds: ['src/App.tsx:3:80'] }], index);
    vm.runInContext(`
      canvasComments = [{ id: 'c_4', x: 0, y: 0, author: 'Ana', text: 'Blue', timestamp: 4, source: 'src/App.tsx:3:80', tag: 'button', kind: 'request' }];
      draftAnchor = { source: 'src/App.tsx:3:80', tag: 'button' };
      fileDigests.set('src/App.tsx', 'at80');
      applyTransactionMappings({ success: true, changedFiles: [{ path: 'src/App.tsx', newDigest: 'deleted' }],
        deletedSourceIds: ['src/App.tsx:3:80'], selectionRemaps: [] });
      historyPanel.show(${stack(2)}, 2);
    `, context);
    expect(anchor().comment).toMatchObject({ source: 'src/App.tsx:3:80', gone: true, reviveDigest: 'at80', goneDigest: 'deleted' });

    vm.runInContext(`
      historyPanel.show(${stack(1)}, 1);
      applyTransactionMappings({ success: true, action: 'undo', changedFiles: [{ path: 'src/App.tsx', newDigest: 'at80' }], selectionRemaps: [] });
    `, context);
    expect(anchor().comment.gone).toBeUndefined();
    expect(anchor().comment).toMatchObject({ source: 'src/App.tsx:3:80', goneEntry: 'delete', verifiedEntry: 'move' });
    expect(anchor().draft.gone).toBeUndefined();
    expect(anchor().draft.goneEntry).toBe('delete');

    // Other steps can lead to the text it was placed on too.
    for (const index of [0, 3, 1]) {
      vm.runInContext(`
        historyPanel.show(${stackAt([{ id: 'base' }, { id: 'move' }, { id: 'delete', deletedSourceIds: ['src/App.tsx:3:80'] }, { id: 'later' }], index)}, ${index});
        applyTransactionMappings({ success: true, action: 'undo', changedFiles: [{ path: 'src/App.tsx', newDigest: 'at80' }], selectionRemaps: [] });
      `, context);
      expect(anchor().comment.gone).toBeUndefined();
    }

    vm.runInContext(`applyTransactionMappings({ success: true, action: 'edit', changedFiles: [{ path: 'src/App.tsx', newDigest: 'deleted' }],
      deletedSourceIds: ['src/App.tsx:3:12'], selectionRemaps: [] })`, context);
    expect(anchor().comment.gone).toBeUndefined();
    expect(anchor().draft.gone).toBeUndefined();

    vm.runInContext(`
      historyPanel.moveTo({ stack: ${stack(0)}, currentIndex: 0 });
      applyTransactionMappings({ success: true, action: 'undo', changedFiles: [{ path: 'src/Other.tsx', newDigest: 'x' }], selectionRemaps: [] });
    `, context);
    expect(anchor().comment.gone).toBeUndefined();

    vm.runInContext(`applyTransactionMappings({ success: true, action: 'undo', changedFiles: [{ path: 'src/App.tsx', newDigest: 'at40' }], selectionRemaps: [] })`, context);
    expect(anchor().comment).toMatchObject({ source: 'src/App.tsx:3:80', gone: true });
    expect(anchor().draft).toMatchObject({ source: 'src/App.tsx:3:80', gone: true });

    vm.runInContext(`
      historyPanel.moveTo({ stack: ${stack(1)}, currentIndex: 1 });
      applyTransactionMappings({ success: true, action: 'redo', changedFiles: [{ path: 'src/App.tsx', newDigest: 'at80' }], selectionRemaps: [] });
    `, context);
    expect(anchor().comment.gone).toBeUndefined();
    expect(anchor().comment.source).toBe('src/App.tsx:3:80');

    vm.runInContext(`
      historyPanel.moveTo({ stack: ${stack(2)}, currentIndex: 2 });
      applyTransactionMappings({ success: true, action: 'redo', changedFiles: [{ path: 'src/App.tsx', newDigest: 'gone-again' }], selectionRemaps: [] });
    `, context);
    expect(anchor().comment).toMatchObject({ source: 'src/App.tsx:3:80', gone: true });
    expect(anchor().draft.gone).toBe(true);

    // A step to the same text with other elements in it is no way back to the element either.
    for (const [index, action] of [[0, 'undo'], [3, 'redo']] as const) {
      const step = (to: number, name: string, digest: string) => vm.runInContext(`historyPanel.moveTo({ stack: ${stackAt([{ id: 'base' }, { id: 'move' }, { id: 'delete', deletedSourceIds: ['src/App.tsx:3:80'] }, { id: 'later' }], to)}, currentIndex: ${to} });
        applyTransactionMappings({ success: true, action: '${name}', changedFiles: [{ path: 'src/App.tsx', newDigest: '${digest}' }], selectionRemaps: [] })`, context);
      step(1, action === 'undo' ? 'redo' : 'undo', 'at80');
      expect(anchor().comment.gone).toBeUndefined();
      step(index, action, 'at80~x');
      expect(anchor().comment.gone).toBe(true);
    }
  });

  test('an undo reply restores a request at its own history position when the history update never arrived', () => {
    const context = editor(['normalizePathSlash', 'sameSourceFile', 'parseSource', 'canvasComments', 'draftAnchor',
      'historyListed', ...saved]);
    const comment = () => vm.runInContext('canvasComments[0]', context);
    const stack = (index: number) => stackAt([{ id: 'base' }, { id: 'move' }, { id: 'delete', deletedSourceIds: ['src/App.tsx:3:80'] }], index);
    vm.runInContext(`
      canvasComments = [{ id: 'c_6', x: 0, y: 0, author: 'Ana', text: 'Blue', timestamp: 6, source: 'src/App.tsx:3:80', tag: 'button', kind: 'request' }];
      fileDigests.set('src/App.tsx', 'at80');
      applyTransactionMappings({ success: true, changedFiles: [{ path: 'src/App.tsx', newDigest: 'deleted' }],
        deletedSourceIds: ['src/App.tsx:3:80'], selectionRemaps: [] });
      historyPanel.show(${stack(2)}, 2);
      applyTransactionMappings({ success: true, action: 'undo', history: { stack: ${stack(1)}, currentIndex: 1 },
        changedFiles: [{ path: 'src/App.tsx', newDigest: 'at80' }], selectionRemaps: [] });
    `, context);
    expect(comment().gone).toBeUndefined();
    expect(comment()).toMatchObject({ source: 'src/App.tsx:3:80', goneEntry: 'delete', verifiedEntry: 'move' });

    // The next edit's reply names no position, so the editor has to remember the one from the undo.
    vm.runInContext(`applyTransactionMappings({ success: true, changedFiles: [{ path: 'src/Other.tsx', newDigest: 'x' }], selectionRemaps: [] })`, context);
    expect(comment().gone).toBeUndefined();
    expect(vm.runInContext('historyPanel.position().currentIndex', context)).toBe(1);

    vm.runInContext(`applyTransactionMappings({ success: true, action: 'undo', history: { stack: ${stack(0)}, currentIndex: 0 },
      changedFiles: [{ path: 'src/App.tsx', newDigest: 'at40' }], selectionRemaps: [] })`, context);
    expect(comment()).toMatchObject({ source: 'src/App.tsx:3:80', gone: true });
  });

  test('a request comes back when only its delete is undone, and goes again with the redo, whatever an agent saved after it', () => {
    const context = editor(['normalizePathSlash', 'sameSourceFile', 'parseSource', 'canvasComments', 'draftAnchor',
      'historyListed', ...saved]);
    const comment = () => vm.runInContext('canvasComments[0]', context);
    const steps = (undone?: number) => JSON.stringify([{ id: 'delete', undone, deletedSourceIds: ['src/App.tsx:3:3'] }, { id: 'agent' }]);
    vm.runInContext(`
      canvasComments = [{ id: 'c_9', x: 0, y: 0, author: 'Ana', text: 'Blue', timestamp: 9, source: 'src/App.tsx:3:3', tag: 'button', kind: 'request' }];
      fileDigests.set('src/App.tsx', 'before');
      applyTransactionMappings({ success: true, changedFiles: [{ path: 'src/App.tsx', newDigest: 'deleted' }],
        deletedSourceIds: ['src/App.tsx:3:3'], selectionRemaps: [] });
      historyPanel.show([{ id: 'delete' }], 0);
      applyTransactionMappings({ success: true, actor: 'agent', changedFiles: [{ path: 'src/Other.tsx', newDigest: 'x' }], selectionRemaps: [] });
      historyPanel.show(${steps()}, 1);
      applyTransactionMappings({ success: true, action: 'undo', history: { stack: ${steps(1)}, currentIndex: 1 },
        changedFiles: [{ path: 'src/App.tsx', newDigest: 'before' }], selectionRemaps: [] });
    `, context);
    expect(comment()).toMatchObject({ source: 'src/App.tsx:3:3', goneEntry: 'delete' });
    expect(comment().gone).toBeUndefined();
    // Another step in the file, with the delete still undone.
    vm.runInContext(`applyTransactionMappings({ success: true, action: 'redo', history: { stack: ${steps(1)}, currentIndex: 1 },
      changedFiles: [{ path: 'src/App.tsx', newDigest: 'agent' }], selectionRemaps: [] })`, context);
    expect(comment().gone).toBeUndefined();
    vm.runInContext(`applyTransactionMappings({ success: true, action: 'redo', history: { stack: ${steps()}, currentIndex: 1 },
      changedFiles: [{ path: 'src/App.tsx', newDigest: 'deleted' }], selectionRemaps: [] })`, context);
    expect(comment()).toMatchObject({ source: 'src/App.tsx:3:3', gone: true });
  });

  test('a jump past the entry that deleted a request detaches it', () => {
    const context = editor(['normalizePathSlash', 'sameSourceFile', 'parseSource', 'canvasComments', 'draftAnchor',
      'historyListed', ...saved]);
    const anchor = () => vm.runInContext('({ comment: canvasComments[0], draft: draftAnchor })', context);
    const stack = (index: number) => stackAt([{ id: 'base' }, { id: 'delete', deletedSourceIds: ['src/App.tsx:3:40'] }, { id: 'other' }], index);
    vm.runInContext(`
      canvasComments = [{ id: 'c_5', x: 0, y: 0, author: 'Ana', text: 'Blue', timestamp: 5, source: 'src/App.tsx:3:40', tag: 'button', kind: 'request' }];
      draftAnchor = { source: 'src/App.tsx:3:40', tag: 'button' };
      fileDigests.set('src/App.tsx', 'alive');
      applyTransactionMappings({ success: true, changedFiles: [{ path: 'src/App.tsx', newDigest: 'deleted' }],
        deletedSourceIds: ['src/App.tsx:3:40'], selectionRemaps: [] });
      historyPanel.show(${stack(1)}, 1);
    `, context);
    expect(anchor().comment).toMatchObject({ source: 'src/App.tsx:3:40', gone: true, reviveDigest: 'alive' });

    vm.runInContext(`
      historyPanel.show(${stack(0)}, 0);
      applyTransactionMappings({ success: true, action: 'undo', changedFiles: [{ path: 'src/App.tsx', newDigest: 'alive' }], selectionRemaps: [] });
    `, context);
    expect(anchor().comment.gone).toBeUndefined();
    expect(anchor().comment).toMatchObject({ source: 'src/App.tsx:3:40', goneEntry: 'delete', verifiedEntry: 'base' });

    vm.runInContext(`
      historyPanel.show(${stack(2)}, 2);
      applyTransactionMappings({ success: true, action: 2, changedFiles: [{ path: 'src/App.tsx', newDigest: 'shifted' }], selectionRemaps: [] });
    `, context);
    expect(anchor().comment).toMatchObject({ source: 'src/App.tsx:3:40', gone: true });
    expect(anchor().draft).toMatchObject({ source: 'src/App.tsx:3:40', gone: true });

    vm.runInContext(`
      historyPanel.show(${stack(0)}, 0);
      applyTransactionMappings({ success: true, action: 0, changedFiles: [{ path: 'src/App.tsx', newDigest: 'alive' }], selectionRemaps: [] });
    `, context);
    expect(anchor().comment.gone).toBeUndefined();
    expect(anchor().comment.source).toBe('src/App.tsx:3:40');

    vm.runInContext(`applyTransactionMappings({ success: true, action: 'edit', changedFiles: [{ path: 'src/App.tsx', newDigest: 'shifted' }],
      deletedSourceIds: ['src/App.tsx:3:12'], selectionRemaps: [] })`, context);
    expect(anchor().comment.gone).toBeUndefined();
    expect(anchor().draft.gone).toBeUndefined();
  });

  test('two open tabs follow the same agent edits once, and keep what the other one saved', () => {
    const note = (id: string, line: number) => ({ id, x: 0, y: 0, author: 'Ana', text: id, timestamp: 1, source: `src/App.tsx:${line}:3`, tag: 'p', kind: 'request' });
    const done = { note: 'Did it', at: 2 };
    const loaded = [note('first', 4), note('second', 5), note('resolved', 6), note('removed', 7)];
    // Since the older tab loaded those, the newer one resolved a request, removed one and added one.
    const current = JSON.stringify([loaded[0], loaded[1], { ...loaded[2], done }, note('added', 8)]);
    // Twice the agent deletes the element on line 4, and the ones below move up into its place.
    const steps = ['one', 'two'].flatMap((id, i) => [
      `applyTransactionMappings(${JSON.stringify({ success: true, transactionId: id, changedFiles: [{ path: 'src/App.tsx', oldDigest: `v${i}`, newDigest: `v${i + 1}` }],
        deletedSourceIds: ['src/App.tsx:4:3'],
        selectionRemaps: [5, 6, 7, 8].map(line => ({ oldSourceId: `src/App.tsx:${line}:3`, oldHash: 'aaaaaaaa', newHash: 'aaaaaaaa', newCoordinates: { line: line - 1, column: 3 } })) })})`,
      `historyPanel.show(${JSON.stringify([{ id: 'base' }, { id: 'one' }, { id: 'two' }].slice(0, i + 2))}, ${i + 1})`,
    ]);
    const expected = [
      { ...loaded[0], gone: true, goneEntry: '', goneDigest: 'v1', reviveDigest: 'v0', digest: 'v0' },
      { ...loaded[1], source: 'src/App.tsx:4:3:aaaaaaaa', gone: true, goneEntry: '', goneDigest: 'v2', reviveDigest: 'v1', digest: 'v1' },
      { ...loaded[2], done, source: 'src/App.tsx:4:3:aaaaaaaa', digest: 'v2' },
      { ...note('added', 8), source: 'src/App.tsx:6:3:aaaaaaaa', digest: 'v2' },
    ];

    // Tabs are separate processes: a lagging one still reads what was saved before the other one's last write.
    for (const lagging of ['', 'older', 'newer']) for (const order of ['older older older older newer newer newer newer',
      'newer newer newer newer older older older older', 'older newer older newer older newer older newer', 'newer older newer older newer older newer older']) {
      if (lagging && order.startsWith(`${lagging} ${lagging}`)) continue;
      let stored = current;
      const tab = (name: string, notes: string) => {
        const context = editor(['normalizePathSlash', 'sameSourceFile', 'parseSource', 'commentStore', 'canvasComments', 'draftAnchor', 'loadComments', 'saveComments',
          'historyListed', ...saved]);
        let seen = current;
        context.localStorage = { getItem: () => (lagging === name ? seen : stored), setItem: (_key: string, value: string) => { seen = stored = value; } };
        context.renderComments = () => {};
        vm.runInContext(`canvasComments = ${notes}`, context);
        const queue = [...steps];
        return () => vm.runInContext(queue.shift()!, context);
      };
      const tabs: Record<string, () => void> = { older: tab('older', JSON.stringify(loaded)), newer: tab('newer', current) };
      order.split(' ').forEach(name => tabs[name]());
      expect(JSON.parse(stored), `${order}, lagging: ${lagging || 'none'}`).toEqual(expected);
    }
  });

  test('resolving a note keeps the ones another tab saved since this one loaded', async () => {
    const note = (id: string) => ({ id, x: 0, y: 0, author: 'Ana', text: id, timestamp: 1, kind: 'request' });
    const steps = { user: `resolveComment('old')`, agent: `answerAgent({ id: 1, query: 'resolve-request', payload: { id: 'old', note: 'Done' } })` };
    for (const [who, step] of Object.entries(steps)) {
      const context = editor(['commentStore', 'canvasComments', 'activeCommentId', 'loadComments', 'saveComments', 'resolveComment', 'agentWaits', 'renderSettled', 'pendingStampRemaps', 'otherSaves', 'answerAgent', 'replyAgent']);
      let stored = JSON.stringify([note('old'), note('new')]);
      context.localStorage = { getItem: () => stored, setItem: (_key: string, value: string) => { stored = value; } };
      context.renderComments = () => {};
      await vm.runInContext(`canvasComments = [${JSON.stringify(note('old'))}]; ${step}`, context);
      expect(JSON.parse(stored).map((item: { id: string; done?: object }) => item.id + (item.done ? ' done' : '')), who).toEqual(who === 'user' ? ['new'] : ['old done', 'new']);
    }
  });

  test('hearing of a step leaves the notes alone, since another tab may have saved some meanwhile', () => {
    const gone = { id: 'gone', x: 0, y: 0, author: 'Ana', text: 'Blue', timestamp: 1, source: 'src/App.tsx:3:40', gone: true, goneEntry: '' };
    const context = editor(['normalizePathSlash', 'sameSourceFile', 'parseSource', 'commentStore', 'canvasComments', 'draftAnchor', 'loadComments', 'saveComments',
      'historyListed', ...saved]);
    const stored = JSON.stringify([gone, { id: 'elsewhere', x: 1, y: 1, author: 'Bo', text: 'Saved meanwhile', timestamp: 2 }]);
    const writes: string[] = [];
    context.localStorage = { getItem: () => stored, setItem: (_key: string, value: string) => writes.push(value) };
    context.renderComments = () => {};
    vm.runInContext(`canvasComments = [${JSON.stringify(gone)}]; historyPanel.show([{ id: 'delete', deletedSourceIds: ['src/App.tsx:3:40'] }], 0)`, context);
    expect(writes).toEqual([]);
  });

  test('a request deleted while its history went unheard stays attached at the steps before the delete', () => {
    const context = editor(['normalizePathSlash', 'sameSourceFile', 'parseSource', 'canvasComments', 'draftAnchor', 'historyListed', ...saved]);
    const comment = () => vm.runInContext('canvasComments[0]', context);
    const stack = [{ id: 'base' }, { id: 'other file' }, { id: 'delete', deletedSourceIds: ['src/App.tsx:3:40'] }, { id: 'later' }];
    // A history step's reply names the steps by id only.
    const jump = (index: number, path: string, newDigest: string) => vm.runInContext(`applyTransactionMappings(${JSON.stringify({ success: true, action: index,
      history: { stack: JSON.parse(stackAt(stack.map(({ id }) => ({ id })), index)), currentIndex: index }, changedFiles: [{ path, newDigest }], selectionRemaps: [] })})`, context);
    vm.runInContext(`
      canvasComments = [{ id: 'c_7', x: 0, y: 0, author: 'Ana', text: 'Blue', timestamp: 7, source: 'src/App.tsx:3:40', tag: 'button', kind: 'request' }];
      fileDigests.set('src/App.tsx', 'alive');
      applyTransactionMappings({ success: true, changedFiles: [{ path: 'src/App.tsx', newDigest: 'deleted' }], deletedSourceIds: ['src/App.tsx:3:40'], selectionRemaps: [] });
      historyPanel.show(${JSON.stringify(stack)}, 3);
    `, context);
    expect(comment()).toMatchObject({ gone: true, goneEntry: '' });

    jump(0, 'src/App.tsx', 'alive');
    expect(comment().gone).toBeUndefined();
    expect(comment()).toMatchObject({ goneEntry: 'delete', verifiedEntry: 'base' });
    jump(1, 'src/Other.tsx', 'x');
    expect(comment().gone).toBeUndefined();
    jump(3, 'src/App.tsx', 'deleted');
    expect(comment().gone).toBe(true);
  });

  test('a restored request is tied to its own delete, not to an earlier one at the same place', () => {
    const context = editor(['normalizePathSlash', 'sameSourceFile', 'parseSource', 'canvasComments', 'draftAnchor', 'historyListed', ...saved]);
    const comment = () => vm.runInContext('canvasComments[0]', context);
    const step = (id: string, before: string, after: string, deleted: string[] = []) => ({ id, diffs: [{ file: 'src/App.tsx', before, after }], deletedSourceIds: deleted });
    // A span is put before the button and takes its place, then goes again. Only the step after that deletes the button.
    const stack = [step('base', '', '<button>'), step('insert span', '<button>', '<span><button>'),
      step('delete span', '<span><button>', '<button>', ['src/App.tsx:3:40']), step('delete button', '<button>', '', ['src/App.tsx:3:40']),
      step('insert link', '', '<a>')];
    const jump = (index: number, changedFiles: object[]) => vm.runInContext(`applyTransactionMappings(${JSON.stringify({ success: true, action: index,
      history: { stack: JSON.parse(stackAt(stack.map(({ id }) => ({ id })), index)), currentIndex: index }, changedFiles, selectionRemaps: [] })})`, context);
    vm.runInContext(`
      canvasComments = [{ id: 'c_8', x: 0, y: 0, author: 'Ana', text: 'Blue', timestamp: 8, source: 'src/App.tsx:3:40', tag: 'button', kind: 'request' }];
      fileDigests.set('src/App.tsx', 'alive');
      applyTransactionMappings({ success: true, changedFiles: [{ path: 'src/App.tsx', newDigest: 'deleted' }], deletedSourceIds: ['src/App.tsx:3:40'], selectionRemaps: [] });
    `, context);
    // Reconnected after another tab took the delete back: the step it is on deleted something else at that place.
    vm.runInContext(`historyPanel.show(${JSON.stringify(stack)}, 2)`, context);

    jump(0, [{ path: 'src/App.tsx', newDigest: 'alive' }]);
    expect(comment().gone).toBeUndefined();
    expect(comment().goneEntry).toBe('delete button');
    jump(2, []);
    expect(comment().gone).toBeUndefined();
    jump(3, [{ path: 'src/App.tsx', newDigest: 'deleted' }]);
    expect(comment().gone).toBe(true);
  });

  test('undo of a delete keeps a revived comment at its restored coordinate instead of remapping it with a shifted sibling', () => {
    const context = editor(['normalizePathSlash', 'sameSourceFile', 'parseSource', 'canvasComments', 'draftAnchor',
      'historyListed', ...saved]);
    vm.runInContext(`
      canvasComments = [
        { id: 'c_revive', x: 0, y: 0, author: 'Ana', text: 'Was deleted', timestamp: 1, source: 'src/App.tsx:3:40', tag: 'button', kind: 'request' },
        { id: 'c_sibling', x: 10, y: 0, author: 'Ana', text: 'Sibling', timestamp: 2, source: 'src/App.tsx:3:70', tag: 'span' }
      ];
      draftAnchor = { source: 'src/App.tsx:3:40', tag: 'button' };
      fileDigests.set('src/App.tsx', 'before');
      historyPanel.show([{ id: 'base' }, { id: 'delete' }], 1);
      applyTransactionMappings({
        success: true,
        changedFiles: [{ path: 'src/App.tsx', newDigest: 'deleted' }],
        deletedSourceIds: ['src/App.tsx:3:40'],
        selectionRemaps: [{ oldSourceId: 'src/App.tsx:3:70', oldHash: '00000000', newHash: 'bbbbbbbb', newCoordinates: { line: 3, column: 40 } }]
      });
    `, context);
    expect(vm.runInContext('canvasComments', context)).toMatchObject([
      { id: 'c_revive', gone: true, source: 'src/App.tsx:3:40', reviveDigest: 'before' },
      { id: 'c_sibling', source: 'src/App.tsx:3:40:bbbbbbbb' },
    ]);

    vm.runInContext(`
      historyPanel.show(${stackAt([{ id: 'base' }, { id: 'delete' }], 0)}, 0);
      applyTransactionMappings({
        success: true,
        action: 'undo',
        changedFiles: [{ path: 'src/App.tsx', newDigest: 'before' }],
        createdSourceIds: ['src/App.tsx:3:40'],
        selectionRemaps: [{ oldSourceId: 'src/App.tsx:3:40', oldHash: 'bbbbbbbb', newHash: '00000000', newCoordinates: { line: 3, column: 70 } }]
      });
    `, context);
    const comments = vm.runInContext('canvasComments', context);
    expect(comments[0].gone).toBeUndefined();
    expect(comments[0].source).toBe('src/App.tsx:3:40');
    expect(comments[1].source).toBe('src/App.tsx:3:70:00000000');
    expect(vm.runInContext('draftAnchor.gone', context)).toBeUndefined();
    expect(vm.runInContext('draftAnchor.source', context)).toBe('src/App.tsx:3:40');
    expect([comments[0].verifiedEntry, vm.runInContext('draftAnchor.verifiedEntry', context)]).toEqual(['base', 'base']);
  });

  test('a request whose place is from another version of the file is detached, for the agent and on the canvas', async () => {
    const context = editor(['normalizePathSlash', 'sameSourceFile', 'parseSource', 'commentStore', 'canvasComments', 'activeCommentId', 'draftAnchor', 'otherSaves', 'setTreelessDigest',
      'leaveVersion', 'loadComments', 'saveComments', 'isPinLost', 'renderComments', 'agentWaits', 'renderSettled', 'replyAgent', 'answerAgent', 'dropReferences', ...saved]);
    vm.runInContext(`
      function flushLiveEdits() {}
      const node = () => ({ className: '', style: {}, isConnected: true, classList: { add(name) { this.names = (this.names || []).concat(name); } }, appendChild() {}, addEventListener() {} });
      var pins = [];
      const box = { set innerHTML(value) { pins = []; }, appendChild(pin) { pins.push(pin); } };
      document.createElement = node;
      document.getElementById = id => (id === 'comments-container' ? box : null);
      const saveFrom = (oldDigest, newDigest) => applyTransactionMappings({ success: true, changedFiles: [{ path: 'src/App.tsx', oldDigest, newDigest }], selectionRemaps: [
        { oldSourceId: 'src/App.tsx:9:1', oldHash: '', newHash: '', newCoordinates: { line: 9, column: 1 } }] });
      const shown = async () => { await null; await null; return pins.map(pin => (pin.classList.names || []).includes('detached')); };
      const listed = async () => { await answerAgent({ id: 1, query: 'requests', payload: {} }); return sent.at(-1).result.requests.map(item => [item.source, item.tag, item.className, item.detached]); };
      var asked = 0, during = () => {};
      // Whatever is asked for, there is some element at that place.
      frameAsk = async () => { asked++; during(); return { tag: 'div', className: 'imposter' }; };
      fileDigests.set('src/App.tsx', 'one');
      canvasComments = [{ id: 'c_1', x: 0, y: 0, author: 'Ana', text: 'Blue', timestamp: 2, source: 'src/App.tsx:3:10', digest: 'one', tag: 'button', kind: 'request' }];
      renderComments();
    `, context);
    const there = [['src/App.tsx:3:10', 'div', 'imposter', false]], lost = [['src/App.tsx:3:10', 'button', null, true]];
    expect([await vm.runInContext('shown()', context), await vm.runInContext('listed()', context)]).toEqual([[false], there]);

    // The editor missed the save that led to "two".
    vm.runInContext(`saveFrom('two', 'three'); asked = 0`, context);
    expect([await vm.runInContext('shown()', context), await vm.runInContext('listed()', context), vm.runInContext('asked', context)]).toEqual([[true], lost, 0]);
    vm.runInContext(`setTreelessDigest('src/App.tsx', 'one')`, context);
    expect([await vm.runInContext('shown()', context), await vm.runInContext('listed()', context)]).toEqual([[false], there]);
    vm.runInContext(`setTreelessDigest('src/App.tsx', 'four')`, context);
    expect(await vm.runInContext('shown()', context)).toEqual([true]);

    // Another text says nothing about the element. The same text again does: its elements are other ones.
    vm.runInContext(`const marked = async () => { const rows = await listed(); return [rows[0][3], sent.at(-1).result.requests[0].changed]; }`, context);
    expect(await vm.runInContext('marked()', context)).toEqual([true, false]);
    vm.runInContext('canvasComments = [{ ...canvasComments[0], changed: true }]', context);
    expect(await vm.runInContext('marked()', context)).toEqual([true, true]);
    vm.runInContext('canvasComments = [{ ...canvasComments[0], changed: false }]', context);
    vm.runInContext(`setTreelessDigest('src/App.tsx', 'one~x')`, context);
    expect([await vm.runInContext('shown()', context), await vm.runInContext('marked()', context)]).toEqual([[true], [true, true]]);
    // Nothing takes the mark away again: after a restart the server can call that version "one" too.
    vm.runInContext(`setTreelessDigest('src/App.tsx', 'one')`, context);
    expect([await vm.runInContext('shown()', context), await vm.runInContext('marked()', context)]).toEqual([[true], [false, true]]);
    const unmark = 'canvasComments = canvasComments.map(item => ({ ...item, changed: false }));';
    vm.runInContext(unmark, context);
    // Here other elements get that text while the page is asked.
    vm.runInContext(`during = () => { during = () => {}; setTreelessDigest('src/App.tsx', 'one~x'); }`, context);
    expect(await vm.runInContext('marked()', context)).toEqual([true, true]);

    // The place stays the same while the page is asked, but the version does not.
    vm.runInContext(`setTreelessDigest('src/App.tsx', 'one'); ${unmark} during = () => { during = () => {}; saveFrom('two', 'three'); }`, context);
    expect(await vm.runInContext('listed()', context)).toEqual(lost);

    // The first request is answered before the version changes, and the second one after it.
    vm.runInContext(`
      setTreelessDigest('src/App.tsx', 'one');
      canvasComments = [canvasComments[0], { ...canvasComments[0], id: 'c_2', source: 'src/App.tsx:5:10' }];
      frameAsk = async (query, { source }) => {
        if (source === 'src/App.tsx:5:10') { await new Promise(resolve => setTimeout(resolve)); saveFrom('two', 'three'); }
        return { tag: 'div', className: 'imposter' };
      };
    `, context);
    expect(await vm.runInContext('listed()', context)).toEqual([...lost, ['src/App.tsx:5:10', 'button', null, true]]);
    // The same, but the text comes back with other elements in it. Drawing the pins asks the page too: that is over before the agent asks.
    vm.runInContext(`frameAsk = async () => ({ tag: 'div', className: 'imposter' })`, context);
    await new Promise(resolve => setTimeout(resolve, 5));
    vm.runInContext(`
      setTreelessDigest('src/App.tsx', 'one');
      let replaced = false;
      frameAsk = async (query, { source }) => {
        if (source === 'src/App.tsx:5:10' && !replaced) { replaced = true; await new Promise(resolve => setTimeout(resolve)); setTreelessDigest('src/App.tsx', 'one~x'); }
        return { tag: 'div', className: 'imposter' };
      };
    `, context);
    await vm.runInContext('listed()', context);
    expect(vm.runInContext('sent.at(-1).result.requests.map(item => [item.detached, item.changed])', context)).toEqual([[true, true], [true, true]]);

    // A page that just opened does not know the version of the file. It comes after the first request is answered, and is the one of both notes.
    vm.runInContext(`
      ${unmark}
      canvasComments = canvasComments.map(item => ({ ...item, digest: 'one' }));
      canvasComments.forEach(item => foundNotes.set(item.id, 'one'));
      fileDigests.clear();
      renderComments();
    `, context);
    expect(await vm.runInContext('shown()', context)).toEqual([true, true]);
    vm.runInContext(`
      let known = false;
      frameAsk = async (query, { source }) => {
        if (source === 'src/App.tsx:5:10' && !known) { known = true; await new Promise(resolve => setTimeout(resolve)); setTreelessDigest('src/App.tsx', 'one'); }
        return { tag: 'div', className: 'imposter' };
      };
    `, context);
    await vm.runInContext('listed()', context);
    expect(vm.runInContext('sent.at(-1).result.requests.map(item => [item.detached, item.changed])', context)).toEqual([[false, false], [false, false]]);
    vm.runInContext('foundNotes.clear()', context);

    // A save changes the element where it is. An answer from before that is asked for again, also when the version comes back.
    vm.runInContext(`
      setTreelessDigest('src/App.tsx', 'one');
      ${unmark}
      const both = canvasComments;
      canvasComments = [both[0]];
      // The page tells how many saves it has seen. Drawing the pins asks it too.
      var seen = 0, saving = false, upcoming = [];
      const saveNext = () => {
        if (saving || !upcoming.length) return;
        saving = true;
        upcoming.shift().forEach(next => { seen++; saveFrom(getFileDigest('src/App.tsx'), next); });
        saving = false;
      };
      frameAsk = async () => { const className = 'after ' + seen; saveNext(); return { tag: 'p', className }; };
    `, context);
    const after = (saves: number) => [['src/App.tsx:3:10', 'p', 'after ' + saves, false]];
    vm.runInContext(`upcoming = [['two']]`, context);
    expect(await vm.runInContext('listed()', context)).toEqual(after(1));
    vm.runInContext(`upcoming = [['one', 'two']]`, context);
    expect(await vm.runInContext('listed()', context)).toEqual(after(3));
    // One that is saved again each time it is asked for is still on the page, but every answer about it is from before a save.
    vm.runInContext(`upcoming = Array(50).fill(['two'])`, context);
    expect(await vm.runInContext('listed()', context)).toEqual([['src/App.tsx:3:10', 'button', null, false]]);
    // The save comes after the first request was answered.
    vm.runInContext(`
      canvasComments = both.map(item => ({ ...item, digest: 'two' }));
      seen = 0;
      upcoming = [['one']];
      frameAsk = async (query, { source }) => {
        const className = 'after ' + seen;
        if (source === 'src/App.tsx:5:10') { await new Promise(resolve => setTimeout(resolve)); saveNext(); }
        return { tag: 'p', className };
      };
    `, context);
    expect((await vm.runInContext('listed()', context)).map((item: string[]) => item[2])).toEqual(['after 1', 'after 1']);

    // The version changes while the first one is asked for, and is back before the reply. That answer was about another version.
    vm.runInContext(`
      setTreelessDigest('src/App.tsx', 'one');
      const tick = () => new Promise(resolve => setTimeout(resolve));
      var first = 0, changed;
      const change = new Promise(resolve => { changed = resolve; });
      frameAsk = async (query, { source }) => {
        if (source === 'src/App.tsx:5:10') { await change; await tick(); setTreelessDigest('src/App.tsx', 'one'); return { tag: 'p', className: 'second' }; }
        if (first++) return { tag: 'button', className: 'first' };
        await tick();
        saveFrom('two', 'three');
        changed();
        return { tag: 'div', className: 'imposter' };
      };
    `, context);
    expect(await vm.runInContext('listed()', context)).toEqual([['src/App.tsx:3:10', 'button', 'first', false], ['src/App.tsx:5:10', 'p', 'second', false]]);
  });

  test('a pin that a save moves is looked for where the page still has its element', async () => {
    const context = editor(['normalizePathSlash', 'sameSourceFile', 'parseSource', 'commentStore', 'canvasComments', 'activeCommentId', 'draftAnchor',
      'loadComments', 'saveComments', 'isPinLost', 'renderComments', ...saved]);
    vm.runInContext(`
      const node = () => ({ className: '', style: {}, isConnected: true, classList: { add() {} }, appendChild() {}, addEventListener() {} });
      document.createElement = node;
      document.getElementById = id => (id === 'comments-container' ? node() : null);
      var asked = [];
      frameAsk = async (query, { source }) => { asked.push(source); return { tag: 'button', className: '' }; };
      canvasComments = [{ id: 'c_1', x: 0, y: 0, author: 'Ana', text: 'Blue', timestamp: 2, source: 'src/App.tsx:3:10', tag: 'button', kind: 'request' }];
      applyTransactionMappings({ success: true, changedFiles: [{ path: 'src/App.tsx', oldDigest: 'one', newDigest: 'two' }], selectionRemaps: [
        { oldSourceId: 'src/App.tsx:3:10', oldHash: 'ab12', newHash: 'ab12', newCoordinates: { line: 4, column: 10 } }] });
    `, context);
    expect(vm.runInContext('canvasComments[0].source', context)).toBe('src/App.tsx:4:10:ab12');
    expect(vm.runInContext('asked', context)).toEqual(['src/App.tsx:3:10']);
  });

  test('the agent and the user can both see that another program changed what a request is pinned to', async () => {
    const context = editor(['activeCommentId', 'normalizePathSlash', 'sameSourceFile', 'parseSource', 'commentStore', 'canvasComments', 'draftAnchor',
      'loadComments', 'saveComments', 'isPinLost', 'renderComments', 'pageRendered', 'elementsChanged', 'nameSelection', 'otherSaves', 'justSaved', 'selectOnRender', 'agentWaits', 'renderSettled', 'replyAgent', 'answerAgent', ...saved]);
    vm.runInContext(`
      const node = () => ({ style: {}, isConnected: true, marks: [], classList: { add(name) { this.marks.push(name); }, marks: [] }, appendChild(child) { drawn.push(child); }, addEventListener() {} });
      var drawn = [];
      document.createElement = node;
      document.getElementById = id => (id === 'comments-container' ? node() : null);
      var frameAsk = async () => ({ tag: 'em', className: 'other' });
      const pin = id => ({ id, x: 0, y: 0, author: 'Ana', text: 'Blue', timestamp: 2, source: 'src/App.tsx:3:' + id, tag: 'button', kind: 'request' });
      canvasComments = [pin('10'), pin('40')];
      const same = column => ({ oldSourceId: 'src/App.tsx:3:' + column, oldHash: 'ab12', newHash: 'cd34', newCoordinates: { line: 3, column } });
      applyTransactionMappings({ success: true, actor: 'external', changedFiles: [{ path: 'src/App.tsx', oldDigest: 'one', newDigest: 'two' }],
        rewrittenSourceIds: ['src/App.tsx:3:10'], selectionRemaps: [same(10), same(40)] });
      pageRendered();
    `, context);
    await vm.runInContext(`answerAgent({ id: 1, query: 'requests', payload: {} })`, context);
    expect(vm.runInContext('sent.at(-1).result.requests', context)).toMatchObject([
      { id: '10', tag: 'button', className: null, detached: false, changed: true }, { id: '40', tag: 'em', className: 'other', detached: false, changed: false }]);
    expect(vm.runInContext(`drawn.filter(item => (item.className || '').startsWith('comment-pin')).slice(-2).map(item => [item.title || '', item.classList.marks])`, context))
      .toEqual([['Its element may be another one now', ['detached']], ['', []]]);
  });

  test('a listed request follows a save that lands while the page is asked, and a deleted one stays detached', async () => {
    const context = editor(['normalizePathSlash', 'sameSourceFile', 'parseSource', 'commentStore', 'canvasComments', 'draftAnchor',
      'loadComments', 'saveComments', 'isPinLost', 'renderComments', 'pageRendered', 'elementsChanged', 'nameSelection', 'otherSaves', 'justSaved', 'selectOnRender', 'agentWaits', 'renderSettled', 'replyAgent', 'answerAgent', ...saved]);
    vm.runInContext(`
      var lookups = [], asked = [];
      document.getElementById = id => { lookups.push(id); return null; };
      function req(id, column) {
        return { id: id, x: 0, y: 0, author: 'Ana', text: 'Blue', timestamp: 2, source: 'src/App.tsx:3:' + column, tag: 'button', kind: 'request' };
      }
      var frameAsk = async (query, payload) => { asked.push(payload && payload.source); return { tag: 'div', className: 'imposter' }; };
    `, context);
    vm.runInContext('lookups = []; pageRendered()', context);
    expect(vm.runInContext('lookups[0]', context)).toBe('comments-container');

    vm.runInContext(`
      canvasComments = [req('c_2', 40)];
      draftAnchor = { source: 'src/App.tsx:3:40', tag: 'button' };
      applyTransactionMappings({ success: true, changedFiles: [{ path: 'src/App.tsx', newDigest: 'e' }], deletedSourceIds: ['src/App.tsx:3:40'], selectionRemaps: [] });
      asked = [];
    `, context);
    await vm.runInContext(`answerAgent({ id: 4, query: 'requests', payload: {} })`, context);
    expect(vm.runInContext('asked', context)).toEqual([]);
    expect(vm.runInContext('canvasComments[0]', context)).toMatchObject({ source: 'src/App.tsx:3:40', gone: true });
    expect(vm.runInContext('draftAnchor', context)).toMatchObject({ source: 'src/App.tsx:3:40', gone: true });
    expect(vm.runInContext('sent.at(-1).result.requests[0]', context)).toMatchObject({ source: 'src/App.tsx:3:40', detached: true, className: null });

    vm.runInContext(`
      pageRendered();
      canvasComments = [req('c_3', 10)];
      draftAnchor = { source: 'src/App.tsx:3:10', tag: 'p' };
      asked = [];
      var moves = 0;
      frameAsk = async (query, payload) => {
        asked.push(payload.source);
        if (moves++ === 0) {
          applyTransactionMappings({ success: true, changedFiles: [{ path: 'src/App.tsx', newDigest: 'f' }], selectionRemaps: [
            { oldSourceId: 'src/App.tsx:3:10', oldHash: '00000000', newHash: 'aaaaaaaa', newCoordinates: { line: 3, column: 12 } }
          ] });
          pageRendered();
          return { tag: 'p', className: 'old' };
        }
        return { tag: 'p', className: 'new' };
      };
    `, context);
    await vm.runInContext(`answerAgent({ id: 5, query: 'requests', payload: {} })`, context);
    expect(vm.runInContext('asked', context)).toEqual(['src/App.tsx:3:10', 'src/App.tsx:3:12:aaaaaaaa']);
    expect(vm.runInContext('draftAnchor.source', context)).toBe('src/App.tsx:3:12:aaaaaaaa');
    expect(vm.runInContext('sent.at(-1).result.requests[0]', context)).toMatchObject({
      source: 'src/App.tsx:3:12:aaaaaaaa', className: 'new', detached: false });

    vm.runInContext(`
      pageRendered();
      canvasComments = [req('c_4', 40)];
      asked = [];
      frameAsk = async (query, payload) => {
        asked.push(payload.source);
        applyTransactionMappings({ success: true, changedFiles: [{ path: 'src/App.tsx', newDigest: 'g' }],
          deletedSourceIds: ['src/App.tsx:3:40'], selectionRemaps: [
            { oldSourceId: 'src/App.tsx:3:70', oldHash: '00000000', newHash: 'bbbbbbbb', newCoordinates: { line: 3, column: 40 } }
          ] });
        return { tag: 'div', className: 'imposter' };
      };
    `, context);
    await vm.runInContext(`answerAgent({ id: 6, query: 'requests', payload: {} })`, context);
    expect(vm.runInContext('asked', context)).toEqual(['src/App.tsx:3:40']);
    expect(vm.runInContext('canvasComments[0]', context)).toMatchObject({ source: 'src/App.tsx:3:40', gone: true });
    expect(vm.runInContext('sent.at(-1).result.requests[0]', context)).toMatchObject({ source: 'src/App.tsx:3:40', detached: true, className: null });

    vm.runInContext(`
      pageRendered();
      canvasComments = [req('c_5', 10)];
      frameAsk = async () => { canvasComments = commentStore.resolve(canvasComments, 'c_5', 'done', 9); return { tag: 'p', className: 'x' }; };
    `, context);
    await vm.runInContext(`answerAgent({ id: 7, query: 'requests', payload: {} })`, context);
    expect(vm.runInContext('sent.at(-1).result.requests', context)).toEqual([]);

    vm.runInContext(`
      pageRendered();
      var started = 0, release;
      var gate = new Promise(resolve => { release = resolve; });
      frameAsk = async () => { started++; await gate; return { tag: 'div', className: 'blue' }; };
      canvasComments = [req('c_a', 10), req('c_b', 20)];
    `, context);
    const pending = vm.runInContext(`answerAgent({ id: 8, query: 'requests', payload: {} })`, context);
    await wait(50);
    expect(vm.runInContext('started', context)).toBe(2);
    vm.runInContext('release()', context);
    await pending;
    expect(vm.runInContext('sent.at(-1).result.requests.map(item => item.id)', context)).toEqual(['c_a', 'c_b']);

    vm.runInContext(`
      pageRendered();
      var step = 0;
      asked = [];
      canvasComments = [req('c_m', 10)];
      frameAsk = async (query, payload) => {
        asked.push(payload.source);
        step++;
        canvasComments[0] = Object.assign({}, canvasComments[0], { source: 'src/App.tsx:3:' + (10 + step) });
        return { tag: 'p', className: 'moving' };
      };
    `, context);
    await vm.runInContext(`answerAgent({ id: 9, query: 'requests', payload: {} })`, context);
    expect(vm.runInContext('asked', context)).toEqual(['src/App.tsx:3:10', 'src/App.tsx:3:11', 'src/App.tsx:3:12']);
    expect(vm.runInContext('sent.at(-1).result.requests[0]', context)).toMatchObject({ source: 'src/App.tsx:3:13', detached: true, className: null });

    // A finishes, then changes while B is still in flight. The change is outside A's own inspect, so the reply has to look again.
    vm.runInContext(`
      pageRendered();
      var pendingA = [], pendingB = [];
      asked = [];
      frameAsk = async (query, payload) => {
        asked.push(payload.source);
        if (payload.source === 'src/App.tsx:3:10') await new Promise(resolve => pendingA.push(resolve));
        else if (payload.source === 'src/App.tsx:3:20') await new Promise(resolve => pendingB.push(resolve));
        return { tag: 'button', className: payload.source };
      };
      canvasComments = [req('c_a', 10), req('c_b', 20)];
    `, context);
    const sibling = vm.runInContext(`answerAgent({ id: 10, query: 'requests', payload: {} })`, context);
    await wait(50);
    expect(vm.runInContext('pendingA.length === 1 && pendingB.length === 1', context)).toBe(true);
    vm.runInContext('pendingA[0]()', context);
    await wait(50);
    vm.runInContext(`canvasComments[0] = Object.assign({}, canvasComments[0], { source: 'src/App.tsx:3:11' }); pendingB[0]()`, context);
    await sibling;
    expect(vm.runInContext('asked', context)).toEqual(['src/App.tsx:3:10', 'src/App.tsx:3:20', 'src/App.tsx:3:11']);
    expect(vm.runInContext('sent.at(-1).result.requests[0]', context)).toMatchObject({ id: 'c_a', source: 'src/App.tsx:3:11', className: 'src/App.tsx:3:11', detached: false });

    vm.runInContext(`
      pageRendered();
      pendingA = []; pendingB = [];
      asked = [];
      canvasComments = [req('c_a', 10), req('c_b', 20)];
    `, context);
    const resolvedSibling = vm.runInContext(`answerAgent({ id: 11, query: 'requests', payload: {} })`, context);
    await wait(50);
    vm.runInContext('pendingA[0]()', context);
    await wait(50);
    vm.runInContext(`canvasComments = commentStore.resolve(canvasComments, 'c_a', 'done', 9); pendingB[0]()`, context);
    await resolvedSibling;
    expect(vm.runInContext('asked', context)).toEqual(['src/App.tsx:3:10', 'src/App.tsx:3:20']);
    expect(vm.runInContext('sent.at(-1).result.requests.map(item => item.id)', context)).toEqual(['c_b']);

    // B is reinspected. While that waits, A changes. The reply is taken after that wait, so it cannot keep A's old row.
    vm.runInContext(`
      pageRendered();
      var release = null;
      asked = [];
      frameAsk = async (query, payload) => {
        asked.push(payload.source);
        if (payload.source === 'src/App.tsx:3:20') canvasComments[1] = Object.assign({}, canvasComments[1], { source: 'src/App.tsx:3:21' });
        else if (payload.source === 'src/App.tsx:3:21') await new Promise(resolve => { release = resolve; });
        return { tag: 'button', className: payload.source === 'src/App.tsx:3:12' ? 'new-a' : 'kept' };
      };
      canvasComments = [req('c_a', 10), req('c_b', 20)];
    `, context);
    const duringRecheck = vm.runInContext(`answerAgent({ id: 12, query: 'requests', payload: {} })`, context);
    let releaseReady = false;
    for (let i = 0; i < 40 && !releaseReady; i++) {
      await wait(25);
      releaseReady = vm.runInContext('typeof release === "function"', context);
    }
    expect(releaseReady).toBe(true);
    vm.runInContext(`canvasComments[0] = Object.assign({}, canvasComments[0], { source: 'src/App.tsx:3:12' }); release()`, context);
    await duringRecheck;
    expect(vm.runInContext('asked', context)).toContain('src/App.tsx:3:12');
    expect(vm.runInContext('sent.at(-1).result.requests.find(item => item.id === "c_a")', context)).toMatchObject({ source: 'src/App.tsx:3:12', className: 'new-a', detached: false });
    expect(vm.runInContext('sent.at(-1).result.requests.find(item => item.id === "c_b").source', context)).toBe('src/App.tsx:3:21');

    vm.runInContext(`
      pageRendered();
      release = null;
      asked = [];
      canvasComments = [req('c_a', 10), req('c_b', 20)];
    `, context);
    const resolvedDuringRecheck = vm.runInContext(`answerAgent({ id: 13, query: 'requests', payload: {} })`, context);
    releaseReady = false;
    for (let i = 0; i < 40 && !releaseReady; i++) {
      await wait(25);
      releaseReady = vm.runInContext('typeof release === "function"', context);
    }
    expect(releaseReady).toBe(true);
    vm.runInContext(`canvasComments = commentStore.resolve(canvasComments, 'c_a', 'done', 9); release()`, context);
    await resolvedDuringRecheck;
    expect(vm.runInContext('sent.at(-1).result.requests.map(item => item.id)', context)).toEqual(['c_b']);
  });

  test('a duplicate is selected once the page shows it', () => {
    const context = editor(['pageRendered', 'elementsChanged', 'nameSelection', 'otherSaves', 'justSaved', 'pendingStampRemaps', 'selectOnRender']);
    vm.runInContext(`var posted = [];
      document.getElementById = () => ({ contentWindow: { postMessage: message => posted.push(message) } });
      selectOnRender = 'src/App.tsx:3:60';
      pageRendered(); pageRendered();`, context);
    expect(vm.runInContext('posted', context)).toEqual([{ type: 'glide:select-element-by-id', id: 'src/App.tsx:3:60' }]);
  });

  test('after a save that moved elements, the page is told which one is selected', () => {
    const context = editor(['pageRendered', 'elementsChanged', 'nameSelection', 'otherSaves', 'justSaved', 'pendingStampRemaps', 'selectOnRender']);
    const posted = (code: string) => JSON.parse(vm.runInContext(`posted = []; ${code}; pageRendered(); JSON.stringify(posted)`, context));
    vm.runInContext(`var posted = [];
      document.getElementById = () => ({ contentWindow: { postMessage: message => posted.push(message) } });
      selectedElement = { source: 'src/App.tsx:4:3:ab12' }; selectedSources = ['src/App.tsx:5:3:cd34', 'src/App.tsx:4:3:ab12']`, context);
    const moved = `pendingStampRemaps = [{ oldSourceId: 'src/App.tsx:5:3', newCoordinates: { line: 4, column: 3 } }]`;
    // A framework that rebuilt the elements finds the selection by its old line, where the next element is now.
    expect(posted(moved)).toEqual([{ type: 'glide:select-element-by-id', id: 'src/App.tsx:4:3:ab12', refresh: true, lost: false,
      others: ['src/App.tsx:5:3:cd34', 'src/App.tsx:4:3:ab12'], owners: { 'src/App.tsx:5:3:cd34': [], 'src/App.tsx:4:3:ab12': [] } }]);
    expect(posted('')).toEqual([]);
    // A copy added on the same line moves no line, but a framework may give it the selected one's element.
    expect(posted('elementsChanged = true')).toHaveLength(1);
    expect(posted('')).toEqual([]);
    expect(posted(`${moved}; selectOnRender = 'src/App.tsx:9:3'`)).toEqual([{ type: 'glide:select-element-by-id', id: 'src/App.tsx:9:3' }]);
    // A drawn object is found again by its id.
    expect(posted(`${moved}; selectedElement.workspaceId = 'ws-1'`)).toEqual([]);
    expect(posted(`${moved}; selectedElement = null`)).toEqual([]);
  });

  test('a save that moves no stamp leaves the page stamps alone', () => {
    const context = editor(['normalizePathSlash', 'sameSourceFile', 'parseSource', 'isSourceMatch', 'isSourceSelected', 'savedSource', 'acceptSelection',
      'pageRendered', 'elementsChanged', 'nameSelection', 'otherSaves', 'justSaved', 'selectOnRender', ...saved]);
    // A class edit on its own line: nothing moves, so the page never re-renders its stamps, and none may be rewritten.
    vm.runInContext(`applyTransactionMappings(${moved([[5, 5], [40, 40]])})`, context);
    vm.runInContext('acceptSelection', context)({ source: 'src/App.tsx:3:40', isShift: false, rect: {}, computedStyles: {} });
    expect(vm.runInContext('selectedElement.source', context)).toBe('src/App.tsx:3:40');
    // A later save that moves an element the first one left in place still translates its stamp.
    vm.runInContext(`applyTransactionMappings(${moved([[5, 5], [40, 42]])})`, context);
    vm.runInContext('acceptSelection', context)({ source: 'src/App.tsx:3:40', isShift: false, rect: {}, computedStyles: {} });
    expect(vm.runInContext('parseSource(selectedElement.source).column', context)).toBe(42);
  });

  test('page messages after a re-render wait until the server has reported every save, then run in order', () => {
    const context = editor(['holdPageMessage', 'releasePageMessages', 'heldPageMessages', 'releasedRender', 'syncId', 'holdTimer']);
    const run = (code: string) => vm.runInContext(code, context);
    run(`
      const replayed = [], timers = [];
      let connected = true, inFlight = 0;
      transport.pending = () => inFlight;
      transport.send = message => { if (connected) sent.push(message); return connected; };
      var setTimeout = callback => timers.push(callback) - 1, clearTimeout = id => { delete timers[id]; };
      function onPageMessage(event) { if (!holdPageMessage(event)) replayed.push(event.data.type.slice(6) + (event.data.source ? ' ' + event.data.source : '')); }
      const page = (type, extra) => onPageMessage({ data: { type: 'glide:' + type, ...extra } });
      const took = () => replayed.splice(0);`);
    // Before the page re-renders, a click carries the old stamps, which every save the editor heard of has moved on.
    run(`page('overlay', { source: 'App.tsx:3:40' }); page('dom-tree', { rendered: false })`);
    expect(run('took()')).toEqual(['overlay App.tsx:3:40', 'dom-tree']);

    run(`page('dom-tree', { rendered: true }); page('overlay', { source: 'App.tsx:3:42' }); page('text-edited', { source: 'App.tsx:3:42' }); page('element-hovered')`);
    expect(run('[took(), sent]')).toEqual([['element-hovered'], [{ type: 'sync', requestId: 1 }]]);
    // The next render can show a later save, so it waits for an answer of its own, with what follows it.
    run(`page('dom-tree', { rendered: true }); page('overlay', { source: 'App.tsx:3:44' }); releasePageMessages()`);
    expect(run('[took(), sent.length]')).toEqual([['dom-tree', 'overlay App.tsx:3:42', 'text-edited App.tsx:3:42'], 2]);
    // A lost answer must not hold them for good.
    run('timers.forEach(callback => callback())');
    expect(run('took()')).toEqual(['dom-tree', 'overlay App.tsx:3:44']);
    expect(run('[took(), heldPageMessages.length]')).toEqual([[], 0]);

    // Without a connection nobody answers. Only an edit that is on its way is worth waiting for.
    run(`connected = false; page('dom-tree', { rendered: true })`);
    expect(run('took()')).toEqual(['dom-tree']);
    run(`inFlight = 1; page('dom-tree', { rendered: true })`);
    expect(run('took()')).toEqual([]);
  });

  test('a style edit still waiting to be sent follows a save that moved its element', async () => {
    const context = editor([...styleNames.filter(name => name !== '_styleTimers'), ...saved]);
    vm.runInContext(`
      selectedElement = { source: 'src/App.tsx:3:40' };
      sendStylePropsChange(selectedElement.source, { backgroundColor: '#222222' });
      applyTransactionMappings(${moved([[5, 5], [40, 42]])});`, context);
    await wait(300);
    expect(vm.runInContext('sent', context).map((m: any) => m.column)).toEqual([42]);
  });

  test('a follow-up style edit after a save remaps onto the existing coalesced timer', async () => {
    const context = editor([...styleNames.filter(name => name !== '_styleTimers'), ...saved]);
    vm.runInContext(`
      selectedElement = { source: 'src/App.tsx:3:40' };
      sendStylePropsChange(selectedElement.source, { color: '#111111' });
      applyTransactionMappings(${moved([[5, 5], [40, 42]])});
      selectedElement = { source: 'src/App.tsx:3:42:00000000' };
      sendStylePropsChange(selectedElement.source, { backgroundColor: '#222222' });`, context);
    await wait(300);
    const sent = vm.runInContext('sent', context);
    expect(sent).toHaveLength(1);
    expect(sent[0].column).toBe(42);
    expect(sent[0].change.value).toEqual({ color: '#111111', backgroundColor: '#222222' });
  });

  test('pointer gestures hold style commits until pointerup flushes one merged edit', async () => {
    const context = editor([...styleNames, 'activePointerGesture', 'flushDeferredStyleTimers']);
    vm.runInContext(`
      activePointerGesture = true;
      selectedElement = { source: 'src/App.tsx:3:5' };
      sendStylePropsChange(selectedElement.source, { opacity: '0.4' });
      sendStylePropsChange(selectedElement.source, { opacity: '0.85' });`, context);
    await wait(220);
    expect(vm.runInContext('sent', context)).toHaveLength(0);
    vm.runInContext(`
      activePointerGesture = false;
      flushDeferredStyleTimers();`, context);
    await wait(50);
    const sent = vm.runInContext('sent', context);
    expect(sent).toHaveLength(1);
    expect(sent[0].change.value).toEqual({ opacity: '0.85' });
  });

  test('undo and redo refresh the digest under every spelling of the file, so the next edit can save', () => {
    const context = editor(['normalizePathSlash', 'sameSourceFile', 'parseSource', ...saved]);
    vm.runInContext(`
      sourceFileAliases.set('src/App.svelte', 'C:/project/src/App.svelte');
      sourceFileAliases.set('C:/project/src/App.svelte', 'C:/project/src/App.svelte');
      fileDigests.set('src/App.svelte', 'before'); fileDigests.set('C:/project/src/App.svelte', 'before');
      applyTransactionMappings({ success: true, action: 'undo', changedFiles: [{ path: 'C:\\\\project\\\\src\\\\App.svelte', newDigest: 'after' }] });`, context);
    expect(vm.runInContext(`fileDigests.get('src/App.svelte')`, context)).toBe('after');
    expect(vm.runInContext(`fileDigests.get('C:/project/src/App.svelte')`, context)).toBe('after');
  });

  test('a resolved owner stack replaces the selection source and ignores a stale reply', () => {
    const context = editor(['applyResolvedSource', 'resolveSeq', 'pendingResolve']);
    vm.runInContext(`
      const panels = [];
      function drawOverlay() {}
      layers.follow = source => { panels.push(source); };
      selectedElement = { source: 'css-1', owners: [{ name: 'App' }], tagName: 'div' };
      selectedSources = ['css-1'];
      selectedComputedSource = 'css-1';
      selectionSnapshots.set('css-1', { tagName: 'div' });
      pendingResolve = { id: 2, source: 'css-1' };
      applyResolvedSource({ success: true, requestId: 1, stamp: 'app/page.tsx:4:1' });
    `, context);
    expect(vm.runInContext('selectedElement.source', context)).toBe('css-1');
    vm.runInContext(`applyResolvedSource({ success: true, requestId: 2, stamp: 'app/page.tsx:6:7', digest: 'd', hash: 'h' })`, context);
    expect(vm.runInContext('selectedElement.source', context)).toBe('app/page.tsx:6:7');
    expect(vm.runInContext('ownerProofs.get("app/page.tsx:6:7")', context)).toEqual({ digest: 'd', hash: 'h' });
    expect(vm.runInContext('selectedSources[0]', context)).toBe('app/page.tsx:6:7');
    expect(vm.runInContext('selectedElement.tagName', context)).toBe('div');
    expect(vm.runInContext('selectionSnapshots.has("css-1")', context)).toBe(false);
    expect(vm.runInContext('selectionSnapshots.has("app/page.tsx:6:7")', context)).toBe(true);
    expect(vm.runInContext('panels', context)).toEqual(['app/page.tsx:6:7']);
  });

  test('the color popup reads a swatch color the browser reports as rgb()', () => {
    const context = editor(['createColorPopup']);
    expect(vm.runInContext(`createColorPopup({}).cssColorToHex('rgb(255, 0, 0)')`, context)).toBe('#ff0000');
  });
});

describe('served scripts', () => {
  // A template literal drops the backslash of an escape it does not know: `/\d+/` reaches the browser as `/d+/`.
  test.each([
    ['packages/overlay/src/editor-html.ts', 'return `', '  `;'],
  ])('no backslash escape in the %s template is silently dropped', (file, start, end) => {
    const lines = fs.readFileSync(file, 'utf8').split('\n');
    const from = lines.findIndex(line => line.trim() === start.trim());
    const to = lines.findIndex((line, index) => index > from && line === end);
    expect(from).toBeGreaterThan(-1);
    expect(to).toBeGreaterThan(from);
    const dropped = lines.slice(from, to).flatMap((line, index) =>
      [...line.matchAll(/(\\+)([sdwSDWbB.()+*?^|/[\]{}-])/g)].filter(m => m[1].length % 2 === 1).map(() => `${from + index + 1}: ${line.trim()}`));
    expect(dropped).toEqual([]);
  });

  const bridges: [string, () => string][] = [
    ['vite bridge', () => buildBridgeScript('data-gl-source', 'data-glide-hover', 'data-glide-selected', 5)],
    ['server bridge', () => buildGlideBridgeInlineScript(DEFAULT_CONFIG).replace(/^<script[^>]*>/, '').replace(/<\/script>$/, '')],
  ];

  /** Runs a bridge against one stamped element; returns the posted messages and registered listeners. */
  function runBridge(code: string, text: string) {
    const messages: any[] = [], listeners: Record<string, Function[]> = {}, observers: Function[] = [], frames: Function[] = [];
    const on = (type: string, fn: Function) => { (listeners[type] ||= []).push(fn); };
    const attributes = new Map([['data-gl-source', 'src/App.tsx:10:5']]);
    const el: any = {
      nodeType: 1, tagName: 'DIV', className: 'box', childNodes: [{ nodeType: 3, textContent: text }], children: [], parentNode: null,
      getAttribute: (name: string) => attributes.get(name) ?? null, hasAttribute: (name: string) => attributes.has(name),
      setAttribute: (name: string, value: string) => attributes.set(name, value), removeAttribute: (name: string) => attributes.delete(name),
      closest: (selector: string) => (/contenteditable|data-glide-bridge/.test(selector) ? null : el),
      getBoundingClientRect: () => ({ left: 10, top: 10, right: 110, bottom: 50, width: 100, height: 40 }),
    };
    const window: any = {
      __glide_initialized__: false, get top() { return {}; }, parent: { postMessage: (data: any) => messages.push(data) },
      addEventListener: on, removeEventListener: () => {}, getComputedStyle: () => ({}), getSelection: () => null,
    };
    const stamped = [el];
    const document: any = {
      head: { appendChild: () => {} }, createElement: () => ({ id: '', textContent: '', appendChild: () => {} }),
      addEventListener: on, removeEventListener: () => {}, readyState: 'complete', referrer: 'http://localhost:5173/',
      documentElement: { setAttribute: () => {}, removeAttribute: () => {}, hasAttribute: () => false },
      body: { children: [el], firstElementChild: el }, querySelector: () => null,
      querySelectorAll: (selector: string) => (selector === '[data-gl-source]' ? stamped : []),
      elementFromPoint: () => el, createRange: () => ({ selectNodeContents() {} }),
    };
    const requestAnimationFrame = (fn: Function) => frames.push(fn);
    const MutationObserver = class { constructor(fn: Function) { observers.push(fn); } observe() {} disconnect() {} };
    // Timers wait for flush(), as in a browser: the static freeze polls on one until the page is quiet.
    const timers: Function[] = [];
    const context = vm.createContext({ window, document, setTimeout: (fn: any) => { timers.push(fn); return null; }, clearTimeout: () => {},
      setInterval: () => 1, clearInterval: () => {}, requestAnimationFrame, cancelAnimationFrame: () => {}, MutationObserver, Math, String, console, URL });
    Object.assign(window, { window, document, requestAnimationFrame, cancelAnimationFrame: () => {}, MutationObserver });
    vm.runInContext(code, context);
    const flush = () => { frames.splice(0).forEach(fn => fn(0)); timers.splice(0).forEach(fn => fn()); };
    const click = () => (listeners.pointerdown || listeners.mousedown || []).forEach(listener => listener({ target: el, shiftKey: false,
      ctrlKey: false, metaKey: false, button: 0, clientX: 20, clientY: 20, pointerId: 1, preventDefault() {}, stopPropagation() {} }));
    const ask = (data: object) => listeners.message.forEach(fn => fn({ source: window.parent, origin: 'http://localhost:5173', data }));
    return { messages, listeners, el, observers, flush, click, stamped, ask };
  }

  test.each(bridges)('the %s keeps the selection when a remount after a save moves its stamp', (_name, script) => {
    const { messages, observers, el, flush, click, stamped } = runBridge(script(), 'Box');
    click();
    flush();
    messages.length = 0;
    // Svelte remounts the component: the node is replaced, and the save moved its stamp two columns on.
    const attributes = new Map([['data-gl-source', 'src/App.tsx:10:7']]);
    const remounted = { ...el, isConnected: true, getAttribute: (name: string) => attributes.get(name) ?? null,
      hasAttribute: (name: string) => attributes.has(name), setAttribute: (name: string, value: string) => attributes.set(name, value),
      removeAttribute: (name: string) => attributes.delete(name) };
    el.isConnected = false;
    stamped.splice(0, 1, remounted);
    observers.forEach(fn => fn([{ type: 'childList', target: remounted }]));
    flush();
    expect(messages.some(m => m.type === 'glide:clear-selection')).toBe(false);
    expect(messages.filter(m => m.type === 'glide:overlay' && !m.isHover).map(m => m.source)).toContain('src/App.tsx:10:7');
  });

  test.each(bridges)('the %s reports a re-render before it re-reports the selection', (_name, script) => {
    const { messages, observers, el, flush, click } = runBridge(script(), 'Box');
    click();
    flush();
    messages.length = 0;
    observers.forEach(fn => fn([{ type: 'attributes', attributeName: 'data-gl-source', target: el }]));
    flush();
    const kinds = messages.map(m => (m.type === 'glide:overlay' && !m.isHover ? 'selection' : m.type));
    expect(kinds).toContain('glide:dom-tree');
    expect(kinds).toContain('selection');
    expect(kinds.indexOf('glide:dom-tree')).toBeLessThan(kinds.indexOf('selection'));
    expect(messages.find(m => m.type === 'glide:dom-tree').rendered).toBe(true);
  });

  // Until it hears of the render, the editor takes a report for the lines from before the save, and moves it once more.
  test.each(bridges)('the %s reports a re-render before the frame loop or a scroll reports the element on its new line', (_name, script) => {
    for (const cause of ['moved', 'scrolled']) {
      const { messages, observers, listeners, el, flush, click } = runBridge(script(), 'Box');
      click();
      flush();
      messages.length = 0;
      // Vue updates the element in place: a new stamp, and a new position on the page.
      el.setAttribute('data-gl-source', 'src/App.tsx:9:5');
      observers.forEach(fn => fn([{ type: 'attributes', attributeName: 'data-gl-source', target: el }]));
      if (cause === 'moved') el.getBoundingClientRect = () => ({ left: 10, top: 90, right: 110, bottom: 130, width: 100, height: 40 });
      else listeners.scroll.forEach(fn => fn({}));
      flush();
      const seen = messages.filter(m => m.type === 'glide:dom-tree' || m.source === 'src/App.tsx:9:5');
      expect([seen[0].type, seen[0].rendered], cause).toEqual(['glide:dom-tree', true]);
      expect(messages.filter(m => m.type === 'glide:dom-tree'), cause).toHaveLength(1);
    }
  });

  test.each(bridges)('the %s reports a re-render at once during a text edit, and after a drag, before the result', (_name, script) => {
    for (const gesture of ['glide:inline-text-edit', 'glide:element-drag-end']) {
      const { messages, observers, listeners, el, flush, click } = runBridge(script(), 'Box');
      const handlers: Record<string, Function> = {};
      const style = { getPropertyValue: () => '', getPropertyPriority: () => '', setProperty() {}, removeProperty() {} };
      Object.assign(el, { textContent: 'Box', style, focus() {}, addEventListener: (type: string, fn: Function) => { handlers[type] = fn; }, removeEventListener() {} });
      const pointer = (type: string, at: number) => listeners[type].forEach(fn => fn({ type, target: el, clientX: at, clientY: at, pointerId: 1, button: 0, buttons: 1,
        preventDefault() {}, stopPropagation() {} }));
      click();
      flush();
      if (gesture === 'glide:inline-text-edit') pointer('dblclick', 20); else pointer('pointermove', 60);
      messages.length = 0;
      el.setAttribute('data-gl-source', 'src/App.tsx:9:5');
      observers.forEach(fn => fn([{ type: 'attributes', attributeName: 'data-gl-source', target: el }]));
      flush();
      listeners.scroll.forEach(fn => fn({}));
      const seen = () => messages.filter(m => m.type === 'glide:dom-tree' || m.source === 'src/App.tsx:9:5').map(m => [m.type, m.rendered ?? m.refresh]);
      // The outline follows an element being typed in; in a drag it follows the pointer.
      const early = gesture === 'glide:inline-text-edit' ? [['glide:dom-tree', true], ['glide:element-selected', true], ['glide:overlay', true]] : [];
      expect(seen(), gesture).toEqual(early);
      if (gesture === 'glide:inline-text-edit') { el.textContent = 'Typed'; handlers.blur(); } else pointer('pointerup', 60);
      // Ending either one changes the element's own attributes, so the page looks at the selection again.
      observers.forEach(fn => fn([{ type: 'attributes', attributeName: 'style', target: el }]));
      flush();
      expect(seen().slice(0, early.length || 2), gesture).toEqual(early.length ? early : [['glide:dom-tree', true], [gesture, undefined]]);
      expect(seen().filter(([type]) => type === gesture), gesture).toHaveLength(1);
      expect(seen(), gesture).toContainEqual(['glide:overlay', true]);
    }
  });

  test.each(bridges)('the %s lets a click that ends a text edit win over the selection from before a re-render', (_name, script) => {
    const { messages, observers, listeners, el, flush, click, stamped, ask } = runBridge(script(), 'Box');
    const handlers: Record<string, Function> = {};
    const element = (source: string) => {
      const attributes = new Map([['data-gl-source', source]]);
      return { ...el, getAttribute: (name: string) => attributes.get(name) ?? null, hasAttribute: (name: string) => attributes.has(name),
        setAttribute: (name: string, value: string) => attributes.set(name, value), removeAttribute: (name: string) => attributes.delete(name),
        textContent: 'Text', style: {}, focus() {}, addEventListener: (type: string, fn: Function) => { handlers[type] = fn; }, removeEventListener() {} };
    };
    const text = element('src/App.tsx:12:5');
    text.closest = (selector: string) => (/contenteditable|data-glide-bridge/.test(selector) ? null : text);
    stamped.push(text);
    for (const listener of listeners.dblclick) listener({ target: text, clientX: 20, clientY: 20, preventDefault() {}, stopPropagation() {} });
    flush();
    messages.length = 0;
    // Its line moved, but not its place on the page, so nothing reported it.
    text.setAttribute('data-gl-source', 'src/App.tsx:11:5');
    observers.forEach(fn => fn([{ type: 'attributes', attributeName: 'data-gl-source', target: text }]));
    flush();
    expect(messages.filter(m => m.type === 'glide:dom-tree' || m.type === 'glide:overlay')).toEqual([]);
    const reports = () => messages.filter(m => m.type === 'glide:dom-tree' || (m.type === 'glide:overlay' && !m.isHover)).map(m => m.source ?? m.type);
    click();
    expect(reports()).toEqual(['glide:dom-tree', 'src/App.tsx:10:5']);
    // The editor answers the re-render with the selection it had then.
    ask({ type: 'glide:select-element-by-id', id: 'src/App.tsx:11:5', refresh: true, others: ['src/App.tsx:11:5'] });
    expect(reports()).toEqual(['glide:dom-tree', 'src/App.tsx:10:5']);
    // An answer to a later re-render counts: the editor has heard of the click by then.
    handlers.blur();
    observers.forEach(fn => fn([{ type: 'attributes', attributeName: 'data-gl-source', target: el }]));
    flush();
    messages.length = 0;
    ask({ type: 'glide:select-element-by-id', id: 'src/App.tsx:11:5', refresh: true, others: ['src/App.tsx:11:5'] });
    expect(reports()).toEqual(['src/App.tsx:11:5']);
  });

  test.each(bridges)('the %s does not report a class-only change as a re-render of the source', (_name, script) => {
    const { messages, observers, el, flush, click } = runBridge(script(), 'Box');
    click();
    flush();
    messages.length = 0;
    // The editor's optimistic preview changes classes, and Tailwind's CSS update swaps a <style>, before the save reaches the page.
    const style = { nodeType: 1, hasAttribute: () => false, querySelector: () => null };
    observers.forEach(fn => fn([{ type: 'attributes', attributeName: 'class', target: el },
      { type: 'childList', target: el, addedNodes: [style], removedNodes: [] }]));
    flush();
    expect(messages.filter(m => m.type === 'glide:dom-tree').every(m => !m.rendered)).toBe(true);
    messages.length = 0;
    // A remount adds stamped elements: that is a re-render.
    const section = { nodeType: 1, hasAttribute: () => false, querySelector: (selector: string) => (selector === '[data-gl-source]' ? el : null) };
    observers.forEach(fn => fn([{ type: 'childList', target: el, addedNodes: [section], removedNodes: [] }]));
    flush();
    expect(messages.filter(m => m.type === 'glide:dom-tree').some(m => m.rendered)).toBe(true);
    messages.length = 0;
    // React deletes the first of several boxes by reusing the nodes in place and removing the last one:
    // no stamp changes and nothing is added, but a stamped element is removed.
    observers.forEach(fn => fn([{ type: 'childList', target: el, addedNodes: [], removedNodes: [section] }]));
    flush();
    expect(messages.filter(m => m.type === 'glide:dom-tree').some(m => m.rendered)).toBe(true);
  });

  test.each(bridges)('the %s keeps the space between edited text and the page text next to it', (_name, script) => {
    const edit = (text: string, typed: string, next: string) => {
      const { messages, listeners, el } = runBridge(script(), text);
      const handlers: Record<string, Function> = {};
      Object.assign(el, { textContent: text, style: {}, focus() {}, blur() { handlers.blur?.(); },
        addEventListener: (type: string, fn: Function) => { handlers[type] = fn; }, removeEventListener() {},
        nextSibling: { nodeType: 3, nodeValue: next } });
      for (const listener of listeners.dblclick || []) listener({ target: el, clientX: 20, clientY: 20, preventDefault() {}, stopPropagation() {} });
      el.textContent = typed;
      handlers.blur?.();
      return messages.find(m => m.type === 'glide:inline-text-edit')?.value;
    };
    expect(edit('Hello ', 'Welcome', 'world')).toBe('Welcome ');
    expect(edit('Hello ', 'Welcome', ' world')).toBe('Welcome');
    expect(edit('Hello', 'Welcome', 'world')).toBe('Welcome');
  });

  test.each(bridges)('the %s keeps the letter s in layer text', (_name, script) => {
    const { messages } = runBridge(script(), 'Responsive  box');
    expect(messages.find(m => m.type === 'glide:dom-tree').tree[0].text).toBe('Responsive box');
  });

  test.each(bridges)('the %s marks its repeated selection reports as refreshes', (_name, script) => {
    const { messages, listeners, el } = runBridge(script(), 'Box');
    const pointerdown = { target: el, shiftKey: false, ctrlKey: false, metaKey: false, button: 0, clientX: 20, clientY: 20, pointerId: 1,
      preventDefault() {}, stopPropagation() {} };
    for (const listener of listeners.pointerdown || listeners.mousedown || []) listener(pointerdown);
    const clicked = messages.filter(m => m.type === 'glide:overlay' && !m.isHover);
    expect(clicked.length).toBeGreaterThan(0);
    expect(clicked.every(m => !m.refresh)).toBe(true);
    messages.length = 0;
    for (const listener of listeners.scroll || []) listener({});
    const refreshed = messages.filter(m => m.type === 'glide:overlay' && !m.isHover);
    expect(refreshed.length).toBeGreaterThan(0);
    expect(refreshed.every(m => m.refresh === true)).toBe(true);
  });
});

describe('text edits', () => {
  const theme = loadTailwindTheme(os.tmpdir());
  const jsx = (code: string, value: string) =>
    transformJSXBatch(code, [{ line: 1, column: code.indexOf('<p') + 1, change: { type: 'text', value } }], { theme }).code;
  const template = (file: string, code: string, line: number, column: number, value: string) =>
    transformTemplateBatch(file, code, [{ line, column, change: { type: 'text', value } }], theme).code;

  test('a space typed at the end of the text does not stick to the next value', () => {
    expect(jsx('const A = () => <p>Typed </p>;', 'Typed h')).toBe('const A = () => <p>Typed h</p>;');
    expect(template('A.vue', '<template>\n  <p>Typed </p>\n</template>\n', 2, 3, 'Typed h')).toBe('<template>\n  <p>Typed h</p>\n</template>\n');
    expect(template('A.svelte', '<p>Typed </p>\n', 1, 1, 'Typed h')).toBe('<p>Typed h</p>\n');
    expect(template('A.astro', '<p>Typed </p>\n', 1, 1, 'Typed h')).toBe('<p>Typed h</p>\n');
    expect(template('index.html', '<p> Typed</p>\n', 1, 1, 'Typed')).toBe('<p>Typed</p>\n');
  });

  test('a space between the text and a sibling element is kept', () => {
    expect(jsx('const A = () => <p>Hello <b>x</b></p>;', 'Welcome')).toBe('const A = () => <p>Welcome <b>x</b></p>;');
    expect(template('A.vue', '<template>\n  <p>Hello <b>x</b></p>\n</template>\n', 2, 3, 'Welcome'))
      .toBe('<template>\n  <p>Welcome <b>x</b></p>\n</template>\n');
    expect(template('A.svelte', '<p><b>x</b> Hello</p>\n', 1, 1, 'Welcome')).toBe('<p><b>x</b> Welcome</p>\n');
  });

  test('line breaks around the text are kept as formatting', () => {
    expect(jsx('const A = () => <p>\n  Hello\n</p>;', 'Bye')).toBe('const A = () => <p>\n  Bye\n</p>;');
    expect(template('A.vue', '<template>\n  <p>\n    Hello\n  </p>\n</template>\n', 2, 3, 'Bye'))
      .toBe('<template>\n  <p>\n    Bye\n  </p>\n</template>\n');
    expect(template('A.svelte', '<p>\n  Hello\n</p>\n', 1, 1, 'Bye')).toBe('<p>\n  Bye\n</p>\n');
    expect(template('index.html', '<p>\n  Hello\n</p>\n', 1, 1, 'Bye')).toBe('<p>\n  Bye\n</p>\n');
  });
});

describe('branch publish dialog regressions', () => {
  test('finalize keeps the checked-out branch label and publish disables while in flight and reports errors in the modal', () => {
    const html = getEditorHTML();
    const finalizeStart = html.search(/message\.action === ['"]finalize['"]/);
    const publishStart = html.search(/message\.action === ['"]publish['"]/);
    const finalizeBlock = finalizeStart >= 0 && publishStart > finalizeStart ? html.slice(finalizeStart, publishStart) : '';
    expect(finalizeBlock).not.toContain('activeBranch = null');
    expect(finalizeBlock).not.toMatch(/nameLabel\.textContent = ['"]main['"]/);
    expect(finalizeBlock).toContain('publish-branch-label');
    expect(html).toContain('if (publishBtn && publishBtn.disabled) return;');
    expect(html).toMatch(/publishBtn\.disabled = true;\s*publishBtn\.textContent = ['"]Pushing…['"]/);
    expect(html).toMatch(/if \(message\.action === ['"]publish['"]\) \{/);
    expect(html).toMatch(/link\.textContent = message\.error \|\| ['"]Failed to publish branch\.['"]/);
  });
});

describe('theme color picker regressions', () => {
  test('color popup preserves picked theme token name on Apply and accepts non-hex CSS colors', () => {
    const html = getEditorHTML();
    expect(html).toContain('id="color-popup-hex" type="text" maxlength="64"');
    expect(html).toContain('_applyColorToTarget(_cpToken.value, _cpToken.name)');
    expect(html).toMatch(/showToast\(['"]error['"], ['"]Enter a token name and value['"]\)/);
  });
});
