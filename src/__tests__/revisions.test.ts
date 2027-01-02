import { afterEach, describe, expect, test, vi } from 'vitest';
import nodeFs, * as fs from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import * as os from 'node:os';
import * as path from 'node:path';
import { randomUUID } from 'node:crypto';
import { encode } from '@jridgewell/sourcemap-codec';
import type WebSocket from 'ws';
import type { HistoryEntry, SourceChange } from '../../packages/core/src/index.js';
import { computeNodeHash } from '../../packages/core/src/utils.js';
import { sameContent } from '../../packages/core/src/version-name.js';
import { MutationService, contentDigest, type MutationOperation } from '../../packages/server/src/mutation-service.js';
import { pastedGraphic } from '../../packages/server/src/assets.js';
import { changedPlaces, listElements, RevisionLog, lineHunks } from '../../packages/server/src/revisions.js';
import { closeTestProjects, request, startTestProject } from './server-fixture.js';

const roots: string[] = [];
afterEach(async () => {
  await closeTestProjects();
  for (const root of roots.splice(0)) fs.rmSync(root, { recursive: true, force: true });
});

const PAGE = [
  'const App = () => (',
  '  <main>',
  '    <h1 className="title">Head</h1>',
  '    <p>Body</p>',
  '    <ul>',
  '      <li>One</li>',
  '      <li>Two</li>',
  '    </ul>',
  '    <footer>Foot</footer>',
  '  </main>',
  ');',
  '',
].join('\n');

interface Edit { file?: string; line: number; column: number; change: SourceChange; sideEffectDigests?: Record<string, string>; ifUnchanged?: boolean }
interface Outcome { success: boolean; error?: string }
interface Bench {
  read(file?: string): string;
  /** Another program saves the file. Glide is not told. */
  outside(change: (code: string) => string, file?: string): void;
  /** Reads the file through Glide, as an editor or agent does before it edits, and returns the version it got. */
  open(file?: string): Promise<string>;
  /** `tab` is the user in another tab. */
  send(from: 'you' | 'tab' | 'agent', version: string, ...edits: Edit[]): Promise<Outcome>;
  saves(): Promise<number>;
}

async function serviceBench(files: Record<string, string>): Promise<Bench> {
  const root = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'glide-revisions-')));
  roots.push(root);
  const at = (file = 'App.tsx') => path.join(root, file);
  for (const [file, code] of Object.entries(files)) fs.writeFileSync(at(file), code);
  let saves = 0;
  const service = new MutationService(root, { onPersist: () => { saves++; } });
  const read = (file?: string) => fs.readFileSync(at(file), 'utf8');
  return {
    read,
    outside: (change, file) => fs.writeFileSync(at(file), change(read(file))),
    open: async file => service.revisions.observe(at(file), read(file)),
    send: (from, version, ...edits) => service.execute(randomUUID(), edits.map((edit, index) => ({
      operationId: String(index), filePath: edit.file ?? 'App.tsx', expectedDigest: version, ...edit,
    })), from === 'agent' ? 'agent' : 'you', from),
    saves: async () => saves,
  };
}

/** Calls an agent's tool on a running server, and returns what the agent gets to read. */
async function callTool(project: Awaited<ReturnType<typeof startTestProject>>, name: string, args: object): Promise<{ isError?: boolean; text: string }> {
  const mcp = JSON.parse(project.read('node_modules/.cache/glide/mcp.json'));
  const reply = await fetch(mcp.url, {
    method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${mcp.token}` },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }),
  });
  const { result } = await reply.json() as { result: { isError?: boolean; content: { text: string }[] } };
  return { isError: result.isError, text: result.content[0].text };
}

async function serverBench(files: Record<string, string>): Promise<Bench> {
  const project = await startTestProject(files['App.tsx']);
  for (const [file, code] of Object.entries(files)) project.write(file, code);
  const client: WebSocket = await project.connect(), tab: WebSocket = await project.connect();
  const tool = ({ change, line, column, file = 'App.tsx' }: Edit): [string, object] => {
    const source = `${file}:${line}:${column}`;
    if (change.type === 'text') return ['set_text', { source, text: change.value }];
    if (change.type === 'delete') return ['delete_element', { source }];
    if (change.type === 'style') return ['update_styles', { source, styles: change.value }];
    throw new Error(`No tool for ${change.type}`);
  };
  return {
    read: project.read,
    outside: (change, file = 'App.tsx') => project.write(file, change(project.read(file))),
    open: async (file = 'App.tsx') => file.endsWith('.ts')
      ? (await request(client, { type: 'inspect-scopes', requestId: 1, levels: [{ file: 'App.tsx', ...at(project.read(), '<a') }] }, 'edit-scopes'))
        .files.find((item: { relativeFile: string }) => item.relativeFile === file).digest
      : (await request(client, { type: 'get-tree', file }, 'tree')).digest,
    send: async (from, version, ...edits) => {
      if (from !== 'agent') {
        return request(from === 'tab' ? tab : client, { type: 'batch-edit', batchId: randomUUID(), edits: edits.map(edit => ({ file: 'App.tsx', expectedDigest: version, ...edit })) });
      }
      const [name, args] = tool(edits[0]);
      const { isError, text: error } = await callTool(project, name, { ...args, expectedDigest: version });
      return { success: !isError, error };
    },
    saves: async () => (await request(client, { type: 'GET_HISTORY' }, 'HISTORY_UPDATE')).stack.length,
  };
}

/** Where a tag starts in this version of the file. */
function at(code: string, tag: string): { line: number; column: number } {
  const before = code.slice(0, code.indexOf(tag)).split('\n');
  return { line: before.length, column: before[before.length - 1].length + 1 };
}
const style = (value: Record<string, string>): SourceChange => ({ type: 'style', value, authoringRepresentation: 'inline' });
const text = (value: string): SourceChange => ({ type: 'text', value });
const remove: SourceChange = { type: 'delete' };

/** Adds a line at the top and one near the end, so the elements between move by one change and the rest by both. */
const addLines = (code: string) => code.replace('  <main>', '  <main>\n    <nav>Menu</nav>').replace('    <footer>', '    <hr />\n    <footer>');

describe.each([['the save service', serviceBench], ['a running server', serverBench]])('an edit made on an older version, through %s', (_name, bench) => {
  const page = () => bench({ 'App.tsx': PAGE });

  test('saves when nothing changed', async () => {
    const f = await page(), version = await f.open();
    expect(await f.send('you', version, { ...at(PAGE, '<p>'), change: text('Mine') })).toMatchObject({ success: true });
    expect(f.read()).toBe(PAGE.replace('Body', 'Mine'));
  });

  test('follows an element that an outside save moved', async () => {
    const f = await page(), version = await f.open();
    f.outside(addLines);
    const result = await f.send('you', version,
      { ...at(PAGE, '<p>'), change: text('Mine') }, { ...at(PAGE, '<footer>'), change: text('Mine too') });
    expect(result.error ?? '').toBe('');
    expect(f.read()).toBe(addLines(PAGE).replace('Body', 'Mine').replace('Foot', 'Mine too'));
  });

  test('follows an element that a save through Glide moved', async () => {
    const f = await page(), version = await f.open();
    expect((await f.send('agent', version, { ...at(PAGE, '<h1'), change: remove })).success).toBe(true);
    expect((await f.send('you', version, { ...at(PAGE, '<p>'), change: text('Mine') })).success).toBe(true);
    expect(f.read()).toBe(PAGE.replace('    <h1 className="title">Head</h1>\n', '').replace('Body', 'Mine'));
  });

  test('follows through a mix of outside saves and saves of its own', async () => {
    const f = await page(), version = await f.open();
    f.outside(code => code.replace('  <main>', '  <main>\n    <nav>Menu</nav>'));
    expect((await f.send('you', version, { ...at(PAGE, '<h1'), change: remove })).success).toBe(true);
    f.outside(code => code.replace('  <main>', '  <main>\n    <hr />\n    <hr />'));
    expect((await f.send('you', version, { ...at(PAGE, '<li>Two'), change: text('Mine') })).success).toBe(true);
    expect(f.read()).toContain('<li>One</li>\n      <li>Mine</li>');
  });

  test('keeps both when Glide saved another property of the same element', async () => {
    const f = await page(), version = await f.open();
    expect((await f.send('agent', version, { ...at(PAGE, '<p>'), change: style({ color: 'red' }) })).success).toBe(true);
    expect((await f.send('you', version, { ...at(PAGE, '<p>'), change: style({ width: '9px' }) })).success).toBe(true);
    expect(f.read()).toMatch(/color: "red"/);
    expect(f.read()).toMatch(/width: "9px"/);
  });

  test('lets the last save win when Glide saved the same property, and history keeps both', async () => {
    const f = await page(), version = await f.open();
    expect((await f.send('agent', version, { ...at(PAGE, '<p>'), change: style({ color: 'red' }) })).success).toBe(true);
    expect((await f.send('you', version, { ...at(PAGE, '<p>'), change: style({ color: 'blue' }) })).success).toBe(true);
    expect(f.read()).toMatch(/color: "blue"/);
    expect(f.read()).not.toMatch(/color: "red"/);
    expect(await f.saves()).toBe(2);
  });

  test.each([['agent', 'you'], ['you', 'agent'], ['tab', 'you'], ['agent', 'agent']] as const)('refuses to replace text that came from the %s since, or to delete it, from the %s', async (first, second) => {
    const f = await page(), version = await f.open();
    expect((await f.send(first, version, { ...at(PAGE, '<li>One'), change: text('New prose') })).success).toBe(true);
    const saved = f.read();
    for (const [tag, change] of [['<li>One', text('Old idea')], ['<li>One', remove], ['<ul>', remove]] as const) {
      const refused = await f.send(second, version, { ...at(PAGE, tag), change });
      expect(refused).toMatchObject({ success: false, error: expect.stringMatching(/^CONFLICT: /) });
    }
    expect(f.read()).toBe(saved);
    // A style does not touch the prose, so both stay.
    expect((await f.send(second, version, { ...at(PAGE, '<li>One'), change: style({ color: 'red' }) })).success).toBe(true);
    expect(f.read()).toMatch(/color: "red"[^]*New prose/);
  });

  test('refuses an edit that wants its element unchanged once anyone else changed it, and follows it when it only moved', async () => {
    const f = await page(), version = await f.open(), blue = { change: style({ color: 'blue' }), ifUnchanged: true };
    expect((await f.send('agent', version, { ...at(PAGE, '<p>'), change: style({ color: 'red' }) })).success).toBe(true);
    f.outside(addLines);
    const saved = f.read();
    expect(await f.send('you', version, { ...at(PAGE, '<p>'), ...blue })).toMatchObject({ success: false, error: expect.stringMatching(/^CONFLICT: /) });
    expect(f.read()).toBe(saved);
    expect((await f.send('you', version, { ...at(PAGE, '<footer>'), ...blue })).error ?? '').toBe('');
    expect(f.read()).toMatch(/<footer[^]*color: "blue"[^]*Foot/);
  });

  test('refuses an edit that wants its element unchanged also once the same page changed it, unlike a delete', async () => {
    const f = await page(), version = await f.open(), edit = (more: { change: SourceChange; ifUnchanged?: boolean }) => f.send('you', version, { ...at(PAGE, '<p>'), ...more });
    expect((await edit({ change: style({ color: 'red' }) })).success).toBe(true);
    const saved = f.read();
    expect((await edit({ change: style({ color: 'blue' }), ifUnchanged: true })).error).toMatch(/^CONFLICT: A newer edit changed /);
    expect(f.read()).toBe(saved);
    expect((await edit({ change: remove })).error ?? '').toBe('');
  });

  test('replaces text of its own that was still on its way', async () => {
    const f = await page(), version = await f.open();
    for (const value of ['M', 'Mi', 'Mine']) expect((await f.send('you', version, { ...at(PAGE, '<p>'), change: text(value) })).success).toBe(true);
    expect(f.read()).toBe(PAGE.replace('Body', 'Mine'));
  });

  test.each([
    ['its text', '<li>One', 'One', 'Uno', /^CONFLICT: /],
    ['its opening tag', '<h1', 'className="title"', 'className="big"', /^CONFLICT: /],
    ['something inside it', '<ul>', 'Two', 'Dos', /^CONFLICT: /],
    ['the element itself, for another one', '<p>', '<p>Body</p>', '<Card />', /^CONFLICT: /],
    ['the element away', '<p>', '    <p>Body</p>\n', '', /^STALE_NODE: /],
  ])('refuses when an outside save changed %s', async (_what, tag, from, to, reason) => {
    const f = await page(), version = await f.open();
    f.outside(code => addLines(code).replace(from, to));
    const saved = f.read();
    expect(await f.send('you', version, { ...at(PAGE, tag), change: style({ color: 'red' }) }))
      .toMatchObject({ success: false, error: expect.stringMatching(reason) });
    expect(f.read()).toBe(saved);
  });

  test('refuses an element that Glide deleted', async () => {
    const f = await page(), version = await f.open();
    expect((await f.send('agent', version, { ...at(PAGE, '<ul>'), change: remove })).success).toBe(true);
    const saved = f.read();
    expect(await f.send('you', version, { ...at(PAGE, '<li>One'), change: style({ color: 'red' }) }))
      .toMatchObject({ success: false, error: expect.stringMatching(/^STALE_NODE: /) });
    expect(f.read()).toBe(saved);
  });

  test('refuses a version from more than 100 saves ago, and one it never gave out', async () => {
    const f = await page(), version = await f.open();
    for (let i = 0; i < 101; i++) {
      f.outside(code => `// ${i}\n${code}`);
      const result = await f.send('you', version, { ...at(PAGE, '<p>'), change: text(`Save ${i}`) });
      // Each round is two saves, the outside one and this one.
      if (i < 50) expect(result.error ?? '', String(i)).toBe('');
      else { expect(result.error).toMatch(/^STALE_DIGEST: /); break; }
    }
    expect((await f.send('you', contentDigest('never seen'), { ...at(PAGE, '<p>'), change: text('Mine') })).error).toMatch(/^STALE_DIGEST: /);
  }, 15000);

  test('moves a structural edit with every element it names, or refuses it whole', async () => {
    const f = await page(), version = await f.open();
    const ref = (tag: string) => { const { line, column } = at(PAGE, tag); return `App.tsx:${line}:${column}`; };
    const move: Edit = { ...at(PAGE, '<p>'), change: { type: 'reparent', source: ref('<p>'), parentId: ref('<ul>'), siblingId: ref('<li>One'), position: 'after' } };
    f.outside(addLines);
    expect((await f.send('you', version, move)).error ?? '').toBe('');
    expect(f.read()).toMatch(/<li>One<\/li>\s*<p>Body<\/p>\s*<li>Two<\/li>/);

    const next = await f.open(), code = f.read();
    const again = (tag: string) => { const { line, column } = at(code, tag); return `App.tsx:${line}:${column}`; };
    f.outside(now => now.replace('Two', 'Dos'));
    const saved = f.read();
    // The heading is as it was, but the list it would go into is not.
    expect(await f.send('you', next, { ...at(code, '<h1'), change: { type: 'reparent', source: again('<h1'), parentId: again('<ul>') } }))
      .toMatchObject({ success: false, error: expect.stringMatching(/^CONFLICT: /) });
    expect(f.read()).toBe(saved);
  });

  const variants = [
    'import { cva } from "class-variance-authority";',
    ...['button', 'card'].flatMap(name => [`export const ${name} = cva("rounded", {`, '  variants: { size: {', '    lg: "h-10",', '  } },', '});']),
    '',
  ].join('\n');
  const styled = {
    'App.tsx': 'import { control } from "./barrel";\nexport function App() {\n  return <a className={control({ size: "lg" })}>Go</a>;\n}\n',
    'barrel.ts': 'export { button as control } from "./variants";\n',
    'variants.ts': variants,
    'package.json': '{"dependencies":{"react":"19"}}',
  };
  async function sharedStyle() {
    const f = await bench(styled);
    const version = await f.open(), sideEffectDigests = { 'barrel.ts': await f.open('barrel.ts'), 'variants.ts': await f.open('variants.ts') };
    const height = (value: string) => f.send('you', version, {
      ...at(styled['App.tsx'], '<a'), sideEffectDigests,
      change: { type: 'class', property: 'height', value, classTarget: { kind: 'cva-variant', definition: 'control', group: 'size', option: 'lg' }, authoringRepresentation: 'tailwind' },
    });
    return { f, height };
  }

  test('changes a shared style again after its own save of the file that defines it', async () => {
    const { f, height } = await sharedStyle();
    for (const value of ['48px', '64px']) expect((await height(value)).error ?? '').toBe('');
    expect(f.read('variants.ts')).toBe(variants.replace('h-10', 'h-16'));
  });

  test.each([
    ['barrel.ts', 'names another style', (code: string) => code.replace('button', 'card')],
    ['variants.ts', 'has the style on another line', (code: string) => `// Sizes\n${code}`],
    ['App.tsx', 'gets the style from somewhere else', (code: string) => code.replace('{ control }', '{ other as control }')],
  ] as const)('refuses to change a shared style when another program saved %s, which now %s', async (file, _what, change) => {
    const { f, height } = await sharedStyle();
    f.outside(change, file);
    const saved = Object.keys(styled).map(name => f.read(name));
    expect(await height('48px')).toMatchObject({ success: false, error: expect.stringMatching(`^CONFLICT: .*${file}`) });
    expect(Object.keys(styled).map(name => f.read(name))).toEqual(saved);
  });

  test.each([
    ['App.vue', '<template>\n  <main>\n    <p>Body</p>\n    <b>Bold</b>\n  </main>\n</template>\n'],
    ['App.svelte', '<main>\n  <p>Body</p>\n  <b>Bold</b>\n</main>\n'],
    ['App.astro', '---\nconst a = 1;\n---\n<main>\n  <p>Body</p>\n  <b>Bold</b>\n</main>\n'],
    ['page.html', '<main>\n  <p>Body</p>\n  <b>Bold</b>\n</main>\n'],
  ])('follows and refuses in %s the same way', async (file, code) => {
    const f = await bench({ 'App.tsx': PAGE, [file]: code });
    const version = await f.open(file);
    f.outside(now => now.replace(/( *)<p>/, '$1<hr />\n$1<p>').replace('Bold', 'Heavy'), file);
    expect((await f.send('you', version, { file, ...at(code, '<p>'), change: text('Mine') })).error ?? '').toBe('');
    expect(f.read(file)).toMatch(/<hr \/>\n *<p>Mine<\/p>\n *<b>Heavy<\/b>/);
    expect((await f.send('you', version, { file, ...at(code, '<b>'), change: text('Mine') })).error).toMatch(/^CONFLICT: /);
  });

  test('refuses an edit of an element without a closing tag when another program saved, since a change in it does not show', async () => {
    const file = 'page.html', code = '<main>\n  <p>\n    Body\n  <b>Bold</b>\n</main>\n', f = await bench({ 'App.tsx': PAGE, [file]: code });
    const version = await f.open(file);
    f.outside(now => now.replace('Body', 'Other'), file);
    expect((await f.send('you', version, { file, ...at(code, '<p>'), change: style({ color: 'red' }) })).error).toMatch(/^STALE_NODE: /);
  });

  test('takes what a tab types into an element that is back, but nothing that was meant for the one before it', async () => {
    const f = await bench({ 'App.tsx': PAGE }), first = await f.open();
    f.outside(now => now.replace(/ *<ul>[^]*<\/ul>\n/, ''));
    await f.open();
    f.outside(() => PAGE);
    const back = await f.open();
    const edit = (version: string, tag: string) => f.send('you', version, { ...at(PAGE, tag), change: style({ color: 'red' }) });
    expect((await edit(back, '<li>')).error ?? '').toBe('');
    expect((await edit(back, '<li>')).error ?? '').toBe('');
    expect((await edit(first, '<li>')).error).toMatch(/^STALE_NODE: /);
    expect((await edit(first, '<ul>')).error).toMatch(/^STALE_NODE: /);
    expect((await edit(first, '<p>')).error ?? '').toBe('');
  });

  test('refuses an edit of an element without a closing tag when an equal one took its place', async () => {
    const file = 'page.html', code = '<main>\n  <p>Body\n  <b>Bold</b>\n</main>\n', f = await bench({ 'App.tsx': PAGE, [file]: code });
    const version = await f.open(file);
    f.outside(now => now.replace('  <p>Body\n', ''), file);
    await f.open(file);
    f.outside(() => code, file);
    expect((await f.send('you', version, { file, ...at(code, '<b>'), change: text('Mine') })).error ?? '').toBe('');
    expect((await f.send('you', version, { file, ...at(code, '<p>'), change: style({ color: 'red' }) })).error).toMatch(/^STALE_NODE: /);
  });
});

