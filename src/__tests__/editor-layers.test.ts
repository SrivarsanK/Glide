import { afterEach, expect, test, vi } from 'vitest';
import { createLayers } from '../../packages/overlay/src/editor/layers.js';
import { createSourceMapping } from '../../packages/overlay/src/source-mapping.js';
import { registerSourceAlias } from '../../packages/overlay/src/editor/file-versions.js';
import { declarations, parsedMarkup, run } from './editor-script.js';
import { FakeElement, fakeDocument, fakeStorage } from './fake-dom.js';

afterEach(() => { vi.unstubAllGlobals(); });

const node = (id: string, name: string, more: object = {}) => ({ id, name, children: [], ...more });
const TREE = [node('line:1:col:0', 'main', { className: 'page wide', children: [
  node('line:2:col:2', 'Card', { children: [node('line:3:col:4', 'h1', { text: ' Hello ', className: 'title' })] }),
  node('line:5:col:2', 'img', { src: '/img/cat.png?v=2#x' }),
] })];
const escapeHtml = run(`${declarations('escapeHtml')}\nescapeHtml`, {}) as (text: string) => string;
const at = (line: number, column: number) => `src/App.tsx:${line}:${column}`;

/**
 * The Layers panel beside a page. `editor` is what the rest of the editor holds. Sources match when they are equal.
 */
function setup(options: { mirrors?: string[]; storage?: Record<string, string>; noStorage?: boolean } = {}) {
  const dom = {
    list: new FakeElement('div', 'layers-list'), count: new FakeElement('span'), search: new FakeElement('input'),
    searchButton: new FakeElement('button'), searchBox: new FakeElement('div'),
  };
  const page = new FakeElement('iframe', 'app-iframe');
  const drawnRow = new FakeElement('div');
  drawnRow.className = 'layer-item workspace-layer-item';
  const mirrors = (options.mirrors ?? []).map(key => {
    const frame = new FakeElement('iframe');
    frame.dataset.key = key;
    return frame;
  });
  vi.stubGlobal('document', fakeDocument(page, ...mirrors, dom.list, drawnRow));
  const frames: (() => void)[] = [];
  vi.stubGlobal('requestAnimationFrame', (callback: () => void) => { frames.push(callback); });
  const storage = fakeStorage(options.storage);
  vi.stubGlobal('localStorage', storage);
  // A browser that blocks storage throws as soon as it is named.
  if (options.noStorage) Object.defineProperty(globalThis, 'localStorage', { configurable: true, get() { throw new Error('blocked'); } });
  const editor = { file: 'src/App.tsx' as string | null, selected: [] as string[], open: true, active: page };
  const calls: string[] = [], sent: any[] = [], edits: any[] = [];
  const trees = new Map<FakeElement, unknown>(), asked: string[] = [];
  const name = (frame: any) => frame.dataset.key ?? 'home';
  const layers = createLayers({
    // `any` here and below: a fake element has only the parts of a real one that this module uses.
    dom: dom as any,
    storageKey: 'flags',
    artboards: {
      home: () => page as any, active: () => editor.active as any, width: () => 1440,
      frames: () => [page, ...mirrors] as any,
      specs: () => mirrors.map(frame => ({ kind: 'breakpoint', key: frame.dataset.key, name: frame.dataset.key, width: 768, height: 0, scheme: 'auto' })),
      activate: (frame: any) => { editor.active = frame; calls.push(`activate ${name(frame)}`); layers.activated(frame); },
    },
    transport: { isOpen: () => editor.open, send: message => { sent.push(message); return true; } },
    icons: { render: icon => `<svg data-icon="${icon}"></svg>`, hydrate: () => { calls.push('icons'); } },
    escape: escapeHtml,
    currentFile: () => editor.file,
    openFile: file => { editor.file = file; },
    parse: source => createSourceMapping().parse(source, editor.file),
    sameSource: (a, b) => !!a && a === b,
    selected: source => editor.selected.includes(source),
    anySelected: () => editor.selected.length > 0,
    domTree: frame => { asked.push(name(frame)); return Promise.resolve(trees.get(frame as any) ?? null); },
    picking: () => { calls.push('picking'); },
    pickComponent: (source, component) => { calls.push(`component ${component} ${source}`); editor.selected = [source]; },
    editText: (source, text, item) => { edits.push([source, text, item.id]); },
  });
  const rows = () => dom.list.querySelectorAll('.layer-item');
  const row = (source: string) => rows().find(item => item.dataset.source === source)!;
  /** Each row as its label and its type. */
  const labels = () => rows().map(item => [item.querySelector('.layer-name').textContent, item.querySelector('.layer-tag')?.textContent ?? '']);
  const headers = () => dom.list.querySelectorAll('.layer-artboard-row');
  const active = () => rows().filter(item => item.classList.contains('active')).map(item => item.dataset.source);
  const press = (item: FakeElement, selector: string) => item.querySelector(selector).fire('click');
  return { layers, dom, page, mirrors, drawnRow, editor, calls, sent, edits, trees, asked, storage, frames, rows, row, labels, headers, active, press };
}
const settled = () => new Promise(resolve => setTimeout(resolve, 0));

