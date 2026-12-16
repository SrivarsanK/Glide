import vm from 'node:vm';
import { parse } from '@babel/parser';
import { describe, expect, test, vi, beforeEach } from 'vitest';
import { getEditorHTML } from '../../packages/overlay/src/editor-html.js';
import { createPixelIcons } from '../../packages/overlay/src/pixel-icons.js';
import { parsePixels, formatComputedLineHeight, formatCssLength } from '../../packages/overlay/src/css-length.js';
import { createWorkspaceCanvas } from '../../packages/overlay/src/workspace-canvas.js';
import postcss from 'postcss';

describe('Editor page', () => {
  let mockWindow: any;
  let mockContainer: any;
  let eventListeners: Record<string, any[]> = {};

  beforeEach(() => {
    eventListeners = {};
    mockContainer = {
      appendChild: vi.fn(),
      removeChild: vi.fn(),
    };

    const mockDocument = {
      createElementNS: vi.fn((ns, tagName) => {
        const el: any = {
          setAttribute: vi.fn(),
          style: {},
          appendChild: vi.fn(),
          addEventListener: vi.fn((event, handler) => {
            if (!el.listeners) el.listeners = {};
            el.listeners[event] = handler;
          }),
        };
        return el;
      }),
      createElement: vi.fn(() => ({})),
    };

    mockWindow = {
      document: mockDocument,
      addEventListener: vi.fn((event, handler) => {
        if (!eventListeners[event]) eventListeners[event] = [];
        eventListeners[event].push(handler);
      }),
      removeEventListener: vi.fn((event, handler) => {
        if (eventListeners[event]) {
          eventListeners[event] = eventListeners[event].filter((h) => h !== handler);
        }
      }),
    };
  });




  test('should render writeback mode toggle pill with instant and staged options in getEditorHTML', () => {
    const html = getEditorHTML();
    expect(html).toContain('id="writeback-mode-pill"');
    expect(html).toContain('id="mode-btn-live"');
    expect(html).toContain('id="mode-btn-staged"');
    expect(html).toContain('⚡ Instant');
    expect(html).toContain('📦 Staged');
  });

  test('should include bidirectional scene_update handling in getEditorHTML', () => {
    const html = getEditorHTML();
    expect(html).toContain("message.type === 'scene_update'");
    expect(html).toContain("glide:request-scene-nodes");
  });

  test('should preserve source ownership during ordinary canvas drags', () => {
    const html = getEditorHTML();
    expect(html).toContain('sendPositionChange(data.source');
    expect(html.includes('let didReparent')).toBe(false);
  });

  test('should include component definition jump button and resolution handling in getEditorHTML', () => {
    const html = getEditorHTML();
    expect(html).toContain('id="btn-jump-definition"');
    expect(html).toContain("type: 'resolve_component'");
    expect(html).toContain("message.type === 'resolved_component'");
    expect(html).toContain('jump-btn');
  });
});

test('the editor stylesheet has no rule left open around later rules', () => {
  // An unclosed rule makes browsers nest every later rule inside it, so none of them apply.
  const css = getEditorHTML().match(/<style>([\s\S]*?)<\/style>/)![1];
  const nested: string[] = [];
  postcss.parse(css).walkRules(rule => {
    if (rule.parent?.type === 'rule') nested.push(`${(rule.parent as any).selector} > ${rule.selector}`);
  });
  expect(nested).toEqual([]);
});

test('header action buttons (Live Preview, Breakpoints, Move to canvas) share editor chrome styling', () => {
  const css = getEditorHTML().match(/<style>([\s\S]*?)<\/style>/)![1];
  expect(css).toContain('#btn-live-preview, #btn-breakpoints, #btn-move-to-canvas');
});

