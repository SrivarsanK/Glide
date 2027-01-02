import { afterEach, expect, test } from 'vitest';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { checkTransitionName, ensureViewTransition, findMainStylesheet, transitionNameUses } from '../../packages/core/src/view-transition.js';
import { defaultTailwindTheme } from '../../packages/core/src/tailwind-tokens.js';
import { checkAttributeValue } from '../../packages/ast-writer/src/props.js';
import { transformJSXBatch } from '../../packages/ast-writer/src/writer.js';
import { transformTemplateBatch } from '../../packages/server/src/template-mutations.js';
import { HistoryStore } from '../../packages/server/src/history-manager.js';
import { MutationService, contentDigest, type MutationOperation } from '../../packages/server/src/mutation-service.js';

const roots: string[] = [];
afterEach(() => { for (const root of roots.splice(0)) fs.rmSync(root, { recursive: true, force: true }); });

test('the navigation rule is appended once and the rest of the file stays', () => {
  const css = 'body { color: red; }\n';
  const once = ensureViewTransition(css);
  expect(once.startsWith(css)).toBe(true);
  expect(once).toContain('@view-transition {\n  navigation: auto;\n}');
  expect(ensureViewTransition(once)).toBe(once);
  const existing = '@view-transition { navigation: auto; }\nbody{}\n';
  expect(ensureViewTransition(existing)).toBe(existing);
  const commented = '/* @view-transition { navigation: auto; } */\n';
  const added = ensureViewTransition(commented);
  expect(added.startsWith(commented)).toBe(true);
  expect(added).toContain('@view-transition {\n  navigation: auto;\n}');
  const elsewhere = '@view-transition { navigation: none; }\n.note { --navigation: auto; }\n';
  const enabled = ensureViewTransition(elsewhere);
  expect(enabled.startsWith(elsewhere)).toBe(true);
  expect(enabled).toContain('@view-transition {\n  navigation: auto;\n}');
});

test('the stylesheet is the Tailwind entry, then a conventional file', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'glide-css-'));
  roots.push(root);
  fs.mkdirSync(path.join(root, 'src'));
  fs.writeFileSync(path.join(root, 'src', 'index.css'), 'body{}\n');
  fs.writeFileSync(path.join(root, 'other.css'), '@import "tailwindcss";\n');
  expect(findMainStylesheet(root)).toBe(path.resolve(root, 'other.css'));
  fs.rmSync(path.join(root, 'other.css'));
  expect(findMainStylesheet(root)).toBe(path.resolve(root, 'src', 'index.css'));
  fs.rmSync(path.join(root, 'src'), { recursive: true });
  expect(findMainStylesheet(root)).toBeNull();
});

