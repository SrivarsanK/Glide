/**
 * `glide mcp`: an MCP server over stdio for coding agents. Each JSON-RPC line is forwarded to the running
 * Glide server (found through its run file); without one, the tools are still listed so agents can start.
 * `glide mcp install [--agent claude|cursor|vscode|all]` adds Glide to this project's agent config.
 * `glide mcp status [--json]` reports agent configs and whether a Glide server is answering, without writing anything.
 */
import { randomUUID } from 'node:crypto';
import * as fs from 'node:fs';
import * as net from 'node:net';
import os from 'node:os';
import * as path from 'node:path';
import * as readline from 'node:readline';
import { formatCliStatus, formatErrorMessage, offlineMcpReply, parseJsonc, sanitizeTerminalText } from '@srivarsank/core';
import packageInfo from '../../../package.json' with { type: 'json' };
import { insertGlideIntoJsonc } from './jsonc-edit.js';

const TLS_ERROR_CODES = new Set([
  'DEPTH_ZERO_SELF_SIGNED_CERT',
  'SELF_SIGNED_CERT_IN_CHAIN',
  'UNABLE_TO_VERIFY_LEAF_SIGNATURE',
  'CERT_HAS_EXPIRED',
  'CERT_NOT_YET_VALID',
  'ERR_TLS_CERT_ALTNAME_INVALID',
  'UNABLE_TO_GET_ISSUER_CERT',
  'UNABLE_TO_GET_ISSUER_CERT_LOCALLY',
]);

/** Distinguish TLS certificate verification failures from stale-run-file connection errors (e.g. ECONNREFUSED). */
export function isTlsCertificateError(error: unknown): boolean {
  const cause = (error as any)?.cause;
  const code = String(cause?.code ?? (error as any)?.code ?? '');
  if (!code) return false;
  if (TLS_ERROR_CODES.has(code)) return true;
  return /CERT|TLS|SSL/i.test(code);
}

/** Parse `glide mcp` flags regardless of order (`glide mcp --project dir install` or `glide mcp install --project dir`). */
export function parseMcpArgs(args: string[], cwd = process.cwd()): {
  project: string;
  subcommand: string | undefined;
  agent: string;
  json: boolean;
  error?: string;
} {
  let projectArg: string | undefined;
  let agent = 'claude';
  let json = false;
  const positionals: string[] = [];
  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    if (arg === '--project') {
      const next = args[i + 1];
      if (!next || next.startsWith('-')) return { project: path.resolve(cwd), subcommand: undefined, agent, json, error: 'Missing path after --project.' };
      projectArg = next;
      i++;
      continue;
    }
    if (arg === '--agent') {
      const next = args[i + 1];
      if (!next || next.startsWith('-')) return { project: path.resolve(cwd), subcommand: undefined, agent, json, error: 'Missing agent name after --agent.' };
      agent = next;
      i++;
      continue;
    }
    if (arg === '--json') { json = true; continue; }
    if (!arg.startsWith('-')) positionals.push(arg);
  }
  const subcommand = positionals[0] === 'mcp' ? positionals[1] : positionals[0];
  return { project: path.resolve(cwd, projectArg ?? '.'), subcommand, agent, json };
}

const STATUS_PING_TIMEOUT_MS = 2000;
const TLS_CERT_HINT = 'Glide runs over HTTPS with a certificate Node does not trust. Start the agent with NODE_EXTRA_CA_CERTS set to the dev certificate.';

type McpConfigStatus = 'configured' | 'missing' | 'invalid-json' | 'unreadable';

type McpServerStatus = {
  state: 'running' | 'stale' | 'stopped';
  runFileExists: boolean;
  url?: string;
  error?: string;
};

type McpStatus = {
  project: string;
  configs: { agent: string; file: string; status: McpConfigStatus }[];
  server: McpServerStatus;
};

type McpRunFile =
  | { status: 'missing' }
  | { status: 'unreadable' }
  | { status: 'invalid' }
  | { status: 'ok'; url: string; token: string; isHttps: boolean };

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function isMissingFileError(error: unknown): boolean {
  const code = (error as NodeJS.ErrnoException | null)?.code;
  return code === 'ENOENT' || code === 'ENOTDIR';
}

function canonicalIpHostname(bareIp: string): string | null {
  try {
    return new URL(`http://${bareIp.includes(':') ? `[${bareIp}]` : bareIp}`).hostname.toLowerCase();
  } catch {
    return null;
  }
}

