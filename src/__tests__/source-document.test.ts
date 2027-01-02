import { describe, expect, test } from 'vitest';
import { computeNodeHash, defaultTailwindTheme, type TailwindTheme } from '../../packages/core/src/index.js';
import { applyDocuments, openDocument, type DocumentEdit, type SourceDocument } from '../../packages/server/src/source-document.js';

const body = (cls: string, style: string) => [
  `<section ${cls}="p-2">`,
  '  <h2 title="t">One</h2>',
  `  <p ${style}>Two</p>`,
  '  <img src="/a.png" alt="A" />',
  '</section>',
];
const indented = (lines: string[], by: string) => lines.map(line => by + line);
const HTML = body('class', 'style="color: red"');

/** The same page in every language that Glide edits. */
const PAGES: Record<string, string> = {
  'App.tsx': ['export default function App() {', '  return (', ...indented(body('className', "style={{ color: 'red' }}"), '    '), '  );', '}', ''].join('\n'),
  'App.vue': ['<script setup>', 'const a = 1', '</script>', '', '<template>', ...indented(HTML, '  '), '</template>', ''].join('\n'),
  'App.svelte': ['<script>', '  let a = 1;', '</script>', '', ...HTML, ''].join('\n'),
  'App.astro': ['---', 'const a = 1;', '---', ...HTML, ''].join('\n'),
  'index.html': ['<!doctype html>', '<html>', '  <body>', ...indented(HTML, '    '), '  </body>', '</html>', ''].join('\n'),
};
const files = Object.keys(PAGES);
const theme: TailwindTheme = { ...defaultTailwindTheme(), version: 4 };

const open = (file: string, code = PAGES[file]) => openDocument(`/project/${file}`, code);
const tagOf = (document: SourceDocument, { start }: { start: number }) => /^<([\w.]+)/.exec(document.code.slice(start))![1];
const find = (document: SourceDocument, tag: string) => {
  const element = document.elements().find(item => tagOf(document, item) === tag);
  if (!element) throw new Error(`The page has no <${tag}>.`);
  return element;
};
const edit = (document: SourceDocument, tag: string, change: Record<string, unknown>, more: Partial<DocumentEdit> = {}): DocumentEdit => {
  const { line, column } = find(document, tag);
  return { line, column, change, ...more } as DocumentEdit;
};
/** A local reference counts its columns from 0. */
const ref = (document: SourceDocument, tag: string) => { const { line, column } = find(document, tag); return `line:${line}:col:${column - 1}`; };
const tags = (document: SourceDocument) => document.elements().filter(item => !['html', 'body', 'script', 'template'].includes(tagOf(document, item))).map(item => tagOf(document, item));
const changedLines = (before: string, after: string) => {
  const old = before.split('\n'), now = after.split('\n');
  return { gone: old.filter(line => !now.includes(line)).map(line => line.trim()), added: now.filter(line => !old.includes(line)).map(line => line.trim()) };
};

