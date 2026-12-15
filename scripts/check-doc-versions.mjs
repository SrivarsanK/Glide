// Lists docs whose "Doc version" line is behind package.json, and maintained docs that have no line.
// Reports only; `--strict` makes it exit 1 when anything is listed.
import { execFileSync } from 'node:child_process';
import { readFileSync, realpathSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

// Docs readers rely on. Each must carry a Doc version line; add a doc here once readers depend on it.
export const MAINTAINED = ['README.md', 'CONTRIBUTING.md', 'docs/INSTALL.md', 'skills/glide/SKILL.md'];

const STAMP_LINE = /^> Doc version: Glide (\d+\.\d+\.\d+)\b/;
const FENCE_OPEN = /^[ ]{0,3}(`{3,}|~{3,})(.*)$/;
const FENCE_CLOSE = /^[ ]{0,3}(`{3,}|~{3,})[ \t]*$/;
const GIT_LOCATION_VARS = new Set([
  'GIT_DIR',
  'GIT_WORK_TREE',
  'GIT_INDEX_FILE',
  'GIT_OBJECT_DIRECTORY',
  'GIT_ALTERNATE_OBJECT_DIRECTORIES',
  'GIT_COMMON_DIR',
  'GIT_PREFIX',
  'GIT_SUPER_PREFIX',
  'GIT_NAMESPACE',
]);

/** Drop inherited Git repo-location env overrides so `cwd` governs discovery. */
export function sanitizedGitEnv(baseEnv = process.env) {
  return Object.fromEntries(Object.entries(baseEnv).filter(([key]) => !GIT_LOCATION_VARS.has(key.toUpperCase())));
}

export function readStamp(text) {
  let fence = null;
  for (const line of text.split(/\r?\n/)) {
    if (fence) {
      const close = FENCE_CLOSE.exec(line);
      if (close && close[1][0] === fence.char && close[1].length >= fence.length) fence = null;
      continue;
    }
    const open = FENCE_OPEN.exec(line);
    if (open) {
      const char = open[1][0];
      // CommonMark: backtick info strings cannot contain backticks (that is inline code, not a fence).
      if (char !== '`' || !open[2].includes('`')) {
        fence = { char, length: open[1].length };
        continue;
      }
    }
    const match = STAMP_LINE.exec(line);
    if (match) return match[1];
  }
  return null;
}

// Behind means an older major or minor: patch releases don't change what the docs describe.
export function isBehind(stamp, current) {
  const [major, minor] = stamp.split('.').map(Number);
  const [currentMajor, currentMinor] = current.split('.').map(Number);
  return major < currentMajor || (major === currentMajor && minor < currentMinor);
}

export function checkDocs(files, read, current) {
  const report = [];
  for (const file of files) {
    let text;
    try {
      text = read(file);
    } catch (err) {
      report.push({ file, stamp: null, error: err instanceof Error ? err.message : String(err) });
      continue;
    }
    const stamp = readStamp(text);
    if (stamp ? isBehind(stamp, current) : MAINTAINED.includes(file)) report.push({ file, stamp });
  }
  return report;
}

export function listTrackedMarkdown(root, baseEnv = process.env) {
  return execFileSync('git', ['ls-files', '-z', '--', '*.md'], {
    cwd: root,
    encoding: 'utf8',
    env: sanitizedGitEnv(baseEnv),
    windowsHide: true,
  })
    .split('\0')
    .filter(Boolean);
}

/** CLI runner: reports stale, unstamped maintained, or unreadable docs; exits 1 with `--strict`. */
export function main(
  root = fileURLToPath(new URL('../', import.meta.url)),
  argv = process.argv.slice(2),
  baseEnv = process.env,
) {
  const { version } = JSON.parse(readFileSync(path.join(root, 'package.json'), 'utf8'));
  const files = listTrackedMarkdown(root, baseEnv);
  const read = file => readFileSync(path.join(root, file), 'utf8');
  const report = checkDocs(files, read, version);
  if (report.length === 0) {
    console.log(`Docs: every versioned doc is on Glide ${version}.`);
  } else {
    console.log(`Docs to re-check against Glide ${version}, then update their Doc version line (CONTRIBUTING.md):`);
    for (const { file, stamp, error } of report) {
      let detail = 'no Doc version line';
      if (error) detail = `could not read (${error})`;
      else if (stamp) detail = `Glide ${stamp}`;
      console.log(`  ${file}: ${detail}`);
    }
  }
  return report.length > 0 && argv.includes('--strict') ? 1 : 0;
}

function isCliEntrypoint(entry = process.argv[1]) {
  if (!entry) return false;
  try {
    return import.meta.url === pathToFileURL(realpathSync(entry)).href;
  } catch {
    return import.meta.url === pathToFileURL(path.resolve(entry)).href;
  }
}

if (isCliEntrypoint()) {
  process.exitCode = main();
}
