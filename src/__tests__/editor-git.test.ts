import { afterAll, afterEach, expect, test, vi } from 'vitest';
import nodeFs, * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import childProcess, { execFileSync } from 'node:child_process';
import { syncBuiltinESMExports } from 'node:module';
import { HistoryStore } from '../../packages/server/src/history-manager.js';
import { ProjectPaths } from '../../packages/core/src/project-paths.js';
import { dispatchGlideWsMessage } from '../../packages/server/src/ws-protocol.js';
import { checkBranchName, finalizeEditorChanges, githubCompareUrl, publishBranch } from '../../packages/server/src/editor-git.js';
const roots: string[] = [];
afterEach(() => { for (const root of roots.splice(0)) fs.rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 }); });
let template = '';
afterAll(() => fs.rmSync(template, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 }));
function fixture() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'glide-git-')); roots.push(root);
  const git = (...args: string[]) => execFileSync('git', args, { cwd: root, encoding: 'utf8', windowsHide: true });
  const write = (file: string, value: string) => fs.writeFileSync(path.join(root, file), value);
  // Each test gets a copy of the first repository, because every git command takes a while on Windows.
  if (template) fs.cpSync(template, root, { recursive: true });
  else {
    git('init'); git('config', 'user.email', 'test@example.invalid'); git('config', 'user.name', 'Test'); git('config', 'core.autocrlf', 'false');
    write('App.tsx', 'before'); write('Other.tsx', 'other'); git('add', '.'); git('commit', '-m', 'initial');
    template = fs.mkdtempSync(path.join(os.tmpdir(), 'glide-git-'));
    fs.cpSync(root, template, { recursive: true });
  }
  return { root, git, write, diffs: [{ file: 'App.tsx', before: 'before', after: 'after', texts: new Set<string>() }] };
}
test('finalizes owned files while preserving unrelated staged and unstaged content', () => {
  const f = fixture(); f.write('App.tsx', 'after'); f.write('Other.tsx', 'staged'); f.git('add', 'Other.tsx'); f.write('Other.tsx', 'unstaged');
  finalizeEditorChanges(f.root, f.diffs, 'editor change');
  expect(f.git('show', 'HEAD:App.tsx')).toBe('after');
  expect(f.git('show', 'HEAD:Other.tsx')).toBe('other');
  expect(f.git('show', ':Other.tsx')).toBe('staged');
  expect(fs.readFileSync(path.join(f.root, 'Other.tsx'), 'utf8')).toBe('unstaged');
}, 15000);
test.each(['staged', 'external', 'preexisting'])('refuses %s changes in an owned file without changing the index or HEAD', kind => {
  const f = fixture(); f.write('App.tsx', 'after');
  if (kind === 'staged') f.git('add', 'App.tsx');
  if (kind === 'external') f.write('App.tsx', 'outside');
  if (kind === 'preexisting') f.diffs[0].before = 'uncommitted work';
  const head = f.git('rev-parse', 'HEAD'), index = f.git('show', ':App.tsx');
  expect(() => finalizeEditorChanges(f.root, f.diffs, 'bad')).toThrow('GIT_CONFLICT');
  expect(f.git('rev-parse', 'HEAD')).toBe(head); expect(f.git('show', ':App.tsx')).toBe(index);
  // What is refused does not get into git in any way.
  if (kind === 'external') expect(() => f.git('cat-file', '-e', f.git('hash-object', 'App.tsx').trim())).toThrow();
}, 15000);

/** A history with its project, where `save` is a change by Glide and `f.write` one by another program. */
function project() {
  const f = fixture(), history = new HistoryStore(f.root), head = () => f.git('rev-parse', 'HEAD');
  const save = (file: string, after: string) => {
    history.push({ description: 'Edit', diffs: [{ file, before: fs.readFileSync(path.join(f.root, file), 'utf8'), after }] });
    f.write(file, after);
  };
  const byHand = (file: string) => { f.git('commit', '-m', 'by hand', '--', file); };
  const finalize = () => finalizeEditorChanges(f.root, history.savedDiffs(), 'editor change');
  const committed = () => f.git('show', '--format=', '--name-only', 'HEAD').trim();
  const hook = (script: string, name = 'pre-commit') => fs.writeFileSync(path.join(f.root, '.git/hooks', name), `#!/bin/sh\n${script}\n`, { mode: 0o755 });
  return { f, history, head, save, byHand, finalize, committed, hook };
}

