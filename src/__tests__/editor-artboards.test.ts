import { afterEach, expect, test, vi } from 'vitest';
import { createArtboards } from '../../packages/overlay/src/editor/artboards.js';
import { fakeCanvas, fakeStorage, type FakeElement } from './fake-dom.js';

const EDITOR = 'http://127.0.0.1:7777/__glide/';
const PROXY = '/__glide_proxy__';
const APP = 'http://localhost:7777/__glide_proxy__/';
const BREAKPOINTS: [string, string][] = [['md', '48rem'], ['lg', '64rem']];

afterEach(() => vi.unstubAllGlobals());

/** Artboards on a stand-in canvas. `calls` is what they told the rest of the editor, in order. */
function setup(savedLayout?: object) {
  const { document, ...dom } = fakeCanvas();
  const storage = fakeStorage(savedLayout ? { layout: JSON.stringify(savedLayout) } : {});
  const answers: (string | null)[] = [], toasts: string[] = [], calls: string[] = [];
  const editor = { selecting: true, selected: '', href: '', zoom: 0.5 };
  vi.stubGlobal('document', document);
  vi.stubGlobal('localStorage', storage);
  vi.stubGlobal('window', { location: { href: EDITOR }, prompt: () => answers.shift() });
  vi.stubGlobal('Option', function (text: string) { const option = document.createElement('option'); option.value = option.textContent = text; return option; });
  const note = (name: string) => (...args: unknown[]) => { calls.push([name, ...args].join(' ')); };
  dom.page.style.width = '1440px';
  dom.page.style.height = '800px';
  const artboards = createArtboards({
    // `any` here and below: a fake element has only the parts of a real one that this module uses.
    dom: dom as any,
    layoutKey: 'layout',
    appBase: PROXY,
    canvas: () => ({ zoom: editor.zoom, snapObject: true, snapPixel: false, componentRoots: ['Card.tsx:1:1'], guides: [{ axis: 'x', position: 8 }] }),
    selecting: () => editor.selecting,
    selectedSource: () => editor.selected,
    pageHref: () => editor.href,
    toast: (_kind, message) => { toasts.push(message); },
    commitField: note('commit'),
    clearSelection: () => { calls.push('clear selection'); editor.selected = ''; },
    synced: note('synced') as any,
    activated: note('activated') as any,
    rendered: keys => { calls.push('rendered ' + [...keys].join(',')); },
    addressed: note('addressed'),
    widthChanged: note('width changed'),
    resized: note('resized'),
  });
  const columns = () => dom.host.querySelectorAll('.breakpoint-column');
  const column = (key: string) => columns().find(item => item.dataset.key === key)!;
  const frame = (key: string) => column(key).querySelector('iframe')!;
  const label = (key: string) => column(key).querySelector('.breakpoint-label')!;
  const places = () => columns().map(item => `${item.dataset.key} ${item.style.left} ${item.style.top}`);
  const saved = () => JSON.parse(storage.items.layout ?? 'null');
  const showBreakpoints = () => { artboards.setBreakpoints(BREAKPOINTS); dom.breakpointsButton.fire('click'); };
  /** The page is loaded, and /about and /blog/[slug] are the routes of the app. */
  const loaded = () => { artboards.load(APP); artboards.setRoutes([{ path: '/about' }, { path: '/blog/[slug]' }]); calls.length = 0; };
  return { artboards, ...dom, document, editor, answers, toasts, calls, storage, columns, column, frame, label, places, saved, showBreakpoints, loaded };
}

const real = (element: FakeElement) => element as any as HTMLIFrameElement;
const types = (frame: FakeElement) => frame.posted.map(message => message.type);
const MIRRORS = ['bp:base:767', 'bp:md:768', 'bp:lg:1024'];

// ── The stage ────────────────────────────────────────────────────────────────────────────────────
test('the page and every artboard are the frames, the page first', () => {
  const { artboards, page, frame, showBreakpoints } = setup();
  showBreakpoints();
  expect(artboards.frames()).toEqual([page, ...MIRRORS.map(frame)]);
  expect(artboards.active()).toBe(page);
});

