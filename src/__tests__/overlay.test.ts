import vm from 'node:vm';
import { parse } from '@babel/parser';
import { describe, expect, test, vi, beforeEach } from 'vitest';
import { getEditorHTML } from '../../packages/overlay/src/editor-html.js';
import { createPixelIcons } from '../../packages/overlay/src/pixel-icons.js';
import { createToolDock } from '../../packages/overlay/src/tool-dock.js';
import { parsePixels, formatComputedLineHeight, formatCssLength } from '../../packages/overlay/src/css-length.js';
import { createWorkspaceCanvas } from '../../packages/overlay/src/workspace-canvas.js';
import postcss from 'postcss';
import { declarations, fakeElement, listener, parsedMarkup, registration, run } from './editor-script.js';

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
    expect(html).toMatch(/message\.type === ['"]scene_update['"]/);
    expect(html).toContain("glide:request-scene-nodes");
  });

  test('should preserve source ownership during ordinary canvas drags', () => {
    const html = getEditorHTML();
    expect(html).toContain('sendPositionChange(data.source');
    expect(html.includes('let didReparent')).toBe(false);
  });

  test('jump to definition asks the server for the component and opens the file it resolves', () => {
    const sent: any[] = [], toasts: string[][] = [];
    // The editor registers with ?.addEventListener, so a button missing from the served markup gets no handler.
    const servedIds = new Set(parsedMarkup(getEditorHTML()).map(element => element.attributes.id));
    const button = fakeElement();
    button.dataset.component = 'Button';
    const editor: Record<string, unknown> = {
      currentFile: 'src/App.tsx',
      transport: { isOpen: () => true, send: (message: object) => sent.push(message) },
      document: { getElementById: (id: string) => (id === 'btn-jump-definition' && servedIds.has(id) ? button : null) },
      showToast: (kind: string, message: string) => toasts.push([kind, message]),
      sourceProps: { accept() {} }, acceptEditScopes() {},
    };
    run(registration('click', 'btn?.dataset.component'), editor);
    button.dispatch('click');
    expect(sent).toEqual([{ type: 'resolve_component', file: 'src/App.tsx', componentName: 'Button', openInEditor: true }]);

    const receive = run(`(${declarations('handleServerMessage')})`, editor);
    receive({ type: 'resolved_component', success: false, componentName: 'Button', error: 'No export named Button' });
    expect(editor.currentFile).toBe('src/App.tsx');
    receive({ type: 'resolved_component', success: true, componentName: 'Button', file: 'src/components/Button.tsx', line: 3 });
    expect(editor.currentFile).toBe('src/components/Button.tsx');
    expect(sent.at(-1)).toEqual({ type: 'get-tree', file: 'src/components/Button.tsx' });
    expect(toasts).toEqual([['error', 'No export named Button'], ['success', 'Resolved <Button> in Button.tsx:3']]);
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
  expect(html).toMatch(/e\.target\.closest\(['"]#figma-toolbar, #staging-bar/);
  expect(html).toContain("resolveParentAtPoint(Math.round(x + width / 2), Math.round(y + height / 2))");
  expect(html).toMatch(/insertTransaction = !detached \? ['"]edit:['"] \+ crypto\.randomUUID\(\) : null/);
  expect(html).toContain("message.transactionId === insertTransaction");
  expect(html).toMatch(/\[['"]prop-x['"], ['"]prop-y['"]\]\.forEach/);

  const mkEl = (tag: string) => {
    const attrs: Record<string, string> = {};
    const el: any = {
      tagName: tag,
      className: '',
      style: {},
      dataset: {},
      children: [] as any[],
      setAttribute: (k: string, v: string) => { attrs[k] = String(v); },
      getAttribute: (k: string) => attrs[k] ?? null,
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
    expect(host.children[0].className).toContain('workspace-preview');
    expect(host.children[0].className).toContain('is-empty-frame');
    expect(host.children[1].dataset.emptyFrame).toBe('');
    expect(host.children[1].className).toBe('workspace-preview');
    expect(html).toContain('.workspace-preview.is-empty-frame');
    expect(html).toContain('var(--sig-select-bg)');
    expect(html).toContain('var(--rule-strong)');
  } finally {
    (globalThis as any).document = prevDoc;
  }
});

test('outside-frame workspace rows use theme variables, layer-item styling, inline double-click rename, and bounded setSize', async () => {
  const fs = await import('node:fs');
  const path = await import('node:path');
  const wsSource = fs.readFileSync(path.join(process.cwd(), 'packages/overlay/src/workspace-canvas.ts'), 'utf8');
  expect(wsSource).not.toMatch(/#[0-9a-fA-F]{3,8}\b/);
  expect(wsSource).not.toMatch(/rgba?\(/);
  expect(wsSource).not.toContain('style.cssText');

  // Minimal DOM fake: it implements only what createWorkspaceCanvas touches, so it and the nodes,
  // events and records around it are typed any instead of HTMLElement and Event.
  const mkEl = (tag: string) => {
    const attrs: Record<string, string> = {};
    const listeners = new Map<string, Array<(ev: any) => void>>();
    const el: any = {
      tagName: tag,
      type: '',
      value: '',
      placeholder: '',
      title: '',
      tabIndex: 0,
      className: '',
      style: {},
      dataset: {},
      children: [] as any[],
      setAttribute: (k: string, v: string) => { attrs[k] = String(v); },
      getAttribute: (k: string) => attrs[k] ?? null,
      addEventListener(type: string, fn: (ev: any) => void) {
        const list = listeners.get(type) ?? [];
        list.push(fn);
        listeners.set(type, list);
      },
      dispatch(type: string, ev: any = {}) {
        for (const fn of [...(listeners.get(type) ?? [])]) fn({ preventDefault() {}, stopPropagation() {}, ...ev });
      },
      setPointerCapture: () => {},
      hasPointerCapture: () => false,
      releasePointerCapture: () => {},
      append(...nodes: any[]) { el.children.push(...nodes); },
      appendChild(node: any) { el.children.push(node); return node; },
      replaceChildren(...nodes: any[]) { el.children = [...nodes]; },
      querySelectorAll(sel: string) {
        const out: any[] = [];
        const walk = (n: any) => {
          for (const c of n.children || []) {
            if ((sel === '[data-workspace-id]' && c.dataset?.workspaceId) || (sel === '[data-workspace-layer]' && c.dataset?.workspaceLayer)) {
              out.push(c);
            }
            walk(c);
          }
        };
        walk(el);
        return out;
      },
      focus: () => {},
      select: () => {},
    };
    return el;
  };
  const collectTags = (root: any, tag: string): any[] => {
    const out: any[] = [];
    for (const c of root.children || []) {
      if (String(c.tagName).toLowerCase() === tag) out.push(c);
      out.push(...collectTags(c, tag));
    }
    return out;
  };

  const prevDoc = (globalThis as any).document;
  (globalThis as any).document = { createElement: mkEl };
  try {
    const host = mkEl('div');
    const layers = mkEl('div');
    const mutated: any[] = [];
    const selectedCalls: any[] = [];
    const canvas = createWorkspaceCanvas({
      host,
      layers,
      point: () => ({ x: 0, y: 0 }),
      inside: () => false,
      destination: () => null,
      mutate: (source, change) => mutated.push({ source, change }),
      error: () => {},
      select: (source, object) => selectedCalls.push({ source, object }),
    });
    canvas.update('App.tsx', [
      { id: 'ws-1', source: 'App.tsx:10:5', file: 'App.tsx', x: 40, y: 40, width: 200, height: 120, tagName: 'div', text: 'Floating card', styles: {} },
    ]);

    const header = layers.children[0];
    expect(header.className).toContain('layer-section-header');
    expect(header.children[0].textContent).toBe('OUTSIDE FRAME');
    expect(header.children[1].textContent).toBe('1');

    const row = layers.children[1];
    expect(row.className).toContain('layer-item');
    expect(row.getAttribute('aria-label')).toBe('Select Floating card');
    expect(collectTags(row, 'input')).toHaveLength(0);

    const sizeTag = row.children[1].children[1];
    expect(sizeTag.textContent).toBe('200 \u00d7 120');

    const buttons = collectTags(row, 'button');
    expect(buttons.map(b => b.getAttribute('aria-label'))).toEqual(['Restore', 'Delete']);
    expect(buttons.every(b => b.className.includes('layer-action-btn'))).toBe(true);

    // Double-click opens inline rename input; Escape cancels cleanly.
    row.dispatch('dblclick', { target: row });
    expect(selectedCalls).toHaveLength(1);
    const inputs = collectTags(row, 'input');
    expect(inputs).toHaveLength(1);
    expect(inputs[0].className).toBe('layer-inline-input');
    expect(inputs[0].getAttribute('aria-label')).toBe('Canvas object text');
    inputs[0].value = 'Cancelled edit';
    inputs[0].dispatch('keydown', { key: 'Escape' });
    expect(mutated).toHaveLength(0);

    // Double-click again, type new name, Enter commits text mutation.
    row.dispatch('dblclick', { target: row });
    const editInput = collectTags(row, 'input')[0];
    editInput.value = 'Renamed card';
    // A source update during the rename waits, so the input and its typed text survive; it renders once the rename ends.
    // The update moved the object to 12:5, so the rename writes there, not to whatever now sits at 10:5.
    canvas.update('App.tsx', [
      { id: 'ws-1', source: 'App.tsx:12:5', file: 'App.tsx', x: 40, y: 40, width: 200, height: 120, tagName: 'div', text: 'Floating card', styles: {} },
    ]);
    expect(layers.children[1]).toBe(row);
    expect(collectTags(row, 'input')[0]).toBe(editInput);
    // Enter that confirms an IME candidate does not end the rename.
    editInput.dispatch('keydown', { key: 'Enter', isComposing: true });
    expect(collectTags(row, 'input')[0]).toBe(editInput);
    editInput.dispatch('keydown', { key: 'Enter' });
    expect(mutated).toContainEqual({ source: 'App.tsx:12:5', change: { type: 'text', value: 'Renamed card' } });
    expect(mutated.some(m => m.change.type === 'text' && m.source === 'App.tsx:10:5')).toBe(false);
    expect(layers.children[1]).not.toBe(row);

    // An object removed during the rename drops it.
    const movedRow = layers.children[1];
    movedRow.dispatch('dblclick', { target: movedRow });
    const goneInput = collectTags(movedRow, 'input')[0];
    goneInput.value = 'Gone card';
    canvas.update('App.tsx', []);
    goneInput.dispatch('keydown', { key: 'Enter' });
    expect(mutated.some(m => m.change.value === 'Gone card')).toBe(false);

    // Restore and Delete button payloads.
    buttons[0].dispatch('click');
    buttons[1].dispatch('click');
    expect(mutated).toContainEqual({ source: 'App.tsx:10:5', change: { type: 'attach' } });
    expect(mutated).toContainEqual({ source: 'App.tsx:10:5', change: { type: 'delete' } });

    // setSize bounds checks (1..10000).
    expect(canvas.setSize('App.tsx:10:5', { width: 0 })).toBe(false);
    expect(canvas.setSize('App.tsx:10:5', { height: 10001 })).toBe(false);
    expect(canvas.setSize('App.tsx:10:5', { width: Number.NaN })).toBe(false);
    expect(canvas.setSize('App.tsx:10:5', { width: 180 })).toBe(true);
    expect(mutated[mutated.length - 1]).toEqual({
      source: 'App.tsx:10:5',
      change: { type: 'style', value: { width: '180px' }, authoringRepresentation: 'inline' },
    });

    // Workspace ids are unique per file only: selecting Other.tsx's ws-1 survives a refresh of App.tsx.
    const appObject = { id: 'ws-1', source: 'App.tsx:10:5', file: 'App.tsx', x: 40, y: 40, width: 200, height: 120, tagName: 'div', text: 'Floating card', styles: {} };
    canvas.update('Other.tsx', [
      { id: 'ws-1', source: 'Other.tsx:4:3', file: 'Other.tsx', x: 300, y: 40, width: 80, height: 40, tagName: 'div', text: 'Other card', styles: {} },
    ]);
    const rowLabelled = (label: string) => layers.children.find((c: any) => c.getAttribute && c.getAttribute('aria-label') === label);
    rowLabelled('Select Other card').dispatch('click', { target: {} });
    canvas.update('App.tsx', [appObject]);
    expect(canvas.getSelected()?.source).toBe('Other.tsx:4:3');
    expect(rowLabelled('Select Other card').className).toContain(' active');
    expect(rowLabelled('Select Floating card').className).not.toContain(' active');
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
    'Phone',
    'Tablet',
    'Desktop',
    'Presentation',
    'Watch',
    'Paper',
    'Social Media',
    'Figma Community',
  ]) {
    expect(html).toMatch(new RegExp(`category:\\s*['"]${category.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}['"]`));
  }

  for (const [namePattern, width, height] of [
    ['iPhone 16 Pro', 402, 874],
    ['iPad Pro 12\\.9\\\\?"', 1024, 1366],
    ['MacBook Pro 14\\\\?"', 1512, 982],
    ['Slide 16:9', 1920, 1080],
    ['Apple Watch Ultra 2', 205, 251],
    ['A4', 595, 842],
    ['Instagram Story', 1080, 1920],
    ['Plugin File Cover', 1920, 960],
    ['4K UHD', 3840, 2160],
  ] as const) {
    expect(html).toMatch(new RegExp(`name:\\s*['"]${namePattern}['"],\\s*width:\\s*${width},\\s*height:\\s*${height}`));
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

test('populatePropsFromComputed preserves focused inputs during live refreshes while updating unfocused fields', () => {
  const html = getEditorHTML();
  const script = html.match(/<script>\s*([\s\S]*?)<\/script>/)?.[1];
  expect(script).toBeTruthy();
  const ast = parse(script!);
  const fnParsePixels = extractServedFunction(ast, script!, 'parsePixels');
  const fnFormatComputedLineHeight = extractServedFunction(ast, script!, 'formatComputedLineHeight');
  const fnPopulateProps = extractServedFunction(ast, script!, 'populatePropsFromComputed');

  const context = vm.createContext({});
  vm.runInContext([
    'const elems = new Map();',
    'const el = (id) => {',
    '  if (!elems.has(id)) {',
    '    elems.set(id, { id, value: "", disabled: false, style: {}, dataset: {} });',
    '  }',
    '  return elems.get(id);',
    '};',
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
    fnPopulateProps,
  ].join('\n'), context);

  const run = (fnBody: string) => vm.runInContext(`(() => { ${fnBody} })()`, context);

  const pbState = run(`
    el('prop-pb').value = '16';
    document.activeElement = el('prop-pb');
    populatePropsFromComputed(
      {
        paddingBottom: '1px',
        paddingTop: '8px',
        marginTop: '4px',
        borderWidth: '2px',
        borderTopLeftRadius: '6px',
        opacity: '0.5',
        backgroundImage: 'linear-gradient(45deg, #111111, #222222)',
      },
      { x: 0, y: 0, width: 100, height: 32 },
    );
    return {
      pb: el('prop-pb').value,
      pt: el('prop-pt').value,
      mt: el('prop-mt').value,
      bw: el('prop-border-width').value,
      brTl: el('prop-br-tl').value,
      opacity: el('prop-opacity').value,
      gradAngle: el('prop-grad-angle').value,
    };
  `);
  expect(pbState).toEqual({
    pb: '16',
    pt: 8,
    mt: 4,
    bw: 2,
    brTl: 6,
    opacity: 50,
    gradAngle: '45',
  });

  const directFieldCases = [
    { id: 'prop-border-width', typed: '12', styles: { borderWidth: '2px' } },
    { id: 'prop-border-style', typed: 'dashed', styles: { borderStyle: 'solid' } },
    { id: 'prop-br-tl', typed: '14', styles: { borderTopLeftRadius: '4px' } },
    { id: 'prop-grad-angle', typed: '135', styles: { backgroundImage: 'linear-gradient(45deg, #111111, #222222)' } },
    { id: 'prop-w-mode', typed: 'fill', styles: { width: 'fit-content', inlineStyle: 'width: fit-content' } },
  ];
  for (const c of directFieldCases) {
    const val = run(`
      el(${JSON.stringify(c.id)}).value = ${JSON.stringify(c.typed)};
      document.activeElement = el(${JSON.stringify(c.id)});
      populatePropsFromComputed(${JSON.stringify(c.styles)}, { x: 0, y: 0, width: 100, height: 32 });
      return el(${JSON.stringify(c.id)}).value;
    `);
    expect(val, `focused ${c.id} should not be clobbered`).toBe(c.typed);
  }

  expect(run(`
    el('prop-opacity').value = '75';
    el('prop-opacity-slider').value = '75';
    document.activeElement = el('prop-opacity');
    populatePropsFromComputed({ opacity: '0.2' }, { x: 0, y: 0, width: 100, height: 32 });
    return { input: el('prop-opacity').value, slider: el('prop-opacity-slider').value };
  `)).toEqual({ input: '75', slider: '75' });

  expect(run(`
    el('prop-opacity').value = '80';
    el('prop-opacity-slider').value = '80';
    document.activeElement = el('prop-opacity-slider');
    populatePropsFromComputed({ opacity: '0.2' }, { x: 0, y: 0, width: 100, height: 32 });
    return { input: el('prop-opacity').value, slider: el('prop-opacity-slider').value };
  `)).toEqual({ input: '80', slider: '80' });

  expect(run(`
    document.activeElement = null;
    populatePropsFromComputed({ paddingBottom: '1px' }, { x: 0, y: 0, width: 100, height: 32 });
    return el('prop-pb').value;
  `)).toBe(1);
});

test('refreshInteractions and handleElementAnimation preserve active or dirty inputs during live refreshes', async () => {
  const html = getEditorHTML();
  const script = html.match(/<script>\s*([\s\S]*?)<\/script>/)?.[1];
  expect(script).toBeTruthy();
  const ast = parse(script!);
  const fnRefreshInteractions = extractServedFunction(ast, script!, 'refreshInteractions');
  const fnHandleElementAnimation = extractServedFunction(ast, script!, 'handleElementAnimation');

  const context = vm.createContext({});
  vm.runInContext([
    'const elems = new Map();',
    'const makeEl = (id) => ({',
    '  id, value: "", checked: false, disabled: false, style: {}, textContent: "", options: [], children: [],',
    '  replaceChildren(...nodes) { this.children = nodes; },',
    '  append(opt) { this.options.push(opt); },',
    '  querySelectorAll() { return Array.from(elems.values()).filter(e => e.id.startsWith("anim-") && e.id !== "anim-form" && e.id !== "anim-js-notice" && e.id !== "anim-custom-notice"); },',
    '  contains(target) { return this.id === "anim-form" && !!target && target.id.startsWith("anim-") && target.id !== "anim-form"; },',
    '});',
    'const el = (id) => { if (!elems.has(id)) elems.set(id, makeEl(id)); return elems.get(id); };',
    'const document = { activeElement: null, getElementById: el, createElement: (tag) => ({ tagName: tag, value: "", textContent: "" }) };',
    'function Option(text, value) { return { text, value: value ?? text }; }',
    'const RETAG_TAGS = ["a", "button", "div"];',
    'let selectedElement = { source: "src/App.tsx:4:5" };',
    'function parseSource(src) { return src ? { file: "src/App.tsx", line: 4, column: 5 } : null; }',
    'let interactionInfo = null, interactionIds = [], interactionOverlays = [], interactionSource = null, interactionDirty = false, interactionMotionInline = "";',
    'const interactions = {',
    '  read: () => ({ action: "url", value: "https://old.example", newTab: false, transition: "none" }),',
    '  sharedName: () => "hero-card",',
    '  animation: () => ({ duration: "200ms", easing: "linear", inline: "" }),',
    '};',
    'function syncInteractionFields() {}',
    'function renderStates() {}',
    'let resolvers = [];',
    'function frameAsk(kind) { return new Promise(resolve => resolvers.push({ kind, resolve })); }',
    'let animationLastReqId = "req-1", animationProjectFormat = "css", animationJsLocked = false, animationHasActive = false;',
    'function syncAnimationControls() {}',
    fnRefreshInteractions,
    fnHandleElementAnimation,
  ].join('\n'), context);

  // 1. In-flight frameAsk must not clobber fields if interactionDirty turned true before resolve.
  vm.runInContext(`
    el('interaction-action').value = 'page';
    el('interaction-value').value = '/edited';
    interactionSource = null;
    interactionDirty = false;
    refreshInteractions();
    interactionDirty = true;
    for (const r of resolvers.splice(0)) {
      r.resolve(r.kind === 'ids' ? [{ id: 'hero', count: 1, popover: false }] : { tag: 'a', className: '', style: '' });
    }
  `, context);
  await new Promise(resolve => setTimeout(resolve, 0));
  expect(vm.runInContext('[el("interaction-action").value, el("interaction-value").value]', context)).toEqual(['page', '/edited']);

  // 2. Active #interaction-value preserves '/draft' while unfocused fields still populate.
  vm.runInContext(`
    interactionSource = null;
    interactionDirty = false;
    el('interaction-value').value = '/draft';
    el('interaction-action').value = 'none';
    el('interaction-transition').value = 'dissolve';
    el('interaction-duration').value = '';
    document.activeElement = el('interaction-value');
    refreshInteractions();
    for (const r of resolvers.splice(0)) {
      r.resolve(r.kind === 'ids' ? [{ id: 'hero', count: 1, popover: false }] : { tag: 'a', className: '', style: '' });
    }
  `, context);
  await new Promise(resolve => setTimeout(resolve, 0));
  expect(vm.runInContext('({ val: el("interaction-value").value, action: el("interaction-action").value, transition: el("interaction-transition").value, duration: el("interaction-duration").value })', context)).toEqual({
    val: '/draft',
    action: 'url',
    transition: 'none',
    duration: '200ms',
  });

  // 3. handleElementAnimation leaves #anim-duration alone when anim-form holds focus, and updates once blurred.
  vm.runInContext(`
    el('anim-duration').value = '900';
    document.activeElement = el('anim-duration');
    handleElementAnimation({ requestId: 'req-1', success: true, animation: { trigger: 'enter', preset: 'fade', duration: '350ms', delay: '0ms', easing: 'ease-out', repeat: '1' } });
  `, context);
  expect(vm.runInContext('el("anim-duration").value', context)).toBe('900');

  vm.runInContext(`
    document.activeElement = null;
    handleElementAnimation({ requestId: 'req-1', success: true, animation: { trigger: 'enter', preset: 'fade', duration: '350ms', delay: '0ms', easing: 'ease-out', repeat: '1' } });
  `, context);
  expect(vm.runInContext('el("anim-duration").value', context)).toBe('350');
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

test('getEditorHTML loads Lucide for the bottom dock while omitting uncalled pickers, _sg stub, and orphaned nav IDs', () => {
  const html = getEditorHTML();
  expect(html).toContain('/__glide_assets__/lucide.js');
  for (const dead of [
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

test('bottom tool dock groups shapes and comments, preserves all tool IDs, keeps Lucide icons scoped to the dock, and remembers the last shape', () => {
  const html = getEditorHTML();
  for (const id of [
    'tool-select', 'tool-hand', 'tool-frame', 'tool-shape-active', 'btn-shape-menu', 'menu-shape-tools',
    'tool-rect', 'tool-ellipse', 'tool-line', 'tool-arrow', 'tool-polygon', 'tool-star',
    'tool-text', 'tool-pen', 'tool-comment', 'btn-comment-menu', 'menu-comment-tools', 'tool-reaction',
    'btn-toggle-diff',
  ]) {
    expect(html, `Missing dock element id="${id}"`).toContain(`id="${id}"`);
  }
  const dockStart = html.indexOf('id="figma-toolbar"');
  const dockEnd = html.indexOf('id="reaction-selector-bar"');
  const dockHtml = html.slice(dockStart, dockEnd);
  expect(dockHtml).toContain('data-dock-icon=');
  expect(dockHtml).not.toContain('data-px=');
  expect(dockHtml).not.toContain('AST DIFF');
  const railHtml = html.slice(html.indexOf('class="left-rail"'), html.indexOf('id="glide-layers"'));
  expect(railHtml).toContain('data-px="layers"');

  // Minimal DOM fake: it implements only what createToolDock touches, so the nodes, events, globals
  // and recorded calls below are typed any instead of HTMLElement, Event and Window.
  const mkNode = (opts: { id?: string; cls?: string; tool?: string; hidden?: boolean } = {}) => {
    const attrs: Record<string, string> = {};
    const listeners = new Map<string, Array<(ev: any) => void>>();
    const classSet = new Set((opts.cls || '').split(/\s+/).filter(Boolean));
    const node: any = {
      id: opts.id || '',
      title: '',
      innerHTML: '',
      hidden: !!opts.hidden,
      dataset: opts.tool ? { tool: opts.tool } : {},
      classList: {
        toggle: (cls: string, force?: boolean) => {
          const add = force === undefined ? !classSet.has(cls) : !!force;
          if (add) classSet.add(cls); else classSet.delete(cls);
        },
        contains: (cls: string) => classSet.has(cls),
      },
      setAttribute: (k: string, v: string) => { attrs[k] = String(v); },
      getAttribute: (k: string) => attrs[k] ?? null,
      addEventListener(type: string, fn: (ev: any) => void) {
        const list = listeners.get(type) ?? [];
        list.push(fn);
        listeners.set(type, list);
      },
      dispatch(type: string, ev: any = {}) {
        for (const fn of [...(listeners.get(type) ?? [])]) fn({ preventDefault() {}, stopPropagation() {}, ...ev });
      },
    };
    return node;
  };

  const selectBtn = mkNode({ id: 'tool-select', cls: 'tool-btn', tool: 'select' });
  const shapeBtn = mkNode({ id: 'tool-shape-active', cls: 'tool-btn dock-group-btn' });
  const shapeMenuBtn = mkNode({ id: 'btn-shape-menu', cls: 'dock-caret-btn' });
  const shapeMenu = mkNode({ id: 'menu-shape-tools', cls: 'dock-menu', hidden: true });
  const commentMenuBtn = mkNode({ id: 'btn-comment-menu', cls: 'dock-caret-btn' });
  const commentMenu = mkNode({ id: 'menu-comment-tools', cls: 'dock-menu', hidden: true });
  const rectItem = mkNode({ id: 'tool-rect', cls: 'dock-menu-item', tool: 'rect' });
  const ellipseItem = mkNode({ id: 'tool-ellipse', cls: 'dock-menu-item', tool: 'ellipse' });
  const arrowItem = mkNode({ id: 'tool-arrow', cls: 'dock-menu-item', tool: 'arrow' });
  const byId: Record<string, any> = {
    '#tool-shape-active': shapeBtn,
    '#btn-shape-menu': shapeMenuBtn,
    '#menu-shape-tools': shapeMenu,
    '#btn-comment-menu': commentMenuBtn,
    '#menu-comment-tools': commentMenu,
  };
  const dockEl: any = {
    querySelector: (sel: string) => byId[sel] || null,
    querySelectorAll: (sel: string) => sel === '.tool-btn[data-tool]' ? [selectBtn] : [rectItem, ellipseItem, arrowItem],
  };

  const storeData = new Map<string, string>();
  const storage = {
    getItem: (k: string) => storeData.get(k) ?? null,
    setItem: (k: string, v: string) => { storeData.set(k, v); },
  };
  const selectedTools: string[] = [];
  const createIconsCalls: any[] = [];
  const prevWin = (globalThis as any).window;
  (globalThis as any).window = {
    lucide: {
      icons: { square: [] },
      createIcons: (args: any) => createIconsCalls.push(args),
    },
  };
  try {
    const dock = createToolDock({
      dock: dockEl,
      storage,
      onSelectTool: tool => { selectedTools.push(tool); dock.syncTool(tool); },
    });
    dock.init();
    expect(createIconsCalls.some(c => c.nameAttr === 'data-dock-icon' && c.attrs.width === 16 && c.attrs['stroke-width'] === 1.5)).toBe(true);

    shapeMenuBtn.dispatch('click');
    expect(shapeMenu.hidden).toBe(false);
    expect(shapeMenuBtn.getAttribute('aria-expanded')).toBe('true');

    ellipseItem.dispatch('click');
    expect(selectedTools).toEqual(['ellipse']);
    expect(shapeMenu.hidden).toBe(true);
    expect(shapeBtn.title).toBe('Ellipse (O)');
    expect(shapeBtn.innerHTML).toContain('data-dock-icon="circle"');
    expect(shapeBtn.classList.contains('active')).toBe(true);
    expect(dock.getLastShape()).toBe('ellipse');

    selectBtn.dispatch('click');
    expect(shapeBtn.classList.contains('active')).toBe(false);
    shapeBtn.dispatch('click');
    expect(selectedTools[selectedTools.length - 1]).toBe('ellipse');

    // Keyboard shortcut (Arrow via syncTool) updates the remembered shape in storage.
    dock.syncTool('arrow');
    expect(shapeBtn.title).toBe('Arrow (Shift+L)');
    expect(shapeBtn.innerHTML).toContain('data-dock-icon="arrow-up-right"');

    const restoredDock = createToolDock({ dock: dockEl, storage, onSelectTool: () => {} });
    expect(restoredDock.getLastShape()).toBe('arrow');
  } finally {
    (globalThis as any).window = prevWin;
  }
});

test('viewport width buttons scope .device-btn selectors to [data-width] without clearing feature toggles', () => {
  const html = getEditorHTML();
  expect(html).toMatch(/document\.querySelectorAll\(['"]\.device-btn\[data-width\]['"]\)\.forEach/);
  expect(html).not.toMatch(/querySelectorAll\(['"]\.device-btn['"]\)/);
});

test('topbar collapses lower-priority controls step by step without horizontal scroll fallback', () => {
  const html = getEditorHTML();
  const css = html.match(/<style>([\s\S]*?)<\/style>/)![1];
  expect(css).not.toContain('overflow-x: auto; scrollbar-width: thin');
  expect(css).toContain('grid-template-columns: minmax(0, auto) minmax(0, 1fr) auto');
  expect(css).toContain('.topbar [data-vp="768"]');
  expect(css).toContain('.topbar [data-vp="390"]');
  expect(css).toContain('#writeback-mode-pill .writeback-mode-btn:not(.active)');
  expect(css).toContain('#btn-canvas-prefs > span');
  expect(html).toContain('isWritebackToggleCompact');
  expect(css).toMatch(/@media \(max-width: 899px\) \{\s*\.topbar \[data-vp="1440"\],\s*\.pill-branch,\s*#btn-live-preview > span,/);
  expect(css).toMatch(/@media \(max-width: 760px\) \{[^}]*\.zoom-group \.zoom-step-btn,\s*#zoom-fit \{ display: none; \}/);
  expect(css).toContain('.status-bar > * { white-space: nowrap; flex-shrink: 0; }');
  expect(css).toContain('#figma-toolbar.dock-vertical { flex-direction: column;');
});

test('tool dock stacks vertically when the canvas column is narrower than its horizontal row', () => {
  // The observers and dock are minimal fakes of browser globals and HTMLElement, so they are typed any.
  const g = globalThis as any;
  const resized: Array<() => void> = [];
  const mutated: Array<() => void> = [];
  const observed: unknown[] = [];
  const watched: Array<[unknown, unknown]> = [];
  const prevRO = g.ResizeObserver;
  const prevMO = g.MutationObserver;
  g.ResizeObserver = class {
    constructor(cb: () => void) { resized.push(cb); }
    observe(el: unknown) { observed.push(el); }
  };
  g.MutationObserver = class {
    constructor(cb: () => void) { mutated.push(cb); }
    observe(el: unknown, opts: unknown) { watched.push([el, opts]); }
  };
  const classes = new Set<string>();
  const canvas = { clientWidth: 900 };
  const diffBtn = {};
  let rowWidth = 336;
  const dockEl: any = {
    parentElement: canvas,
    get offsetWidth() { return classes.has('dock-vertical') ? 38 : rowWidth; },
    classList: {
      contains: (c: string) => classes.has(c),
      remove: (c: string) => { classes.delete(c); },
      toggle: (c: string, on: boolean) => { if (on) classes.add(c); else classes.delete(c); },
    },
    querySelector: (sel: string) => (sel === '#btn-toggle-diff' ? diffBtn : null),
    querySelectorAll: () => [],
  };
  try {
    createToolDock({ dock: dockEl, onSelectTool: () => {} }).init();
    // Only the canvas is resize-observed; the diff counts are watched for text changes.
    expect(observed).toEqual([canvas]);
    expect(watched).toEqual([[diffBtn, { childList: true, characterData: true, subtree: true }]]);
    const resize = () => resized[0]();
    resize();
    expect(classes.has('dock-vertical')).toBe(false);
    canvas.clientWidth = 233;
    resize();
    expect(classes.has('dock-vertical')).toBe(true);
    resize();
    expect(classes.has('dock-vertical')).toBe(true);
    // Large diff counts stack the dock; once they shrink, the row fits again.
    canvas.clientWidth = 360;
    rowWidth = 380;
    mutated[0]();
    expect(classes.has('dock-vertical')).toBe(true);
    rowWidth = 320;
    mutated[0]();
    expect(classes.has('dock-vertical')).toBe(false);
  } finally {
    g.ResizeObserver = prevRO;
    g.MutationObserver = prevMO;
  }
});

test('closing a dock menu returns keyboard focus to its trigger but leaves mouse and outside-click focus alone', () => {
  // The dock, menus and document are minimal fakes of HTMLElement and Document, so they are typed any.
  const g = globalThis as any;
  const focused: string[] = [];
  let keyboard = true;
  const item: any = { matches: (sel: string) => sel === ':focus-visible' && keyboard };
  const mk = (id: string, extra: object = {}): any => ({
    id,
    hidden: false,
    setAttribute: () => {},
    focus: () => focused.push(id),
    addEventListener: () => {},
    contains: (node: unknown) => node === item && id === 'menu-shape-tools',
    ...extra,
  });
  const nodes: Record<string, any> = {
    '#menu-shape-tools': mk('menu-shape-tools'),
    '#btn-shape-menu': mk('btn-shape-menu'),
    '#menu-comment-tools': mk('menu-comment-tools'),
    '#btn-comment-menu': mk('btn-comment-menu'),
  };
  const dockEl: any = { querySelector: (sel: string) => nodes[sel] || null, querySelectorAll: () => [] };
  const prevDoc = g.document;
  g.document = { activeElement: item };
  try {
    const dock = createToolDock({ dock: dockEl, onSelectTool: () => {} });
    dock.closeMenus();
    expect(focused).toEqual(['btn-shape-menu']);
    expect(nodes['#menu-shape-tools'].hidden).toBe(true);

    keyboard = false;
    nodes['#menu-shape-tools'].hidden = false;
    dock.closeMenus();
    expect(focused).toEqual(['btn-shape-menu']);

    g.document = { activeElement: {} };
    nodes['#menu-shape-tools'].hidden = false;
    dock.closeMenus();
    expect(focused).toEqual(['btn-shape-menu']);

    // Clicking a ruler prevents its pointerdown, so keyboard focus is still in the menu when the click closes it.
    const listeners: Record<string, (ev: unknown) => void> = {};
    g.document = { activeElement: item, addEventListener: (type: string, fn: (ev: unknown) => void) => { listeners[type] = fn; } };
    keyboard = true;
    dock.init();
    nodes['#menu-shape-tools'].hidden = false;
    listeners.click({ target: { closest: () => null } });
    expect(nodes['#menu-shape-tools'].hidden).toBe(true);
    expect(focused).toEqual(['btn-shape-menu']);
    nodes['#menu-shape-tools'].hidden = false;
    let prevented = 0;
    let stopped = 0;
    listeners.keydown({
      key: 'Escape',
      preventDefault: () => { prevented++; },
      stopImmediatePropagation: () => { stopped++; },
    });
    expect(focused).toEqual(['btn-shape-menu', 'btn-shape-menu']);
    expect(prevented).toBe(1);
    expect(stopped).toBe(1);

    // Pressing Escape when all dock menus are already hidden lets canvas Escape run normally.
    listeners.keydown({
      key: 'Escape',
      preventDefault: () => { prevented++; },
      stopImmediatePropagation: () => { stopped++; },
    });
    expect(prevented).toBe(1);
    expect(stopped).toBe(1);
  } finally {
    g.document = prevDoc;
  }

  const html = getEditorHTML();
  const keydownStart = html.search(/document\.addEventListener\(['"]keydown['"],\s*\(e\)\s*=>\s*\{\s*if\s*\(e\.defaultPrevented\)\s*return;/);
  const keydownSection = keydownStart >= 0 ? html.slice(keydownStart, keydownStart + 900) : '';
  expect(keydownSection).toContain('if (e.defaultPrevented) return;');
  expect(keydownSection).toContain('#figma-toolbar .dock-menu');
  expect(keydownSection).toMatch(/document\.querySelector\(['"]#figma-toolbar \.dock-menu:not\(\[hidden\]\)['"]\)/);
});

test('selecting an outside-frame object commits the pending Inspector field and shows only position, size and text', () => {
  const html = getEditorHTML();
  const css = html.match(/<style>([\s\S]*?)<\/style>/)![1];
  const fn = html.slice(html.indexOf('function selectWorkspaceObject('), html.search(/(?:const|var) workspaceCanvas =/));
  expect(fn.indexOf('commitFocusedField();')).toBeGreaterThan(-1);
  expect(fn.indexOf('commitFocusedField();')).toBeLessThan(fn.indexOf('selectedElement = {'));
  expect(fn).toMatch(/classList\.add\(['"]is-workspace-object['"]\)/);
  const panel = html.slice(html.indexOf('function showPropsPanel('), html.indexOf('function populatePropsFromComputed('));
  expect(panel).toMatch(/classList\.remove\(['"]is-workspace-object['"]\)/);
  expect(css).toMatch(/#props-content\.is-workspace-object > :not\(#section-geometry\):not\(#section-content\),\s*#props-content\.is-workspace-object \.page-only,\s*#props-content\.is-workspace-object #section-shape \{ display: none !important; \}/);
  expect(html).toContain('<div class="props-subheader page-only">Rotation</div>');
  // Hug and Fill cannot be drawn for an outside-frame object, so its W and H modes are hidden.
  expect(html).toMatch(/<div class="props-grid page-only"[^>]*>\s*<div class="props-field">\s*<span[^>]*>W Mode<\/span>/);
  // Its text writes once on change instead of staging per keystroke, and a source refresh updates an unfocused text field.
  expect(html).toMatch(/if \(selectedElement && selectedElement\.workspaceId\) mutateWorkspace\(selectedElement\.source, \{ type: ['"]text['"], value: e\.target\.value \}\);/);
  expect(html).toMatch(/syncWsField\(['"]prop-text-content['"], updatedWs\.text \|\| ['"]['"]\);/);
});

test('the compact Staged toggle refuses to switch to Instant while staged edits wait', () => {
  const click = (staged: number) => {
    const modes: string[] = [], toasts: string[] = [];
    run(`(${listener('click', 'before switching to Instant')})()`, {
      stagingModeActive: true, isWritebackToggleCompact: () => true, staging: { count: () => staged },
      setWritebackMode: (mode: string) => modes.push(mode), showToast: (_kind: string, message: string) => toasts.push(message),
    });
    return { modes, toasts };
  };
  expect(click(1)).toEqual({ modes: [], toasts: ['Apply or discard the staged changes before switching to Instant.'] });
  expect(click(0)).toEqual({ modes: ['live'], toasts: [] });
});
