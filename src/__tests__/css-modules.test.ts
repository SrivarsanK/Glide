import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, test, vi } from 'vitest';
import { createModuleResolver, defaultTailwindTheme, type SourceChange, type SourceEdit } from '@srivarsank/core';
import { countModuleClass, moduleClassAt } from '@srivarsank/ast-writer';
import { ProjectPaths } from '../../packages/core/src/project-paths.js';
import { HistoryStore } from '../../packages/server/src/history-manager.js';
import { contentDigest, MutationService, type MutationOperation } from '../../packages/server/src/mutation-service.js';
import { forgetModuleUses, projectModuleUses } from '../../packages/server/src/module-class-uses.js';
import { createClassCheck } from '../../packages/overlay/src/editor/class-check.js';

const IMPORT = "import styles from './Card.module.css';\n";
const CARD_START = 'export const Card = ({ on, size, ...props }: any) => ';
const classOf = (attributes: string, head = IMPORT) => moduleClassAt(`${head}${CARD_START}<div ${attributes} />;\n`, 2, CARD_START.length + 1, 'Card.tsx');

describe('the CSS Modules class of an element', () => {
  test.each([
    'className={styles.card}', "className={styles['card']}", "className={cn(styles.card, 'p-2')}", "className={clsx('p-2', on && 'flex', styles.card)}",
    'className={`p-2 ${styles.card}`}', "className={styles.card + ' p-2'}", "className={cn(['p-2', styles.card])}", '{...props} className={styles.card}',
    'className={`${on} ${styles.card} ${size}`}', "className={size + ' ' + styles.card}", "className={`${size} ` + styles.card + ` ${on}`}",
    'className={cn(styles.card, styles.card)}', "className={clsx(styles.card) + ' p-2'}", "className={clsx(styles.card + ' p-2', size) + '-big'}", 'className={cn(on && styles.card, styles.card)}',
  ])('%s', attributes => {
    expect(classOf(attributes)).toEqual({ specifier: './Card.module.css', className: 'card' });
  });

  test('under another name, and from a namespace import', () => {
    expect(classOf('className={s.card}', "import s from '@/Card.module.css';\n")).toEqual({ specifier: '@/Card.module.css', className: 'card' });
    expect(classOf('className={s.card}', "import * as s from './Card.module.css';\n")).toEqual({ specifier: './Card.module.css', className: 'card' });
  });

  test.each([
    ['two classes', 'className={cn(styles.card, styles.big)}', /more than one/], ['a class that is not always there', 'className={cn(on && styles.card)}', /code/i],
    ['one of two', 'className={on ? styles.card : "p-2"}', /code/i], ['a name that code makes', 'className={styles[size]}', /code/i],
    ['a helper that Glide does not know', 'className={pick(styles.card)}', /code/i], ['a spread that can replace it', 'className={styles.card} {...props}', /spread/],
    ...["styles.card + '\\u00a0big'", "'big\\u00a0' + styles.card", '`big\u00a0${styles.card}`', "clsx(styles.card) + '-big'", "'x-' + cn('p-2', styles.card)", '`${cn([styles.card])}-big`', "styles.card + '-big'", "'x-' + styles.card", 'styles.card + size', 'size + styles.card', '`${styles.card}-big`', '`x-${styles.card}`', '`${size}${styles.card}`', '`${styles.card}${size}`',
      "`${styles.card}` + '-big'", "cn(styles.card + '-big')", "['p-2', styles.card]"].map((value): [string, string, RegExp] => [`a part of another word, ${value}`, `className={${value}}`, /code/i]),
  ])('%s has a reason instead', (_name, attributes, reason) => {
    expect(classOf(attributes)).toEqual({ reason: expect.stringMatching(reason) });
  });

  test('is not there without a CSS Modules import', () => {
    expect(classOf('className="card"')).toBeNull();
    expect(classOf('className={styles.card}', "import styles from './styles';\n")).toBeNull();
    expect(classOf('className="p-2" style={{ width: styles.card }}')).toBeNull();
    expect(moduleClassAt(`${IMPORT}const A = ({ styles }: any) => <div className={styles.card} />;\n`, 2, 'const A = ({ styles }: any) => '.length + 1, 'A.tsx')).toBeNull();
  });

  test('comes from the last className, as React reads it', () => {
    expect(classOf('className="other" className={styles.card}')).toEqual({ specifier: './Card.module.css', className: 'card' });
    expect(classOf('className={styles.card} className="other"')).toBeNull();
  });

  test('is the one of the element at that place', () => {
    const source = `${IMPORT}export const A = () => <>\n  <i className={styles.card} />\n  <b className={styles.big} />\n</>;\n`;
    expect([3, 4].map(line => moduleClassAt(source, line, 3, 'A.tsx'))).toEqual([{ specifier: './Card.module.css', className: 'card' }, { specifier: './Card.module.css', className: 'big' }]);
  });

  test('is counted by element, and uses that cannot be read are told', () => {
    const count = (body: string) => countModuleClass(IMPORT + body, specifier => specifier.startsWith('./Card'), 'card', 'Card.tsx');
    expect(count('export const A = () => <><i className={styles.card} /><b className={cn(styles.card, styles.big)} /><u className={styles.big} /></>;')).toEqual({ uses: 2, more: false });
    expect(count('export const A = () => <i className={cn(styles.card, on && styles.card)} />;')).toEqual({ uses: 1, more: false });
    expect(countModuleClass('import { card } from "./Card.module.css"; export const A = () => <i className={card} />;', () => true, 'card', 'A.tsx')).toEqual({ uses: 0, more: true });
    expect(count('const name = styles.card; export const A = ({ x }: any) => <><i className={styles[x]} /><b className={styles.card} /></>;')).toEqual({ uses: 1, more: true });
  });
});