test('work that was committed by hand does not stand in the way of later changes', () => {
  const { f, head, save, byHand, finalize, committed } = project();
  save('App.tsx', 'glide'); f.write('App.tsx', 'outside'); save('App.tsx', 'outside and glide');
  const start = head();
  expect(finalize).toThrow('GIT_CONFLICT');
  expect(head()).toBe(start);

  byHand('App.tsx');
  expect(finalize).toThrow('GIT_CONFLICT: No editor-owned changes to commit.');
  save('Other.tsx', 'glide');
  finalize();
  expect(committed()).toBe('Other.tsx');

  // A change after that commit goes out alone, also one that puts an earlier text back.
  save('App.tsx', 'more'); save('App.tsx', 'outside and glide'); save('App.tsx', 'outside');
  finalize();
  expect(f.git('show', 'HEAD:App.tsx')).toBe('outside');
}, 30000);

test('changes that cancel each other out leave nothing to commit, in a file with other work and in one that is not in git', () => {
  const { f, save, finalize, committed } = project();
  f.write('App.tsx', 'work'); save('App.tsx', 'glide'); save('App.tsx', 'work');
  f.write('New.tsx', 'new'); save('New.tsx', 'glide'); save('New.tsx', 'new');
  save('Other.tsx', 'also');
  finalize();
  expect(committed()).toBe('Other.tsx');
}, 30000);

test('a file leaves nothing to commit when its work is in a commit with what others did since, or its deletion is', () => {
  const { f, save, byHand, finalize } = project();
  save('App.tsx', 'glide'); f.write('App.tsx', 'glide and others'); byHand('App.tsx');
  save('Other.tsx', 'glide'); fs.rmSync(path.join(f.root, 'Other.tsx')); byHand('Other.tsx');
  expect(finalize).toThrow('GIT_CONFLICT: No editor-owned changes to commit.');
}, 30000);

test('nothing goes out while a file has work by Glide that is not committed, also when that file was deleted', () => {
  const { f, head, save, byHand, finalize } = project();
  // Glide took back what was committed by hand, and then someone else went on.
  save('App.tsx', 'glide'); byHand('App.tsx'); save('App.tsx', 'before'); f.write('App.tsx', 'work by others');
  save('Other.tsx', 'next');
  const start = head();
  expect(finalize).toThrow('GIT_CONFLICT');
  fs.rmSync(path.join(f.root, 'App.tsx'));
  expect(finalize).toThrow('GIT_CONFLICT: App.tsx was deleted');
  f.git('rm', '-q', '--cached', 'App.tsx');
  expect(finalize).toThrow('GIT_CONFLICT: App.tsx was deleted');
  expect(head()).toBe(start);

  // A deletion that is committed leaves nothing of it.
  f.git('commit', '-m', 'deleted');
  finalize();
  expect(f.git('show', 'HEAD:Other.tsx')).toBe('next');
}, 30000);

test.each([['its work is committed', false], ['Glide changed it back', true]])(
  'nothing goes out while the deletion of a file is not committed, also when %s', (_, back) => {
    const { f, head, save, byHand, finalize } = project();
    if (back) f.write('App.tsx', 'work');
    save('App.tsx', 'glide');
    if (back) save('App.tsx', 'work'); else byHand('App.tsx');
    fs.rmSync(path.join(f.root, 'App.tsx'));
    save('Other.tsx', 'next');
    const start = head();
    expect(finalize).toThrow('GIT_CONFLICT: App.tsx was deleted');
    expect(head()).toBe(start);
  }, 30000);

/** Does this right before the commit, when Glide has checked everything. */
function atCommit(act: () => void) {
  const run = childProcess.execFileSync, spy = vi.spyOn(childProcess, 'execFileSync').mockImplementation(((file: string, args: string[], options: object) => {
    if (args.includes('commit')) { spy.mockRestore(); syncBuiltinESMExports(); act(); }
    return run(file, args, options);
  }) as typeof run);
  syncBuiltinESMExports();
}

