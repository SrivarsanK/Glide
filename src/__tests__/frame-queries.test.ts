import { expect, test } from 'vitest';
import vm from 'node:vm';
import { createFrameQueries } from '../../packages/core/src/frame-queries.js';
import { buildBridgeScript } from '../../packages/vite-plugin/src/index.js';
import { getEditorHTML } from '../../packages/overlay/src/editor-html.js';

const attributes = { source: 'data-gl-source', selected: 'data-glide-selected', hover: 'data-glide-hover' };

function element(localName: string, source: string | null, parentElement: any = null, position = 'static') {
  const attrs: Record<string, string> = source ? { 'data-gl-source': source } : {};
  return { localName, tagName: localName.toUpperCase(), parentElement, position, clientLeft: 0, clientTop: 0, scrollLeft: 0, scrollTop: 0,
    hasAttribute: (name: string) => name in attrs, getAttribute: (name: string) => attrs[name] ?? null,
    getBoundingClientRect: () => ({ left: 10, top: 20, width: 100, height: 50 }) };
}

function page() {
  const main = element('main', 'App.tsx:3:5', null, 'relative');
  const span = element('span', 'App.tsx:4:7', main);
  const win = { scrollX: 0, scrollY: 0,
    getComputedStyle: (el: any) => ({ position: el.position, transform: 'none', backgroundColor: 'rgb(1, 2, 3)' }),
    document: { elementFromPoint: () => span, querySelectorAll: () => [main, span, element('main', 'App.tsx:3:5')] } };
  return win;
}

test('overruled names the styles that something else decides, and leaves the element as it was', () => {
  for (const own of [null, 'background-color: navy']) {
    // The class sets the color and the width. A style of the element wins over the class.
    const inClass: Record<string, string> = { color: 'red', width: '4px', 'background-color': 'white', '--gap': '2px' };
    let inline = new Map<string, string>(own ? [['background-color', 'navy']] : []), attribute = own;
    const style = {
      getPropertyValue: (name: string) => inline.get(name) ?? '', getPropertyPriority: () => '',
      setProperty(name: string, value: string) { if (value) inline.set(name, value); else inline.delete(name); attribute = 'changed'; },
      set cssText(text: string) { inline = new Map(text ? [text.split(': ') as [string, string]] : []); attribute = text; },
    };
    const el = { style, getAttribute: (name: string) => name === 'style' ? attribute : 'App.tsx:3:5', removeAttribute() { attribute = null; } };
    const win = { getComputedStyle: () => ({ getPropertyValue: (name: string) => inline.get(name) ?? inClass[name] ?? '' }), document: { querySelectorAll: () => [el] } };
    const run = createFrameQueries(win, attributes), styles = { color: 'red', backgroundColor: 'white', width: '9px', '--gap': '2px' };
    expect(run('overruled', { source: 'App.tsx:3:5', styles })).toEqual(own ? ['backgroundColor', 'width'] : ['width']);
    expect([attribute, [...inline]]).toEqual(own ? [own, [['background-color', 'navy']]] : [null, []]);
    expect(run('overruled', { source: 'App.tsx:9:9', styles })).toBeNull();
  }
});

test('overruled reads the selected one of the elements with the same source', () => {
  const card = (marked: boolean) => ({ getAttribute: (name: string) => name === attributes.source ? 'Card.tsx:3:5' : null, hasAttribute: (name: string) => marked && name === attributes.selected, removeAttribute() {},
    style: { getPropertyValue: () => '', getPropertyPriority: () => '', setProperty() {} } });
  const ask = (...marked: boolean[]) => {
    const cards = marked.map(card), read: number[] = [];
    const win = { getComputedStyle: (el: ReturnType<typeof card>) => ({ getPropertyValue: () => { read.push(cards.indexOf(el)); return ''; } }), document: { querySelectorAll: () => cards } };
    createFrameQueries(win, attributes)('overruled', { source: 'Card.tsx:3:5', styles: { color: 'red' } });
    return [...new Set(read)];
  };
  expect([ask(false, true), ask(false, false)]).toEqual([[1], [0]]);
});

