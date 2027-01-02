import { afterEach, describe, expect, test } from 'vitest';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { defaultTailwindTheme, type SourceChange } from '../../packages/core/src/index.js';
import { setSameProperty } from '../../packages/ast-writer/src/index.js';
import { finalizeEditorChanges } from '../../packages/server/src/editor-git.js';
import { HistoryStore } from '../../packages/server/src/history-manager.js';
import { MutationService } from '../../packages/server/src/mutation-service.js';
import { mergeChange } from '../../packages/server/src/merge.js';
import { contentDigest } from '../../packages/server/src/source-document.js';

const roots: string[] = [];
afterEach(() => { for (const root of roots.splice(0)) fs.rmSync(root, { recursive: true, force: true }); });

const PAGE = [
  'const App = () => (',
  '  <main>',
  '    <h1>Head</h1>',
  '    <p>Body</p>',
  '    <footer>Foot</footer>',
  '  </main>',
  ');',
  '',
].join('\n');

function bench(files: Record<string, string> = { 'App.tsx': PAGE }, tailwind = false) {
  const root = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'glide-undo-')));
  roots.push(root);
  for (const [file, code] of Object.entries(files)) fs.writeFileSync(path.join(root, file), code);
  const history = new HistoryStore(root);
  const service = new MutationService(root, {
    ...(tailwind ? { theme: () => ({ ...defaultTailwindTheme(), version: 4 as const }) } : {}),
    onPersist: (diffs, _operations, meta) => history.push({ description: 'Edit', diffs, ...meta }),
    onOutsideSave: ({ file }) => history.noteOutsideSave(path.basename(file)),
    keptVersions: () => history.versions(),
  });
  const read = (file = 'App.tsx') => fs.readFileSync(path.join(root, file), 'utf8');
  return {
    history, service, read,
    outside: (change: (code: string) => string, file = 'App.tsx') => fs.writeFileSync(path.join(root, file), change(read(file))),
    /** Edits the first element of this tag on the newest version. */
    async edit(actor: 'you' | 'agent', tag: string, change: SourceChange, file = 'App.tsx') {
      const code = read(file), line = code.split('\n').findIndex(text => text.includes(`<${tag}`)) + 1;
      const result = await service.execute(randomUUID(), [{
        operationId: 'edit', filePath: file, expectedDigest: service.revisions.observe(path.join(root, file), code),
        line, column: code.split('\n')[line - 1].indexOf(`<${tag}`) + 1, change, authoringRepresentation: tailwind ? 'tailwind' : 'inline',
      }], actor);
      expect(result.success, result.error).toBe(true);
      return result;
    },
    /** A change named by its ID alone is that one as it is now. */
    step: (action: 'undo' | 'redo' | number | { undo: string } | { redo: string }) => {
      const now = (id: string) => ({ id, timestamp: history.getState().stack.find(entry => entry.id === id)?.timestamp ?? 0 });
      return service.restoreHistory(randomUUID(), history, typeof action !== 'object' ? action : 'undo' in action ? { undo: now(action.undo) } : { redo: now(action.redo) });
    },
    /** Which changes by Glide count, oldest first. */
    active: () => history.getState().stack.filter(entry => entry.actor !== 'external').map(entry => !entry.undone),
    rows: () => history.getState().stack.map(entry => entry.description),
    /** Glide reads the file, as it does for every edit and after the watcher saw it change. */
    look: (file = 'App.tsx') => { service.revisions.observe(path.join(root, file), read(file)); },
  };
}

const text = (value: string): SourceChange => ({ type: 'text', value });