test('what another program saves while Glide commits stays out of the commit, and what a hook changes goes in', () => {
  const { f, finalize, save, hook } = project();
  f.git('update-index', '--chmod=+x', 'App.tsx'); f.git('commit', '-m', 'mode');
  save('App.tsx', 'after');
  hook('echo not today >&2; exit 1');
  expect(finalize).toThrow(/^Command failed: git commit .*\snot today/);
  expect(f.git('status', '--porcelain')).toBe(' M App.tsx\n');
  hook('printf formatted > Other.tsx; git add Other.tsx');
  atCommit(() => f.write('App.tsx', 'after, and work by others'));
  finalize();
  expect([f.git('show', 'HEAD:App.tsx'), f.git('show', 'HEAD:Other.tsx')]).toEqual(['after', 'formatted']);
  expect(f.git('ls-tree', 'HEAD', 'App.tsx')).toMatch(/^100755 /);
  expect(f.git('diff', '--name-only', '--', 'App.tsx')).toBe('App.tsx\n');
  expect(f.git('diff', '--cached', '--name-only', '--', 'App.tsx')).toBe('');
}, 15000);

test('a change that git only sees by reading the file is not lost from its sight', () => {
  const { f, finalize, save } = project(), other = path.join(f.root, 'Other.tsx'), at = 1_700_000_000;
  f.git('config', 'core.trustctime', 'false');
  fs.utimesSync(other, at, at); f.git('update-index', '--refresh');
  f.write('Other.tsx', 'OTHER');
  for (const file of [other, path.join(f.root, '.git/index')]) fs.utimesSync(file, at, at);
  save('App.tsx', 'after');
  finalize();
  expect(f.git('diff', '--name-only')).toBe('Other.tsx\n');
}, 15000);

test('nobody can stage while Glide commits, and a commit that did not ask for the lock stays', () => {
  const { f, finalize, save } = project();
  save('App.tsx', 'after');
  atCommit(() => {
    f.write('App.tsx', 'newer');
    expect(() => f.git('add', 'App.tsx')).toThrow('index.lock');
    expect(f.git('diff', '--cached', '--name-only')).toBe('');
    f.write('App.tsx', 'after');
    f.git('update-ref', 'HEAD', f.git('commit-tree', 'HEAD^{tree}', '-p', 'HEAD', '-m', 'theirs').trim());
  });
  expect(finalize).toThrow('GIT_CONFLICT: Someone else made a commit at the same moment. Try again.');
  expect(f.git('log', '--format=%s')).toBe('theirs\ninitial\n');
  expect(f.git('status', '--porcelain')).toBe(' M App.tsx\n');
  f.write('.git/index.lock', '');
  expect(finalize).toThrow('GIT_CONFLICT: Another git command is running in this project. Try again.');
  expect(fs.existsSync(path.join(f.root, '.git/index.lock'))).toBe(true);
  fs.rmSync(path.join(f.root, '.git/index.lock'));
  finalize();
  expect(f.git('log', '--format=%s')).toBe('editor change\ntheirs\ninitial\n');
}, 30000);

test('a file whose mode is staged is refused, as its new text could not go into the index', () => {
  const { f, finalize, head, save } = project(), before = head();
  f.git('update-index', '--chmod=+x', 'App.tsx');
  const staged = f.git('ls-files', '-s');
  save('App.tsx', 'after');
  expect(finalize).toThrow('GIT_CONFLICT: Preserve existing work in this file by committing manually.');
  expect([head(), f.git('ls-files', '-s')]).toEqual([before, staged]);
});

/** Runs `act` with another version of this function of `fs`. */
function withFs<K extends 'renameSync' | 'copyFileSync'>(name: K, other: (original: typeof fs[K]) => typeof fs[K], act: () => void) {
  const mocked = other(nodeFs[name]), spy = vi.spyOn(nodeFs, name).mockImplementation(mocked as never);
  syncBuiltinESMExports();
  try { act(); } finally { spy.mockRestore(); syncBuiltinESMExports(); }
}

test('the lock is there before Glide reads the index, and one that someone else takes after the commit stays', () => {
  const { f, finalize, save } = project(), lock = path.join(f.root, '.git/index.lock');
  f.write('Other.tsx', 'mine'); f.git('add', 'Other.tsx');
  save('App.tsx', 'after');
  withFs('copyFileSync', copy => (from, to, mode) => {
    expect(() => f.git('reset', '-q')).toThrow('index.lock');
    copy(from, to, mode);
  }, () => withFs('renameSync', rename => (from, to) => { rename(from, to); fs.writeFileSync(lock, 'theirs'); }, finalize));
  expect(fs.readFileSync(lock, 'utf8')).toBe('theirs');
  expect(f.git('show', ':Other.tsx')).toBe('mine');
}, 15000);

