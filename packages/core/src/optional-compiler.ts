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
  version?: string;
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

/** Raised when an optional framework compiler (`@vue/compiler-sfc` >= 3.5 or `svelte/compiler` v5) is missing or incompatible. */
export class OptionalCompilerError extends Error {
  readonly code = 'UNSUPPORTED_OPERATION';
  readonly compiler: 'vue' | 'svelte';

  constructor(compiler: 'vue' | 'svelte', message: string) {
    super(message);
    this.name = 'OptionalCompilerError';
    this.compiler = compiler;
  }
}

/** Whether `error` indicates a missing or unsupported optional Vue/Svelte compiler prerequisite. */
export function isOptionalCompilerError(error: unknown): error is OptionalCompilerError {
  return error instanceof OptionalCompilerError
    || (error instanceof Error && error.name === 'OptionalCompilerError');
}

interface ResolvedModule {
  mod: unknown;
  version: string | null;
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

function readPackageJsonVersion(req: NodeRequire, pkgJsonSpecifier?: string): string | null {
  if (!pkgJsonSpecifier) return null;
  try {
    const pkgPath = req.resolve(pkgJsonSpecifier);
    const parsed = JSON.parse(fs.readFileSync(pkgPath, 'utf8')) as { version?: unknown };
    return typeof parsed.version === 'string' && parsed.version.trim() ? parsed.version.trim() : null;
  } catch {
    return null;
  }
}

function readExportedVersion(mod: unknown): string | null {
  const exportedVersion = (mod as { version?: unknown } | null)?.version;
  return typeof exportedVersion === 'string' && exportedVersion.trim() ? exportedVersion.trim() : null;
}

function wrapCompilerLoadError(compiler: 'vue' | 'svelte', specifier: string, error: unknown): OptionalCompilerError {
  if (isOptionalCompilerError(error)) return error;
  const detail = error instanceof Error ? error.message : String(error);
  return new OptionalCompilerError(
    compiler,
    `UNSUPPORTED_OPERATION: Failed to load ${specifier} from the project: ${detail}`,
  );
}

function isInstalled(req: NodeRequire, specifier: string): boolean {
  const name = specifier.split('/').slice(0, specifier.startsWith('@') ? 2 : 1).join('/');
  try {
    req.resolve(`${name}/package.json`);
    return true;
  } catch {
    return false;
  }
}

/** Load the compiler that `req` finds, or null when there is none. One that is installed but fails to run is an error. */
function requireCompiler(compiler: 'vue' | 'svelte', req: NodeRequire, specifier: string, pkgVersion: string | null): ResolvedModule | null {
  let entry: string;
  try {
    entry = req.resolve(specifier);
  } catch (error) {
    if (isModuleNotFound(error) && !isInstalled(req, specifier)) return null;
    throw wrapCompilerLoadError(compiler, specifier, error);
  }
  try {
    const mod = req(entry);
    return { mod, version: readExportedVersion(mod) ?? pkgVersion };
  } catch (error) {
    throw wrapCompilerLoadError(compiler, specifier, error);
  }
}

function tryRequireFrom(
  compiler: 'vue' | 'svelte',
  req: NodeRequire,
  specifier: string,
  hostPackages: readonly string[],
  versionCheck?: { pkgJsonSpecifier: string; assertSupported: (version: string | null) => void },
): ResolvedModule | null {
  // Check package.json version before requiring compiler code so incompatible versions are rejected without executing them.
  const directPkgVersion = readPackageJsonVersion(req, versionCheck?.pkgJsonSpecifier);
  if (directPkgVersion !== null) versionCheck?.assertSupported(directPkgVersion);
  const direct = requireCompiler(compiler, req, specifier, directPkgVersion);
  if (direct) return direct;
  // Strict package managers (pnpm) keep transitive compilers beside the framework package, not hoisted at root.
  for (const hostPkg of hostPackages) {
    let hostPkgPath: string;
    try {
      hostPkgPath = req.resolve(hostPkg);
    } catch {
      continue;
    }
    const hostReq = createRequire(hostPkgPath);
    const hostPkgVersion = readPackageJsonVersion(hostReq, versionCheck?.pkgJsonSpecifier);
    if (hostPkgVersion !== null) versionCheck?.assertSupported(hostPkgVersion);
    const hosted = requireCompiler(compiler, hostReq, specifier, hostPkgVersion);
    if (hosted) return hosted;
  }
  return null;
}

function loadOptionalCompiler<T>(
  compiler: 'vue' | 'svelte',
  specifier: string,
  hostPackages: readonly string[],
  validate: (mod: unknown) => mod is T,
  missingMessage: string,
  options: OptionalCompilerOptions = {},
  versionCheck?: { pkgJsonSpecifier: string; assertSupported: (version: string | null) => void },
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
    const loaded = tryRequireFrom(compiler, projectRequire, specifier, hostPackages, versionCheck);
    if (loaded && validate(loaded.mod)) {
      versionCheck?.assertSupported(loaded.version);
      compilerCache.set(key, loaded.mod);
      return loaded.mod;
    }
  }

