import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { spawnSync } from 'node:child_process';
import * as fs from 'fs';
import * as path from 'path';
import * as os from 'os';
import { fileURLToPath } from 'url';

const scriptPath = fileURLToPath(new URL('../../skills/glide/scripts/query-components.mjs', import.meta.url));

describe('query-components.mjs', () => {
  let tempDir: string;

  beforeEach(() => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'glide-query-components-'));
  });

  afterEach(() => {
    fs.rmSync(tempDir, { recursive: true, force: true });
  });

  function run(args: string[] = []) {
    const result = spawnSync(process.execPath, [scriptPath, ...args], { cwd: tempDir, encoding: 'utf8' });
    return { status: result.status, stdout: result.stdout, stderr: result.stderr };
  }

  function bucket(name: string, file: string, line: number) {
    const id = `${file}:${line}:2`;
    return {
      name,
      file,
      exportType: 'named',
      line,
      column: 0,
      elements: [
        { id, tagName: 'div', line: line + 1, column: 2, isRoot: true, classNames: [name.toLowerCase()] },
      ],
      cssFiles: [],
    };
  }

  function writeRegistry(overrides: Record<string, unknown> = {}) {
    const registry = {
      projectRoot: tempDir,
      generatedAt: '2026-01-01T00:00:00.000Z',
      framework: 'react',
      buckets: [
        bucket('Card', path.join(tempDir, 'src', 'components', 'Card.tsx'), 3),
        bucket('CardHeader', path.join(tempDir, 'src', 'components', 'CardHeader.tsx'), 8),
        bucket('Button', path.join(tempDir, 'src', 'ui', 'Button.tsx'), 12),
      ],
      ...overrides,
    };
    fs.writeFileSync(path.join(tempDir, 'glide-components.json'), JSON.stringify(registry, null, 2));
    return registry;
  }

  it('prints usage for -h and --help and exits 0 even without a registry', () => {
    for (const flag of ['--help', '-h']) {
      const result = run([flag]);
      expect(result.status).toBe(0);
      expect(result.stderr).toBe('');
      for (const option of ['--list', '--name', '--search', '--file', '--target', '--json', '--help']) {
        expect(result.stdout).toContain(option);
      }
    }
  });

  it('lists every bucket with no arguments', () => {
    writeRegistry();
    const result = run();
    expect(result.status).toBe(0);
    expect(result.stdout).toContain('[Glide Registry] Total buckets: 3 (react)');
    expect(result.stdout).toContain('Card');
    expect(result.stdout).toContain('CardHeader');
    expect(result.stdout).toContain('Button');
  });

  it('lists every bucket with --list', () => {
    writeRegistry();
    const result = run(['--list']);
    expect(result.status).toBe(0);
    expect(result.stdout).toContain('[Glide Registry] Total buckets: 3 (react)');
  });

  it('prints valid JSON for --list --json', () => {
    writeRegistry();
    const result = run(['--list', '--json']);
    expect(result.status).toBe(0);
    const buckets = JSON.parse(result.stdout);
    expect(Array.isArray(buckets)).toBe(true);
    expect(buckets.map((b: { name: string }) => b.name)).toEqual(['Card', 'CardHeader', 'Button']);
  });

  it('finds a bucket by exact name, case-insensitively', () => {
    writeRegistry();
    for (const name of ['Card', 'card', 'CARD']) {
      const result = run(['--name', name]);
      expect(result.status).toBe(0);
      expect(JSON.parse(result.stdout).name).toBe('Card');
    }
  });

  it('exits 1 when --name matches nothing', () => {
    writeRegistry();
    const result = run(['--name', 'Missing']);
    expect(result.status).toBe(1);
    expect(result.stderr).toContain('[Glide]');
    expect(result.stderr).toContain('Missing');
  });

  it('searches every bucket whose name contains the term, case-insensitively', () => {
    writeRegistry();
    for (const term of ['card', 'CARD']) {
      const result = run(['--search', term]);
      expect(result.status).toBe(0);
      expect(result.stdout).toContain('Card');
      expect(result.stdout).toContain('CardHeader');
      expect(result.stdout).not.toContain('Button');
    }
  });

  it('prints valid JSON for --search --json', () => {
    writeRegistry();
    const result = run(['--search', 'card', '--json']);
    expect(result.status).toBe(0);
    const buckets = JSON.parse(result.stdout);
    expect(buckets.map((b: { name: string }) => b.name)).toEqual(['Card', 'CardHeader']);
  });

  it('exits 1 when --search matches nothing', () => {
    writeRegistry();
    const result = run(['--search', 'zzz']);
    expect(result.status).toBe(1);
    expect(result.stderr).toContain('[Glide]');
  });

  it('filters buckets by file path suffix or full path', () => {
    writeRegistry();
    const byExtension = run(['--file', '.tsx']);
    expect(byExtension.status).toBe(0);
    expect(byExtension.stdout).toContain('Card');
    expect(byExtension.stdout).toContain('CardHeader');
    expect(byExtension.stdout).toContain('Button');

    const bySuffix = run(['--file', 'Card.tsx']);
    expect(bySuffix.status).toBe(0);
    expect(bySuffix.stdout).toContain('Card');
    expect(bySuffix.stdout).not.toContain('CardHeader');

    const byAbsolute = run(['--file', path.join(tempDir, 'src', 'ui', 'Button.tsx')]);
    expect(byAbsolute.status).toBe(0);
    expect(byAbsolute.stdout).toContain('Button');
    expect(byAbsolute.stdout).not.toContain('Card');
  });

  it('prints valid JSON for --file --json', () => {
    writeRegistry();
    const result = run(['--file', 'src/components/Card.tsx', '--json']);
    expect(result.status).toBe(0);
    const buckets = JSON.parse(result.stdout);
    expect(buckets).toHaveLength(1);
    expect(buckets[0].name).toBe('Card');
  });

  it('exits 1 when --file matches nothing', () => {
    writeRegistry();
    const result = run(['--file', 'nope/missing.tsx']);
    expect(result.status).toBe(1);
    expect(result.stderr).toContain('[Glide]');
  });

  it('supports --file with forward-slash path ./src/components/Card.tsx', () => {
    writeRegistry();
    const result = run(['--file', './src/components/Card.tsx', '--json']);
    expect(result.status).toBe(0);
    const buckets = JSON.parse(result.stdout);
    expect(buckets).toHaveLength(1);
    expect(buckets[0].name).toBe('Card');
  });

  it('supports Windows-style backslash separators against forward-slash registry', () => {
    // Registry paths are stored with forward slashes; build the bucket file
    // with explicit '/' separators so this holds on every platform, and a
    // single-backslash query must still match after normalization.
    const forwardSlashFile = `${tempDir.replace(/\\/g, '/')}/src/components/Card.tsx`;
    writeRegistry({
      buckets: [
        bucket('Card', forwardSlashFile, 3),
        bucket('CardHeader', `${tempDir.replace(/\\/g, '/')}/src/components/CardHeader.tsx`, 8),
      ],
    });
    const result = run(['--file', 'src\\components\\Card.tsx']);
    expect(result.status).toBe(0);
    expect(result.stdout).toContain('Card');
    expect(result.stdout).not.toContain('CardHeader');
  });

  it('allows hyphen-prefixed values for --search, --name, --file, and --target', () => {
    writeRegistry({
      buckets: [
        bucket('-card', path.join(tempDir, 'src', '-card.html'), 1),
        bucket('nav-card', path.join(tempDir, 'src', 'nav-card.vue'), 2),
        {
          name: 'TargetCard',
          file: path.join(tempDir, 'src', 'TargetCard.tsx'),
          line: 4,
          exportType: 'named',
          elements: [{ id: '-target-id', tagName: 'div', line: 5, column: 2, isRoot: true, classNames: [] }],
          cssFiles: [],
        },
      ],
    });

    const byName = run(['--name', '-card']);
    expect(byName.status).toBe(0);
    expect(JSON.parse(byName.stdout).name).toBe('-card');

    const bySearch = run(['--search', '-card']);
    expect(bySearch.status).toBe(0);
    expect(bySearch.stdout).toContain('-card');
    expect(bySearch.stdout).toContain('nav-card');

    const byFile = run(['--file', '-card.html']);
    expect(byFile.status).toBe(0);
    expect(byFile.stdout).toContain('-card');
    expect(byFile.stdout).not.toContain('nav-card');

    const byTarget = run(['--target', '-target-id']);
    expect(byTarget.status).toBe(0);
    expect(JSON.parse(byTarget.stdout).bucket).toBe('TargetCard');
  });

  it('exits 1 when a value flag is given an empty string', () => {
    writeRegistry();
    for (const flag of ['--name', '--search', '--file', '--target']) {
      const result = run([flag, '']);
      expect(result.status).toBe(1);
      expect(result.stderr).toContain(`[Glide] Missing value for ${flag}`);
    }
  });

  it('exits 1 when a value flag is followed by a known flag instead of a value', () => {
    writeRegistry();
    for (const next of ['--json', '--list', '--help', '-h', '--search', '--name']) {
      const result = run(['--name', next]);
      expect(result.status).toBe(1);
      expect(result.stderr).toContain('[Glide] Missing value for --name');
    }
    // Regression: -h must not be consumed as an operand value.
    const helpAsValue = run(['--search', '-h']);
    expect(helpAsValue.status).toBe(1);
    expect(helpAsValue.stderr).toContain('[Glide] Missing value for --search');

    // An unrecognized `--*` token is an operand value, not a missing value:
    // it flows through to the lookup and reports "not found".
    const unknownAsValue = run(['--name', '--unknown']);
    expect(unknownAsValue.status).toBe(1);
    expect(unknownAsValue.stderr).toContain('[Glide] Component bucket "--unknown" not found.');
  });

  it('reads buckets with a missing elements field in --list output', () => {
    writeRegistry({
      buckets: [
        bucket('Card', path.join(tempDir, 'src', 'components', 'Card.tsx'), 3),
        // No `elements` key at all (not just an empty array): listing must
        // fall back to the `unknown` root tag instead of crashing.
        { name: 'NoElements', file: path.join(tempDir, 'src', 'components', 'NoElements.tsx'), line: 5, exportType: 'named', cssFiles: [] },
      ],
    });
    const result = run(['--list']);
    expect(result.status).toBe(0);
    expect(result.stdout).toContain('NoElements');
    expect(result.stdout).toContain('unknown');
    expect(result.stderr).toBe('');
  });

  it('looks up a target element when an earlier bucket has a missing elements field', () => {
    const cardFile = path.join(tempDir, 'src', 'components', 'Card.tsx');
    writeRegistry({
      buckets: [
        // No `elements` key at all: --target must skip this bucket, not crash.
        { name: 'NoElements', file: path.join(tempDir, 'src', 'components', 'NoElements.tsx'), line: 5, exportType: 'named', cssFiles: [] },
        bucket('Card', cardFile, 3),
      ],
    });
    const found = run(['--target', `${cardFile}:3:2`]);
    expect(found.status).toBe(0);
    expect(JSON.parse(found.stdout).bucket).toBe('Card');

    const missing = run(['--target', 'some-id']);
    expect(missing.status).toBe(1);
    expect(missing.stderr).toContain('[Glide] Target element "some-id" not found');
    expect(missing.stderr).not.toContain('TypeError');
  });

  it('prints complete valid JSON for a large --list --json registry', () => {
    // Regression guard for the stdout-drain fix: output well above the pipe
    // buffer must arrive intact and parse as one JSON document.
    const buckets = Array.from({ length: 150 }, (_, i) => ({
      ...bucket(`Comp${i}`, path.join(tempDir, 'src', `Comp${i}.tsx`), i + 1),
      elements: Array.from({ length: 5 }, (_, j) => ({
        id: `comp${i}:${j}`,
        tagName: 'div',
        line: i + 1,
        column: 2,
        isRoot: j === 0,
        classNames: ['component'],
      })),
    }));
    writeRegistry({ buckets });
    const result = run(['--list', '--json']);
    expect(result.status).toBe(0);
    const parsed = JSON.parse(result.stdout);
    expect(parsed).toHaveLength(150);
    expect(parsed[149].name).toBe('Comp149');
  });

  it('looks up an element by --target', () => {
    const registry = writeRegistry();
    const id = registry.buckets[0].elements[0].id;
    const result = run(['--target', id]);
    expect(result.status).toBe(0);
    const match = JSON.parse(result.stdout);
    expect(match.bucket).toBe('Card');
    expect(match.element.tagName).toBe('div');
  });

  it('exits 1 when --target matches nothing', () => {
    writeRegistry();
    const result = run(['--target', 'missing:1:1']);
    expect(result.status).toBe(1);
    expect(result.stderr).toContain('[Glide]');
  });

  it('exits 1 with a clear message when the registry is missing', () => {
    const result = run(['--list']);
    expect(result.status).toBe(1);
    expect(result.stderr).toContain('[Glide] No glide-components.json found');
  });

  it('exits 1 without a stack trace when the registry is corrupt or empty', () => {
    for (const content of ['{ not json', '']) {
      fs.writeFileSync(path.join(tempDir, 'glide-components.json'), content);
      const result = run(['--list']);
      expect(result.status).toBe(1);
      expect(result.stderr).toContain('[Glide]');
      expect(result.stderr).not.toContain('at JSON.parse');
      expect(result.stdout).toBe('');
    }
  });

  it('exits 1 when the registry has no buckets array or malformed buckets', () => {
    for (const registry of [{ framework: 'react' }, { buckets: [{}] }]) {
      fs.writeFileSync(path.join(tempDir, 'glide-components.json'), JSON.stringify(registry));
      const result = run(['--list']);
      expect(result.status).toBe(1);
      expect(result.stderr).toContain('[Glide]');
    }
  });

  it('exits 1 with a [Glide] error instead of throwing when a present elements array has malformed entries', () => {
    // Validation runs before query dispatch, so every path that would
    // dereference an element (root-tag lookup in text output, target
    // lookup) reports the invalid registry instead of a TypeError.
    for (const elements of [[null], ['oops'], [42], [[]]]) {
      fs.writeFileSync(path.join(tempDir, 'glide-components.json'), JSON.stringify({
        buckets: [{ name: 'Card', file: '/tmp/Card.tsx', elements }],
      }));
      for (const args of [['--list'], ['--search', 'Card'], ['--target', 'x']]) {
        const result = run(args);
        expect(result.status, `elements=${JSON.stringify(elements)} args=${args.join(' ')}`).toBe(1);
        expect(result.stderr).toContain('[Glide] Invalid glide-components.json');
        expect(result.stderr).not.toContain('TypeError');
        expect(result.stdout).toBe('');
      }
    }

    // A present but non-array `elements` is malformed too; a missing
    // `elements` field remains accepted (covered by the cases above).
    fs.writeFileSync(path.join(tempDir, 'glide-components.json'), JSON.stringify({
      buckets: [{ name: 'Card', file: '/tmp/Card.tsx', elements: 'oops' }],
    }));
    const notArray = run(['--list']);
    expect(notArray.status).toBe(1);
    expect(notArray.stderr).toContain('[Glide] Invalid glide-components.json');
    expect(notArray.stderr).not.toContain('TypeError');
  });

  it('exits 1 on an unknown flag', () => {
    writeRegistry();
    const result = run(['--foo']);
    expect(result.status).toBe(1);
    expect(result.stderr).toContain('[Glide] Unknown option "--foo"');
  });

  it('exits 1 when a value flag has no value', () => {
    writeRegistry();
    for (const flag of ['--name', '--search', '--file', '--target']) {
      const result = run([flag]);
      expect(result.status).toBe(1);
      expect(result.stderr).toContain(`[Glide] Missing value for ${flag}`);
    }
  });

  it('warns on stderr when the index is incomplete, and keeps stdout as plain JSON', () => {
    const incomplete = { reason: 'Vue compiler missing', skippedFiles: ['a.vue', 'b.vue'] };
    writeRegistry({ incomplete });
    const partial = run(['--name', 'Missing']);
    expect(partial.status).toBe(1);
    expect(partial.stderr).toMatch(/index is incomplete: 2 file\(s\) were skipped \(Vue compiler missing\)/);
    expect(partial.stderr).not.toContain('last complete scan');

    writeRegistry({ incomplete: { ...incomplete, preservedFrom: '2026-01-01T00:00:00.000Z' } });
    const preserved = run(['--name', 'Card']);
    expect(JSON.parse(preserved.stdout).name).toBe('Card');
    expect(preserved.stderr).toContain('last complete scan (2026-01-01T00:00:00.000Z)');
  });
});
