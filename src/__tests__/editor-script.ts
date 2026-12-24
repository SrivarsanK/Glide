// Run real code from the served editor script. A test that searches the script's text
// passes whenever the text is there, whether or not the feature works.
import vm from 'node:vm';
import { parse } from '@babel/parser';
import parseDOMModule from 'html-dom-parser';
import { expect } from 'vitest';
import { getEditorHTML } from '../../packages/overlay/src/editor-html.js';
import { createLayerSeparation } from '../../packages/overlay/src/layer-separation.js';

const parseDOM = (parseDOMModule as any).default || parseDOMModule;

let served: { script: string; nodes: any[] } | undefined;
function editorScript() {
  if (served) return served;
  const script = getEditorHTML().match(/<script>\s*([\s\S]*?)<\/script>/)![1];
  const nodes: any[] = [];
  const walk = (value: unknown) => {
    if (Array.isArray(value)) value.forEach(walk);
    else if (value && typeof value === 'object') {
      if ('type' in value) nodes.push(value);
      Object.values(value).forEach(walk);
    }
  };
  walk(parse(script).program);
  return (served = { script, nodes });
}

/** The source of named function declarations in the served editor script. */
export function declarations(...names: string[]): string {
  const { script, nodes } = editorScript();
  return names.map(name => {
    const found = nodes.filter(node => node.type === 'FunctionDeclaration' && node.id?.name === name);
    expect(found, `function ${name} in the editor script`).toHaveLength(1);
    return script.slice(found[0].start, found[0].end);
  }).join('\n');
}

/** The source of a top-level constant in the served editor script. */
export function constant(name: string): string {
  const { script, nodes } = editorScript();
  const found = nodes.filter(node => node.type === 'VariableDeclaration' && node.declarations[0].id.name === name);
  expect(found, `constant ${name} in the editor script`).toHaveLength(1);
  return script.slice(found[0].start, found[0].end);
}

/**
 * The editor's transport as the page wires it, connected through a stand-in WebSocket: the server's side is
 * `receive(message)` and `sent`, which starts empty after the handshake. The context supplies what the wiring reads.
 */
export const servedTransport = () => `
  ${declarations('createMutationTransport', 'createEditorTransport')}
  const sent = [], listeners = {};
  class WebSocket {
    static OPEN = 1;
    readyState = 1;
    addEventListener(type, listener) { listeners[type] = listener; }
    send(data) { sent.push(JSON.parse(data)); }
  }
  const receive = message => listeners.message({ data: JSON.stringify(message) });
  const window = { location: { protocol: 'http:', host: 'localhost' } }, __glideBoot = { socketPath: '/ws', sessionToken: 'token' };
  const document = { getElementById: () => ({ classList: { add() {}, remove() {} } }) };
  function updateConnectionState() {}
  function setTimeout() {}
  function handleServerMessage(message) { if (message.type === 'status') transport.accept(message); }
  ${constant('transport')}
  transport.connect();
  listeners.open();
  receive({ type: 'authenticated' });
  sent.length = 0;`;

/**
 * The editor's artboards as the page wires them, on the context's `document`, `window` and `URL`; `breakpoints` is
 * source text. The layer tree, a field being typed in and toasts are left out.
 */
export const servedArtboards = (breakpoints = 'null') => `
  ${declarations('previewWidths', 'breakpointMinWidth', 'artboardFrameWidth', 'previewTargetFrames', 'previewFrameOrigin', 'readArtboardLayout', 'createArtboards')}
  ${constant('MAX_ROUTE_ARTBOARDS')}
  const artboards = ((page, __glideBoot, showToast, commitFocusedField, syncArtboardLayerFlags, syncArtboardLayersAfterRender) => {
    const document = { getElementById: id => page.getElementById(id) || { addEventListener() {}, querySelectorAll: () => [] } };
    ${constant('artboards')}
    return artboards;
  })(document, { appBase: '', artboardLayoutKey: 'layout' }, () => {}, () => {}, () => {}, () => {});
  ${constant('homePreview')}
  artboards.setBreakpoints(${breakpoints});`;

/** The editor's staging as the page wires it, with a stand-in Apply bar. The context supplies what else the wiring reads. */
export const servedStaging = () => `
  ${declarations('isStale', 'createStaging')}
  ${constant('STRUCTURAL_TYPES')}
  const stagingBar = {};
  const staging = ((document, studioShell) => { ${constant('staging')} return staging; })(
    { getElementById: id => stagingBar[id] ||= { style: {}, textContent: '' } }, null);`;

/**
 * `servedStaging` with a stand-in transport and page. `saves()` is what Apply would send now, as [line, hash, version],
 * and `shown()` is what the artboards preview, as [source, ...properties].
 */
export const stagingAlone = () => `
  const applied = [], previews = [], crypto = { randomUUID: () => 'id' };
  const transport = { isOpen: () => true, send(message) { applied.push(message); } };
  function showToast() {}
  const artboards = { post(message) { previews.push(message); }, breakpoints: () => null };
  ${declarations('createMutationScope', 'breakpointMinWidth')}
  const mutationScope = createMutationScope(() => ({}));
  ${servedStaging()}
  const saves = () => {
    applied.length = 0;
    staging.apply();
    applied.forEach(message => staging.rejected(message.batchId));
    return applied.flatMap(message => message.edits.map(edit => [edit.line, edit.hash, edit.expectedDigest]));
  };
  const shown = () => {
    previews.length = 0;
    staging.reconcile();
    return previews.filter(message => message.styles).map(message => [message.sourceId, ...Object.keys(message.styles)]);
  };`;