function localInterfaceHostnames(): Set<string> {
  const hosts = new Set<string>();
  let interfaces: NodeJS.Dict<os.NetworkInterfaceInfo[]>;
  try {
    interfaces = os.networkInterfaces();
  } catch {
    return hosts;
  }
  for (const entries of Object.values(interfaces)) {
    if (!entries) continue;
    for (const entry of entries) {
      const bare = entry.address.split('%')[0];
      if (!bare || bare === '0.0.0.0' || bare === '::') continue;
      const family = net.isIP(bare);
      if (family === 0) continue;
      const canonical = canonicalIpHostname(bare);
      if (canonical && canonical !== '0.0.0.0' && canonical !== '[::]' && canonical !== '[::ffff:0:0]') {
        hosts.add(canonical);
      }
      if (family === 4) {
        const mapped = canonicalIpHostname(`::ffff:${bare}`);
        if (mapped && mapped !== '[::ffff:0:0]') hosts.add(mapped);
      }
    }
  }
  return hosts;
}

function isLocalHost(hostname: string): boolean {
  const lower = hostname.toLowerCase();
  if (lower === 'localhost' || lower === '[::1]' || lower === '[::ffff:7f00:1]') return true;
  if (/^127(?:\.\d{1,3}){3}$/.test(lower)) return true;
  const unbracketed = lower.startsWith('[') && lower.endsWith(']') ? lower.slice(1, -1) : lower;
  if (net.isIP(unbracketed) === 0) return false;
  return localInterfaceHostnames().has(lower);
}

function parseRunUrl(value: string): { url: string; isHttps: boolean } | null {
  try {
    const parsed = new URL(value);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null;
    if (parsed.username || parsed.password || parsed.search || parsed.hash) return null;
    if (!isLocalHost(parsed.hostname) || parsed.pathname !== '/__glide/mcp') return null;
    return { url: parsed.href, isHttps: parsed.protocol === 'https:' };
  } catch {
    return null;
  }
}

function readMcpRunFile(project: string): McpRunFile {
  const runFile = path.join(project, 'node_modules', '.cache', 'glide', 'mcp.json');
  let raw: string;
  try {
    raw = fs.readFileSync(runFile, 'utf8');
  } catch (err) {
    return { status: isMissingFileError(err) ? 'missing' : 'unreadable' };
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return { status: 'invalid' };
  }
  if (!isRecord(parsed) || typeof parsed.url !== 'string' || typeof parsed.token !== 'string') {
    return { status: 'invalid' };
  }
  const urlInfo = parseRunUrl(parsed.url.trim());
  const token = parsed.token.trim();
  if (!urlInfo || !token) return { status: 'invalid' };
  return { status: 'ok', url: urlInfo.url, token, isHttps: urlInfo.isHttps };
}

function isHealthyPingReply(reply: unknown): boolean {
  return isRecord(reply) && reply.jsonrpc === '2.0' && reply.id === 1 && isRecord(reply.result) && !('error' in reply);
}

/** A JSON-RPC error for each request in `message`; notifications get no reply. */
function refusal(message: unknown, text: string): unknown {
  const one = (item: any) => item && item.id !== undefined ? { jsonrpc: '2.0', id: item.id, error: { code: -32000, message: text } } : null;
  return Array.isArray(message) ? message.map(one).filter(Boolean) : one(message);
}

export async function forwardMcp(
  message: unknown,
  project: string,
  fetchImpl: typeof fetch = fetch
): Promise<unknown> {
  const run = readMcpRunFile(project);
  if (run.status === 'ok') {
    let response: Response | undefined;
    try {
      response = await fetchImpl(run.url, {
        method: 'POST',
        body: JSON.stringify(message),
        headers: { 'content-type': 'application/json', accept: 'application/json', authorization: `Bearer ${run.token}` },
        redirect: 'manual',
      });
    } catch (err) {
      // Only report an untrusted HTTPS certificate when TLS verification failed; stale ECONNREFUSED falls through to offline mode.
      if (run.isHttps && isTlsCertificateError(err)) {
        return refusal(message, TLS_CERT_HINT);
      }
    }
    if (response?.status === 202) return null;
    if (response?.ok) { try { return await response.json(); } catch {} }
    // Something else on that port answers 404; Glide itself refused anything else.
    else if (response && response.status !== 404) return refusal(message, `Glide refused the request (HTTP ${response.status}). Restart Glide, then the agent.`);
  }
  // A stale run file (Glide stopped without cleaning up) is treated like no Glide at all.
  const offline = (item: unknown) => offlineMcpReply(item, packageInfo.version, project);
  return Array.isArray(message) ? message.map(offline).filter(Boolean) : offline(message);
}