test('inspect reads any stamped element, and a strict export misses quietly', () => {
  const main = { ...element('main', 'App.tsx:3:5'), children: [{}, {}, {}] };
  const win = { scrollX: 5, scrollY: 7,
    getComputedStyle: () => ({ display: 'block', fontSize: '20px', backgroundColor: 'rgb(0, 0, 0)', padding: '', position: 'static', transform: 'none' }),
    document: { querySelector: () => null, querySelectorAll: () => [main], elementFromPoint: () => main } };
  const run = createFrameQueries(win, attributes);
  const found = run('inspect', { source: 'App.tsx:3:5' }) as { styles: Record<string, string> };
  expect(found).toMatchObject({ source: 'App.tsx:3:5', tag: 'main', childCount: 3,
    box: { x: 15, y: 27, width: 100, height: 50 }, styles: { display: 'block', fontSize: '20px', backgroundColor: 'rgb(0, 0, 0)' } });
  expect(found.styles.padding).toBeUndefined();
  expect(run('inspect', { source: 'Nope.tsx:1:1' })).toBeNull();
  expect(run('export', { source: 'Nope.tsx:1:1', strict: true })).toBeNull();
});

test('an agent page capture is the scrolled window, not the whole page', () => {
  const body = { ...element('body', null), cloneNode: () => ({ removeAttribute() {}, querySelectorAll: () => [] }),
    getBoundingClientRect: () => ({ left: 0, top: -2400, width: 1440, height: 9000 }) };
  const win = { innerWidth: 1440, innerHeight: 900, XMLSerializer: class { serializeToString() { return '<body></body>'; } },
    getComputedStyle: () => ({ backgroundColor: 'rgb(255, 255, 255)', marginLeft: '0px', marginTop: '8px' }),
    document: { body, styleSheets: [], querySelectorAll: () => [] } };
  const run = createFrameQueries(win, attributes);
  const shot = run('export', { viewport: true }) as any;
  expect(shot).toMatchObject({ label: 'canvas', width: 1440, height: 900 });
  expect(shot.html).toBe('<div style="transform:translate(0px,-2408px)"><body></body></div>');
  // The user's own export still takes the whole page.
  expect(run('export', {})).toMatchObject({ width: 1440, height: 9000, html: '<body></body>' });
});

test('a point resolves to the nearest authored container and an offset in its containing block', () => {
  const run = createFrameQueries(page(), attributes);
  expect(run('container-at', { x: 40, y: 60 })).toEqual({ parentId: 'App.tsx:3:5', x: 30, y: 40 });
  expect(run('first-container', {})).toEqual({ parentId: 'App.tsx:3:5' });
  expect(run('sources', {})).toEqual(['App.tsx:3:5', 'App.tsx:4:7', 'App.tsx:3:5']);
  expect(run('unknown', {})).toBeNull();
});

test('outer-html strips all data-gl-* and data-glide-* attributes from element and descendants', () => {
  const mkClone = (tag: string, attrs: Record<string, string>, kids: any[] = []) => {
    const map = { ...attrs };
    return {
      get attributes() { return Object.keys(map).map(name => ({ name, value: map[name] })); },
      removeAttribute(name: string) { delete map[name]; },
      querySelectorAll() { return kids; },
      get outerHTML() {
        const rendered = Object.entries(map).map(([k, v]) => `${k}="${v}"`).join(' ');
        const inner = kids.map(k => k.outerHTML).join('');
        return `<${tag}${rendered ? ' ' + rendered : ''}>${inner}</${tag}>`;
      },
    };
  };
  const target = {
    ...element('div', 'App.tsx:3:5'),
    cloneNode() {
      const child = mkClone('span', { class: 'label', 'data-gl-source': 'App.tsx:4:7', 'data-glide-hover': 'true' });
      return mkClone('div', { class: 'card', 'data-gl-source': 'App.tsx:3:5', 'data-glide-selected': 'true' }, [child]);
    },
  };
  const win = { document: { querySelectorAll: () => [target] } };
  const run = createFrameQueries(win, attributes);
  expect(run('outer-html', { source: 'App.tsx:3:5' })).toBe('<div class="card"><span class="label"></span></div>');
  expect(run('outer-html', { source: 'Missing.tsx:1:1' })).toBeNull();
});

