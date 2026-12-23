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
  '<script lang="ts">',
  '  let label: string = "Hi";',
  '  let tone = "red";',
  '</script>',
  '<svelte:head><title>Demo</title></svelte:head>',
  '{#if label}',
  '  <main class="p-2"><button disabled={!label}>Save</button><span>{label}</span><i class="x {tone}">i</i></main>',
  '{/if}',
  '<style>main { color: red; }</style>',
  '',
].join('\n');
const line = 7;
const column = (tag: string) => source.split('\n')[line - 1].indexOf(tag) + 1;

function fixture() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'glide-svelte-'));
  roots.push(root);
  fs.writeFileSync(path.join(root, 'App.svelte'), source);
  const store = new HistoryStore();
  const service = new MutationService(root, { onPersist: diffs => store.push({ description: 'Edit', diffs }) });
  const operation = (id: string, tag: string, change: MutationOperation['change']): MutationOperation => ({
    operationId: id, filePath: 'App.svelte', expectedDigest: contentDigest(source), line, column: column(tag), change });
  return { service, store, operation, read: () => fs.readFileSync(path.join(root, 'App.svelte'), 'utf8') };
}

test('class, style and text edits save to a Svelte template and keep the rest of the file', async () => {
  const f = fixture();
  const result = await f.service.execute('svelte-1', [
    f.operation('a', '<main', { type: 'class', property: 'padding', value: 16 }),
    f.operation('b', '<button', { type: 'text', value: 'Send' }),
    f.operation('c', '<button', { type: 'style', value: { opacity: '0.5' } }),
  ]);
  expect(result.error).toBeUndefined();
  const after = f.read().split('\n');
  expect(after[line - 1]).toContain('<main class="p-4">');
  expect(after[line - 1]).toContain('<button style="opacity: 0.5" disabled={!label}>Send</button>');
  expect(after[line - 1]).toContain('<span>{label}</span>');
  expect(after.filter((_, index) => index !== line - 1)).toEqual(source.split('\n').filter((_, index) => index !== line - 1));
  // Elements after an edit on the same line move; the editor gets their new positions.
  const span = result.selectionRemaps.find(item => item.oldSourceId.endsWith(`App.svelte:${line}:${column('<span')}`))!;
  expect(after[line - 1].indexOf('<span') + 1).toBe(span.newCoordinates.column);
});

test('undo restores the Svelte file', async () => {
  const f = fixture();
  await f.service.execute('svelte-2', [f.operation('a', '<main', { type: 'class', property: 'padding', value: 16 })]);
  expect((await f.service.restoreHistory('undo-1', f.store, 'undo')).success).toBe(true);
  expect(f.read()).toBe(source);
});

test('a Svelte template can delete an element and leave the rest of the file', async () => {
  const f = fixture();
  const structural = await f.service.execute('svelte-3', [f.operation('a', '<button', { type: 'delete' })]);
  expect(structural.error).toBeUndefined();
  const after = f.read();
  expect(after).not.toContain('<button');
  expect(after).toContain('<span>{label}</span>');
  expect(after).toContain('let label: string = "Hi";');
  expect(structural.deletedSourceIds?.some(id => id.endsWith(`App.svelte:${line}:${column('<button')}`))).toBe(true);
});

test('unsupported Svelte edits are refused and write nothing', async () => {
  const f = fixture();
  const dynamicText = await f.service.execute('svelte-4', [f.operation('a', '<span', { type: 'text', value: 'x' })]);
  expect(dynamicText.success).toBe(false);
  const dynamicClass = await f.service.execute('svelte-5', [f.operation('a', '<i', { type: 'class', property: 'padding', value: 16 })]);
  expect(dynamicClass.error).toContain('dynamic Svelte class');
  const missing = await f.service.execute('svelte-6', [{ ...f.operation('a', '<main', { type: 'text', value: 'x' }), column: 1 }]);
  expect(missing.error).toContain('NODE_NOT_FOUND');
  expect(f.read()).toBe(source);
});

