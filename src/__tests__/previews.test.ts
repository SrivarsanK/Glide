import vm from 'node:vm';
import { parse } from '@babel/parser';
import { describe, expect, test } from 'vitest';
import { glideBridge } from '../../packages/core/src/bridge-script.js';
import { getEditorHTML } from '../../packages/overlay/src/editor-html.js';
import { previewWidths, breakpointMinWidth, artboardFrameWidth, previewTargetFrames } from '../../packages/overlay/src/previews.js';

describe('preview widths', () => {
  test('picks a width under the first breakpoint, then the theme', () => {
    expect(previewWidths([['sm', '40rem'], ['md', '48rem']])).toEqual([
      { name: 'base', width: 639 },
      { name: 'sm', width: 640 },
      { name: 'md', width: 768 },
    ]);
  });

  test('falls back to device presets without a theme', () => {
    const presets = [
      { name: 'Phone', width: 375 },
      { name: 'Tablet', width: 768 },
      { name: 'Desktop', width: 1440 },
    ];
    expect(previewWidths(null)).toEqual(presets);
    expect(previewWidths([])).toEqual(presets);
  });

  test('keeps px values and skips lengths that are not a canvas width', () => {
    expect(previewWidths([['sm', '700px'], ['md', '40vw'], ['lg', '0px']])).toEqual([
      { name: 'base', width: 699 },
      { name: 'sm', width: 700 },
    ]);
  });

  test('filters artboard preview targets by breakpoint min-width', () => {
    expect(breakpointMinWidth('', null)).toBe(0);
    expect(breakpointMinWidth('md', null)).toBe(768);
    expect(breakpointMinWidth('lg', [['lg', '60rem']])).toBe(960);
    expect(breakpointMinWidth('lg', [['lg', '1024.25px']])).toBe(1024.25);
    expect(breakpointMinWidth('unknown-bp', null)).toBeNull();

    const makeFrame = (name: string, width: number) => ({
      name,
      style: { width: `${width}px` },
      contentWindow: { postMessage() {} },
    });
    const home = makeFrame('home', 1440);
    const unstyledHome = { name: 'unstyled', style: {}, contentWindow: { postMessage() {} } };
    const mobile = makeFrame('mobile', 375);
    const tablet = makeFrame('tablet', 768);
    const frames = [home, mobile, tablet];

    expect(artboardFrameWidth(home, home, 800)).toBe(1440);
    expect(artboardFrameWidth(unstyledHome, unstyledHome, 1280)).toBe(1280);
    expect(artboardFrameWidth(mobile, home, 1280)).toBe(375);
    expect(previewTargetFrames(frames, home, 1280, '', null).map((f: any) => f.name)).toEqual(['home', 'mobile', 'tablet']);
    expect(previewTargetFrames(frames, home, 1280, 'md', null).map((f: any) => f.name)).toEqual(['home', 'tablet']);
    expect(previewTargetFrames(frames, home, 1280, 'lg', null).map((f: any) => f.name)).toEqual(['home']);
    const at1024 = makeFrame('exact', 1024);
    expect(previewTargetFrames([at1024, home], home, 1440, 'lg', [['lg', '1024.25px']]).map((f: any) => f.name)).toEqual(['home']);
  });
});

const declaredCache = new Map<string, Map<string, string>>();

function declared(source: string, name: string): string {
  let index = declaredCache.get(source);
  if (!index) {
    index = new Map<string, string>();
    const walk = (node: unknown) => {
      if (!node || typeof node !== 'object') return;
      const record = node as { type?: string; start?: number; end?: number; id?: { name?: string } };
      if (record.type === 'FunctionDeclaration' && record.id?.name && record.start != null && record.end != null) {
        index!.set(record.id.name, source.slice(record.start, record.end));
      }
      for (const value of Object.values(record)) {
        if (Array.isArray(value)) value.forEach(walk);
        else if (value && typeof value === 'object') walk(value);
      }
    };
    walk(parse(source));
    declaredCache.set(source, index);
  }
  const found = index.get(name);
  if (!found) throw new Error(`Missing ${name}`);
  return found;
}