test('notes returns what the editor saved in the page origin before it moved to its own', () => {
  const win = { ...page(), localStorage: { getItem: (key: string) => key === 'glide_canvas_comments' ? '[{"id":"c_1"}]' : null } };
  expect(createFrameQueries(win, attributes)('notes', {})).toBe('[{"id":"c_1"}]');
});

test('the function is self-contained, so it runs in the editor page and in the bridge', () => {
  const source = createFrameQueries.toString();
  const run = vm.runInNewContext(`(${source})`)(page(), attributes);
  expect(run('first-container', {})).toEqual({ parentId: 'App.tsx:3:5' });
  expect(getEditorHTML()).toMatch(/case ["']container-at["']/);
  expect(buildBridgeScript('data-gl-source', 'data-glide-hover', 'data-glide-selected', 4)).toMatch(/case ["']container-at["']/);
});

test('the bridge answers a query from the editor with the same id', () => {
  const sent: any[] = [];
  const listeners: Record<string, ((event: any) => void)[]> = {};
  const parent = { postMessage: (message: any) => sent.push(message) };
  const main = element('main', 'App.tsx:3:5');
  const node = () => ({ style: {}, setAttribute() {}, appendChild() {}, addEventListener() {}, classList: { add() {}, remove() {} } });
  const document: any = { referrer: 'http://127.0.0.1:5173/__glide/', readyState: 'complete', documentElement: node(), head: node(), body: node(),
    createElement: node, addEventListener() {}, querySelectorAll: () => [main], querySelector: () => null, elementFromPoint: () => main };
  const window: any = { parent, top: {}, document, location: { ancestorOrigins: ['http://127.0.0.1:5173'], href: 'http://localhost:5173/' },
    addEventListener: (type: string, listener: (event: any) => void) => { (listeners[type] ||= []).push(listener); },
    getComputedStyle: () => ({ position: 'static', transform: 'none' }), requestAnimationFrame: () => 0, setTimeout: () => 0, setInterval: () => 0,
    MutationObserver: class { observe() {} }, ResizeObserver: class { observe() {} } };
  window.window = window;
  vm.runInNewContext(buildBridgeScript('data-gl-source', 'data-glide-hover', 'data-glide-selected', 4),
    { ...window, window, document, URL, console, MutationObserver: window.MutationObserver, ResizeObserver: window.ResizeObserver });
  const message = (origin: string) => ({ source: parent, origin, data: { type: 'glide:query', id: 7, query: 'first-container', payload: {} } });
  for (const listener of listeners.message || []) listener(message('http://evil.test'));
  expect(sent.filter(item => item.type === 'glide:query-result')).toEqual([]);
  for (const listener of listeners.message || []) listener(message('http://127.0.0.1:5173'));
  expect(sent.filter(item => item.type === 'glide:query-result')).toEqual([{ type: 'glide:query-result', id: 7, result: { parentId: 'App.tsx:3:5' } }]);
});

function row(display: string, flexDirection = 'row') {
  const box = (source: string | null, left: number, top: number, position = 'static') => ({ ...element('div', source, null, position),
    getBoundingClientRect: () => ({ left, top, width: 100, height: 50 }) });
  const children = [box('App.tsx:4:7', 0, 0), box('Card.tsx:1:1', 120, 0), box('App.tsx:6:7', 240, 0), box('App.tsx:7:7', 360, 0, 'absolute')];
  const container = { ...element('section', 'App.tsx:3:5', null, 'relative'), children };
  const win = { scrollX: 0, scrollY: 0, getComputedStyle: (el: any) => el === container
    ? { position: 'relative', transform: 'none', display, flexDirection, flexWrap: 'nowrap' } : { position: el.position, transform: 'none' },
  document: { elementFromPoint: () => container, querySelectorAll: () => [] } };
  return createFrameQueries(win, attributes);
}

test('a drop point names the in-flow sibling from the same file that a new element goes next to', () => {
  // Between the first and third children; the second is another file's component, the last is out of flow.
  expect(row('flex')('container-at', { x: 150, y: 25 })).toMatchObject({ siblingId: 'App.tsx:6:7', position: 'before' });
  expect(row('flex')('container-at', { x: 60, y: 25 })).toMatchObject({ siblingId: 'App.tsx:6:7', position: 'before' });
  expect(row('flex')('container-at', { x: 20, y: 25 })).toMatchObject({ siblingId: 'App.tsx:4:7', position: 'before' });
  expect(row('flex')('container-at', { x: 500, y: 25 })).toMatchObject({ siblingId: 'App.tsx:6:7', position: 'after' });
  expect(row('flex', 'row-reverse')('container-at', { x: 500, y: 25 })).toMatchObject({ siblingId: 'App.tsx:4:7', position: 'before' });
  // In a block container, order follows the vertical axis.
  expect(row('block')('container-at', { x: 500, y: 10 })).toMatchObject({ siblingId: 'App.tsx:4:7', position: 'before' });
});

test('a reversed wrapping row orders each line right to left', () => {
  const box = (source: string, left: number, top: number) => ({ ...element('div', source), getBoundingClientRect: () => ({ left, top, width: 100, height: 50 }) });
  const container = { ...element('section', 'App.tsx:3:5', null, 'relative'), children: [box('App.tsx:4:7', 120, 0), box('App.tsx:5:7', 0, 0), box('App.tsx:6:7', 120, 60)] };
  const win = { scrollX: 0, scrollY: 0, getComputedStyle: (el: any) => el === container
    ? { position: 'relative', transform: 'none', display: 'flex', flexDirection: 'row-reverse', flexWrap: 'wrap' } : { position: 'static', transform: 'none' },
  document: { elementFromPoint: () => container, querySelectorAll: () => [] } };
  expect(createFrameQueries(win, attributes)('container-at', { x: 250, y: 25 })).toMatchObject({ siblingId: 'App.tsx:4:7', position: 'before' });
});

test('wrap-reverse orders the lines bottom to top', () => {
  const box = (source: string, left: number, top: number) => ({ ...element('div', source), getBoundingClientRect: () => ({ left, top, width: 100, height: 50 }) });
  // Source order A, B on the bottom line, then C on the line above.
  const container = { ...element('section', 'App.tsx:3:5', null, 'relative'), children: [box('App.tsx:4:7', 120, 60), box('App.tsx:5:7', 0, 60), box('App.tsx:6:7', 120, 0)] };
  const win = { scrollX: 0, scrollY: 0, getComputedStyle: (el: any) => el === container
    ? { position: 'relative', transform: 'none', display: 'flex', flexDirection: 'row-reverse', flexWrap: 'wrap-reverse' } : { position: 'static', transform: 'none' },
  document: { elementFromPoint: () => container, querySelectorAll: () => [] } };
  expect(createFrameQueries(win, attributes)('container-at', { x: 250, y: 25 })).toMatchObject({ siblingId: 'App.tsx:6:7', position: 'before' });
  expect(createFrameQueries(win, attributes)('container-at', { x: 250, y: 85 })).toMatchObject({ siblingId: 'App.tsx:4:7', position: 'before' });
});

test('a wrapped line spans all its items, also when their heights differ', () => {
  const box = (source: string, left: number, top: number, height: number) => ({ ...element('div', source), getBoundingClientRect: () => ({ left, top, width: 100, height }) });
  // One bottom-aligned line: the short A sits lower than the tall B.
  const container = { ...element('section', 'App.tsx:3:5', null, 'relative'), children: [box('App.tsx:4:7', 120, 90, 20), box('App.tsx:5:7', 0, 60, 50)] };
  const win = { scrollX: 0, scrollY: 0, getComputedStyle: (el: any) => el === container
    ? { position: 'relative', transform: 'none', display: 'flex', flexDirection: 'row-reverse', flexWrap: 'wrap-reverse' } : { position: 'static', transform: 'none' },
  document: { elementFromPoint: () => container, querySelectorAll: () => [] } };
  expect(createFrameQueries(win, attributes)('container-at', { x: 210, y: 75 })).toMatchObject({ siblingId: 'App.tsx:4:7', position: 'before' });
});

test('a grid item spanning two rows does not merge them', () => {
  const box = (source: string, left: number, top: number, height: number) => ({ ...element('div', source), getBoundingClientRect: () => ({ left, top, width: 100, height }) });
  // A spans both rows; B is in the first row and C in the second.
  const container = { ...element('section', 'App.tsx:3:5', null, 'relative'), children: [box('App.tsx:4:7', 0, 0, 110), box('App.tsx:5:7', 120, 0, 50), box('App.tsx:6:7', 120, 60, 50)] };
  const win = { scrollX: 0, scrollY: 0, getComputedStyle: (el: any) => el === container
    ? { position: 'relative', transform: 'none', display: 'grid', flexDirection: 'row', flexWrap: 'nowrap' } : { position: 'static', transform: 'none' },
  document: { elementFromPoint: () => container, querySelectorAll: () => [] } };
  expect(createFrameQueries(win, attributes)('container-at', { x: 115, y: 85 })).toMatchObject({ siblingId: 'App.tsx:6:7', position: 'before' });
});

test('link-info and export match remapped :hash source IDs and export targets the requested source first', () => {
  const main = { ...element('main', 'App.tsx:3:5'), attributes: { 'data-glide-selected': '' },
    cloneNode() { return { removeAttribute() {}, querySelectorAll: () => [] }; } };
  const svgAttrs = new Map<string, string>([['data-gl-source', 'App.tsx:4:7'], ['data-glide-selected', '']]);
  const svg: any = {
    localName: 'svg', tagName: 'SVG', parentElement: main, position: 'static',
    hasAttribute: (name: string) => svgAttrs.has(name),
    getAttribute: (name: string) => svgAttrs.get(name) ?? null,
    getBoundingClientRect: () => ({ left: 10, top: 20, width: 40, height: 40 }),
    cloneNode() {
      const clonedAttrs = new Map(svgAttrs);
      return {
        tagName: 'SVG',
        removeAttribute: (name: string) => clonedAttrs.delete(name),
        querySelectorAll: () => [],
        get _attrs() { return [...clonedAttrs.keys()]; },
      };
    },
  };
  const win = {
    scrollX: 0, scrollY: 0,
    XMLSerializer: class { serializeToString(node: any) { return JSON.stringify(node._attrs || []); } },
    getComputedStyle: () => ({ position: 'static', transform: 'none', backgroundColor: 'rgb(0, 0, 0)' }),
    document: {
      styleSheets: [],
      body: main,
      querySelector: (sel: string) => (sel === '[data-glide-selected]' ? main : null),
      querySelectorAll: (sel: string) => (sel === '[data-gl-source]' ? [main, svg] : []),
    },
  };
  const run = createFrameQueries(win, attributes);
  expect(run('link-info', { source: 'App.tsx:4:7:deadbeef' })).toMatchObject({ tag: 'svg' });
  const exported = run('export', { source: 'App.tsx:4:7:deadbeef' }) as any;
  expect(exported.label).toBe('svg');
  expect(exported.svg).not.toContain('data-glide-selected');
});

test('a comment pin finds the nearest stamped element under it', () => {
  const main = element('main', 'App.tsx:3:5');
  const text = element('b', null, element('span', 'App.tsx:4:7', main));
  const at = (hit: any) => createFrameQueries({ document: { elementFromPoint: () => hit } }, attributes)('element-at', { x: 1, y: 1 });
  expect(at(text)).toEqual({ source: 'App.tsx:4:7', tag: 'span' });
  expect(at(element('div', null))).toBeNull();
  expect(at(null)).toBeNull();
});
