import { afterEach, describe, expect, test, vi } from 'vitest';
import * as fs from 'node:fs';
import os from 'node:os';
import * as path from 'node:path';
import { PassThrough } from 'node:stream';
import { DEFAULT_CONFIG, stripAnsi } from '../../packages/core/src/index.js';
import { GlideServer } from '@srivarsank/server';
import { isDirectExecution, getSkillsSourceDir, runCli } from '../../packages/cli/src/index.js';
import { formatMcpStatus, forwardMcp, inspectMcpStatus, installMcpConfig, isTlsCertificateError, parseMcpArgs, runMcpCli, serveMcpStdio } from '../../packages/cli/src/mcp.js';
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
    expect(parseMcpArgs(['mcp', '--project', 'sub', '--json', 'status'], base))
      .toEqual({ project: path.resolve(base, 'sub'), subcommand: 'status', agent: 'claude', json: true });
    expect(parseMcpArgs(['mcp', '--project'], base).error).toMatch(/Missing path/);
    expect(parseMcpArgs(['mcp', 'install', '--agent'], base).error).toMatch(/Missing agent/);
  });

  test('parseMcpArgs accepts --project=<dir> and --agent=<name>, trims values and keeps the last flag', () => {
    const base = tempProject();
    const sub = path.resolve(base, 'sub');
    const installCursor = { project: sub, subcommand: 'install', agent: 'cursor', json: false };
    expect(parseMcpArgs(['mcp', '--project=sub', 'install', '--agent=cursor'], base)).toEqual(installCursor);
    expect(parseMcpArgs(['mcp', 'install', '--agent=cursor', '--project=sub'], base)).toEqual(installCursor);
    expect(parseMcpArgs(['mcp', 'install', '--project', ' sub ', '--agent= cursor '], base)).toEqual(installCursor);
    expect(parseMcpArgs(['mcp', '--project=a=b', 'status', '--json'], base))
      .toEqual({ project: path.resolve(base, 'a=b'), subcommand: 'status', agent: 'claude', json: true });
    expect(parseMcpArgs(['mcp', 'install', '--agent=vscode', '--agent', 'cursor', '--project', 'other', '--project=sub'], base))
      .toEqual(installCursor);
  });

  test.each([
    ['--project', 'Missing path after --project.'],
    ['--agent', 'Missing agent name after --agent.'],
  ])('parseMcpArgs rejects missing, blank and flag-like %s values', (flag, error) => {
    const base = tempProject();
    const other = flag === '--project' ? '--agent' : '--project';
    for (const given of [[flag], [flag, ''], [flag, '   '], [flag, other], [flag, '-x'], [`${flag}=`], [`${flag}=   `], [`${flag}=${other}`]]) {
      expect(parseMcpArgs(['mcp', 'install', ...given], base), given.join(' '))
        .toEqual({ project: path.resolve(base), subcommand: undefined, agent: 'claude', json: false, error });
    }
    expect(parseMcpArgs(['mcp', 'status', '--json', `${flag}=`], base))
      .toEqual({ project: path.resolve(base), subcommand: undefined, agent: 'claude', json: true, error });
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

    // Invalid run file shape falls back cleanly to offline mode instead of throwing.
    fs.writeFileSync(runFile, '{}');
    const invalidRunReply = await forwardMcp(
      { jsonrpc: '2.0', id: 3, method: 'tools/list' },
      project,
      async () => { throw new Error('must not probe invalid run file'); }
    ) as { result?: { tools?: unknown[] } };
    expect(invalidRunReply.result?.tools?.length).toBeGreaterThan(0);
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

  test('inspectMcpStatus reports configured, missing, invalid-json, and unreadable configs without writing', async () => {
    const project = tempProject();
    fs.writeFileSync(path.join(project, '.mcp.json'), JSON.stringify({ mcpServers: { glide: { command: 'npx', args: [] } } }));
    fs.mkdirSync(path.join(project, '.cursor'), { recursive: true });
    fs.writeFileSync(path.join(project, '.cursor', 'mcp.json'), '{ not json');
    // A directory at .vscode/mcp.json triggers EISDIR across POSIX and Windows.
    fs.mkdirSync(path.join(project, '.vscode', 'mcp.json'), { recursive: true });

    const mustNotProbe: typeof fetch = async () => {
      throw new Error('must not probe without a run file');
    };
    const status = await inspectMcpStatus(project, mustNotProbe);
    expect(status.configs).toEqual([
      { agent: 'claude', file: '.mcp.json', status: 'configured' },
      { agent: 'cursor', file: '.cursor/mcp.json', status: 'invalid-json' },
      { agent: 'vscode', file: '.vscode/mcp.json', status: 'unreadable' },
    ]);
    expect(status.server).toEqual({ state: 'stopped', runFileExists: false });
    expect(formatMcpStatus(status, false)).toMatch(/server: stopped \(no run file\)/);

    // Non-object mcpServers, invalid glide entry, top-level non-object, configured cursor/vscode, and ENOTDIR.
    const project2 = tempProject();
    fs.writeFileSync(path.join(project2, '.mcp.json'), JSON.stringify({ mcpServers: ['bad'] }));
    fs.mkdirSync(path.join(project2, '.cursor'), { recursive: true });
    fs.writeFileSync(path.join(project2, '.cursor', 'mcp.json'), JSON.stringify({ mcpServers: { glide: { command: 'npx', args: [] } } }));
    fs.mkdirSync(path.join(project2, '.vscode'), { recursive: true });
    fs.writeFileSync(path.join(project2, '.vscode', 'mcp.json'), JSON.stringify({ servers: { glide: { type: 'stdio', command: 'npx', args: [] } } }));
    const status2 = await inspectMcpStatus(project2, mustNotProbe);
    expect(status2.configs).toEqual([
      { agent: 'claude', file: '.mcp.json', status: 'invalid-json' },
      { agent: 'cursor', file: '.cursor/mcp.json', status: 'configured' },
      { agent: 'vscode', file: '.vscode/mcp.json', status: 'configured' },
    ]);

    const project3 = tempProject();
    fs.writeFileSync(path.join(project3, '.mcp.json'), JSON.stringify({ mcpServers: { glide: 'bad' } }));
    fs.writeFileSync(path.join(project3, '.cursor'), 'blocking file');
    fs.writeFileSync(path.join(project3, 'node_modules'), 'blocking file');
    const status3 = await inspectMcpStatus(project3, mustNotProbe);
    expect(status3.configs).toEqual([
      { agent: 'claude', file: '.mcp.json', status: 'invalid-json' },
      { agent: 'cursor', file: '.cursor/mcp.json', status: 'missing' },
      { agent: 'vscode', file: '.vscode/mcp.json', status: 'missing' },
    ]);
    expect(status3.server).toEqual({ state: 'stopped', runFileExists: false });
    expect(fs.existsSync(path.join(project3, '.vscode'))).toBe(false);

    // Top-level non-object JSON arrays report invalid-json.
    const project4 = tempProject();
    fs.writeFileSync(path.join(project4, '.mcp.json'), '[]');
    const status4 = await inspectMcpStatus(project4, mustNotProbe);
    expect(status4.configs[0]).toEqual({ agent: 'claude', file: '.mcp.json', status: 'invalid-json' });
  });

  test('inspectMcpStatus parses JSONC in .vscode/mcp.json while rejecting malformed JSONC and keeping strict JSON elsewhere', async () => {
    const project = tempProject();
    const commentedConfig = [
      '\uFEFF// VS Code workspace MCP servers',
      '{',
      '  /* Block comment above servers */',
      '  "servers": {',
      '    "glide": {',
      '      "type": "stdio",',
      '      "command": "npx",',
      '      "args": ["-y", "@srivarsank/glide", "mcp",], // trailing array comma',
      '      "note": "http://example.com // keep /* keep */ \\"quote\\" \\\\ ,}",',
      '    },',
      '  },',
      '} // trailing line comment',
    ].join('\n');
    fs.writeFileSync(path.join(project, '.mcp.json'), commentedConfig);
    fs.mkdirSync(path.join(project, '.cursor'), { recursive: true });
    fs.writeFileSync(path.join(project, '.cursor', 'mcp.json'), commentedConfig);
    fs.mkdirSync(path.join(project, '.vscode'), { recursive: true });
    const vscodeFile = path.join(project, '.vscode', 'mcp.json');
    fs.writeFileSync(vscodeFile, commentedConfig);

    const mustNotProbe: typeof fetch = async () => {
      throw new Error('must not probe without a run file');
    };
    const status = await inspectMcpStatus(project, mustNotProbe);
    expect(status.configs).toEqual([
      { agent: 'claude', file: '.mcp.json', status: 'invalid-json' },
      { agent: 'cursor', file: '.cursor/mcp.json', status: 'invalid-json' },
      { agent: 'vscode', file: '.vscode/mcp.json', status: 'configured' },
    ]);

    // installMcpConfig still refuses to overwrite an existing glide entry in commented .vscode/mcp.json files.
    const errSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      expect(installMcpConfig(project, 'vscode')).toBe(false);
      expect(fs.readFileSync(vscodeFile, 'utf8')).toBe(commentedConfig);
    } finally {
      errSpy.mockRestore();
    }

    // installMcpConfig inserts a missing glide entry into commented JSONC .vscode/mcp.json while preserving comments.
    const missingGlideJsonc = [
      '// project MCP servers',
      '{',
      '  "servers": {',
      '    "other": { "command": "node", "args": ["tool.js"], }, // keep comment',
      '  },',
      '} // trailing line comment',
    ].join('\n');
    fs.writeFileSync(vscodeFile, missingGlideJsonc);
    const logSpy = vi.spyOn(console, 'log').mockImplementation(() => {});
    try {
      expect(installMcpConfig(project, 'vscode')).toBe(true);
      const updatedJsonc = fs.readFileSync(vscodeFile, 'utf8');
      expect(updatedJsonc).toContain('// project MCP servers');
      expect(updatedJsonc).toContain('// keep comment');
      expect(updatedJsonc).toContain('"glide"');
      const statusAfter = await inspectMcpStatus(project, mustNotProbe);
      expect(statusAfter.configs.find(entry => entry.agent === 'vscode')?.status).toBe('configured');
    } finally {
      logSpy.mockRestore();
    }

    const malformedJsonc = [
      '{"servers": {"glide": {}}} /* unclosed comment',
      '{"servers": {"glide": {}}} /*/',
      '{"servers": 1/*split*/2}',
      '{,}',
      '{"servers": [,]}',
      '{"servers": {"glide": {},,}}',
      '{"servers": {"glide": {"args": ["a", /* comment */ ,]}}}',
    ];
    for (const bad of malformedJsonc) {
      fs.writeFileSync(vscodeFile, bad);
      const invalid = await inspectMcpStatus(project, mustNotProbe);
      expect(invalid.configs.find(entry => entry.agent === 'vscode')?.status).toBe('invalid-json');
    }
  });

  test('inspectMcpStatus validates ping JSON-RPC replies, blocks SSRF/credential URLs, handles TLS hints, and never leaks tokens', async () => {
    const project = tempProject();
    const runFile = path.join(project, 'node_modules', '.cache', 'glide', 'mcp.json');
    fs.mkdirSync(path.dirname(runFile), { recursive: true });
    fs.writeFileSync(runFile, JSON.stringify({ url: 'http://127.0.0.1:7777/__glide/mcp', token: 'secret-token' }));

    const okPing: typeof fetch = async (_input, init) => {
      expect(init?.redirect).toBe('manual');
      expect(JSON.parse(String(init?.body))).toEqual({ jsonrpc: '2.0', id: 1, method: 'ping' });
      expect(new Headers(init?.headers).get('authorization')).toBe('Bearer secret-token');
      return new Response(JSON.stringify({ jsonrpc: '2.0', id: 1, result: {} }), { status: 200 });
    };
    const running = await inspectMcpStatus(project, okPing);
    expect(running.server).toEqual({ state: 'running', runFileExists: true, url: 'http://127.0.0.1:7777/__glide/mcp' });

    const refused: typeof fetch = async () => { throw new Error('ECONNREFUSED'); };
    const staleRefused = await inspectMcpStatus(project, refused);
    expect(staleRefused.server).toEqual({ state: 'stale', runFileExists: true, url: 'http://127.0.0.1:7777/__glide/mcp' });

    // Non-2xx, 3xx redirect, spoofed 200 HTML, wrong id, non-object result, array, and error envelopes must report stale.
    const badResponses: Response[] = [
      new Response('Unauthorized', { status: 401 }),
      new Response(null, { status: 302, headers: { location: 'http://127.0.0.1:8888/__glide/mcp' } }),
      new Response('<!doctype html><html></html>', { status: 200, headers: { 'content-type': 'text/html' } }),
      new Response(JSON.stringify({ jsonrpc: '2.0', id: 2, result: {} }), { status: 200 }),
      new Response(JSON.stringify({ jsonrpc: '2.0', id: 1, result: null }), { status: 200 }),
      new Response(JSON.stringify([{ jsonrpc: '2.0', id: 1, result: {} }]), { status: 200 }),
      new Response(JSON.stringify({ jsonrpc: '2.0', id: 1, result: {}, error: { code: -32600, message: 'bad' } }), { status: 200 }),
    ];
    for (const res of badResponses) {
      const replyFetch: typeof fetch = async () => res;
      const stale = await inspectMcpStatus(project, replyFetch);
      expect(stale.server.state).toBe('stale');
    }

    // Uppercase HTTPS scheme still triggers NODE_EXTRA_CA_CERTS TLS hint without leaking the bearer token.
    fs.writeFileSync(runFile, JSON.stringify({ url: 'HTTPS://127.0.0.1:7777/__glide/mcp', token: 'secret-token' }));
    const tlsErr = Object.assign(new TypeError('fetch failed'), {
      cause: Object.assign(new Error('self signed cert'), { code: 'DEPTH_ZERO_SELF_SIGNED_CERT' }),
    });
    const tlsFetch: typeof fetch = async () => { throw tlsErr; };
    const staleTls = await inspectMcpStatus(project, tlsFetch);
    expect(staleTls.server.state).toBe('stale');
    expect(staleTls.server.url).toBe('https://127.0.0.1:7777/__glide/mcp');
    expect(staleTls.server.error).toMatch(/NODE_EXTRA_CA_CERTS/);

    for (const status of [running, staleRefused, staleTls]) {
      expect(formatMcpStatus(status, false)).not.toContain('secret-token');
      expect(formatMcpStatus(status, true)).not.toContain('secret-token');
    }
    expect(JSON.parse(formatMcpStatus(running, true))).toEqual(running);
    expect(formatMcpStatus(running, false)).toMatch(/server: running at http:\/\/127\.0\.0\.1:7777/);
    expect(formatMcpStatus(staleRefused, false)).toMatch(/server: stale run file \(http:\/\/127\.0\.0\.1:7777\/__glide\/mcp did not answer\)/);
    expect(formatMcpStatus(staleTls, false)).toMatch(/NODE_EXTRA_CA_CERTS/);

    // Human-mode formatting strips ANSI/control characters from project, URL, and error strings.
    const dirtySummary = formatMcpStatus({
      project: '/tmp/\x1b[31mproj\x1b[0m',
      configs: [],
      server: { state: 'stale', runFileExists: true, url: 'http://127.0.0.1:7777/__glide/mcp\x1b[2J', error: 'bad\x1b[31merr\x1b[0m' },
    }, false);
    expect(dirtySummary).not.toContain('\x1b');
    expect(dirtySummary).toContain('/tmp/proj');
    expect(dirtySummary).toContain('baderr');

    // Malformed, empty-field, non-loopback, credentialed, query/hash, non-MCP path, and unreadable run files stay stale without probing.
    const mustNotProbe: typeof fetch = async () => {
      throw new Error('must not probe invalid or unreadable run file');
    };
    const invalidRunBodies = [
      '{ bad json',
      JSON.stringify({ url: '', token: 'x' }),
      JSON.stringify({ url: 'http://127.0.0.1:7777/__glide/mcp', token: '   ' }),
      JSON.stringify({ url: 'file:///etc/passwd', token: 'x' }),
      JSON.stringify({ url: 'https://attacker.example/__glide/mcp', token: 'secret-token' }),
      JSON.stringify({ url: 'http://user:leakpass@127.0.0.1:7777/__glide/mcp', token: 'secret-token' }),
      JSON.stringify({ url: 'http://127.0.0.1:7777/__glide/mcp?secret=1', token: 'secret-token' }),
      JSON.stringify({ url: 'http://127.0.0.1:7777/other', token: 'secret-token' }),
    ];
    for (const badBody of invalidRunBodies) {
      fs.writeFileSync(runFile, badBody);
      const invalid = await inspectMcpStatus(project, mustNotProbe);
      expect(invalid.server).toEqual({ state: 'stale', runFileExists: true, error: 'Run file is invalid.' });
      expect(formatMcpStatus(invalid, false)).not.toContain('leakpass');
      expect(formatMcpStatus(invalid, true)).not.toContain('leakpass');
    }
    fs.rmSync(runFile);
    fs.mkdirSync(runFile);
    const unreadable = await inspectMcpStatus(project, mustNotProbe);
    expect(unreadable.server).toEqual({ state: 'stale', runFileExists: true, error: 'Run file could not be read.' });
    expect(formatMcpStatus(unreadable, false)).toContain('Run file could not be read.');
  });

  test('inspectMcpStatus and forwardMcp accept concrete local interface bind addresses while blocking unassigned LAN, wildcard, and external hosts', async () => {
    const project = tempProject();
    const runFile = path.join(project, 'node_modules', '.cache', 'glide', 'mcp.json');
    fs.mkdirSync(path.dirname(runFile), { recursive: true });

    const ifaceSpy = vi.spyOn(os, 'networkInterfaces').mockReturnValue({
      lo: [{ address: '127.0.0.1', netmask: '255.0.0.0', family: 'IPv4', mac: '00:00:00:00:00:00', internal: true, cidr: '127.0.0.1/8' }],
      eth0: [
        { address: '192.168.1.20', netmask: '255.255.255.0', family: 'IPv4', mac: '00:11:22:33:44:55', internal: false, cidr: '192.168.1.20/24' },
        { address: 'fd00::20', netmask: 'ffff:ffff:ffff:ffff::', family: 'IPv6', mac: '00:11:22:33:44:55', internal: false, scopeid: 0, cidr: 'fd00::20/64' },
        { address: '0.0.0.0', netmask: '0.0.0.0', family: 'IPv4', mac: '00:00:00:00:00:00', internal: false, cidr: '0.0.0.0/0' },
      ],
    });
    try {
      const okPing: typeof fetch = async (_input, init) => {
        const body = JSON.parse(String(init?.body)) as { id: number };
        return new Response(JSON.stringify({ jsonrpc: '2.0', id: body.id, result: {} }), { status: 200 });
      };
      for (const localUrl of [
        'http://192.168.1.20:7777/__glide/mcp',
        'http://[::ffff:192.168.1.20]:7777/__glide/mcp',
        'http://[fd00::20]:7777/__glide/mcp',
      ]) {
        fs.writeFileSync(runFile, JSON.stringify({ url: localUrl, token: 'lan-secret' }));
        const status = await inspectMcpStatus(project, okPing);
        expect(status.server.state).toBe('running');
        expect(status.server.runFileExists).toBe(true);
        const forwarded = await forwardMcp({ jsonrpc: '2.0', id: 9, method: 'ping' }, project, okPing);
        expect(forwarded).toEqual({ jsonrpc: '2.0', id: 9, result: {} });
      }

      const mustNotProbe: typeof fetch = async () => {
        throw new Error('must not probe unassigned, wildcard, or external host');
      };
      for (const remoteUrl of [
        'http://192.168.1.99:7777/__glide/mcp',
        'http://93.184.216.34:7777/__glide/mcp',
        'http://0.0.0.0:7777/__glide/mcp',
        'http://[::]:7777/__glide/mcp',
        'http://[::ffff:0.0.0.0]:7777/__glide/mcp',
      ]) {
        fs.writeFileSync(runFile, JSON.stringify({ url: remoteUrl, token: 'lan-secret' }));
        const status = await inspectMcpStatus(project, mustNotProbe);
        expect(status.server).toEqual({ state: 'stale', runFileExists: true, error: 'Run file is invalid.' });
        const offline = await forwardMcp({ jsonrpc: '2.0', id: 10, method: 'tools/list' }, project, mustNotProbe) as { result?: { tools?: unknown[] } };
        expect(offline.result?.tools?.length).toBeGreaterThan(0);
      }

      // External domain names fast-reject without enumerating host network interfaces.
      ifaceSpy.mockClear();
      fs.writeFileSync(runFile, JSON.stringify({ url: 'https://attacker.example/__glide/mcp', token: 'lan-secret' }));
      const domainStatus = await inspectMcpStatus(project, mustNotProbe);
      expect(domainStatus.server).toEqual({ state: 'stale', runFileExists: true, error: 'Run file is invalid.' });
      expect(ifaceSpy).not.toHaveBeenCalled();
    } finally {
      ifaceSpy.mockRestore();
    }
  });

  test('inspectMcpStatus probes a live GlideServer over loopback HTTP and reports stale after stop', async () => {
    const project = tempProject();
    const server = new GlideServer(0, 5173, DEFAULT_CONFIG, project);
    await server.start();
    const runFile = path.join(project, 'node_modules', '.cache', 'glide', 'mcp.json');
    let savedRunFile = '';
    try {
      savedRunFile = fs.readFileSync(runFile, 'utf8');
      const live = await inspectMcpStatus(project);
      expect(live.server.state).toBe('running');
      expect(live.server.runFileExists).toBe(true);
      expect(live.server.url).toMatch(/^http:\/\/127\.0\.0\.1:\d+\/__glide\/mcp$/);
    } finally {
      await server.stop();
    }
    fs.mkdirSync(path.dirname(runFile), { recursive: true });
    fs.writeFileSync(runFile, savedRunFile);
    const afterStop = await inspectMcpStatus(project);
    expect(afterStop.server.state).toBe('stale');
    expect(afterStop.server.runFileExists).toBe(true);
  });

  test('runMcpCli and runCli dispatch status cleanly in text/JSON modes and handle missing --project', async () => {
    const project = tempProject();
    const runFile = path.join(project, 'node_modules', '.cache', 'glide', 'mcp.json');
    fs.mkdirSync(path.dirname(runFile), { recursive: true });
    fs.writeFileSync(runFile, JSON.stringify({ url: 'http://127.0.0.1:7777/__glide/mcp', token: 'secret-token' }));

    const okPing: typeof fetch = async () => new Response(JSON.stringify({ jsonrpc: '2.0', id: 1, result: {} }), { status: 200 });
    const prevForce = process.env.FORCE_COLOR;
    process.env.FORCE_COLOR = '1';
    const log = vi.spyOn(console, 'log').mockImplementation(() => {});
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    const exit = vi.spyOn(process, 'exit').mockImplementation(() => undefined as never);
    try {
      await runMcpCli(['mcp', 'status', '--project', project], project, okPing);
      expect(exit).not.toHaveBeenCalled();
      expect(log).toHaveBeenCalledTimes(1);
      expect(String(log.mock.calls[0][0])).toContain('server: running at http://127.0.0.1:7777/__glide/mcp');
      expect(String(log.mock.calls[0][0])).not.toContain('secret-token');

      log.mockClear();
      await runMcpCli(['mcp', 'status', '--json', '--project', project], project, okPing);
      expect(exit).not.toHaveBeenCalled();
      expect(log).toHaveBeenCalledTimes(1);
      const rawJson = String(log.mock.calls[0][0]);
      expect(rawJson).not.toContain('\x1b');
      expect(rawJson).not.toContain('secret-token');
      expect(JSON.parse(rawJson)).toMatchObject({
        project,
        server: { state: 'running', runFileExists: true, url: 'http://127.0.0.1:7777/__glide/mcp' },
      });
      expect(fs.existsSync(path.join(project, '.mcp.json'))).toBe(false);

      // Missing --project path prints an error diagnostic and exits 1.
      error.mockClear();
      await runMcpCli(['mcp', 'status', '--project'], project, okPing);
      expect(error).toHaveBeenCalledTimes(1);
      expect(exit).toHaveBeenCalledWith(1);

      // Top-level runCli dispatches `mcp status` without writing files.
      log.mockClear();
      exit.mockClear();
      const emptyProject = tempProject();
      await runCli(['mcp', 'status', '--project', emptyProject, '--json']);
      expect(exit).not.toHaveBeenCalled();
      expect(JSON.parse(String(log.mock.calls[0][0]))).toMatchObject({
        project: emptyProject,
        server: { state: 'stopped', runFileExists: false },
      });
    } finally {
      if (prevForce === undefined) delete process.env.FORCE_COLOR;
      else process.env.FORCE_COLOR = prevForce;
      log.mockRestore();
      error.mockRestore();
      exit.mockRestore();
    }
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
    expect(() => resolveCliPorts(['node', 'glide', '-5'], {}, defaults)).toThrow(/integer/);

    // Allows --debug, --no-skills, and --skip-skills with ports in any order
    expect(resolveCliPorts(['node', 'glide', '--debug', '-p', '7778', '--no-skills', '3000'], {}, defaults)).toEqual({
      port: 7778,
      targetPort: 3000,
      explicitTargetPort: true,
    });
    expect(resolveCliPorts(['node', 'glide', '3000', '--skip-skills', '--port=7778', '--debug'], {}, defaults)).toEqual({
      port: 7778,
      targetPort: 3000,
      explicitTargetPort: true,
    });

    // Rejects unknown arguments and extra positional ports
    expect(() => resolveCliPorts(['node', 'glide', '--prot', '5000'], {}, defaults)).toThrow(/--prot.*--help/);
    expect(() => resolveCliPorts(['node', 'glide', 'stup'], {}, defaults)).toThrow(/stup.*--help/);
    expect(() => resolveCliPorts(['node', 'glide', '--foo'], {}, defaults)).toThrow(/--foo.*--help/);
    expect(() => resolveCliPorts(['node', 'glide', '3000', '4000'], {}, defaults)).toThrow(/4000.*--help/);
  });

  test('startCli exits with code 1 and prints help hint for unknown arguments', async () => {
    const root = tempProject();
    const exit = vi.spyOn(process, 'exit').mockImplementation((() => undefined) as never);
    const err = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      for (const [args, bad] of [
        [['--prot', '5000'], '--prot'],
        [['stup'], 'stup'],
        [['--foo'], '--foo'],
        [['3000', '4000'], '4000'],
      ] as Array<[string[], string]>) {
        exit.mockClear();
        err.mockClear();
        await startCli(['node', 'glide', ...args], {}, root);
        expect(exit).toHaveBeenCalledWith(1);
        const msg = stripAnsi(String(err.mock.calls[0]?.[0] ?? ''));
        expect(msg).toContain(bad);
        expect(msg).toContain('--help');
      }
    } finally {
      exit.mockRestore();
      err.mockRestore();
    }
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
      expect(helpText).toContain('glide mcp status [--json]');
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