describe('undo takes back your own change', () => {
  test('and leaves what an agent and another program saved after it', async () => {
    const page = bench();
    await page.edit('you', 'h1', text('Mine'));
    await page.edit('agent', 'p', text('From the agent'));
    page.outside(code => code.replace('  <main>', '  <main>\n    <nav />'));
    const all = page.read();

    expect((await page.step('undo')).success).toBe(true);
    expect(page.read()).toBe(all.replace('Mine', 'Head'));
    expect(page.active()).toEqual([false, true]);
    await expect(page.step('undo')).rejects.toThrow('NOTHING_TO_UNDO');

    expect((await page.step('redo')).success).toBe(true);
    expect(page.read()).toBe(all);
    await expect(page.step('redo')).rejects.toThrow('NOTHING_TO_REDO');
  });

  test('and puts back what is there now on redo, not what was there when you made it', async () => {
    const page = bench();
    await page.edit('you', 'h1', text('Mine'));
    await page.step('undo');
    await page.edit('agent', 'p', text('From the agent'));
    await page.step('redo');
    expect(page.read()).toBe(PAGE.replace('Head', 'Mine').replace('Body', 'From the agent'));
    await page.step('undo');
    expect(page.read()).toBe(PAGE.replace('Body', 'From the agent'));
  });

  test('in every file it reached, or in none', async () => {
    const page = bench({ 'A.tsx': PAGE, 'B.tsx': PAGE });
    const result = await page.service.execute('both', ['A.tsx', 'B.tsx'].map((file, index) => ({
      operationId: String(index), filePath: file, expectedDigest: page.service.revisions.observe(path.join(page.service.projectRoot, file), PAGE),
      line: 3, column: 5, change: text('Mine'),
    })), 'you');
    expect(result.success, result.error).toBe(true);
    page.outside(code => code.replace('Mine', 'Theirs'), 'B.tsx');
    await expect(page.step('undo')).rejects.toThrow('UNDO_CONFLICT');
    expect(page.read('A.tsx')).toContain('Mine');
    page.outside(code => code.replace('Theirs', 'Mine'), 'B.tsx');
    expect((await page.step('undo')).success).toBe(true);
    expect([page.read('A.tsx'), page.read('B.tsx')]).toEqual([PAGE, PAGE]);
  });

  /** One change to two files, committed for the first one, whose undo fails at the second while another program saves the first. */
  async function failedUndo(change: SourceChange, outside: (code: string) => string, { at = [3, 5], before, later }: {
    at?: number[]; before?: (code: string) => string; later?: (code: string) => string;
  } = {}) {
    const page = bench({ 'A.tsx': PAGE, 'B.tsx': PAGE }), root = page.service.projectRoot;
    const git = (...args: string[]) => execFileSync('git', args, { cwd: root, encoding: 'utf8', windowsHide: true });
    git('init'); git('config', 'user.email', 'test@example.invalid'); git('config', 'user.name', 'Test'); git('config', 'core.autocrlf', 'false');
    git('add', '.'); git('commit', '-m', 'initial');
    await page.service.execute('both', ['A.tsx', 'B.tsx'].map((file, index) => ({
      operationId: String(index), filePath: file, expectedDigest: page.service.revisions.observe(path.join(root, file), PAGE), line: at[0], column: at[1], change,
    })), 'you');
    const changed = page.read('A.tsx');
    git('commit', '-m', 'by hand', '--', 'A.tsx');
    if (before) page.outside(before, 'A.tsx');
    const { options } = page.service as unknown as { options: { rename?: typeof fs.renameSync } };
    let full = false;
    options.rename = (from, to) => {
      if (String(to).endsWith('B.tsx')) { page.outside(outside, 'A.tsx'); full = true; throw new Error('Disk full'); }
      if (full && later) { page.outside(later, 'A.tsx'); later = undefined; throw Object.assign(new Error('Busy'), { code: 'EBUSY' }); }
      return fs.renameSync(from, to);
    };
    const failed = await page.step('undo');
    options.rename = undefined;
    return { page, git, changed, failed, finalize: () => finalizeEditorChanges(root, page.history.savedDiffs(), 'editor change') };
  }

  test.each(['outside', 'inside'])('that fails does not write into another folder that took the place of the one before, and names the file (%s the project)', async where => {
    const page = bench({ 'A.tsx': PAGE, 'B.tsx': PAGE }), root = page.service.projectRoot, outside = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'glide-undo-')));
    roots.push(outside);
    const src = path.join(root, 'src'), other = where === 'inside' ? path.join(root, 'other') : outside;
    fs.mkdirSync(src); fs.mkdirSync(other, { recursive: true });
    for (const file of ['A.tsx', 'B.tsx']) fs.renameSync(path.join(root, file), path.join(src, file));
    const result = await page.service.execute('both', ['src/A.tsx', 'src/B.tsx'].map((file, index) => ({
      operationId: String(index), filePath: file, expectedDigest: page.service.revisions.observe(path.join(root, file), PAGE), line: 3, column: 5, change: text('Mine'),
    })), 'you');
    expect(result.success, result.error).toBe(true);
    const theirs = PAGE.replace('Foot', 'Theirs');
    fs.writeFileSync(path.join(other, 'A.tsx'), theirs);
    const { options } = page.service as unknown as { options: { rename?: typeof fs.renameSync } };
    options.rename = (from, to) => {
      if (!String(to).endsWith('B.tsx')) return fs.renameSync(from, to);
      fs.renameSync(src, path.join(root, 'moved'));
      fs.symlinkSync(other, src, 'junction');
      throw new Error('Disk full');
    };
    expect((await page.step('undo')).error).toMatch(/Disk full.*RECOVERY_CONFLICT: Could not put src\/A\.tsx back/);
    expect(fs.readFileSync(path.join(other, 'A.tsx'), 'utf8')).toBe(theirs);
  });

  test.each<[string, SourceChange]>([['a text', text('Mine')], ['an added element', { type: 'duplicate' }], ['a deletion', { type: 'delete' }]])(
    'of %s that fails while another program saves a file leaves both changes there, and works the second time', async (_, change) => {
      const theirs = (code: string) => code.replace('Foot', 'Theirs'), { page, git, changed, failed, finalize } = await failedUndo(change, theirs);
      expect(failed).toMatchObject({ success: false, changedFiles: [], error: expect.stringMatching(/Disk full/) });
      expect(failed.error).not.toContain('RECOVERY_CONFLICT');
      expect([page.read('A.tsx'), page.read('B.tsx'), page.active()]).toEqual([theirs(changed), changed, [true]]);

      // Nothing by Glide is left in the first file, so the second one can go out.
      const history = page.history.getState();
      finalize();
      expect(git('show', '--format=', '--name-only', 'HEAD').trim()).toBe('B.tsx');
      expect(page.history.getState()).toEqual(history);

      expect((await page.step('undo')).success).toBe(true);
      expect([page.read('A.tsx'), page.read('B.tsx')]).toEqual([theirs(PAGE), PAGE]);
    }, 30000);

  test('that fails while another program saves a file twice keeps the last of those saves', async () => {
    const { page, changed, failed } = await failedUndo(text('Mine'), code => code.replace('Foot', 'Theirs'), { later: code => code.replace('Theirs', 'Later') });
    expect(failed.error).toMatch(/Disk full.*RECOVERY_CONFLICT: Could not put A\.tsx back/);
    expect([page.read('A.tsx'), page.read('B.tsx')]).toEqual([PAGE.replace('Foot', 'Later'), changed]);
  }, 30000);

  test('that fails puts a file back as it was, also when it could not be read before', async () => {
    const broken = (code: string) => code.replace('</section>', '</main>');
    const { page, changed, failed } = await failedUndo({ type: 'retag', tagName: 'section' }, code => code, { at: [2, 3], before: broken });
    expect(failed.error).toBe('Disk full');
    expect([page.read('A.tsx'), page.read('B.tsx')]).toEqual([broken(changed), changed]);
    expect((await page.step('undo')).success).toBe(true);
    expect([page.read('A.tsx'), page.read('B.tsx')]).toEqual([PAGE, PAGE]);
  }, 30000);

  test.each([['saves the same place', 'Head', 'Theirs'], ['replaces the element', '<h1>Head</h1>', '<h2>Head</h2>'], ['breaks the file', 'App = (', 'App ((']])(
    'that fails while another program %s leaves that file as it is, and nothing is saved to Git before it is committed by hand', async (_, from, to) => {
    const { page, git, changed, failed, finalize } = await failedUndo(text('Mine'), code => code.replace(from, to));
    expect(failed.error).toMatch(/Disk full.*RECOVERY_CONFLICT: Could not put A\.tsx back/);
    expect([page.read('A.tsx'), page.read('B.tsx'), page.active()]).toEqual([PAGE.replace(from, to), changed, [true]]);
    await expect(page.step('undo')).rejects.toThrow('UNDO_CONFLICT: A.tsx');

    expect(finalize).toThrow('GIT_CONFLICT: Preserve existing work');
    git('commit', '-m', 'by hand', '--', 'A.tsx');
    finalize();
    expect(git('show', '--format=', '--name-only', 'HEAD').trim()).toBe('B.tsx');
  }, 30000);

  test('goes by what the file holds now, so a value that was changed and put back counts as the one the change left', async () => {
    const page = bench();
    await page.edit('you', 'p', text('Mine'));
    for (const [from, to] of [['Mine', 'Theirs'], ['Theirs', 'Mine'], ['Foot', 'Last']]) { page.outside(code => code.replace(from, to)); page.look(); }
    await page.step('undo');
    expect(page.read()).toBe(PAGE.replace('Foot', 'Last'));
  });

  const foot = '    <footer>Foot</footer>\n', other = (code: string) => code.replace('Head', 'Theirs');
  test.each<[string, boolean, (line: string, before: string) => ((code: string) => string)[]]>([
    ['deleted it, then put an equal one there', true, line => [code => code.replace(line, ''), code => other(code).replace(foot, line + foot)]],
    ['deleted it, then put an equal one elsewhere', true, line => [code => code.replace(line, ''), code => other(code).replace(foot, foot + line)]],
    ['deleted it with others, then put equal ones there', true, line => [code => code.replace(line + foot, ''), code => other(code).replace('  </main>', line + foot + '  </main>')]],
    ['added one above, deleted it, then put an equal one there', true, line => [code => code.replace('    <h1>', '    <nav />\n    <h1>'), code => code.replace(line, ''), code => other(code).replace(foot, line + foot)]],
    ['deleted it and added another, then put an equal one there', true, line => [code => code.replace(line, '').replace('    <h1>', '    <nav />\n    <h1>'), code => other(code).replace(foot, line + foot)]],
    ['deleted it next to an equal one, then put an equal one there', true, line => [code => code.replace('  <main>\n', '  <main>\n' + line), code => code.replace(line + foot, foot), code => other(code).replace(foot, line + foot)]],
    ['put another in its place, then an equal one', true, line => [code => code.replace(line, '    <nav />\n'), code => other(code).replace('    <nav />\n', line)]],
    ['moved it away and back, deleted it, then put an equal one there', true, line => [
      code => other(code).replace(line + foot, foot + line), code => code.replace(foot + line, line + foot), code => code.replace(line, ''), code => code.replace(foot, line + foot),
    ]],
    ['emptied the file for a moment, deleted it next to an equal one, then put an equal one there', true, line => {
      const all = PAGE.replace('    <p>Body</p>\n', line).replace('  <main>\n', '  <main>\n' + line);
      return [() => all, () => '', () => other(all), code => code.replace(line + foot, foot), code => code.replace(foot, line + foot)];
    }],
    ['took the edit out and put it back with other changes, deleted it, then put an equal one there', true, (line, before) => [
      code => code.replace(line, before).replace('    <h1>', '    <nav />\n    <h1>'), code => code.replace(before, line).replace('    <nav />\n', ''), code => other(code).replace(line, ''), code => code.replace(foot, line + foot),
    ]],
    ['broke the code above, deleted it, mended the code, then put an equal one there', true, line => [
      code => code.replace('App = (', 'App (('), code => code.replace(line, ''), code => code.replace('App ((', 'App = ('), code => other(code).replace(foot, line + foot),
    ]],
    ['emptied the file, deleted it, emptied the file again, then put an equal one there', true, line => [
      () => '', () => other(PAGE).replace('    <p>Body</p>\n', ''), () => '', () => other(PAGE).replace('    <p>Body</p>\n', line),
    ]],
    ['deleted it, then put the whole file back', false, line => [code => code.replace(line, ''), code => code.replace(foot, line + foot)]],
    ['moved it down and up again', false, line => [code => code.replace(line + foot, foot + line), code => other(code).replace(foot + line, line + foot)]],
    ['moved another one past it and back', false, line => [code => code.replace(line, '').replace('    <h1>', line + '    <h1>'), code => other(code.replace(line, '').replace(foot, line + foot))]],
    ['put it in another element and took it out', false, line => [code => code.replace(line, '    <div>\n' + line + '    </div>\n'), code => other(code).replace('    <div>\n', '').replace('    </div>\n', '')]],
    ['emptied the file for a moment', false, line => [() => '', () => other(PAGE).replace('    <p>Body</p>\n', line)]],
    ['saved half a tag on the way', false, line => [code => code.replace(line, '').replace(foot, foot + '    <\n'), code => other(code).replace(foot + '    <\n', line + foot)]],
    ['took the edit out while adding an element, then put it back', false, (line, before) => [code => code.replace(line, before).replace('    <h1>', '    <nav />\n    <h1>'), code => code.replace(before, line)]],
    ['broke the code above, mended it while taking the edit out and adding an element, then put it back', false, (line, before) => [
      code => code.replace('App = (', 'App (('), code => code.replace('App ((', 'App = (').replace(line, before).replace('    <h1>', '    <nav />\n    <h1>'), code => code.replace(before, line),
    ]],
    ['broke the code above in two saves, mended it and added an element', false, () => [
      code => code.replace('App = (', 'App (('), code => code.replace('App ((', 'App ((('), code => code.replace('App (((', 'App = (').replace('    <h1>', '    <nav />\n    <h1>'),
    ]],
    ['took the edit out and put it back', false, (line, before) => [code => code.replace(line, before), code => other(code).replace(before, line)]],
  ])('on an element that is surely another one is refused: a program %s', async (_name, refused, saves) => {
    const [mine, body] = ['    <p>Mine</p>\n', '    <p>Body</p>\n'];
    for (const action of ['undo', 'redo'] as const) {
      const page = bench(), lines: [string, string] = action === 'undo' ? [mine, body] : [body, mine];
      await page.edit('you', 'p', text('Mine'));
      if (action === 'redo') await page.step('undo');
      for (const save of saves(...lines)) { page.outside(save); page.look(); }
      const now = page.read(), step = page.step(action);
      expect(now).toContain(lines[0]);
      if (refused) await expect(step).rejects.toThrow('UNDO_CONFLICT: App.tsx was changed in the same place by another program.');
      else expect((await step).success).toBe(true);
      expect(page.read()).toBe(refused ? now : now.replace(...lines));
    }
  });

  test('on an element that Glide deleted works once Undo brought it back, and not on an equal one of another program', async () => {
    const line = '    <p>Mine</p>\n', start = async () => {
      const page = bench();
      await page.edit('you', 'p', text('Mine'));
      await page.edit('agent', 'p', { type: 'delete' });
      return { page, deletion: page.history.getState().stack[1].id };
    };
    const { page: another } = await start();
    another.outside(code => other(code).replace(foot, line + foot));
    await expect(another.step('undo')).rejects.toThrow('UNDO_CONFLICT: App.tsx was changed in the same place by an agent or another program.');
    expect(another.read()).toContain(line);

    // The deletion is done again, or another element is brought back.
    for (const again of [true, false]) {
      const { page, deletion } = await start();
      if (again) await page.step({ undo: deletion });
      else {
        await page.edit('agent', 'footer', { type: 'delete' });
        page.outside(code => code.replace('  <main>\n', '  <main>\n    <nav />\n'));
      }
      const { stack } = page.history.getState();
      await page.step(again ? { redo: deletion } : { undo: stack.find(entry => entry.actor === 'agent' && entry.id !== deletion)!.id });
      page.outside(code => other(code).replace(foot, line + foot));
      await expect(page.step('undo')).rejects.toThrow('UNDO_CONFLICT');
      expect(page.read()).toContain(line);
    }

    for (const [jump, early] of [[false, false], [true, false], [false, true], [true, true]]) {
      const page = bench();
      await page.edit('you', 'p', text('Mine'));
      // Undo of the deletion is exact when the other program saved before it, and is merged when it saved after it.
      if (early) page.outside(other);
      await page.edit('agent', 'p', { type: 'delete' });
      const deletion = page.history.getState().stack.at(-1)!.id;
      if (!early) page.outside(other);
      if (!jump) {
        await page.step({ undo: deletion });
        expect(page.read()).toContain(line);
        page.outside(code => code.replace('Foot', 'Last'));
      }
      expect((await page.step(jump ? -1 : 'undo')).success).toBe(true);
      expect(page.read()).toBe(jump ? other(PAGE) : other(PAGE).replace('Foot', 'Last'));
    }
  });

  test('on an element that Glide replaced with an equal one is refused when the text is the same again', async () => {
    const page = bench(), { footer, edit } = { footer: { type: 'insert-markup', markup: '<footer>Foot</footer>' } as SourceChange, edit: page.edit };
    await edit('you', 'p', text('Mine'));
    const mine = page.read(), first = page.history.getState().stack[0].id;
    // Another element that was replaced does not matter, but the version from before does not come back with it.
    await edit('agent', 'footer', { type: 'delete' });
    await edit('agent', 'main', footer);
    expect(page.read()).toBe(mine);
    await page.step('undo');
    expect(page.read()).toBe(PAGE);
    const old = await page.service.execute(randomUUID(), [{
      operationId: 'old', filePath: 'App.tsx', expectedDigest: contentDigest(PAGE), line: 5, column: 5, change: text('Late'), authoringRepresentation: 'inline',
    }], 'agent');
    expect(old.success).toBe(false);
    await page.step({ redo: first });

    await edit('agent', 'p', { type: 'delete' });
    await edit('agent', 'main', { type: 'insert-markup', markup: '<p>Mine</p>', siblingId: 'App.tsx:3:5', position: 'after' });
    expect(page.read()).toBe(mine);
    await expect(page.step('undo')).rejects.toThrow('UNDO_CONFLICT: App.tsx was changed in the same place by an agent.');
    expect(page.read()).toBe(mine);

    // When another program puts the whole file back, each element counts as the one from before.
    page.outside(() => PAGE.replace('    <p>Body</p>\n', ''));
    page.look();
    page.outside(() => mine);
    await page.step('undo');
    expect(page.read()).toBe(PAGE);
  });

  test('of an old change looks for its element through every save since, and is refused when Glide does not have them all', async () => {
    const page = async (replace: boolean, saves: number) => {
      const page = bench();
      await page.edit('you', 'p', text('Mine'));
      if (replace) {
        await page.edit('agent', 'p', { type: 'delete' });
        await page.edit('agent', 'main', { type: 'insert-markup', markup: '<p>Mine</p>', siblingId: 'App.tsx:3:5', position: 'after' });
      }
      for (let i = 0; i < saves; i++) { page.outside(code => code.replace(/<h1>.*</, `<h1>Save ${i}<`)); page.look(); }
      return page;
    };
    const old = await page(false, 150), saved = old.read();
    await old.step('undo');
    expect(old.read()).toBe(saved.replace('Mine', 'Body'));

    await expect((await page(true, 150)).step('undo')).rejects.toThrow('UNDO_CONFLICT: App.tsx was changed in the same place');

    const long = await page(false, 1001), last = long.read();
    await expect(long.step('undo')).rejects.toThrow('UNDO_CONFLICT: Glide no longer has every save of App.tsx');
    expect(long.read()).toBe(last);
  }, 30000);

  test('on an element that Glide swapped with an equal one is refused when the text is the same again', async () => {
    const page = bench({ 'App.tsx': PAGE.replace('<p>Body</p>', '<p>Body</p><p>Mine</p>') });
    await page.edit('you', 'p', text('Mine'));
    const mine = page.read();
    await page.edit('agent', 'p', text('Theirs'));
    await page.edit('agent', 'p', { type: 'reorder', parentId: 'App.tsx:2:3', siblingId: 'App.tsx:4:18', position: 'after' });
    await page.edit('agent', 'p>Theirs', text('Mine'));
    expect(page.read()).toBe(mine);
    await expect(page.step('undo')).rejects.toThrow('UNDO_CONFLICT');
    expect(page.read()).toBe(mine);
  }, 15000);

  test('works after Redo put an element back inside that one', async () => {
    const page = bench({ 'App.tsx': PAGE.replace('<p>Body</p>', '<p></p>') });
    await page.edit('agent', 'p', { type: 'insert-markup', markup: '<em>New</em>' });
    const added = page.read(), { id } = page.history.getState().stack[0];
    await page.step({ undo: id });
    await page.edit('agent', 'p', style({ color: 'red' }));
    page.outside(other);
    await page.step({ redo: id });
    await page.step({ undo: page.history.getState().stack[1].id });
    expect(page.read()).toBe(other(added));
  });

  // Each of them can be any other one after this. Followed one by one, that takes about 30 seconds.
  test('on many elements that a program rewrote twice stays fast', () => {
    const { revisions } = bench().service, rows = Array.from({ length: 512 }, (_, index) => index);
    const page = (added: number, word: string) => ['const App = () => (', '  <main>', ...rows.map(row => `    <p>${word} ${row}</p>`), ...Array(added).fill('    <hr />'), '  </main>', ');', ''].join('\n');
    const version = revisions.observe('App.tsx', page(0, 'Mine'));
    revisions.observe('App.tsx', page(1, 'Theirs'));
    revisions.observe('App.tsx', page(2, 'Last'));
    const places = rows.map(row => `${row + 3}:5`);
    expect(revisions.isReplaced('App.tsx', version, places, () => false)).toBe(false);
    revisions.observe('App.tsx', page(2, 'Last').replace(/ *<p>.*\n/g, ''));
    revisions.observe('App.tsx', page(2, 'Last'));
    expect(revisions.isReplaced('App.tsx', version, places, () => false)).toBe(true);
  }, 5000);

  test('of an added element is refused when a program deleted that one and put an equal one there', async () => {
    const page = bench();
    await page.edit('you', 'main', { type: 'insert-markup', markup: '<em>New</em>', siblingId: 'App.tsx:4:5', position: 'after' });
    const line = '    <em>New</em>\n';
    expect(page.read()).toBe(PAGE.replace(foot, line + foot));
    page.outside(code => code.replace(line, ''));
    page.look();
    page.outside(code => other(code).replace(foot, line + foot));
    await expect(page.step('undo')).rejects.toThrow('UNDO_CONFLICT');
  });

  test('a file that nobody changed since keeps what the edit said about its elements', async () => {
    const twins = PAGE.replace('<h1>Head</h1>', '<b>Same</b>').replace('<p>Body</p>', '<b>Same</b>');
    const page = bench({ 'A.tsx': twins, 'B.tsx': PAGE });
    const both = async (id: string) => page.service.execute(id, ['A.tsx', 'B.tsx'].map((file, index) => ({
      operationId: String(index), filePath: file, expectedDigest: page.service.revisions.observe(path.join(page.service.projectRoot, file), page.read(file)),
      line: 3, column: 5, change: index ? text('Mine') : { type: 'delete' as const },
    })), 'you');
    expect((await both('both')).success).toBe(true);
    page.outside(code => code.replace('Foot', 'Theirs'), 'B.tsx');
    const { selectionRemaps, deletedSourceIds, createdSourceIds } = await page.step('undo');
    expect([page.read('A.tsx'), page.read('B.tsx')]).toEqual([twins, PAGE.replace('Foot', 'Theirs')]);
    const places = (file: string) => selectionRemaps!.filter(({ oldSourceId }) => oldSourceId.startsWith(file))
      .map(({ oldSourceId, newCoordinates: { line, column } }) => `${oldSourceId.slice(file.length + 1)} ${line}:${column}`).sort();
    // The text alone cannot tell which of the two came back. The edit can.
    expect(places('A.tsx')).toEqual(['2:3 2:3', '3:5 4:5', '4:5 5:5']);
    expect(places('B.tsx')).toEqual(['2:3 2:3', '3:5 3:5', '4:5 4:5', '5:5 5:5']);
    expect([deletedSourceIds, createdSourceIds!.filter(id => id.startsWith('A.tsx'))]).toEqual([[], ['A.tsx:3:5']]);
  });

  test('and says of a merged file only what the step did to its text', async () => {
    const undone = async (change: SourceChange) => {
      const page = bench();
      await page.edit('you', 'p', change);
      page.outside(code => code.replace('    <h1>', '    <h2>New</h2>\n    <h1>'));
      const { createdSourceIds, deletedSourceIds } = await page.step('undo');
      return [createdSourceIds, deletedSourceIds].map(ids => ids!.filter(id => id.startsWith('App.tsx')));
    };
    expect(await undone({ type: 'delete' })).toEqual([['App.tsx:5:5'], []]);
    // The copy stands on the line of the original. The text does not tell which of the two went, so neither is taken for the one that stays.
    expect(await undone({ type: 'duplicate', source: 'App.tsx:4:5' })).toEqual([['App.tsx:5:5'], ['App.tsx:5:5', 'App.tsx:5:16']]);
  });

  test.each([
    ['an agent', async (page: ReturnType<typeof bench>) => { await page.edit('agent', 'h1', text('Theirs')); }],
    ['another program', async (page: ReturnType<typeof bench>) => { page.outside(code => code.replace('Mine', 'Theirs')); }],
  ])('unless %s changed the same place, and says who', async (who, change) => {
    const page = bench();
    await page.edit('you', 'h1', text('Mine'));
    await change(page);
    const before = page.read();
    await expect(page.step('undo')).rejects.toThrow(new RegExp(`^UNDO_CONFLICT: .*App\\.tsx.* ${who}`, 'i'));
    expect(page.read()).toBe(before);
    expect(page.active()[0]).toBe(true);
  });

  test('and reports where the elements went, so that a selection can follow', async () => {
    const page = bench();
    const footerLine = () => page.read().split('\n').findIndex(line => line.includes('<footer')) + 1;
    await page.edit('you', 'p', { type: 'delete' });
    await page.edit('agent', 'h1', text('From the agent'));
    const before = footerLine(), { selectionRemaps } = await page.step('undo');
    expect(footerLine()).toBeGreaterThan(before);
    expect(selectionRemaps.find(({ oldSourceId }) => oldSourceId.endsWith(`App.tsx:${before}:5`))?.newCoordinates).toEqual({ line: footerLine(), column: 5 });
    expect(page.read()).toBe(PAGE.replace('Head', 'From the agent'));
  });

  test('and names the elements it brings back, with their places in the version they were deleted from', async () => {
    const page = bench();
    const { changedFiles: [{ oldDigest }] } = await page.edit('you', 'p', { type: 'delete' });
    page.outside(code => code.replace('    <h1>', '    <h2>New</h2>\n    <h1>'));
    await page.edit('agent', 'footer', text('From the agent'));
    expect((await page.step('undo')).changedFiles[0].revived).toEqual([{ version: oldDigest, from: '4:5', to: '5:5' }]);
    expect(page.read().split('\n')[4]).toBe('    <p>Body</p>');
  });

  test('and, when a jump brings back several, where each is at the end', async () => {
    const page = bench();
    const first = (await page.edit('you', 'h1', { type: 'delete' })).changedFiles[0].oldDigest;
    page.outside(code => code.replace('Foot', 'Theirs'));
    const second = (await page.edit('you', 'p', { type: 'delete' })).changedFiles[0].oldDigest;
    // Nobody changed the file after the second one, so the first step of the jump merges nothing.
    expect((await page.step(-1)).changedFiles[0].revived).toEqual([{ version: second, from: '3:5', to: '4:5' }, { version: first, from: '3:5', to: '3:5' }]);
    expect(page.read()).toBe(PAGE.replace('Foot', 'Theirs'));
    await page.step(1);
    expect((await page.step('undo')).changedFiles[0].revived).toBeUndefined();

    // The other way round: the agent's change goes as well, so the last step has nothing to merge any more.
    const other = bench();
    const start = (await other.edit('you', 'h1', { type: 'delete' })).changedFiles[0].oldDigest;
    const { changedFiles: [{ newDigest: agents }] } = await other.edit('agent', 'footer', text('From the agent'));
    await other.edit('you', 'p', { type: 'delete' });
    await other.step({ undo: other.history.getState().stack[1].id });
    expect((await other.step(-1)).changedFiles[0].revived).toEqual([{ version: agents, from: '3:5', to: '4:5' }, { version: start, from: '3:5', to: '3:5' }]);
    expect(other.read()).toBe(PAGE);
  });

  test('or names who changed the same thing since, also when the file held the same text before', async () => {
    const page = bench();
    await page.edit('you', 'h1', text('One'));
    for (const code of [PAGE.replace('    <h1>Head</h1>\n', ''), PAGE]) { page.outside(() => code); page.look(); }
    await page.edit('you', 'h1', text('One'));
    await page.edit('agent', 'h1', text('From the agent'));
    await expect(page.step('undo')).rejects.toThrow('UNDO_CONFLICT: App.tsx was changed in the same place by an agent. Nothing was undone.');
  });
});

