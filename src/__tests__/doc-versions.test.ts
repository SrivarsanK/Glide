import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, unlinkSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, test, vi } from 'vitest';
// @ts-expect-error: a plain .mjs script with no type declarations
import { checkDocs, isBehind, listTrackedMarkdown, MAINTAINED, main, readStamp, sanitizedGitEnv } from '../../scripts/check-doc-versions.mjs';

test('reads the Doc version line, and only as a quoted line outside fenced code', () => {
  expect(readStamp('# Install\n\n> Doc version: Glide 3.1.2 · Checked 2026-12-06\n')).toBe('3.1.2');
  expect(readStamp('Doc version: Glide 3.1.2')).toBeNull();
  expect(readStamp('```\n> Doc version: Glide X.Y.Z\n```')).toBeNull();
  expect(readStamp('```markdown\n> Doc version: Glide 3.0.0 · Checked 2026-12-06\n```')).toBeNull();
  expect(readStamp('~~~\n> Doc version: Glide 3.0.0 · Checked 2026-12-06\n~~~')).toBeNull();
  expect(readStamp('````markdown\n```\n> Doc version: Glide 3.0.0\n````')).toBeNull();
  expect(readStamp('```markdown\n> Doc version: Glide 3.0.0\n```\n\n> Doc version: Glide 3.2.0\n')).toBe('3.2.0');
  expect(readStamp('```inline`\n> Doc version: Glide 3.2.0\n')).toBe('3.2.0');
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

test('lists tracked markdown files with non-ASCII names unquoted and isolates main() from inherited Git vars', () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'glide-doc-versions-'));
  try {
    const cleanEnv = sanitizedGitEnv();
    execFileSync('git', ['init', '-q'], { cwd: dir, env: cleanEnv, windowsHide: true });
    execFileSync('git', ['config', 'core.quotepath', 'true'], { cwd: dir, env: cleanEnv, windowsHide: true });
    mkdirSync(path.join(dir, 'docs'), { recursive: true });
    writeFileSync(path.join(dir, 'package.json'), JSON.stringify({ version: '3.1.0' }), 'utf8');
    const rel = 'docs/日本語.md';
    const docPath = path.join(dir, rel);
    writeFileSync(docPath, '> Doc version: Glide 3.0.0 · Checked 2026-12-06\n', 'utf8');
    execFileSync('git', ['add', '--', rel], { cwd: dir, env: cleanEnv, windowsHide: true });

    const pollutedEnv = {
      ...process.env,
      GIT_DIR: path.join(dir, 'nonexistent-parent.git'),
      GIT_INDEX_FILE: path.join(dir, 'nonexistent-index'),
    };
    const files = listTrackedMarkdown(dir, pollutedEnv);
    expect(files).toEqual([rel]);

    const read = (file: string) => readFileSync(path.join(dir, file), 'utf8');
    expect(checkDocs(files, read, '3.1.0')).toEqual([{ file: rel, stamp: '3.0.0' }]);

    const logs: string[] = [];
    const logSpy = vi.spyOn(console, 'log').mockImplementation((...args) => { logs.push(args.join(' ')); });
    try {
      expect(main(dir, [], pollutedEnv)).toBe(0);
      expect(main(dir, ['--strict'], pollutedEnv)).toBe(1);
      expect(logs.some(line => line.includes(`${rel}: Glide 3.0.0`))).toBe(true);

      logs.length = 0;
      unlinkSync(docPath);
      expect(main(dir, ['--strict'], pollutedEnv)).toBe(1);
      expect(logs.some(line => line.includes(`${rel}: could not read (`))).toBe(true);
    } finally {
      logSpy.mockRestore();
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('CLI entrypoint passes matching stamps, reports stale docs cleanly, and exits 1 with --strict despite inherited GIT_DIR', () => {
  const repoRoot = fileURLToPath(new URL('../../', import.meta.url));
  const realScript = path.join(repoRoot, 'scripts/check-doc-versions.mjs');
  const dir = realpathSync(mkdtempSync(path.join(os.tmpdir(), 'glide-doc-cli-')));
  try {
    const cleanEnv = sanitizedGitEnv();
    execFileSync('git', ['init', '-q'], { cwd: dir, env: cleanEnv, windowsHide: true });
    mkdirSync(path.join(dir, 'scripts'), { recursive: true });
    const tempScript = path.join(dir, 'scripts/check-doc-versions.mjs');
    writeFileSync(tempScript, readFileSync(realScript, 'utf8'), 'utf8');
    writeFileSync(path.join(dir, 'package.json'), JSON.stringify({ version: '3.2.0' }), 'utf8');

    for (const file of MAINTAINED) {
      const target = path.join(dir, file);
      mkdirSync(path.dirname(target), { recursive: true });
      writeFileSync(target, '> Doc version: Glide 3.2.0 · Checked 2026-12-15\n', 'utf8');
    }
    execFileSync('git', ['add', '--', ...MAINTAINED], { cwd: dir, env: cleanEnv, windowsHide: true });

    const pollutedEnv = {
      ...process.env,
      GIT_DIR: path.join(dir, 'nonexistent-decoy.git'),
      GIT_INDEX_FILE: path.join(dir, 'nonexistent-decoy-index'),
    };

    const upToDate = spawnSync(process.execPath, [tempScript, '--strict'], {
      cwd: dir,
      encoding: 'utf8',
      windowsHide: true,
      env: pollutedEnv,
    });
    expect(upToDate.status).toBe(0);
    expect(upToDate.stdout).toContain('Docs: every versioned doc is on Glide 3.2.0.');

    const stalePath = path.join(dir, 'docs/guide.md');
    mkdirSync(path.dirname(stalePath), { recursive: true });
    writeFileSync(stalePath, '> Doc version: Glide 3.1.0 · Checked 2026-12-06\n', 'utf8');
    execFileSync('git', ['add', '--', 'docs/guide.md'], { cwd: dir, env: cleanEnv, windowsHide: true });

    const reportOnly = spawnSync(process.execPath, [tempScript], {
      cwd: dir,
      encoding: 'utf8',
      windowsHide: true,
      env: pollutedEnv,
    });
    expect(reportOnly.status).toBe(0);
    expect(reportOnly.stdout).toContain('docs/guide.md: Glide 3.1.0');

    const strict = spawnSync(process.execPath, [tempScript, '--strict'], {
      cwd: dir,
      encoding: 'utf8',
      windowsHide: true,
      env: pollutedEnv,
    });
    expect(strict.status).toBe(1);
    expect(strict.stdout).toContain('docs/guide.md: Glide 3.1.0');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
