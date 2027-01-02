import vm from 'node:vm';
import { parse } from '@babel/parser';
import { describe, expect, test } from 'vitest';
import { getEditorHTML } from '../../packages/overlay/src/editor-html.js';
import { createOverlaySvg } from '../../packages/overlay/src/overlay-svg.js';
import { createColorPopup } from '../../packages/overlay/src/color-popup.js';
import { createViewportPresets } from '../../packages/overlay/src/viewport-presets.js';

interface FakeEvent {
  currentTarget: FakeElement;
  target: FakeElement;
  key?: string;
  pointerId?: number;
  stopPropagation: () => void;
  preventDefault: () => void;
}

interface FakeElement {
  tagName: string;
  id: string;
  attrs: Record<string, string>;
  children: FakeElement[];
  style: Record<string, string>;
  dataset: Record<string, string>;
  value: string;
  textContent: string;
  innerHTML: string;
  title: string;
  offsetWidth: number;
  offsetHeight: number;
  parentElement: FakeElement | null;
  classList: {
    add: (c: string) => void;
    contains: (c: string) => boolean;
    toggle: (c: string, force?: boolean) => void;
  };
  setAttribute: (name: string, val: string) => void;
  getAttribute: (name: string) => string | null;
  removeAttribute: (name: string) => void;
  appendChild: <T extends FakeElement>(child: T) => T;
  insertBefore: <T extends FakeElement>(child: T, ref: FakeElement | null) => T;
  removeChild: (child: FakeElement) => void;
  remove: () => void;
  contains: (target: FakeElement | null) => boolean;
  closest: (selector: string) => FakeElement | null;
  addEventListener: (type: string, fn: (e: FakeEvent) => void) => void;
  dispatchEvent: (type: string, event?: Partial<FakeEvent>) => void;
  click: () => void;
  focus: () => void;
  select: () => void;
  blur: () => void;
  getComputedTextLength: () => number;
  querySelectorAll: (selector: string) => FakeElement[];
}

function makeElement(tagName: string, id = ''): FakeElement {
  const attrs: Record<string, string> = {};
  const listeners: Record<string, Array<(e: FakeEvent) => void>> = {};
  const classes = new Set<string>();
  const children: FakeElement[] = [];
  const el: FakeElement = {
    tagName,
    id,
    attrs,
    children,
    style: {},
    dataset: {},
    value: '',
    textContent: '',
    get innerHTML() {
      return '';
    },
    set innerHTML(value: string) {
      if (value === '') children.length = 0;
    },
    title: '',
    offsetWidth: 220,
    offsetHeight: 200,
    parentElement: null,
    classList: {
      add: (c: string) => { classes.add(c); },
      contains: (c: string) => classes.has(c),
      toggle: (c: string, force?: boolean) => {
        if (force === false) classes.delete(c);
        else classes.add(c);
      },
    },
    setAttribute(name: string, val: string) {
      attrs[name] = String(val);
      if (name === 'class') {
        String(val).split(/\s+/).filter(Boolean).forEach(c => classes.add(c));
      }
      if (name === 'id') el.id = String(val);
    },
    getAttribute: (name: string) => attrs[name] ?? null,
    removeAttribute(name: string) {
      delete attrs[name];
    },
    appendChild<T extends FakeElement>(child: T): T {
      child.parentElement = el;
      children.push(child);
      return child;
    },
    insertBefore<T extends FakeElement>(child: T, ref: FakeElement | null): T {
      child.parentElement = el;
      const idx = ref ? children.indexOf(ref) : -1;
      if (idx === -1) children.push(child);
      else children.splice(idx, 0, child);
      return child;
    },
    removeChild(child: FakeElement) {
      const idx = children.indexOf(child);
      if (idx !== -1) children.splice(idx, 1);
    },
    remove() {
      if (el.parentElement) el.parentElement.removeChild(el);
    },
    contains: (target: FakeElement | null) => target === el || children.some(c => c.contains(target)),
    closest: (selector: string) => (selector.startsWith('.') && classes.has(selector.slice(1)) ? el : null),
    addEventListener(type: string, fn: (e: FakeEvent) => void) {
      (listeners[type] = listeners[type] || []).push(fn);
    },
    dispatchEvent(type: string, event: Partial<FakeEvent> = {}) {
      (listeners[type] || []).forEach(fn =>
        fn({ currentTarget: el, target: el, stopPropagation() {}, preventDefault() {}, ...event }),
      );
    },
    click() {
      el.dispatchEvent('click');
    },
    focus() {},
    select() {},
    blur() {},
    getComputedTextLength: () => el.textContent.length * 6,
    querySelectorAll(selector: string) {
      const out: FakeElement[] = [];
      const cls = selector.startsWith('.') ? selector.slice(1) : null;
      const walk = (node: FakeElement) => {
        for (const c of node.children) {
          if (cls ? c.classList.contains(cls) : c.tagName === selector) out.push(c);
          walk(c);
        }
      };
      walk(el);
      return out;
    },
  };
  return el;
}