describe('the change of an agent', () => {
  test('does not push yours out, however many an agent makes', async () => {
    const page = bench();
    page.history.setLimit(2);
    await page.edit('you', 'h1', text('Mine'));
    for (const value of ['One', 'Two', 'Three']) await page.edit('agent', 'p', text(value));
    expect(page.history.getState().stack.map(({ actor }) => actor)).toEqual(['you', 'agent', 'agent']);
    await page.step('undo');
    expect(page.read()).toBe(PAGE.replace('Body', 'Three'));
  });

  test('stays a change of its own when you go on typing where an agent did', () => {
    const { history } = bench();
    const type = (actor: 'you' | 'agent', before: string, after: string) =>
      history.push({ actor, description: 'Text', diffs: [{ file: 'App.tsx', before, after }], squashKey: 'text:App.tsx:3:5' });
    type('agent', 'a', 'ab');
    type('you', 'ab', 'abc');
    type('you', 'abc', 'abcd');
    expect(history.getState().stack.map(({ actor, diffs }) => [actor, diffs[0].before, diffs[0].after])).toEqual([['agent', 'a', 'ab'], ['you', 'ab', 'abcd']]);
  });

  test('does not join one that you undid, when another program put that text back', () => {
    const { history } = bench();
    const type = (before: string, after: string) =>
      history.push({ actor: 'agent', description: 'Text', diffs: [{ file: 'App.tsx', before, after }], squashKey: 'text:App.tsx:3:5' });
    type('a', 'b');
    const [{ id, timestamp }] = history.getState().stack;
    history.prepareRestore({ undo: { id, timestamp } }, { read: () => ({ content: 'b' }), savers: () => new Set(), isReplaced: () => false, theme: defaultTailwindTheme }).confirm();
    type('b', 'c');
    expect(history.getState().stack.map(({ undone, diffs }) => [Boolean(undone), diffs[0].before, diffs[0].after])).toEqual([[true, 'a', 'b'], [false, 'b', 'c']]);
  });

  test('is only undone when you name it, and that leaves what you can redo', async () => {
    const page = bench();
    await page.edit('you', 'h1', text('Mine'));
    await page.edit('agent', 'p', text('From the agent'));
    await page.step('undo');
    const agent = page.history.getState().stack[1].id;
    expect((await page.step({ undo: agent })).success).toBe(true);
    expect(page.read()).toBe(PAGE);
    // Also when that is the last thing you undid.
    await page.step('redo');
    expect(page.read()).toBe(PAGE.replace('Head', 'Mine'));
    await expect(page.step('redo')).rejects.toThrow('NOTHING_TO_REDO: Nothing to redo.');
    await page.step({ redo: agent });
    expect(page.read()).toBe(PAGE.replace('Head', 'Mine').replace('Body', 'From the agent'));
    expect(page.active()).toEqual([true, true]);
  });

  test('does not end your redo; a new change of yours does', async () => {
    const page = bench();
    await page.edit('you', 'h1', text('Mine'));
    await page.step('undo');
    await page.edit('agent', 'p', text('From the agent'));
    expect((await page.step('redo')).success).toBe(true);
    await page.step('undo');
    await page.edit('you', 'footer', text('New'));
    await expect(page.step('redo')).rejects.toThrow('NOTHING_TO_REDO');
    expect(page.active()).toEqual([true, true]);
  });

  test('that you undid can be put back by name', async () => {
    const page = bench();
    await page.edit('agent', 'p', text('From the agent'));
    const { id } = page.history.getState().stack[0];
    await page.step({ undo: id });
    expect(page.read()).toBe(PAGE);
    await page.step({ redo: id });
    expect(page.read()).toBe(PAGE.replace('Body', 'From the agent'));
    await expect(page.step({ undo: 'no such change' })).rejects.toThrow('NOTHING_TO_UNDO: Nothing undone');
  });
});