test('a shared name is unique on the page, and data-transition is only "none"', () => {
  expect(() => checkTransitionName('none')).toThrow(/INVALID_OPERATION/);
  expect(() => checkTransitionName('initial')).toThrow(/initial/);
  expect(() => checkTransitionName('hero_card')).toThrow(/INVALID_OPERATION/);
  expect(() => checkTransitionName('1hero')).toThrow(/INVALID_OPERATION/);
  checkTransitionName('hero');
  checkTransitionName('hero-2');
  expect(transitionNameUses('<div style={{ "viewTransitionName": "hero" }} />', 'hero')).toBe(1);
  expect(transitionNameUses('<div style="view-transition-name: hero-2" />', 'hero')).toBe(0);
  expect(transitionNameUses('<div style="view-transition-name: hero" />', 'hero')).toBe(1);
  expect(checkAttributeValue('data-transition', 'none')).toBe('none');
  expect(checkAttributeValue('data-transition', null)).toBeNull();
  expect(() => checkAttributeValue('data-transition', 'fade')).toThrow(/INVALID_PROP/);

  const html = '<main>\n  <div class="[view-transition-name:hero]"></div>\n  <p></p>\n</main>\n';
  const at = (needle: string) => {
    const line = html.slice(0, html.indexOf(needle)).split('\n').length;
    return { line, column: html.split('\n')[line - 1].indexOf(needle) + 1 };
  };
  expect(() => transformTemplateBatch('index.html', html, [{ ...at('<p'), change: { type: 'style', value: { viewTransitionName: 'hero' } } }], defaultTailwindTheme())).toThrow(/already used/);
  const same = transformTemplateBatch('index.html', html, [{ ...at('<div'), change: { type: 'class', property: 'viewTransitionName', value: 'hero', authoringRepresentation: 'tailwind' } }], defaultTailwindTheme());
  expect(same.code).toContain('[view-transition-name:hero]');

  const jsx = 'export const App = () => <main><div style={{ viewTransitionName: "hero" }} /><span /></main>;';
  const spanLine = jsx.split('\n').length;
  const spanColumn = jsx.indexOf('<span') + 1;
  expect(() => transformJSXBatch(jsx, [{ line: spanLine, column: spanColumn, change: { type: 'style', value: { viewTransitionName: 'hero' } } }])).toThrow(/already used/);

  const two = 'export const App = () => <main style={{ viewTransitionName: "page" }}><span style={{ viewTransitionName: "other", color: "red" }} /></main>;';
  expect(transformJSXBatch(two, [{ line: 1, column: two.indexOf('<span') + 1, change: { type: 'style', value: { viewTransitionName: '' } } }]).code)
    .toBe(two.replace('viewTransitionName: "other", ', ''));

  const parent = '<div><b style="view-transition-name: hero"></b></div>\n';
  expect(() => transformTemplateBatch('index.html', parent, [{ ...({ line: 1, column: 1 }), change: { type: 'style', value: { viewTransitionName: 'hero' } } }], defaultTailwindTheme())).toThrow(/already used/);
  const named = '<div class="[view-transition-name:hero]"></div>\n';
  const cleared = transformTemplateBatch('index.html', named, [{ line: 1, column: 1, change: { type: 'style', value: { viewTransitionName: '' } } }], defaultTailwindTheme());
  expect(cleared.code).not.toContain('view-transition-name');

  const atJsx = (source: string, needle: string) => {
    const index = source.indexOf(needle);
    const line = source.slice(0, index).split('\n').length;
    return { line, column: source.split('\n')[line - 1].indexOf(needle) + 1 };
  };
  const tabs = 'const A = () => (\r\n\t\t<main>\r\n\t\t\t<h1 style={{ viewTransitionName: "hero" }}>T</h1>\r\n\t\t</main>\r\n);\r\n';
  expect(transformJSXBatch(tabs, [{ ...atJsx(tabs, '<h1'), change: { type: 'style', value: { viewTransitionName: 'hero' } } }]).code).toContain('viewTransitionName: "hero"');
  const pair = 'const A = () => <main><h1 style={{ viewTransitionName: "hero" }}>T</h1><p>x</p></main>;';
  const moved = transformJSXBatch(pair, [
    { ...atJsx(pair, '<h1'), change: { type: 'style', value: { viewTransitionName: '' } } },
    { ...atJsx(pair, '<p'), change: { type: 'style', value: { viewTransitionName: 'hero' } } },
  ]).code;
  expect(moved).toContain('<p style={{ viewTransitionName: "hero" }}>');
  expect(moved).not.toContain('<h1 style');
  const twice = 'const A = () => <main><h1>T</h1></main>;';
  expect(transformJSXBatch(twice, [
    { ...atJsx(twice, '<h1'), change: { type: 'style', value: { viewTransitionName: 'hero' } } },
    { ...atJsx(twice, '<h1'), change: { type: 'style', value: { viewTransitionName: 'hero' } } },
  ]).code).toContain('viewTransitionName: "hero"');
  expect(() => transformJSXBatch(twice, [
    { ...atJsx(twice, '<h1'), change: { type: 'style', value: { viewTransitionName: 'hero' } } },
    { ...atJsx(twice, '<main'), change: { type: 'style', value: { viewTransitionName: 'hero' } } },
  ])).toThrow(/already used/);
  expect(() => transformJSXBatch(pair, [
    { ...atJsx(pair, '<h1'), change: { type: 'style', value: { viewTransitionName: '' } } },
    { ...atJsx(pair, '<h1'), change: { type: 'style', value: { viewTransitionName: 'hero' } } },
    { ...atJsx(pair, '<p'), change: { type: 'style', value: { viewTransitionName: 'hero' } } },
  ])).toThrow(/already used/);
  const dynamic = 'const tone = "red"; const A = () => <h1 className="[view-transition-name:hero]" style={{ color: tone }}>Hi</h1>;';
  const dropped = transformJSXBatch(dynamic, [{
    ...atJsx(dynamic, '<h1'), change: { type: 'class', property: 'viewTransitionName', value: '', authoringRepresentation: 'tailwind' },
  }]).code;
  expect(dropped).not.toContain('view-transition-name');
  expect(dropped).toContain('color: tone');
  const inline = 'const A = () => <h1 className="card [view-transition-name:hero]" style={{ color: "red" }}>Hi</h1>;';
  const stripped = transformJSXBatch(inline, [{
    ...atJsx(inline, '<h1'), change: { type: 'style', value: { viewTransitionName: '' } },
  }]).code;
  expect(stripped).not.toContain('view-transition-name');
  expect(stripped).toContain('className="card"');
  expect(stripped).toContain('color: "red"');
  const upper = '<div STYLE="view-transition-name: hero"></div>\n';
  const blank = transformTemplateBatch('index.html', upper, [{ line: 1, column: 1, change: { type: 'style', value: { viewTransitionName: null } } }], defaultTailwindTheme()).code;
  expect(blank).not.toContain('hero');
  expect(blank).not.toContain('null');
});