const CARD = `${IMPORT}export const Card = ({ on }: any) => (
  <section className={styles.card}>
    <h2 className={cn(styles.title, 'mt-2')}>Hi</h2>
    <p className={cn(on && styles.title)}>Text</p>
  </section>
);
`;
const SHEET = `.card {
  color: red;
  padding: 8px;
}
.card:hover { color: blue; }
@media (min-width: 48rem) { .card { padding: 24px; } }
.title { color: green; }
`;
const roots: string[] = [];
afterEach(() => roots.splice(0).forEach(root => fs.rmSync(root, { recursive: true, force: true })));

function project(files: Record<string, string> = {}) {
  const root = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'glide-css-modules-')));
  roots.push(root);
  const write = (file: string, text: string) => { fs.mkdirSync(path.dirname(path.join(root, file)), { recursive: true }); fs.writeFileSync(path.join(root, file), text); };
  for (const [file, text] of Object.entries({ 'src/Card.tsx': CARD, 'src/Card.module.css': SHEET, ...files })) write(file, text);
  const read = (file: string) => fs.readFileSync(path.join(root, file), 'utf8');
  const history = new HistoryStore();
  const service = new MutationService(root, { onPersist: (diffs, _ops, meta) => history.push({ description: 'Edit', diffs, ...meta }) });
  let id = 0;
  const edit = (marker: string, change: object, extra: object = {}) => {
    const code = read('src/Card.tsx'), before = code.slice(0, code.indexOf(marker)).split('\n');
    return { operationId: `op-${id++}`, filePath: 'src/Card.tsx', expectedDigest: contentDigest(code), line: before.length, column: before.at(-1)!.length + 1,
      sideEffectDigests: { 'src/Card.module.css': contentDigest(read('src/Card.module.css')) }, change: change as SourceChange, ...extra };
  };
  const save = (...edits: MutationOperation[]) => service.execute(`tx-${id++}`, edits);
  return { root, read, write, service, history, edit, save };
}
const card = { classTarget: { kind: 'css-class', className: 'card' } };