/** Project-level MCP configs: each agent reads its own file and key. */
const CONFIGS: Record<string, { file: string; key: string; jsonc?: boolean; entry: (command: string, args: string[]) => object }> = {
  claude: { file: '.mcp.json', key: 'mcpServers', entry: (command, args) => ({ command, args }) },
  cursor: { file: '.cursor/mcp.json', key: 'mcpServers', entry: (command, args) => ({ command, args }) },
  vscode: { file: '.vscode/mcp.json', key: 'servers', jsonc: true, entry: (command, args) => ({ type: 'stdio', command, args }) },
};

function inspectAgentConfig(project: string, relative: string, key: string, jsonc = false): McpConfigStatus {
  let raw: string;
  try {
    raw = fs.readFileSync(path.join(project, relative), 'utf8');
  } catch (err) {
    return isMissingFileError(err) ? 'missing' : 'unreadable';
  }
  let config: unknown;
  try {
    config = jsonc ? parseJsonc(raw) : JSON.parse(raw);
  } catch {
    return 'invalid-json';
  }
  if (!isRecord(config)) return 'invalid-json';
  const section = config[key];
  if (section === undefined) return 'missing';
  if (!isRecord(section)) return 'invalid-json';
  const glideEntry = section.glide;
  if (glideEntry === undefined) return 'missing';
  return isRecord(glideEntry) ? 'configured' : 'invalid-json';
}

async function probeMcpServer(project: string, fetchImpl: typeof fetch): Promise<McpServerStatus> {
  const run = readMcpRunFile(project);
  if (run.status === 'missing') return { state: 'stopped', runFileExists: false };
  if (run.status === 'unreadable') return { state: 'stale', runFileExists: true, error: 'Run file could not be read.' };
  if (run.status === 'invalid') return { state: 'stale', runFileExists: true, error: 'Run file is invalid.' };

  const server: McpServerStatus = { state: 'stale', runFileExists: true, url: run.url };
  try {
    const response = await fetchImpl(run.url, {
      method: 'POST',
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'ping' }),
      headers: { 'content-type': 'application/json', accept: 'application/json', authorization: `Bearer ${run.token}` },
      redirect: 'manual',
      signal: AbortSignal.timeout(STATUS_PING_TIMEOUT_MS),
    });
    if (!response.ok) {
      void response.body?.cancel().catch(() => {});
      return server;
    }
    const reply: unknown = await response.json();
    if (isHealthyPingReply(reply)) server.state = 'running';
  } catch (err) {
    if (run.isHttps && isTlsCertificateError(err)) {
      server.error = TLS_CERT_HINT;
    }
  }
  return server;
}

/**
 * Read-only diagnostic for `glide mcp status`: which agent configs contain a `glide` entry, and whether
 * the server named by the run file answers an MCP `ping`. The run file's bearer token is used for the
 * probe but never included in the result. Nothing is written.
 */
export async function inspectMcpStatus(project: string, fetchImpl: typeof fetch = fetch): Promise<McpStatus> {
  const configs = Object.entries(CONFIGS).map(([agent, { file, key, jsonc }]) => ({
    agent,
    file,
    status: inspectAgentConfig(project, file, key, jsonc),
  }));
  const server = await probeMcpServer(project, fetchImpl);
  return { project, configs, server };
}

export function formatMcpStatus(status: McpStatus, json: boolean): string {
  if (json) return JSON.stringify(status, null, 2);
  const lines = [`Glide MCP status for ${sanitizeTerminalText(status.project)}`];
  for (const config of status.configs) lines.push(`  ${config.agent} (${config.file}): ${config.status}`);
  const { server } = status;
  if (server.state === 'running') {
    lines.push(`  server: running at ${sanitizeTerminalText(server.url ?? '')}`);
  } else if (server.state === 'stale') {
    const safeUrl = server.url ? sanitizeTerminalText(server.url) : '';
    const safeError = server.error ? sanitizeTerminalText(server.error) : '';
    let detail = '';
    if (safeUrl && safeError) detail = ` (${safeUrl}: ${safeError})`;
    else if (safeError) detail = ` (${safeError})`;
    else if (safeUrl) detail = ` (${safeUrl} did not answer)`;
    lines.push(`  server: stale run file${detail} - restart Glide`);
  } else {
    lines.push('  server: stopped (no run file) - start the dev server with Glide enabled');
  }
  return lines.join('\n');
}