test('the bridge outlines every element with a source and ignores an unknown one', () => {
  const source = glideBridge.toString();
  expect(source).toContain('glide:highlight');
  const elements = ['App.tsx:3:1', 'App.tsx:3:1:abc', 'App.tsx:9:1'].map(value => {
    const attrs = new Map<string, string>([['__GLIDE_SOURCE_ATTR__', value]]);
    return {
      getAttribute: (name: string) => attrs.get(name) ?? null,
      setAttribute: (name: string, attr: string) => attrs.set(name, attr),
      removeAttribute: (name: string) => attrs.delete(name),
      has: (name: string) => attrs.has(name),
      source: value,
    };
  });
  const document = {
    querySelectorAll(selector: string) {
      if (selector === '[data-glide-highlight]') return elements.filter(el => el.has('data-glide-highlight'));
      if (selector === '[__GLIDE_SOURCE_ATTR__]') return elements.filter(el => el.has('__GLIDE_SOURCE_ATTR__'));
      return [];
    },
  };
  const context = vm.createContext({ document });
  vm.runInContext(`${declared(source, 'stripSourceHash')}\n${declared(source, 'highlightSource')}`, context);
  vm.runInContext("highlightSource('App.tsx:3:1:fff')", context);
  expect(elements.filter(el => el.has('data-glide-highlight')).map(el => el.source)).toEqual(['App.tsx:3:1', 'App.tsx:3:1:abc']);
  vm.runInContext("highlightSource('missing.tsx:1:1')", context);
  expect(elements.some(el => el.has('data-glide-highlight'))).toBe(false);
});

test('a breakpoint the theme adds after the defaults still sorts by width', () => {
  // Tailwind v4 `@theme { --breakpoint-xs: 30rem }` lands after the default breakpoints in the theme map.
  expect(previewWidths([['sm', '40rem'], ['md', '48rem'], ['xs', '30rem']])).toEqual([
    { name: 'base', width: 479 },
    { name: 'xs', width: 480 },
    { name: 'sm', width: 640 },
    { name: 'md', width: 768 },
  ]);
});

test('mirrors with unchanged widths stay in place instead of reloading', () => {
  const script = getEditorHTML().match(/<script>\s*([\s\S]*?)<\/script>/)?.[1] ?? '';
  const names = ['previewWidths', 'homePreview', 'primaryPreview', 'artboardFrames', 'mirrorItems', 'mirrorPageSrc', 'highlightMirrors',
    'artboardSpecs', 'applyArtboard', 'buildArtboard', 'renderBreakpointMirrors', 'layoutArtboards', 'pageArtboardRect', 'columnRect', 'placeColumn', 'placeArtboard'];
  const functions = names.map(name => declared(script, name)).join('\n');
  const context = vm.createContext({});
  vm.runInContext(`
    let breakpointsOn = true, projectBreakpoints = null, displaced = null, mirrorFollowPrimary = false, routeArtboards = [];
    let lastBridgeHref = '', selectedElement = null, detached = 0, artboardPositions = Object.create(null);
    const ARTBOARD_GAP = 60;
    var activeArtboard = null;
    const iframeWidth = { current: 1440 };
    function node(tag) {
      const children = [];
      const self = { tag, style: {}, dataset: {}, children, className: '', textContent: '', parent: null, classList: { toggle() {} },
        get offsetWidth() { return tag === 'iframe' ? parseFloat(this.style.width) || 0 : Math.max(0, ...children.map(item => item.offsetWidth)); },
        get offsetHeight() { return tag === 'iframe' ? parseFloat(this.style.height) || 0 : Math.max(0, ...children.map(item => item.offsetHeight)); },
        setAttribute(name, value) { this[name] = value; }, getAttribute(name) { return this[name] || null; },
        addEventListener() {}, append(...items) { items.forEach(item => { item.parent = self; children.push(item); }); },
        remove() { detached++; if (self.parent) self.parent.children.splice(self.parent.children.indexOf(self), 1); },
        querySelector(selector) { return children.find(item => selector[0] === '.' ? item.className === selector.slice(1) : item.tag === selector) || children.flatMap(item => item.children).find(item => selector[0] === '.' ? item.className === selector.slice(1) : item.tag === selector) || null; },
        querySelectorAll(selector) { return children.filter(item => item.className === selector.slice(1)); } };
      return self;
    }
    const host = node('div'), frame = node('iframe');
    frame.setAttribute('data-glide-src', '/');
    frame.style.height = '800px';
    const document = { getElementById: id => id === 'breakpoint-mirrors' ? host : id === 'app-iframe' ? frame : null, createElement: node };
    ${functions}
  `, context);
  vm.runInContext('renderBreakpointMirrors()', context);
  expect(vm.runInContext('host.children.length', context)).toBe(2);
  vm.runInContext('frame.style.height = "900px"; renderBreakpointMirrors(); renderBreakpointMirrors()', context);
  expect(vm.runInContext('detached', context)).toBe(0);
  vm.runInContext('iframeWidth.current = 768; renderBreakpointMirrors()', context);
  expect(vm.runInContext('host.children.map(column => column.children[1].style.width)', context)).toEqual(['375px', '1440px']);
  expect(vm.runInContext('detached', context)).toBe(1);
  // They stand in a row right of the page (768 wide now), 60 apart; a saved place wins and the row closes up around it.
  expect(vm.runInContext('host.children.map(column => column.style.left + " " + column.style.top)', context)).toEqual(['828px 0px', '1263px 0px']);
  vm.runInContext('artboardPositions[host.children[0].dataset.key] = { x: -500, y: 1200 }; renderBreakpointMirrors()', context);
  expect(vm.runInContext('host.children.map(column => column.style.left + " " + column.style.top)', context)).toEqual(['-500px 1200px', '828px 0px']);
});