test('a source tree is listed open, from top to bottom, each row named by what it shows', () => {
  const { layers, dom, labels, rows, headers } = setup();
  layers.load(TREE, []);
  expect(labels()).toEqual([['main', '.page'], ['Card', ''], ['Hello', 'h1.title'], ['cat.png', 'img']]);
  expect(rows().map(item => item.dataset.source)).toEqual([at(1, 1), at(2, 3), at(3, 5), at(5, 3)]);
  expect(rows().map(item => item.getAttribute('aria-label') ?? '')).toEqual(['Select main', 'Select Card', 'Select h1', 'Select img']);
  expect(headers()[0].children.map(part => part.textContent)).toEqual(['', 'App.tsx', '1440px']);
  expect(dom.count.textContent).toBe('4 elements');
});

test('an image is named by its label, its alt text or its file, in that order', () => {
  const { layers, labels } = setup();
  layers.load([node('a', 'img', { imageLabel: 'Logo', alt: 'x' }), node('b', 'image', { alt: 'Team' }), node('c', 'img', { src: 'a\\b\\dog.jpg' }), node('d', 'img')], []);
  expect(labels()).toEqual([['Logo', 'img'], ['Team', 'img'], ['dog.jpg', 'img'], ['Image', 'img']]);
});

test('a row shows an icon for its kind of element', () => {
  const { layers } = setup();
  const icon = (tag: string) => /data-icon="([^"]+)"/.exec(layers.icon(tag))?.[1];
  expect(['svg', 'IMG', 'a', 'button', 'textarea', 'h2', 'li', 'nav', 'footer', 'Card', 'div'].map(icon))
    .toEqual(['triangle', 'image', 'link', 'button', 'input', 'type', 'list', 'nav', 'section', 'component', 'square']);
});

test('lines show where a nested row belongs', () => {
  const { layers, row } = setup();
  layers.load(TREE, []);
  const lines = (source: string) => row(source).querySelector('.layer-guides')?.children.map(slot => slot.className);
  expect(lines(at(1, 1))).toBeUndefined();
  expect(lines(at(2, 3))).toEqual(['lg-slot lg-branch']);
  expect(lines(at(5, 3))).toEqual(['lg-slot lg-last']);
  // Card has a sibling below it, so its line goes on past the heading inside it.
  expect(lines(at(3, 5))).toEqual(['lg-slot lg-v', 'lg-slot lg-last']);
});

test('drawn objects are left out of the tree, because they have a list of their own', () => {
  const { layers, labels } = setup();
  layers.load(TREE, [at(2, 3)]);
  expect(labels()).toEqual([['main', '.page'], ['cat.png', 'img']]);
});

test('a row built from a hostile node keeps its id, name, text and class as text', () => {
  // Breaks out of a double-quoted attribute, a single-quoted one, and text content.
  const payload = `x" onfocus="alert(1)" autofocus x="'<img src=x onerror=alert(2)>&`;
  const { layers, rows, labels } = setup();
  layers.load([node(payload, `C${payload}`, { text: payload, className: payload })], []);
  const parts = parsedMarkup(rows()[0].innerHTML);
  expect(new Set(parts.flatMap(part => Object.keys(part.attributes)))).toEqual(new Set(
    ['class', 'style', 'title', 'data-icon', 'data-lucide', 'data-node-id', 'data-component-name', 'aria-pressed']));
  expect(parts.filter(part => part.name === 'img')).toEqual([]);
  expect(labels()).toEqual([[payload, `C${payload}.x"`]]);
  // Edit, lock and eye each carry the exact id back, so nothing was dropped to look safe.
  expect(parts.map(part => part.attributes['data-node-id']).filter(Boolean)).toEqual([payload, payload, payload]);
  expect(parts.find(part => part.attributes['data-component-name'])?.attributes['data-component-name']).toBe(`C${payload}`);
});

