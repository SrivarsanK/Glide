import vm from 'node:vm';
import { parse } from '@babel/parser';
import { expect, test, vi } from 'vitest';
import { getEditorHTML } from '../../packages/overlay/src/editor-html.js';
import { declarations } from './editor-script.js';

const script = getEditorHTML().match(/<script>\s*([\s\S]*?)<\/script>/)![1];
const ast = parse(script);

function keyHandler(containing: string): string {
  let handler: any;
  function walk(node: any) {
    if (!node || typeof node !== 'object' || handler) return;
    if (node.type === 'CallExpression' && node.callee?.property?.name === 'addEventListener'
      && node.arguments[0]?.value === 'keydown') {
      const callback = node.arguments[1];
      if (script.slice(callback.start, callback.end).includes(containing)) handler = callback;
    }
    for (const value of Object.values(node)) {
      if (Array.isArray(value)) value.forEach(walk);
      else if (value && typeof value === 'object') walk(value);
    }
  }
  walk(ast);
  if (!handler) throw new Error('Missing served key handler: ' + containing);
  return script.slice(handler.start, handler.end);
}

const mainHandler = keyHandler('triggerGroup');
const spaceHandler = keyHandler('spaceHeld = true');

function makeClassList(initial: string[] = []) {
  const classes = new Set<string>(initial);
  return {
    add: (name: string) => classes.add(name),
    remove: (name: string) => classes.delete(name),
    contains: (name: string) => classes.has(name),
    toggle: (name: string, force?: boolean) => {
      if (force === true) { classes.add(name); return true; }
      if (force === false) { classes.delete(name); return false; }
      if (classes.has(name)) { classes.delete(name); return false; }
      classes.add(name); return true;
    },
  };
}

function harness({ zoomMenuOpen = false } = {}) {
  const calls = {
    group: vi.fn(), ungroup: vi.fn(), fit: vi.fn(), selection: vi.fn(),
    help: vi.fn(), click: vi.fn(), send: vi.fn(), tool: vi.fn(), toast: vi.fn(),
    syncPrefs: vi.fn(),
  };
  const leftSidebar = { classList: makeClassList() };
  const rightSidebar = { classList: makeClassList() };
  const btnLeft = { textContent: '', classList: makeClassList(['active']) };
  const btnRight = { textContent: '', classList: makeClassList(['active']) };
  const context = vm.createContext({
    triggerGroup: calls.group, triggerUngroup: calls.ungroup,
    fitToScreen: calls.fit, fitSelection: calls.selection,
    editorNavigation: { showHelp: calls.help },
    studioShell: { syncPrefsMenuLabels: calls.syncPrefs },
    leftSidebar, rightSidebar, btnLeft, btnRight,
    document: {
      getElementById: (id: string) => ({ click: () => calls.click(id), style: { display: 'none' } }),
      querySelector: (query: string) => zoomMenuOpen && query.includes(':popover-open') ? {} : null,
    },
    transport: { isOpen: () => true, send: calls.send }, historyPanel: { last: () => ({ id: 'last', timestamp: 1 }) },
    showToast: calls.toast, setTool: calls.tool,
    selectedElement: null, selectedSources: [],
    spaceHeld: false, isDragging: false, canvasContainer: (() => { const classes = new Set<string>(); return { style: { cursor: 'default' }, classes, classList: { add: (name: string) => classes.add(name), remove: (name: string) => classes.delete(name) } }; })(),
  });
  return { calls, context, leftSidebar, rightSidebar, btnLeft, btnRight, handle: vm.runInContext(declarations('triggerUndo') + '; (' + mainHandler + ')', context) };
}

function event(key: string, extra: Record<string, unknown> = {}) {
  return {
    key, code: '', ctrlKey: false, metaKey: false, shiftKey: false, altKey: false,
    target: { closest: () => null }, preventDefault: vi.fn(), ...extra,
  };
}

test('Ctrl+G groups and Ctrl+Shift+G ungroups without changing the grid', () => {
  const { calls, handle } = harness();
  handle(event('g', { ctrlKey: true }));
  handle(event('G', { ctrlKey: true, shiftKey: true }));
  expect(calls.group).toHaveBeenCalledTimes(1);
  expect(calls.ungroup).toHaveBeenCalledTimes(1);
  expect(calls.click).not.toHaveBeenCalled();
});

test.each(['ctrlKey', 'metaKey'])('%s + Shift+Z sends redo only', modifier => {
  const { calls, handle } = harness();
  handle(event('Z', { [modifier]: true, shiftKey: true }));
  expect(calls.send.mock.calls).toEqual([[{ type: 'redo' }]]);
});

