/**
 * `glide setup`: one-command project setup for Vite (React, Vue, Svelte, HTML), Astro, and Next.js.
 * Installs `@srivarsank/glide` if missing (for Vite/Astro), patches the config file via AST without
 * reformatting, adds `glide-components.json` to `.gitignore`, and optionally installs AI skills & MCP.
 */
import * as fs from 'node:fs';
import * as path from 'node:path';
import { formatCliHeader, formatCliStatus, formatErrorMessage, sanitizeTerminalText } from '@srivarsank/core';
import { detectPackageManager, executePackageManagerCommand, type PackageManagerCommand } from '@srivarsank/server';
import packageInfo from '../../../package.json' with { type: 'json' };
import {
  createMinimalConfig,
  detectModuleSyntax,
  isRuntimeEsmConfig,
  manualSnippet,
  patchConfigSource,
  type ConfigKind,
} from './config-patcher.js';
import { patchGitignoreContent } from './gitignore-patcher.js';
import { assertContainedPath, writeFileAtomic } from './atomic-write.js';
import { detectAIEnvironments, installSkills } from './installer.js';
import { installMcpConfigDetailed } from './mcp.js';

const MIN_NODE = [22, 22, 0] as const;
const GLIDE_PKG_NAME = '@srivarsank/glide';
const VALID_MCP_AGENTS = ['claude', 'cursor', 'vscode'] as const;

const VITE_CONFIG_CANDIDATES = [
  'vite.config.js',
  'vite.config.mjs',
  'vite.config.ts',
  'vite.config.cjs',
  'vite.config.mts',
  'vite.config.cts',
] as const;

const ASTRO_CONFIG_CANDIDATES = [
  'astro.config.mjs',
  'astro.config.ts',
  'astro.config.js',
  'astro.config.mts',
  'astro.config.cjs',
  'astro.config.cts',
] as const;

export type SetupStack = 'vite' | 'astro' | 'next' | 'unsupported';

export interface ParsedSetupArgs {
  project: string;
  dryRun: boolean;
  json: boolean;
  noInstall: boolean;
  withAi: boolean;
  skills: boolean;
  mcp: boolean;
  mcpAgent: string | undefined;
  help: boolean;
  error?: string;
}

export interface SetupInstallStep {
  status: 'already-installed' | 'installed' | 'would-install' | 'optional-skipped' | 'skipped' | 'failed';
  manager: PackageManagerCommand['manager'];
  command: string;
  error?: string;
}

export interface SetupConfigStep {
  status: 'patched' | 'created' | 'already-configured' | 'not-needed' | 'manual-required' | 'skipped' | 'failed';
  file?: string;
  reason?: string;
  snippet?: string;
  error?: string;
}

export interface SetupGitignoreStep {
  status: 'updated' | 'created' | 'already-ignored' | 'would-update' | 'would-create' | 'skipped' | 'failed';
  file: string;
  error?: string;
}

export interface SetupAiStep {
  skills: {
    status: 'installed' | 'already-installed' | 'would-install' | 'skipped' | 'failed';
    files: string[];
    skippedFiles?: string[];
    /** Folders that agents cannot use: a skill folder without a SKILL.md file, or a folder in the place of the Cursor rule. */
    unfinishedFolders?: string[];
    error?: string;
  };
  mcp: {
    status: 'installed' | 'already-configured' | 'would-install' | 'skipped' | 'failed';
    agents: string[];
    preservedAgents?: string[];
    errors?: string[];
  };
}

export interface SetupResult {
  ok: boolean;
  project: string;
  dryRun: boolean;
  nodeVersion: string;
  nodeSupported: boolean;
  stack: SetupStack;
  stackLabel: string;
  packageManager: PackageManagerCommand['manager'];
  install: SetupInstallStep;
  config: SetupConfigStep;
  gitignore: SetupGitignoreStep;
  ai?: SetupAiStep;
  nextSteps: string[];
  error?: string;
}

export type SetupInstallRunner = (pm: PackageManagerCommand, projectRoot: string) => Promise<void>;

export interface SetupOptions {
  project?: string;
  dryRun?: boolean;
  noInstall?: boolean;
  withAi?: boolean;
  skills?: boolean;
  mcp?: boolean;
  mcpAgent?: string;
  nodeVersion?: string;
  runInstall?: SetupInstallRunner;
}

