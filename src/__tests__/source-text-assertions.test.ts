// A test that searches the editor's or the bridge's source text passes while the text is there,
// whether or not the feature works: mutation runs broke escaping, native paste, Layers hide/lock,
// sticky selectors, and jump to definition with every such test still green.
// Run the code instead (editor-script.ts picks functions and listeners from the served script),
// or check layout in a browser suite. These counts only go down: never raise one to pass.
import { readdirSync, readFileSync } from 'node:fs';
import { parse } from '@babel/parser';
import traverseModule from '@babel/traverse';
import { expect, test } from 'vitest';

const allowed: Record<string, number> = {
  'animation-layer.test.ts': 1,
  'artboards.test.ts': 1,
  'assets.test.ts': 8,
  'bridge.test.ts': 10,
  'canvas-selection-regressions.test.ts': 23,
  'cli.test.ts': 1,
  'code-panel.test.ts': 8,
  'edit-scope-flow.test.ts': 6,
  'editor-navigation.test.ts': 2,
  'effects.test.ts': 4,
  'frame-queries.test.ts': 2,
  'live-preview.test.ts': 9,
  'overlay.test.ts': 69,
  'package-updates.test.ts': 5,
  'previews.test.ts': 4,
  'server-security.test.ts': 1,
  'shapes.test.ts': 10,
  'test-app-regressions.test.ts': 11,
  'window-messages.test.ts': 2,
};

// Calls that return served editor or bridge source text.
// shortcut: text that reaches a test over HTTP (the Vite middleware's bridge response), or from a package file read through a path variable, is not traced; add its producer if tests search it.
const producers = new Set(['getEditorHTML', 'buildBridgeScript', 'buildGlideBridgeInlineScript', 'declarations', 'listener', 'registration']);
// Running that text yields behavior, not text, so what these return is not served source.
const runners = new Set(['run', 'runInNewContext', 'runInContext', 'runInThisContext', 'eval', 'Function', 'Script']);
const traverse = (traverseModule as any).default ?? traverseModule;

const calleeName = (call: any): string | undefined => call.callee?.name ?? (call.callee?.computed ? undefined : call.callee?.property?.name);

