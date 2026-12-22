import * as fs from 'node:fs';
import { createRequire } from 'node:module';
import * as path from 'node:path';

export interface VueSfcParseResult {
  errors: unknown[];
  descriptor: {
    template: {
      content: string;
      lang?: string;
      ast?: { children?: unknown[] };
      loc: { start: { offset: number } };
    } | null;
  };
}

export interface VueCompilerSfcModule {
  parse(source: string): VueSfcParseResult;
}

export interface SvelteCompilerModule {
  parse(source: string, options?: { modern?: boolean }): { fragment?: unknown };
}

export interface OptionalCompilerOptions {
  /** File path or directory inside the target project to resolve compilers from first. */
  resolveFrom?: string;
  /** Fall back to Glide's own module graph when the project has no copy (default: true). */
  allowFallback?: boolean;
}

const ownRequire = createRequire(import.meta.url);
const compilerCache = new Map<string, unknown>();

function isModuleNotFound(error: unknown): boolean {
  const code = (error as NodeJS.ErrnoException | null)?.code;
  return code === 'MODULE_NOT_FOUND' || code === 'ERR_MODULE_NOT_FOUND' || code === 'ERR_PACKAGE_PATH_NOT_EXPORTED';
}

function toDirectory(candidate: string | undefined): string | null {
  if (!candidate) return null;
  const resolved = path.resolve(candidate);
  try {
    return fs.statSync(resolved).isDirectory() ? resolved : path.dirname(resolved);
  } catch {
    const parent = path.dirname(resolved);
    return parent && parent !== resolved ? parent : null;
  }
}

function tryRequireFrom(req: NodeRequire, specifier: string, hostPackages: readonly string[]): unknown | null {
  try {
    return req(specifier);
  } catch (error) {
    if (!isModuleNotFound(error)) throw error;
  }
  // Strict package managers (pnpm) keep transitive compilers beside the framework package, not hoisted at root.
  for (const hostPkg of hostPackages) {
    let hostPkgPath: string;
    try {
      hostPkgPath = req.resolve(hostPkg);
    } catch {
      continue;
    }
    try {
      return createRequire(hostPkgPath)(specifier);
    } catch (error) {
      if (!isModuleNotFound(error)) throw error;
    }
  }
  return null;
}

function loadOptionalCompiler<T>(
  specifier: string,
  hostPackages: readonly string[],
  validate: (mod: unknown) => mod is T,
  missingMessage: string,
  options: OptionalCompilerOptions = {},
): T {
  const bases: string[] = [];
  const fromDir = toDirectory(options.resolveFrom);
  if (fromDir) bases.push(fromDir);
  if (!fromDir || options.allowFallback !== false) {
    const cwdDir = toDirectory(process.cwd());
    if (cwdDir && !bases.includes(cwdDir)) bases.push(cwdDir);
  }

  for (const base of bases) {
    const key = `${specifier}\0${base}`;
    if (compilerCache.has(key)) return compilerCache.get(key) as T;
    const projectRequire = createRequire(path.join(base, '__glide_resolve__.cjs'));
    const loaded = tryRequireFrom(projectRequire, specifier, hostPackages);
    if (loaded && validate(loaded)) {
      compilerCache.set(key, loaded);
      return loaded;
    }
  }

  if (options.allowFallback !== false) {
    const fallbackKey = `${specifier}\0__own__`;
    if (compilerCache.has(fallbackKey)) return compilerCache.get(fallbackKey) as T;
    const loaded = tryRequireFrom(ownRequire, specifier, hostPackages);
    if (loaded && validate(loaded)) {
      compilerCache.set(fallbackKey, loaded);
      return loaded;
    }
  }

  throw new Error(missingMessage);
}

function isVueCompilerSfc(mod: unknown): mod is VueCompilerSfcModule {
  return Boolean(mod) && typeof (mod as VueCompilerSfcModule).parse === 'function';
}

function isSvelteCompiler(mod: unknown): mod is SvelteCompilerModule {
  return Boolean(mod) && typeof (mod as SvelteCompilerModule).parse === 'function';
}

/** Lazily resolve `@vue/compiler-sfc` from the user's project (or Glide's fallback) only when touching `.vue` files. */
export function loadVueCompilerSfc(options: OptionalCompilerOptions = {}): VueCompilerSfcModule {
  return loadOptionalCompiler(
    '@vue/compiler-sfc',
    ['vue/package.json', '@vitejs/plugin-vue/package.json', 'nuxt/package.json'],
    isVueCompilerSfc,
    'UNSUPPORTED_OPERATION: Editing .vue files requires @vue/compiler-sfc (included with Vue 3). Install vue or @vue/compiler-sfc in this project.',
    options,
  );
}

/** Lazily resolve `svelte/compiler` from the user's project (or Glide's fallback) only when touching `.svelte` files. */
export function loadSvelteCompiler(options: OptionalCompilerOptions = {}): SvelteCompilerModule {
  return loadOptionalCompiler(
    'svelte/compiler',
    ['svelte/package.json', '@sveltejs/vite-plugin-svelte/package.json', '@sveltejs/kit/package.json'],
    isSvelteCompiler,
    'UNSUPPORTED_OPERATION: Editing .svelte files requires svelte 5 (svelte/compiler). Install svelte@^5 in this project.',
    options,
  );
}

/** Clear cached optional compiler handles (used by tests). */
export function clearOptionalCompilerCache(): void {
  compilerCache.clear();
}