test('components are marked, and the active artboard hears of the ones in source', () => {
  const { layers, page, rows } = setup({ mirrors: ['bp:md'] });
  layers.load([node('line:1:col:0', 'Card'), node('x-group-1', 'div'), node('line:3:col:0', 'p')], []);
  expect(rows().map(item => [item.classList.contains('component-root'), item.classList.contains('group-container')]))
    .toEqual([[true, false], [false, true], [false, false]]);
  expect(page.posted.at(-1)).toEqual({ type: 'glide:update-component-roots', roots: [at(1, 1)] });
  expect(layers.componentRoots()).toEqual([at(1, 1)]);
  layers.load([node('line:3:col:0', 'p')], []);
  expect(layers.componentRoots()).toEqual([]);
});

test('the jump button of a component asks for its definition', () => {
  const { layers, sent, row, press, calls } = setup();
  layers.load(TREE, []);
  expect(row(at(3, 5)).querySelector('.jump-btn')).toBeNull();
  // A press on a button or a caret goes no further than that, here and below.
  expect(press(row(at(2, 3)), '.jump-btn')).toBe(false);
  expect(sent).toEqual([{ type: 'resolve_component', file: 'src/App.tsx', componentName: 'Card', openInEditor: true }]);
  expect(calls).not.toContain('picking');
});

test('a caret closes and opens what is under a row', () => {
  const { layers, labels, row, press } = setup();
  layers.load(TREE, []);
  expect(press(row(at(2, 3)), '.layer-caret')).toBe(false);
  expect(labels().map(([label]) => label)).toEqual(['main', 'Card', 'cat.png']);
  press(row(at(2, 3)), '.layer-caret');
  expect(labels()).toHaveLength(4);
  // Another file starts open again.
  press(row(at(1, 1)), '.layer-caret');
  layers.load(TREE, []);
  expect(labels()).toHaveLength(4);
});

test('a filter keeps the rows that match by name, class or text, and what leads to them', () => {
  const { layers, dom, labels } = setup();
  layers.load(TREE, []);
  const filter = (value: string) => { dom.search.value = value; dom.search.fire('input'); return labels().map(([label]) => label); };
  expect(filter(' HELLO')).toEqual(['main', 'Card', 'Hello']);
  expect(filter('title')).toEqual(['main', 'Card', 'Hello']);
  expect(filter('img')).toEqual(['main', 'cat.png']);
  expect(filter('nothing')).toEqual([]);
  expect(dom.count.textContent).toBe('0 elements');
  expect(dom.list.children.at(-1)!.textContent).toBe('No elements found');
  dom.search.fire('keydown', { key: 'a' });
  expect(labels()).toEqual([]);
  dom.search.fire('keydown', { key: 'Escape' });
  expect(dom.search.value).toBe('');
  expect(labels()).toHaveLength(4);
  dom.searchBox.style.display = 'none';
  dom.searchButton.fire('click');
  expect(dom.searchBox.style.display).toBe('block');
});

test('a click selects the element on the canvas, and with Shift, Ctrl or Cmd adds it', () => {
  const { layers, page, row, active, calls, drawnRow } = setup();
  layers.load(TREE, []);
  drawnRow.classList.add('active');
  row(at(1, 1)).fire('click');
  expect(active()).toEqual([at(1, 1)]);
  expect(drawnRow.classList.contains('active')).toBe(false);
  expect(page.posted.at(-1)).toEqual({ type: 'glide:select-element-by-id', id: at(1, 1), isShift: false });
  row(at(5, 3)).fire('click', { shiftKey: true });
  expect(active()).toEqual([at(1, 1), at(5, 3)]);
  expect(page.posted.at(-1)).toEqual({ type: 'glide:select-element-by-id', id: at(5, 3), isShift: true });
  row(at(5, 3)).fire('click', { metaKey: true });
  expect(active()).toEqual([at(1, 1)]);
  expect(calls.filter(call => call === 'picking')).toHaveLength(3);
  // The buttons and the caret of a row are not the row.
  page.posted.length = 0;
  row(at(5, 3)).fire('click', { target: row(at(5, 3)).querySelector('.edit-btn') });
  row(at(5, 3)).fire('click', { target: row(at(5, 3)).querySelector('.layer-caret') });
  expect(page.posted).toEqual([]);
});