  if (options.allowFallback !== false) {
    const fallbackKey = `${specifier}\0__own__`;
    if (compilerCache.has(fallbackKey)) return compilerCache.get(fallbackKey) as T;
    const loaded = tryRequireFrom(compiler, ownRequire, specifier, hostPackages, versionCheck);
    if (loaded && validate(loaded.mod)) {
      versionCheck?.assertSupported(loaded.version);
      compilerCache.set(fallbackKey, loaded.mod);
      return loaded.mod;
    }
  }

  throw new OptionalCompilerError(compiler, missingMessage);
}

function parseMajorMinor(version: string | null): [number, number] | null {
  if (!version) return null;
  const match = /^v?(\d+)\.(\d+)/.exec(version.trim());
  if (!match) return null;
  return [Number(match[1]), Number(match[2])];
}

function assertSupportedVueCompilerVersion(version: string | null): void {
  const parsed = parseMajorMinor(version);
  if (!parsed || parsed[0] < 3 || (parsed[0] === 3 && parsed[1] < 5)) {
    const found = version ? ` Found ${version};` : '';
    throw new OptionalCompilerError(
      'vue',
      `UNSUPPORTED_OPERATION: Editing .vue files requires @vue/compiler-sfc 3.5 or newer (Vue 3.5+).${found} Upgrade vue or @vue/compiler-sfc in this project.`,
    );
  }
}

function isVueCompilerSfc(mod: unknown): mod is VueCompilerSfcModule {
  return Boolean(mod) && typeof (mod as VueCompilerSfcModule).parse === 'function';
}

function isSvelteCompiler(mod: unknown): mod is SvelteCompilerModule {
  return Boolean(mod) && typeof (mod as SvelteCompilerModule).parse === 'function';
}

/** Lazily resolve `@vue/compiler-sfc` (>= 3.5) from the user's project (or Glide's fallback) only when touching `.vue` files. */
export function loadVueCompilerSfc(options: OptionalCompilerOptions = {}): VueCompilerSfcModule {
  return loadOptionalCompiler(
    'vue',
    '@vue/compiler-sfc',
    ['vue/package.json', '@vitejs/plugin-vue/package.json', 'nuxt/package.json'],
    isVueCompilerSfc,
    'UNSUPPORTED_OPERATION: Editing .vue files requires @vue/compiler-sfc 3.5 or newer (included with Vue 3.5+). Install vue@^3.5 or @vue/compiler-sfc@^3.5 in this project.',
    options,
    { pkgJsonSpecifier: '@vue/compiler-sfc/package.json', assertSupported: assertSupportedVueCompilerVersion },
  );
}

/** Lazily resolve `svelte/compiler` from the user's project (or Glide's fallback) only when touching `.svelte` files. */
export function loadSvelteCompiler(options: OptionalCompilerOptions = {}): SvelteCompilerModule {
  return loadOptionalCompiler(
    'svelte',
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
