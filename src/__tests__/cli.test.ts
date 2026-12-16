import { afterEach, describe, expect, test, vi } from 'vitest';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { PassThrough } from 'node:stream';
import { stripAnsi } from '../../packages/core/src/index.js';
import { isDirectExecution, getSkillsSourceDir, runCli } from '../../packages/cli/src/index.js';
import { formatMcpStatus, forwardMcp, inspectMcpStatus, installMcpConfig, isTlsCertificateError, parseMcpArgs, serveMcpStdio } from '../../packages/cli/src/mcp.js';
import { isStandaloneSkillCommand, parseValidPort, resolveCliPorts, startCli } from '../../packages/cli/src/start.js';

const roots: string[] = [];
afterEach(() => {
  for (const root of roots.splice(0)) fs.rmSync(root, { recursive: true, force: true });
});

function tempProject(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'glide-cli-test-'));
  roots.push(dir);
  return dir;
}

describe('CLI entry, ESM installer, MCP bridge, and startup validation', () => {

  test('reports standalone installer errors as one CLI diagnostic before exiting', async () => {
    const root = tempProject();
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    const exit = vi.spyOn(process, 'exit').mockImplementation(() => undefined as never);
    try {
      await startCli(['node', 'glide', 'install-skills', '--agent'], {}, root);
      expect(error).toHaveBeenCalledTimes(1);
      expect(stripAnsi(String(error.mock.calls[0][0]))).toBe('  ✗  Missing agent name after --agent.');
      expect(exit).toHaveBeenCalledExactlyOnceWith(1);
      expect(fs.readdirSync(root)).toEqual([]);
    } finally {
      error.mockRestore();
      exit.mockRestore();
    }
  });
  test('importing cli/src/index does not execute server startup and installer avoids __dirname', () => {
    expect(isDirectExecution(import.meta.url, undefined)).toBe(false);
    expect(fs.existsSync(path.join(getSkillsSourceDir(), 'glide', 'SKILL.md'))).toBe(true);
    const installerSrc = fs.readFileSync(path.resolve('packages/cli/src/installer.ts'), 'utf8');
    expect(installerSrc).not.toContain('__dirname');
  });

  test('parseMcpArgs handles --project before or after install and validates missing flag values', () => {
    const base = tempProject();
    const before = parseMcpArgs(['mcp', '--project', 'sub', 'install', '--agent', 'cursor'], base);
    expect(before).toEqual({ project: path.resolve(base, 'sub'), subcommand: 'install', agent: 'cursor', json: false });
    const after = parseMcpArgs(['mcp', 'install', '--project', 'sub'], base);
    expect(after).toEqual({ project: path.resolve(base, 'sub'), subcommand: 'install', agent: 'claude', json: false });
    expect(parseMcpArgs(['mcp', 'status', '--json', '--project', 'sub'], base))
      .toEqual({ project: path.resolve(base, 'sub'), subcommand: 'status', agent: 'claude', json: true });
    expect(parseMcpArgs(['mcp', '--project'], base).error).toMatch(/Missing path/);
    expect(parseMcpArgs(['mcp', 'install', '--agent'], base).error).toMatch(/Missing agent/);
  });

  test('forwardMcp falls back to offline mode on stale HTTPS ECONNREFUSED and only reports TLS on cert errors', async () => {
    const project = tempProject();
    const runFile = path.join(project, 'node_modules', '.cache', 'glide', 'mcp.json');
    fs.mkdirSync(path.dirname(runFile), { recursive: true });
    fs.writeFileSync(runFile, JSON.stringify({ url: 'https://127.0.0.1:59999/__glide/mcp', token: 'tok' }));

    const connRefusedErr = Object.assign(new TypeError('fetch failed'), {
      cause: Object.assign(new Error('connect ECONNREFUSED'), { code: 'ECONNREFUSED' }),
    });
    expect(isTlsCertificateError(connRefusedErr)).toBe(false);
    const offlineReply: any = await forwardMcp(
      { jsonrpc: '2.0', id: 1, method: 'tools/list' },
      project,
      (async () => { throw connRefusedErr; }) as any
    );
    expect(offlineReply.result?.tools?.length).toBeGreaterThan(0);

    const tlsErr = Object.assign(new TypeError('fetch failed'), {
      cause: Object.assign(new Error('self signed cert'), { code: 'DEPTH_ZERO_SELF_SIGNED_CERT' }),
    });
    expect(isTlsCertificateError(tlsErr)).toBe(true);
    const tlsReply: any = await forwardMcp(
      { jsonrpc: '2.0', id: 2, method: 'tools/list' },
      project,
      (async () => { throw tlsErr; }) as any
    );
    expect(tlsReply.error?.message).toMatch(/NODE_EXTRA_CA_CERTS/);
  });

  test('installMcpConfig refuses non-object mcpServers/servers fields without overwriting the file', () => {
    const project = tempProject();
    const mcpFile = path.join(project, '.mcp.json');
    const badContent = JSON.stringify({ mcpServers: ['bad'] }, null, 2);
    fs.writeFileSync(mcpFile, badContent);
    expect(installMcpConfig(project, 'claude')).toBe(false);
    expect(fs.readFileSync(mcpFile, 'utf8')).toBe(badContent);

    fs.writeFileSync(mcpFile, JSON.stringify({ mcpServers: { other: { command: 'x' } } }, null, 2));
    expect(installMcpConfig(project, 'claude')).toBe(true);
    const parsed = JSON.parse(fs.readFileSync(mcpFile, 'utf8'));
    expect(parsed.mcpServers.other).toEqual({ command: 'x' });
    expect(parsed.mcpServers.glide).toBeDefined();
  });

  test('inspectMcpStatus reports configured/missing/invalid configs and a stopped server without writing', async () => {
    const project = tempProject();
    fs.writeFileSync(path.join(project, '.mcp.json'), JSON.stringify({ mcpServers: { glide: { command: 'npx', args: [] } } }));
    fs.mkdirSync(path.join(project, '.cursor'), { recursive: true });
    fs.writeFileSync(path.join(project, '.cursor', 'mcp.json'), '{ not json');
    // .vscode/mcp.json absent entirely.
    const status = await inspectMcpStatus(project, (async () => { throw new Error('must not probe without a run file'); }) as any);
    expect(status.configs).toEqual([
      { agent: 'claude', file: '.mcp.json', status: 'configured' },
      { agent: 'cursor', file: '.cursor/mcp.json', status: 'invalid-json' },
      { agent: 'vscode', file: '.vscode/mcp.json', status: 'missing' },
    ]);
    expect(status.server).toEqual({ state: 'stopped', runFileExists: false });
    expect(fs.existsSync(path.join(project, '.vscode'))).toBe(false);
  });

  test('inspectMcpStatus distinguishes running from stale and never leaks the bearer token', async () => {
    const project = tempProject();
    const runFile = path.join(project, 'node_modules', '.cache', 'glide', 'mcp.json');
    fs.mkdirSync(path.dirname(runFile), { recursive: true });
    fs.writeFileSync(runFile, JSON.stringify({ url: 'http://127.0.0.1:7777/__glide/mcp', token: 'secret-token' }));

    const running = await inspectMcpStatus(project, (async (_url: string, init: any) => {
      expect(JSON.parse(init.body)).toEqual({ jsonrpc: '2.0', id: 1, method: 'ping' });
      expect(init.headers.authorization).toBe('Bearer secret-token');
      return new Response(JSON.stringify({ jsonrpc: '2.0', id: 1, result: {} }), { status: 200 });
    }) as any);
    expect(running.server).toEqual({ state: 'running', runFileExists: true, url: 'http://127.0.0.1:7777/__glide/mcp' });

    const stale = await inspectMcpStatus(project, (async () => { throw new Error('ECONNREFUSED'); }) as any);
    expect(stale.server.state).toBe('stale');
    expect(stale.server.url).toBe('http://127.0.0.1:7777/__glide/mcp');

    for (const status of [running, stale]) {
      expect(formatMcpStatus(status, false)).not.toContain('secret-token');
      expect(formatMcpStatus(status, true)).not.toContain('secret-token');
    }
    expect(JSON.parse(formatMcpStatus(running, true))).toEqual(running);
    expect(formatMcpStatus(running, false)).toMatch(/server: running at http:\/\/127\.0\.0\.1:7777/);
    expect(formatMcpStatus(stale, false)).toMatch(/server: stale/);
  });

  test('serveMcpStdio serializes concurrent piped JSON-RPC lines in request order', async () => {
    const project = tempProject();
    const runFile = path.join(project, 'node_modules', '.cache', 'glide', 'mcp.json');
    fs.mkdirSync(path.dirname(runFile), { recursive: true });
    fs.writeFileSync(runFile, JSON.stringify({ url: 'http://127.0.0.1:1/__glide/mcp', token: 'tok' }));

    const input = new PassThrough();
    const written: string[] = [];
    const output = { write: (chunk: string) => { written.push(chunk); return true; } };
    let inFlight = 0;
    let maxInFlight = 0;
    const fakeFetch = (async (_url: string, init: any) => {
      inFlight++;
      maxInFlight = Math.max(maxInFlight, inFlight);
      const req = JSON.parse(init.body);
      // Make request 1 slower than request 2 to prove strict serialization.
      await new Promise(resolve => setTimeout(resolve, req.id === 1 ? 40 : 5));
      inFlight--;
      return new Response(JSON.stringify({ jsonrpc: '2.0', id: req.id, result: { ok: req.id } }), { status: 200 });
    }) as any;

    const done = serveMcpStdio(project, input, output as any, fakeFetch);
    input.write(JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'ping' }) + '\n');
    input.write(JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'ping' }) + '\n');
    input.end();
    await done;

    expect(maxInFlight).toBe(1);
    expect(written.map(line => JSON.parse(line).id)).toEqual([1, 2]);
  });

  test('start helpers recognize -i/--init and reject invalid or self-proxying ports', () => {
    expect(isStandaloneSkillCommand(['node', 'glide', '-i'])).toBe(true);
    expect(isStandaloneSkillCommand(['node', 'glide', '--init'])).toBe(true);
    expect(isStandaloneSkillCommand(['node', 'glide', 'install-skills'])).toBe(true);
    expect(isStandaloneSkillCommand(['node', 'glide', '5173'])).toBe(false);

    expect(parseValidPort('5173', 'port')).toBe(5173);
    expect(() => parseValidPort('0', 'port')).toThrow(/between 1 and 65535/);
    expect(() => parseValidPort('70000', 'port')).toThrow(/between 1 and 65535/);
    expect(() => parseValidPort('-5', 'port')).toThrow(/integer/);
    expect(() => parseValidPort('abc', 'port')).toThrow(/integer/);

    const defaults = { port: 7777, targetPort: 5173 };
    expect(resolveCliPorts(['node', 'glide', '4321'], {}, defaults)).toEqual({ port: 7777, targetPort: 4321, explicitTargetPort: true });
    expect(() => resolveCliPorts(['node', 'glide', '7777'], {}, defaults)).toThrow(/cannot equal editor port/);
    expect(() => resolveCliPorts(['node', 'glide', '0'], {}, defaults)).toThrow(/between 1 and 65535/);
    expect(() => resolveCliPorts(['node', 'glide'], { PORT: '99999' }, defaults)).toThrow(/between 1 and 65535/);
  });

  test('standalone install ignores the executable and script argv slots', () => {
    expect(isStandaloneSkillCommand(['init', 'glide', '5173'])).toBe(false);
    expect(isStandaloneSkillCommand(['node', 'init', '5173'])).toBe(false);
  });

  test('resolveCliPorts supports -p, --port, and --port= with precedence and validation', () => {
    const defaults = { port: 7777, targetPort: 5173 };

    expect(resolveCliPorts(['node', 'glide', '-p', '7778'], {}, defaults)).toEqual({
      port: 7778,
      targetPort: 5173,
      explicitTargetPort: false,
    });
    expect(resolveCliPorts(['node', 'glide', '--port', '7778'], {}, defaults)).toEqual({
      port: 7778,
      targetPort: 5173,
      explicitTargetPort: false,
    });
    expect(resolveCliPorts(['node', 'glide', '--port=7778'], {}, defaults)).toEqual({
      port: 7778,
      targetPort: 5173,
      explicitTargetPort: false,
    });

    // CLI flag takes precedence over env.PORT and config.port
    expect(resolveCliPorts(['node', 'glide', '--port', '7778'], { PORT: '8888' }, defaults)).toEqual({
      port: 7778,
      targetPort: 5173,
      explicitTargetPort: false,
    });
    expect(resolveCliPorts(['node', 'glide', '-p', '7778'], { PORT: '8888' }, defaults)).toEqual({
      port: 7778,
      targetPort: 5173,
      explicitTargetPort: false,
    });

    // Combines cleanly with positional [target-port] before or after the flag
    expect(resolveCliPorts(['node', 'glide', '--port', '7778', '3000'], {}, defaults)).toEqual({
      port: 7778,
      targetPort: 3000,
      explicitTargetPort: true,
    });
    expect(resolveCliPorts(['node', 'glide', '3000', '-p', '7778'], {}, defaults)).toEqual({
      port: 7778,
      targetPort: 3000,
      explicitTargetPort: true,
    });
    expect(resolveCliPorts(['node', 'glide', '--port=7778', '3000'], {}, defaults)).toEqual({
      port: 7778,
      targetPort: 3000,
      explicitTargetPort: true,
    });

    // Rejects self-proxying when explicit target port matches CLI editor port
    expect(() => resolveCliPorts(['node', 'glide', '--port', '3000', '3000'], {}, defaults)).toThrow(/cannot equal editor port/);

    // Rejects missing flag values
    expect(() => resolveCliPorts(['node', 'glide', '--port'], {}, defaults)).toThrow(/Missing port after --port/);
    expect(() => resolveCliPorts(['node', 'glide', '-p'], {}, defaults)).toThrow(/Missing port after -p/);
    expect(() => resolveCliPorts(['node', 'glide', '-p', '--no-skills'], {}, defaults)).toThrow(/Missing port after -p/);
    expect(() => resolveCliPorts(['node', 'glide', '-p', ''], {}, defaults)).toThrow(/Missing port after -p/);
    expect(() => resolveCliPorts(['node', 'glide', '--port', '   '], {}, defaults)).toThrow(/Missing port after --port/);
    expect(() => resolveCliPorts(['node', 'glide', '--port='], {}, defaults)).toThrow(/Missing port after --port/);

    // Rejects invalid or out-of-range port values
    expect(() => resolveCliPorts(['node', 'glide', '--port', '0'], {}, defaults)).toThrow(/between 1 and 65535/);
    expect(() => resolveCliPorts(['node', 'glide', '-p', '70000'], {}, defaults)).toThrow(/between 1 and 65535/);
    expect(() => resolveCliPorts(['node', 'glide', '--port=abc'], {}, defaults)).toThrow(/integer/);
    expect(() => resolveCliPorts(['node', 'glide', '-p', '-5'], {}, defaults)).toThrow(/integer/);
  });

  test('CLI --version stays bare, --help shows formatted header & --debug, and --json stays pure under FORCE_COLOR', async () => {
    const root = tempProject();
    const pkg = JSON.parse(fs.readFileSync(path.resolve('package.json'), 'utf8'));
    const prevForce = process.env.FORCE_COLOR;
    process.env.FORCE_COLOR = '1';
    const log = vi.spyOn(console, 'log').mockImplementation(() => {});
    try {
      await runCli(['--version']);
      expect(log).toHaveBeenCalledExactlyOnceWith(pkg.version);

      log.mockClear();
      await runCli(['--help']);
      const helpText = stripAnsi(String(log.mock.calls[0][0]));
      expect(helpText).toContain(`GLIDE v${pkg.version}`);
      expect(helpText).toContain('Usage: glide');
      expect(helpText).toContain('--dry-run');
      expect(helpText).toContain('--json');
      expect(helpText).toContain('--debug');

      log.mockClear();
      await startCli(['node', 'glide', 'install-skills', '--dry-run', '--json'], {}, root);
      expect(log).toHaveBeenCalledTimes(1);
      const rawJson = String(log.mock.calls[0][0]);
      expect(rawJson).not.toContain('\x1b');
      expect(JSON.parse(rawJson)).toMatchObject({ success: true, dryRun: true });
    } finally {
      if (prevForce === undefined) delete process.env.FORCE_COLOR;
      else process.env.FORCE_COLOR = prevForce;
      log.mockRestore();
    }
  });
});