test('Frame tool guards toolbar clicks, falls back to first-container, auto-selects inserts, and wires Frame X/Y inputs', () => {
  const html = getEditorHTML();
  expect(html).toContain("e.target.closest('#figma-toolbar, #staging-bar");
  expect(html).toContain("resolveParentAtPoint(Math.round(x + width / 2), Math.round(y + height / 2))");
  expect(html).toContain("insertTransaction = !detached ? 'edit:' + crypto.randomUUID() : null");
  expect(html).toContain("message.transactionId === insertTransaction");
  expect(html).toContain("['prop-x', 'prop-y'].forEach");

  const mkEl = (tag: string) => {
    const el: any = {
      tagName: tag,
      style: {},
      dataset: {},
      children: [] as any[],
      setAttribute: () => {},
      addEventListener: () => {},
      setPointerCapture: () => {},
      hasPointerCapture: () => false,
      releasePointerCapture: () => {},
      append(...nodes: any[]) { el.children.push(...nodes); },
      appendChild(node: any) { el.children.push(node); return node; },
      replaceChildren(...nodes: any[]) { el.children = [...nodes]; },
      querySelectorAll: () => [],
    };
    return el;
  };
  const prevDoc = (globalThis as any).document;
  (globalThis as any).document = { createElement: mkEl };
  try {
    const host = mkEl('div');
    const layers = mkEl('div');
    const canvas = createWorkspaceCanvas({
      host,
      layers,
      point: () => ({ x: 0, y: 0 }),
      inside: () => true,
      destination: () => null,
      mutate: () => {},
      error: () => {},
      select: () => {},
    });
    canvas.update('App.tsx', [
      { id: 'empty', source: 'App.tsx:10:5', file: 'App.tsx', x: 40, y: 40, width: 200, height: 120, tagName: 'div', text: '', styles: {} },
      { id: 'filled', source: 'App.tsx:11:5', file: 'App.tsx', x: 300, y: 40, width: 100, height: 100, tagName: 'div', text: '', styles: { backgroundColor: '#38bdf8' } },
    ]);
    expect(host.children[0].dataset.emptyFrame).toBe('1');
    expect(host.children[0].style.backgroundColor).toBe('rgba(56, 189, 248, 0.08)');
    expect(host.children[0].style.outline).toContain('dashed');
    expect(host.children[1].dataset.emptyFrame).toBe('');
    expect(host.children[1].style.outline).toBe('1px solid #777');
  } finally {
    (globalThis as any).document = prevDoc;
  }
});

test('surfaces all 8 Figma frame resolution categories directly in topbar viewport picker', () => {
  const html = getEditorHTML();
  const vpTriggerIdx = html.indexOf('id="viewport-dropdown-trigger"');
  const prefsMenuIdx = html.indexOf('id="menu-canvas-prefs"');
  expect(vpTriggerIdx).toBeGreaterThan(-1);
  expect(prefsMenuIdx).toBeGreaterThan(vpTriggerIdx);

  expect(html).toContain('id="viewport-preset-search"');
  expect(html).toContain('id="btn-viewport-swap"');
  expect(html).toContain('id="viewport-preset-list"');

  for (const category of [
    "category: 'Phone'",
    "category: 'Tablet'",
    "category: 'Desktop'",
    "category: 'Presentation'",
    "category: 'Watch'",
    "category: 'Paper'",
    "category: 'Social Media'",
    "category: 'Figma Community'",
  ]) {
    expect(html).toContain(category);
  }

  for (const presetFragment of [
    "name: 'iPhone 16 Pro', width: 402, height: 874",
    "name: 'iPad Pro 12.9\"', width: 1024, height: 1366",
    "name: 'MacBook Pro 14\"', width: 1512, height: 982",
    "name: 'Slide 16:9', width: 1920, height: 1080",
    "name: 'Apple Watch Ultra 2', width: 205, height: 251",
    "name: 'A4', width: 595, height: 842",
    "name: 'Instagram Story', width: 1080, height: 1920",
    "name: 'Plugin File Cover', width: 1920, height: 960",
    "name: '4K UHD', width: 3840, height: 2160",
  ]) {
    expect(html).toContain(presetFragment);
  }
});