interface FakeDocumentStub {
  getElementById: (id: string) => FakeElement | null;
  createElementNS?: (ns: string, tag: string) => FakeElement;
  createElement?: (tag: string) => FakeElement;
  querySelectorAll?: (selector: string) => FakeElement[];
  querySelector?: (selector: string) => FakeElement | null;
  addEventListener?: (type: string, fn: () => void, capture?: boolean) => void;
}

interface FakeWindowStub {
  innerWidth?: number;
  innerHeight?: number;
  addEventListener?: (type: string, fn: () => void) => void;
}

function withFakeGlobals<T>(setup: () => { doc: FakeDocumentStub; win: FakeWindowStub }, run: () => T): T {
  const globals = globalThis as unknown as { document?: Document; window?: Window };
  const prevDoc = globals.document;
  const prevWin = globals.window;
  const { doc, win } = setup();
  globals.document = doc as unknown as Document;
  globals.window = win as unknown as Window;
  try {
    return run();
  } finally {
    globals.document = prevDoc;
    globals.window = prevWin;
  }
}

describe('overlay controllers', () => {
  test('createOverlaySvg draws selection boxes, distance indicators, snap guides, and clears state', () => {
    const svgEl = makeElement('svg', 'overlay-svg');
    const selectionGroup = makeElement('g', 'selection-group');
    const snapGroup = makeElement('g', 'snap-guides-group');
    svgEl.appendChild(selectionGroup);
    svgEl.appendChild(snapGroup);
    const byId: Record<string, FakeElement> = {
      'overlay-svg': svgEl,
      'selection-group': selectionGroup,
      'snap-guides-group': snapGroup,
    };

    withFakeGlobals(
      () => ({
        doc: {
          getElementById: (id: string) => byId[id] || null,
          createElementNS: (_ns: string, tag: string) => makeElement(tag),
          querySelectorAll: (sel: string) => svgEl.querySelectorAll(sel),
        },
        win: {},
      }),
      () => {
        const ctrl = createOverlaySvg({
          getState: () => ({
            selectedElement: { source: 'src/Hero.tsx:10:4', tagName: 'h1' },
            selectedRects: [{ x: 10, y: 20, width: 100, height: 40 }],
            selectedSources: ['src/Hero.tsx:10:4'],
            hoveredRect: { x: 140, y: 20, width: 60, height: 40 },
            hoveredElement: { source: 'src/Card.tsx:4:2' },
            altPressed: true,
            zoomLevel: 2,
            guidesVisible: true,
            guides: [{ axis: 'x', position: 50 }],
          }),
          parseSource: (s: string) => {
            const [file, line] = s.split(':');
            return { file, line };
          },
          isSourceSelected: (src: string, list: string[]) => list.includes(src),
          drawPenAnchors: () => {},
          primaryPreview: () => null,
          onResizeStart: () => {},
          onGuideDragStart: () => {},
        });

        expect(ctrl.svg).toBe(svgEl as unknown as HTMLElement);
        ctrl.drawOverlay();
        expect(selectionGroup.children.length).toBeGreaterThanOrEqual(10);
        const labelGroup = selectionGroup.children.find(c => c.classList.contains('glide-selection-label'));
        expect(labelGroup?.getAttribute('transform')).toContain('scale(0.5)');
        expect(svgEl.querySelectorAll('.glide-measure-element').length).toBe(2);
        expect(svgEl.querySelectorAll('.glide-guide-line').length).toBe(1);
        expect(svgEl.querySelectorAll('.glide-hover-rect').length).toBe(1);

        ctrl.renderSnapGuides([{ type: 'distance-indicator', x1: 10, y1: 20, x2: 50, y2: 20, text: '40px' }]);
        expect(snapGroup.children.length).toBe(5);

        ctrl.clearOverlay();
        expect(selectionGroup.children).toHaveLength(0);
        expect(snapGroup.children).toHaveLength(0);
        expect(svgEl.querySelectorAll('.glide-hover-rect').length).toBe(0);
        expect(svgEl.querySelectorAll('.glide-measure-element').length).toBe(0);
      },
    );
  });

  test('served marquee handlers attach and resize marquee-select-rect using overlaySvg.svg', () => {
    const script = getEditorHTML().match(/<script>\s*([\s\S]*?)<\/script>/)![1];
    const ast = parse(script);
    const findBranch = (messageType: string) => {
      const escaped = messageType.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      const start = script.search(new RegExp(`if \\(data\\.type === ['"]${escaped}['"]\\)`));
      let found: { start: number; end: number } | undefined;
      const walk = (node: unknown) => {
        if (!node || typeof node !== 'object' || found) return;
        const record = node as Record<string, unknown>;
        if (record.type === 'IfStatement' && record.start === start && typeof record.end === 'number') {
          found = { start: record.start, end: record.end };
          return;
        }
        for (const value of Object.values(record)) {
          if (Array.isArray(value)) value.forEach(walk);
          else if (value && typeof value === 'object') walk(value);
        }
      };
      walk(ast);
      if (!found) throw new Error(`Missing branch: ${messageType}`);
      return script.slice(found.start, found.end);
    };

    const svgEl = makeElement('svg', 'overlay-svg');
    const findById = (node: FakeElement, id: string): FakeElement | null => {
      if (node.id === id) return node;
      for (const child of node.children) {
        const hit = findById(child, id);
        if (hit) return hit;
      }
      return null;
    };
    const doc = {
      getElementById: (id: string) => findById(svgEl, id),
      createElementNS: (_ns: string, tag: string) => makeElement(tag),
      querySelectorAll: (sel: string) => svgEl.querySelectorAll(sel),
    };
    const context = vm.createContext({ document: doc, createOverlaySvg });
    vm.runInContext(`
      const overlaySvg = (${createOverlaySvg.toString()})({
        getState: () => ({ selectedElement: null, selectedRects: [], selectedSources: [], hoveredRect: null, hoveredElement: null, altPressed: false, zoomLevel: 1, guidesVisible: true, guides: [] }),
        parseSource: () => null,
        isSourceSelected: () => false,
        drawPenAnchors: () => {},
        primaryPreview: () => null,
        onResizeStart: () => {},
        onGuideDragStart: () => {},
      });
      const svg = overlaySvg.svg;
      function handleMarquee(data) {
        ${findBranch('glide:marquee-start')}
        ${findBranch('glide:marquee-move')}
      }
      handleMarquee({ type: 'glide:marquee-start', x: 10, y: 20 });
      handleMarquee({ type: 'glide:marquee-move', startX: 10, startY: 20, x: 90, y: 65 });
    `, context);

    expect(svgEl.children).toHaveLength(1);
    const marquee = svgEl.children[0];
    expect(marquee.id).toBe('marquee-select-rect');
    expect(marquee.getAttribute('x')).toBe('10');
    expect(marquee.getAttribute('y')).toBe('20');
    expect(marquee.getAttribute('width')).toBe('80');
    expect(marquee.getAttribute('height')).toBe('45');
  });

  test('createColorPopup normalizes hex colors, selects theme tokens, retains token on Apply, and closes', () => {
    const ids = ['glide-color-popup', 'color-popup-hex', 'color-popup-preview', 'color-popup-presets', 'color-popup-apply', 'color-popup-drop', 'color-swatch-bg', 'prop-bg-hex'];
    const map: Record<string, FakeElement> = Object.fromEntries(ids.map(id => [id, makeElement('div', id)]));
    map['glide-color-popup'].style.display = 'none';
    map['color-swatch-bg'].style.background = 'rgb(255, 0, 128)';

    const sent: Array<{ src: string; props: Record<string, string>; picked?: Record<string, string> }> = [];
    withFakeGlobals(
      () => ({
        doc: {
          getElementById: (id: string) => map[id] || null,
          createElement: (tag: string) => makeElement(tag),
          addEventListener: () => {},
        },
        win: { innerWidth: 1200, innerHeight: 800 },
      }),
      () => {
        const ctrl = createColorPopup({
          getSelectedElement: () => ({ source: 'App.tsx:2:1' }),
          setSelectedElement: () => {},
          sendStylePropsChange: (src, props, picked) => sent.push({ src, props, picked }),
        });

        expect(ctrl.cssColorToHex('#abc')).toBe('#aabbcc');
        expect(ctrl.cssColorToHex('rgb(15, 255, 0)')).toBe('#0fff00');
        expect(ctrl.cssColorToHex('transparent')).toBe('#000000');

        ctrl.openColorPopup(
          { getBoundingClientRect: () => ({ left: 100, top: 40, bottom: 60, width: 20, height: 20 }) } as unknown as HTMLElement,
          { swatchId: 'color-swatch-bg', styleProp: 'backgroundColor', hexInputId: 'prop-bg-hex' },
        );
        expect(map['glide-color-popup'].style.display).toBe('block');
        expect(map['color-popup-hex'].value).toBe('#ff0080');

        ctrl.selectThemeToken('brand-primary', '#38bdf8');
        expect(sent[0]).toEqual({
          src: 'App.tsx:2:1',
          props: { backgroundColor: '#38bdf8' },
          picked: { backgroundColor: 'brand-primary' },
        });
        expect(map['prop-bg-hex'].value).toBe('#38bdf8');

        ctrl.applyAndClosePopup();
        expect(sent[1]).toEqual({
          src: 'App.tsx:2:1',
          props: { backgroundColor: '#38bdf8' },
          picked: { backgroundColor: 'brand-primary' },
        });
        expect(map['glide-color-popup'].style.display).toBe('none');
      },
    );
  });

  test('createViewportPresets matches, selects, clears disambiguation, and syncs trigger labels', () => {
    const ids = ['viewport-width-input', 'viewport-height-input', 'viewport-preset-search', 'btn-viewport-swap', 'viewport-dropdown-trigger', 'viewport-dropdown-menu', 'viewport-trigger-text', 'viewport-preset-list', 'viewport-dropdown-container'];
    const map: Record<string, FakeElement> = Object.fromEntries(ids.map(id => [id, makeElement('div', id)]));
    let width = 1280;
    let height = 720;
    let fits = 0;

    withFakeGlobals(
      () => ({
        doc: {
          getElementById: (id: string) => map[id] || null,
          createElement: (tag: string) => makeElement(tag),
          querySelector: () => null,
        },
        win: { innerWidth: 1400, addEventListener: () => {} },
      }),
      () => {
        const ctrl = createViewportPresets({
          defaultWidth: 1280,
          defaultHeight: 720,
          getHomePreview: () => ({ style: { height: height + 'px' } }) as unknown as HTMLElement,
          getIframeWidth: () => width,
          setIframeWidth: (w: number) => { width = w; },
          setIframeHeight: (h: number) => { height = h; },
          fitToScreen: () => { fits++; },
          closeStudioPopovers: () => {},
        });

        ctrl.selectPreset({ id: 'iphone-14-15-pro', name: 'iPhone 14 & 15 Pro', width: 393, height: 852 });
        expect(width).toBe(393);
        expect(height).toBe(852);
        expect(fits).toBe(1);
        expect(map['viewport-trigger-text'].textContent).toBe('iPhone 14 & 15 Pro');
        expect(ctrl.findMatchingPreset(393, 852)?.id).toBe('iphone-14-15-pro');

        ctrl.clearActivePreset();
        expect(ctrl.findMatchingPreset(393, 852)?.id).toBe('iphone-16');
        expect(ctrl.findMatchingPreset(402, 874)?.id).toBe('iphone-17');
        expect(ctrl.findMatchingPreset(440, 956)?.id).toBe('iphone-17-pro-max');
        expect(ctrl.findMatchingPreset(420, 912)?.id).toBe('iphone-air');
        expect(ctrl.findMatchingPreset(820, 1180)?.id).toBe('ipad-a16');
        expect(ctrl.findMatchingPreset(834, 1210)?.id).toBe('ipad-pro-11-m4');
        expect(ctrl.findMatchingPreset(1032, 1376)?.id).toBe('ipad-pro-13-m4');

        ctrl.syncViewportTriggerLabel(1111, 777);
        expect(map['viewport-trigger-text'].textContent).toBe('1111 \u00d7 777');

        // When no preset is active on a shared size (402x874), only the first matching row is selected.
        width = 402;
        height = 874;
        ctrl.clearActivePreset();
        ctrl.buildViewportDropdown();
        const selectedIds = map['viewport-preset-list'].children
          .filter(el => el.getAttribute('role') === 'option' && el.getAttribute('aria-selected') === 'true')
          .map(el => el.getAttribute('data-preset-id'));
        expect(selectedIds).toEqual(['iphone-17']);
      },
    );
  });
});