test('the editing stage moves into the artboard that takes it, and the id that marks it goes with it', () => {
  const { artboards, page, wrapper, document, column, frame, showBreakpoints } = setup();
  showBreakpoints();
  const [first, second] = MIRRORS;
  const parts = ['grid-overlay', 'iframe-blocker', 'draw-preview', 'overlay-svg', 'comments-container'];
  artboards.activate(real(frame(first)));
  expect(artboards.active()).toBe(frame(first));
  expect(document.getElementById('frame-wrapper')).toBe(column(first));
  expect(parts.map(id => document.getElementById(id)!.parentElement === column(first))).toEqual(parts.map(() => true));
  // Objects drawn on the canvas stay with the page.
  expect(document.getElementById('workspace-objects')!.parentElement).toBe(wrapper);
  artboards.activate(real(frame(second)));
  expect(document.getElementById('frame-wrapper')).toBe(column(second));
  expect(column(first).querySelector('#overlay-svg')).toBeNull();
  artboards.activate(real(page));
  expect(document.getElementById('frame-wrapper')).toBe(wrapper);
  expect(document.getElementById('overlay-svg')!.parentElement).toBe(wrapper);
  expect(artboards.active()).toBe(page);
});

test('taking the stage commits a typed value, drops the old selection and primes the new artboard', () => {
  const { artboards, page, frame, editor, calls, showBreakpoints } = setup();
  showBreakpoints();
  const mirror = frame(MIRRORS[0]);
  editor.selected = 'App.tsx:3:1';
  calls.length = page.posted.length = mirror.posted.length = 0;
  artboards.activate(real(mirror));
  // A value being typed is committed to the selection it began on, before that selection is dropped.
  expect(calls.map(call => call.split(' ')[0])).toEqual(['commit', 'clear', 'synced', 'activated']);
  expect(page.posted).toEqual([{ type: 'glide:clear-selection' }, { type: 'glide:highlight', source: '' }]);
  expect(mirror.posted).toEqual([
    { type: 'glide:set-zoom', zoom: 0.5 },
    { type: 'glide:set-snap-object', enabled: true },
    { type: 'glide:set-snap-pixel', enabled: false },
    { type: 'glide:update-component-roots', roots: ['Card.tsx:1:1'] },
    { type: 'glide:update-user-guides', guides: [{ axis: 'x', position: 8 }] },
    { type: 'glide:highlight', source: '' },
  ]);
});

test('activating the artboard that has the stage, or one without a place on the canvas, does nothing', () => {
  const { artboards, page, frame, document, calls, showBreakpoints } = setup();
  showBreakpoints();
  const mirror = real(frame(MIRRORS[0]));
  artboards.activate(mirror);
  calls.length = 0;
  artboards.activate(mirror);
  artboards.activate(real(document.createElement('iframe')));
  expect(calls).toEqual([]);
  expect(artboards.active()).toBe(mirror);
  expect(page.detached).toBe(0);
});

test('an artboard that left the canvas is not the active one', () => {
  const { artboards, page, column, frame, showBreakpoints } = setup();
  showBreakpoints();
  artboards.activate(real(frame(MIRRORS[0])));
  column(MIRRORS[0]).remove();
  expect(artboards.active()).toBe(page);
  expect(artboards.frames()).toHaveLength(3);
});

test('the selected element glows in every artboard but the one it is selected in', () => {
  const { artboards, page, frame, editor, showBreakpoints } = setup();
  const highlight = (element: FakeElement) => element.posted.filter(message => message.type === 'glide:highlight').at(-1)?.source;
  editor.selected = 'App.tsx:3:1';
  artboards.highlight();
  // The page alone has nothing to glow in.
  expect(page.posted).toEqual([]);
  showBreakpoints();
  artboards.activate(real(frame(MIRRORS[0])));
  editor.selected = 'App.tsx:3:1';
  artboards.highlight();
  expect([page, ...MIRRORS.map(frame)].map(highlight)).toEqual(['App.tsx:3:1', '', 'App.tsx:3:1', 'App.tsx:3:1']);
});

test('any tool but Select puts the stage on the page and keeps the artboards out of the way', () => {
  const { artboards, page, host, frame, editor, showBreakpoints } = setup();
  showBreakpoints();
  artboards.activate(real(frame(MIRRORS[0])));
  editor.selecting = false;
  artboards.syncTool();
  expect(artboards.active()).toBe(page);
  expect(host.classList.contains('inert')).toBe(true);
  editor.selecting = true;
  artboards.syncTool();
  expect(host.classList.contains('inert')).toBe(false);
});