test('a component has no element of its own, so the editor selects it itself', () => {
  const { layers, page, row, active, calls } = setup();
  layers.load(TREE, []);
  row(at(1, 1)).fire('click');
  page.posted.length = 0;
  calls.length = 0;
  row(at(2, 3)).fire('click', { shiftKey: true });
  expect(calls).toEqual(['picking', `component Card ${at(2, 3)}`]);
  expect(active()).toEqual([at(2, 3)]);
  expect(page.posted).toEqual([]);
});

test('Enter and Space press a row, but not from inside it', () => {
  const { layers, page, row } = setup();
  layers.load(TREE, []);
  const item = row(at(1, 1));
  page.posted.length = 0;
  item.fire('keydown', { key: 'Enter' });
  item.fire('keydown', { key: ' ' });
  item.fire('keydown', { key: 'x' });
  item.fire('keydown', { key: 'Enter', target: item.querySelector('.edit-btn') });
  expect(page.posted.map(message => message.type)).toEqual(['glide:select-element-by-id', 'glide:select-element-by-id']);
});

test('pointing at a row shows its element, only in the artboard that has the stage', () => {
  const { layers, page, mirrors: [mirror], editor, row } = setup({ mirrors: ['bp:md'] });
  layers.load(TREE, []);
  page.posted.length = 0;
  row(at(1, 1)).fire('mouseenter');
  row(at(1, 1)).fire('mouseleave');
  expect(page.posted).toEqual([{ type: 'glide:hover-element-by-id', id: at(1, 1) }, { type: 'glide:hover-element-exit' }]);
  editor.active = mirror;
  row(at(1, 1)).fire('mouseenter');
  row(at(1, 1)).fire('mouseleave');
  expect(page.posted).toHaveLength(2);
});

test('rows follow the selection and the pointer on the canvas', () => {
  const { layers, editor, rows, active, drawnRow } = setup();
  layers.load(TREE, []);
  const hovered = () => rows().filter(item => item.classList.contains('hovered')).map(item => item.dataset.source);
  editor.selected = [at(1, 1), at(3, 5)];
  layers.highlight();
  expect(active()).toEqual([at(1, 1), at(3, 5)]);
  layers.render();
  expect(active()).toEqual([at(1, 1), at(3, 5)]);
  drawnRow.classList.add('active');
  editor.selected = [];
  layers.highlight();
  expect([active(), drawnRow.classList.contains('active')]).toEqual([[], false]);
  layers.hover(at(5, 3));
  layers.hover(at(2, 3));
  expect(hovered()).toEqual([at(2, 3)]);
  layers.hover(null);
  expect(hovered()).toEqual([]);
});

test('a selection brings its row into view once, and keeps the other selected rows', () => {
  const { layers, editor, row, active, sent } = setup();
  layers.load(TREE, []);
  row(at(1, 1)).fire('click');
  row(at(5, 3)).fire('click', { shiftKey: true });
  editor.selected = [at(1, 1)];
  layers.follow(at(3, 5));
  layers.follow(at(3, 5));
  expect(active()).toEqual([at(1, 1), at(3, 5)]);
  expect(row(at(3, 5)).scrolled).toEqual([{ block: 'nearest', behavior: 'instant' }]);
  editor.selected = [];
  layers.follow('');
  expect(active()).toEqual([at(1, 1), at(3, 5)]);
  expect(sent).toEqual([]);
});

test('a selection in another file asks once for its tree', () => {
  const { layers, editor, sent } = setup();
  layers.load(TREE, []);
  layers.follow('src/Other.tsx:1:1');
  layers.follow('SRC\\other.tsx:9:9');
  expect(sent).toEqual([{ type: 'get-tree', file: 'src/Other.tsx' }]);
  expect(editor.file).toBe('src/App.tsx');
  // The answer came, for whatever file, so it may ask again.
  layers.requestAnswered();
  layers.follow('src/Other.tsx:1:1');
  expect(sent).toHaveLength(2);
  // An element without a source line belongs to no file.
  layers.requestAnswered();
  layers.follow('body>main');
  expect(sent).toHaveLength(2);
});