function extractServedNode(
  ast: unknown,
  script: string,
  predicate: (node: Record<string, unknown>, slice: string) => boolean,
  label: string,
): string {
  let found: { start: number; end: number } | undefined;
  function walk(node: unknown): void {
    if (!node || typeof node !== 'object' || found) return;
    const record = node as Record<string, unknown>;
    if (typeof record.start === 'number' && typeof record.end === 'number') {
      const slice = script.slice(record.start, record.end);
      if (predicate(record, slice)) {
        found = { start: record.start, end: record.end };
        return;
      }
    }
    for (const value of Object.values(record)) {
      if (Array.isArray(value)) value.forEach(walk);
      else if (value && typeof value === 'object') walk(value);
    }
  }
  walk(ast);
  if (!found) throw new Error(`Missing served node: ${label}`);
  return script.slice(found.start, found.end);
}

function extractServedFunction(ast: unknown, script: string, name: string): string {
  return extractServedNode(
    ast,
    script,
    (record) =>
      record.type === 'FunctionDeclaration'
      && typeof record.id === 'object'
      && record.id !== null
      && (record.id as Record<string, unknown>).name === name,
    `function ${name}`,
  );
}

test('populatePropsFromComputed and numericClassMap preserve computed line-height units through round-trip commits', () => {
  const html = getEditorHTML();
  expect(html).toMatch(/id="prop-line-height"[^>]*type="text"/);
  const script = html.match(/<script>\s*([\s\S]*?)<\/script>/)?.[1];
  expect(script).toBeTruthy();
  const ast = parse(script!);
  const fnParsePixels = extractServedFunction(ast, script!, 'parsePixels');
  const fnFormatComputedLineHeight = extractServedFunction(ast, script!, 'formatComputedLineHeight');
  const fnFormatCssLength = extractServedFunction(ast, script!, 'formatCssLength');
  const fnPopulateProps = extractServedFunction(ast, script!, 'populatePropsFromComputed');
  const numericClassMapDecl = extractServedNode(
    ast,
    script!,
    (record) =>
      record.type === 'VariableDeclaration'
      && Array.isArray(record.declarations)
      && typeof record.declarations[0] === 'object'
      && record.declarations[0] !== null
      && typeof (record.declarations[0] as Record<string, unknown>).id === 'object'
      && (record.declarations[0] as Record<string, unknown>).id !== null
      && ((record.declarations[0] as Record<string, unknown>).id as Record<string, unknown>).name === 'numericClassMap',
    'const numericClassMap',
  );
  const numericClassListeners = extractServedNode(
    ast,
    script!,
    (record, slice) =>
      record.type === 'ExpressionStatement'
      && slice.startsWith('Object.entries(numericClassMap)'),
    'Object.entries(numericClassMap) listener registration',
  );

  const context = vm.createContext({});
  vm.runInContext([
    'const elems = new Map();',
    'const edits = [];',
    'const el = (id) => {',
    '  if (!elems.has(id)) {',
    '    elems.set(id, { id, value: "", disabled: false, style: {}, listeners: {}, classList: { toggle() {} }, setAttribute() {}, addEventListener(type, fn) { (this.listeners[type] = this.listeners[type] || []).push(fn); } });',
    '  }',
    '  return elems.get(id);',
    '};',
    'const document = { activeElement: null, getElementById: el };',
    'let gradType = "linear";',
    'function sendEdit(edit) { edits.push(edit); }',
    'function showPropsPanel() {}',
    'function setActiveBtn() {}',
    'function setFillMode() {}',
    'function rgbToHex(v) { return v || "#000000"; }',
    'function rotationFromTransform() { return 0; }',
    'function renderEffects() {}',
    fnParsePixels,
    fnFormatComputedLineHeight,
    fnFormatCssLength,
    fnPopulateProps,
    numericClassMapDecl,
    numericClassListeners,
    'function probe(lh) {',
    '  populatePropsFromComputed({ lineHeight: lh }, { x: 0, y: 0, width: 100, height: 24 });',
    '  const input = el("prop-line-height");',
    '  for (const fn of input.listeners.change || []) fn({ target: input });',
    '  return { displayed: input.value, edit: edits[edits.length - 1] };',
    '}',
  ].join('\n'), context);

  const probe = vm.runInContext('probe', context) as (lh: string) => {
    displayed: string;
    edit: { type: string; property: string; value: string };
  };
  const cases: Array<[string, string, string]> = [
    ['24px', '24px', '24px'],
    ['normal', '', ''],
    ['24.5px', '24.5px', '24.5px'],
    ['24.0px', '24px', '24px'],
    ['1.5rem', '1.5rem', '1.5rem'],
    ['1.4', '1.4', '1.4'],
    ['150%', '150%', '150%'],
    ['0px', '0px', '0px'],
    ['-10px', '', ''],
  ];
  for (const [computed, expectedDisplay, expectedCommitted] of cases) {
    expect(probe(computed)).toEqual({
      displayed: expectedDisplay,
      edit: { type: 'class', property: 'lineHeight', value: expectedCommitted },
    });
  }
});

