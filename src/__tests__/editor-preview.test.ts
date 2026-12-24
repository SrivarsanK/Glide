import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { createLivePreview } from '../../packages/overlay/src/editor/preview.js';
import { FakeElement, fakeStorage } from './fake-dom.js';

const APP = 'http://localhost:7777/__glide_proxy__/';
const WIDTH_KEY = 'glide_live_preview_width_v1';

beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });

/** The Live Preview panel beside a page at `editor.src`; `editor.active` is the artboard with the stage. */
function setup(items: Record<string, string> = {}) {
  const element = (tag = 'div') => new FakeElement(tag);
  const dom = {
    panel: element(), frame: element('iframe'), route: element(), toggle: element('button'),
    close: element('button'), reload: element('button'), popout: element('button'), resizer: element(),
  };
  const page = element('iframe');
  const editor = { active: page, src: '' }, toasts: string[] = [], opened: string[][] = [], page2 = element();
  let resized = 0;
  const storage = fakeStorage(items);
  vi.stubGlobal('window', Object.assign(page2, {
    location: { href: 'http://127.0.0.1:7777/__glide/' }, innerWidth: 1000, open: (...args: string[]) => { opened.push(args); },
  }));
  vi.stubGlobal('localStorage', storage);
  const load = (src: string) => { editor.src = src; page.setAttribute('data-glide-src', src); };
  const preview = createLivePreview({
    // `any` here and below: a fake element has only the parts of a real one that this module uses.
    dom: dom as any,
    appBase: '/__glide_proxy__',
    artboards: { home: () => page as any, active: () => editor.active as any, pageSrc: () => editor.src },
    toast: (_kind, message) => { toasts.push(message); },
    resized: () => { resized++; },
  });
  return { preview, dom, page, editor, load, toasts, opened, storage, window: page2, resizes: () => resized };
}

test('the panel opens on the address of the page, and closing it stops the app inside', () => {
  const { dom, load, resizes } = setup();
  load(APP + 'pricing');
  dom.toggle.fire('click');
  expect(dom.panel.classList.contains('open')).toBe(true);
  expect(dom.toggle.getAttribute('aria-pressed')).toBe('true');
  expect(dom.frame.src).toBe(APP + 'pricing');
  expect(dom.route.textContent).toBe('/pricing');
  dom.close.fire('click');
  expect(dom.panel.classList.contains('open')).toBe(false);
  expect(dom.toggle.getAttribute('aria-pressed')).toBe('false');
  expect(dom.frame.src).toBe('about:blank');
  expect(dom.frame.getAttribute('data-glide-src')).toBeNull();
  // The canvas got narrower, then wider.
  expect(resizes()).toBe(2);
});

test('a closed panel loads nothing, and an open one waits for the app to have an address', () => {
  const { preview, dom, load } = setup();
  load(APP);
  preview.sync();
  expect(dom.frame.getAttribute('src')).toBeNull();
  load('');
  dom.toggle.fire('click');
  expect(dom.frame.getAttribute('src')).toBeNull();
  load(APP);
  preview.sync();
  expect(dom.frame.src).toBe(APP);
});

test('the panel shows the page artboard that has the stage, and the page while a breakpoint has it', () => {
  const { preview, dom, editor, load } = setup();
  const artboard = (kind: string) => Object.assign(new FakeElement('iframe'), { src: APP + 'about' });
  load(APP + 'pricing');
  dom.toggle.fire('click');
  const route = artboard('route');
  route.dataset.kind = 'route';
  editor.active = route;
  preview.sync();
  expect(dom.route.textContent).toBe('/about');
  const breakpoint = artboard('breakpoint');
  breakpoint.dataset.kind = 'breakpoint';
  editor.active = breakpoint;
  preview.sync();
  expect(dom.route.textContent).toBe('/pricing');
});

test('Reload asks the running app to reload, and the same address is not loaded twice', () => {
  const { preview, dom, load } = setup();
  load(APP);
  dom.toggle.fire('click');
  dom.frame.src = 'changed by the app';
  preview.sync();
  expect(dom.frame.posted).toEqual([]);
  dom.reload.fire('click');
  expect(dom.frame.posted).toEqual([{ type: 'glide:reload' }]);
  expect(dom.frame.src).toBe('changed by the app');
  // Without a valid address there is nothing to reload.
  load('');
  dom.reload.fire('click');
  expect(dom.frame.posted).toHaveLength(1);
});

test('saves close together reload the open panel once, and a closed panel never', () => {
  const { preview, dom, load } = setup();
  load(APP);
  preview.scheduleReload();
  vi.runAllTimers();
  expect(dom.frame.posted).toEqual([]);
  dom.toggle.fire('click');
  preview.scheduleReload();
  vi.advanceTimersByTime(100);
  preview.scheduleReload();
  vi.advanceTimersByTime(149);
  expect(dom.frame.posted).toEqual([]);
  vi.advanceTimersByTime(1);
  expect(dom.frame.posted).toEqual([{ type: 'glide:reload' }]);
});

test('an animation replays in the running app, after it loaded when the panel was closed', () => {
  const { preview, dom, load } = setup();
  const message = { type: 'glide:replay-animation', source: 'App.tsx:3:1' };
  load(APP);
  preview.replay('App.tsx:3:1');
  expect(dom.panel.classList.contains('open')).toBe(true);
  expect(dom.frame.posted).toEqual([]);
  dom.frame.fire('load');
  dom.frame.fire('load');
  expect(dom.frame.posted).toEqual([message]);
  preview.replay('App.tsx:3:1');
  expect(dom.frame.posted).toEqual([message, message]);
});

test('Pop out opens the page in its own window without a link back, and needs a loaded app', () => {
  const { dom, load, toasts, opened } = setup();
  dom.popout.fire('click');
  expect(opened).toEqual([]);
  expect(toasts).toEqual(['Load the app before popping out Live Preview.']);
  load(APP + 'pricing');
  dom.popout.fire('click');
  expect(opened).toEqual([['http://localhost:7777/__glide_proxy__/pricing', '_blank', 'noopener,noreferrer']]);
});

test('the panel is as wide as it was dragged, within limits, and remembers it', () => {
  const { dom, storage, window, resizes } = setup();
  const drag = (to: number) => {
    dom.resizer.fire('pointerdown', { clientX: 500 });
    expect(dom.panel.classList.contains('resizing')).toBe(true);
    window.fire('pointermove', { clientX: to });
    window.fire('pointerup');
    expect(dom.panel.classList.contains('resizing')).toBe(false);
    window.fire('pointermove', { clientX: 0 });
    return dom.panel.style.width;
  };
  // 420 wide to begin with, at least 280, and at most 60% of a window 1000 wide.
  expect([drag(450), drag(2000), drag(-2000)]).toEqual(['470px', '280px', '600px']);
  expect(storage.items[WIDTH_KEY]).toBe('600');
  expect(resizes()).toBe(3);
  dom.resizer.fire('pointerdown', { clientX: 500, button: 2 });
  expect(dom.panel.classList.contains('resizing')).toBe(false);
});

test('a saved width comes back when the panel opens, unless it is out of range', () => {
  const width = (saved: string) => { const { dom } = setup({ [WIDTH_KEY]: saved }); dom.toggle.fire('click'); return dom.panel.style.width; };
  expect(['640', '100', '2000', 'x'].map(width)).toEqual(['640px', undefined, undefined, undefined]);
});