// ── Breakpoint artboards ─────────────────────────────────────────────────────────────────────────
test('the Breakpoints button shows the page at the other widths of the theme, and hides them again', () => {
  const { artboards, page, host, breakpointsButton, frame, columns, places, calls, loaded, showBreakpoints } = setup();
  loaded();
  showBreakpoints();
  expect(breakpointsButton.getAttribute('aria-pressed')).toBe('true');
  expect(host.classList.contains('on')).toBe(true);
  expect(artboards.specs().map(spec => spec.key)).toEqual(MIRRORS);
  expect(MIRRORS.map(key => `${frame(key).src} ${frame(key).style.width} ${frame(key).style.height}`))
    .toEqual([`${APP} 767px 800px`, `${APP} 768px 800px`, `${APP} 1024px 800px`]);
  // They stand in a row to the right of the page, 60 apart.
  expect(places()).toEqual(['bp:base:767 1500px 0px', 'bp:md:768 2327px 0px', 'bp:lg:1024 3155px 0px']);
  expect(calls.at(-1)).toBe('rendered ' + MIRRORS.join(','));
  breakpointsButton.fire('click');
  expect(breakpointsButton.getAttribute('aria-pressed')).toBe('false');
  expect(host.classList.contains('on')).toBe(false);
  expect(columns()).toEqual([]);
  expect(artboards.active()).toBe(page);
});

test('new breakpoints redraw the artboards only while they are shown', () => {
  const { artboards, columns, breakpointsButton, calls } = setup();
  artboards.setBreakpoints(BREAKPOINTS);
  expect(calls).toEqual([]);
  expect(artboards.breakpoints()).toEqual(BREAKPOINTS);
  breakpointsButton.fire('click');
  artboards.setBreakpoints([['sm', '40rem']]);
  expect(columns().map(column => column.dataset.key)).toEqual(['bp:base:639', 'bp:sm:640']);
});

test('an artboard whose width did not change stays in place instead of reloading', () => {
  const { artboards, page, frame, columns, showBreakpoints } = setup();
  showBreakpoints();
  const [narrow, , wide] = MIRRORS.map(frame);
  artboards.setWidth(1440);
  artboards.setWidth(768);
  expect(columns().map(column => column.dataset.key)).toEqual(['bp:base:767', 'bp:lg:1024']);
  expect(frame(MIRRORS[0])).toBe(narrow);
  expect(frame(MIRRORS[2])).toBe(wide);
  expect([page, narrow, wide].map(element => element.detached)).toEqual([0, 0, 0]);
});

test('an artboard that is about to go gives the stage back to the page first, and one that stays keeps it', () => {
  const { artboards, page, wrapper, document, frame, showBreakpoints } = setup();
  showBreakpoints();
  artboards.activate(real(frame('bp:md:768')));
  artboards.setWidth(1024);
  expect(artboards.active()).toBe(frame('bp:md:768'));
  artboards.setWidth(768);
  expect(artboards.active()).toBe(page);
  // The parts of the stage came back with it.
  expect(document.getElementById('overlay-svg')!.parentElement).toBe(wrapper);
});

test('a click on the name of a breakpoint swaps it with the page, and a width that no breakpoint has is kept', () => {
  const { artboards, page, label, columns, breakpointSelect, document, showBreakpoints } = setup();
  ['', 'md', 'lg'].forEach(name => { const option = document.createElement('option'); option.value = name; breakpointSelect.append(option); });
  artboards.setWidth(1300);
  showBreakpoints();
  label('bp:md:768').fire('click');
  expect(page.style.width).toBe('768px');
  expect(artboards.width()).toBe(768);
  expect(breakpointSelect.value).toBe('md');
  expect(columns().map(column => column.dataset.key)).toEqual(expect.arrayContaining(['bp:1300:1300', 'bp:base:767', 'bp:lg:1024']));
  label('bp:base:767').fire('click');
  expect(breakpointSelect.value).toBe('');
});

// ── The size of the page ─────────────────────────────────────────────────────────────────────────
test('the page takes a width and a height within limits, and the breakpoint artboards follow its height', () => {
  const { artboards, page, wrapper, frame, calls, answers, loaded, showBreakpoints } = setup();
  loaded();
  showBreakpoints();
  answers.push('hello');
  artboards.addRoute('/blog/[slug]');
  wrapper.style.height = '500px';
  calls.length = 0;
  artboards.setWidth(1200);
  expect(calls.filter(call => !call.startsWith('rendered'))).toEqual(['width changed', 'resized 1200 800']);
  calls.length = 0;
  artboards.setWidth(1200);
  // Staged edits go to other artboards only when a width really changed.
  expect(calls).not.toContain('width changed');
  calls.length = 0;
  artboards.setHeight(900);
  expect(calls).toEqual(['resized 1200 900']);
  expect([page.style.height, frame(MIRRORS[0]).style.height, frame('route:1').style.height, wrapper.style.height]).toEqual(['900px', '900px', '800px', undefined]);
  for (const bad of [99, 4001, NaN, Infinity]) { artboards.setWidth(bad); artboards.setHeight(bad); }
  expect([page.style.width, page.style.height, artboards.width()]).toEqual(['1200px', '900px', 1200]);
});

