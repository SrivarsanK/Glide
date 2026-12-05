import { describe, expect, test } from 'vitest';
import { transformTemplateBatch } from '../../packages/server/src/template-mutations.js';
import { defaultTailwindTheme } from '../../packages/core/src/tailwind-tokens.js';

const theme = defaultTailwindTheme();
const page = [
  '<main>',
  '  <h1>Title</h1>',
  '  <p>Body</p>',
  '</main>',
  '<section>',
  '  <span>Side</span>',
  '</section>',
  '<img src="a.png">',
].join('\n');

function wrap(file: string, body: string): string {
  if (file.endsWith('.vue')) return `<template>\n${body}\n</template>\n`;
  if (file.endsWith('.html')) return `<body>\n${body}\n</body>\n`;
  return body + '\n';
}

function at(code: string, needle: string) {
  const index = code.indexOf(needle);
  const line = code.slice(0, index).split('\n').length;
  return { line, column: code.split('\n')[line - 1].indexOf(needle) + 1 };
}

function run(file: string, body: string, needle: string, change: Record<string, unknown>) {
  const code = wrap(file, body);
  return { code, result: transformTemplateBatch(file, code, [{ ...at(code, needle), change }], theme) };
}

describe.each(['App.vue', 'App.svelte', 'Page.astro', 'index.html'])('%s insert, delete and move', file => {
  test('deletes an element and keeps its neighbor', () => {
    const { result } = run(file, page, '<h1', { type: 'delete' });
    expect(result.code).not.toContain('<h1');
    expect(result.code).toContain('<p>Body</p>');
    expect(result.removed).toHaveLength(1);
    expect(result.created).toHaveLength(0);
  });

  test('draws a frame inside a parent, including one whose children share its line', () => {
    const { result } = run(file, page, '<main', { type: 'insert', elementType: 'frame' });
    expect(result.code).toContain('display: flex');
    expect(result.code).toMatch(/<main>[\s\S]*<div style="[^"]*display: flex[^"]*"><\/div>[\s\S]*<\/main>/);
    const flat = wrap(file, '<main><button disabled>Save</button></main>');
    const drawn = transformTemplateBatch(file, flat, [{ ...at(flat, '<main'), change: { type: 'insert', elementType: 'ellipse' } }], theme);
    expect(drawn.code).toMatch(/<main>[\s\S]*<button disabled>Save<\/button>[\s\S]*<div style="[^"]*border-radius: 50%[^"]*"><\/div>[\s\S]*<\/main>/);
    expect(drawn.created).toHaveLength(1);
  });

  test('inserts before a sibling and moves an element into another parent', () => {
    const code = wrap(file, page);
    const before = transformTemplateBatch(file, code, [{
      ...at(code, '<main'),
      change: { type: 'insert', elementType: 'text', siblingId: `${file}:${at(code, '<p').line}:${at(code, '<p').column}`, position: 'before' },
    }], theme);
    expect(before.code).toMatch(/<h1>Title<\/h1>\s*<span>New text<\/span>\s*<p>Body<\/p>/);

    const moved = transformTemplateBatch(file, code, [{
      ...at(code, '<p'),
      change: { type: 'reparent', parentId: `${file}:${at(code, '<section').line}:${at(code, '<section').column}` },
    }], theme);
    expect(moved.code).toMatch(/<section>\s*<span>Side<\/span>\s*<p>Body<\/p>\s*<\/section>/);
    expect(moved.code.slice(moved.code.indexOf('<main'), moved.code.indexOf('</main>'))).not.toContain('<p');
    expect(moved.removed).toHaveLength(0);
  });

  test('refuses a move into itself, a void parent, the pasteboard, and a mixed transaction', () => {
    const code = wrap(file, page);
    const intoChild = { type: 'reparent', parentId: `${file}:${at(code, '<p').line}:${at(code, '<p').column}` };
    expect(() => transformTemplateBatch(file, code, [{ ...at(code, '<main'), change: intoChild }], theme)).toThrow(/INVALID_TARGET/);
    expect(() => run(file, page, '<img', { type: 'insert', elementType: 'rectangle' }).result).toThrow(/can hold children/);
    expect(() => run(file, page, '<main', { type: 'insert', elementType: 'frame', detached: true }).result).toThrow(/pasteboard/);
    expect(() => run(file, page, '<h1', { type: 'group' }).result).toThrow(/do not support "group"/);
    expect(() => transformTemplateBatch(file, code, [
      { ...at(code, '<h1'), change: { type: 'delete' } },
      { ...at(code, '<p'), change: { type: 'delete' } },
    ], theme)).toThrow(/own transaction/);
    expect(() => transformTemplateBatch(file, code, [{ line: 40, column: 1, change: { type: 'delete' } }], theme)).toThrow(/NODE_NOT_FOUND/);
  });
});