test('stamping leaves namespaced tags such as <svelte:head> intact', () => {
  const stamped = stampHTMLTemplate(source, 'App.svelte');
  expect(stamped).toContain('<svelte:head>');
  // The Svelte compiler rejects an attribute on <title>.
  expect(stamped).toContain('<svelte:head><title>Demo</title></svelte:head>');
  expect(stamped).toContain(`<main data-gl-source="App.svelte:${line}:${column('<main')}"`);
});

test('Svelte adapter guards style:/class:/bind: directives, refuses void retag, tracks Components, and supports <style lang="scss">', async () => {
  const {
    readSvelteTagAt,
    renameSvelteTagAt,
    setSvelteAttributeAt,
    setSvelteClassAt,
    setSvelteStyleAt,
  } = await import('../../packages/adapters/svelte/src/template.js');

  const directives = '<div style:color="red" class:active={ok} bind:title={t}>Hi</div>\n';
  expect(() => setSvelteStyleAt(directives, 1, 1, { opacity: '0.5' })).toThrow(/style directive/);
  expect(() => setSvelteClassAt(directives, 1, 1, 'p-4')).toThrow(/class directive/);
  expect(() => setSvelteAttributeAt(directives, 1, 1, 'title', 'New')).toThrow(/bind:title/);
  expect(setSvelteAttributeAt(directives, 1, 1, 'id', 'hero')).toContain('id="hero"');

  expect(() => renameSvelteTagAt('<img src="/a.png" />\n', 1, 1, 'div')).toThrow('UNSUPPORTED_OPERATION');

  const withComponent = '<ul><ListItem><li>One</li></ListItem></ul>\n';
  expect(readSvelteTagAt(withComponent, 1, 1).childTags).toEqual(['ListItem']);
  expect(readSvelteTagAt(withComponent, 1, withComponent.indexOf('<li>') + 1).ancestors).toEqual(['ListItem', 'ul']);

  const scss = '<script lang="ts">let x: number = 1;</script>\n<main class="p-2">Hi</main>\n<style lang="scss">\n$accent: #6d28d9;\nmain { color: $accent; }\n</style>\n';
  const edited = setSvelteClassAt(scss, 2, 1, 'p-4');
  expect(edited).toContain('<main class="p-4">Hi</main>');
  expect(edited).toContain('$accent: #6d28d9;');
});

test('stamping scans Svelte mustache expressions inside quoted attributes without breaking on matching quotes or >', () => {
  const svelte = [
    '<div class="p-4 {active ? "bg-blue-500" : "bg-zinc-900"}">Hi</div>',
    '<div title="a {x > y ? "<span>fake</span>" : "<b>fake</b>"}" id="ok"><span>Real</span></div>',
    "<div class='a {ok ? 'x' : 'y'}'>Single</div>",
    '<div class="a {broken">Broken</div>',
  ].join('\n');
  const stamped = stampHTMLTemplate(svelte, 'App.svelte');
  expect(stamped).toContain('<div data-gl-source="App.svelte:1:1" class="p-4 {active ? "bg-blue-500" : "bg-zinc-900"}">Hi</div>');
  expect(stamped).toContain('<div data-gl-source="App.svelte:2:1" title="a {x > y ? "<span>fake</span>" : "<b>fake</b>"}" id="ok"><span data-gl-source="App.svelte:2:70">Real</span></div>');
  expect(stamped).not.toContain('<span data-gl-source="App.svelte:2:26">');
  expect(stamped).toContain("<div data-gl-source=\"App.svelte:3:1\" class='a {ok ? 'x' : 'y'}'>Single</div>");
  expect(stamped).toContain('<div class="a {broken">Broken</div>');
});