/** Assertions that search text derived from served editor or bridge source, or from package sources. */
function sourceTextAssertions(code: string): number {
  const ast = parse(code, { sourceType: 'module', plugins: ['typescript'] });
  const produces = (node: any) => node.type === 'CallExpression' && (producers.has(calleeName(node)!)
    || (/^readFile(Sync)?$/.test(calleeName(node) ?? '') && node.arguments.some((arg: any) => code.slice(arg.start, arg.end).includes('packages'))));
  const keyOf = (node: any) => (node.computed ? undefined : node.key?.name ?? node.key?.value);
  const property = (object: any, key: unknown) => {
    const found = key === undefined ? undefined : object.get('properties').find((entry: any) => keyOf(entry.node) === key);
    return found?.isObjectProperty() ? found.get('value') : found;
  };
  // What a name or property stands for when the test file spells it out: a constant's value, a function, or an entry of an object literal.
  const resolve = (path: any): any => {
    if (path.isIdentifier()) {
      const binding = path.scope.getBinding(path.node.name);
      if (!binding?.constant) return undefined;
      if (binding.path.isFunctionDeclaration()) return binding.path;
      return binding.path.isVariableDeclarator() && binding.path.node.id.type === 'Identifier' && binding.path.node.init ? binding.path.get('init') : undefined;
    }
    const object = path.isMemberExpression() && !path.node.computed && resolve(path.get('object'));
    return object && object.isObjectExpression() ? property(object, path.node.property.name) : undefined;
  };
  // A helper defined in the test file runs the text only if its own body does, whatever its name.
  const helperRuns = new Map<unknown, boolean>();
  const runs = (path: any): boolean => {
    if (!path.isCallExpression() && !path.isNewExpression()) return false;
    const helper = resolve(path.get('callee'));
    if (!helper?.isFunction()) return runners.has(calleeName(path.node) ?? '');
    if (!helperRuns.has(helper.node)) {
      helperRuns.set(helper.node, false);
      helper.traverse({ 'CallExpression|NewExpression'(call: any) { if (runs(call)) { helperRuns.set(helper.node, true); call.stop(); } } });
    }
    return helperRuns.get(helper.node)!;
  };
  // Variables (Babel scope bindings, so a name reused in another test is a different variable) that hold served text.
  const tainted = new Set<unknown>();
  const readsTainted = (path: any) => path.isIdentifier() && tainted.has(path.scope.getBinding(path.node.name));
  const entered = new Set<unknown>();
  // An entry of an object literal is judged on its own: { html, escape }.escape is not html. Undefined if it is not spelled out.
  const entryHoldsServed = (path: any): boolean | undefined => {
    const entry = path.isMemberExpression() ? resolve(path) : undefined;
    if (!entry) return undefined;
    if (entered.has(entry.node)) return false;
    entered.add(entry.node);
    const held = holdsServed(entry);
    entered.delete(entry.node);
    return held;
  };
  const holdsServed = (path: any): boolean => {
    // A function holds served text only if it returns it; a harness that runs the script returns behavior.
    if (path.isFunction()) {
      if (!path.get('body').isBlockStatement()) return holdsServed(path.get('body'));
      let found = false;
      path.traverse({
        Function(inner: any) { inner.skip(); },
        ReturnStatement(ret: any) { if (ret.node.argument && holdsServed(ret.get('argument'))) { found = true; ret.stop(); } },
      });
      return found;
    }
    if (runs(path)) return false;
    if (produces(path.node) || readsTainted(path)) return true;
    let found = entryHoldsServed(path);
    if (found !== undefined) return found;
    found = false;
    path.traverse({
      MemberExpression(member: any) {
        const held = entryHoldsServed(member);
        if (held) { found = true; member.stop(); } else if (held === false) member.skip();
      },
      // A function stored in an object is a stub for the code under test, not text.
      Function(inner: any) { if (inner.isObjectMethod() || inner.parentPath.isObjectProperty()) inner.skip(); },
      'CallExpression|NewExpression'(call: any) {
        if (runs(call)) call.skip();
        else if (produces(call.node)) { found = true; call.stop(); }
      },
      Identifier(id: any) { if (id.isReferencedIdentifier() && readsTainted(id)) { found = true; id.stop(); } },
    });
    return found!;
  };
  // Every variable a declaration (destructured or not), assignment, or function declaration sets, with the value it gets.
  const values: Array<[unknown, any]> = [];
  const bind = (target: any, value: any): void => {
    if (!target.node) return;
    if (target.isAssignmentPattern()) { bind(target.get('left'), value); return bind(target.get('left'), target.get('right')); }
    // [html, escape] = [a, b] and { html, escape } = { html: a, escape: b } pair up; any other right side goes to every name.
    if (target.isArrayPattern() && value.isArrayExpression() && !value.node.elements.some((entry: any) => entry?.type === 'SpreadElement')) {
      return target.get('elements').forEach((entry: any, index: number) => bind(entry, entry.isRestElement() ? value : value.get(`elements.${index}`)));
    }
    if (target.isObjectPattern() && value.isObjectExpression()) {
      return target.get('properties').forEach((entry: any) => bind(entry.isRestElement() ? entry : entry.get('value'), property(value, keyOf(entry.node)) || value));
    }
    for (const name of Object.keys(target.getBindingIdentifiers())) values.push([target.scope.getBinding(name), value]);
  };
  traverse(ast, {
    VariableDeclarator(path: any) { if (path.node.init) bind(path.get('id'), path.get('init')); },
    AssignmentExpression(path: any) { bind(path.get('left'), path.get('right')); },
    FunctionDeclaration(path: any) { if (path.node.id) values.push([path.parentPath.scope.getBinding(path.node.id.name), path]); },
  });
  for (let grew = true; grew;) {
    grew = false;
    for (const [binding, value] of values) {
      if (binding && value.node && !tainted.has(binding) && holdsServed(value)) { tainted.add(binding); grew = true; }
    }
  }
  // Whatever the matcher: toContain(...), or the same search spelled expect(/x/.test(text)).toBe(true).
  let count = 0;
  traverse(ast, {
    CallExpression(path: any) {
      if (path.node.callee.name === 'expect' && path.node.arguments[0] && holdsServed(path.get('arguments.0'))) count++;
    },
  });
  return count;
}

