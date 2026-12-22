import vm from 'node:vm';
import { describe, expect, it } from 'vitest';
import { buildBridgeScript, createFrameQueries } from '@srivarsank/core';
import { createLayerSeparation } from '../../packages/overlay/src/layer-separation.js';
import { renderLayers } from './editor-script.js';

function memoryStorage() {
  const data = new Map<string, string>();
  return {
    data,
    getItem(key: string) { return data.has(key) ? data.get(key)! : null; },
    setItem(key: string, value: string) { data.set(key, value); },
  };
}

describe('E3 workspace layer separation state', () => {
  it('persists lock and hide flags per artboard in localStorage, normalizes hashes, and prunes removed artboards', () => {
    const store = memoryStorage();
    const layers = createLayerSeparation(store, 'glide_test_layers');

    expect(layers.toggleLock('home', 'src/App.tsx:10:5:abcd1234')).toBe(true);
    expect(layers.toggleHide('route:1', 'src/About.tsx:4:3:99ff0011')).toBe(true);
    expect(layers.isLocked('home', 'src/App.tsx:10:5')).toBe(true);
    expect(layers.isLocked('home', 'src/App.tsx:10:5:deadbeef')).toBe(true);
    expect(layers.isLocked('route:1', 'src/App.tsx:10:5')).toBe(false);
    expect(layers.isHidden('route:1', 'src/About.tsx:4:3')).toBe(true);

    // Reloading from localStorage restores exact per-artboard workspace flags.
    const reloaded = createLayerSeparation(store, 'glide_test_layers');
    expect(reloaded.flagsFor('home')).toEqual({ locked: ['src/App.tsx:10:5'], hidden: [] });
    expect(reloaded.flagsFor('route:1')).toEqual({ locked: [], hidden: ['src/About.tsx:4:3'] });

    // Toggling off cleans up empty entries, and pruning drops removed artboards.
    expect(reloaded.toggleLock('home', 'src/App.tsx:10:5')).toBe(false);
    expect(reloaded.flagsFor('home')).toEqual({ locked: [], hidden: [] });
    reloaded.pruneArtboards(['home']);
    expect(reloaded.flagsFor('route:1')).toEqual({ locked: [], hidden: [] });
  });

  it('cycles stacked elements behind the current selection and wraps around', () => {
    const { nextStackedTarget } = createLayerSeparation(null);
    const stack = ['overlay', 'behind', 'container'];
    expect(nextStackedTarget(stack, null)).toBe('overlay');
    expect(nextStackedTarget(stack, 'other')).toBe('overlay');
    expect(nextStackedTarget(stack, 'overlay')).toBe('behind');
    expect(nextStackedTarget(stack, 'behind')).toBe('container');
    expect(nextStackedTarget(stack, 'container')).toBe('overlay');
    expect(nextStackedTarget([], 'overlay')).toBeNull();
  });

  it('ignores corrupted or prototype-polluting storage payloads', () => {
    const store = memoryStorage();
    store.setItem('glide_bad', '{"__proto__":{"locked":["a:1:1"]},"home":{"locked":["src/A.tsx:2:1"]}}');
    const layers = createLayerSeparation(store, 'glide_bad');
    expect(({} as any).locked).toBeUndefined();
    expect(layers.isLocked('home', 'src/A.tsx:2:1')).toBe(true);
  });
});

describe('E3 dom-tree frame query', () => {
  it('serializes the artboard DOM tree skipping scripts, styles, and Glide-injected nodes', () => {
    const makeEl = (tag: string, attrs: Record<string, string>, children: any[] = [], text = '') => ({
      nodeType: 1,
      tagName: tag.toUpperCase(),
      id: attrs.id || '',
      className: attrs.class || '',
      childNodes: text ? [{ nodeType: 3, textContent: text }] : [],
      children,
      hasAttribute: (k: string) => Object.prototype.hasOwnProperty.call(attrs, k),
      getAttribute: (k: string) => attrs[k] ?? null,
    });
    const btn = makeEl('button', { 'data-gl-source': 'src/About.tsx:5:5', class: 'cta' }, [], 'Learn more');
    const sec = makeEl('section', { 'data-gl-source': 'src/About.tsx:4:3' }, [btn]);
    const scriptTag = makeEl('script', { 'data-glide-bridge': 'true' });
    const styleTag = makeEl('style', { id: '__glide_styles__' });
    const win = { document: { body: { children: [sec, scriptTag, styleTag] }, documentElement: {} } };
    const run = createFrameQueries(win, { source: 'data-gl-source', selected: 'data-glide-selected', hover: 'data-glide-hover' });
    expect(run('dom-tree', {})).toEqual([
      {
        id: 'src/About.tsx:4:3',
        name: 'section',
        className: '',
        text: undefined,
        alt: undefined,
        src: undefined,
        children: [
          {
            id: 'src/About.tsx:5:5',
            name: 'button',
            className: 'cta',
            text: 'Learn more',
            alt: undefined,
            src: undefined,
            children: [],
          },
        ],
      },
    ]);
  });
});

