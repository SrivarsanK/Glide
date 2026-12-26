import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { createHistory } from '../../packages/overlay/src/editor/history.js';
import { declarations, listener, option, run } from './editor-script.js';
import { FakeElement, fakeDocument } from './fake-dom.js';

const NOW = 1_700_000_000_000;

beforeEach(() => { vi.useFakeTimers({ now: NOW }); });
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });

const entry = (id: string, description = id, minutesAgo = 0) => ({ id, description, timestamp: NOW - minutesAgo * 60_000, diffs: [] });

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
  history.show([entry('a', 'Color', 200), entry('b', 'Padding', 5), entry('c', 'Text')], 1);
  expect(texts()).toEqual(['● [initial state]', '● Color 3h ago', '● Padding 5m ago', '○ Text just now']);
  expect(rows().map(row => row.classList.contains('current'))).toEqual([false, false, true, false]);
  expect(rows().map(row => /opacity: 0\.4/.test(row.style.cssText))).toEqual([false, false, false, true]);

  history.show([entry('a', 'Hour', 60), entry('b', 'Minutes', 59)], 1);
  expect(texts().slice(1)).toEqual(['● Hour 1h ago', '● Minutes 59m ago']);

  history.show([entry('a', 'Color', 200)], -1);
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
  expect(sent).toEqual([-1, 0, 1].map(index => ({ type: 'JUMP_TO_HISTORY', index })));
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

test('a history step\'s reply moves the position in the steps already listed', () => {
  const { history, rows, calls } = setup();
  history.show([entry('a'), entry('b')], 1);
  calls.length = 0;
  history.moveTo(0);
  expect(rows().map(row => row.classList.contains('current'))).toEqual([false, true, false]);
  expect(history.position().currentIndex).toBe(0);
  history.moveTo(0);
  // The second one was already there.
  expect(calls).toEqual(['listed nothing new at 0']);
});

test('an undo names the step the list shows, and a reply that names another one asks for the list', () => {
  const { history, sent } = setup();
  // No step has this name, so the server refuses an undo of it.
  expect(history.last()).toEqual({ id: '', timestamp: 0 });
  history.show([entry('a'), entry('b')], 1);
  expect(history.last()).toEqual({ id: 'b', timestamp: NOW });
  history.moveTo(0, { id: 'a', timestamp: NOW });
  expect(history.last()).toEqual({ id: 'a', timestamp: NOW });
  expect(sent).toEqual([]);
  // Typing that added to the step, then a save, in this tab or another. No list came with either.
  history.moveTo(0, { id: 'a', timestamp: NOW + 5 });
  expect(history.last()).toEqual({ id: 'a', timestamp: NOW });
  history.moveTo(2, { id: 'c', timestamp: NOW + 6 });
  expect(history.last()).toEqual({ id: '', timestamp: 0 });
  expect(sent).toEqual([{ type: 'GET_HISTORY' }, { type: 'GET_HISTORY' }]);
  history.moveTo(-1);
  expect(history.last()).toEqual({ id: '', timestamp: 0 });
  expect(sent).toHaveLength(2);
});

test('Undo Last names the step it takes back, so the server can refuse when it is no longer the last one', () => {
  const sent: object[] = [];
  run(`${declarations('triggerUndo')}; (${option('createStudioShell', 'onUndoLast')})()`, {
    transport: { isOpen: () => true, send: (message: object) => sent.push(message) }, showToast() {},
    historyPanel: { last: () => ({ id: 'b', timestamp: 2 }) },
  });
  expect(sent).toEqual([{ type: 'undo', entry: { id: 'b', timestamp: 2 } }]);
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