/** Lets a file with a change in History leave the log like any other, as it does when more than 200 files have one. */
const letAnyLeave = (revisions: RevisionLog) => { Object.assign(revisions, { kept: () => new Set() }); };

describe('the lines an outside save changed', () => {
  test('are separate groups, each with what it took out and put in', () => {
    expect(lineHunks('a\nb\nc\nd\ne', 'a\nB\nc\nd\nx\ne')).toMatchObject([{ start: 1, removed: 1, added: 1 }, { start: 4, removed: 0, added: 1 }]);
    expect(lineHunks('a\nb', 'a\nb')).toEqual([]);
  });

  test('are one group when the files are too large to compare line by line', () => {
    const lines = (prefix: string) => Array.from({ length: 3000 }, (_, i) => `${prefix}${i}`).join('\n');
    expect(lineHunks(`top\n${lines('a')}\nend`, `top\n${lines('b')}\nend`)).toMatchObject([{ start: 1, removed: 3000, added: 3000 }]);
  });

  const file = path.resolve('List.tsx');
  const list = (...rows: string[]) => `const List = () => (\n  <ul>\n${rows.map(row => `    <li>${row}</li>\n`).join('')}  </ul>\n);\n`;
  const follow = (codes: string[], line: number) => {
    const log = new RevisionLog();
    const [first] = codes.map(code => log.observe(file, code));
    return log.follow(file, first, 'you', 'style', { line, column: 5 }).line;
  };

  test('leave out which of two equal lines went, so neither is followed', () => {
    const before = list('A', 'Same', 'Same', 'B');
    expect(() => follow([before, list('A', 'Same', 'B')], 4)).toThrow('STALE_NODE');
    expect(() => follow([before, list('A', 'Same', 'B')], 5)).toThrow('STALE_NODE');
    expect(follow([before, list('A', 'Same', 'B')], 6)).toBe(5);
  });

  test('a file saved very often keeps a bounded number of digests, and a text that comes back late still gets a name of its own', () => {
    const log = new RevisionLog(), file = path.join(os.tmpdir(), 'often.txt');
    const names = Array.from({ length: 10_300 }, (_, save) => log.observe(file, `Save ${save}`));
    const again = log.observe(file, 'Save 10100');
    expect([new Set([...names, again]).size, sameContent(again, contentDigest('Save 10100'))]).toEqual([10_301, true]);
    expect((log as unknown as { files: Map<string, { known: Set<string> }> }).files.values().next().value!.known.size).toBe(10_000);
  });

  test('do not lead to an equal element that another program put back after deleting the first one', () => {
    const before = list('A', 'B', 'C'), after = list('New', 'A', 'B', 'C');
    expect(() => follow([before, list('A', 'C'), before, after], 4)).toThrow('STALE_NODE');
    expect(() => follow([before, list('A', 'C'), before, after, before, after], 4)).toThrow('STALE_NODE');
    expect(follow([before, list('A', 'C'), before, after], 5)).toBe(6);
    const log = new RevisionLog(), names = [before, list('A', 'C'), before, `// Note\n${before}`, before].map(code => log.observe(file, code));
    expect([names[2] === names[0], names[4] === names[2]]).toEqual([false, true]);
    // Also while the file has the same text again.
    expect(() => follow([before, list('A', 'C'), before], 4)).toThrow('STALE_NODE');
    expect(follow([before, list('A', 'C'), before], 5)).toBe(5);
  });

  test('do not lead to an element that was replaced longer ago than the saves Glide keeps', () => {
    const before = list('A', 'B', 'C'), others = (count: number) => Array.from({ length: count }, (_, index) => list('A', 'B', 'C', `${index}`));
    // Both the first time and the delete are forgotten. The file is one save further on than the second time.
    expect(() => follow([before, list('A', 'C'), before, ...others(99)], 4)).toThrow('STALE_DIGEST');
    // The first time is forgotten when the file comes back to it, so nothing says which elements were gone meanwhile.
    expect(() => follow([before, list('A', 'C'), ...others(101), before, list('New', 'A', 'B', 'C')], 4)).toThrow('STALE_DIGEST');
    // Changed back and forth, with nothing deleted.
    const other = list('A', 'B', 'C').replace('  <ul>', '  <ul id="x">');
    expect(follow([...Array.from({ length: 99 }, (_, index) => index % 2 ? other : before), list('New', 'A', 'B', 'C')], 4)).toBe(5);
  });

  test('do lead to an element that Undo brought back, but not to an equal one that was put in its place', () => {
    const before = list('A', 'B', 'C'), without = list('A', 'C'), after = list('New', 'A', 'B', 'C');
    const moves = (...lines: [number, number, string][]) => new Map(lines.map(([from, line, text]) => {
      const hash = computeNodeHash(`<li>${text}</li>`);
      return [`${from}:5`, { line, column: 5, hash, oldHash: hash }];
    }));
    const deleted = () => {
      const log = new RevisionLog(), first = log.observe(file, before);
      log.commit(file, without, { actor: 'you', moves: moves([3, 3, 'A'], [5, 4, 'C']), rewritten: new Set() });
      return { log, first, follow: (line: number) => log.follow(file, first, 'you', 'style', { line, column: 5 }).line };
    };
    const undone = deleted();
    // A comment that comes and goes while it is deleted has nothing to do with it.
    for (const code of [`// Note\n${without}`, without]) undone.log.observe(file, code);
    undone.log.commit(file, before, { actor: 'you', moves: moves([3, 3, 'A'], [4, 5, 'C']), rewritten: new Set(), back: undone.first });
    for (const code of [list('A', 'B'), before, after]) undone.log.observe(file, code);
    expect(undone.follow(4)).toBe(5);
    expect(() => undone.follow(5)).toThrow('STALE_NODE');

    const retyped = deleted();
    for (const code of [before, after]) retyped.log.observe(file, code);
    expect(() => retyped.follow(4)).toThrow('STALE_NODE');
    expect(retyped.follow(5)).toBe(6);

    // An insertion with Glide makes a new element too.
    const inserted = deleted();
    inserted.log.commit(file, before, { actor: 'you', moves: moves([3, 3, 'A'], [4, 5, 'C']), rewritten: new Set() });
    inserted.log.observe(file, after);
    expect(() => inserted.follow(4)).toThrow('STALE_NODE');
    expect(inserted.follow(5)).toBe(6);
  });

  test('do not mix up equal elements when the text is the same as before a move or a delete', () => {
    const hash = computeNodeHash('<li>Same</li>');
    const start = (code: string) => {
      const log = new RevisionLog(), first = log.observe(file, code);
      const save = (next: string, moves: [number, number][]) => log.commit(file, next, {
        actor: 'you', rewritten: new Set(),
        // The list around them stays in its place, so that only the rows decide.
        moves: new Map([['2:3', { line: 2, column: 3, hash: '', oldHash: '' }], ...moves.map(([from, line]) => [`${from}:5`, { line, column: 5, hash, oldHash: hash }] as const)]),
      });
      return { log, first, save, follow: (line: number) => log.follow(file, first, 'you', 'style', { line, column: 5 }).line };
    };
    const rows = list('Same', 'Other', 'Same'), moved = start(rows);
    moved.save(list('Other', 'Same', 'Same'), [[3, 5], [4, 3], [5, 4]]);
    expect(moved.save(rows, [[3, 4], [4, 3], [5, 5]])).not.toBe(moved.first);
    moved.log.observe(file, list('New', 'Same', 'Other', 'Same'));
    expect(moved.follow(3)).toBe(6);

    // Moved back to where they were, they are the same ones.
    const back = start(rows);
    back.save(list('Other', 'Same', 'Same'), [[3, 5], [4, 3], [5, 4]]);
    expect(back.save(rows, [[3, 4], [4, 5], [5, 3]])).toBe(back.first);

    const row = list('Same'), deleted = start(row);
    deleted.save(list('Same', 'Same'), [[3, 3]]);
    expect(deleted.save(row, [[4, 3]])).not.toBe(deleted.first);
    deleted.log.observe(file, list('New', 'Same'));
    expect(() => deleted.follow(3)).toThrow('STALE_NODE');
  });

  test('still place the other elements when the file did not parse for a while', () => {
    const before = list('A', 'B', 'C'), broken = before.replace('<li>A</li>', '<li>A</l'), after = list('New', 'A2', 'B', 'C');
    expect(follow([before, broken, after], 5)).toBe(6);
    expect(() => follow([before, broken, after], 3)).toThrow('CONFLICT');
  });
});

