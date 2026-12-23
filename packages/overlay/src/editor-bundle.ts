import { createRequire } from 'node:module';
import * as path from 'node:path';
import { fileURLToPath } from 'node:url';

interface EsbuildLike {
  buildSync(options: Record<string, unknown>): {
    outputFiles: Array<{ text: string }>;
  };
}

let cachedScript: string | null = null;

function buildEditorScript(): string {
  const overlayRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
  const repoRoot = path.resolve(overlayRoot, '..', '..');
  const req = createRequire(path.join(repoRoot, 'package.json'));
  const esbuild = req('esbuild') as EsbuildLike;
  const entry = path.join(overlayRoot, 'src', 'editor', 'main.ts');
  const result = esbuild.buildSync({
    entryPoints: [entry],
    bundle: true,
    write: false,
    platform: 'browser',
    target: 'es2022',
    format: 'esm',
    treeShaking: false,
    charset: 'utf8',
    alias: {
      '@srivarsank/core/browser': path.join(repoRoot, 'packages', 'core', 'src', 'browser.ts'),
    },
  });
  const output = result.outputFiles[0]?.text;
  if (!output) {
    throw new Error(`Failed to bundle editor script from ${entry}`);
  }
  return output.replace(/(?<!\\)<\/(script)/gi, '<\\/$1');
}

/**
 * Returns the bundled classic browser script for the Glide editor.
 * During published builds, scripts/build-single-package.js replaces this module with a
 * static pre-bundled string so dist bundles carry zero runtime esbuild dependency.
 * During source-direct Vitest runs, esbuild compiles packages/overlay/src/editor/main.ts
 * on demand and caches it per worker.
 */
export function getEditorScript(): string {
  if (cachedScript === null) {
    cachedScript = buildEditorScript();
  }
  return cachedScript;
}
