import vm from 'node:vm';
import { parse } from '@babel/parser';
import { afterEach, describe, expect, test, vi } from 'vitest';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { buildBridgeScript, glideSourceStamping } from '../../packages/vite-plugin/src/index.js';
import { getEditorHTML } from '../../packages/overlay/src/editor-html.js';
import { createEditScope } from '../../packages/overlay/src/edit-scope.js';
import { createSourceMapping } from '../../packages/overlay/src/source-mapping.js';
import { createMutationScope } from '../../packages/overlay/src/mutation-scope.js';
import { DEFAULT_CONFIG } from '../../packages/core/src/index.js';
import type { CssClassScope, SourceChange } from '../../packages/core/src/protocol.js';
import { servedHistory, servedStaging, servedTransport, stagingAlone } from './editor-script.js';
import { closeTestProjects, request, startTestProject } from './server-fixture.js';
import { contentDigest } from '../../packages/server/src/source-document.js';

afterEach(closeTestProjects);

/** Function declarations from a served script, by name. */
function functions(script: string, names: string[]): string {
  const ast = parse(script);
  const found: string[] = [];
  const walk = (node: any) => {
    if (!node || typeof node !== 'object') return;
    if (node.type === 'FunctionDeclaration' && names.includes(node.id?.name)) found.push(script.slice(node.start, node.end));
    for (const value of Object.values(node)) Array.isArray(value) ? value.forEach(walk) : walk(value);
  };
  walk(ast);
  expect(found).toHaveLength(names.length);
  return found.join('\n');
}

test('with a production build of React, the bridge reports the components whose root is the selection', () => {
  const script = buildBridgeScript(DEFAULT_CONFIG.sourceAttribute, DEFAULT_CONFIG.hoverAttribute,
    DEFAULT_CONFIG.selectedAttribute, DEFAULT_CONFIG.snapThresholdPx);
  const context = vm.createContext({});
  vm.runInContext(functions(script, ['glideComponentName', 'glideCurrentFiber', 'glideRootElement', 'glideOwners']), context);
  // <Page><div><IconButton id="c" /></div></Page>, where IconButton renders <Button size="lg"> and Button a <button>.
  const el: any = {};
  const host: any = { type: 'button', stateNode: el, memoizedProps: {} };
  const button: any = { type: function Button() {}, child: host,
    memoizedProps: { size: 'lg', id: 'c', onClick() {}, 'data-gl-source': 'src/Button.tsx:6:10' } };
  const memo: any = { type: { type: button.type }, child: button, memoizedProps: button.memoizedProps };
  const icon: any = { type: { render: function IconButton() {} }, child: memo,
    memoizedProps: { id: 'c', 'data-gl-source': 'src/main.tsx:8:7' } };
  const wrapper: any = { type: 'div', stateNode: {}, memoizedProps: {} };
  const page: any = { type: function Page() {}, child: wrapper, memoizedProps: { 'data-gl-source': 'src/main.tsx:12:1' } };
  host.return = memo; memo.return = button; button.return = icon; icon.return = wrapper; wrapper.return = page;
  el.__reactFiber$abc = host;
  // A memo wrapper repeats its child's props; the repeated usage is reported once.
  expect(JSON.parse(JSON.stringify(vm.runInContext('glideOwners', context)(el)))).toEqual([
    { name: 'Button', source: 'src/Button.tsx:6:10', props: { size: 'lg', id: 'c' }, root: true },
    { name: 'IconButton', source: 'src/main.tsx:8:7', props: { id: 'c' }, root: true },
  ]);
  expect(vm.runInContext('glideOwners', context)({})).toEqual([]);
});

test('with a development build, the bridge reports the component that holds an inner element', () => {
  const script = buildBridgeScript(DEFAULT_CONFIG.sourceAttribute, DEFAULT_CONFIG.hoverAttribute,
    DEFAULT_CONFIG.selectedAttribute, DEFAULT_CONFIG.snapThresholdPx);
  const context = vm.createContext({});
  vm.runInContext(functions(script, ['glideComponentName', 'glideCurrentFiber', 'glideRootElement', 'glideOwners']), context);
  const owners = (el: any) => JSON.parse(JSON.stringify(vm.runInContext('glideOwners', context)(el)));
  // Page renders <Panel><em /></Panel>; Panel renders <Field />; Field renders <label><input /></label>.
  const label: any = {}, input: any = {}, em: any = {};
  const labelHost: any = { type: 'label', stateNode: label };
  const page: any = { type: function Page() {}, child: { type: 'main', stateNode: {} }, _debugOwner: null,
    memoizedProps: { 'data-gl-source': 'src/main.tsx:4:3' } };
  const panel: any = { type: function Panel() {}, _debugOwner: page, memoizedProps: { 'data-gl-source': 'src/Page.tsx:7:5' } };
  const field: any = { type: function Field() {}, child: labelHost, _debugOwner: panel,
    memoizedProps: { label: 'Name', 'data-gl-source': 'src/Panel.tsx:3:10' } };
  panel.child = field;
  input.__reactFiber$abc = { type: 'input', stateNode: input, return: labelHost, _debugOwner: field };
  // Panel has the same root as Field, so a className can reach the input through it. Page has another root.
  expect(owners(input)).toEqual([
    { name: 'Field', source: 'src/Panel.tsx:3:10', props: { label: 'Name' }, root: false },
    { name: 'Panel', source: 'src/Page.tsx:7:5', props: {}, root: false },
  ]);
  label.__reactFiber$abc = { ...labelHost, return: field, _debugOwner: field };
  expect(owners(label).map((owner: any) => [owner.name, owner.root])).toEqual([['Field', true], ['Panel', true]]);
  // An element that Page passes to Panel as a child is in Page's definition, not in Panel's.
  em.__reactFiber$abc = { type: 'em', stateNode: em, return: field, _debugOwner: page };
  expect(owners(em)).toEqual([{ name: 'Page', source: 'src/main.tsx:4:3', props: {}, root: false }]);
  // A component that library code created has no usage in source.
  delete field.memoizedProps['data-gl-source'];
  expect(owners(input)).toEqual([]);
});

test.each(['development', 'production'])('with a %s build, the bridge reads a usage from the tree React shows now', build => {
  const script = buildBridgeScript(DEFAULT_CONFIG.sourceAttribute, DEFAULT_CONFIG.hoverAttribute,
    DEFAULT_CONFIG.selectedAttribute, DEFAULT_CONFIG.snapThresholdPx);
  const context = vm.createContext({});
  vm.runInContext(functions(script, ['glideComponentName', 'glideCurrentFiber', 'glideRootElement', 'glideOwners']), context);
  // React keeps two trees and swaps them when it renders. The element keeps pointing into the one it was created with.
  const el: any = {}, container: any = {};
  const tree = (line: number) => {
    const root: any = { stateNode: container }, nav: any = { type: 'nav', return: root };
    const card: any = { type: function Card() {}, return: root, memoizedProps: { 'data-gl-source': `src/App.tsx:${line}:3` } };
    const host: any = { type: 'section', stateNode: el, return: card, memoizedProps: {}, ...(build === 'development' ? { _debugOwner: card } : {}) };
    root.child = nav; nav.sibling = card; card.child = host;
    return [root, nav, card, host];
  };
  const first = tree(9), second = tree(10);
  first.forEach((fiber, i) => { fiber.alternate = second[i]; second[i].alternate = fiber; });
  el.__reactFiber$abc = first[3];
  const usage = () => vm.runInContext('glideOwners', context)(el).map((owner: any) => owner.source);
  container.current = first[0];
  expect([...usage()]).toEqual(['src/App.tsx:9:3']);
  container.current = second[0];
  expect([...usage()]).toEqual(['src/App.tsx:10:3']);
  if (build === 'production') return;
  // Another component can create the element in a later render, when it is passed on as a child.
  second[3]._debugOwner = { ...second[2], alternate: null, memoizedProps: { 'data-gl-source': 'src/App.tsx:20:3' } };
  expect([...usage()]).toEqual(['src/App.tsx:20:3']);
});

test('an unstamped element sends at most eight bounded React frames, or a React 18 source', () => {
  const script = buildBridgeScript(DEFAULT_CONFIG.sourceAttribute, DEFAULT_CONFIG.hoverAttribute,
    DEFAULT_CONFIG.selectedAttribute, DEFAULT_CONFIG.snapThresholdPx);
  const context = vm.createContext({});
  vm.runInContext(functions(script, ['glideDebugHint']), context);
  const hint = (el: any) => vm.runInContext('glideDebugHint', context)(el);
  const lines = ['Error: react-stack-top-frame'];
  for (let index = 0; index < 9; index++) lines.push(`    at Frame${index} (http://127.0.0.1:5201/src/App.jsx:${index + 1}:1)`);
  lines.push('    at Huge (http://127.0.0.1:5201/' + 'a'.repeat(3000) + '.jsx:1:1)');
  const stackEl: any = { __reactFiber$abc: { _debugStack: { stack: lines.join('\n') } } };
  const frames = hint(stackEl).frames;
  expect(frames).toHaveLength(8);
  expect(frames[0]).toContain('Frame0');
  expect(frames.some((frame: string) => frame.includes('react-stack-top-frame'))).toBe(false);
  const stamped: any = { getAttribute: () => 'src/App.jsx:1:1', __reactFiber$abc: stackEl.__reactFiber$abc };
  expect(hint(stamped)).toBeNull();
  const sourceEl: any = { __reactFiber$abc: { _debugSource: { fileName: 'C:/app/src/App.jsx', lineNumber: 22, columnNumber: 5 } } };
  expect(hint(sourceEl)).toEqual({ fileName: 'C:/app/src/App.jsx', lineNumber: 22, columnNumber: 5 });
  const huge: any = { __reactFiber$abc: { _debugSource: { fileName: 'C:/' + 'b'.repeat(3000), lineNumber: 1, columnNumber: 1 } } };
  expect(hint(huge).fileName).toHaveLength(2048);
});

