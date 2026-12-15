import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { expect, test } from 'vitest';
// @ts-expect-error: a plain .mjs script with no type declarations
import { checkDocs, isBehind, listTrackedMarkdown, readStamp, sanitizedGitEnv } from '../../scripts/check-doc-versions.mjs';

test('reads the Doc version line, and only as a quoted line outside fenced code', () => {
  expect(readStamp('# Install\n\n> Doc version: Glide 3.1.2 · Checked 2026-12-06\n')).toBe('3.1.2');
  expect(readStamp('Doc version: Glide 3.1.2')).toBeNull();
  expect(readStamp('```\n> Doc version: Glide X.Y.Z\n```')).toBeNull();
  expect(readStamp('```markdown\n> Doc version: Glide 3.0.0 · Checked 2026-12-06\n```')).toBeNull();
  expect(readStamp('~~~\n> Doc version: Glide 3.0.0 · Checked 2026-12-06\n~~~')).toBeNull();
  expect(readStamp('````markdown\n```\n> Doc version: Glide 3.0.0\n````')).toBeNull();
  expect(readStamp('```markdown\n> Doc version: Glide 3.0.0\n```\n\n> Doc version: Glide 3.2.0\n')).toBe('3.2.0');
});

test('a doc is behind only on an older major or minor', () => {
  expect(isBehind('3.0.0', '3.0.5')).toBe(false);
  expect(isBehind('3.0.9', '3.1.0')).toBe(true);
  expect(isBehind('2.9.0', '3.0.0')).toBe(true);
  expect(isBehind('3.2.0', '3.1.0')).toBe(false);
});

test('lists stale versioned docs and maintained docs with no line', () => {
  const docs: Record<string, string> = {
    'README.md': '# Glide\n\n```markdown\n> Doc version: Glide 3.1.4\n```\n',
    'docs/notes.md': '# Notes',
    'docs/old.md': '> Doc version: Glide 3.0.0 · Checked 2026-12-06',
    'docs/new.md': '> Doc version: Glide 3.1.0 · Checked 2026-12-20',
  };
  expect(checkDocs(Object.keys(docs), (file: string) => docs[file], '3.1.4')).toEqual([
    { file: 'README.md', stamp: null },
    { file: 'docs/old.md', stamp: '3.0.0' },
  ]);
});

test('reports document read failures while still ignoring readable unstamped non-maintained docs', () => {
  const docs: Record<string, string> = {
    'docs/notes.md': '# Notes',
    'docs/missing.md': '',
  };
  const read = (file: string) => {
    if (file === 'docs/missing.md') throw new Error('ENOENT: no such file');
    return docs[file];
  };
  expect(checkDocs(['docs/notes.md', 'docs/missing.md'], read, '3.1.4')).toEqual([
    { file: 'docs/missing.md', stamp: null, error: 'ENOENT: no such file' },
  ]);
});

test('sanitizedGitEnv removes Git repository-location overrides while preserving unrelated variables', () => {
  const clean = sanitizedGitEnv({
    PATH: '/usr/bin',
    GIT_DIR: '/other/.git',
    GIT_INDEX_FILE: '/other/.git/index',
    GIT_WORK_TREE: '/other',
    CUSTOM_FLAG: 'keep',
  });
  expect(clean).toEqual({ PATH: '/usr/bin', CUSTOM_FLAG: 'keep' });
});

test('lists tracked markdown files with non-ASCII names unquoted and ignores inherited GIT_DIR/GIT_INDEX_FILE', () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'glide-doc-versions-'));
  const prevGitDir = process.env.GIT_DIR;
  const prevGitIndex = process.env.GIT_INDEX_FILE;
  try {
    process.env.GIT_DIR = path.join(dir, 'nonexistent-parent.git');
    process.env.GIT_INDEX_FILE = path.join(dir, 'nonexistent-index');
    const gitEnv = sanitizedGitEnv();
    execFileSync('git', ['init', '-q'], { cwd: dir, env: gitEnv });
    execFileSync('git', ['config', 'core.quotepath', 'true'], { cwd: dir, env: gitEnv });
    mkdirSync(path.join(dir, 'docs'), { recursive: true });
    const rel = 'docs/日本語.md';
    writeFileSync(path.join(dir, rel), '> Doc version: Glide 3.0.0 · Checked 2026-12-06\n', 'utf8');
    execFileSync('git', ['add', '--', rel], { cwd: dir, env: gitEnv });

    const files = listTrackedMarkdown(dir);
    expect(files).toEqual([rel]);

    const read = (file: string) => readFileSync(path.join(dir, file), 'utf8');
    expect(checkDocs(files, read, '3.1.0')).toEqual([{ file: rel, stamp: '3.0.0' }]);
  } finally {
    if (prevGitDir === undefined) delete process.env.GIT_DIR;
    else process.env.GIT_DIR = prevGitDir;
    if (prevGitIndex === undefined) delete process.env.GIT_INDEX_FILE;
    else process.env.GIT_INDEX_FILE = prevGitIndex;
    rmSync(dir, { recursive: true, force: true });
  }
});