test('a dissolving page link writes the stylesheet, and undo restores both files', async () => {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'glide-vt-')));
  roots.push(root);
  const page = '<body>\n  <main><div>Go</div></main>\n</body>\n';
  fs.mkdirSync(path.join(root, 'src'));
  fs.writeFileSync(path.join(root, 'index.html'), page);
  fs.writeFileSync(path.join(root, 'src', 'index.css'), 'body { margin: 0; }\n');
  const store = new HistoryStore();
  const service = new MutationService(root, { onPersist: diffs => store.push({ description: 'Edit', diffs }) });
  const column = page.split('\n')[1].indexOf('<div') + 1;
  const operation = (id: string, change: MutationOperation['change']): MutationOperation => ({
    operationId: id, filePath: 'index.html', expectedDigest: contentDigest(page), line: 2, column, change,
  });
  const none = await service.execute('vt-none', [operation('a', { type: 'retag', tagName: 'a', pageTransition: 'none', attributes: { href: '/pricing', 'data-transition': 'none' } })]);
  expect(none.error).toBeUndefined();
  expect(fs.readFileSync(path.join(root, 'src', 'index.css'), 'utf8')).toBe('body { margin: 0; }\n');
  expect(fs.readFileSync(path.join(root, 'index.html'), 'utf8')).toContain('data-transition="none"');

  const current = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
  const dissolve = await service.execute('vt-dissolve', [{
    ...operation('b', { type: 'retag', tagName: 'a', pageTransition: 'dissolve', attributes: { href: '/pricing', 'data-transition': null } }),
    expectedDigest: contentDigest(current),
  }]);
  expect(dissolve.error).toBeUndefined();
  const css = fs.readFileSync(path.join(root, 'src', 'index.css'), 'utf8');
  expect(css.startsWith('body { margin: 0; }\n')).toBe(true);
  expect(css).toContain('navigation: auto;');
  expect(fs.readFileSync(path.join(root, 'index.html'), 'utf8')).not.toContain('data-transition');

  const undone = await service.restoreHistory('vt-undo', store, 'undo');
  expect(undone.success).toBe(true);
  expect(fs.readFileSync(path.join(root, 'src', 'index.css'), 'utf8')).toBe('body { margin: 0; }\n');
  expect(fs.readFileSync(path.join(root, 'index.html'), 'utf8')).toContain('data-transition="none"');

  fs.rmSync(path.join(root, 'src'), { recursive: true });
  const bare = await service.execute('vt-bare', [{
    ...operation('c', { type: 'class', property: 'padding', value: 8, pageTransition: 'dissolve' }),
    expectedDigest: contentDigest(fs.readFileSync(path.join(root, 'index.html'), 'utf8')),
  }]);
  expect(bare.error).toContain('stylesheet');
});