test('the page gets the external bridge script tag and the served endpoint delivers the script verbatim', async () => {
  const plugin: any = glideSourceStamping({ editor: false });
  await plugin.configResolved({ command: 'serve', root: os.tmpdir() });
  const page = '<html><head><title>App</title></head><body>x</body></html>';
  const html: string = plugin.transformIndexHtml.handler(page);
  expect(html).toBe('<html><head><script src="/__glide_bridge.js" data-glide-bridge="1"></script><title>App</title></head><body>x</body></html>');

  const middlewares: Array<(req: any, res: any, next: () => void) => void> = [];
  plugin.configureServer({
    middlewares: { use(fn: any) { middlewares.push(fn); } },
    config: { server: { port: 5173 }, logger: { info() {}, error() {} } },
  });
  let script = '';
  const res: any = { statusCode: 200, setHeader() { return this; }, removeHeader() {}, end(chunk?: any) { if (chunk) script = String(chunk); } };
  let idx = 0;
  const next = () => { if (idx < middlewares.length) middlewares[idx++]({ url: '/__glide_bridge.js', method: 'GET' }, res, next); };
  next();

  expect(script).toMatch(/["']__reactFiber\$["']/);
  expect(() => new vm.Script(script)).not.toThrow();
  expect(html.split('<title>').length).toBe(2);
});

function createScopeHarness(owners: any[], { tailwind = true } = {}) {
  const sourceMapping = createSourceMapping();
  const fileDigests = new Map<string, string>();
  const aliases: Array<{ canonical: string; alias: string }> = [];
  let currentFile = 'src/main.tsx';
  let selectedElement: any = { source: 'src/Button.tsx:3:10', owners };
  let representation = '';
  let socketOpen = true;
  const sent: any[] = [];
  const toasts: string[] = [];
  const elements: Record<string, any> = {
    'source-mapping-error': { hidden: false },
    'edit-scope-row': { style: { display: '' } },
    'edit-scope': {
      value: '',
      options: [] as any[],
      onchange: null as null | (() => void),
      replaceChildren(...options: any[]) { this.options = options; },
    },
  };
  const controller = createEditScope({
    dom: {
      row: elements['edit-scope-row'],
      select: elements['edit-scope'],
      mappingError: elements['source-mapping-error'],
      createOption: () => ({ value: '', textContent: '', disabled: false }),
    },
    getSelected: () => selectedElement,
    parseSource: source => sourceMapping.parse(source, currentFile),
    send: msg => {
      if (!socketOpen) return false;
      sent.push(msg);
      return true;
    },
    setDigest: (file, digest) => fileDigests.set(file.replace(/\\/g, '/'), digest),
    registerAlias: (canonical, alias) => aliases.push({ canonical, alias }),
    captureStyleFormat: () => createMutationScope(() => ({ authoringRepresentation: representation || undefined })).capture({ type: 'style' }).authoringRepresentation,
    hasTailwind: () => tailwind,
    showToast: (_kind, message) => toasts.push(message),
  });
  return {
    controller,
    fileDigests,
    aliases,
    sent,
    toasts,
    elements,
    setSelected: (next: any) => { selectedElement = next; },
    setRepresentation: (next: string) => { representation = next; },
    setSocketOpen: (next: boolean) => { socketOpen = next; },
    setCurrentFile: (next: string) => { currentFile = next; },
  };
}

const OWNERS = [
  { name: 'Button', source: 'src/Button.tsx:6:10', props: { size: 'lg' } },
  { name: 'IconButton', source: 'src/main.tsx:8:7', props: {} },
];

test('the editor asks for scopes and defaults to the outermost usage that reaches the element', () => {
  const h = createScopeHarness(OWNERS);
  h.controller.request();
  expect(h.sent).toEqual([{ type: 'inspect-scopes', requestId: 1, levels: [
    { file: 'src/Button.tsx', line: 3, column: 10 },
    { file: 'src/Button.tsx', line: 6, column: 10, name: 'Button', props: { size: 'lg' } },
    { file: 'src/main.tsx', line: 8, column: 7, name: 'IconButton', props: {} },
  ] }]);
  h.controller.accept({
    type: 'edit-scopes', requestId: 1, success: true, forwards: [true, true],
    variants: [{ group: 'size', option: 'lg', definition: 'buttonVariants', shared: true }],
    files: [{ file: 'src/main.tsx', canonicalFile: '/repo/src/main.tsx', relativeFile: 'src/main.tsx', digest: 'd1' }],
  });
  const options = h.elements['edit-scope'].options.map((option: any) => option.textContent);
  expect(options).toEqual([
    'Every <Button> · Button.tsx:3',
    'Every <IconButton> · Button.tsx:6',
    'This <IconButton> · main.tsx:8',
    'Every <Button size="lg"> · all buttonVariants users',
  ]);
  expect(h.elements['edit-scope'].value).toBe('2');
  expect(h.fileDigests.get('src/main.tsx')).toBe('d1');
  expect(h.aliases).toContainEqual({ canonical: '/repo/src/main.tsx', alias: 'src/main.tsx' });
  // Class edits follow the scope; text edits and inline styles do not.
  expect(h.controller.route('src/Button.tsx:3:10', { type: 'class', property: 'padding', value: 16 }))
    .toEqual({ source: 'src/main.tsx:8:7', change: { type: 'class', property: 'padding', value: 16 } });
  expect(h.controller.route('src/Button.tsx:3:10', { type: 'style', value: { color: 'red' } })!.change)
    .toEqual({ type: 'style', value: { color: 'red' }, authoringRepresentation: 'tailwind' });
  expect(h.controller.route('src/Button.tsx:3:10', { type: 'text', value: 'Go' })!.source).toBe('src/Button.tsx:3:10');
  expect(h.controller.route('src/Button.tsx:3:10', { type: 'class', property: 'width', value: 4, authoringRepresentation: 'inline' })).toBeNull();
  expect(h.toasts[0]).toContain('Inline styles cannot target this scope');
  h.elements['edit-scope'].value = '3';
  h.elements['edit-scope'].onchange();
  expect(h.controller.route('src/Button.tsx:3:10', { type: 'class', property: 'padding', value: 16 }))
    .toEqual({
      source: 'src/Button.tsx:3:10',
      change: {
        type: 'class',
        property: 'padding',
        value: 16,
        classTarget: { kind: 'cva-variant', definition: 'buttonVariants', group: 'size', option: 'lg' },
        variant: { group: 'size', option: 'lg' },
      },
    });
});

test('a usage the className does not reach is shown but cannot be chosen', () => {
  const h = createScopeHarness(OWNERS);
  h.controller.request();
  h.controller.accept({ type: 'edit-scopes', requestId: 1, success: true, forwards: [true, false], variants: [], files: [] });
  const options = h.elements['edit-scope'].options;
  expect(options[2]).toMatchObject({ disabled: true, textContent: 'This <IconButton> · main.tsx:8 (not passed down)',
    title: '<IconButton> does not pass className to the element inside it' });
  expect(h.elements['edit-scope'].value).toBe('1');
  // A stale reply for an earlier selection is ignored.
  h.controller.accept({ type: 'edit-scopes', requestId: 0, success: true, forwards: [], variants: [], files: [] });
  expect(h.elements['edit-scope'].value).toBe('1');
});

test('an inner element gets the picker only when a usage or a variant can reach it', () => {
  const h = createScopeHarness([{ name: 'Field', source: 'src/main.tsx:8:7', props: {}, root: false }]);
  h.controller.request();
  h.controller.accept({ type: 'edit-scopes', requestId: 1, success: true, forwards: [false], variants: [], files: [] });
  expect(h.controller.current()).toBeNull();
  expect(h.elements['edit-scope-row'].style.display).toBe('none');
  h.controller.accept({ type: 'edit-scopes', requestId: 1, success: true, forwards: [true], variants: [], files: [] });
  expect(h.elements['edit-scope'].options.map((option: any) => option.textContent))
    .toEqual(['Every <Field> · Button.tsx:3', 'This <Field> · main.tsx:8']);
  expect(h.controller.route('src/Button.tsx:3:10', { type: 'class', property: 'padding', value: 16 })!.source).toBe('src/main.tsx:8:7');
});

test('a re-reported selection keeps its chosen scope; another selection never uses it', () => {
  const h = createScopeHarness(OWNERS);
  const accept = (id: number) => h.controller.accept({ type: 'edit-scopes', requestId: id, success: true, forwards: [true, true], variants: [], files: [] });
  const target = (source: string) => h.controller.route(source, { type: 'class', property: 'padding', value: 16 })!.source;
  h.controller.request();
  accept(1);
  h.elements['edit-scope'].value = '1';
  h.elements['edit-scope'].onchange();
  // Scroll and resize re-report the same element with the same owners.
  h.setSelected({ source: 'src/Button.tsx:3:10', owners: OWNERS });
  h.controller.request();
  expect(h.sent.length).toBe(1);
  expect(target('src/Button.tsx:3:10')).toBe('src/Button.tsx:6:10');
  // Shift-deselecting leaves another element selected without a new report.
  h.setSelected({ source: 'src/Card.tsx:2:3' });
  expect(target('src/Card.tsx:2:3')).toBe('src/Card.tsx:2:3');
  // A reply for a selection that has since been reset is ignored.
  h.setSelected({ source: 'src/Button.tsx:3:10', owners: OWNERS.slice(0, 1) });
  h.controller.request();
  h.controller.reset();
  expect(h.sent[1].requestId).toBe(2);
  accept(2);
  expect(h.controller.current()).toBeNull();
  expect(h.elements['edit-scope-row'].style.display).toBe('none');
});

test('remap updates active editScope element, target source, and editScopeKey after coordinates shift', () => {
  const h = createScopeHarness(OWNERS);
  h.controller.request();
  h.controller.accept({ type: 'edit-scopes', requestId: 1, success: true, forwards: [true, true], variants: [], files: [] });
  const shift = (src: string) => src === 'src/Button.tsx:3:10' ? 'src/Button.tsx:5:12'
    : src === 'src/main.tsx:8:7' ? 'src/main.tsx:10:9' : src;
  h.setSelected({
    source: shift('src/Button.tsx:3:10'),
    owners: OWNERS.map(owner => ({ ...owner, source: shift(owner.source) })),
  });
  h.controller.remap(shift);
  expect(h.controller.route('src/Button.tsx:5:12', { type: 'class', property: 'padding', value: 16 }))
    .toEqual({ source: 'src/main.tsx:10:9', change: { type: 'class', property: 'padding', value: 16 } });
  // Re-reporting at shifted coordinates keeps the existing scope without a redundant inspect-scopes request.
  h.controller.request();
  expect(h.sent).toHaveLength(1);
});

test('scoped edits still route to usage after save hash remap and unhashed re-render', () => {
  const h = createScopeHarness(OWNERS);
  const mapping = createSourceMapping();
  h.controller.request();
  h.controller.accept({ type: 'edit-scopes', requestId: 1, success: true, forwards: [true, true], variants: [], files: [] });
  expect(h.elements['edit-scope'].options[2].textContent).toBe('This <IconButton> · main.tsx:8');
  h.elements['edit-scope'].value = '2';
  h.elements['edit-scope'].onchange();

  const remaps = [{ oldSourceId: 'src/Button.tsx:3:10', oldHash: '', newHash: 'beef0001', newCoordinates: { line: 3, column: 10 } }];
  const remap = (src: string) => mapping.remap(src, remaps, 'src/main.tsx');
  const remappedSource = remap('src/Button.tsx:3:10');
  expect(remappedSource).toBe('src/Button.tsx:3:10:beef0001');
  h.setSelected({
    source: remappedSource,
    owners: OWNERS.map(owner => ({ ...owner, source: remap(owner.source) })),
  });
  h.controller.remap(remap);
  expect(h.controller.route(remappedSource, { type: 'class', property: 'padding', value: 16 }))
    .toEqual({ source: 'src/main.tsx:8:7', change: { type: 'class', property: 'padding', value: 16 } });

  // Simulate re-render reporting the plain unhashed stamp with original owners.
  h.setSelected({ source: 'src/Button.tsx:3:10', owners: OWNERS });
  h.controller.request();
  expect(h.sent).toHaveLength(1);
  expect(h.controller.route('src/Button.tsx:3:10', { type: 'class', property: 'padding', value: 16 }))
    .toEqual({ source: 'src/main.tsx:8:7', change: { type: 'class', property: 'padding', value: 16 } });

  // Same-element scope ("Every <Button>") with a hashed editScope.source still matches unhashed source on inline edits.
  h.elements['edit-scope'].value = '0';
  h.elements['edit-scope'].onchange();
  expect(h.controller.route('src/Button.tsx:3:10', { type: 'class', property: 'width', value: 4, authoringRepresentation: 'inline' }))
    .toEqual({ source: 'src/Button.tsx:3:10', change: { type: 'class', property: 'width', value: 4, authoringRepresentation: 'inline' } });
  expect(h.toasts).toHaveLength(0);
});

test('quick style changes carry the format, so Inline is refused for a usage scope', () => {
  const script = getEditorHTML().match(/<script>\s*([\s\S]*?)<\/script>/)![1];
  const context = vm.createContext({ createSourceMapping, createMutationScope, createEditScope, owners: OWNERS });
  vm.runInContext(`
    const sourceMapping = createSourceMapping(), sourceFileAliases = new Map(), fileDigests = new Map();
    let currentFile = 'src/main.tsx';
    let representation = '', stagingModeActive = false;
    const mutationScope = createMutationScope(() => ({ authoringRepresentation: representation || undefined }));
    let selectedElement = { source: 'src/Button.tsx:3:10', owners };
    const sent = [], toasts = [];
    const transport = { isOpen: () => true, send(message) { sent.push(message); } };
    const elements = { 'source-mapping-error': { hidden: false }, 'edit-scope-row': { style: {} }, 'edit-scope': { value: '', options: [],
      replaceChildren(...options) { this.options = options; } } };
    const document = { getElementById: id => elements[id], createElement: () => ({}) };
    function showToast(kind, message) { toasts.push(message); }
    ${functions(script, ['normalizePathSlash', 'sameSourceFile', 'parseSource'])}
    const editScopeController = createEditScope({
      dom: {
        row: elements['edit-scope-row'],
        select: elements['edit-scope'],
        mappingError: elements['source-mapping-error'],
        createOption: () => ({ value: '', textContent: '', disabled: false }),
      },
      getSelected: () => selectedElement,
      parseSource: source => parseSource(source),
      send: message => { transport.send(message); return true; },
      setDigest: (file, digest) => fileDigests.set(normalizePathSlash(file), digest),
      registerAlias: () => {},
      captureStyleFormat: () => mutationScope.capture({ type: 'style' }).authoringRepresentation,
      hasTailwind: () => true,
      showToast: (kind, message) => showToast(kind, message),
    });
    ${functions(script, ['requestEditScopes', 'resetEditScope', 'acceptEditScopes', 'scopedEdit', 'sendStyleChange'])}
  `, context);
  vm.runInContext('requestEditScopes()', context);
  vm.runInContext(`acceptEditScopes({ type: 'edit-scopes', requestId: 1, success: true, forwards: [true, true], variants: [], files: [] })`, context);
  vm.runInContext('representation = "inline"; sendStyleChange("src/Button.tsx:3:10", "padding", "16px")', context);
  expect(vm.runInContext('sent.length', context)).toBe(1);
  expect(vm.runInContext('toasts[0]', context)).toContain('Inline styles cannot target this scope');
  vm.runInContext('representation = ""; sendStyleChange("src/Button.tsx:3:10", "padding", "16px")', context);
  expect(vm.runInContext('sent[1]', context)).toMatchObject({ type: 'edit', file: 'src/main.tsx', line: 8, column: 7,
    change: { type: 'class', property: 'padding', value: '16px' } });
});

test('with Inline styles the picker defaults to every instance, and it replaces the shared-source warning', () => {
  const h = createScopeHarness(OWNERS);
  h.setRepresentation('inline');
  h.controller.request();
  h.controller.accept({ type: 'edit-scopes', requestId: 1, success: true, forwards: [true, true], variants: [], files: [] });
  expect(h.elements['edit-scope'].value).toBe('0');
  expect(h.controller.route('src/Button.tsx:3:10', { type: 'class', property: 'padding', value: 16, authoringRepresentation: 'inline' }))
    .toEqual({ source: 'src/Button.tsx:3:10', change: { type: 'class', property: 'padding', value: 16, authoringRepresentation: 'inline' } });
  expect(h.toasts.length).toBe(0);
  expect(h.elements['source-mapping-error'].hidden).toBe(true);
});

describe('an element with a CSS Modules class', () => {
  const ELEMENT = 'src/Button.tsx:3:10', FILE = 'src/Button.module.css';
  const target = { classTarget: { kind: 'css-class', className: 'button' } };
  function withClass({ owners = [] as typeof OWNERS, representation = '', tailwind = true, cssClass = { className: 'button', file: FILE, uses: 3 } as CssClassScope } = {}) {
    const h = createScopeHarness(owners, { tailwind });
    h.setRepresentation(representation);
    h.controller.request();
    h.controller.accept({ type: 'edit-scopes', requestId: 1, success: true, forwards: owners.map(() => true), variants: [], cvaScopes: [], cssClass,
      files: [{ file: FILE, canonicalFile: '/repo/' + FILE, relativeFile: FILE, digest: 'c1' }] });
    return { ...h, labels: () => h.elements['edit-scope'].options.map((option: { textContent: string }) => option.textContent), chosen: () => h.elements['edit-scope'].value };
  }

  test('style edits go into its rule, and the picker says who shares it', () => {
    const h = withClass({ owners: OWNERS });
    expect(h.labels().at(-1)).toBe('.button · Button.module.css · 3 elements');
    expect(h.chosen()).toBe('3');
    expect(h.fileDigests.get(FILE)).toBe('c1');
    expect(h.controller.route(ELEMENT, { type: 'style', value: { color: 'red' } })).toEqual({ source: ELEMENT, change: { type: 'style', value: { color: 'red' }, ...target }, sideEffectFiles: [FILE] });
    expect(h.controller.route(ELEMENT, { type: 'text', value: 'Go' })).toEqual({ source: ELEMENT, change: { type: 'text', value: 'Go' } });
    expect(withClass({ cssClass: { className: 'button', file: FILE, uses: 1 } }).labels()).toEqual(['This element · Button.tsx:3', '.button · Button.module.css · 1 element']);
    expect(withClass({ cssClass: { className: 'button', file: FILE, uses: 2, more: true } }).labels()[1]).toBe('.button · Button.module.css · 2+ elements');
  });

  test.each([{ type: 'class', property: 'className', value: 'p-4' }, { type: 'class', property: 'marginTop', value: '+=1px' }, { type: 'style', value: { viewTransitionName: 'hero' } },
    { type: 'multi-class', value: { transitionDuration: '200ms', transitionProperty: 'all' } }])('what belongs to one element stays on it: %j', change => {
    expect(withClass().controller.route(ELEMENT, change)).toEqual({ source: ELEMENT, change });
  });

  test('a format that the user chose wins, and without Tailwind Inline is not a choice', () => {
    expect(withClass({ representation: 'tailwind' }).chosen()).toBe('0');
    expect(withClass({ representation: 'inline' }).chosen()).toBe('0');
    const plain = withClass({ representation: 'inline', tailwind: false });
    expect(plain.chosen()).toBe('1');
    expect(plain.controller.route(ELEMENT, { type: 'class', property: 'color', value: 'red', authoringRepresentation: 'inline' })!.change).toEqual({ type: 'class', property: 'color', value: 'red', ...target });
    expect(plain.toasts).toEqual([]);
    // Glide does not find Tailwind from a CDN script, so the user says so.
    expect(withClass({ representation: 'tailwind', tailwind: false }).chosen()).toBe('0');
    const h = withClass();
    h.setRepresentation('tailwind');
    h.controller.formatChanged();
    expect([h.chosen(), h.controller.current()!.classTarget]).toEqual(['0', undefined]);
    h.setRepresentation('');
    h.controller.formatChanged();
    expect(h.chosen()).toBe('1');
  });

  test('changing the format keeps a scope that was chosen without such a class', () => {
    const h = createScopeHarness(OWNERS);
    h.controller.request();
    h.controller.accept({ type: 'edit-scopes', requestId: 1, success: true, forwards: [true, true], variants: [], files: [] });
    h.elements['edit-scope'].value = '1';
    h.elements['edit-scope'].onchange();
    h.controller.formatChanged();
    expect(h.elements['edit-scope'].value).toBe('1');
  });

  test('a class that cannot be edited says why', () => {
    const h = withClass({ cssClass: { disabledReason: 'This element has more than one CSS Modules class' } });
    expect(h.labels()[1]).toBe('CSS class (This element has more than one CSS Modules class)');
    expect([h.chosen(), h.elements['edit-scope'].options[1].disabled]).toEqual(['0', true]);
  });

  test('staged edits for the class and for the element are kept apart', () => {
    const scope = createMutationScope(() => ({}));
    expect(scope.key({ type: 'class', ...target } as SourceChange, 'color')).not.toBe(scope.key({ type: 'class' }, 'color'));
    expect(scope.key({ type: 'class', ...target } as SourceChange, 'color')).not.toBe(scope.key({ type: 'class', classTarget: { kind: 'css-class', className: 'x' } } as SourceChange, 'color'));
  });
});

test('JSX is stamped with the configured source attribute, which the served bridge reads', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'glide-attr-'));
  try {
    fs.writeFileSync(path.join(root, 'glide.config.json'), JSON.stringify({ sourceAttribute: 'data-src' }));
    const plugin: any = glideSourceStamping({ editor: false });
    await plugin.configResolved({ command: 'serve', root });
    const middlewares: Array<(req: any, res: any, next: () => void) => void> = [];
    plugin.configureServer({
      middlewares: { use(fn: any) { middlewares.push(fn); } },
      config: { server: { port: 5173 }, logger: { info() {}, error() {} } },
    });
    let servedBridge = '';
    const res: any = { statusCode: 200, setHeader() { return this; }, removeHeader() {}, end(chunk?: any) { if (chunk) servedBridge = String(chunk); } };
    let idx = 0;
    const next = () => { if (idx < middlewares.length) middlewares[idx++]({ url: '/__glide_bridge.js', method: 'GET' }, res, next); };
    next();
    expect(servedBridge).toMatch(/props\[['"]data-src['"]\]/);
    const stamped = plugin.transform.handler('export const App = () => <Button size="lg" />;', path.join(root, 'App.tsx')).code;
    expect(stamped).toMatch(/<Button size="lg" data-src="App\.tsx:1:26" \/>/);
    expect(stamped).not.toContain('data-gl-source');
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
}, 15000);

test('the server reports className forwarding, active variants and digests across files', async () => {
  const button = `import { cva } from "class-variance-authority"
const buttonVariants = cva("rounded", { variants: { size: { sm: "h-8", lg: "h-10" } }, defaultVariants: { size: "sm" } })
export function Button({ className, size, ...props }: any) {
  return <button className={buttonVariants({ size, className })} {...props} />
}
export function Hero() {
  return <section className="p-8" />
}
`;
  const project = await startTestProject('import { Button, Hero } from "./Button";\nexport const App = () => <main><Button size="lg" /><Hero /></main>;\n');
  project.write('Button.tsx', button);
  const client = await project.connect();
  const level = (file: string, marker: string, extra = {}) => {
    const code = project.read(file);
    const before = code.slice(0, code.indexOf(marker)).split('\n');
    return { file, line: before.length, column: before[before.length - 1].length + 1, ...extra };
  };
  const reply = await request(client, { type: 'inspect-scopes', requestId: 7, levels: [
    level('Button.tsx', '<button'), level('App.tsx', '<Button', { name: 'Button', props: { size: 'lg' } })] }, 'edit-scopes');
  expect(reply).toMatchObject({ requestId: 7, success: true, forwards: [true],
    variants: [{ group: 'size', option: 'lg', definition: 'buttonVariants', shared: false }] });
  expect(reply.files).toEqual([
    expect.objectContaining({ file: 'Button.tsx', relativeFile: 'Button.tsx', canonicalFile: expect.stringContaining('Button.tsx') }),
    expect.objectContaining({ file: 'App.tsx', relativeFile: 'App.tsx', canonicalFile: expect.stringContaining('App.tsx') }),
  ]);
  const dedup = await request(client, { type: 'inspect-scopes', requestId: 10, levels: [
    level('Button.tsx', '<button'), { ...level('./Button.tsx', '<Button', { name: 'Button', props: { size: 'lg' } }), file: './Button.tsx' }] }, 'edit-scopes');
  expect(dedup.files).toHaveLength(1);
  expect(dedup.files[0].aliases).toContain('./Button.tsx');
  const hero = await request(client, { type: 'inspect-scopes', requestId: 8, levels: [
    level('Button.tsx', '<section'), level('App.tsx', '<Hero', { name: 'Hero', props: {} })] }, 'edit-scopes');
  expect(hero).toMatchObject({ success: true, forwards: [false], variants: [] });
  // A component can set displayName to anything, and the page reports it as it is.
  const unnamed = await request(client, { type: 'inspect-scopes', requestId: 11, levels: [
    level('Button.tsx', '<button'), level('App.tsx', '<Button', { name: 42, props: { size: 'lg' } })] }, 'edit-scopes');
  expect(unnamed).toMatchObject({ requestId: 11, success: true, forwards: [true] });
  const outside = await request(client, { type: 'inspect-scopes', requestId: 9, levels: [
    { file: '../outside.tsx', line: 1, column: 1 }, level('App.tsx', '<Hero', { name: 'Hero' })] }, 'edit-scopes');
  expect(outside.success).toBe(false);
});

test('the server names the CSS Modules class of the element, its file and how many elements have it', async () => {
  const project = await startTestProject(`import styles from "./App.module.css";
import { Row } from "./Row";
export const App = () => <main className={styles.card}><Row /><b className={styles.gone} /><i className="p-2" /></main>;
`);
  project.write('App.module.css', '.card { color: red; }\n');
  project.write('Row.tsx', 'import s from "./App.module.css";\nexport const Row = ({ kind }: any) => <><p className={s.card} /><p className={s[kind]} /></>;\n');
  const client = await project.connect();
  const ask = (requestId: number, file: string, marker: string) => {
    const code = project.read(file), before = code.slice(0, code.indexOf(marker)).split('\n');
    return request(client, { type: 'inspect-scopes', requestId, levels: [{ file, line: before.length, column: before[before.length - 1].length + 1 }] }, 'edit-scopes');
  };
  const reply = await ask(1, 'App.tsx', '<main');
  expect(reply).toMatchObject({ success: true, cssClass: { className: 'card', file: 'App.module.css', uses: 2, more: true } });
  expect(reply.files).toContainEqual(expect.objectContaining({ file: 'App.module.css', digest: contentDigest(project.read('App.module.css')) }));
  expect((await ask(2, 'App.tsx', '<b')).cssClass).toEqual({ disabledReason: expect.stringContaining('.gone') });
  expect((await ask(3, 'Row.tsx', '<p className={s[')).cssClass).toEqual({ disabledReason: expect.stringContaining('Code decides') });
  expect(await ask(4, 'App.tsx', '<i')).not.toHaveProperty('cssClass');
  project.write('Row.tsx', 'import s from "./App.module.css";\nexport const Row = () => <><p className={s.card} /><u className={s.card} /></>;\n');
  let id = 5;
  await vi.waitFor(async () => expect((await ask(id++, 'App.tsx', '<main')).cssClass).toEqual({ className: 'card', file: 'App.module.css', uses: 3 }), 4000);
});

test('the server passes owner and root component names for nested definitions', async () => {
  const nested = `import { cva } from "class-variance-authority"
const badgeVariants = cva("rounded", { variants: { size: { sm: "h-6", lg: "h-10" } }, defaultVariants: { size: "sm" } })
export function Outer({ className, size }: any) {
  function Inner({ title }: any) {
    return <p data-t={title} className={className} />
  }
  function Card({ className: cardClass }: any) {
    const Box = () => <div className={cardClass} />;
    return Box();
  }
  const Chip = () => <span className={badgeVariants({ size })} />;
  return <section><Inner /><Card />{Chip()}</section>
}
`;
  const project = await startTestProject('import { Outer } from "./Nested";\nexport const App = () => <Outer size="lg" />;\n');
  project.write('Nested.tsx', nested);
  const client = await project.connect();
  const level = (file: string, marker: string, extra = {}) => {
    const code = project.read(file);
    const before = code.slice(0, code.indexOf(marker)).split('\n');
    return { file, line: before.length, column: before[before.length - 1].length + 1, ...extra };
  };

  // Nested Outer/Inner definitions with owners [{ name: 'Inner' }, { name: 'Outer' }]; forwards[0] follows Inner (false).
  const innerReply = await request(client, { type: 'inspect-scopes', requestId: 11, levels: [
    level('Nested.tsx', '<p'),
    level('Nested.tsx', '<Inner', { name: 'Inner', props: {} }),
    level('App.tsx', '<Outer', { name: 'Outer', props: {} }),
  ] }, 'edit-scopes');
  expect(innerReply).toMatchObject({ requestId: 11, success: true, forwards: [false, false] });

  // Card calls local Box(); passing owner name 'Card' skips Box and resolves forwarding on Card (true, vs false if undefined).
  const cardReply = await request(client, { type: 'inspect-scopes', requestId: 12, levels: [
    level('Nested.tsx', '<div'),
    level('Nested.tsx', '<Card', { name: 'Card', props: {} }),
    level('App.tsx', '<Outer', { name: 'Outer', props: {} }),
  ] }, 'edit-scopes');
  expect(cardReply).toMatchObject({ requestId: 12, success: true, forwards: [true, false] });

  // Outer calls local Chip(); passing root owner name 'Outer' resolves size="lg" (vs 'sm' default if undefined).
  const chipReply = await request(client, { type: 'inspect-scopes', requestId: 13, levels: [
    level('Nested.tsx', '<span'),
    level('App.tsx', '<Outer', { name: 'Outer', props: { size: 'lg' } }),
  ] }, 'edit-scopes');
  expect(chipReply).toMatchObject({
    requestId: 13,
    success: true,
    variants: [{ group: 'size', option: 'lg', definition: 'badgeVariants', shared: false }],
  });
});

test('WebSocket mutations forward sideEffectDigests, .mts/.cjs get-tree succeeds with workspace fallback, and .ts drift emits file-digest', async () => {
  const f = await startTestProject('export const App = () => <a href="/next">Go</a>;\n');
  fs.mkdirSync(path.join(f.root, 'src'), { recursive: true });
  fs.writeFileSync(path.join(f.root, 'src', 'app.css'), '@import "tailwindcss";\nbody { color: black; }\n');
  fs.writeFileSync(path.join(f.root, 'src', 'main.tsx'), "import './app.css';\n");
  fs.writeFileSync(path.join(f.root, 'src', 'variants.ts'), 'export const identity = <T>(x: T): T => <T>x;\n');
  fs.writeFileSync(path.join(f.root, 'src', 'helpers.mts'), 'export const identity = <T>(x: T): T => <T>x;\n');
  const cjsCode = 'const await = 1; module.exports = await;\n';
  fs.writeFileSync(path.join(f.root, 'src', 'settings.cjs'), cjsCode);
  fs.writeFileSync(path.join(f.root, 'src', 'Workspace.tsx'), 'export const W = () => <main>{false && <div data-gl-workspace-id="ws-1" data-gl-workspace-x="20" data-gl-workspace-y="30" />}</main>;\n');

  const client = await f.connect();
  const mtsTree = await request(client, { type: 'get-tree', file: 'src/helpers.mts' }, 'tree');
  expect(mtsTree.tree).toEqual([]);
  expect(mtsTree.workspaceObjects).toEqual([]);

  const cjsTree = await request(client, { type: 'get-tree', file: 'src/settings.cjs' }, 'tree');
  expect(cjsTree.relativeFile).toBe('src/settings.cjs');
  expect(cjsTree.tree).toEqual([]);
  expect(cjsTree.workspaceObjects).toEqual([]);
  expect(cjsTree.digest).toMatch(/^[a-f0-9]{64}$/);

  const wsTree = await request(client, { type: 'get-tree', file: 'src/Workspace.tsx' }, 'tree');
  expect(wsTree.workspaceObjects).toEqual([expect.objectContaining({ id: 'ws-1', x: 20, y: 30 })]);

  const edit = f.edit({ type: 'attribute', property: 'href', value: '/next', pageTransition: 'dissolve' }, '<a');
  const stale = await request(client, { ...edit, sideEffectDigests: { 'src/app.css': 'wrong-digest' } });
  expect(stale.success).toBe(false);
  expect(stale.error).toContain('STALE_DIGEST');

  const driftMsg = new Promise<any>(resolve => {
    const onMsg = (raw: Buffer) => {
      const msg = JSON.parse(raw.toString('utf8'));
      if (msg.type === 'file-digest' && String(msg.relativeFile) === 'src/variants.ts') {
        client.off('message', onMsg);
        resolve(msg);
      }
    };
    client.on('message', onMsg);
  });
  const tsPath = fs.realpathSync.native(path.join(f.root, 'src', 'variants.ts'));
  (f.server as any).announceDrift(tsPath);
  const drift = await driftMsg;
  expect(drift.digest).toMatch(/^[a-f0-9]{64}$/);
  expect(drift.tree).toBeUndefined();
});

test('applyTransactionMappings updates editScopeController and overlay guards preserve currentFile/Layers on auxiliary drift while reconnecting cleanly', () => {
  const html = getEditorHTML();
  const script = html.match(/<script>\s*([\s\S]*?)<\/script>/)![1];

  // 1. Live applyTransactionMappings must remap editScopeController so scopedEdit keeps working after save.
  const remapCtx = vm.createContext({ createSourceMapping, createMutationScope, createEditScope, owners: OWNERS });
  vm.runInContext(`
    const sourceMapping = createSourceMapping(), sourceFileAliases = new Map(), fileDigests = new Map(), selectionSnapshots = new Map();
    const _styleTimers = new Map(), _pendingEdits = [], staging = { remap() {} };
    let currentFile = 'src/main.tsx', selectedElement = { source: 'src/Button.tsx:3:10', owners };
    let selectedSources = ['src/Button.tsx:3:10'], selectedRects = [], selectedComputedSource = null, glideClipboard = null, pendingStampRemaps = [];
    function clearOverlay() {} function showNoSelection() {} function trackStaleStamps() {}
    const elements = { 'source-mapping-error': { hidden: false }, 'edit-scope-row': { style: {} }, 'edit-scope': { value: '', options: [],
      replaceChildren(...options) { this.options = options; } } };
    const document = { getElementById: id => elements[id], createElement: () => ({ value: '', textContent: '', disabled: false }) };
    const transport = { isOpen: () => true, send() {} };
    ${functions(script, ['normalizePathSlash', 'registerSourceAlias', 'sameSourceFile', 'setFileDigest', 'getFileDigest', 'parseSource'])}
    const editScopeController = createEditScope({
      dom: { row: elements['edit-scope-row'], select: elements['edit-scope'], mappingError: elements['source-mapping-error'], createOption: () => document.createElement() },
      getSelected: () => selectedElement,
      parseSource: source => parseSource(source),
      send: () => true,
      setDigest: (file, digest) => setFileDigest(file, digest),
      registerAlias: (canonical, alias) => registerSourceAlias(canonical, alias),
      captureStyleFormat: () => undefined,
      hasTailwind: () => true,
      showToast: () => {},
    });
    ${functions(script, ['requestEditScopes', 'acceptEditScopes', 'scopedEdit', 'applyTransactionMappings'])}
    ${servedHistory()}
    requestEditScopes();
    acceptEditScopes({
      type: 'edit-scopes',
      requestId: 1,
      success: true,
      forwards: [true, true],
      variants: [],
      files: [{ file: 'src/Button.tsx', canonicalFile: 'C:/repo/src/Button.tsx', relativeFile: 'src/Button.tsx', aliases: ['./src/Button.tsx'], digest: 'd-btn-1' }],
    });
  `, remapCtx);
  expect(vm.runInContext('getFileDigest("./src/Button.tsx")', remapCtx)).toBe('d-btn-1');
  vm.runInContext(`
    applyTransactionMappings({
      success: true,
      changedFiles: [{ path: 'C:/repo/src/main.tsx', relativePath: 'src/main.tsx', newDigest: 'd-main-2' }],
      selectionRemaps: [
        { oldSourceId: 'src/Button.tsx:3:10', oldHash: '', newHash: 'aaaa1111', newDigest: 'd-btn-2', newCoordinates: { line: 5, column: 12 } },
        { oldSourceId: 'src/main.tsx:8:7', oldHash: '', newHash: 'bbbb2222', newDigest: 'd-main-2', newCoordinates: { line: 10, column: 9 } },
      ],
    });
  `, remapCtx);
  expect(vm.runInContext(`scopedEdit(selectedElement.source, { type: 'class', property: 'padding', value: 16 })`, remapCtx))
    .toEqual({ source: 'src/main.tsx:10:9:bbbb2222', change: { type: 'class', property: 'padding', value: 16 } });
  expect(vm.runInContext('selectedElement.owners[1].source', remapCtx)).toBe('src/main.tsx:10:9:bbbb2222');
  expect(vm.runInContext('getFileDigest("src/main.tsx")', remapCtx)).toBe('d-main-2');
  expect(vm.runInContext('getFileDigest("./src/Button.tsx")', remapCtx)).toBe('d-btn-2');

  // 2. Overlay guards: unsolicited non-current tree keeps currentFile and staged edits intact while syncing digests;
  // a staged edit keeps the version its line number came from; file-digest syncs metadata only; scene_update reloads only the active file.
  const guardCtx = vm.createContext({ createSourceMapping, createMutationScope });
  vm.runInContext(`
    const sourceMapping = createSourceMapping(), sourceFileAliases = new Map(), fileDigests = new Map();
    let currentFile = 'C:/repo/src/About.tsx', selectedElement = null;
    const layers = { requestAnswered() {} };
    const sourceProps = { request() {} }, otherSaves = [], pendingStampRemaps = [], _styleTimers = new Map(), _editTimer = null, glideClipboard = null;
    const warnings = [], previewPosts = [], sent = [];
    const console = { warn(...args) { warnings.push(args); } };
    const primaryPreview = () => ({ contentWindow: { postMessage(msg) { previewPosts.push(msg); } } });
    const transport = { isOpen: () => true, send(message) { sent.push(message); } };
    const mutationScope = createMutationScope(() => ({})), toasts = [];
    function showToast(kind, message) { toasts.push(message); } const artboards = { post() {}, breakpoints: () => null };
    ${functions(script, ['normalizePathSlash', 'registerSourceAlias', 'sameSourceFile', 'setFileDigest', 'getFileDigest', 'parseSource',
      'syncFileMetadata', 'shouldApplyTree', 'flushLiveEdits', 'leaveVersion', 'enterVersion', 'dropReferences', 'acceptTreeMessage', 'handleSceneUpdateMessage'])}
    function dispatchTree(msg) {
      const ok = acceptTreeMessage(msg);
      if (ok) currentFile = msg.file;
      return ok;
    }
    ${servedStaging()}
    // Stages an edit on a version of a file; applyStaged() then tells which version Apply sends once the editor knows a newer one.
    const stageOn = (file, digest) => { setFileDigest(file, digest); staging.stage(file + ':1:1', { type: 'text', value: 'x' }); };
    const crypto = { randomUUID: () => 'id' };
    const applyStaged = () => { staging.apply(); const batch = sent.pop(); staging.rejected(batch.batchId); staging.discard(); return batch.edits[0].expectedDigest; };
    stageOn('src/Other.tsx', 'd-other-orig');
  `, guardCtx);
  expect(vm.runInContext(
    `dispatchTree({ type: 'tree', file: 'C:/repo/src/Other.tsx', relativeFile: 'src/Other.tsx', digest: 'd-other-2', tree: [] })`,
    guardCtx,
  )).toBe(false);
  expect(vm.runInContext('currentFile', guardCtx)).toBe('C:/repo/src/About.tsx');
  expect(vm.runInContext('applyStaged()', guardCtx)).toBe('d-other-orig');
  expect(vm.runInContext('getFileDigest("src/Other.tsx")', guardCtx)).toBe('d-other-2');
  expect(vm.runInContext('sameSourceFile("src/Other.tsx", "C:/repo/src/Other.tsx")', guardCtx)).toBe(true);

  vm.runInContext(
    `handleSceneUpdateMessage({ type: 'scene_update', file: 'C:/repo/eslint.config.mjs', relativeFile: 'eslint.config.mjs', generation: 99 })`,
    guardCtx,
  );
  expect(vm.runInContext('previewPosts', guardCtx)).toEqual([{ type: 'glide:request-scene-nodes' }]);
  expect(vm.runInContext('sent', guardCtx)).toEqual([]);

  vm.runInContext(
    `handleSceneUpdateMessage({ type: 'scene_update', file: 'C:/repo/src/About.tsx', relativeFile: 'src/About.tsx', generation: 7 })`,
    guardCtx,
  );
  expect(vm.runInContext('sent', guardCtx)).toEqual([{ type: 'get-tree', file: 'C:/repo/src/About.tsx' }]);

  vm.runInContext(
    `currentFile = 'src/About.tsx'; sent.length = 0; handleSceneUpdateMessage({ type: 'scene_update', file: 'C:/repo/src/About.tsx', relativeFile: 'src/About.tsx', generation: 8 })`,
    guardCtx,
  );
  expect(vm.runInContext('sent', guardCtx)).toEqual([{ type: 'get-tree', file: 'src/About.tsx' }]);
  vm.runInContext(`currentFile = 'C:/repo/src/About.tsx'; stageOn('src/About.tsx', 'd-about-orig')`, guardCtx);

  expect(vm.runInContext(
    `dispatchTree({ type: 'tree', file: 'C:/repo/src/About.tsx', requestedFile: 'src/About.tsx', relativeFile: 'src/About.tsx', digest: 'd-about-2', tree: [] })`,
    guardCtx,
  )).toBe(true);
  expect(vm.runInContext('getFileDigest("src/About.tsx")', guardCtx)).toBe('d-about-2');
  expect(vm.runInContext('applyStaged()', guardCtx)).toBe('d-about-orig');

  expect(vm.runInContext(
    `acceptTreeMessage({ type: 'tree', file: 'C:/repo/src/About.tsx', requestedFile: 'src/About.tsx', tree: null, error: 'missing' })`,
    guardCtx,
  )).toBe(false);
  expect(vm.runInContext('warnings.length', guardCtx)).toBe(1);
  expect(vm.runInContext(
    `currentFile = null; dispatchTree({ type: 'tree', file: 'C:/repo/src/App.tsx', digest: 'd-app-1', tree: [] })`,
    guardCtx,
  )).toBe(true);
  expect(vm.runInContext('currentFile', guardCtx)).toBe('C:/repo/src/App.tsx');

  vm.runInContext(
    `syncFileMetadata({ type: 'file-digest', file: 'C:/repo/src/variants.ts', relativeFile: 'src/variants.ts', digest: 'd-var-1' })`,
    guardCtx,
  );
  expect(vm.runInContext('getFileDigest("src/variants.ts")', guardCtx)).toBe('d-var-1');
  expect(vm.runInContext('getFileDigest("C:/repo/src/variants.ts")', guardCtx)).toBe('d-var-1');
  expect(vm.runInContext('sameSourceFile("src/variants.ts", "C:/repo/src/variants.ts")', guardCtx)).toBe(true);

  // 3. Handler wiring, authenticated reconnect currentFile, and removal of digestOnly / handleFileDigestMessage.
  expect(script).toMatch(/if \(message\.type === ['"]file-digest['"]\) \{\s*setTreelessDigest\(message\.file, message\.digest\);\s*syncFileMetadata\(message\);\s*return;\s*\}/);
  expect(script).toContain('if (!acceptTreeMessage(message)) return;');
  expect(script).toContain('handleSceneUpdateMessage(message);');
  expect(script).toMatch(/\{ type: ['"]get-tree['"], \.\.\.\(?currentFile \? \{ file: currentFile \} : \{\}\)? \}/);
  expect(script).not.toContain('digestOnly');
  expect(script).not.toContain('handleFileDigestMessage');
});

test('1-level root components, cva-base opt-in exclusion, custom disabled labels, and sideEffectFiles routing work in createEditScope', () => {
  const h = createScopeHarness([]);
  h.controller.request();
  expect(h.sent).toEqual([{ type: 'inspect-scopes', requestId: 1, levels: [
    { file: 'src/Button.tsx', line: 3, column: 10 },
  ] }]);

  // When a 1-level root element has no enclosing owners and no cva scopes, the picker remains hidden.
  h.controller.accept({ type: 'edit-scopes', requestId: 1, success: true, forwards: [], variants: [], cvaScopes: [], files: [] });
  expect(h.elements['edit-scope-row'].style.display).toBe('none');

  h.controller.accept({
    type: 'edit-scopes',
    requestId: 1,
    success: true,
    forwards: [],
    variants: [],
    cvaScopes: [
      {
        target: { kind: 'cva-base', definition: 'buttonVariants' },
        definition: 'buttonVariants',
        shared: true,
        externalFile: 'src/button-variants.ts',
        sideEffectFiles: ['src/button-variants.ts', 'src/variants/index.ts'],
      },
      {
        target: { kind: 'cva-variant', definition: 'buttonVariants', group: 'size', option: 'lg' },
        definition: 'buttonVariants',
        shared: true,
        externalFile: 'src/button-variants.ts',
        sideEffectFiles: ['src/button-variants.ts', 'src/variants/index.ts'],
      },
      {
        target: { kind: 'cva-base', definition: 'pkgVariants' },
        definition: 'pkgVariants',
        shared: true,
        disabledReason: 'Imported from "fake-ui-kit" (read-only)',
      },
    ],
    files: [
      { file: 'src/button-variants.ts', canonicalFile: '/repo/src/button-variants.ts', relativeFile: 'src/button-variants.ts', digest: 'd-bv-1' },
      { file: 'src/variants/index.ts', canonicalFile: '/repo/src/variants/index.ts', relativeFile: 'src/variants/index.ts', digest: 'd-barrel-1' },
    ],
  });

  const options = h.elements['edit-scope'].options;
  expect(options.map((opt: any) => opt.textContent)).toEqual([
    'This element · Button.tsx:3',
    'buttonVariants base · all users',
    'buttonVariants size="lg" · all buttonVariants users',
    'pkgVariants (Imported from "fake-ui-kit" (read-only))',
  ]);
  expect(options[3]).toMatchObject({ disabled: true, title: 'Imported from "fake-ui-kit" (read-only)' });
  // cva-base and cva-variant are never auto-selected by default.
  expect(h.elements['edit-scope'].value).toBe('0');
  expect(h.fileDigests.get('src/button-variants.ts')).toBe('d-bv-1');
  expect(h.fileDigests.get('src/variants/index.ts')).toBe('d-barrel-1');

  // Switch to cva-base and verify routing + inline refusal.
  h.elements['edit-scope'].value = '1';
  h.elements['edit-scope'].onchange();
  expect(h.controller.route('src/Button.tsx:3:10', { type: 'class', property: 'padding', value: '16px' })).toEqual({
    source: 'src/Button.tsx:3:10',
    sideEffectFiles: ['src/button-variants.ts', 'src/variants/index.ts'],
    change: { type: 'class', property: 'padding', value: '16px', classTarget: { kind: 'cva-base', definition: 'buttonVariants' } },
  });
  expect(h.controller.route('src/Button.tsx:3:10', { type: 'class', property: 'padding', value: '16px', authoringRepresentation: 'inline' })).toBeNull();
  expect(h.toasts[0]).toContain('edit this element.');

  // Multi-owner harness: cva-base must still be excluded from auto-selection (This <IconButton> wins).
  const multi = createScopeHarness(OWNERS);
  multi.controller.request();
  multi.controller.accept({
    type: 'edit-scopes',
    requestId: 1,
    success: true,
    forwards: [true, true],
    cvaScopes: [
      { target: { kind: 'cva-base', definition: 'buttonVariants' }, definition: 'buttonVariants', shared: true },
    ],
    files: [],
  });
  expect(multi.elements['edit-scope'].value).toBe('2');
});

test('server inspect-scopes resolves cross-file cva through barrels and reports blocked external cva scopes', async () => {
  const project = await startTestProject('import { Button, Badge } from "./Button";\nexport const App = () => <main><Button size="lg" /><Badge /></main>;\n');
  const outsideFile = path.join(path.dirname(project.root), `glide-outside-${Date.now()}.ts`);
  fs.writeFileSync(outsideFile, 'import { cva } from "class-variance-authority";\nexport const outsideVariants = cva("px-1");\n');
  try {
    fs.mkdirSync(path.join(project.root, 'variants'), { recursive: true });
    fs.mkdirSync(path.join(project.root, 'node_modules', 'fake-ui-kit'), { recursive: true });
    const extVars = 'import { cva } from "class-variance-authority";\nexport const buttonVariants = cva("rounded font-medium", { variants: { size: { sm: "h-8", lg: "h-10" } }, defaultVariants: { size: "sm" } });\n';
    const barrel = 'export { buttonVariants } from "./button-variants";\n';
    project.write('variants/button-variants.ts', extVars);
    project.write('variants/index.ts', barrel);
    project.write('node_modules/fake-ui-kit/index.js', 'export const pkgVariants = () => "px-1";\n');
    const relOutside = path.relative(project.root, outsideFile).replace(/\\/g, '/');
    const buttonTsx = [
      'import { buttonVariants } from "./variants";',
      'import { pkgVariants } from "fake-ui-kit";',
      `import { outsideVariants } from ${JSON.stringify(relOutside)};`,
      'export function Button({ className, size, ...props }: any) {',
      '  return <button className={buttonVariants({ size, className })} {...props} />;',
      '}',
      'export function Badge() {',
      '  return <span className={buttonVariants({ size: "sm" })} />;',
      '}',
      'export function PkgBtn() {',
      '  return <i className={pkgVariants()} />;',
      '}',
      'export function OutBtn() {',
      '  return <b className={outsideVariants()} />;',
      '}',
      '',
    ].join('\n');
    project.write('Button.tsx', buttonTsx);

    const client = await project.connect();
    const level = (file: string, marker: string, extra = {}) => {
      const code = project.read(file);
      const before = code.slice(0, code.indexOf(marker)).split('\n');
      return { file, line: before.length, column: before[before.length - 1].length + 1, ...extra };
    };

    const reply = await request(client, {
      type: 'inspect-scopes',
      requestId: 21,
      levels: [
        level('Button.tsx', '<button'),
        level('App.tsx', '<Button', { name: 'Button', props: { size: 'lg' } }),
      ],
    }, 'edit-scopes');
    expect(reply).toMatchObject({
      requestId: 21,
      success: true,
      forwards: [true],
      cvaScopes: [
        {
          target: { kind: 'cva-base', definition: 'buttonVariants' },
          definition: 'buttonVariants',
          shared: true,
          externalFile: 'variants/button-variants.ts',
          sideEffectFiles: ['variants/button-variants.ts', 'variants/index.ts'],
        },
        {
          target: { kind: 'cva-variant', definition: 'buttonVariants', group: 'size', option: 'lg' },
          definition: 'buttonVariants',
          shared: true,
          externalFile: 'variants/button-variants.ts',
          sideEffectFiles: ['variants/button-variants.ts', 'variants/index.ts'],
        },
      ],
    });
    expect(reply.files).toEqual(expect.arrayContaining([
      expect.objectContaining({ relativeFile: 'variants/button-variants.ts' }),
      expect.objectContaining({ relativeFile: 'variants/index.ts' }),
    ]));

    // 1-level inspection against PkgBtn and OutBtn surfaces blocked disabled reasons.
    const pkgReply = await request(client, {
      type: 'inspect-scopes',
      requestId: 22,
      levels: [level('Button.tsx', '<i')],
    }, 'edit-scopes');
    expect(pkgReply).toMatchObject({
      requestId: 22,
      success: true,
      forwards: [],
      cvaScopes: [
        {
          target: { kind: 'cva-base', definition: 'pkgVariants' },
          definition: 'pkgVariants',
          shared: true,
          disabledReason: expect.stringContaining('fake-ui-kit'),
        },
      ],
    });

    const outReply = await request(client, {
      type: 'inspect-scopes',
      requestId: 23,
      levels: [level('Button.tsx', '<b className={outsideVariants')],
    }, 'edit-scopes');
    expect(outReply).toMatchObject({
      requestId: 23,
      success: true,
      cvaScopes: [
        {
          target: { kind: 'cva-base', definition: 'outsideVariants' },
          definition: 'outsideVariants',
          shared: true,
          disabledReason: expect.stringContaining('outside this project'),
        },
      ],
    });
  } finally {
    fs.rmSync(outsideFile, { force: true });
  }
});

test('served editor skips get-tree on .ts stale events, refreshes staged sideEffectDigests, and keeps element vs cva-base staged keys separate', () => {
  const html = getEditorHTML();
  const script = html.match(/<script>\s*([\s\S]*?)<\/script>/)![1];

  const ctx = vm.createContext({ createSourceMapping, createMutationScope });
  vm.runInContext(`
    const sourceMapping = createSourceMapping(), sourceFileAliases = new Map(), fileDigests = new Map();
    const selectionSnapshots = new Map(), _styleTimers = new Map(), _pendingEdits = [];
    const toasts = [], iframePosts = [], ownerProofs = new Map();
    let selectedSources = [], selectedRects = [];
    let currentFile = 'src/Button.tsx', stagingModeActive = true;
    let selectedElement = { source: 'src/Button.tsx:3:10' };
    let selectedComputedSource = null, glideClipboard = null, pendingStampRemaps = [];
    const mutationScope = createMutationScope(() => ({ authoringRepresentation: 'tailwind' }));
    const crypto = { randomUUID: () => 'tx-1', getRandomValues: values => values };
    const primaryPreview = () => ({ contentWindow: { postMessage(msg) { iframePosts.push(msg); } } });
    const showToast = (kind, msg) => toasts.push(kind + ':' + msg);
    function clearOverlay() {} function showNoSelection() {} function trackStaleStamps() {} const artboards = { post() {}, breakpoints: () => null };
    let scopeResets = 0, scopeRequests = 0;
    const editScopeController = {
      reset() { scopeResets++; },
      request() { scopeRequests++; },
      remap() {},
    };
    ${functions(script, ['normalizePathSlash', 'registerSourceAlias', 'sameSourceFile', 'setFileDigest', 'getFileDigest', 'parseSource', 'applyTransactionMappings'])}
    ${servedHistory()}
    setFileDigest('src/Button.tsx', 'btn-1');
    setFileDigest('src/button-variants.ts', 'var-1');
    ${servedTransport()}
    ${servedStaging()}

    // Staging both own marginTop and cva-base marginTop creates two separate non-colliding entries.
    staging.stage('src/Button.tsx:3:10', { type: 'class', property: 'marginTop', value: '8px', classTarget: { kind: 'element' } });
    staging.stage('src/Button.tsx:3:10', { type: 'class', property: 'marginTop', value: '16px', classTarget: { kind: 'cva-base', definition: 'buttonVariants' } }, 'src/Button.tsx:3:10', false, ['src/button-variants.ts']);

    // Applying mappings for changedFiles updates staged sideEffectDigests too.
    applyTransactionMappings({
      success: true,
      changedFiles: [{ path: 'C:/repo/src/button-variants.ts', relativePath: 'src/button-variants.ts', oldDigest: 'var-1', newDigest: 'var-2' }],
      selectionRemaps: [],
    });

    // STALE_DIGEST naming Button.tsx + button-variants.ts sends get-tree ONLY for Button.tsx and refreshes scopes.
    transport.send({
      type: 'edit', file: 'src/Button.tsx', line: 3, column: 10,
      sideEffectFiles: ['src/button-variants.ts'],
      change: { type: 'class', property: 'paddingTop', value: '8px' },
    });
    sent.length = 0;
    receive({ type: 'status', transactionId: 'edit:tx-1', success: false, error: 'STALE_DIGEST: stale' });
  `, ctx);

  expect(vm.runInContext('sent', ctx)).toEqual([{ type: 'get-tree', file: 'src/Button.tsx' }]);
  expect(vm.runInContext('scopeResets', ctx)).toBe(1);
  expect(vm.runInContext('scopeRequests', ctx)).toBe(1);
  expect(vm.runInContext('sent.length = 0; staging.apply(); sent[0].edits.map(edit => [edit.change.value, edit.sideEffectDigests])', ctx))
    .toEqual([['8px', undefined], ['16px', { 'src/button-variants.ts': 'var-2' }]]);
});

test('createMutationScope separates colliding delimiters and createEditScope labels disabled cva-variant options', () => {
  const scope = createMutationScope(() => ({ authoringRepresentation: 'tailwind' }));
  const keyA = scope.key({ type: 'class', property: 'padding', classTarget: { kind: 'cva-variant', definition: 'a:b', group: 'c', option: 'd=e' } }, 'padding');
  const keyB = scope.key({ type: 'class', property: 'padding', classTarget: { kind: 'cva-variant', definition: 'a', group: 'b:c=d', option: 'e' } }, 'padding');
  expect(keyA).not.toBe(keyB);

  const optionsRendered: Array<{ value: string; textContent: string; disabled: boolean; title?: string }> = [];
  const selectDom = {
    value: '0',
    onchange: null as (() => void) | null,
    replaceChildren(...nodes: Array<{ value: string; textContent: string; disabled: boolean; title?: string }>) {
      optionsRendered.length = 0;
      optionsRendered.push(...nodes);
    },
  };
  const selected = {
    source: 'src/Button.tsx:3:10',
    owners: [{ name: 'Button', source: 'src/App.tsx:5:5', root: true }],
  };
  const ctrl = createEditScope({
    dom: {
      row: { style: { display: 'none' } },
      select: selectDom,
      mappingError: { hidden: false },
      createOption: () => ({ value: '', textContent: '', disabled: false }),
    },
    getSelected: () => selected,
    parseSource: source => {
      const [file, line, col] = source.split(':');
      return { file, line: Number(line), column: Number(col) };
    },
    send: () => true,
    setDigest: () => {},
    registerAlias: () => {},
    captureStyleFormat: () => 'tailwind',
    hasTailwind: () => true,
    showToast: () => {},
  });

  ctrl.request();
  ctrl.accept({
    type: 'edit-scopes',
    requestId: 1,
    success: true,
    forwards: [true],
    cvaScopes: [
      {
        target: { kind: 'cva-base', definition: 'bv' },
        definition: 'bv',
        shared: true,
        disabledReason: 'className may come from a spread attribute',
      },
      {
        target: { kind: 'cva-variant', definition: 'bv', group: 'variant', option: 'ghost' },
        definition: 'bv',
        shared: false,
        disabledReason: 'className may come from a spread attribute',
      },
    ],
    files: [{ file: 'src/Button.tsx', digest: 'd1' }],
  });

  expect(optionsRendered.some(o => o.textContent.startsWith('bv (') && o.disabled)).toBe(true);
  const variantOpt = optionsRendered.find(o => o.textContent.includes('Every <Button variant="ghost">'));
  expect(variantOpt).toEqual({
    value: '3',
    textContent: 'Every <Button variant="ghost"> (className may come from a spread attribute)',
    disabled: true,
    title: 'className may come from a spread attribute',
  });
  expect(ctrl.current()?.label).toContain('This <Button>');
  expect(ctrl.current()?.reason).toBeFalsy();
});

test('applyTransactionMappings preserves merged _styleTimers sideEffectFiles and refreshes the version of staged edits via relativePath', () => {
  const html = getEditorHTML();
  const script = html.match(/<script>\s*([\s\S]*?)<\/script>/)![1];
  const ctx = vm.createContext({ createSourceMapping });
  vm.runInContext(`
    const sourceMapping = createSourceMapping(), sourceFileAliases = new Map(), fileDigests = new Map();
    const selectionSnapshots = new Map(), _styleTimers = new Map(), _pendingEdits = [];
    let selectedSources = [], selectedRects = [], currentFile = 'src/Button.tsx', selectedElement = { source: 'src/Button.tsx:3:10' };
    let selectedComputedSource = null, glideClipboard = null, pendingStampRemaps = [];
    function clearOverlay() {} function showNoSelection() {} function trackStaleStamps() {}
    function clearTimeout() {}
    ${functions(script, ['normalizePathSlash', 'registerSourceAlias', 'sameSourceFile', 'setFileDigest', 'getFileDigest', 'parseSource', 'applyTransactionMappings'])}
    ${servedHistory()}

    ${stagingAlone()}
    setFileDigest('src/Button.tsx', 'btn-1');
    staging.stage('src/Button.tsx:3:10', { type: 'class', property: 'marginTop', value: '8px' });

    // With an empty path, relativePath refreshes staged expectedDigest.
    const unmoved = (line, hash, newDigest) => [{ oldSourceId: 'src/Button.tsx:' + line + ':10', oldHash: hash, newHash: hash, newDigest, newCoordinates: { line, column: 10 } }];
    applyTransactionMappings({
      success: true,
      changedFiles: [{ path: '', relativePath: 'src/Button.tsx', oldDigest: 'btn-1', newDigest: 'btn-2' }],
      selectionRemaps: unmoved(3, 'aaaa1111', 'btn-2'),
    });
    const first = saves();

    const scopeKey = '{"authoringRepresentation":"tailwind"}';
    _styleTimers.set('src/Button.tsx:3:10 ' + scopeKey, {
      key: 'src/Button.tsx:3:10 ' + scopeKey,
      scopeKey,
      target: 'src/Button.tsx:3:10',
      change: { type: 'style', value: { paddingTop: '8px' } },
      sideEffectFiles: ['src/button-variants.ts'],
      timer: 1,
    });
    _styleTimers.set('src/Button.tsx:3:10:aaaa1111 ' + scopeKey, {
      key: 'src/Button.tsx:3:10:aaaa1111 ' + scopeKey,
      scopeKey,
      target: 'src/Button.tsx:3:10:aaaa1111',
      change: { type: 'style', value: { paddingBottom: '12px' } },
      sideEffectFiles: ['src/extra-variants.ts'],
      timer: 2,
    });

    applyTransactionMappings({
      success: true,
      changedFiles: [{ path: '', relativePath: 'src/Button.tsx', oldDigest: 'btn-2', newDigest: 'btn-3' }],
      selectionRemaps: [
        { oldSourceId: 'src/Button.tsx:3:10', oldHash: 'aaaa1111', newHash: 'bbbb2222', newDigest: 'btn-3', newCoordinates: { line: 5, column: 10 } },
      ],
    });
  `, ctx);

  expect(vm.runInContext('[first, saves()]', ctx)).toEqual([[[3, 'aaaa1111', 'btn-2']], [[5, 'bbbb2222', 'btn-3']]]);
  vm.runInContext(`
    applyTransactionMappings({
      success: true,
      changedFiles: [{ path: '', relativePath: 'src/Button.tsx', oldDigest: 'btn-3', newDigest: 'btn-4' }],
      selectionRemaps: unmoved(5, 'bbbb2222', 'btn-4'),
    });
  `, ctx);
  expect(vm.runInContext('saves()', ctx)).toEqual([[5, 'bbbb2222', 'btn-4']]);
  const timers = vm.runInContext('Array.from(_styleTimers.values())', ctx) as Array<{ sideEffectFiles?: string[]; change: { value: Record<string, string> } }>;
  expect(timers).toHaveLength(1);
  expect(timers[0].change.value).toEqual({ paddingTop: '8px', paddingBottom: '12px' });
  expect(timers[0].sideEffectFiles).toEqual(['src/button-variants.ts', 'src/extra-variants.ts']);
});
