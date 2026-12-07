import vm from 'node:vm';
import { parse } from '@babel/parser';
import { expect, test } from 'vitest';
import { getEditorHTML } from '../../packages/overlay/src/editor-html.js';

// These run the editor's own functions, cut out of the served script, against a small fake DOM.
const script = getEditorHTML().match(/<script>\s*([\s\S]*?)<\/script>/)![1];
const ast = parse(script);
function extract(predicate: (node: any) => boolean): string {
  let found: any;
  (function walk(node: any) {
    if (!node || typeof node !== 'object' || found) return;
    if (predicate(node)) { found = node; return; }
    for (const value of Object.values(node)) {
      if (Array.isArray(value)) value.forEach(walk);
      else if (value && typeof value === 'object') walk(value);
    }
  })(ast);
  if (!found) throw new Error('Missing served code');
  return script.slice(found.start, found.end);
}
const fn = (name: string) => extract(node => node.type === 'FunctionDeclaration' && node.id?.name === name);
const decl = (name: string) => extract(node => node.type === 'VariableDeclaration' && node.declarations.some((d: any) => d.id?.name === name));

const ORIGIN = 'http://localhost:7777';

// ── Routing: who may speak, and what happens when a click lands on another artboard ──────────────
// Only the gate at the head of onPageMessage is run: everything before the first message-specific branch.
const handler = fn('onPageMessage');
const gateEnd = handler.indexOf("if (data.type === 'glide:ready') {");
if (gateEnd < 0) throw new Error('onPageMessage no longer has the ready branch these tests cut at');
const gate = handler.slice(0, gateEnd) + "log.push('heard ' + data.type); }";

function router() {
  const context = vm.createContext({ URL });
  vm.runInContext(`
    const window = { location: { href: 'http://127.0.0.1:7777/__glide/' } };
    const home = { name: 'home', src: '${ORIGIN}/', contentWindow: { name: 'home' } };
    const mirror = { name: 'mirror', src: '${ORIGIN}/', contentWindow: { name: 'mirror' } };
    let frames = [home, mirror], active = home;
    let locked = false, held = false;
    const log = [], frameQueryWaiters = new Map();
    function stageLocked() { return locked; }
    function artboardFrames() { return frames; }
    function primaryPreview() { return active; }
    function syncArtboard(frame) { log.push('sync ' + frame.name); }
    function activateArtboard(frame) { log.push('activate ' + frame.name); active = frame; }
    function holdPageMessage() { return held; }
    function setArtboardHeight(frame, height) { log.push('size ' + frame.name + ' ' + height); }
    ${gate}
    const send = (frame, data, origin = '${ORIGIN}') => onPageMessage({ source: frame.contentWindow, origin, data });
  `, context);
  return (code: string) => vm.runInContext(code, context);
}

test('a window that is not an artboard is ignored, whatever it sends', () => {
  const run = router();
  run(`send({ contentWindow: { name: 'stranger' } }, { type: 'glide:alt-state', pressed: true });
       send({ contentWindow: { name: 'stranger' } }, { type: 'glide:element-selected' })`);
  expect(run('log')).toEqual([]);
});

test('the active artboard is heard in full', () => {
  const run = router();
  run(`send(home, { type: 'glide:alt-state', pressed: true })`);
  expect(run('log')).toEqual(['heard glide:alt-state']);
});

test('an artboard has to speak with the origin of its own URL, as the page does', () => {
  const run = router();
  run(`send(home, { type: 'glide:alt-state', pressed: true }, 'https://evil.example');
       send(mirror, { type: 'glide:element-selected' }, 'https://evil.example')`);
  expect(run('log')).toEqual([]);
});

test('a message that is not a glide: message from an artboard is ignored', () => {
  const run = router();
  run(`send(home, { type: 'other:alt-state' }); send(home, null); send(home, 'glide:alt-state'); send(home, { type: 5 })`);
  expect(run('log')).toEqual([]);
});

test('an inactive artboard cannot change editor state except by a click that takes the stage', () => {
  const run = router();
  run(`send(mirror, { type: 'glide:alt-state', pressed: true });
       send(mirror, { type: 'glide:inline-text-edit', source: 'App.tsx:1:1', value: 'x' });
       send(mirror, { type: 'glide:element-drag-end', source: 'App.tsx:1:1' });
       send(mirror, { type: 'glide:dom-tree', tree: [] });
       send(mirror, { type: 'glide:element-hovered', source: 'App.tsx:1:1' })`);
  expect(run('log')).toEqual([]);
});

