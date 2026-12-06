// Lists docs whose "Doc version" line is behind package.json, and maintained docs that have no line.
// Reports only; `--strict` makes it exit 1 when anything is listed.
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

// Docs readers rely on. Each must carry a Doc version line; add a doc here once readers depend on it.
export const MAINTAINED = ['README.md', 'CONTRIBUTING.md', 'docs/INSTALL.md', 'skills/glide/SKILL.md'];

export function readStamp(text) {
  return /^> Doc version: Glide (\d+\.\d+\.\d+)\b/m.exec(text)?.[1] ?? null;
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
    const stamp = readStamp(read(file));
    if (stamp ? isBehind(stamp, current) : MAINTAINED.includes(file)) report.push({ file, stamp });
  }
  return report;
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  const root = fileURLToPath(new URL('../', import.meta.url));
  const { version } = JSON.parse(readFileSync(path.join(root, 'package.json'), 'utf8'));
  const files = execFileSync('git', ['ls-files', '*.md'], { cwd: root, encoding: 'utf8' }).split('\n').filter(Boolean);
  const read = file => { try { return readFileSync(path.join(root, file), 'utf8'); } catch { return ''; } };
  const report = checkDocs(files, read, version);
  if (report.length === 0) {
    console.log(`Docs: every versioned doc is on Glide ${version}.`);
  } else {
    console.log(`Docs to re-check against Glide ${version}, then update their Doc version line (CONTRIBUTING.md):`);
    for (const { file, stamp } of report) console.log(`  ${file}: ${stamp ? `Glide ${stamp}` : 'no Doc version line'}`);
  }
  if (report.length > 0 && process.argv.includes('--strict')) process.exitCode = 1;
}