test('the editor reaches the preview through one helper and can show mirrors', () => {
  const html = getEditorHTML();
  expect(html).toContain('function primaryPreview()');
  expect(html).toContain('id="btn-breakpoints"');
  expect(html).toContain('id="breakpoint-mirrors"');
  expect(html.match(/document\.getElementById\('app-iframe'\)/g)).toHaveLength(1);
});

test('optimistic and staged previews broadcast to matching artboards and clear across every artboard', () => {
  const script = getEditorHTML().match(/<script>\s*([\s\S]*?)<\/script>/)?.[1] ?? '';
  const names = ['breakpointMinWidth', 'artboardFrameWidth', 'previewTargetFrames', 'homePreview', 'primaryPreview',
    'artboardFrames', 'postToPreviewFrames', 'applyOptimisticStyle', 'previewStyleInIframe',
    'clearOptimisticInIframe', 'clearPreviewInIframe'];
  const functions = names.map(name => declared(script, name)).join('\n');
  const sent: Record<string, unknown[]> = { home: [], mobile: [], tablet: [] };
  const makeFrame = (key: string, width: number) => ({
    style: { width: `${width}px` },
    isConnected: true,
    contentWindow: { postMessage(msg: unknown) { sent[key].push(msg); } },
  });
  const home = makeFrame('home', 1440);
  const mobile = makeFrame('mobile', 375);
  const tablet = makeFrame('tablet', 768);
  const host = { querySelectorAll: () => [mobile, tablet] };
  const context = vm.createContext({
    document: { getElementById: (id: string) => (id === 'app-iframe' ? home : id === 'breakpoint-mirrors' ? host : null) },
  });
  vm.runInContext(`
    var activeArtboard = null;
    const iframeWidth = { current: 1440 };
    let projectBreakpoints = [['sm', '40rem'], ['md', '48rem'], ['lg', '64rem']];
    const mobile = document.getElementById('breakpoint-mirrors').querySelectorAll()[0];
    activeArtboard = mobile;
    ${functions}
    applyOptimisticStyle('App.tsx:2:1', { padding: '16px' });
    applyOptimisticStyle('App.tsx:2:1', { color: 'blue' }, 'md');
    applyOptimisticStyle('App.tsx:2:1', { backgroundColor: 'red' }, 'lg');
    clearOptimisticInIframe(true);
    previewStyleInIframe('App.tsx:2:1', { opacity: '0.5' }, 'md');
    clearPreviewInIframe('App.tsx:2:1');
  `, context);

  expect(sent.mobile).toEqual([
    { type: 'glide:optimistic-style', id: 'App.tsx:2:1', styles: { padding: '16px' } },
    { type: 'glide:clear-optimistic', settle: true },
    { type: 'glide:clear-preview', sourceId: 'App.tsx:2:1' },
  ]);
  expect(sent.tablet).toEqual([
    { type: 'glide:optimistic-style', id: 'App.tsx:2:1', styles: { padding: '16px' } },
    { type: 'glide:optimistic-style', id: 'App.tsx:2:1', styles: { color: 'blue' } },
    { type: 'glide:clear-optimistic', settle: true },
    { type: 'glide:preview-style', sourceId: 'App.tsx:2:1', styles: { opacity: '0.5' } },
    { type: 'glide:clear-preview', sourceId: 'App.tsx:2:1' },
  ]);
  expect(sent.home).toEqual([
    { type: 'glide:optimistic-style', id: 'App.tsx:2:1', styles: { padding: '16px' } },
    { type: 'glide:optimistic-style', id: 'App.tsx:2:1', styles: { color: 'blue' } },
    { type: 'glide:optimistic-style', id: 'App.tsx:2:1', styles: { backgroundColor: 'red' } },
    { type: 'glide:clear-optimistic', settle: true },
    { type: 'glide:preview-style', sourceId: 'App.tsx:2:1', styles: { opacity: '0.5' } },
    { type: 'glide:clear-preview', sourceId: 'App.tsx:2:1' },
  ]);
});