test('a file under another of its names is the open one', () => {
  const { layers, editor, sent } = setup();
  editor.file = 'C:/project/src/Aliased.tsx';
  registerSourceAlias('C:/project/src/Aliased.tsx', 'src/Aliased.tsx');
  layers.load(TREE, []);
  layers.follow('src/Aliased.tsx:1:1');
  expect(sent).toEqual([]);
});

test('a selection asks for the tree of its own file while none is listed, and without a server just takes the file', () => {
  const { layers, editor, sent } = setup();
  layers.follow(at(1, 1));
  expect(sent).toEqual([{ type: 'get-tree', file: 'src/App.tsx' }]);
  editor.open = false;
  layers.follow('src/Other.tsx:1:1');
  expect(editor.file).toBe('src/Other.tsx');
  expect(sent).toHaveLength(1);
  // Another page starts over: nothing is listed and nothing was asked for.
  editor.open = true;
  layers.load(TREE, []);
  layers.follow('src/New.tsx:1:1');
  layers.clear();
  layers.follow('src/New.tsx:1:1');
  expect(sent.slice(1)).toEqual([{ type: 'get-tree', file: 'src/New.tsx' }, { type: 'get-tree', file: 'src/New.tsx' }]);
  expect(layers.find(at(1, 1))).toBeNull();
});

test('a loaded tree brings the selected row into view with the next frame', () => {
  const { layers, editor, row, frames, drawnRow } = setup();
  // The row of a drawn object can still be marked when nothing is selected any more.
  drawnRow.classList.add('active');
  layers.load(TREE, []);
  frames.forEach(run => run());
  expect(drawnRow.scrolled).toEqual([]);
  editor.selected = [at(3, 5)];
  layers.load(TREE, []);
  frames.forEach(run => run());
  expect(row(at(3, 5)).scrolled).toEqual([{ behavior: 'smooth', block: 'nearest' }]);
});

test('an element is found by its source at any depth', () => {
  const { layers } = setup();
  expect(layers.find(at(3, 5))).toBeNull();
  layers.load(TREE, []);
  expect(layers.find(at(3, 5))?.name).toBe('h1');
  expect(layers.find(at(9, 9))).toBeNull();
});

test('lock and hide are kept for this browser and shown on the canvas, and never reach source', () => {
  const { layers, page, row, press, headers, storage, sent, edits, calls } = setup();
  layers.load(TREE, []);
  press(row(at(1, 1)), '.lock-btn');
  press(row(at(1, 1)), '.eye-btn');
  expect(['locked-node', 'hidden-node'].every(name => row(at(1, 1)).classList.contains(name))).toBe(true);
  expect(page.posted).toContainEqual({ type: 'glide:set-layer-flags', locked: [at(1, 1)], hidden: [at(1, 1)] });
  expect(headers()[0].querySelector('.layer-artboard-badge').textContent).toBe('2 hidden/locked');
  expect(JSON.parse(storage.items.flags).home).toEqual({ locked: [at(1, 1)], hidden: [at(1, 1)] });
  press(row(at(1, 1)), '.lock-btn');
  expect(row(at(1, 1)).classList.contains('locked-node')).toBe(false);
  expect([sent, edits, calls.includes('picking')]).toEqual([[], [], false]);
});

test('the flags of the last visit are back, and the panel works without storage', () => {
  const kept = setup({ storage: { flags: JSON.stringify({ home: { locked: [], hidden: [at(1, 1)] } }) } });
  kept.layers.load(TREE, []);
  expect(kept.row(at(1, 1)).classList.contains('hidden-node')).toBe(true);
  kept.layers.syncFlags(kept.page as any);
  expect(kept.page.posted.at(-1)).toEqual({ type: 'glide:set-layer-flags', locked: [], hidden: [at(1, 1)] });

  const blocked = setup({ noStorage: true });
  blocked.layers.load(TREE, []);
  blocked.press(blocked.row(at(1, 1)), '.lock-btn');
  expect(blocked.row(at(1, 1)).classList.contains('locked-node')).toBe(true);
});

