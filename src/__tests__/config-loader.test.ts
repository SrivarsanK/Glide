import { afterEach, expect, test, vi } from 'vitest';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import type { IncomingMessage } from 'node:http';
import { loadConfigFromDisk } from '../../packages/core/src/config-loader.js';
import { resolveConfig, DEFAULT_CONFIG } from '../../packages/core/src/config.js';
import { trustedRequest } from '../../packages/server/src/session-security.js';

const roots: string[] = [];
afterEach(() => { for (const root of roots.splice(0)) fs.rmSync(root, { recursive: true, force: true }); });

function project(files: Record<string, string>) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'glide-config-loader-'));
  roots.push(root);
  for (const [file, content] of Object.entries(files)) fs.writeFileSync(path.join(root, file), content);
  return root;
}

test('resolveConfig merges nested partial overrides for editorTheme and defaultViewport', () => {
  const config = resolveConfig({ editorTheme: { accentColor: '#FF0000' }, defaultViewport: { width: 800 } });
  expect(config.editorTheme.accentColor).toBe('#FF0000');
  expect(config.editorTheme.bgCanvas).toBe(DEFAULT_CONFIG.editorTheme.bgCanvas);
  expect(config.defaultViewport.width).toBe(800);
  expect(config.defaultViewport.height).toBe(DEFAULT_CONFIG.defaultViewport.height);
  expect(config.port).toBe(DEFAULT_CONFIG.port);
});

test('resolveConfig preserves defaults', () => {
  expect(resolveConfig()).toEqual(DEFAULT_CONFIG);
  expect(resolveConfig({})).toEqual(DEFAULT_CONFIG);
});

test('loadConfigFromDisk reads glide.config.json', async () => {
  const root = project({ 'glide.config.json': JSON.stringify({ port: 1234, defaultViewport: { width: 640 } }) });
  const config = await loadConfigFromDisk(root);
  expect(config.port).toBe(1234);
  expect(config.targetPort).toBe(DEFAULT_CONFIG.targetPort);
  expect(config.defaultViewport.width).toBe(640);
  expect(config.defaultViewport.height).toBe(DEFAULT_CONFIG.defaultViewport.height);
});

test('loadConfigFromDisk reads glide.config.ts', async () => {
  const root = project({ 'glide.config.ts': 'export default { port: 1111 };' });
  const config = await loadConfigFromDisk(root);
  expect(config.port).toBe(1111);
});

test('loadConfigFromDisk reads glide.config.mts', async () => {
  const root = project({ 'glide.config.mts': 'export default { targetPort: 2222 };' });
  const config = await loadConfigFromDisk(root);
  expect(config.targetPort).toBe(2222);
});

test('loadConfigFromDisk reads glide.config.cts', async () => {
  const root = project({ 'glide.config.cts': 'export default { historyLimit: 7 };' });
  const config = await loadConfigFromDisk(root);
  expect(config.historyLimit).toBe(7);
});

test('loadConfigFromDisk reads glide.config.js', async () => {
  const root = project({ 'glide.config.js': 'export default { selfWriteDebounceMs: 42 };' });
  const config = await loadConfigFromDisk(root);
  expect(config.selfWriteDebounceMs).toBe(42);
});

test('loadConfigFromDisk reads glide.config.mjs', async () => {
  const root = project({ 'glide.config.mjs': 'export default { snapThresholdPx: 9 };' });
  const config = await loadConfigFromDisk(root);
  expect(config.snapThresholdPx).toBe(9);
});

test('loadConfigFromDisk reads glide.config.cjs', async () => {
  const root = project({ 'glide.config.cjs': 'module.exports = { maxDistanceIndicator: 3 };' });
  const config = await loadConfigFromDisk(root);
  expect(config.maxDistanceIndicator).toBe(3);
});

test('glide.config.json takes precedence over glide.config.ts', async () => {
  const root = project({
    'glide.config.json': JSON.stringify({ port: 9999 }),
    'glide.config.ts': 'export default { port: 1 };',
  });
  const config = await loadConfigFromDisk(root);
  expect(config.port).toBe(9999);
});

test('malformed JSON config warns and falls back to defaults', async () => {
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
  const root = project({ 'glide.config.json': '{"port": ' });
  const config = await loadConfigFromDisk(root);
  expect(config).toEqual(DEFAULT_CONFIG);
  expect(warn).toHaveBeenCalled();
  expect(String(warn.mock.calls[0][0])).toContain('glide.config.json');
  warn.mockRestore();
});

test('non-object JSON config warns and falls back to defaults', async () => {
  for (const content of ['null', '[]', '5', '"text"']) {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const root = project({ 'glide.config.json': content });
    const config = await loadConfigFromDisk(root);
    expect(config).toEqual(DEFAULT_CONFIG);
    expect(warn).toHaveBeenCalled();
    expect(String(warn.mock.calls[0][0])).toContain('glide.config.json');
    warn.mockRestore();
  }
});

