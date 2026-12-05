import { afterEach, expect, test } from 'vitest';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { assertTransitionNameFree, checkTransitionName, ensureViewTransition, findMainStylesheet } from '../../packages/core/src/view-transition.js';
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
  expect(() => checkTransitionName('1hero')).toThrow(/INVALID_OPERATION/);
  checkTransitionName('hero');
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
  expect(() => assertTransitionNameFree(html, '', 'hero')).toThrow(/already used/);

  const jsx = 'export const App = () => <main><div style={{ viewTransitionName: "hero" }} /><span /></main>;';
  const spanLine = jsx.split('\n').length;
  const spanColumn = jsx.indexOf('<span') + 1;
  expect(() => transformJSXBatch(jsx, [{ line: spanLine, column: spanColumn, change: { type: 'style', value: { viewTransitionName: 'hero' } } }])).toThrow(/already used/);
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
