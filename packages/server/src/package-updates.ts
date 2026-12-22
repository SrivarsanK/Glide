import { execFile } from 'node:child_process';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);
const NPM_PACKUMENT_URL = 'https://registry.npmjs.org/@srivarsank/glide';
const REMOTE_CHANGELOG_URL = 'https://raw.githubusercontent.com/SrivarsanK/Glide/main/CHANGELOG.md';
const GLIDE_PKG_NAME = '@srivarsank/glide';

interface ChangelogItem {
  title: string;
  detail: string;
}

interface ChangelogSection {
  kind: 'Added' | 'Fixed' | 'Changed' | 'Breaking' | 'Docs' | string;
  items: ChangelogItem[];
}

export interface ChangelogRelease {
  version: string;
  date: string;
  latest: boolean;
  sections: Array<{ kind: string; items: Array<{ title: string; detail: string }> }>;
}

export interface PendingRelease extends ChangelogRelease {
  summary: string;
}

export interface PackageManagerCommand {
  manager: 'npm' | 'pnpm' | 'yarn' | 'bun';
  binary: string;
  args: string[];
  displayCommand: string;
  devFlag: boolean;
}

export interface UpdateCheckResult {
  ok: boolean;
  status: 'available' | 'up-to-date' | 'offline';
  currentVersion: string;
  latestVersion: string;
  pendingReleases: PendingRelease[];
  installCommand: string;
  packageManager: PackageManagerCommand['manager'];
  checkedAt: string;
  error?: string;
}

export interface UpdateInstallResult {
  ok: boolean;
  currentVersion: string;
  targetVersion: string;
  appliedVersions: string[];
  logs: string[];
  restartRequired: boolean;
  packageManager: PackageManagerCommand['manager'];
  installCommand: string;
  error?: string;
}

interface NpmPackumentLike {
  'dist-tags'?: { latest?: string };
  versions?: Record<string, { description?: string }>;
  time?: Record<string, string>;
}

const moduleDir = path.dirname(fileURLToPath(import.meta.url));

/** Compare two SemVer version strings numerically on major.minor.patch (+ prerelease < stable). */
export function compareSemver(a: string, b: string): number {
  const parse = (raw: string) => {
    const cleaned = String(raw || '').trim().replace(/^v/, '');
    const [core, pre = ''] = cleaned.split('-', 2);
    const parts = core.split('.').map(n => Number.parseInt(n, 10) || 0);
    return {
      major: parts[0] || 0,
      minor: parts[1] || 0,
      patch: parts[2] || 0,
      pre,
    };
  };
  const pa = parse(a);
  const pb = parse(b);
  if (pa.major !== pb.major) return pa.major - pb.major;
  if (pa.minor !== pb.minor) return pa.minor - pb.minor;
  if (pa.patch !== pb.patch) return pa.patch - pb.patch;
  if (pa.pre === pb.pre) return 0;
  if (!pa.pre) return 1;
  if (!pb.pre) return -1;
  return pa.pre < pb.pre ? -1 : 1;
}

function parseChangelogBullet(rawLine: string): ChangelogItem | null {
  const trimmed = rawLine.trim();
  if (!trimmed.startsWith('- ')) return null;
  const content = trimmed.slice(2).trim();
  if (!content) return null;
  const boldMatch = /^\*\*([^*]+)\*\*\s*:\s*(.+)$/.exec(content);
  if (boldMatch) {
    return { title: boldMatch[1].trim(), detail: boldMatch[2].trim() };
  }
  const colonIdx = content.indexOf(': ');
  if (colonIdx > 0 && colonIdx <= 64 && !content.slice(0, colonIdx).includes('`')) {
    return {
      title: content.slice(0, colonIdx).replace(/\*\*/g, '').trim(),
      detail: content.slice(colonIdx + 2).trim(),
    };
  }
  return {
    title: '',
    detail: content.replace(/\*\*([^*]+)\*\*/g, '$1'),
  };
}

