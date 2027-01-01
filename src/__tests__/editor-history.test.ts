import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import type { HistoryEntry } from '../../packages/core/src/index.js';
import { createHistory } from '../../packages/overlay/src/editor/history.js';
import { declarations, listener, option, run } from './editor-script.js';
import { FakeElement, fakeDocument } from './fake-dom.js';

const NOW = 1_700_000_000_000;

beforeEach(() => { vi.useFakeTimers({ now: NOW }); });
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });

const entry = (id: string, description = id, minutesAgo = 0, more: Partial<HistoryEntry> = {}): HistoryEntry =>
  ({ id, description, timestamp: NOW - minutesAgo * 60_000, diffs: [], actor: 'you', ...more });

function setup() {
  const dom = { panel: new FakeElement('div'), list: new FakeElement('div'), toggle: new FakeElement('button'), back: new FakeElement('button') };
  vi.stubGlobal('document', fakeDocument(dom.panel, dom.list, dom.toggle, dom.back));
  const calls: string[] = [], sent: object[] = [];
  const history = createHistory({
    // `any`: a fake element has only the parts of a real one that this module uses.
    dom: dom as any,
    send: message => { sent.push(message); calls.push(message.type); },
    toggled: open => { calls.push(open ? 'opened' : 'closed'); },
    listed: added => { calls.push(`listed ${added?.id ?? 'nothing new'} at ${history.position().currentIndex}`); },
  });
  const rows = () => dom.list.querySelectorAll('.history-row');
  /** The marker, description and age each row shows. */
  const texts = () => rows().map(row => row.querySelectorAll('span').map(part => part.textContent).join(' '));
  return { history, dom, calls, sent, rows, texts };
}

test('the panel opens and closes from its button, its back button and the editor, and asks for the steps each time it opens', () => {
  const { history, dom, calls } = setup();
  dom.toggle.fire('click');
  expect([dom.panel.style.display, dom.toggle.classList.contains('active'), dom.toggle.getAttribute('aria-pressed')]).toEqual(['flex', true, 'true']);
  expect(calls).toEqual(['opened', 'GET_HISTORY']);
  dom.back.fire('click');
  expect([dom.panel.style.display, dom.toggle.classList.contains('active'), dom.toggle.getAttribute('aria-pressed')]).toEqual(['none', false, 'false']);
  expect(calls.splice(0)).toEqual(['opened', 'GET_HISTORY', 'closed']);

  history.toggle(true);
  history.toggle(true);
  expect(dom.panel.style.display).toBe('flex');
  expect(calls.splice(0)).toEqual(['opened', 'GET_HISTORY', 'opened', 'GET_HISTORY']);
  history.toggle();
  expect(dom.panel.style.display).toBe('none');
});

test('another panel that takes its place hides it without a word, and the next press opens it again', () => {
  const { history, dom, calls } = setup();
  history.toggle(true);
  calls.length = 0;
  history.hide();
  expect([dom.panel.style.display, dom.toggle.classList.contains('active')]).toEqual(['none', false]);
  expect(calls).toEqual([]);
  dom.toggle.fire('click');
  expect(dom.panel.style.display).toBe('flex');
});

test('the steps show where the project is: done ones, the current one, and undone ones', () => {
  const { history, rows, texts } = setup();
  history.show([entry('a', 'Color', 200), entry('b', 'Padding', 5), entry('c', 'Text', 0, { undone: 1 })], 1);
  expect(texts()).toEqual(['● [initial state]', '● Color 3h ago', '● Padding 5m ago', '○ Text just now']);
  expect(rows().map(row => row.classList.contains('current'))).toEqual([false, false, true, false]);
  expect(rows().map(row => /opacity: 0\.4/.test(row.style.cssText))).toEqual([false, false, false, true]);

  history.show([entry('a', 'Hour', 60), entry('b', 'Minutes', 59)], 1);
  expect(texts().slice(1)).toEqual(['● Hour 1h ago', '● Minutes 59m ago']);

  history.show([entry('a', 'Color', 200, { undone: 1 })], -1);
  expect(rows().map(row => row.classList.contains('current'))).toEqual([true, false]);
  expect(texts()).toEqual(['● [initial state]', '○ Color 3h ago']);
});

test('a description is text, never markup', () => {
  const { history, dom, texts } = setup();
  history.show([entry('a', '<img src=x onerror=alert(1)>')], 0);
  expect(texts()[1]).toBe('● <img src=x onerror=alert(1)> just now');
  expect(dom.list.querySelectorAll('img')).toEqual([]);
});