describe('a jump in the history', () => {
  test('takes back everything after a change and puts back everything up to it', async () => {
    const page = bench();
    await page.edit('you', 'h1', text('One'));
    await page.edit('agent', 'p', text('Two'));
    await page.edit('you', 'footer', text('Three'));
    const all = page.read();
    await page.step(0);
    expect(page.read()).toBe(PAGE.replace('Head', 'One'));
    expect(page.history.getState().currentIndex).toBe(0);
    await page.step(-1);
    expect(page.read()).toBe(PAGE);
    await page.step(2);
    expect(page.read()).toBe(all);
  });

  test.each([[false], [true]])('lets a change from the middle of it be redone by name after another save (element replaced since: %s)', async replaced => {
    const page = bench(), ids = () => page.history.getState().stack.filter(({ actor }) => actor === 'you').map(({ id }) => id);
    await page.edit('you', 'main', { type: 'insert-markup', markup: '<h2>New</h2>', siblingId: 'App.tsx:3:5', position: 'after' });
    await page.edit('you', 'p', text('Mine'));
    await page.edit('you', 'h1', text('One'));
    page.outside(code => code.replace('Foot', 'Theirs'));
    await page.step(-1);
    await page.step({ redo: ids()[2] });
    if (replaced) {
      await page.edit('agent', 'p', { type: 'delete' });
      await page.edit('agent', 'main', { type: 'insert-markup', markup: '<p>Body</p>', siblingId: 'App.tsx:3:5', position: 'after' });
    }
    for (let i = 0; i < 120; i++) { page.outside(code => `// Added\n${code}`); page.look(); }
    const before = page.read(), redo = page.step({ redo: ids()[1] });
    if (replaced) await expect(redo).rejects.toThrow('UNDO_CONFLICT: App.tsx was changed in the same place');
    else await redo;
    expect(page.read()).toBe(replaced ? before : before.replace('Body', 'Mine'));
  });

  test('of a change to an element works however often its deletion was undone and redone since', async () => {
    const page = bench();
    await page.edit('you', 'p', text('Mine'));
    await page.edit('you', 'p', { type: 'delete' });
    page.outside(code => code.replace('Foot', 'Theirs'));
    for (const action of ['undo', 'redo', 'undo', 'undo'] as const) await page.step(action);
    expect(page.read()).toBe(PAGE.replace('Foot', 'Theirs'));
  });

  test('of a change to an element works after a jump that brought it back on the way', async () => {
    const page = bench(), at = (index: number) => page.history.getState().stack.findIndex(({ id }) => id === own[index].id);
    await page.edit('you', 'p', text('Mine'));
    await page.edit('you', 'h1', text('Mine too'));
    await page.edit('you', 'p', { type: 'delete' });
    const own = page.history.getState().stack;
    page.outside(code => code.replace('Foot', 'Theirs'));
    await page.step('undo');
    await page.step('redo');
    await page.step(at(0));
    await page.step('undo');
    expect(page.read()).toBe(PAGE.replace('Foot', 'Theirs'));
  });

  test('of a change to an element works after an agent replaced the one beside it and the deletion was undone', async () => {
    const page = bench();
    await page.edit('you', 'p', text('Mine'));
    await page.edit('you', 'p', { type: 'delete' });
    await page.edit('agent', 'h1', { type: 'delete' });
    await page.edit('agent', 'main', { type: 'insert-markup', markup: '<h1>Head</h1>', siblingId: 'App.tsx:3:5', position: 'before' });
    await page.step('undo');
    await page.step('undo');
    expect(page.read()).toBe(PAGE);
  });

  test('is refused for an element that was replaced after a jump that changed which element it is and not the text', async () => {
    const page = bench(), replace = async () => {
      const line = page.read().split('\n').findIndex(code => code.includes('<h1>')) + 1;
      await page.edit('agent', 'p', { type: 'delete' });
      await page.edit('agent', 'main', { type: 'insert-markup', markup: '<p>Body</p>', siblingId: `App.tsx:${line}:5`, position: 'after' });
    };
    await replace();
    const [{ id }] = page.history.getState().stack;
    page.outside(code => `// Added\n${code}`);
    await page.step(-1);
    await replace();
    await expect(page.step({ redo: id })).rejects.toThrow('UNDO_CONFLICT: App.tsx was changed in the same place');
    expect(page.read()).toBe(`// Added\n${PAGE}`);
  });

  test.each([[false], [true]])('goes by the element that changed and not by what is around it (redo: %s)', async redo => {
    const page = bench({ 'App.tsx': PAGE.replace('    <p>Body</p>\n', '    <section>\n      <p>Body</p>\n      <em>Same</em>\n    </section>\n') });
    await page.edit('you', 'p', text('Mine'));
    if (redo) await page.step('undo');
    page.outside(code => code.replace('<section>', '<article>').replace('</section>', '</article>'));
    await page.step(redo ? 'redo' : 'undo');
    expect(page.read()).toContain(`    <article>\n      <p>${redo ? 'Mine' : 'Body'}</p>\n`);
    // When all of it goes, the element in it does too.
    const block = page.read().match(/    <article>[^]*<\/article>\n/)![0];
    page.outside(code => code.replace(block, ''));
    page.look();
    page.outside(code => `// Added\n${code.replace('    <footer>', `${block}    <footer>`)}`);
    await expect(page.step(redo ? 'undo' : 'redo')).rejects.toThrow('UNDO_CONFLICT');
  });

  test('works at a place that a lookup on the page could not make out, where a new edit is refused', async () => {
    const page = bench(), { options } = page.service as unknown as { options: { readOnlyReason?: () => string } };
    await page.edit('you', 'p', text('Mine'));
    page.outside(code => code.replace('Foot', 'Theirs'));
    options.readOnlyReason = () => 'UNMAPPED_SOURCE: the source map does not match the file';
    await expect(page.edit('you', 'p', text('Newer'))).rejects.toThrow('UNMAPPED_SOURCE');
    expect((await page.step('undo')).success).toBe(true);
    expect(page.read()).toBe(PAGE.replace('Foot', 'Theirs'));
  });

  test('is refused when the element was replaced and only the space in its text was changed', async () => {
    const PRE = '<main>\n  <pre>one\n  two</pre>\n  <p>Foot</p>\n</main>\n', page = bench({ 'a.html': PRE });
    await page.edit('you', 'pre', text('one\n two'), 'a.html');
    const edited = page.read('a.html');
    expect(edited).toBe(PRE.replace('  two', ' two'));
    page.outside(code => code.replace(/  <pre>[^]*<\/pre>\n/, ''), 'a.html');
    page.look('a.html');
    page.outside(() => edited.replace('Foot', 'Theirs'), 'a.html');
    await expect(page.step('undo')).rejects.toThrow('UNDO_CONFLICT');
    expect(page.read('a.html')).toBe(edited.replace('Foot', 'Theirs'));
  });

  test('is refused when the element was replaced, also when one in its tag stayed', async () => {
    const page = bench({ 'App.tsx': PAGE.replace('    <p>Body</p>\n', '    <section\n      title="Old" content={<b>Body</b>}\n    >\n      Other\n    </section>\n') });
    await page.edit('you', 'section', { type: 'attribute', property: 'title', value: 'Mine' });
    const block = page.read().match(/    <section[^]*<\/section>\n/)![0];
    page.outside(code => code.replace(block, '      <b>Body</b>\n'));
    page.look();
    page.outside(code => `// Added\n${code.replace('      <b>Body</b>\n', block)}`);
    await expect(page.step('undo')).rejects.toThrow('UNDO_CONFLICT');
  });

  test('of an added block is refused when an agent replaced an element in it', async () => {
    const page = bench();
    await page.edit('you', 'main', { type: 'insert-markup', markup: '<section>\n  <em>One</em>\n  <b>Two</b>\n</section>', siblingId: 'App.tsx:3:5', position: 'after' });
    const [{ id }] = page.history.getState().stack, lines = page.read().split('\n'), line = lines.findIndex(code => code.includes('<em>')) + 1;
    expect(lines[line - 1].trim()).toBe('<em>One</em>');
    await page.edit('agent', 'b', { type: 'delete' });
    await page.edit('agent', 'section', { type: 'insert-markup', markup: '<b>Two</b>', siblingId: `App.tsx:${line}:${lines[line - 1].indexOf('<') + 1}`, position: 'after' });
    expect(page.read()).toBe(lines.join('\n'));
    await expect(page.step({ undo: id })).rejects.toThrow('UNDO_CONFLICT');
  });

  test.each(['replaced', 'renamed'])('does not put an element back into another one than it was in (%s)', async how => {
    const page = bench({ 'App.tsx': PAGE.replace('    <p>Body</p>\n', '    <section>\n      <em>Same</em>\n      <p>Body</p>\n    </section>\n') });
    await page.edit('you', 'p', { type: 'delete' });
    const block = page.read().match(/    <section>[^]*<\/section>\n/)![0];
    if (how === 'replaced') {
      page.outside(code => code.replace(block, ''));
      page.look();
      page.outside(code => `// Added\n${code.replace('    <footer>', `${block}    <footer>`)}`);
    } else page.outside(code => code.replace('<section>', '<article>').replace('</section>', '</article>'));
    await expect(page.step('undo')).rejects.toThrow('UNDO_CONFLICT');
  });

  test('in a jump works for the change that was undone last, after a step that takes back another one', async () => {
    const page = bench();
    await page.edit('you', 'h1', text('Mine'));
    await page.edit('you', 'p', text('Mine'));
    await page.step({ undo: page.history.getState().stack[0].id });
    await page.step(0);
    expect(page.read()).toBe(PAGE.replace('Head', 'Mine'));
  });

  test('in a jump works for an element that one step brings back and the next one changes', async () => {
    const page = bench();
    await page.edit('you', 'main', { type: 'insert-markup', markup: '<h2>New</h2>', siblingId: 'App.tsx:3:5', position: 'after' });
    await page.edit('you', 'h2', text('Mine'));
    await page.edit('you', 'h2', { type: 'delete' });
    await page.step(-1);
    page.outside(code => `// Added\n${code}`);
    await page.step(2);
    expect([page.read(), page.active()]).toEqual([`// Added\n${PAGE}`, [true, true, true]]);
  });

  test('in a jump works for an element that an earlier step brings back, whatever is in its place in another file', async () => {
    const page = bench({ 'App.tsx': PAGE, 'Card.tsx': PAGE }), root = page.service.projectRoot;
    await page.edit('you', 'p', text('Mine'));
    const both = await page.service.execute(randomUUID(), ['App.tsx', 'Card.tsx'].map((file, i) => ({
      operationId: file, filePath: file, expectedDigest: page.service.revisions.observe(path.join(root, file), page.read(file)), line: 4, column: 5,
      change: i ? text('Other') : { type: 'delete' } as SourceChange,
    })), 'you');
    expect(both.success, both.error).toBe(true);
    page.outside(code => `${code}// Added\n`);
    await page.step(-1);
    expect([page.read(), page.read('Card.tsx')]).toEqual([`${PAGE}// Added\n`, PAGE]);
  });

  test.each([[false], [true]])('in a jump is refused for an element that was replaced, also after a step that brings back the one beside it (saved outside since: %s)', async outside => {
    const page = bench();
    await page.edit('you', 'main', { type: 'insert-markup', markup: '<h2>New</h2>', siblingId: 'App.tsx:3:5', position: 'after' });
    await page.edit('you', 'h1', text('Mine'));
    await page.step('undo');
    await page.step('undo');
    await page.edit('agent', 'h1', { type: 'delete' });
    await page.edit('agent', 'main', { type: 'insert-markup', markup: '<h1>Head</h1>', siblingId: 'App.tsx:3:5', position: 'before' });
    if (outside) page.outside(code => `// Added\n${code}`);
    const now = page.read();
    await expect(page.step(3)).rejects.toThrow('UNDO_CONFLICT: App.tsx was changed in the same place by');
    expect(page.read()).toBe(now);
  });

  test.each([[0], [1]])('can go on after a jump and a redo that bring back a version from the middle of that jump (%i saves since)', async saves => {
    const page = bench();
    await page.edit('you', 'main', { type: 'insert-markup', markup: '<h2>New</h2>', siblingId: 'App.tsx:3:5', position: 'after' });
    await page.edit('you', 'h2', text('Mine'));
    page.outside(code => code.replace('Foot', 'Theirs'));
    const all = page.read();
    await page.step(-1);
    await page.step('redo');
    for (let i = 0; i < saves; i++) { page.look(); page.outside(code => `// Added\n${code}`); }
    await page.step('redo');
    expect(page.read()).toBe('// Added\n'.repeat(saves) + all);
  });

  test('keeps what another program saved in between, or does nothing at all', async () => {
    const page = bench();
    await page.edit('you', 'h1', text('One'));
    await page.edit('you', 'p', text('Two'));
    page.outside(code => code.replace('Foot', 'Theirs'));
    await page.step(-1);
    expect(page.read()).toBe(PAGE.replace('Foot', 'Theirs'));
    await page.step(1);
    page.outside(code => code.replace('One', 'Theirs too'));
    const before = page.read();
    await expect(page.step(-1)).rejects.toThrow('UNDO_CONFLICT');
    expect(page.read()).toBe(before);
    expect(page.active()).toEqual([true, true]);
  });
});

