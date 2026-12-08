import vm from 'node:vm';
import { parse } from '@babel/parser';
import { afterEach, expect, test } from 'vitest';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { buildBridgeScript, glideSourceStamping } from '../../packages/vite-plugin/src/index.js';
import { getEditorHTML } from '../../packages/overlay/src/editor-html.js';
import { createSourceMapping } from '../../packages/overlay/src/source-mapping.js';
import { createMutationScope } from '../../packages/overlay/src/mutation-scope.js';
import { DEFAULT_CONFIG } from '../../packages/core/src/index.js';
import { closeTestProjects, request, startTestProject } from './server-fixture.js';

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
  vm.runInContext(functions(script, ['glideComponentName', 'glideRootElement', 'glideOwners']), context);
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
  vm.runInContext(functions(script, ['glideComponentName', 'glideRootElement', 'glideOwners']), context);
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

function editor(owners: any[]) {
  const script = getEditorHTML().match(/<script>\s*([\s\S]*?)<\/script>/)![1];
  const context = vm.createContext({ createSourceMapping, createMutationScope, owners });
  vm.runInContext(`
    const sourceMapping = createSourceMapping(), sourceFileAliases = new Map(), fileDigests = new Map();
    let currentFile = 'src/main.tsx', editScope = null, editScopeKey = '', editScopeRequest = 0;
    let representation = '', stagingModeActive = false;
    const iframeWidth = { current: 800 };
    const mutationScope = createMutationScope(() => ({ authoringRepresentation: representation || undefined }));
    let selectedElement = { source: 'src/Button.tsx:3:10', owners };
    const sent = [], toasts = [], WebSocket = { OPEN: 1 };
    const socket = { readyState: 1, send(value) { sent.push(JSON.parse(value)); } };
    const elements = { 'source-mapping-error': { hidden: false }, 'edit-scope-row': { style: {} }, 'edit-scope': { value: '', options: [],
      replaceChildren(...options) { this.options = options; } } };
    const document = { getElementById: id => elements[id], createElement: () => ({}) };
    function showToast(kind, message) { toasts.push(message); }
    ${functions(script, ['normalizePathSlash', 'sameSourceFile', 'parseSource', 'requestEditScopes', 'resetEditScope',
      'acceptEditScopes', 'scopedEdit', 'sendStyleChange'])}
  `, context);
  return context;
}

const OWNERS = [
  { name: 'Button', source: 'src/Button.tsx:6:10', props: { size: 'lg' } },
  { name: 'IconButton', source: 'src/main.tsx:8:7', props: {} },
];

test('the editor asks for scopes and defaults to the outermost usage that reaches the element', () => {
  const context = editor(OWNERS);
  vm.runInContext('requestEditScopes()', context);
  expect(vm.runInContext('sent', context)).toEqual([{ type: 'inspect-scopes', requestId: 1, levels: [
    { file: 'src/Button.tsx', line: 3, column: 10 },
    { file: 'src/Button.tsx', line: 6, column: 10, name: 'Button', props: { size: 'lg' } },
    { file: 'src/main.tsx', line: 8, column: 7, name: 'IconButton', props: {} },
  ] }]);
  vm.runInContext(`acceptEditScopes({ type: 'edit-scopes', requestId: 1, success: true, forwards: [true, true],
    variants: [{ group: 'size', option: 'lg', definition: 'buttonVariants', shared: true }],
    files: [{ file: 'src/main.tsx', digest: 'd1' }] })`, context);
  const options = vm.runInContext('elements["edit-scope"].options', context).map((option: any) => option.textContent);
  expect(options).toEqual([
    'Every <Button> · Button.tsx:3',
    'Every <IconButton> · Button.tsx:6',
    'This <IconButton> · main.tsx:8',
    'Every <Button size="lg"> · all buttonVariants users',
  ]);
  expect(vm.runInContext('elements["edit-scope"].value', context)).toBe('2');
  expect(vm.runInContext('fileDigests.get("src/main.tsx")', context)).toBe('d1');
  // Class edits follow the scope; text edits and inline styles do not.
  expect(vm.runInContext(`scopedEdit('src/Button.tsx:3:10', { type: 'class', property: 'padding', value: 16 })`, context))
    .toEqual({ source: 'src/main.tsx:8:7', change: { type: 'class', property: 'padding', value: 16 } });
  expect(vm.runInContext(`scopedEdit('src/Button.tsx:3:10', { type: 'style', value: { color: 'red' } })`, context).change)
    .toEqual({ type: 'style', value: { color: 'red' }, authoringRepresentation: 'tailwind' });
  expect(vm.runInContext(`scopedEdit('src/Button.tsx:3:10', { type: 'text', value: 'Go' })`, context).source).toBe('src/Button.tsx:3:10');
  expect(vm.runInContext(`scopedEdit('src/Button.tsx:3:10', { type: 'class', property: 'width', value: 4, authoringRepresentation: 'inline' })`, context)).toBeNull();
  expect(vm.runInContext('toasts[0]', context)).toContain('Inline styles cannot target this scope');
  vm.runInContext('elements["edit-scope"].value = "3"; elements["edit-scope"].onchange()', context);
  expect(vm.runInContext(`scopedEdit('src/Button.tsx:3:10', { type: 'class', property: 'padding', value: 16 })`, context))
    .toEqual({ source: 'src/Button.tsx:3:10', change: { type: 'class', property: 'padding', value: 16, variant: { group: 'size', option: 'lg' } } });
});