test('a commit that cannot get into the index is taken back', () => {
  const { f, finalize, head, save } = project(), before = head();
  save('App.tsx', 'after');
  withFs('renameSync', () => () => { throw new Error('Disk full'); }, () => expect(finalize).toThrow('Disk full'));
  expect([head(), f.git('status', '--porcelain')]).toEqual([before, ' M App.tsx\n']);
  finalize();
  expect(f.git('status', '--porcelain')).toBe('');
}, 15000);

test('a commit that cannot get into the index is named when a hook made one after it, and History stays', async () => {
  const { f, history, save, hook } = project(), sent: any[] = [];
  f.write('Other.tsx', 'mine'); f.git('add', 'Other.tsx');
  hook('[ -f .git/once ] && exit; touch .git/once; git commit -q --allow-empty -m hook', 'post-commit');
  save('App.tsx', 'after');
  const ctx = { projectPaths: new ProjectPaths(f.root), history, broadcast() {} } as never, ws = { readyState: 1, send: (data: string) => sent.push(JSON.parse(data)) } as never;
  let answered: Promise<void> | undefined;
  withFs('renameSync', () => () => { throw new Error('Disk full'); }, () => { answered = dispatchGlideWsMessage(ws, { type: 'git-branch-finalize', commitMessage: 'editor change' }, ctx); });
  await answered;
  expect(f.git('log', '--format=%s')).toBe('hook\neditor change\ninitial\n');
  expect(sent).toMatchObject([{ type: 'git-status', action: 'finalize', success: false, error: expect.stringContaining(`GIT_CONFLICT: Glide made the commit ${f.git('rev-parse', 'HEAD^').trim()}, and there is a newer one`) }]);
  expect(sent[0].error).toMatch(/"git status".* The error was: Disk full$/);
  expect(history.getState().stack).toHaveLength(1);
  expect(f.git('show', ':Other.tsx')).toBe('mine');
}, 15000);

test('a commit that a hook makes after the one by Glide stays, and so does what someone staged in a file that a hook changed', () => {
  const { f, finalize, save, hook } = project();
  f.write('New.tsx', 'new'); f.git('add', '.'); f.git('commit', '-m', 'new');
  save('App.tsx', 'after');
  f.write('Other.tsx', 'mine'); f.git('add', 'Other.tsx');
  hook('printf formatted > Other.tsx; git add Other.tsx');
  hook('[ -f .git/once ] && exit; touch .git/once; git rm -q New.tsx; git commit -q -m hook', 'post-commit');
  expect(finalize()).toBe(f.git('rev-parse', 'HEAD^').trim());
  expect(f.git('log', '--format=%s')).toBe('hook\neditor change\nnew\ninitial\n');
  expect(f.git('show', 'HEAD:Other.tsx')).toBe('formatted');
  expect([f.git('show', ':Other.tsx'), f.git('diff', '--cached', '--name-only')]).toEqual(['mine', 'Other.tsx\n']);
}, 30000);

test('what a hook stages after the commit waits for the next one, as it does with git itself', () => {
  const { f, finalize, committed, save, hook } = project();
  save('App.tsx', 'after');
  hook('printf next > Next.tsx; git add Next.tsx; git rm -q --cached Other.tsx', 'post-commit');
  finalize();
  expect(committed()).toBe('App.tsx');
  expect(f.git('diff', '--cached', '--name-status')).toBe('A\tNext.tsx\nD\tOther.tsx\n');
  expect(f.git('show', ':Next.tsx')).toBe('next');
}, 15000);

test.each([
  ['a file into a folder', 'Part.tsx', 'Part.tsx/Child.tsx'],
  ['a folder into a file', 'Part.tsx/Child.tsx', 'Part.tsx'],
])('what someone staged stays when a hook turns %s', (_, staged, made) => {
  const { f, finalize, save, hook } = project();
  fs.mkdirSync(path.dirname(path.join(f.root, staged)), { recursive: true });
  f.write(staged, 'old'); f.git('add', '.'); f.git('commit', '-m', 'part');
  save('App.tsx', 'after');
  f.write(staged, 'mine'); f.git('add', staged);
  hook(`rm -r Part.tsx; mkdir -p "$(dirname ${made})"; printf hook > ${made}; git add -A .`, 'post-commit');
  finalize();
  expect(f.git('diff', '--cached', '--name-status')).toBe(`M\t${staged}\n`);
  expect(f.git('show', `:${staged}`)).toBe('mine');
}, 30000);

