import { execFileSync } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import * as fs from 'fs';
import * as os from 'node:os';
import * as path from 'path';
import { fileURLToPath } from 'node:url';
import { formatCliHeader, formatCliStatus } from '@srivarsank/core';
import packageInfo from '../../../package.json' with { type: 'json' };
import { assertContainedPath } from './atomic-write.js';

export interface AIEnvironmentInfo {
  antigravity: boolean;
  claude: boolean;
  cursor: boolean;
  windsurf: boolean;
  copilot: boolean;
  agentDirExists: boolean;
}

export interface InstallResult {
  success: boolean;
  /** The first target skills folder; kept for callers of the earlier API. */
  skillsDir: string;
  /** Every target skills folder, such as `.agents/skills` and `.claude/skills`. */
  skillsDirs: string[];
  /** Skill entry points and rules written, or planned in a dry run. */
  installed: string[];
  skipped: string[];
  harnesses: string[];
  /** Non-fatal warnings, such as preserved backup directories left by an interrupted forced reinstall. */
  warnings?: string[];
}

export interface InstallOptions {
  force?: boolean;
  silent?: boolean;
  dryRun?: boolean;
  /** Where to install: 'agents' (.agents/skills), 'claude' (.claude/skills) or 'all'. Default: by detection. */
  agent?: string;
  /** When set, refuse to write skills or rules if any target path resolves outside this root directory. */
  containWithin?: string;
}

const SKILL_NAMES = ['glide', 'glide-component-segregator', 'glide-setup'];

/** Where each agent reads project skills. */
const SKILL_FOLDERS: Record<string, { folder: string; label: string }> = {
  agents: { folder: path.join('.agents', 'skills'), label: 'agents that read .agents/skills (Codex, Antigravity, Cursor, and others)' },
  claude: { folder: path.join('.claude', 'skills'), label: 'Claude Code' },
};

/** Author-only content of a skill folder: test cases and test results are not instructions for an agent. */
const NOT_INSTALLED = new Set(['evals']);

/**
 * Locate the bundled or repository skills directory.
 */
export function getSkillsSourceDir(): string {
  const moduleDir = path.dirname(fileURLToPath(import.meta.url));
  const candidates = [
    path.join(moduleDir, 'skills'),
    path.join(moduleDir, '..', 'skills'),
    path.join(moduleDir, '..', '..', '..', 'skills'),
    path.resolve(process.cwd(), 'skills'),
  ];
  for (const cand of candidates) {
    if (fs.existsSync(path.join(cand, 'glide', 'SKILL.md'))) return cand;
  }
  for (const cand of candidates) {
    if (fs.existsSync(cand)) return cand;
  }
  return candidates[0];
}

/**
 * Detect available AI development environments in the target project.
 */
export function detectAIEnvironments(projectRoot: string): AIEnvironmentInfo {
  const has = (...parts: string[]) => fs.existsSync(path.join(projectRoot, ...parts));
  return {
    antigravity: has('.gemini') || has('.agents'),
    claude: has('CLAUDE.md') || has('.claude'),
    cursor: has('.cursorrules') || has('.cursor'),
    windsurf: has('.windsurfrules'),
    copilot: has('.github', 'copilot-instructions.md'),
    agentDirExists: has('.agents', 'skills'),
  };
}

/** The skill folders an install writes to. `.agents/skills` always; `.claude/skills` when the project uses Claude Code. */
function skillTargets(projectRoot: string, agent?: string): string[] {
  if (agent === 'all') return Object.keys(SKILL_FOLDERS);
  if (agent) {
    if (!SKILL_FOLDERS[agent]) throw new Error(`Unknown agent "${agent}". Use one of: ${Object.keys(SKILL_FOLDERS).join(', ')}, all.`);
    return [agent];
  }
  return detectAIEnvironments(projectRoot).claude ? ['agents', 'claude'] : ['agents'];
}

/** Whether the Glide skills are in any folder that an agent reads. */
function skillsInstalled(projectRoot: string): boolean {
  return Object.values(SKILL_FOLDERS).some(target => fs.existsSync(path.join(projectRoot, target.folder, 'glide', 'SKILL.md')));
}

const SKILL_IN_PROGRESS_MARKER = '.glide-installing';
const SHA256_HEX_RE = /^[a-f0-9]{64}$/;
const activeSkillLocks = new Set<string>();

function isSafeEntryName(name: unknown): name is string {
  return typeof name === 'string'
    && name.length > 0
    && name !== '.'
    && name !== '..'
    && !name.includes('/')
    && !name.includes('\\');
}

function isSafeRelativePath(rel: unknown): rel is string {
  if (typeof rel !== 'string' || rel.length === 0) return false;
  return rel.split('/').every(isSafeEntryName);
}

function hashFileSha256(filePath: string): string {
  return createHash('sha256').update(fs.readFileSync(filePath)).digest('hex');
}

type ProcessIdentityResult =
  | { status: 'ok'; token: string }
  | { status: 'zombie' }
  | { status: 'missing' }
  | { status: 'unavailable' };

type ProcessLiveness = 'alive' | 'eperm' | 'dead';

