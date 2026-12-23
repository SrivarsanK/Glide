import { afterEach, expect, test } from 'vitest';
import * as fs from 'node:fs';
import * as path from 'node:path';
import * as os from 'node:os';
import { MutationService, contentDigest, type MutationOperation } from '../../packages/server/src/mutation-service.js';
import { HistoryStore } from '../../packages/server/src/history-manager.js';
import { stampHTMLTemplate } from '../../packages/core/src/utils.js';

const roots: string[] = [];
afterEach(() => { for (const root of roots.splice(0)) fs.rmSync(root, { recursive: true, force: true }); });

const source = [
  '---',
  "import Card from './Card.astro';",
  'const label = "Hi";',
  'const html = "<main class=\\"fake\\">";',
  '---',
  '<!-- <main class="comment"> -->',
  '<main class="p-2" data-x={label > "a" ? "}" : `>`}><button disabled>Save</button><span>{label}</span><i class:list={["x"]}>i</i><Card {...Astro.props}>c</Card><b {...Astro.props}>b</b></main>',
  '<style>main { color: red; }</style>',
  '',
].join('\n');
const line = 7;
const column = (tag: string) => source.split('\n')[line - 1].indexOf(tag) + 1;

function fixture() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'glide-astro-'));
  roots.push(root);
  fs.writeFileSync(path.join(root, 'Page.astro'), source);
  const store = new HistoryStore();
  const service = new MutationService(root, { onPersist: diffs => store.push({ description: 'Edit', diffs }) });
  const operation = (id: string, tag: string, change: MutationOperation['change']): MutationOperation => ({
    operationId: id, filePath: 'Page.astro', expectedDigest: contentDigest(source), line, column: column(tag), change });
  return { service, store, operation, read: () => fs.readFileSync(path.join(root, 'Page.astro'), 'utf8') };
}

test('class, style and text edits save to an Astro template and keep the rest of the file', async () => {
  const f = fixture();
  const result = await f.service.execute('astro-1', [
    f.operation('a', '<main', { type: 'class', property: 'padding', value: 16 }),
    f.operation('b', '<button', { type: 'text', value: 'Send' }),
    f.operation('c', '<button', { type: 'style', value: { opacity: '0.5' } }),
  ]);
  expect(result.error).toBeUndefined();
  const after = f.read().split('\n');
  expect(after[line - 1]).toContain('<main class="p-4" data-x={label > "a" ? "}" : `>`}>');
  expect(after[line - 1]).toContain('<button style="opacity: 0.5" disabled>Send</button>');
  expect(after.filter((_, index) => index !== line - 1)).toEqual(source.split('\n').filter((_, index) => index !== line - 1));
  // Elements after an edit on the same line move; the editor gets their new positions.
  const span = result.selectionRemaps.find(item => item.oldSourceId.endsWith(`Page.astro:${line}:${column('<span')}`))!;
  expect(after[line - 1].indexOf('<span') + 1).toBe(span.newCoordinates.column);
});

test('the positions Glide edits are the positions the stamp gives', () => {
  const stamped = stampHTMLTemplate(source, 'Page.astro');
  for (const tag of ['<main', '<button', '<span']) {
    expect(stamped).toContain(`${tag} data-gl-source="Page.astro:${line}:${column(tag)}"`);
  }
  // Mid-file horizontal-rule dashes in Astro must not be treated as frontmatter.
  const withDashes = '---\nconst x = 1;\n---\n<p>top</p>\n---\n<p>mid</p>\n---\n';
  const stampedDashes = stampHTMLTemplate(withDashes, 'Page.astro');
  expect(stampedDashes).toContain('<p data-gl-source="Page.astro:4:1">top</p>');
  expect(stampedDashes).toContain('<p data-gl-source="Page.astro:6:1">mid</p>');
  const noFrontmatterDashes = '<p>top</p>\n---\n<p>mid</p>\n---\n';
  const stampedNoFm = stampHTMLTemplate(noFrontmatterDashes, 'Page.astro');
  expect(stampedNoFm).toContain('<p data-gl-source="Page.astro:1:1">top</p>');
  expect(stampedNoFm).toContain('<p data-gl-source="Page.astro:3:1">mid</p>');
});