test('formatComputedLineHeight normalizes valid units and rejects negative, overflow, and non-numeric values', () => {
  expect(formatComputedLineHeight('normal')).toBe('');
  expect(formatComputedLineHeight('')).toBe('');
  expect(formatComputedLineHeight('   ')).toBe('');
  expect(formatComputedLineHeight(null)).toBe('');
  expect(formatComputedLineHeight(undefined)).toBe('');
  expect(formatComputedLineHeight('24px')).toBe('24px');
  expect(formatComputedLineHeight(' 24px ')).toBe('24px');
  expect(formatComputedLineHeight('24.5px')).toBe('24.5px');
  expect(formatComputedLineHeight('24.0px')).toBe('24px');
  expect(formatComputedLineHeight('1.5rem')).toBe('1.5rem');
  expect(formatComputedLineHeight('1.4')).toBe('1.4');
  expect(formatComputedLineHeight('150%')).toBe('150%');
  expect(formatComputedLineHeight('0px')).toBe('0px');
  expect(formatComputedLineHeight('-10px')).toBe('');
  expect(formatComputedLineHeight('-1.5')).toBe('');
  expect(formatComputedLineHeight('9'.repeat(400) + 'px')).toBe('');
  expect(formatComputedLineHeight('calc(1.5 * 16px)')).toBe('');
});

test('parsePixels extracts integer pixels and handles empty or keyword values', () => {
  expect(parsePixels('16px')).toBe(16);
  expect(parsePixels('24.5px')).toBe(24);
  expect(parsePixels('0px')).toBe(0);
  expect(parsePixels('auto')).toBe(0);
  expect(parsePixels('')).toBe('');
  expect(parsePixels(null)).toBe('');
  expect(parsePixels(undefined)).toBe('');
});

test('formatCssLength appends px only to bare numbers when allowUnitless is false', () => {
  expect(formatCssLength('24px', true)).toBe('24px');
  expect(formatCssLength('1.4', true)).toBe('1.4');
  expect(formatCssLength('150%', true)).toBe('150%');
  expect(formatCssLength('normal', true)).toBe('normal');
  expect(formatCssLength('16', false)).toBe('16px');
  expect(formatCssLength('16')).toBe('16px');
  expect(formatCssLength('-4.5', false)).toBe('-4.5px');
  expect(formatCssLength('1.5rem', false)).toBe('1.5rem');
  expect(formatCssLength('')).toBe('');
  expect(formatCssLength(null)).toBe('');
  expect(formatCssLength(undefined)).toBe('');
});

test('body HTML before inline script has balanced div open and close tags', () => {
  const html = getEditorHTML();
  const bodyStart = html.indexOf('<body>');
  const scriptStart = html.indexOf('<script>');
  expect(bodyStart).toBeGreaterThan(-1);
  expect(scriptStart).toBeGreaterThan(bodyStart);
  const markup = html.slice(bodyStart, scriptStart).replace(/<!--[\s\S]*?-->/g, '');
  let depth = 0;
  let minDepth = 0;
  for (const tag of markup.match(/<\/?div\b[^>]*>/gi) || []) {
    depth += tag.startsWith('</') ? -1 : 1;
    if (depth < minDepth) minDepth = depth;
  }
  expect(minDepth).toBe(0);
  expect(depth).toBe(0);
});