function writeMcpFileAtomic(file: string, content: string, expectedExisting: string | null): void {
  const dir = path.dirname(file);
  fs.mkdirSync(dir, { recursive: true });
  const temp = path.join(dir, `.${path.basename(file)}.glide-tmp-${randomUUID()}`);
  try {
    fs.writeFileSync(temp, content, 'utf8');
    if (expectedExisting !== null) {
      const current = fs.readFileSync(file, 'utf8');
      if (current !== expectedExisting) {
        throw new Error('File changed on disk while updating it; left unchanged to avoid overwriting concurrent edits.');
      }
    } else if (fs.existsSync(file)) {
      throw new Error('File appeared on disk while updating it; left unchanged to avoid overwriting concurrent edits.');
    }
    fs.renameSync(temp, file);
  } catch (err) {
    try { fs.unlinkSync(temp); } catch {}
    throw err;
  }
}

export function installMcpConfigDetailed(
  project: string,
  agent: string,
  options: { silent?: boolean; overwrite?: boolean; allowJsoncInsert?: boolean; dryRun?: boolean } = {},
): { ok: boolean; file: string; status: 'installed' | 'already-configured' | 'failed'; error?: string } {
  const { file: relative, key, jsonc, entry } = CONFIGS[agent];
  const file = path.join(project, relative);
  let config: any = {};
  let rawExisting: string | null = null;
  let needsJsoncSplice = false;
  const fail = (error: string) => {
    if (!options.silent) console.error(formatCliStatus('error', error));
    return { ok: false, file, status: 'failed' as const, error };
  };
  if (fs.existsSync(file)) {
    try {
      rawExisting = fs.readFileSync(file, 'utf8');
    } catch (err) {
      return fail(`Could not read ${file}: ${formatErrorMessage(err)}. Check that the path is a readable file and run this again.`);
    }
    try {
      config = JSON.parse(rawExisting);
    } catch {
      if (jsonc && options.allowJsoncInsert) {
        try {
          config = parseJsonc(rawExisting);
          needsJsoncSplice = true;
        } catch {
          return fail(`${file} is not valid JSONC, so it was left unchanged. Fix the syntax and run this again.`);
        }
      } else if (options.overwrite === false && jsonc && inspectAgentConfig(project, relative, key, jsonc) === 'configured') {
        if (!options.silent) console.log(formatCliStatus('info', `Preserved existing Glide entry in ${file}.`));
        return { ok: true, file, status: 'already-configured' };
      } else {
        return fail(`${file} is not valid JSON (comments are not supported here), so it was left unchanged. Add Glide by hand: npx -y @srivarsank/glide mcp`);
      }
    }
    // `[]` or `null` parse, but the servers would be dropped when written back.
    if (!config || typeof config !== 'object' || Array.isArray(config)) {
      return fail(`${file} does not hold a JSON object, so it was left unchanged. Fix it and run this again.`);
    }
    if (config[key] !== undefined && (typeof config[key] !== 'object' || config[key] === null || Array.isArray(config[key]))) {
      return fail(`${file} has a non-object "${key}" field, so it was left unchanged. Fix it and run this again.`);
    }
    if (options.overwrite === false && isRecord(config[key]) && config[key].glide !== undefined) {
      if (isRecord(config[key].glide)) {
        if (!options.silent) console.log(formatCliStatus('info', `Preserved existing Glide entry in ${file}.`));
        return { ok: true, file, status: 'already-configured' };
      }
      if (needsJsoncSplice) {
        return fail(`${file} has an invalid "${key}.glide" entry, so it was left unchanged. Fix or remove that entry manually in ${file} and re-run setup.`);
      }
      return fail(`${file} has an invalid "${key}.glide" entry, so it was left unchanged. Fix it or run "npx @srivarsank/glide mcp install --agent ${agent}" to replace it.`);
    }
  }
  // Native Windows runs npx through cmd.
  const [command, ...rest] = process.platform === 'win32' ? ['cmd', '/c', 'npx', '-y', '@srivarsank/glide', 'mcp'] : ['npx', '-y', '@srivarsank/glide', 'mcp'];
  const glideEntry = entry(command, rest);
  let output: string;
  if (needsJsoncSplice && rawExisting !== null) {
    if (isRecord(config[key]) && config[key].glide !== undefined) {
      return fail(`${file} uses JSONC comments or trailing commas and already has a "${key}.glide" entry, so it was left unchanged to preserve formatting. Edit or remove that entry manually and run this again.`);
    }
    const spliced = insertGlideIntoJsonc(rawExisting, key, glideEntry);
    if (!spliced) {
      return fail(`Could not insert Glide into JSONC file ${file} safely, so it was left unchanged. Add Glide by hand: npx -y @srivarsank/glide mcp`);
    }
    try {
      const verified = parseJsonc(spliced);
      if (!isRecord(verified) || !isRecord(verified[key]) || !isRecord((verified[key] as Record<string, unknown>).glide)) {
        throw new Error('verification failed');
      }
    } catch {
      return fail(`Could not verify updated JSONC for ${file}, so it was left unchanged. Add Glide by hand: npx -y @srivarsank/glide mcp`);
    }
    output = spliced;
  } else {
    config[key] = { ...config[key], glide: glideEntry };
    output = JSON.stringify(config, null, 2) + '\n';
  }
  if (options.dryRun) {
    return { ok: true, file, status: 'installed' };
  }
  try {
    writeMcpFileAtomic(file, output, rawExisting);
  } catch (err) {
    return fail(`Could not write ${file}: ${formatErrorMessage(err)}. Check that its parent path is a writable directory.`);
  }
  if (!options.silent) console.log(formatCliStatus('ok', `Added Glide to ${file}.`));
  return { ok: true, file, status: 'installed' };
}