test('undo restores the Astro file', async () => {
  const f = fixture();
  await f.service.execute('astro-2', [f.operation('a', '<main', { type: 'class', property: 'padding', value: 16 })]);
  expect((await f.service.restoreHistory('undo-1', f.store, 'undo')).success).toBe(true);
  expect(f.read()).toBe(source);
});

test('an Astro page can delete an element and leave the rest of the file', async () => {
  const f = fixture();
  const structural = await f.service.execute('astro-3', [f.operation('a', '<button', { type: 'delete' })]);
  expect(structural.error).toBeUndefined();
  expect(f.read()).not.toContain('<button');
  expect(f.read()).toContain('<Card');
  expect(f.read()).toContain("import Card from './Card.astro';");
});

test('unsupported Astro edits are refused and write nothing', async () => {
  const f = fixture();
  const refused = async (id: string, tag: string, change: MutationOperation['change'], reason: string) => {
    const result = await f.service.execute(id, [f.operation('a', tag, change)]);
    expect(result.success).toBe(false);
    expect(result.error).toContain(reason);
  };
  await refused('astro-4', '<span', { type: 'text', value: 'x' }, 'only literal text');
  await refused('astro-5', '<i', { type: 'class', property: 'padding', value: 16 }, 'class directive');
  await refused('astro-6', '<Card', { type: 'class', property: 'padding', value: 16 }, 'Components');
  await refused('astro-7', '<b {', { type: 'class', property: 'padding', value: 16 }, 'spread');
  await refused('astro-8', '<main', { type: 'text', value: 'x' }, 'only literal text');
  const missing = await f.service.execute('astro-9', [{ ...f.operation('a', '<main', { type: 'text', value: 'x' }), line: 4, column: 15 }]);
  expect(missing.error).toContain('NODE_NOT_FOUND');
  expect(f.read()).toBe(source);
});

test('the dev server puts the bridge into the Astro file that has the <head>, after stamping', async () => {
  const { glideSourceStamping } = await import('../../packages/vite-plugin/src/index.js');
  const plugin = glideSourceStamping({ editor: false }) as any;
  plugin.configResolved({ command: 'serve', root: '/project' });
  const page = '---\nconst a = 1;\n---\n<html>\n  <head><title>T</title></head>\n  <body><main class="p-2">Hi</main></body>\n</html>\n';
  const out: string = plugin.transform.handler(page, '/project/src/pages/index.astro').code;
  expect(out).toContain('<head><script is:inline src="/__glide_bridge.js" data-glide-bridge="1"></script>');
  // The stamp holds the position in the file on disk, not in the file with the bridge in it.
  expect(out).toContain('<main data-gl-source="src/pages/index.astro:6:9" class="p-2">');
  expect(out).not.toMatch(/<(html|head|body|title) data-gl-source/);
  const component: string = plugin.transform.handler('<article class="p-2">x</article>\n', '/project/src/components/Card.astro').code;
  expect(component).not.toContain('<script');
});

test('Astro double-editing quoted styles and reading HTML entities preserves values without corruption', async () => {
  const { readAstroAttributeAt, setAstroAttributeAt, setAstroStyleAt } = await import('../../packages/adapters/astro/src/template.js');
  const { mergeInlineStyle, parseInlineStyle } = await import('../../packages/core/src/style-utils.js');

  // Double-editing quoted CSS values must decode &quot; before re-parsing inline styles.
  const first = setAstroStyleAt('<div>Hi</div>\n', 1, 1, { fontFamily: '"Inter", sans-serif' });
  expect(first).toBe('<div style="font-family: &quot;Inter&quot;, sans-serif">Hi</div>\n');
  const second = setAstroStyleAt(first, 1, 1, { color: 'blue' });
  expect(second).toBe('<div style="font-family: &quot;Inter&quot;, sans-serif; color: blue">Hi</div>\n');

  // readAstroAttributeAt decodes entities cleanly without double-escaping on write-back.
  const encoded = '<a href="/search?a=1&amp;b=2" title="Use &lt;b&gt; &amp; &quot;co&quot;">Go</a>\n';
  expect(readAstroAttributeAt(encoded, 1, 1, 'href')).toBe('/search?a=1&b=2');
  expect(readAstroAttributeAt(encoded, 1, 1, 'title')).toBe('Use <b> & "co"');
  const rewritten = setAstroAttributeAt(encoded, 1, 1, 'href', readAstroAttributeAt(encoded, 1, 1, 'href') as string);
  expect(rewritten).toBe(encoded);

  // parseInlineStyle & mergeInlineStyle handle data URIs, property deletion, and CSS custom properties.
  const dataUri = 'background-image: url(data:image/png;base64,AAAA); color: red';
  expect(parseInlineStyle(dataUri)).toEqual({
    'background-image': 'url(data:image/png;base64,AAAA)',
    color: 'red',
  });
  expect(mergeInlineStyle(dataUri, { color: '' })).toBe('background-image: url(data:image/png;base64,AAAA)');
  expect(mergeInlineStyle('color: red', { '--brandColor': '#ff0000' })).toBe('color: red; --brandColor: #ff0000');
});

