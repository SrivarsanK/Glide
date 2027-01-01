import * as fs from 'fs';
import * as path from 'path';
import { fileURLToPath } from 'node:url';
import { computeNodeHash, jsxElementRange } from '@srivarsank/ast-writer';
import { sameContent } from '@srivarsank/core';
import { contentDigest } from './mutation-service.js';
import type { ProjectPaths } from './project-paths.js';
import type { ResolvedSource } from './source-map-resolve.js';

/** The real `.next` directory. A symlink is refused so the scan cannot leave the project. */
function nextScriptsRoot(projectRoot: string): string | null {
  const link = path.join(projectRoot, '.next');
  try {
    const stat = fs.lstatSync(link);
    if (stat.isSymbolicLink() || !stat.isDirectory()) return null;
    return fs.realpathSync.native(link);
  } catch { return null; }
}

/** A dev chunk under `.next`. Symlinks are skipped. The chunk is never an edit target. */
function readNextModule(projectRoot: string, file: string): string | null {
  try {
    const stat = fs.lstatSync(file);
    if (stat.isSymbolicLink() || !stat.isFile() || stat.size > 2_000_000) return null;
    const nextRoot = nextScriptsRoot(projectRoot);
    if (!nextRoot) return null;
    const relative = path.relative(nextRoot, fs.realpathSync.native(file));
    if (!relative || relative.startsWith('..') || path.isAbsolute(relative)) return null;
    const text = fs.readFileSync(file, 'utf8');
    return text.length > 2_000_000 ? null : text;
  } catch { return null; }
}

/** Insert into a bounded LRU-ordered Map, evicting the oldest entry past `limit`. */
export function putBounded<V>(map: Map<string, V>, key: string, value: V, limit: number): void {
  map.delete(key);
  map.set(key, value);
  if (map.size > limit) map.delete(map.keys().next().value!);
}