describe.each(files)('the document of %s', file => {
  const jsx = file.endsWith('.tsx');

  test('lists every element with its exact place', () => {
    const document = open(file);
    expect(tags(document)).toEqual(['section', 'h2', 'p', 'img']);
    for (const tag of ['section', 'h2', 'p', 'img']) {
      const { line, column, start, end } = find(document, tag);
      const text = document.code.slice(start, end);
      expect(text.startsWith(`<${tag}`) && text.endsWith(tag === 'img' ? '/>' : `</${tag}>`)).toBe(true);
      expect(document.code.split('\n').slice(0, line - 1).join('\n').length + (line > 1 ? 1 : 0) + column - 1).toBe(start);
    }
  });

  test('finds one element by its place, and nothing beside it', () => {
    const document = open(file), { line, column, start, end } = find(document, 'p');
    expect(document.element(line, column)).toMatchObject({ line, column, start, end, whole: true });
    expect(document.element(line, column + 1)).toBeNull();
  });

  test.each<[string, string, Record<string, unknown>, { gone: string[]; added: string[] }]>([
    ['a class', 'section', { type: 'class', property: 'className', value: 'p-4', authoringRepresentation: 'tailwind' },
      { gone: [`<section ${jsx ? 'className' : 'class'}="p-2">`], added: [`<section ${jsx ? 'className' : 'class'}="p-4">`] }],
    ['a text', 'h2', { type: 'text', value: 'New' }, { gone: ['<h2 title="t">One</h2>'], added: ['<h2 title="t">New</h2>'] }],
    ['an attribute', 'h2', { type: 'attribute', property: 'title', value: 'n' }, { gone: ['<h2 title="t">One</h2>'], added: ['<h2 title="n">One</h2>'] }],
    ['an attribute that goes', 'h2', { type: 'attribute', property: 'title', value: null }, { gone: ['<h2 title="t">One</h2>'], added: ['<h2>One</h2>'] }],
    ['a tag', 'h2', { type: 'retag', tagName: 'h3' }, { gone: ['<h2 title="t">One</h2>'], added: ['<h3 title="t">One</h3>'] }],
    ['an element that goes', 'h2', { type: 'delete' }, { gone: ['<h2 title="t">One</h2>'], added: [] }],
  ])('writes %s and leaves every other line alone', (_, tag, change, lines) => {
    const document = open(file);
    const { code } = document.applyBatch([edit(document, tag, change)], { theme });
    expect(changedLines(document.code, code)).toEqual(lines);
  });

  test('writes an inline style next to the one that is there', () => {
    const document = open(file);
    const { code } = document.applyBatch([edit(document, 'p', { type: 'style', authoringRepresentation: 'inline', value: { top: '1px' } })], { theme });
    const { gone, added } = changedLines(document.code, code);
    expect(gone).toHaveLength(1);
    expect(added).toHaveLength(1);
    expect(added[0]).toMatch(/color: '?red'?.*top: '?1px/);
  });

  test('puts an element before its sibling', () => {
    const document = open(file);
    const { code, removed, created } = document.applyBatch([edit(document, 'p', {
      type: 'reorder', parentId: ref(document, 'section'), siblingId: ref(document, 'h2'), position: 'before',
    })], { theme });
    expect(tags(open(file, code))).toEqual(['section', 'p', 'h2', 'img']);
    expect([removed, created]).toEqual([[], []]);
  });

  test.each<[string, Record<string, unknown>]>([
    ['a text', { type: 'text', value: 'New' }],
    ['a delete', { type: 'delete' }],
    ['a retag', { type: 'retag', tagName: 'h3' }],
  ])('says where every element is after %s', (_, change) => {
    const document = open(file);
    const { code, remaps, removed } = document.applyBatch([edit(document, 'h2', change)], { theme });
    const after = open(file, code);
    const hashAt = (at: SourceDocument, line: number, column: number) => { const { start, end } = at.element(line, column)!; return computeNodeHash(at.code.slice(start, end)); };
    for (const { oldLine, oldColumn, oldHash, newHash, newCoordinates } of remaps) {
      expect(oldHash).toBe(hashAt(document, oldLine, oldColumn));
      expect(newHash).toBe(hashAt(after, newCoordinates.line, newCoordinates.column));
    }
    expect(remaps.length + removed.length).toBe(document.elements().length);
    const { line, column } = find(document, 'h2');
    expect(removed).toEqual(change.type === 'delete' ? [{ line, column }] : []);
  });

  test('writes two edits of one batch', () => {
    const document = open(file);
    const { code } = document.applyBatch([
      edit(document, 'h2', { type: 'text', value: 'First' }),
      edit(document, 'p', { type: 'text', value: 'Second' }),
    ], { theme });
    expect(code).toBe(document.code.replace('One', 'First').replace('Two', 'Second'));
  });

  test('keeps CRLF line endings', () => {
    const document = open(file, PAGES[file].replaceAll('\n', '\r\n'));
    const { code } = document.applyBatch([edit(document, 'h2', { type: 'text', value: 'New' })], { theme });
    expect(code).toBe(document.code.replace('One', 'New'));
  });

  test.each<[string, string, (document: SourceDocument) => DocumentEdit[]]>([
    ['another version of the element', 'STALE_NODE', document => [edit(document, 'h2', { type: 'text', value: 'New' }, { hash: 'aaaaaaaa' })]],
    ['a place without an element', 'NODE_NOT_FOUND', document => [edit(document, 'h2', { type: 'text', value: 'New' }, { line: 1, column: 1000 })]],
    ['a structural edit with another one', 'UNSUPPORTED_OPERATION', document => [edit(document, 'h2', { type: 'delete' }), edit(document, 'p', { type: 'text', value: 'New' })]],
    ['a link that runs code', 'INVALID_PROP', document => [edit(document, 'img', { type: 'attribute', property: 'src', value: 'javascript:alert(1)' })]],
    ['an event handler', 'UNSUPPORTED_OPERATION', document => [edit(document, 'img', { type: 'attribute', property: 'onclick', value: 'go()' })]],
  ])('refuses %s and stays usable', (_, code, edits) => {
    const document = open(file), before = JSON.stringify(document.elements());
    expect(() => document.applyBatch(edits(document), { theme })).toThrow(new RegExp(`^${code}: `));
    expect(JSON.stringify(document.elements())).toBe(before);
    expect(document.applyBatch([edit(document, 'h2', { type: 'text', value: 'New' })], { theme }).code).toBe(document.code.replace('One', 'New'));
  });

  test('gives the same result when an edit is made twice on one document', () => {
    const document = open(file), before = JSON.stringify(document.elements());
    for (const change of [{ type: 'delete' }, { type: 'retag', tagName: 'h3' }, { type: 'attribute', property: 'title', value: 'n' }]) {
      const first = document.applyBatch([edit(document, 'h2', change)], { theme });
      expect(document.applyBatch([edit(document, 'h2', change)], { theme })).toEqual(first);
      expect(JSON.stringify(document.elements())).toBe(before);
    }
  });

  test('is opened once for one version of the file', () => {
    expect(open(file)).toBe(open(file));
    expect(open(file, PAGES[file] + '\n')).not.toBe(open(file));
    expect(open(file, PAGES[file] + '\n').digest).not.toBe(open(file).digest);
  });
});

describe('documents', () => {
  test('a file that does not parse has no list of elements', () => {
    expect(() => open('App.tsx', 'const a = <p>').elements()).toThrow();
    expect(() => open('App.vue', '<template><p></template>').elements()).toThrow();
  });

  test('one element of JSX that does not parse tells what is wrong with the file', () => {
    expect(() => open('App.tsx', 'const a = <p>').element(1, 11)).toThrow('Unexpected token');
  });

  test('a fragment is listed, but it is no element to edit', () => {
    const document = open('App.tsx', 'const a = <><p /></>;\n');
    expect(document.elements().map(item => [item.column, item.fragment])).toEqual([[11, true], [13, false]]);
    expect([document.element(1, 11), document.element(1, 13)?.start]).toEqual([null, 12]);
  });

  test.each(['styles.css', 'notes.md', 'util.ts'])('%s has no elements', file => {
    expect(open(file, 'a').elements()).toEqual([]);
  });

  test('only JSX tells its props', () => {
    for (const file of files) {
      const document = open(file), { line, column } = find(document, 'h2');
      if (file.endsWith('.tsx')) expect(document.inspectProps(line, column).props.map(prop => prop.name)).toEqual(['title']);
      else expect(() => document.inspectProps(line, column)).toThrow('UNSUPPORTED_ADAPTER');
    }
    expect(() => open('util.ts', 'export const a = 1;').inspectProps(1, 1)).toThrow('UNSUPPORTED_ADAPTER');
  });

  test('files of every language are written together, in the order they came', () => {
    const batches = files.map(file => { const document = open(file); return { document, edits: [edit(document, 'h2', { type: 'text', value: file })] }; });
    expect(applyDocuments(batches, { theme }).files.map(result => result.code)).toEqual(files.map(file => PAGES[file].replace('One', file)));
  });

  test('one refused file refuses them all', () => {
    const batches = files.map(file => { const document = open(file); return { document, edits: [edit(document, 'h2', { type: 'text', value: 'New' })] }; });
    batches[2].edits[0].hash = 'aaaaaaaa';
    expect(() => applyDocuments(batches, { theme })).toThrow('STALE_NODE');
  });
});