test('Astro scanner handles attrs with <, {a<b}, spaced =, unquoted />, scripts, regex/template braces, uppercase voids, closing prefix, and {id} shorthand', async () => {
  const {
    listAstroElements,
    readAstroClassAt,
    readAstroTagAt,
    setAstroClassAt,
    setAstroTextAt,
  } = await import('../../packages/adapters/astro/src/template.js');

  // 1. `<word` inside attrs and `{a<b}` are not counted as tags.
  const tricky = '<div title="<email>">{a<b ? "yes" : "no"}<span>ok</span></div>\n';
  expect(listAstroElements(tricky)).toEqual([{ line: 1, column: 1 }, { line: 1, column: tricky.indexOf('<span') + 1 }]);

  // 2. Spaced `class = "p-2"` and unquoted `<input type=text/>`.
  const spaced = '<div class = "p-2"><input type=text/><span>Hi</span></div>\n';
  expect(readAstroClassAt(spaced, 1, 1)).toBe('p-2');
  expect(setAstroClassAt(spaced, 1, 1, 'p-4')).toContain('<div class="p-4">');
  expect(readAstroTagAt(spaced, 1, 1).childTags).toEqual(['input', 'span']);

  // 3. Self-closing `<script />` and `<!--` inside `<script>` do not blank template body.
  const scripts = '<script src="/a.js" />\n<main><p>Keep</p></main>\n<script>const s = "<!--";</script>\n<section>After</section>\n<!-- real comment -->\n';
  const tags = listAstroElements(scripts);
  expect(tags).toEqual([
    { line: 2, column: 1 },
    { line: 2, column: 7 },
    { line: 4, column: 1 },
  ]);

  // 4. `closeBrace` handles regex literals, comments, and nested template literals.
  const exprs = '<div data-a={/}/.test(x)} data-b={/* } */ 1} data-c={`x ${ok ? `}` : ""}`} class="p-2">Hi</div>\n';
  expect(readAstroClassAt(exprs, 1, 1)).toBe('p-2');
  expect(setAstroClassAt(exprs, 1, 1, 'p-4')).toContain('class="p-4">Hi</div>');

  // 5. Uppercase `<BR>`/`<IMG>` are treated as void tags, not containers.
  const upperVoid = '<div><BR><IMG src="/a.png"><p>Sibling</p></div>\n';
  expect(readAstroTagAt(upperVoid, 1, upperVoid.indexOf('<p>') + 1).ancestors).toEqual(['div']);

  // 6. Closing-tag prefix collision (`</p` must not match `</pre>`).
  expect(() => setAstroTextAt('<p>hello</pre></p>\n', 1, 1, 'world')).toThrow('only literal text');

  // 7. Astro `{id}` shorthand allows editing `class` while refusing dynamic `id`.
  const shorthand = '<div {id} class="p-2">Hi</div>\n';
  expect(setAstroClassAt(shorthand, 1, 1, 'p-4')).toBe('<div {id} class="p-4">Hi</div>\n');
  expect(() => setAstroTextAt(shorthand, 1, 1, 'Yo')).not.toThrow();
  const { setAstroAttributeAt } = await import('../../packages/adapters/astro/src/template.js');
  expect(() => setAstroAttributeAt(shorthand, 1, 1, 'id', 'hero')).toThrow(/dynamic Astro id/);
});

