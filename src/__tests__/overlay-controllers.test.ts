import { describe, expect, test } from 'vitest';
import { createOverlaySvg } from '../../packages/overlay/src/overlay-svg.js';
import { createColorPopup } from '../../packages/overlay/src/color-popup.js';
import { createViewportPresets } from '../../packages/overlay/src/viewport-presets.js';

function makeElement(tagName: string, id = '') {
  const attrs: Record<string, string> = {};
  const listeners: Record<string, Array<(e: any) => void>> = {};
  const classes = new Set<string>();
  const children: any[] = [];
  const el: any = {
    tagName,
    id,
    attrs,
    children,
    style: {} as Record<string, any>,
    dataset: {} as Record<string, string>,
    value: '',
    textContent: '',
    innerHTML: '',
    title: '',
    offsetWidth: 220,
    offsetHeight: 200,
    parentElement: null,
    classList: {
      add: (c: string) => classes.add(c),
      contains: (c: string) => classes.has(c),
      toggle: (c: string, force?: boolean) => (force === false ? classes.delete(c) : classes.add(c)),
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
    appendChild(child: any) {
      child.parentElement = el;
      children.push(child);
      return child;
    },
    insertBefore(child: any, ref: any) {
      child.parentElement = el;
      const idx = children.indexOf(ref);
      if (idx === -1) children.push(child);
      else children.splice(idx, 0, child);
      return child;
    },
    removeChild(child: any) {
      const idx = children.indexOf(child);
      if (idx !== -1) children.splice(idx, 1);
    },
    remove() {
      if (el.parentElement) el.parentElement.removeChild(el);
    },
    contains: (target: any) => target === el || children.some(c => c.contains?.(target)),
    closest: (selector: string) => (selector.startsWith('.') && classes.has(selector.slice(1)) ? el : null),
    addEventListener(type: string, fn: (e: any) => void) {
      (listeners[type] = listeners[type] || []).push(fn);
    },
    dispatchEvent(type: string, event: any = {}) {
      (listeners[type] || []).forEach(fn => fn({ currentTarget: el, target: el, stopPropagation() {}, preventDefault() {}, ...event }));
    },
    click() {
      el.dispatchEvent('click');
    },
    focus() {},
    select() {},
    blur() {},
    getComputedTextLength: () => el.textContent.length * 6,
    querySelectorAll(selector: string) {
      const out: any[] = [];
      const cls = selector.startsWith('.') ? selector.slice(1) : null;
      const walk = (node: any) => {
        for (const c of node.children || []) {
          if (cls ? c.classList?.contains(cls) : c.tagName === selector) out.push(c);
          walk(c);
        }
      };
      walk(el);
      return out;
    },
  };
  return el;
}

function withFakeGlobals<T>(setup: () => { doc: any; win: any }, run: () => T): T {
  const prevDoc = (globalThis as any).document;
  const prevWin = (globalThis as any).window;
  const { doc, win } = setup();
  (globalThis as any).document = doc;
  (globalThis as any).window = win;
  try {
    return run();
  } finally {
    (globalThis as any).document = prevDoc;
    (globalThis as any).window = prevWin;
  }
}

describe('overlay controllers', () => {
  test('createOverlaySvg draws selection boxes, distance indicators, snap guides, and clears state', () => {
    const svgEl = makeElement('svg', 'overlay-svg');
    const selectionGroup = makeElement('g', 'selection-group');
    const snapGroup = makeElement('g', 'snap-guides-group');
    svgEl.appendChild(selectionGroup);
    svgEl.appendChild(snapGroup);
    const byId: Record<string, any> = {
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

        ctrl.drawOverlay();
        expect(selectionGroup.children.length).toBeGreaterThanOrEqual(10);
        const labelGroup = selectionGroup.children.find((c: any) => c.classList.contains('glide-selection-label'));
        expect(labelGroup.getAttribute('transform')).toContain('scale(0.5)');
        expect(svgEl.querySelectorAll('.glide-measure-element').length).toBe(2);
        expect(svgEl.querySelectorAll('.glide-guide-line').length).toBe(1);
        expect(svgEl.querySelectorAll('.glide-hover-rect').length).toBe(1);

        ctrl.renderSnapGuides([{ type: 'distance-indicator', x1: 10, y1: 20, x2: 50, y2: 20, text: '40px' }]);
        expect(snapGroup.children.length).toBe(5);

        ctrl.clearOverlay();
        expect(selectionGroup.innerHTML).toBe('');
        expect(snapGroup.innerHTML).toBe('');
        expect(svgEl.querySelectorAll('.glide-hover-rect').length).toBe(0);
        expect(svgEl.querySelectorAll('.glide-measure-element').length).toBe(0);
      },
    );
  });

  test('createColorPopup normalizes hex colors, selects theme tokens, and closes cleanly', () => {
    const ids = ['glide-color-popup', 'color-popup-hex', 'color-popup-preview', 'color-popup-presets', 'color-popup-apply', 'color-popup-drop', 'color-swatch-bg', 'prop-bg-hex'];
    const map: Record<string, any> = Object.fromEntries(ids.map(id => [id, makeElement('div', id)]));
    map['glide-color-popup'].style.display = 'none';
    map['color-swatch-bg'].style.background = 'rgb(255, 0, 128)';

    const sent: any[] = [];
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
          getHomePreview: () => null,
          getSelectedElement: () => ({ source: 'App.tsx:2:1' }),
          setSelectedElement: () => {},
          getGradType: () => 'linear',
          sendStylePropsChange: (src: string, props: any, picked: any) => sent.push({ src, props, picked }),
        });

        expect(ctrl.cssColorToHex('#abc')).toBe('#aabbcc');
        expect(ctrl.cssColorToHex('rgb(15, 255, 0)')).toBe('#0fff00');
        expect(ctrl.cssColorToHex('transparent')).toBe('#000000');

        ctrl.openColorPopup({ getBoundingClientRect: () => ({ left: 100, top: 40, bottom: 60, width: 20, height: 20 }) }, {
          swatchId: 'color-swatch-bg',
          styleProp: 'backgroundColor',
          hexInputId: 'prop-bg-hex',
        });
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
        expect(map['glide-color-popup'].style.display).toBe('none');
      },
    );
  });

  test('createViewportPresets matches, selects, clears, and syncs trigger labels', () => {
    const ids = ['viewport-width-input', 'viewport-height-input', 'viewport-preset-search', 'btn-viewport-swap', 'viewport-dropdown-trigger', 'viewport-dropdown-menu', 'viewport-trigger-text', 'viewport-preset-list', 'viewport-dropdown-container'];
    const map: Record<string, any> = Object.fromEntries(ids.map(id => [id, makeElement('div', id)]));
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
          getHomePreview: () => ({ style: { height: height + 'px' } }),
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
        ctrl.syncViewportTriggerLabel(1111, 777);
        expect(map['viewport-trigger-text'].textContent).toBe('1111 \u00d7 777');
      },
    );
  });
});