test('createPixelIcons hydrate preserves styles/attributes and setIcon swaps hydrated SVGs', () => {
  function makeMockEl(attrs: Record<string, string> = {}, cssText = '') {
    const attrMap = new Map<string, string>(Object.entries(attrs));
    const el: any = {
      style: { cssText, width: '' },
      parentNode: null as any,
      get id() { return attrMap.get('id') || ''; },
      getAttribute: (name: string) => attrMap.get(name) ?? null,
      setAttribute: (name: string, val: string) => { attrMap.set(name, String(val)); },
      hasAttribute: (name: string) => attrMap.has(name),
    };
    return el;
  }
  const children: any[] = [];
  const parent = {
    replaceChild(next: any, prev: any) {
      const idx = children.indexOf(prev);
      if (idx >= 0) children[idx] = next;
      next.parentNode = parent;
    },
  };
  const chevron = makeMockEl(
    { 'data-lucide': 'chevron-down', 'data-section-chevron': '1' },
    'width: 10px; height: 10px; transition: transform 0.15s; margin-left: auto;',
  );
  chevron.style.width = '10px';
  chevron.parentNode = parent;
  const eyeIcon = makeMockEl({ 'data-lucide': 'eye', id: 'icon-visibility', title: 'Toggle Visibility' }, 'width: 12px; height: 12px;');
  eyeIcon.style.width = '12px';
  eyeIcon.parentNode = parent;
  children.push(chevron, eyeIcon);

  const root = { querySelectorAll: () => [chevron, eyeIcon] };
  const prevDoc = (globalThis as any).document;
  (globalThis as any).document = {
    createElement: () => {
      let parsed: any = null;
      return {
        set innerHTML(markup: string) {
          const attrs: Record<string, string> = {};
          const svgOpen = markup.match(/^<svg\s([^>]+)>/i)?.[1] || '';
          for (const m of svgOpen.matchAll(/\s*([a-zA-Z0-9_-]+)="([^"]*)"/g)) attrs[m[1]] = m[2];
          parsed = makeMockEl(attrs);
        },
        get firstElementChild() { return parsed; },
      };
    },
  };
  try {
    const icons = createPixelIcons();
    icons.hydrate(root as any);
    const hydratedChevron = children[0];
    expect(hydratedChevron.getAttribute('data-px')).toBe('chevron-down');
    expect(hydratedChevron.getAttribute('data-section-chevron')).toBe('1');
    expect(hydratedChevron.style.cssText).toContain('margin-left: auto');

    const hydratedEye = children[1];
    expect(hydratedEye.getAttribute('id')).toBe('icon-visibility');
    expect(hydratedEye.getAttribute('data-px')).toBe('eye');

    const swapped = icons.setIcon(hydratedEye, 'eye-off');
    expect(swapped).toBe(children[1]);
    expect(swapped!.getAttribute('id')).toBe('icon-visibility');
    expect(swapped!.getAttribute('data-px')).toBe('eye-off');
    expect(swapped!.getAttribute('title')).toBe('Toggle Visibility');
    expect(swapped!.getAttribute('class')).toContain('lucide-eye-off');
    expect(swapped!.style.cssText).toContain('width: 12px');
  } finally {
    (globalThis as any).document = prevDoc;
  }
});

test('getEditorHTML omits dead Lucide fallback, uncalled pickers, _sg stub, and orphaned nav IDs', () => {
  const html = getEditorHTML();
  for (const dead of [
    '/__glide_assets__/lucide.js',
    'bindColorPicker',
    'bindGradientPicker',
    'const _sg =',
    'btn-toggle-grid-nav',
    'btn-toggle-guides-nav',
    'btn-snap-object-nav',
    'btn-snap-pixel-nav',
    'btn-branching-nav',
    'btn-staged-mode-nav',
    'draw-zoom-select',
    'btn-editor-shortcuts',
  ]) {
    expect(html, `Unexpected dead reference "${dead}"`).not.toContain(dead);
  }
});

test('viewport width buttons scope .device-btn selectors to [data-width] without clearing feature toggles', () => {
  const html = getEditorHTML();
  expect(html).toContain("document.querySelectorAll('.device-btn[data-width]').forEach");
  expect(html).not.toContain("querySelectorAll('.device-btn')");
});
