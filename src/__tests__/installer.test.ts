import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import * as fs from 'fs';
import * as path from 'path';
import * as os from 'os';
import { runCli } from '../../packages/cli/src/index';
import {
  detectAIEnvironments,
  getSkillsSourceDir,
  installSkills,
  promptOrInstallSkills,
} from '../../packages/cli/src/installer';

describe('Glide AI Skill Installer', () => {
  let tempDir: string;

  beforeEach(() => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'glide-install-test-'));
  });

  afterEach(() => {
    try {
      fs.rmSync(tempDir, { recursive: true, force: true });
    } catch {
      // Ignore cleanup error on windows
    }
  });

  it('should locate valid skills source directory', () => {
    const srcDir = getSkillsSourceDir();
    expect(fs.existsSync(srcDir)).toBe(true);
    expect(fs.existsSync(path.join(srcDir, 'glide', 'SKILL.md'))).toBe(true);
    expect(fs.existsSync(path.join(srcDir, 'glide-component-segregator', 'SKILL.md'))).toBe(true);
    expect(fs.existsSync(path.join(srcDir, 'glide-setup', 'SKILL.md'))).toBe(true);
  });

  it('should detect various AI environments accurately', () => {
    const emptyDetect = detectAIEnvironments(tempDir);
    expect(emptyDetect.antigravity).toBe(false);
    expect(emptyDetect.claude).toBe(false);
    expect(emptyDetect.cursor).toBe(false);
    expect(emptyDetect.windsurf).toBe(false);
    expect(emptyDetect.copilot).toBe(false);

    // Create marker files
    fs.mkdirSync(path.join(tempDir, '.agents'), { recursive: true });
    fs.writeFileSync(path.join(tempDir, 'CLAUDE.md'), '# Claude Config');
    fs.writeFileSync(path.join(tempDir, '.cursorrules'), '# Cursor rules');
    fs.writeFileSync(path.join(tempDir, '.windsurfrules'), '# Windsurf rules');
    fs.mkdirSync(path.join(tempDir, '.github'), { recursive: true });
    fs.writeFileSync(path.join(tempDir, '.github', 'copilot-instructions.md'), '# Copilot');

    const detected = detectAIEnvironments(tempDir);
    expect(detected.antigravity).toBe(true);
    expect(detected.claude).toBe(true);
    expect(detected.cursor).toBe(true);
    expect(detected.windsurf).toBe(true);
    expect(detected.copilot).toBe(true);
  });

  it('should install all skills into .agents/skills/ in target project', () => {
    const res = installSkills(tempDir, { silent: true });
    expect(res.success).toBe(true);
    expect(res.installed.length).toBeGreaterThanOrEqual(3);

    const targetDir = path.join(tempDir, '.agents', 'skills');
    expect(fs.existsSync(path.join(targetDir, 'glide', 'SKILL.md'))).toBe(true);
    expect(fs.existsSync(path.join(targetDir, 'glide-component-segregator', 'SKILL.md'))).toBe(true);
    expect(fs.existsSync(path.join(targetDir, 'glide-setup', 'SKILL.md'))).toBe(true);

    // Verify bundled progressive disclosure references and scripts
    expect(fs.existsSync(path.join(targetDir, 'glide', 'references', 'architecture.md'))).toBe(true);
    expect(fs.existsSync(path.join(targetDir, 'glide', 'references', 'framework-adapters.md'))).toBe(true);
    expect(fs.existsSync(path.join(targetDir, 'glide', 'references', 'tailwind-rewriting.md'))).toBe(true);
    expect(fs.existsSync(path.join(targetDir, 'glide', 'references', 'staged-edits.md'))).toBe(true);
    expect(fs.existsSync(path.join(targetDir, 'glide', 'scripts', 'query-components.mjs'))).toBe(true);
    expect(fs.existsSync(path.join(targetDir, 'glide', 'scripts', 'verify-setup.mjs'))).toBe(true);
    // Test cases are for the skill's authors; they are not instructions for an agent.
    expect(fs.existsSync(path.join(targetDir, 'glide', 'evals'))).toBe(false);

    // Verify content of installed skill
    const content = fs.readFileSync(path.join(targetDir, 'glide', 'SKILL.md'), 'utf-8');
    expect(content).toContain('name: glide');
    expect(content).toContain('What Glide can save');
    expect(content).not.toContain('LWW');
  });

  it('should skip already installed skills unless force is true', () => {
    installSkills(tempDir, { silent: true });
    const res2 = installSkills(tempDir, { force: false, silent: true });
    expect(res2.installed.length).toBe(0);
    expect(res2.skipped.length).toBeGreaterThanOrEqual(3);

    const resForce = installSkills(tempDir, { force: true, silent: true });
    expect(resForce.installed.length).toBeGreaterThanOrEqual(3);
  });

  it('should install Cursor rule when Cursor environment is detected', () => {
    fs.writeFileSync(path.join(tempDir, '.cursorrules'), '# Cursor config');
    const res = installSkills(tempDir, { silent: true });
    expect(res.harnesses).toContain('Cursor');
    expect(fs.existsSync(path.join(tempDir, '.cursor', 'rules', 'glide.mdc'))).toBe(true);
  });

  it('should respect --no-skills flag in promptOrInstallSkills', async () => {
    const result = await promptOrInstallSkills(tempDir, ['node', 'cli.js', '--no-skills']);
    expect(result).toBe(false);
    expect(fs.existsSync(path.join(tempDir, '.agents', 'skills', 'glide', 'SKILL.md'))).toBe(false);
  });

  it('should install immediately when --install-skills is provided', async () => {
    const result = await promptOrInstallSkills(tempDir, ['node', 'cli.js', '--install-skills']);
    expect(result).toBe(true);
    expect(fs.existsSync(path.join(tempDir, '.agents', 'skills', 'glide', 'SKILL.md'))).toBe(true);
  });

  it('starting the editor never installs skills by itself; it only says how', async () => {
    const result = await promptOrInstallSkills(tempDir, ['node', 'cli.js', '5173']);
    expect(result).toBe(false);
    expect(fs.existsSync(path.join(tempDir, '.agents'))).toBe(false);
    expect(fs.existsSync(path.join(tempDir, '.claude'))).toBe(false);
  });

  it('installs into .claude/skills too when the project uses Claude Code, or on request', async () => {
    const plain = installSkills(tempDir, { silent: true });
    expect(plain.skillsDirs.map(dir => path.relative(tempDir, dir).split(path.sep).join('/'))).toEqual(['.agents/skills']);
    expect(fs.existsSync(path.join(tempDir, '.claude'))).toBe(false);

    await promptOrInstallSkills(tempDir, ['node', 'cli.js', 'install-skills', '--agent', 'claude']);
    expect(fs.existsSync(path.join(tempDir, '.claude', 'skills', 'glide', 'SKILL.md'))).toBe(true);
    expect(fs.existsSync(path.join(tempDir, '.claude', 'skills', 'glide', 'scripts', 'query-components.mjs'))).toBe(true);

    // With a Claude Code marker in the project, a plain install covers both folders.
    const detected = installSkills(tempDir, { silent: true, force: true });
    expect(detected.skillsDirs.length).toBe(2);
    expect(() => installSkills(tempDir, { silent: true, agent: 'nope' })).toThrow('Unknown agent');
  });

  it('a forced install replaces the folder, so files from an older version do not stay', () => {
    installSkills(tempDir, { silent: true });
    const stale = path.join(tempDir, '.agents', 'skills', 'glide', 'scripts', 'query-components.js');
    fs.writeFileSync(stale, '// old version');
    installSkills(tempDir, { silent: true, force: true });
    expect(fs.existsSync(stale)).toBe(false);
  });

  it('previews a missing destination without creating the project or skills directories', () => {
    const missingProject = path.join(tempDir, 'missing');
    const preview = installSkills(missingProject, { dryRun: true, silent: true });
    const skillsDir = path.join(missingProject, '.agents', 'skills');
    expect(preview).toEqual({
      success: true,
      skillsDir,
      skillsDirs: [skillsDir],
      installed: ['glide', 'glide-component-segregator', 'glide-setup']
        .map(skill => path.join(skillsDir, skill, 'SKILL.md')),
      skipped: [],
      harnesses: [],
    });
    expect(fs.readdirSync(tempDir)).toEqual([]);
  });

  it('previews skipped files and a forced update without touching existing skills or Cursor rules', () => {
    const skillsDir = path.join(tempDir, '.agents', 'skills');
    const installedSkill = path.join(skillsDir, 'glide', 'SKILL.md');
    const stale = path.join(skillsDir, 'glide', 'stale.txt');
    const cursorRule = path.join(tempDir, '.cursor', 'rules', 'glide.mdc');
    fs.mkdirSync(path.dirname(stale), { recursive: true });
    fs.mkdirSync(path.dirname(cursorRule), { recursive: true });
    fs.writeFileSync(installedSkill, 'original skill');
    fs.writeFileSync(stale, 'old file');
    fs.writeFileSync(cursorRule, 'original rule');
    const tree = fs.readdirSync(tempDir, { recursive: true }).sort();

    const preview = installSkills(tempDir, { dryRun: true, silent: true });
    expect(preview.skillsDirs).toEqual([skillsDir]);
    expect(preview.harnesses).toContain('Cursor');
    expect(preview.installed).toHaveLength(2);
    expect(preview.skipped).toEqual([installedSkill, cursorRule]);

    const forced = installSkills(tempDir, { dryRun: true, force: true, silent: true, agent: 'all' });
    expect(forced.skillsDirs).toEqual([skillsDir, path.join(tempDir, '.claude', 'skills')]);
    expect(forced.installed).toHaveLength(7);
    expect(forced.installed).toEqual(expect.arrayContaining([installedSkill, cursorRule]));
    expect(forced.skipped).toEqual([]);
    expect(fs.readdirSync(tempDir, { recursive: true }).sort()).toEqual(tree);
    expect(fs.readFileSync(installedSkill, 'utf8')).toBe('original skill');
    expect(fs.readFileSync(stale, 'utf8')).toBe('old file');
    expect(fs.readFileSync(cursorRule, 'utf8')).toBe('original rule');
  });

  it('prints a human preview when --dry-run is passed', async () => {
    fs.writeFileSync(path.join(tempDir, '.cursorrules'), '# Cursor marker');
    const log = vi.spyOn(console, 'log').mockImplementation(() => {});
    try {
      await promptOrInstallSkills(tempDir, ['node', 'glide', 'install-skills', '--dry-run']);
      const text = log.mock.calls.flat().join('\n');
      expect(text).toContain('No files were written');
      expect(text).toContain(path.join(tempDir, '.cursor', 'rules', 'glide.mdc'));
      expect(fs.readdirSync(tempDir)).toEqual(['.cursorrules']);
    } finally {
      log.mockRestore();
    }
  });

  it.each([
    { flags: [] }, { flags: ['--dry-run'] }, { flags: ['--dry-run', '--agent', 'claude'] },
  ])(
    'prints one parseable JSON object with installer arguments %j',
    async ({ flags }) => {
      const log = vi.spyOn(console, 'log').mockImplementation(() => {});
      try {
        await promptOrInstallSkills(tempDir, ['node', 'glide', 'install-skills', '--json', ...flags]);
        expect(log).toHaveBeenCalledTimes(1);
        const output = JSON.parse(log.mock.calls[0][0]);
        const dryRun = flags.includes('--dry-run');
        const skillsDir = path.join(tempDir, flags.includes('claude') ? '.claude' : '.agents', 'skills');
        expect(output).toEqual({
          success: true, dryRun, skillsDir, skillsDirs: [skillsDir],
          installed: ['glide', 'glide-component-segregator', 'glide-setup']
            .map(skill => path.join(skillsDir, skill, 'SKILL.md')),
          skipped: [], harnesses: [],
        });
        expect(fs.existsSync(skillsDir)).toBe(!dryRun);
      } finally {
        log.mockRestore();
      }
    },
  );

  it.each(['agents', 'claude', 'all'])('accepts both --agent spellings for %s without writing in dry-run mode', async (agent) => {
    const log = vi.spyOn(console, 'log').mockImplementation(() => {});
    try {
      const preview = async (...option: string[]) => {
        log.mockClear();
        await expect(promptOrInstallSkills(tempDir, [
          'node', 'glide', 'install-skills', '--dry-run', '--json', ...option,
        ])).resolves.toBe(true);
        expect(log).toHaveBeenCalledTimes(1);
        return JSON.parse(log.mock.calls[0][0]);
      };
      expect(await preview('--agent=' + agent)).toEqual(await preview('--agent', agent));
      expect(fs.readdirSync(tempDir)).toEqual([]);
    } finally {
      log.mockRestore();
    }
  });

  it.each([
    { option: ['--agent'] },
    { option: ['--agent='] },
    { option: ['--agent', ''] },
    { option: ['--agent', '--dry-run'] },
    { option: ['--agent', '  '] },
    { option: ['--agent=  '] },
    { option: ['--agent=claude', '--agent'] },
    { option: ['--agent', 'claude', '--agent=  '] },
  ])('reports the missing --agent value for $option without writing', async ({ option }) => {
    await expect(promptOrInstallSkills(tempDir, [
      'node', 'glide', 'install-skills', '--dry-run', ...option,
    ])).rejects.toThrow('Missing agent name after --agent.');
    expect(fs.readdirSync(tempDir)).toEqual([]);
  });

  it('does not treat argv[1] named init as an install request', async () => {
    const log = vi.spyOn(console, 'log').mockImplementation(() => {});
    try {
      await expect(promptOrInstallSkills(tempDir, ['node', 'init', '5173', '--dry-run'])).resolves.toBe(false);
      expect(fs.readdirSync(tempDir)).toEqual([]);
    } finally {
      log.mockRestore();
    }
  });

  it('documents installer output and preview flags in CLI help', async () => {
    const log = vi.spyOn(console, 'log').mockImplementation(() => {});
    try {
      await runCli(['--help']);
      expect(log.mock.calls.flat().join('\n')).toMatch(/--dry-run/);
      expect(log.mock.calls.flat().join('\n')).toMatch(/--json/);
    } finally {
      log.mockRestore();
    }
  });

  it('every skill has a name that matches its folder and a description that says when to use it', () => {
    const srcDir = getSkillsSourceDir();
    for (const skill of ['glide', 'glide-component-segregator', 'glide-setup']) {
      const text = fs.readFileSync(path.join(srcDir, skill, 'SKILL.md'), 'utf-8');
      const frontmatter = text.split('---')[1];
      expect(frontmatter).toMatch(new RegExp('name: ' + skill + '\n'));
      expect(frontmatter).toMatch(/Use this skill when/);
      expect(text.split(/\r?\n/).length).toBeLessThan(500);
      // Links to bundled files must resolve.
      for (const link of text.matchAll(/\]\((references\/[^)]+)\)/g)) {
        expect(fs.existsSync(path.join(srcDir, skill, link[1]))).toBe(true);
      }
    }
  });

  it('should validate YAML frontmatter in all skill files', () => {
    const srcDir = getSkillsSourceDir();
    const skills = ['glide', 'glide-component-segregator', 'glide-setup'];

    for (const skill of skills) {
      const filePath = path.join(srcDir, skill, 'SKILL.md');
      const text = fs.readFileSync(filePath, 'utf-8');
      expect(text.startsWith('---')).toBe(true);
      expect(text).toMatch(/name:\s*[\w-]+/);
      expect(text).toMatch(/description:/);
    }
  });
});
