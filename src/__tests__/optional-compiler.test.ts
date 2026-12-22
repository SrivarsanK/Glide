import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { afterEach, describe, expect, test } from 'vitest';
import {
  clearOptionalCompilerCache,
  loadSvelteCompiler,
  loadVueCompilerSfc,
} from '../../packages/core/src/optional-compiler.js';
import { setSvelteTextAt } from '../../packages/adapters/svelte/src/template.js';
import { updateVueSFCAttribute } from '../../packages/adapters/vue/src/index.js';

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
      'exports.version = "3.3.13";\nexports.parse = () => ({ errors: [], descriptor: { template: { content: "", ast: { type: 1, tag: "template", tagType: 0, props: [], children: [] }, loc: { start: { offset: 0 } } } } });\n',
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

  test('throws actionable UNSUPPORTED_OPERATION errors without leaking into process.cwd() when fallback is disabled', () => {
    const emptyProject = makeTempDir('glide-opt-missing-');
    expect(() => loadVueCompilerSfc({ resolveFrom: emptyProject, allowFallback: false })).toThrow(
      /UNSUPPORTED_OPERATION: Editing \.vue files requires @vue\/compiler-sfc/,
    );
    expect(() => loadSvelteCompiler({ resolveFrom: emptyProject, allowFallback: false })).toThrow(
      /UNSUPPORTED_OPERATION: Editing \.svelte files requires svelte 5/,
    );
  });
});
