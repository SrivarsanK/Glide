import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { afterEach, describe, expect, test, vi } from 'vitest';
import {
  buildComponentTree,
  buildRegistry,
  clearOptionalCompilerCache,
  isOptionalCompilerError,
  loadSvelteCompiler,
  loadVueCompilerSfc,
} from '../../packages/core/src/index.js';
import { setSvelteTextAt } from '../../packages/adapters/svelte/src/template.js';
import { updateVueSFCAttribute } from '../../packages/adapters/vue/src/index.js';
import { handleMcp } from '../../packages/server/src/mcp.js';
import { ProjectPaths } from '../../packages/server/src/project-paths.js';
import { maintainRegistryFile } from '../../packages/server/src/registry-file.js';
import { findTemplateElementRange } from '../../packages/server/src/template-mutations.js';
import { findProjectEntryFile } from '../../packages/server/src/ws-server.js';

const tempDirs: string[] = [];

function makeTempDir(prefix: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  clearOptionalCompilerCache();
  for (const dir of tempDirs.splice(0)) {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

describe('optional Vue and Svelte compiler resolution', () => {
  test('loads @vue/compiler-sfc directly from the target project node_modules first', () => {
    const project = makeTempDir('glide-opt-vue-direct-');
    const pkgDir = path.join(project, 'node_modules', '@vue', 'compiler-sfc');
    fs.mkdirSync(pkgDir, { recursive: true });
    fs.writeFileSync(path.join(pkgDir, 'package.json'), JSON.stringify({ name: '@vue/compiler-sfc', version: '3.5.0', main: 'index.cjs' }));
    fs.writeFileSync(
      path.join(pkgDir, 'index.cjs'),
      'exports.version = "3.5.0";\nexports.parse = (src) => ({ errors: [], descriptor: { template: { content: "CUSTOM:" + src, loc: { start: { offset: 0 } } } } });\n',
    );
    const componentFile = path.join(project, 'src', 'Card.vue');
    fs.mkdirSync(path.dirname(componentFile), { recursive: true });

    const compiler = loadVueCompilerSfc({ resolveFrom: componentFile, allowFallback: false });
    expect(compiler.parse('<div/>').descriptor.template?.content).toBe('CUSTOM:<div/>');
  });

  test('resolves @vue/compiler-sfc transitively through vue/package.json for strict pnpm layouts', () => {
    const project = makeTempDir('glide-opt-vue-pnpm-');
    const vueDir = path.join(project, 'node_modules', 'vue');
    const nestedSfcDir = path.join(vueDir, 'node_modules', '@vue', 'compiler-sfc');
    fs.mkdirSync(nestedSfcDir, { recursive: true });
    fs.writeFileSync(path.join(vueDir, 'package.json'), JSON.stringify({ name: 'vue', version: '3.5.0', main: 'index.cjs' }));
    fs.writeFileSync(path.join(vueDir, 'index.cjs'), 'module.exports = {};\n');
    fs.writeFileSync(path.join(nestedSfcDir, 'package.json'), JSON.stringify({ name: '@vue/compiler-sfc', version: '3.5.12', main: 'index.cjs' }));
    fs.writeFileSync(
      path.join(nestedSfcDir, 'index.cjs'),
      'exports.parse = () => ({ errors: [], descriptor: { template: { content: "PNPM_VUE", loc: { start: { offset: 0 } } } } });\n',
    );

    const compiler = loadVueCompilerSfc({ resolveFrom: project, allowFallback: false });
    expect(compiler.parse('<template><p/></template>').descriptor.template?.content).toBe('PNPM_VUE');
  });

  test('resolves svelte/compiler from the target project and refuses Svelte 4 ASTs cleanly', () => {
    const project = makeTempDir('glide-opt-svelte4-');
    const svelteDir = path.join(project, 'node_modules', 'svelte');
    fs.mkdirSync(svelteDir, { recursive: true });
    fs.writeFileSync(
      path.join(svelteDir, 'package.json'),
      JSON.stringify({ name: 'svelte', version: '4.2.0', exports: { './compiler': './compiler.cjs' } }),
    );
    // Svelte 4 returns { html: ... } without a Svelte 5 `fragment` root.
    fs.writeFileSync(path.join(svelteDir, 'compiler.cjs'), 'exports.parse = () => ({ html: {} });\n');
    const svelteFile = path.join(project, 'src', 'App.svelte');
    fs.mkdirSync(path.dirname(svelteFile), { recursive: true });

    const compiler = loadSvelteCompiler({ resolveFrom: svelteFile, allowFallback: false });
    expect(typeof compiler.parse).toBe('function');
    expect(() => setSvelteTextAt('<h1>Hello</h1>', 1, 1, 'Hi', svelteFile)).toThrow(
      /UNSUPPORTED_OPERATION: Editing \.svelte files requires Svelte 5/,
    );
  });

  test('refuses @vue/compiler-sfc older than 3.5 before parsing (even when fallback is enabled)', () => {
    const project = makeTempDir('glide-opt-vue-old-');
    const pkgDir = path.join(project, 'node_modules', '@vue', 'compiler-sfc');
    fs.mkdirSync(pkgDir, { recursive: true });
    fs.writeFileSync(path.join(pkgDir, 'package.json'), JSON.stringify({ name: '@vue/compiler-sfc', version: '3.3.13', main: 'index.cjs' }));
    fs.writeFileSync(
      path.join(pkgDir, 'index.cjs'),
      'throw new Error("MUST_NOT_EXECUTE_INCOMPATIBLE_VUE_COMPILER");\n',
    );
    const vueFile = path.join(project, 'src', 'Card.vue');
    fs.mkdirSync(path.dirname(vueFile), { recursive: true });

    expect(() => loadVueCompilerSfc({ resolveFrom: vueFile })).toThrow(
      /UNSUPPORTED_OPERATION: Editing \.vue files requires @vue\/compiler-sfc 3\.5 or newer.*3\.3\.13/,
    );
    expect(() => updateVueSFCAttribute('<template><Card /></template>', 'Card.vue:1:11', 'class', 'p-4', vueFile)).toThrow(
      /UNSUPPORTED_OPERATION: Editing \.vue files requires @vue\/compiler-sfc 3\.5 or newer/,
    );
  });

  test('propagates optional compiler unavailability through registry, tree, and MCP discovery', async () => {
    const project = makeTempDir('glide-opt-discovery-');
    fs.writeFileSync(path.join(project, 'package.json'), JSON.stringify({ name: 'demo-vue', dependencies: { vue: '3.3.13' } }));
    const vuePkgDir = path.join(project, 'node_modules', '@vue', 'compiler-sfc');
    fs.mkdirSync(vuePkgDir, { recursive: true });
    fs.writeFileSync(path.join(vuePkgDir, 'package.json'), JSON.stringify({ name: '@vue/compiler-sfc', version: '3.3.13', main: 'index.cjs' }));
    fs.writeFileSync(path.join(vuePkgDir, 'index.cjs'), 'exports.version = "3.3.13"; exports.parse = () => ({ errors: [], descriptor: { template: null } });\n');

    const svelteDir = path.join(project, 'node_modules', 'svelte');
    fs.mkdirSync(svelteDir, { recursive: true });
    fs.writeFileSync(path.join(svelteDir, 'package.json'), JSON.stringify({ name: 'svelte', version: '4.2.0', exports: { './compiler': './compiler.cjs' } }));
    fs.writeFileSync(path.join(svelteDir, 'compiler.cjs'), 'exports.parse = () => ({ html: {} });\n');

    const srcDir = path.join(project, 'src');
    fs.mkdirSync(srcDir, { recursive: true });
    const vueFile = path.join(srcDir, 'Card.vue');
    const svelteFile = path.join(srcDir, 'Badge.svelte');
    const vueCode = '<template><div>Hi</div></template>\n';
    const svelteCode = '<span>Hi</span>\n';
    fs.writeFileSync(vueFile, vueCode);
    fs.writeFileSync(svelteFile, svelteCode);

    // 1. Registry reports incomplete scan instead of silently omitting Vue components.
    const registry = buildRegistry({ projectRoot: project, sourceFiles: [vueFile] });
    expect(registry.buckets).toEqual([]);
    expect(registry.incomplete?.reason).toMatch(/UNSUPPORTED_OPERATION.*3\.5 or newer/);
    expect(registry.incomplete?.skippedFiles).toHaveLength(1);

    // 2. maintainRegistryFile preserves prior complete buckets (even empty) and marks glide-components.json incomplete + notifies onUpdate.
    const existingComplete = {
      projectRoot: project,
      generatedAt: '2026-01-01T00:00:00.000Z',
      framework: 'vue',
      buckets: [],
    };
    const registryPath = path.join(project, 'glide-components.json');
    fs.writeFileSync(registryPath, JSON.stringify(existingComplete, null, 2));
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const onUpdate = vi.fn();
    const stop = maintainRegistryFile(project, () => {}, onUpdate);
    try {
      const onDisk = JSON.parse(fs.readFileSync(registryPath, 'utf8'));
      expect(onDisk.buckets).toEqual([]);
      expect(onDisk.incomplete?.preservedFrom).toBe('2026-01-01T00:00:00.000Z');
      expect(onDisk.incomplete?.reason).toMatch(/UNSUPPORTED_OPERATION.*3\.5 or newer/);
      expect(onUpdate).toHaveBeenCalledTimes(1);
    } finally {
      await stop();
      warn.mockRestore();
    }

    // 3. buildComponentTree and findTemplateElementRange surface OptionalCompilerError for Vue < 3.5,
    //    while Svelte 4 retains read-only markup inspection with readOnlyReason.
    let treeErr: unknown;
    try { buildComponentTree(vueCode, vueFile); } catch (e) { treeErr = e; }
    expect(isOptionalCompilerError(treeErr)).toBe(true);
    expect(() => findTemplateElementRange(vueFile, vueCode, 1, 11)).toThrow(/UNSUPPORTED_OPERATION.*3\.5 or newer/);
    const svelteRange = findTemplateElementRange(svelteFile, svelteCode, 1, 1);
    expect(svelteRange).toMatchObject({ start: 0, end: '<span>Hi</span>'.length, whole: true });
    expect(svelteRange?.readOnlyReason).toMatch(/UNSUPPORTED_OPERATION.*Svelte 5/);

    // 4. MCP get_tree/get_source surface UNSUPPORTED_OPERATION for Vue < 3.5, and allow read-only get_source on Svelte 4.
    const ctx = {
      paths: new ProjectPaths(project),
      mutations: {} as never,
      lastRead: new Map<string, string>(),
      entryFile: () => vueFile,
      askEditor: async () => null,
    };
    const treeReply = await handleMcp({
      jsonrpc: '2.0',
      id: 1,
      method: 'tools/call',
      params: { name: 'get_tree', arguments: { file: 'src/Card.vue' } },
    }, ctx) as { result: { isError?: boolean; content: Array<{ text: string }> } };
    expect(treeReply.result.isError).toBe(true);
    expect(treeReply.result.content[0].text).toMatch(/UNSUPPORTED_OPERATION.*3\.5 or newer/);

    const vueSourceReply = await handleMcp({
      jsonrpc: '2.0',
      id: 2,
      method: 'tools/call',
      params: { name: 'get_source', arguments: { source: 'src/Card.vue:1:11' } },
    }, ctx) as { result: { isError?: boolean; content: Array<{ text: string }> } };
    expect(vueSourceReply.result.isError).toBe(true);
    expect(vueSourceReply.result.content[0].text).toMatch(/UNSUPPORTED_OPERATION.*3\.5 or newer/);

    const svelteSourceReply = await handleMcp({
      jsonrpc: '2.0',
      id: 3,
      method: 'tools/call',
      params: { name: 'get_source', arguments: { source: 'src/Badge.svelte:1:1' } },
    }, ctx) as { result: { isError?: boolean; content: Array<{ text: string }> } };
    expect(svelteSourceReply.result.isError).toBeUndefined();
    const svelteSource = JSON.parse(svelteSourceReply.result.content[0].text);
    expect(svelteSource.code).toBe('<span>Hi</span>');
    expect(svelteSource.readOnly).toBe(true);
    expect(svelteSource.readOnlyReason).toMatch(/UNSUPPORTED_OPERATION.*Svelte 5/);

    // Svelte 4 block delimiters (`{#if ...}...{/if}`) must not swallow following element spans,
    // even when attributes hold literal `{/if}` text or block expressions contain regex literals.
    const blockSvelteFile = path.join(srcDir, 'Block.svelte');
    const blockSvelteCode = '<div>{#if ok}<span>A</span>{/if}<p>B</p></div>\n';
    fs.writeFileSync(blockSvelteFile, blockSvelteCode);
    const pReply = await handleMcp({
      jsonrpc: '2.0',
      id: 4,
      method: 'tools/call',
      params: { name: 'get_source', arguments: { source: 'src/Block.svelte:1:33' } },
    }, ctx) as { result: { isError?: boolean; content: Array<{ text: string }> } };
    expect(pReply.result.isError).toBeUndefined();
    const pSource = JSON.parse(pReply.result.content[0].text);
    expect(pSource.code).toBe('<p>B</p>');
    expect(pSource.readOnly).toBe(true);
    expect(pSource.readOnlyReason).toMatch(/UNSUPPORTED_OPERATION.*Svelte 5/);

    const complexSvelteFile = path.join(srcDir, 'Complex.svelte');
    const complexSvelteCode = '<a title="{/if}">{#if /a\\/b/.test(x)}<span>A</span>{:else}<em>C</em>{/if}<p>D</p></a>\n';
    fs.writeFileSync(complexSvelteFile, complexSvelteCode);
    const pCol = complexSvelteCode.indexOf('<p>D</p>') + 1;
    const complexReply = await handleMcp({
      jsonrpc: '2.0',
      id: 5,
      method: 'tools/call',
      params: { name: 'get_source', arguments: { source: `src/Complex.svelte:1:${pCol}` } },
    }, ctx) as { result: { isError?: boolean; content: Array<{ text: string }> } };
    expect(complexReply.result.isError).toBeUndefined();
    const complexSource = JSON.parse(complexReply.result.content[0].text);
    expect(complexSource.code).toBe('<p>D</p>');
    expect(complexSource.readOnly).toBe(true);

    // Regex interpolations (`{/[}]/.test(x)}`, `{/if/.test(x)}`) and strings containing `{@` stay intact.
    const regexSvelteFile = path.join(srcDir, 'RegexInterp.svelte');
    const regexSvelteCode = `<div>{/[}]/.test(x) ? '</div>' : ''}<p>B</p></div>\n`;
    fs.writeFileSync(regexSvelteFile, regexSvelteCode);
    const divReply = await handleMcp({
      jsonrpc: '2.0',
      id: 6,
      method: 'tools/call',
      params: { name: 'get_source', arguments: { source: 'src/RegexInterp.svelte:1:1' } },
    }, ctx) as { result: { isError?: boolean; content: Array<{ text: string }> } };
    expect(divReply.result.isError).toBeUndefined();
    const divSource = JSON.parse(divReply.result.content[0].text);
    expect(divSource.code).toBe(`<div>{/[}]/.test(x) ? '</div>' : ''}<p>B</p></div>`);
    expect(divSource.readOnly).toBe(true);

    const strSvelteFile = path.join(srcDir, 'StrInterp.svelte');
    const strSvelteCode = '<div>{"{@ literal"}</div><p>B</p>\n';
    fs.writeFileSync(strSvelteFile, strSvelteCode);
    const strReply = await handleMcp({
      jsonrpc: '2.0',
      id: 7,
      method: 'tools/call',
      params: { name: 'get_source', arguments: { source: 'src/StrInterp.svelte:1:26' } },
    }, ctx) as { result: { isError?: boolean; content: Array<{ text: string }> } };
    expect(strReply.result.isError).toBeUndefined();
    const strSource = JSON.parse(strReply.result.content[0].text);
    expect(strSource.code).toBe('<p>B</p>');
    expect(strSource.readOnly).toBe(true);

    // When the read-only Svelte 4 fallback finds no element at the requested coordinates, rethrow the Svelte 5 error.
    const missReply = await handleMcp({
      jsonrpc: '2.0',
      id: 8,
      method: 'tools/call',
      params: { name: 'get_source', arguments: { source: 'src/Block.svelte:1:99' } },
    }, ctx) as { result: { isError?: boolean; content: Array<{ text: string }> } };
    expect(missReply.result.isError).toBe(true);
    expect(missReply.result.content[0].text).toMatch(/UNSUPPORTED_OPERATION.*Svelte 5/);
  });

  test('throws actionable UNSUPPORTED_OPERATION errors without leaking into process.cwd() when fallback is disabled', () => {
    const emptyProject = makeTempDir('glide-opt-missing-');
    expect(() => loadVueCompilerSfc({ resolveFrom: emptyProject, allowFallback: false })).toThrow(
      /UNSUPPORTED_OPERATION: Editing \.vue files requires @vue\/compiler-sfc/,
    );
    expect(() => loadSvelteCompiler({ resolveFrom: emptyProject, allowFallback: false })).toThrow(
      /UNSUPPORTED_OPERATION: Editing \.svelte files requires svelte 5/,
    );
  });

  test('maintainRegistryFile preserves restrictive POSIX permissions and honors read-only glide-components.json', async () => {
    if (process.platform === 'win32') return;
    const dir = makeTempDir('glide-reg-perm-');
    fs.mkdirSync(path.join(dir, 'src'), { recursive: true });
    fs.writeFileSync(path.join(dir, 'src', 'App.tsx'), 'export function App() { return <div>Hi</div>; }\n');
    const regFile = path.join(dir, 'glide-components.json');
    fs.writeFileSync(regFile, JSON.stringify({ generatedAt: '2026-01-01T00:00:00.000Z', buckets: [] }), { mode: 0o600 });
    fs.chmodSync(regFile, 0o600);
    const stop = maintainRegistryFile(dir);
    try {
      expect(fs.statSync(regFile).mode & 0o777).toBe(0o600);
      const updated = JSON.parse(fs.readFileSync(regFile, 'utf8'));
      expect(updated.generatedAt).not.toBe('2026-01-01T00:00:00.000Z');
      expect(Array.isArray(updated.buckets)).toBe(true);
      expect(JSON.stringify(updated.buckets)).toContain('App.tsx');
    } finally {
      await stop();
    }

    // A read-only (0400) registry file is not overwritten when writeFileSync honors OS write permissions.
    if (typeof process.getuid === 'function' && process.getuid() !== 0) {
      const roDir = makeTempDir('glide-reg-ro-');
      fs.mkdirSync(path.join(roDir, 'src'), { recursive: true });
      fs.writeFileSync(path.join(roDir, 'src', 'App.tsx'), 'export function App() { return <div>Hi</div>; }\n');
      const roFile = path.join(roDir, 'glide-components.json');
      const seeded = JSON.stringify({ generatedAt: '2026-01-01T00:00:00.000Z', buckets: [] });
      fs.writeFileSync(roFile, seeded, { mode: 0o400 });
      fs.chmodSync(roFile, 0o400);
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
      const stopRo = maintainRegistryFile(roDir);
      try {
        expect(fs.readFileSync(roFile, 'utf8')).toBe(seeded);
        expect(fs.statSync(roFile).mode & 0o777).toBe(0o400);
      } finally {
        await stopRo();
        warn.mockRestore();
        fs.chmodSync(roFile, 0o600);
      }
    }
  });

  test('maintainRegistryFile falls back to in-memory lastComplete when disk JSON is truncated before an incomplete scan', async () => {
    const dir = makeTempDir('glide-reg-mem-fallback-');
    fs.writeFileSync(path.join(dir, 'package.json'), JSON.stringify({ name: 'demo-mixed', dependencies: { react: '^19.0.0' } }));
    const vuePkgDir = path.join(dir, 'node_modules', '@vue', 'compiler-sfc');
    fs.mkdirSync(vuePkgDir, { recursive: true });
    fs.writeFileSync(path.join(vuePkgDir, 'package.json'), JSON.stringify({ name: '@vue/compiler-sfc', version: '3.3.13', main: 'index.cjs' }));
    fs.writeFileSync(path.join(vuePkgDir, 'index.cjs'), 'exports.version = "3.3.13"; exports.parse = () => ({ errors: [], descriptor: { template: null } });\n');

    const srcDir = path.join(dir, 'src');
    fs.mkdirSync(srcDir, { recursive: true });
    fs.writeFileSync(path.join(srcDir, 'App.tsx'), 'export function App() { return <div>Initial</div>; }\n');

    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const updates: Array<{ generatedAt: string; buckets: Array<{ file: string }>; incomplete?: { reason: string; preservedFrom?: string } }> = [];
    let resolveSecondUpdate!: () => void;
    const secondUpdate = new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('Timed out waiting for incomplete registry update')), 5000);
      resolveSecondUpdate = () => {
        clearTimeout(timer);
        resolve();
      };
    });

    const stop = maintainRegistryFile(dir, () => {}, (reg) => {
      updates.push(reg);
      if (updates.length === 2) resolveSecondUpdate();
    });
    try {
      expect(updates).toHaveLength(1);
      expect(updates[0].incomplete).toBeUndefined();
      expect(updates[0].buckets.some(b => b.file.endsWith('App.tsx'))).toBe(true);
      const initialGeneratedAt = updates[0].generatedAt;

      // Simulate a truncated glide-components.json left by a failed direct write (e.g. ENOSPC).
      const regPath = path.join(dir, 'glide-components.json');
      fs.writeFileSync(regPath, '{"projectRoot":', 'utf8');

      // Give chokidar a moment to settle on src/, then add an unreadable Vue file to trigger an incomplete scan.
      await new Promise(resolve => setTimeout(resolve, 150));
      fs.writeFileSync(path.join(srcDir, 'Card.vue'), '<template><div>Vue</div></template>\n');
      await secondUpdate;

      const onDisk = JSON.parse(fs.readFileSync(regPath, 'utf8'));
      expect(onDisk.buckets.some((b: { file: string }) => b.file.endsWith('App.tsx'))).toBe(true);
      expect(onDisk.incomplete?.preservedFrom).toBe(initialGeneratedAt);
      expect(onDisk.incomplete?.reason).toMatch(/UNSUPPORTED_OPERATION.*3\.5 or newer/);
    } finally {
      await stop();
      warn.mockRestore();
    }
  });

  test('findProjectEntryFile skips preserved incomplete buckets and falls back to live entry discovery', () => {
    const dir = makeTempDir('glide-entry-preserved-');
    const srcDir = path.join(dir, 'src');
    fs.mkdirSync(srcDir, { recursive: true });
    const legacyFile = path.join(srcDir, 'Legacy.tsx');
    const appFile = path.join(srcDir, 'App.tsx');
    fs.writeFileSync(legacyFile, 'export function Legacy() { return <div/>; }\n');
    fs.writeFileSync(appFile, 'export function App() { return <main/>; }\n');

    const regPath = path.join(dir, 'glide-components.json');
    // Preserved incomplete snapshot: skip stale preserved bucket list and discover src/App.tsx.
    fs.writeFileSync(regPath, JSON.stringify({
      projectRoot: dir,
      generatedAt: '2026-01-02T00:00:00.000Z',
      framework: 'react',
      buckets: [{ name: 'Legacy', file: legacyFile, exportType: 'named', line: 1, column: 0, elements: [], cssFiles: [] }],
      incomplete: { reason: 'missing compiler', skippedFiles: ['src/Card.vue'], preservedFrom: '2026-01-01T00:00:00.000Z' },
    }));
    expect(findProjectEntryFile(dir)).toBe(appFile);

    // Empty-string preservedFrom is still a preserved snapshot and must be skipped.
    fs.writeFileSync(regPath, JSON.stringify({
      projectRoot: dir,
      generatedAt: '2026-01-02T00:00:00.000Z',
      framework: 'react',
      buckets: [{ name: 'Legacy', file: legacyFile, exportType: 'named', line: 1, column: 0, elements: [], cssFiles: [] }],
      incomplete: { reason: 'missing compiler', skippedFiles: ['src/Card.vue'], preservedFrom: '' },
    }));
    expect(findProjectEntryFile(dir)).toBe(appFile);

    // Complete snapshot still prefers the first indexed bucket.
    fs.writeFileSync(regPath, JSON.stringify({
      projectRoot: dir,
      generatedAt: '2026-01-02T00:00:00.000Z',
      framework: 'react',
      buckets: [{ name: 'Legacy', file: legacyFile, exportType: 'named', line: 1, column: 0, elements: [], cssFiles: [] }],
    }));
    expect(findProjectEntryFile(dir)).toBe(legacyFile);

    // Fresh non-preserved incomplete snapshot (no preservedFrom) still uses the current scan's first bucket.
    fs.writeFileSync(regPath, JSON.stringify({
      projectRoot: dir,
      generatedAt: '2026-01-02T00:00:00.000Z',
      framework: 'react',
      buckets: [{ name: 'Legacy', file: legacyFile, exportType: 'named', line: 1, column: 0, elements: [], cssFiles: [] }],
      incomplete: { reason: 'missing compiler', skippedFiles: ['src/Card.vue'] },
    }));
    expect(findProjectEntryFile(dir)).toBe(legacyFile);
  });
});