test.each(['\n', '\r\n'])('nothing more is committed while the index has an older text by Glide than the last commit (%j)', eol => {
  const { f, finalize, committed, save, hook } = project();
  // Git keeps a file with Windows line endings with Unix ones then, and gives it back with those.
  f.git('config', 'core.autocrlf', 'input');
  f.write('App.tsx', `before${eol}`); f.git('commit', '-qam', 'line endings');
  hook('[ -f .git/once ] && exit; touch .git/once; git commit -q --allow-empty -m hook', 'post-commit');
  save('App.tsx', `after${eol}`);
  withFs('renameSync', () => () => { throw new Error('Disk full'); }, () => expect(finalize).toThrow('and there is a newer one'));
  save('Other.tsx', 'glide');
  expect(finalize).toThrow('GIT_CONFLICT: Git\'s index has an older version of App.tsx than the last commit.');
  f.git('restore', '--staged', 'App.tsx');
  // What someone staged there is not by Glide, and waits for their own commit.
  f.write('App.tsx', 'mine'); f.git('add', 'App.tsx');
  finalize();
  expect([committed(), f.git('show', ':App.tsx')]).toEqual(['Other.tsx', 'mine']);
}, 30000);

test.each([['before\r\n', 'after\n'], ['after\r\n', 'after\n'], ['before\r\n', 'after']])('a staged change of line endings does not hold up other files when git keeps them as they are (%j, %j)', (staged, after) => {
  const { f, finalize, committed, save } = project();
  f.write('App.tsx', 'before\n'); f.git('commit', '-qam', 'line endings');
  save('App.tsx', after); f.git('commit', '-qam', 'by hand');
  f.write('App.tsx', staged); f.git('add', 'App.tsx');
  save('Other.tsx', 'glide');
  finalize();
  expect([committed(), f.git('show', ':App.tsx')]).toEqual(['Other.tsx', staged]);
}, 15000);

test.each(['after', 'after\n'])('a filter of the project only gets text that a source file had (%j)', after => {
  const { f, finalize, committed, save } = project();
  f.write('.git/info/attributes', '*.tsx filter=strict\n');
  f.git('config', 'filter.strict.clean', "perl -0777 -ne 'exit 1 if !/\\S/ || /\\n\\r?\\n\\z/; print'"); f.git('config', 'filter.strict.smudge', 'cat'); f.git('config', 'filter.strict.required', 'true');
  save('App.tsx', after); f.git('commit', '-qam', 'by hand');
  f.write('App.tsx', 'mine'); f.git('add', 'App.tsx');
  save('Other.tsx', 'glide');
  finalize();
  expect([committed(), f.git('show', ':App.tsx')]).toEqual(['Other.tsx', 'mine']);
}, 15000);

test('the error says that there is a commit when git fails after it made one', () => {
  const { f, finalize, head, save, hook } = project(), before = head().trim();
  save('App.tsx', 'after');
  // Git does not find the parent of this commit any more, so Glide cannot tell whose work is below it.
  hook('git rev-parse HEAD > .git/shallow', 'post-commit');
  expect(finalize).toThrow(new RegExp(`GIT_CONFLICT: There is a new commit after ${before}, but .*"git status"`));
  expect(f.git('log', '--format=%s')).toBe('editor change\n');
}, 15000);

test.each(['MERGE_HEAD', 'CHERRY_PICK_HEAD'])('nothing is committed while git waits for the end of another commit (%s)', name => {
  const { f, finalize, head, save } = project(), before = head();
  save('App.tsx', 'after');
  f.write(`.git/${name}`, before);
  expect(finalize).toThrow('GIT_CONFLICT: Finish the merge or cherry-pick in this project first.');
  expect(head()).toBe(before);
}, 15000);

test('a file name that git can read as a pattern commits only that file', () => {
  const { f, save, finalize, committed, hook } = project();
  fs.mkdirSync(path.join(f.root, 'app')); f.write('app/[slug].tsx', 'page'); f.write('app/s.tsx', 'other page');
  f.git('add', '.'); f.git('commit', '-m', 'pages');
  f.write('app/s.tsx', 'work by others'); f.git('add', '.'); save('app/[slug].tsx', 'glide');
  hook('exit 1');
  expect(finalize).toThrow();
  expect(f.git('diff', '--cached', '--name-only').trim()).toBe('app/s.tsx');
  hook('exit 0');
  finalize();
  expect(committed()).toBe('app/[slug].tsx');
}, 30000);