describe('a save by another program', () => {
  const FOOT = (code: string) => code.replace('Foot', 'Theirs');

  test('is listed between the changes it came between, and undo and redo pass over it', async () => {
    const page = bench();
    await page.edit('you', 'h1', text('One'));
    page.outside(FOOT);
    await page.edit('you', 'p', text('Two'));
    expect(page.rows()).toEqual(['Edit', 'Edited outside Glide: App.tsx', 'Edit']);
    expect(page.history.getState().currentIndex).toBe(2);

    for (const [active, current] of [[[true, false], 0], [[false, false], -1]] as const) {
      expect((await page.step('undo')).success).toBe(true);
      expect([page.active(), page.history.getState().currentIndex]).toEqual([active, current]);
    }
    expect(page.read()).toBe(FOOT(PAGE));
    await expect(page.step('undo')).rejects.toThrow('NOTHING_TO_UNDO');
    const { id } = page.history.getState().stack[1];
    await expect(page.step({ undo: id })).rejects.toThrow('NOTHING_TO_UNDO');
    await expect(page.step({ redo: id })).rejects.toThrow('NOTHING_TO_REDO');
    // Its row stands for the point where it came: the change before it is back, the one after it is not.
    await page.step(1);
    expect(page.read()).toBe(FOOT(PAGE).replace('Head', 'One'));
    expect(page.rows()).toHaveLength(3);
  });

  test('that nobody noticed is listed by the undo that finds it, and does not get in its way', async () => {
    const page = bench();
    await page.edit('you', 'h1', text('One'));
    page.outside(FOOT);
    expect((await page.step('undo')).success).toBe(true);
    expect(page.read()).toBe(FOOT(PAGE));
    expect(page.rows()).toEqual(['Edit', 'Edited outside Glide: App.tsx']);
    // It is not a new change of the user, so redo still works.
    expect((await page.step('redo')).success).toBe(true);
    expect(page.read()).toBe(FOOT(PAGE).replace('Head', 'One'));
  });

  test('shares a row with the ones right before it, newest file first', async () => {
    const page = bench({ 'App.tsx': PAGE, 'Card.tsx': PAGE, 'Menu.tsx': PAGE });
    const save = (file: string) => { page.outside(code => code + '\n', file); page.look(file); };
    for (const file of ['App.tsx', 'Card.tsx', 'Menu.tsx']) page.look(file);
    save('App.tsx');
    save('App.tsx');
    const [{ id }] = page.history.getState().stack;
    expect(page.rows()).toEqual(['Edited outside Glide: App.tsx']);
    save('Card.tsx');
    save('App.tsx');
    expect(page.rows()).toEqual(['Edited outside Glide: App.tsx, Card.tsx']);
    save('Menu.tsx');
    expect(page.rows()).toEqual(['Edited outside Glide: Menu.tsx, App.tsx and 1 more']);
    expect(page.history.getState().stack[0].id).toBe(id);
    await page.edit('agent', 'h1', text('One'));
    save('Card.tsx');
    expect(page.rows().slice(1)).toEqual(['Edit', 'Edited outside Glide: Card.tsx']);
  });

  test('does not split typing that goes on, when it was in another file', () => {
    const history = new HistoryStore();
    const type = (before: string, after: string) => history.push({ description: 'Type', diffs: [{ file: 'App.tsx', before, after }], squashKey: 'text' });
    type('', 'O');
    history.noteOutsideSave('Card.tsx');
    type('O', 'On');
    expect(history.getState().stack.map(({ diffs }) => diffs[0]?.after)).toEqual(['On', undefined]);
  });

  test('does not push a change of yours out of the list, however often it comes', () => {
    const history = new HistoryStore();
    history.setLimit(2);
    history.push({ description: 'Mine', diffs: [] });
    for (let i = 0; i < 4; i++) {
      history.push({ description: `Agent ${i}`, diffs: [], actor: 'agent' });
      history.noteOutsideSave(`${i}.tsx`);
    }
    expect(history.getState().stack.map(entry => entry.description))
      .toEqual(['Mine', 'Agent 2', 'Edited outside Glide: 2.tsx', 'Agent 3', 'Edited outside Glide: 3.tsx']);
  });
});