function listenerCall(type: string, marker: string) {
  const { script, nodes } = editorScript();
  const calls = nodes.filter(node => (node.type === 'CallExpression' || node.type === 'OptionalCallExpression')
    && node.callee.property?.name === 'addEventListener' && node.arguments[0]?.value === type
    && script.slice(node.arguments[1].start, node.arguments[1].end).includes(marker));
  expect(calls, `${type} listener that mentions ${marker}`).toHaveLength(1);
  return { script, call: calls[0] };
}

/** The callback the editor passes to addEventListener(type, callback) whose body mentions marker. */
export function listener(type: string, marker: string): string {
  const { script, call } = listenerCall(type, marker);
  return script.slice(call.arguments[1].start, call.arguments[1].end);
}

/** The whole target.addEventListener(type, callback) call, so running it also finds the target. */
export function registration(type: string, marker: string): string {
  const { script, call } = listenerCall(type, marker);
  return script.slice(call.start, call.end);
}

/** Evaluate editor source with only the given globals in scope; returns its last expression. */
export function run(source: string, globals: Record<string, unknown>) {
  return vm.runInNewContext(source, globals);
}

/** Elements and their decoded attributes in an HTML fragment, as a browser would parse them. */
export function parsedMarkup(html: string) {
  const elements: Array<{ name: string; attributes: Record<string, string> }> = [];
  const walk = (nodes: any[]) => nodes.forEach(node => {
    if (node.type === 'tag' || node.type === 'script' || node.type === 'style') elements.push({ name: node.name, attributes: node.attribs });
    if (node.children) walk(node.children);
  });
  walk(parseDOM(html));
  return elements;
}

/** A stand-in DOM element that keeps what the editor writes to it and the listeners it adds. */
export function fakeElement(): any {
  const listeners: Record<string, Array<(event: unknown) => void>> = {};
  let queried = { html: '', found: new Map<string, unknown>() };
  const classes = new Set<string>();
  const element = {
    innerHTML: '', textContent: '', className: '', title: '', tabIndex: 0, children: [] as unknown[],
    style: {} as Record<string, string>, dataset: {} as Record<string, string>,
    classList: {
      add: (...names: string[]) => names.forEach(name => classes.add(name)),
      remove: (...names: string[]) => names.forEach(name => classes.delete(name)),
      toggle: (name: string) => (classes.has(name) ? classes.delete(name) : classes.add(name)),
      contains: (name: string) => classes.has(name),
    },
    setAttribute() {},
    addEventListener(type: string, callback: (event: unknown) => void) { (listeners[type] ??= []).push(callback); },
    dispatch(type: string) { (listeners[type] ?? []).forEach(callback => callback({ stopPropagation() {}, preventDefault() {}, target: element })); },
    // Finds only what the element's innerHTML renders, and returns the same element on every call.
    querySelector(selector: string) {
      const match = /^([a-z][\w-]*)?((?:\.[\w-]+)*)$/i.exec(selector);
      if (!match) throw new Error(`fakeElement cannot match ${selector}`);
      if (queried.html !== element.innerHTML) queried = { html: element.innerHTML, found: new Map() };
      if (!queried.found.has(selector)) {
        const [, tag, classPart] = match;
        const wanted = classPart.split('.').filter(Boolean);
        const rendered = parsedMarkup(element.innerHTML).some(({ name, attributes }) =>
          (!tag || name === tag) && wanted.every(className => (attributes.class ?? '').split(/\s+/).includes(className)));
        queried.found.set(selector, rendered ? fakeElement() : null);
      }
      return queried.found.get(selector);
    },
    appendChild(child: unknown) { element.children.push(child); return child; },
    append(...children: unknown[]) { element.children.push(...children); },
  };
  return element;
}

// Every editor function that sends an edit to the server, which writes it into a source file.
const sourceWriters = ['sendAnimation', 'sendEdit', 'sendLayerTextEdit', 'sendMultiClassChange',
  'sendPositionChange', 'sendStyleChange', 'sendStylePropsChange', 'sendThemeEdit'];

/** Render the Layers panel with the real renderLayersTree, recording every write it attempts. */
export function renderLayers(tree: object[]) {
  const writes: unknown[][] = [];
  const posted: any[] = [];
  const created: any[] = [];
  const byId: Record<string, unknown> = { 'layers-list': fakeElement(), 'layer-count': fakeElement() };
  const page = { contentWindow: { postMessage: (message: unknown) => posted.push(message) } };
  const separation = createLayerSeparation(null);
  const globals: Record<string, unknown> = {
    document: {
      getElementById: (id: string) => byId[id] ?? null,
      createElement: () => { const element = fakeElement(); created.push(element); return element; },
      querySelectorAll: () => [],
    },
    transport: { isOpen: () => true, send: (message: object) => writes.push(['transport.send', message]) },
    layerSeparation: separation,
    layerTree: null, currentFile: 'src/App.tsx', selectedSources: [],
    componentRootSources: new Set(), expandedNodeIds: new Set(), expandedArtboards: new Set(['home']),
    artboardTrees: new Map(), selectionSnapshots: new Map(),
    artboards: { width: () => 800, specs: () => [] }, primaryPreview: () => page, homePreview: () => page,
    convertNodeIdToSource: (id: string) => id, isGroupNode: () => false, isSourceSelected: () => false,
    getLayerIconSVG: () => '', pixelIcons: { render: () => '' },
  };
  for (const name of sourceWriters) globals[name] = (...args: unknown[]) => writes.push([name, ...args]);
  run(`${declarations('escapeHtml', 'artboardKeyForFrame', 'syncArtboardLayerFlags', 'renderLayersTree')}
renderLayersTree(tree);`, { ...globals, tree });
  // A click re-renders the panel, so the last row with an id is the one on screen.
  const row = (id: string) => created.findLast(element => element.className === 'layer-item' && element.dataset.nodeId === id);
  return { row, elements: created, writes, posted, separation };
}