test('a click on an inactive artboard moves the stage there, then is heard as the active artboard', () => {
  const run = router();
  run(`send(mirror, { type: 'glide:element-selected', source: 'App.tsx:1:1' })`);
  expect(run('log')).toEqual(['activate mirror', 'heard glide:element-selected']);
  // The page is now the one that is not heard.
  run(`log.length = 0; send(home, { type: 'glide:alt-state', pressed: false })`);
  expect(run('log')).toEqual([]);
});

test('a re-reported selection and a locked stage never give the stage to another artboard', () => {
  const run = router();
  run(`send(mirror, { type: 'glide:element-selected', source: 'App.tsx:1:1', refresh: true })`);
  run(`locked = true; send(mirror, { type: 'glide:element-selected', source: 'App.tsx:1:1' }); send(mirror, { type: 'glide:marquee-start' }); locked = false`);
  expect(run('log')).toEqual([]);
  run(`send(mirror, { type: 'glide:marquee-start' })`);
  expect(run('log')).toEqual(['activate mirror', 'heard glide:marquee-start']);
});

test('a click that is held for a pending write takes the stage when it is released, not before', () => {
  const run = router();
  run(`held = true; send(mirror, { type: 'glide:element-selected', source: 'App.tsx:1:1' })`);
  expect(run('log')).toEqual([]);
  run(`held = false; send(mirror, { type: 'glide:element-selected', source: 'App.tsx:1:1' })`);
  expect(run('log')).toEqual(['activate mirror', 'heard glide:element-selected']);
});

test('an inactive artboard that reports ready gets the editor state and changes nothing else', () => {
  const run = router();
  run(`send(mirror, { type: 'glide:ready', href: '${ORIGIN}/other' })`);
  expect(run('log')).toEqual(['sync mirror']);
});

test('a query is answered only by the artboard that was asked', () => {
  const run = router();
  run(`const answers = [];
       frameQueryWaiters.set(1, { frame: mirror, resolve: value => answers.push(value) });
       send(home, { type: 'glide:query-result', id: 1, result: 'from the page' });`);
  expect(run('answers')).toEqual([]);
  expect(run('frameQueryWaiters.has(1)')).toBe(true);
  // The editor may have moved on since asking; the answer from the asked artboard still counts.
  run(`send(mirror, { type: 'glide:query-result', id: 1, result: 'from the mirror' })`);
  expect(run('answers')).toEqual(['from the mirror']);
  expect(run('frameQueryWaiters.has(1)')).toBe(false);
});