test('reconcileStagedPreviews clears and re-filters staged previews when an artboard changes width', () => {
  const script = getEditorHTML().match(/<script>\s*([\s\S]*?)<\/script>/)?.[1] ?? '';
  const names = ['breakpointMinWidth', 'artboardFrameWidth', 'previewTargetFrames', 'homePreview', 'primaryPreview',
    'artboardFrames', 'postToPreviewFrames', 'previewStyleInIframe', 'clearPreviewInIframe',
    'applyStagedPreviews', 'reconcileStagedPreviews'];
  const functions = names.map(name => declared(script, name)).join('\n');
  const sent: Record<string, unknown[]> = { home: [], route: [] };
  const makeFrame = (key: string, width: number) => ({
    style: { width: `${width}px` },
    isConnected: true,
    contentWindow: { postMessage(msg: unknown) { sent[key].push(msg); } },
  });
  const home = makeFrame('home', 1440);
  const route = makeFrame('route', 1200);
  const host = { querySelectorAll: () => [route] };
  const context = vm.createContext({
    document: { getElementById: (id: string) => (id === 'app-iframe' ? home : id === 'breakpoint-mirrors' ? host : null) },
  });
  vm.runInContext(`
    var activeArtboard = null;
    const iframeWidth = { current: 1440 };
    let projectBreakpoints = [['md', '48rem'], ['lg', '64rem']];
    let previewState = 'after';
    const stagedEdits = new Map([[
      'App.tsx:2:1',
      new Map([['lg:color', { previewTarget: 'App.tsx:2:1', change: { type: 'class', property: 'color', value: 'red', breakpoint: 'lg' } }]]),
    ]]);
    ${functions}
    // Route starts at 1200px (receives lg), then shrinks to 800px and reconciles.
    applyStagedPreviews();
    document.getElementById('breakpoint-mirrors').querySelectorAll()[0].style.width = '800px';
    reconcileStagedPreviews();
  `, context);

  expect(sent.route).toEqual([
    { type: 'glide:preview-style', sourceId: 'App.tsx:2:1', styles: { color: 'red' } },
    { type: 'glide:clear-preview', sourceId: undefined },
  ]);
  expect(sent.home).toEqual([
    { type: 'glide:preview-style', sourceId: 'App.tsx:2:1', styles: { color: 'red' } },
    { type: 'glide:clear-preview', sourceId: undefined },
    { type: 'glide:preview-style', sourceId: 'App.tsx:2:1', styles: { color: 'red' } },
  ]);
});