test('text is edited in its row: Enter or leaving saves a change, Escape does not', () => {
  const { layers, edits, row, press } = setup();
  layers.load(TREE, []);
  const start = () => { press(row(at(3, 5)), '.edit-btn'); return row(at(3, 5)).querySelector('.layer-inline-input'); };
  let input = start();
  // The untrimmed text, and one field however often it is asked for.
  expect(input.value).toBe(' Hello ');
  input.value = 'Bye';
  row(at(3, 5)).fire('dblclick');
  expect(row(at(3, 5)).querySelectorAll('.layer-inline-input')[0]).toBe(input);
  // The row it is in does not hear of the pointer.
  expect(['mousedown', 'click', 'dblclick'].map(type => input.fire(type))).toEqual([false, false, false]);
  input.fire('keydown', { key: 'Enter' });
  input.fire('blur');
  expect(edits).toEqual([[at(3, 5), 'Bye', 'line:3:col:4']]);

  layers.render();
  input = start();
  input.value = 'Left';
  input.fire('blur');
  expect(edits.at(-1)).toEqual([at(3, 5), 'Left', 'line:3:col:4']);

  layers.render();
  input = start();
  input.value = 'Dropped';
  input.fire('keydown', { key: 'Escape' });
  input.fire('blur');
  input = start();
  input.fire('blur');
  expect(edits).toHaveLength(2);
  expect(row(at(3, 5)).querySelector('.layer-name').textContent).toBe('Hello');
});

test('a double click edits the text of a row, not of its buttons', () => {
  const { layers, row } = setup();
  layers.load(TREE, []);
  const item = row(at(1, 1));
  item.fire('dblclick', { target: item.querySelector('.lock-btn') });
  expect(item.querySelector('.layer-inline-input')).toBeNull();
  item.fire('dblclick');
  expect(item.querySelector('.layer-inline-input').value).toBe('');
});

test('a row dropped above or below another one moves its element there', () => {
  const { layers, editor, sent, row } = setup();
  layers.load(TREE, []);
  const target = row(at(5, 3)), data: Record<string, string> = {};
  target.getBoundingClientRect = () => ({ top: 100, height: 20 });
  const dataTransfer = { setData: (type: string, value: string) => { data[type] = value; }, getData: (type: string) => data[type] };
  const drop = (clientY: number, onto = target) => onto.fire('drop', { dataTransfer, clientY });
  row(at(2, 3)).fire('dragstart', { dataTransfer });
  target.fire('dragover', { dataTransfer, clientY: 105 });
  expect([target.style.borderTop, target.style.borderBottom]).toEqual(['2px solid var(--accent-color)', '']);
  target.fire('dragover', { dataTransfer, clientY: 115 });
  expect([target.style.borderTop, target.style.borderBottom]).toEqual(['', '2px solid var(--accent-color)']);
  drop(115);
  expect([target.style.borderTop, target.style.borderBottom]).toEqual(['', '']);
  drop(105);
  const move = { type: 'reorder', file: 'src/App.tsx', targetId: at(2, 3), parentId: at(1, 1), siblingId: at(5, 3) };
  expect(sent).toEqual([{ ...move, position: 'after' }, { ...move, position: 'before' }]);
  // The parent is the one around the row it lands on, at any depth.
  const deep = row(at(3, 5));
  deep.getBoundingClientRect = target.getBoundingClientRect;
  data['text/plain'] = at(5, 3);
  drop(105, deep);
  expect(sent.at(-1)).toMatchObject({ targetId: at(5, 3), parentId: at(2, 3), siblingId: at(3, 5), position: 'before' });
  data['text/plain'] = at(2, 3);
  // Not onto itself, not beside the root, and not without a server.
  const own = row(at(2, 3)), root = row(at(1, 1));
  own.getBoundingClientRect = root.getBoundingClientRect = target.getBoundingClientRect;
  drop(105, own);
  drop(105, root);
  editor.open = false;
  drop(105);
  expect(sent).toHaveLength(3);
});

test('without a source tree the panel lists the elements of the page, and a source tree wins over them', () => {
  const { layers, page, labels, rows } = setup();
  const dom = [node('body>main', 'main', { children: [node('body>main>p', 'p', { text: 'Hi' })] })];
  layers.pageTree(page as any, dom);
  expect(labels()).toEqual([['main', ''], ['Hi', 'p']]);
  expect(rows()[1].dataset.source).toBe('body>main>p');
  layers.clear();
  layers.pageTree(page as any, [node('a', 'p', { className: 'lead' }), node('b', 'img', { imageLabel: 'Logo' }), node('c', 'img', { alt: 'Team' }), node('d', 'img', { src: '/cat.png' })]);
  expect(labels()).toEqual([['p', '.lead'], ['Logo', 'img'], ['Team', 'img'], ['cat.png', 'img']]);
  layers.load(TREE, []);
  layers.pageTree(page as any, dom);
  expect(labels()).toHaveLength(4);
  // Without one again, it is back to what the page last reported.
  layers.clear();
  layers.render();
  expect(rows()[0].dataset.source).toBe('body>main');
});

