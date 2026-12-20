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
  'assets.test.ts': 7,
  'bridge.test.ts': 10,
  'canvas-selection-regressions.test.ts': 21,
  'cli.test.ts': 1,
  'code-panel.test.ts': 6,
  'edit-scope-flow.test.ts': 6,
  'editor-navigation.test.ts': 2,
  'effects.test.ts': 4,
  'frame-queries.test.ts': 2,
  'live-preview.test.ts': 9,
  'overlay.test.ts': 62,
  'package-updates.test.ts': 2,
  'previews.test.ts': 4,
  'server-security.test.ts': 1,
  'shapes.test.ts': 9,
  'test-app-regressions.test.ts': 11,
  'window-messages.test.ts': 2,
};

// Calls that return served editor or bridge source text.
// shortcut: text that reaches a test over HTTP (the Vite middleware's bridge response) is not traced; add its producer if tests search it.
const producers = new Set(['getEditorHTML', 'buildBridgeScript', 'buildGlideBridgeInlineScript', 'declarations', 'listener', 'registration']);
// Running that text yields behavior, not text, so what these return is not served source.
const runners = new Set(['run', 'runInNewContext', 'runInContext', 'runInThisContext']);
const searches = new Set(['includes', 'indexOf', 'lastIndexOf', 'match', 'search']);
const traverse = (traverseModule as any).default ?? traverseModule;

const calleeName = (call: any): string | undefined => call.callee?.name ?? (call.callee?.computed ? undefined : call.callee?.property?.name);

/** Assertions that search text derived from served editor or bridge source, or from package sources. */
function sourceTextAssertions(code: string): number {
  const ast = parse(code, { sourceType: 'module', plugins: ['typescript'] });
  const produces = (node: any) => node.type === 'CallExpression' && (producers.has(calleeName(node)!)
    || (calleeName(node) === 'readFileSync' && node.arguments.some((arg: any) => code.slice(arg.start, arg.end).includes('packages'))));
  // Variables (Babel scope bindings, so a name reused in another test is a different variable) that hold served text.
  const tainted = new Set<unknown>();
  const readsTainted = (path: any) => path.isIdentifier() && tainted.has(path.scope.getBinding(path.node.name));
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
    if (path.isCallExpression() && runners.has(calleeName(path.node)!)) return false;
    if (produces(path.node) || readsTainted(path)) return true;
    let found = false;
    path.traverse({
      CallExpression(call: any) {
        if (runners.has(calleeName(call.node)!)) call.skip();
        else if (produces(call.node)) { found = true; call.stop(); }
      },
      Identifier(id: any) { if (id.isReferencedIdentifier() && readsTainted(id)) { found = true; id.stop(); } },
    });
    return found;
  };
  // Every declaration, assignment, and function declaration, at any depth, with its whole value.
  const values: Array<[unknown, any]> = [];
  traverse(ast, {
    VariableDeclarator(path: any) { if (path.node.id.type === 'Identifier' && path.node.init) values.push([path.scope.getBinding(path.node.id.name), path.get('init')]); },
    AssignmentExpression(path: any) { if (path.node.left.type === 'Identifier') values.push([path.scope.getBinding(path.node.left.name), path.get('right')]); },
    FunctionDeclaration(path: any) { if (path.node.id) values.push([path.parentPath.scope.getBinding(path.node.id.name), path]); },
  });
  for (let grew = true; grew;) {
    grew = false;
    for (const [binding, value] of values) {
      if (binding && !tainted.has(binding) && holdsServed(value)) { tainted.add(binding); grew = true; }
    }
  }
  // The value an expression reads its text from: html in html.slice(1).trim(), getEditorHTML() in getEditorHTML().
  const served = (path: any): boolean => {
    while (!produces(path.node)) {
      if (path.isMemberExpression() || path.isOptionalMemberExpression()) path = path.get('object');
      else if (path.isCallExpression() || path.isOptionalCallExpression()) path = path.get('callee');
      else if (path.isTSAsExpression() || path.isTSNonNullExpression()) path = path.get('expression');
      else return readsTainted(path);
    }
    return true;
  };
  // expect(text).toContain(...), or the same search spelled expect(text.includes(...)).toBe(true).
  let count = 0;
  traverse(ast, {
    CallExpression(path: any) {
      const { callee } = path.node;
      if (callee.type !== 'MemberExpression') return;
      let target = path.get('callee.object');
      if (target.isMemberExpression() && target.node.property.name === 'not') target = target.get('object');
      if (!target.isCallExpression() || target.node.callee.name !== 'expect' || !target.node.arguments[0]) return;
      const subject = target.get('arguments.0');
      const searchCall = subject.isCallExpression() && subject.node.callee.type === 'MemberExpression' && searches.has(calleeName(subject.node)!);
      if (['toContain', 'toMatch'].includes(callee.property.name) ? served(subject) : searchCall && served(subject.get('callee.object'))) count++;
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
expect(escape('<')).toContain('&lt;');`)).toBe(0);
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