test('names are checked on what the whole batch leaves', () => {
  const theme = defaultTailwindTheme();
  const at = (source: string, needle: string) => {
    const index = source.indexOf(needle);
    const line = source.slice(0, index).split('\n').length;
    return { line, column: source.split('\n')[line - 1].indexOf(needle) + 1 };
  };
  const pair = 'const A = () => <main><h1>T</h1><p>x</p></main>;';
  expect(() => transformJSXBatch(pair, [
    { ...at(pair, '<h1'), change: { type: 'style', value: { viewTransitionName: 'hero' } } },
    { ...at(pair, '<h1'), change: { type: 'class', property: 'viewTransitionName', value: 'other', authoringRepresentation: 'tailwind' } },
    { ...at(pair, '<p'), change: { type: 'style', value: { viewTransitionName: 'hero' } } },
  ])).toThrow(/already used/);

  const named = 'const A = () => <h1 className="card [view-transition-name:hero]">T</h1>;';
  const cleared = transformJSXBatch(named, [{ ...at(named, '<h1'), change: { type: 'class', property: 'viewTransitionName', value: null, authoringRepresentation: 'tailwind' } }]).code;
  expect(cleared).not.toContain('view-transition-name');

  const spread = 'const tone = "red"; const A = () => <h1 style={{ ...{ viewTransitionName: "hero" }, color: tone }}>T</h1>;';
  expect(() => transformJSXBatch(spread, [{ ...at(spread, '<h1'), change: { type: 'class', property: 'viewTransitionName', value: '', authoringRepresentation: 'tailwind' } }])).toThrow(/cannot clear/);
  const literal = 'const A = () => <h1 className={`card [view-transition-name:hero]`}>T</h1>;';
  expect(() => transformJSXBatch(literal, [{ ...at(literal, '<h1'), change: { type: 'style', value: { viewTransitionName: '' } } }])).toThrow(/cannot clear/);

  const html = '<main>\n<div></div>\n<p></p>\n</main>\n';
  expect(() => transformTemplateBatch('index.html', html, [
    { ...at(html, '<div'), change: { type: 'style', value: { viewTransitionName: 'hero' } } },
    { ...at(html, '<div'), change: { type: 'class', property: 'viewTransitionName', value: 'card', pseudoState: 'hover', authoringRepresentation: 'tailwind' } },
    { ...at(html, '<p'), change: { type: 'style', value: { viewTransitionName: 'hero' } } },
  ], theme)).toThrow(/already used/);
});