test('a Vue binding moves with its element', () => {
  const code = '<template>\n<main>\n  <button :disabled="ok">Save</button>\n</main>\n<section>\n</section>\n</template>\n';
  const button = at(code, '<button');
  const section = at(code, '<section');
  const moved = transformTemplateBatch('App.vue', code, [{
    ...button, change: { type: 'reparent', parentId: `App.vue:${section.line}:${section.column}` },
  }], theme);
  expect(moved.code).toContain('<section>\n  <button :disabled="ok">Save</button>\n</section>');
});

function move(file: string, code: string, needle: string, parent: string) {
  const from = at(code, needle);
  const to = at(code, parent);
  return transformTemplateBatch(file, code, [{
    ...from, change: { type: 'reparent', parentId: `${file}:${to.line}:${to.column}` },
  }], theme);
}

test('an unclosed tag, a text-only parent, and an expression are refused', () => {
  const loose = '<body>\n<ul><li>One<li>Two</ul>\n</body>\n';
  expect(() => transformTemplateBatch('index.html', loose, [{ ...at(loose, '<li>One'), change: { type: 'delete' } }], theme)).toThrow(/no closing tag/);
  expect(loose).toContain('<li>One');

  const field = '<body>\n<button>Save</button>\n<textarea></textarea>\n<title>T</title>\n</body>\n';
  expect(() => move('index.html', field, '<button', '<textarea')).toThrow(/can hold children/);
  expect(() => move('index.html', field, '<button', '<title')).toThrow(/can hold children/);

  const expr = '<main>{true && <span>Hi</span>}</main>\n';
  expect(() => transformTemplateBatch('Page.astro', expr, [{ ...at(expr, '<span'), change: { type: 'delete' } }], theme)).toThrow(/inside an expression/);
  const sibling = '<main><b>Hi</b>{true && <span>Hi</span>}</main>\n';
  const removed = transformTemplateBatch('Page.astro', sibling, [{ ...at(sibling, '<b'), change: { type: 'delete' } }], theme);
  expect(removed.code).not.toContain('<b>');
  expect(removed.code).toContain('<span>Hi</span>');

  const apostrophe = "<main>{true && <p>Don't</p>}<span>I'm static</span><section></section></main>\n";
  const section = transformTemplateBatch('Page.astro', apostrophe, [{ ...at(apostrophe, '<section'), change: { type: 'delete' } }], theme);
  expect(section.code).not.toContain('<section');
  expect(section.code).toContain("<span>I'm static</span>");
  // A brace in a regex may also be read as code, so the element after it is refused rather than risked.
  const regex = '<main>{/{/.test(text)}<p>Text</p></main>\n';
  expect(() => transformTemplateBatch('Page.astro', regex, [{ ...at(regex, '<p>'), change: { type: 'delete' } }], theme)).toThrow(/inside an expression/);
  const closing = '<main>{/}/.test(text) && <span>Hi</span>}</main>\n';
  expect(() => transformTemplateBatch('Page.astro', closing, [{ ...at(closing, '<span'), change: { type: 'delete' } }], theme)).toThrow(/inside an expression/);
});

