import * as fs from 'fs';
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

/** Copy bundled skill files into a newly claimed directory without ever overwriting or deleting existing files. */
function copySkillTreeExclusive(srcRoot: string, destRoot: string, isRoot = true): void {
  const entries = fs.readdirSync(srcRoot, { withFileTypes: true }).sort((a, b) => {
    // Write SKILL.md last so companion files are in place before the skill entry file appears.
    if (isRoot && a.name === 'SKILL.md') return 1;
    if (isRoot && b.name === 'SKILL.md') return -1;
    return a.name.localeCompare(b.name);
  });
  for (const entry of entries) {
    if (isRoot && NOT_INSTALLED.has(entry.name)) continue;
    const srcPath = path.join(srcRoot, entry.name);
    const destPath = path.join(destRoot, entry.name);
    if (entry.isDirectory()) {
      fs.mkdirSync(destPath, { recursive: true });
      copySkillTreeExclusive(srcPath, destPath, false);
    } else if (entry.isFile()) {
      fs.copyFileSync(srcPath, destPath, fs.constants.COPYFILE_EXCL);
    }
  }
}

/**
 * Copy the Glide skills into the project folders that AI agents read.
 * A skill folder that already exists is left untouched unless `force` is set; with `force`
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
      if (options.containWithin) {
        assertContainedPath(destSkillDir, options.containWithin);
      }
      if (!fs.existsSync(path.join(srcSkillDir, 'SKILL.md')) || (!options.force && fs.existsSync(destSkillDir))) {
        skipped.push(destSkillFile);
        continue;
      }
      if (!options.dryRun) {
        if (options.force) {
          fs.rmSync(destSkillDir, { recursive: true, force: true });
          fs.mkdirSync(destSkillDir, { recursive: true });
          fs.cpSync(srcSkillDir, destSkillDir, {
            recursive: true,
            filter: source => !NOT_INSTALLED.has(path.basename(source)) || path.dirname(source) !== srcSkillDir,
          });
        } else {
          fs.mkdirSync(targetDir, { recursive: true });
          if (options.containWithin) {
            assertContainedPath(destSkillDir, options.containWithin);
          }
          // Claim destSkillDir atomically with non-recursive mkdir so a concurrently created directory
          // (empty or populated) is left untouched rather than replaced or overwritten.
          try {
            fs.mkdirSync(destSkillDir);
          } catch (err: unknown) {
            if ((err as NodeJS.ErrnoException | null)?.code === 'EEXIST') {
              skipped.push(destSkillFile);
              continue;
            }
            throw err;
          }
          copySkillTreeExclusive(srcSkillDir, destSkillDir);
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
        if (options.containWithin) {
          assertContainedPath(cursorMdcFile, options.containWithin);
        }
        fs.writeFileSync(cursorMdcFile, `---
description: Glide visual editor: how to find and edit UI source in this project
globs: *
alwaysApply: false
---
# Glide
- This project uses the Glide visual editor. Before a UI change, read \`.agents/skills/glide/SKILL.md\`.
- To find a component by name, read \`.agents/skills/glide-component-segregator/SKILL.md\`.
`, { encoding: 'utf-8', flag: options.force ? 'w' : 'wx' });
        installed.push(cursorMdcFile);
      } catch (err) {
        // Written by someone else since the check above. Any other failure is non-critical.
        if ((err as NodeJS.ErrnoException).code === 'EEXIST') skipped.push(cursorMdcFile);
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