export function isSupportedNodeVersion(version: string): boolean {
  const match = /^v?(\d+)\.(\d+)\.(\d+)(-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?$/.exec(String(version ?? '').trim());
  if (!match) return false;
  const parsed = [Number(match[1]), Number(match[2]), Number(match[3])];
  for (let i = 0; i < MIN_NODE.length; i++) {
    if (parsed[i] !== MIN_NODE[i]) return parsed[i] > MIN_NODE[i];
  }
  return !match[4];
}

export function parseSetupArgs(args: string[], cwd = process.cwd()): ParsedSetupArgs {
  let projectArg: string | undefined;
  let dryRun = false;
  let json = false;
  let noInstall = false;
  let withAi = false;
  let skills = false;
  let mcp = false;
  let mcpAgent: string | undefined;
  let help = false;

  const rest = args[0] === 'setup' ? args.slice(1) : args;
  json = rest.includes('--json');
  const fail = (error: string): ParsedSetupArgs => ({
    project: path.resolve(cwd, projectArg ?? '.'),
    dryRun, json, noInstall, withAi, skills, mcp, mcpAgent, help, error,
  });

  for (let i = 0; i < rest.length; i++) {
    const arg = rest[i];
    if (arg === '-h' || arg === '--help') {
      help = true;
    } else if (arg === '--dry-run') {
      dryRun = true;
    } else if (arg === '--json') {
      json = true;
    } else if (arg === '--no-install') {
      noInstall = true;
    } else if (arg === '--with-ai') {
      withAi = true;
      skills = true;
      mcp = true;
    } else if (arg === '--skills') {
      skills = true;
    } else if (arg === '--mcp') {
      mcp = true;
      const next = rest[i + 1];
      if (next && !next.startsWith('-')) {
        mcpAgent = next;
        i++;
      }
    } else if (arg.startsWith('--mcp=')) {
      mcp = true;
      const value = arg.slice('--mcp='.length).trim();
      if (!value) return fail('Missing agent name after --mcp=.');
      mcpAgent = value;
    } else if (arg === '--cwd' || arg === '--project') {
      const next = rest[i + 1];
      if (!next || next.startsWith('-')) return fail(`Missing path after ${arg}.`);
      projectArg = next;
      i++;
    } else if (arg.startsWith('--cwd=') || arg.startsWith('--project=')) {
      const eq = arg.indexOf('=');
      const value = arg.slice(eq + 1).trim();
      if (!value) return fail(`Missing path after ${arg.slice(0, eq)}.`);
      projectArg = value;
    } else {
      return fail(`Unknown option "${arg}". Run "npx @srivarsank/glide setup --help" for usage.`);
    }
  }

  if (mcpAgent && mcpAgent !== 'all' && !(VALID_MCP_AGENTS as readonly string[]).includes(mcpAgent)) {
    return fail(`Unknown MCP agent "${mcpAgent}". Use claude, cursor, vscode, or all.`);
  }

  return {
    project: path.resolve(cwd, projectArg ?? '.'),
    dryRun, json, noInstall, withAi, skills, mcp, mcpAgent, help,
  };
}

async function defaultInstallRunner(pm: PackageManagerCommand, projectRoot: string): Promise<void> {
  await executePackageManagerCommand(pm, projectRoot, { timeoutMs: 180000 });
}

function detectStack(deps: Record<string, string>): { stack: SetupStack; label: string } {
  if (deps['next']) return { stack: 'next', label: 'Next.js' };
  if (deps['astro']) return { stack: 'astro', label: 'Astro' };
  const hasVite = Boolean(
    deps['vite']
    || deps['@sveltejs/kit']
    || deps['@vitejs/plugin-react']
    || deps['@vitejs/plugin-react-swc']
    || deps['@vitejs/plugin-vue']
    || deps['@sveltejs/vite-plugin-svelte'],
  );
  if (!hasVite) return { stack: 'unsupported', label: 'Unknown' };
  if (deps['@sveltejs/kit']) return { stack: 'vite', label: 'SvelteKit (Vite)' };
  if (deps['svelte'] || deps['@sveltejs/vite-plugin-svelte']) return { stack: 'vite', label: 'Svelte (Vite)' };
  if (deps['vue'] || deps['@vitejs/plugin-vue']) return { stack: 'vite', label: 'Vue (Vite)' };
  if (deps['react'] || deps['@vitejs/plugin-react'] || deps['@vitejs/plugin-react-swc']) return { stack: 'vite', label: 'React (Vite)' };
  return { stack: 'vite', label: 'Plain HTML (Vite)' };
}

function devCommandFor(manager: PackageManagerCommand['manager']): string {
  if (manager === 'yarn') return 'yarn dev';
  if (manager === 'pnpm') return 'pnpm dev';
  if (manager === 'bun') return 'bun run dev';
  return 'npm run dev';
}

function resolveMcpAgents(projectRoot: string, requested?: string): string[] {
  if (requested === 'all') return [...VALID_MCP_AGENTS];
  if (requested) {
    if (!(VALID_MCP_AGENTS as readonly string[]).includes(requested)) {
      throw new Error(`Unknown MCP agent "${requested}". Use claude, cursor, vscode, or all.`);
    }
    return [requested];
  }
  const env = detectAIEnvironments(projectRoot);
  const detected: string[] = [];
  if (env.claude) detected.push('claude');
  if (env.cursor) detected.push('cursor');
  if (fs.existsSync(path.join(projectRoot, '.vscode'))) detected.push('vscode');
  return detected.length > 0 ? detected : [...VALID_MCP_AGENTS];
}

interface ProjectManifest {
  type?: unknown;
  scripts?: Record<string, unknown>;
  dependencies?: Record<string, string>;
  devDependencies?: Record<string, string>;
}

function readManifest(project: string): ProjectManifest {
  const parsed = JSON.parse(fs.readFileSync(path.join(project, 'package.json'), 'utf8'));
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error('package.json must contain a JSON object.');
  }
  return parsed;
}