test('Astro stamper and scanner ignore TS generics, JS strings/comments, and nested template braces inside expressions', async () => {
  const { listAstroElements, listAstroSpans, readAstroTagAt } = await import('../../packages/adapters/astro/src/template.js');
  const { defaultTailwindTheme } = await import('../../packages/core/src/tailwind-tokens.js');
  const { transformTemplateBatch } = await import('../../packages/server/src/template-mutations.js');

  const astro = [
    '<section>',
    '  {items.map<string>(x => <li>{x}</li>)}',
    '  {(val as Promise<number>)}',
    '  {new Map<string, Array<boolean>>()}',
    '  {ok ? "<span>fake</span>" : <p>real</p>}',
    '  {/* <div>comment</div> */ <em>live</em>}',
    '  {`a ${ok ? `}` : ""}` && <i>expr</i>}',
    '</section>',
    '<aside>After</aside>',
    '',
  ].join('\n');

  const stamped = stampHTMLTemplate(astro, 'Page.astro');
  expect(stamped).not.toContain('<string data-gl-source');
  expect(stamped).not.toContain('<number data-gl-source');
  expect(stamped).not.toContain('<boolean data-gl-source');
  expect(stamped).toContain('"<span>fake</span>"');
  expect(stamped).not.toContain('<span data-gl-source');
  expect(stamped).not.toContain('<div data-gl-source');
  expect(stamped).toContain('<li data-gl-source="Page.astro:2:27">{x}</li>');
  expect(stamped).toContain('<p data-gl-source="Page.astro:5:31">real</p>');
  expect(stamped).toContain('<em data-gl-source="Page.astro:6:29">live</em>');
  expect(stamped).toContain('<i data-gl-source="Page.astro:7:28">expr</i>');
  expect(stamped).toContain('<aside data-gl-source="Page.astro:9:1">After</aside>');

  const elements = listAstroElements(astro);
  expect(elements).toEqual([
    { line: 1, column: 1 },
    { line: 2, column: 27 },
    { line: 5, column: 31 },
    { line: 6, column: 29 },
    { line: 7, column: 28 },
    { line: 9, column: 1 },
  ]);
  expect(readAstroTagAt(astro, 1, 1).childTags).toEqual(['li', 'p', 'em', 'i']);
  expect(readAstroTagAt(astro, 9, 1).ancestors).toEqual([]);

  const spans = listAstroSpans(astro);
  expect(spans.find(s => s.line === 7 && s.column === 28)?.inExpression).toBe(true);
  expect(() => transformTemplateBatch('Page.astro', astro, [{
    line: 7, column: 28, change: { type: 'delete' },
  }], defaultTailwindTheme())).toThrow(/inside an expression/);

  const edited = transformTemplateBatch('Page.astro', astro, [{
    line: 9, column: 1, change: { type: 'text', value: 'Updated' },
  }], defaultTailwindTheme()).code;
  expect(edited).toContain('<aside>Updated</aside>');
  expect(edited).toContain('items.map<string>');
});

test('Astro frontmatter scanner skips --- fences inside template literals, strings, comments, and regexes', async () => {
  const { defaultTailwindTheme } = await import('../../packages/core/src/tailwind-tokens.js');
  const { buildComponentTree } = await import('../../packages/core/src/tree.js');
  const { transformTemplateBatch } = await import('../../packages/server/src/template-mutations.js');

  const page = [
    '---',
    'const markdown = `',
    '---',
    'title: Fake Frontmatter',
    '---',
    '<div class="fake"><head></head></div>',
    '`;',
    '/* multi-line comment',
    '---',
    '*/',
    'const re = /"/.source;',
    '---',
    '<section class="p-2">Real body</section>',
    '',
  ].join('\n');

  const stamped = stampHTMLTemplate(page, 'Front.astro');
  expect(stamped).toContain('<div class="fake"><head></head></div>');
  expect(stamped).not.toContain('title: Fake Frontmatter\n---\n<div data-gl-source');
  expect(stamped).toContain('<section data-gl-source="Front.astro:13:1" class="p-2">Real body</section>');

  const tree = buildComponentTree(page, 'Front.astro');
  expect(tree.map(node => node.name)).toEqual(['section']);

  const edited = transformTemplateBatch('Front.astro', page, [{
    line: 13, column: 1, change: { type: 'class', property: 'padding', value: 16 },
  }], defaultTailwindTheme()).code;
  expect(edited).toContain('<section class="p-4">Real body</section>');
  expect(edited).toContain('<div class="fake"><head></head></div>');

  const emptyFm = stampHTMLTemplate('---\n---\n<main>Empty FM</main>\n', 'Empty.astro');
  expect(emptyFm).toContain('<main data-gl-source="Empty.astro:3:1">Empty FM</main>');
});

