import { afterEach, expect, test } from 'vitest';
import * as fs from 'node:fs';
import * as path from 'node:path';
import * as os from 'node:os';
import { MutationService, contentDigest, type MutationOperation } from '../../packages/server/src/mutation-service.js';
import { HistoryStore } from '../../packages/server/src/history-manager.js';

const roots: string[] = [];
afterEach(() => { for (const root of roots.splice(0)) fs.rmSync(root, { recursive: true, force: true }); });

const source = [
  '<script setup lang="ts">',
  'const label = "Hi";',
  '</script>',
  '<template>',
  '  <main class="p-2"><button :disabled="!label">Save</button><span>{{ label }}</span></main>',
  '</template>',
  '',
].join('\n');
const line = 5;
const column = (tag: string) => source.split('\n')[line - 1].indexOf(tag) + 1;

function fixture() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'glide-vue-'));
  roots.push(root);
  fs.writeFileSync(path.join(root, 'App.vue'), source);
  const store = new HistoryStore();
  const service = new MutationService(root, { onPersist: diffs => store.push({ description: 'Edit', diffs }) });
  const operation = (id: string, tag: string, change: MutationOperation['change']): MutationOperation => ({
    operationId: id, filePath: 'App.vue', expectedDigest: contentDigest(source), line, column: column(tag), change });
  return { service, store, operation, read: () => fs.readFileSync(path.join(root, 'App.vue'), 'utf8') };
}

test('class, style and text edits save to a Vue template and keep the rest of the file', async () => {
  const f = fixture();
  const result = await f.service.execute('vue-1', [
    f.operation('a', '<main', { type: 'class', property: 'padding', value: 16 }),
    f.operation('b', '<button', { type: 'text', value: 'Send' }),
    f.operation('c', '<button', { type: 'style', value: { opacity: '0.5' } }),
  ]);
  expect(result.error).toBeUndefined();
  const after = f.read();
  expect(after).toContain('<main class="p-4">');
  expect(after).toContain('<button :disabled="!label" style="opacity: 0.5">Send</button>');
  expect(after).toContain('<span>{{ label }}</span>');
  expect(after.split('\n').slice(0, 4)).toEqual(source.split('\n').slice(0, 4));
  // Elements after an edit on the same line move; the editor gets their new positions.
  const span = result.selectionRemaps.find(item => item.oldSourceId.endsWith(`App.vue:${line}:${column('<span')}`))!;
  expect(after.split('\n')[line - 1].indexOf('<span') + 1).toBe(span.newCoordinates.column);
  expect(result.selectionRemaps.every(item => /^[a-f0-9]+$/.test(item.newHash))).toBe(true);
});

test('undo restores the Vue file', async () => {
  const f = fixture();
  await f.service.execute('vue-2', [f.operation('a', '<main', { type: 'class', property: 'padding', value: 16 })]);
  const undone = await f.service.restoreHistory('undo-1', f.store, 'undo');
  expect(undone.success).toBe(true);
  expect(f.read()).toBe(source);
});

test('a Vue template can delete an element and leave the rest of the file', async () => {
  const f = fixture();
  const structural = await f.service.execute('vue-3', [f.operation('a', '<button', { type: 'delete' })]);
  expect(structural.error).toBeUndefined();
  const after = f.read();
  expect(after).not.toContain('<button');
  expect(after).toContain('<span>{{ label }}</span>');
  expect(after).toContain('const label = "Hi";');
  expect(structural.deletedSourceIds?.some(id => id.endsWith(`App.vue:${line}:${column('<button')}`))).toBe(true);
});

test('unsupported Vue edits are refused and write nothing', async () => {
  const f = fixture();
  const dynamic = await f.service.execute('vue-4', [f.operation('a', '<span', { type: 'text', value: 'x' })]);
  expect(dynamic.success).toBe(false);
  const missing = await f.service.execute('vue-5', [{ ...f.operation('a', '<main', { type: 'text', value: 'x' }), column: 1 }]);
  expect(missing.error).toContain('NODE_NOT_FOUND');
  expect(f.read()).toBe(source);
});