test('an artboard that fits its content follows it past a few pixels, within limits, and a fixed one does not', () => {
  const { artboards, frame, loaded } = setup();
  loaded();
  artboards.addRoute('/about');
  const fit = frame('route:1');
  const report = (height: number) => { artboards.fitHeight(real(fit), height); return fit.style.height; };
  expect([802, 1500, 999999, 3, NaN].map(report)).toEqual(['800px', '1500px', '20000px', '200px', '200px']);
  fit.dataset.fit = '';
  expect(report(3000)).toBe('200px');
  expect(fit.dataset.documentHeight).toBe('3000');
});

// ── Page artboards ───────────────────────────────────────────────────────────────────────────────
test('only a route of the app becomes a page artboard, and a bad value is refused', () => {
  const { artboards, answers, toasts, columns, loaded } = setup();
  const paths = () => artboards.specs().map(spec => spec.name);
  artboards.setRoutes([{ path: '/about' }]);
  artboards.addRoute('/about');
  expect(toasts).toEqual(['Load the app before adding a page.']);
  loaded();
  artboards.addRoute('/missing');
  answers.push(null);
  artboards.addRoute('/blog/[slug]');
  expect(toasts).toHaveLength(1);
  answers.push('a/b');
  artboards.addRoute('/blog/[slug]');
  expect(toasts.at(-1)).toBe('That value cannot be used in /blog/[slug].');
  expect(paths()).toEqual([]);
  answers.push('hello');
  artboards.addRoute('/blog/[slug]');
  artboards.addRoute('/about');
  expect(paths()).toEqual(['/blog/hello', '/about']);
  for (let index = 2; index < 13; index++) artboards.addRoute('/about');
  expect(columns()).toHaveLength(12);
  expect(toasts.at(-1)).toBe('At most 12 page artboards.');
});

test('adding a page is one save and one render, and it opens at the width of the page', () => {
  const { artboards, frame, saved, calls, loaded } = setup();
  loaded();
  artboards.setWidth(1200);
  calls.length = 0;
  artboards.addRoute('/about');
  expect(calls).toEqual(['rendered route:1']);
  expect(saved()).toEqual({ version: 1, seq: 1, positions: {}, routes: [{ id: 1, template: '/about', path: '/about', width: 1200, height: 0, scheme: 'auto' }] });
  expect(frame('route:1').src).toBe('http://localhost:7777/__glide_proxy__/about');
  expect(frame('route:1').style.width).toBe('1200px');
});

test('a page restored before the app loaded gets its address once the app has one, and then keeps it', () => {
  const route = { id: 4, template: '/about', path: '/about', width: 800, height: 640, scheme: 'dark' };
  const { artboards, frame, places, showBreakpoints } = setup({ version: 1, seq: 4, routes: [route], positions: { 'route:4': { x: -900, y: 40 } } });
  showBreakpoints();
  expect(artboards.specs().map(spec => spec.key)).toEqual([...MIRRORS, 'route:4']);
  expect(frame('route:4').getAttribute('src')).toBeNull();
  artboards.load(APP);
  expect(frame('route:4').src).toBe('http://localhost:7777/__glide_proxy__/about');
  expect([frame('route:4').style.width, frame('route:4').style.height]).toEqual(['800px', '640px']);
  expect(places().at(-1)).toBe('route:4 -900px 40px');
  artboards.load('http://localhost:9999/__glide_proxy__/');
  expect(frame('route:4').src).toBe('http://localhost:7777/__glide_proxy__/about');
});