describe('E3 bridge workspace lock, canvas-only hide, and Ctrl/Cmd+click select-behind', () => {
  function runStackedBridge() {
    const messages: any[] = [];
    const listeners: Record<string, Function[]> = {};
    const on = (type: string, fn: Function) => { (listeners[type] ||= []).push(fn); };
    let injectedStyle = '';

    const makeEl = (tag: string, source: string, parent: any = null) => {
      const attrs = new Map<string, string>([['data-gl-source', source]]);
      const el: any = {
        nodeType: 1,
        tagName: tag.toUpperCase(),
        className: '',
        style: {},
        isConnected: true,
        childNodes: [{ nodeType: 3, textContent: tag }],
        children: [],
        parentNode: parent,
        parentElement: parent,
        getAttribute: (name: string) => attrs.get(name) ?? null,
        hasAttribute: (name: string) => attrs.has(name),
        setAttribute: (name: string, val: string) => attrs.set(name, String(val)),
        removeAttribute: (name: string) => attrs.delete(name),
        closest(selector: string) {
          if (selector === '[data-gl-source]') return el;
          return null;
        },
        querySelectorAll: () => [],
        getBoundingClientRect: () => ({ left: 10, top: 10, right: 210, bottom: 110, width: 200, height: 100 }),
      };
      return el;
    };

    const container = makeEl('main', 'src/App.tsx:2:3', null);
    const behind = makeEl('button', 'src/App.tsx:3:5', container);
    const overlay = makeEl('div', 'src/App.tsx:4:5', container);
    container.children = [behind, overlay];
    const stamped = [container, behind, overlay];

    const parentWin = { postMessage: (msg: any) => messages.push(msg) };
    const win: any = {
      __glide_initialized__: false,
      location: { origin: 'http://localhost:5173', href: 'http://localhost:5173/' },
      get top() { return parentWin; },
      parent: parentWin,
      addEventListener: on,
      removeEventListener: () => {},
      getComputedStyle: () => ({ position: 'absolute', left: '10px', top: '10px', marginLeft: '0px', marginTop: '0px' }),
      getSelection: () => null,
    };
    const doc: any = {
      referrer: 'http://127.0.0.1:5173/__glide/',
      readyState: 'complete',
      head: { appendChild: (node: any) => { if (node.id === '__glide_styles__') injectedStyle = node.textContent; } },
      createElement: () => ({ id: '', textContent: '', appendChild: () => {} }),
      addEventListener: on,
      removeEventListener: () => {},
      documentElement: { setAttribute: () => {}, removeAttribute: () => {}, hasAttribute: () => true },
      body: { children: [container], firstElementChild: container },
      querySelector: (selector: string) => {
        if (selector === '[data-gl-source]') return stamped[0];
        return null;
      },
      querySelectorAll: (selector: string) => {
        if (selector === '[data-gl-source]') return stamped;
        if (selector === '[data-glide-locked="1"]') return stamped.filter(e => e.getAttribute('data-glide-locked') === '1');
        if (selector === '[data-glide-hidden="1"]') return stamped.filter(e => e.getAttribute('data-glide-hidden') === '1');
        if (selector === '[data-glide-selected]') return stamped.filter(e => e.hasAttribute('data-glide-selected'));
        return [];
      },
      elementsFromPoint: () => [overlay, behind, container],
      elementFromPoint: () => overlay,
      createRange: () => ({ selectNodeContents() {} }),
    };

    const code = buildBridgeScript('data-gl-source', 'data-glide-hover', 'data-glide-selected', 5);
    const ctx = vm.createContext({
      URL,
      window: win, document: doc,
      setTimeout: () => 1, clearTimeout: () => {},
      setInterval: () => 1, clearInterval: () => {},
      requestAnimationFrame: () => 1, cancelAnimationFrame: () => {},
      Math, String, Object, Array, Set, Map, console,
    });
    Object.assign(win, { window: win, document: doc });
    vm.runInContext(code, ctx);

    const pointerdown = (target: any, mods: { ctrlKey?: boolean; metaKey?: boolean; shiftKey?: boolean } = {}) => {
      messages.length = 0;
      (listeners.pointerdown || []).forEach(fn => fn({
        target,
        button: 0,
        clientX: 40,
        clientY: 40,
        pointerId: 1,
        ctrlKey: !!mods.ctrlKey,
        metaKey: !!mods.metaKey,
        shiftKey: !!mods.shiftKey,
        preventDefault() {},
        stopPropagation() {},
      }));
      return messages.find(m => m.type === 'glide:element-selected')?.source ?? null;
    };

    const postFlags = (locked: string[], hidden: string[]) => {
      messages.length = 0;
      (listeners.message || []).forEach(fn => fn({
        source: parentWin,
        origin: 'http://127.0.0.1:5173',
        data: { type: 'glide:set-layer-flags', locked, hidden },
      }));
    };

    return { overlay, behind, container, pointerdown, postFlags, messages, getStyle: () => injectedStyle };
  }

  it('cycles through stacked elements on Ctrl/Cmd+click without touching source', () => {
    const { overlay, pointerdown } = runStackedBridge();
    expect(pointerdown(overlay)).toBe('src/App.tsx:4:5');
    expect(pointerdown(overlay, { ctrlKey: true })).toBe('src/App.tsx:3:5');
    expect(pointerdown(overlay, { metaKey: true })).toBe('src/App.tsx:2:3');
    expect(pointerdown(overlay, { ctrlKey: true })).toBe('src/App.tsx:4:5');
  });

  it('lets clicks pass through workspace-locked and workspace-hidden layers and scopes CSS to design mode only', () => {
    const { overlay, pointerdown, postFlags, messages, getStyle } = runStackedBridge();
    expect(getStyle()).toContain('html[data-glide-design-mode] [data-glide-locked="1"]');
    expect(getStyle()).toContain('html[data-glide-design-mode] [data-glide-hidden="1"]');

    // Select overlay, then lock it -> selection clears and next click passes through to behind button.
    expect(pointerdown(overlay)).toBe('src/App.tsx:4:5');
    postFlags(['src/App.tsx:4:5:deadbeef'], []);
    expect(overlay.getAttribute('data-glide-locked')).toBe('1');
    expect(messages.some(m => m.type === 'glide:clear-selection')).toBe(true);
    expect(pointerdown(overlay)).toBe('src/App.tsx:3:5');

    // Unlock and workspace-hide overlay -> inline style stays untouched, click still passes through.
    postFlags([], ['src/App.tsx:4:5']);
    expect(overlay.getAttribute('data-glide-locked')).toBeNull();
    expect(overlay.getAttribute('data-glide-hidden')).toBe('1');
    expect(overlay.style).toEqual({});
    expect(pointerdown(overlay)).toBe('src/App.tsx:3:5');

    // Unhide restores clickability on overlay.
    postFlags([], []);
    expect(overlay.getAttribute('data-glide-hidden')).toBeNull();
    expect(pointerdown(overlay)).toBe('src/App.tsx:4:5');
  });
});

describe('E3 editor Layers panel wiring', () => {
  it('eye and lock flag a layer on the canvas only and never write to source', () => {
    const source = 'src/App.tsx:4:7';
    const layers = renderLayers([{ id: source, name: 'div', children: [] }]);
    expect(layers.elements.find(element => element.className.startsWith('layer-artboard-row'))?.dataset.artboardKey).toBe('home');

    layers.row(source).querySelector('.eye-btn').dispatch('click');
    layers.row(source).querySelector('.lock-btn').dispatch('click');

    expect(layers.separation.flagsFor('home')).toEqual({ locked: [source], hidden: [source] });
    expect(layers.posted).toContainEqual({ type: 'glide:set-layer-flags', locked: [source], hidden: [source] });
    const shown = layers.row(source);
    expect(['locked-node', 'hidden-node'].filter(name => shown.classList.contains(name))).toEqual(['locked-node', 'hidden-node']);
    expect(layers.writes).toEqual([]);
  });
});