test('a commit is known by its text with any line endings, and the last time that the file had that text counts', () => {
  const { f, save, byHand, finalize } = project(), file = 'App.tsx';
  f.git('config', 'core.autocrlf', 'true');
  // Glide took "one" back, and then someone else wrote it with other line endings.
  save(file, 'one\n'); save(file, 'before');
  f.write(file, 'one\r\n'); save(file, 'two\r\n'); save(file, 'one\r\n'); byHand(file);
  f.write(file, 'others\r\n'); save(file, 'more\r\n'); save(file, 'others\r\n');
  expect(finalize).toThrow('GIT_CONFLICT: No editor-owned changes to commit.');

  // Here the commit has "one" by Glide, which took it back since.
  byHand(file); save(file, 'one\n'); byHand(file); save(file, 'others\r\n');
  f.write(file, 'work\n'); save(file, 'more\n'); save(file, 'work\n');
  expect(finalize).toThrow('GIT_CONFLICT: Preserve existing work');
}, 30000);

test('the last changes to a file can cancel each other out while one from before is still in it', () => {
  const { f, save, byHand, finalize, committed } = project();
  save('App.tsx', 'glide'); f.write('App.tsx', 'both'); save('App.tsx', 'more'); save('App.tsx', 'both');
  expect(finalize).toThrow('GIT_CONFLICT: Preserve existing work');
  // All of its work is committed here, and what others did since is theirs.
  byHand('App.tsx'); f.write('App.tsx', 'work by others');
  save('Other.tsx', 'next');
  finalize();
  expect(committed()).toBe('Other.tsx');
  expect(f.git('show', 'HEAD:App.tsx')).toBe('both');

  // That stays so after more changes that cancel each other out.
  save('App.tsx', 'again'); save('App.tsx', 'work by others');
  expect(finalize).toThrow('GIT_CONFLICT: No editor-owned changes to commit.');
}, 30000);

test.each([[false, 'GIT_CONFLICT: No editor-owned changes to commit.'], [true, 'GIT_CONFLICT: Preserve existing work']])(
  'changes that cancel out count with the ones before another save, whose commit was taken back: %s', (takenBack, error) => {
    const f = fixture(), history = new HistoryStore(f.root);
    const save = (before: string, after: string) => { history.push({ description: 'Edit', diffs: [{ file: 'App.tsx', before, after }] }); f.write('App.tsx', after); };
    const finalize = () => finalizeEditorChanges(f.root, history.savedDiffs(), 'editor change');
    save('before', 'glide'); f.git('commit', '-am', 'by hand');
    if (takenBack) save('glide', 'before');
    f.write('App.tsx', 'others');
    // What others did after the commit is theirs.
    if (!takenBack) expect(finalize).toThrow(error);
    save('others', 'more'); save('more', 'others');
    expect(finalize).toThrow(error);
  }, 15000);

test('a text that another program took away and put back does not hide what was committed meanwhile', () => {
  const f = fixture(), root = fs.realpathSync.native(f.root), history = new HistoryStore(root), file = path.join(root, 'App.tsx');
  const save = (before: string, after: string) => { history.push({ description: 'Edit', diffs: [{ file, before, after }] }); f.write('App.tsx', after); };
  const outside = (text: string) => { f.write('App.tsx', text); history.noteOutsideSave('App.tsx'); };
  const finalize = () => finalizeEditorChanges(f.root, history.savedDiffs(), 'editor change');
  // Everything here is by Glide, so it goes out.
  save('before', 'one'); outside('others'); outside('one'); save('one', 'two');
  finalize(); history.clear();
  expect(f.git('show', 'HEAD:App.tsx')).toBe('two');

  outside('theirs'); save('theirs', 'theirs and glide'); outside('glide');
  f.git('commit', '-am', 'by hand');
  outside('theirs and glide'); save('theirs and glide', 'theirs');
  // That Glide took its change back is not committed.
  expect(finalize).toThrow('GIT_CONFLICT: Preserve existing work');
  outside('others'); save('others', 'more'); save('more', 'others');
  expect(finalize).toThrow('GIT_CONFLICT: Preserve existing work');
}, 15000);

