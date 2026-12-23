import * as fs from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import * as os from 'node:os';
import * as path from 'node:path';
import * as vm from 'node:vm';
import { afterEach, describe, expect, test, vi } from 'vitest';
import {
  createMinimalConfig,
  detectModuleSyntax,
  patchConfigSource,
} from '../../packages/cli/src/config-patcher.js';
import {
  isGlideRegistryIgnored,
  patchGitignoreContent,
} from '../../packages/cli/src/gitignore-patcher.js';
import { runCli } from '../../packages/cli/src/index.js';
import { writeFileAtomic } from '../../packages/cli/src/atomic-write.js';
import { installSkills } from '../../packages/cli/src/installer.js';
import { installMcpConfig, installMcpConfigDetailed } from '../../packages/cli/src/mcp.js';
import {
  formatSetupResult,
  isSupportedNodeVersion,
  parseSetupArgs,
  setupProject,
} from '../../packages/cli/src/setup.js';

const tempDirs: string[] = [];

function makeTempProject(prefix = 'glide-setup-test-'): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  for (const dir of tempDirs.splice(0)) {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

describe('patchConfigSource (Vite & Astro AST patcher)', () => {
  test('patches single-line Vite defineConfig and is idempotent on re-run', () => {
    const input = `import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [react()],
});
`;
    const first = patchConfigSource(input, { kind: 'vite', syntax: 'esm' });
    expect(first.status).toBe('patched');
    if (first.status !== 'patched') return;
    expect(first.action).toBe('added-to-plugins');
    expect(first.code).toContain("import { glideSourceStamping } from '@srivarsank/glide/vite-plugin';");
    expect(first.code).toContain('plugins: [react(), glideSourceStamping()],');

    const second = patchConfigSource(first.code, { kind: 'vite', syntax: 'esm' });
    expect(second).toEqual({ status: 'already-configured' });
  });

  test('preserves multi-line plugins formatting, comments, double quotes, and no-semicolon style', () => {
    const input = `import { defineConfig } from "vite"
import react from "@vitejs/plugin-react"
import tailwindcss from "@tailwindcss/vite"

export default defineConfig({
  plugins: [
    react(), // keep this comment
    tailwindcss(),
  ],
})
`;
    const res = patchConfigSource(input, { kind: 'vite', syntax: 'esm' });
    expect(res.status).toBe('patched');
    if (res.status !== 'patched') return;
    expect(res.code).toContain('import { glideSourceStamping } from "@srivarsank/glide/vite-plugin"\n');
    expect(res.code).toContain('react(), // keep this comment');
    expect(res.code).toContain('    tailwindcss(),\n    glideSourceStamping(),');
    expect(patchConfigSource(res.code, { kind: 'vite', syntax: 'esm' })).toEqual({ status: 'already-configured' });
  });

  test('adds plugins array when Vite defineConfig has none and handles empty plugins []', () => {
    const noPlugins = `import { defineConfig } from 'vite';

export default defineConfig({
  server: { port: 3000 },
});
`;
    const res1 = patchConfigSource(noPlugins, { kind: 'vite', syntax: 'esm' });
    expect(res1.status).toBe('patched');
    if (res1.status === 'patched') {
      expect(res1.action).toBe('created-plugins');
      expect(res1.code).toContain('  server: { port: 3000 },\n  plugins: [glideSourceStamping()],');
      expect(patchConfigSource(res1.code, { kind: 'vite', syntax: 'esm' })).toEqual({ status: 'already-configured' });
    }

    const emptyPlugins = `import { defineConfig } from 'vite';
export default defineConfig({ plugins: [] });
`;
    const res2 = patchConfigSource(emptyPlugins, { kind: 'vite', syntax: 'esm' });
    expect(res2.status).toBe('patched');
    if (res2.status === 'patched') {
      expect(res2.code).toContain('plugins: [glideSourceStamping()]');
    }
  });

  test('patches function-callback Vite configs, plain exports, identifier exports, and CJS configs', () => {
    const arrowCfg = `import { defineConfig } from 'vite';
import vue from '@vitejs/plugin-vue';

export default defineConfig(({ mode }) => ({
  plugins: [vue()],
}));
`;
    const arrowRes = patchConfigSource(arrowCfg, { kind: 'vite', syntax: 'esm' });
    expect(arrowRes.status).toBe('patched');
    if (arrowRes.status === 'patched') expect(arrowRes.code).toContain('plugins: [vue(), glideSourceStamping()]');

    const blockCfg = `import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig(({ mode }) => {
  const base = mode === 'production' ? '/app/' : '/';
  return {
    base,
    plugins: [react()],
  };
});
`;
    const blockRes = patchConfigSource(blockCfg, { kind: 'vite', syntax: 'esm' });
    expect(blockRes.status).toBe('patched');
    if (blockRes.status === 'patched') expect(blockRes.code).toContain('plugins: [react(), glideSourceStamping()]');

    const cjsCfg = `const { defineConfig } = require('vite');
const react = require('@vitejs/plugin-react');

module.exports = defineConfig({
  plugins: [react()],
});
`;
    const cjsRes = patchConfigSource(cjsCfg, { kind: 'vite', syntax: 'cjs' });
    expect(cjsRes.status).toBe('patched');
    if (cjsRes.status === 'patched') {
      expect(cjsRes.code).toContain("const { glideSourceStamping } = require('@srivarsank/glide/vite-plugin');");
      expect(cjsRes.code).toContain('plugins: [react(), glideSourceStamping()],');
      expect(patchConfigSource(cjsRes.code, { kind: 'vite', syntax: 'cjs' })).toEqual({ status: 'already-configured' });
    }
  });

  test('patches Astro configs with import attributes, existing vite block, or existing vite.plugins', () => {
    const astroNoVite = `import { defineConfig } from 'astro/config';
import sitemap from '@astrojs/sitemap';
import meta from './src/data/meta.json' with { type: 'json' };

export default defineConfig({
  site: 'https://example.org',
  integrations: [sitemap()],
});
`;
    const r1 = patchConfigSource(astroNoVite, { kind: 'astro', syntax: 'esm' });
    expect(r1.status).toBe('patched');
    if (r1.status === 'patched') {
      expect(r1.action).toBe('created-vite-block');
      expect(r1.code).toContain("import { glideSourceStamping } from '@srivarsank/glide/vite-plugin';");
      expect(r1.code).toContain('vite: { plugins: [glideSourceStamping()] },');
      expect(patchConfigSource(r1.code, { kind: 'astro', syntax: 'esm' })).toEqual({ status: 'already-configured' });
    }

    const astroWithVitePlugins = `import { defineConfig } from 'astro/config';
import tailwindcss from '@tailwindcss/vite';

export default defineConfig({
  vite: {
    plugins: [tailwindcss()],
  },
});
`;
    const r2 = patchConfigSource(astroWithVitePlugins, { kind: 'astro', syntax: 'esm' });
    expect(r2.status).toBe('patched');
    if (r2.status === 'patched') {
      expect(r2.action).toBe('added-to-plugins');
      expect(r2.code).toContain('plugins: [tailwindcss(), glideSourceStamping()],');
      expect(patchConfigSource(r2.code, { kind: 'astro', syntax: 'esm' })).toEqual({ status: 'already-configured' });
    }

    const astroWithViteOnly = `import { defineConfig } from 'astro/config';

export default defineConfig({
  vite: {
    ssr: { noExternal: ['foo'] },
  },
});
`;
    const r3 = patchConfigSource(astroWithViteOnly, { kind: 'astro', syntax: 'esm' });
    expect(r3.status).toBe('patched');
    if (r3.status === 'patched') {
      expect(r3.action).toBe('created-plugins');
      expect(r3.code).toContain('plugins: [glideSourceStamping()],');
    }
  });

  test('reuses an existing import alias without duplicating imports and detects aliased calls', () => {
    const partial = `import { defineConfig } from 'vite';
import { glideSourceStamping as glide } from '@srivarsank/glide/vite-plugin';

export default defineConfig({
  plugins: [],
});
`;
    const res = patchConfigSource(partial, { kind: 'vite', syntax: 'esm' });
    expect(res.status).toBe('patched');
    if (res.status !== 'patched') return;
    expect(res.code.match(/@srivarsank\/glide\/vite-plugin/g)).toHaveLength(1);
    expect(res.code).toContain('plugins: [glide()]');
    expect(patchConfigSource(res.code, { kind: 'vite', syntax: 'esm' })).toEqual({ status: 'already-configured' });
  });

  test('returns manual-required without mangling dynamic configs', () => {
    const dynamic = `import { defineConfig } from 'vite';
import { buildPlugins } from './scripts/plugins';

export default defineConfig({
  plugins: buildPlugins(),
});
`;
    const res = patchConfigSource(dynamic, { kind: 'vite', syntax: 'esm' });
    expect(res.status).toBe('manual-required');
    if (res.status === 'manual-required') {
      expect(res.snippet).toContain('glideSourceStamping');
    }
  });

  test('creates valid minimal configs for Vite and Astro', () => {
    for (const kind of ['vite', 'astro'] as const) {
      for (const syntax of ['esm', 'cjs'] as const) {
        const code = createMinimalConfig(kind, syntax);
        expect(patchConfigSource(code, { kind, syntax })).toEqual({ status: 'already-configured' });
      }
    }
  });

  test('ignores type-only imports from @srivarsank/glide/vite-plugin instead of corrupting them', () => {
    const typeOnly = `import { defineConfig } from 'vite';
import type { Plugin } from '@srivarsank/glide/vite-plugin';

export default defineConfig({
  plugins: [],
});
`;
    const res = patchConfigSource(typeOnly, { kind: 'vite', syntax: 'esm' });
    expect(res.status).toBe('patched');
    if (res.status !== 'patched') return;
    expect(res.code).toContain("import type { Plugin } from '@srivarsank/glide/vite-plugin';");
    expect(res.code).toContain("import { glideSourceStamping } from '@srivarsank/glide/vite-plugin';");
    expect(res.code).toContain('plugins: [glideSourceStamping()],');
  });

  test('preserves directive prologues, interior comments, and trailing inline comments on no-comma items', () => {
    const cjsStrict = `#!/usr/bin/env node
"use strict";
module.exports = { plugins: [] };
`;
    const strictRes = patchConfigSource(cjsStrict, { kind: 'vite', syntax: 'cjs' });
    expect(strictRes.status).toBe('patched');
    if (strictRes.status === 'patched') {
      expect(strictRes.code.indexOf('"use strict";')).toBeLessThan(strictRes.code.indexOf('require('));
    }

    const interiorComments = `import { defineConfig } from 'vite';
export default defineConfig({
  plugins: [/* existing */],
});
`;
    const interiorRes = patchConfigSource(interiorComments, { kind: 'vite', syntax: 'esm' });
    expect(interiorRes.status).toBe('patched');
    if (interiorRes.status === 'patched') {
      expect(interiorRes.code).toContain('/* existing */');
      expect(interiorRes.code).toContain('glideSourceStamping()');
    }

    const noCommaComment = `import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [
    react() // keep attached to react
  ],
});
`;
    const commentRes = patchConfigSource(noCommaComment, { kind: 'vite', syntax: 'esm' });
    expect(commentRes.status).toBe('patched');
    if (commentRes.status === 'patched') {
      expect(commentRes.code).toContain('react(), // keep attached to react\n    glideSourceStamping()');
    }
  });

  test('detects ESM vite.config.js without package type module and scopes already-configured check to plugins', () => {
    const esmJs = `import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
export default defineConfig({ plugins: [react()] });
`;
    expect(detectModuleSyntax(esmJs, 'vite.config.js', undefined)).toBe('esm');
    expect(detectModuleSyntax('module.exports = { plugins: [] };', 'vite.config.js', undefined)).toBe('cjs');

    const unusedHelper = `import { defineConfig } from 'vite';
import { glideSourceStamping } from '@srivarsank/glide/vite-plugin';
const unused = () => glideSourceStamping();
export default defineConfig({ plugins: [] });
`;
    const patched = patchConfigSource(unusedHelper, { kind: 'vite', syntax: 'esm' });
    expect(patched.status).toBe('patched');
    if (patched.status === 'patched') {
      expect(patched.code).toContain('plugins: [glideSourceStamping()]');
    }
  });

  test('refuses spreads, mutated config identifiers, duplicate keys, and dynamic computed keys', () => {
    const spreadVite = `import { defineConfig } from 'vite';
import base from './vite.base';
export default defineConfig({ ...base, plugins: [] });
`;
    expect(patchConfigSource(spreadVite, { kind: 'vite', syntax: 'esm' }).status).toBe('manual-required');

    const spreadAstroVite = `import { defineConfig } from 'astro/config';
import baseVite from './vite.base';
export default defineConfig({ vite: { ...baseVite } });
`;
    expect(patchConfigSource(spreadAstroVite, { kind: 'astro', syntax: 'esm' }).status).toBe('manual-required');

    const mutatedExport = `import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
const config = { plugins: [] };
config.plugins = [react()];
export default config;
`;
    expect(patchConfigSource(mutatedExport, { kind: 'vite', syntax: 'esm' }).status).toBe('manual-required');

    const mutatedAssign = `import { defineConfig } from 'vite';
const config = { plugins: [] };
Object.assign(config, { plugins: [] });
export default defineConfig(config);
`;
    expect(patchConfigSource(mutatedAssign, { kind: 'vite', syntax: 'esm' }).status).toBe('manual-required');

    // Unmodified identifier export (including shadowed inner parameter) still patches cleanly.
    const unmodifiedExport = `import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
const config = {
  plugins: [react(), { name: 'noop', configResolved(config) { config.x = 1; } }],
};
export default defineConfig(config);
`;
    const unmodifiedRes = patchConfigSource(unmodifiedExport, { kind: 'vite', syntax: 'esm' });
    expect(unmodifiedRes.status).toBe('patched');

    // Static computed key ['plugins'] is patched in place; duplicate or dynamic keys are refused.
    const staticComputed = `import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
export default defineConfig({ ['plugins']: [react()] });
`;
    const computedRes = patchConfigSource(staticComputed, { kind: 'vite', syntax: 'esm' });
    expect(computedRes.status).toBe('patched');
    if (computedRes.status === 'patched') {
      expect(computedRes.code).toContain("['plugins']: [react(), glideSourceStamping()]");
      expect(patchConfigSource(computedRes.code, { kind: 'vite', syntax: 'esm' })).toEqual({ status: 'already-configured' });
    }

    const duplicatePlugins = `import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
export default defineConfig({ plugins: [], plugins: [react()] });
`;
    expect(patchConfigSource(duplicatePlugins, { kind: 'vite', syntax: 'esm' }).status).toBe('manual-required');

    const dynamicComputed = `import { defineConfig } from 'vite';
const key = 'plugins';
export default defineConfig({ [key]: [] });
`;
    expect(patchConfigSource(dynamicComputed, { kind: 'vite', syntax: 'esm' }).status).toBe('manual-required');
  });

  test('inserts outside multiline block comments and places CJS require before same-line module.exports', () => {
    const multilineBlockComment = `import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [
    react(), /* note
    continued */
  ],
});
`;
    const blockRes = patchConfigSource(multilineBlockComment, { kind: 'vite', syntax: 'esm' });
    expect(blockRes.status).toBe('patched');
    if (blockRes.status === 'patched') {
      expect(blockRes.code).toContain('continued */\n    glideSourceStamping(),');
      expect(patchConfigSource(blockRes.code, { kind: 'vite', syntax: 'esm' })).toEqual({ status: 'already-configured' });
    }

    const noCommaBlockComment = `import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [
    react() /* note
    continued */
  ],
});
`;
    const noCommaRes = patchConfigSource(noCommaBlockComment, { kind: 'vite', syntax: 'esm' });
    expect(noCommaRes.status).toBe('patched');
    if (noCommaRes.status === 'patched') {
      expect(noCommaRes.code).toContain('react(), /* note\n    continued */\n    glideSourceStamping()');
      expect(patchConfigSource(noCommaRes.code, { kind: 'vite', syntax: 'esm' })).toEqual({ status: 'already-configured' });
    }

    const sameLineCjs = `const { defineConfig } = require('vite'); module.exports = defineConfig({ plugins: [] });`;
    const sameLineRes = patchConfigSource(sameLineCjs, { kind: 'vite', syntax: 'cjs' });
    expect(sameLineRes.status).toBe('patched');
    if (sameLineRes.status === 'patched') {
      expect(sameLineRes.code.indexOf("require('@srivarsank/glide/vite-plugin')")).toBeLessThan(
        sameLineRes.code.indexOf('module.exports'),
      );
      // Verify the patched CJS module evaluates without ReferenceError in an isolated VM context.
      const mod = { exports: null as unknown };
      const fakeRequire = (id: string) => {
        if (id === 'vite') return { defineConfig: (c: unknown) => c };
        if (id === '@srivarsank/glide/vite-plugin') return { glideSourceStamping: () => ({ name: 'glide' }) };
        throw new Error(`unexpected require ${id}`);
      };
      vm.runInNewContext(sameLineRes.code, { require: fakeRequire, module: mod, exports: {} });
      expect((mod.exports as { plugins: Array<{ name: string }> }).plugins).toEqual([{ name: 'glide' }]);
    }

    const cjsBeforeRequire = `const cfg = { plugins: [] };
const { defineConfig } = require('vite');
module.exports = defineConfig(cfg);
`;
    const beforeReqRes = patchConfigSource(cjsBeforeRequire, { kind: 'vite', syntax: 'cjs' });
    expect(beforeReqRes.status).toBe('patched');
    if (beforeReqRes.status === 'patched') {
      expect(beforeReqRes.code.indexOf("require('@srivarsank/glide/vite-plugin')")).toBeLessThan(
        beforeReqRes.code.indexOf('const cfg'),
      );
    }
  });

  test('ignores nested non-plugin calls inside plugin objects when checking already-configured', () => {
    const nestedUnused = `import { defineConfig } from 'vite';
import { glideSourceStamping } from '@srivarsank/glide/vite-plugin';

export default defineConfig({
  plugins: [
    { name: 'other', config() { const unused = () => glideSourceStamping(); return unused; } },
  ],
});
`;
    const res = patchConfigSource(nestedUnused, { kind: 'vite', syntax: 'esm' });
    expect(res.status).toBe('patched');
    if (res.status === 'patched') {
      expect(patchConfigSource(res.code, { kind: 'vite', syntax: 'esm' })).toEqual({ status: 'already-configured' });
    }

    const conditionalPlugin = `import { defineConfig } from 'vite';
import { glideSourceStamping } from '@srivarsank/glide/vite-plugin';

export default defineConfig(({ command }) => ({
  plugins: [command === 'serve' && glideSourceStamping()],
}));
`;
    expect(patchConfigSource(conditionalPlugin, { kind: 'vite', syntax: 'esm' })).toEqual({ status: 'already-configured' });

    // Mutated plugin bindings cannot prove Glide is absent and must require manual setup (Vite and Astro).
    const mutatedPlugins = `import { defineConfig } from 'vite';
import { glideSourceStamping } from '@srivarsank/glide/vite-plugin';
const plugins = [glideSourceStamping()];
plugins.push(other());
export default defineConfig({ plugins: [...plugins] });
`;
    expect(patchConfigSource(mutatedPlugins, { kind: 'vite', syntax: 'esm' }).status).toBe('manual-required');

    const astroMutatedPlugins = `import { defineConfig } from 'astro/config';
import { glideSourceStamping } from '@srivarsank/glide/vite-plugin';
const plugins = [glideSourceStamping()];
plugins.push(other());
export default defineConfig({ vite: { plugins: [...plugins] } });
`;
    expect(patchConfigSource(astroMutatedPlugins, { kind: 'astro', syntax: 'esm' }).status).toBe('manual-required');
  });
});

describe('patchGitignoreContent & isGlideRegistryIgnored', () => {
  test('appends glide-components.json idempotently and respects negations and CRLF', () => {
    expect(isGlideRegistryIgnored('node_modules\nglide-components.json\n')).toBe(true);
    expect(isGlideRegistryIgnored('/glide-components.json\n')).toBe(true);
    expect(isGlideRegistryIgnored('*.json\n!glide-components.json\n')).toBe(false);

    const created = patchGitignoreContent(null);
    expect(created).toEqual({ status: 'updated', content: 'glide-components.json\n' });

    const appendedCrlf = patchGitignoreContent('dist\r\nnode_modules');
    expect(appendedCrlf).toEqual({ status: 'updated', content: 'dist\r\nnode_modules\r\nglide-components.json\r\n' });

    expect(patchGitignoreContent('dist\nglide-components.json\n')).toEqual({ status: 'already-ignored' });
  });
});

describe('setupProject & CLI integration', () => {
  test('wires React + Vite project, updates .gitignore, respects --dry-run, and is idempotent', async () => {
    const dir = makeTempProject('glide-setup-react-');
    fs.writeFileSync(path.join(dir, 'package.json'), JSON.stringify({
      name: 'demo-react',
      type: 'module',
      dependencies: { react: '^19.0.0' },
      devDependencies: { vite: '^7.0.0', '@vitejs/plugin-react': '^5.0.0', '@srivarsank/glide': '^3.2.1' },
    }, null, 2));
    const viteBefore = `import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [react()],
});
`;
    fs.writeFileSync(path.join(dir, 'vite.config.ts'), viteBefore);
    fs.writeFileSync(path.join(dir, '.gitignore'), 'node_modules\ndist\n');

    const preview = await setupProject({ project: dir, dryRun: true, nodeVersion: '22.22.0' });
    expect(preview.ok).toBe(true);
    expect(preview.stack).toBe('vite');
    expect(preview.stackLabel).toBe('React (Vite)');
    expect(preview.config).toEqual({ status: 'patched', file: 'vite.config.ts' });
    expect(preview.gitignore).toEqual({ status: 'would-update', file: '.gitignore' });
    expect(fs.readFileSync(path.join(dir, 'vite.config.ts'), 'utf8')).toBe(viteBefore);
    expect(fs.readFileSync(path.join(dir, '.gitignore'), 'utf8')).toBe('node_modules\ndist\n');

    const applied = await setupProject({ project: dir, nodeVersion: '22.22.0' });
    expect(applied.ok).toBe(true);
    expect(applied.config).toEqual({ status: 'patched', file: 'vite.config.ts' });
    expect(applied.gitignore).toEqual({ status: 'updated', file: '.gitignore' });
    expect(fs.readFileSync(path.join(dir, 'vite.config.ts'), 'utf8')).toContain('glideSourceStamping()');
    expect(fs.readFileSync(path.join(dir, '.gitignore'), 'utf8')).toContain('glide-components.json');

    const second = await setupProject({ project: dir, nodeVersion: '22.22.0' });
    expect(second.ok).toBe(true);
    expect(second.config).toEqual({ status: 'already-configured', file: 'vite.config.ts' });
    expect(second.gitignore).toEqual({ status: 'already-ignored', file: '.gitignore' });
  });

  test('installs @srivarsank/glide before patching Astro config and aborts cleanly if install fails', async () => {
    const dir = makeTempProject('glide-setup-astro-');
    fs.writeFileSync(path.join(dir, 'package.json'), JSON.stringify({
      name: 'demo-astro',
      type: 'module',
      dependencies: { astro: '^6.0.0' },
    }, null, 2));
    const astroBefore = `import { defineConfig } from 'astro/config';
export default defineConfig({ site: 'https://example.com' });
`;
    fs.writeFileSync(path.join(dir, 'astro.config.mjs'), astroBefore);

    const failed = await setupProject({
      project: dir,
      runInstall: async () => { throw new Error('network offline'); },
    });
    expect(failed.ok).toBe(false);
    expect(failed.install.status).toBe('failed');
    expect(fs.readFileSync(path.join(dir, 'astro.config.mjs'), 'utf8')).toBe(astroBefore);

    const ranInstall = vi.fn(async () => {});
    const ok = await setupProject({ project: dir, runInstall: ranInstall });
    expect(ok.ok).toBe(true);
    expect(ranInstall).toHaveBeenCalledTimes(1);
    expect(ok.install.status).toBe('installed');
    expect(ok.config).toEqual({ status: 'patched', file: 'astro.config.mjs' });
    expect(fs.readFileSync(path.join(dir, 'astro.config.mjs'), 'utf8')).toContain('vite: { plugins: [glideSourceStamping()] }');
    expect(ok.nextSteps.join('\n')).toContain('4321/__glide/');
  });

  test('creates vite.config.ts for ESM TypeScript projects and vite.config.mts when type module is absent', async () => {
    const dir = makeTempProject('glide-setup-html-');
    fs.writeFileSync(path.join(dir, 'package.json'), JSON.stringify({
      name: 'demo-html',
      type: 'module',
      devDependencies: { vite: '^8.0.0', typescript: '^5.9.0', '@srivarsank/glide': '^3.2.1' },
    }, null, 2));

    const res = await setupProject({ project: dir });
    expect(res.ok).toBe(true);
    expect(res.config).toEqual({ status: 'created', file: 'vite.config.ts' });
    expect(fs.existsSync(path.join(dir, 'vite.config.ts'))).toBe(true);

    const cjsTsDir = makeTempProject('glide-setup-html-cjs-ts-');
    fs.writeFileSync(path.join(cjsTsDir, 'package.json'), JSON.stringify({
      name: 'demo-html-cjs-ts',
      devDependencies: { vite: '^5.4.0', typescript: '^5.9.0', '@srivarsank/glide': '^3.2.1' },
    }, null, 2));

    const cjsTsRes = await setupProject({ project: cjsTsDir });
    expect(cjsTsRes.ok).toBe(true);
    expect(cjsTsRes.config).toEqual({ status: 'created', file: 'vite.config.mts' });
    expect(fs.existsSync(path.join(cjsTsDir, 'vite.config.mts'))).toBe(true);
  });

  const otherGroup = process.getgroups?.().find(gid => gid !== process.getegid?.());
  test.skipIf(otherGroup === undefined)('keeps the group of a file that it replaces', () => {
    const dir = makeTempProject('glide-setup-group-');
    const file = path.join(dir, '.mcp.json');
    fs.writeFileSync(file, '{}');
    fs.chownSync(file, process.getuid!(), otherGroup!);
    writeFileAtomic(file, '{"a":1}', { expectedExisting: '{}', containWithin: dir });
    expect(fs.readFileSync(file, 'utf8')).toBe('{"a":1}');
    expect(fs.statSync(file).gid).toBe(otherGroup);
  });

  test('edits the config that the dev script selects and never adds an unused one', async () => {
    const root = makeTempProject('glide-setup-selected-');
    const dir = path.join(root, 'app');
    const outside = path.join(root, 'outside.mts');
    const writeDev = (dev: string) => fs.writeFileSync(path.join(dir, 'package.json'), JSON.stringify({
      name: 'demo-selected', scripts: { dev }, devDependencies: { vite: '^8.0.0', '@srivarsank/glide': '^3.2.1' },
    }));
    const selected = path.join(dir, 'config', 'vite.mts');
    fs.mkdirSync(path.dirname(selected), { recursive: true });
    const source = 'export default { plugins: [] };\n';

    for (const flag of ['--config config/vite.mts', '--config=config/vite.mts', '-c "config/vite.mts"']) {
      fs.writeFileSync(selected, source);
      writeDev(`vite dev --port 3000 ${flag} && echo done`);
      expect((await setupProject({ project: dir })).config).toEqual({ status: 'patched', file: 'config/vite.mts' });
      expect(fs.readFileSync(selected, 'utf8')).toContain('plugins: [glideSourceStamping()]');
      expect((await setupProject({ project: dir })).config.status).toBe('already-configured');
    }

    writeDev('vite --config config/missing.mts');
    expect(await setupProject({ project: dir })).toMatchObject({ ok: false, config: { status: 'failed', file: 'config/missing.mts' } });
    writeDev('vite --config ../outside.mts');
    fs.writeFileSync(outside, source);
    expect((await setupProject({ project: dir })).config.error).toContain('outside the project directory');
    expect(fs.readFileSync(outside, 'utf8')).toBe(source);
    expect(fs.readdirSync(dir).filter(name => name.startsWith('vite.config'))).toEqual([]);

    // The flags of another command or a library build, and other Vite flags, do not select a config.
    writeDev('tool -c other.json && vite build --watch --config lib.mts & vite --configLoader runner');
    expect((await setupProject({ project: dir })).config).toEqual({ status: 'created', file: 'vite.config.mjs' });
    fs.rmSync(path.join(dir, 'vite.config.mjs'));

    // Which of two configs serves the app is a guess, so neither is edited.
    fs.writeFileSync(selected, source);
    const other = path.join(dir, 'config', 'other.mts');
    fs.writeFileSync(other, source);
    for (const dev of ['echo vite --config config/other.mts && vite --config config/vite.mts', 'vite & vite --config config/vite.mts',
      'concurrently "vite --config config/other.mts" "vite --config config/vite.mts"']) {
      writeDev(dev);
      const res = await setupProject({ project: dir });
      expect(res).toMatchObject({ ok: false, config: { status: 'manual-required', reason: expect.stringContaining('config/vite.mts') } });
      expect(res.nextSteps).toContain('Add glideSourceStamping() to the config that serves your app (see snippet above)');
      expect([selected, other].map(file => fs.readFileSync(file, 'utf8'))).toEqual([source, source]);
    }
    expect(fs.readdirSync(dir).filter(name => name.startsWith('vite.config'))).toEqual([]);
    writeDev('vite build --config config/other.mts && vite --config config/vite.mts');
    expect((await setupProject({ project: dir })).config).toEqual({ status: 'patched', file: 'config/vite.mts' });

    // A quoted path can contain the word "vite", and a quoted command keeps its own flags.
    fs.writeFileSync(path.join(dir, 'config', 'vite custom.mts'), source);
    for (const flag of ['--config "config/vite custom.mts"', "-c 'config/vite custom.mts'", '--config="config/vite custom.mts"']) {
      fs.writeFileSync(path.join(dir, 'config', 'vite custom.mts'), source);
      writeDev(`cross-env DEBUG=1 vite ${flag}`);
      expect((await setupProject({ project: dir })).config).toEqual({ status: 'patched', file: 'config/vite custom.mts' });
    }
    fs.writeFileSync(selected, source);
    writeDev('concurrently -n web,api "./node_modules/.bin/vite --config config/vite.mts" "node api.js"');
    expect((await setupProject({ project: dir })).config).toEqual({ status: 'patched', file: 'config/vite.mts' });
    // Only one layer of quotes comes off, and a quoted program keeps the flags after it.
    for (const [file, script] of [
      ["config/team's.mts", `vite --config "config/team's.mts"`],
      ['config/vite custom.mts', `concurrently 'vite --config "config/vite custom.mts"' 'node api.js'`],
      ['config/vite.mts', '"/work/my app/node_modules/.bin/vite" --config config/vite.mts'],
      ['config/vite.mts', '"C:\\my app\\node_modules\\.bin\\vite" --config config/vite.mts'],
    ]) {
      fs.writeFileSync(path.join(dir, file), source);
      writeDev(script);
      expect((await setupProject({ project: dir })).config, script).toEqual({ status: 'patched', file });
    }
    // After another program, the flags can belong to that program.
    fs.writeFileSync(selected, source);
    writeDev('cross-env DEBUG=1 "/work/my app/node_modules/.bin/vite" --config config/vite.mts');
    expect((await setupProject({ project: dir })).config.status).toBe('manual-required');
    expect(fs.readFileSync(selected, 'utf8')).toBe(source);
    fs.writeFileSync(path.join(dir, 'vitest.config.mts'), source);
    writeDev('concurrently "vite" "vitest --config vitest.config.mts"');
    expect((await setupProject({ project: dir })).config).toEqual({ status: 'created', file: 'vite.config.mjs' });
    expect(fs.readFileSync(path.join(dir, 'vitest.config.mts'), 'utf8')).toBe(source);
  });

  // The real CLIs load the files named here: checked by running Vite 8.4.2 and Astro 7.4.11. A form that setup does not know is manual.
  test.each([
    ['vite', 'vite frontend', 'patched', 'frontend/vite.config.mjs'],
    ['vite', 'vite dev ./frontend/ --port 3000', 'patched', 'frontend/vite.config.mjs'],
    ['vite', 'vite frontend --config a.mjs', 'patched', 'a.mjs'],
    ['vite', 'vite empty', 'created', 'empty/vite.config.mjs'],
    ['vite', 'vite --host frontend', 'created', 'vite.config.js'],
    ['vite', 'node node_modules/vite/bin/vite.js --config a.mjs', 'patched', 'a.mjs'],
    ['vite', 'vite --strictPort frontend', 'manual-required', undefined],
    ['vite', 'vite --clearScreen false frontend', 'manual-required', undefined],
    ['vite', 'vite --mode staging build --config a.mjs', 'manual-required', undefined],
    ['vite', 'vite --config a.mjs --config b.mjs', 'manual-required', undefined],
    ['vite', 'vite -c a.mjs --config=b.mjs', 'manual-required', undefined],
    ['vite', 'vite --config', 'manual-required', undefined],
    ['vite', 'cd frontend && vite', 'manual-required', undefined],
    ['vite', '(cd frontend && vite)', 'manual-required', undefined],
    ['vite', 'concurrently "vite" frontend', 'manual-required', undefined],
    ['vite', 'concurrently -n web,api "vite" "node api.js" --kill-others', 'created', 'vite.config.js'],
    ['vite', 'concurrently "vite" "node api.js" --names web,api', 'manual-required', undefined],
    ['astro', 'astro check && astro dev --root=frontend', 'patched', 'frontend/astro.config.mjs'],
    ['astro', 'astro dev --root frontend --config a.mjs', 'patched', 'frontend/a.mjs'],
    ['astro', 'astro dev --root frontend --root . --config a.mjs', 'manual-required', undefined],
    ['astro', 'astro dev --config a.mjs --config a.mjs', 'manual-required', undefined],
    ['astro', 'astro --config a.mjs dev', 'manual-required', undefined],
    ['astro', 'astro dev -c a.mjs', 'created', 'astro.config.mjs'],
    // Scripts that run other scripts of the package.
    ['vite', 'npm run client', 'patched', 'a.mjs'],
    ['vite', 'cross-env DEBUG=1 pnpm client', 'patched', 'a.mjs'],
    ['vite', 'concurrently npm:client npm:api', 'patched', 'a.mjs'],
    ['vite', 'npm-run-all --parallel "client*" api', 'patched', 'a.mjs'],
    ['vite', 'run-p "cl*nt" api', 'manual-required', undefined],
    ['vite', 'run-p "client -- --config b.mjs"', 'manual-required', undefined],
    ['vite', 'concurrently "npm:client -- --config b.mjs"', 'manual-required', undefined],
    ['vite', 'concurrently "vite" "npm run client"', 'manual-required', undefined],
    ['vite', 'npm run client -- --config b.mjs', 'manual-required', undefined],
    ['vite', 'pnpm --filter web dev', 'manual-required', undefined],
    ['vite', 'npm run api && npm run loop && vite', 'created', 'vite.config.js'],
    ['vite', 'npm run client frontend', 'manual-required', undefined],
    ['vite', 'cd frontend && npm run client', 'manual-required', undefined],
    ['vite', 'npm run vite', 'patched', 'b.mjs'],
    ['vite', 'run-p vite api', 'patched', 'b.mjs'],
    ['vite', 'pnpm exec vite', 'created', 'vite.config.js'],
    ['vite', 'concurrently "node api.js" "vite --config frontend/vite.js"', 'patched', 'frontend/vite.js'],
    ['vite', 'vite -- --config a.mjs', 'manual-required', undefined],
    ['vite', 'concurrently npm:client "vite"', 'manual-required', undefined],
    ['vite', 'concurrently npm:api "vite"', 'created', 'vite.config.js'],
    ['vite', 'concurrently "npm:client frontend"', 'manual-required', undefined],
    // A package tool can start the program in another folder, or keep its flags.
    ['vite', 'npm exec -- vite --config a.mjs', 'patched', 'a.mjs'],
    ['vite', 'npm exec vite --config a.mjs', 'manual-required', undefined],
    ['vite', 'npm --workspace frontend exec -- vite --config a.mjs', 'manual-required', undefined],
    ['vite', 'npx -y vite --config a.mjs', 'patched', 'a.mjs'],
    ['vite', 'npx --workspace frontend vite --config a.mjs', 'manual-required', undefined],
    ['vite', 'npx concurrently -k "vite"', 'created', 'vite.config.js'],
    ['vite', 'npx cross-env DEBUG=1 vite --config a.mjs', 'patched', 'a.mjs'],
    ['vite', 'pnpm exec --filter frontend vite --config a.mjs', 'manual-required', undefined],
    ['vite', 'npm --workspace frontend exec -- npx vite', 'manual-required', undefined],
    ['vite', 'yarn workspace frontend exec vite', 'manual-required', undefined],
    ['vite', 'bunx --bun vite --config a.mjs', 'patched', 'a.mjs'],
    ['vite', 'pushd frontend && vite', 'manual-required', undefined],
    ['vite', 'chdir frontend && vite', 'manual-required', undefined],
    ['vite', 'cd frontend && concurrently "vite --config a.mjs" "node api.js"', 'manual-required', undefined],
    ['vite', 'cd frontend && concurrently npm:client "node api.js"', 'manual-required', undefined],
    ['vite', 'env -C frontend npx vite --config a.mjs', 'manual-required', undefined],
    ['vite', 'env -Cfrontend vite --config a.mjs', 'manual-required', undefined],
    ['vite', 'env --chdir=frontend npm run client', 'manual-required', undefined],
    ['vite', 'nodemon --cwd frontend --exec "vite --config a.mjs"', 'manual-required', undefined],
    ['vite', 'make -C lib && vite --config a.mjs', 'patched', 'a.mjs'],
    // These run on Vite, but not with the default config of the project.
    ['vite', 'electron-vite dev', 'manual-required', undefined],
    ['vite', 'pnpm exec electron-vite@latest dev', 'manual-required', undefined],
    ['vite', 'vitepress dev docs', 'manual-required', undefined],
    ['vite', 'vitepress dev docs & vite --config a.mjs', 'patched', 'a.mjs'],
    // The flags of npx and npm also apply to a command in quotes.
    ['vite', 'npx --workspace web -c "vite --config a.mjs"', 'manual-required', undefined],
    ['vite', 'pnpm -r exec concurrently "vite --config a.mjs"', 'manual-required', undefined],
    ['vite', 'npx concurrently -k "vite --config a.mjs" "node api.js"', 'patched', 'a.mjs'],
    // A label for the log lines, not a folder.
    ['vite', 'concurrently --prefix "[{name}]" "vite --config a.mjs" "node api.js"', 'patched', 'a.mjs'],
    ['vite', 'npx vite@latest --config a.mjs', 'patched', 'a.mjs'],
    ['vite', 'pnpm dlx vite@8.4.2 --config a.mjs', 'patched', 'a.mjs'],
    ['astro', 'npx astro@latest dev --config a.mjs', 'patched', 'a.mjs'],
    // Nothing here is a known server, so the flag can name the config of one.
    ['vite', 'node node_modules/vite/dist/node/cli.js --config a.mjs', 'manual-required', undefined],
    ['vite', 'other-server --config=a.mjs', 'manual-required', undefined],
    ['astro', 'other-server --root frontend', 'manual-required', undefined],
    ['vite', 'tailwindcss --config tw.js --watch & vite', 'created', 'vite.config.js'],
  ])('%s: "%s" is %s (%s)', async (kind, dev, status, file) => {
    const dir = makeTempProject('glide-setup-dev-command-');
    const source = 'export default { plugins: [], vite: { plugins: [] } };\n';
    const configs = ['a.mjs', 'b.mjs', 'frontend/a.mjs', 'frontend/vite.js', `frontend/${kind}.config.mjs`];
    for (const folder of ['frontend', 'empty']) fs.mkdirSync(path.join(dir, folder));
    for (const config of configs) fs.writeFileSync(path.join(dir, config), source);
    fs.writeFileSync(path.join(dir, 'package.json'), JSON.stringify({
      name: 'demo-dev-command', type: 'module',
      // Only a script that dev runs counts, so the unclear one is never read.
      scripts: { dev, client: 'vite --config a.mjs', api: 'node api.js', loop: 'npm run dev', vite: 'vite --config b.mjs', unused: 'cd x && vite --config b.mjs' },
      devDependencies: { [kind]: '^8.0.0', '@srivarsank/glide': '^3.2.1' },
    }));
    const { config } = await setupProject({ project: dir });
    expect([config.status, config.file]).toEqual([status, file]);
    const changed = configs.filter(name => fs.readFileSync(path.join(dir, name), 'utf8') !== source);
    expect(changed).toEqual(status === 'patched' ? [file] : []);
  });

  test('reports a root folder that it cannot inspect', async () => {
    const dir = makeTempProject('glide-setup-denied-');
    fs.writeFileSync(path.join(dir, 'package.json'), JSON.stringify({ name: 'demo-denied', scripts: { dev: 'vite private/frontend' }, devDependencies: { vite: '^8.0.0' } }));
    const stat = fs.statSync;
    const spy = vi.spyOn(fs.default, 'statSync').mockImplementation(((target: fs.PathLike, options?: fs.StatSyncOptions) => {
      if (String(target).endsWith('frontend')) throw Object.assign(new Error('EACCES: permission denied'), { code: 'EACCES' });
      return stat(target, options);
    }) as typeof fs.statSync);
    syncBuiltinESMExports();
    try {
      const res = await setupProject({ project: dir, runInstall: async () => {} });
      expect(res).toMatchObject({ ok: false, install: { status: 'installed' }, config: { status: 'failed', error: expect.stringContaining('EACCES') } });
    } finally {
      spy.mockRestore();
      syncBuiltinESMExports();
    }
  });

  test.each([
    // Babel ends a node before its parenthesis, so an insert there makes a comma expression that drops the plugin.
    ['a last plugin in parentheses', 'export default { plugins: [react(), (isDev && legacy())] };'],
    ['a last plugin in parentheses, over several lines', 'export default {\n  plugins: [\n    react(),\n    (legacy() as any)\n  ],\n};'],
    ['a local config with the name of an outer one', 'const config = { plugins: [] };\nexport default defineConfig(() => { const config = { plugins: [b()] }; return config; });'],
    ['a local config in a nested block', 'const config = { plugins: [] };\nexport default function () { try { const config = { plugins: [b()] }; return config; } catch {} }'],
    ['a local config in a switch case', 'const config = { plugins: [] };\nexport default defineConfig(({ mode }) => { switch (mode) { default: const config = { plugins: [b()] }; return config; } });'],
    ['a loop variable with the name of an outer config', 'const config = { plugins: [] };\nexport default defineConfig(() => { for (const config of list) return config; });'],
    ['a catch parameter with the name of an outer config', 'const config = { plugins: [] };\nexport default defineConfig(() => { try { load(); } catch (config) { return config; } });'],
    ['a local function with the name of an outer config', 'const config = { plugins: [] };\nexport default defineConfig(() => { function config() {} return config; });'],
    ['a parameter with the name of an outer config', 'const config = { plugins: [] };\nexport default defineConfig((config) => config);'],
    ['local plugins with the name of outer ones', "import { glideSourceStamping } from '@srivarsank/glide/vite-plugin';\nconst plugins = [glideSourceStamping()];\nexport default defineConfig(() => { const plugins = [b()]; return { plugins }; });"],
    ['Glide from a top-level import()', "const { glideSourceStamping } = await import('@srivarsank/glide/vite-plugin');\nexport default { plugins: [glideSourceStamping()] };"],
    ['Glide from an import() in the config function', "export default async () => { const { glideSourceStamping } = await import('@srivarsank/glide/vite-plugin'); return { plugins: [glideSourceStamping()] }; };"],
    ['Glide from an import() in the plugins', "export default { plugins: [import('@srivarsank/glide/vite-plugin').then(m => m.glideSourceStamping())] };"],
    ['Glide from an inline require()', "export default { plugins: [require('@srivarsank/glide/vite-plugin').glideSourceStamping()] };"],
    ['a second Glide next to a require()', "const glide = require('@srivarsank/glide/vite-plugin');\nexport default { plugins: [import('@srivarsank/glide/vite-plugin').then(m => m.glideSourceStamping())] };"],
    ['a list with Glide spread into an object', "import { glideSourceStamping } from '@srivarsank/glide/vite-plugin';\nexport default { plugins: [{ name: 'own', ...[glideSourceStamping()] }] };"],
    ['a variable with such a list spread into an object', "import { glideSourceStamping } from '@srivarsank/glide/vite-plugin';\nconst list = [glideSourceStamping()];\nexport default { plugins: [{ name: 'own', ...list }] };"],
    ['Glide behind a function when both imports exist', "import { glideSourceStamping } from '@srivarsank/glide/vite-plugin';\nimport * as glide from '@srivarsank/glide/vite-plugin';\nconst own = () => glide.glideSourceStamping();\nexport default { plugins: [a(), own()] };"],
    ['a variable with the name of the Glide import', "const glideSourceStamping = () => a();\nexport default { plugins: [glideSourceStamping()] };"],
    ['another import with the name of the Glide import', "import glideSourceStamping from './own';\nexport default { plugins: [glideSourceStamping()] };"],
    ['a variable with that name in the config function', "export default () => { const glideSourceStamping = a(); return { plugins: [glideSourceStamping] }; };"],
    ['a local variable that hides the Glide import', "import { glideSourceStamping } from '@srivarsank/glide/vite-plugin';\nexport default () => { const glideSourceStamping = a(); return { plugins: [a()] }; };"],
    ['Glide in a list that is filled later', "import { glideSourceStamping } from '@srivarsank/glide/vite-plugin';\nconst own = [a()];\nown.push(glideSourceStamping());\nexport default { plugins: [...[own].flat()] };"],
    ['a local function that hides the Glide import', "import { glideSourceStamping } from '@srivarsank/glide/vite-plugin';\nexport default () => { const glideSourceStamping = () => a(); return { plugins: [glideSourceStamping()] }; };"],
    ['Glide behind a local function', "import { glideSourceStamping } from '@srivarsank/glide/vite-plugin';\nconst own = () => [glideSourceStamping()];\nexport default { plugins: [a(), ...own()] };"],
    ['Glide behind two local functions', "import { glideSourceStamping } from '@srivarsank/glide/vite-plugin';\nconst one = () => glideSourceStamping();\nfunction all() { return [one()]; }\nexport default { plugins: [a(), ...all()] };"],
    ['Glide in a helper call', "import { glideSourceStamping } from '@srivarsank/glide/vite-plugin';\nexport default { plugins: [a(), serveOnly(glideSourceStamping())] };"],
    ['Glide in a local object', "import { glideSourceStamping } from '@srivarsank/glide/vite-plugin';\nconst own = { list: [glideSourceStamping()] };\nexport default { plugins: [a(), ...own.list] };"],
    ['Glide behind a function of a namespace import', "import * as glide from '@srivarsank/glide/vite-plugin';\nconst own = () => glide.glideSourceStamping();\nexport default { plugins: [a(), own()] };"],
    ['local plugins that can hold Glide', "import { glideSourceStamping } from '@srivarsank/glide/vite-plugin';\nexport default defineConfig(() => { const own = [glideSourceStamping()]; return { plugins: [...own] }; });"],
  ])('leaves a config alone that has %s', (_name, source) => {
    expect(patchConfigSource(source, { kind: 'vite', syntax: 'esm' }).status).toBe('manual-required');
  });

  test.each([
    ['a nested function', 'function log() { const config = 1; }'],
    ['a loop', 'for (const config of list) use(config);'],
    ['a catch', 'try { load(); } catch (config) { warn(config); }'],
    ['a nested block', 'if (mode) { const config = 1; }'],
  ])('patches an outer config when only %s reuses its name', (_name, statement) => {
    const result = patchConfigSource(`const config = { plugins: [a()] };\nexport default defineConfig(({ mode }) => { ${statement} return config; });`, { kind: 'vite', syntax: 'esm' });
    expect(result).toMatchObject({ status: 'patched', code: expect.stringContaining('[a(), glideSourceStamping()]') });
  });

  test.each([
    ['two names for the import', "import { glideSourceStamping as one, glideSourceStamping as two } from '@srivarsank/glide/vite-plugin';\nexport default { plugins: [one()] };"],
    ['the name reused in another function', "import { glideSourceStamping } from '@srivarsank/glide/vite-plugin';\nconst same = (glideSourceStamping) => glideSourceStamping;\nexport default { plugins: [glideSourceStamping()] };"],
  ])('sees Glide in a config with %s', (_name, source) => {
    expect(patchConfigSource(source, { kind: 'vite', syntax: 'esm' })).toEqual({ status: 'already-configured' });
    const astro = source.replace(/plugins: \[.*?\]/, 'vite: { $& }');
    expect(patchConfigSource(astro, { kind: 'astro', syntax: 'esm' })).toEqual({ status: 'already-configured' });
  });

  test('adds Glide when only another function uses its name', () => {
    const source = "export default { plugins: [] };\nfunction other() { const glideSourceStamping = 1; return {}; }";
    expect(patchConfigSource(source, { kind: 'vite', syntax: 'esm' }).status).toBe('patched');
  });

  test.each([
    ['already-configured', '[a(), { ...glideSourceStamping(), enforce: "pre" }]'],
    ['patched', '[a(), own()]'],
    ['patched', '[a({ exclude: ["@srivarsank/glide/vite-plugin"] })]'],
  ])('is %s with the plugins %s', (status, plugins) => {
    const source = `import { glideSourceStamping } from '@srivarsank/glide/vite-plugin';\nconst unused = () => glideSourceStamping();\nconst own = () => own.list ?? a();\nexport default { plugins: ${plugins} };`;
    expect(patchConfigSource(source, { kind: 'vite', syntax: 'esm' }).status).toBe(status);
  });

  test('leaves a config alone that is declared twice', () => {
    const source = 'if (a) { var config = { plugins: [] }; } else { var config = { plugins: [b()] }; }\nexport default config;';
    expect(patchConfigSource(source, { kind: 'vite', syntax: 'esm' }).status).toBe('manual-required');
  });

  test('does not take an outer Astro vite block for the local one', () => {
    const source = "import { glideSourceStamping } from '@srivarsank/glide/vite-plugin';\nconst vite = { plugins: [glideSourceStamping()] };\nexport default defineConfig(() => { const vite = {}; return { vite }; });";
    expect(patchConfigSource(source, { kind: 'astro', syntax: 'esm' }).status).toBe('manual-required');
  });

  test('reads the dev script after the install, which can take minutes', async () => {
    const dir = makeTempProject('glide-setup-late-dev-');
    const writeDev = (dev: string) => fs.writeFileSync(path.join(dir, 'package.json'), JSON.stringify({ name: 'demo-late', scripts: { dev }, devDependencies: { vite: '^8.0.0' } }));
    for (const name of ['a.mjs', 'b.mjs']) fs.writeFileSync(path.join(dir, name), 'export default { plugins: [] };\n');
    writeDev('vite --config a.mjs');
    const res = await setupProject({ project: dir, runInstall: async () => writeDev('vite --config b.mjs') });
    expect(res.config).toEqual({ status: 'patched', file: 'b.mjs' });
  });

  test('reports a folder that stands where a skill file or the Cursor rule belongs', async () => {
    const dir = makeTempProject('glide-setup-folder-entry-');
    fs.writeFileSync(path.join(dir, 'package.json'), JSON.stringify({ name: 'demo-next', dependencies: { next: '^16.0.0' } }));
    const rule = path.join(dir, '.cursor', 'rules', 'glide.mdc');
    const skill = path.join(dir, '.agents', 'skills', 'glide');
    for (const folder of [rule, path.join(skill, 'SKILL.md')]) fs.mkdirSync(folder, { recursive: true });
    fs.writeFileSync(path.join(dir, '.cursor', 'rules', 'team.mdc'), 'team rule');

    const res = await setupProject({ project: dir, skills: true });
    expect(res.ok).toBe(false);
    expect(res.ai?.skills.unfinishedFolders).toEqual(['.agents/skills/glide', '.cursor/rules/glide.mdc']);

    // Following the printed advice for each path repairs both and leaves the team's own rule alone.
    for (const [index, folder] of res.ai!.skills.unfinishedFolders!.entries()) fs.renameSync(path.join(dir, folder), path.join(dir, `moved-${index}`));
    expect((await setupProject({ project: dir, skills: true })).ok).toBe(true);
    expect(fs.statSync(rule).isFile() && fs.statSync(path.join(skill, 'SKILL.md')).isFile()).toBe(true);
    expect(fs.readFileSync(path.join(dir, '.cursor', 'rules', 'team.mdc'), 'utf8')).toBe('team rule');
  });

  test('keeps a Cursor rule that appears while setup installs the skills', async () => {
    const dir = makeTempProject('glide-setup-cursor-race-');
    fs.writeFileSync(path.join(dir, 'package.json'), JSON.stringify({ name: 'demo-next', dependencies: { next: '^16.0.0' } }));
    fs.mkdirSync(path.join(dir, '.cursor'));
    const rule = path.join(dir, '.cursor', 'rules', 'glide.mdc');
    const mkdir = fs.mkdirSync;
    const spy = vi.spyOn(fs.default, 'mkdirSync').mockImplementation(((target: fs.PathLike, options?: fs.MakeDirectoryOptions) => {
      const made = mkdir(target, options);
      if (path.resolve(String(target)) === path.dirname(rule)) fs.writeFileSync(rule, 'team rule');
      return made;
    }) as typeof fs.mkdirSync);
    syncBuiltinESMExports();
    try {
      const res = await setupProject({ project: dir, skills: true });
      expect(fs.readFileSync(rule, 'utf8')).toBe('team rule');
      expect(res.ai?.skills.skippedFiles).toContain('.cursor/rules/glide.mdc');
    } finally {
      spy.mockRestore();
      syncBuiltinESMExports();
    }
  });

  test('reports a Cursor rule that it cannot write', async () => {
    const dir = makeTempProject('glide-setup-cursor-blocked-');
    fs.writeFileSync(path.join(dir, 'package.json'), JSON.stringify({ name: 'demo-next', dependencies: { next: '^16.0.0' } }));
    fs.mkdirSync(path.join(dir, '.cursor'));
    fs.writeFileSync(path.join(dir, '.cursor', 'rules'), 'a file, so the rules folder cannot exist');
    const res = await setupProject({ project: dir, skills: true });
    expect(res).toMatchObject({ ok: false, ai: { skills: { status: 'failed', error: expect.stringContaining('rules') } } });
  });

  test('reads the module type from the package.json nearest to the config, as Vite does', async () => {
    const source = 'export default { plugins: [] };\n';
    const run = async (rootType: string | undefined, configType: string | undefined) => {
      const dir = makeTempProject('glide-setup-scope-');
      fs.mkdirSync(path.join(dir, 'config', 'dev'), { recursive: true });
      fs.writeFileSync(path.join(dir, 'package.json'), JSON.stringify({
        name: 'demo-scope', type: rootType, scripts: { dev: 'vite --config config/dev/vite.ts' }, devDependencies: { vite: '^8.0.0', '@srivarsank/glide': '^3.2.1' },
      }));
      fs.writeFileSync(path.join(dir, 'config', 'package.json'), JSON.stringify({ type: configType }));
      fs.writeFileSync(path.join(dir, 'config', 'dev', 'vite.ts'), source);
      return (await setupProject({ project: dir })).config.status;
    };
    expect(await run('module', 'commonjs')).toBe('manual-required');
    expect(await run('module', undefined)).toBe('manual-required');
    expect(await run(undefined, 'module')).toBe('patched');
  });

  test('handles Next.js projects without touching next.config and skips mandatory install', async () => {
    const dir = makeTempProject('glide-setup-next-');
    fs.writeFileSync(path.join(dir, 'package.json'), JSON.stringify({
      name: 'demo-next',
      dependencies: { next: '^16.0.0', react: '^19.0.0' },
    }, null, 2));

    const res = await setupProject({ project: dir });
    expect(res.ok).toBe(true);
    expect(res.stack).toBe('next');
    expect(res.install.status).toBe('optional-skipped');
    expect(res.config).toEqual({ status: 'not-needed' });
    expect(res.gitignore).toEqual({ status: 'created', file: '.gitignore' });
    expect(res.nextSteps.join('\n')).toContain('npx @srivarsank/glide 3000');
  });

  test('wires AI skills and MCP configs when --with-ai is passed', async () => {
    const dir = makeTempProject('glide-setup-ai-');
    fs.writeFileSync(path.join(dir, 'package.json'), JSON.stringify({
      name: 'demo-ai',
      dependencies: { next: '^16.0.0', react: '^19.0.0' },
    }, null, 2));
    fs.writeFileSync(path.join(dir, 'CLAUDE.md'), '# Claude\n');

    const dry = await setupProject({ project: dir, dryRun: true, withAi: true });
    expect(dry.ai?.skills.status).toBe('would-install');
    expect(dry.ai?.mcp).toEqual({ status: 'would-install', agents: ['claude'] });
    expect(fs.existsSync(path.join(dir, '.mcp.json'))).toBe(false);

    const real = await setupProject({ project: dir, withAi: true });
    expect(real.ok).toBe(true);
    expect(real.ai?.skills.status).toBe('installed');
    expect(real.ai?.mcp).toEqual({ status: 'installed', agents: ['claude'] });
    expect(fs.existsSync(path.join(dir, '.mcp.json'))).toBe(true);
    expect(fs.existsSync(path.join(dir, '.claude', 'skills', 'glide', 'SKILL.md'))).toBe(true);

    // Existing customized skill folders and custom glide MCP launchers are preserved on re-run instead of wiped.
    const customSkillFile = path.join(dir, '.agents', 'skills', 'glide', 'SKILL.md');
    const customExtraFile = path.join(dir, '.agents', 'skills', 'glide', 'team-notes.md');
    const customMcp = { mcpServers: { glide: { command: 'node', args: ['/pinned/glide.js', 'mcp'] } } };
    fs.writeFileSync(customSkillFile, '# Custom Glide Skill\n');
    fs.writeFileSync(customExtraFile, 'keep me\n');
    fs.writeFileSync(path.join(dir, '.mcp.json'), JSON.stringify(customMcp, null, 2));

    const dryRerun = await setupProject({ project: dir, dryRun: true, withAi: true });
    expect(dryRerun.ok).toBe(true);
    expect(dryRerun.ai?.skills.status).toBe('already-installed');
    expect(dryRerun.ai?.mcp).toEqual({ status: 'already-configured', agents: ['claude'], preservedAgents: ['claude'] });

    const rerun = await setupProject({ project: dir, withAi: true });
    expect(rerun.ok).toBe(true);
    expect(rerun.ai?.skills.status).toBe('already-installed');
    expect(rerun.ai?.mcp).toEqual({ status: 'already-configured', agents: ['claude'], preservedAgents: ['claude'] });
    expect(fs.readFileSync(customSkillFile, 'utf8')).toBe('# Custom Glide Skill\n');
    expect(fs.readFileSync(customExtraFile, 'utf8')).toBe('keep me\n');
    expect(JSON.parse(fs.readFileSync(path.join(dir, '.mcp.json'), 'utf8'))).toEqual(customMcp);
  });

  test('preserves skill folders missing SKILL.md, installs into JSONC .vscode/mcp.json, and rejects invalid glide entries', async () => {
    // 1. Existing skill directory without SKILL.md is preserved during setup --with-ai.
    const skillDir = makeTempProject('glide-setup-skill-dir-');
    fs.writeFileSync(path.join(skillDir, 'package.json'), JSON.stringify({ name: 'demo-next', dependencies: { next: '^16.0.0' } }));
    const customDir = path.join(skillDir, '.agents', 'skills', 'glide');
    fs.mkdirSync(customDir, { recursive: true });
    fs.writeFileSync(path.join(customDir, 'team-notes.md'), 'do not wipe\n');

    const skillRes = await setupProject({ project: skillDir, skills: true });
    // Agents cannot use that skill, so a script that checks the exit code has to see it.
    expect(skillRes.ok).toBe(false);
    expect(fs.readFileSync(path.join(customDir, 'team-notes.md'), 'utf8')).toBe('do not wipe\n');
    expect(fs.existsSync(path.join(customDir, 'SKILL.md'))).toBe(false);
    const setupSkill = path.join(skillDir, '.agents', 'skills', 'glide-setup', 'SKILL.md');
    expect(fs.existsSync(setupSkill)).toBe(true);

    // The printed recovery: with the folder moved away, setup installs that skill and keeps the changes in the others.
    fs.writeFileSync(setupSkill, 'customized\n');
    fs.renameSync(customDir, path.join(skillDir, 'moved'));
    expect((await setupProject({ project: skillDir, skills: true })).ok).toBe(true);
    expect(fs.existsSync(path.join(customDir, 'SKILL.md'))).toBe(true);
    expect(fs.readFileSync(setupSkill, 'utf8')).toBe('customized\n');

    // 2. JSONC .vscode/mcp.json with comments and trailing commas gets Glide inserted without losing comments.
    const vscodeDir = makeTempProject('glide-setup-vscode-jsonc-');
    fs.writeFileSync(path.join(vscodeDir, 'package.json'), JSON.stringify({ name: 'demo-next', dependencies: { next: '^16.0.0' } }));
    fs.mkdirSync(path.join(vscodeDir, '.vscode'), { recursive: true });
    const vscodeMcp = path.join(vscodeDir, '.vscode', 'mcp.json');
    fs.writeFileSync(vscodeMcp, [
      '{',
      '  // Team MCP servers',
      '  "servers": {',
      '    "existing": { "type": "stdio", "command": "node", "args": ["tool.js"] }, // keep comment',
      '  },',
      '}',
      '',
    ].join('\n'));

    const dryJsonc = await setupProject({ project: vscodeDir, dryRun: true, mcp: true, mcpAgent: 'vscode' });
    expect(dryJsonc.ok).toBe(true);
    expect(dryJsonc.ai?.mcp).toEqual({ status: 'would-install', agents: ['vscode'] });

    const realJsonc = await setupProject({ project: vscodeDir, mcp: true, mcpAgent: 'vscode' });
    expect(realJsonc.ok).toBe(true);
    expect(realJsonc.ai?.mcp).toEqual({ status: 'installed', agents: ['vscode'] });
    const updatedJsonc = fs.readFileSync(vscodeMcp, 'utf8');
    expect(updatedJsonc).toContain('// Team MCP servers');
    expect(updatedJsonc).toContain('// keep comment');
    expect(updatedJsonc).toContain('"existing"');
    expect(updatedJsonc).toContain('"glide"');

    const rerunJsonc = await setupProject({ project: vscodeDir, mcp: true, mcpAgent: 'vscode' });
    expect(rerunJsonc.ok).toBe(true);
    expect(rerunJsonc.ai?.mcp).toEqual({ status: 'already-configured', agents: ['vscode'], preservedAgents: ['vscode'] });

    // 3. Invalid glide entry (`null`) fails in both dry-run and real run while preserving the file.
    const invalidDir = makeTempProject('glide-setup-invalid-glide-entry-');
    fs.writeFileSync(path.join(invalidDir, 'package.json'), JSON.stringify({ name: 'demo-next', dependencies: { next: '^16.0.0' } }));
    const invalidMcpPath = path.join(invalidDir, '.mcp.json');
    const invalidMcpRaw = '{"mcpServers":{"glide":null}}\n';
    fs.writeFileSync(invalidMcpPath, invalidMcpRaw);

    const dryInvalid = await setupProject({ project: invalidDir, dryRun: true, mcp: true, mcpAgent: 'claude' });
    expect(dryInvalid.ok).toBe(false);
    expect(dryInvalid.ai?.mcp.status).toBe('failed');

    const realInvalid = await setupProject({ project: invalidDir, mcp: true, mcpAgent: 'claude' });
    expect(realInvalid.ok).toBe(false);
    expect(realInvalid.ai?.mcp.status).toBe('failed');
    expect(realInvalid.ai?.mcp.errors?.[0]).toContain('invalid "mcpServers.glide"');
    expect(fs.readFileSync(invalidMcpPath, 'utf8')).toBe(invalidMcpRaw);
  });

  test('returns structured JSON on CLI argument errors and filesystem failures without unhandled rejects', async () => {
    const dir = makeTempProject('glide-setup-json-errors-');
    fs.writeFileSync(path.join(dir, 'package.json'), JSON.stringify({ name: 'demo-next', dependencies: { next: '^16.0.0' } }));
    // Regular file at `.cursor` blocks creating `.cursor/mcp.json`.
    fs.writeFileSync(path.join(dir, '.cursor'), 'not a directory\n');

    const log = vi.spyOn(console, 'log').mockImplementation(() => {});
    const err = vi.spyOn(console, 'error').mockImplementation(() => {});
    const exit = vi.spyOn(process, 'exit').mockImplementation((() => undefined) as never);
    try {
      await runCli(['setup', '--json', '--mcp', 'bogus', '--project', dir]);
      expect(err).not.toHaveBeenCalled();
      expect(log).toHaveBeenCalledTimes(1);
      const argErr = JSON.parse(log.mock.calls[0][0]);
      expect(argErr.ok).toBe(false);
      expect(argErr.error).toContain('Unknown MCP agent');
      expect(exit).toHaveBeenCalledWith(1);

      log.mockClear();
      err.mockClear();
      exit.mockClear();

      await runCli(['setup', '--mcp', 'cursor', '--json', '--project', dir]);
      expect(err).not.toHaveBeenCalled();
      expect(log).toHaveBeenCalledTimes(1);
      const fsErr = JSON.parse(log.mock.calls[0][0]);
      expect(fsErr.ok).toBe(false);
      expect(fsErr.gitignore).toEqual({ status: 'created', file: '.gitignore' });
      expect(fsErr.ai.mcp.status).toBe('failed');
      expect(fsErr.error).toContain('.cursor');
      expect(exit).toHaveBeenCalledWith(1);
    } finally {
      log.mockRestore();
      err.mockRestore();
      exit.mockRestore();
    }
  });

  test('rejects invalid --mcp agent before installing or mutating files and keeps --with-ai --json stdout pure JSON', async () => {
    const dir = makeTempProject('glide-setup-invalid-mcp-');
    fs.writeFileSync(path.join(dir, 'package.json'), JSON.stringify({
      name: 'demo-vite',
      devDependencies: { vite: '^7.0.0' },
    }));
    const runInstall = vi.fn(async () => {});

    expect(parseSetupArgs(['setup', '--mcp', 'codex'], dir).error).toContain('Unknown MCP agent');
    const bad = await setupProject({ project: dir, mcp: true, mcpAgent: 'codex', runInstall });
    expect(bad.ok).toBe(false);
    expect(bad.gitignore).toEqual({ status: 'skipped', file: '.gitignore' });
    expect(runInstall).not.toHaveBeenCalled();
    expect(fs.existsSync(path.join(dir, 'vite.config.mjs'))).toBe(false);
    expect(fs.existsSync(path.join(dir, '.gitignore'))).toBe(false);

    // Pure JSON output with --with-ai --json (no stray console.log lines from installMcpConfig).
    const nextDir = makeTempProject('glide-setup-json-ai-');
    fs.writeFileSync(path.join(nextDir, 'package.json'), JSON.stringify({ name: 'demo-next', dependencies: { next: '^16.0.0' } }));
    fs.writeFileSync(path.join(nextDir, 'CLAUDE.md'), '# Claude\n');
    const log = vi.spyOn(console, 'log').mockImplementation(() => {});
    try {
      await runCli(['setup', '--with-ai', '--json', '--project', nextDir]);
      expect(log).toHaveBeenCalledTimes(1);
      const parsed = JSON.parse(log.mock.calls[0][0]);
      expect(parsed.ok).toBe(true);
      expect(parsed.ai.mcp.status).toBe('installed');
    } finally {
      log.mockRestore();
    }

    // Broken .mcp.json surfaces MCP failure in formatSetupResult instead of silent exit 1.
    const brokenDir = makeTempProject('glide-setup-broken-mcp-');
    fs.writeFileSync(path.join(brokenDir, 'package.json'), JSON.stringify({ name: 'demo-next', dependencies: { next: '^16.0.0' } }));
    fs.writeFileSync(path.join(brokenDir, '.mcp.json'), '{ invalid json');
    const failedMcp = await setupProject({ project: brokenDir, mcp: true, mcpAgent: 'claude' });
    expect(failedMcp.ok).toBe(false);
    expect(failedMcp.ai?.mcp.status).toBe('failed');
    expect(formatSetupResult(failedMcp, { color: false })).toContain('Failed to configure Glide MCP server');
  });

  test('parses flags, validates Node versions, reports unsupported projects, and prints setup help', async () => {
    expect(isSupportedNodeVersion('22.22.0')).toBe(true);
    expect(isSupportedNodeVersion('v26.12.1')).toBe(true);
    expect(isSupportedNodeVersion('20.19.0')).toBe(false);

    const parsed = parseSetupArgs(['setup', '--dry-run', '--json', '--no-install', '--with-ai', '--project', './app'], '/tmp');
    expect(parsed.dryRun).toBe(true);
    expect(parsed.json).toBe(true);
    expect(parsed.noInstall).toBe(true);
    expect(parsed.withAi).toBe(true);
    expect(parsed.project).toBe(path.resolve('/tmp', './app'));

    const unsupportedDir = makeTempProject('glide-setup-unsupported-');
    fs.writeFileSync(path.join(unsupportedDir, 'package.json'), JSON.stringify({ name: 'plain-node' }));
    const unsupported = await setupProject({ project: unsupportedDir, nodeVersion: '20.10.0' });
    expect(unsupported.ok).toBe(false);
    expect(unsupported.nodeSupported).toBe(false);
    expect(unsupported.stack).toBe('unsupported');
    expect(unsupported.gitignore).toEqual({ status: 'skipped', file: '.gitignore' });
    expect(formatSetupResult(unsupported, { color: false })).toContain('Vite');

    // Duplicate section keys in commented JSONC refuse cleanly in BOTH dry-run and real run without mutating the file.
    const dupJsoncDir = makeTempProject('glide-setup-dup-jsonc-');
    fs.writeFileSync(path.join(dupJsoncDir, 'package.json'), JSON.stringify({ name: 'demo-next', dependencies: { next: '^16.0.0' } }));
    fs.mkdirSync(path.join(dupJsoncDir, '.vscode'), { recursive: true });
    const dupContent = '// duplicate servers\n{\n  "servers": {},\n  "servers": { "other": { "command": "x" } }\n}\n';
    const dupFile = path.join(dupJsoncDir, '.vscode', 'mcp.json');
    fs.writeFileSync(dupFile, dupContent);
    const dupDry = await setupProject({ project: dupJsoncDir, dryRun: true, mcp: true, mcpAgent: 'vscode' });
    expect(dupDry.ok).toBe(false);
    expect(dupDry.ai?.mcp.status).toBe('failed');
    const dupRes = await setupProject({ project: dupJsoncDir, mcp: true, mcpAgent: 'vscode' });
    expect(dupRes.ok).toBe(false);
    expect(dupRes.ai?.mcp.status).toBe('failed');
    expect(fs.readFileSync(dupFile, 'utf8')).toBe(dupContent);

    // Commented JSONC with invalid `"glide": null` points users to manual repair rather than `mcp install`.
    const badJsoncDir = makeTempProject('glide-setup-bad-jsonc-');
    fs.writeFileSync(path.join(badJsoncDir, 'package.json'), JSON.stringify({ name: 'demo-next', dependencies: { next: '^16.0.0' } }));
    fs.mkdirSync(path.join(badJsoncDir, '.vscode'), { recursive: true });
    const badJsoncFile = path.join(badJsoncDir, '.vscode', 'mcp.json');
    const badJsoncRaw = '// team config\n{\n  "servers": {\n    "glide": null,\n  }\n}\n';
    fs.writeFileSync(badJsoncFile, badJsoncRaw);
    const badJsoncRes = await setupProject({ project: badJsoncDir, mcp: true, mcpAgent: 'vscode' });
    expect(badJsoncRes.ok).toBe(false);
    expect(badJsoncRes.ai?.mcp.errors?.[0]).toContain('manually');
    expect(badJsoncRes.ai?.mcp.errors?.[0]).not.toContain('mcp install --agent vscode');
    expect(fs.readFileSync(badJsoncFile, 'utf8')).toBe(badJsoncRaw);

    // Existing CommonJS-loaded Vite configs (without "type": "module" or using .cjs/.cts) require ESM migration
    // instead of writing a static import that Vite's CJS config loader rejects, while .mts/.mjs stay patchable.
    for (const fileName of ['vite.config.ts', 'vite.config.js', 'vite.config.cjs', 'vite.config.cts']) {
      const cjsDir = makeTempProject('glide-setup-cjs-existing-');
      fs.writeFileSync(path.join(cjsDir, 'package.json'), JSON.stringify({
        name: 'demo-cjs',
        devDependencies: { vite: '^5.4.21', '@srivarsank/glide': '^3.2.1' },
      }));
      const before = fileName.endsWith('.cjs') || fileName.endsWith('.cts')
        ? "const { defineConfig } = require('vite');\nmodule.exports = defineConfig({ plugins: [] });\n"
        : "import { defineConfig } from 'vite';\nexport default defineConfig({ plugins: [] });\n";
      const cfgPath = path.join(cjsDir, fileName);
      fs.writeFileSync(cfgPath, before);
      const res = await setupProject({ project: cjsDir });
      expect(res.ok).toBe(false);
      expect(res.config.status).toBe('manual-required');
      if (res.config.status === 'manual-required') {
        expect(res.config.reason).toContain('ESM-only');
        expect(res.config.snippet).toContain("import { glideSourceStamping } from '@srivarsank/glide/vite-plugin';");
      }
      expect(fs.readFileSync(cfgPath, 'utf8')).toBe(before);
    }

    for (const fileName of ['vite.config.mts', 'vite.config.mjs']) {
      const esmDir = makeTempProject('glide-setup-explicit-esm-');
      fs.writeFileSync(path.join(esmDir, 'package.json'), JSON.stringify({
        name: 'demo-explicit-esm',
        devDependencies: { vite: '^5.4.21', '@srivarsank/glide': '^3.2.1' },
      }));
      const cfgPath = path.join(esmDir, fileName);
      fs.writeFileSync(cfgPath, "import { defineConfig } from 'vite';\nexport default defineConfig({ plugins: [] });\n");
      const res = await setupProject({ project: esmDir });
      expect(res.ok).toBe(true);
      expect(res.config).toEqual({ status: 'patched', file: fileName });
      expect(fs.readFileSync(cfgPath, 'utf8')).toContain('glideSourceStamping()');
    }

    // Astro supports ESM-syntax astro.config.js without "type": "module", while CJS astro.config.cjs still requires migration.
    const astroEsmJsDir = makeTempProject('glide-setup-astro-esm-js-');
    fs.writeFileSync(path.join(astroEsmJsDir, 'package.json'), JSON.stringify({
      name: 'demo-astro-esm-js',
      dependencies: { astro: '^6.0.0' },
      devDependencies: { '@srivarsank/glide': '^3.2.1' },
    }));
    const astroEsmJsPath = path.join(astroEsmJsDir, 'astro.config.js');
    fs.writeFileSync(astroEsmJsPath, "import { defineConfig } from 'astro/config';\nexport default defineConfig({});\n");
    const astroEsmJsRes = await setupProject({ project: astroEsmJsDir });
    expect(astroEsmJsRes.ok).toBe(true);
    expect(astroEsmJsRes.config).toEqual({ status: 'patched', file: 'astro.config.js' });
    expect(fs.readFileSync(astroEsmJsPath, 'utf8')).toContain('glideSourceStamping()');

    const astroCjsDir = makeTempProject('glide-setup-astro-cjs-');
    fs.writeFileSync(path.join(astroCjsDir, 'package.json'), JSON.stringify({
      name: 'demo-astro-cjs',
      dependencies: { astro: '^6.0.0' },
      devDependencies: { '@srivarsank/glide': '^3.2.1' },
    }));
    const astroCjsPath = path.join(astroCjsDir, 'astro.config.cjs');
    const astroCjsBefore = 'module.exports = {};\n';
    fs.writeFileSync(astroCjsPath, astroCjsBefore);
    const astroCjsRes = await setupProject({ project: astroCjsDir });
    expect(astroCjsRes.ok).toBe(false);
    expect(astroCjsRes.config.status).toBe('manual-required');
    expect(fs.readFileSync(astroCjsPath, 'utf8')).toBe(astroCjsBefore);

    // Non-force skill install preserves existing empty and user-owned skill directories, reports skipped when
    // existing folders lack SKILL.md, and force install replaces them cleanly.
    const emptySkillProj = makeTempProject('glide-setup-empty-skill-');
    fs.writeFileSync(path.join(emptySkillProj, 'package.json'), JSON.stringify({ name: 'demo-next', dependencies: { next: '^16.0.0' } }));
    for (const skill of ['glide', 'glide-component-segregator', 'glide-setup']) {
      fs.mkdirSync(path.join(emptySkillProj, '.agents', 'skills', skill), { recursive: true });
    }
    const emptyRes = await setupProject({ project: emptySkillProj, skills: true });
    expect(emptyRes.ok).toBe(false);
    expect(emptyRes.ai?.skills.status).toBe('skipped');
    expect(formatSetupResult(emptyRes, { color: false })).toContain('missing SKILL.md');
    expect(formatSetupResult(emptyRes, { color: false })).not.toContain('install-skills');
    expect(fs.readdirSync(path.join(emptySkillProj, '.agents', 'skills', 'glide'))).toEqual([]);

    // An unfinished folder is still named when other skills in the same run are installed.
    fs.rmdirSync(path.join(emptySkillProj, '.agents', 'skills', 'glide-setup'));
    const mixedRes = await setupProject({ project: emptySkillProj, skills: true });
    expect(mixedRes.ai?.skills.status).toBe('installed');
    const mixedText = formatSetupResult(mixedRes, { color: false });
    expect(mixedText).toMatch(/missing SKILL\.md.*: \.agents\/skills\/glide, \.agents\/skills\/glide-component-segregator\./);

    const forcedRes = installSkills(emptySkillProj, { force: true, silent: true });
    expect(forcedRes.installed.length).toBe(3);
    expect(fs.existsSync(path.join(emptySkillProj, '.agents', 'skills', 'glide', 'SKILL.md'))).toBe(true);

    // Missing project root reports an explicit actionable error instead of raw ENOENT from containment checks.
    const missingMcpRoot = path.join(emptySkillProj, 'does-not-exist-project');
    const missingMcpRes = installMcpConfigDetailed(missingMcpRoot, 'claude', { silent: true });
    expect(missingMcpRes.ok).toBe(false);
    expect(missingMcpRes.error).toContain('Project directory does not exist');
    expect(fs.existsSync(missingMcpRoot)).toBe(false);

    // Atomic updates follow symlinks to the shared target so symlinked MCP configs stay linked.
    const symDir = makeTempProject('glide-setup-mcp-symlink-');
    fs.writeFileSync(path.join(symDir, 'package.json'), JSON.stringify({ name: 'demo-next', dependencies: { next: '^16.0.0' } }));
    const sharedMcpTarget = path.join(symDir, 'shared-mcp.json');
    const mcpLink = path.join(symDir, '.mcp.json');
    fs.writeFileSync(sharedMcpTarget, JSON.stringify({ mcpServers: { other: { command: 'node', args: ['a.js'] } } }, null, 2) + '\n');
    let symlinkCreated = false;
    try {
      fs.symlinkSync(sharedMcpTarget, mcpLink);
      symlinkCreated = true;
    } catch {
      // Windows without Developer Mode / symlink privilege skips symlink creation.
    }
    if (symlinkCreated) {
      const symRes = await setupProject({ project: symDir, mcp: true, mcpAgent: 'claude' });
      expect(symRes.ok).toBe(true);
      expect(fs.lstatSync(mcpLink).isSymbolicLink()).toBe(true);
      const updatedTarget = JSON.parse(fs.readFileSync(sharedMcpTarget, 'utf8'));
      expect(updatedTarget.mcpServers.other).toBeDefined();
      expect(updatedTarget.mcpServers.glide).toBeDefined();

      // Setup refuses to follow symlinks that escape the target project directory (config, .gitignore, and MCP).
      const outsideDir = makeTempProject('glide-setup-outside-target-');
      const outsideVite = path.join(outsideDir, 'shared-vite.config.ts');
      const outsideGitignore = path.join(outsideDir, 'shared.gitignore');
      const outsideMcp = path.join(outsideDir, 'shared-mcp.json');
      const viteOriginal = "import { defineConfig } from 'vite';\nexport default defineConfig({ plugins: [] });\n";
      const gitignoreOriginal = 'node_modules\n';
      const mcpOriginal = JSON.stringify({ mcpServers: { external: { command: 'node', args: ['ext.js'] } } }, null, 2) + '\n';
      fs.writeFileSync(outsideVite, viteOriginal);
      fs.writeFileSync(outsideGitignore, gitignoreOriginal);
      fs.writeFileSync(outsideMcp, mcpOriginal);

      const escapeProj = makeTempProject('glide-setup-symlink-escape-');
      fs.writeFileSync(path.join(escapeProj, 'package.json'), JSON.stringify({
        name: 'demo-escape',
        type: 'module',
        devDependencies: { vite: '^7.0.0', '@srivarsank/glide': '^3.2.1' },
      }));
      fs.symlinkSync(outsideVite, path.join(escapeProj, 'vite.config.ts'));
      fs.symlinkSync(outsideGitignore, path.join(escapeProj, '.gitignore'));
      fs.symlinkSync(outsideMcp, path.join(escapeProj, '.mcp.json'));

      const escapeDry = await setupProject({ project: escapeProj, dryRun: true, mcp: true, mcpAgent: 'claude' });
      expect(escapeDry.ok).toBe(false);
      expect(escapeDry.config.status).toBe('failed');
      expect(escapeDry.gitignore.status).toBe('failed');
      expect(escapeDry.ai?.mcp.status).toBe('failed');

      const escapeReal = await setupProject({ project: escapeProj, mcp: true, mcpAgent: 'claude' });
      expect(escapeReal.ok).toBe(false);
      expect(escapeReal.config.status).toBe('failed');
      expect(escapeReal.config.error).toContain('outside the project');
      expect(escapeReal.gitignore.status).toBe('failed');
      expect(escapeReal.gitignore.error).toContain('outside the project');
      expect(escapeReal.ai?.mcp.status).toBe('failed');
      expect(escapeReal.ai?.mcp.errors?.[0]).toContain('outside the project');
      expect(fs.readFileSync(outsideVite, 'utf8')).toBe(viteOriginal);
      expect(fs.readFileSync(outsideGitignore, 'utf8')).toBe(gitignoreOriginal);
      expect(fs.readFileSync(outsideMcp, 'utf8')).toBe(mcpOriginal);

      // Standalone `installMcpConfig` also refuses symlinks that escape the selected project (including VS Code JSONC).
      const outsideVscodeJsonc = path.join(outsideDir, 'shared-vscode-mcp.json');
      const vscodeJsoncOriginal = '// shared workspace launcher\n{\n  "servers": {\n    "other": { "type": "stdio", "command": "node", "args": ["a.js"] },\n  },\n}\n';
      fs.writeFileSync(outsideVscodeJsonc, vscodeJsoncOriginal);
      fs.mkdirSync(path.join(escapeProj, '.vscode'), { recursive: true });
      fs.symlinkSync(outsideVscodeJsonc, path.join(escapeProj, '.vscode', 'mcp.json'));
      const errSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
      try {
        expect(installMcpConfig(escapeProj, 'vscode')).toBe(false);
      } finally {
        errSpy.mockRestore();
      }
      expect(fs.readFileSync(outsideVscodeJsonc, 'utf8')).toBe(vscodeJsoncOriginal);
    }

    // Atomic writes reject concurrent edits and concurrent creates without leaving temp files behind.
    const atomicDir = makeTempProject('glide-atomic-guard-');
    const atomicFile = path.join(atomicDir, 'vite.config.ts');
    fs.writeFileSync(atomicFile, 'export default { original: true };\n');
    expect(() => writeFileAtomic(atomicFile, 'export default { patched: true };\n', { expectedExisting: 'stale snapshot' }))
      .toThrow(/changed on disk/);
    expect(fs.readFileSync(atomicFile, 'utf8')).toBe('export default { original: true };\n');
    expect(() => writeFileAtomic(atomicFile, 'export default { created: true };\n', { expectedExisting: null }))
      .toThrow(/appeared on disk/);
    expect(fs.readFileSync(atomicFile, 'utf8')).toBe('export default { original: true };\n');
    const escapedAtomic = path.join(path.dirname(atomicDir), `${path.basename(atomicDir)}-escaped.txt`);
    expect(() => writeFileAtomic(escapedAtomic, 'blocked\n', { expectedExisting: null, containWithin: atomicDir }))
      .toThrow(/outside the project/);
    expect(fs.existsSync(escapedAtomic)).toBe(false);
    expect(fs.readdirSync(atomicDir).filter(name => name.includes('.glide-tmp-'))).toEqual([]);

    // Existing restrictive MCP config permissions (0600 on POSIX) are preserved across atomic replacement,
    // and newly created MCP configs start with 0600.
    if (process.platform !== 'win32') {
      const permDir = makeTempProject('glide-setup-mcp-perm-');
      fs.writeFileSync(path.join(permDir, 'package.json'), JSON.stringify({ name: 'demo-next', dependencies: { next: '^16.0.0' } }));
      const mcpFile = path.join(permDir, '.mcp.json');
      fs.writeFileSync(mcpFile, JSON.stringify({ mcpServers: { secret: { command: 'node', env: { TOKEN: 'x' } } } }), { mode: 0o600 });
      fs.chmodSync(mcpFile, 0o600);
      const permRes = await setupProject({ project: permDir, mcp: true, mcpAgent: 'claude' });
      expect(permRes.ok).toBe(true);
      expect(fs.statSync(mcpFile).mode & 0o777).toBe(0o600);

      const newMcpRes = await setupProject({ project: permDir, mcp: true, mcpAgent: 'cursor' });
      expect(newMcpRes.ok).toBe(true);
      expect(fs.statSync(path.join(permDir, '.cursor', 'mcp.json')).mode & 0o777).toBe(0o600);

      if (typeof process.getuid === 'function' && process.getuid() !== 0) {
        // Read-only config file inside a writable directory must be refused rather than bypassed via parent rename.
        const roFileDir = makeTempProject('glide-setup-ro-file-');
        fs.writeFileSync(path.join(roFileDir, 'package.json'), JSON.stringify({ name: 'demo-next', dependencies: { next: '^16.0.0' } }));
        const roMcp = path.join(roFileDir, '.mcp.json');
        const roContent = JSON.stringify({ mcpServers: { existing: { command: 'node', args: ['a.js'] } } }) + '\n';
        fs.writeFileSync(roMcp, roContent, { mode: 0o400 });
        fs.chmodSync(roMcp, 0o400);
        try {
          const roRes = await setupProject({ project: roFileDir, mcp: true, mcpAgent: 'claude' });
          expect(roRes.ok).toBe(false);
          expect(fs.readFileSync(roMcp, 'utf8')).toBe(roContent);
        } finally {
          fs.chmodSync(roMcp, 0o600);
        }

        // Writable config file inside a read-only directory fails closed without truncating or modifying the target.
        const roParentProj = makeTempProject('glide-setup-ro-parent-');
        fs.writeFileSync(path.join(roParentProj, 'package.json'), JSON.stringify({ name: 'demo-next', dependencies: { next: '^16.0.0' } }));
        const roDir = path.join(roParentProj, 'locked-dir');
        fs.mkdirSync(roDir);
        const writableTarget = path.join(roDir, 'shared-mcp.json');
        const originalTarget = JSON.stringify({ mcpServers: { existing: { command: 'node', args: ['a.js'] } } }) + '\n';
        fs.writeFileSync(writableTarget, originalTarget, { mode: 0o600 });
        fs.chmodSync(writableTarget, 0o600);
        const linkInProj = path.join(roParentProj, '.mcp.json');
        fs.symlinkSync(writableTarget, linkInProj);
        fs.chmodSync(roDir, 0o555);
        try {
          const roDirRes = await setupProject({ project: roParentProj, mcp: true, mcpAgent: 'claude' });
          expect(roDirRes.ok).toBe(false);
          expect(fs.lstatSync(linkInProj).isSymbolicLink()).toBe(true);
          expect(fs.readFileSync(writableTarget, 'utf8')).toBe(originalTarget);
        } finally {
          fs.chmodSync(roDir, 0o755);
        }
      }
    }

    const log = vi.spyOn(console, 'log').mockImplementation(() => {});
    try {
      await runCli(['setup', '--help']);
      expect(log.mock.calls.flat().join('\n')).toContain('Usage: npx @srivarsank/glide setup');
      log.mockClear();
      await runCli(['--help']);
      expect(log.mock.calls.flat().join('\n')).toContain('glide setup [options]');
    } finally {
      log.mockRestore();
    }
  });
});