test('a drag result saves to a Vue template as a relative offset', async () => {
  const f = fixture();
  const result = await f.service.execute('vue-6', [
    f.operation('a', '<button', { type: 'layout', value: { left: '12px', top: '8px' }, layoutPosition: 'static' }),
  ]);
  expect(result.error).toBeUndefined();
  expect(f.read()).toContain('<button :disabled="!label" style="left: 12px; top: 8px; position: relative">Save</button>');
});

test('component tags get no stamp, so a component root keeps the stamp from its own file', async () => {
  const { stampHTMLTemplate } = await import('../../packages/core/src/utils.js');
  const stamped = stampHTMLTemplate(['<template>', '  <main><PlanCard v-for="p in plans" :key="p" /><Card.Header /><plan-list></plan-list></main>', '</template>', ''].join(String.fromCharCode(10)), 'src/App.vue');
  expect(stamped).toContain('<main data-gl-source="src/App.vue:2:3">');
  expect(stamped).toContain('<PlanCard v-for');
  expect(stamped).toContain('<Card.Header />');
  expect(stamped).toContain('<plan-list data-gl-source=');
});

test('stampHTMLTemplate preserves quoted comparisons, raw text, mustache expressions, non-tag prefixes, and mid-file dashes', async () => {
  const { stampHTMLTemplate } = await import('../../packages/core/src/utils.js');

  // Comparisons and tag-like text inside quoted attributes must never be stamped.
  const vue = [
    '<template>',
    '  <div v-if="a<b" title="<email>">',
    '    <input placeholder="<your-email>">',
    '    <span>{{ a<b ? "ok" : "no" }}</span>',
    '    <textarea><p>raw</p></textarea>',
    '    <p>a<foo_bar</p>',
    '---',
    '    <section>between dashes</section>',
    '---',
    '  </div>',
    '</template>',
  ].join('\n');
  const stampedVue = stampHTMLTemplate(vue, 'src/App.vue');
  expect(stampedVue).toContain('<div data-gl-source="src/App.vue:2:3" v-if="a<b" title="<email>">');
  expect(stampedVue).toContain('<input data-gl-source="src/App.vue:3:5" placeholder="<your-email>">');
  expect(stampedVue).toContain('<span data-gl-source="src/App.vue:4:5">{{ a<b ? "ok" : "no" }}</span>');
  expect(stampedVue).toContain('<textarea data-gl-source="src/App.vue:5:5"><p>raw</p></textarea>');
  expect(stampedVue).toContain('<p data-gl-source="src/App.vue:6:5">a<foo_bar</p>');
  expect(stampedVue).toContain('<section data-gl-source="src/App.vue:8:5">between dashes</section>');

  // Opening tags longer than 500 chars that already have data-gl-source must not be double-stamped.
  const longClass = 'a'.repeat(550);
  const alreadyStamped = `<div class="${longClass}" data-gl-source="src/App.vue:1:1">Hi</div>`;
  expect(stampHTMLTemplate(alreadyStamped, 'src/App.vue')).toBe(alreadyStamped);

  // Self-closing <script /> must not swallow the rest of the template.
  const selfClosingScript = '<script src="/a.js" />\n<main>Hi</main>';
  expect(stampHTMLTemplate(selfClosingScript, 'index.html')).toContain('<main data-gl-source="index.html:2:1">Hi</main>');

  // Svelte block expressions with `<` must not be stamped.
  const svelte = '{#if a<b}\n  <p>ok</p>\n{/if}';
  const stampedSvelte = stampHTMLTemplate(svelte, 'src/App.svelte');
  expect(stampedSvelte).toContain('{#if a<b}');
  expect(stampedSvelte).toContain('<p data-gl-source="src/App.svelte:2:3">ok</p>');
});
