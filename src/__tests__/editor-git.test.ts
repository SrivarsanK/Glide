import { afterEach, expect, test } from 'vitest';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { execFileSync } from 'node:child_process';
import { HistoryStore } from '../../packages/server/src/history-manager.js';
import { checkBranchName, finalizeEditorChanges, githubCompareUrl, publishBranch } from '../../packages/server/src/editor-git.js';
const roots: string[] = [];
afterEach(() => { for (const root of roots.splice(0)) fs.rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 }); });
function fixture() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'glide-git-')); roots.push(root);
  const git = (...args: string[]) => execFileSync('git', args, { cwd: root, encoding: 'utf8', windowsHide: true });
  git('init'); git('config', 'user.email', 'test@example.invalid'); git('config', 'user.name', 'Test'); git('config', 'core.autocrlf', 'false');
  const write = (file: string, value: string) => fs.writeFileSync(path.join(root, file), value);
  write('App.tsx', 'before'); write('Other.tsx', 'other'); git('add', '.'); git('commit', '-m', 'initial');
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
}, 15000);

test('work that was committed by hand does not stand in the way of later changes', () => {
  const f = fixture(), history = new HistoryStore(f.root), head = () => f.git('rev-parse', 'HEAD');
  const save = (file: string, after: string) => {
    history.push({ description: 'Edit', diffs: [{ file, before: fs.readFileSync(path.join(f.root, file), 'utf8'), after }] });
    f.write(file, after);
  };
  const finalize = () => finalizeEditorChanges(f.root, history.savedDiffs(), 'editor change');
  save('App.tsx', 'glide'); f.write('App.tsx', 'outside'); save('App.tsx', 'outside and glide');
  const start = head();
  expect(finalize).toThrow('GIT_CONFLICT');
  expect(head()).toBe(start);

  f.git('commit', '-am', 'by hand');
  expect(finalize).toThrow('GIT_CONFLICT: No editor-owned changes to commit.');
  save('Other.tsx', 'glide');
  finalize();
  expect(f.git('show', '--format=', '--name-only', 'HEAD').trim()).toBe('Other.tsx');

  // A change after that commit goes out alone, also one that puts an earlier text back.
  save('App.tsx', 'more'); save('App.tsx', 'outside and glide'); save('App.tsx', 'outside');
  finalize();
  expect(f.git('show', 'HEAD:App.tsx')).toBe('outside');

  // Changes that cancel each other out leave nothing to commit, in a file with other work and in one that is not in git.
  f.write('App.tsx', 'work'); save('App.tsx', 'glide'); save('App.tsx', 'work');
  f.write('New.tsx', 'new'); save('New.tsx', 'glide'); save('New.tsx', 'new');
  save('Other.tsx', 'also'); finalize();
  expect(f.git('show', '--format=', '--name-only', 'HEAD').trim()).toBe('Other.tsx');

  // Glide took back what was committed by hand, and then someone else went on.
  save('App.tsx', 'glide'); f.git('add', 'App.tsx'); f.git('commit', '-m', 'by hand'); save('App.tsx', 'work'); f.write('App.tsx', 'work by others');
  save('Other.tsx', 'next');
  expect(finalize).toThrow('GIT_CONFLICT');

  // A deleted file can hold the only changes by Glide that are not committed, so nothing else goes out without it.
  fs.rmSync(path.join(f.root, 'App.tsx'));
  const before = head();
  expect(finalize).toThrow('GIT_CONFLICT: App.tsx was deleted');
  f.git('rm', '-q', '--cached', 'App.tsx');
  expect(finalize).toThrow('GIT_CONFLICT: App.tsx was deleted');
  expect(head()).toBe(before);
  f.git('reset', '-q', 'HEAD', 'App.tsx'); f.git('checkout', '--', 'App.tsx');

  // Its last changes cancel each other out, but the one from before is still in the file.
  save('App.tsx', 'glide again'); f.write('App.tsx', 'both'); save('App.tsx', 'more'); save('App.tsx', 'both');
  expect(finalize).toThrow('GIT_CONFLICT: Preserve existing work');
  // The same when it took back what was committed by hand.
  f.git('commit', '-m', 'both', '--', 'App.tsx'); save('App.tsx', 'glide'); f.git('commit', '-m', 'glide', '--', 'App.tsx'); save('App.tsx', 'both');
  f.write('App.tsx', 'outside'); save('App.tsx', 'more'); save('App.tsx', 'outside');
  expect(finalize).toThrow('GIT_CONFLICT: Preserve existing work');
  f.write('App.tsx', 'both');
  // All of its work is committed here, and what others did since is theirs.
  f.git('commit', '-m', 'both', '--', 'App.tsx'); f.write('App.tsx', 'work by others');
  finalize();
  expect(f.git('show', '--format=', '--name-only', 'HEAD').trim()).toBe('Other.tsx');
  expect(f.git('show', 'HEAD:App.tsx')).toBe('both');

  f.write('App.tsx', 'newer'); f.git('commit', '-m', 'newer', '--', 'App.tsx'); f.git('rm', '-q', 'App.tsx'); f.git('commit', '-m', 'deleted');
  save('Other.tsx', 'again');
  finalize();
  expect(f.git('show', 'HEAD:Other.tsx')).toBe('again');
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