/** Parse Keep-a-Changelog Markdown into structured releases. */
export function parseChangelogMarkdown(markdown: string): ChangelogRelease[] {
  const releases: ChangelogRelease[] = [];
  let currentRelease: ChangelogRelease | null = null;
  let currentSection: ChangelogSection | null = null;

  for (const rawLine of String(markdown || '').split(/\r?\n/)) {
    const line = rawLine.trim();
    const relMatch = /^##\s+\[?v?(\d+\.\d+\.\d+[^\s\]]*)\]?(?:\s+[—–-]\s+(.+))?$/.exec(line);
    if (relMatch) {
      currentRelease = {
        version: relMatch[1],
        date: (relMatch[2] || '').trim(),
        latest: releases.length === 0,
        sections: [],
      };
      releases.push(currentRelease);
      currentSection = null;
      continue;
    }

    if (!currentRelease) continue;

    const secMatch = /^###\s+(.+)$/.exec(line);
    if (secMatch) {
      const kind = secMatch[1].trim();
      currentSection = { kind, items: [] };
      currentRelease.sections.push(currentSection);
      continue;
    }

    if (line.startsWith('- ')) {
      if (!currentSection) {
        currentSection = { kind: 'Changed', items: [] };
        currentRelease.sections.push(currentSection);
      }
      const item = parseChangelogBullet(line);
      if (item) currentSection.items.push(item);
    }
  }

  return releases.filter(rel => rel.sections.some(sec => sec.items.length > 0));
}

/** Read the currently installed @srivarsank/glide version from nearby package manifests. */
export function readInstalledGlideVersion(): string {
  let serverFallback: string | null = null;
  let dir = moduleDir;
  for (let depth = 0; depth < 6; depth++, dir = path.dirname(dir)) {
    const candidate = path.join(dir, 'package.json');
    try {
      if (fs.existsSync(candidate)) {
        const pkg = JSON.parse(fs.readFileSync(candidate, 'utf8')) as { name?: string; version?: string };
        const ver = typeof pkg?.version === 'string' ? pkg.version.trim() : '';
        if (ver && pkg?.name === GLIDE_PKG_NAME) return ver;
        if (ver && pkg?.name === '@srivarsank/server' && !serverFallback) serverFallback = ver;
      }
    } catch {
      // Try next parent candidate.
    }
    const parent = path.dirname(dir);
    if (parent === dir) break;
  }
  return serverFallback ?? '0.0.0';
}

/** Read structured release history from the bundled CHANGELOG.md. */
export function readBundledChangelog(): ChangelogRelease[] {
  const candidates = [
    path.resolve(moduleDir, 'CHANGELOG.md'),
    path.resolve(moduleDir, '../CHANGELOG.md'),
    path.resolve(moduleDir, '../../CHANGELOG.md'),
    path.resolve(moduleDir, '../../../CHANGELOG.md'),
  ];
  for (const candidate of candidates) {
    try {
      if (!fs.existsSync(candidate)) continue;
      return parseChangelogMarkdown(fs.readFileSync(candidate, 'utf8'));
    } catch {
      // Try next candidate.
    }
  }
  return [];
}

function summarizeRelease(sections: ChangelogSection[], version: string): string {
  const firstItem = sections[0]?.items[0];
  if (!firstItem) return `Published @srivarsank/glide v${version} on npm.`;
  const raw = firstItem.title ? `${firstItem.title} — ${firstItem.detail}` : firstItem.detail;
  return raw.length > 132 ? `${raw.slice(0, 129).trimEnd()}...` : raw;
}