test('each artboard has its elements under its name, and only the page\'s can be dragged', async () => {
  const { layers, dom, trees, mirrors: [mirror], headers, press, rows, asked } = setup({ mirrors: ['bp:md'] });
  layers.load(TREE, []);
  expect(headers().map(header => header.dataset.artboardKey)).toEqual(['home', 'bp:md']);
  expect(dom.count.textContent).toBe('2 artboards · 4 elements');
  trees.set(mirror, [node('src/App.tsx:1:1', 'main', { children: [node('src/App.tsx:5:3', 'img')] })]);
  expect(press(headers()[1], '.layer-caret')).toBe(false);
  expect(asked).toEqual(['bp:md']);
  await settled();
  expect(dom.count.textContent).toBe('2 artboards · 6 elements');
  expect(rows().map(item => [item.dataset.artboardKey, item.getAttribute('draggable')])).toEqual([
    ...Array(4).fill(['home', 'true']), ['bp:md', null], ['bp:md', null],
  ]);
  press(headers()[1], '.layer-caret');
  expect(dom.count.textContent).toBe('2 artboards · 4 elements');
  // Opened again, it is still known.
  press(headers()[1], '.layer-caret');
  expect(asked).toEqual(['bp:md']);
});

test('the same element is marked, and its component outlined, only in the artboard it belongs to', () => {
  const { layers, mirrors: [mirror], editor, rows, labels, headers, dom, press } = setup({ mirrors: ['bp:md'] });
  layers.load([node('line:1:col:0', 'p', { text: 'Hi' })], []);
  layers.pageTree(mirror as any, [node(at(1, 1), 'p', { text: 'Hi' }), node(at(2, 1), 'Card')]);
  layers.activated(mirror as any);
  editor.selected = [at(1, 1)];
  layers.render();
  expect(rows().map(item => item.classList.contains('active'))).toEqual([true, false, false]);
  expect(layers.componentRoots()).toEqual([]);
  // A filter looks into a closed artboard too.
  press(headers()[1], '.layer-caret');
  expect(labels()).toEqual([['Hi', 'p']]);
  dom.search.value = 'card';
  layers.render();
  expect(labels()).toEqual([['Card', '']]);
});

test('the header of an artboard gives it the stage and opens it, by click or key', async () => {
  const { layers, headers, calls, editor, mirrors: [mirror], asked } = setup({ mirrors: ['bp:md'] });
  layers.load(TREE, []);
  calls.length = 0;
  headers()[1].fire('keydown', { key: 'Enter' });
  expect(calls[0]).toBe('activate bp:md');
  expect(editor.active).toBe(mirror);
  expect(asked.length).toBeGreaterThan(0);
  expect(headers().map(header => header.classList.contains('active'))).toEqual([false, true]);
  headers()[1].fire('click');
  expect(calls.filter(call => call.startsWith('activate'))).toHaveLength(1);
});

test('a row of another artboard gives it the stage, then selects there', () => {
  const { layers, page, mirrors: [mirror], rows, calls } = setup({ mirrors: ['bp:md'] });
  layers.load(TREE, []);
  layers.pageTree(mirror as any, [node('src/App.tsx:1:1', 'main')]);
  layers.activated(mirror as any);
  page.posted.length = calls.length = 0;
  rows().at(-1)!.fire('click');
  expect(calls.filter(call => call !== 'icons')).toEqual(['activate bp:md', 'picking']);
  expect(mirror.posted.at(-1)).toEqual({ type: 'glide:select-element-by-id', id: 'src/App.tsx:1:1', isShift: false });
  expect(page.posted).toEqual([]);
});

