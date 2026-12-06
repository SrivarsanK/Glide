import { expect, test } from 'vitest';
// @ts-expect-error: a plain .mjs script with no type declarations
import { checkDocs, isBehind, readStamp } from '../../scripts/check-doc-versions.mjs';

test('reads the Doc version line, and only as a quoted line', () => {
  expect(readStamp('# Install\n\n> Doc version: Glide 3.1.2 · Checked 2026-12-06\n')).toBe('3.1.2');
  expect(readStamp('Doc version: Glide 3.1.2')).toBeNull();
  expect(readStamp('```\n> Doc version: Glide X.Y.Z\n```')).toBeNull();
});

test('a doc is behind only on an older major or minor', () => {
  expect(isBehind('3.0.0', '3.0.5')).toBe(false);
  expect(isBehind('3.0.9', '3.1.0')).toBe(true);
  expect(isBehind('2.9.0', '3.0.0')).toBe(true);
  expect(isBehind('3.2.0', '3.1.0')).toBe(false);
});

test('lists stale versioned docs and maintained docs with no line', () => {
  const docs: Record<string, string> = {
    'README.md': '# Glide',
    'docs/notes.md': '# Notes',
    'docs/old.md': '> Doc version: Glide 3.0.0 · Checked 2026-12-06',
    'docs/new.md': '> Doc version: Glide 3.1.0 · Checked 2026-12-20',
  };
  expect(checkDocs(Object.keys(docs), (file: string) => docs[file], '3.1.4')).toEqual([
    { file: 'README.md', stamp: null },
    { file: 'docs/old.md', stamp: '3.0.0' },
  ]);
});
