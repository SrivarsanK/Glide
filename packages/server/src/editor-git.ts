import { execFileSync } from 'node:child_process';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { ProjectPaths } from './project-paths.js';

/** Finalize only complete editor-owned changes in previously clean tracked files. */
export function finalizeEditorChanges(projectRoot: string, diffs: { file: string; before: string; after: string }[], message: string): string {
  const paths = new ProjectPaths(projectRoot);
  const gitAt = (cwd: string, args: string[], input?: string) =>
    execFileSync('git', args, { cwd, input, encoding: 'utf8', windowsHide: true });
  const root = fs.realpathSync.native(gitAt(paths.root, ['rev-parse', '--show-toplevel']).trim());
  const git = (args: string[], input?: string) => gitAt(root, args, input);
  const owned = new Map<string, { before: string; after: string }>();
  for (const diff of diffs) {
    const file = paths.sourceFile(diff.file);
    const prior = owned.get(file);
    if (prior && prior.after !== diff.before) throw new Error('GIT_CONFLICT: History includes external edits; commit these changes manually.');
    owned.set(file, { before: prior?.before ?? diff.before, after: diff.after });
  }
  const files: string[] = [];
  for (const [file, diff] of owned) {
    if (diff.before === diff.after) continue;
    const relative = path.relative(root, fs.realpathSync.native(file)).replace(/\\/g, '/');
    if (relative.startsWith('../') || path.isAbsolute(relative)) throw new Error('GIT_CONFLICT: Source is outside the repository.');
    if (fs.readFileSync(file, 'utf8') !== diff.after) throw new Error('GIT_CONFLICT: An editor-owned file has newer external changes.');
    let headOid: string, stagedOid: string;
    try {
      headOid = git(['rev-parse', '--verify', `HEAD:${relative}`]).trim();
      stagedOid = git(['rev-parse', '--verify', `:${relative}`]).trim();
    } catch {
      throw new Error('GIT_CONFLICT: Only previously tracked, clean files can be finalized automatically.');
    }
    // Use git's own clean/CRLF filters via `hash-object --path` so Windows CRLF checkouts match LF git blobs.
    const beforeOid = git(['hash-object', '--stdin', '--path', relative], diff.before).trim();
    if (headOid !== beforeOid || stagedOid !== beforeOid) throw new Error('GIT_CONFLICT: Preserve existing work in this file by committing manually.');
    files.push(relative);
  }
  if (!files.length) throw new Error('GIT_CONFLICT: No editor-owned changes to commit.');
  // --only commits these working-tree paths and preserves unrelated index entries.
  git(['commit', '--only', '-m', message, '--', ...files]);
  return git(['rev-parse', 'HEAD']).trim();
}

/** A branch name Glide will create. Git flag and path tricks are refused here. */
export function checkBranchName(name: string): boolean {
  return /^[a-zA-Z0-9_/-]+$/.test(name)
    && !name.startsWith('-') && !name.startsWith('/')
    && !name.endsWith('/') && !name.endsWith('.lock')
    && !name.includes('//');
}

/** GitHub's compare page for this remote, or null when the host is not GitHub. */
export function githubCompareUrl(remote: string, branch: string): string | null {
  const match = remote.match(/^(?:git@github\.com:|https:\/\/github\.com\/)([^/\s]+)\/([^/\s]+?)(?:\.git)?$/);
  if (!match) return null;
  return `https://github.com/${match[1]}/${match[2]}/compare/${branch}?expand=1`;
}

function gitText(cwd: string, args: string[], command = 'git'): string {
  try {
    return execFileSync(command, args, {
      cwd, encoding: 'utf8', windowsHide: true, timeout: 30000, stdio: ['ignore', 'pipe', 'pipe'],
      env: { ...process.env, GIT_TERMINAL_PROMPT: '0' },
    }).trim();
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
 * a missing one falls back to the compare page.
 */
export function publishBranch(projectRoot: string, options?: { gh?: string }): { url: string } {
  const paths = new ProjectPaths(projectRoot);
  const root = fs.realpathSync.native(gitText(paths.root, ['rev-parse', '--show-toplevel']));
  const git = (args: string[]) => gitText(root, args);
  const branch = git(['rev-parse', '--abbrev-ref', 'HEAD']);
  if (branch === 'HEAD') throw new Error('UNSUPPORTED_OPERATION: A detached HEAD cannot be published.');
  let base = '';
  try {
    base = git(['symbolic-ref', '--short', 'refs/remotes/origin/HEAD']).replace(/^origin\//, '');
  } catch {
    for (const name of ['main', 'master']) {
      try { git(['rev-parse', '--verify', '--quiet', name]); base = name; break; } catch { /* the other default */ }
    }
  }
  if (!base) throw new Error('UNSUPPORTED_OPERATION: The default branch is unknown.');
  if (branch === base) throw new Error('UNSUPPORTED_OPERATION: The default branch cannot be published.');
  let remote: string;
  try { remote = git(['remote', 'get-url', 'origin']); }
  catch { throw new Error('UNSUPPORTED_OPERATION: This project has no origin remote.'); }
  const upstream = (() => { try { git(['rev-parse', '--verify', '--quiet', `origin/${base}`]); return `origin/${base}`; } catch { return base; } })();
  if (git(['rev-list', '--count', `${upstream}..HEAD`]) === '0') {
    throw new Error('UNSUPPORTED_OPERATION: This branch has no commits to publish.');
  }
  git(['push', '-u', 'origin', branch]);
  const fallback = githubCompareUrl(remote, branch) ?? 'Pushed';
  const gh = options?.gh ?? 'gh';
  try { gitText(root, ['auth', 'status'], gh); }
  catch { return { url: fallback }; }
  try {
    const existing = gitText(root, ['pr', 'view', '--json', 'url', '--jq', '.url'], gh);
    if (existing.startsWith('http')) return { url: existing };
  } catch { /* no pull request yet */ }
  const created = gitText(root, ['pr', 'create', '--fill', '--head', branch], gh);
  const url = created.split(/\r?\n/).map(line => line.trim()).reverse().find(line => line.startsWith('http'));
  if (!url) throw new Error(created || 'gh pr create did not return a URL.');
  return { url };
}