test.each(['one file with too many texts', 'too many files'])('%s is committed by hand when Glide no longer keeps what it needs for that', kind => {
  const f = fixture(), history = new HistoryStore(f.root);
  const save = (file: string, before: string, after: string) => history.push({ description: 'Edit', diffs: [{ file, before, after }] });
  const finalize = () => finalizeEditorChanges(f.root, history.savedDiffs().filter(({ file }) => !file.startsWith('many')), 'editor change');
  f.write('App.tsx', 'glide'); save('App.tsx', 'before', 'glide');
  if (kind === 'too many files') {
    for (let i = 0; i < 1000; i++) save(`many${i}.tsx`, 'a', 'b');
    // The one that was saved longest ago is next.
    save('many0.tsx', 'b', 'c'); save('many1000.tsx', 'a', 'b');
    expect(history.savedDiffs().filter(({ after }) => after === undefined).map(({ file }) => file)).toEqual(['App.tsx', 'many1.tsx']);
  }
  // Each of these cancels itself out, and another program saves after it.
  else for (let i = 0; i < 6000; i++) { save('App.tsx', `others ${i}`, `glide ${i}`); save('App.tsx', `glide ${i}`, `others ${i}`); }
  expect(finalize).toThrow('GIT_CONFLICT');
  const { texts, earlier } = history.savedDiffs().find(({ file }) => file === 'App.tsx')!;
  expect(texts.size + earlier!.commits.size).toBeLessThan(10_001);
  f.git('commit', '-am', 'by hand');
  // Glide still knows which text the last save left, so what others do after this commit is theirs.
  f.write('App.tsx', 'others');
  if (kind === 'too many files') expect(finalize).toThrow('GIT_CONFLICT: No editor-owned changes to commit.');
  f.write('App.tsx', 'more'); save('App.tsx', 'glide', 'more');
  finalize();
  expect(f.git('show', 'HEAD:App.tsx')).toBe('more');
}, 30000);

test('finalizes editor changes inside a monorepo package subdirectory and with CRLF autocrlf checkouts', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'glide-git-mono-')); roots.push(root);
  const git = (...args: string[]) => execFileSync('git', args, { cwd: root, encoding: 'utf8', windowsHide: true });
  git('init'); git('config', 'user.email', 'test@example.invalid'); git('config', 'user.name', 'Test');
  git('config', 'core.autocrlf', 'true');
  const pkgRoot = path.join(root, 'packages', 'web');
  fs.mkdirSync(pkgRoot, { recursive: true });
  const appFile = path.join(pkgRoot, 'App.tsx');
  fs.writeFileSync(appFile, 'const a = 1;\r\nconst b = 2;\r\n');
  git('add', '.'); git('commit', '-m', 'initial');
  // Disk has CRLF while HEAD blob has LF under core.autocrlf=true.
  const beforeCrlf = 'const a = 1;\r\nconst b = 2;\r\n';
  const afterCrlf = 'const a = 1;\r\nconst b = 3;\r\n';
  fs.writeFileSync(appFile, afterCrlf);
  finalizeEditorChanges(pkgRoot, [{ file: 'App.tsx', before: beforeCrlf, after: afterCrlf, texts: new Set() }], 'monorepo crlf edit');
  expect(git('show', 'HEAD:packages/web/App.tsx')).toBe('const a = 1;\nconst b = 3;\n');
}, 15000);

test.each(['\n', '\r\n'])('a commit between two changes is found with autocrlf and %j on disk', eol => {
  const f = fixture(), history = new HistoryStore(f.root), texts = ['before', 'one', 'two'].map(text => `${text}${eol}`);
  f.git('config', 'core.autocrlf', 'true');
  f.write('App.tsx', texts[1]); f.git('commit', '-am', 'by hand'); f.write('App.tsx', texts[2]);
  for (const i of [0, 1]) history.push({ description: 'Edit', diffs: [{ file: 'App.tsx', before: texts[i], after: texts[i + 1] }] });
  finalizeEditorChanges(f.root, history.savedDiffs(), 'editor change');
  expect(f.git('show', 'HEAD:App.tsx')).toBe('two\n');
}, 15000);

test('a GitHub remote becomes a compare URL, and other hosts do not', () => {
  expect(githubCompareUrl('git@github.com:o/r.git', 'feature')).toBe('https://github.com/o/r/compare/feature?expand=1');
  expect(githubCompareUrl('https://github.com/o/r.git', 'feat/name')).toBe('https://github.com/o/r/compare/feat/name?expand=1');
  expect(githubCompareUrl('https://github.com/o/r.git', 'feat/a#b?c')).toBe('https://github.com/o/r/compare/feat/a%23b%3Fc?expand=1');
  expect(githubCompareUrl('https://github.com/o/r', 'feature')).toBe('https://github.com/o/r/compare/feature?expand=1');
  expect(githubCompareUrl('https://gitlab.com/o/r.git', 'feature')).toBeNull();
  expect(githubCompareUrl('ssh://git@github.com/o/r.git', 'feature')).toBeNull();
});

