import { execFile, execFileSync } from 'node:child_process';
import { promisify } from 'node:util';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { ProjectPaths } from './project-paths.js';
import { retryBusy } from './mutation-service.js';
import { contentDigest } from './source-document.js';

const execFileAsync = promisify(execFile);

/** What Glide saved to a file since someone else last did. */
export interface OwnSaves {
  file: string;
  /** The text before the first of these saves and after the last one. Missing when Glide no longer knows all of them. */
  before?: string;
  after?: string;
  /** Each text the file had, by its digest, with its `lineDigest`. */
  texts: Map<string, string>;
  /** Whether someone else saved the file in between and put the same text back. Then a commit can have a text that is not in here. */
  interrupted?: boolean;
  /** What Glide saved before that: whether a commit with one of these texts, by `lineDigest`, has all of it, and whether one with any other text has. */
  earlier?: { commits: Map<string, boolean>; other: boolean };
}

/** The same for a text with other line endings, because git can write them to disk in another way than it keeps them. */
export const lineDigest = (text: string): string => contentDigest(text.replace(/\r\n/g, '\n'));

type Git = (args: string[], input?: string, env?: Record<string, string>) => string;

/**
 * Runs `act` while git's index is locked, as `git commit --only` does: nobody can stage, commit or merge meanwhile. `act`
 * writes the new index to `lock`, and `swap` puts it in place.
 * shortcut: a process that is killed leaves the lock there, and git then says how to remove it. Upgrade if that happens.
 */
function withIndexLock<T>(git: Git, root: string, act: (lock: string, swap: () => void) => T): T {
  const index = path.resolve(root, git(['rev-parse', '--git-path', 'index']).trim()), lock = `${index}.lock`;
  try { fs.closeSync(fs.openSync(lock, 'wx')); } catch (error) {
    throw (error as NodeJS.ErrnoException).code === 'EEXIST' ? new Error('GIT_CONFLICT: Another git command is running in this project. Try again.') : error;
  }
  let held = true;
  try {
    fs.copyFileSync(index, lock);
    // Git compares the times of files with the one of its index, and not every system copies that.
    const time = Math.floor(fs.statSync(index).mtimeMs / 1000);
    fs.utimesSync(lock, time, time);
    return act(lock, () => { retryBusy(fs.renameSync)(lock, index); held = false; });
  } finally {
    // After the swap, a lock is someone else's.
    if (held) fs.rmSync(lock, { force: true });
  }
}

/**
 * Commits these texts on top of `base`. Git does not read the files again, because another program can save one at any
 * moment. The commit has an index of its own, so what else is staged stays out of it. Hooks can still change what goes in.
 */
function commitTexts(git: Git, lock: string, swap: () => void, base: string, staged: Set<string>, files: { name: string; mode: string; text: string }[], message: string): string {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'glide-commit-')), own = { GIT_INDEX_FILE: path.join(folder, 'index') };
  const stage = (entries: string[], env: Record<string, string>) => git(['update-index', '-z', '--index-info'], entries.join(''), env);
  try {
    git(['read-tree', base], undefined, own);
    stage(files.map(({ name, mode, text }) => `${mode} ${git(['hash-object', '-w', '--stdin', '--path', name], text).trim()}\t${name}\0`), own);
    let commit = '', parent = '';
    try {
      // Its first line is like "[main 1cdbf07] message". A hook can have made another commit after it.
      const made = /^\[.*? ([0-9a-f]+)\]/.exec(git(['commit', '-m', message], undefined, own))![1];
      [commit, parent] = git(['rev-parse', made, `${made}^`]).trim().split('\n');
      // A program that does not use git's lock was faster, and this commit would take its work back.
      if (parent !== base) throw new Error('GIT_CONFLICT: Someone else made a commit at the same moment. Try again.');
      // Git's index gets what was committed, and what a hook staged or committed since, except where something else is staged. A file
      // and a folder with the same name cannot both be there.
      const taken = (name: string) => [...staged].some(other => `${name}/`.startsWith(`${other}/`) || `${other}/`.startsWith(`${name}/`));
      const changes = git(['diff-index', '--cached', '-z', base], undefined, own).matchAll(/:\d+ (\d+) \w+ (\w+) \w\0([^\0]+)\0/g);
      stage([...changes].filter(([, , , name]) => !taken(name)).map(([, mode, id, name]) => `${mode} ${id}\t${name}\0`), { GIT_INDEX_FILE: lock });
      swap();
    } catch (error) {
      // Git refused to commit, for instance because of a hook.
      if (!commit && git(['rev-parse', 'HEAD']).trim() === base) throw error;
      // The next commit by anyone would take back what the index does not have. Git only removes this one while it is the newest,
      // and refuses the empty names when Glide does not know which one it is.
      try { git(['update-ref', 'HEAD', parent, commit]); } catch {
        throw new Error(`GIT_CONFLICT: ${commit ? `Glide made the commit ${commit}, and there is a newer one` : `There is a new commit after ${base}`}, but Glide could not update git's index. Look at "git status" before you commit again. What is staged there and not by you would take the commit back. "git restore --staged" on those files repairs that. The error was: ${(error as Error).message}`);
      }
      throw error;
    }
    return commit;
  } finally { fs.rmSync(folder, { recursive: true, force: true }); }
}