/** Vite flags that take no value, so a bare word after one is the root folder. */
const VITE_SWITCH = /^--(?:cors|strictPort|force|clearScreen|experimentalBundle|bypass-lock|no-.+)$/;
const NOT_DEV_COMMANDS: Record<ConfigKind, string[]> = { vite: ['build', 'preview', 'optimize'], astro: ['build', 'preview', 'check', 'sync'] };

/** Split the words after a program into its flags, each with its value, and the bare words. */
function readArguments(words: string[]): { bare: string[]; flags: [name: string, value: string][] } {
  const bare: string[] = [];
  const flags: [string, string][] = [];
  for (let i = 0; i < words.length; i++) {
    const [name, ...inline] = words[i].split('=');
    if (!name.startsWith('-')) bare.push(words[i]);
    else if (inline.length > 0) flags.push([name, inline.join('=')]);
    else if (!VITE_SWITCH.test(name) && words[i + 1] !== undefined && !words[i + 1].startsWith('-')) flags.push([name, words[++i]]);
  }
  return { bare, flags };
}

function inFolder(folder: string, file: string): string {
  return path.isAbsolute(file) ? file : path.posix.join(folder, file);
}

/**
 * The configs that the Vite or Astro commands in a script can load, relative to the project.
 * One that ends in a slash is a folder, where the default file names apply. More than one means setup cannot tell.
 */