describe('what a running server tells the open editors', () => {
  type Heard = Record<string, any>; // any: messages of every type, read by the fields each test names
  const listen = (client: WebSocket, type = 'source-saved') => {
    const heard: Heard[] = [];
    client.on('message', data => { const message = JSON.parse(String(data)); if (message.type === type || message.type === 'synced') heard.push(message); });
    return heard;
  };
  let syncs = 0;
  /** The answer comes after every save made so far, so nothing has to be waited for. */
  const sync = (client: WebSocket) => request(client, { type: 'sync', requestId: ++syncs }, 'synced');
  const target = (tag: string, code = PAGE) => ({ file: 'App.tsx', ...at(code, tag) });

  test('a file whose folder became a link out of the project is not read, and the saves of the others still come', async () => {
    const f = await startTestProject(PAGE), client = await f.connect(), heard = listen(client), scenes = listen(client, 'scene_update');
    const folder = path.join(f.root, 'src'), outside = fs.mkdtempSync(path.join(os.tmpdir(), 'glide-outside-'));
    roots.push(outside);
    fs.mkdirSync(folder);
    f.write('src/Card.tsx', PAGE);
    for (const file of ['src/Card.tsx', 'App.tsx']) await request(client, { type: 'get-tree', file }, 'tree');
    for (const file of ['Card.tsx', 'New.tsx']) fs.writeFileSync(path.join(outside, file), addLines(PAGE));
    fs.rmSync(folder, { recursive: true });
    fs.symlinkSync(outside, folder, process.platform === 'win32' ? 'junction' : 'dir');
    f.write('App.tsx', addLines(PAGE));
    // The watcher tells of a file that Glide has not read yet.
    (f.server as unknown as { announceDrift(file: string): void }).announceDrift(path.join(folder, 'New.tsx'));
    await sync(client);
    const saved = heard.filter(message => message.type === 'source-saved').flatMap(message => message.changedFiles.map((file: Heard) => path.basename(file.path)));
    expect([saved, scenes.map(scene => scene.relativeFile).filter(Boolean)]).toEqual([['App.tsx'], ['App.tsx']]);
  });

  test('a save by another program is listed in the history of every open editor', async () => {
    const f = await startTestProject(PAGE), a = await f.connect(), b = await f.connect();
    await request(a, { type: 'get-tree', file: 'App.tsx' }, 'tree');
    const heard = listen(b, 'HISTORY_UPDATE');
    f.write('App.tsx', addLines(PAGE));
    await sync(b);
    expect(heard.filter(({ type }) => type === 'HISTORY_UPDATE').map(update => (update as unknown as { stack: HistoryEntry[] }).stack.map(entry => [entry.actor, entry.description])))
      .toEqual([[['external', 'Edited outside Glide: App.tsx']]]);
  });

  test('each save by anyone reaches the other editors once, in order, with where the elements went', async () => {
    const f = await startTestProject(PAGE), a = await f.connect(), b = await f.connect();
    const first = (await request(b, { type: 'get-tree', file: 'App.tsx' }, 'tree')).digest;
    const own = listen(a), other = listen(b);
    const versions = [first];
    const saved = () => versions.push(contentDigest(f.read()));

    expect((await request(a, { type: 'edit', transactionId: randomUUID(), ...target('<h1'), expectedDigest: first, change: remove })).success).toBe(true);
    saved();
    expect((await request(a, { type: 'undo', transactionId: randomUUID() })).success).toBe(true);
    saved();
    expect((await callTool(f, 'set_text', { source: 'App.tsx:4:5', text: 'Agent' })).isError).toBeFalsy();
    saved();
    f.write('App.tsx', f.read().replace('  <main>', '  <main>\n    <nav>Menu</nav>'));
    saved();
    await Promise.all([sync(a), sync(b)]);

    // The editor that made a save has it in its reply.
    expect(own.map(message => message.actor ?? message.type)).toEqual(['agent', 'external', 'synced']);
    expect(other.map(message => message.actor ?? message.type)).toEqual(['you', 'you', 'agent', 'external', 'synced']);
    expect(other.slice(0, 4).map(message => [message.changedFiles[0].oldDigest, message.changedFiles[0].newDigest]))
      .toEqual(versions.slice(1).map((version, index) => [versions[index], version]));
    // Where the paragraph was before each save, and after it.
    const went = other.slice(0, 4).map((message, index) => message.selectionRemaps
      .find((move: Heard) => move.oldSourceId === `App.tsx:${[4, 3, 4, 4][index]}:5`)?.newCoordinates.line);
    expect(went).toEqual([3, 4, 4, 5]);
    expect(other[0].deletedSourceIds).toContain('App.tsx:3:5');
    expect(other[1]).toMatchObject({ action: 'undo', history: { stack: [{ id: expect.any(String) }], currentIndex: -1 } });
    expect(other[2].rewrittenSourceIds).toContain('App.tsx:4:5');
    expect(other[3].createdSourceIds).toContain('App.tsx:3:5');
  });

  test('an edit of an element that was replaced is refused, also while the file has the same text again', async () => {
    const f = await startTestProject(PAGE), client = await f.connect();
    const version = async () => (await request(client, { type: 'get-tree', file: 'App.tsx' }, 'tree')).digest;
    const first = await version(), send = (tag: string, expectedDigest: string) =>
      request(client, { type: 'edit', transactionId: randomUUID(), ...target(tag), expectedDigest, change: style({ color: 'red' }) });
    for (const code of [PAGE.replace('    <p>Body</p>\n', ''), PAGE]) { f.write('App.tsx', code); await version(); }
    expect((await send('<p>', first)).error).toContain('STALE_NODE');
    expect(f.read()).toBe(PAGE);
    expect((await send('<p>', await version())).success).toBe(true);
    expect((await send('<footer>', first)).success).toBe(true);
  });

  test('an edit that changes nothing answers with the version the file is at', async () => {
    const [first, without] = ['<p>One</p>\n<p>Two</p>\n', '<p>Two</p>\n'], f = await startTestProject();
    const { mutations } = f.server as unknown as { mutations: MutationService }, file = path.join(f.root, 'page.html');
    const names = [first, without, first].map(code => { f.write('page.html', code); return mutations.revisions.observe(file, code); });
    const expectedDigest = names[2];
    expect(expectedDigest).not.toBe(names[0]);
    const result = await mutations.execute('same', [{ operationId: 'one', filePath: 'page.html', expectedDigest, line: 2, column: 1, change: { type: 'retag', tagName: 'p' } }]);
    expect(result.error).toBeUndefined();
    expect(f.read('page.html')).toBe(first);
    expect(result.selectionRemaps.map(remap => remap.newDigest)).toEqual(result.selectionRemaps.map(() => expectedDigest));
    expect(result.selectionRemaps.length).toBeGreaterThan(0);
  });

  test('a version that comes back has the same name only when every element in it is the same one', async () => {
    const f = await startTestProject(PAGE), client = await f.connect(), first = contentDigest(PAGE), body = target('<p>');
    const version = async () => (await request(client, { type: 'get-tree', file: 'App.tsx' }, 'tree')).digest;
    const send = async (type: string, more = {}) => {
      const saved = await request(client, { type, transactionId: randomUUID(), ...more });
      expect(saved.error ?? '').toBe('');
      expect(saved.changedFiles[0].newDigest).toBe(await version());
      for (const remap of saved.selectionRemaps) expect(remap.newDigest).toBe(await version());
      return saved.changedFiles[0].newDigest;
    };
    expect(await version()).toBe(first);
    const deleted = await send('edit', { ...body, expectedDigest: first, change: { type: 'delete' } });
    expect(await send('undo')).toBe(first);
    expect(await send('redo')).toBe(deleted);
    // What another program adds and takes out again changes nothing about that, also when it is an equal element.
    for (const code of [`// Note\n${f.read()}`, f.read(), PAGE, f.read()]) {
      f.write('App.tsx', code);
      expect(await version()).not.toBe(first);
    }
    expect(await send('undo')).toBe(first);
    // Values typed in one go are one step, and a jump takes several steps at once.
    for (const value of ['Typ', 'Typed']) await send('edit', { ...body, expectedDigest: await version(), change: text(value) });
    const typed = await version();
    await send('edit', { ...target('<ul>'), expectedDigest: typed, change: style({ color: 'red' }) });
    expect(await send('undo')).toBe(typed);
    expect(await send('undo')).toBe(first);
    expect(await send('redo')).toBe(typed);
    expect(await send('undo')).toBe(first);
    expect(await send('JUMP_TO_HISTORY', { index: 1 })).not.toBe(first);
    expect(await send('JUMP_TO_HISTORY', { index: -1 })).toBe(first);
    // Another program that puts the lines back makes new elements, and Undo from there does not bring the old ones back.
    await send('edit', { ...target('<ul>'), expectedDigest: first, change: style({ color: 'green' }) });
    const saved = f.read(), before = await version();
    f.write('App.tsx', saved.replace('    <p>Body</p>\n', ''));
    await version();
    f.write('App.tsx', saved);
    const back = await version();
    expect(sameContent(back, before) && back !== before).toBe(true);
    const other = await send('undo');
    expect(sameContent(other, first) && other !== first).toBe(true);
    expect(await send('redo')).toBe(back);
    const list = target('<ul', saved), glide = f.server as unknown as { assessOwner(resolved: object, tagName: string): { digest: string; hash: string }; ownerProof: Map<string, object> };
    const proof = glide.assessOwner({ ...list, sourcesContent: saved }, 'ul');
    expect(proof.digest).toBe(back);
    glide.ownerProof.set(`App.tsx:${list.line}:${list.column}`, proof);
    // The editor names no version for an element that it looked up: the server knows the one it was found in.
    await send('edit', { ...list, change: style({ color: 'blue' }) });
    const undone = await send('JUMP_TO_HISTORY', { index: -1 });
    expect(sameContent(undone, first) && undone !== first).toBe(true);
  });

  test('an outside save tells which elements it changed, removed and added', async () => {
    const f = await startTestProject(PAGE), client = await f.connect();
    await request(client, { type: 'get-tree', file: 'App.tsx' }, 'tree');
    const heard = listen(client);
    const outside = async (change: (code: string) => string) => { f.write('App.tsx', change(f.read())); await sync(client); return heard.filter(message => message.type === 'source-saved').at(-1)!; };
    const lines = (ids: string[]) => ids.filter(id => id.startsWith('App.tsx:')).map(id => Number(id.split(':')[1])).sort((x, y) => x - y);
    const moves = (message: Heard) => Object.fromEntries(message.selectionRemaps.filter((move: Heard) => move.oldSourceId.startsWith('App.tsx:'))
      .map((move: Heard) => [Number(move.oldSourceId.split(':')[1]), move.newCoordinates.line]));

    // Every element is still in its place: the page shows no other lines, so each stands for itself.
    let message = await outside(code => code.replace('Two', 'Dos'));
    expect(moves(message)).toEqual({ 2: 2, 3: 3, 4: 4, 5: 5, 6: 6, 7: 7, 9: 9 });
    expect([message.rewrittenSourceIds, message.deletedSourceIds, message.createdSourceIds].map(lines)).toEqual([[2, 5, 7], [], []]);

    // A new line, and a change that leaves nothing to tell the item by. The list around it still starts with the same line.
    message = await outside(code => code.replace('    <h1', '    <nav>Menu</nav>\n    <h1').replace('<li>One</li>', '<li>Uno</li>'));
    expect(moves(message)).toEqual({ 2: 2, 3: 4, 4: 5, 5: 6, 7: 8, 9: 10 });
    expect([message.rewrittenSourceIds, message.deletedSourceIds, message.createdSourceIds].map(lines)).toEqual([[2, 5], [6], [3, 7]]);
  });

  test('sync reads the files itself, so a save that was not noticed yet is reported before the answer', async () => {
    const f = await startTestProject(PAGE), client = await f.connect();
    await request(client, { type: 'get-tree', file: 'App.tsx' }, 'tree');
    const heard = listen(client);
    for (let i = 0; i < 5; i++) {
      f.write('App.tsx', `// ${i}\n${f.read()}`);
      expect((await sync(client)).requestId).toBe(syncs);
    }
    expect(heard.map(message => message.type)).toEqual(Array(5).fill(['source-saved', 'synced']).flat());
  });

  test('sync reports a file that was left empty or deleted, and waits for one that is still being written', async () => {
    const f = await startTestProject(PAGE), client = await f.connect(), file = path.join(f.root, 'App.tsx');
    await request(client, { type: 'get-tree', file: 'App.tsx' }, 'tree');
    const heard = listen(client);
    const saves = async () => { await sync(client); return heard.splice(0).filter(message => message.type === 'source-saved').map(message => message.changedFiles[0].newDigest.split('~')[0]); };
    for (const empty of [() => f.write('App.tsx', ''), () => fs.rmSync(file)]) {
      empty();
      expect(await saves()).toEqual([contentDigest('')]);
      f.write('App.tsx', PAGE);
      expect(await saves()).toEqual([contentDigest(PAGE)]);
    }
    f.write('App.tsx', '');
    setTimeout(() => f.write('App.tsx', addLines(PAGE)), 40);
    expect(await saves()).toEqual([contentDigest(addLines(PAGE))]);
  });

  test('the log keeps the 200 files that were read last, and an edit on a version of another one is refused', () => {
    const log = new RevisionLog(), name = (index: number) => path.join(os.tmpdir(), `many-${index}.tsx`);
    const first = log.observe(name(0), PAGE);
    for (let index = 1; index < 200; index++) log.observe(name(index), PAGE);
    log.observe(name(0), PAGE);
    log.observe(name(200), PAGE);
    expect([0, 1, 2, 200].map(index => log.knows(name(index)))).toEqual([true, false, true, true]);
    // A save that was under way still gets its version, and the next one who reads the file gets the same.
    const saved = log.commit(name(1), 'new', { actor: 'you', moves: new Map(), rewritten: new Set() });
    expect(saved).not.toBe(contentDigest('new'));
    expect(saved).toMatch(contentDigest('new'));
    expect(log.observe(name(1), 'new')).toBe(saved);
    expect(() => log.follow(name(1), first, 'you', 'style', { line: 1, column: 1 })).toThrow('STALE_DIGEST');
    // One by Undo still brings back the version it names.
    for (let index = 2; index < 202; index++) log.observe(name(index), PAGE);
    expect(log.knows(name(1))).toBe(false);
    expect([log.commit(name(1), PAGE, { actor: 'you', moves: new Map(), rewritten: new Set(), back: first }), log.observe(name(1), PAGE)]).toEqual([first, first]);
  });

  test('a file with a change that Undo can ask about stays in the log while another one can go', () => {
    const kept = new Set<string>(), log = new RevisionLog(undefined, undefined, undefined, undefined, () => kept);
    const name = (index: number) => path.join(os.tmpdir(), `kept-${index}.tsx`);
    const edit = (index: number) => {
      kept.add(log.observe(name(index), `${index}`));
      log.commit(name(index), `${index} new`, { actor: 'you', moves: new Map(), rewritten: new Set() });
    };
    const known = (...files: number[]) => files.map(index => log.knows(name(index)));
    edit(0);
    for (let index = 1; index <= 200; index++) log.observe(name(index), `${index}`);
    expect(known(0, 1, 2, 200)).toEqual([true, false, true, true]);
    // When all of them have one, the one that was read first goes, and never the one that is read now.
    for (let index = 2; index <= 200; index++) edit(index);
    log.observe(name(201), '201');
    expect(known(0, 2, 200, 201)).toEqual([false, true, true, true]);
  });

  test('a version from more than 100 saves ago is too old for an edit, also when Undo can still ask about it', () => {
    const kept = new Set<string>(), log = new RevisionLog(undefined, undefined, undefined, undefined, () => kept);
    const file = path.join(os.tmpdir(), 'old.tsx'), first = log.observe(file, PAGE), { line, column } = at(PAGE, '<p>');
    kept.add(first);
    for (let index = 0; index < 100; index++) log.observe(file, `// ${index}\n${PAGE}`);
    expect(log.follow(file, first, 'you', 'style', { line, column })).toMatchObject({ line: line + 1, column });
    log.observe(file, `// Last\n${PAGE}`);
    expect(() => log.follow(file, first, 'you', 'style', { line, column })).toThrow('STALE_DIGEST');
    expect([...log.saversSince(file, PAGE, first)]).toEqual(['external']);
  });

  test('the log keeps the names of 10,000 files that left it, and takes any other file for one of those after that', () => {
    const unseen: string[] = [], log = new RevisionLog(undefined, undefined, file => unseen.push(file));
    const name = (index: number) => path.join(os.tmpdir(), `named-${index}.tsx`), plain = contentDigest('a');
    const read = (from: number, to: number) => { for (let index = from; index < to; index++) log.observe(name(index), 'a'); };
    read(0, 10_199);
    expect(log.observe(name(10_199), 'a')).toBe(plain);
    expect(log.observe(name(10_200), 'a')).not.toBe(plain);
    // The oldest name went for the newest one.
    expect(log.observe(name(0), 'a')).not.toBe(plain);
    expect(log.observe(name(5000), 'a')).toBe(plain);
    const newest = log.observe(name(5000), 'b');
    // It leaves again now, so the names of the files that left before it go first.
    read(30_000, 35_500);
    expect(log.knows(name(5000))).toBe(false);
    expect(log.observe(name(5000), 'b')).toBe(newest);
    // One by Undo keeps the version it names.
    const late = name(20_000), first = log.observe(late, 'a');
    log.observe(late, 'b');
    read(9_000, 9_200);
    expect(log.knows(late)).toBe(false);
    // Only what was read counts as a save that nobody saw. A save by Glide tells where the elements went.
    expect(unseen.splice(0).filter(file => !file.includes('named-3'))).toEqual([name(10_200), name(0), late]);
    for (const file of [late, name(1)]) expect(log.commit(file, 'a', { actor: 'you', moves: new Map(), rewritten: new Set(), back: first })).toBe(first);
    expect([log.observe(late, 'a'), unseen]).toEqual([first, []]);
    expect((log as unknown as { left: Map<string, string> }).left.size).toBe(10_000);
  });

  test('a file that left the log keeps the name of its newest version, and never gets an older one again', () => {
    const log = new RevisionLog(), file = path.join(os.tmpdir(), 'left.tsx'), at = target('<p>'), without = PAGE.replace('    <p>Body</p>\n', '');
    const read = (...versions: string[]) => versions.map(code => log.observe(file, code)).at(-1)!;
    const forget = () => { for (let index = 0; index < 200; index++) log.observe(path.join(os.tmpdir(), `other-${index}.tsx`), PAGE); };
    const follow = (version: string) => () => log.follow(file, version, 'you', 'style', at);
    const first = read(PAGE), between = read(without), again = read(PAGE);
    expect(follow(first)).toThrow('STALE_NODE');
    forget();
    expect(log.knows(file)).toBe(false);
    // The paragraph is not the one of the first version, also when the file is read for the first time in a while.
    expect(read(PAGE)).toBe(again);
    expect(follow(first)).toThrow('STALE_DIGEST');
    read(addLines(PAGE));
    expect(follow(first)).toThrow('STALE_DIGEST');
    const { line, column } = target('<p>', addLines(PAGE));
    expect(follow(again)()).toMatchObject({ line, column });
    // Neither is it when the file changed while nobody looked.
    forget();
    const versions = [first, between, again, read(without), read(PAGE)];
    expect(new Set(versions).size).toBe(5);
    expect(versions.map(version => version.slice(0, 64))).toEqual([PAGE, without, PAGE, without, PAGE].map(contentDigest));
    for (const version of [first, between, again]) expect(follow(version)).toThrow('STALE_DIGEST');
  });

  test('sync does not answer that all is well when it cannot read a file, but holds up the other files only once', async () => {
    const f = await startTestProject(PAGE), client = await f.connect(), file = path.join(f.root, 'App.tsx');
    f.write('Card.tsx', PAGE);
    for (const name of ['App.tsx', 'Card.tsx']) await request(client, { type: 'get-tree', file: name }, 'tree');
    const heard = listen(client);
    fs.rmSync(file);
    fs.mkdirSync(file);
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    client.send(JSON.stringify({ type: 'sync', requestId: ++syncs }));
    await vi.waitFor(() => expect(warn).toHaveBeenCalledWith(expect.stringContaining('Cannot look for saves: App.tsx is not a file')), 5000);
    expect(heard).toEqual([]);
    // It is still like that at the next one, so waiting for it again would only hold up the other files.
    f.write('Card.tsx', PAGE.replace('Body', 'Changed'));
    await sync(client);
    expect(heard.splice(0)).toMatchObject([{ type: 'source-saved', changedFiles: [{ relativePath: 'Card.tsx' }] }, { type: 'synced', requestId: syncs }]);
    expect(warn).toHaveBeenCalledTimes(1);
    fs.rmdirSync(file);
    f.write('App.tsx', PAGE);
    await sync(client);
    expect(heard).toMatchObject([{ type: 'synced', requestId: syncs }]);
    fs.rmSync(file);
    fs.mkdirSync(file);
    client.send(JSON.stringify({ type: 'sync', requestId: ++syncs }));
    await vi.waitFor(() => expect(warn).toHaveBeenCalledTimes(2), 5000);
    expect(heard).toHaveLength(1);
    warn.mockRestore();
  });

  test('an undo names the elements whose text it gives back, so a text staged in another tab stays on its own version', async () => {
    const f = await startTestProject(PAGE), a = await f.connect(), b = await f.connect();
    const heard = listen(b);
    await request(a, { type: 'edit', transactionId: randomUUID(), ...target('<p>'), expectedDigest: contentDigest(PAGE), change: text('Mine') });
    await request(a, { type: 'undo', transactionId: randomUUID() });
    await sync(b);
    const { line, column } = at(PAGE, '<p>');
    const [saved, undone] = heard.filter(message => message.type === 'source-saved');
    expect(saved.rewrittenSourceIds).toContain(`App.tsx:${line}:${column}`);
    expect(undone.rewrittenSourceIds).toEqual(expect.arrayContaining([`App.tsx:${line}:${column}`]));
  });

  test('every tab has the history list of a save, an undo and a redo before it hears of what they changed', async () => {
    const f = await startTestProject(PAGE), a = await f.connect(), b = await f.connect();
    const [mine, theirs] = [a, b].map(client => {
      const heard: unknown[] = [];
      client.on('message', data => {
        const { type, currentIndex, history } = JSON.parse(String(data));
        if (['HISTORY_UPDATE', 'status', 'source-saved'].includes(type)) heard.push([type, currentIndex ?? history?.currentIndex]);
      });
      return heard;
    });
    await request(a, { type: 'edit', transactionId: randomUUID(), ...target('<p>'), expectedDigest: contentDigest(PAGE), change: text('Mine') });
    await request(a, { type: 'undo', transactionId: randomUUID() });
    await request(a, { type: 'redo', transactionId: randomUUID() });
    await sync(b);
    expect(mine).toEqual([0, -1, 0].flatMap(index => [['HISTORY_UPDATE', index], ['status', index]]));
    // A save names no step to the other tabs. The newest in the list is the one.
    expect(theirs).toEqual([['HISTORY_UPDATE', 0], ['source-saved', undefined], ...[-1, 0].flatMap(index => [['HISTORY_UPDATE', index], ['source-saved', index]])]);
  });

  test('an undo of a style change leaves the text staged in another tab alone, and a jump over both names the text only', async () => {
    const f = await startTestProject(PAGE), a = await f.connect(), b = await f.connect();
    const heard = listen(b);
    const send = async (client: WebSocket, code: string, change: SourceChange, tag = '<p') =>
      (await request(client, { type: 'edit', transactionId: randomUUID(), ...target(tag, code), expectedDigest: contentDigest(code), change })).error;
    expect(await send(a, PAGE, style({ color: 'red' }))).toBeUndefined();
    const styled = f.read();
    await request(a, { type: 'undo', transactionId: randomUUID() });
    expect(await send(b, styled, text('Staged'))).toBeUndefined();
    expect(f.read()).toContain('<p>Staged</p>');
    // Typing is one step in History, and the style of the heading is another.
    for (const value of ['Staged M', 'Staged Mi']) expect(await send(b, f.read(), text(value))).toBeUndefined();
    expect(await send(b, f.read(), style({ color: 'red' }), '<h1')).toBeUndefined();
    await sync(b);
    heard.length = 0;
    await request(a, { type: 'JUMP_TO_HISTORY', index: -1, transactionId: randomUUID() });
    await request(a, { type: 'JUMP_TO_HISTORY', index: 2, transactionId: randomUUID() });
    await sync(b);
    const { line, column } = at(PAGE, '<p>');
    const names = heard.filter(message => message.type === 'source-saved').map(({ rewrittenSourceIds = [] }) =>
      [...new Set(rewrittenSourceIds.map((id: string) => id.split(':').slice(-2).join(':')))]);
    expect(names).toEqual([[`${line}:${column}`], [`${line}:${column}`]]);
  });

  test('an edit that follows its element to a read-only place is refused there', async () => {
    const f = await startTestProject(PAGE), client = await f.connect();
    const reason = 'UNMAPPED_SOURCE: a component call site stays read-only';
    await request(client, { type: 'get-tree', file: 'App.tsx' }, 'tree');
    f.write('App.tsx', addLines(PAGE));
    await request(client, { type: 'get-tree', file: 'App.tsx' }, 'tree');
    const now = target('<p>', addLines(PAGE));
    // The owner lookup of a Next.js page leaves this.
    (f.server as unknown as { ownerReadonly: Map<string, string> }).ownerReadonly.set(`App.tsx:${now.line}:${now.column}`, reason);
    const edit = (tag: string) => request(client, { type: 'edit', transactionId: randomUUID(), ...target(tag), expectedDigest: contentDigest(PAGE), change: style({ color: 'red' }) });
    expect((await edit('<p>')).error).toBe(reason);
    expect(f.read()).toBe(addLines(PAGE));
    expect((await edit('<footer>')).success).toBe(true);
  });

  test('what makes a component read-only goes with it through the saves of Glide, and stays off the elements around it', async () => {
    const LONG = 'const App = () => (\n  <main><aside>123456789</aside><Card /><p>Body</p></main>\n);\n';
    const f = await startTestProject(LONG), client = await f.connect();
    const reason = 'UNMAPPED_SOURCE: a component call site stays read-only';
    const send = (type: string, tag: string, code: string, more: object) =>
      request(client, { type, transactionId: randomUUID(), ...target(tag, code), expectedDigest: contentDigest(code), ...more });
    const edit = (tag: string, code: string, change = style({ color: 'red' })) => send('edit', tag, code, { change });
    const undo = () => request(client, { type: 'undo', transactionId: randomUUID() });
    await request(client, { type: 'get-tree', file: 'App.tsx' }, 'tree');
    const card = target('<Card', LONG);
    (f.server as unknown as { ownerReadonly: Map<string, string> }).ownerReadonly.set(`App.tsx:${card.line}:${card.column}`, reason);

    expect((await edit('<aside>', LONG, text('1'))).success).toBe(true);
    const SHORT = f.read();
    expect(target('<p>', SHORT)).toEqual(card);
    for (const code of [LONG, SHORT]) expect((await edit('<Card', code)).error).toBe(reason);
    expect((await edit('<p>', LONG)).success).toBe(true);

    // Now the component is back at the place where the shorter version has the paragraph.
    await undo();
    await undo();
    expect(f.read()).toBe(LONG);
    for (const code of [LONG, SHORT]) expect((await edit('<Card', code)).error).toBe(reason);
    expect((await edit('<p>', SHORT)).success).toBe(true);
    await undo();
    expect((await send('clipboard-paste', '<p>', SHORT, { kind: 'text', content: 'Pasted' })).success).toBe(true);
    await undo();
    // A graphic of this size becomes a file, which a refused paste must not leave behind.
    const content = `<svg xmlns="http://www.w3.org/2000/svg"><path d="${'M0 0 '.repeat(1000)}" /></svg>`;
    expect((await send('clipboard-paste', '<Card', SHORT, { kind: 'svg', content })).error).toBe(reason);
    expect(fs.existsSync(path.join(f.root, 'public'))).toBe(false);
    const { line, column } = card;
    const agent = await callTool(f, 'update_styles', { source: `App.tsx:${line}:${column}`, expectedDigest: contentDigest(SHORT), styles: { color: 'red' } });
    expect(agent.text).not.toContain(reason);
    expect(f.read()).toMatch(/<Card \/><p [^>]*>Body/);
  });

  test('a jump to the same text with other elements in it brings back the version and what was known about it', async () => {
    const f = await startTestProject(PAGE), client = await f.connect(), reason = 'UNMAPPED_SOURCE: a component call site stays read-only';
    const tree = async () => (await request(client, { type: 'get-tree', file: 'App.tsx' }, 'tree')).digest as string, first = await tree();
    const { line, column } = target('<p>'), p = { file: 'App.tsx', line, column };
    const edit = (expectedDigest: string, change: SourceChange) => request(client, { type: 'edit', transactionId: randomUUID(), ...p, expectedDigest, change });
    const jump = (index: number) => request(client, { type: 'JUMP_TO_HISTORY', transactionId: randomUUID(), index });
    const { ownerReadonly } = f.server as unknown as { ownerReadonly: Map<string, string> };
    // The paragraph is deleted, and an equal one is put in its place. That one is read-only.
    expect((await edit(first, { type: 'duplicate' })).error).toBeUndefined();
    expect((await edit(await tree(), { type: 'delete' })).error).toBeUndefined();
    const copy = await tree();
    expect([f.read(), copy.startsWith(`${first}~`)]).toEqual([PAGE, true]);
    ownerReadonly.set(`App.tsx:${line}:${column}`, reason);

    const back = await jump(-1);
    expect([back.success, back.changedFiles.map((file: Heard) => [file.oldDigest, file.newDigest]), await tree()]).toEqual([true, [[copy, first]], first]);
    expect(back.selectionRemaps.every((move: Heard) => move.newDigest === first)).toBe(true);
    expect((await edit(copy, style({ color: 'red' }))).error).toMatch(/^STALE_NODE/);
    expect([(await jump(1)).success, await tree(), f.read()]).toEqual([true, copy, PAGE]);
    expect((await edit(copy, style({ color: 'red' }))).error).toBe(reason);
    expect([(await jump(-1)).success, (await edit(first, style({ color: 'red' }))).error]).toEqual([true, undefined]);
  });

  test('an undo on the same text with another element in it moves that one, and an edit on the one before it is still refused', async () => {
    const f = await startTestProject(PAGE), client = await f.connect();
    const tree = async () => (await request(client, { type: 'get-tree', file: 'App.tsx' }, 'tree')).digest as string;
    const edit = (tag: string, code: string, expectedDigest: string, change: SourceChange) =>
      request(client, { type: 'edit', transactionId: randomUUID(), ...target(tag, code), expectedDigest, change });
    const first = await tree();
    await edit('<h1', PAGE, first, { type: 'delete' });
    const SHORT = f.read(), second = await tree();
    f.write('App.tsx', SHORT.replace('    <p>Body</p>\n', ''));
    await tree();
    f.write('App.tsx', SHORT);
    const replaced = await tree();
    expect([replaced === second, sameContent(replaced, second)]).toEqual([false, true]);

    expect((await request(client, { type: 'undo', transactionId: randomUUID() })).success).toBe(true);
    expect([f.read(), await tree() === first]).toEqual([PAGE, false]);
    for (const [code, version] of [[PAGE, first], [SHORT, second]]) expect((await edit('<p>', code, version, style({ color: 'red' }))).error).toMatch(/^STALE_NODE/);
    expect(f.read()).toBe(PAGE);
    expect((await edit('<p>', SHORT, replaced, style({ color: 'red' }))).success).toBe(true);
    expect(f.read().replace(/<p style=\{\{[^}]*\}\}>/, '<p>')).toBe(PAGE);
  });

  test('an undo and a redo on the same text with another element in it tell the editor where that one went', async () => {
    const f = await startTestProject(PAGE), client = await f.connect(), SHORT = PAGE.replace(/ *<h1.*\n/, '');
    const at = (tag: string, code: string) => { const { line, column } = target(tag, code); return { line, column }; };
    const id = (tag: string, code: string) => `App.tsx:${Object.values(at(tag, code)).join(':')}`;
    const tree = async () => (await request(client, { type: 'get-tree', file: 'App.tsx' }, 'tree')).digest as string;
    const replace = async (line: RegExp) => {
      const code = f.read(), before = await tree();
      f.write('App.tsx', code.replace(line, ''));
      await tree();
      f.write('App.tsx', code);
      expect(await tree()).not.toBe(before);
    };
    await request(client, { type: 'edit', transactionId: randomUUID(), ...target('<h1', PAGE), expectedDigest: await tree(), change: { type: 'delete' } });
    expect(f.read()).toBe(SHORT);
    await replace(/ *<p>Body.*\n/);
    const undone = await request(client, { type: 'undo', transactionId: randomUUID() });
    expect(f.read()).toBe(PAGE);
    expect(undone.selectionRemaps).toContainEqual(expect.objectContaining({ oldSourceId: id('<p>', SHORT), newCoordinates: at('<p>', PAGE) }));
    await replace(/ *<h1.*\n/);
    const redone = await request(client, { type: 'redo', transactionId: randomUUID() });
    expect(f.read()).toBe(SHORT);
    expect(redone.deletedSourceIds).toContain(id('<h1', PAGE));
    expect(redone.selectionRemaps).toContainEqual(expect.objectContaining({ oldSourceId: id('<p>', PAGE), newCoordinates: at('<p>', SHORT) }));
  });

  test('a jump that leaves the text of a file as it is tells which elements are in it now', async () => {
    const f = await startTestProject(PAGE), client = await f.connect(), { file, line, column } = target('<p>');
    const tree = async () => (await request(client, { type: 'get-tree', file }, 'tree')).digest as string;
    const edit = async (at: number, change: SourceChange) =>
      expect((await request(client, { type: 'edit', transactionId: randomUUID(), file, line, column: at, expectedDigest: await tree(), change })).success).toBe(true);
    await edit(column, { type: 'duplicate' });
    const TWO = f.read();
    f.write('App.tsx', PAGE);
    await tree();
    f.write('App.tsx', TWO);
    await edit(column, { type: 'delete' });
    expect(f.read()).toBe(PAGE);
    const version = await tree(), jumped = await request(client, { type: 'JUMP_TO_HISTORY', transactionId: randomUUID(), index: -1 });
    // The copy is gone, and the element that was deleted is in its place.
    const place = `${line}:${column}`, [change] = jumped.changedFiles;
    expect(jumped).toMatchObject({ success: true, changedFiles: [{ oldDigest: version, revived: [{ from: place, to: place }] }] });
    expect(jumped.selectionRemaps.map(({ oldSourceId }: { oldSourceId: string }) => oldSourceId)).not.toContain(`App.tsx:${place}`);
    expect(change.newDigest).not.toBe(version);
    expect([f.read(), await tree()]).toEqual([PAGE, change.newDigest]);
  });

  test('a jump that fails does not write a file of which only the version would change', async () => {
    const f = await startTestProject(PAGE), client = await f.connect(), p = target('<p>');
    f.write('Card.tsx', PAGE);
    const tree = async (file: string) => (await request(client, { type: 'get-tree', file }, 'tree')).digest as string;
    const edit = async (file: string, change: SourceChange) => request(client, { type: 'edit', transactionId: randomUUID(), ...p, file, expectedDigest: await tree(file), change });
    const jump = (index: number) => request(client, { type: 'JUMP_TO_HISTORY', transactionId: randomUUID(), index });
    const first = await tree('App.tsx');
    for (const [file, change] of [['App.tsx', { type: 'duplicate' }], ['App.tsx', { type: 'delete' }], ['Card.tsx', style({ color: 'red' })]] as [string, SourceChange][]) {
      expect((await edit(file, change)).error).toBeUndefined();
    }
    expect([(await jump(-1)).error, await tree('App.tsx')]).toEqual([undefined, first]);

    const { options } = (f.server as unknown as { mutations: { options: { rename?: typeof fs.renameSync } } }).mutations, saved: string[] = [];
    options.rename = (_from, to) => { saved.push(path.basename(String(to))); throw new Error('The disk is full.'); };
    expect([(await jump(2)).error, saved]).toEqual(['The disk is full.', ['Card.tsx']]);
    options.rename = undefined;
    expect([f.read(), f.read('Card.tsx'), await tree('App.tsx'), (await jump(2)).error]).toEqual([PAGE, PAGE, first, undefined]);
  });

  test('what is added next to an element is refused when someone else put that one into another element, and goes there on your own move', async () => {
    const WRAPPED = PAGE.replace('    <p>Body</p>', '    <Card>\n    <p>Body</p>\n    </Card>');
    const paste = { type: 'clipboard-paste', kind: 'html', content: '<b>New</b>', placement: 'after' }, duplicate = { type: 'edit', change: { type: 'duplicate' } };
    for (const add of [paste, duplicate]) {
      const f = await startTestProject(PAGE), client = await f.connect(), other = await f.connect();
      const send = (from: WebSocket, code: string, more: object) => request(from, { transactionId: randomUUID(), ...target('<p>', code), expectedDigest: contentDigest(code), ...more });
      await request(client, { type: 'get-tree', file: 'App.tsx' }, 'tree');
      f.write('App.tsx', WRAPPED);
      expect((await send(client, PAGE, add)).error).toBe('STALE_NODE: What this element is in changed after you made this edit. Select it again.');
      expect(f.read()).toBe(WRAPPED);
      // Its own color does not depend on where it is, and the card is where a newer edit was meant for.
      expect((await send(client, PAGE, { type: 'edit', change: style({ color: 'red' }) })).error).toBeUndefined();
      expect((await send(client, f.read(), { ...add, ...target('<p', f.read()) })).error).toBeUndefined();

      f.write('App.tsx', PAGE);
      await sync(client);
      const version = (await request(client, { type: 'get-tree', file: 'App.tsx' }, 'tree')).digest, on = { expectedDigest: version };
      const refs = ['<h1', '<p>'].map(tag => at(PAGE, tag)).map(({ line, column }) => `App.tsx:${line}:${column}`);
      expect((await send(client, PAGE, { ...on, type: 'edit', change: { type: 'group', sources: refs } })).error).toBeUndefined();
      expect((await send(other, PAGE, { ...on, ...add })).error).toMatch(/^STALE_NODE: What this element is in changed/);
      expect((await send(client, PAGE, { ...on, ...add })).error).toBeUndefined();
    }
  });

  test('an agent hears that its element is in another one now, and a duplicate follows an element whose container only changed', async () => {
    const wrap = (code: string) => code.replace('    <p>Body</p>', '    <Card>\n    <p>Body</p>\n    </Card>');
    const duplicate = { ...at(PAGE, '<p>'), change: { type: 'duplicate' } as SourceChange };
    const after = async (...saves: ((code: string) => string)[]) => {
      const bench = await serviceBench({ 'App.tsx': PAGE }), version = await bench.open();
      for (const save of saves) { bench.outside(save); await bench.open(); }
      return { error: (await bench.send('agent', version, duplicate)).error, copies: bench.read().match(/<p>Body<\/p>/g)!.length };
    };
    const moved = { error: 'STALE_NODE: What this element is in changed after you read it. Read the file again.', copies: 1 };
    expect([await after(wrap), await after(wrap, addLines), await after(addLines, wrap)]).toEqual([moved, moved, moved]);
    const main = (code: string) => code.replace('<main>', '<main id="page">'), lower = (code: string) => `// Page\n${code}`, done = { error: undefined, copies: 2 };
    expect([await after(addLines), await after(main), await after(addLines, main), await after(lower)]).toEqual([done, done, done, done]);
  });

  test('a duplicate is refused when the container of its element was removed, and when a fragment came or went between them', async () => {
    const lines = (...inside: string[]) => ['const App = () => (', '<>', ...inside, '</>', ');', ''].join('\n'), p = '<p>Body</p>';
    const duplicated = async (before: string, after: string) => {
      const bench = await serviceBench({ 'App.tsx': before }), version = await bench.open();
      bench.outside(() => after);
      return (await bench.send('you', version, { ...at(before, '<p>'), change: { type: 'duplicate' } })).error;
    };
    const inMain = lines('<main>', p, '</main>'), inFragment = lines('<main>', '<>', p, '</>', '</main>'), other = expect.stringMatching(/^STALE_NODE: What this element is in changed/);
    expect(await duplicated(inMain, lines(p))).toEqual(other);
    expect(await duplicated(lines(p), inMain)).toEqual(other);
    expect(await duplicated(inMain, inFragment)).toEqual(other);
    expect(await duplicated(inFragment, inMain)).toEqual(other);
    expect(await duplicated(lines(p).replace('<>', '<main>\n<>').replace('</>', '</>\n</main>'), lines(p))).toEqual(other);
    // Another element took the place of the container, in the same one as before.
    const inCard = lines('<main>', '<Card>', p, '</Card>', '</main>');
    expect(await duplicated(inCard, inCard.replaceAll('Card', 'List'))).toEqual(other);
    // Without its container it is the outermost element.
    const root = (...inside: string[]) => ['const App = () => (', ...inside, ');', ''].join('\n');
    expect(await duplicated(root('<main>', p, '</main>'), root(p))).toEqual(other);
    // Only what it is directly in counts.
    expect(await duplicated(inCard, inCard.replaceAll('main', 'section'))).toBeUndefined();
    for (const code of [lines(p), inMain, inFragment]) expect(await duplicated(code, code.replace(p, `<i>New</i>\n${p}`))).toBeUndefined();
  });

  test('a duplicate is refused when its element is in another fragment of the same container now, or in one that cannot be followed', async () => {
    const page = (...inside: string[]) => ['const App = () => (', '<main>', ...inside, '</main>', ');', ''].join('\n'), p = '<p>\nBody\n</p>', b = '<b>Other</b>';
    const duplicated = async (before: string, after: string) => {
      const bench = await serviceBench({ 'App.tsx': before }), version = await bench.open();
      bench.outside(() => after);
      return (await bench.send('you', version, { ...at(before, '<p>'), change: { type: 'duplicate' } })).error;
    };
    const other = expect.stringMatching(/^STALE_NODE: What this element is in changed/);
    const first = (x: string, y: string) => page(`{${x} && <>`, p, '</>}', `{${y} && <>`, b, '</>}');
    const second = (x: string, y: string) => page(`{${x} && <>`, '</>}', `{${y} && <>`, p, b, '</>}');
    expect(await duplicated(first('one', 'two'), second('one', 'two'))).toEqual(other);
    expect(await duplicated(first('one', 'one'), second('one', 'one'))).toEqual(other);
    expect(await duplicated(first('one', 'two'), first('three', 'two'))).toEqual(other);
    const code = first('one', 'two');
    for (const after of [`// Page\n${code}`, code.replace(b, '<b>More</b>'), code.replace(p, `<i>New</i>\n${p}`), code.replace(p, `${p}\n<i>New</i>`)]) {
      expect(await duplicated(code, after)).toBeUndefined();
    }
  });

  test('a drawn object is found on the version that its list came with, though nothing but its place names it', async () => {
    const drawn = (id: string) => `    {false && <p data-gl-workspace-id="${id}" data-gl-workspace-x="0" data-gl-workspace-y="0">${id}</p>}\n`;
    const code = `const App = () => (\n  <main>\n${drawn('one')}${drawn('two')}${drawn('six')}  </main>\n);\n`;
    const bench = await serviceBench({ 'App.tsx': code }), listed = await bench.open(), { line, column } = at(code, '<p data-gl-workspace-id="two"');
    expect((await bench.send('other', listed, { ...at(code, '<p data-gl-workspace-id="one"'), change: { type: 'delete' } })).error).toBeUndefined();
    // Another object is at that line now, and both of these leave before a new list comes.
    for (const change of [text('Two'), { type: 'workspace-position', x: 5, y: 6 }] as SourceChange[]) {
      expect((await bench.send('you', listed, { line, column, change })).error).toBeUndefined();
    }
    expect(bench.read()).toMatch(/id="two" data-gl-workspace-x="5" data-gl-workspace-y="6">Two<[^]*id="six" data-gl-workspace-x="0" data-gl-workspace-y="0">six</);
  });

  test('arrange and restore are refused when someone else changed what the element is in', async () => {
    const page = (p: string) => `const App = () => (\n  <main>\n    <i>One</i>\n    ${p}\n    <b>Two</b>\n  </main>\n);\n`;
    for (const [code, change] of [[page('<p>Body</p>'), { type: 'arrange', action: 'back' }], [page('{false && <p data-gl-workspace-id="w" data-gl-workspace-x="0" data-gl-workspace-y="0">Body</p>}'), { type: 'attach' }]] as [string, SourceChange][]) {
      const after = async (save: (code: string) => string) => {
        const bench = await serviceBench({ 'App.tsx': code }), version = await bench.open();
        bench.outside(save);
        return (await bench.send('you', version, { ...at(code, '<p'), change })).error;
      };
      expect(await after(text => text.replace('    <i>', '    <Card>\n    <i>').replace('</b>', '</b>\n    </Card>'))).toMatch(/^STALE_NODE: What this element is in changed/);
      expect(await after(text => text.replace('<b>Two</b>', '<b>Two</b>\n    <u>Three</u>'))).toBeUndefined();
    }
  });

  test('what goes next to a sibling is refused when someone else put that sibling into another element', async () => {
    const code = 'const App = () => (\n  <section>\n    <main>\n      <i>One</i>\n      <b>Two</b>\n    </main>\n    <aside>\n      <u>Three</u>\n    </aside>\n  </section>\n);\n';
    const ref = (tag: string) => { const { line, column } = at(code, tag); return `App.tsx:${line}:${column}`; };
    const beside = { siblingId: ref('<i>'), position: 'after' as const };
    const adds: SourceChange[] = [{ type: 'insert', elementType: 'rectangle', width: 10, height: 10, ...beside }, { type: 'insert-markup', markup: '<em>New</em>', ...beside }];
    for (const change of adds) {
      const after = async (from: string, saved: SourceChange, tag = '<i>') => {
        const bench = await serviceBench({ 'App.tsx': code }), version = await bench.open();
        expect((await bench.send(from, version, { ...at(code, tag), change: saved })).error).toBeUndefined();
        const before = bench.read(), { error } = await bench.send('you', version, { ...at(code, '<main>'), change });
        return { error, same: bench.read() === before, next: /<\/i>\s*<(div|em)/.test(bench.read()) };
      };
      const refused = { error: expect.stringMatching(/^STALE_NODE: What this element is in changed/), same: true, next: false };
      expect(await after('other', { type: 'reparent', parentId: ref('<aside>') })).toEqual(refused);
      const done = { error: undefined, same: false, next: true };
      expect(await after('other', style({ color: 'red' }) as SourceChange)).toEqual(done);
      expect(await after('other', { type: 'reorder', parentId: ref('<main>'), siblingId: ref('<b>'), position: 'after' })).toEqual(done);
      expect(await after('other', { type: 'delete' }, '<b>')).toEqual(done);
    }
  });

  test('a move to a numbered position is refused on an older version, where the number can mean another place', async () => {
    const code = 'const App = () => (\n  <main>\n    <i>One</i>\n    <p>Body</p>\n    <b>Two</b>\n  </main>\n);\n', { line, column } = at(code, '<main>');
    const bench = await serviceBench({ 'App.tsx': code }), version = await bench.open();
    const move = { ...at(code, '<b>'), change: { type: 'reorder', parentId: `App.tsx:${line}:${column}`, newIndex: 0 } as SourceChange };
    const first = at(code, '<i>'), beside = { siblingId: `App.tsx:${first.line}:${first.column}`, position: 'before' as const };
    expect((await bench.send('other', version, { line, column, change: { type: 'insert-markup', markup: '<em>New</em>', ...beside } })).error).toBeUndefined();
    const changed = bench.read();
    expect((await bench.send('you', version, move)).error).toBe('STALE_DIGEST: The file changed, and this position can be another one now.');
    expect(bench.read()).toBe(changed);
    expect((await bench.send('you', await bench.open(), { ...move, ...at(changed, '<b>') })).error).toBeUndefined();
    expect(bench.read()).toMatch(/<main>\s*<b>/);
  });

  test('one step forward or backward is refused when it would cross another element than before', async () => {
    const code = 'const App = () => (\n  <main>\n    <i>One</i>\n    <p>Body</p>\n    <b>Two</b>\n  </main>\n);\n', add = '    <u>New</u>\n';
    const arranged = async (tag: string, action: string, before: string) => {
      const bench = await serviceBench({ 'App.tsx': code }), version = await bench.open();
      bench.outside(text => text.replace(before, add + before));
      return (await bench.send('you', version, { ...at(code, tag), change: { type: 'arrange', action } as SourceChange })).error;
    };
    const other = expect.stringMatching(/^STALE_NODE: What this element is in changed/);
    const nextToB = '    <b>', nextToP = '    <p>', last = '  </main>';
    expect(await arranged('<p>', 'forward', nextToB)).toEqual(other);
    expect(await arranged('<p>', 'backward', nextToP)).toEqual(other);
    expect(await arranged('<b>', 'forward', last)).toEqual(other);
    expect(await arranged('<p>', 'forward', nextToP)).toBeUndefined();
    expect(await arranged('<p>', 'forward', last)).toBeUndefined();
    expect(await arranged('<p>', 'backward', nextToB)).toBeUndefined();
    expect(await arranged('<p>', 'front', nextToB)).toBeUndefined();
    expect(await arranged('<p>', 'back', nextToP)).toBeUndefined();
  });

  test.each([
    ['App.vue', '<template>\n', '</template>\n'], ['App.svelte', '', ''], ['App.astro', '---\nconst a = 1;\n---\n', ''], ['page.html', '', ''],
  ])('what goes next to a sibling in %s is refused when someone else put that sibling into another element', async (file, before, after) => {
    const code = `${before}<main>\n  <p>Body</p>\n  <div>\n    <b>Bold</b>\n  </div>\n</main>\n${after}`;
    const ref = (tag: string) => { const { line, column } = target(tag, code); return `${file}:${line}:${column}`; };
    const sent = async (tag: string, change: object) => {
      const bench = await serviceBench({ [file]: code }), version = await bench.open(file);
      expect((await bench.send('other', version, { ...target(tag, code), file, change: change as SourceChange })).error).toBeUndefined();
      const changed = bench.read(file), add = { type: 'insert', elementType: 'frame', siblingId: ref('<p>'), position: 'after' } as SourceChange;
      const { error } = await bench.send('you', version, { ...target('<main>', code), file, change: add });
      return { error, same: bench.read(file) === changed };
    };
    const moved = await sent('<p>', { type: 'reparent', parentId: ref('<div>') });
    expect(moved).toEqual({ error: expect.stringMatching(/^STALE_NODE: What this element is in changed/), same: true });
    expect(await sent('<b>', { type: 'reparent', parentId: ref('<main>'), siblingId: ref('<p>'), position: 'before' })).toEqual({ error: undefined, same: false });
  });

  test('a paste goes next to its element also when that is in a component, on the current version and on an older one', async () => {
    const IN = 'const App = () => (\n  <main>\n    <Card>\n      <p>Body</p>\n    </Card>\n  </main>\n);\n', at = target('<Card', IN);
    for (const save of [() => {}, (f: { write(name: string, code: string): void }) => f.write('App.tsx', IN.replace('Body</p>', 'Body</p>\n      <i>New</i>'))]) {
      const f = await startTestProject(IN), client = await f.connect();
      await request(client, { type: 'get-tree', file: 'App.tsx' }, 'tree');
      save(f);
      await request(client, { type: 'get-tree', file: 'App.tsx' }, 'tree');
      (f.server as unknown as { ownerReadonly: Map<string, string> }).ownerReadonly.set(`App.tsx:${at.line}:${at.column}`, 'UNMAPPED_SOURCE: a component call site stays read-only');
      const pasted = await request(client, {
        type: 'clipboard-paste', transactionId: randomUUID(), kind: 'html', content: '<b>New</b>', placement: 'after', ...target('<p>', IN), expectedDigest: contentDigest(IN),
      });
      expect([pasted.error, /<p>Body<\/p>\s*<b>New<\/b>/.test(f.read())]).toEqual([undefined, true]);
    }
  });

  test('a component that Redo brings back is read-only again, without a new lookup', async () => {
    const f = await startTestProject(PAGE), client = await f.connect(), reason = 'UNMAPPED_SOURCE: a component call site stays read-only';
    const { ownerReadonly } = f.server as unknown as { ownerReadonly: Map<string, string> };
    const step = async (message: object) => expect((await request(client, { transactionId: randomUUID(), ...message })).error ?? '').toBe('');
    await step({ type: 'clipboard-paste', kind: 'html', content: '<p>Card</p>', ...target('<main>'), expectedDigest: contentDigest(PAGE) });
    const pasted = f.read(), card = target('<p>Card', pasted);
    ownerReadonly.set(`App.tsx:${card.line}:${card.column}`, reason);
    await step({ type: 'undo' });
    expect(ownerReadonly.size).toBe(0);
    await step({ type: 'redo' });
    expect(f.read()).toBe(pasted);
    expect((await request(client, { type: 'edit', transactionId: randomUUID(), ...card, expectedDigest: contentDigest(pasted), change: style({ color: 'red' }) })).error).toBe(reason);

    // A lookup that found it editable since then counts, also for the next Redo.
    ownerReadonly.clear();
    await step({ type: 'undo' });
    await step({ type: 'redo' });
    await step({ type: 'edit', ...card, expectedDigest: contentDigest(pasted), change: style({ color: 'red' }) });
  });

  test('a component that Redo brings back is read-only again, however often other files were saved since', async () => {
    const f = await startTestProject(PAGE), client = await f.connect(), reason = 'UNMAPPED_SOURCE: a component call site stays read-only';
    const server = f.server as unknown as { ownerReadonly: Map<string, string>; pastReadonly: Map<string, unknown>;
      moveReadonly(file: string, moves: Map<string, { line: number; column: number }>, from: string, to: string): void };
    const step = async (message: object) => expect((await request(client, { transactionId: randomUUID(), ...message })).error ?? '').toBe('');
    await step({ type: 'clipboard-paste', kind: 'html', content: '<p>Card</p>', ...target('<main>'), expectedDigest: contentDigest(PAGE) });
    const pasted = f.read(), card = target('<p>Card', pasted);
    server.ownerReadonly.set(`App.tsx:${card.line}:${card.column}`, reason);
    await step({ type: 'undo' });
    f.write('Other.tsx', PAGE);
    server.ownerReadonly.set('Other.tsx:1:1', reason);
    for (let save = 0; save < 700; save++) server.moveReadonly(path.join(f.root, 'Other.tsx'), new Map([['1:1', { line: 1, column: 1 }]]), `v${save}`, `v${save + 1}`);
    // Versions that nothing can bring back are dropped now and then.
    expect(server.pastReadonly.size).toBeLessThan(600);
    await step({ type: 'redo' });
    expect((await request(client, { type: 'edit', transactionId: randomUUID(), ...card, expectedDigest: contentDigest(pasted), change: style({ color: 'red' }) })).error).toBe(reason);
  });

  test('a component stays read-only after a save by an agent, and nothing moves into it or is grouped with it', async () => {
    const LONG = 'const App = () => (\n  <main><aside>123456789</aside><Card /><p>Body</p></main>\n);\n';
    const f = await startTestProject(LONG), client = await f.connect();
    const reason = 'UNMAPPED_SOURCE: a component call site stays read-only';
    const at = (tag: string, code: string) => { const { line, column } = target(tag, code); return `App.tsx:${line}:${column}`; };
    const edit = (tag: string, code: string, change: object) =>
      request(client, { type: 'edit', transactionId: randomUUID(), ...target(tag, code), expectedDigest: contentDigest(code), change });
    await request(client, { type: 'get-tree', file: 'App.tsx' }, 'tree');
    (f.server as unknown as { ownerReadonly: Map<string, string> }).ownerReadonly.set(at('<Card', LONG), reason);

    await callTool(f, 'update_styles', { source: at('<aside', LONG), expectedDigest: contentDigest(LONG), styles: { color: 'red' } });
    const NOW = f.read();
    expect(target('<Card', NOW)).not.toEqual(target('<Card', LONG));
    for (const code of [LONG, NOW]) {
      expect((await edit('<Card', code, style({ color: 'red' }))).error).toBe(reason);
      expect((await edit('<p', code, { type: 'reparent', parentId: at('<Card', code) })).error).toBe(reason);
      expect((await edit('<p', code, { type: 'group', sources: [at('<p', code), at('<Card', code)] })).error).toBe(reason);
      expect(f.read()).toBe(NOW);
    }
  });

  test('a component stays read-only when another program saves the file around it, until that program changes it', async () => {
    const f = await startTestProject(PAGE), client = await f.connect();
    const { ownerReadonly } = f.server as unknown as { ownerReadonly: Map<string, string> };
    const at = (tag: string) => { const { line, column } = target(tag, f.read()); return `App.tsx:${line}:${column}`; };
    await request(client, { type: 'get-tree', file: 'App.tsx' }, 'tree');
    ownerReadonly.set(at('<p>'), 'UNMAPPED_SOURCE: old');

    f.write('App.tsx', `// Added\n${PAGE}`);
    for (const code of [PAGE, f.read()]) {
      expect((await request(client, { type: 'edit', transactionId: randomUUID(), ...target('<p>', code), expectedDigest: contentDigest(code), change: style({ color: 'red' }) })).error)
        .toBe('UNMAPPED_SOURCE: old');
    }
    expect([...ownerReadonly.keys()]).toEqual([at('<p>')]);
    // Also in a version that came back with another element in it, so that it has a name of its own.
    for (const code of [f.read().replace('<footer>', '<b>').replace('</footer>', '</b>'), f.read()]) {
      f.write('App.tsx', code);
      await request(client, { type: 'get-tree', file: 'App.tsx' }, 'tree');
    }
    const { digest } = await request(client, { type: 'get-tree', file: 'App.tsx' }, 'tree');
    expect(digest).toContain('~');
    const { line, column } = target('<p>', f.read()), { ownerEditError } = f.server as unknown as { ownerEditError(...place: unknown[]): string | null };
    expect(ownerEditError.call(f.server, 'App.tsx', line, column, digest)).toBe('UNMAPPED_SOURCE: old');
    expect((await request(client, { type: 'edit', transactionId: randomUUID(), ...target('<p>', f.read()), expectedDigest: digest, change: style({ color: 'red' }) })).error)
      .toBe('UNMAPPED_SOURCE: old');
    f.write('App.tsx', f.read().replace('Body', 'Other'));
    await sync(client);
    expect(ownerReadonly.size).toBe(0);
  });

  test('an element with another tag at the same place is a new one', async () => {
    const f = await startTestProject(PAGE), client = await f.connect();
    await request(client, { type: 'get-tree', file: 'App.tsx' }, 'tree');
    const heard = listen(client);
    f.write('App.tsx', PAGE.replace('<p>Body</p>', '<b>Body</b>'));
    await sync(client);
    const { line, column } = target('<p>'), id = `App.tsx:${line}:${column}`, save = heard.find(message => message.type === 'source-saved')!;
    expect(save.selectionRemaps.map((move: Heard) => move.oldSourceId)).not.toContain(id);
    expect([save.deletedSourceIds, save.createdSourceIds].map(ids => ids.includes(id))).toEqual([true, true]);
  });

  test('an edit reaches its own element when a lookup found another one at its place since', async () => {
    const V1 = 'const App = () => (\n  <main>\n    <p>Mine</p>\n  </main>\n);\n', V2 = V1.replace('    <p>', '    <i>New</i>\n    <p>');
    const { line, column, file } = target('<p>', V1), source = `App.tsx:${line}:${column}`, expectedDigest = contentDigest(V1);
    expect(target('<i>', V2)).toMatchObject({ line, column });
    const saves: ((f: Awaited<ReturnType<typeof startTestProject>>, client: WebSocket) => Promise<unknown>)[] = [
      (_f, client) => request(client, { type: 'edit', transactionId: randomUUID(), file, line, column, expectedDigest, change: style({ color: 'red' }) }),
      (_f, client) => request(client, { type: 'clipboard-paste', transactionId: randomUUID(), kind: 'text', content: 'color', file, line, column, expectedDigest }),
      f => callTool(f, 'update_styles', { source, expectedDigest, styles: { color: 'red' } }),
    ];
    for (const save of saves) {
      const f = await startTestProject(V1), client = await f.connect();
      await request(client, { type: 'get-tree', file: 'App.tsx' }, 'tree');
      f.write('App.tsx', V2);
      (f.server as unknown as { ownerProof: Map<string, object> }).ownerProof.set(source, { digest: contentDigest(V2), hash: computeNodeHash('<i>New</i>') });
      await save(f, client);
      expect(f.read()).toMatch(/<i>New<\/i>\s*<p[^]*color[^]*<\/p>/);
    }
  });

  test('a lookup from a page that shows another version stops edits at that place, but only until another program saves the file or a lookup finds out', async () => {
    const f = await startTestProject(PAGE), client = await f.connect(), { file, line, column } = target('<p>');
    const NOW = PAGE.replace('<p>', '<i>New</i>\n    <p>');
    expect(target('<i>', NOW)).toMatchObject({ line, column });
    const lookUp = async (sourcesContent: string, meanwhile = () => {}, tagName = 'p') => {
      const map = { version: 3, sources: ['App.tsx'], sourcesContent: [sourcesContent], names: [], mappings: encode([[[0, 0, line - 1, column - 1]]]) };
      vi.spyOn(f.server as unknown as { loadOwnerModule(): Promise<string> }, 'loadOwnerModule').mockImplementation(async () => {
        meanwhile();
        return `x\n//# sourceMappingURL=data:application/json;base64,${Buffer.from(JSON.stringify(map)).toString('base64')}\n`;
      });
      return (await request(client, { type: 'resolve-source', requestId: 1, source: 'runtime', tagName, frames: ['at App (http://127.0.0.1:5173/App.tsx:1:1)'] }, 'source-resolved')).success;
    };
    const edit = async (place: object = { file, line, column }) => {
      const { digest } = await request(client, { type: 'get-tree', file }, 'tree');
      return (await request(client, { type: 'edit', transactionId: randomUUID(), ...place, expectedDigest: digest, change: style({ color: 'red' }) })).error;
    };
    // Nothing in Glide has read the file before this.
    const unknown = 'UNMAPPED_SOURCE: the source map does not match the file';
    expect(await lookUp(PAGE.replace(/\n/g, '\r\n'), () => f.write('App.tsx', NOW))).toBe(false);
    expect(await edit()).toBe(unknown);
    // A save by Glide does not find out either.
    const save = async (change: SourceChange) => {
      const { digest } = await request(client, { type: 'get-tree', file }, 'tree');
      expect((await request(client, { type: 'edit', transactionId: randomUUID(), ...target('<h1', NOW), expectedDigest: digest, change })).success).toBe(true);
    };
    const undo = () => request(client, { type: 'undo', transactionId: randomUUID() });
    await save({ type: 'delete' });
    expect(target('<i>', f.read()).line).toBe(line - 1);
    expect(await edit(target('<i>', f.read()))).toBe(unknown);
    await undo();
    expect([f.read(), await edit()]).toEqual([NOW, unknown]);
    await save(text('Other'));
    expect([await edit(), await lookUp(f.read(), undefined, 'i')]).toEqual([unknown, true]);
    await undo();
    expect([f.read(), await edit()]).toEqual([NOW, undefined]);
    f.write('App.tsx', NOW);
    expect([await lookUp('not the file'), await edit()]).toEqual([false, unknown]);
    // After a save by another program nobody knows which element that was about.
    const LATER = `// Page\n${NOW}`;
    f.write('App.tsx', LATER);
    expect(await edit(target('<i>', LATER))).toBeUndefined();
    expect(f.read()).toMatch(/<i style[^>]*>New<\/i>/);
    f.write('App.tsx', NOW);
    expect(await edit()).toBeUndefined();
    // A lookup from a page that shows the file as it is now finds out, and an older page does not take that back.
    f.write('App.tsx', PAGE);
    expect([await lookUp('not the file'), await edit()]).toEqual([false, unknown]);
    expect([await lookUp(PAGE), await lookUp('not the file'), await edit()]).toEqual([true, false, undefined]);
    // What it found out was about that version.
    f.write('App.tsx', NOW);
    expect([await lookUp(PAGE), await edit()]).toEqual([false, unknown]);
    f.write('App.tsx', PAGE);
    expect(await lookUp(PAGE, undefined, 'b')).toBe(true);
    expect([await lookUp('not the file'), await edit()]).toEqual([false, 'UNMAPPED_SOURCE: the source tag is p']);
  });

  test('a tree says whether it was asked for in the background', async () => {
    const f = await startTestProject(PAGE), client = await f.connect();
    expect((await request(client, { type: 'get-tree', file: 'App.tsx', background: true }, 'tree')).background).toBe(true);
    expect((await request(client, { type: 'get-tree', file: 'App.tsx' }, 'tree')).background).toBeUndefined();
  });

  test('what is read-only in a file that left the log stays so after a save by Glide, and ends when another program saved it', async () => {
    const f = await startTestProject(PAGE), client = await f.connect(), file = path.join(f.root, 'App.tsx');
    const { ownerReadonly, watcher, mutations: { revisions } } = f.server as unknown as {
      ownerReadonly: Map<string, string>; watcher: { emit(event: string, file: string): void }; mutations: MutationService;
    };
    const tree = async () => (await request(client, { type: 'get-tree', file: 'App.tsx' }, 'tree')).digest as string;
    letAnyLeave(revisions);
    const leave = () => {
      for (let index = 0; index < 200; index++) revisions.observe(path.join(f.root, `other-${index}.tsx`), 'a');
      expect(revisions.knows(file)).toBe(false);
    };
    const reasons = ['UNMAPPED_SOURCE: the source map does not match the file', 'UNMAPPED_SOURCE: a component call site stays read-only'];
    const held = () => [...ownerReadonly.values()];
    for (const heard of [() => watcher.emit('change', file), tree]) {
      f.write('App.tsx', PAGE);
      const { line, column } = target('<p>'), expectedDigest = await tree();
      ownerReadonly.set(`App.tsx:${line}:${column}`, reasons[0]);
      ownerReadonly.set(`App.tsx:${line + 1}:${column}`, reasons[1]);
      expect((await request(client, { type: 'edit', transactionId: randomUUID(), ...target('<h1'), expectedDigest, change: text('Other') })).success).toBe(true);
      leave();
      await heard();
      expect(held()).toEqual(reasons);
      leave();
      f.write('App.tsx', `// Added\n${f.read()}`);
      await heard();
      expect(held()).toEqual([]);
    }
  });

  test('an element that Undo or Redo brings back is refused again when no lookup found out what it is', async () => {
    const f = await startTestProject(PAGE), client = await f.connect(), { ownerReadonly } = f.server as unknown as { ownerReadonly: Map<string, string> };
    const unknown = 'UNMAPPED_SOURCE: the source map does not match the file', { file, line, column } = target('<p>');
    const step = (type: string) => request(client, { type, transactionId: randomUUID() });
    const edit = async (at: number, change: SourceChange) => {
      const { digest } = await request(client, { type: 'get-tree', file }, 'tree');
      return (await request(client, { type: 'edit', transactionId: randomUUID(), file, line, column: at, expectedDigest: digest, change })).error;
    };
    const copy = column + '<p>Body</p>'.length;
    expect(await edit(column, { type: 'duplicate' })).toBeUndefined();
    expect(f.read()).toContain('    <p>Body</p><p>Body</p>\n');
    ownerReadonly.set(`App.tsx:${line}:${copy}`, unknown);
    await step('undo');
    expect([f.read(), ownerReadonly.size]).toEqual([PAGE, 0]);
    await step('redo');
    expect(await edit(copy, text('New'))).toBe(unknown);
    expect(await edit(column, text('New'))).toBeUndefined();
  });

  test('a jump through History leaves what is read-only in every version it passes, until a lookup finds out what it is', async () => {
    const f = await startTestProject(PAGE), client = await f.connect(), { ownerReadonly } = f.server as unknown as { ownerReadonly: Map<string, string> };
    const unknown = 'UNMAPPED_SOURCE: the source map does not match the file', { file, line, column } = target('<p>'), copy = column + '<p>Body</p>'.length;
    const go = async (message: object) => expect((await request(client, { transactionId: randomUUID(), ...message })).success).toBe(true);
    const tree = async () => (await request(client, { type: 'get-tree', file }, 'tree')).digest as string;
    const edit = async (at: object, change: SourceChange) =>
      (await request(client, { type: 'edit', transactionId: randomUUID(), file, ...at, expectedDigest: await tree(), change })).error;
    const jump = (index: number) => go({ type: 'JUMP_TO_HISTORY', index }), refused = () => edit({ line, column: copy }, { type: 'delete' });
    expect(await edit({ line, column }, { type: 'duplicate' })).toBeUndefined();
    const between = await tree();
    expect(await edit(target('<h1'), text('Other'))).toBeUndefined();
    ownerReadonly.set(`App.tsx:${line}:${copy}`, unknown);
    await jump(-1);
    expect([f.read(), ownerReadonly.size]).toEqual([PAGE, 0]);
    // The lookup was about the version after this one.
    await go({ type: 'redo' });
    expect([await refused(), await tree()]).toEqual([unknown, between]);
    await go({ type: 'redo' });
    expect(await refused()).toBe(unknown);
    await jump(-1);
    await jump(1);
    expect(await refused()).toBe(unknown);
    await jump(-1);
    await go({ type: 'redo' });
    ownerReadonly.delete(`App.tsx:${line}:${copy}`);
    await go({ type: 'undo' });
    await jump(1);
    expect(await refused()).toBeUndefined();
  });

  test('Undo of typing gives the file the version from before the first letter', async () => {
    const f = await startTestProject(PAGE), client = await f.connect(), file = path.join(f.root, 'App.tsx');
    const { mutations: { revisions } } = f.server as unknown as { mutations: MutationService };
    const tree = async () => (await request(client, { type: 'get-tree', file: 'App.tsx' }, 'tree')).digest as string, first = await tree();
    for (const letters of ['N', 'Ne', 'New']) {
      expect((await request(client, { type: 'edit', transactionId: randomUUID(), ...target('<p>'), expectedDigest: await tree(), change: text(letters) })).success).toBe(true);
    }
    const readOthers = () => { for (let index = 0; index < 200; index++) revisions.observe(path.join(f.root, `other-${index}.tsx`), 'a'); };
    readOthers();
    expect(revisions.knows(file)).toBe(true);
    // The log of the file is gone, so only the step in History still names that version.
    letAnyLeave(revisions);
    readOthers();
    expect(revisions.knows(file)).toBe(false);
    expect((await request(client, { type: 'undo', transactionId: randomUUID() })).success).toBe(true);
    expect([f.read(), await tree()]).toEqual([PAGE, first]);
  });

  test('what is read-only stays so when the log has no more room for the names of files', async () => {
    const f = await startTestProject(PAGE), client = await f.connect(), file = path.join(f.root, 'App.tsx');
    const { ownerReadonly, mutations: { revisions } } = f.server as unknown as { ownerReadonly: Map<string, string>; mutations: MutationService };
    const { left } = revisions as unknown as { left: Map<string, string> };
    const { line, column } = target('<p>'), copy = column + '<p>Body</p>'.length, unknown = 'UNMAPPED_SOURCE: the source map does not match the file';
    let others = 0;
    letAnyLeave(revisions);
    const read = (count: number) => { while (count--) revisions.observe(path.join(f.root, `other-${others++}.tsx`), 'a'); };
    const leave = () => {
      read(200);
      expect(revisions.knows(file)).toBe(false);
      // Its name is the oldest one in a full list, and one more file leaves.
      const [oldest] = [...left].filter(([key]) => /app\.tsx$/i.test(key));
      left.clear();
      left.set(...oldest);
      while (left.size < 10_000) left.set(`full-${left.size}`, '');
      read(1);
      expect(left.size).toBe(10_000);
    };
    const edit = async (at: number, change: SourceChange) => {
      const { digest } = await request(client, { type: 'get-tree', file: 'App.tsx' }, 'tree');
      return (await request(client, { type: 'edit', transactionId: randomUUID(), file: 'App.tsx', line, column: at, expectedDigest: digest, change })).error;
    };
    expect(await edit(column, { type: 'duplicate' })).toBeUndefined();
    ownerReadonly.set(`App.tsx:${line}:${copy}`, unknown);
    leave();
    expect(await edit(copy, text('New'))).toBe(unknown);
    // Undo takes the element away, and Redo can still bring it back.
    await request(client, { type: 'undo', transactionId: randomUUID() });
    leave();
    await request(client, { type: 'redo', transactionId: randomUUID() });
    expect(await edit(copy, text('New'))).toBe(unknown);
  });

  test.each([
    ['Undo', [{ type: 'undo' }, { type: 'undo' }]], ['a jump', [{ type: 'JUMP_TO_HISTORY', index: -1 }]],
  ])('what is read-only comes back with Redo after %s also when another program had put the same text back', async (_, back) => {
    const f = await startTestProject(PAGE), client = await f.connect(), { ownerReadonly } = f.server as unknown as { ownerReadonly: Map<string, string> };
    const unknown = 'UNMAPPED_SOURCE: the source map does not match the file', { file, line, column } = target('<p>'), copy = column + '<p>Body</p>'.length;
    const tree = async () => (await request(client, { type: 'get-tree', file }, 'tree')).digest as string;
    const go = async (message: object) => expect((await request(client, { transactionId: randomUUID(), ...message })).success).toBe(true);
    const edit = async (at: object, change: SourceChange) =>
      (await request(client, { type: 'edit', transactionId: randomUUID(), file, ...at, expectedDigest: await tree(), change })).error;
    expect(await edit({ line, column }, { type: 'duplicate' })).toBeUndefined();
    const between = await tree();
    expect(await edit(target('<h1'), text('Other'))).toBeUndefined();
    const saved = f.read(), first = await tree();
    f.write('App.tsx', PAGE);
    await tree();
    f.write('App.tsx', saved);
    const again = await tree();
    expect(again).not.toBe(first);
    ownerReadonly.set(`App.tsx:${line}:${copy}`, unknown);
    for (const step of back) await go(step);
    expect([f.read(), ownerReadonly.size]).toEqual([PAGE, 0]);
    for (let index = 0; index < 2; index++) {
      await go({ type: 'redo' });
      expect(await edit({ line, column: copy }, { type: 'delete' })).toBe(unknown);
      // The version in between does not have the elements it had before the other program's saves either.
      expect(await tree()).not.toBe(between);
    }
    expect(await tree()).toBe(again);
  });

  test('an element that Undo took out of a file with a later change by another program is refused again after Redo', async () => {
    const f = await startTestProject(PAGE), client = await f.connect(), { ownerReadonly } = f.server as unknown as { ownerReadonly: Map<string, string> };
    const unknown = 'UNMAPPED_SOURCE: the source map does not match the file', { file, line, column } = target('<p>'), copy = column + '<p>Body</p>'.length;
    const edit = async (at: object, change: SourceChange) => {
      const { digest } = await request(client, { type: 'get-tree', file }, 'tree');
      return (await request(client, { type: 'edit', transactionId: randomUUID(), file, ...at, expectedDigest: digest, change })).error;
    };
    expect(await edit({ line, column }, { type: 'duplicate' })).toBeUndefined();
    f.write('App.tsx', `// Added\n${f.read()}`);
    await request(client, { type: 'get-tree', file }, 'tree');
    ownerReadonly.set(`App.tsx:${line + 1}:${copy}`, unknown);
    expect((await request(client, { type: 'undo', transactionId: randomUUID() })).success).toBe(true);
    expect([f.read(), ownerReadonly.size]).toEqual([`// Added\n${PAGE}`, 0]);
    expect((await request(client, { type: 'redo', transactionId: randomUUID() })).success).toBe(true);
    expect(await edit({ line: line + 1, column: copy }, { type: 'delete' })).toBe(unknown);
  });

  test.each([
    ['a line above it', [`// Added\n${PAGE}`]],
    ['the same text again', [`${PAGE}// Added\n`, PAGE]],
  ])('an element that Redo brings back is refused again when another program saved %s after the Undo', async (_name, saves) => {
    const f = await startTestProject(PAGE), client = await f.connect(), { ownerReadonly } = f.server as unknown as { ownerReadonly: Map<string, string> };
    const unknown = 'UNMAPPED_SOURCE: the source map does not match the file', { file, line, column } = target('<p>'), copy = column + '<p>Body</p>'.length;
    const tree = async () => (await request(client, { type: 'get-tree', file }, 'tree')).digest as string;
    const edit = async (at: object, change: SourceChange) =>
      (await request(client, { type: 'edit', transactionId: randomUUID(), file, ...at, expectedDigest: await tree(), change })).error;
    expect(await edit({ line, column }, { type: 'duplicate' })).toBeUndefined();
    ownerReadonly.set(`App.tsx:${line}:${copy}`, unknown);
    expect((await request(client, { type: 'undo', transactionId: randomUUID() })).success).toBe(true);
    for (const text of saves) {
      f.write('App.tsx', text);
      await tree();
    }
    expect((await request(client, { type: 'redo', transactionId: randomUUID() })).success).toBe(true);
    const now = line + (saves.length === 1 ? 1 : 0);
    expect(await edit({ line: now, column: copy }, text('New'))).toBe(unknown);
    // The one that was there all the time is not the one that it was found out for.
    expect(await edit({ line: now, column }, text('New'))).toBeUndefined();
  });

  test('an element that Undo brings back into a file with a later change is refused again, and one that was there keeps what is known now', async () => {
    const f = await startTestProject(PAGE), client = await f.connect(), { ownerReadonly } = f.server as unknown as { ownerReadonly: Map<string, string> };
    const unknown = 'UNMAPPED_SOURCE: the source map does not match the file', file = 'App.tsx', item = target('<li>One'), title = target('<h1');
    const tree = async () => (await request(client, { type: 'get-tree', file }, 'tree')).digest as string;
    const edit = async (at: object, change: SourceChange) =>
      (await request(client, { type: 'edit', transactionId: randomUUID(), file, ...at, expectedDigest: await tree(), change })).error;
    for (const { line, column } of [item, title]) ownerReadonly.set(`App.tsx:${line}:${column}`, unknown);
    expect(await edit(target('<ul>'), { type: 'delete' })).toBeUndefined();
    // A lookup finds out that the title can be edited.
    ownerReadonly.delete(`App.tsx:${title.line}:${title.column}`);
    f.write('App.tsx', `// Added\n${f.read()}`);
    await tree();
    expect((await request(client, { type: 'undo', transactionId: randomUUID() })).success).toBe(true);
    expect(f.read()).toBe(`// Added\n${PAGE}`);
    expect(await edit({ line: item.line + 1, column: item.column }, text('New'))).toBe(unknown);
    expect(await edit({ line: title.line + 1, column: title.column }, text('New'))).toBeUndefined();
  });

  test('a component stays read-only when it is looked up before Glide has seen the save of another program', async () => {
    const LONG = 'const App = () => (\n  <main><Card /><p>Body</p></main>\n);\n', MOVED = `// Added\n${LONG}`;
    const f = await startTestProject(LONG), client = await f.connect();
    const glide = f.server as unknown as { ownerReadonly: Map<string, string>; assessOwner(resolved: object, tagName: string): string };
    await request(client, { type: 'get-tree', file: 'App.tsx' }, 'tree');
    f.write('App.tsx', MOVED);
    const { file, line, column } = target('<Card', MOVED);
    const reason = glide.assessOwner({ file, line, column, sourcesContent: MOVED }, 'div');
    glide.ownerReadonly.set(`App.tsx:${line}:${column}`, reason);
    for (const code of [LONG, MOVED]) {
      expect((await request(client, { type: 'edit', transactionId: randomUUID(), ...target('<Card', code), expectedDigest: contentDigest(code), change: style({ color: 'red' }) })).error).toBe(reason);
    }
    expect(f.read()).toBe(MOVED);
  });

  test('a graphic pasted next to an element leaves no file behind when that element is gone', async () => {
    const f = await startTestProject(PAGE), client = await f.connect();
    const content = `<svg xmlns="http://www.w3.org/2000/svg"><path d="${'M0 0 '.repeat(1000)}" /></svg>`;
    const paste = (sibling: string) => {
      const { line, column } = target(sibling);
      return request(client, { type: 'clipboard-paste', transactionId: randomUUID(), kind: 'svg', content, ...target('<main>'),
        expectedDigest: contentDigest(PAGE), siblingId: `App.tsx:${line}:${column}`, position: 'after' });
    };
    await request(client, { type: 'get-tree', file: 'App.tsx' }, 'tree');
    expect((await request(client, { type: 'edit', transactionId: randomUUID(), ...target('<p>'), expectedDigest: contentDigest(PAGE), change: { type: 'delete' } })).success).toBe(true);
    expect((await paste('<p>')).error).toMatch(/^STALE_NODE/);
    expect(fs.existsSync(path.join(f.root, 'public'))).toBe(false);
    expect((await paste('<ul>')).error).toBeUndefined();
    expect(f.read()).toMatch(/<\/ul>\s*<img src="\/assets\//);

    // Refused when the edit is made, and asked for twice.
    const files = () => fs.readdirSync(path.join(f.root, 'public', 'assets')).length, code = f.read();
    const into = (tag: string, transactionId = randomUUID()) =>
      request(client, { type: 'clipboard-paste', transactionId, kind: 'svg', content, ...target(tag, code), expectedDigest: contentDigest(code) });
    expect((await into('<img')).success).toBe(false);
    const again = randomUUID();
    expect((await into('<main>', again)).success).toBe(true);
    const saved = f.read();
    expect((await into('<main>', again)).success).toBe(true);
    expect(f.read()).toBe(saved);
    expect(files()).toBe(1);
  });

  test('a pasted graphic stays for Redo when its paste is undone at once', async () => {
    const f = await startTestProject(PAGE), client = await f.connect(), tab = await f.connect();
    const content = `<svg xmlns="http://www.w3.org/2000/svg"><path d="${'M0 0 '.repeat(1000)}" /></svg>`;
    const paste = () => request(client, { type: 'clipboard-paste', transactionId: randomUUID(), kind: 'svg', content, ...target('<main>'), expectedDigest: contentDigest(PAGE) });
    const files = () => fs.readdirSync(path.join(f.root, 'public', 'assets')).length;
    let done = () => {};
    const undone = new Promise<void>(resolve => { done = resolve; });
    f.server.onEdit(() => undone);
    expect((await paste()).success).toBe(true);
    expect((await request(tab, { type: 'undo' })).success).toBe(true);
    done();
    await sync(client);
    expect(f.read()).toBe(PAGE);
    expect(files()).toBe(1);
  });

  test('a pasted graphic stays while the page shows it, also when the save failed and could not be taken back', async () => {
    const f = await startTestProject(PAGE), client = await f.connect();
    const content = `<svg xmlns="http://www.w3.org/2000/svg"><path d="${'M0 0 '.repeat(1000)}" /></svg>`;
    const { options } = (f.server as unknown as { mutations: { options: { onSaved?: () => void } } }).mutations;
    options.onSaved = () => {
      f.write('App.tsx', f.read() + '// Another program\n');
      throw new Error('Disk full');
    };
    const result = await request(client, { type: 'clipboard-paste', transactionId: randomUUID(), kind: 'svg', content, ...target('<main>'), expectedDigest: contentDigest(PAGE) });
    expect(result).toMatchObject({ success: false, error: expect.stringMatching(/Disk full.*RECOVERY_CONFLICT/) });
    await sync(client);
    const [, graphic] = /src="(.*?)"/.exec(f.read())!;
    expect(fs.existsSync(path.join(f.root, 'public', graphic))).toBe(true);
  });

  test('a refused paste leaves no graphic behind, and a repeated one finds the graphic of the first', async () => {
    const f = await startTestProject(PAGE), client = await f.connect(), assets = path.join(f.root, 'public', 'assets');
    const graphic = (start: string) => `<svg xmlns="http://www.w3.org/2000/svg"><path d="${`${start} `.repeat(1000)}" /></svg>`;
    const { mutations } = f.server as unknown as { mutations: MutationService };
    const paste = (content: string, transactionId: string = randomUUID(), more = {}) => request(client, { type: 'clipboard-paste', transactionId, kind: 'svg', content,
      ...target('<main>'), expectedDigest: contentDigest(PAGE), ...more });
    // The item is not in there, which only shows when the edit is made.
    const { line, column } = target('<li>');
    expect((await paste(graphic('M0 0'), 'refused', { siblingId: `App.tsx:${line}:${column}`, position: 'after' })).success).toBe(false);
    expect(fs.existsSync(assets)).toBe(false);

    expect((await paste(graphic('M0 0'))).success).toBe(true);
    const [name] = fs.readdirSync(assets), saved = fs.readFileSync(path.join(assets, name), 'utf8');
    expect((await paste(graphic('M0 0'))).success).toBe(true);
    expect(fs.readdirSync(assets)).toEqual([name]);

    // Another program changed it, so the next paste gets another name, and the same one when it is sent again.
    fs.writeFileSync(path.join(assets, name), '<svg />');
    const answers = [await paste(graphic('M0 0'), 'again'), await paste(graphic('M0 0'), 'again')];
    expect(answers.map(answer => answer.error)).toEqual([undefined, undefined]);
    expect(answers[1].changedFiles).toEqual(answers[0].changedFiles);
    const second = name.replace('.svg', '-2.svg');
    expect(fs.readdirSync(assets).sort()).toEqual([second, name].sort());
    expect([name, second].map(file => fs.readFileSync(path.join(assets, file), 'utf8'))).toEqual(['<svg />', saved]);
    expect(f.read()).toContain(`src="/assets/${second}"`);

    // The ID belongs to another request, and its graphic is a new one.
    expect((await paste(graphic('M1 1'), 'again')).error).toMatch(/^TRANSACTION_CONFLICT/);
    // Two pastes that were both checked before the first one was saved.
    const twins = [0, 1].map(() => pastedGraphic(f.root, graphic('M2 2')));
    for (const twin of twins) twin.save();
    expect(twins[0].url).toBe(twins[1].url);
    fs.rmSync(path.join(f.root, 'public', twins[0].url));
    // The URL does not depend on which other graphics are there.
    const another = await paste(graphic('M1 1'), 'another');
    const third = path.join(assets, fs.readdirSync(assets).find(file => ![name, second].includes(file))!);
    for (const file of [name, second]) fs.rmSync(path.join(assets, file));
    expect((await paste(graphic('M1 1'), 'another')).changedFiles).toEqual(another.changedFiles);
    // Another program takes the name just before the save.
    fs.rmSync(third);
    const execute = mutations.execute.bind(mutations), code = f.read();
    vi.spyOn(mutations, 'execute').mockImplementationOnce((...args) => { fs.writeFileSync(third, 'theirs'); return execute(...args); });
    expect((await paste(graphic('M1 1'))).error).toMatch(/^CONFLICT/);
    expect([f.read(), fs.readFileSync(third, 'utf8')]).toEqual([code, 'theirs']);
  });

  test('text typed into two elements is two undo steps, also when the second one now has the place that the first one had', async () => {
    const f = await startTestProject(PAGE), client = await f.connect();
    const version = (await request(client, { type: 'get-tree', file: 'App.tsx' }, 'tree')).digest;
    const type = async (tag: string, code: string, expectedDigest: string | undefined, value: string) =>
      (await request(client, { type: 'edit', transactionId: randomUUID(), ...target(tag, code), expectedDigest, change: text(value) })).error ?? '';
    const shifted = PAGE.replace('    <p>', '    <b>New</b>\n    <p>');
    f.write('App.tsx', shifted);
    expect(at(shifted, '<b>')).toEqual(at(PAGE, '<p>'));
    expect(await type('<p>', PAGE, version, 'First')).toBe('');
    expect(await type('<b>', f.read(), contentDigest(f.read()), 'Second')).toBe('');
    await request(client, { type: 'undo' });
    expect(f.read()).toBe(shifted.replace('Body', 'First'));
  });

  test('observers and the log hear of the element that was edited, not of the place it had before', async () => {
    const f = await startTestProject(PAGE), client = await f.connect(), log = vi.spyOn(console, 'log').mockImplementation(() => {});
    const seen: unknown[] = [], version = (await request(client, { type: 'get-tree', file: 'App.tsx' }, 'tree')).digest;
    f.server.onEdit((_file, line, column, change, hash) => { seen.push({ line, column, hash, sibling: (change as SourceChange).siblingId }); });
    f.write('App.tsx', addLines(PAGE));
    const ref = (tag: string) => { const { line, column } = at(PAGE, tag); return `App.tsx:${line}:${column}`; };
    const move: SourceChange = { type: 'reorder', source: ref('<li>Two'), parentId: ref('<ul>'), siblingId: ref('<li>One'), position: 'before' };
    const result = await request(client, { type: 'edit', transactionId: randomUUID(), ...target('<li>Two'), expectedDigest: version, change: move });
    expect(result.error ?? '').toBe('');
    await sync(client);
    const now = at(addLines(PAGE), '<li>Two'), sibling = at(addLines(PAGE), '<li>One');
    expect(seen).toEqual([{ ...now, hash: computeNodeHash('<li>Two</li>'), sibling: expect.stringContaining(`:${sibling.line}:${sibling.column}`) }]);
    expect(log.mock.calls.flat().join('\n')).toContain(`App.tsx:${now.line}`);
    log.mockRestore();
  });

  test('a save is announced when its ID was already used by one that the server has forgotten', async () => {
    const f = await startTestProject(PAGE), a = await f.connect(), b = await f.connect();
    const heard = listen(b), transactionId = randomUUID();
    const edit = async (value: string) => (await request(a, { type: 'edit', transactionId, ...target('<p>', f.read().replace(/<p .*?>/, '<p>')),
      expectedDigest: contentDigest(f.read()), change: style({ color: value }) })).success;
    expect(await edit('red')).toBe(true);
    // Saves by agents push it out.
    (f.server as unknown as { mutations: { completed: Map<string, unknown> } }).mutations.completed.clear();
    expect(await edit('blue')).toBe(true);
    await sync(b);
    expect(heard.map(message => message.type)).toEqual(['source-saved', 'source-saved', 'synced']);
  });

  test('an undo that is sent again gets its answer again, and the other editors hear of it once', async () => {
    const f = await startTestProject(PAGE), a = await f.connect(), b = await f.connect();
    const undo = { type: 'undo', transactionId: randomUUID() };
    const edit = async () => (await request(a, { type: 'edit', transactionId: randomUUID(), ...target('<p>'), expectedDigest: contentDigest(f.read()), change: style({ color: 'red' }) })).success;
    const heard = listen(b);
    expect([await edit(), (await request(a, undo)).success, await edit(), (await request(a, undo)).success]).toEqual([true, true, true, true]);
    await sync(b);
    expect(heard.map(message => message.action ?? message.type)).toEqual(['source-saved', 'undo', 'source-saved', 'synced']);
  });

  test('an agent that sends an insertion again adds nothing, unless it read the file again or the first one was undone', async () => {
    const f = await startTestProject(PAGE), client = await f.connect(), expectedDigest = contentDigest(PAGE);
    const source = (tag: string, code = PAGE) => { const { line, column } = at(code, tag); return `App.tsx:${line}:${column}`; };
    const insert = (markup: string, version = expectedDigest) => callTool(f, 'insert_markup', { source: source('<ul>'), markup, expectedDigest: version });
    const duplicate = () => callTool(f, 'duplicate_element', { source: source('<p>'), expectedDigest });
    for (const add of [() => insert('<li>New</li>'), duplicate]) {
      expect((await add()).isError).toBeFalsy();
      const saved = f.read();
      expect((await add()).text).toMatch(/STALE_DIGEST: .*already/);
      expect(f.read()).toBe(saved);
    }
    expect((await insert('<li>Other</li>')).isError).toBeFalsy();
    const { digest } = JSON.parse((await callTool(f, 'get_tree', { file: 'App.tsx' })).text);
    const now = source('<ul>', f.read());
    expect((await callTool(f, 'insert_markup', { source: now, markup: '<li>New</li>', expectedDigest: digest })).isError).toBeFalsy();
    expect(f.read().match(/<li>New/g)).toHaveLength(2);
    // Undo only takes back the user's own changes, so these are named.
    const { stack } = await request(client, { type: 'GET_HISTORY' }, 'HISTORY_UPDATE');
    for (const { id, timestamp } of stack.reverse()) expect((await request(client, { type: 'undo', transactionId: randomUUID(), entry: { id, timestamp } })).success).toBe(true);
    expect(f.read()).toBe(PAGE);
    expect((await insert('<li>New</li>')).isError).toBeFalsy();
    const { id } = (await request(client, { type: 'GET_HISTORY' }, 'HISTORY_UPDATE')).stack.at(-1);
    const again = async (type: 'undo' | 'redo') => {
      const { timestamp } = (await request(client, { type: 'GET_HISTORY' }, 'HISTORY_UPDATE')).stack.find((entry: Heard) => entry.id === id);
      expect((await request(client, { type, transactionId: randomUUID(), entry: { id, timestamp } })).success).toBe(true);
    };
    await again('undo');
    // Something else is saved before the insertion comes back.
    f.write('App.tsx', f.read().replace('Foot', 'Feet'));
    await again('redo');
    expect((await insert('<li>New</li>')).text).toMatch(/STALE_DIGEST: .*already/);
    expect(f.read().match(/<li>New/g)).toHaveLength(1);
  });

  test('an insertion that was undone can be made again after another Undo, and one that was redone is never made twice', async () => {
    const f = await startTestProject(PAGE), client = await f.connect(), expectedDigest = contentDigest(PAGE);
    const insert = (version = expectedDigest) => callTool(f, 'insert_markup', { source: `App.tsx:${target('<ul>').line}:${target('<ul>').column}`, markup: '<li>New</li>', expectedDigest: version });
    const send = async (type: string, more = {}) => expect((await request(client, { type, transactionId: randomUUID(), ...more })).error ?? '').toBe('');
    // Undo only takes back the user's own changes, so the newest change is named.
    const last = async (type: 'undo' | 'redo') => {
      const { stack } = await request(client, { type: 'GET_HISTORY' }, 'HISTORY_UPDATE');
      const { id, timestamp } = stack.filter((entry: Heard) => type === 'redo' || !entry.undone).at(-1);
      await send(type, { entry: { id, timestamp } });
    };
    const color = () => send('edit', { ...target('<p>'), expectedDigest: contentDigest(f.read()), change: style({ color: 'red' }) });
    expect((await insert()).isError).toBeFalsy();
    await last('undo');
    await color();
    expect((await insert()).isError).toBeFalsy();
    await last('undo');
    await last('undo');
    expect(f.read()).toBe(PAGE);
    await color();
    await last('undo');
    expect((await insert()).isError).toBeFalsy();
    const inserted = contentDigest(f.read());
    await color();
    await send('JUMP_TO_HISTORY', { index: -1 });
    await send('JUMP_TO_HISTORY', { index: 1 });
    expect((await insert()).text).toMatch(/STALE_DIGEST: .*already/);
    await send('JUMP_TO_HISTORY', { index: -1 });
    // The agent asks for another one after the first, which was undone while it read the file.
    expect((await insert(inserted)).isError).toBeFalsy();
    await last('undo');
    await send('JUMP_TO_HISTORY', { index: -1 });
    expect((await insert()).isError).toBeFalsy();
    await last('undo');
    await last('redo');
    const { revisions } = (f.server as unknown as { mutations: MutationService }).mutations, saved = f.read();
    for (let count = 1; count <= 102; count++) {
      const code = `${saved}// ${count}\n`;
      if (count > 97) f.write('App.tsx', code);
      revisions.observe(path.join(f.root, 'App.tsx'), code);
      if (count > 97) expect((await insert()).text).toMatch(/STALE_DIGEST: /);
    }
    expect(f.read().match(/<li>New/g)).toHaveLength(1);
  });

  test('a request that is sent again when its answer is forgotten is refused, so nothing is saved twice', async () => {
    const f = await startTestProject(PAGE), client = await f.connect(), { mutations } = f.server as unknown as { mutations: MutationService };
    f.write('Other.tsx', PAGE);
    const send = (transactionId: string, name: string, tag: string, change: MutationOperation['change'], expectedDigest = contentDigest(f.read(name))) =>
      mutations.execute(transactionId, [{ operationId: 'one', filePath: name, expectedDigest, ...at(PAGE, tag), change }]);
    const insert = () => send('insert', 'App.tsx', '<main>', { type: 'insert-markup', markup: '<i>New</i>', placement: 'inside' }, contentDigest(PAGE));
    const undo = () => request(client, { type: 'undo', transactionId: 'undo' });
    await send('first', 'Other.tsx', '<p>', { type: 'text', value: 'First' });
    expect((await undo()).success).toBe(true);
    expect([(await insert()).success, (await insert()).success]).toEqual([true, true]);
    const saved = f.read();
    for (let index = 0; index < 200; index++) expect((await send(`${index}`, 'Other.tsx', '<p>', { type: 'text', value: `${index}` })).success).toBe(true);
    const other = f.read('Other.tsx');
    expect((await insert()).error).toMatch(/^ALREADY_SAVED: This was saved before/);
    expect((await undo()).error).toMatch(/^ALREADY_SAVED: This was saved before/);
    expect([f.read(), f.read('Other.tsx')]).toEqual([saved, other]);
    // The list ends at 100,000 IDs, and the oldest one leaves it first.
    const { forgotten } = mutations as unknown as { forgotten: Set<string> };
    for (let index = 0; forgotten.size < 100_000; index++) forgotten.add(`old-${index}`);
    expect(forgotten.has('first')).toBe(true);
    await send('newest', 'Other.tsx', '<p>', { type: 'text', value: 'Newest' });
    expect([forgotten.size, forgotten.has('first'), (await insert()).error?.split(':')[0]]).toEqual([100_000, false, 'ALREADY_SAVED']);
  // 200 saves take a while on a busy computer.
  }, 20_000);

  test('a tab stays the same one when it reconnects, so typing on its way is not refused as from another tab', async () => {
    const f = await startTestProject(PAGE), expectedDigest = contentDigest(PAGE);
    const type = async (client: WebSocket, value: string) =>
      (await request(client, { type: 'edit', transactionId: randomUUID(), ...target('<p>'), expectedDigest, change: text(value) })).error ?? '';
    const first = await f.connect();
    await request(first, { type: 'get-tree', file: 'App.tsx' }, 'tree');
    expect(await type(first, 'M')).toBe('');
    // The old connection can still be open or closing when the page is back.
    const second = await f.connect(first.ticket);
    expect(await type(second, 'Mi')).toBe('');
    second.close();
    second.pause();
    const third = await f.connect(second.ticket);
    expect(await type(third, 'Min')).toBe('');
    second.terminate();
    third.close();
    // A ticket ends when the page has the next one.
    for (const ticket of [first.ticket, second.ticket, undefined]) expect(await type(await f.connect(ticket), 'Yours')).toMatch(/^CONFLICT: Another tab /);
    expect(f.read()).toContain('<p>Min</p>');
  });

  test('a tab whose reconnect broke off before the answer came is still the same one on the next try', async () => {
    const f = await startTestProject(PAGE), expectedDigest = contentDigest(PAGE);
    const type = async (client: WebSocket, value: string) =>
      (await request(client, { type: 'edit', transactionId: randomUUID(), ...target('<p>'), expectedDigest, change: text(value) })).error ?? '';
    const first = await f.connect();
    await request(first, { type: 'get-tree', file: 'App.tsx' }, 'tree');
    expect(await type(first, 'M')).toBe('');
    // The server answered, but nothing says that the answer arrived. The page still has its old ticket.
    (await f.connect(first.ticket, { autoPong: false })).terminate();
    expect(await type(await f.connect(first.ticket), 'Mi')).toBe('');
  });

  test('a ticket that two connections show leaves the tab with the newest one only', async () => {
    const f = await startTestProject(PAGE), expectedDigest = contentDigest(PAGE);
    const type = async (client: WebSocket, value: string) =>
      (await request(client, { type: 'edit', transactionId: randomUUID(), ...target('<p>'), expectedDigest, change: text(value) })).error ?? '';
    const first = await f.connect();
    await request(first, { type: 'get-tree', file: 'App.tsx' }, 'tree');
    expect(await type(first, 'M')).toBe('');
    // Neither says that it has its new ticket.
    const older = await f.connect(first.ticket, { autoPong: false });
    const newer = await f.connect(first.ticket, { autoPong: false });
    await vi.waitFor(() => expect(older.readyState).toBe(older.CLOSED));
    expect(await type(newer, 'Mi')).toBe('');
    // The one that was replaced comes back as another tab.
    expect(await type(await f.connect(older.ticket), 'Yours')).toMatch(/^CONFLICT: Another tab /);
    // A page that shows its new ticket has it, so the one before ends then too.
    expect(await type(await f.connect(newer.ticket, { autoPong: false }), 'Min')).toBe('');
    expect(await type(await f.connect(first.ticket), 'Yours')).toMatch(/^CONFLICT: Another tab /);
  });

  test('a connection cannot go on as a closed one by giving the name that one gave', async () => {
    const f = await startTestProject(PAGE), expectedDigest = contentDigest(PAGE);
    const type = async (value: string) => {
      const client = await f.connect('made-up');
      const { error } = await request(client, { type: 'edit', transactionId: randomUUID(), ...target('<p>'), expectedDigest, change: text(value) });
      client.close();
      return error ?? '';
    };
    await request(await f.connect(), { type: 'get-tree', file: 'App.tsx' }, 'tree');
    expect(await type('Mine')).toBe('');
    expect(await type('Yours')).toMatch(/^CONFLICT: Another tab /);
  });

  test('no other tab hears the ticket of a tab, which decides whose text is replaced', async () => {
    const f = await startTestProject(PAGE), other = await f.connect(), one = await f.connect(), heard: string[] = [];
    other.on('message', data => { heard.push(String(data)); });
    await request(other, { type: 'get-tree', file: 'App.tsx' }, 'tree');
    expect((await request(one, { type: 'edit', transactionId: randomUUID(), ...target('<p>'), expectedDigest: contentDigest(PAGE), change: text('Mine') })).success).toBe(true);
    expect((await request(one, { type: 'undo', transactionId: randomUUID() })).success).toBe(true);
    await request(other, { type: 'get-tree', file: 'App.tsx' }, 'tree');
    expect(one.ticket).toMatch(/^[\w-]{36}$/);
    expect([heard.some(message => message.includes('source-saved')), heard.some(message => message.includes(one.ticket))]).toEqual([true, false]);
  });

  test('a file read for the first time right after it was saved is marked, since the page may still show the version before', async () => {
    const f = await startTestProject(PAGE), client = await f.connect();
    const read = (file: string) => request(client, { type: 'get-tree', file }, 'tree');
    f.write('New.tsx', PAGE);
    f.write('Old.tsx', PAGE);
    const before = new Date(Date.now() - 60_000);
    fs.utimesSync(path.join(f.root, 'Old.tsx'), before, before);
    expect([(await read('New.tsx')).justSaved, (await read('New.tsx')).justSaved, (await read('Old.tsx')).justSaved]).toEqual([true, undefined, undefined]);
  });

  test('pasting, a new image and an animation follow their element too', async () => {
    const f = await startTestProject(PAGE), client = await f.connect();
    f.write('index.css', 'body { margin: 0; }\n');
    const { digest } = await request(client, { type: 'get-tree', file: 'App.tsx' }, 'tree');
    f.write('App.tsx', addLines(f.read()));
    const answers = [
      await request(client, { type: 'clipboard-paste', ...target('<p>'), expectedDigest: digest, kind: 'html', content: '<em>Pasted</em>' }),
      await request(client, { type: 'insert-asset', ...target('<footer>'), expectedDigest: digest, webUrl: '/logo.png', alt: 'Logo' }),
      await request(client, { type: 'apply-animation', transactionId: 'fade', ...target('<h1'), expectedDigest: digest, authoringRepresentation: 'inline',
        animation: { trigger: 'enter', preset: 'fade', duration: '300ms', delay: '0ms', easing: 'ease', repeat: '1' } }),
    ];
    expect(answers.map(answer => answer.error ?? '')).toEqual(['', '', '']);
    expect(f.read()).toContain('<p>Body<em>Pasted</em></p>');
    expect(f.read()).toMatch(/<footer>Foot<img[^>]*logo\.png[^>]*><\/footer>/);
    expect(f.read()).toMatch(/<h1[^>]*glide-anim-fade/);
    f.write('App.tsx', f.read().replace('<p>Body', '<p>Another'));
    expect((await request(client, { type: 'clipboard-paste', ...target('<p>'), expectedDigest: digest, kind: 'text', content: 'x' })).error).toMatch(/^CONFLICT: /);
  });

  test('an agent can go on with the lines it read, whatever is saved in between', async () => {
    const f = await startTestProject(PAGE);
    const read = JSON.parse((await callTool(f, 'get_tree', { file: 'App.tsx' })).text);
    f.write('App.tsx', addLines(f.read()));
    let version = read.digest;
    for (const [tag, text] of [['<p>', 'One'], ['<li>Two', 'Second'], ['<footer>', 'Three']] as const) {
      const { line, column } = at(PAGE, tag);
      const answer = await callTool(f, 'set_text', { source: `App.tsx:${line}:${column}`, text, expectedDigest: version });
      expect(answer.isError, answer.text).toBeFalsy();
      version = JSON.parse(answer.text).digest;
    }
    expect(f.read()).toBe(addLines(PAGE).replace('Body', 'One').replace('Two', 'Second').replace('Foot', 'Three'));
  });

  test('an edit on an older version leaves the last read of an agent as it is, for its edits without a version', async () => {
    const f = await startTestProject(PAGE);
    const call = (name: string, args: object) => callTool(f, name, args);
    const source = (tag: string, code: string) => { const { line, column } = at(code, tag); return `App.tsx:${line}:${column}`; };
    const { digest: expectedDigest } = JSON.parse((await call('get_tree', { file: 'App.tsx' })).text);
    f.write('App.tsx', PAGE.replace('    <footer>', '    <aside>New</aside>\n    <footer>'));
    await call('get_tree', { file: 'App.tsx' });
    expect((await call('update_styles', { source: source('<p>', PAGE), styles: { color: 'red' }, expectedDigest })).isError).toBeFalsy();
    const answer = await call('set_text', { source: source('<aside>', f.read()), text: 'Newer' });
    expect(answer.isError, answer.text).toBeFalsy();
    expect(f.read()).toContain('<aside>Newer</aside>');
  });

  test('an edit of an agent without a version is refused when its element moves while the edit waits', async () => {
    const f = await startTestProject(PAGE), { mutations, ownerProof } = f.server as unknown as { mutations: MutationService; ownerProof: Map<string, object> };
    const call = (name: string, args: object) => callTool(f, name, args);
    const source = (tag: string) => { const { line, column } = at(PAGE, tag); return `App.tsx:${line}:${column}`; };
    await call('get_tree', { file: 'App.tsx' });
    const execute = mutations.execute.bind(mutations), moved = `// Moved\n${PAGE}`;
    const text = { source: source('<p>'), text: 'Mine' };
    // The last one has the version that a lookup on a Next.js page found there, which the agent did not name either.
    for (const [args, hash] of [[text], [{ source: source('<main'), sibling: source('<p>'), markup: '<i />' }], [text, computeNodeHash('<p>Body</p>')]] as [object, string?][]) {
      f.write('App.tsx', PAGE);
      if (hash) ownerProof.set(source('<p>'), { digest: contentDigest(PAGE), hash });
      vi.spyOn(mutations, 'execute').mockImplementationOnce((...rest) => { f.write('App.tsx', moved); return execute(...rest); });
      const answer = await call('text' in args ? 'set_text' : 'insert_markup', args);
      expect([answer.isError, answer.text]).toEqual([true, expect.stringMatching(/^STALE_NODE: The file changed after you read it\./)]);
      expect(f.read()).toBe(moved);
    }
  });

  test('an agent hears where the element it edited is now, to look at that one', async () => {
    const f = await startTestProject(PAGE);
    const { digest: expectedDigest } = JSON.parse((await callTool(f, 'get_tree', { file: 'App.tsx' })).text);
    f.write('App.tsx', addLines(f.read()));
    const call = async (name: string, args: object) => { const { isError, text } = await callTool(f, name, args); expect(isError, text).toBeFalsy(); return JSON.parse(text); };
    const source = (tag: string, code: string) => { const { line, column } = at(code, tag); return `App.tsx:${line}:${column}`; };
    const red = () => call('update_styles', { source: source('<p>', PAGE), styles: { color: 'red' }, expectedDigest });
    const { current } = await red();
    expect(current).toEqual({ source: source('<p', f.read()), digest: contentDigest(f.read()) });
    expect((await call('get_source', { source: current.source })).code).toContain('Body');
    // Nothing is left to change the second time, and the element is still at another line than the one the agent named.
    expect((await red()).current).toEqual(current);
    // The place goes with its own version. Nothing moved after that one.
    expect(await call('set_text', { source: current.source, text: 'Red', expectedDigest: current.digest })).not.toHaveProperty('current');
    expect(f.read()).toMatch(/<p [^>]*>Red</);
    expect(await call('delete_element', { source: source('<footer>', PAGE), expectedDigest })).not.toHaveProperty('current');
    const code = f.read();
    const put = await call('move_element', { source: source('<p ', code), parent: source('<ul>', code), expectedDigest: contentDigest(code) });
    expect((await call('get_source', { source: put.current.source })).code).toContain('Red');
  });

  test('every alias in selectionRemaps keeps the marked version when a file returns to earlier text', async () => {
    const f = await startTestProject(PAGE), client = await f.connect();
    await request(client, { type: 'get-tree', file: 'App.tsx' }, 'tree');
    f.write('App.tsx', PAGE.replace('    <p>Body</p>\n', ''));
    await sync(client);
    const replaced = PAGE.replace('<p>Body</p>', '<p>Other</p>');
    f.write('App.tsx', replaced);
    await sync(client);
    // Use a non-canonical path spelling that path.resolve() does not normalize to buffer.file:
    // lowercase drive letter on Windows, or a same-project alias path.
    const full = path.join(f.root, 'App.tsx');
    let alias = process.platform === 'win32'
      ? full.replace(/^[A-Z]:/, drive => drive.toLowerCase()).replace(/\\/g, '/')
      : './App.tsx';
    if (process.platform !== 'win32') {
      const link = path.join(f.root, 'AppLink.tsx');
      fs.symlinkSync(full, link);
      alias = link;
    }
    const { line, column } = at(replaced, '<p>');
    const saved = await request(client, {
      type: 'edit', transactionId: randomUUID(), file: alias, line, column,
      expectedDigest: contentDigest(replaced), change: text('Body'),
    });
    expect(saved.error).toBeUndefined();
    const version = saved.changedFiles[0].newDigest as string;
    expect(version).toMatch(/^[^~]+~[0-9a-f]{8}$/);
    expect(saved.selectionRemaps.some((item: Heard) => item.oldSourceId.startsWith(`${alias}:`))).toBe(true);
    expect(saved.selectionRemaps.every((item: Heard) => item.newDigest === version)).toBe(true);
  });

  test('an older owner proof does not block a fresh edit or a followed edit once the file moves on', async () => {
    const V1 = 'const App = () => (\n  <main>\n    <p>Mine</p>\n  </main>\n);\n';
    const V2 = V1.replace('    <p>', '    <i>New</i>\n    <p>');
    const { line, column, file } = target('<p>', V1), source = `App.tsx:${line}:${column}`;
    const d1 = contentDigest(V1), d2 = contentDigest(V2);

    // Case 1: followed edit on V1 after V1's ownerProof is recorded and file advances to V2.
    {
      const f = await startTestProject(V1), client = await f.connect();
      await request(client, { type: 'get-tree', file: 'App.tsx' }, 'tree');
      (f.server as unknown as { ownerProof: Map<string, object> }).ownerProof.set(source, { digest: d1, hash: computeNodeHash('<p>Mine</p>') });
      f.write('App.tsx', V2);
      const reply = await request(client, { type: 'edit', transactionId: randomUUID(), file, line, column, expectedDigest: d1, change: style({ color: 'red' }) });
      expect(reply.error).toBeUndefined();
      expect(f.read()).toMatch(/<i>New<\/i>\s*<p[^]*color[^]*<\/p>/);
    }

    // Case 2: fresh MCP edit on V2 at the same coordinates is not blocked by V1's stale ownerProof.
    {
      const f = await startTestProject(V1), client = await f.connect();
      await request(client, { type: 'get-tree', file: 'App.tsx' }, 'tree');
      (f.server as unknown as { ownerProof: Map<string, object> }).ownerProof.set(source, { digest: d1, hash: computeNodeHash('<p>Mine</p>') });
      f.write('App.tsx', V2);
      const res = await callTool(f, 'update_styles', { source, expectedDigest: d2, styles: { color: 'blue' } });
      expect(res.isError, res.text).toBeFalsy();
      expect(f.read()).toMatch(/<i[^]*color[^]*>New<\/i>/);
    }
  });

  test('a pasted graphic goes by the file as it is when it is saved', async () => {
    const f = await startTestProject(PAGE);
    const svg = `<svg xmlns="http://www.w3.org/2000/svg"><path d="${'M4 4 '.repeat(1000)}" /></svg>`;
    const first = pastedGraphic(f.root, svg);
    first.save();
    const assetPath = path.join(f.root, 'public', first.url);
    expect(fs.existsSync(assetPath)).toBe(true);

    // The file goes between the check and the save.
    const second = pastedGraphic(f.root, svg);
    fs.rmSync(assetPath);
    second.save();
    expect(fs.existsSync(assetPath)).toBe(true);

    // Another program writes over it between the check and the save.
    const third = pastedGraphic(f.root, svg);
    fs.writeFileSync(assetPath, '<svg>tampered</svg>');
    expect(() => third.save()).toThrow(/^CONFLICT:/);
    fs.rmSync(assetPath);
  });

  test('a failed save leaves its graphic for the next try, whatever another program did with it', async () => {
    const f = await startTestProject(PAGE), client = await f.connect();
    await request(client, { type: 'get-tree', file: 'App.tsx' }, 'tree');
    const { options } = (f.server as unknown as { mutations: { options: { rename?: typeof fs.renameSync } } }).mutations;
    const { rename } = options, assets = path.join(f.root, 'public', 'assets');
    const saved = () => fs.readdirSync(assets).map(name => fs.readFileSync(path.join(assets, name), 'utf8'));
    const paste = async (size: number, beforeItFails?: () => void) => {
      if (beforeItFails) options.rename = () => { beforeItFails(); throw new Error('EIO: the disk failed'); };
      const result = await request(client, {
        type: 'clipboard-paste', transactionId: randomUUID(), kind: 'svg', file: 'App.tsx', ...at(f.read(), '<p>'), expectedDigest: contentDigest(f.read()),
        content: `<svg xmlns="http://www.w3.org/2000/svg"><path d="${'M4 4 '.repeat(size)}" /></svg>`,
      });
      options.rename = rename;
      return result.success;
    };
    expect([await paste(1000, () => {}), saved().length, f.read()]).toEqual([false, 1, PAGE]);
    expect([await paste(1000), saved().length]).toEqual([true, 1]);

    const known = fs.readdirSync(assets), added = () => path.join(assets, fs.readdirSync(assets).find(name => !known.includes(name))!);
    expect([await paste(1002, () => fs.writeFileSync(added(), 'mine')), saved().includes('mine')]).toEqual([false, true]);
    expect([await paste(1002), saved().includes('mine'), saved().length]).toEqual([true, true, 3]);
  });

  test('a graphic that is there already is used without a write, so the folder can be read-only', async () => {
    const f = await startTestProject(PAGE), svg = `<svg xmlns="http://www.w3.org/2000/svg"><path d="${'M4 4 '.repeat(1000)}" /></svg>`;
    pastedGraphic(f.root, svg).save();
    const write = vi.spyOn(nodeFs, 'writeFileSync').mockImplementation(() => { throw new Error('EACCES: permission denied'); });
    syncBuiltinESMExports();
    try { expect(() => pastedGraphic(f.root, svg).save()).not.toThrow(); } finally {
      write.mockRestore();
      syncBuiltinESMExports();
    }
  });

  test('a pasted graphic is there in full or not at all', async () => {
    const f = await startTestProject(PAGE), svg = `<svg xmlns="http://www.w3.org/2000/svg"><path d="${'M4 4 '.repeat(1000)}" /></svg>`;
    const names = () => fs.readdirSync(path.join(f.root, 'public', 'assets'));
    const write = vi.spyOn(nodeFs, 'writeFileSync').mockImplementationOnce((file, data) => {
      nodeFs.appendFileSync(file, (data as Buffer).subarray(0, 100));
      throw new Error('ENOSPC: no space left on device');
    });
    syncBuiltinESMExports();
    try {
      expect(() => pastedGraphic(f.root, svg).save()).toThrow('ENOSPC');
      expect(names()).toEqual([]);
    } finally {
      write.mockRestore();
      syncBuiltinESMExports();
    }
    pastedGraphic(f.root, svg).save();
    expect(names()).toEqual([expect.stringMatching(/^pasted-graphic-[0-9a-f]{16}\.svg$/)]);
  });

  test('a pasted graphic is used again when Glide ended before it removed the second name of the file', async () => {
    const f = await startTestProject(PAGE), svg = '<svg xmlns="http://www.w3.org/2000/svg"><path d="M0 0"/></svg>';
    const first = pastedGraphic(f.root, svg), file = path.join(f.root, 'public', first.url), folder = path.dirname(file);
    first.save();
    fs.linkSync(file, path.join(folder, `.glide-${randomUUID()}.tmp`));
    fs.writeFileSync(path.join(folder, `.glide-${randomUUID()}.tmp`), 'of a paste that is being saved');
    expect(pastedGraphic(f.root, svg).url).toBe(first.url);
    expect([fs.readdirSync(folder).length, fs.readFileSync(file, 'utf8')]).toEqual([2, svg]);
    // Any other second name can be a file that somebody else needs.
    fs.linkSync(file, path.join(folder, 'mine.svg'));
    expect(pastedGraphic(f.root, svg).url).not.toBe(first.url);
    expect(fs.existsSync(path.join(folder, 'mine.svg'))).toBe(true);
  });

  test('a pasted graphic is saved on a disk without hard links too, and not over the file of another program', async () => {
    const f = await startTestProject(PAGE), svg = `<svg xmlns="http://www.w3.org/2000/svg"><path d="${'M4 4 '.repeat(1000)}" /></svg>`;
    const first = pastedGraphic(f.root, svg), file = path.join(f.root, 'public', first.url), files = () => fs.readdirSync(path.dirname(file)).map(name => fs.readFileSync(path.join(path.dirname(file), name), 'utf8'));
    const link = vi.spyOn(nodeFs, 'linkSync').mockImplementation(() => { throw new Error('EPERM: operation not permitted, link'); });
    syncBuiltinESMExports();
    try {
      first.save();
      expect(files()).toEqual([svg]);
      fs.rmSync(file);
      link.mockImplementation(() => { fs.writeFileSync(file, 'mine'); throw new Error('EPERM: operation not permitted, link'); });
      expect(() => first.save()).toThrow(/^CONFLICT:/);
      expect(files()).toEqual(['mine']);
      fs.rmSync(file);
      link.mockImplementation(() => { fs.writeFileSync(file, svg); throw new Error('EPERM: operation not permitted, link'); });
      first.save();
      expect(files()).toEqual([svg]);
    } finally {
      link.mockRestore();
      syncBuiltinESMExports();
    }
  });

  test('a pasted graphic is not written through a link that took the place of its folder', async () => {
    const f = await startTestProject(PAGE), svg = `<svg xmlns="http://www.w3.org/2000/svg"><path d="${'M4 4 '.repeat(1000)}" /></svg>`;
    const assets = path.join(f.root, 'public', 'assets'), outside = fs.mkdtempSync(path.join(os.tmpdir(), 'glide-outside-'));
    fs.mkdirSync(path.dirname(assets), { recursive: true });
    try {
      for (const [other, error] of [[path.join(f.root, 'src', 'other'), 'The folder for pasted graphics'], [outside, 'INVALID_PATH']]) {
        fs.mkdirSync(other, { recursive: true });
        const graphic = pastedGraphic(f.root, svg);
        fs.symlinkSync(other, assets, 'junction');
        expect(() => graphic.save()).toThrow(error);
        expect(fs.readdirSync(other)).toEqual([]);
        fs.unlinkSync(assets);
      }
    } finally {
      fs.rmSync(outside, { recursive: true });
    }
  });

  test('a pasted graphic does not reuse a file that has another name too', async () => {
    const f = await startTestProject(PAGE), svg = `<svg xmlns="http://www.w3.org/2000/svg"><path d="${'M4 4 '.repeat(1000)}" /></svg>`;
    const first = pastedGraphic(f.root, svg);
    first.save();
    expect(pastedGraphic(f.root, svg).url).toBe(first.url);
    fs.linkSync(path.join(f.root, 'public', first.url), path.join(f.root, 'other.svg'));
    expect(pastedGraphic(f.root, svg).url).not.toBe(first.url);
  });
});

