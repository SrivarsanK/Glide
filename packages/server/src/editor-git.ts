import { execFile, execFileSync } from 'node:child_process';
import { promisify } from 'node:util';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { ProjectPaths } from './project-paths.js';
import { contentDigest } from './revisions.js';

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
 * Commits these files on top of `base`. `entries` are their lines for git's index, with the texts that were checked: git does
 * not read the files again, because another program can save one at any moment.
 */
function commitEntries(git: Git, base: string, files: string[], entries: string, message: string): string {
  const folderOfGit = git(['rev-parse', '--absolute-git-dir']).trim();
  if (['MERGE_HEAD', 'CHERRY_PICK_HEAD'].some(name => fs.existsSync(path.join(folderOfGit, name)))) throw new Error('GIT_CONFLICT: Finish the merge or cherry-pick in this project first.');
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'glide-commit-'));
  // What else is staged stays out of the commit, so that one has an index of its own. A hook can still change what goes in.
  const own = { GIT_INDEX_FILE: path.join(folder, 'index') };
  const stage = (env?: typeof own) => git(['update-index', '-z', '--index-info'], entries, env);
  // A name like [slug].tsx is not a pattern.
  const unstage = () => git(['--literal-pathspecs', 'reset', '-q', '--', ...files]);
  try {
    git(['read-tree', base], undefined, own);
    stage(own);
    stage();
    try { git(['commit', '-m', message], undefined, own); } catch (error) { unstage(); throw error; }
    const [commit, parent] = git(['rev-parse', 'HEAD', 'HEAD^']).trim().split('\n');
    if (parent === base) return commit;
    // This commit would take the other one back.
    git(['update-ref', 'HEAD', parent, commit]);
    unstage();
    throw new Error('GIT_CONFLICT: Someone else made a commit at the same moment. Try again.');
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
  const base = idOf('HEAD'), files: string[] = [];
  let entries = '';
  for (const own of saves) {
    const file = paths.resolve(own.file, false), content = fs.existsSync(file) ? fs.readFileSync(paths.sourceFile(own.file), 'utf8') : undefined;
    const relative = path.relative(root, file).replace(/\\/g, '/');
    if (relative.startsWith('../') || path.isAbsolute(relative)) throw new Error('GIT_CONFLICT: Source is outside the repository.');
    // Use git's own clean/CRLF filters via `hash-object --path` so Windows CRLF checkouts match LF git blobs.
    const oidOf = (text: string) => git(['hash-object', '-w', '--stdin', '--path', relative], text).trim();
    const [mode, , head] = (base ? git(['ls-tree', base, '--', relative]) : '').split(/\s/);
    const staged = idOf(`:${relative}`), now = content === undefined ? undefined : oidOf(content);
    // Nothing is left to commit when the file, the index and the commit are the same. A deleted file is in none of them.
    if (head === staged && head === now) continue;
    // Who deleted a file does not show in git, so that is not for Glide to leave out or to commit.
    if (content === undefined) throw new Error(`GIT_CONFLICT: ${relative} was deleted after Glide changed it. Commit that yourself, or put the file back.`);
    const { before, after, texts, interrupted, earlier } = own, isHead = (text?: string) => !!head && text !== undefined && oidOf(text) === head;
    // Nothing by Glide is left when its newest text is committed, or when its changes cancel each other out and nothing is left from before.
    if (isHead(after)) continue;
    // The commit can hold any text that the file had between these saves, as it is in git or as git writes it to disk.
    const first = isHead(before);
    const forms = head && !first ? ['blob', '--filters'].map(form => git(['cat-file', form, `${base}:${relative}`])) : [];
    const inHead = first || forms.some(form => texts.has(contentDigest(form)));
    if (before === after && !inHead && !interrupted
      && (!earlier || (forms.map(form => earlier.commits.get(lineDigest(form))).find(known => known !== undefined) ?? earlier.other))) continue;
    if (content === after && head === staged && inHead) {
      files.push(relative);
      entries += `${mode} ${now}\t${relative}\0`;
      continue;
    }
    throw new Error(`GIT_CONFLICT: ${!head || !staged ? 'Only previously tracked, clean files can be finalized automatically.'
      : after === undefined || content === after ? 'Preserve existing work in this file by committing manually.' : 'An editor-owned file has newer external changes.'}`);
  }
  if (!files.length) throw new Error('GIT_CONFLICT: No editor-owned changes to commit.');
  return commitEntries(git, base!, files, entries, message);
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
