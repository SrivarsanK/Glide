import { EventEmitter } from 'node:events';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { afterEach, describe, expect, test, vi } from 'vitest';
import {
  DEFAULT_CONFIG,
  formatCliHeader,
  formatCliStatus,
  formatDisplayHost,
  formatErrorMessage,
  formatGlideLog,
  formatStandaloneBanner,
  formatTerminalUrl,
  formatViteGlideLine,
  isColorEnabled,
  isGlideDebug,
  openUrlInBrowser,
  sanitizeTerminalText,
  stripAnsi,
} from '../../packages/core/src/index.js';
import { maintainRegistryFile } from '../../packages/server/src/index.js';
import { formatRelativeProjectPath, summarizeMutationForLog } from '../../packages/server/src/mutation-log.js';
import { GlideServer } from '../../packages/server/src/ws-server.js';

const cleanups: Array<() => void> = [];
afterEach(() => {
  for (const fn of cleanups.splice(0).reverse()) fn();
});

describe('terminal UI formatting, safety, and debug gating', () => {
  test('isColorEnabled respects NO_COLOR, FORCE_COLOR, TERM=dumb, and TTY status', () => {
    expect(isColorEnabled({ stream: { isTTY: true }, env: { NO_COLOR: '1' } })).toBe(false);
    expect(isColorEnabled({ stream: { isTTY: true }, env: { NO_COLOR: '1', FORCE_COLOR: '1' } })).toBe(false);
    expect(isColorEnabled({ stream: { isTTY: true }, env: { NO_COLOR: '' } })).toBe(true);
    expect(isColorEnabled({ stream: { isTTY: false }, env: { FORCE_COLOR: '1' } })).toBe(true);
    expect(isColorEnabled({ stream: { isTTY: true }, env: { FORCE_COLOR: '0' } })).toBe(false);
    expect(isColorEnabled({ stream: { isTTY: true }, env: { FORCE_COLOR: 'false' } })).toBe(false);
    expect(isColorEnabled({ stream: { isTTY: true }, env: { TERM: 'dumb' } })).toBe(false);
    expect(isColorEnabled({ stream: { isTTY: false }, env: {} })).toBe(false);
    expect(isColorEnabled({ stream: { isTTY: true }, env: {} })).toBe(true);
  });

  test('isGlideDebug matches truthy debug env values only', () => {
    for (const val of ['1', 'true', 'TRUE', ' yes ', '*']) {
      expect(isGlideDebug({ GLIDE_DEBUG: val })).toBe(true);
    }
    for (const val of [undefined, '', '0', 'false', 'no', 'debug']) {
      expect(isGlideDebug({ GLIDE_DEBUG: val })).toBe(false);
    }
  });

  test('stripAnsi and sanitizeTerminalText neutralize CSI, OSC 8 hyperlinks, and control chars', () => {
    expect(stripAnsi('\x1b[36mhttp://localhost:5174/\x1b[39m')).toBe('http://localhost:5174/');
    expect(stripAnsi('\x1b]8;;https://evil.example\x07Click\x1b]8;;\x07')).toBe('Click');
    expect(stripAnsi('\x1b]8;;https://evil.example\x1b\\Click\x1b]8;;\x1b\\')).toBe('Click');

    const hostile = 'src/Hero.tsx\r\n\t\x1b[31mFAKE\x1b[0m \x1b]8;;https://evil.example\x07link\x00\x07\x7f\x9b2J';
    const sanitized = sanitizeTerminalText(hostile);
    expect(sanitized).not.toMatch(/[\x00-\x1f\x7f-\x9f]/);
    expect(sanitized).toBe('src/Hero.tsx FAKE link 2J');
  });

  test('formatTerminalUrl bolds port across IPv4, IPv6, TLS, and portless URLs', () => {
    expect(formatTerminalUrl('http://localhost:5174/__glide/', false)).toBe('http://localhost:5174/__glide/');

    const localColored = formatTerminalUrl('http://localhost:5174/__glide/', true);
    expect(stripAnsi(localColored)).toBe('http://localhost:5174/__glide/');
    expect(localColored).toContain(':\x1b[1m5174\x1b[22m/');

    const noSlash = formatTerminalUrl('http://localhost:7777', true);
    expect(stripAnsi(noSlash)).toBe('http://localhost:7777');
    expect(noSlash).toContain(':\x1b[1m7777\x1b[22m');

    const tls = formatTerminalUrl('https://localhost:5174/__glide/', true);
    expect(stripAnsi(tls)).toBe('https://localhost:5174/__glide/');
    expect(tls).toContain(':\x1b[1m5174\x1b[22m/');

    const ipv6 = formatTerminalUrl('http://[::1]:5174/__glide/', true);
    expect(stripAnsi(ipv6)).toBe('http://[::1]:5174/__glide/');
    expect(ipv6).toContain('[::1]:\x1b[1m5174\x1b[22m/');
    expect(ipv6).not.toContain(':\x1b[1m1\x1b[22m');

    const ipv4 = formatTerminalUrl('http://127.0.0.1:5174/__glide/', true);
    expect(stripAnsi(ipv4)).toBe('http://127.0.0.1:5174/__glide/');
    expect(ipv4).toContain('127.0.0.1:\x1b[1m5174\x1b[22m/');

    const portless = formatTerminalUrl('https://glidesrc.com/docs:1', true);
    expect(stripAnsi(portless)).toBe('https://glidesrc.com/docs:1');
    expect(portless).not.toContain('\x1b[1m');
  });

  test('formatViteGlideLine matches Vite Local/Network 14-char URL column alignment', () => {
    const viteLocal = '  ➜  Local:   http://localhost:5174/';
    const viteNetwork = '  ➜  Network: http://192.168.1.5:5174/';
    const glideLine = stripAnsi(formatViteGlideLine({
      url: 'http://localhost:5174/__glide/',
      stack: { version: '3.1.1', framework: 'react', tailwindVersion: 4, mcpReady: true },
      color: true,
      maxWidth: 120,
    }));

    expect(viteLocal.indexOf('http://')).toBe(14);
    expect(viteNetwork.indexOf('http://')).toBe(14);
    expect(glideLine.indexOf('http://')).toBe(14);
    expect(glideLine).toBe('  ➜  Glide:   http://localhost:5174/__glide/  (v3.1.1 · React · Tailwind v4 · MCP)');
  });

  test('formatViteGlideLine compacts pills progressively on narrow terminals without ever cutting URL', () => {
    const url = 'http://localhost:5174/__glide/';
    const stack = { version: '3.1.1', framework: 'react' as const, tailwindVersion: 4 as const, mcpReady: true };

    const w120 = stripAnsi(formatViteGlideLine({ url, stack, color: false, maxWidth: 120 }));
    expect(w120).toBe('  ➜  Glide:   http://localhost:5174/__glide/  (v3.1.1 · React · Tailwind v4 · MCP)');
    expect(w120.length).toBeLessThanOrEqual(120);

    const w80 = stripAnsi(formatViteGlideLine({ url, stack, color: false, maxWidth: 80 }));
    expect(w80).toBe('  ➜  Glide:   http://localhost:5174/__glide/  (v3.1.1 · React · TW v4 · MCP)');
    expect(w80.length).toBeLessThanOrEqual(80);

    const w72 = stripAnsi(formatViteGlideLine({ url, stack, color: false, maxWidth: 72 }));
    expect(w72).toBe('  ➜  Glide:   http://localhost:5174/__glide/  (v3.1.1 · React · TW v4)');
    expect(w72.length).toBeLessThanOrEqual(72);

    const w60 = stripAnsi(formatViteGlideLine({ url, stack, color: false, maxWidth: 60 }));
    expect(w60).toBe('  ➜  Glide:   http://localhost:5174/__glide/  (React)');
    expect(w60.length).toBeLessThanOrEqual(60);

    const w45 = stripAnsi(formatViteGlideLine({ url, stack, color: false, maxWidth: 45 }));
    expect(w45).toBe('  ➜  Glide:   http://localhost:5174/__glide/');
    expect(w45.length).toBeLessThanOrEqual(45);

    const w20 = stripAnsi(formatViteGlideLine({ url, stack, color: false, maxWidth: 20 }));
    expect(w20).toBe('  ➜  Glide:   http://localhost:5174/__glide/');
  });

  test('stack pills cover all framework/tailwind/component combinations and standalone alignment', () => {
    const cases = [
      { stack: { framework: 'react' as const, metaFramework: 'next' as const, tailwindVersion: 4 as const }, expected: 'Next.js · Tailwind v4' },
      { stack: { framework: 'vue' as const, metaFramework: 'nuxt' as const, tailwindVersion: 3 as const }, expected: 'Nuxt · Tailwind v3' },
      { stack: { framework: 'svelte' as const, metaFramework: 'sveltekit' as const, tailwindVersion: null }, expected: 'SvelteKit · Inline CSS' },
      { stack: { framework: 'astro' as const, metaFramework: 'astro' as const, componentCount: 1 }, expected: 'Astro · 1 component' },
      { stack: { framework: 'unknown' as const, tailwindVersion: null, mcpReady: true, componentCount: 24 }, expected: 'HTML · Inline CSS · MCP · 24 components' },
    ];
    for (const item of cases) {
      const banner = stripAnsi(formatStandaloneBanner({
        version: '3.1.1',
        readyMs: 180,
        editorUrl: 'http://localhost:7777/',
        targetUrl: 'http://localhost:5174/',
        stack: item.stack,
        color: false,
      }));
      expect(banner).toContain(`  ➜  Stack:   ${item.expected}`);
    }

    const emptyBanner = stripAnsi(formatStandaloneBanner({
      version: '3.1.1',
      readyMs: -50,
      editorUrl: 'http://localhost:7777/',
      targetUrl: 'http://localhost:5174/',
      targetNote: 'auto-detected',
      stack: {},
      showShortcutsHint: true,
      skillsTip: true,
      color: true,
    }));
    const lines = emptyBanner.split('\n');
    const editorLine = lines.find(l => l.includes('Editor:'))!;
    const targetLine = lines.find(l => l.includes('Target:'))!;
    expect(editorLine.indexOf('http://')).toBe(14);
    expect(targetLine.indexOf('http://')).toBe(14);
    expect(targetLine).toContain('(auto-detected)');
    expect(emptyBanner).toContain('ready in 0 ms');
    expect(emptyBanner).not.toContain('Stack:');
    expect(emptyBanner).toContain('install-skills');
    expect(emptyBanner).toContain('press o + enter to open editor');

    const zeroVersion = stripAnsi(formatViteGlideLine({
      url: 'http://localhost:5174/__glide/',
      stack: { version: '0.0.0', framework: 'vue' },
      color: false,
    }));
    expect(zeroVersion).toBe('  ➜  Glide:   http://localhost:5174/__glide/  (Vue)');
  });

  test('formatGlideLog formats tags, deterministic timestamp, detail, duration, and sanitizes input', () => {
    const fixedDate = new Date(2026, 0, 1, 6, 52, 4);
    const editLine = stripAnsi(formatGlideLog('edit', 'src/Hero.tsx:42', {
      detail: 'p-6 text-lg',
      durationMs: 14,
      timestamp: fixedDate,
      color: true,
    }));
    expect(editLine).toBe('6:52:04 am [glide] edit   src/Hero.tsx:42  p-6 text-lg  (14ms)');

    for (const tag of ['edit', 'undo', 'redo', 'mcp', 'git', 'target', 'info', 'warn', 'error', 'debug'] as const) {
      const out = stripAnsi(formatGlideLog(tag, 'msg', { includeTimestamp: false, color: true }));
      expect(out).toBe(`[glide] ${tag.padEnd(6)} msg`);
    }

    const hostileLog = formatGlideLog('warn', 'bad\n\x1b[31mfile.tsx', {
      detail: 'payload\x1b]8;;https://evil.test\x07x\x1b]8;;\x07',
      durationMs: -3,
      includeTimestamp: false,
      color: false,
    });
    expect(hostileLog).toBe('[glide] warn   bad file.tsx  payloadx  (0ms)');
  });

  test('formatCliHeader and formatCliStatus align symbols cleanly', () => {
    expect(stripAnsi(formatCliHeader('3.1.1', 'Code-native visual editor', { color: true }))).toBe(
      '  GLIDE v3.1.1 — Code-native visual editor',
    );
    expect(stripAnsi(formatCliStatus('ok', 'Added Glide to .mcp.json.', { color: true }))).toBe(
      '  ✓  Added Glide to .mcp.json.',
    );
    expect(stripAnsi(formatCliStatus('error', 'Bad\ninput', { color: false }))).toBe('  ✗  Bad input');
    expect(stripAnsi(formatCliStatus('warn', 'Careful', { color: false }))).toBe('  !  Careful');
    expect(stripAnsi(formatCliStatus('info', 'Heads up', { color: false }))).toBe('  ➜  Heads up');
  });

  test('openUrlInBrowser validates protocol, spawns detached without shell, and handles spawn errors', () => {
    const fakeChild = new EventEmitter() as EventEmitter & { unref: ReturnType<typeof vi.fn> };
    fakeChild.unref = vi.fn();
    const spawnImpl = vi.fn(() => fakeChild as any);

    expect(openUrlInBrowser('http://localhost:5174/__glide/', spawnImpl as any)).toBe(true);
    expect(spawnImpl).toHaveBeenCalledTimes(1);
    const [, , spawnOpts] = spawnImpl.mock.calls[0];
    expect(spawnOpts).toMatchObject({ detached: true, stdio: 'ignore' });
    expect((spawnOpts as any).shell).toBeUndefined();
    expect(fakeChild.unref).toHaveBeenCalledTimes(1);
    expect(() => fakeChild.emit('error', new Error('ENOENT'))).not.toThrow();

    expect(openUrlInBrowser('https://localhost:5174/__glide/', spawnImpl as any)).toBe(true);

    spawnImpl.mockClear();
    for (const bad of ['javascript:alert(1)', 'file:///etc/passwd', 'data:text/html,hi', '', 'not-a-url']) {
      expect(openUrlInBrowser(bad, spawnImpl as any)).toBe(false);
    }
    expect(spawnImpl).not.toHaveBeenCalled();

    const throwingSpawn = vi.fn(() => { throw new Error('spawn failed'); });
    expect(openUrlInBrowser('http://localhost:5174/__glide/', throwingSpawn as any)).toBe(false);
  });

  test('maintainRegistryFile stays quiet without GLIDE_DEBUG and logs when GLIDE_DEBUG=1', async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'glide-reg-log-'));
    cleanups.push(() => fs.rmSync(root, { recursive: true, force: true }));
    fs.writeFileSync(path.join(root, 'App.tsx'), 'export const App = () => <main>Hi</main>;\n');

    const prev = process.env.GLIDE_DEBUG;
    cleanups.push(() => {
      if (prev === undefined) delete process.env.GLIDE_DEBUG;
      else process.env.GLIDE_DEBUG = prev;
    });

    const logSpy = vi.spyOn(console, 'log').mockImplementation(() => {});
    cleanups.push(() => logSpy.mockRestore());

    delete process.env.GLIDE_DEBUG;
    let count = -1;
    const stop1 = maintainRegistryFile(root, undefined, r => { count = r.buckets.length; });
    await stop1();
    expect(count).toBeGreaterThanOrEqual(1);
    expect(logSpy).not.toHaveBeenCalled();

    process.env.GLIDE_DEBUG = '1';
    const stop2 = maintainRegistryFile(root);
    await stop2();
    expect(logSpy).toHaveBeenCalled();
    expect(stripAnsi(String(logSpy.mock.calls[0][0]))).toContain('[glide] debug');
  });

  test('GlideServer gates drift debug noise behind GLIDE_DEBUG=1', () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'glide-srv-debug-'));
    cleanups.push(() => fs.rmSync(root, { recursive: true, force: true }));
    const appFile = path.join(root, 'App.tsx');
    fs.writeFileSync(appFile, 'export const App = () => <main>Hi</main>;\n');

    const prev = process.env.GLIDE_DEBUG;
    cleanups.push(() => {
      if (prev === undefined) delete process.env.GLIDE_DEBUG;
      else process.env.GLIDE_DEBUG = prev;
    });

    const logSpy = vi.spyOn(console, 'log').mockImplementation(() => {});
    cleanups.push(() => logSpy.mockRestore());

    const server = new GlideServer(0, 5173, DEFAULT_CONFIG, root);

    delete process.env.GLIDE_DEBUG;
    (server as any).announceDrift(appFile);
    expect(logSpy).not.toHaveBeenCalled();

    process.env.GLIDE_DEBUG = '1';
    (server as any).announceDrift(appFile);
    expect(logSpy).toHaveBeenCalledTimes(1);
    expect(stripAnsi(String(logSpy.mock.calls[0][0]))).toContain('[glide] debug');
    expect(stripAnsi(String(logSpy.mock.calls[0][0]))).toContain('File drift detected');
  });

  test('formatDisplayHost normalizes loopback, IPv4-mapped IPv6, bare IPv6, and named hosts', () => {
    expect(formatDisplayHost(undefined)).toBe('localhost');
    expect(formatDisplayHost('')).toBe('localhost');
    expect(formatDisplayHost('127.0.0.1')).toBe('localhost');
    expect(formatDisplayHost('::1')).toBe('localhost');
    expect(formatDisplayHost('::')).toBe('localhost');
    expect(formatDisplayHost('0.0.0.0')).toBe('localhost');
    expect(formatDisplayHost('::ffff:127.0.0.1')).toBe('localhost');
    expect(formatDisplayHost('::ffff:192.168.1.5')).toBe('192.168.1.5');
    expect(formatDisplayHost('2001:db8::1')).toBe('[2001:db8::1]');
    expect(formatDisplayHost('[2001:db8::1]')).toBe('[2001:db8::1]');
    expect(formatDisplayHost('dev.local')).toBe('dev.local');
  });

  test('formatErrorMessage handles Error instances and arbitrary thrown values', () => {
    expect(formatErrorMessage(new Error('boom'))).toBe('boom');
    expect(formatErrorMessage('plain string')).toBe('plain string');
    expect(formatErrorMessage(42)).toBe('42');
    expect(formatErrorMessage(null)).toBe('null');
    expect(formatErrorMessage(undefined)).toBe('undefined');
  });

  test('summarizeMutationForLog describes real JSXMutation and ThemeChange shapes cleanly', () => {
    const root = path.resolve('/project');
    const hero = path.join(root, 'src', 'Hero.tsx');
    const card = path.join(root, 'src', 'Card.tsx');
    const styles = path.join(root, 'src', 'index.css');
    const opBase = { operationId: 'op1', filePath: hero, expectedDigest: 'd', line: 12, column: 3 };

    expect(summarizeMutationForLog(
      [{ ...opBase, change: { type: 'class', property: 'padding', value: '16px' } }],
      [{ path: hero }],
      root,
    )).toEqual({ target: 'src/Hero.tsx:12', detail: 'padding: 16px' });

    expect(summarizeMutationForLog(
      [{ ...opBase, change: { type: 'class', property: 'className', value: 'p-6 text-lg' } }],
      [{ path: hero }],
      root,
    )).toEqual({ target: 'src/Hero.tsx:12', detail: 'p-6 text-lg' });

    expect(summarizeMutationForLog(
      [{ ...opBase, change: { type: 'style', value: { width: '240px' } } }],
      [{ path: hero }],
      root,
    )).toEqual({ target: 'src/Hero.tsx:12', detail: 'width: 240px' });

    expect(summarizeMutationForLog(
      [{ ...opBase, change: { type: 'style', value: { width: '240px', height: '60px' } } }],
      [{ path: hero }],
      root,
    )).toEqual({ target: 'src/Hero.tsx:12', detail: 'width height' });

    expect(summarizeMutationForLog(
      [{ ...opBase, change: { type: 'multi-class', value: { marginTop: '8px', color: '#fff' } } }],
      [{ path: hero }],
      root,
    )).toEqual({ target: 'src/Hero.tsx:12', detail: 'marginTop color' });

    expect(summarizeMutationForLog(
      [{ ...opBase, filePath: styles, line: 0, change: { type: 'theme', kind: 'color', name: 'brand', value: '#38bdf8' } }],
      [{ path: styles }],
      root,
    )).toEqual({ target: 'src/index.css', detail: 'color brand' });

    const longClass = 'px-4 py-2 text-sm font-medium rounded-lg shadow-sm border-slate-200';
    const multiFile = summarizeMutationForLog(
      [{ ...opBase, change: { type: 'class', property: 'className', value: longClass } }],
      [{ path: hero }, { path: card }, { path: styles }],
      root,
    );
    expect(multiFile.target).toBe('src/Hero.tsx:12 (+2 files)');
    expect(multiFile.detail.length).toBeLessThanOrEqual(48);
    expect(multiFile.detail.endsWith('...')).toBe(true);
  });

  test('formatRelativeProjectPath resolves relative paths against projectRoot, keeps ..dir names, and strips escapes', () => {
    const projectRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'glide-rel-path-'));
    cleanups.push(() => fs.rmSync(projectRoot, { recursive: true, force: true }));

    // Project-relative paths resolve against projectRoot even when projectRoot !== process.cwd().
    expect(formatRelativeProjectPath(projectRoot, 'src/components/Card.tsx')).toBe('src/components/Card.tsx');
    expect(formatRelativeProjectPath(projectRoot, '..assets/Card.tsx')).toBe('..assets/Card.tsx');
    expect(formatRelativeProjectPath(projectRoot, path.join(projectRoot, 'src', 'Hero.tsx'))).toBe('src/Hero.tsx');

    // Escaping outside projectRoot falls back to basename instead of leaking parent or cross-drive paths.
    expect(formatRelativeProjectPath(projectRoot, '../outside/Secret.tsx')).toBe('Secret.tsx');
    if (process.platform === 'win32') {
      const otherDrive = projectRoot.toUpperCase().startsWith('Z:') ? 'Y:\\elsewhere\\Card.tsx' : 'Z:\\elsewhere\\Card.tsx';
      expect(formatRelativeProjectPath(projectRoot, otherDrive)).toBe('Card.tsx');
    }
  });
});
