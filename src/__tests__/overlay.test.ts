import vm from 'node:vm';
import { parse } from '@babel/parser';
import { describe, expect, test, vi, beforeEach } from 'vitest';
import { getEditorHTML } from '../../packages/overlay/src/editor-html.js';
import { formatComputedLineHeight } from '../../packages/overlay/src/line-height.js';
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

function extractServedFunction(ast: unknown, script: string, name: string): string {
  let found: { start: number; end: number } | undefined;
  function walk(node: unknown): void {
    if (!node || typeof node !== 'object' || found) return;
    const record = node as Record<string, unknown>;
    if (
      record.type === 'FunctionDeclaration'
      && record.id
      && typeof record.id === 'object'
      && (record.id as Record<string, unknown>).name === name
      && typeof record.start === 'number'
      && typeof record.end === 'number'
    ) {
      found = { start: record.start, end: record.end };
      return;
    }
    for (const value of Object.values(record)) {
      if (Array.isArray(value)) value.forEach(walk);
      else if (value && typeof value === 'object') walk(value);
    }
  }
  walk(ast);
  if (!found) throw new Error(`Missing served function: ${name}`);
  return script.slice(found.start, found.end);
}

test('populatePropsFromComputed preserves computed line-height units through the served script round-trip', () => {
  const html = getEditorHTML();
  const script = html.match(/<script>\s*([\s\S]*?)<\/script>/)?.[1];
  expect(script).toBeTruthy();
  const ast = parse(script!);
  const fnParsePixels = extractServedFunction(ast, script!, 'parsePixels');
  const fnFormatComputedLineHeight = extractServedFunction(ast, script!, 'formatComputedLineHeight');
  const fnFormatCssLength = extractServedFunction(ast, script!, 'formatCssLength');
  const fnPopulateProps = extractServedFunction(ast, script!, 'populatePropsFromComputed');

  const context = vm.createContext({});
  vm.runInContext([
    'const elems = new Map();',
    'const el = (id) => { if (!elems.has(id)) elems.set(id, { id, value: "", disabled: false, style: {}, classList: { toggle() {} }, setAttribute() {} }); return elems.get(id); };',
    'const document = { activeElement: null, getElementById: el };',
    'let gradType = "linear";',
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
    'function probe(lh) {',
    '  populatePropsFromComputed({ lineHeight: lh }, { x: 0, y: 0, width: 100, height: 24 });',
    '  const displayed = el("prop-line-height").value;',
    '  const committed = formatCssLength(displayed, true);',
    '  return { displayed, committed };',
    '}',
  ].join('\n'), context);

  const probe = vm.runInContext('probe', context) as (lh: string) => { displayed: string; committed: string };
  const cases: Array<[string, string, string]> = [
    ['normal', '', ''],
    ['24px', '24px', '24px'],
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
      committed: expectedCommitted,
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