test('Settings change the size and the scheme of a page artboard, refuse a bad value, and Remove forgets it', () => {
  const { artboards, column, frame, saved, storage, calls, loaded } = setup();
  loaded();
  artboards.addRoute('/about');
  const [, settings, remove] = column('route:1').querySelectorAll('.breakpoint-label');
  settings.fire('click');
  const [width, height] = column('route:1').querySelectorAll('input');
  const scheme = column('route:1').querySelector('select')!;
  const change = (control: FakeElement, value: string) => { control.value = value; control.fire('change'); return control.value; };
  calls.length = 0;
  change(width, '640');
  // Staged edits for other breakpoints reach it now, or no longer do.
  expect(calls).toEqual(['width changed', 'rendered route:1']);
  change(height, '900');
  expect([frame('route:1').style.width, frame('route:1').style.height]).toEqual(['640px', '900px']);
  expect([change(width, '50'), change(height, '10')]).toEqual(['640', '900']);
  frame('route:1').posted.length = 0;
  change(scheme, 'dark');
  change(height, '');
  // The scheme is sent once, when it changes, and again to a page that reloaded.
  expect(types(frame('route:1')).filter(type => type === 'glide:set-color-scheme')).toHaveLength(1);
  artboards.sync(real(frame('route:1')));
  expect(frame('route:1').posted.at(-1)).toEqual({ type: 'glide:set-color-scheme', scheme: 'dark' });
  expect(saved().routes).toEqual([{ id: 1, template: '/about', path: '/about', width: 640, height: 0, scheme: 'dark' }]);
  settings.fire('click');
  expect(column('route:1').querySelector('.artboard-settings')).toBeNull();
  calls.length = 0;
  remove.fire('click');
  expect(calls).toEqual(['rendered ']);
  expect(JSON.parse(storage.items.layout)).toEqual({ version: 1, seq: 1, routes: [], positions: {} });
});

// ── Moving an artboard ───────────────────────────────────────────────────────────────────────────
function dragging() {
  const page = setup();
  page.loaded();
  page.artboards.addRoute('/about');
  page.artboards.addRoute('/about');
  const name = page.label('route:1');
  const drag = (moves: [number, number, object?][], end = 'pointerup') => {
    name.fire('pointerdown', { clientX: 0, clientY: 0 });
    moves.forEach(([clientX, clientY, keys]) => name.fire('pointermove', { clientX, clientY, ...keys }));
    const guides = page.host.querySelectorAll('.artboard-guide').length;
    name.fire(end);
    return guides;
  };
  return { ...page, name, drag };
}

test('an artboard moves by its name after 5 screen pixels, at any zoom, and its place is saved once', () => {
  const { artboards, drag, places, saved, name, column, container } = dragging();
  expect(places()).toEqual(['route:1 1500px 0px', 'route:2 3000px 0px']);
  drag([[3, 3]]);
  expect(places()[0]).toBe('route:1 1500px 0px');
  expect(saved().positions).toEqual({});
  name.fire('pointerdown', { clientX: 0, clientY: 0 });
  name.fire('pointermove', { clientX: 100, clientY: -500, ctrlKey: true });
  // Half zoom: 100 screen pixels are 200 canvas units.
  expect(places()[0]).toBe('route:1 1700px -1000px');
  expect(container.classList.contains('artboard-dragging')).toBe(true);
  expect(saved().positions).toEqual({});
  // Another finger or pen does not take part.
  name.fire('pointermove', { clientX: 900, clientY: 900, pointerId: 2 });
  name.fire('pointerup', { pointerId: 2 });
  expect(places()[0]).toBe('route:1 1700px -1000px');
  name.fire('pointerup');
  expect(container.classList.contains('artboard-dragging')).toBe(false);
  expect(saved().positions).toEqual({ 'route:1': { x: 1700, y: -1000 } });
  name.fire('pointermove', { clientX: 500, clientY: 500 });
  expect(places()[0]).toBe('route:1 1700px -1000px');
  // The row closes up around the one that left it, and a new artboard joins the row, not the one above it.
  artboards.addRoute('/about');
  expect(places()).toEqual(['route:1 1700px -1000px', 'route:2 1500px 0px', 'route:3 3000px 0px']);
  column('route:1').querySelectorAll('.breakpoint-label')[2].fire('click');
  expect(saved().positions).toEqual({});
});

test('a dragged artboard snaps to the others with guides, and Ctrl or Cmd turns that off', () => {
  const { drag, places, host } = dragging();
  // 8 units right of the left edge of the page.
  expect(drag([[-746, 500]])).toBeGreaterThan(0);
  expect(places()[0]).toBe('route:1 0px 1000px');
  expect(host.querySelectorAll('.artboard-guide')).toEqual([]);
  expect(drag([[4, 3, { metaKey: true }]])).toBe(0);
  expect(places()[0]).toBe('route:1 8px 1006px');
});