test('no order of outside saves makes an edit land on another element', () => {
  // A fixed seed, so a failure repeats.
  let seed = 7;
  const pick = (count: number) => { seed = (seed * 1103515245 + 12345) % 2147483648; return Math.floor(seed / 2147483648 * count); };
  const file = path.resolve('Random.tsx');
  const code = (rows: string[]) => `const App = () => (\n  <main>\n${rows.join('\n')}\n  </main>\n);\n`;
  let followed = 0, refused = 0;
  for (let round = 0; round < 300; round++) {
    const log = new RevisionLog();
    let next = 0;
    // Every third row spans lines, so an element can change without its first line changing.
    const row = () => { const id = next++; return id % 3 ? `    <p id="${id}">Row</p>` : `    <div id="${id}">\n      <b>Bold ${id % 2}</b>\n    </div>`; };
    let rows = Array.from({ length: 8 }, row);
    const start = code(rows), version = log.observe(file, start);
    for (let save = 0; save < 1 + pick(3); save++) {
      for (let change = 0; change < 1 + pick(3); change++) {
        const i = pick(rows.length);
        switch (pick(5)) {
          case 0: rows.splice(i, 0, row()); break;
          case 1: rows.splice(i, 1, ...(rows.length > 2 ? [] : [row()])); break;
          case 2: rows[i] = rows[i].replace(/Row|Bold/, `Edited ${save}`); break;
          case 3: rows.splice(pick(rows.length), 0, ...rows.splice(i, 1)); break;
          default: rows = [...rows.slice(i), ...rows.slice(0, i)];
        }
      }
      log.observe(file, code(rows));
    }
    const now = code(rows).split('\n'), then = start.split('\n');
    then.forEach((line, index) => {
      const id = line.match(/^ {4}<\w+ id="(\d+)">/)?.[1];
      if (!id) return;
      let line2: number;
      try { line2 = log.follow(file, version, 'you', 'style', { line: index + 1, column: 5 }).line; } catch { refused++; return; }
      followed++;
      expect(now[line2 - 1], `round ${round}`).toContain(`id="${id}"`);
    });
  }
  // The check means something only if both happen often.
  expect(followed).toBeGreaterThan(500);
  expect(refused).toBeGreaterThan(200);
});