test('a move must keep the loops and slots around the element', () => {
  const vue = '<template>\n<div v-for="item in items"><button :disabled="item.d">x</button><p>Hi</p><section></section></div>\n<aside></aside>\n</template>\n';
  expect(() => move('App.vue', vue, '<button', '<aside')).toThrow(/loop or slot/);
  expect(() => move('App.vue', vue, '<p>Hi', '<aside')).toThrow(/loop or slot/);
  expect(move('App.vue', vue, '<button', '<section').code).toContain('<section>\n  <button :disabled="item.d">x</button>\n</section>');
  const loop = '<template>\n<main>\n<div v-for="item in items"><button :disabled="item.d">x</button></div>\n</main>\n<section></section>\n</template>\n';
  expect(move('App.vue', loop, '<div v-for', '<section').code).toContain('<section>\n  <div v-for="item in items"><button :disabled="item.d">x</button></div>\n</section>');
  expect(() => move('App.vue', loop, '<section', '<div v-for')).toThrow(/loop or slot/);
  const slot = '<template>\n<List v-slot="{ row }"><span>{{ row }}</span></List>\n<section></section>\n</template>\n';
  expect(() => move('App.vue', slot, '<span', '<section')).toThrow(/loop or slot/);
  const ternary = '<template>\n<div v-for="item in items"><button @click="save({ values: [0, 1 ? item : null] })">x</button></div>\n<section></section>\n</template>\n';
  expect(() => move('App.vue', ternary, '<button', '<section')).toThrow(/loop or slot/);

  const each = '{#each items as item}<div><p>{item}</p><section></section></div>{/each}\n<aside></aside>\n';
  expect(() => move('App.svelte', each, '<p>', '<aside')).toThrow(/loop or slot/);
  expect(move('App.svelte', each, '<p>', '<section').code).toContain('<section>\n  <p>{item}</p>\n</section>');
  const card = '<main>\n{#each items as item}<p>{item}</p>{/each}\n</main>\n<section></section>\n';
  expect(move('App.svelte', card, '<main>', '<section').code).toContain('{#each items as item}<p>{item}</p>{/each}');
  const nested = '{#each groups as item}<section>{#each rows as item}{item}{/each}</section>{/each}<aside></aside>\n';
  expect(() => move('App.svelte', nested, '<section', '<aside')).toThrow(/loop or slot/);
  const snippet = '{#snippet renderRow(row)}<p>{row}</p>{/snippet}\n<section></section>\n';
  expect(() => move('App.svelte', snippet, '<p>', '<section')).toThrow(/loop or slot/);
});

test('an Astro element after a division is still inside its expression', () => {
  const code = '<main>{metrics.of/2 && <span>Hi</span>}</main>\n';
  expect(() => transformTemplateBatch('Page.astro', code, [{ ...at(code, '<span'), change: { type: 'delete' } }], theme)).toThrow(/inside an expression/);
});

test('a move keeps its await branch, and the loops around the sibling it lands next to', () => {
  const branches = '{#await promise then value}<p>{value}</p>{:catch error}<section></section>{/await}\n';
  expect(() => move('App.svelte', branches, '<p>', '<section')).toThrow(/loop or slot/);
  const into = (code: string, needle: string, parent: string, sibling: string) => {
    const from = at(code, needle), to = at(code, parent), next = at(code, sibling);
    return transformTemplateBatch('App.svelte', code, [{ ...from, change: { type: 'reorder', parentId: `App.svelte:${to.line}:${to.column}`,
      siblingId: `App.svelte:${next.line}:${next.column}`, position: 'before' } }], theme);
  };
  const loop = '<main><b>x</b>{#each items as item}<i>{item}</i>{/each}</main>\n';
  expect(() => into(loop, '<b>', '<main>', '<i>')).toThrow(/loop or slot/);
  const rows = '<ul>{#each items as item}<li>a</li><li>b</li>{/each}</ul>\n';
  expect(into(rows, '<li>b', '<ul>', '<li>a').code).toMatch(/<li>b<\/li>\s*<li>a<\/li>/);
});

test('a let: on svelte:fragment scopes its children', () => {
  const code = '<main>\n{#each rows as row}<List><svelte:fragment slot="row" let:value><p>{value}</p></svelte:fragment></List><i>x</i>{/each}\n</main>\n';
  const from = at(code, '<p>'), to = at(code, '<main'), next = at(code, '<i>');
  expect(() => transformTemplateBatch('App.svelte', code, [{ ...from, change: { type: 'reorder', parentId: `App.svelte:${to.line}:${to.column}`,
    siblingId: `App.svelte:${next.line}:${next.column}`, position: 'before' } }], theme)).toThrow(/loop or slot/);
});
