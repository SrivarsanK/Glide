import vm from 'node:vm';
import { parse } from '@babel/parser';
import { describe, expect, test } from 'vitest';
import { glideBridge } from '../../packages/core/src/bridge-script.js';
import { getEditorHTML } from '../../packages/overlay/src/editor-html.js';
import { createMutationScope } from '../../packages/overlay/src/mutation-scope.js';
import { createSourceMapping } from '../../packages/overlay/src/source-mapping.js';
import { previewWidths, breakpointMinWidth, artboardFrameWidth, previewTargetFrames, previewFrameOrigin } from '../../packages/overlay/src/previews.js';
import { declarations, listener, run } from './editor-script.js';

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
  expect(html.match(/document\.getElementById\(['"]app-iframe['"]\)/g)).toHaveLength(1);
});

test('optimistic and staged previews broadcast to matching artboards and clear across every artboard', () => {
  const script = getEditorHTML().match(/<script>\s*([\s\S]*?)<\/script>/)?.[1] ?? '';
  const names = ['breakpointMinWidth', 'artboardFrameWidth', 'previewTargetFrames', 'previewFrameOrigin',
    'homePreview', 'primaryPreview', 'artboardFrames', 'postToPreviewFrames', 'applyOptimisticStyle',
    'previewStyleInIframe', 'clearOptimisticInIframe', 'clearPreviewInIframe'];
  const functions = names.map(name => declared(script, name)).join('\n');
  const sent: Record<string, unknown[]> = { home: [], mobile: [], tablet: [] };
  const makeFrame = (key: string, width: number) => ({
    src: 'http://localhost:5173/',
    style: { width: `${width}px` },
    isConnected: true,
    getAttribute: () => null,
    contentWindow: { postMessage(msg: unknown) { sent[key].push(msg); } },
  });
  const home = makeFrame('home', 1440);
  const mobile = makeFrame('mobile', 375);
  const tablet = makeFrame('tablet', 768);
  const host = { querySelectorAll: () => [mobile, tablet] };
  const context = vm.createContext({
    URL,
    window: { location: { href: 'http://localhost:5173/__glide/' } },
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
  const names = ['breakpointMinWidth', 'artboardFrameWidth', 'previewTargetFrames', 'previewFrameOrigin',
    'homePreview', 'primaryPreview', 'artboardFrames', 'postToPreviewFrames', 'previewStyleInIframe',
    'clearPreviewInIframe', 'applyStagedPreviews', 'reconcileStagedPreviews'];
  const functions = names.map(name => declared(script, name)).join('\n');
  const sent: Record<string, unknown[]> = { home: [], route: [] };
  const makeFrame = (key: string, width: number) => ({
    src: 'http://localhost:5173/',
    style: { width: `${width}px` },
    isConnected: true,
    getAttribute: () => null,
    contentWindow: { postMessage(msg: unknown) { sent[key].push(msg); } },
  });
  const home = makeFrame('home', 1440);
  const route = makeFrame('route', 1200);
  const host = { querySelectorAll: () => [route] };
  const context = vm.createContext({
    URL,
    window: { location: { href: 'http://localhost:5173/__glide/' } },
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

test('previewFrameOrigin and postToPreviewFrames bind targetOrigin and block cross-origin or unloaded frames', () => {
  const baseHref = 'http://localhost:5173/__glide/';
  const makeFrame = (src: string, attr?: string) => ({
    src,
    getAttribute: (name: string) => (name === 'data-glide-src' ? (attr ?? null) : null),
  });
  const home = makeFrame('http://localhost:5173/');
  const sameMirror = makeFrame('http://localhost:5173/about');
  const relativeMirror = makeFrame('', '/pricing');
  const evilMirror = makeFrame('https://evil.example/phish', '/pricing');
  const blankMirror = makeFrame('about:blank');
  const dataMirror = makeFrame('data:text/html,<script></script>');
  const emptyHome = makeFrame('');

  expect(previewFrameOrigin(home, home, baseHref)).toBe('http://localhost:5173');
  expect(previewFrameOrigin(sameMirror, home, baseHref)).toBe('http://localhost:5173');
  expect(previewFrameOrigin(relativeMirror, home, baseHref)).toBe('http://localhost:5173');
  expect(previewFrameOrigin(evilMirror, home, baseHref)).toBeNull();
  expect(previewFrameOrigin(blankMirror, home, baseHref)).toBeNull();
  expect(previewFrameOrigin(dataMirror, home, baseHref)).toBeNull();
  expect(previewFrameOrigin(sameMirror, emptyHome, baseHref)).toBeNull();

  const script = getEditorHTML().match(/<script>\s*([\s\S]*?)<\/script>/)?.[1] ?? '';
  const names = ['breakpointMinWidth', 'artboardFrameWidth', 'previewTargetFrames', 'previewFrameOrigin',
    'homePreview', 'primaryPreview', 'artboardFrames', 'postToPreviewFrames'];
  const functions = names.map(name => declared(script, name)).join('\n');
  const sent: Record<string, Array<{ msg: unknown; origin: string }>> = { home: [], same: [], evil: [], unloaded: [] };
  const frameWithPost = (key: string, width: number, src: string, attr?: string) => ({
    src,
    style: { width: `${width}px` },
    isConnected: true,
    getAttribute: (name: string) => (name === 'data-glide-src' ? (attr ?? null) : null),
    contentWindow: { postMessage(msg: unknown, origin: string) { sent[key].push({ msg, origin }); } },
  });
  const fHome = frameWithPost('home', 1440, 'http://localhost:5173/');
  const fSame = frameWithPost('same', 768, '', '/about');
  const fEvil = frameWithPost('evil', 768, 'https://evil.example/');
  const fUnloaded = frameWithPost('unloaded', 768, '');
  const host = { querySelectorAll: () => [fSame, fEvil, fUnloaded] };

  const context = vm.createContext({
    URL,
    window: { location: { href: baseHref } },
    document: { getElementById: (id: string) => (id === 'app-iframe' ? fHome : id === 'breakpoint-mirrors' ? host : null) },
  });
  vm.runInContext(`
    var activeArtboard = null;
    const iframeWidth = { current: 1440 };
    let projectBreakpoints = null;
    ${functions}
    postToPreviewFrames({ type: 'glide:preview-text', source: 'App.tsx:2:1', value: 'Secret draft' });
  `, context);

  expect(sent.home).toEqual([{ msg: { type: 'glide:preview-text', source: 'App.tsx:2:1', value: 'Secret draft' }, origin: 'http://localhost:5173' }]);
  expect(sent.same).toEqual([{ msg: { type: 'glide:preview-text', source: 'App.tsx:2:1', value: 'Secret draft' }, origin: 'http://localhost:5173' }]);
  expect(sent.evil).toEqual([]);
  expect(sent.unloaded).toEqual([]);

  // Without window.location (non-browser VM), an explicit cross-origin URL still gets blocked rather than falling back to '*'.
  sent.home.length = sent.evil.length = 0;
  const noLocationCtx = vm.createContext({
    URL,
    document: { getElementById: (id: string) => (id === 'app-iframe' ? fHome : id === 'breakpoint-mirrors' ? { querySelectorAll: () => [fEvil] } : null) },
  });
  vm.runInContext(`
    var activeArtboard = null;
    const iframeWidth = { current: 1440 };
    let projectBreakpoints = null;
    ${functions}
    postToPreviewFrames({ type: 'glide:preview-text', source: 'App.tsx:2:1', value: 'Draft' });
  `, noLocationCtx);
  expect(sent.home).toEqual([{ msg: { type: 'glide:preview-text', source: 'App.tsx:2:1', value: 'Draft' }, origin: 'http://localhost:5173' }]);
  expect(sent.evil).toEqual([]);
});

test('stageEdit applies staged styles in ascending breakpoint order and restores all targets when leaving Before mode', () => {
  const script = getEditorHTML().match(/<script>\s*([\s\S]*?)<\/script>/)?.[1] ?? '';
  const names = ['breakpointMinWidth', 'artboardFrameWidth', 'previewTargetFrames', 'previewFrameOrigin',
    'homePreview', 'primaryPreview', 'artboardFrames', 'postToPreviewFrames', 'previewStyleInIframe',
    'clearPreviewInIframe', 'applyStagedPreviews', 'stageEdit', 'togglePreviewMode',
    'normalizePathSlash', 'sameSourceFile', 'setFileDigest', 'getFileDigest', 'parseSource'];
  const functions = names.map(name => declared(script, name)).join('\n');
  const sent: Record<string, unknown[]> = { home: [], mobile: [] };
  const makeFrame = (key: string, width: number) => ({
    src: 'http://localhost:5173/',
    style: { width: `${width}px` },
    isConnected: true,
    getAttribute: () => null,
    contentWindow: { postMessage(msg: unknown) { sent[key].push(msg); } },
  });
  const home = makeFrame('home', 1440);
  const mobile = makeFrame('mobile', 375);
  const host = { querySelectorAll: () => [mobile] };

  const context = vm.createContext({
    URL,
    sent,
    createSourceMapping,
    window: { location: { href: 'http://localhost:5173/__glide/' } },
    document: { getElementById: (id: string) => (id === 'app-iframe' ? home : id === 'breakpoint-mirrors' ? host : null) },
  });
  vm.runInContext(`
    var activeArtboard = null;
    const iframeWidth = { current: 1440 };
    let projectBreakpoints = [['md', '48rem'], ['lg', '64rem']];
    let currentFile = 'App.tsx', pendingBatch = null, previewState = 'after', stagingModeActive = true;
    const sourceFileAliases = new Map(), fileDigests = new Map(), stagedEdits = new Map();
    const sourceMapping = createSourceMapping();
    const mutationScope = {
      capture: (c) => c,
      entries: (c) => [{ key: (c.breakpoint || 'base') + ':' + (c.property || c.type), change: c }],
    };
    function showToast() {} function updateStagingBarUI() {}
    ${functions}
    setFileDigest('App.tsx', 'd1');

    // Stage lg FIRST, then base SECOND on the same target: wide artboard must still see base before lg.
    stageEdit('App.tsx:2:1', { type: 'class', property: 'color', value: 'red', breakpoint: 'lg' });
    sent.home.length = sent.mobile.length = 0;
    stageEdit('App.tsx:2:1', { type: 'class', property: 'color', value: 'blue' });
    const afterBaseStage = { home: sent.home.slice(), mobile: sent.mobile.slice() };

    // Toggle to Before, then stage a second target: both targets must replay when returning to After.
    togglePreviewMode();
    sent.home.length = sent.mobile.length = 0;
    stageEdit('App.tsx:3:1', { type: 'text', value: 'Hello' });
    const afterLeavingBefore = { home: sent.home.slice(), mobile: sent.mobile.slice(), previewState };
  `, context);

  expect(vm.runInContext('afterBaseStage', context)).toEqual({
    home: [
      { type: 'glide:preview-style', sourceId: 'App.tsx:2:1', styles: { color: 'blue' } },
      { type: 'glide:preview-style', sourceId: 'App.tsx:2:1', styles: { color: 'red' } },
    ],
    mobile: [
      { type: 'glide:preview-style', sourceId: 'App.tsx:2:1', styles: { color: 'blue' } },
    ],
  });
  expect(vm.runInContext('afterLeavingBefore', context)).toEqual({
    previewState: 'after',
    home: [
      { type: 'glide:preview-style', sourceId: 'App.tsx:2:1', styles: { color: 'blue' } },
      { type: 'glide:preview-style', sourceId: 'App.tsx:2:1', styles: { color: 'red' } },
      { type: 'glide:preview-text', source: 'App.tsx:3:1', value: 'Hello' },
    ],
    mobile: [
      { type: 'glide:preview-style', sourceId: 'App.tsx:2:1', styles: { color: 'blue' } },
      { type: 'glide:preview-text', source: 'App.tsx:3:1', value: 'Hello' },
    ],
  });
});

test('replayStagedPreviewsForFrame replays staged edits only to the newly ready artboard in width order', () => {
  const script = getEditorHTML().match(/<script>\s*([\s\S]*?)<\/script>/)?.[1] ?? '';
  const names = ['breakpointMinWidth', 'artboardFrameWidth', 'previewTargetFrames', 'previewFrameOrigin',
    'trustedWindowMessage', 'trustedArtboard', 'artboardMessageAction',
    'homePreview', 'primaryPreview', 'artboardFrames', 'postToPreviewFrames', 'previewStyleInIframe',
    'applyStagedPreviews', 'replayStagedPreviewsForFrame', 'onPageMessage'];
  const functions = names.map(name => declared(script, name)).join('\n');
  const sent: Record<string, unknown[]> = { home: [], wideMirror: [], narrowMirror: [] };
  const makeFrame = (key: string, width: number) => ({
    src: 'http://localhost:5173/',
    style: { width: `${width}px` },
    isConnected: true,
    getAttribute: () => null,
    contentWindow: { postMessage(msg: unknown) { sent[key].push(msg); } },
  });
  const home = makeFrame('home', 1440);
  const wideMirror = makeFrame('wideMirror', 1280);
  const narrowMirror = makeFrame('narrowMirror', 375);
  const host = { querySelectorAll: () => [wideMirror, narrowMirror] };

  const context = vm.createContext({
    URL,
    home,
    wideMirror,
    narrowMirror,
    window: { location: { href: 'http://localhost:5173/__glide/' } },
    document: { getElementById: (id: string) => (id === 'app-iframe' ? home : id === 'breakpoint-mirrors' ? host : null) },
  });
  vm.runInContext(`
    var activeArtboard = null;
    const iframeWidth = { current: 1440 }, WebSocket = { OPEN: 1 };
    const socket = { readyState: 0, send() {} };
    let projectBreakpoints = [['md', '48rem'], ['lg', '64rem']];
    let previewState = 'after', lastBridgeHref = '', zoomLevel = 1, currentFile = 'App.tsx', mirrorFollowPrimary = false;
    const stagedEdits = new Map([[
      'App.tsx:2:1',
      new Map([
        ['lg:color', { previewTarget: 'App.tsx:2:1', change: { type: 'class', property: 'color', value: 'red', breakpoint: 'lg' } }],
        ['base:color', { previewTarget: 'App.tsx:2:1', change: { type: 'class', property: 'color', value: 'blue' } }],
        ['text', { previewTarget: 'App.tsx:2:1', change: { type: 'text', value: 'Updated' } }],
      ]),
    ]]);
    function stageLocked() { return false; }
    function syncArtboard() {}
    function requestArtboardTree() {}
    function holdPageMessage() { return false; }
    function activateArtboard() {}
    function resetNavigationState() {}
    function syncMirrorInput() {}
    function syncMirrorSrc() {}
    function highlightMirrors() {}
    function importPageNotes() {}
    function parseSource() { return null; }
    ${functions}
    // Inactive mirrors report ready via action === 'ready'.
    onPageMessage({ source: wideMirror.contentWindow, origin: 'http://localhost:5173', data: { type: 'glide:ready' } });
    onPageMessage({ source: narrowMirror.contentWindow, origin: 'http://localhost:5173', data: { type: 'glide:ready' } });
    // Active home artboard reloads and reports ready via data.type === 'glide:ready'.
    onPageMessage({ source: home.contentWindow, origin: 'http://localhost:5173', data: { type: 'glide:ready', href: 'http://localhost:5173/' } });
    // Before mode must not replay previews when a mirror reports ready.
    previewState = 'before';
    onPageMessage({ source: wideMirror.contentWindow, origin: 'http://localhost:5173', data: { type: 'glide:ready' } });
  `, context);

  expect(sent.home.filter((m: any) => String(m.type).startsWith('glide:preview-'))).toEqual([
    { type: 'glide:preview-style', sourceId: 'App.tsx:2:1', styles: { color: 'blue' } },
    { type: 'glide:preview-style', sourceId: 'App.tsx:2:1', styles: { color: 'red' } },
    { type: 'glide:preview-text', source: 'App.tsx:2:1', value: 'Updated' },
  ]);
  expect(sent.wideMirror).toEqual([
    { type: 'glide:preview-style', sourceId: 'App.tsx:2:1', styles: { color: 'blue' } },
    { type: 'glide:preview-style', sourceId: 'App.tsx:2:1', styles: { color: 'red' } },
    { type: 'glide:preview-text', source: 'App.tsx:2:1', value: 'Updated' },
  ]);
  expect(sent.narrowMirror).toEqual([
    { type: 'glide:preview-style', sourceId: 'App.tsx:2:1', styles: { color: 'blue' } },
    { type: 'glide:preview-text', source: 'App.tsx:2:1', value: 'Updated' },
  ]);
});

test('sendLayerTextEdit avoids ReferenceError, uses single rollback path in Staged mode, and sends optimistic text in Instant mode', () => {
  const script = getEditorHTML().match(/<script>\s*([\s\S]*?)<\/script>/)?.[1] ?? '';
  const names = ['breakpointMinWidth', 'artboardFrameWidth', 'previewTargetFrames', 'previewFrameOrigin',
    'homePreview', 'primaryPreview', 'artboardFrames', 'postToPreviewFrames', 'sendLayerTextEdit'];
  const functions = names.map(name => declared(script, name)).join('\n');
  const sent: Record<string, Array<{ msg: unknown; origin: string }>> = { home: [], mirror: [] };
  const makeFrame = (key: string, width: number) => ({
    src: 'http://localhost:5173/',
    style: { width: `${width}px` },
    isConnected: true,
    getAttribute: () => null,
    contentWindow: { postMessage(msg: unknown, origin: string) { sent[key].push({ msg, origin }); } },
  });
  const home = makeFrame('home', 1440);
  const mirror = makeFrame('mirror', 375);
  const host = { querySelectorAll: () => [mirror] };

  const context = vm.createContext({
    URL,
    sent,
    window: { location: { href: 'http://localhost:5173/__glide/' } },
    document: { getElementById: (id: string) => (id === 'app-iframe' ? home : id === 'breakpoint-mirrors' ? host : null) },
  });
  vm.runInContext(`
    var activeArtboard = null;
    const iframeWidth = { current: 1440 }, WebSocket = { OPEN: 1 };
    let projectBreakpoints = null, stagingModeActive = true, currentFile = 'App.tsx', currentGeneration = 1, layerTree = [];
    const stagedCalls = [], wsSent = [], toasts = [];
    const socket = { readyState: 1, send(raw) { wsSent.push(JSON.parse(raw)); } };
    function stageEdit(source, change) { stagedCalls.push({ source, change }); }
    function parseSource(source) { return { file: 'App.tsx', line: 2, column: 1, hash: 'aa11' }; }
    function renderLayersTree() {}
    function showToast(kind, msg) { toasts.push({ kind, msg }); }
    ${functions}
    const node = { text: 'Before' };
    sendLayerTextEdit('App.tsx:2:1:aa11', 'Staged Text', node);
    const stagedResult = {
      nodeText: node.text,
      stagedCalls: stagedCalls.slice(),
      wsCount: wsSent.length,
      home: JSON.parse(JSON.stringify(sent.home)),
      mirror: JSON.parse(JSON.stringify(sent.mirror)),
    };
    sent.home.length = sent.mirror.length = 0;
    stagingModeActive = false;
    sendLayerTextEdit('App.tsx:2:1:aa11', 'Instant Text', node);
    const instantResult = {
      nodeText: node.text,
      wsSent: wsSent.slice(),
      home: JSON.parse(JSON.stringify(sent.home)),
      mirror: JSON.parse(JSON.stringify(sent.mirror)),
    };
    sent.home.length = sent.mirror.length = toasts.length = 0;
    socket.readyState = 3;
    sendLayerTextEdit('App.tsx:2:1:aa11', 'Dropped Text', node);
    const disconnectedResult = {
      nodeText: node.text,
      wsCount: wsSent.length,
      home: JSON.parse(JSON.stringify(sent.home)),
      mirror: JSON.parse(JSON.stringify(sent.mirror)),
      toasts: toasts.slice(),
    };
    sent.home.length = sent.mirror.length = toasts.length = 0;
    socket.readyState = 1;
    socket.send = () => false;
    sendLayerTextEdit('App.tsx:2:1:aa11', 'Refused Text', node);
    const refusedResult = {
      nodeText: node.text,
      home: JSON.parse(JSON.stringify(sent.home)),
      mirror: JSON.parse(JSON.stringify(sent.mirror)),
      toasts: toasts.slice(),
    };
  `, context);

  expect(vm.runInContext('stagedResult', context)).toEqual({
    nodeText: 'Staged Text',
    stagedCalls: [{ source: 'App.tsx:2:1:aa11', change: { type: 'text', value: 'Staged Text' } }],
    wsCount: 0,
    home: [{ msg: { type: 'glide:select-element-by-id', id: 'App.tsx:2:1:aa11', isShift: false }, origin: 'http://localhost:5173' }],
    mirror: [],
  });
  expect(vm.runInContext('instantResult', context)).toEqual({
    nodeText: 'Instant Text',
    wsSent: [{
      type: 'edit',
      file: 'App.tsx',
      line: 2,
      column: 1,
      hash: 'aa11',
      selector: null,
      generation: 1,
      viewportWidth: 1440,
      change: { type: 'text', value: 'Instant Text' },
    }],
    home: [
      { msg: { type: 'glide:optimistic-text', source: 'App.tsx:2:1:aa11', id: 'App.tsx:2:1:aa11', value: 'Instant Text' }, origin: 'http://localhost:5173' },
      { msg: { type: 'glide:select-element-by-id', id: 'App.tsx:2:1:aa11', isShift: false }, origin: 'http://localhost:5173' },
    ],
    mirror: [
      { msg: { type: 'glide:optimistic-text', source: 'App.tsx:2:1:aa11', id: 'App.tsx:2:1:aa11', value: 'Instant Text' }, origin: 'http://localhost:5173' },
    ],
  });
  expect(vm.runInContext('disconnectedResult', context)).toEqual({
    nodeText: 'Instant Text',
    wsCount: 1,
    home: [],
    mirror: [],
    toasts: [{ kind: 'error', msg: 'WebSocket not connected' }],
  });
  expect(vm.runInContext('refusedResult', context)).toEqual({
    nodeText: 'Instant Text',
    home: [],
    mirror: [],
    toasts: [],
  });
});

test('applyStagedPreviews isolates pseudo-state scopes, preserves breakpoint ordering, and skips stale digests', () => {
  const script = getEditorHTML().match(/<script>\s*([\s\S]*?)<\/script>/)?.[1] ?? '';
  const names = ['breakpointMinWidth', 'artboardFrameWidth', 'previewTargetFrames', 'previewFrameOrigin',
    'homePreview', 'primaryPreview', 'artboardFrames', 'postToPreviewFrames', 'previewStyleInIframe',
    'clearPreviewInIframe', 'applyStagedPreviews', 'replayStagedPreviewsForFrame', 'stageEdit',
    'normalizePathSlash', 'sameSourceFile', 'setFileDigest', 'getFileDigest', 'parseSource'];
  const functions = names.map(name => declared(script, name)).join('\n');
  const sent: Record<string, unknown[]> = { home: [], mobile: [] };
  const makeFrame = (key: string, width: number) => ({
    src: 'http://localhost:5173/',
    style: { width: `${width}px` },
    isConnected: true,
    getAttribute: () => null,
    contentWindow: { postMessage(msg: unknown) { sent[key].push(msg); } },
  });
  const home = makeFrame('home', 1440);
  const mobile = makeFrame('mobile', 375);
  const host = { querySelectorAll: () => [mobile] };
  const pseudoPicker = { value: '' };

  const context = vm.createContext({
    URL,
    sent,
    home,
    mobile,
    pseudoPicker,
    createMutationScope,
    createSourceMapping,
    window: { location: { href: 'http://localhost:5173/__glide/' } },
    document: {
      getElementById: (id: string) => (
        id === 'app-iframe' ? home
          : id === 'breakpoint-mirrors' ? host
            : id === 'edit-pseudo-state' ? pseudoPicker
              : null
      ),
    },
  });
  vm.runInContext(`
    var activeArtboard = null;
    const iframeWidth = { current: 1440 };
    let projectBreakpoints = [['md', '48rem'], ['lg', '64rem']];
    let currentFile = 'App.tsx', pendingBatch = null, previewState = 'after', stagingModeActive = true;
    let activeBreakpoint = '';
    const sourceFileAliases = new Map(), fileDigests = new Map(), stagedEdits = new Map();
    const sourceMapping = createSourceMapping();
    const mutationScope = createMutationScope(() => ({
      breakpoint: activeBreakpoint,
      pseudoState: pseudoPicker.value,
      authoringRepresentation: 'tailwind',
    }));
    function showToast() {} function updateStagingBarUI() {}
    ${functions}
    setFileDigest('App.tsx', 'd1');

    // Stage Default red, hover blue (+ hover backgroundColor), then Default green on the same element.
    pseudoPicker.value = '';
    stageEdit('App.tsx:2:1', { type: 'class', property: 'color', value: 'red' });
    pseudoPicker.value = 'hover';
    stageEdit('App.tsx:2:1', { type: 'class', property: 'color', value: 'blue' });
    stageEdit('App.tsx:2:1', { type: 'class', property: 'backgroundColor', value: 'navy' });
    const afterHover = { home: sent.home.slice(), mobile: sent.mobile.slice() };

    sent.home.length = sent.mobile.length = 0;
    pseudoPicker.value = '';
    stageEdit('App.tsx:2:1', { type: 'class', property: 'color', value: 'green' });
    const afterDefaultGreen = { home: sent.home.slice(), mobile: sent.mobile.slice() };

    // Breakpoint ordering stays ascending within Default and Hover when both are staged.
    activeBreakpoint = 'lg';
    stageEdit('App.tsx:2:1', { type: 'class', property: 'padding', value: '24px' });
    activeBreakpoint = '';
    stageEdit('App.tsx:2:1', { type: 'class', property: 'padding', value: '8px' });
    sent.home.length = sent.mobile.length = 0;
    pseudoPicker.value = 'hover';
    activeBreakpoint = 'lg';
    stageEdit('App.tsx:2:1', { type: 'class', property: 'opacity', value: '0.8' });
    const afterHoverWithBreakpoints = { home: sent.home.slice(), mobile: sent.mobile.slice() };

    // Default-only changes (transitionDuration / viewTransitionName) staged while Hover picker stays selected
    // keep authoring under Default while keeping every artboard previewing Hover.
    sent.home.length = sent.mobile.length = 0;
    stageEdit('App.tsx:2:1', { type: 'multi-class', breakpoint: '', pseudoState: '', value: { transitionDuration: '200ms' } });
    stageEdit('App.tsx:2:1', { type: 'style', breakpoint: '', pseudoState: '', value: { viewTransitionName: 'hero-card' } });
    const afterDefaultOnlyWhileHover = { home: sent.home.slice(-4), mobile: sent.mobile.slice(-2) };

    // When the file digest advances externally, ready-triggered mirror replay skips stale staged edits.
    sent.home.length = sent.mobile.length = 0;
    pseudoPicker.value = '';
    setFileDigest('App.tsx', 'd2');
    replayStagedPreviewsForFrame(mobile);
    const afterStaleReplay = mobile && sent.mobile.slice();
  `, context);

  expect(vm.runInContext('afterHover', context).home.slice(-2)).toEqual([
    { type: 'glide:preview-style', sourceId: 'App.tsx:2:1', styles: { color: 'red' } },
    { type: 'glide:preview-style', sourceId: 'App.tsx:2:1', styles: { color: 'blue', backgroundColor: 'navy' } },
  ]);
  expect(vm.runInContext('afterDefaultGreen', context)).toEqual({
    home: [
      { type: 'glide:clear-preview', sourceId: undefined },
      { type: 'glide:preview-style', sourceId: 'App.tsx:2:1', styles: { color: 'green' } },
    ],
    mobile: [
      { type: 'glide:clear-preview', sourceId: undefined },
      { type: 'glide:preview-style', sourceId: 'App.tsx:2:1', styles: { color: 'green' } },
    ],
  });
  expect(vm.runInContext('afterHoverWithBreakpoints', context)).toEqual({
    home: [
      { type: 'glide:preview-style', sourceId: 'App.tsx:2:1', styles: { color: 'green', padding: '8px' } },
      { type: 'glide:preview-style', sourceId: 'App.tsx:2:1', styles: { padding: '24px' } },
      { type: 'glide:preview-style', sourceId: 'App.tsx:2:1', styles: { color: 'blue', backgroundColor: 'navy' } },
      { type: 'glide:preview-style', sourceId: 'App.tsx:2:1', styles: { opacity: '0.8' } },
    ],
    mobile: [
      { type: 'glide:preview-style', sourceId: 'App.tsx:2:1', styles: { color: 'green', padding: '8px' } },
      { type: 'glide:preview-style', sourceId: 'App.tsx:2:1', styles: { color: 'blue', backgroundColor: 'navy' } },
    ],
  });
  expect(vm.runInContext('afterDefaultOnlyWhileHover', context)).toEqual({
    home: [
      { type: 'glide:preview-style', sourceId: 'App.tsx:2:1', styles: { color: 'green', padding: '8px', transitionDuration: '200ms', viewTransitionName: 'hero-card' } },
      { type: 'glide:preview-style', sourceId: 'App.tsx:2:1', styles: { padding: '24px' } },
      { type: 'glide:preview-style', sourceId: 'App.tsx:2:1', styles: { color: 'blue', backgroundColor: 'navy' } },
      { type: 'glide:preview-style', sourceId: 'App.tsx:2:1', styles: { opacity: '0.8' } },
    ],
    mobile: [
      { type: 'glide:preview-style', sourceId: 'App.tsx:2:1', styles: { color: 'green', padding: '8px', transitionDuration: '200ms', viewTransitionName: 'hero-card' } },
      { type: 'glide:preview-style', sourceId: 'App.tsx:2:1', styles: { color: 'blue', backgroundColor: 'navy' } },
    ],
  });
  expect(vm.runInContext('afterStaleReplay', context)).toEqual([]);
});

test('resize pointercancel and no-change pointerup clear optimistic styles across artboards', () => {
  const script = getEditorHTML().match(/<script>\s*([\s\S]*?)<\/script>/)?.[1] ?? '';
  const ast = parse(script);
  const extract = (predicate: (node: any) => boolean): string => {
    let found: any;
    const walk = (node: any) => {
      if (!node || typeof node !== 'object' || found) return;
      if (predicate(node)) { found = node; return; }
      for (const value of Object.values(node)) {
        if (Array.isArray(value)) value.forEach(walk);
        else if (value && typeof value === 'object') walk(value);
      }
    };
    walk(ast);
    if (!found) throw new Error('Missing resize handler branch');
    return script.slice(found.start, found.end);
  };
  const upBranch = extract(node =>
    node.type === 'IfStatement'
    && script.slice(node.start, node.consequent.start).includes('isResizing')
    && script.slice(node.start, node.end).includes('sendPositionChange'),
  );
  const cancelListener = extract(node =>
    node.type === 'CallExpression'
    && node.callee?.type === 'MemberExpression'
    && node.callee.object?.name === 'document'
    && node.callee.property?.name === 'addEventListener'
    && node.arguments?.[0]?.value === 'pointercancel',
  );

  const context = vm.createContext({});
  vm.runInContext(`
    const cleared = [], committed = [], listeners = {};
    const blocker = { style: { display: 'block' }, hasPointerCapture: () => false, releasePointerCapture() {} };
    const canvasContainer = { style: {}, hasPointerCapture: () => false, releasePointerCapture() {} };
    const document = {
      getElementById: (id) => (id === 'iframe-blocker' ? blocker : null),
      addEventListener(type, fn) { (listeners[type] = listeners[type] || []).push(fn); },
    };
    const window = {};
    const TOOL_CONFIGS = { select: { needsBlocker: false, cursor: 'default' } };
    let currentTool = 'select', spaceHeld = false, isDrawingShape = false, isPanning = false;
    function clearTimeout() {} function setTimeout() { return 1; }
    function drawOverlay() {}
    function primaryPreview() { return null; }
    function clearOptimisticInIframe(settle, sourceId, properties) { cleared.push({ settle, sourceId, properties }); }
    function sendPositionChange(src, styles) { committed.push({ src, styles }); }
    ${cancelListener};

    // 1. No-change pointerup (<= 1px delta): clears optimistic style immediately, commits nothing, preserves selectedRect.
    let isResizing = true, isPendingPositionUpdate = false, resizeSource = null;
    let selectedElement = { source: 'App.tsx:2:1' };
    let selectedRect = { x: 100, y: 50, width: 120, height: 21 };
    let selectedRects = [selectedRect];
    let startRect = { x: 100, y: 50, width: 120, height: 21 };
    let resizeInitialLeft = 0, resizeInitialTop = 0, resizeFinalW = 121, resizeFinalH = 21, resizeDir = 'mr', resizePointerId = null;
    (function() { ${upBranch} })();
    const afterNoChangeUp = { cleared: cleared.slice(), committed: committed.length, selectedWidth: selectedRect.width };

    // 2. pointercancel mid-resize: clears optimistic style immediately and exits resize state.
    cleared.length = 0;
    isResizing = true;
    startRect = { x: 100, y: 50, width: 120, height: 21 };
    resizeDir = 'mr';
    listeners.pointercancel.forEach(fn => fn({ pointerId: 1 }));
    const afterCancel = { cleared: cleared.slice(), isResizing };

    // 3. Staged resize commit clears optimistic resize rules before staging so Before/Discard roll back cleanly.
    const events = [];
    let stagingModeActive = true;
    clearOptimisticInIframe = (settle, sourceId, properties) => { events.push({ kind: 'clear', settle, sourceId, properties }); };
    sendPositionChange = (src, styles) => { events.push({ kind: 'commit', src, styles }); };
    isResizing = true;
    startRect = { x: 100, y: 50, width: 120, height: 21 };
    resizeFinalW = 180;
    resizeFinalH = 21;
    resizeDir = 'mr';
    (function() { ${upBranch} })();
    const afterStagedUp = events.slice();

    // 4. Instant resize commit keeps optimistic rules until HMR settles.
    events.length = 0;
    stagingModeActive = false;
    isResizing = true;
    resizeSource = 'App.tsx:2:1';
    startRect = { x: 100, y: 50, width: 120, height: 21 };
    resizeFinalW = 200;
    resizeFinalH = 21;
    resizeDir = 'mr';
    (function() { ${upBranch} })();
    const afterInstantUp = events.slice();

    // 5. Instant resize refused/disconnected clears resize properties immediately without advancing selectedRect.
    events.length = 0;
    selectedRect = { x: 100, y: 50, width: 120, height: 21 };
    selectedRects = [selectedRect];
    sendPositionChange = (src, styles) => { events.push({ kind: 'commit', src, styles }); return false; };
    isResizing = true;
    resizeSource = 'App.tsx:2:1';
    startRect = { x: 100, y: 50, width: 120, height: 21 };
    resizeFinalW = 260;
    resizeFinalH = 21;
    resizeDir = 'mr';
    (function() { ${upBranch} })();
    const afterRefusedInstantUp = { events: events.slice(), selectedWidth: selectedRect.width };

    // 6. Staged resize refused by stageEdit (returns false) does not advance selectedRect or double-clear.
    events.length = 0;
    stagingModeActive = true;
    selectedRect = { x: 100, y: 50, width: 120, height: 21 };
    selectedRects = [selectedRect];
    sendPositionChange = (src, styles) => { events.push({ kind: 'commit', src, styles }); return false; };
    isResizing = true;
    resizeSource = 'App.tsx:2:1';
    startRect = { x: 100, y: 50, width: 120, height: 21 };
    resizeFinalW = 240;
    resizeFinalH = 21;
    resizeDir = 'mr';
    (function() { ${upBranch} })();
    const afterRefusedStagedUp = { events: events.slice(), selectedWidth: selectedRect.width };

    // 7. Selection invalidated mid-resize still finishes gesture, hides blocker, and clears resizeSource preview.
    events.length = 0;
    stagingModeActive = false;
    blocker.style.display = 'block';
    isResizing = true;
    resizeSource = 'App.tsx:2:1';
    selectedElement = null;
    startRect = { x: 100, y: 50, width: 120, height: 21 };
    resizeDir = 'mr';
    (function() { ${upBranch} })();
    const afterLostSelectionUp = {
      events: events.slice(),
      isResizing,
      blockerDisplay: blocker.style.display,
      resizeSource,
    };
  `, context);

  expect(vm.runInContext('afterNoChangeUp', context)).toEqual({
    cleared: [{ settle: false, sourceId: 'App.tsx:2:1', properties: ['width'] }],
    committed: 0,
    selectedWidth: 120,
  });
  expect(vm.runInContext('afterCancel', context)).toEqual({
    cleared: [{ settle: false, sourceId: 'App.tsx:2:1', properties: ['width'] }],
    isResizing: false,
  });
  expect(vm.runInContext('afterStagedUp', context)).toEqual([
    { kind: 'clear', settle: false, sourceId: 'App.tsx:2:1', properties: ['width'] },
    { kind: 'commit', src: 'App.tsx:2:1', styles: { width: '180px' } },
  ]);
  expect(vm.runInContext('afterInstantUp', context)).toEqual([
    { kind: 'commit', src: 'App.tsx:2:1', styles: { width: '200px' } },
  ]);
  expect(vm.runInContext('afterRefusedInstantUp', context)).toEqual({
    events: [
      { kind: 'commit', src: 'App.tsx:2:1', styles: { width: '260px' } },
      { kind: 'clear', settle: false, sourceId: 'App.tsx:2:1', properties: ['width'] },
    ],
    selectedWidth: 120,
  });
  expect(vm.runInContext('afterRefusedStagedUp', context)).toEqual({
    events: [
      { kind: 'clear', settle: false, sourceId: 'App.tsx:2:1', properties: ['width'] },
      { kind: 'commit', src: 'App.tsx:2:1', styles: { width: '240px' } },
    ],
    selectedWidth: 120,
  });
  expect(vm.runInContext('afterLostSelectionUp', context)).toEqual({
    events: [{ kind: 'clear', settle: false, sourceId: 'App.tsx:2:1', properties: ['width'] }],
    isResizing: false,
    blockerDisplay: 'none',
    resizeSource: null,
  });
});

test('flushPendingEdits rolls back optimistic style and text previews with version ownership on disconnect or refusal', () => {
  const script = getEditorHTML().match(/<script>\s*([\s\S]*?)<\/script>/)?.[1] ?? '';
  const functions = declared(script, 'flushPendingEdits');
  const cleared: unknown[] = [];
  const context = vm.createContext({ cleared });
  vm.runInContext(`
    const WebSocket = { OPEN: 1 };
    const iframeWidth = { current: 1440 };
    let currentFile = 'App.tsx', currentGeneration = 1, _editTimer = null;
    let socket = { readyState: 3, send() { return true; } };
    let _pendingEdits = [
      { source: 'App.tsx:2:1', previewTarget: 'App.tsx:2:1', previewVersion: 3, change: { type: 'class', property: 'color', value: 'red' } },
      { source: 'App.tsx:3:1', previewTarget: 'App.tsx:3:1', previewVersion: 4, change: { type: 'text', value: 'Unsaved' } },
    ];
    function parseSource(s) { return { file: 'App.tsx', line: 2, column: 1, hash: 'aa' }; }
    function clearOptimisticInIframe(settle, sourceId, properties, options) {
      cleared.push({ settle, sourceId, properties, options });
    }
    ${functions}
    // 1. Disconnected socket rolls back every queued item with its exact previewVersion.
    flushPendingEdits();
    const afterDisconnect = cleared.slice();

    // 2. Open socket with transport refusal (socket.send === false) rolls back with onlyVersion.
    cleared.length = 0;
    socket = { readyState: 1, send() { return false; } };
    _pendingEdits = [
      { source: 'App.tsx:4:1', previewTarget: 'App.tsx:4:1', previewVersion: 5, change: { type: 'class', property: 'padding', value: '12px' } },
      { source: 'App.tsx:5:1', previewTarget: 'App.tsx:5:1', previewVersion: 6, change: { type: 'text', value: 'Refused' } },
    ];
    flushPendingEdits();
    const afterRefusal = cleared.slice();
  `, context);

  expect(vm.runInContext('afterDisconnect', context)).toEqual([
    { settle: false, sourceId: 'App.tsx:2:1', properties: ['color'], options: { onlyVersion: 3 } },
    { settle: false, sourceId: 'App.tsx:3:1', properties: undefined, options: { clearText: true, onlyVersion: 4 } },
  ]);
  expect(vm.runInContext('afterRefusal', context)).toEqual([
    { settle: false, sourceId: 'App.tsx:4:1', properties: ['padding'], options: { onlyVersion: 5 } },
    { settle: false, sourceId: 'App.tsx:5:1', properties: undefined, options: { clearText: true, onlyVersion: 6 } },
  ]);
});

test('sendStylePropsChange sends all merged previewVersions and status settles saved and rolledBack versions independently', () => {
  const script = getEditorHTML().match(/<script>\s*([\s\S]*?)<\/script>/)?.[1] ?? '';
  const functions = declarations('applyOptimisticStyle', 'sendStylePropsChange');
  const sent: any[] = [];
  const cleared: any[] = [];
  const timers: Array<() => void> = [];
  const statusMatch = script.match(/\} else if \(message\.type === ['"]status['"]\) \{/);
  if (!statusMatch || statusMatch.index == null) throw new Error('Missing status branch');
  const statusStart = statusMatch.index + statusMatch[0].length;
  const statusEnd = script.indexOf('if (message.success && message.transactionId)', statusStart);
  if (statusEnd <= statusStart) throw new Error('Missing appliedTransactions guard');
  const statusSnippet = script.slice(statusStart, statusEnd);

  const context = vm.createContext({ sent, cleared, timers });
  vm.runInContext(`
    const WebSocket = { OPEN: 1 };
    const iframeWidth = { current: 1440 };
    const _styleTimers = new Map();
    let currentFile = 'App.tsx', currentGeneration = 1, stagingModeActive = false;
    let optimisticPreviewVersion = 0, isResizing = false, resizeDir = '', selectedElement = null, resizeSource = null;
    let selectedComputedStyles = { inlineStyle: '' };
    const mutationScope = { capture: c => c };
    const scopedEdit = (source, change) => ({ source, change });
    const parseSource = () => ({ file: 'App.tsx', line: 2, column: 1, hash: 'aa' });
    const postToPreviewFrames = () => {};
    const clearTimeout = () => {};
    const setTimeout = (fn) => { timers.push(fn); return timers.length; };
    const socket = { readyState: 1, send(raw) { sent.push(JSON.parse(raw)); return true; } };
    function clearOptimisticInIframe(settle, sourceId, properties, options) {
      cleared.push({ settle, sourceId, properties, options });
    }
    ${functions}

    // Merge two debounced properties in the same scope into one edit -> flush must carry BOTH preview versions [1, 2].
    sendStylePropsChange('App.tsx:2:1', { paddingTop: '12px' });
    sendStylePropsChange('App.tsx:2:1', { marginBottom: '8px' });
    timers[timers.length - 1]();

    // Status handler rolls back cancelled queued versions and settles saved versions separately even while pending() > 0.
    let acceptResult = { accepted: true, savedVersions: [1, 2], rolledBackVersions: [3] };
    let pendingCount = 1;
    const sourceTransport = { accept: () => acceptResult, pending: () => pendingCount };
    function handleStatus(message) { ${statusSnippet} }
    handleStatus({ type: 'status', transactionId: 'tx-1', success: true });

    // A status with no preview versions (e.g. theme or staged batch) emits no optimistic clear.
    acceptResult = { accepted: true, savedVersions: [], rolledBackVersions: [] };
    pendingCount = 0;
    handleStatus({ type: 'status', transactionId: 'tx-2', success: true });
  `, context);

  expect(sent).toHaveLength(1);
  expect(sent[0].previewVersions).toEqual([1, 2]);
  expect(cleared).toEqual([
    { settle: false, sourceId: undefined, properties: undefined, options: { versions: [3] } },
    { settle: true, sourceId: undefined, properties: undefined, options: { versions: [1, 2] } },
  ]);
});

test('Load and the reconnect timer keep one connection between them', () => {
  class FakeSocket {
    static OPEN = 1;
    static CLOSED = 3;
    static all: FakeSocket[] = [];
    readyState = 0;
    listeners: Record<string, () => void> = {};
    constructor() { FakeSocket.all.push(this); }
    addEventListener(type: string, listener: () => void) { this.listeners[type] = listener; }
    send() {}
    drop() { this.readyState = FakeSocket.CLOSED; this.listeners.close(); }
  }
  const timers: (() => void)[] = [];
  const { connectSocket, load } = run(`
    let socket = null, sourceTransport = null, unansweredChanges = 0;
    ${declarations('connectSocket')}
    ({ connectSocket, load: ${listener('click', 'connectSocket')} })`, {
    WebSocket: FakeSocket, window: { location: { protocol: 'http:', host: 'localhost' } }, __glideBoot: { socketPath: '/ws' },
    createMutationTransport: () => ({ disconnected() {} }), sourceMapping: {}, updateConnectionState() {},
    document: { getElementById: () => ({ value: '', classList: { add() {} } }) },
    setTimeout: (callback: () => void) => timers.push(callback),
  });
  connectSocket();
  const [first] = FakeSocket.all;
  // Connecting, open and closing.
  for (const state of [0, 1, 2]) {
    first.readyState = state;
    load();
    expect(FakeSocket.all).toHaveLength(1);
  }

  // Pressed during the wait before a reconnect, Load connects at once, and the end of the wait changes nothing.
  first.drop();
  expect(timers).toHaveLength(1);
  load();
  expect(FakeSocket.all).toHaveLength(2);
  timers[0]();
  expect(FakeSocket.all).toHaveLength(2);
});

describe('overlapping preview navigations', () => {
  /** The real loadApp against a stand-in server that, like the real one, answers port requests in order. */
  function preview() {
    const server = { port: 3000, requests: [] as number[] };
    const socket = { readyState: 1, send: (text: string) => server.requests.push(JSON.parse(text).port) };
    const timers = new Map<number, () => void>();
    const shown: string[] = [];
    const loading = { style: { display: 'none' } };
    let nextTimer = 1;
    const { loadApp, targetPortAnswered, closed } = run(`
      let proxyTargetPort = 3000, previewPort = 3000, portChanges = [], unansweredChanges = 0, loadRetry, activeArtboard = null;
      ${declarations('loadApp', 'changeTargetPort', 'targetPortAnswered')}
      ({ loadApp, targetPortAnswered, closed: ${listener('close', 'unansweredChanges')} })`, {
      sourceTransport: { disconnected() {} }, updateConnectionState() {}, connectSocket() {},
      dot: { classList: { add() {} } }, statusEl: {},
      __glideBoot: { hosted: false, localOnly: false, appBase: '' },
      WebSocket: { OPEN: 1 }, URL, socket,
      document: { getElementById: (id: string) => id === 'canvas-loading' ? loading : null },
      homePreview: () => ({}), showToast() {},
      _doLoadApp: (path: string) => shown.push(server.port + path),
      setTimeout: (callback: () => void) => { timers.set(nextTimer, callback); return nextTimer++; },
      clearTimeout: (id: number) => timers.delete(id),
    });
    return {
      server, socket, shown, loading,
      open: (port: number, path: string) => loadApp(`http://localhost:${port}${path}`),
      openPath: (path: string) => loadApp(path),
      /** Port 1 stands for one that the server rejects. */
      answerNext() {
        const port = server.requests.shift()!;
        if (port !== 1) server.port = port;
        targetPortAnswered({ type: 'target-port', success: port !== 1, port: server.port });
      },
      answerAll() { while (server.requests.length) this.answerNext(); },
      /** The connection drops after the server moved its port and before the answers arrive. */
      drop() {
        for (const port of server.requests.splice(0)) if (port !== 1) server.port = port;
        socket.readyState = 3;
        closed();
      },
      runTimers() {
        const due = [...timers.values()];
        timers.clear();
        due.forEach(callback => callback());
      },
    };
  }

  test('a slow port change does not replace a newer address', () => {
    const page = preview();
    page.open(4000, '/old');
    page.open(3000, '/new');
    page.answerAll();
    expect(page.shown.at(-1)).toBe('3000/new');
  });

  test('a rejected port does not lose the address after it, or load it early', () => {
    const page = preview();
    page.open(1, '/rejected');
    page.open(5000, '/new');
    page.answerAll();
    expect(page.shown).toEqual(['5000/new']);

    page.open(4000, '/valid');
    page.open(1, '/rejected');
    page.answerNext();
    expect(page.shown).toEqual(['5000/new']);
    // The server is on port 4000 now, so the preview has to be too.
    page.answerNext();
    expect(page.shown).toEqual(['5000/new', '4000/valid']);
  });

  test('an address waits for every port change before it, also when an earlier one names its port', () => {
    const page = preview();
    page.open(4000, '/first');
    page.open(3000, '/second');
    page.open(4000, '/third');
    page.answerNext();
    page.answerNext();
    expect(page.shown).toEqual([]);
    page.answerNext();
    expect(page.shown).toEqual(['4000/third']);
  });

  test('a path without a port loads from the app that the preview is moving to', () => {
    const page = preview();
    page.open(4000, '/app');
    page.openPath('/about');
    expect(page.shown).toEqual([]);
    page.answerAll();
    expect(page.shown).toEqual(['4000/about']);
    page.openPath('/more');
    expect(page.shown).toEqual(['4000/about', '4000/more']);
  });

  test('a refused port keeps the page that is open, not one from before it', () => {
    const page = preview();
    page.open(4000, '/first');
    page.answerAll();
    page.openPath('/second');
    page.open(1, '/rejected');
    page.answerAll();
    expect(page.shown).toEqual(['4000/first', '4000/second']);
  });

  test('after a refused port, a path without a port loads at once from the current app', () => {
    const page = preview();
    page.open(1, '/rejected');
    expect(page.loading.style.display).toBe('flex');
    page.answerAll();
    expect(page.loading.style.display).toBe('none');
    page.openPath('/about');
    expect(page.shown).toEqual(['3000/about']);
  });

  test('a port change whose answer is lost is asked for again only by a new Load, because another editor can move the port', () => {
    const page = preview();
    page.open(4000, '/app');
    page.drop();
    expect(page.loading.style.display).toBe('none');
    page.server.port = 6000;
    page.socket.readyState = 1;
    page.runTimers();
    expect(page.server.requests).toEqual([]);
    expect(page.shown).toEqual([]);
    page.open(4000, '/app');
    page.answerAll();
    expect(page.shown).toEqual(['4000/app']);
  });

  test('an address opened while the connection closes is not replaced by the one before it', () => {
    const page = preview();
    page.open(4000, '/old');
    page.socket.readyState = 2;
    page.open(5000, '/new');
    page.drop();
    page.socket.readyState = 1;
    page.runTimers();
    page.answerAll();
    expect(page.shown).toEqual(['5000/new']);
  });

  test('a path without a port keeps the port that waits for the connection', () => {
    const page = preview();
    page.socket.readyState = 0;
    page.open(4000, '/app');
    page.openPath('/about');
    page.socket.readyState = 1;
    page.runTimers();
    page.answerAll();
    expect(page.shown).toEqual(['4000/about']);
  });

  test('after a lost answer and a refusal, the address on the port of the server loads', () => {
    const page = preview();
    page.open(4000, '/first');
    page.open(5000, '/second');
    page.open(1, '/rejected');
    page.answerNext();
    page.drop();
    page.socket.readyState = 1;
    page.open(1, '/rejected');
    page.answerAll();
    expect(page.shown).toEqual(['5000/second']);
  });

  test('after a lost answer the port from before is asked for too', () => {
    const page = preview();
    page.open(4000, '/app');
    page.drop();
    page.socket.readyState = 1;
    page.open(3000, '/back');
    page.answerAll();
    expect(page.shown).toEqual(['3000/back']);
  });

  test('a retry from before the socket opened does not replace a newer address', () => {
    const page = preview();
    page.socket.readyState = 0;
    page.open(4000, '/old');
    page.open(3000, '/new');
    page.socket.readyState = 1;
    page.runTimers();
    page.answerAll();
    expect(page.shown).toEqual(['3000/new']);
  });

  test('the first load waits for the socket and then for its port', () => {
    const page = preview();
    page.socket.readyState = 0;
    page.open(4000, '/first');
    page.runTimers();
    page.socket.readyState = 1;
    page.runTimers();
    expect(page.shown).toEqual([]);
    page.answerAll();
    expect(page.shown).toEqual(['4000/first']);
  });
});