// ── The stage: a fake DOM with the page and two mirrors in columns ───────────────────────────────
function stage() {
  const context = vm.createContext({});
  vm.runInContext(`
    class El {
      constructor(id = '') { this.id = id; this.parentElement = null; this.children = []; this.isConnected = true; this.dataset = {}; this.classList = { toggle() {}, add() {}, remove() {} }; }
      appendChild(child) {
        if (child.parentElement) child.parentElement.children.splice(child.parentElement.children.indexOf(child), 1);
        child.parentElement = this; this.children.push(child); return child;
      }
      append(...items) { items.forEach(item => this.appendChild(item)); }
      removeAttribute(name) { if (name === 'id') this.id = ''; }
      querySelectorAll(selector) {
        const out = [];
        const walk = node => node.children.forEach(child => { if (selector === 'iframe.breakpoint-mirror' && child.className === 'breakpoint-mirror') out.push(child); walk(child); });
        walk(this); return out;
      }
    }
    const make = (name, id) => { const frame = new El(id); frame.name = name; frame.className = name === 'home' ? '' : 'breakpoint-mirror';
      frame.contentWindow = { name, posted: [], postMessage(message) { this.posted.push(message); } }; return frame; };
    const wrapper = new El('frame-wrapper'), host = new El('breakpoint-mirrors');
    const home = make('home', 'app-iframe'), mirror = make('mirror'), second = make('second');
    const columnA = new El(), columnB = new El();
    wrapper.append(home);
    columnA.append(mirror); columnB.append(second); host.append(columnA, columnB);
    const parts = ['grid-overlay', 'iframe-blocker', 'draw-preview', 'overlay-svg', 'comments-container', 'workspace-objects'].map(id => new El(id));
    parts.forEach(part => wrapper.appendChild(part));
    const root = new El(); root.append(wrapper, host);
    const document = {
      getElementById(id) { let hit = null; const walk = node => { if (node.id === id) hit = node; node.children.forEach(walk); }; walk(root); return hit; },
      querySelectorAll() { return []; },
    };
    let selectedSources = ['A:1:1'], selectedRects = [{}], selectedElement = { source: 'A:1:1' }, selectedRect = {}, hoveredElement = {}, hoveredRect = {};
    let selectedComputedStyles = {}, selectedComputedSource = 'A:1:1', isPendingPositionUpdate = true;
    const selectionSnapshots = new Map([['A:1:1', {}]]);
    let zoomLevel = 0.5, snapObjectEnabled = true, snapPixelEnabled = false, guides = [{ axis: 'x', position: 8 }];
    const componentRootSources = new Set(['Card.tsx:1:1']);
    const calls = [];
    function commitFocusedField() { calls.push('commit'); }
    function clearOverlay() { calls.push('overlay'); } function showNoSelection() { calls.push('nothing selected'); } function drawRulers() { calls.push('rulers'); }
    var activeArtboard = null;
    ${decl('STAGE_IDS')}
    ${fn('homePreview')} ${fn('primaryPreview')} ${fn('artboardFrames')} ${fn('syncArtboard')} ${fn('clearEditorSelection')}
    ${fn('highlightMirrors')} ${fn('activateArtboard')}
  `, context);
  return (code: string) => vm.runInContext(code, context);
}

test('the editing stage moves into the artboard that was clicked, and the id that marks it goes with it', () => {
  const run = stage();
  expect(run('primaryPreview().name')).toBe('home');
  run('activateArtboard(mirror)');
  expect(run('primaryPreview().name')).toBe('mirror');
  expect(run('document.getElementById("frame-wrapper") === columnA')).toBe(true);
  expect(run('["grid-overlay", "iframe-blocker", "draw-preview", "overlay-svg", "comments-container"].every(id => document.getElementById(id).parentElement === columnA)')).toBe(true);
  // Objects drawn on the canvas stay with the page.
  expect(run('document.getElementById("workspace-objects").parentElement === wrapper')).toBe(true);
  run('activateArtboard(second)');
  expect(run('document.getElementById("frame-wrapper") === columnB && primaryPreview().name')).toBe('second');
  expect(run('columnA.children.every(child => child === mirror)')).toBe(true);
  run('activateArtboard(home)');
  expect(run('document.getElementById("frame-wrapper") === wrapper && activeArtboard')).toBe(null);
  expect(run('document.getElementById("overlay-svg").parentElement === wrapper')).toBe(true);
});

test('taking the stage starts a new selection, tells the old artboard to drop its own, and primes the new one', () => {
  const run = stage();
  run('activateArtboard(mirror)');
  expect(run('home.contentWindow.posted')).toEqual([
    { type: 'glide:clear-selection' },
    { type: 'glide:highlight', source: '' },
  ]);
  expect(run('selectedElement')).toBeNull();
  expect(run('selectedSources.length + selectedRects.length + selectionSnapshots.size')).toBe(0);
  expect(run('hoveredRect')).toBeNull();
  // A value being typed is committed to the selection it began on, before that selection is dropped.
  expect(run('calls.indexOf("commit") < calls.indexOf("nothing selected")')).toBe(true);
  const types = run('mirror.contentWindow.posted.map(message => message.type)');
  expect(types).toEqual(expect.arrayContaining(['glide:set-zoom', 'glide:set-snap-object', 'glide:set-snap-pixel', 'glide:update-component-roots', 'glide:update-user-guides']));
  expect(run('mirror.contentWindow.posted.find(message => message.type === "glide:set-zoom").zoom')).toBe(0.5);
  expect(run('mirror.contentWindow.posted.find(message => message.type === "glide:update-component-roots").roots')).toEqual(['Card.tsx:1:1']);
});