/**
 * Commits what Glide changed since the last commit, and only files in which nobody else did. A file without changes since is
 * left out, whoever committed them.
 */
export function finalizeEditorChanges(projectRoot: string, saves: OwnSaves[], message: string): string {
  const paths = new ProjectPaths(projectRoot);
  const gitAt = (cwd: string, args: string[], input?: string, env?: Record<string, string>) =>
    execFileSync('git', args, { cwd, input, env: { ...process.env, ...env }, encoding: 'utf8', windowsHide: true, maxBuffer: Infinity });
  const root = fs.realpathSync.native(gitAt(paths.root, ['rev-parse', '--show-toplevel']).trim());
  const git: Git = (args, input, env) => gitAt(root, args, input, env);
  const idOf = (name: string) => { try { return git(['rev-parse', '--verify', '--quiet', name]).trim(); } catch { return undefined; } };
  return withIndexLock(git, root, (lock, swap) => {
    const folderOfGit = git(['rev-parse', '--absolute-git-dir']).trim();
    if (['MERGE_HEAD', 'CHERRY_PICK_HEAD'].some(name => fs.existsSync(path.join(folderOfGit, name)))) throw new Error('GIT_CONFLICT: Finish the merge or cherry-pick in this project first.');
    const base = idOf('HEAD'), files: Parameters<typeof commitTexts>[5] = [];
    const stagedNames = new Set(base ? git(['diff-index', '--cached', '--name-only', '-z', base]).split('\0') : []);
    for (const own of saves) {
      const file = paths.resolve(own.file, false), content = fs.existsSync(file) ? fs.readFileSync(paths.sourceFile(own.file), 'utf8') : undefined;
      const relative = path.relative(root, file).replace(/\\/g, '/');
      if (relative.startsWith('../') || path.isAbsolute(relative)) throw new Error('GIT_CONFLICT: Source is outside the repository.');
      // Use git's own clean/CRLF filters via `hash-object --path` so Windows CRLF checkouts match LF git blobs.
      const oidOf = (text: string) => git(['hash-object', '--stdin', '--path', relative], text).trim();
      const [mode, , head] = (base ? git(['ls-tree', base, '--', relative]) : '').split(/\s/);
      const staged = idOf(`:${relative}`), now = content === undefined ? undefined : oidOf(content);
      // Nothing is left to commit when the file, the index and the commit are the same. A deleted file is in none of them.
      if (head === staged && head === now) continue;
      // Who deleted a file does not show in git, so that is not for Glide to leave out or to commit.
      if (content === undefined) throw new Error(`GIT_CONFLICT: ${relative} was deleted after Glide changed it. Commit that yourself, or put the file back.`);
      const { before, after, texts, interrupted, earlier } = own, isHead = (text?: string) => !!head && text !== undefined && oidOf(text) === head;
      // The commit and the index can hold any text that the file had between these saves, as it is in git or as git writes it to disk.
      const formsIn = (tree: string) => ['blob', '--filters'].map(form => git(['cat-file', form, `${tree}:${relative}`]));
      // Nothing by Glide is left when its newest text is committed, or when its changes cancel each other out and nothing is left from before.
      if (isHead(after)) {
        // Glide could not update the index after an earlier commit, and the next commit by anyone would take that one back.
        // When git changes line endings on its way in, the text in its index can have others than Glide's.
        if (staged && staged !== head) {
          // The project's own filter also reads this, so it is the source and not only a line ending.
          const text = after!.replace(/\r\n/g, '\n'), lines = text.includes('\n') ? text : `${text}\n`, changesLines = oidOf(lines) === oidOf(lines.replace(/\n/g, '\r\n'));
          const byGlide = new Set(changesLines ? texts.values() : texts.keys());
          if (formsIn('').some(form => byGlide.has((changesLines ? lineDigest : contentDigest)(form)))) throw new Error(`GIT_CONFLICT: Git's index has an older version of ${relative} than the last commit. Look at "git status" before you commit again. "git restore --staged" on this file repairs that.`);
        }
        continue;
      }
      const first = isHead(before);
      const forms = head && !first ? formsIn(base!) : [];
      const inHead = first || forms.some(form => texts.has(contentDigest(form)));
      if (before === after && !inHead && !interrupted
        && (!earlier || (forms.map(form => earlier.commits.get(lineDigest(form))).find(known => known !== undefined) ?? earlier.other))) continue;
      if (content === after && !stagedNames.has(relative) && inHead) {
        files.push({ name: relative, mode, text: content });
        continue;
      }
      throw new Error(`GIT_CONFLICT: ${!head || !staged ? 'Only previously tracked, clean files can be finalized automatically.'
        : after === undefined || content === after ? 'Preserve existing work in this file by committing manually.' : 'An editor-owned file has newer external changes.'}`);
    }
    if (!files.length) throw new Error('GIT_CONFLICT: No editor-owned changes to commit.');
    return commitTexts(git, lock, swap, base!, stagedNames, files, message);
  });
}