test('Astro template mutations validate stale hashes, forward color tokens, and scope id checks to markup', async () => {
  const { defaultTailwindTheme } = await import('../../packages/core/src/tailwind-tokens.js');
  const { computeNodeHash } = await import('../../packages/core/src/utils.js');
  const { listAstroSpans, readAstroClassAt, setAstroClassAt } = await import('../../packages/adapters/astro/src/template.js');
  const { transformTemplateBatch } = await import('../../packages/server/src/template-mutations.js');

  const theme = defaultTailwindTheme();
  theme.version = 4;
  theme.colors.set('brand', '#3b82f6');
  theme.colors.set('accent', '#3b82f6');
  theme.projectColors.add('brand');
  theme.projectColors.add('accent');

  const astro = [
    '---',
    'const id = "hero";',
    '---',
    '<main><div class="box">Hi</div><section>Keep</section></main>',
    '',
  ].join('\n');
  const col = (needle: string) => astro.split('\n')[3].indexOf(needle) + 1;

  expect(() => transformTemplateBatch('Page.astro', astro, [{
    line: 4, column: col('<div'), hash: 'deadbeef', change: { type: 'text', value: 'Nope' },
  }], theme)).toThrow('STALE_NODE');

  const divSpan = listAstroSpans(astro).find(s => s.line === 4 && s.column === col('<div'))!;
  const painted = transformTemplateBatch('Page.astro', astro, [{
    line: 4, column: col('<div'), hash: computeNodeHash(astro.slice(divSpan.start, divSpan.end)),
    change: { type: 'style', authoringRepresentation: 'tailwind', value: { backgroundColor: '#3b82f6' }, tokens: { backgroundColor: 'accent' } },
  }], theme);
  expect(painted.code).toContain('bg-accent');
  expect(painted.code).not.toContain('bg-brand');

  const sectionRemap = painted.remaps.find(r => r.oldColumn === col('<section'))!;
  expect(sectionRemap.newHash).toMatch(/^[a-f0-9]{8}$/);
  expect(sectionRemap.newHash).not.toBe('00000000');

  const withId = transformTemplateBatch('Page.astro', painted.code, [{
    line: sectionRemap.newCoordinates.line, column: sectionRemap.newCoordinates.column, hash: sectionRemap.newHash,
    change: { type: 'attribute', property: 'id', value: 'hero' },
  }], theme);
  expect(withId.code).toContain('<section id="hero">Keep</section>');

  expect(() => transformTemplateBatch('Page.astro', withId.code, [{
    line: 4, column: col('<div'),
    change: { type: 'attribute', property: 'id', value: 'hero' },
  }], theme)).toThrow('INVALID_PROP');

  const dotted = '---\nconst obj = { return: 10 };\n---\n<div data-x={obj.return / 2} class="p-2">Hi</div>\n';
  const dottedCol = dotted.split('\n')[3].indexOf('<div') + 1;
  expect(stampHTMLTemplate(dotted, 'Page.astro')).toContain('data-gl-source="Page.astro:4:1"');
  const dottedEdited = transformTemplateBatch('Page.astro', dotted, [{
    line: 4, column: dottedCol, change: { type: 'class', property: 'padding', value: 16 },
  }], theme).code;
  expect(dottedEdited).toContain('<div data-x={obj.return / 2} class="p-4">Hi</div>');

  const spreadObj = '---\nconst x = "";\n---\n<div data-x={{ ...typeof /}/.test(x) }} class="p-2">Hi</div>\n';
  expect(readAstroClassAt(spreadObj, 4, 1)).toBe('p-2');
  expect(setAstroClassAt(spreadObj, 4, 1, 'p-4')).toContain('class="p-4">Hi</div>');

  const spreadTag = '---\nconst a = 1;\n---\n<section {...(typeof /}/ ? {} : {})}><p class="p-2">Inside</p></section>\n';
  expect(stampHTMLTemplate(spreadTag, 'Page.astro')).toContain('<p data-gl-source="Page.astro:4:');
  expect(setAstroClassAt(spreadTag, 4, spreadTag.split('\n')[3].indexOf('<p') + 1, 'p-4')).toContain('<p class="p-4">Inside</p>');

  const commentDiv = '---\nconst a = 4, b = 2;\n---\n<div data-x={a // comment\n/ b} class="p-2">Hi</div>\n';
  expect(readAstroClassAt(commentDiv, 4, 1)).toBe('p-2');
  expect(setAstroClassAt(commentDiv, 4, 1, 'p-4')).toContain('class="p-4">Hi</div>');
  expect(stampHTMLTemplate(commentDiv, 'Page.astro')).toContain('data-gl-source="Page.astro:4:1"');
});