/** Compute every stable missed release strictly above installedVersion up to npm dist-tags.latest. */
export function computeMissedReleases(
  installedVersion: string,
  npmPackument: NpmPackumentLike,
  changelogReleases: ChangelogRelease[]
): PendingRelease[] {
  const latestVersion = String(npmPackument?.['dist-tags']?.latest || installedVersion).trim();
  const byVersion = new Map(changelogReleases.map(rel => [rel.version, rel]));
  const versionMap = npmPackument?.versions || {};

  const missedVersions = Object.keys(versionMap)
    .filter(ver => /^\d+\.\d+\.\d+$/.test(ver))
    .filter(ver => compareSemver(ver, installedVersion) > 0 && compareSemver(ver, latestVersion) <= 0)
    .sort(compareSemver);

  return missedVersions.map(version => {
    const matched = byVersion.get(version);
    const meta = versionMap[version];
    const date = matched?.date || npmPackument?.time?.[version]?.slice(0, 10) || '';
    const sections: ChangelogSection[] = matched && matched.sections.length > 0
      ? matched.sections.map(sec => ({ kind: sec.kind, items: sec.items.map(it => ({ ...it })) }))
      : [{
          kind: 'Changed',
          items: [{
            title: `${GLIDE_PKG_NAME} v${version}`,
            detail: meta?.description || 'Published release on npm registry.',
          }],
        }];
    return {
      version,
      date,
      latest: version === latestVersion,
      summary: summarizeRelease(sections, version),
      sections,
    };
  });
}

function resolveNpmCliJs(): string | null {
  const candidates = [
    process.env.npm_execpath,
    path.join(path.dirname(process.execPath), 'node_modules/npm/bin/npm-cli.js'),
    path.resolve(path.dirname(process.execPath), '../lib/node_modules/npm/bin/npm-cli.js'),
  ];
  return candidates.find(candidate => candidate && candidate.endsWith('.js') && fs.existsSync(candidate)) || null;
}

type DetectedPackageManager = 'npm' | 'pnpm' | 'yarn' | 'bun';

const PACKAGE_MANAGER_PATTERN = /^(pnpm|yarn|bun|npm)(?:@|$)/;

function lockfileManagerIn(dir: string): DetectedPackageManager | null {
  if (fs.existsSync(path.join(dir, 'pnpm-lock.yaml'))) return 'pnpm';
  if (fs.existsSync(path.join(dir, 'yarn.lock'))) return 'yarn';
  if (fs.existsSync(path.join(dir, 'bun.lock')) || fs.existsSync(path.join(dir, 'bun.lockb'))) return 'bun';
  if (fs.existsSync(path.join(dir, 'package-lock.json'))) return 'npm';
  return null;
}

function packageManagerFromField(value: unknown): DetectedPackageManager | null {
  if (typeof value !== 'string') return null;
  const match = PACKAGE_MANAGER_PATTERN.exec(value);
  return match ? match[1] as DetectedPackageManager : null;
}

function commandFor(manager: DetectedPackageManager, devFlag: boolean, targetPkg: string): PackageManagerCommand {
  let args: string[];
  if (manager === 'npm') {
    args = devFlag ? ['install', '-D', targetPkg] : ['install', targetPkg];
  } else if (manager === 'bun') {
    args = devFlag ? ['add', '-d', targetPkg] : ['add', targetPkg];
  } else {
    args = devFlag ? ['add', '-D', targetPkg] : ['add', targetPkg];
  }
  return { manager, binary: manager, args, displayCommand: `${manager} ${args.join(' ')}`, devFlag };
}

function findLockfileUpward(startDir: string): DetectedPackageManager | null {
  let dir = startDir;
  for (let depth = 0; depth < 10; depth++) {
    const found = lockfileManagerIn(dir);
    if (found) return found;
    if (fs.existsSync(path.join(dir, '.git'))) return null;
    const parent = path.dirname(dir);
    if (parent === dir) return null;
    dir = parent;
  }
  return null;
}