test('a usage the className does not reach is shown but cannot be chosen', () => {
  const context = editor(OWNERS);
  vm.runInContext('requestEditScopes()', context);
  vm.runInContext(`acceptEditScopes({ type: 'edit-scopes', requestId: 1, success: true, forwards: [true, false], variants: [], files: [] })`, context);
  const options = vm.runInContext('elements["edit-scope"].options', context);
  expect(options[2]).toMatchObject({ disabled: true, textContent: 'This <IconButton> · main.tsx:8 (not passed down)',
    title: '<IconButton> does not pass className to the element inside it' });
  expect(vm.runInContext('elements["edit-scope"].value', context)).toBe('1');
  // A stale reply for an earlier selection is ignored.
  vm.runInContext(`acceptEditScopes({ type: 'edit-scopes', requestId: 0, success: true, forwards: [], variants: [], files: [] })`, context);
  expect(vm.runInContext('elements["edit-scope"].value', context)).toBe('1');
});

test('an inner element gets the picker only when a usage or a variant can reach it', () => {
  const context = editor([{ name: 'Field', source: 'src/main.tsx:8:7', props: {}, root: false }]);
  vm.runInContext('requestEditScopes()', context);
  vm.runInContext(`acceptEditScopes({ type: 'edit-scopes', requestId: 1, success: true, forwards: [false], variants: [], files: [] })`, context);
  expect(vm.runInContext('editScope', context)).toBeNull();
  expect(vm.runInContext('elements["edit-scope-row"].style.display', context)).toBe('none');
  vm.runInContext(`acceptEditScopes({ type: 'edit-scopes', requestId: 1, success: true, forwards: [true], variants: [], files: [] })`, context);
  expect(vm.runInContext('elements["edit-scope"].options', context).map((option: any) => option.textContent))
    .toEqual(['Every <Field> · Button.tsx:3', 'This <Field> · main.tsx:8']);
  expect(vm.runInContext(`scopedEdit('src/Button.tsx:3:10', { type: 'class', property: 'padding', value: 16 })`, context).source).toBe('src/main.tsx:8:7');
});

test('a re-reported selection keeps its chosen scope; another selection never uses it', () => {
  const context = editor(OWNERS);
  const accept = (id: number) => vm.runInContext(`acceptEditScopes({ type: 'edit-scopes', requestId: ${id}, success: true,
    forwards: [true, true], variants: [], files: [] })`, context);
  const target = (source: string) => vm.runInContext(`scopedEdit('${source}', { type: 'class', property: 'padding', value: 16 })`, context).source;
  vm.runInContext('requestEditScopes()', context);
  accept(1);
  vm.runInContext('elements["edit-scope"].value = "1"; elements["edit-scope"].onchange()', context);
  // Scroll and resize re-report the same element with the same owners.
  vm.runInContext('selectedElement = { source: "src/Button.tsx:3:10", owners }; requestEditScopes()', context);
  expect(vm.runInContext('sent.length', context)).toBe(1);
  expect(target('src/Button.tsx:3:10')).toBe('src/Button.tsx:6:10');
  // Shift-deselecting leaves another element selected without a new report.
  vm.runInContext('selectedElement = { source: "src/Card.tsx:2:3" }', context);
  expect(target('src/Card.tsx:2:3')).toBe('src/Card.tsx:2:3');
  // A reply for a selection that has since been reset is ignored.
  vm.runInContext('selectedElement = { source: "src/Button.tsx:3:10", owners: owners.slice(0, 1) }; requestEditScopes(); resetEditScope()', context);
  expect(vm.runInContext('sent[1].requestId', context)).toBe(2);
  accept(2);
  expect(vm.runInContext('editScope', context)).toBeNull();
  expect(vm.runInContext('elements["edit-scope-row"].style.display', context)).toBe('none');
});

test('quick style changes carry the format, so Inline is refused for a usage scope', () => {
  const context = editor(OWNERS);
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
  const context = editor(OWNERS);
  vm.runInContext('representation = "inline"; requestEditScopes()', context);
  vm.runInContext(`acceptEditScopes({ type: 'edit-scopes', requestId: 1, success: true, forwards: [true, true], variants: [], files: [] })`, context);
  expect(vm.runInContext('elements["edit-scope"].value', context)).toBe('0');
  expect(vm.runInContext(`scopedEdit('src/Button.tsx:3:10', { type: 'class', property: 'padding', value: 16, authoringRepresentation: 'inline' })`, context))
    .toEqual({ source: 'src/Button.tsx:3:10', change: { type: 'class', property: 'padding', value: 16, authoringRepresentation: 'inline' } });
  expect(vm.runInContext('toasts.length', context)).toBe(0);
  expect(vm.runInContext('elements["source-mapping-error"].hidden', context)).toBe(true);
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
  expect(reply.files.map((file: any) => file.file)).toEqual(['Button.tsx', 'App.tsx']);
  const hero = await request(client, { type: 'inspect-scopes', requestId: 8, levels: [
    level('Button.tsx', '<section'), level('App.tsx', '<Hero', { name: 'Hero', props: {} })] }, 'edit-scopes');
  expect(hero).toMatchObject({ success: true, forwards: [false], variants: [] });
  const outside = await request(client, { type: 'inspect-scopes', requestId: 9, levels: [
    { file: '../outside.tsx', line: 1, column: 1 }, level('App.tsx', '<Hero', { name: 'Hero' })] }, 'edit-scopes');
  expect(outside.success).toBe(false);
});