test('the element selected in one artboard glows in the others, never in the one that has the selection', () => {
  const run = stage();
  run('selectedElement = { source: "App.tsx:3:1" }; activateArtboard(mirror); selectedElement = { source: "App.tsx:3:1" }; highlightMirrors()');
  const highlights = (frame: string) => run(`${frame}.contentWindow.posted.filter(message => message.type === 'glide:highlight').pop().source`);
  expect(highlights('home')).toBe('App.tsx:3:1');
  expect(highlights('second')).toBe('App.tsx:3:1');
  expect(highlights('mirror')).toBe('');
});

test('activating the artboard that already has the stage, or one without a place on the canvas, does nothing', () => {
  const run = stage();
  run('activateArtboard(home); activateArtboard(mirror); calls.length = 0; activateArtboard(mirror); activateArtboard(null); activateArtboard({ parentElement: null })');
  expect(run('calls')).toEqual([]);
  expect(run('primaryPreview().name')).toBe('mirror');
});

test('an artboard that left the page is neither the active one nor trusted', () => {
  const run = stage();
  run('activateArtboard(mirror); mirror.isConnected = false; columnA.children.length = 0');
  expect(run('primaryPreview().name')).toBe('home');
  expect(run('artboardFrames().map(frame => frame.name)')).toEqual(['home', 'second']);
});

test('the page and every mirror are the artboards, the page first', () => {
  const run = stage();
  expect(run('artboardFrames().map(frame => frame.name)')).toEqual(['home', 'mirror', 'second']);
});

// ── Artboards that are about to go give the stage back to the page first ───────────────────────
function mirrorHost() {
  const context = vm.createContext({});
  vm.runInContext(`
    const calls = [];
    let specs = [{ key: 'bp:Tablet:768' }];
    const column = key => ({ dataset: { key }, remove() { calls.push('remove ' + key); host.columns = host.columns.filter(item => item.dataset.key !== key); } });
    const host = { columns: [column('bp:Tablet:768')], classList: { toggle(name, on) { calls.push('on ' + on); } },
      querySelectorAll() { return this.columns.slice(); }, append(item) { calls.push('add ' + item.dataset.key); this.columns.push(item); } };
    const document = { getElementById: () => host };
    const home = { style: {}, offsetHeight: 0 };
    var activeArtboard = { dataset: { key: 'bp:Tablet:768' } };
    function homePreview() { return home; }
    function artboardSpecs() { return specs; }
    function buildArtboard(spec) { return column(spec.key); }
    function applyArtboard(item, spec) { calls.push('apply ' + spec.key); }
    function highlightMirrors() {}
    function activateArtboard(frame) { calls.push(frame === home ? 'stage to page' : 'stage elsewhere'); activeArtboard = null; }
    function layoutArtboards() {}
    ${fn('renderBreakpointMirrors')}
  `, context);
  return (code: string) => vm.runInContext(code, context);
}

test('removing the artboard that has the stage returns it to the page before the artboard goes', () => {
  const run = mirrorHost();
  run('specs = []; renderBreakpointMirrors()');
  expect(run('calls')).toEqual(['on false', 'stage to page', 'remove bp:Tablet:768']);
});

test('an artboard that stays keeps the stage and its place, and a new one is appended after it', () => {
  const run = mirrorHost();
  run('specs = [{ key: "bp:Tablet:768" }, { key: "route:1" }]; renderBreakpointMirrors()');
  expect(run('calls')).toEqual(['on true', 'apply bp:Tablet:768', 'add route:1', 'apply route:1']);
  expect(run('activeArtboard.dataset.key')).toBe('bp:Tablet:768');
});

test('the page has the stage already when artboards change, so nothing moves', () => {
  const run = mirrorHost();
  run('activeArtboard = null; specs = []; renderBreakpointMirrors()');
  expect(run('calls')).toEqual(['on false', 'remove bp:Tablet:768']);
});

