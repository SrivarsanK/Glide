import { afterEach, beforeEach, describe, expect, test } from 'vitest';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { createModuleResolver } from '../../packages/core/src/module-resolve.js';
import { ProjectPaths } from '../../packages/core/src/project-paths.js';

describe('Module Resolver & ProjectPaths Containment', () => {
  let rootParent: string;
  let root: string;
  let outsideDir: string;
  let paths: ProjectPaths;

  beforeEach(() => {
    rootParent = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'glide-modres-')));
    root = path.join(rootParent, 'app');
    outsideDir = path.join(rootParent, 'outside');
    fs.mkdirSync(path.join(root, 'src', 'components'), { recursive: true });
    fs.mkdirSync(outsideDir, { recursive: true });
    fs.writeFileSync(path.join(root, 'package.json'), JSON.stringify({ name: 'test-app' }), 'utf8');
    paths = new ProjectPaths(root);
  });

  afterEach(() => {
    try {
      fs.rmSync(rootParent, { recursive: true, force: true });
    } catch {}
  });

  test('resolves .ts, .mts, .cts, ESM .js -> .ts, literal wildcard captures, and custom tsconfig paths aliases', () => {
    const variantsTs = path.join(root, 'src', 'components', 'button-variants.ts');
    const utilMts = path.join(root, 'src', 'components', 'util.mts');
    const cfgCts = path.join(root, 'src', 'components', 'cfg.cts');
    const esmTs = path.join(root, 'src', 'components', 'tokens.ts');
    const dollarTs = path.join(root, 'src', 'components', '$&item.ts');
    const formsDir = path.join(root, 'src', 'forms');
    const wrongFormsDir = path.join(root, 'src', 'wrong', 'forms');
    fs.mkdirSync(formsDir, { recursive: true });
    fs.mkdirSync(wrongFormsDir, { recursive: true });
    const formsVariantsTs = path.join(formsDir, 'button-variants.ts');
    const wrongVariantsTs = path.join(wrongFormsDir, 'button.ts');
    fs.writeFileSync(variantsTs, 'export const bv = 1;\n', 'utf8');
    fs.writeFileSync(utilMts, 'export const u = 2;\n', 'utf8');
    fs.writeFileSync(cfgCts, 'export const c = 3;\n', 'utf8');
    fs.writeFileSync(esmTs, 'export const tok = 4;\n', 'utf8');
    fs.writeFileSync(dollarTs, 'export const d = 5;\n', 'utf8');
    fs.writeFileSync(formsVariantsTs, 'export const fv = 6;\n', 'utf8');
    fs.writeFileSync(wrongVariantsTs, 'export const wv = 7;\n', 'utf8');
    fs.writeFileSync(
      path.join(root, 'tsconfig.json'),
      JSON.stringify({
        compilerOptions: {
          baseUrl: '.',
          paths: {
            '@ui/*': ['src/components/*'],
            '@ui/*-variants': ['src/wrong/*'],
            '@ui/forms/*': ['src/forms/*'],
          },
        },
      }),
      'utf8',
    );

    const fromFile = path.join(root, 'src', 'components', 'Button.tsx');
    fs.writeFileSync(fromFile, '', 'utf8');

    const resolver = createModuleResolver(root, paths);
    expect(resolver.resolveImport('@ui/button-variants', fromFile)).toEqual({
      kind: 'resolved',
      file: fs.realpathSync.native(variantsTs),
    });
    expect(resolver.resolveImport('@ui/forms/button-variants', fromFile)).toEqual({
      kind: 'resolved',
      file: fs.realpathSync.native(formsVariantsTs),
    });
    expect(resolver.resolveImport('@ui/$&item', fromFile)).toEqual({
      kind: 'resolved',
      file: fs.realpathSync.native(dollarTs),
    });
    expect(resolver.resolveImport('./util.mts', fromFile)).toEqual({
      kind: 'resolved',
      file: fs.realpathSync.native(utilMts),
    });
    expect(resolver.resolveImport('./cfg', fromFile)).toEqual({
      kind: 'resolved',
      file: fs.realpathSync.native(cfgCts),
    });
    expect(resolver.resolveImport('./tokens.js', fromFile)).toEqual({
      kind: 'resolved',
      file: fs.realpathSync.native(esmTs),
    });
  });

  test('resolves named, aliased, default, and multi-hop barrel exports with chainFiles and strictExports', () => {
    const bvFile = path.join(root, 'src', 'components', 'button-variants.ts');
    const reexportFile = path.join(root, 'src', 'components', 'reexport.ts');
    const indexFile = path.join(root, 'src', 'components', 'index.ts');
    const defaultFile = path.join(root, 'src', 'components', 'default-variants.ts');
    const unexportedFile = path.join(root, 'src', 'components', 'private.ts');
    const fromFile = path.join(root, 'src', 'App.tsx');

    fs.writeFileSync(bvFile, 'const base = () => "px-4";\nexport { base as buttonVariants };\n', 'utf8');
    fs.writeFileSync(reexportFile, 'export { buttonVariants as exportedVariants } from "./button-variants";\n', 'utf8');
    fs.writeFileSync(indexFile, 'export { exportedVariants as bv } from "./reexport";\n', 'utf8');
    fs.writeFileSync(defaultFile, 'export default function fallbackVariants() { return "p-2"; }\n', 'utf8');
    fs.writeFileSync(unexportedFile, 'const secretVariants = "hidden";\n', 'utf8');
    fs.writeFileSync(fromFile, '', 'utf8');

    const resolver = createModuleResolver(root, paths);

    const chained = resolver.resolveExport('./components', 'bv', fromFile, { strictExports: true });
    expect(chained).toEqual({
      kind: 'resolved',
      file: fs.realpathSync.native(bvFile),
      exportName: 'buttonVariants',
      line: 1,
      column: 7,
      exportType: 'named',
      chainFiles: [fs.realpathSync.native(indexFile), fs.realpathSync.native(reexportFile)],
    });

    const def = resolver.resolveExport('./components/default-variants', 'default', fromFile, { strictExports: true });
    expect(def).toMatchObject({
      kind: 'resolved',
      file: fs.realpathSync.native(defaultFile),
      exportName: 'default',
      exportType: 'default',
      chainFiles: [],
    });

    expect(resolver.resolveExport('./components/private', 'secretVariants', fromFile, { strictExports: true }))
      .toEqual({ kind: 'not-found', specifier: './components/private' });

    // Without strictExports (component fallback compatibility), local unexported top-level decls still resolve.
    expect(resolver.resolveExport('./components/private', 'secretVariants', fromFile, { strictExports: false }))
      .toMatchObject({ kind: 'resolved', file: fs.realpathSync.native(unexportedFile), exportName: 'secretVariants' });
  });

  test('blocks out-of-root imports, escaping symlinks/junctions, hard links, external packages, and tsconfig extends outside root', () => {
    const outVariants = path.join(outsideDir, 'variants.ts');
    const outTsConfig = path.join(outsideDir, 'tsconfig.outside.json');
    fs.writeFileSync(outVariants, 'export const outsideVariants = "p-4";\n', 'utf8');
    fs.writeFileSync(
      outTsConfig,
      JSON.stringify({ compilerOptions: { paths: { '@evil/*': ['*'] } } }),
      'utf8',
    );
    fs.writeFileSync(
      path.join(root, 'tsconfig.json'),
      JSON.stringify({
        extends: '../outside/tsconfig.outside.json',
        compilerOptions: { baseUrl: '.', paths: { '@bad/*': ['../outside/*'] } },
      }),
      'utf8',
    );

    const linkedAlias = path.join(root, 'src', 'ext-link');
    fs.symlinkSync(outsideDir, linkedAlias, process.platform === 'win32' ? 'junction' : 'dir');

    // Circular junction/symlink inside root must terminate without hanging.
    const cycleA = path.join(root, 'src', 'cycle');
    fs.mkdirSync(cycleA, { recursive: true });
    const cycleSub = path.join(cycleA, 'loop');
    fs.symlinkSync(cycleA, cycleSub, process.platform === 'win32' ? 'junction' : 'dir');
    fs.writeFileSync(path.join(cycleA, 'index.ts'), 'export { loopVar } from "./loop";\n', 'utf8');

    // Hard link targeting another file on disk must be refused (`stat.nlink > 1`).
    const hardTarget = path.join(outsideDir, 'hard-source.ts');
    const hardLink = path.join(root, 'src', 'components', 'hard-variants.ts');
    fs.writeFileSync(hardTarget, 'export const hardVariants = "p-2";\n', 'utf8');
    fs.linkSync(hardTarget, hardLink);

    const fromFile = path.join(root, 'src', 'components', 'Button.tsx');
    fs.writeFileSync(fromFile, '', 'utf8');

    const resolver = createModuleResolver(root, paths);

    expect(resolver.resolveExport('../../../outside/variants', 'outsideVariants', fromFile, { strictExports: true }))
      .toMatchObject({ kind: 'outside-project' });
    expect(resolver.resolveExport('@bad/variants', 'outsideVariants', fromFile, { strictExports: true }))
      .toMatchObject({ kind: 'outside-project' });
    expect(resolver.resolveExport('../ext-link/variants', 'outsideVariants', fromFile, { strictExports: true }))
      .toMatchObject({ kind: 'outside-project' });
    expect(resolver.resolveExport('./hard-variants', 'hardVariants', fromFile, { strictExports: true }))
      .toMatchObject({ kind: 'outside-project' });
    expect(resolver.resolveExport('@acme/ui', 'buttonVariants', fromFile, { strictExports: true }))
      .toEqual({
        kind: 'external-package',
        specifier: '@acme/ui',
        reason: 'Imported from "@acme/ui" (read-only)',
      });
    // Out-of-root extends was ignored rather than loaded: verify in a child config with no local paths override.
    const childRoot = path.join(rootParent, 'child-app');
    fs.mkdirSync(path.join(childRoot, 'src'), { recursive: true });
    fs.writeFileSync(path.join(childRoot, 'package.json'), JSON.stringify({ name: 'child-app' }), 'utf8');
    fs.writeFileSync(path.join(childRoot, 'tsconfig.json'), JSON.stringify({ extends: '../outside/tsconfig.outside.json' }), 'utf8');
    fs.writeFileSync(path.join(childRoot, 'src', 'local.ts'), 'export const ok = 1;\n', 'utf8');
    const childFrom = path.join(childRoot, 'src', 'App.tsx');
    fs.writeFileSync(childFrom, '', 'utf8');
    fs.writeFileSync(outTsConfig, JSON.stringify({ compilerOptions: { paths: { '@evil/*': ['../child-app/src/*'] } } }), 'utf8');
    const childResolver = createModuleResolver(childRoot, new ProjectPaths(childRoot));
    expect(childResolver.resolveImport('@evil/local', childFrom))
      .toMatchObject({ kind: 'external-package', specifier: '@evil/local' });
    // Circular barrel / directory symlink terminates cleanly.
    expect(resolver.resolveExport('../cycle', 'loopVar', fromFile, { strictExports: true }))
      .toEqual({ kind: 'not-found', specifier: './loop' });
  });

  test('gates unconfigured src fallback by default while preserving non-strict barrel fallback and depth-aware export * traversal', () => {
    const uiFile = path.join(root, 'src', 'ui.ts');
    const fromFile = path.join(root, 'src', 'App.tsx');
    fs.writeFileSync(uiFile, 'export const ui = true;\n', 'utf8');
    fs.writeFileSync(fromFile, '', 'utf8');

    const strictResolver = createModuleResolver(root, paths);
    expect(strictResolver.resolveImport('ui', fromFile)).toEqual({
      kind: 'external-package',
      specifier: 'ui',
      reason: 'Imported from "ui" (read-only)',
    });

    const navResolver = createModuleResolver(root, paths, { allowUnconfiguredSrc: true });
    expect(navResolver.resolveImport('ui', fromFile)).toEqual({
      kind: 'resolved',
      file: fs.realpathSync.native(uiFile),
    });

    // Shallow export * branch must still resolve even after a deeper branch exhausts MAX_BARREL_DEPTH on mid.
    const deepDir = path.join(root, 'src', 'deep');
    fs.mkdirSync(deepDir, { recursive: true });
    for (let i = 0; i < 14; i++) {
      fs.writeFileSync(path.join(deepDir, `d${i}.ts`), `export * from "./d${i + 1}";\n`, 'utf8');
    }
    fs.writeFileSync(path.join(deepDir, 'd14.ts'), 'export * from "./mid";\n', 'utf8');
    fs.writeFileSync(path.join(deepDir, 'mid.ts'), 'export * from "./target";\n', 'utf8');
    fs.writeFileSync(path.join(deepDir, 'target.ts'), 'export const found = "ok";\n', 'utf8');
    fs.writeFileSync(path.join(deepDir, 'index.ts'), 'export * from "./d0";\nexport * from "./mid";\n', 'utf8');

    const starResolved = strictResolver.resolveExport('./deep', 'found', fromFile, { strictExports: true });
    expect(starResolved).toMatchObject({
      kind: 'resolved',
      file: fs.realpathSync.native(path.join(deepDir, 'target.ts')),
      exportName: 'found',
      line: 1,
    });

    // Non-strict mode falls back to the local re-export declaration line when a barrel re-exports an external package.
    const extBarrel = path.join(root, 'src', 'ext-barrel.ts');
    fs.writeFileSync(extBarrel, '// line 1\n// line 2\nexport { ExtBtn } from "external-ui";\n', 'utf8');
    expect(strictResolver.resolveExport('./ext-barrel', 'ExtBtn', fromFile, { strictExports: true })).toEqual({
      kind: 'external-package',
      specifier: 'external-ui',
      reason: 'Imported from "external-ui" (read-only)',
    });
    expect(strictResolver.resolveExport('./ext-barrel', 'ExtBtn', fromFile, { strictExports: false })).toMatchObject({
      kind: 'resolved',
      file: fs.realpathSync.native(extBarrel),
      exportName: 'ExtBtn',
      line: 3,
      column: 10,
    });
  });
});