test.each<[string, string, (code: string) => string, string[]]>([
  ['the text of an element in it', 'App.tsx', code => code.replace('Body', 'Mine'), ['p']],
  ['an attribute beside an element', 'App.tsx', code => code.replace('Old', 'Mine'), ['b', 'section']],
  ['its own text', 'App.vue', code => code.replace('Hello', 'Mine'), ['section']],
  ['nothing but the space in its text', 'App.html', code => code.replace('one\n  two', 'one\n two'), ['pre']],
  ['an element less', 'App.vue', code => code.replace('    <p>Body</p>\n', ''), ['p']],
  ['an element more', 'App.tsx', code => code.replace('    <p>', '    <em>New</em>\n    <p>'), ['section']],
  ['an element more and no space around it', 'App.tsx', code => code.replace('Hello', '<em>New</em>Hello'), ['section']],
])('a change is about the element with %s', (_, file, change, tags) => {
  const page = '<main>\n  <section\n    title="Old" content={<b>x</b>}\n  >\n    Hello\n    <p>Body</p>\n  </section>\n</main>';
  let code = `const App = () => (\n${page}\n);\n`;
  if (file.endsWith('.html')) code = '<main>\n  <pre>one\n  two</pre>\n</main>\n';
  else if (file.endsWith('.vue')) code = `<template>\n${page.replace(' content={<b>x</b>}', '')}\n</template>\n`;
  const lines = code.split('\n'), places = changedPlaces(file, code, change(code));
  expect(places.map(place => { const [line, column] = place.split(':').map(Number); return /^<(\w+)/.exec(lines[line - 1].slice(column - 1))![1]; }).sort()).toEqual(tags);
});

test('a fragment is not one of the elements that are compared', () => {
  expect(listElements('App.tsx', 'const a = <><p /></>;\n')?.map(({ line, column }) => [line, column])).toEqual([[1, 13]]);
});