// ── The stage stays put during a preview, a gesture, another tool or a pan ───────────────────────
test('the stage is locked for a preview, a drag, a resize, any tool but Select, and a pan', () => {
  const context = vm.createContext({});
  vm.runInContext(`
    let interactionPreview = false, isDragging = false, isResizing = false, currentTool = 'select', spaceHeld = false;
    ${fn('stageLocked')}
  `, context);
  const run = (code: string) => vm.runInContext(code, context);
  expect(run('stageLocked()')).toBe(false);
  for (const lock of ['interactionPreview = true', 'isDragging = true', 'isResizing = true', "currentTool = 'rect'", "currentTool = 'hand'", 'spaceHeld = true']) {
    run(lock);
    expect(run('stageLocked()'), lock).toBe(true);
    run(`interactionPreview = isDragging = isResizing = spaceHeld = false; currentTool = 'select'`);
  }
});

function mirrorInput() {
  const context = vm.createContext({});
  vm.runInContext(`
    const calls = [], inert = [];
    const el = () => ({ style: {}, setAttribute() {}, classList: { toggle(name, on) { inert.push(name + ':' + on); } } });
    const document = { getElementById: () => el() };
    const home = { contentWindow: { postMessage(message) { calls.push(message); } } };
    var activeArtboard = { name: 'mirror' };
    let interactionPreview = false, currentTool = 'select';
    function homePreview() { return home; }
    function activateArtboard(frame) { calls.push(frame === home ? 'stage to page' : 'stage elsewhere'); activeArtboard = null; }
    function setTool() {} function clearOverlay() {}
    ${fn('syncMirrorInput')} ${fn('syncInteractionMode')}
  `, context);
  return (code: string) => vm.runInContext(code, context);
}

test('Preview takes the stage back to the page, runs the page only, and leaves the mirrors inert', () => {
  const run = mirrorInput();
  run('interactionPreview = true; syncInteractionMode()');
  expect(run('calls')).toEqual(['stage to page', { type: 'glide:set-interaction-mode', enabled: true }]);
  expect(run('inert')).toContain('inert:true');
  // Back to design: the page is frozen again and the mirrors answer clicks.
  run('calls.length = 0; inert.length = 0; interactionPreview = false; syncInteractionMode()');
  expect(run('calls')).toEqual([{ type: 'glide:set-interaction-mode', enabled: false }]);
  expect(run('inert')).toContain('inert:false');
});

test('any tool but Select puts the stage on the page and keeps the mirrors out of the way', () => {
  const run = mirrorInput();
  run("currentTool = 'rect'; syncMirrorInput()");
  expect(run('calls')).toEqual(['stage to page']);
  expect(run('inert')).toEqual(['inert:true']);
  run("calls.length = 0; inert.length = 0; currentTool = 'select'; syncMirrorInput()");
  expect(run('calls')).toEqual([]);
  expect(run('inert')).toEqual(['inert:false']);
});

// ── The served shell keeps the pieces these tests read ───────────────────────────────────────────
test('the only place that reads the page iframe by id is homePreview, so nothing else can pick a stale one', () => {
  expect(script.match(/document\.getElementById\('app-iframe'\)/g)).toHaveLength(1);
});

// ── E1c: page artboards ──────────────────────────────────────────────────────────────────────────
test('an inactive artboard may report its height and nothing else', () => {
  const run = router();
  run(`send(mirror, { type: 'glide:document-height', height: 900 }); send(mirror, { type: 'glide:dom-tree', tree: [] })`);
  expect(run('log')).toEqual(['size mirror 900']);
});

function routeHost() {
  const context = vm.createContext({ URL });
  vm.runInContext(`
    const window = { location: { href: 'http://127.0.0.1:7777/__glide/' }, prompt: text => answers.shift() };
    const answers = [], toasts = [], posts = [], rendered = [], saves = [];
    const home = { getAttribute: () => assigned };
    let assigned = 'http://localhost:7777/__glide_proxy__/start?x=1', breakpointsOn = true, routeArtboards = [], routeArtboardSeq = 0, knownRoutes = [];
    const MAX_ROUTE_ARTBOARDS = 2;
    const iframeWidth = { current: 1280 };
    let items = [{ name: 'Phone', width: 375 }];
    function homePreview() { return home; }
    function mirrorItems() { return items; }
    function showToast(kind, text) { toasts.push(text); }
    function renderBreakpointMirrors() { rendered.push(routeArtboards.length); }
    function saveArtboardLayout() { saves.push(routeArtboards.map(art => art.path)); }
    ${fn('commitArtboards')}
    ${fn('routeParams')}
    ${fn('fillRoute')}
    ${fn('artboardSpecs')}
    ${fn('routeSrc')}
    ${fn('setArtboardHeight')}
    ${fn('applyArtboard')}
    ${fn('addRouteArtboard')}
    const frameOf = () => ({ style: {}, dataset: {}, getAttribute(name) { return this[name] || null; }, contentWindow: { postMessage: (data) => posts.push(data) } });
  `, context);
  return (code: string) => vm.runInContext(code, context);
}