test('branch names that git would treat as a flag or a path are refused', () => {
  expect(checkBranchName('glide/visual-edit')).toBe(true);
  for (const name of ['HEAD', '-bad', '/bad', 'bad/', 'bad.lock', 'a//b', '', 'has space']) expect(checkBranchName(name)).toBe(false);
});

function publishedRepo(remote = 'https://github.com/o/r.git') {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'glide-publish-'));
  const bare = fs.mkdtempSync(path.join(os.tmpdir(), 'glide-origin-'));
  roots.push(root, bare);
  execFileSync('git', ['init', '--bare', '-b', 'main', bare], { windowsHide: true });
  const git = (...args: string[]) => execFileSync('git', args, { cwd: root, encoding: 'utf8', windowsHide: true });
  git('init', '-b', 'main');
  git('config', 'user.email', 'test@example.invalid');
  git('config', 'user.name', 'Test');
  git('config', 'core.autocrlf', 'false');
  fs.writeFileSync(path.join(root, 'README.md'), 'start\n');
  git('add', '.');
  git('commit', '-m', 'initial');
  git('remote', 'add', 'origin', remote);
  git('remote', 'set-url', '--push', 'origin', bare);
  git('push', '-u', 'origin', 'main');
  return { root, bare, git };
}

test('publish refuses a branch when the project has no origin', async () => {
  const f = fixture();
  f.git('checkout', '-b', 'feature');
  f.write('App.tsx', 'after');
  f.git('add', '.');
  f.git('commit', '-m', 'edit');
  await expect(publishBranch(f.root, { gh: 'glide-no-such-gh' })).rejects.toThrow(/origin/);
}, 15000);

test('publish pushes the branch and, without gh, returns the compare URL', async () => {
  const f = publishedRepo();
  await expect(publishBranch(f.root, { gh: 'glide-no-such-gh' })).rejects.toThrow(/default branch/);
  f.git('checkout', '-b', 'feature');
  await expect(publishBranch(f.root, { gh: 'glide-no-such-gh' })).rejects.toThrow(/no commits/);
  fs.writeFileSync(path.join(f.root, 'README.md'), 'next\n');
  f.git('add', '.');
  f.git('commit', '-m', 'edit');
  expect((await publishBranch(f.root, { gh: 'glide-no-such-gh' })).url).toBe('https://github.com/o/r/compare/feature?expand=1');
  const pushed = execFileSync('git', ['rev-parse', 'refs/heads/feature'], { cwd: f.bare, encoding: 'utf8', windowsHide: true }).trim();
  expect(pushed).toBe(f.git('rev-parse', 'HEAD').trim());
  f.git('checkout', '--detach');
  await expect(publishBranch(f.root, { gh: 'glide-no-such-gh' })).rejects.toThrow(/detached/);
}, 15000);

test('a non-GitHub remote is pushed and reported as Pushed', async () => {
  const f = publishedRepo('https://gitlab.com/o/r.git');
  f.git('checkout', '-b', 'feature');
  fs.writeFileSync(path.join(f.root, 'README.md'), 'next\n');
  f.git('add', '.');
  f.git('commit', '-m', 'edit');
  expect((await publishBranch(f.root, { gh: 'glide-no-such-gh' })).url).toBe('Pushed');
}, 15000);

test('publish falls back to the compare URL with a warning when gh pr create fails after push', async () => {
  const f = publishedRepo();
  f.git('checkout', '-b', 'feature');
  fs.writeFileSync(path.join(f.root, 'README.md'), 'next\n');
  f.git('add', '.');
  f.git('commit', '-m', 'edit');
  const result = await publishBranch(f.root, {
    runGh: async args => {
      if (args[0] === 'auth') return 'Logged in';
      if (args[0] === 'pr' && args[1] === 'view') throw new Error('no pull request');
      throw new Error('pr create denied');
    },
  });
  expect(result.url).toBe('https://github.com/o/r/compare/feature?expand=1');
  expect(result.warning).toMatch(/pr create denied/);

  const existing = await publishBranch(f.root, {
    runGh: async args => {
      if (args[0] === 'auth') return 'Logged in';
      if (args[0] === 'pr' && args[1] === 'view') return 'https://github.com/o/r/pull/42';
      throw new Error('should not call pr create');
    },
  });
  expect(existing).toEqual({ url: 'https://github.com/o/r/pull/42' });
}, 15000);