test('one element counts once, and unrelated attributes do not block a clear', () => {
  const at = (source: string, needle: string) => {
    const index = source.indexOf(needle);
    const line = source.slice(0, index).split('\n').length;
    return { line, column: source.split('\n')[line - 1].indexOf(needle) + 1 };
  };
  const both = 'const A = () => <h1 className="[view-transition-name:hero]">T</h1>;';
  expect(transformJSXBatch(both, [{ ...at(both, '<h1'), change: { type: 'style', value: { viewTransitionName: 'hero' } } }]).code).toMatch(/viewTransitionName/);

  const titled = 'const A = () => <h1 title="view-transition-name docs" className="card [view-transition-name:hero]">T</h1>;';
  const cleared = transformJSXBatch(titled, [{ ...at(titled, '<h1'), change: { type: 'class', property: 'viewTransitionName', value: '', authoringRepresentation: 'tailwind' } }]).code;
  expect(cleared).not.toContain('[view-transition-name:hero]');

  const html = '<main>\n<div title="viewTransitionName" class="card [view-transition-name:hero]"></div>\n</main>\n';
  const template = transformTemplateBatch('index.html', html, [{ ...at(html, '<div'), change: { type: 'class', property: 'viewTransitionName', value: '', authoringRepresentation: 'tailwind' } }], defaultTailwindTheme()).code;
  expect(template).not.toContain('[view-transition-name:hero]');
  expect(template).not.toContain('style=');
});

test('an upper-case HTML style attribute still counts as setting the name', () => {
  const html = '<main>\n<div STYLE="view-transition-name: hero" class="card"></div>\n</main>\n';
  const index = html.indexOf('<div'), line = html.slice(0, index).split('\n').length;
  const code = transformTemplateBatch('index.html', html, [{ line, column: 1,
    change: { type: 'class', property: 'viewTransitionName', value: '', authoringRepresentation: 'tailwind' } }], defaultTailwindTheme()).code;
  expect(code).not.toMatch(/view-transition-name/i);
  expect(code).toContain('class="card"');
});

test('a > inside a quoted attribute does not end the opening tag', () => {
  expect(transitionNameUses('<h1 title="a > b" className="[view-transition-name:hero]" style={{ viewTransitionName: "hero" }}>T</h1>', 'hero')).toBe(1);
  expect(transitionNameUses('<h1 className="[view-transition-name:hero]">T</h1><p style={{ viewTransitionName: "hero" }}>x</p>', 'hero')).toBe(2);
});

test('an unquoted unrelated attribute does not block a clear', () => {
  const html = '<main>\n<div title=view-transition-name class="card [view-transition-name:hero]"></div>\n</main>\n';
  const code = transformTemplateBatch('index.html', html, [{ line: 2, column: 1,
    change: { type: 'class', property: 'viewTransitionName', value: '', authoringRepresentation: 'tailwind' } }], defaultTailwindTheme()).code;
  expect(code).not.toContain('[view-transition-name:hero]');
  expect(code).not.toContain('style=');
});

test('quotes and expressions inside an opening tag do not split it', () => {
  expect(transitionNameUses('<h1 class="[view-transition-name:hero]" title="a < b" style="view-transition-name: hero">T</h1>', 'hero')).toBe(1);
  expect(transitionNameUses('<h1 className="[view-transition-name:hero]" onClick={() => go(a < b)} style={{ viewTransitionName: "hero" }}>T</h1>', 'hero')).toBe(1);
  expect(transitionNameUses('<p>{a<b ? "x" : "y"}</p><h1 className="[view-transition-name:hero]">T</h1><h2 style={{ viewTransitionName: "hero" }}>U</h2>', 'hero')).toBe(2);
  expect(transitionNameUses('<style>.a { view-transition-name: hero } .b { view-transition-name: hero }</style>', 'hero')).toBe(2);
});