/** A branch name Glide will create. Git flag and path tricks are refused here. */
export function checkBranchName(name: string): boolean {
  return /^[a-zA-Z0-9_/-]+$/.test(name)
    && name !== 'HEAD'
    && !name.startsWith('-') && !name.startsWith('/')
    && !name.endsWith('/') && !name.endsWith('.lock')
    && !name.includes('//');
}

/** GitHub's compare page for this remote, or null when the host is not GitHub. */
export function githubCompareUrl(remote: string, branch: string): string | null {
  const match = remote.match(/^(?:git@github\.com:|https:\/\/github\.com\/)([^/\s]+)\/([^/\s]+?)(?:\.git)?$/);
  if (!match) return null;
  const encodedBranch = branch.split('/').map(encodeURIComponent).join('/');
  return `https://github.com/${match[1]}/${match[2]}/compare/${encodedBranch}?expand=1`;
}

async function gitText(cwd: string, args: string[], command = 'git'): Promise<string> {
  try {
    const { stdout } = await execFileAsync(command, args, {
      cwd, encoding: 'utf8', windowsHide: true, timeout: 30000,
      env: { ...process.env, GIT_TERMINAL_PROMPT: '0' },
    });
    return stdout.trim();
  } catch (error) {
    const failed = error as { code?: string; stderr?: string; message?: string };
    const wrapped = new Error((failed.stderr || failed.message || `${command} failed`).toString().trim());
    (wrapped as Error & { code?: string }).code = failed.code;
    throw wrapped;
  }
}

/**
 * Push the current branch to origin and return a pull request URL, GitHub's
 * compare page, or "Pushed" when the host is not GitHub. `gh` is the gh binary;
 * a missing or failing one after push falls back to the compare page.
 */
export async function publishBranch(
  projectRoot: string,
  options?: { gh?: string; runGh?: (args: string[], cwd: string) => Promise<string> }
): Promise<{ url: string; warning?: string }> {
  const paths = new ProjectPaths(projectRoot);
  const root = fs.realpathSync.native(await gitText(paths.root, ['rev-parse', '--show-toplevel']));
  const git = (args: string[]) => gitText(root, args);
  const branch = await git(['rev-parse', '--abbrev-ref', 'HEAD']);
  if (branch === 'HEAD') throw new Error('UNSUPPORTED_OPERATION: A detached HEAD cannot be published.');
  let base = '';
  try {
    base = (await git(['symbolic-ref', '--short', 'refs/remotes/origin/HEAD'])).replace(/^origin\//, '');
  } catch {
    for (const name of ['main', 'master']) {
      try { await git(['rev-parse', '--verify', '--quiet', name]); base = name; break; } catch { /* the other default */ }
    }
  }
  if (!base) throw new Error('UNSUPPORTED_OPERATION: The default branch is unknown.');
  if (branch === base) throw new Error('UNSUPPORTED_OPERATION: The default branch cannot be published.');
  let remote: string;
  try { remote = await git(['remote', 'get-url', 'origin']); }
  catch { throw new Error('UNSUPPORTED_OPERATION: This project has no origin remote.'); }
  let upstream = base;
  try {
    await git(['rev-parse', '--verify', '--quiet', `origin/${base}`]);
    upstream = `origin/${base}`;
  } catch { /* local base branch fallback */ }
  if (await git(['rev-list', '--count', `${upstream}..HEAD`]) === '0') {
    throw new Error('UNSUPPORTED_OPERATION: This branch has no commits to publish.');
  }
  await git(['push', '-u', 'origin', '--', `refs/heads/${branch}`]);
  const fallback = githubCompareUrl(remote, branch) ?? 'Pushed';
  const gh = options?.gh ?? 'gh';
  const runGh = options?.runGh ?? ((args: string[]) => gitText(root, args, gh));
  try { await runGh(['auth', 'status'], root); }
  catch { return { url: fallback }; }
  try {
    const existing = (await runGh(['pr', 'view', '--json', 'url', '--jq', '.url'], root)).trim();
    if (existing.startsWith('http')) return { url: existing };
  } catch { /* no pull request yet */ }
  try {
    const created = (await runGh(['pr', 'create', '--fill', '--head', branch], root)).trim();
    const url = created.split(/\r?\n/).map(line => line.trim()).reverse().find(line => line.startsWith('http'));
    if (url) return { url };
    return { url: fallback, warning: created || 'gh pr create did not return a URL.' };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return { url: fallback, warning: `Branch pushed, but opening the pull request failed: ${message}` };
  }
}