test('breakpoint previews come first, then the pages the user added, each with a key that survives a render', () => {
  const run = routeHost();
  run(`routeArtboards.push({ id: 4, path: '/about', width: 800, height: 0, scheme: 'dark' })`);
  expect(run('artboardSpecs().map(spec => spec.key)')).toEqual(['bp:Phone:375', 'route:4']);
  run('breakpointsOn = false');
  expect(run('artboardSpecs().map(spec => spec.kind + spec.width)')).toEqual(['route800']);
});

test('a page artboard is on the origin of the page, never one a route can name', () => {
  const run = routeHost();
  expect(run(`routeSrc('/about?x=1')`)).toBe('http://localhost:7777/__glide_proxy__/about?x=1');
  for (const bad of ['//evil.example/x', 'about', 'http://evil.example/', '', null, '/../../__glide/', '/a\\b']) {
    expect(run(`routeSrc(${JSON.stringify(bad)})`), String(bad)).toBeNull();
  }
  // home.src takes precedence over a mutated data-glide-src attribute.
  run(`home.src = 'http://localhost:7777/__glide_proxy__/'; assigned = 'http://127.0.0.1:7777/__glide/'`);
  expect(run(`routeSrc('/about')`)).toBe('http://localhost:7777/__glide_proxy__/about');
  run(`home.src = ''; assigned = ''`);
  expect(run(`routeSrc('/about')`)).toBeNull();
});

test('proxyPath refuses editor-origin and cross-origin hrefs in hosted mode and proxy escapes in standalone mode', () => {
  const hostedScript = getEditorHTML(undefined, undefined, { hosted: true }).match(/<script>\s*([\s\S]*?)<\/script>/)![1];
  const hostedAst = parse(hostedScript);
  let hostedProxyPath = '';
  (function walk(node: any) {
    if (!node || typeof node !== 'object' || hostedProxyPath) return;
    if (node.type === 'FunctionDeclaration' && node.id?.name === 'proxyPath') { hostedProxyPath = hostedScript.slice(node.start, node.end); return; }
    for (const value of Object.values(node)) {
      if (Array.isArray(value)) value.forEach(walk);
      else if (value && typeof value === 'object') walk(value);
    }
  })(hostedAst);
  const hostedCtx = vm.createContext({ URL, window: { location: { href: 'http://127.0.0.1:5173/__glide/', origin: 'http://127.0.0.1:5173' } } });
  vm.runInContext(hostedProxyPath, hostedCtx);
  expect(vm.runInContext(`proxyPath('http://localhost:5173/about', 'http://localhost:5173/')`, hostedCtx)).toBe('http://localhost:5173/about');
  expect(vm.runInContext(`proxyPath('http://127.0.0.1:5173/__glide/', 'http://localhost:5173/')`, hostedCtx)).toBe('http://localhost:5173/');
  expect(vm.runInContext(`proxyPath('https://evil.example/x', 'http://localhost:5173/')`, hostedCtx)).toBe('http://localhost:5173/');

  const standaloneCtx = vm.createContext({ URL, window: { location: { href: 'http://localhost:7777/', origin: 'http://localhost:7777' } } });
  vm.runInContext(fn('proxyPath'), standaloneCtx);
  expect(vm.runInContext(`proxyPath('http://localhost:5173/pricing', '/__glide_proxy__/')`, standaloneCtx)).toBe('/__glide_proxy__/pricing');
  expect(vm.runInContext(`proxyPath('http://localhost:7777/__glide/', '/__glide_proxy__/')`, standaloneCtx)).toBe('/__glide_proxy__/');
});