test('a click on a step goes there, also to before the first one', () => {
  const { history, rows, sent } = setup();
  history.show([entry('a'), entry('b')], 1);
  rows().forEach(row => row.fire('click'));
  // With the list that the index is for, as another tab can have changed it.
  const stack = [{ id: 'a', timestamp: NOW }, { id: 'b', timestamp: NOW }];
  expect(sent).toEqual([-1, 0, 1].map(index => ({ type: 'JUMP_TO_HISTORY', index, stack })));
});

test('a new current step is reported once, and a move between known steps is not new', () => {
  const { history, calls } = setup();
  const stack = [entry('a'), entry('b')];
  history.show(stack, 1);
  history.show(stack, 0);
  history.show(stack, -1);
  history.show([entry('a'), entry('c')], 1);
  // The position is already the new one when the editor hears of it.
  expect(calls).toEqual(['listed b at 1', 'listed nothing new at 0', 'listed nothing new at -1', 'listed c at 1']);
  expect(history.position()).toMatchObject({ stack: [{ id: 'a' }, { id: 'c' }], currentIndex: 1 });
});

test('an empty history says so and reports nothing', () => {
  const { history, dom, calls, rows } = setup();
  history.show([entry('a')], 0);
  calls.length = 0;
  history.show([], -1);
  expect(rows()).toEqual([]);
  expect(dom.list.children[0].textContent).toContain('No edits yet.');
  expect(calls).toEqual([]);
  expect(history.position()).toEqual({ stack: [], currentIndex: -1 });
});

test('a step undone out of order is shown as undone, and an agent\'s step says so', () => {
  const { history, rows, texts } = setup();
  history.show([entry('a', 'Color', 0, { undone: 1 }), entry('b', 'Text', 0, { actor: 'agent' })], 1);
  expect(texts()).toEqual(['● [initial state]', '○ Color just now', '● Text Agent just now']);
  expect(rows().map(row => /opacity: 0\.4/.test(row.style.cssText))).toEqual([false, true, false]);
});

test('each step has a button that undoes or redoes only that one', () => {
  const { history, rows, sent } = setup();
  history.show([entry('a', 'Color', 0, { undone: 1 }), entry('b', 'Text', 0, { actor: 'agent' })], 1);
  const buttons = rows().map(row => row.querySelectorAll('button'));
  expect(buttons.map(row => row.map(button => [button.textContent, button.getAttribute('aria-label')]))).toEqual([
    [], [['Redo', 'Redo Color']], [['Undo', 'Undo Text']],
  ]);
  expect(buttons.flat().map(button => button.fire('click'))).toEqual([false, false]);
  // The row under the button does not hear of the click, so nothing jumps.
  expect(sent).toEqual([{ type: 'redo', entry: { id: 'a', timestamp: NOW } }, { type: 'undo', entry: { id: 'b', timestamp: NOW } }]);
});

test('a save by another program is a row without a button, and a click on it goes to that point', () => {
  const { history, rows, texts, sent } = setup();
  history.show([entry('a', 'Color'), entry('b', 'Edited outside Glide: App.tsx', 2, { actor: 'external' })], 0);
  expect(texts()).toEqual(['● [initial state]', '● Color just now', '◇ Edited outside Glide: App.tsx 2m ago']);
  expect(rows().map(row => row.querySelectorAll('button').length)).toEqual([0, 1, 0]);
  rows()[2].fire('click');
  expect(sent).toMatchObject([{ type: 'JUMP_TO_HISTORY', index: 1 }]);
});

test('a history step\'s reply says which of the steps already listed are undone', () => {
  const { history, rows, calls } = setup();
  history.show([entry('a'), entry('b')], 1);
  calls.length = 0;
  const reply = { stack: [{ id: 'a', timestamp: NOW }, { id: 'b', timestamp: NOW, undone: 1 }], currentIndex: 0 };
  history.moveTo(reply);
  expect(rows().map(row => row.classList.contains('current'))).toEqual([false, true, false]);
  expect(history.position()).toMatchObject({ stack: [{ id: 'a' }, { id: 'b', undone: 1 }], currentIndex: 0 });
  history.moveTo(reply);
  // The second one was already there.
  expect(calls).toEqual(['listed nothing new at 0']);
  // The position stays when an older step is undone.
  history.show([entry('a'), entry('b')], 1);
  history.moveTo({ stack: [{ id: 'a', timestamp: NOW, undone: 1 }, { id: 'b', timestamp: NOW }], currentIndex: 1 });
  expect(history.position().stack.map(step => step.undone)).toEqual([1, undefined]);
});