/** Detect the consumer package manager and whether @srivarsank/glide is dev vs prod dependency. */
export function detectPackageManager(projectRoot: string, targetPkg = `${GLIDE_PKG_NAME}@latest`): PackageManagerCommand {
  let devFlag = true;
  let packageManagerField: unknown = null;
  try {
    const pkgPath = path.join(projectRoot, 'package.json');
    if (fs.existsSync(pkgPath)) {
      const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8')) as {
        dependencies?: Record<string, string>;
        devDependencies?: Record<string, string>;
        packageManager?: unknown;
      };
      if (pkg.dependencies?.[GLIDE_PKG_NAME] && !pkg.devDependencies?.[GLIDE_PKG_NAME]) {
        devFlag = false;
      }
      packageManagerField = pkg.packageManager;
    }
  } catch {
    devFlag = true;
  }

  const localManager = lockfileManagerIn(projectRoot);
  if (localManager) {
    return commandFor(localManager, devFlag, targetPkg);
  }
  const fromField = packageManagerFromField(packageManagerField);
  if (fromField) {
    return commandFor(fromField, devFlag, targetPkg);
  }
  const upwardManager = findLockfileUpward(projectRoot);
  if (upwardManager) {
    return commandFor(upwardManager, devFlag, targetPkg);
  }
  return commandFor('npm', devFlag, targetPkg);
}

function mergeChangelogLists(primary: ChangelogRelease[], fallback: ChangelogRelease[]): ChangelogRelease[] {
  const byVersion = new Map<string, ChangelogRelease>();
  for (const rel of fallback) byVersion.set(rel.version, rel);
  for (const rel of primary) byVersion.set(rel.version, rel);
  return [...byVersion.values()].sort((a, b) => compareSemver(b.version, a.version));
}

/** Query npm registry for @srivarsank/glide dist-tags.latest and resolve all missed changelogs. */
export async function fetchNpmUpdateStatus(
  installedVersion: string,
  projectRoot: string,
  options: { fetchImpl?: typeof fetch } = {}
): Promise<UpdateCheckResult> {
  const pm = detectPackageManager(projectRoot);
  const checkedAt = new Date().toISOString();

  if (process.env.GLIDE_DISABLE_UPDATE_CHECK === '1') {
    return {
      ok: false,
      status: 'offline',
      currentVersion: installedVersion,
      latestVersion: installedVersion,
      pendingReleases: [],
      installCommand: pm.displayCommand,
      packageManager: pm.manager,
      checkedAt,
      error: 'Update check disabled by GLIDE_DISABLE_UPDATE_CHECK.',
    };
  }

  const fetchImpl = options.fetchImpl ?? fetch;
  const localChangelog = readBundledChangelog();

  try {
    const response = await fetchImpl(NPM_PACKUMENT_URL, {
      headers: { Accept: 'application/json' },
      signal: AbortSignal.timeout(4500),
    });
    if (!response.ok) {
      throw new Error(`HTTP ${response.status}`);
    }
    const packument = await response.json() as NpmPackumentLike;
    const latestVersion = String(packument?.['dist-tags']?.latest || installedVersion).trim();
    let mergedChangelog = localChangelog;

    if (compareSemver(latestVersion, installedVersion) > 0) {
      try {
        const changelogRes = await fetchImpl(REMOTE_CHANGELOG_URL, {
          headers: { Accept: 'text/plain' },
          signal: AbortSignal.timeout(3000),
        });
        if (changelogRes.ok) {
          const remoteReleases = parseChangelogMarkdown(await changelogRes.text());
          mergedChangelog = mergeChangelogLists(remoteReleases, localChangelog);
        }
      } catch {
        // Remote changelog is best-effort; bundled + npm metadata fallback covers offline/rate-limit.
      }
    }

    const pendingReleases = computeMissedReleases(installedVersion, packument, mergedChangelog);
    return {
      ok: true,
      status: pendingReleases.length > 0 ? 'available' : 'up-to-date',
      currentVersion: installedVersion,
      latestVersion,
      pendingReleases,
      installCommand: pm.displayCommand,
      packageManager: pm.manager,
      checkedAt,
    };
  } catch (err) {
    return {
      ok: false,
      status: 'offline',
      currentVersion: installedVersion,
      latestVersion: installedVersion,
      pendingReleases: [],
      installCommand: pm.displayCommand,
      packageManager: pm.manager,
      checkedAt,
      error: err instanceof Error ? `Unable to reach registry.npmjs.org (${err.message})` : 'Unable to reach registry.npmjs.org',
    };
  }
}

