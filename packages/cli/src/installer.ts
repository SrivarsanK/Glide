import { randomUUID } from 'node:crypto';
import * as fs from 'fs';
import * as path from 'path';
import { fileURLToPath } from 'node:url';
import { formatCliHeader, formatCliStatus } from '@srivarsank/core';
import packageInfo from '../../../package.json' with { type: 'json' };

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
}

export interface InstallOptions {
  force?: boolean;
  silent?: boolean;
  dryRun?: boolean;
  /** Where to install: 'agents' (.agents/skills), 'claude' (.claude/skills) or 'all'. Default: by detection. */
  agent?: string;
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

/** Whether `destSkillDir` was created by an interrupted Glide skill install and holds no foreign files or subdirectories (at any depth). */
function readInterruptedSkillOwnership(destSkillDir: string): { entries: Set<string>; files: Set<string> } | null {
  try {
    if (!fs.lstatSync(destSkillDir).isDirectory()) return null;
    const markerPath = path.join(destSkillDir, SKILL_IN_PROGRESS_MARKER);
    if (!fs.lstatSync(markerPath).isFile()) return null;
    const parsed = JSON.parse(fs.readFileSync(markerPath, 'utf8')) as { entries?: unknown; files?: unknown };
    if (!Array.isArray(parsed?.entries) || !parsed.entries.every(isSafeEntryName)) return null;
    if (!Array.isArray(parsed?.files) || !parsed.files.every(isSafeRelativePath)) return null;
    const allowedEntries = new Set<string>(parsed.entries);
    const allowedFiles = new Set<string>(parsed.files);
    const allowedDirs = new Set<string>(parsed.entries);
    for (const rel of allowedFiles) {
      const parts = rel.split('/');
      for (let i = 1; i < parts.length; i++) {
        allowedDirs.add(parts.slice(0, i).join('/'));
      }
    }
    for (const name of fs.readdirSync(destSkillDir)) {
      if (name !== SKILL_IN_PROGRESS_MARKER && !allowedEntries.has(name)) return null;
    }
    const actual = listTreePathsRecursive(destSkillDir);
    if (!actual) return null;
    for (const rel of actual.files) {
      if (rel !== SKILL_IN_PROGRESS_MARKER && !allowedFiles.has(rel)) return null;
    }
    for (const dir of actual.dirs) {
      if (!allowedDirs.has(dir)) return null;
    }
    return { entries: allowedEntries, files: allowedFiles };
  } catch {
    return null;
  }
}

/** Publish a staged skill directory atomically, preserving pre-existing directories (even empty ones) unless `force` is true and recovering interrupted Glide installs. */
export function publishSkillDirectory(stageDir: string, destSkillDir: string, force: boolean): 'installed' | 'skipped' {
  const targetDir = path.dirname(destSkillDir);
  const skill = path.basename(destSkillDir);
  const markerPath = path.join(destSkillDir, SKILL_IN_PROGRESS_MARKER);
  let backupDir: string | null = null;
  let createdDestDir = false;
  let recovering = false;
  const movedEntries: string[] = [];
  try {
    if (!force) {
      const entries = fs.readdirSync(stageDir).sort((a, b) => {
        if (a === 'SKILL.md') return 1;
        if (b === 'SKILL.md') return -1;
        return a.localeCompare(b);
      });
      const stagedFiles = listTreePathsRecursive(stageDir)?.files ?? [];
      let interrupted: { entries: Set<string>; files: Set<string> } | null = null;
      // Claim destSkillDir atomically with mkdir (no recursive flag) so a pre-existing directory,
      // even an empty one created concurrently, can never be replaced.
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
      const markerEntries = Array.from(new Set([...(interrupted?.entries ?? []), ...entries]));
      const markerFiles = Array.from(new Set([...(interrupted?.files ?? []), ...stagedFiles]));
      fs.writeFileSync(markerPath, JSON.stringify({ entries: markerEntries, files: markerFiles }) + '\n', 'utf8');
      for (const entry of entries) {
        const destEntry = path.join(destSkillDir, entry);
        if (recovering && interrupted?.entries.has(entry) && fs.existsSync(destEntry)) {
          fs.rmSync(destEntry, { recursive: true, force: true });
        }
        fs.renameSync(path.join(stageDir, entry), destEntry);
        movedEntries.push(entry);
      }
      if (recovering && interrupted) {
        const currentEntrySet = new Set(entries);
        for (const stale of interrupted.entries) {
          if (!currentEntrySet.has(stale)) {
            try { fs.rmSync(path.join(destSkillDir, stale), { recursive: true, force: true }); } catch {}
          }
        }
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
      // Remove only entries moved by this run so files placed by another writer survive rollback.
      let rollbackClean = true;
      for (const entry of movedEntries) {
        try { fs.rmSync(path.join(destSkillDir, entry), { recursive: true, force: true }); } catch { rollbackClean = false; }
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
  }

  const skillsDirs = targets.map(target => path.join(projectRoot, SKILL_FOLDERS[target].folder));
  return { success: installed.length > 0 || skipped.length > 0, skillsDir: skillsDirs[0], skillsDirs, installed, skipped, harnesses };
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