test('an undo names the step the list shows, and a reply that names another one asks for the list', () => {
  const { history, sent } = setup();
  // No step has this name, so the server refuses an undo of it.
  expect(history.last()).toEqual({ id: '', timestamp: 0 });
  history.show([entry('a'), entry('b')], 1);
  expect(history.last()).toEqual({ id: 'b', timestamp: NOW });
  const at = (id: string, later = 0, undone?: number) => ({ id, timestamp: NOW + later, undone });
  history.moveTo({ stack: [at('a'), at('b', 0, 1)], currentIndex: 0 });
  expect(history.last()).toEqual({ id: 'a', timestamp: NOW });
  expect(sent).toEqual([]);
  // Typing that added to the step, then a save, in this tab or another. No list came with either.
  history.moveTo({ stack: [at('a', 5), at('b', 0, 1)], currentIndex: 0 });
  expect(history.last()).toEqual({ id: 'a', timestamp: NOW });
  history.moveTo({ stack: [at('a'), at('b', 0, 1), at('c', 6)], currentIndex: 2 });
  expect(history.last()).toEqual({ id: '', timestamp: 0 });
  expect(sent).toEqual([{ type: 'GET_HISTORY' }, { type: 'GET_HISTORY' }]);
  history.moveTo({ stack: [at('a', 0, 2), at('b', 0, 1)], currentIndex: -1 });
  expect(history.last()).toEqual({ id: '', timestamp: 0 });
  expect(sent).toHaveLength(2);
});

test('the newest change of your own can be older than the newest one', () => {
  const { history } = setup();
  const [mine, agent] = [entry('mine'), entry('agent', 'Agent', 0, { actor: 'agent' })];
  history.show([mine, agent], 1);
  expect([history.last(), history.last(true)].map(({ id }) => id)).toEqual(['agent', 'mine']);
  history.show([{ ...mine, undone: 1 }, agent], 1);
  expect(history.last(true)).toEqual({ id: '', timestamp: 0 });
});

test('Undo Last names the change that the diff above it shows, and Ctrl+Z the newest of your own', () => {
  const sent: object[] = [];
  for (const action of [`(${option('createStudioShell', 'onUndoLast')})()`, 'triggerUndo()']) run(`${declarations('triggerUndo')}; ${action}`, {
    transport: { isOpen: () => true, send: (message: object) => sent.push(message) }, showToast() {},
    historyPanel: { last: (own = false) => ({ id: own ? 'mine' : 'newest', timestamp: 2 }) },
  });
  expect(sent).toEqual(['newest', 'mine'].map(id => ({ type: 'undo', entry: { id, timestamp: 2 } })));
});

test('every way to undo or redo says so only once the step is sent', () => {
  const keys = `(${listener('keydown', 'Redoing last change')})`;
  const press = (key: string) => `${keys}({ key: '${key}', code: '', ctrlKey: true, target: { closest: () => null }, preventDefault() {} })`;
  const says = (action: string, accepted: boolean) => {
    const toasts: string[] = [];
    run(`${declarations('triggerUndo')}; ${action}`, {
      // A save in progress makes the transport refuse a history step, and say so itself.
      transport: { isOpen: () => true, send: () => accepted }, showToast: (_kind: string, message: string) => toasts.push(message),
      window: {}, document: { querySelector: () => null }, historyPanel: { last: () => ({ id: 'b', timestamp: 2 }) },
    });
    return toasts;
  };
  for (const [action, message] of [
    [`(${option('createStudioShell', 'onUndoLast')})()`, 'Undoing last change...'],
    [press('z'), 'Undoing last change...'],
    [press('y'), 'Redoing last change...'],
  ]) {
    expect(says(action, false)).toEqual([]);
    expect(says(action, true)).toEqual([message]);
  }
});

test('each connection asks for the steps, since the ones saved while it was down went unheard', () => {
  const sent: object[] = [];
  run(`(${declarations('handleServerMessage')})({ type: 'authenticated', success: true })`, { canvasComments: [], pinFile: () => undefined,
    transport: { send: (message: object) => sent.push(message) }, currentFile: 'src/App.tsx',
    sourceProps: { accept() {} }, acceptEditScopes() {}, artboards: { setBreakpoints() {} }, knownFiles: () => [], heldPageMessages: [],
  });
  expect(sent).toContainEqual({ type: 'GET_HISTORY' });
});