export function installMcpConfig(project: string, agent: string): boolean {
  return installMcpConfigDetailed(project, agent, { allowJsoncInsert: true }).ok;
}

/** Serialize JSON-RPC stdio line handling so concurrent piped messages never reorder or race. */
export function serveMcpStdio(
  project: string,
  input: NodeJS.ReadableStream = process.stdin,
  output: Pick<NodeJS.WritableStream, 'write'> = process.stdout,
  fetchImpl: typeof fetch = fetch
): Promise<void> {
  return new Promise(resolve => {
    const lines = readline.createInterface({ input });
    let pending: Promise<void> = Promise.resolve();
    const processLine = async (line: string) => {
      if (!line.trim()) return;
      let message: unknown;
      try { message = JSON.parse(line); } catch {
        output.write(JSON.stringify({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error' } }) + '\n');
        return;
      }
      const reply = await forwardMcp(message, project, fetchImpl);
      if (reply !== null && !(Array.isArray(reply) && !reply.length)) output.write(JSON.stringify(reply) + '\n');
    };
    lines.on('line', line => {
      pending = pending.then(() => processLine(line)).catch(err => {
        console.error('[Glide MCP] Failed handling message:', err);
      });
    });
    lines.on('close', () => {
      void pending.finally(resolve);
    });
  });
}

export async function runMcpCli(
  args: string[] = process.argv.slice(2),
  cwd = process.cwd(),
  fetchImpl: typeof fetch = fetch
): Promise<void> {
  const parsed = parseMcpArgs(args, cwd);
  if (parsed.error) {
    console.error(formatCliStatus('error', parsed.error));
    process.exit(1);
    return;
  }
  if (parsed.subcommand === 'status') {
    console.log(formatMcpStatus(await inspectMcpStatus(parsed.project, fetchImpl), parsed.json));
    return;
  }
  if (parsed.subcommand === 'install') {
    const agents = parsed.agent === 'all' ? Object.keys(CONFIGS) : [parsed.agent];
    if (!agents.every(agent => agent in CONFIGS)) {
      // Codex keeps its servers in a user-level config, so it is added with its own command.
      console.error(formatCliStatus('error', `Unknown agent "${parsed.agent}". Use claude, cursor, vscode or all. For Codex, run \`codex mcp add glide -- npx -y @srivarsank/glide mcp\`. Other agents can run \`npx -y @srivarsank/glide mcp\` as a stdio server.`));
      process.exit(1);
      return;
    }
    const ok = agents.map(agent => installMcpConfig(parsed.project, agent)).every(Boolean);
    console.log(formatCliStatus('info', 'Restart the agent in this project so it picks up the Glide MCP server.'));
    if (!ok) process.exit(1);
    return;
  }
  await serveMcpStdio(parsed.project, process.stdin, process.stdout, fetchImpl);
}