test('the count follows served text through slices, assignments, callbacks, and helpers by scope, and ignores writer output and code that ran', () => {
  expect(sourceTextAssertions(`const html = getEditorHTML();
const css = html.slice(html.indexOf('<style>'));
expect(css).toContain('position: sticky;');
expect(getEditorHTML()).not.toMatch(/sendStyleChange/);
expect(css.indexOf('top: 0;')).toBeGreaterThan(-1);`)).toBe(3);
  expect(sourceTextAssertions(`let rendered = '';
beforeEach(() => { rendered = getEditorHTML(); });
const css = String(
  rendered
);
expect(rendered).toMatch(/sticky/);
expect(css).toContain('position: sticky;');`)).toBe(2);
  expect(sourceTextAssertions(`const check = () => {
  const html = getEditorHTML()
  const css = fmt(';', html)
  expect(css).toContain('sticky');
};
test('source check', check);`)).toBe(1);
  expect(sourceTextAssertions(`const picked = declarations('escapeHtml');
expect(picked).toContain('&quot;');
expect(listener('click', 'jump')).toMatch(/resolve_component/);`)).toBe(2);
  expect(sourceTextAssertions(`const mkEl = () => { const el = { className: 'row' }; return el; };
test('a', () => { const el = getEditorHTML(); expect(el).toContain('row'); });
test('b', () => { expect(mkEl().className).toContain('row'); });`)).toBe(1);
  expect(sourceTextAssertions(`const code = transformJSXBatch(app, edits).code;
expect(code).toContain('className="p-4"');
const escape = run(declarations('escapeHtml') + 'escapeHtml', {});
expect(escape('<')).toContain('&lt;');
expect(() => new vm.Script(buildBridgeScript())).not.toThrow();
function boot(code) { const messages = []; vm.runInContext(code, page(messages)); return { messages }; }
const { messages } = boot(buildBridgeScript());
expect(messages).toContain('glide:dom-tree');
const ids = parsedMarkup(getEditorHTML());
const editor = { file: 'a', document: { getElementById: (id) => ids.has(id) } };
expect(editor.file).toBe('a');
const [html, unescape] = [getEditorHTML(), run(declarations('escapeHtml'), {})];
const { page, encode } = { page: getEditorHTML(), encode: run(declarations('escapeHtml'), {}) };
const both = { page: getEditorHTML(), encode: run(declarations('escapeHtml'), {}) };
expect([unescape('<'), encode('<'), both.encode('<')]).toEqual(['&lt;', '&lt;', '&lt;']);`)).toBe(0);
  // Every matcher and binding form counts, or a new assertion could be respelled past the table.
  for (const assertion of [
    'expect(/sticky/.test(html)).toBe(true);',
    'expect((html.match(/sticky/g) || []).length).toBe(1);',
    'expect(`${html}`).toEqual(expect.stringContaining("sticky"));',
    'const [, css] = html.match(/<style>(.*)/); expect(css).toBeTruthy();',
    'const { length } = html.split("sticky"); expect(length).toBe(2);',
    'let css; [css] = [html]; expect(css).toContain("sticky");',
    'let css; ({ css } = { css: html }); expect(css).toContain("sticky");',
    'const [css, count] = [html, 1]; expect(css).toContain("sticky"); expect(count).toBe(1);',
    'const { css, count } = { css: html, count: 1 }; expect(css).toContain("sticky"); expect(count).toBe(1);',
    'const { "css": css, count } = { count: 1, "x": 2, "css": html }; expect(css).toContain("sticky"); expect(count).toBe(1);',
    'const source = { css: () => html, count: 1 }; expect(source.css()).toContain("sticky"); expect(source.count).toBe(1);',
    'const source = { css() { return html; } }; const css = source.css(); expect(css).toContain("sticky");',
    'expect(String(html)).toContain("sticky");',
    'const run = text => text.trim(); const css = run(html); expect(css).toContain("sticky");',
  ]) expect(sourceTextAssertions(`const html = getEditorHTML(); ${assertion}`), assertion).toBe(1);
});

test('tests do not add assertions on served source text', () => {
  const dir = new URL('./', import.meta.url);
  const self = new URL(import.meta.url).pathname.split('/').pop();
  // Recursive, like Vitest's src/__tests__/**/*.test.ts; nested files are keyed by their relative path.
  const files = readdirSync(dir, { recursive: true }).map(name => String(name).replaceAll('\\', '/'));
  const counts = Object.fromEntries(files.filter(name => name.endsWith('.test.ts') && name !== self)
    .map(name => [name, sourceTextAssertions(readFileSync(new URL(name, dir), 'utf8'))] as const)
    .filter(([, count]) => count > 0));
  expect(counts, 'Run the code instead of searching its text (see AGENTS.md); if you removed some, lower the table').toEqual(allowed);
});