test('undoing everything and redoing it all changes nothing, whoever else saved', async () => {
  // Figma's rule for undo in a shared file: undo a lot, look around, redo to the present, and the document is the same.
  let seed = 7;
  const random = (limit: number) => { seed = (seed * 48271) % 2147483647; return seed % limit; };
  const tags = ['h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'p', 'nav', 'section', 'aside', 'header', 'footer'];
  for (let round = 0; round < 3; round++) {
    const page = bench({ 'App.tsx': ['const App = () => (', '  <main>', ...tags.map(tag => `    <${tag}>start</${tag}>`), '  </main>', ');', ''].join('\n') });
    // Each works on elements of their own, so that no undo can meet a conflict.
    const latest = new Map<string, string>(), mine = tags.slice(0, 4), agents = tags.slice(4, 8), others = tags.slice(8);
    let count = 0;
    for (let edit = 0; edit < 14; edit++) {
      const who = random(4), value = `v${edit}`;
      if (who < 2) { const tag = mine[random(4)]; await page.edit('you', tag, text(value)); count++; }
      else if (who === 2) { const tag = agents[random(4)]; await page.edit('agent', tag, text(value)); latest.set(tag, value); }
      else {
        const tag = others[random(4)];
        page.outside(code => code.replace(new RegExp(`<${tag}>.*</${tag}>`), `<${tag}>${value}</${tag}>${random(2) ? `\n    <hr id="${value}" />` : ''}`));
        latest.set(tag, value);
      }
      // Some undos and redos on the way.
      if (count && !random(4)) { await page.step('undo'); await page.step('redo'); }
    }
    const end = page.read();
    for (let undone = 0; undone < count; undone++) await page.step('undo');
    await expect(page.step('undo')).rejects.toThrow('NOTHING_TO_UNDO');
    for (const tag of mine) expect(page.read()).toContain(`<${tag}>start</${tag}>`);
    for (const [tag, value] of latest) expect(page.read()).toContain(`<${tag}>${value}</${tag}>`);
    for (let redone = 0; redone < count; redone++) await page.step('redo');
    await expect(page.step('redo')).rejects.toThrow('NOTHING_TO_REDO');
    expect(page.read()).toBe(end);
  }
}, 15_000);

test('a long undo reaches the first change, because undoing adds none', async () => {
  const page = bench();
  for (let index = 0; index < 60; index++) await page.edit('you', 'h1', text(`v${index}`));
  for (let index = 0; index < 60; index++) await page.step('undo');
  expect(page.read()).toBe(PAGE);
  expect(page.history.getState().stack).toHaveLength(60);
});

test('the saves for a commit are joined through an undo out of order, and start again after an outside save', async () => {
  const page = bench(), saved = (before: string) => [expect.objectContaining({ file: expect.stringContaining('App.tsx'), before, after: page.read() })];
  await page.edit('you', 'h1', text('Mine'));
  await page.edit('agent', 'p', text('From the agent'));
  await page.step('undo');
  expect(page.history.savedDiffs()).toEqual(saved(PAGE));
  page.outside(code => code.replace('Foot', 'Theirs'));
  const theirs = page.read();
  await page.edit('you', 'h1', text('Again'));
  expect(page.history.savedDiffs()).toEqual(saved(theirs));
});

const style = (value: Record<string, string>): SourceChange => ({ type: 'style', value });

const CARD = '<h1 CLASS="p-2 text-sm">Title</h1>';
const ELEMENT_FILES = {
  'Page.tsx': `export const Page = () => (\n  <main>\n    ${CARD.replace('CLASS', 'className')}\n  </main>\n);\n`,
  'Page.vue': `<template>\n  <main>\n    ${CARD.replace('CLASS', 'class')}\n  </main>\n</template>\n`,
  'Page.svelte': `<main>\n  ${CARD.replace('CLASS', 'class')}\n</main>\n`,
  'Page.astro': `---\n---\n<main>\n  ${CARD.replace('CLASS', 'class')}\n</main>\n`,
  'page.html': `<main>\n  ${CARD.replace('CLASS', 'class')}\n</main>\n`,
};

describe('two changes to one element', () => {
  test.each(Object.entries(ELEMENT_FILES))('are undone one by one when they set different properties: %s', async (file, code) => {
    const page = bench({ [file]: code }, true);
    await page.edit('you', 'h1', style({ padding: '16px' }), file);
    await page.edit('agent', 'h1', style({ fontSize: '20px' }), file);
    await page.edit('agent', 'h1', text('From the agent'), file);
    const all = page.read(file);
    expect(all).not.toContain('p-2');
    await page.step('undo');
    const undone = page.read(file);
    expect(undone).toContain('p-2');
    expect(undone).toContain('From the agent');
    expect(undone).not.toContain('text-sm');
    await page.step('redo');
    expect(page.read(file)).toBe(all);
    // The other way round, one by one.
    const [, size, words] = page.history.getState().stack;
    await page.step({ undo: words.id });
    await page.step({ undo: size.id });
    await page.step('undo');
    expect(page.read(file)).toBe(code);
  });

  test.each(Object.entries(ELEMENT_FILES))('are refused when they set the same property: %s', async (file, code) => {
    const page = bench({ [file]: code }, true);
    await page.edit('you', 'h1', style({ padding: '16px' }), file);
    await page.edit('agent', 'h1', style({ padding: '32px' }), file);
    const before = page.read(file);
    await expect(page.step('undo')).rejects.toThrow(/UNDO_CONFLICT.*an agent/);
    expect(page.read(file)).toBe(before);
  });

  test.each(Object.entries(ELEMENT_FILES))('are undone one by one in inline styles, down to an element without any: %s', async (file, code) => {
    const page = bench({ [file]: code });
    await page.edit('you', 'h1', style({ color: 'red' }), file);
    await page.edit('agent', 'h1', style({ padding: '4px' }), file);
    await page.edit('agent', 'h1', { type: 'attribute', property: 'id', value: 'title' }, file);
    await page.step('undo');
    expect(page.read(file)).not.toContain('red');
    expect(page.read(file)).toMatch(/padding: "?4px/);
    expect(page.read(file)).toContain('id="title"');
    const [, padding, id] = page.history.getState().stack;
    await page.step({ undo: padding.id });
    await page.step({ undo: id.id });
    expect(page.read(file)).toBe(code);
  });
});

test('an undo that would leave a file Glide cannot read is refused', async () => {
  const page = bench({ 'App.tsx': 'export const App = () => (\n  <main>\n    <h1>Head</h1>\n  </main>\n);\n' });
  const [plain, wrapped] = ['    <h1>Head</h1>\n', '    <div>\n    <h1>Head</h1>\n    </div>\n'].map(rows => page.read().replace('    <h1>Head</h1>\n', rows));
  page.history.push({ description: 'Group', diffs: [{ file: 'App.tsx', before: plain, after: wrapped }] });
  // Another program split the group in two, so its first and last line do not belong together any more.
  page.outside(() => wrapped.replace('    </div>', '    </div><div id="b">\n    </div>'));
  const now = page.read();
  await expect(page.step('undo')).rejects.toThrow('UNDO_CONFLICT');
  expect(page.read()).toBe(now);
});

test.each(Object.entries(ELEMENT_FILES).flatMap(([file, code]) => [true, false].map(tailwind => [file, tailwind ? 'classes' : 'inline styles', code] as const)))(
  'undoing all of yours leaves what the agent alone would have written: %s, %s', async (file, format, code) => {
    let seed = 11;
    const random = (limit: number) => { seed = (seed * 48271) % 2147483647; return seed % limit; };
    const changes: Record<'you' | 'agent', ((n: number) => SourceChange)[]> = {
      you: [n => style({ padding: `${n * 4}px` }), n => style({ color: `#0000${n}0` }), n => ({ type: 'attribute', property: 'id', value: `id${n}` })],
      agent: [n => style({ fontSize: `${n + 10}px` }), n => style({ marginTop: `${n * 4}px` }), n => ({ type: 'attribute', property: 'title', value: `t${n}` }), n => text(`Text ${n}`)],
    };
    /** The words of the element in any order, because an undo and a redo may put a class back somewhere else. */
    const words = (page: ReturnType<typeof bench>) => /<h1[\s\S]*<\/h1>/.exec(page.read(file))![0].match(/[^\s;,"'{}<>]+/g)!.sort();
    for (let round = 0; round < 1; round++) {
      const page = bench({ [file]: code }, format === 'classes'), alone = bench({ [file]: code }, format === 'classes');
      let mine = 0;
      for (let n = 1; n < 10; n++) {
        const who = random(2) ? 'you' : 'agent', change = changes[who][random(changes[who].length)](n);
        await page.edit(who, 'h1', change, file);
        if (who === 'agent') await alone.edit(who, 'h1', change, file);
        else mine++;
      }
      const end = page.read(file);
      for (let n = 0; n < mine; n++) await page.step('undo');
      expect(words(page)).toEqual(words(alone));
      for (let n = 0; n < mine; n++) await page.step('redo');
      expect(page.read(file)).toBe(end);
    }
  }, 20_000);

describe('mergeChange', () => {
  const merge = (base: string, ours: string, theirs: string, file = 'list.css') => mergeChange(file, base, ours, theirs, defaultTailwindTheme);
  const list = 'a\nb\nc\nd\ne\n';
  test.each([
    ['nothing else changed', list, 'a\nB\nc\nd\ne\n', list, 'a\nB\nc\nd\ne\n'],
    ['a line above and one below changed', list, 'a\nb\nC\nd\ne\n', 'A\nx\nb\nc\nd\n', 'A\nx\nb\nC\nd\n'],
    ['a line goes back in between two others that changed', list, 'a\nb\nnew\nc\nd\ne\n', 'A\nb\nc\nD\ne\n', 'A\nb\nnew\nc\nD\ne\n'],
    ['a line is taken out next to a new one', list, 'a\nb\nd\ne\n', 'a\nb\nc\nnew\nd\ne\n', 'a\nb\nnew\nd\ne\n'],
    ['the same change was already made', list, 'a\nB\nc\nd\ne\n', 'a\nB\nc\nd\ne\n', 'a\nB\nc\nd\ne\n'],
  ])('%s', (_name, base, ours, theirs, merged) => { expect(merge(base, ours, theirs)).toBe(merged); });

  test.each([
    ['the same line changed', list, 'a\nB\nc\nd\ne\n', 'a\nx\nc\nd\ne\n'],
    ['both put a line in the same place', list, 'a\nb\nours\nc\nd\ne\n', 'a\nb\ntheirs\nc\nd\ne\n'],
    ['a line was added inside the lines that go', list, 'a\ne\n', 'a\nb\nc\nnew\nd\ne\n'],
    ['one of two equal lines goes and the other changed', 'a\nb\nb\nc\n', 'a\nb\nc\n', 'a\nb\nB\nc\n'],
  ])('is refused when %s', (_name, base, ours, theirs) => { expect(merge(base, ours, theirs)).toBeNull(); });

  /** One element in a component, which is all on one line. */
  const jsx = (tag: string) => `const A = () => ${tag};\n`;
  test.each([
    ['its tag and its text', '<b id="x">new</b>', '<b>new</b>', '<b id="x">other</b>', '<b>other</b>'],
    ['two attributes', '<a href="/new" id="x">t</a>', '<a href="/old" id="x">t</a>', '<a href="/new" id="y" title="t">t</a>', '<a href="/old" id="y" title="t">t</a>'],
    ['an attribute goes back to its place', '<a id="x">t</a>', '<a href="/" id="x">t</a>', '<a id="x" title="t">t</a>', '<a href="/" id="x" title="t">t</a>'],
    ['the other wrote the tag on more lines', '<b id="new">t</b>', '<b id="old">t</b>', '<b\n  id="new"\n  title="t">t</b>', '<b\n  id="old"\n  title="t">t</b>'],
    ['two classes', '<b className="p-4 text-sm">t</b>', '<b className="p-2 text-sm">t</b>', '<b className="p-4 text-xl font-bold">t</b>', '<b className="p-2 text-xl font-bold">t</b>'],
    ['a size and a color of the text', '<b className="text-xl">t</b>', '<b className="text-sm">t</b>', '<b className="text-xl text-red-500">t</b>', '<b className="text-sm text-red-500">t</b>'],
    ['one class at two widths', '<b className="p-4">t</b>', '<b className="p-2">t</b>', '<b className="p-4 md:p-8">t</b>', '<b className="p-2 md:p-8">t</b>'],
    ['the first class goes', '<b className="p-4 a">t</b>', '<b className="a">t</b>', '<b className="p-4 a b">t</b>', '<b className="a b">t</b>'],
    ['all classes were ours', '<b className="p-4">t</b>', '<b>t</b>', '<b className="p-4 a">t</b>', '<b className="a">t</b>'],
    ['two inline styles', '<b style={{ color: "red", top: 1 }}>t</b>', '<b style={{ top: 1 }}>t</b>', '<b style={{ color: "red", top: 2 }}>t</b>', '<b style={{ top: 2 }}>t</b>'],
    ['a style with a comma and a brace in its value', '<b style={{ font: "a, }", top: 1 }}>t</b>', '<b style={{ font: "b, }", top: 1 }}>t</b>', '<b style={{ font: "a, }", top: 2 }}>t</b>', '<b style={{ font: "b, }", top: 2 }}>t</b>'],
    ['a handler with an arrow in it', '<b onClick={() => a > 1} id="x">t</b>', '<b onClick={() => a > 1} id="y">t</b>', '<b onClick={() => a > 1} id="x" title="t">t</b>', '<b onClick={() => a > 1} id="y" title="t">t</b>'],
    ['a class that both replaced in the same way', '<b className="p-4">t</b>', '<b className="p-2 a">t</b>', '<b className="p-2 b">t</b>', '<b className="p-2 a b">t</b>'],
    ['classes in the strings of an expression', '<b className={cn("p-4 a", on && \'b\')}>t</b>', '<b className={cn("a", on && \'b\')}>t</b>',
      '<b className={cn("p-4 a italic", on && \'c\')}>t</b>', '<b className={cn("a italic", on && \'c\')}>t</b>'],
    ['the classes of two strings that never apply together', '<b className={on ? "p-4" : off ? "a" : "p-1"}>t</b>', '<b className={on ? "p-2" : off ? "a" : "p-1"}>t</b>',
      '<b className={on ? "p-4" : off ? "p-3" : "p-8"}>t</b>', '<b className={on ? "p-2" : off ? "p-3" : "p-8"}>t</b>'],
    ['two styles that both set the same way', '<b style={{ padding: 4 }}>t</b>', '<b style={{ padding: 2, paddingTop: 1, color: "red" }}>t</b>',
      '<b style={{ padding: 2, paddingTop: 1, top: 1 }}>t</b>', '<b style={{ padding: 2, paddingTop: 1, color: "red", top: 1 }}>t</b>'],
    ['its tag over more lines', '<b\n  id="x"\n  className="p-4"\n>t</b>', '<b\n  id="x"\n  className="p-2"\n>t</b>',
      '<b\n  id="y"\n  className="p-4"\n  title="t"\n>t</b>', '<b\n  id="y"\n  className="p-2"\n  title="t"\n>t</b>'],
    ['the tag around it, which is another one now', '<main\n  id="x"\n>\n  <b\n    className="p-4">t</b>\n</main>', '<main\n  id="x"\n>\n  <b\n    className="p-2">t</b>\n</main>',
      '<section\n  id="x"\n>\n  <b\n    className="p-4">t</b>\n</section>', '<section\n  id="x"\n>\n  <b\n    className="p-2">t</b>\n</section>'],
    ['an equal one is put before it, below a tag over more lines', '<main\n  id="x"\n>\n  <b>One</b>\n  <b className="p-4">Two</b>\n</main>',
      '<main\n  id="x"\n>\n  <b>One</b>\n  <b className="p-2">Two</b>\n</main>', '<main\n  id="x"\n>\n  <b>One</b>\n  <b className="p-4">New</b>\n  <b className="p-4">Two</b>\n</main>',
      '<main\n  id="x"\n>\n  <b>One</b>\n  <b className="p-4">New</b>\n  <b className="p-2">Two</b>\n</main>'],
    ['it stands in a property of another one', '<Page\n  main={\n    <div>\n      <b>new</b>\n      <i>t</i>\n    </div>\n  }\n/>',
      '<Page\n  main={\n    <div>\n      <b>old</b>\n      <i>t</i>\n    </div>\n  }\n/>', '<Sheet\n  main={\n    <div>\n      <b>new</b>\n      <i>other</i>\n    </div>\n  }\n/>',
      '<Sheet\n  main={\n    <div>\n      <b>old</b>\n      <i>other</i>\n    </div>\n  }\n/>'],
  ])('one element, %s', (_name, base, ours, theirs, merged) => {
    expect(merge(jsx(base), jsx(ours), jsx(theirs), 'A.tsx')).toBe(jsx(merged));
  });

  test.each([
    ['the same text', '<b>new</b>', '<b>old</b>', '<b>other</b>'],
    ['the same attribute', '<b id="new">t</b>', '<b id="old">t</b>', '<b id="other">t</b>'],
    ['an attribute that the other removed', '<b id="new">t</b>', '<b id="old">t</b>', '<b>t</b>'],
    ['another tag', '<b id="new">t</b>', '<b id="old">t</b>', '<i id="new">t</i>'],
    ['the class that ours replaced', '<b className="p-4">t</b>', '<b className="p-2">t</b>', '<b className="p-8">t</b>'],
    ['the class that ours added', '<b className="a p-4">t</b>', '<b className="a">t</b>', '<b className="a p-8">t</b>'],
    ['the class that ours replaced and the other removed', '<b className="a p-4">t</b>', '<b className="a p-2">t</b>', '<b className="a">t</b>'],
    ['two colors, at the two ends of the list', '<b className="a b">t</b>', '<b className="text-red-500 a b">t</b>', '<b className="a b text-blue-500">t</b>'],
    ['two classes Glide has no name for', '<b className="a">t</b>', '<b className="grid-cols-2 a">t</b>', '<b className="a grid-cols-4">t</b>'],
    ['the same inline style', '<b style={{ top: 1 }}>t</b>', '<b style={{ top: 2 }}>t</b>', '<b style={{ top: 3 }}>t</b>'],
    ['the tag, and an attribute is there twice', '<b id="1" id="2">t</b>', '<b id="3" id="2">t</b>', '<b id="1" id="2" title="x">t</b>'],
    ['a style object with a comment, which could swallow a style', '<b style={{ top: 1 // big\n, left: 1 }}>t</b>',
      '<b style={{ top: 1 // big\n, left: 1, right: 2 }}>t</b>', '<b style={{ top: 3 // big\n }}>t</b>'],
    ['the same class in an expression', '<b className={cn("p-4", on)}>t</b>', '<b className={cn("p-2", on)}>t</b>', '<b className={cn("p-8", on)}>t</b>'],
    ['a string in an expression that ours added', '<b className={cn("a", on)}>t</b>', '<b className={cn(on)}>t</b>', '<b className={cn("a b", on)}>t</b>'],
    ['a class in one string and one for the same property in another', '<b className={cn("p-4", on && "text-sm")}>t</b>', '<b className={cn("p-2", on && "text-sm")}>t</b>',
      '<b className={cn("p-4", on && "p-8 text-sm")}>t</b>'],
    ['a class that two alternatives are added to, and one of them', '<b className={(on ? "a" : "b") + " p-4"}>t</b>', '<b className={(on ? "a" : "b") + " p-2"}>t</b>',
      '<b className={(on ? "a p-8" : "b") + " p-4"}>t</b>'],
    ['the tag, and each attribute has its own line', '<b\n  id="x"\n  className="p-4"\n>t</b>', '<b\n  id="x"\n  className="p-2"\n>t</b>', '<i\n  id="x"\n  className="p-4"\n>t</i>'],
    ['one style, and each has its own line', '<b style={{\n  paddingTop: 1,\n  top: 1,\n  left: 1\n}}>t</b>', '<b style={{\n  paddingTop: 2,\n  top: 1,\n  left: 1\n}}>t</b>',
      '<b style={{\n  paddingTop: 1,\n  top: 1,\n  left: 1,\n  padding: 8\n}}>t</b>'],
    ['a style and what is spread over it', '<b style={{ top: 1 }}>t</b>', '<b style={{ top: 2 }}>t</b>', '<b style={{ top: 1, ...big }}>t</b>'],
    ['an expression, and not only its classes', '<b className={cn("p-4", on)}>t</b>', '<b className={cn("p-2", on)}>t</b>', '<b className={cn("p-4", off)}>t</b>'],
  ])('one element is refused when both changed %s', (_name, base, ours, theirs) => {
    expect(merge(jsx(base), jsx(ours), jsx(theirs), 'A.tsx')).toBeNull();
  });

  test('two inline styles compete when one sets a part of the other', () => {
    const compete = (pair: string) => {
      const [a, b] = pair.split(' ');
      const both = ([mine, other]: string[], html: boolean) => {
        const element = (...values: [string, number][]) => (html ? `<b style="${values.map(([name, value]) => `${name}: ${value}`).join('; ')}">t</b>\n`
          : jsx(`<b style={{ ${values.map(([name, value]) => `${/-/.test(name) ? `'${name}'` : name}: ${value}`).join(', ')} }}>t</b>`));
        return merge(element([mine, 1]), element([mine, 2]), element([mine, 1], [other, 1]), html ? 'a.html' : 'A.tsx') === null;
      };
      return [[a, b], [b, a]].map(names => both(names, a.includes('-') && !a.startsWith('--')));
    };
    for (const pair of ['padding paddingTop', 'paddingInline paddingLeft', 'paddingBlockStart paddingTop', 'inset left', 'insetBlock bottom', 'margin marginInlineEnd',
      'border borderColor', 'borderTop borderWidth', 'borderTopColor borderColor', 'border borderImage', 'borderRadius borderTopLeftRadius', 'background backgroundColor',
      'font lineHeight', 'font fontSize', 'flex flexGrow', 'flexFlow flexWrap', 'gap rowGap', 'overflow overflowX', 'gridArea gridRowStart', 'grid gridTemplateColumns',
      'placeItems alignItems', 'columns columnCount', 'transition transitionDuration', 'all color', 'WebkitMask maskImage', 'inlineSize width', 'gridGap rowGap', 'marginInlineStart marginInline', 'marginInlineEnd marginLeft', 'borderStartStartRadius borderTopLeftRadius', 'borderStartStartRadius borderRadius', 'padding-top padding', 'border-left border-style']) {
      expect(compete(pair), pair).toEqual([true, true]);
    }
    for (const pair of ['paddingTop margin', 'paddingTop paddingBottom', 'paddingInline paddingTop', 'top left', 'width borderWidth', 'color borderColor', 'border borderRadius',
      'borderTop borderLeftColor', 'borderTopWidth borderTopColor', 'borderTopLeftRadius borderTopRightRadius', 'marginInlineStart marginInlineEnd', 'insetBlockStart insetBlockEnd', 'borderInlineStartWidth borderInlineEndWidth', 'marginInlineStart marginBlockStart', 'borderStartStartRadius borderEndEndRadius', 'borderTop borderTopLeftRadius', 'flex flexDirection', 'flexFlow flexGrow', 'fontSize lineHeight',
      'overflow overflowWrap', 'transform transformOrigin', 'outline outlineOffset', 'rowGap columnGap', 'color colorScheme', 'all --brand', '--a --a-b', 'padding-top margin']) {
      expect(compete(pair), pair).toEqual([false, false]);
    }
  });
});

test('two classes compete when they set the same property, or a part of it, at the same width and in the same state', () => {
  const theme = { ...defaultTailwindTheme(), version: 4 as const };
  const compete = (pair: string) => { const [a, b] = pair.split(' '); return [setSameProperty(a, b, theme), setSameProperty(b, a, theme)]; };
  for (const pair of ['p-2 p-8', 'px-4 p-2', 'pt-4 py-2', '-mx-1 m-2', 'size-4 w-4', 'gap-x-2 gap-4', 'inset-0 top-0', 'inset-x-0 left-2',
    'rounded-t-lg rounded', 'rounded-t-lg rounded-tl-sm', 'rounded-s-lg rounded-tl-sm', 'rounded-s-lg rounded-ss-sm', 'rounded-e-lg rounded-se-sm', 'rounded-e-lg rounded', 'rounded-full rounded-br-lg', 'border-t border', 'md:hover:p-2 hover:md:p-4',
    'grid-cols-2 grid-cols-4', 'flex hidden', 'md:hidden md:table-cell', 'inline-table contents', 'italic not-italic', 'underline no-underline', 'uppercase normal-case',
    'visible invisible', 'antialiased subpixel-antialiased', 'truncate whitespace-normal', 'truncate overflow-auto']) {
    expect(compete(pair), pair).toEqual([true, true]);
  }
  for (const pair of ['pt-4 pb-2', 'px-4 py-2', 'gap-x-2 gap-y-4', 'inset-x-0 top-0', 'w-4 h-4', 'w-4 min-w-4', 'text-sm text-red-500', 'font-bold font-sans',
    'border-2 border-red-500', 'flex flex-col', 'flex-col hidden', 'flex flex-1', 'grid grid-cols-2', 'table table-auto', 'underline uppercase', 'md:p-2 p-4', 'hover:p-2 focus:p-2',
    'rounded-s-lg rounded-e-lg', 'rounded-ss-lg rounded-es-lg', 'rounded-s-lg rounded-ee-sm', 'rounded-tl-lg rounded-br-lg', 'rounded-t-lg rounded-b-lg', 'rounded-l-lg rounded-tr-sm', 'truncate text-sm', 'flex md:hidden']) {
    expect(compete(pair), pair).toEqual([false, false]);
  }
});