let cachedLinuxBootId: string | null | undefined;
let cachedLinuxPidNamespace: string | null | undefined;
let cachedOwnProcessToken: string | null | undefined;

function readLinuxBootId(): string | null {
  if (cachedLinuxBootId !== undefined) return cachedLinuxBootId;
  try {
    const id = fs.readFileSync('/proc/sys/kernel/random/boot_id', 'utf8').trim();
    cachedLinuxBootId = id.length > 0 ? id : null;
  } catch {
    cachedLinuxBootId = null;
  }
  return cachedLinuxBootId;
}

function readLinuxPidNamespace(): string | null {
  if (process.platform !== 'linux') return null;
  if (cachedLinuxPidNamespace !== undefined) return cachedLinuxPidNamespace;
  try {
    const ns = fs.readlinkSync('/proc/self/ns/pid').trim();
    cachedLinuxPidNamespace = ns.length > 0 ? ns : null;
  } catch {
    cachedLinuxPidNamespace = null;
  }
  return cachedLinuxPidNamespace;
}

/**
 * Read a platform-specific token that uniquely identifies a running process instance
 * so OS PID reuse cannot make an abandoned lock look held by an unrelated process.
 */
function readProcessInstanceToken(pid: number): ProcessIdentityResult {
  if (!Number.isInteger(pid) || pid <= 0) return { status: 'missing' };
  if (pid === process.pid && cachedOwnProcessToken !== undefined) {
    return cachedOwnProcessToken ? { status: 'ok', token: cachedOwnProcessToken } : { status: 'unavailable' };
  }

  let result: ProcessIdentityResult = { status: 'unavailable' };
  if (process.platform === 'linux') {
    try {
      const raw = fs.readFileSync(`/proc/${pid}/stat`, 'utf8');
      const closeParen = raw.lastIndexOf(')');
      if (closeParen !== -1) {
        const fields = raw.slice(closeParen + 1).trim().split(/\s+/);
        if (fields[0] === 'Z' || fields[0] === 'X') {
          result = { status: 'zombie' };
        } else {
          const startTicks = fields[19];
          const bootId = readLinuxBootId();
          if (bootId && startTicks && /^\d+$/.test(startTicks)) {
            result = { status: 'ok', token: `linux:${bootId}:${startTicks}` };
          }
        }
      }
    } catch (err: unknown) {
      const code = (err as NodeJS.ErrnoException | null)?.code;
      if (code === 'ENOENT' || code === 'ESRCH') {
        result = { status: 'missing' };
      }
    }
  } else if (process.platform === 'darwin') {
    const psBin = fs.existsSync('/bin/ps') ? '/bin/ps' : 'ps';
    try {
      const out = execFileSync(psBin, ['-o', 'state=', '-o', 'lstart=', '-p', String(pid)], {
        encoding: 'utf8',
        env: { ...process.env, LC_ALL: 'C', TZ: 'UTC' },
        timeout: 3000,
        stdio: ['ignore', 'pipe', 'pipe'],
      }).trim();
      if (!out) {
        result = { status: 'missing' };
      } else {
        const match = /^(\S+)\s+(.+)$/.exec(out);
        if (match) {
          const [, state, rawStart] = match;
          const lstart = rawStart.replace(/\s+/g, ' ').trim();
          if (state.startsWith('Z')) {
            result = { status: 'zombie' };
          } else if (lstart) {
            result = { status: 'ok', token: `darwin:${lstart}` };
          }
        }
      }
    } catch (err: unknown) {
      const e = err as { status?: number | null; stdout?: string | Buffer; stderr?: string | Buffer };
      const out = typeof e.stdout === 'string' ? e.stdout : Buffer.isBuffer(e.stdout) ? e.stdout.toString('utf8') : '';
      const errText = typeof e.stderr === 'string' ? e.stderr : Buffer.isBuffer(e.stderr) ? e.stderr.toString('utf8') : '';
      if (e.status === 1 && out.trim() === '' && errText.trim() === '') {
        result = { status: 'missing' };
      }
    }
  } else if (process.platform === 'win32') {
    const systemRoot = process.env.SystemRoot;
    const psCandidate = systemRoot ? path.join(systemRoot, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe') : '';
    const psBin = psCandidate && fs.existsSync(psCandidate) ? psCandidate : 'powershell.exe';
    const script = [
      `try { $p = Get-Process -Id ${pid} -ErrorAction Stop } catch [Microsoft.PowerShell.Commands.ProcessCommandException] { 'MISSING'; exit 0 } catch { 'UNAVAILABLE'; exit 0 }`,
      `try { $p.StartTime.ToFileTimeUtc() } catch { try { $c = Get-CimInstance -ClassName Win32_Process -Filter 'ProcessId=${pid}' -ErrorAction Stop; if ($c -and $c.CreationDate) { $c.CreationDate.ToFileTimeUtc() } else { 'UNAVAILABLE' } } catch { 'UNAVAILABLE' } }`,
    ].join('; ');
    try {
      const out = execFileSync(psBin, ['-NoProfile', '-NonInteractive', '-Command', script], {
        encoding: 'utf8',
        timeout: 5000,
        windowsHide: true,
        stdio: ['ignore', 'pipe', 'pipe'],
      }).trim();
      if (out === 'MISSING') {
        result = { status: 'missing' };
      } else if (/^\d+$/.test(out)) {
        // Normalize 100-ns FILETIME ticks to whole microseconds so Get-Process.StartTime and Win32_Process.CreationDate match identically.
        result = { status: 'ok', token: `win32:${(BigInt(out) / 10n).toString()}` };
      }
    } catch {
      result = { status: 'unavailable' };
    }
  }

  if (pid === process.pid && result.status !== 'missing' && result.status !== 'zombie') {
    cachedOwnProcessToken = result.status === 'ok' ? result.token : null;
  }
  return result;
}

function probeProcessLiveness(pid: number): ProcessLiveness {
  if (!Number.isInteger(pid) || pid <= 0) return 'dead';
  try {
    process.kill(pid, 0);
    return 'alive';
  } catch (err: unknown) {
    return (err as NodeJS.ErrnoException | null)?.code === 'EPERM' ? 'eperm' : 'dead';
  }
}

function skillLockPrefix(skill: string): string {
  return `.${skill}.glide-lock-`;
}

type InspectedSkillLock =
  | { status: 'missing' }
  | { status: 'invalid' }
  | {
    status: 'valid';
    ownerId: string;
    pid: number;
    host?: string;
    platform?: string;
    pidNamespace?: string;
    processToken?: string;
  };

function inspectSkillLock(lockPath: string, expectedPrefix: string): InspectedSkillLock {
  try {
    const stat = fs.lstatSync(lockPath);
    if (!stat.isFile()) return { status: 'invalid' };
    const parsed = JSON.parse(fs.readFileSync(lockPath, 'utf8')) as {
      ownerId?: unknown;
      pid?: unknown;
      host?: unknown;
      platform?: unknown;
      pidNamespace?: unknown;
      processToken?: unknown;
    };
    if (typeof parsed?.ownerId !== 'string' || !parsed.ownerId) return { status: 'invalid' };
    if (path.basename(lockPath) !== `${expectedPrefix}${parsed.ownerId}`) return { status: 'invalid' };
    if (typeof parsed?.pid !== 'number' || !Number.isInteger(parsed.pid) || parsed.pid <= 0) return { status: 'invalid' };
    if (parsed.host !== undefined && (typeof parsed.host !== 'string' || !parsed.host)) return { status: 'invalid' };
    if (parsed.platform !== undefined && (typeof parsed.platform !== 'string' || !parsed.platform)) return { status: 'invalid' };
    if (parsed.pidNamespace !== undefined && (typeof parsed.pidNamespace !== 'string' || !parsed.pidNamespace)) return { status: 'invalid' };
    if (parsed.processToken !== undefined && (typeof parsed.processToken !== 'string' || !parsed.processToken)) return { status: 'invalid' };
    return {
      status: 'valid',
      ownerId: parsed.ownerId,
      pid: parsed.pid,
      ...(parsed.host ? { host: parsed.host } : {}),
      ...(parsed.platform ? { platform: parsed.platform } : {}),
      ...(parsed.pidNamespace ? { pidNamespace: parsed.pidNamespace } : {}),
      ...(parsed.processToken ? { processToken: parsed.processToken } : {}),
    };
  } catch (err: unknown) {
    if ((err as NodeJS.ErrnoException | null)?.code === 'ENOENT') return { status: 'missing' };
    return { status: 'invalid' };
  }
}

/**
 * Verify whether a valid lock file still belongs to a live local publisher instance.
 * Fails closed across hosts, platforms, PID namespaces, or unreadable OS process telemetry
 * so an active publisher is never displaced, while reclaiming locks whose PID exited or was reused.
 */
function isLockOwnerLive(inspected: Extract<InspectedSkillLock, { status: 'valid' }>): boolean {
  if (inspected.host && inspected.host !== os.hostname()) return true;
  if (inspected.platform && inspected.platform !== process.platform) return true;
  if (inspected.pidNamespace) {
    const currentNs = readLinuxPidNamespace();
    if (!currentNs || currentNs !== inspected.pidNamespace) return true;
  }
  if (inspected.processToken && !inspected.processToken.startsWith(`${process.platform}:`)) return true;
  const liveness = probeProcessLiveness(inspected.pid);
  if (liveness === 'dead') return false;
  if (!inspected.processToken) return true;
  const current = readProcessInstanceToken(inspected.pid);
  if (current.status === 'zombie') return false;
  if (current.status === 'missing') {
    // Re-probe liveness so a hidden /proc entry (e.g. hidepid=2/4 or restricted ACLs)
    // never unlinks a live owner; only reclaim when kill(pid, 0) confirms the PID is dead.
    return probeProcessLiveness(inspected.pid) !== 'dead';
  }
  if (current.status === 'unavailable') return true;
  return current.token === inspected.processToken;
}

function formatSkillLockContentionError(destSkillDir: string, blockingLockPath?: string): string {
  if (blockingLockPath) {
    return `Another Glide process is currently updating "${destSkillDir}"; retry once it finishes (or remove stale lock "${blockingLockPath}" if no Glide process is running).`;
  }
  return `Another Glide process is currently updating "${destSkillDir}"; retry once it finishes.`;
}

/** Scan per-owner lock files for `skill`; remove only confirmed-dead or reused-PID lock files and return the first live/unreadable lock path if any remains. */
function scanOtherSkillLocks(targetDir: string, skill: string, ownLockName?: string): string | null {
  if (!fs.existsSync(targetDir)) return null;
  const prefix = skillLockPrefix(skill);
  let blockingLockPath: string | null = null;
  for (const name of fs.readdirSync(targetDir)) {
    if (!name.startsWith(prefix) || name === ownLockName) continue;
    const full = path.join(targetDir, name);
    const inspected = inspectSkillLock(full, prefix);
    if (inspected.status === 'missing') continue;
    if (inspected.status === 'invalid' || isLockOwnerLive(inspected)) {
      blockingLockPath ??= full;
      continue;
    }
    // Confirmed dead or reused PID on an immutable per-owner lock filename: removing it can never displace any live owner's lock.
    try { fs.unlinkSync(full); } catch {}
  }
  return blockingLockPath;
}

function findBlockingSkillLock(targetDir: string, skill: string): { inProcess: boolean; lockPath?: string } | null {
  const inProcKey = path.join(targetDir, skill);
  if (activeSkillLocks.has(inProcKey)) return { inProcess: true };
  if (!fs.existsSync(targetDir)) return null;
  const prefix = skillLockPrefix(skill);
  for (const name of fs.readdirSync(targetDir)) {
    if (!name.startsWith(prefix)) continue;
    const full = path.join(targetDir, name);
    const inspected = inspectSkillLock(full, prefix);
    if (inspected.status === 'missing') continue;
    if (inspected.status === 'invalid' || isLockOwnerLive(inspected)) return { inProcess: false, lockPath: full };
  }
  return null;
}

/**
 * Acquire a per-skill exclusive lock using immutable per-owner filenames (`<prefix><ownerId>`).
 * Because every publisher creates and releases only its own unique filename and dead-lock reclamation
 * only unlinks confirmed-dead or reused-PID unique filenames, a slow reclaimer can never displace a live owner's lock.
 */
function acquireSkillLock(
  targetDir: string,
  skill: string,
): { ok: true; release: () => void } | { ok: false; blockingLockPath?: string } {
  const inProcKey = path.join(targetDir, skill);
  if (activeSkillLocks.has(inProcKey)) return { ok: false };
  const existingBlocking = scanOtherSkillLocks(targetDir, skill);
  if (existingBlocking) return { ok: false, blockingLockPath: existingBlocking };

  const ownerId = randomUUID();
  const ownLockName = `${skillLockPrefix(skill)}${ownerId}`;
  const ownLockPath = path.join(targetDir, ownLockName);
  const tmpLockPath = path.join(targetDir, `.${skill}.glide-tmp-lock-${ownerId}`);
  const ownIdentity = readProcessInstanceToken(process.pid);
  const host = os.hostname();
  const pidNamespace = readLinuxPidNamespace();
  const payload = JSON.stringify({
    ownerId,
    pid: process.pid,
    ...(host ? { host } : {}),
    platform: process.platform,
    ...(pidNamespace ? { pidNamespace } : {}),
    ...(ownIdentity.status === 'ok' ? { processToken: ownIdentity.token } : {}),
  }) + '\n';

  try {
    fs.writeFileSync(tmpLockPath, payload, { encoding: 'utf8', mode: 0o600 });
    fs.renameSync(tmpLockPath, ownLockPath);
  } catch (err) {
    try { fs.unlinkSync(tmpLockPath); } catch {}
    throw err;
  }

  // Authoritative post-publish scan: if any concurrent publisher also published a live lock, yield by removing only our own lock.
  try {
    const concurrentBlocking = scanOtherSkillLocks(targetDir, skill, ownLockName);
    if (concurrentBlocking) {
      try { fs.unlinkSync(ownLockPath); } catch {}
      return { ok: false, blockingLockPath: concurrentBlocking };
    }
  } catch (err) {
    try { fs.unlinkSync(ownLockPath); } catch {}
    throw err;
  }

  activeSkillLocks.add(inProcKey);
  return {
    ok: true,
    release: () => {
      activeSkillLocks.delete(inProcKey);
      try { fs.unlinkSync(ownLockPath); } catch {}
    },
  };
}

let cachedGnuMvPath: string | null | undefined;

function findGnuCoreutilsMv(): string | null {
  if (process.platform !== 'linux') return null;
  if (cachedGnuMvPath !== undefined) return cachedGnuMvPath;
  const candidate = fs.existsSync('/bin/mv') ? '/bin/mv' : fs.existsSync('/usr/bin/mv') ? '/usr/bin/mv' : 'mv';
  try {
    const out = execFileSync(candidate, ['--version'], {
      encoding: 'utf8',
      timeout: 3000,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    const match = /GNU coreutils\)\s+(\d+)\.(\d+)/.exec(out);
    if (match) {
      const major = Number(match[1]);
      const minor = Number(match[2]);
      if (major > 8 || (major === 8 && minor >= 32)) {
        cachedGnuMvPath = candidate;
        return cachedGnuMvPath;
      }
    }
  } catch {
    // Non-GNU mv or unavailable.
  }
  cachedGnuMvPath = null;
  return null;
}

/**
 * Atomically publish a complete staged directory without replacing any existing destination
 * (including an empty directory or dangling symlink) using kernel no-replace semantics where available.
 */
function tryPublishStageDirNoReplace(stageDir: string, destSkillDir: string): 'published' | 'exists' | 'unsupported' {
  if (process.platform === 'win32') {
    try {
      fs.renameSync(stageDir, destSkillDir);
      return 'published';
    } catch (err: unknown) {
      const code = (err as NodeJS.ErrnoException | null)?.code;
      if ((code === 'EPERM' || code === 'EACCES' || code === 'EEXIST' || code === 'ENOTEMPTY')
        && fs.lstatSync(destSkillDir, { throwIfNoEntry: false }) !== undefined) {
        return 'exists';
      }
      throw err;
    }
  }
  if (process.platform === 'linux') {
    const mvBin = findGnuCoreutilsMv();
    if (!mvBin) return 'unsupported';
    try {
      execFileSync(mvBin, ['-T', '-n', '--', stageDir, destSkillDir], {
        timeout: 5000,
        stdio: ['ignore', 'pipe', 'pipe'],
      });
    } catch {
      // GNU mv may exit non-zero when refusing to replace or when renameat2 is unsupported.
    }
    const stageStillExists = fs.lstatSync(stageDir, { throwIfNoEntry: false }) !== undefined;
    const destExists = fs.lstatSync(destSkillDir, { throwIfNoEntry: false }) !== undefined;
    if (!stageStillExists && destExists) return 'published';
    if (stageStillExists && destExists) return 'exists';
    return 'unsupported';
  }
  return 'unsupported';
}

function findLeftoverSkillBackups(targetDir: string, skill: string): string[] {
  if (!fs.existsSync(targetDir)) return [];
  const prefix = `.${skill}.glide-bak-`;
  const backups: string[] = [];
  for (const name of fs.readdirSync(targetDir)) {
    if (!name.startsWith(prefix)) continue;
    backups.push(path.join(targetDir, name));
  }
  return backups.sort();
}

/** Write `.glide-installing` atomically via a temp file in `targetDir` so recovery never sees a truncated marker. */
function writeSkillMarkerAtomic(targetDir: string, skill: string, markerPath: string, files: Record<string, string>): void {
  const tmpMarker = path.join(targetDir, `.${skill}.glide-marker-${randomUUID()}`);
  try {
    fs.writeFileSync(tmpMarker, JSON.stringify({ files }) + '\n', 'utf8');
    fs.renameSync(tmpMarker, markerPath);
  } catch (err) {
    try { fs.unlinkSync(tmpMarker); } catch {}
    throw err;
  }
}

/** Collect every relative file and directory path inside `root` without following symlinks; returns null if any symlink or special file is found. */
function listTreePathsRecursive(root: string, prefix = ''): { files: string[]; dirs: string[] } | null {
  const files: string[] = [];
  const dirs: string[] = [];
  for (const name of fs.readdirSync(root)) {
    const full = path.join(root, name);
    const stat = fs.lstatSync(full);
    if (stat.isSymbolicLink()) return null;
    const rel = prefix ? `${prefix}/${name}` : name;
    if (stat.isDirectory()) {
      dirs.push(rel);
      const nested = listTreePathsRecursive(full, rel);
      if (!nested) return null;
      files.push(...nested.files);
      dirs.push(...nested.dirs);
    } else if (stat.isFile()) {
      files.push(rel);
    } else {
      return null;
    }
  }
  return { files, dirs };
}

interface InterruptedSkillOwnership {
  files: Record<string, string>;
  existingFiles: string[];
  existingDirs: string[];
}

/** Whether `destSkillDir` was created by an interrupted Glide skill install, holds no foreign entries, and has no user-edited files. */
function readInterruptedSkillOwnership(destSkillDir: string): InterruptedSkillOwnership | null {
  try {
    if (!fs.lstatSync(destSkillDir).isDirectory()) return null;
    const markerPath = path.join(destSkillDir, SKILL_IN_PROGRESS_MARKER);
    if (!fs.lstatSync(markerPath).isFile()) return null;
    const parsed = JSON.parse(fs.readFileSync(markerPath, 'utf8')) as { files?: unknown };
    if (!parsed?.files || typeof parsed.files !== 'object' || Array.isArray(parsed.files)) return null;
    const fileMap: Record<string, string> = {};
    const allowedDirs = new Set<string>();
    for (const [rel, digest] of Object.entries(parsed.files as Record<string, unknown>)) {
      if (!isSafeRelativePath(rel) || typeof digest !== 'string' || !SHA256_HEX_RE.test(digest)) return null;
      fileMap[rel] = digest;
      const parts = rel.split('/');
      for (let i = 1; i < parts.length; i++) {
        allowedDirs.add(parts.slice(0, i).join('/'));
      }
    }
    const actual = listTreePathsRecursive(destSkillDir);
    if (!actual) return null;
    const existingFiles: string[] = [];
    for (const rel of actual.files) {
      if (rel === SKILL_IN_PROGRESS_MARKER) continue;
      const expectedDigest = fileMap[rel];
      if (!expectedDigest) return null;
      const fullPath = path.join(destSkillDir, ...rel.split('/'));
      if (hashFileSha256(fullPath) !== expectedDigest) return null;
      existingFiles.push(rel);
    }
    for (const dir of actual.dirs) {
      if (!allowedDirs.has(dir)) return null;
    }
    return { files: fileMap, existingFiles, existingDirs: actual.dirs };
  } catch {
    return null;
  }
}

/** Remove only verified regular files recorded in `interrupted`, then remove empty directories bottom-up. Returns false if foreign or modified content is encountered. */
function removeRecordedInterruptedFiles(destSkillDir: string, interrupted: InterruptedSkillOwnership): boolean {
  for (const rel of interrupted.existingFiles) {
    const full = path.join(destSkillDir, ...rel.split('/'));
    try {
      const stat = fs.lstatSync(full);
      if (!stat.isFile()) return false;
      if (hashFileSha256(full) !== interrupted.files[rel]) return false;
      fs.unlinkSync(full);
    } catch (err: unknown) {
      if ((err as NodeJS.ErrnoException | null)?.code === 'ENOENT') continue;
      return false;
    }
  }
  const dirsBottomUp = [...interrupted.existingDirs].sort((a, b) => b.length - a.length);
  for (const dir of dirsBottomUp) {
    const full = path.join(destSkillDir, ...dir.split('/'));
    try {
      fs.rmdirSync(full);
    } catch (err: unknown) {
      const code = (err as NodeJS.ErrnoException | null)?.code;
      if (code === 'ENOENT') continue;
      // Non-empty directory means another writer added unrecorded content; stop and preserve it.
      return false;
    }
  }
  return true;
}

/** Publish a staged skill directory atomically, preserving pre-existing directories and user edits unless `force` is true while safely recovering unchanged interrupted Glide installs. */
export function publishSkillDirectory(stageDir: string, destSkillDir: string, force: boolean): 'installed' | 'skipped' {
  const targetDir = path.dirname(destSkillDir);
  const skill = path.basename(destSkillDir);
  const markerPath = path.join(destSkillDir, SKILL_IN_PROGRESS_MARKER);
  let backupDir: string | null = null;
  let createdDestDir = false;
  let recovering = false;
  const movedFiles: string[] = [];
  const createdSubdirs: string[] = [];
  let lock: { release: () => void } | null = null;
  try {
    const acquired = acquireSkillLock(targetDir, skill);
    if (!acquired.ok) {
      throw new Error(formatSkillLockContentionError(destSkillDir, acquired.blockingLockPath));
    }
    lock = { release: acquired.release };
    if (!force) {
      const stagedTree = listTreePathsRecursive(stageDir);
      if (!stagedTree) {
        throw new Error(`Staged skill directory "${stageDir}" contains unsupported entries.`);
      }
      // Prefer a single atomic kernel no-replace publish (Windows renameSync / Linux GNU mv -T -n -> renameat2)
      // so a fresh install never passes through an empty-directory window and never replaces an existing empty dir.
      const atomicOutcome = tryPublishStageDirNoReplace(stageDir, destSkillDir);
      if (atomicOutcome === 'published') {
        return 'installed';
      }
      const stagedFiles = [...stagedTree.files].sort((a, b) => {
        if (a === 'SKILL.md') return 1;
        if (b === 'SKILL.md') return -1;
        return a.localeCompare(b);
      });
      const stagedHashes: Record<string, string> = {};
      for (const rel of stagedFiles) {
        stagedHashes[rel] = hashFileSha256(path.join(stageDir, ...rel.split('/')));
      }
      let interrupted: InterruptedSkillOwnership | null = null;
      if (atomicOutcome === 'exists') {
        interrupted = readInterruptedSkillOwnership(destSkillDir);
        if (!interrupted) {
          try { fs.rmSync(stageDir, { recursive: true, force: true }); } catch {}
          return 'skipped';
        }
        recovering = true;
      } else {
        // Fallback when OS atomic no-replace directory rename is unavailable: claim destSkillDir with mkdir
        // (no recursive flag) so a pre-existing directory, even an empty one created concurrently, is never replaced.
        try {
          fs.mkdirSync(destSkillDir);
          createdDestDir = true;
        } catch (mkdirErr: unknown) {
          if ((mkdirErr as NodeJS.ErrnoException | null)?.code === 'EEXIST') {
            interrupted = readInterruptedSkillOwnership(destSkillDir);
            if (!interrupted) {
              try { fs.rmSync(stageDir, { recursive: true, force: true }); } catch {}
              return 'skipped';
            }
            recovering = true;
          } else {
            throw mkdirErr;
          }
        }
      }
      if (recovering && interrupted) {
        if (!removeRecordedInterruptedFiles(destSkillDir, interrupted)) {
          try { fs.rmSync(stageDir, { recursive: true, force: true }); } catch {}
          return 'skipped';
        }
      }
      writeSkillMarkerAtomic(targetDir, skill, markerPath, stagedHashes);
      for (const rel of stagedFiles) {
        const parts = rel.split('/');
        for (let i = 1; i < parts.length; i++) {
          const subRel = parts.slice(0, i).join('/');
          const subFull = path.join(destSkillDir, ...parts.slice(0, i));
          try {
            fs.mkdirSync(subFull);
            createdSubdirs.push(subRel);
          } catch (dirErr: unknown) {
            if ((dirErr as NodeJS.ErrnoException | null)?.code !== 'EEXIST') throw dirErr;
            if (!fs.lstatSync(subFull).isDirectory()) throw dirErr;
          }
        }
        const srcFile = path.join(stageDir, ...parts);
        const destFile = path.join(destSkillDir, ...parts);
        fs.renameSync(srcFile, destFile);
        movedFiles.push(rel);
      }
      fs.unlinkSync(markerPath);
      try { fs.rmSync(stageDir, { recursive: true, force: true }); } catch {}
      return 'installed';
    }
    if (fs.existsSync(destSkillDir)) {
      backupDir = path.join(targetDir, `.${skill}.glide-bak-${randomUUID()}`);
      fs.renameSync(destSkillDir, backupDir);
    }
    fs.renameSync(stageDir, destSkillDir);
    if (backupDir) {
      try { fs.rmSync(backupDir, { recursive: true, force: true }); } catch {}
      backupDir = null;
    }
    return 'installed';
  } catch (err) {
    try { fs.rmSync(stageDir, { recursive: true, force: true }); } catch {}
    if (createdDestDir || recovering) {
      // Remove only regular files moved by this run and empty directories we created so foreign files survive.
      let rollbackClean = true;
      for (const rel of movedFiles) {
        try { fs.unlinkSync(path.join(destSkillDir, ...rel.split('/'))); } catch { rollbackClean = false; }
      }
      for (const subRel of [...createdSubdirs].reverse()) {
        try { fs.rmdirSync(path.join(destSkillDir, ...subRel.split('/'))); } catch {}
      }
      if (createdDestDir && rollbackClean) {
        try { fs.unlinkSync(markerPath); } catch {}
        try { fs.rmdirSync(destSkillDir); } catch {}
      }
    }
    if (backupDir && !fs.existsSync(destSkillDir)) {
      try { fs.renameSync(backupDir, destSkillDir); } catch {}
    }
    throw err;
  } finally {
    lock?.release();
  }
}

/**
 * Copy the Glide skills into the project folders that AI agents read.
 * A skill that is already there is left alone unless `force` is set; with `force`
 * the folder is replaced, so files from an older version do not stay behind.
 * A dry run reports the same plan without writing anything.
 */
export function installSkills(projectRoot: string, options: InstallOptions = {}): InstallResult {
  const sourceDir = getSkillsSourceDir();
  const envInfo = detectAIEnvironments(projectRoot);
  const targets = skillTargets(projectRoot, options.agent);
  const installed: string[] = [];
  const skipped: string[] = [];
  const harnesses: string[] = [];
  const warnings: string[] = [];
  if (envInfo.antigravity) harnesses.push('Antigravity IDE');
  if (envInfo.claude) harnesses.push('Claude Code');
  if (envInfo.cursor) harnesses.push('Cursor');
  if (envInfo.windsurf) harnesses.push('Windsurf');
  if (envInfo.copilot) harnesses.push('GitHub Copilot');

  for (const target of targets) {
    const targetDir = path.join(projectRoot, SKILL_FOLDERS[target].folder);
    for (const skill of SKILL_NAMES) {
      const srcSkillDir = path.join(sourceDir, skill);
      const destSkillDir = path.join(targetDir, skill);
      const destSkillFile = path.join(destSkillDir, 'SKILL.md');
      if (options.containWithin) {
        assertContainedPath(destSkillDir, options.containWithin);
      }
      const blockingLock = findBlockingSkillLock(targetDir, skill);
      if (blockingLock) {
        throw new Error(formatSkillLockContentionError(destSkillDir, blockingLock.lockPath));
      }
      for (const leftoverBackup of findLeftoverSkillBackups(targetDir, skill)) {
        warnings.push(`Leftover backup from an interrupted forced reinstall is preserved at "${leftoverBackup}"; inspect or remove it manually.`);
      }
      const hasExistingDir = fs.existsSync(destSkillDir);
      const interruptedInstall = hasExistingDir && readInterruptedSkillOwnership(destSkillDir) !== null;
      if (!fs.existsSync(path.join(srcSkillDir, 'SKILL.md')) || (hasExistingDir && !options.force && !interruptedInstall)) {
        skipped.push(destSkillFile);
        continue;
      }
      if (!options.dryRun) {
        fs.mkdirSync(targetDir, { recursive: true });
        const stageDir = path.join(targetDir, `.${skill}.glide-tmp-${randomUUID()}`);
        try {
          fs.cpSync(srcSkillDir, stageDir, {
            recursive: true,
            filter: source => !NOT_INSTALLED.has(path.basename(source)) || path.dirname(source) !== srcSkillDir,
          });
        } catch (err) {
          try { fs.rmSync(stageDir, { recursive: true, force: true }); } catch {}
          throw err;
        }
        if (publishSkillDirectory(stageDir, destSkillDir, Boolean(options.force)) === 'skipped') {
          skipped.push(destSkillFile);
          continue;
        }
      }
      installed.push(destSkillFile);
    }
  }

  // Cursor reads rules, not skill folders: a rule points it at the installed skills.
  if (envInfo.cursor) {
    const cursorMdcFile = path.join(projectRoot, '.cursor', 'rules', 'glide.mdc');
    if (options.containWithin) {
      assertContainedPath(cursorMdcFile, options.containWithin);
    }
    if (fs.existsSync(cursorMdcFile) && !options.force) {
      skipped.push(cursorMdcFile);
    } else if (options.dryRun) {
      installed.push(cursorMdcFile);
    } else {
      try {
        fs.mkdirSync(path.dirname(cursorMdcFile), { recursive: true });
        fs.writeFileSync(cursorMdcFile, `---
description: Glide visual editor: how to find and edit UI source in this project
globs: *
alwaysApply: false
---
# Glide
- This project uses the Glide visual editor. Before a UI change, read \`.agents/skills/glide/SKILL.md\`.
- To find a component by name, read \`.agents/skills/glide-component-segregator/SKILL.md\`.
`, 'utf-8');
        installed.push(cursorMdcFile);
      } catch {
        // Non-critical
      }
    }
  }

  if (!options.silent) {
    if (options.dryRun) {
      console.log(formatCliHeader(packageInfo.version));
      console.log(formatCliStatus('info', 'Dry run. No files were written.'));
      for (const file of installed) {
        // Reinstalling a skill replaces its whole folder, not just SKILL.md.
        const existing = path.basename(file) === 'SKILL.md' ? path.dirname(file) : file;
        console.log(`     Would ${fs.existsSync(existing) ? 'replace' : 'create'} ${file}`);
      }
      for (const file of skipped) console.log(`     Would skip ${file}`);
    } else if (installed.length > 0) {
      console.log(formatCliHeader(packageInfo.version));
      console.log(formatCliStatus('ok', `Installed skills (${SKILL_NAMES.join(', ')})`));
      for (const target of targets) console.log(`     ${SKILL_FOLDERS[target].folder}${path.sep}  ${SKILL_FOLDERS[target].label}`);
      if (!targets.includes('claude')) console.log(formatCliStatus('info', 'For Claude Code, run: npx @srivarsank/glide install-skills --agent claude'));
    } else if (skipped.length > 0) {
      console.log(formatCliStatus('info', 'The Glide skills are already installed. Use --force to replace them with this version.'));
    }
    for (const warning of warnings) {
      console.log(formatCliStatus('warn', warning));
    }
  }

  const skillsDirs = targets.map(target => path.join(projectRoot, SKILL_FOLDERS[target].folder));
  return {
    success: installed.length > 0 || skipped.length > 0,
    skillsDir: skillsDirs[0],
    skillsDirs,
    installed,
    skipped,
    harnesses,
    ...(warnings.length > 0 ? { warnings } : {}),
  };
}

/**
 * Install the skills when the command asks for it; otherwise only say how.
 * Starting the editor never writes skill files into the project by itself.
 */
export async function promptOrInstallSkills(
  projectRoot: string,
  argv: string[] = process.argv,
  options: { deferTip?: boolean } = {},
): Promise<boolean> {
  const args = argv.slice(2);
  if (args.includes('--no-skills') || args.includes('--skip-skills')) return false;

  const explicitInstall = ['--install-skills', '-i', 'install-skills', 'init', '--init'].some(flag => args.includes(flag));
  if (explicitInstall) {
    let agent: string | undefined;
    for (let i = 0; i < args.length; i++) {
      const option = args[i];
      if (option !== '--agent' && !option.startsWith('--agent=')) continue;
      const value = (option === '--agent' ? args[++i] : option.slice('--agent='.length))?.trim();
      if (!value || value.startsWith('-')) throw new Error('Missing agent name after --agent.');
      // Keep the first value, but validate that every occurrence has one.
      agent ??= value;
    }

    const dryRun = args.includes('--dry-run');
    const json = args.includes('--json');
    const result = installSkills(projectRoot, {
      // An explicit install brings the project to this version, unless only missing skills are wanted.
      force: true,
      agent,
      dryRun,
      silent: json,
    });
    if (json) console.log(JSON.stringify({ ...result, dryRun }));
    return true;
  }

  if (skillsInstalled(projectRoot)) return true;
  if (!options.deferTip) {
    console.log(formatCliStatus('info', 'Tip: to teach your AI coding agent about Glide, run: npx @srivarsank/glide install-skills'));
  }
  return false;
}