function configsFromScript(script: unknown, kind: ConfigKind, project: string, folder = './'): string[] {
  if (typeof script !== 'string') return [];
  const program = new RegExp(`^${kind}(?:\\.(?:m?js|cmd))?$`);
  const configs: string[] = [];
  for (const command of script.match(/(?:"[^"]*"|'[^']*'|[^"'&|;()])+/g) ?? []) {
    const raw = command.match(/(?:"[^"]*"|'[^']*'|[^\s"'])+/g) ?? [];
    const words = raw.map(word => word.replace(/"([^"]*)"|'([^']*)'/g, (_, double, single) => double ?? single));
    if (words[0] === 'cd' && words[1]) folder = inFolder(folder, `${words[1]}/`);
    const at = words.findIndex(word => program.test(path.win32.basename(word)));
    const { bare, flags } = readArguments(at === -1 ? [] : words.slice(at + 1));
    // A whole command in quotes, as concurrently takes them.
    for (const word of [...words.slice(0, at === -1 ? undefined : at), ...bare]) {
      if (/\s/.test(word)) configs.push(...configsFromScript(word, kind, project, folder));
    }
    if (at === -1 || NOT_DEV_COMMANDS[kind].includes(bare[0])) continue;

    const rootWord = kind === 'astro' ? flags.find(([name]) => name === '--root')?.[1] : bare[['dev', 'serve'].includes(bare[0]) ? 1 : 0];
    const rootFolder = inFolder(folder, `${rootWord ?? '.'}/`);
    const root = fs.statSync(path.resolve(project, rootFolder), { throwIfNoEntry: false })?.isDirectory() ? rootFolder : folder;
    // Vite finds a named config from the working folder. Astro finds it from the root, and has no -c.
    const named = flags.filter(([name]) => name === '--config' || (kind === 'vite' && name === '-c'))
      .map(([, file]) => inFolder(kind === 'astro' ? root : folder, file));
    configs.push(...(named.length > 0 ? named : [root]));
    // In quotes after another program, the flags can belong to that program. How long a cd lasts depends on the shell.
    if ((at > 0 && /^["']/.test(raw[at])) || folder !== './') configs.push('./');
  }
  return [...new Set(configs)];
}

/** The module type that applies to a config: the nearest package.json sets it, also when that file names none. */
function moduleTypeFor(config: string, project: string, projectType: unknown): unknown {
  let dir = path.dirname(config);
  while (path.relative(project, dir) !== '' && dir !== path.dirname(dir)) {
    const manifest = path.join(dir, 'package.json');
    if (fs.existsSync(manifest)) return (JSON.parse(fs.readFileSync(manifest, 'utf8')) as ProjectManifest).type;
    dir = path.dirname(dir);
  }
  return projectType;
}

/** Patch the Vite or Astro config, or create one when the project has none. */
function setupConfig(project: string, kind: ConfigKind, deps: Record<string, string>, dryRun: boolean): SetupConfigStep {
  // Read here, because the dev script can change while the install runs.
  let pkg: ProjectManifest;
  try {
    pkg = readManifest(project);
  } catch (err) {
    return { status: 'failed', file: 'package.json', error: `Could not read package.json: ${formatErrorMessage(err)}` };
  }
  const candidates = kind === 'astro' ? ASTRO_CONFIG_CANDIDATES : VITE_CONFIG_CANDIDATES;
  const scripts = pkg.scripts ?? {};
  const direct = configsFromScript(scripts.dev, kind, project);
  // A dev script that names no Vite or Astro command can still run one through another script.
  const selected = direct.length > 0 ? direct
    : [...new Set(['./', ...Object.values(scripts).flatMap(script => configsFromScript(script, kind, project))])];
  if (selected.length > 1) {
    const names = selected.map(name => name === './' ? 'the default config' : name.endsWith('/') ? `the default config in ${name}` : name).join(', ');
    return {
      status: 'manual-required',
      reason: `setup cannot tell which ${kind === 'astro' ? 'Astro' : 'Vite'} config your dev script loads (${names}). Add glideSourceStamping() to the one that serves your app.`,
      snippet: manualSnippet(kind, 'esm'),
    };
  }
  const [target] = selected;
  const folder = target.endsWith('/') ? target : './';
  const defaults = candidates.map(name => inFolder(folder, name));
  const existingName = target === folder ? defaults.find(name => fs.existsSync(path.resolve(project, name))) : target;

  if (existingName) {
    const fullPath = path.resolve(project, existingName);
    try {
      assertContainedPath(fullPath, project);
      const original = fs.readFileSync(fullPath, 'utf8');
      const moduleType = moduleTypeFor(fullPath, project, pkg.type);
      const syntax = detectModuleSyntax(original, existingName, moduleType);
      const patched = patchConfigSource(original, { kind, syntax });
      if (patched.status === 'already-configured') {
        return { status: 'already-configured', file: existingName };
      } else if (!isRuntimeEsmConfig(existingName, moduleType, { kind, syntax })) {
        const ext = path.extname(existingName).toLowerCase();
        const isTsExt = ext === '.ts' || ext === '.cts';
        const esmName = `${existingName.slice(0, -ext.length)}.${isTsExt ? 'mts' : 'mjs'}`;
        const reason = ext === '.cjs' || ext === '.cts'
          ? `${existingName} is loaded as CommonJS, and @srivarsank/glide/vite-plugin is ESM-only. Migrate it to ${esmName} (ESM) and add glideSourceStamping().`
          : `${existingName} is loaded as CommonJS because the nearest package.json does not set "type": "module", and @srivarsank/glide/vite-plugin is ESM-only. Rename it to ${esmName} (or add "type": "module" to that package.json) and add glideSourceStamping() using ESM syntax.`;
        return {
          status: 'manual-required',
          file: existingName,
          reason,
          snippet: manualSnippet(kind, 'esm'),
        };
      } else if (patched.status === 'patched') {
        if (!dryRun) writeFileAtomic(fullPath, patched.code, { expectedExisting: original, containWithin: project });
        return { status: 'patched', file: existingName };
      } else {
        return {
          status: 'manual-required',
          file: existingName,
          reason: patched.reason,
          snippet: patched.snippet,
        };
      }
    } catch (err) {
      const msg = `Could not update ${existingName}: ${formatErrorMessage(err)}. Check file permissions and re-run setup.`;
      return { status: 'failed', file: existingName, error: msg };
    }
  }

  const useTs = Boolean(deps['typescript'] || fs.existsSync(path.join(project, 'tsconfig.json')));
  // Another folder can have its own package.json, so its config gets an extension that is ESM in any case.
  const esmPackage = folder === './' && pkg.type === 'module';
  let baseName: string;
  if (kind === 'astro') {
    baseName = 'astro.config.mjs';
  } else if (useTs) {
    baseName = esmPackage ? 'vite.config.ts' : 'vite.config.mts';
  } else {
    baseName = esmPackage ? 'vite.config.js' : 'vite.config.mjs';
  }
  const fileName = inFolder(folder, baseName);
  const content = createMinimalConfig(kind, 'esm');
  try {
    const targetConfigPath = path.resolve(project, fileName);
    assertContainedPath(targetConfigPath, project);
    if (!dryRun) {
      const concurrentConfig = defaults.find(name => fs.existsSync(path.resolve(project, name)));
      if (concurrentConfig) {
        throw new Error(`Another config file (${concurrentConfig}) appeared on disk while creating ${fileName}; left unchanged.`);
      }
      writeFileAtomic(targetConfigPath, content, { expectedExisting: null, containWithin: project });
    }
    return { status: 'created', file: fileName };
  } catch (err) {
    const msg = `Could not create ${fileName}: ${formatErrorMessage(err)}. Check directory permissions and re-run setup.`;
    return { status: 'failed', file: fileName, error: msg };
  }
}

/** Add glide-components.json to .gitignore once. */
function setupGitignore(project: string, dryRun: boolean): SetupGitignoreStep {
  const gitignorePath = path.join(project, '.gitignore');
  try {
    assertContainedPath(gitignorePath, project);
    const hadGitignore = fs.existsSync(gitignorePath);
    const existingGitignore = hadGitignore ? fs.readFileSync(gitignorePath, 'utf8') : null;
    const gitignorePatch = patchGitignoreContent(existingGitignore);
    if (gitignorePatch.status === 'already-ignored') {
      return { status: 'already-ignored', file: '.gitignore' };
    } else if (dryRun) {
      return { status: hadGitignore ? 'would-update' : 'would-create', file: '.gitignore' };
    } else {
      writeFileAtomic(gitignorePath, gitignorePatch.content, { expectedExisting: existingGitignore, containWithin: project });
      return { status: hadGitignore ? 'updated' : 'created', file: '.gitignore' };
    }
  } catch (err) {
    const msg = `Could not update .gitignore: ${formatErrorMessage(err)}. Add "glide-components.json" to .gitignore manually.`;
    return { status: 'failed', file: '.gitignore', error: msg };
  }
}

/** Install the bundled agent skills, leaving existing skill folders alone. */
function setupSkills(project: string, dryRun: boolean): SetupAiStep['skills'] {
  try {
    const installed = installSkills(project, { force: false, dryRun, silent: true, containWithin: project });
    const toRel = (file: string) => path.relative(project, file).split(path.sep).join('/');
    const installedFiles = installed.installed.map(toRel);
    const skippedFiles = installed.skipped.map(toRel);
    // What to move away: the skill's own folder, or a folder that has the name of the Cursor rule.
    const unfinishedFolders = skippedFiles.filter(rel => !fs.statSync(path.join(project, rel), { throwIfNoEntry: false })?.isFile())
      .map(rel => path.posix.basename(rel) === 'SKILL.md' ? path.posix.dirname(rel) : rel);
    let skillsStatus: SetupAiStep['skills']['status'];
    if (installedFiles.length === 0 && skippedFiles.length > 0) {
      skillsStatus = unfinishedFolders.length === 0 ? 'already-installed' : 'skipped';
    } else if (dryRun) {
      skillsStatus = 'would-install';
    } else {
      skillsStatus = 'installed';
    }
    return {
      status: skillsStatus,
      files: installedFiles,
      ...(skippedFiles.length > 0 ? { skippedFiles } : {}),
      ...(unfinishedFolders.length > 0 ? { unfinishedFolders } : {}),
    };
  } catch (err) {
    const msg = `Could not install AI agent skills: ${formatErrorMessage(err)}. Check that .agents/skills is writable.`;
    return { status: 'failed', files: [], error: msg };
  }
}

/** Register the MCP server with each agent, leaving existing entries alone. */
function setupMcp(project: string, agents: string[], dryRun: boolean): SetupAiStep['mcp'] {
  const outcomes = agents.map(agent => {
    try {
      return {
        agent,
        ...installMcpConfigDetailed(project, agent, {
          silent: true,
          overwrite: false,
          allowJsoncInsert: true,
          dryRun,
          containWithin: project,
        }),
      };
    } catch (err) {
      return { agent, ok: false, file: agent, status: 'failed' as const, error: formatErrorMessage(err) };
    }
  });
  const installedAgents = outcomes.filter(o => o.status === 'installed').map(o => o.agent);
  const preservedAgents = outcomes.filter(o => o.status === 'already-configured').map(o => o.agent);
  const mcpErrors = outcomes.map(o => o.error).filter((e): e is string => Boolean(e));
  let mcpStatus: SetupAiStep['mcp']['status'];
  if (mcpErrors.length > 0) {
    mcpStatus = 'failed';
  } else if (installedAgents.length === 0 && preservedAgents.length > 0) {
    mcpStatus = 'already-configured';
  } else if (dryRun) {
    mcpStatus = 'would-install';
  } else {
    mcpStatus = 'installed';
  }
  const reportedAgents = mcpStatus === 'installed' || mcpStatus === 'would-install'
    ? installedAgents
    : agents;
  return {
    status: mcpStatus,
    agents: reportedAgents,
    ...(preservedAgents.length > 0 ? { preservedAgents } : {}),
    ...(mcpErrors.length > 0 ? { errors: mcpErrors } : {}),
  };
}

/** Configure Glide in a Vite, Astro, or Next.js project safely and idempotently. */
export async function setupProject(options: SetupOptions = {}): Promise<SetupResult> {
  const project = path.resolve(options.project ?? process.cwd());
  const dryRun = Boolean(options.dryRun);
  const nodeVersion = options.nodeVersion ?? process.versions.node;
  const nodeSupported = isSupportedNodeVersion(nodeVersion);
  const pm = detectPackageManager(project, GLIDE_PKG_NAME);

  const earlyFailure = (
    error: string,
    overrides: Partial<Pick<SetupResult, 'stack' | 'stackLabel' | 'install' | 'nextSteps'>> = {},
  ): SetupResult => ({
    ok: false,
    project,
    dryRun,
    nodeVersion,
    nodeSupported,
    stack: overrides.stack ?? 'unsupported',
    stackLabel: overrides.stackLabel ?? 'Unknown',
    packageManager: pm.manager,
    install: overrides.install ?? { status: 'skipped', manager: pm.manager, command: pm.displayCommand },
    config: { status: 'skipped' },
    gitignore: { status: 'skipped', file: '.gitignore' },
    nextSteps: overrides.nextSteps ?? [],
    error,
  });

  let plannedMcpAgents: string[] | null = null;
  if (options.mcp || options.withAi) {
    try {
      plannedMcpAgents = resolveMcpAgents(project, options.mcpAgent);
    } catch (err) {
      return earlyFailure(formatErrorMessage(err));
    }
  }

  const pkgPath = path.join(project, 'package.json');
  if (!fs.existsSync(pkgPath)) {
    return earlyFailure(`No package.json found in ${project}. Run this command inside your project folder.`);
  }

  let pkg: ProjectManifest;
  try {
    pkg = readManifest(project);
  } catch (err) {
    return earlyFailure(`Could not read package.json: ${formatErrorMessage(err)}`);
  }

  const deps: Record<string, string> = { ...(pkg.dependencies ?? {}), ...(pkg.devDependencies ?? {}) };
  const { stack, label: stackLabel } = detectStack(deps);

  if (stack === 'unsupported') {
    return earlyFailure(
      'Glide supports Vite (React, Vue, Svelte, plain HTML), Astro, and Next.js projects. None of those were found in package.json.',
      { stack, stackLabel },
    );
  }

  // Install @srivarsank/glide as a devDependency when Vite/Astro config will import it.
  const alreadyInstalled = Boolean(deps[GLIDE_PKG_NAME]);
  let install: SetupInstallStep;
  if (alreadyInstalled) {
    install = { status: 'already-installed', manager: pm.manager, command: pm.displayCommand };
  } else if (stack === 'next') {
    install = { status: 'optional-skipped', manager: pm.manager, command: pm.displayCommand };
  } else if (options.noInstall) {
    install = { status: 'skipped', manager: pm.manager, command: pm.displayCommand };
  } else if (dryRun) {
    install = { status: 'would-install', manager: pm.manager, command: pm.displayCommand };
  } else {
    try {
      const runner = options.runInstall ?? defaultInstallRunner;
      await runner(pm, project);
      install = { status: 'installed', manager: pm.manager, command: pm.displayCommand };
    } catch (err) {
      return earlyFailure(
        `Failed to install ${GLIDE_PKG_NAME} using "${pm.displayCommand}": ${formatErrorMessage(err)}`,
        {
          stack,
          stackLabel,
          install: {
            status: 'failed',
            manager: pm.manager,
            command: pm.displayCommand,
            error: formatErrorMessage(err),
          },
          nextSteps: [`Install Glide manually with: ${pm.displayCommand}`, 'Then re-run: npx @srivarsank/glide setup'],
        },
      );
    }
  }

  // Next.js requires no config edit.
  const configStep: SetupConfigStep = stack === 'next'
    ? { status: 'not-needed' }
    : setupConfig(project, stack, deps, dryRun);
  const gitignoreStep = setupGitignore(project, dryRun);
  const aiStep: SetupAiStep | undefined = options.skills || options.mcp || options.withAi
    ? {
        skills: options.skills || options.withAi ? setupSkills(project, dryRun) : { status: 'skipped', files: [] },
        mcp: plannedMcpAgents ? setupMcp(project, plannedMcpAgents, dryRun) : { status: 'skipped', agents: [] },
      }
    : undefined;
  const errors = [configStep.error, gitignoreStep.error, aiStep?.skills.error, ...(aiStep?.mcp.errors ?? [])].filter(Boolean);

  const devCmd = devCommandFor(pm.manager);
  const nextSteps: string[] = [];
  if (install.status === 'skipped' || install.status === 'would-install') {
    nextSteps.push(`Install Glide: ${pm.displayCommand}`);
  }
  if (configStep.status === 'manual-required') {
    nextSteps.push(`Add glideSourceStamping() to ${configStep.file ?? 'the config that serves your app'} (see snippet above)`);
  }
  if (stack === 'next') {
    nextSteps.push(`Terminal 1: ${devCmd}`);
    nextSteps.push('Terminal 2: npx @srivarsank/glide 3000');
    nextSteps.push('Open: http://localhost:7777');
  } else {
    const defaultPort = stack === 'astro' ? 4321 : 5173;
    const openHint = stack === 'astro'
      ? `Open Glide: http://localhost:${defaultPort}/__glide/`
      : `Open Glide: http://localhost:${defaultPort}/__glide/ (or press g + enter in Vite's terminal)`;
    nextSteps.push(`Start your dev server: ${devCmd}`);
    nextSteps.push(openHint);
  }

  const ok = configStep.status !== 'manual-required'
    && configStep.status !== 'failed'
    && gitignoreStep.status !== 'failed'
    && aiStep?.skills.status !== 'failed'
    && !aiStep?.skills.unfinishedFolders?.length
    && aiStep?.mcp.status !== 'failed';
  return {
    ok,
    project,
    dryRun,
    nodeVersion,
    nodeSupported,
    stack,
    stackLabel,
    packageManager: pm.manager,
    install,
    config: configStep,
    gitignore: gitignoreStep,
    ...(aiStep ? { ai: aiStep } : {}),
    nextSteps,
    ...(errors.length > 0 ? { error: errors.join(' ') } : {}),
  };
}

export function formatSetupResult(result: SetupResult, options: { color?: boolean } = {}): string {
  const lines: string[] = [
    formatCliHeader(packageInfo.version, result.dryRun ? 'Setup preview (dry run)' : 'Project setup', options),
  ];

  if (result.error && (result.stack === 'unsupported' || result.install.status === 'failed')) {
    lines.push(formatCliStatus('error', result.error, options));
    for (const step of result.nextSteps) {
      lines.push(formatCliStatus('info', step, options));
    }
    return lines.join('\n');
  }

  if (!result.nodeSupported) {
    lines.push(formatCliStatus('warn', `Node.js ${result.nodeVersion} detected. Glide requires Node.js 22.22 or later.`, options));
  }

  lines.push(formatCliStatus('info', `Detected ${result.stackLabel} (${result.packageManager})`, options));

  if (result.install.status === 'already-installed') {
    lines.push(formatCliStatus('ok', `${GLIDE_PKG_NAME} is already installed.`, options));
  } else if (result.install.status === 'installed') {
    lines.push(formatCliStatus('ok', `Installed ${GLIDE_PKG_NAME} (${result.install.command}).`, options));
  } else if (result.install.status === 'would-install') {
    lines.push(formatCliStatus('info', `Would install ${GLIDE_PKG_NAME} via "${result.install.command}".`, options));
  } else if (result.install.status === 'optional-skipped') {
    lines.push(formatCliStatus('info', 'Next.js runs with npx directly; no devDependency install required.', options));
  } else if (result.install.status === 'skipped') {
    lines.push(formatCliStatus('warn', `Skipped installing ${GLIDE_PKG_NAME} (--no-install). Run "${result.install.command}" before starting dev.`, options));
  }

  if (result.config.status === 'patched') {
    lines.push(formatCliStatus('ok', `${result.dryRun ? 'Would update' : 'Updated'} ${sanitizeTerminalText(result.config.file ?? '')} with glideSourceStamping().`, options));
  } else if (result.config.status === 'created') {
    lines.push(formatCliStatus('ok', `${result.dryRun ? 'Would create' : 'Created'} ${sanitizeTerminalText(result.config.file ?? '')} with glideSourceStamping().`, options));
  } else if (result.config.status === 'already-configured') {
    lines.push(formatCliStatus('ok', `${sanitizeTerminalText(result.config.file ?? '')} already registers glideSourceStamping().`, options));
  } else if (result.config.status === 'not-needed') {
    lines.push(formatCliStatus('ok', 'No Next.js config edit needed.', options));
  } else if (result.config.status === 'manual-required') {
    lines.push(formatCliStatus('warn', `Left ${sanitizeTerminalText(result.config.file ?? 'config')} unchanged: ${result.config.reason ?? 'dynamic config.'}`, options));
    if (result.config.snippet) {
      lines.push('');
      lines.push('  Add these lines manually:');
      for (const line of result.config.snippet.split('\n')) {
        lines.push(`    ${line}`);
      }
      lines.push('');
    }
  } else if (result.config.status === 'failed') {
    lines.push(formatCliStatus('error', result.config.error ?? `Failed to update ${sanitizeTerminalText(result.config.file ?? 'config')}.`, options));
  }

  if (result.gitignore.status === 'already-ignored') {
    lines.push(formatCliStatus('ok', 'glide-components.json is already ignored in .gitignore.', options));
  } else if (result.gitignore.status === 'updated' || result.gitignore.status === 'created') {
    lines.push(formatCliStatus('ok', `Added glide-components.json to ${result.gitignore.file}.`, options));
  } else if (result.gitignore.status === 'failed') {
    lines.push(formatCliStatus('error', result.gitignore.error ?? `Failed to update ${result.gitignore.file}.`, options));
  } else if (result.gitignore.status !== 'skipped') {
    lines.push(formatCliStatus('info', `Would add glide-components.json to ${result.gitignore.file}.`, options));
  }

  if (result.ai) {
    if (result.ai.skills.status === 'installed') {
      const msg = result.ai.skills.skippedFiles?.length
        ? 'Installed missing AI agent skills (existing skill folders preserved; run "npx @srivarsank/glide install-skills" to replace them).'
        : 'Installed AI agent skills.';
      lines.push(formatCliStatus('ok', msg, options));
    } else if (result.ai.skills.status === 'already-installed') {
      lines.push(formatCliStatus('ok', 'AI agent skills are already installed (left existing folders unchanged; run "npx @srivarsank/glide install-skills" to replace them).', options));
    } else if (result.ai.skills.status === 'would-install') {
      const preserved = result.ai.skills.skippedFiles?.length
        ? ` (${result.ai.skills.skippedFiles.length} existing skill file(s) preserved)`
        : '';
      lines.push(formatCliStatus('info', `Would install AI agent skills (${result.ai.skills.files.length} files)${preserved}.`, options));
    } else if (result.ai.skills.status === 'failed') {
      lines.push(formatCliStatus('error', result.ai.skills.error ?? 'Failed to install AI agent skills.', options));
    }
    if (result.ai.skills.unfinishedFolders?.length) {
      lines.push(formatCliStatus('warn', `Left existing folders that are missing SKILL.md or stand in the place of a rule file, so agents cannot use them: ${result.ai.skills.unfinishedFolders.join(', ')}. Move or delete them, then run setup again to install only those files.`, options));
    }
    if (result.ai.mcp.status === 'installed') {
      const preserved = result.ai.mcp.preservedAgents?.length
        ? ` (preserved existing glide entry for: ${result.ai.mcp.preservedAgents.join(', ')})`
        : '';
      lines.push(formatCliStatus('ok', `Configured Glide MCP server for: ${result.ai.mcp.agents.join(', ')}${preserved}.`, options));
    } else if (result.ai.mcp.status === 'already-configured') {
      lines.push(formatCliStatus('ok', `Glide MCP server is already configured for: ${result.ai.mcp.agents.join(', ')} (left existing entries unchanged; run "npx @srivarsank/glide mcp install" to replace them).`, options));
    } else if (result.ai.mcp.status === 'would-install') {
      const preserved = result.ai.mcp.preservedAgents?.length
        ? ` (would preserve existing glide entry for: ${result.ai.mcp.preservedAgents.join(', ')})`
        : '';
      lines.push(formatCliStatus('info', `Would configure Glide MCP server for: ${result.ai.mcp.agents.join(', ')}${preserved}.`, options));
    } else if (result.ai.mcp.status === 'failed') {
      lines.push(formatCliStatus('error', `Failed to configure Glide MCP server for: ${result.ai.mcp.agents.join(', ')}.`, options));
      for (const err of result.ai.mcp.errors ?? []) {
        lines.push(formatCliStatus('error', err, options));
      }
    }
  }

  if (result.nextSteps.length > 0) {
    lines.push('');
    lines.push(result.dryRun ? '  Next steps (after running without --dry-run):' : '  Next steps:');
    result.nextSteps.forEach((step, idx) => {
      lines.push(`    ${idx + 1}. ${step}`);
    });
  }

  if (!result.ai) {
    lines.push('');
    lines.push(formatCliStatus('info', 'Optional: run "npx @srivarsank/glide setup --with-ai" to also wire AI skills and MCP.', options));
  }

  return lines.join('\n');
}

const SETUP_HELP = `${formatCliHeader(packageInfo.version, 'Automatic project setup')}

Usage: npx @srivarsank/glide setup [options]

Detects your framework (Vite React/Vue/Svelte/HTML, Astro, or Next.js), installs
@srivarsank/glide if needed, adds glideSourceStamping() to your Vite/Astro config
without reformatting it, and ignores glide-components.json in .gitignore.

Options:
  --dry-run            Preview every change without installing or writing files
  --no-install         Skip installing @srivarsank/glide if it is missing
  --with-ai            Also install AI agent skills and register Glide's MCP server
  --skills             Also install AI agent skills
  --mcp [agent]        Also register MCP config (claude, cursor, vscode, or all)
  --project <dir>      Target project folder (alias: --cwd <dir>)
  --json               Print one JSON result object
  -h, --help           Show this help and exit`;

export async function runSetupCli(
  args: string[] = process.argv.slice(2),
  cwd = process.cwd(),
): Promise<void> {
  const parsed = parseSetupArgs(args, cwd);
  if (parsed.help) {
    console.log(SETUP_HELP);
    return;
  }
  if (parsed.error) {
    if (parsed.json) {
      console.log(JSON.stringify({
        ok: false,
        project: parsed.project,
        dryRun: parsed.dryRun,
        error: parsed.error,
      }, null, 2));
    } else {
      console.error(formatCliStatus('error', parsed.error));
    }
    process.exit(1);
    return;
  }
  const result = await setupProject({
    project: parsed.project,
    dryRun: parsed.dryRun,
    noInstall: parsed.noInstall,
    withAi: parsed.withAi,
    skills: parsed.skills,
    mcp: parsed.mcp,
    mcpAgent: parsed.mcpAgent,
  });
  if (parsed.json) {
    console.log(JSON.stringify(result, null, 2));
  } else {
    console.log(formatSetupResult(result));
  }
  if (!result.ok) {
    process.exit(1);
  }
}
