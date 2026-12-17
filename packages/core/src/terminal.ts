import { spawn, type ChildProcess } from 'node:child_process';
import { detectProjectMeta } from './detect.js';
import { loadTailwindTheme } from './tailwind-theme.js';
import type { FrameworkId, MetaFrameworkId, ProjectMeta } from './types.js';

const URL_COLUMN = 14;

export interface GlideStackInfo {
  version?: string;
  framework?: FrameworkId;
  metaFramework?: MetaFrameworkId;
  tailwindVersion?: 3 | 4 | null;
  mcpReady?: boolean;
  componentCount?: number;
}

export type GlideLogTag =
  | 'edit'
  | 'undo'
  | 'redo'
  | 'mcp'
  | 'git'
  | 'target'
  | 'info'
  | 'warn'
  | 'error'
  | 'debug';

const ANSI_PATTERN = /\x1b(?:\[[0-?]*[ -/]*[@-~]|\][^\x07\x1b]*(?:\x07|\x1b\\))/g;
const CONTROL_PATTERN = /[\x00-\x1f\x7f-\x9f]+/g;
const URL_PORT_PATTERN = /^([a-zA-Z][a-zA-Z0-9+.-]*:\/\/(?:[^/?#@]+@)?(?:\[[^\]]+\]|[^/:?#]+)):(\d+)([/?#]|$)/;

const ansi = {
  bold: (text: string) => `\x1b[1m${text}\x1b[22m`,
  dim: (text: string) => `\x1b[2m${text}\x1b[22m`,
  red: (text: string) => `\x1b[31m${text}\x1b[39m`,
  green: (text: string) => `\x1b[32m${text}\x1b[39m`,
  yellow: (text: string) => `\x1b[33m${text}\x1b[39m`,
  magenta: (text: string) => `\x1b[35m${text}\x1b[39m`,
  cyan: (text: string) => `\x1b[36m${text}\x1b[39m`,
};

function paint(enabled: boolean, fn: (text: string) => string, text: string): string {
  return enabled ? fn(text) : text;
}

export function isColorEnabled(options?: {
  stream?: { isTTY?: boolean };
  env?: NodeJS.ProcessEnv;
}): boolean {
  const env = options?.env ?? process.env;
  if (env.NO_COLOR !== undefined && env.NO_COLOR !== '') return false;
  if (env.FORCE_COLOR === '0' || env.FORCE_COLOR === 'false') return false;
  if (env.FORCE_COLOR !== undefined && env.FORCE_COLOR !== '') return true;
  if (env.TERM === 'dumb') return false;
  const stream = options?.stream ?? process.stdout;
  return Boolean(stream?.isTTY);
}

export function isGlideDebug(env: NodeJS.ProcessEnv = process.env): boolean {
  const value = (env.GLIDE_DEBUG ?? '').trim().toLowerCase();
  return value === '1' || value === 'true' || value === 'yes' || value === '*';
}

export function stripAnsi(text: string): string {
  return String(text).replace(ANSI_PATTERN, '');
}

export function sanitizeTerminalText(text: string): string {
  return stripAnsi(text).replace(CONTROL_PATTERN, ' ').replace(/ {2,}/g, ' ').trim();
}

export function formatErrorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

export function formatDisplayHost(host: string | undefined): string {
  const raw = (host ?? '').trim().replace(/^::ffff:/, '');
  if (!raw || raw === '127.0.0.1' || raw === '::1' || raw === '::' || raw === '0.0.0.0') {
    return 'localhost';
  }
  return raw.includes(':') && !raw.startsWith('[') ? `[${raw}]` : raw;
}

export function detectStackInfo(
  projectRoot: string,
  extras: {
    version?: string;
    mcpReady?: boolean;
    componentCount?: number;
    projectMeta?: ProjectMeta;
  } = {},
): GlideStackInfo {
  let meta = extras.projectMeta;
  if (!meta) {
    try { meta = detectProjectMeta(projectRoot); } catch {}
  }
  let tailwindVersion: 3 | 4 | null | undefined;
  try { tailwindVersion = loadTailwindTheme(projectRoot).version; } catch {}
  return {
    ...(extras.version !== undefined ? { version: extras.version } : {}),
    ...(meta ? { framework: meta.framework, metaFramework: meta.metaFramework } : {}),
    ...(tailwindVersion !== undefined ? { tailwindVersion } : {}),
    ...(extras.mcpReady !== undefined ? { mcpReady: extras.mcpReady } : {}),
    ...(extras.componentCount !== undefined ? { componentCount: extras.componentCount } : {}),
  };
}

export function formatTerminalUrl(url: string, color = isColorEnabled()): string {
  const clean = sanitizeTerminalText(url);
  if (!color) return clean;
  const highlighted = clean.replace(
    URL_PORT_PATTERN,
    (_match, prefix: string, port: string, suffix: string) => `${prefix}:${ansi.bold(port)}${suffix}`,
  );
  return ansi.cyan(highlighted);
}

function defaultMaxWidth(): number {
  return process.stdout.isTTY && typeof process.stdout.columns === 'number'
    ? process.stdout.columns
    : Infinity;
}

function frameworkLabel(stack: GlideStackInfo): string | null {
  switch (stack.metaFramework) {
    case 'next': return 'Next.js';
    case 'nuxt': return 'Nuxt';
    case 'sveltekit': return 'SvelteKit';
    case 'astro': return 'Astro';
    default: break;
  }
  switch (stack.framework) {
    case 'react': return 'React';
    case 'vue': return 'Vue';
    case 'svelte': return 'Svelte';
    case 'astro': return 'Astro';
    case 'html':
    case 'unknown': return 'HTML';
    default: return null;
  }
}

function tailwindLabel(version: GlideStackInfo['tailwindVersion'], compact: boolean): string | null {
  if (version === 4) return compact ? 'TW v4' : 'Tailwind v4';
  if (version === 3) return compact ? 'TW v3' : 'Tailwind v3';
  if (version === null) return compact ? 'CSS' : 'Inline CSS';
  return null;
}

function buildPillTiers(stack: GlideStackInfo | undefined, includeVersion: boolean): string[] {
  if (!stack) return [];
  const rawVersion = typeof stack.version === 'string' ? sanitizeTerminalText(stack.version).replace(/^v/i, '') : '';
  const version = includeVersion && rawVersion && rawVersion !== '0.0.0' ? `v${rawVersion}` : null;
  const framework = frameworkLabel(stack);
  const twFull = tailwindLabel(stack.tailwindVersion, false);
  const twCompact = tailwindLabel(stack.tailwindVersion, true);
  const mcp = stack.mcpReady ? 'MCP' : null;
  const count = typeof stack.componentCount === 'number' && Number.isFinite(stack.componentCount) && stack.componentCount > 0
    ? Math.floor(stack.componentCount)
    : 0;
  const components = count > 0 ? `${count} ${count === 1 ? 'component' : 'components'}` : null;

  const join = (items: Array<string | null>) => items.filter((item): item is string => Boolean(item)).join(' · ');
  const candidates = [
    join([version, framework, twFull, mcp, components]),
    join([version, framework, twCompact, mcp, components]),
    join([version, framework, twCompact, components]),
    join([framework, twCompact, components]),
    join([framework]),
    '',
  ];
  const unique: string[] = [];
  for (const tier of candidates) {
    if (!unique.includes(tier)) unique.push(tier);
  }
  return unique;
}

function fitPill(tiers: string[], availableChars: number, pad = 0): string {
  for (const tier of tiers) {
    if (!tier) return '';
    if (tier.length + pad <= availableChars) return tier;
  }
  return '';
}

function formatRowPrefix(label: string, color: boolean): string {
  const arrow = paint(color, ansi.cyan, '➜');
  const boldLabel = paint(color, ansi.bold, label);
  return `  ${arrow}  ${boldLabel}:${' '.repeat(Math.max(1, 8 - label.length))}`;
}

function formatBrandBadge(version: string, color: boolean): string {
  const cleanVersion = sanitizeTerminalText(version).replace(/^v/i, '') || '0.0.0';
  return `${paint(color, t => ansi.bold(ansi.cyan(t)), 'GLIDE')} ${paint(color, ansi.cyan, `v${cleanVersion}`)}`;
}

export function formatViteGlideLine(options: {
  url: string;
  stack?: GlideStackInfo;
  color?: boolean;
  maxWidth?: number;
}): string {
  const color = options.color ?? isColorEnabled();
  const maxWidth = options.maxWidth ?? defaultMaxWidth();
  const cleanUrl = sanitizeTerminalText(options.url);
  const prefix = formatRowPrefix('Glide', color);
  const urlText = formatTerminalUrl(cleanUrl, color);
  const tiers = buildPillTiers(options.stack, true);
  const pill = fitPill(tiers, maxWidth - URL_COLUMN - cleanUrl.length, 4);
  const suffix = pill ? `  ${paint(color, ansi.dim, `(${pill})`)}` : '';
  return `${prefix}${urlText}${suffix}`;
}

export function formatStandaloneBanner(options: {
  version: string;
  readyMs: number;
  editorUrl: string;
  targetUrl: string;
  targetNote?: string;
  stack?: GlideStackInfo;
  showShortcutsHint?: boolean;
  skillsTip?: boolean;
  color?: boolean;
  maxWidth?: number;
}): string {
  const color = options.color ?? isColorEnabled();
  const maxWidth = options.maxWidth ?? defaultMaxWidth();
  const ready = Math.max(0, Math.round(Number.isFinite(options.readyMs) ? options.readyMs : 0));

  const title = formatBrandBadge(options.version, color);
  const readyNote = paint(color, ansi.dim, 'ready in ') + paint(color, ansi.bold, String(ready)) + paint(color, ansi.dim, ' ms');

  const bullet = paint(color, ansi.cyan, '➜');
  const editorLine = `${formatRowPrefix('Editor', color)}${formatTerminalUrl(options.editorUrl, color)}`;

  const cleanTargetUrl = sanitizeTerminalText(options.targetUrl);
  const cleanNote = options.targetNote ? sanitizeTerminalText(options.targetNote) : '';
  const showNote = Boolean(cleanNote) && (URL_COLUMN + cleanTargetUrl.length + cleanNote.length + 4 <= maxWidth);
  const targetLine = `${formatRowPrefix('Target', color)}${formatTerminalUrl(cleanTargetUrl, color)}${showNote ? `  ${paint(color, ansi.dim, `(${cleanNote})`)}` : ''}`;

  const lines: string[] = [
    '',
    `  ${title}  ${readyNote}`,
    '',
    editorLine,
    targetLine,
  ];

  const stackTiers = buildPillTiers(options.stack, false).filter(Boolean);
  if (stackTiers.length > 0) {
    const chosenStack = fitPill(stackTiers, maxWidth - URL_COLUMN) || stackTiers[stackTiers.length - 1];
    lines.push(`${formatRowPrefix('Stack', color)}${paint(color, ansi.dim, chosenStack)}`);
  }

  if (options.skillsTip) {
    lines.push('');
    lines.push(
      `  ${paint(color, ansi.dim, `${bullet}  tip: run `)}${paint(color, ansi.bold, 'npx @srivarsank/glide install-skills')}${paint(color, ansi.dim, ' for AI agent skills')}`,
    );
  }

  if (options.showShortcutsHint) {
    lines.push('');
    lines.push(
      `  ${paint(color, ansi.dim, `${bullet}  press `)}${paint(color, ansi.bold, 'o + enter')}${paint(color, ansi.dim, ' to open editor · ')}${paint(color, ansi.bold, 'h + enter')}${paint(color, ansi.dim, ' for help')}`,
    );
  }

  return lines.join('\n');
}

export function formatGlideLog(
  tag: GlideLogTag,
  message: string,
  options: {
    detail?: string;
    durationMs?: number;
    timestamp?: Date;
    color?: boolean;
    includeTimestamp?: boolean;
  } = {},
): string {
  const color = options.color ?? isColorEnabled({
    stream: tag === 'error' || tag === 'warn' ? process.stderr : process.stdout,
  });
  const includeTimestamp = options.includeTimestamp ?? true;
  const cleanMessage = sanitizeTerminalText(message);
  const cleanDetail = options.detail ? sanitizeTerminalText(options.detail) : '';
  const duration = typeof options.durationMs === 'number' && Number.isFinite(options.durationMs)
    ? `(${Math.max(0, Math.round(options.durationMs))}ms)`
    : '';

  const tagColor =
    tag === 'edit' || tag === 'undo' || tag === 'redo' ? ansi.green
    : tag === 'mcp' ? ansi.magenta
    : tag === 'warn' ? ansi.yellow
    : tag === 'error' ? ansi.red
    : tag === 'debug' ? ansi.dim
    : ansi.cyan;

  const brandColor =
    tag === 'warn' ? (t: string) => ansi.bold(ansi.yellow(t))
    : tag === 'error' ? (t: string) => ansi.bold(ansi.red(t))
    : tag === 'debug' ? ansi.dim
    : (t: string) => ansi.bold(ansi.cyan(t));

  const parts: string[] = [];
  if (includeTimestamp) {
    const time = (options.timestamp ?? new Date())
      .toLocaleTimeString('en-US', { hour12: true })
      .toLowerCase();
    parts.push(paint(color, ansi.dim, time));
  }
  parts.push(paint(color, brandColor, '[glide]'));
  parts.push(paint(color, tagColor, tag.padEnd(6)));
  parts.push(cleanMessage);
  if (cleanDetail) parts.push(paint(color, ansi.dim, ` ${cleanDetail}`));
  if (duration) parts.push(paint(color, ansi.dim, ` ${duration}`));
  return parts.join(' ');
}

export function formatCliHeader(
  version: string,
  subtitle?: string,
  options: { color?: boolean } = {},
): string {
  const color = options.color ?? isColorEnabled();
  const head = formatBrandBadge(version, color);
  if (!subtitle) return `  ${head}`;
  const cleanSubtitle = sanitizeTerminalText(subtitle);
  return cleanSubtitle ? `  ${head}${paint(color, ansi.dim, ` — ${cleanSubtitle}`)}` : `  ${head}`;
}

export function formatCliStatus(
  kind: 'ok' | 'warn' | 'error' | 'info',
  message: string,
  options: { color?: boolean } = {},
): string {
  const color = options.color ?? isColorEnabled({ stream: kind === 'error' ? process.stderr : process.stdout });
  const cleanMessage = sanitizeTerminalText(message);
  const symbol =
    kind === 'ok' ? paint(color, ansi.green, '✓')
    : kind === 'warn' ? paint(color, ansi.yellow, '!')
    : kind === 'error' ? paint(color, ansi.red, '✗')
    : paint(color, ansi.cyan, '➜');
  return `  ${symbol}  ${cleanMessage}`;
}

export function openUrlInBrowser(url: string, spawnImpl: typeof spawn = spawn): boolean {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return false;
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return false;
  const href = parsed.href;
  let child: ChildProcess;
  try {
    if (process.platform === 'win32') {
      child = spawnImpl('rundll32', ['url.dll,FileProtocolHandler', href], {
        detached: true,
        stdio: 'ignore',
        windowsHide: true,
      });
    } else if (process.platform === 'darwin') {
      child = spawnImpl('open', [href], { detached: true, stdio: 'ignore' });
    } else {
      child = spawnImpl('xdg-open', [href], { detached: true, stdio: 'ignore' });
    }
  } catch {
    return false;
  }
  child.on('error', () => {});
  child.unref?.();
  return true;
}
