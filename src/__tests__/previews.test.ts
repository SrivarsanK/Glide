import vm from 'node:vm';
import { parse } from '@babel/parser';
import { describe, expect, test } from 'vitest';
import { glideBridge } from '../../packages/core/src/bridge-script.js';
import { getEditorHTML } from '../../packages/overlay/src/editor-html.js';
import { previewWidths } from '../../packages/overlay/src/previews.js';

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