test('non-object config export warns and falls back to defaults', async () => {
  for (const content of ['export default null;', 'export default 5;', 'export default [1, 2];']) {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const root = project({ 'glide.config.ts': content });
    const config = await loadConfigFromDisk(root);
    expect(config).toEqual(DEFAULT_CONFIG);
    expect(warn).toHaveBeenCalled();
    expect(String(warn.mock.calls[0][0])).toContain('glide.config.ts');
    warn.mockRestore();
  }
});

test('broken glide.config.ts warns and falls back to defaults', async () => {
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
  const root = project({ 'glide.config.ts': 'this is not valid ts {{{' });
  const config = await loadConfigFromDisk(root);
  expect(config).toEqual(DEFAULT_CONFIG);
  expect(warn).toHaveBeenCalled();
  expect(String(warn.mock.calls[0][0])).toContain('glide.config.ts');
  warn.mockRestore();
});

test('missing config falls back to defaults without warning', async () => {
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
  const root = project({});
  const config = await loadConfigFromDisk(root);
  expect(config).toEqual(DEFAULT_CONFIG);
  expect(config).not.toBe(DEFAULT_CONFIG);
  expect(config.editorTheme).not.toBe(DEFAULT_CONFIG.editorTheme);
  expect(config.defaultViewport).not.toBe(DEFAULT_CONFIG.defaultViewport);
  expect(warn).not.toHaveBeenCalled();
  warn.mockRestore();
});

test('resolveConfig clones nested defaults and merges/clones remoteAccess overrides', () => {
  const baseline = resolveConfig();
  expect(baseline).not.toBe(DEFAULT_CONFIG);
  expect(baseline.editorTheme).not.toBe(DEFAULT_CONFIG.editorTheme);
  expect(baseline.defaultViewport).not.toBe(DEFAULT_CONFIG.defaultViewport);
  baseline.editorTheme.accentColor = '#000000';
  baseline.defaultViewport.width = 999;
  expect(DEFAULT_CONFIG.editorTheme.accentColor).toBe('#38BDF8');
  expect(DEFAULT_CONFIG.defaultViewport.width).toBe(1440);

  const hosts = ['dev.local'];
  const origins = ['https://dev.local'];
  const withRemote = resolveConfig({ remoteAccess: { bindAddress: '0.0.0.0', allowedHosts: hosts, allowedOrigins: origins } });
  expect(withRemote.remoteAccess).toEqual({
    bindAddress: '0.0.0.0',
    allowedHosts: ['dev.local'],
    allowedOrigins: ['https://dev.local'],
  });
  hosts.push('mutated.local');
  origins.push('https://mutated.local');
  expect(withRemote.remoteAccess?.allowedHosts).toEqual(['dev.local']);
  expect(withRemote.remoteAccess?.allowedOrigins).toEqual(['https://dev.local']);

  const fakeReq = (host: string, origin?: string): IncomingMessage =>
    ({ headers: { host, ...(origin ? { origin } : {}) }, socket: {} } as IncomingMessage);

  const bindOnly = resolveConfig({ remoteAccess: { bindAddress: '127.0.0.1' } });
  expect(bindOnly.remoteAccess).toEqual({ bindAddress: '127.0.0.1' });
  expect(bindOnly.remoteAccess?.allowedHosts).toBeUndefined();
  expect(bindOnly.remoteAccess?.allowedOrigins).toBeUndefined();
  expect(trustedRequest(fakeReq('127.0.0.1:7777', 'http://127.0.0.1:7777'), 7777, bindOnly.remoteAccess)).toBe(true);

  const partialRemote = resolveConfig({ remoteAccess: { allowedHosts: ['a.local'] } });
  expect(partialRemote.remoteAccess).toEqual({
    bindAddress: '127.0.0.1',
    allowedHosts: ['a.local'],
  });
  expect(partialRemote.remoteAccess?.allowedOrigins).toBeUndefined();
  expect(trustedRequest(fakeReq('a.local', 'http://a.local'), 7777, partialRemote.remoteAccess)).toBe(true);
  expect(trustedRequest(fakeReq('b.local', 'http://b.local'), 7777, partialRemote.remoteAccess)).toBe(false);

  const denyAll = resolveConfig({ remoteAccess: { allowedHosts: [], allowedOrigins: [] } });
  expect(denyAll.remoteAccess).toEqual({ bindAddress: '127.0.0.1', allowedHosts: [], allowedOrigins: [] });
  expect(trustedRequest(fakeReq('127.0.0.1:7777', 'http://127.0.0.1:7777'), 7777, denyAll.remoteAccess)).toBe(false);
});
