import vm from 'node:vm';
import { expect, test } from 'vitest';
import { constant, declarations } from './editor-script.js';

// Who may speak to the editor, and when a click may move the editing stage. The artboards themselves are in editor-artboards.test.ts.
const ORIGIN = 'http://localhost:7777';

// ── Routing: who may speak, and what happens when a click lands on another artboard ──────────────
// Only the gate at the head of onPageMessage is run: everything before the first message-specific branch.
const handler = declarations('onPageMessage');
const gateEnd = handler.search(/if \(data\.type === ['"]glide:ready['"]\) \{/);
if (gateEnd < 0) throw new Error('onPageMessage no longer has the ready branch these tests cut at');
const gate = [declarations('trustedWindowMessage', 'trustedArtboard', 'artboardMessageAction'), handler.slice(0, gateEnd) + "log.push('heard ' + data.type); }"].join('\n');

function router() {
  const context = vm.createContext({ URL });
  vm.runInContext(`
    const window = { location: { href: 'http://127.0.0.1:7777/__glide/' } };
    const home = { name: 'home', src: '${ORIGIN}/', contentWindow: { name: 'home' } };
    const mirror = { name: 'mirror', src: '${ORIGIN}/', contentWindow: { name: 'mirror' } };
    let frames = [home, mirror], active = home;
    let locked = false, held = false;
    const log = [], frameQueryWaiters = new Map(), staging = { replay() {} }, layers = { request() {}, requestMissing() {} };
    function stageLocked() { return locked; }
    function primaryPreview() { return active; }
    const artboards = {
      frames: () => frames,
      sync(frame) { log.push('sync ' + frame.name); },
      activate(frame) { log.push('activate ' + frame.name); active = frame; },
      fitHeight(frame, height) { log.push('size ' + frame.name + ' ' + height); },
    };
    function holdPageMessage() { return held; }
    ${gate}
    const send = (frame, data, origin = '${ORIGIN}') => onPageMessage({ source: frame.contentWindow, origin, data });
  `, context);
  return (code: string) => vm.runInContext(code, context);
}

test('Live Preview follows the editing stage even when the Layers panel cannot draw', () => {
  const context = vm.createContext({});
  vm.runInContext(`
    const calls = [], document = { getElementById: () => null }, __glideBoot = {};
    const createArtboards = options => options, drawRulers = () => {}, showToast = () => {}, commitFocusedField = () => {};
    const layers = { activated() { throw new Error('cannot draw'); } }, livePreview = { sync() { calls.push('follow'); } };
    ${constant('artboards')}
  `, context);
  expect(() => vm.runInContext('artboards.activated({})', context)).toThrow('cannot draw');
  expect(vm.runInContext('calls', context)).toEqual(['follow']);
});

test('an artboard that was removed after it was asked cannot answer any more', () => {
  const run = router();
  run("const answers = []; for (const id of [1, 2]) frameQueryWaiters.set(id, { frame: mirror, resolve: result => answers.push(result) })");
  run("send(mirror, { type: 'glide:query-result', id: 1, result: 'in time' })");
  run("frames = [home]; send(mirror, { type: 'glide:query-result', id: 2, result: 'too late' })");
  expect(run('answers.join()')).toBe('in time');
});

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

test('an inactive artboard may report its height and nothing else', () => {
  const run = router();
  run(`send(mirror, { type: 'glide:document-height', height: 900 }); send(mirror, { type: 'glide:dom-tree', tree: [] })`);
  expect(run('log')).toEqual(['size mirror 900']);
});

// ── The stage stays put during a gesture, another tool or a pan ──────────────────────────────────
test('the stage is locked for a drag, a resize, any tool but Select, and a pan', () => {
  const context = vm.createContext({});
  vm.runInContext(`
    let isDragging = false, isResizing = false, currentTool = 'select', spaceHeld = false;
    ${declarations('stageLocked')}
  `, context);
  const run = (code: string) => vm.runInContext(code, context);
  expect(run('stageLocked()')).toBe(false);
  for (const lock of ['isDragging = true', 'isResizing = true', "currentTool = 'rect'", "currentTool = 'hand'", 'spaceHeld = true']) {
    run(lock);
    expect(run('stageLocked()'), lock).toBe(true);
    run(`isDragging = isResizing = spaceHeld = false; currentTool = 'select'`);
  }
});