describe('saving into the class', () => {
  test('changes the rule and nothing in the component, and undo brings it back', async () => {
    const p = project();
    const saved = await p.save(p.edit('<section', { type: 'style', value: { color: 'navy', borderRadius: '8px' }, ...card }));
    expect(saved.success, saved.error).toBe(true);
    expect(p.read('src/Card.module.css')).toBe(SHEET.replace('color: red;', 'color: navy;').replace('padding: 8px;\n', 'padding: 8px;\n  border-radius: 8px;\n'));
    expect(p.read('src/Card.tsx')).toBe(CARD);
    const undone = await p.service.restoreHistory('undo', p.history, 'undo');
    expect(undone.success, undone.error).toBe(true);
    expect(p.read('src/Card.module.css')).toBe(SHEET);
    await p.service.restoreHistory('redo', p.history, 'redo');
    expect(p.read('src/Card.module.css')).toContain('color: navy;');
  });

  test('hover and a breakpoint change the rule that is for them', async () => {
    const p = project();
    const saved = await p.save(p.edit('<section', { type: 'class', property: 'color', value: 'navy', pseudoState: 'hover', ...card }),
      p.edit('<section', { type: 'multi-class', value: { padding: '32px' }, breakpoint: 'md', ...card }));
    expect(saved.success, saved.error).toBe(true);
    expect(p.read('src/Card.module.css')).toBe(SHEET.replace('blue', 'navy').replace('24px', '32px'));
    const missing = await p.save(p.edit('<section', { type: 'class', property: 'color', value: 'navy', pseudoState: 'focus', ...card }));
    expect(missing).toMatchObject({ success: false, error: expect.stringContaining('.card:focus') });
  });

  test.each([
    ['always has', 'aria-current="page"', '[aria-current="page"]', false],
    ['always has as an expression', 'tabIndex={0}', '[tabindex="0"]', false],
    ['always has by another name', 'htmlFor="name"', '[for="name"]', false],
    ['always has without a value', 'disabled', '[disabled=""]', false],
    ['always has as the text "true"', 'aria-pressed draggable={true}', '[aria-pressed="true"][draggable="true"]', false],
    ['always has as the text "false"', 'focusable={false}', '[focusable="false"]', false],
    ['always has after a spread', '{...props} aria-current="page"', '[aria-current]', false],
    ['can lose to a spread', 'aria-current="page" {...props}', '[aria-current]', true],
    ['has twice, the last time from code', 'title="a" title={name}', '[title]', true],
    ['never has', 'disabled={false}', '[disabled]', true],
    ['has on and off', "aria-current={on ? 'page' : undefined}", '[aria-current]', true],
  ])('hover, when a rule with an attribute wins that the element %s', async (_name, attribute, selector, saves) => {
    const css = `${SHEET}.card${selector}:hover { color: green; }\n`, p = project({ 'src/Card.module.css': css });
    fs.writeFileSync(path.join(p.root, 'src/Card.tsx'), p.read('src/Card.tsx').replace('<section', `<section ${attribute}`));
    const saved = await p.save(p.edit('<section', { type: 'class', property: 'color', value: 'navy', pseudoState: 'hover', ...card }));
    expect(saved.success, saved.error).toBe(saves);
    expect(p.read('src/Card.module.css')).toBe(saves ? css.replace('blue', 'navy') : css);
  });

  test('goes together with an edit of the component in one save', async () => {
    const p = project();
    const saved = await p.save(p.edit('<section', { type: 'class', property: 'color', value: 'navy', ...card }),
      p.edit('<h2', { type: 'class', property: 'color', value: 'teal', classTarget: { kind: 'css-class', className: 'title' } }), p.edit('<h2', { type: 'text', value: 'Bye' }));
    expect(saved.success, saved.error).toBe(true);
    expect(p.read('src/Card.module.css')).toBe(SHEET.replace('red', 'navy').replace('green', 'teal'));
    expect(p.read('src/Card.tsx')).toBe(CARD.replace('>Hi<', '>Bye<'));
  });

  test('finds the stylesheet through an alias', async () => {
    const p = project({ 'tsconfig.json': '{ "compilerOptions": { "baseUrl": ".", "paths": { "@/*": ["src/*"] } } }', 'src/Card.tsx': CARD.replace('./Card.module', '@/Card.module') });
    const saved = await p.save(p.edit('<section', { type: 'class', property: 'color', value: 'navy', ...card }));
    expect(saved.success, saved.error).toBe(true);
    expect(p.read('src/Card.module.css')).toBe(SHEET.replace('red', 'navy'));
  });

  test('writes nothing for a version of the stylesheet that is not the newest, or that is not named', async () => {
    const p = project(), edit = p.edit('<section', { type: 'class', property: 'color', value: 'navy', ...card });
    expect(await p.save({ ...edit, sideEffectDigests: undefined })).toMatchObject({ success: false, error: expect.stringContaining('STALE_DIGEST') });
    const mine = SHEET.replace('8px', '9px');
    p.write('src/Card.module.css', mine);
    expect((await p.save(edit)).success).toBe(false);
    expect(p.read('src/Card.module.css')).toBe(mine);
  });

  test.each([
    ['another class than the element has', '<section', { type: 'class', property: 'color', value: 'navy', classTarget: { kind: 'css-class', className: 'title' } }, /^INVALID_TARGET: /],
    ['a class that code decides', '<p', { type: 'class', property: 'color', value: 'navy', classTarget: { kind: 'css-class', className: 'title' } }, /^INVALID_TARGET: /],
    ['a change that is not a style', '<section', { type: 'text', value: 'x', ...card }, /^UNSUPPORTED_OPERATION: /],
    ['the class attribute', '<section', { type: 'class', property: 'className', value: 'p-4', ...card }, /^UNSUPPORTED_OPERATION: /],
    ['a breakpoint that the theme does not have', '<section', { type: 'class', property: 'color', value: 'navy', breakpoint: 'huge', ...card }, /^UNSUPPORTED_SCOPE: /],
    ['a step from a value', '<section', { type: 'class', property: 'marginTop', value: '+=1px', ...card }, /^INVALID_PROP: /],
    ['a value that ends the rule', '<section', { type: 'class', property: 'color', value: 'red } body { color: red', ...card }, /^INVALID_PROP: /],
    ['an old position of the element', '<section', { type: 'class', property: 'color', value: 'navy', ...card, hash: 'x' }, /^STALE_NODE: /],
  ])('refuses %s', async (_name, marker, given, error) => {
    const { hash, ...change } = given as { hash?: string };
    const p = project();
    const saved = await p.save(p.edit(marker, change, hash ? { hash: 'ffff' } : {}));
    expect(saved).toMatchObject({ success: false, error: expect.stringMatching(error) });
    expect([p.read('src/Card.tsx'), p.read('src/Card.module.css')]).toEqual([CARD, SHEET]);
  });

  test('refuses a stylesheet that it does not write', async () => {
    const sass = project({ 'src/Card.tsx': CARD.replace('.css', '.scss'), 'src/Card.module.scss': SHEET });
    expect(await sass.save(sass.edit('<section', { type: 'class', property: 'color', value: 'navy', ...card }))).toMatchObject({ success: false, error: expect.stringMatching(/Sass/) });
    const gone = project({ 'src/Card.tsx': CARD.replace('./Card', './Gone') });
    expect(await gone.save(gone.edit('<section', { type: 'class', property: 'color', value: 'navy', ...card }))).toMatchObject({ success: false, error: expect.stringMatching(/Gone\.module\.css/) });
    const installed = project({ 'src/Card.tsx': CARD.replace('./Card', '../node_modules/kit/Card'), 'node_modules/kit/Card.module.css': SHEET });
    expect((await installed.save(installed.edit('<section', { type: 'class', property: 'color', value: 'navy', ...card }))).success).toBe(false);
    expect(installed.read('node_modules/kit/Card.module.css')).toBe(SHEET);
  });
});