export type ExecCommandFn = (
  file: string,
  args: string[],
  options: { cwd: string; env: NodeJS.ProcessEnv; windowsHide: boolean; timeout: number; shell?: boolean }
) => Promise<{ stdout: string; stderr: string }>;

/** Run a detected package manager command with sanitized allow-scripts env and safe Windows npm invocation. */
export async function executePackageManagerCommand(
  pm: PackageManagerCommand,
  projectRoot: string,
  options: { timeoutMs?: number; execCommand?: ExecCommandFn } = {},
): Promise<void> {
  const timeout = options.timeoutMs ?? 120000;
  const cleanEnv = Object.fromEntries(
    Object.entries(process.env).filter(([key]) => !/^npm_config_allow[-_]scripts$/i.test(key)),
  );
  const execRunner: ExecCommandFn = options.execCommand ?? (async (file, args, opts) => {
    const res = await execFileAsync(file, args, { ...opts, encoding: 'utf8' });
    return { stdout: String(res.stdout || ''), stderr: String(res.stderr || '') };
  });

  if (pm.manager === 'npm') {
    const npmCli = resolveNpmCliJs();
    if (npmCli) {
      await execRunner(process.execPath, [npmCli, ...pm.args], {
        cwd: projectRoot,
        env: cleanEnv,
        windowsHide: true,
        timeout,
      });
      return;
    }
  }
  await execRunner(pm.binary, pm.args, {
    cwd: projectRoot,
    env: cleanEnv,
    windowsHide: true,
    timeout,
    shell: process.platform === 'win32',
  });
}

/** Install @srivarsank/glide@latest in the user project using the detected package manager. */
export async function runPackageUpdate(
  projectRoot: string,
  installedVersion: string,
  options: { fetchImpl?: typeof fetch; execCommand?: ExecCommandFn } = {}
): Promise<UpdateInstallResult> {
  const pm = detectPackageManager(projectRoot);
  const pkgJsonPath = path.join(projectRoot, 'package.json');
  if (!fs.existsSync(pkgJsonPath)) {
    return {
      ok: false,
      currentVersion: installedVersion,
      targetVersion: installedVersion,
      appliedVersions: [],
      logs: [`Missing package.json in ${projectRoot}`],
      restartRequired: false,
      packageManager: pm.manager,
      installCommand: pm.displayCommand,
      error: 'No package.json found in project root.',
    };
  }

  const status = await fetchNpmUpdateStatus(installedVersion, projectRoot, { fetchImpl: options.fetchImpl });
  const targetVersion = status.ok ? status.latestVersion : installedVersion;
  const appliedVersions = status.pendingReleases.map(rel => rel.version);
  const logs: string[] = [
    status.ok
      ? `GET ${NPM_PACKUMENT_URL} -> latest v${targetVersion} (${appliedVersions.length} pending)`
      : `Offline precheck (${status.error || 'continuing install to @latest'})`,
  ];
  if (appliedVersions.length > 0) {
    logs.push(`Applying sequential updates: ${appliedVersions.join(', ')}`);
  }
  logs.push(`Running: ${pm.displayCommand}`);

  try {
    await executePackageManagerCommand(pm, projectRoot, { execCommand: options.execCommand });
    logs.push(`Installed ${GLIDE_PKG_NAME}@${targetVersion}. Restart your dev server or Glide CLI to load the new version.`);
    return {
      ok: true,
      currentVersion: installedVersion,
      targetVersion,
      appliedVersions,
      logs,
      restartRequired: true,
      packageManager: pm.manager,
      installCommand: pm.displayCommand,
    };
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    logs.push(`Install failed: ${message}`);
    return {
      ok: false,
      currentVersion: installedVersion,
      targetVersion,
      appliedVersions,
      logs,
      restartRequired: false,
      packageManager: pm.manager,
      installCommand: pm.displayCommand,
      error: message,
    };
  }
}