test('an artboard moves only with the main button and the Select tool', () => {
  const { name, editor, places } = dragging();
  name.fire('pointerdown', { clientX: 0, clientY: 0, button: 2 });
  name.fire('pointermove', { clientX: 300, clientY: 0 });
  editor.selecting = false;
  name.fire('pointerdown', { clientX: 0, clientY: 0 });
  name.fire('pointermove', { clientX: 300, clientY: 0 });
  expect(places()[0]).toBe('route:1 1500px 0px');
});

test('a drag that ends on the name of a breakpoint is not a click on it, and the next click is', () => {
  vi.useFakeTimers();
  const { artboards, label, loaded, showBreakpoints } = setup();
  loaded();
  showBreakpoints();
  const name = label('bp:md:768');
  name.fire('pointerdown', { clientX: 0, clientY: 0 });
  name.fire('pointermove', { clientX: 200, clientY: 200 });
  name.fire('pointerup');
  // Nor is it a click on the canvas behind the name.
  expect(name.fire('click')).toBe(false);
  expect(artboards.width()).toBe(1440);
  name.fire('pointerdown', { clientX: 0, clientY: 0 });
  name.fire('pointermove', { clientX: 200, clientY: 200 });
  // Let go somewhere else: no click follows this drag, so the next one counts.
  name.fire('pointerup');
  vi.runAllTimers();
  vi.useRealTimers();
  expect(name.fire('click')).toBe(true);
  expect(artboards.width()).toBe(768);
});

// ── Addresses ────────────────────────────────────────────────────────────────────────────────────
test('the breakpoint artboards follow the page: the address it was given, then the one it reports', () => {
  const { artboards, page, frame, editor, calls, loaded, showBreakpoints } = setup();
  loaded();
  showBreakpoints();
  artboards.addRoute('/about');
  editor.href = 'http://localhost:7777/__glide_proxy__/old';
  calls.length = 0;
  artboards.load('http://localhost:7777/__glide_proxy__/pricing');
  expect(page.src).toBe('http://localhost:7777/__glide_proxy__/pricing');
  // The page has not reported yet, so its last address does not count.
  expect(artboards.pageSrc()).toBe('http://localhost:7777/__glide_proxy__/pricing');
  expect(frame(MIRRORS[0]).src).toBe('http://localhost:7777/__glide_proxy__/pricing');
  expect(calls[0]).toBe('addressed');
  editor.href = 'http://localhost:7777/__glide_proxy__/pricing?plan=pro';
  page.posted.length = 0;
  artboards.ready();
  expect(page.getAttribute('data-glide-src')).toBe(editor.href);
  expect(MIRRORS.map(key => frame(key).src)).toEqual(MIRRORS.map(() => editor.href));
  expect(frame('route:1').src).toBe('http://localhost:7777/__glide_proxy__/about');
  expect(types(page)).toEqual(['glide:highlight']);
  // The page itself is never sent back to the address it just reported.
  expect(page.src).toBe('http://localhost:7777/__glide_proxy__/pricing');
});

test('a page without an address leaves the other artboards alone', () => {
  const { artboards, page, frame, calls, showBreakpoints } = setup();
  showBreakpoints();
  calls.length = 0;
  artboards.ready();
  expect(calls).toEqual([]);
  expect(page.getAttribute('data-glide-src')).toBeNull();
  expect(frame(MIRRORS[0]).getAttribute('src')).toBeNull();
});

// ── Messages to the artboards ────────────────────────────────────────────────────────────────────
test('a message reaches the artboards wide enough for its breakpoint, on their own origin', () => {
  const { artboards, page, frame, loaded, showBreakpoints } = setup();
  loaded();
  showBreakpoints();
  const all = [page, ...MIRRORS.map(frame)];
  const reached = (...args: [string?, HTMLIFrameElement?]) => {
    all.forEach(element => { element.posted.length = element.origins.length = 0; });
    artboards.post({ type: 'glide:preview-text' }, ...args);
    return all.map(element => element.origins.join());
  };
  const origin = 'http://localhost:7777';
  expect(reached()).toEqual([origin, origin, origin, origin]);
  expect(reached('md')).toEqual([origin, '', origin, origin]);
  expect(reached('lg')).toEqual([origin, '', '', origin]);
  expect(reached(undefined, real(all[1]))).toEqual(['', origin, '', '']);
  all[2].src = 'https://evil.example/';
  all[3].src = '';
  all[3].removeAttribute('data-glide-src');
  expect(reached()).toEqual([origin, origin, '', '']);
});