describe('after a save into the class', () => {
  const SHEET_FILE = 'src/Card.module.css', CARD_AT = { source: 'src/Card.tsx:3:3', className: 'card', stylesheet: SHEET_FILE };
  const color = (value: string, more: object = {}) => ({ file: 'src/Card.tsx', line: 3, column: 3, sideEffectDigests: { [SHEET_FILE]: 'd' }, change: { type: 'class', property: 'color', value, ...card, ...more } }) as SourceEdit;
  /** `answers` are what the page says each time: which of the styles something else decides. */
  function check(...answers: (string[] | null | (() => string[]))[]) {
    vi.useFakeTimers();
    const asked: unknown[] = [], warnings: string[] = [], page = { selected: CARD_AT as typeof CARD_AT | null };
    const made = createClassCheck({ selected: () => page.selected, warn: text => { warnings.push(text); },
      ask: async (source, styles) => { asked.push([source, styles]); const answer = answers.length > 1 ? answers.shift()! : answers[0]; return typeof answer === 'function' ? answer() : answer; } });
    return { ...made, asked, warnings, page, later: () => vi.advanceTimersByTimeAsync(10000) };
  }
  type Check = ReturnType<typeof check>;
  afterEach(() => { vi.useRealTimers(); });

  test('tells when something else wins on the selected element', async () => {
    const h = check(['color']);
    h.saved([color('red'), color('navy'), { ...color(''), change: { type: 'style', value: { width: '4px', margin: '' }, ...card } } as SourceEdit,
      { ...color('green'), sideEffectDigests: { 'src/Other.module.css': 'd' } }]);
    await h.later();
    expect(h.asked[0]).toEqual([CARD_AT.source, { color: 'navy', width: '4px' }]);
    expect(h.warnings).toEqual([expect.stringMatching(/\.card.*color/)]);
  });

  test('waits for a page that is slow to show it, and is quiet when it does or when the element is gone', async () => {
    for (const answers of [[['color'], []], [[]], [null]]) {
      const h = check(...answers);
      h.saved([color('red')]);
      await h.later();
      expect([h.asked.length, h.warnings]).toEqual([answers.length, []]);
    }
  });

  test('the last of two quick saves is checked, because the message offers to undo that one', async () => {
    const h = check(['color']);
    h.saved([color('red')]);
    await vi.advanceTimersByTimeAsync(500);
    h.saved([{ ...color(''), change: { type: 'style', value: { color: '', width: '4px' }, ...card } } as SourceEdit]);
    await h.later();
    expect(h.asked).toEqual(Array(3).fill([CARD_AT.source, { width: '4px' }]));
    expect(h.warnings).toHaveLength(1);
  });

  test('another selection while the page answers ends the check', async () => {
    const h = check(['color'], ['color'], () => { h.page.selected = { ...CARD_AT, source: 'src/Card.tsx:9:3' }; return ['color']; });
    h.saved([color('red')]);
    await h.later();
    expect([h.asked.length, h.warnings]).toEqual([3, []]);
  });

  test.each([
    ['an undo', (h: Check) => { h.saved([color('red')]); h.saved([]); }], ['another edit after it', (h: Check) => { h.saved([color('red')]); h.saved([{ ...color(''), change: { type: 'text', value: 'a' } }]); }], ['another selection', (h: Check) => { h.saved([color('red')]); h.page.selected = { ...CARD_AT, source: 'src/Card.tsx:9:3' }; }],
    ['hover', (h: Check) => h.saved([color('red', { pseudoState: 'hover' })])], ['a breakpoint', (h: Check) => h.saved([{ ...color('red'), breakpoint: 'md' }])],
    ['an edit of another class', (h: Check) => h.saved([color('red', { classTarget: { kind: 'css-class', className: 'title' } })])],
    ['an edit of a class with this name in another file', (h: Check) => h.saved([{ ...color('red'), sideEffectDigests: { 'src/Other.module.css': 'd' } }])],
    ['an edit that is not for a class', (h: Check) => h.saved([color('red', { classTarget: undefined })])],
  ])('asks nothing for %s', async (_name, act) => {
    const h = check(['color']);
    act(h);
    await h.later();
    expect([h.asked, h.warnings]).toEqual([[], []]);
  });
});