test('an artboard is asked for its elements when it is loaded and none are known', async () => {
  const { layers, page, trees, mirrors: [md, lg], asked, rows } = setup({ mirrors: ['bp:md', 'bp:lg'] });
  layers.load(TREE, []);
  // It has an address, but the blank page before it is still there.
  md.src = 'http://localhost:7777/';
  (md as any).contentDocument = { URL: 'about:blank' };
  layers.request(md as any);
  expect(asked).toEqual([]);
  (md as any).contentDocument = null;
  trees.set(md, [node('a', 'p')]);
  layers.requestMissing(md as any);
  await settled();
  layers.requestMissing(md as any);
  expect(asked).toEqual(['bp:md']);
  // A page that reports nothing, while it loads again, leaves what is known and the rows as they are.
  layers.activated(md as any);
  const listed = rows();
  expect(listed.at(-1)!.dataset.source).toBe('a');
  trees.set(md, []);
  layers.request(md as any);
  await settled();
  layers.pageTree(md as any, []);
  expect(rows().every((item, index) => item === listed[index])).toBe(true);
  layers.requestMissing(md as any);
  expect(asked.splice(0)).toEqual(['bp:md', 'bp:md']);
  asked.push('bp:md');
  // After a render each new artboard is asked and gets its flags, and the page is not.
  md.posted.length = page.posted.length = 0;
  layers.artboardsRendered(new Set(['bp:md', 'bp:lg']));
  expect(asked).toEqual(['bp:md', 'bp:lg']);
  expect([md, lg].map(frame => frame.posted.map(message => message.type))).toEqual([['glide:set-layer-flags'], ['glide:set-layer-flags']]);
  // One that is gone is forgotten.
  layers.artboardsRendered(new Set(['bp:lg']));
  asked.length = 0;
  layers.requestMissing(md as any);
  expect(asked).toEqual(['bp:md']);
});

test('a page that answers with something else than elements spoils neither the panel nor the next answer', async () => {
  const { layers, page, trees, mirrors: [md], labels, editor, asked } = setup({ mirrors: ['bp:md'] });
  // The page can send anything: no list of children, fields that are not text, and entries that are no element at all.
  const answer = [
    { id: 'a', name: 'p' }, { id: 'b', name: 'ul', children: 'none' }, { id: 'c', name: 'li', text: 5, className: {}, children: [{ id: 'd', name: 'b' }, null] },
    { id: 'e', name: 'img', src: 1, alt: [], imageLabel: 2, children: [] }, null, 'text', { name: 'i', children: [] }, { id: 'f', children: [] }, { id: 7, name: 'i' },
  ];
  const listed = [['p', ''], ['ul', ''], ['li', ''], ['b', ''], ['Image', 'img']];
  layers.pageTree(page as any, answer);
  expect(labels()).toEqual(listed);
  layers.load(TREE, []);
  trees.set(md, answer);
  layers.activated(md as any);
  await settled();
  expect(labels().slice(4)).toEqual(listed);
  // The panel still draws after it, whichever artboard has the stage.
  editor.active = md;
  layers.activated(md as any);
  expect(labels()).toHaveLength(9);
  // An answer without a single element is no answer, so the artboard is asked again.
  trees.set(md, [null, {}]);
  layers.artboardsRendered(new Set());
  await settled();
  expect(labels()).toHaveLength(4);
  asked.length = 0;
  layers.requestMissing(md as any);
  expect(asked).toEqual(['bp:md']);
});

test('an element that a page lists inside itself, or in two places, is drawn once', () => {
  const drawn = (tree: unknown) => {
    const { layers, page, labels } = setup();
    layers.pageTree(page as any, [tree]);
    return labels();
  };
  const loop = node('a', 'nav');
  loop.children = [loop, node('b', 'i')];
  expect(drawn(loop)).toEqual([['nav', ''], ['i', '']]);
  // It keeps the place that comes first in the panel, also when that one is deeper.
  const twice = node('b', 'p');
  expect(drawn(node('r', 'main', { children: [node('a', 'ul', { children: [twice, node('c', 'li')] }), twice, node('d', 'b')] })).map(([name]) => name))
    .toEqual(['main', 'ul', 'p', 'li', 'b']);
  // Shared children would double the rows at every level.
  let shared = node('s', 'b');
  for (let level = 0; level < 8; level++) shared = node('s' + level, 'b', { children: [shared, shared] });
  expect(drawn(shared)).toHaveLength(9);
});

test('nothing is drawn before there is anything to list', () => {
  const { layers, page, rows, headers } = setup();
  layers.activated(page as any);
  layers.artboardsRendered(new Set());
  expect([rows(), headers()]).toEqual([[], []]);
});