/** The eval whose sourceURL is this webpack-internal address. */
function loadWebpackModule(projectRoot: string, webpackModules: Map<string, string>, url: string): string | null {
  const cached = webpackModules.get(url);
  if (cached) {
    const text = readNextModule(projectRoot, cached);
    if (text?.includes(url)) return text;
    webpackModules.delete(url);
  }
  const root = nextScriptsRoot(projectRoot);
  if (!root) return null;
  const pending = [root];
  let seen = 0;
  while (pending.length) {
    const dir = pending.pop()!;
    let names: string[] = [];
    try { names = fs.readdirSync(dir); } catch { continue; }
    for (const name of names) {
      const full = path.join(dir, name);
      let stat: fs.Stats;
      try { stat = fs.lstatSync(full); } catch { continue; }
      if (stat.isSymbolicLink()) continue;
      if (stat.isDirectory()) { pending.push(full); continue; }
      if (!stat.isFile() || !name.endsWith('.js') || stat.size > 2_000_000) continue;
      seen += 1;
      let text = '';
      try { text = fs.readFileSync(full, 'utf8'); } catch { continue; }
      for (const mark of text.matchAll(/[#@]\s*sourceURL=([^\s"'\\]+)/g)) {
        const spec = mark[1].split('?')[0];
        if (spec.startsWith('webpack-internal://')) putBounded(webpackModules, spec, full, 1000);
      }
      if (webpackModules.get(url) === full) return text;
      // shortcut: a .next with more than 400 scripts needs an index, not a wider scan
      if (seen >= 400) return null;
    }
  }
  return null;
}

/** Load a module named by an owner-stack frame from loopback HTTP, webpack-internal chunks, or `.next` files. */
export async function loadOwnerModuleFromServer(
  projectRoot: string,
  webpackModules: Map<string, string>,
  allowedPorts: Set<string>,
  url: string,
): Promise<string | null> {
  try {
    if (url.startsWith('webpack-internal://')) return loadWebpackModule(projectRoot, webpackModules, url);
    if (url.startsWith('file:')) return readNextModule(projectRoot, fileURLToPath(url));
    const parsed = new URL(url);
    if ((parsed.protocol !== 'http:' && parsed.protocol !== 'https:') || parsed.username || parsed.password) return null;
    if (parsed.hostname !== '127.0.0.1' && parsed.hostname !== 'localhost') return null;
    const port = parsed.port || (parsed.protocol === 'https:' ? '443' : '80');
    if (!allowedPorts.has(port)) return null;
    const response = await fetch(parsed.href, { redirect: 'manual', signal: AbortSignal.timeout(5000) });
    if (!response.ok || !response.body) return null;
    const reader = response.body.getReader();
    const chunks: Uint8Array[] = [];
    let size = 0;
    while (true) {
      const step = await reader.read();
      if (step.done) break;
      size += step.value.byteLength;
      if (size > 2_000_000) { await reader.cancel(); return null; }
      chunks.push(step.value);
    }
    return Buffer.concat(chunks).toString('utf8');
  } catch { return null; }
}

/** Canonical workspace-relative `file:line:column` key used for owner proofs and read-only verdicts. */
export function ownerKeyFor(projectPaths: ProjectPaths, file: string, line: number, column: number): string | null {
  try {
    const full = projectPaths.resolve(file);
    const relative = path.relative(projectPaths.root, full).split(path.sep).join('/');
    return `${relative}:${line}:${column}`;
  } catch { return null; }
}

/** Why nothing is written at a place when a lookup could not find out which element is there. */
export const UNKNOWN_OWNER = 'UNMAPPED_SOURCE: the source map does not match the file';

/**
 * Verify the resolved owner position names the selected HTML tag, or return a refusal reason. Null when the source map is not of
 * the file as it is now: the page can still show an older version, and then this says nothing about what is at the place now.
 */
export function assessOwnerSource(
  projectPaths: ProjectPaths,
  resolved: ResolvedSource,
  tagName: unknown,
): { digest: string; hash: string } | string | null {
  if (typeof resolved.sourcesContent !== 'string') return null;
  let code: string;
  let resolvedFile: string;
  try {
    resolvedFile = projectPaths.resolve(resolved.file);
    code = fs.readFileSync(resolvedFile, 'utf8');
  }
  catch { return null; }
  const text = (value: string) => value.replace(/\r\n?/g, '\n');
  if (text(resolved.sourcesContent) !== text(code)) return null;
  const range = jsxElementRange(code, resolved.line, resolved.column, resolvedFile);
  if (!range) return 'UNMAPPED_SOURCE: no element starts at that position';
  if (!range.name || !/^[a-z]/.test(range.name)) return 'UNMAPPED_SOURCE: a component call site stays read-only';
  if (range.name.toLowerCase() !== (typeof tagName === 'string' ? tagName.toLowerCase() : '')) return `UNMAPPED_SOURCE: the source tag is ${range.name}`;
  return { digest: contentDigest(code), hash: computeNodeHash(code.slice(range.start, range.end)) };
}

/** What a lookup found at a place, unless an edit names it in another version of the file, where another element can be there. */
export function ownerProofFor(
  ownerProof: Map<string, { digest: string; hash: string }>, key: string | null, expectedDigest?: string,
): { digest: string; hash: string } | null {
  const proof = key ? ownerProof.get(key) : undefined;
  return proof && (!expectedDigest || expectedDigest === proof.digest) ? proof : null;
}

/** Check whether edits against an owner-resolved element are blocked by read-only state or disk drift. */
export function checkOwnerEditError(
  projectPaths: ProjectPaths,
  ownerReadonly: Map<string, string>,
  ownerProof: Map<string, { digest: string; hash: string }>,
  file: unknown,
  line: unknown,
  column: unknown,
  expectedDigest?: string,
): string | null {
  if (typeof file !== 'string' || typeof line !== 'number' || typeof column !== 'number') return null;
  const key = ownerKeyFor(projectPaths, file, line, column);
  if (!key) return null;
  const refused = ownerReadonly.get(key), proof = ownerProof.get(key);
  if (!refused && !proof) return null;
  try {
    const resolvedFile = projectPaths.resolve(file);
    const code = fs.readFileSync(resolvedFile, 'utf8');
    const diskDigest = contentDigest(code);
    // An older version can have another element at this place. The save looks at where that one is now.
    if (refused && (!expectedDigest || sameContent(expectedDigest, diskDigest))) return refused;
    if (!proof) return null;
    if (!sameContent(diskDigest, proof.digest)) {
      // An edit that names its version is followed through the saves since then.
      return expectedDigest ? null : 'STALE_DIGEST: File changed before operation. Select the element again.';
    }
    const range = jsxElementRange(code, line, column, resolvedFile);
    if (!range || computeNodeHash(code.slice(range.start, range.end)) !== proof.hash) return 'STALE_NODE: Reference is stale. Select the element again.';
  } catch { return 'STALE_DIGEST: File changed before operation. Select the element again.'; }
  return null;
}