test('the uses of a class are counted in the whole project, and a file is read again only when it changed', () => {
  const root = fs.mkdtempSync(path.join(fs.realpathSync.native(os.tmpdir()), 'glide-uses-')), sheet = path.join(root, 'a.module.css');
  try {
    const write = (name: string, text: string) => fs.writeFileSync(path.join(root, name), text);
    const count = (className = 'card') => projectModuleUses(root, sheet, className, createModuleResolver(root, new ProjectPaths(root)));
    fs.mkdirSync(path.join(root, 'b'));
    write('a.module.css', '.card { color: red }'); write('b/a.module.css', '.card { color: red }');
    write('A.tsx', 'import s from "./a.module.css"; export const A = () => <><i className={s.card} /><b className={s.card} /><u className={s.big} /></>;');
    write('b/B.tsx', 'import s from "./a.module.css"; export const B = () => <i className={s.card} />;');
    write('C.tsx', 'export const C = () => <i className="card" />;');
    expect([count(), count('big')]).toEqual([{ uses: 2, more: false }, { uses: 1, more: false }]);
    const read = vi.spyOn(fs, 'readFileSync');
    expect([count(), read.mock.calls.filter(([file]) => String(file).endsWith('.tsx'))]).toEqual([{ uses: 2, more: false }, []]);
    read.mockRestore();
    write('C.tsx', 'import s from "./a.module.css"; export const C = ({ x }: any) => <i className={s[x]} />;');
    forgetModuleUses(path.join(root, 'C.tsx'));
    expect(count()).toEqual({ uses: 2, more: true });
    write('D.vue', '<script setup>import s from "./a.module.css"</script><template><i :class="s.card" /></template>');
    fs.rmSync(path.join(root, 'A.tsx')); fs.rmSync(path.join(root, 'C.tsx'));
    expect(count()).toEqual({ uses: 0, more: true });
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

describe('more elements can have a class', () => {
  const count = (files: Record<string, string>) => {
    const p = project(files);
    return { ...p, count: () => projectModuleUses(p.root, path.join(p.root, 'src/Card.module.css'), 'card', createModuleResolver(p.root, new ProjectPaths(p.root))) };
  };

  test.each([
    ['another rule composes it', { 'src/Card.module.css': '.card { color: red }\n.other { composes: card; }' }, true],
    ['a rule composes it with others', { 'src/Card.module.css': '.card { color: red }\n.other { composes: big card, small }' }, true],
    ['another stylesheet composes it', { 'src/Other.module.css': '.other { composes: big card from "./Card.module.css"; }' }, true],
    ['a Sass file composes it', { 'src/Other.module.scss': '// It is\n.other { composes: card from "./Card.module.css"; }' }, true],
    ['a module exports it', { 'src/names.mts': 'import s from "./Card.module.css"; export const name = s.card;' }, true],
    ['a module passes it on', { 'src/index.ts': 'export { default } from "./Card.module.css";' }, true],
    ['a file requires it', { 'src/old.js': 'const s = require("./Card.module.css"); exports.name = s.card;' }, true],
    ['a file imports it when it runs', { 'src/late.ts': 'export const load = () => import(`./Card.module.css`);' }, true],
    ['a page in MDX has it', { 'src/Page.mdx': 'import s from "./Card.module.css"\n\n# It is\n\n<i className={s.card} />\n' }, true],
    ['a stylesheet composes it with escapes', { 'src/Other.module.css': '.other { composes: c\\61rd from "./Card\\2e module.css"; }' }, true],
    ['a file requires it with an escape', { 'src/old.js': 'const s = require("./Card\\u002emodule.css"); exports.name = s.card;' }, true],
    ['a file imports it with an escape when it runs', { 'src/late.ts': 'export const load = () => import(`./Card\\x2emodule.css`);' }, true],
    ['only the bundler knows an import', { 'src/Other.tsx': 'import s from "$card/Card.module.css"; export const Other = () => <i className={s.card} />;' }, true],
    ['a file loads all stylesheets', { 'src/all.ts': 'export const all = import.meta.glob("./*.module.css");' }, true],
    ['a file has the type of all stylesheets', { 'src/env.d.ts': 'declare module "*.module.css" { const names: Record<string, string>; export default names; }' }, false],
    ['a file has the ending only', { 'vite.config.ts': 'export const isModule = (file: string) => file.endsWith(".module.css");' }, false],
    ['it is only loaded', { 'src/main.ts': 'import "./Card.module.css";' }, false],
    ['a class that ends with a no-break space is composed', { 'src/Card.module.css': '.card { color: red }\n.other { composes: card\u00a0; }' }, false],
    ['a text has an escape that is no letter', { 'src/Other.css': '.a::after { content: "\\999999"; }' }, false],
    ['another class is composed', { 'src/Card.module.css': '.card { color: red }\n.other { composes: card-big; }' }, false],
    ['a class of the page or of another file with this name is composed', { 'src/Other.module.css': '.card { color: red }\n.a { composes: card }\n.b { composes: card from global }\n.c { composes: card from "./x/Card.module.css"; }\n.d { composes: big from "./Card.module.css"; }', 'src/x/Card.module.css': '.card { color: red }' }, false],
  ])('when %s', (_name, files, more) => {
    expect(count(files as Record<string, string>).count()).toEqual({ uses: 1, more });
  });

  test.each(['\\u002e', '\\u{2e}', '\\x2e'])('an import that is written with %s', dot => {
    expect(count({ 'src/Other.tsx': `import s from "./Card${dot}module.css"; export const Other = () => <i className={s.card} />;` }).count()).toEqual({ uses: 2, more: false });
  });

  test('when a file cannot be read, until it can', () => {
    const p = count({ 'src/Big.tsx': 'import s from "./Card.module.css"; export const Big = () => <i className={s.card} />;' });
    const real = fs.readFileSync, read = vi.spyOn(fs, 'readFileSync').mockImplementation(((file: string, options: 'utf8') => {
      if (String(file).endsWith('Big.tsx')) throw Object.assign(new Error('no'), { code: 'EACCES' });
      return real(file, options);
    }) as typeof fs.readFileSync);
    try { expect(p.count()).toEqual({ uses: 1, more: true }); } finally { read.mockRestore(); }
    expect(p.count()).toEqual({ uses: 2, more: false });
  });

  test.each([['src/Theme.module.css', './Theme.module.css'], ['src/looks', './looks/Card.module.css']])('a link to the stylesheet, %s', (link, specifier) => {
    const p = count({ 'src/Theme.tsx': `import s from "${specifier}"; export const Theme = () => <i className={s.card} />;` }), isFolder = link === 'src/looks';
    try { fs.symlinkSync(path.join(p.root, isFolder ? 'src' : 'src/Card.module.css'), path.join(p.root, link), isFolder ? 'junction' : 'file'); }
    catch (error) { if ((error as NodeJS.ErrnoException).code === 'EPERM') return; throw error; }
    expect(p.count()).toEqual({ uses: 2, more: false });
  });

  test('and an alias can have another name, and change', () => {
    const config = (file: string) => JSON.stringify({ compilerOptions: { baseUrl: '.', paths: { 'theme.module.css': [file] } } });
    const p = count({ 'tsconfig.json': config('src/Card.module.css'), 'src/Theme.tsx': 'import s from "theme.module.css"; export const Theme = () => <i className={s.card} />;' });
    expect(p.count()).toEqual({ uses: 2, more: false });
    // Another file can have the name of the alias.
    p.write('src/theme.module.css', '.card { color: red }');
    expect(p.count()).toEqual({ uses: 2, more: false });
    p.write('tsconfig.json', config('src/Other.module.css')); p.write('src/Other.module.css', '.card { color: red }');
    expect(p.count()).toEqual({ uses: 1, more: false });
  });
});

test('the theme of a project gives the width of its breakpoints', () => {
  expect(defaultTailwindTheme().breakpoints.get('md')).toBe('48rem');
});