test('a fit-content artboard follows the page height past a few pixels, within limits, and a fixed one does not', () => {
  const run = routeHost();
  run(`const fit = frameOf(); fit.dataset.fit = '1'; fit.style.height = '800px'; const fixed = frameOf(); fixed.style.height = '500px';`);
  run('setArtboardHeight(fit, 802); setArtboardHeight(fixed, 3000)');
  expect(run('fit.style.height')).toBe('800px');
  expect(run('fixed.style.height')).toBe('500px');
  expect(run('fixed.dataset.documentHeight')).toBe('3000');
  run('setArtboardHeight(fit, 1500)');
  expect(run('fit.style.height')).toBe('1500px');
  run('setArtboardHeight(fit, 999999)');
  expect(run('fit.style.height')).toBe('20000px');
  run('setArtboardHeight(fit, 3); setArtboardHeight(fit, NaN); setArtboardHeight(null, 500)');
  expect(run('fit.style.height')).toBe('200px');
});

test('an artboard is given its colour scheme once, and again only when it changes', () => {
  const run = routeHost();
  run(`const column = { querySelector: selector => selector === 'iframe' ? view : label };
       const label = { textContent: '' }, view = frameOf(); view.contentWindow.postMessage = data => posts.push(data);
       const spec = { kind: 'route', name: '/about', width: 800, height: 0, scheme: 'dark' };
       applyArtboard(column, spec, '700px'); applyArtboard(column, spec, '700px');`);
  expect(run('posts')).toEqual([{ type: 'glide:set-color-scheme', scheme: 'dark' }]);
  expect(run('view.style.width + view.dataset.fit + label.textContent')).toBe('800px1/about · 800');
  run(`spec.scheme = 'auto'; spec.height = 640; applyArtboard(column, spec, '700px')`);
  expect(run('posts.length')).toBe(2);
  expect(run('view.style.height + "|" + view.dataset.fit')).toBe('640px|');
});

test('only a route the server listed becomes a page artboard, and a bad value is refused', () => {
  const run = routeHost();
  run(`knownRoutes = [{ path: '/about' }, { path: '/blog/[slug]' }]`);
  run(`addRouteArtboard('/missing'); addRouteArtboard('/about')`);
  expect(run('routeArtboards.map(art => art.path + art.width)')).toEqual(['/about1280']);
  run(`answers.push('hello'); addRouteArtboard('/blog/[slug]')`);
  expect(run('routeArtboards.map(art => art.path)')).toEqual(['/about', '/blog/hello']);
  // The limit holds, a cancelled prompt adds nothing, and a value with a slash is refused.
  run(`addRouteArtboard('/about')`);
  expect(run('toasts')).toEqual(['At most 2 page artboards.']);
  run(`routeArtboards.length = 0; answers.push(null); addRouteArtboard('/blog/[slug]')`);
  expect(run('routeArtboards.length')).toBe(0);
  run(`answers.push('a/b'); addRouteArtboard('/blog/[slug]')`);
  expect(run('routeArtboards.length')).toBe(0);
  expect(run('toasts.length')).toBe(2);
  run(`assigned = ''; addRouteArtboard('/about')`);
  expect(run('routeArtboards.length')).toBe(0);
  expect(run('toasts.length')).toBe(3);
});

// ── E1d: layout is workspace state ───────────────────────────────────────────────────────────────
test('a page artboard restored before the app loaded gets its address once the page has one, and then keeps it', () => {
  const run = routeHost();
  run(`assigned = '';
       const label = { textContent: '' }, view = frameOf();
       const column = { querySelector: selector => selector === 'iframe' ? view : label };
       const spec = { kind: 'route', name: '/about', path: '/about', width: 800, height: 0, scheme: 'auto' };
       applyArtboard(column, spec, '700px');`);
  expect(run('view.src')).toBeUndefined();
  run(`assigned = 'http://localhost:7777/__glide_proxy__/'; applyArtboard(column, spec, '700px')`);
  expect(run('view.src')).toBe('http://localhost:7777/__glide_proxy__/about');
  run(`assigned = 'http://localhost:9999/__glide_proxy__/'; applyArtboard(column, spec, '700px')`);
  expect(run('view.src')).toBe('http://localhost:7777/__glide_proxy__/about');
});

test('adding a page artboard is one save and one render', () => {
  const run = routeHost();
  run(`knownRoutes = [{ path: '/about' }]; addRouteArtboard('/about')`);
  expect(run('saves')).toEqual([['/about']]);
  expect(run('rendered')).toEqual([1]);
});
