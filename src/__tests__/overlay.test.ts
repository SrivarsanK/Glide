import { describe, expect, test, vi, beforeEach } from 'vitest';
import { getEditorHTML } from '../../packages/overlay/src/editor-html.js';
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
