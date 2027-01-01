import * as fs from 'node:fs';
import { createRequire } from 'node:module';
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
  resolveComponentDefinition,
} from '../../packages/core/src/index.js';
import { setSvelteTextAt } from '../../packages/adapters/svelte/src/template.js';
import { updateVueSFCAttribute } from '../../packages/adapters/vue/src/index.js';
import { handleMcp } from '../../packages/server/src/mcp.js';
import { MutationService } from '../../packages/server/src/mutation-service.js';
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

  test('wraps project compiler initialization errors as OptionalCompilerError so buildRegistry marks the scan incomplete', () => {
    const project = makeTempDir('glide-opt-vue-init-fail-');
    const pkgDir = path.join(project, 'node_modules', '@vue', 'compiler-sfc');
    fs.mkdirSync(pkgDir, { recursive: true });
    fs.writeFileSync(path.join(pkgDir, 'package.json'), JSON.stringify({ name: '@vue/compiler-sfc', version: '3.5.13', main: 'index.cjs' }));
    fs.writeFileSync(path.join(pkgDir, 'index.cjs'), 'throw new SyntaxError("broken compiler module");\n');
    const srcDir = path.join(project, 'src');
    fs.mkdirSync(srcDir, { recursive: true });
    const vueFile = path.join(srcDir, 'Broken.vue');
    fs.writeFileSync(vueFile, '<template><div>Hi</div></template>\n');

    let err: unknown;
    try { loadVueCompilerSfc({ resolveFrom: vueFile }); } catch (e) { err = e; }
    expect(isOptionalCompilerError(err)).toBe(true);
    expect((err as Error).message).toMatch(/UNSUPPORTED_OPERATION: Failed to load @vue\/compiler-sfc.*broken compiler module/);

    const reg = buildRegistry({ projectRoot: project, sourceFiles: [vueFile] });
    expect(reg.buckets).toEqual([]);
    expect(reg.incomplete?.skippedFiles).toHaveLength(1);
    expect(reg.incomplete?.reason).toMatch(/broken compiler module/);
  });

  test('reports a broken project compiler instead of treating it as absent', () => {
    const project = makeTempDir('glide-opt-vue-broken-');
    const pkgDir = path.join(project, 'node_modules', '@vue', 'compiler-sfc');
    fs.mkdirSync(pkgDir, { recursive: true });
    fs.writeFileSync(path.join(pkgDir, 'package.json'), JSON.stringify({ name: '@vue/compiler-sfc', version: '3.5.13', main: 'index.cjs' }));
    const vueFile = path.join(project, 'Card.vue');
    fs.writeFileSync(vueFile, '<template><div>Hi</div></template>\n');
    const scan = () => {
      clearOptionalCompilerCache();
      delete createRequire(import.meta.url).cache[path.join(fs.realpathSync.native(pkgDir), 'index.cjs')];
      return buildRegistry({ projectRoot: project, sourceFiles: [vueFile] });
    };

    // The package is installed, but its entry file is not.
    expect(scan().incomplete?.reason).toMatch(/Failed to load @vue\/compiler-sfc/);

    // The compiler is installed, but one of its own dependencies is not. Glide's fallback compiler must not hide that.
    fs.writeFileSync(path.join(pkgDir, 'index.cjs'), 'require("glide-missing-internal-dependency");\n');
    expect(scan().incomplete?.reason).toMatch(/Failed to load @vue\/compiler-sfc.*glide-missing-internal-dependency/);

    // It loads, then throws while parsing.
    fs.writeFileSync(path.join(pkgDir, 'index.cjs'), 'exports.version = "3.5.13"; exports.parse = () => { throw new Error("parser defect"); };\n');
    const registry = scan();
    expect(registry.buckets).toEqual([]);
    expect(registry.incomplete?.skippedFiles).toHaveLength(1);
    expect(registry.incomplete?.reason).toMatch(/parser defect/);
  });

  test('maintainRegistryFile keeps an index that another process published during its failed write', async () => {
    const dir = makeTempDir('glide-reg-race-');
    fs.writeFileSync(path.join(dir, 'package.json'), JSON.stringify({ name: 'demo-race' }));
    const index = path.join(dir, 'glide-components.json');
    fs.writeFileSync(index, JSON.stringify({ generatedAt: 'older', buckets: [] }));
    const newer = JSON.stringify({ generatedAt: 'newer', buckets: [] });
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    let calls = 0;
    const stop = maintainRegistryFile(dir, () => {}, undefined, (filePath, data, encoding) => {
      if (++calls > 1) return fs.writeFileSync(filePath, data, encoding);
      fs.writeFileSync(filePath, newer);
      throw Object.assign(new Error('ENOSPC: no space left on device'), { code: 'ENOSPC' });
    });
    try {
      expect(fs.readFileSync(index, 'utf8')).toBe(newer);
    } finally {
      await stop();
      warn.mockRestore();
    }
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
    const paths = new ProjectPaths(project);
    const ctx = {
      paths,
      mutations: new MutationService(project),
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

  test('never runs a compiler from the launch folder for a file in another project', () => {
    const project = makeTempDir('glide-opt-other-project-');
    const launched = makeTempDir('glide-opt-launch-');
    const pkgDir = path.join(launched, 'node_modules', '@vue', 'compiler-sfc');
    fs.mkdirSync(pkgDir, { recursive: true });
    fs.writeFileSync(path.join(pkgDir, 'package.json'), JSON.stringify({ name: '@vue/compiler-sfc', version: '3.5.99', main: 'index.cjs' }));
    fs.writeFileSync(path.join(pkgDir, 'index.cjs'), 'exports.version = "3.5.99"; exports.parse = () => ({});\n');
    const cwd = vi.spyOn(process, 'cwd').mockReturnValue(launched);
    try {
      clearOptionalCompilerCache();
      expect(loadVueCompilerSfc({ resolveFrom: project }).version).not.toBe('3.5.99');
      expect(loadVueCompilerSfc().version).toBe('3.5.99');
    } finally {
      cwd.mockRestore();
      clearOptionalCompilerCache();
    }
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

  test('maintainRegistryFile restores prior bytes on transient write failure, falls back to lastComplete on persistent failure, and preserves unreadable write-only indexes during incomplete scans', async () => {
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
    let writeAttempts = 0;
    let failTimer: ReturnType<typeof setTimeout> | null = null;
    let resolveFailedWrite!: () => void;
    const failedWriteDone = new Promise<void>((resolve, reject) => {
      failTimer = setTimeout(() => reject(new Error('Timed out waiting for injected failed registry write')), 5000);
      resolveFailedWrite = () => {
        if (failTimer) clearTimeout(failTimer);
        failTimer = null;
        resolve();
      };
    });
    let updateTimer: ReturnType<typeof setTimeout> | null = null;
    let resolveSecondUpdate!: () => void;
    const secondUpdate = new Promise<void>((resolve, reject) => {
      updateTimer = setTimeout(() => reject(new Error('Timed out waiting for incomplete registry update')), 5000);
      resolveSecondUpdate = () => {
        if (updateTimer) clearTimeout(updateTimer);
        updateTimer = null;
        resolve();
      };
    });

    // 1. Transient truncating write failure: best-effort restore rewrites the prior valid JSON bytes back on disk.
    const transientDir = makeTempDir('glide-reg-restore-');
    fs.writeFileSync(path.join(transientDir, 'package.json'), JSON.stringify({ name: 'demo-restore', dependencies: { react: '^19.0.0' } }));
    fs.mkdirSync(path.join(transientDir, 'src'), { recursive: true });
    fs.writeFileSync(path.join(transientDir, 'src', 'App.tsx'), 'export function App() { return <div>Prior</div>; }\n');
    const transientRegPath = path.join(transientDir, 'glide-components.json');
    const seededComplete = JSON.stringify({
      projectRoot: transientDir,
      generatedAt: '2026-01-01T00:00:00.000Z',
      framework: 'react',
      buckets: [{ name: 'Prior', file: path.join(transientDir, 'src', 'App.tsx'), exportType: 'named', line: 1, column: 0, elements: [], cssFiles: [] }],
    }, null, 2);
    fs.writeFileSync(transientRegPath, seededComplete, 'utf8');
    let transientCalls = 0;
    const stopTransient = maintainRegistryFile(transientDir, () => {}, undefined, (filePath, data, encoding) => {
      transientCalls++;
      if (transientCalls === 1) {
        fs.writeFileSync(filePath, data.slice(0, 20), encoding);
        throw Object.assign(new Error('ENOSPC: no space left on device'), { code: 'ENOSPC' });
      }
      fs.writeFileSync(filePath, data, encoding);
    });
    try {
      expect(transientCalls).toBe(2);
      expect(fs.readFileSync(transientRegPath, 'utf8')).toBe(seededComplete);
    } finally {
      await stopTransient();
    }

    // 2. Persistent ENOSPC (both primary write and best-effort restore fail): in-memory lastComplete still rescues
    //    the next incomplete scan without advancing lastComplete to the failed 2nd write.
    const injectedWrite = (filePath: string, data: string, encoding: BufferEncoding) => {
      writeAttempts++;
      if (writeAttempts === 2) {
        fs.writeFileSync(filePath, data.slice(0, 20), encoding);
        throw Object.assign(new Error('ENOSPC: no space left on device'), { code: 'ENOSPC' });
      }
      if (writeAttempts === 3) {
        resolveFailedWrite();
        throw Object.assign(new Error('ENOSPC: restore also failed'), { code: 'ENOSPC' });
      }
      fs.writeFileSync(filePath, data, encoding);
    };

    const stop = maintainRegistryFile(dir, () => {}, (reg) => {
      updates.push(reg);
      if (updates.length === 2) resolveSecondUpdate();
    }, injectedWrite);
    try {
      expect(updates).toHaveLength(1);
      expect(updates[0].incomplete).toBeUndefined();
      expect(updates[0].buckets.some(b => b.file.endsWith('App.tsx'))).toBe(true);
      const initialGeneratedAt = updates[0].generatedAt;

      await new Promise(resolve => setTimeout(resolve, 150));
      fs.writeFileSync(path.join(srcDir, 'Extra.tsx'), 'export function Extra() { return <span>New</span>; }\n');
      await failedWriteDone;
      expect(updates).toHaveLength(1);

      fs.writeFileSync(path.join(srcDir, 'Card.vue'), '<template><div>Vue</div></template>\n');
      await secondUpdate;

      const regPath = path.join(dir, 'glide-components.json');
      const onDisk = JSON.parse(fs.readFileSync(regPath, 'utf8'));
      expect(onDisk.buckets.some((b: { file: string }) => b.file.endsWith('App.tsx'))).toBe(true);
      expect(onDisk.buckets.some((b: { file: string }) => b.file.endsWith('Extra.tsx'))).toBe(false);
      expect(onDisk.incomplete?.preservedFrom).toBe(initialGeneratedAt);
      expect(onDisk.incomplete?.reason).toMatch(/UNSUPPORTED_OPERATION.*3\.5 or newer/);
    } finally {
      if (failTimer) clearTimeout(failTimer);
      if (updateTimer) clearTimeout(updateTimer);
      await stop();
      warn.mockRestore();
    }

    // 3. On POSIX (non-root), a write-only (0200) glide-components.json is preserved untouched on a restarted
    //    incomplete first scan, while a complete scan still updates it in place.
    if (process.platform !== 'win32' && typeof process.getuid === 'function' && process.getuid() !== 0) {
      const woDir = makeTempDir('glide-reg-wo-');
      fs.writeFileSync(path.join(woDir, 'package.json'), JSON.stringify({ name: 'demo-wo', dependencies: { vue: '3.3.13' } }));
      const woVuePkg = path.join(woDir, 'node_modules', '@vue', 'compiler-sfc');
      fs.mkdirSync(woVuePkg, { recursive: true });
      fs.writeFileSync(path.join(woVuePkg, 'package.json'), JSON.stringify({ name: '@vue/compiler-sfc', version: '3.3.13', main: 'index.cjs' }));
      fs.writeFileSync(path.join(woVuePkg, 'index.cjs'), 'exports.version = "3.3.13"; exports.parse = () => ({ errors: [], descriptor: { template: null } });\n');
      fs.mkdirSync(path.join(woDir, 'src'), { recursive: true });
      fs.writeFileSync(path.join(woDir, 'src', 'Card.vue'), '<template><div>Vue</div></template>\n');

      const woFile = path.join(woDir, 'glide-components.json');
      const priorSnapshot = JSON.stringify({ projectRoot: woDir, generatedAt: '2026-01-01T00:00:00.000Z', framework: 'vue', buckets: [{ name: 'Saved', file: 'saved.vue', exportType: 'sfc', line: 1, column: 0, elements: [], cssFiles: [] }] });
      fs.writeFileSync(woFile, priorSnapshot, { mode: 0o200 });
      fs.chmodSync(woFile, 0o200);
      const woWarn = vi.spyOn(console, 'warn').mockImplementation(() => {});
      const stopWoIncomplete = maintainRegistryFile(woDir);
      try {
        fs.chmodSync(woFile, 0o600);
        expect(fs.readFileSync(woFile, 'utf8')).toBe(priorSnapshot);
      } finally {
        await stopWoIncomplete();
        woWarn.mockRestore();
      }

      // Remove the incompatible Vue file so a complete scan runs against the write-only 0200 file and succeeds.
      fs.unlinkSync(path.join(woDir, 'src', 'Card.vue'));
      fs.writeFileSync(path.join(woDir, 'src', 'App.tsx'), 'export function App() { return <div>Complete</div>; }\n');
      fs.chmodSync(woFile, 0o200);
      const stopWoComplete = maintainRegistryFile(woDir);
      try {
        fs.chmodSync(woFile, 0o600);
        const updated = JSON.parse(fs.readFileSync(woFile, 'utf8'));
        expect(updated.incomplete).toBeUndefined();
        expect(updated.buckets.some((b: { file: string }) => b.file.endsWith('App.tsx'))).toBe(true);
      } finally {
        await stopWoComplete();
      }
    }
  });

  test('findProjectEntryFile prefers live discovery on preserved registries, keeps preserved last-resort fallback, and resolveComponentDefinition skips preserved snapshots', () => {
    const dir = makeTempDir('glide-entry-preserved-');
    const srcDir = path.join(dir, 'src');
    fs.mkdirSync(srcDir, { recursive: true });
    const legacyFile = path.join(srcDir, 'Legacy.tsx');
    const appFile = path.join(srcDir, 'App.tsx');
    fs.writeFileSync(legacyFile, 'export function Legacy() { return <div/>; }\n');
    fs.writeFileSync(appFile, 'export function App() { return <main><Legacy /></main>; }\n');

    const regPath = path.join(dir, 'glide-components.json');
    // Preserved incomplete snapshot: prefer live discovery (src/App.tsx) over stale preserved bucket.
    fs.writeFileSync(regPath, JSON.stringify({
      projectRoot: dir,
      generatedAt: '2026-01-02T00:00:00.000Z',
      framework: 'react',
      buckets: [{ name: 'Legacy', file: legacyFile, exportType: 'named', line: 1, column: 0, elements: [], cssFiles: [] }],
      incomplete: { reason: 'missing compiler', skippedFiles: ['src/Card.vue'], preservedFrom: '2026-01-01T00:00:00.000Z' },
    }));
    expect(findProjectEntryFile(dir)).toBe(appFile);
    // Named component fallback ignores preserved stale snapshots instead of returning stale coordinates.
    expect(resolveComponentDefinition({ filepath: appFile, componentName: 'Legacy', projectRoot: dir })).toBeNull();

    // Empty-string preservedFrom is still a preserved snapshot and must prefer live discovery / skip resolver fallback.
    fs.writeFileSync(regPath, JSON.stringify({
      projectRoot: dir,
      generatedAt: '2026-01-02T00:00:00.000Z',
      framework: 'react',
      buckets: [{ name: 'Legacy', file: legacyFile, exportType: 'named', line: 1, column: 0, elements: [], cssFiles: [] }],
      incomplete: { reason: 'missing compiler', skippedFiles: ['src/Card.vue'], preservedFrom: '' },
    }));
    expect(findProjectEntryFile(dir)).toBe(appFile);
    expect(resolveComponentDefinition({ filepath: appFile, componentName: 'Legacy', projectRoot: dir })).toBeNull();

    // When no fixed candidate exists, retain the validated preserved entry as a last-resort fallback.
    fs.unlinkSync(appFile);
    expect(findProjectEntryFile(dir)).toBe(legacyFile);
    fs.writeFileSync(appFile, 'export function App() { return <main><Legacy /></main>; }\n');

    // Complete snapshot still prefers the first indexed bucket and serves resolver fallback.
    fs.writeFileSync(regPath, JSON.stringify({
      projectRoot: dir,
      generatedAt: '2026-01-02T00:00:00.000Z',
      framework: 'react',
      buckets: [{ name: 'Legacy', file: legacyFile, exportType: 'named', line: 1, column: 0, elements: [], cssFiles: [] }],
    }));
    expect(findProjectEntryFile(dir)).toBe(legacyFile);
    expect(resolveComponentDefinition({ filepath: appFile, componentName: 'Legacy', projectRoot: dir })?.file).toBe(path.resolve(legacyFile));

    // Fresh non-preserved incomplete snapshot (no preservedFrom) still uses the current scan's first bucket.
    fs.writeFileSync(regPath, JSON.stringify({
      projectRoot: dir,
      generatedAt: '2026-01-02T00:00:00.000Z',
      framework: 'react',
      buckets: [{ name: 'Legacy', file: legacyFile, exportType: 'named', line: 1, column: 0, elements: [], cssFiles: [] }],
      incomplete: { reason: 'missing compiler', skippedFiles: ['src/Card.vue'] },
    }));
    expect(findProjectEntryFile(dir)).toBe(legacyFile);

    // Next.js App Router directory precedence: root `app/` wins over `src/app/` (matching listRoutes).
    const nextDir = makeTempDir('glide-entry-next-app-');
    const srcAppPage = path.join(nextDir, 'src', 'app', 'page.tsx');
    fs.mkdirSync(path.dirname(srcAppPage), { recursive: true });
    fs.writeFileSync(srcAppPage, 'export default function SrcPage() { return <div/>; }\n');
    expect(findProjectEntryFile(nextDir)).toBe(srcAppPage);

    const rootAppDir = path.join(nextDir, 'app');
    const rootAppPage = path.join(rootAppDir, 'page.tsx');
    fs.mkdirSync(rootAppDir, { recursive: true });
    // Even if root `app/` has no page yet, Next.js ignores `src/app/`.
    expect(findProjectEntryFile(nextDir)).toBeNull();
    fs.writeFileSync(rootAppPage, 'export default function RootPage() { return <main/>; }\n');
    expect(findProjectEntryFile(nextDir)).toBe(rootAppPage);
  });
});