test('nested JSX owns its own name, and a clear refuses a style the code computes', () => {
  const at = (source: string, needle: string) => {
    const index = source.indexOf(needle);
    const line = source.slice(0, index).split('\n').length;
    return { line, column: source.split('\n')[line - 1].indexOf(needle) + 1 };
  };
  expect(transitionNameUses('<section style={{ viewTransitionName: "hero" }} children={<h1 style={{ viewTransitionName: "hero" }}>T</h1>} />', 'hero')).toBe(2);
  const nested = 'const A = () => <section children={<h1 style={{ viewTransitionName: "hero" }}>T</h1>} />;';
  expect(() => transformJSXBatch(nested, [{ ...at(nested, '<section'), change: { type: 'style', value: { viewTransitionName: 'hero' } } }])).toThrow(/already used/);

  const clear = { type: 'class', property: 'viewTransitionName', value: '', authoringRepresentation: 'tailwind' };
  const computed = 'const styles = { viewTransitionName: "hero" }; const A = () => <h1 className="[view-transition-name:hero]" style={styles}>T</h1>;';
  expect(() => transformJSXBatch(computed, [{ ...at(computed, '<h1'), change: clear }])).toThrow(/cannot clear/);
  const literal = 'const tone = "red"; const A = () => <h1 className="[view-transition-name:hero]" style={{ color: tone }}>T</h1>;';
  expect(transformJSXBatch(literal, [{ ...at(literal, '<h1'), change: clear }]).code).not.toContain('view-transition-name');

  const vue = '<template>\n<div :style.camel="{ viewTransitionName: \'hero\' }" class="card [view-transition-name:hero]"></div>\n</template>\n';
  // A bound style may set the name at runtime, so the clear is refused rather than half done.
  expect(() => transformTemplateBatch('App.vue', vue, [{ ...at(vue, '<div'), change: clear }], defaultTailwindTheme()))
    .toThrow(/^UNSUPPORTED_OPERATION: Preserve the dynamic Vue binding in source/);
});

test('a clear is refused when a style object has a computed key', () => {
  const code = 'const key = "viewTransitionName"; const A = () => <h1 className="[view-transition-name:hero]" style={{ [key]: "hero" }}>T</h1>;';
  const line = 1, column = code.indexOf('<h1') + 1;
  expect(() => transformJSXBatch(code, [{ line, column, change: { type: 'class', property: 'viewTransitionName', value: '', authoringRepresentation: 'tailwind' } }])).toThrow(/cannot clear/);
});

test('comments inside a style expression do not hide a computed key, spread or variable', () => {
  const clear = { type: 'class', property: 'viewTransitionName', value: '', authoringRepresentation: 'tailwind' };
  const run = (code: string) => transformJSXBatch(code, [{ line: 1, column: code.indexOf('<h1') + 1, change: clear }]).code;
  const pre = 'const key = "viewTransitionName", styles = {}, base = {}, tone = "red"; const A = () => ';
  expect(() => run(pre + '<h1 className="[view-transition-name:hero]" style={{ /* note */ [key]: "hero" }}>T</h1>;')).toThrow(/cannot clear/);
  expect(() => run(pre + '<h1 className="[view-transition-name:hero]" style={{ /* a */ ...base }}>T</h1>;')).toThrow(/cannot clear/);
  expect(() => run(pre + '<h1 className="[view-transition-name:hero]" style={/* b */ styles}>T</h1>;')).toThrow(/cannot clear/);
  expect(run(pre + '<h1 className="[view-transition-name:hero]" style={ { color: tone } }>T</h1>;')).not.toContain('view-transition-name');
});

test('entryStylesheets and findMainStylesheet prefer the active entry import graph in cascade order', async () => {
  const { entryStylesheets } = await import('../../packages/core/src/tailwind-theme.js');
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'glide-entry-css-'));
  roots.push(root);
  fs.mkdirSync(path.join(root, 'src'), { recursive: true });
  fs.writeFileSync(path.join(root, 'src', 'main.tsx'), "import './app.css';\n");
  fs.writeFileSync(path.join(root, 'src', 'tokens.css'), ':root { --brand: #111; }\n');
  fs.writeFileSync(path.join(root, 'src', 'app.css'), '@import "./tokens.css";\nbody { color: var(--brand); }\n');
  fs.writeFileSync(path.join(root, 'src', 'z-overrides.css'), '@import "tailwindcss";\n@theme { --color-brand: #999; }\n');

  expect(entryStylesheets(root)).toEqual([
    path.resolve(root, 'src', 'tokens.css'),
    path.resolve(root, 'src', 'app.css'),
  ]);
  expect(findMainStylesheet(root)).toBe(path.resolve(root, 'src', 'app.css'));
});