test('Svelte compiler validates hashes, forwards color tokens, handles spaced closing tags, and scopes id checks to markup', async () => {
  const { defaultTailwindTheme } = await import('../../packages/core/src/tailwind-tokens.js');
  const { computeNodeHash } = await import('../../packages/core/src/utils.js');
  const { listSvelteSpans, renameSvelteTagAt } = await import('../../packages/adapters/svelte/src/template.js');
  const { transformTemplateBatch } = await import('../../packages/server/src/template-mutations.js');

  const theme = defaultTailwindTheme();
  theme.version = 4;
  theme.colors.set('brand', '#3b82f6');
  theme.colors.set('accent', '#3b82f6');
  theme.projectColors.add('brand');
  theme.projectColors.add('accent');

  const svelte = [
    '<script>',
    'const id = "hero";',
    '</script>',
    '<main class="p-2"><div class="box">Hi</div ><section>Keep</section></main>',
    '',
  ].join('\n');
  const col = (needle: string) => svelte.split('\n')[3].indexOf(needle) + 1;

  expect(() => transformTemplateBatch('App.svelte', svelte, [{
    line: 4, column: col('<div'), hash: 'deadbeef', change: { type: 'text', value: 'Nope' },
  }], theme)).toThrow('STALE_NODE');

  expect(() => transformTemplateBatch('App.svelte', svelte, [{
    line: 4, column: col('<main'),
    change: { type: 'insert', elementType: 'rectangle', width: 50, height: 50, siblingId: `App.svelte:4:${col('<section')}:deadbeef`, position: 'before' },
  }], theme)).toThrow('STALE_NODE');

  const divSpan = listSvelteSpans(svelte).find(s => s.line === 4 && s.column === col('<div'))!;
  const painted = transformTemplateBatch('App.svelte', svelte, [{
    line: 4, column: col('<div'), hash: computeNodeHash(svelte.slice(divSpan.start, divSpan.end)),
    change: { type: 'class', property: 'backgroundColor', value: '#3b82f6', token: 'accent' },
  }], theme);
  expect(painted.code).toContain('bg-accent');
  expect(painted.code).not.toContain('bg-brand');

  const sectionRemap = painted.remaps.find(r => r.oldColumn === col('<section'))!;
  expect(sectionRemap.newHash).toMatch(/^[a-f0-9]{8}$/);
  expect(sectionRemap.newHash).not.toBe('00000000');

  const withId = transformTemplateBatch('App.svelte', painted.code, [{
    line: sectionRemap.newCoordinates.line, column: sectionRemap.newCoordinates.column, hash: sectionRemap.newHash,
    change: { type: 'attribute', property: 'id', value: 'hero' },
  }], theme);
  expect(withId.code).toContain('<section id="hero">Keep</section>');

  expect(() => transformTemplateBatch('App.svelte', withId.code, [{
    line: 4, column: col('<div'),
    change: { type: 'attribute', property: 'id', value: 'hero' },
  }], theme)).toThrow('INVALID_PROP');

  // Whitespace in closing tag preserves retag and container child insertion
  expect(renameSvelteTagAt('<div>Hi</div >\n', 1, 1, 'section')).toBe('<section>Hi</section >\n');
  const inserted = transformTemplateBatch('App.svelte', '<div class="box">Hi</div >\n', [{
    line: 1, column: 1, change: { type: 'insert', elementType: 'text', width: 80, height: 24 },
  }], theme);
  expect(inserted.code).toContain('New text');
  expect(inserted.remaps[0]?.newHash).toMatch(/^[a-f0-9]{8}$/);
});

test('Svelte indexed position lookup edits the last element of a 2,000-line file accurately', async () => {
  const { listSvelteElements, listSvelteSpans, setSvelteClassAt } = await import('../../packages/adapters/svelte/src/template.js');
  const lines = ['<main>', ...Array.from({ length: 1998 }, (_, i) => `  <p class="row-${i}">Row ${i}</p>`), '</main>'];
  const doc = lines.join('\n') + '\n';
  const elements = listSvelteElements(doc);
  const spans = listSvelteSpans(doc);
  expect(elements).toHaveLength(1999);
  expect(spans).toHaveLength(1999);
  expect(elements.at(-1)).toEqual({ line: 1999, column: 3 });
  expect(spans.at(-1)).toMatchObject({ line: 1999, column: 3 });

  const edited = setSvelteClassAt(doc, 1999, 3, 'row-1997 p-4');
  expect(edited.split('\n')[1998]).toBe('  <p class="row-1997 p-4">Row 1997</p>');
  expect(() => setSvelteClassAt(doc, 1999, 999, 'nope')).toThrow('NODE_NOT_FOUND');
});