test('HTML5 named character references in Astro attributes survive unrelated edits', async () => {
  const { readAstroAttributeAt, readAstroClassAt, setAstroClassAt } = await import('../../packages/adapters/astro/src/template.js');
  const { transformTemplateBatch } = await import('../../packages/server/src/template-mutations.js');
  const { defaultTailwindTheme } = await import('../../packages/core/src/tailwind-tokens.js');

  const theme = defaultTailwindTheme();
  theme.version = 4;

  const decodedEntityDoc = '<div class="content-[\'&copy;\'] p-2">Hi</div>\n';
  const padded = transformTemplateBatch('Page.astro', decodedEntityDoc, [{
    line: 1, column: 1, change: { type: 'class', property: 'padding', value: 16 },
  }], theme).code;
  expect(padded).toBe('<div class="content-[\'©\'] p-4">Hi</div>\n');
  expect(padded).not.toContain('&amp;copy;');

  const literalRefDoc = '<div class="content-[\'&amp;copy;\'] p-2">Hi</div>\n';
  const paddedLiteral = transformTemplateBatch('Page.astro', literalRefDoc, [{
    line: 1, column: 1, change: { type: 'class', property: 'padding', value: 16 },
  }], theme).code;
  expect(paddedLiteral).toBe('<div class="content-[\'&amp;copy;\'] p-4">Hi</div>\n');
  expect(readAstroClassAt(paddedLiteral, 1, 1)).toBe("content-['&copy;'] p-4");

  expect(setAstroClassAt('<div class="a">Hi</div>', 1, 1, "content-['&copy;']")).toBe('<div class="content-[\'&amp;copy;\']">Hi</div>');
  expect(readAstroAttributeAt('<a href="/search?a=1&copy=2">Go</a>', 1, 1, 'href')).toBe('/search?a=1&copy=2');
});

test('Astro indexed position lookup edits the last element of a 2,000-line file accurately', async () => {
  const { listAstroElements, listAstroSpans, setAstroClassAt } = await import('../../packages/adapters/astro/src/template.js');
  const lines = ['---', 'const title = "Big";', '---', '<main>', ...Array.from({ length: 1995 }, (_, i) => `  <p class="row-${i}">Row ${i}</p>`), '</main>'];
  const doc = lines.join('\n') + '\n';
  const elements = listAstroElements(doc);
  const spans = listAstroSpans(doc);
  expect(elements).toHaveLength(1996);
  expect(spans).toHaveLength(1996);
  expect(elements.at(-1)).toEqual({ line: 1999, column: 3 });
  expect(spans.at(-1)).toMatchObject({ line: 1999, column: 3 });

  const edited = setAstroClassAt(doc, 1999, 3, 'row-1994 p-4');
  expect(edited.split('\n')[1998]).toBe('  <p class="row-1994 p-4">Row 1994</p>');
  expect(() => setAstroClassAt(doc, 1999, 999, 'nope')).toThrow('NODE_NOT_FOUND');
});