test('Shift+G and Ctrl+; use the live grid and guides controls', () => {
  const html = getEditorHTML();
  expect(html).toContain('id="btn-toggle-grid"');
  expect(html).toContain('id="btn-toggle-guides"');
  const { calls, handle } = harness();
  handle(event('G', { shiftKey: true }));
  handle(event(';', { ctrlKey: true }));
  expect(calls.click.mock.calls).toEqual([['btn-toggle-grid'], ['btn-toggle-guides']]);
  expect(calls.syncPrefs).toHaveBeenCalledTimes(2);
  expect(calls.group).not.toHaveBeenCalled();
});

test('Ctrl+Z sends undo once and Ctrl+Y sends redo once without duplicate firing', () => {
  const { calls, handle } = harness();
  handle(event('z', { ctrlKey: true }));
  handle(event('y', { ctrlKey: true }));
  expect(calls.send.mock.calls).toEqual([[{ type: 'undo', entry: { id: 'last', timestamp: 1 } }], [{ type: 'redo' }]]);
});

test('backslash toggles both sidebars without overwriting button icon content', () => {
  const { leftSidebar, rightSidebar, btnLeft, btnRight, handle } = harness();
  handle(event('\\'));
  expect(leftSidebar.classList.contains('collapsed')).toBe(true);
  expect(rightSidebar.classList.contains('collapsed')).toBe(true);
  expect(btnLeft.classList.contains('active')).toBe(false);
  expect(btnRight.classList.contains('active')).toBe(false);
  expect(btnLeft.textContent).toBe('');
  expect(btnRight.textContent).toBe('');

  handle(event('\\'));
  expect(leftSidebar.classList.contains('collapsed')).toBe(false);
  expect(rightSidebar.classList.contains('collapsed')).toBe(false);
  expect(btnLeft.classList.contains('active')).toBe(true);
  expect(btnRight.classList.contains('active')).toBe(true);
});

test('Shift+1 fits the frame, Shift+2 fits the selection, and ? opens help', () => {
  const { calls, handle } = harness();
  handle(event('!', { shiftKey: true, code: 'Digit1' }));
  handle(event('@', { shiftKey: true, code: 'Digit2' }));
  handle(event('?', { shiftKey: true }));
  expect(calls.fit).toHaveBeenCalledTimes(1);
  expect(calls.selection).toHaveBeenCalledTimes(1);
  expect(calls.help).toHaveBeenCalledTimes(1);
});

test.each(['input', 'textarea', 'select', '[contenteditable]:not([contenteditable="false"])'])
  ('typing in %s does not run editor shortcuts', selector => {
    const { calls, handle } = harness();
    const e = event('g', { ctrlKey: true, target: { closest: (query: string) => query.includes(selector) ? {} : null } });
    handle(e);
    expect(calls.group).not.toHaveBeenCalled();
    expect(e.preventDefault).not.toHaveBeenCalled();
  });

test('an open zoom menu keeps its keys from running editor shortcuts', () => {
  const { calls, handle } = harness({ zoomMenuOpen: true });
  const e = event('g', { ctrlKey: true });
  handle(e);
  handle(event('!', { shiftKey: true, code: 'Digit1' }));
  expect(calls.group).not.toHaveBeenCalled();
  expect(calls.fit).not.toHaveBeenCalled();
  expect(e.preventDefault).not.toHaveBeenCalled();
});

test('Space in a textarea preserves text entry; canvas Space enables panning', () => {
  const { context } = harness();
  const handle = vm.runInContext('(' + spaceHandler + ')', context);
  const typing = event(' ', {
    code: 'Space', target: { closest: (query: string) => query.includes('textarea') ? {} : null },
  });
  handle(typing);
  expect(typing.preventDefault).not.toHaveBeenCalled();
  expect(vm.runInContext('spaceHeld', context)).toBe(false);
  expect(vm.runInContext('canvasContainer.classes.has("panning")', context)).toBe(false);
  const canvas = event(' ', { code: 'Space' });
  handle(canvas);
  expect(canvas.preventDefault).toHaveBeenCalledTimes(1);
  expect(vm.runInContext('canvasContainer.style.cursor', context)).toBe('grab');
  // A pan lets every artboard's pointer events fall through to the canvas.
  expect(vm.runInContext('canvasContainer.classes.has("panning")', context)).toBe(true);
});
