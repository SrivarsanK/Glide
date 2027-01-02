/**
 * Path-gated TypeScript/JavaScript module and export resolution.
 * Supports tsconfig.json paths/extends/references, ESM .js -> .ts mapping,
 * .mts/.cts/.mjs/.cjs extensions, barrel re-exports, and optional ProjectPaths
 * containment enforcement for cross-file symbol resolution.
 */

import * as fs from 'node:fs';
import * as path from 'node:path';
import { parseJsonc } from './jsonc.js';
import type { ProjectPaths } from './project-paths.js';
import { parseTSX } from './tsx-parser.js';

const CANDIDATE_EXTENSIONS = ['.tsx', '.jsx', '.ts', '.js', '.mts', '.cts', '.mjs', '.cjs', '.vue', '.svelte', '.astro'];
const INDEX_FILES = [
  'index.tsx',
  'index.jsx',
  'index.ts',
  'index.js',
  'index.mts',
  'index.cts',
  'index.mjs',
  'index.cjs',
  'index.vue',
  'index.svelte',
  'index.astro',
];

const ESM_TS_MAP: Record<string, string[]> = {
  '.js': ['.tsx', '.ts', '.jsx'],
  '.jsx': ['.tsx'],
  '.mjs': ['.mts', '.tsx', '.ts'],
  '.cjs': ['.cts', '.tsx', '.ts'],
};

const MAX_BARREL_DEPTH = 16;
const MAX_EXTENDS_DEPTH = 16;

export type ImportResolution =
  | { kind: 'resolved'; file: string }
  | { kind: 'external-package'; specifier: string; reason: string }
  | { kind: 'outside-project'; specifier: string; reason: string }
  | { kind: 'not-found'; specifier: string };

export type ModuleResolveStatus =
  | {
      kind: 'resolved';
      file: string;
      exportName: string;
      line: number;
      column: number;
      exportType: 'default' | 'named' | 'sfc';
      /** Canonical paths of intermediate barrel files traversed before reaching `file`. */
      chainFiles: string[];
    }
  | { kind: 'external-package'; specifier: string; reason: string }
  | { kind: 'outside-project'; specifier: string; reason: string }
  | { kind: 'not-found'; specifier: string };

export interface ResolveExportOptions {
  strictExports?: boolean;
  readFile?: (canonicalFile: string) => string | null;
}

interface CreateModuleResolverOptions {
  allowUnconfiguredSrc?: boolean;
}

export interface ModuleResolver {
  /** With `files`, all files of the project, the disk is asked only about other paths. A lookup takes 0.6 ms without them. */
  resolveImport(specifier: string, fromFile: string, files?: ReadonlySet<string>): ImportResolution;
  resolveExport(
    specifier: string,
    importedName: string,
    fromFile: string,
    options?: ResolveExportOptions,
  ): ModuleResolveStatus;
}

interface PathPatternEntry {
  prefix: string;
  suffix: string;
  hasWildcard: boolean;
  baseDir: string;
  targets: string[];
}

interface TsConfigResolution {
  baseUrls: string[];
  paths: PathPatternEntry[];
}

type CandidateCheck =
  | { kind: 'file'; file: string }
  | { kind: 'outside'; isNodeModules: boolean; reason: string };

function safeRealpath(target: string): string {
  try {
    return fs.realpathSync.native(target);
  } catch {
    return path.resolve(target);
  }
}

function isNodeModulesPath(target: string): boolean {
  return /(?:^|[\\/])node_modules(?:[\\/]|$)/i.test(target);
}

function checkCandidateFile(filePath: string, paths?: ProjectPaths): CandidateCheck | null {
  if (!paths) {
    try {
      if (fs.existsSync(filePath) && fs.statSync(filePath).isFile()) {
        return { kind: 'file', file: path.resolve(filePath) };
      }
    } catch {}
    return null;
  }

  let lstat: fs.Stats | undefined;
  try {
    lstat = fs.lstatSync(filePath, { throwIfNoEntry: false });
  } catch {
    return null;
  }
  if (!lstat) return null;
  if (lstat.isDirectory()) return null;

  try {
    const canonical = paths.resolve(filePath, true);
    const stat = fs.statSync(canonical);
    if (!stat.isFile()) return null;
    if (stat.nlink > 1) {
      return { kind: 'outside', isNodeModules: false, reason: 'Hard-linked file is read-only' };
    }
    return { kind: 'file', file: canonical };
  } catch {
    const inNodeModules = isNodeModulesPath(filePath);
    return {
      kind: 'outside',
      isNodeModules: inNodeModules,
      reason: inNodeModules
        ? 'Imported from package dependencies (read-only)'
        : 'Defined outside this project (read-only)',
    };
  }
}

function resolveDirectoryIndices(dirPath: string, paths?: ProjectPaths): CandidateCheck | null {
  for (const idx of INDEX_FILES) {
    const hit = checkCandidateFile(path.join(dirPath, idx), paths);
    if (hit) return hit;
  }
  return null;
}

function resolveFileCandidateStatus(basePath: string, specifier: string, paths?: ProjectPaths): ImportResolution {
  // Exact file match or directory index when path already exists as a directory.
  const exact = checkCandidateFile(basePath, paths);
  if (exact) {
    if (exact.kind === 'file') return { kind: 'resolved', file: exact.file };
    return exact.isNodeModules
      ? { kind: 'external-package', specifier, reason: exact.reason }
      : { kind: 'outside-project', specifier, reason: exact.reason };
  }

  try {
    const lstat = fs.lstatSync(basePath, { throwIfNoEntry: false });
    if (lstat && (lstat.isDirectory() || lstat.isSymbolicLink())) {
      const idxHit = resolveDirectoryIndices(basePath, paths);
      if (idxHit) {
        if (idxHit.kind === 'file') return { kind: 'resolved', file: idxHit.file };
        return idxHit.isNodeModules
          ? { kind: 'external-package', specifier, reason: idxHit.reason }
          : { kind: 'outside-project', specifier, reason: idxHit.reason };
      }
    }
  } catch {}

  // TypeScript ESM imports write `./Button.js` or `./Button.jsx` for `.ts`/`.tsx` sources.
  const extLower = path.extname(basePath).toLowerCase();
  const mappedExts = ESM_TS_MAP[extLower];
  if (mappedExts) {
    const stem = basePath.slice(0, -extLower.length);
    for (const tsExt of mappedExts) {
      const hit = checkCandidateFile(stem + tsExt, paths);
      if (hit) {
        if (hit.kind === 'file') return { kind: 'resolved', file: hit.file };
        return hit.isNodeModules
          ? { kind: 'external-package', specifier, reason: hit.reason }
          : { kind: 'outside-project', specifier, reason: hit.reason };
      }
    }
  }

  for (const ext of CANDIDATE_EXTENSIONS) {
    const hit = checkCandidateFile(basePath + ext, paths);
    if (hit) {
      if (hit.kind === 'file') return { kind: 'resolved', file: hit.file };
      return hit.isNodeModules
        ? { kind: 'external-package', specifier, reason: hit.reason }
        : { kind: 'outside-project', specifier, reason: hit.reason };
    }
  }

  const dirHit = resolveDirectoryIndices(basePath, paths);
  if (dirHit) {
    if (dirHit.kind === 'file') return { kind: 'resolved', file: dirHit.file };
    return dirHit.isNodeModules
      ? { kind: 'external-package', specifier, reason: dirHit.reason }
      : { kind: 'outside-project', specifier, reason: dirHit.reason };
  }

  return { kind: 'not-found', specifier };
}

function readJsoncFile(filePath: string): any | null {
  try {
    if (!fs.existsSync(filePath) || !fs.statSync(filePath).isFile()) return null;
    return parseJsonc(fs.readFileSync(filePath, 'utf-8'));
  } catch {
    return null;
  }
}

function resolveConfigFilePath(candidate: string, paths?: ProjectPaths): string | null {
  const tryFile = (target: string): string | null => {
    const hit = checkCandidateFile(target, paths);
    if (hit?.kind === 'file') return hit.file;
    return null;
  };
  const abs = path.resolve(candidate);
  const direct = tryFile(abs);
  if (direct) return direct;
  try {
    const lstat = fs.lstatSync(abs, { throwIfNoEntry: false });
    if (lstat && (lstat.isDirectory() || lstat.isSymbolicLink())) {
      const nested = tryFile(path.join(abs, 'tsconfig.json'));
      if (nested) return nested;
    }
  } catch {}
  if (!abs.endsWith('.json')) {
    const withJson = tryFile(`${abs}.json`);
    if (withJson) return withJson;
  }
  return null;
}

function collectSingleTsConfig(
  configPath: string,
  seenExtends: Set<string>,
  paths?: ProjectPaths,
  depth = 0,
): { baseUrlDir: string | null; paths: Record<string, string[]> | null; pathsDir: string | null; references: string[] } | null {
  if (depth > MAX_EXTENDS_DEPTH) return null;
  const resolvedPath = resolveConfigFilePath(configPath, paths);
  if (!resolvedPath) return null;
  const canonicalKey = safeRealpath(resolvedPath);
  if (seenExtends.has(canonicalKey)) return null;
  seenExtends.add(canonicalKey);

  const parsed = readJsoncFile(resolvedPath);
  if (!parsed || typeof parsed !== 'object') return null;

  const dir = path.dirname(resolvedPath);
  let baseUrlDir: string | null = null;
  let pathsMap: Record<string, string[]> | null = null;
  let pathsDir: string | null = null;

  const extField = parsed.extends;
  const extList = Array.isArray(extField) ? extField : typeof extField === 'string' ? [extField] : [];
  for (const extEntry of extList) {
    if (typeof extEntry !== 'string' || !extEntry) continue;
    const parent = collectSingleTsConfig(path.resolve(dir, extEntry), seenExtends, paths, depth + 1);
    if (!parent) continue;
    if (parent.baseUrlDir) baseUrlDir = parent.baseUrlDir;
    if (parent.paths) {
      pathsMap = parent.paths;
      pathsDir = parent.pathsDir;
    }
  }

  const co = parsed.compilerOptions;
  if (co && typeof co === 'object') {
    if (typeof co.baseUrl === 'string' && co.baseUrl) {
      baseUrlDir = path.resolve(dir, co.baseUrl);
      if (pathsMap && !co.paths) {
        pathsDir = baseUrlDir;
      }
    }
    if (co.paths && typeof co.paths === 'object' && !Array.isArray(co.paths)) {
      pathsMap = co.paths as Record<string, string[]>;
      pathsDir = baseUrlDir ?? dir;
    }
  }

  const references: string[] = [];
  if (Array.isArray(parsed.references)) {
    for (const ref of parsed.references) {
      if (ref && typeof ref.path === 'string' && ref.path) {
        references.push(path.resolve(dir, ref.path));
      }
    }
  }

  return { baseUrlDir, paths: pathsMap, pathsDir, references };
}

function addConfigResolution(
  collected: ReturnType<typeof collectSingleTsConfig>,
  fallbackDir: string,
  baseUrls: string[],
  entries: PathPatternEntry[],
): void {
  if (!collected) return;
  if (collected.baseUrlDir && !baseUrls.includes(collected.baseUrlDir)) {
    baseUrls.push(collected.baseUrlDir);
  }
  if (collected.paths) {
    const baseDir = collected.pathsDir ?? collected.baseUrlDir ?? fallbackDir;
    for (const [pattern, targets] of Object.entries(collected.paths)) {
      if (!Array.isArray(targets)) continue;
      const validTargets = targets.filter((item): item is string => typeof item === 'string');
      if (!validTargets.length) continue;
      const star = pattern.indexOf('*');
      if (star < 0) {
        entries.push({ prefix: pattern, suffix: '', hasWildcard: false, baseDir, targets: validTargets });
      } else {
        entries.push({
          prefix: pattern.slice(0, star),
          suffix: pattern.slice(star + 1),
          hasWildcard: true,
          baseDir,
          targets: validTargets,
        });
      }
    }
  }
}

function loadTsConfigResolution(projectRoot: string, paths?: ProjectPaths): TsConfigResolution {
  const baseUrls: string[] = [];
  const entries: PathPatternEntry[] = [];
  const rootConfig = ['tsconfig.json', 'jsconfig.json']
    .map(name => path.join(projectRoot, name))
    .find(candidate => checkCandidateFile(candidate, paths)?.kind === 'file');
  if (!rootConfig) return { baseUrls, paths: entries };

  const rootParsed = collectSingleTsConfig(rootConfig, new Set(), paths);
  addConfigResolution(rootParsed, path.dirname(rootConfig), baseUrls, entries);

  if (rootParsed && !rootParsed.paths && rootParsed.references.length) {
    for (const refTarget of rootParsed.references) {
      const refParsed = collectSingleTsConfig(refTarget, new Set(), paths);
      const resolvedRef = resolveConfigFilePath(refTarget, paths);
      addConfigResolution(refParsed, resolvedRef ? path.dirname(resolvedRef) : path.dirname(refTarget), baseUrls, entries);
    }
  }

  // TypeScript matches exact patterns first, then wildcards ordered by prefix length before `*` descending.
  entries.sort((a, b) => {
    if (a.hasWildcard !== b.hasWildcard) return a.hasWildcard ? 1 : -1;
    return b.prefix.length - a.prefix.length;
  });

  return { baseUrls, paths: entries };
}

function resolveImportWithStatus(
  specifier: string,
  fromFile: string,
  projectRoot: string,
  tsConfig?: TsConfigResolution,
  paths?: ProjectPaths,
  allowUnconfiguredSrc = false,
  files?: ReadonlySet<string>,
): ImportResolution {
  const tryBase = (basePath: string): ImportResolution => files?.has(basePath) ? { kind: 'resolved', file: basePath } : resolveFileCandidateStatus(basePath, specifier, paths);

  if (specifier.startsWith('.')) {
    const dir = path.dirname(fromFile);
    return tryBase(path.resolve(dir, specifier));
  }

  if (tsConfig) {
    for (const entry of tsConfig.paths) {
      if (!entry.hasWildcard) {
        if (specifier !== entry.prefix) continue;
        for (const target of entry.targets) {
          const hit = tryBase(path.resolve(entry.baseDir, target));
          if (hit.kind !== 'not-found') return hit;
        }
        continue;
      }
      if (
        specifier.startsWith(entry.prefix)
        && specifier.endsWith(entry.suffix)
        && specifier.length >= entry.prefix.length + entry.suffix.length
      ) {
        const matched = specifier.slice(entry.prefix.length, specifier.length - entry.suffix.length);
        for (const target of entry.targets) {
          const substituted = target.includes('*') ? target.replace('*', () => matched) : target;
          const hit = tryBase(path.resolve(entry.baseDir, substituted));
          if (hit.kind !== 'not-found') return hit;
        }
      }
    }

    for (const baseUrl of tsConfig.baseUrls) {
      const hit = tryBase(path.resolve(baseUrl, specifier));
      if (hit.kind !== 'not-found') return hit;
    }
  }

  // Fallback path alias imports: @/ or ~/
  if (specifier.startsWith('@/') || specifier.startsWith('~/')) {
    const subPath = specifier.slice(2);
    const inSrc = tryBase(path.resolve(projectRoot, 'src', subPath));
    if (inSrc.kind !== 'not-found') return inSrc;
    const inRoot = tryBase(path.resolve(projectRoot, subPath));
    if (inRoot.kind !== 'not-found') return inRoot;
  }

  // Direct relative from src (non-relative baseUrl style)
  if (allowUnconfiguredSrc && !path.isAbsolute(specifier)) {
    const directSrc = tryBase(path.resolve(projectRoot, 'src', specifier));
    if (directSrc.kind !== 'not-found') return directSrc;
  }

  // Any unmatched non-relative non-alias specifier is a bare package import (e.g. node_modules).
  if (!specifier.startsWith('.') && !specifier.startsWith('/') && !specifier.startsWith('@/') && !specifier.startsWith('~/')) {
    return {
      kind: 'external-package',
      specifier,
      reason: `Imported from "${specifier}" (read-only)`,
    };
  }

  return { kind: 'not-found', specifier };
}

function prependChain(status: ModuleResolveStatus, intermediateFile: string): ModuleResolveStatus {
  if (status.kind !== 'resolved' || status.file === intermediateFile || status.chainFiles.includes(intermediateFile)) {
    return status;
  }
  return { ...status, chainFiles: [intermediateFile, ...status.chainFiles] };
}

function resolveExportInFile(
  targetFile: string,
  targetExport: string,
  specifier: string,
  projectRoot: string,
  tsConfig: TsConfigResolution,
  paths: ProjectPaths | undefined,
  options: ResolveExportOptions,
  visited = new Map<string, number>(),
  depth = 0,
  allowUnconfiguredSrc = false,
): ModuleResolveStatus {
  const strict = !!options.strictExports;
  let resolvedTarget = path.resolve(targetFile);
  if (paths) {
    try {
      resolvedTarget = paths.resolve(targetFile, true);
    } catch {
      return isNodeModulesPath(targetFile)
        ? { kind: 'external-package', specifier, reason: `Imported from "${specifier}" (read-only)` }
        : { kind: 'outside-project', specifier, reason: 'Defined outside this project (read-only)' };
    }
  }
  const canonicalVisit = safeRealpath(resolvedTarget);
  const visitKey = `${canonicalVisit}\0${targetExport}`;
  const prevDepth = visited.get(visitKey);
  if (depth > MAX_BARREL_DEPTH || (prevDepth !== undefined && prevDepth <= depth)) {
    return { kind: 'not-found', specifier };
  }
  visited.set(visitKey, depth);

  const ext = path.extname(resolvedTarget).toLowerCase();
  if (ext === '.vue' || ext === '.svelte' || ext === '.astro' || ext === '.html') {
    return (targetExport === 'default' || targetExport === '*')
      ? { kind: 'resolved', file: resolvedTarget, exportName: targetExport, line: 1, column: 1, exportType: 'sfc', chainFiles: [] }
      : { kind: 'not-found', specifier };
  }

  if (targetExport === '*') {
    return { kind: 'resolved', file: resolvedTarget, exportName: '*', line: 1, column: 1, exportType: 'named', chainFiles: [] };
  }

  let code: string | null = options.readFile?.(resolvedTarget) ?? null;
  if (code === null) {
    try {
      code = fs.readFileSync(resolvedTarget, 'utf-8');
    } catch {
      return { kind: 'not-found', specifier };
    }
  }

  let ast: ReturnType<typeof parseTSX>;
  try {
    ast = parseTSX(code, { filePath: resolvedTarget });
  } catch {
    return { kind: 'not-found', specifier };
  }

  const localDecls = new Map<string, { line: number; column: number }>();
  const localImports = new Map<string, { specifier: string; targetExport: string }>();
  const body = (ast.program?.body ?? []) as any[];

  for (const stmt of body) {
    if ((stmt.type === 'FunctionDeclaration' || stmt.type === 'ClassDeclaration') && stmt.id?.name && stmt.loc?.start) {
      if (!localDecls.has(stmt.id.name)) {
        localDecls.set(stmt.id.name, { line: stmt.loc.start.line, column: stmt.loc.start.column + 1 });
      }
    } else if (stmt.type === 'VariableDeclaration') {
      for (const d of stmt.declarations ?? []) {
        if (d.id?.type === 'Identifier' && d.id.name && d.loc?.start && !localDecls.has(d.id.name)) {
          localDecls.set(d.id.name, { line: d.loc.start.line, column: d.loc.start.column + 1 });
        }
      }
    } else if (stmt.type === 'ImportDeclaration' && stmt.importKind !== 'type') {
      const impSpec = stmt.source?.value;
      if (typeof impSpec !== 'string') continue;
      for (const s of stmt.specifiers ?? []) {
        if (s.importKind === 'type' || !s.local?.name) continue;
        if (s.type === 'ImportDefaultSpecifier') {
          localImports.set(s.local.name, { specifier: impSpec, targetExport: 'default' });
        } else if (s.type === 'ImportSpecifier') {
          const importedName = s.imported?.name ?? s.imported?.value ?? s.local.name;
          localImports.set(s.local.name, { specifier: impSpec, targetExport: importedName });
        } else if (s.type === 'ImportNamespaceSpecifier') {
          localImports.set(s.local.name, { specifier: impSpec, targetExport: '*' });
        }
      }
    }
  }

  const followLocalOrImport = (
    localName: string | undefined,
    exportType: 'default' | 'named',
    exportName: string,
    fallbackLoc: { line: number; column: number } | null,
  ): ModuleResolveStatus => {
    if (localName) {
      const declLoc = localDecls.get(localName);
      if (declLoc) {
        return {
          kind: 'resolved',
          file: resolvedTarget,
          exportName,
          line: declLoc.line,
          column: declLoc.column,
          exportType,
          chainFiles: [],
        };
      }
      const imp = localImports.get(localName);
      if (imp) {
        const nextStatus = resolveImportWithStatus(imp.specifier, resolvedTarget, projectRoot, tsConfig, paths, allowUnconfiguredSrc);
        if (nextStatus.kind !== 'resolved') {
          if (!strict && fallbackLoc) {
            return { kind: 'resolved', file: resolvedTarget, exportName, ...fallbackLoc, exportType, chainFiles: [] };
          }
          return nextStatus;
        }
        const resolved = resolveExportInFile(
          nextStatus.file,
          imp.targetExport,
          imp.specifier,
          projectRoot,
          tsConfig,
          paths,
          options,
          visited,
          depth + 1,
          allowUnconfiguredSrc,
        );
        if (resolved.kind === 'resolved') return prependChain(resolved, resolvedTarget);
        if (!strict && fallbackLoc) {
          return { kind: 'resolved', file: resolvedTarget, exportName, ...fallbackLoc, exportType, chainFiles: [] };
        }
        return resolved;
      }
    }
    if (!strict && fallbackLoc) {
      return { kind: 'resolved', file: resolvedTarget, exportName, line: fallbackLoc.line, column: fallbackLoc.column, exportType, chainFiles: [] };
    }
    return { kind: 'not-found', specifier };
  };

  if (targetExport === 'default') {
    for (const stmt of body) {
      if (stmt.type === 'ExportDefaultDeclaration') {
        const decl = stmt.declaration;
        if (!decl) continue;
        if (decl.type === 'Identifier') {
          const loc = (decl.loc ?? stmt.loc)?.start;
          const fallback = loc ? { line: loc.line, column: loc.column + 1 } : null;
          return followLocalOrImport(decl.name, 'default', 'default', fallback);
        }
        const loc = (decl.loc ?? stmt.loc)?.start;
        if (loc) {
          return { kind: 'resolved', file: resolvedTarget, exportName: 'default', line: loc.line, column: loc.column + 1, exportType: 'default', chainFiles: [] };
        }
      } else if (stmt.type === 'ExportNamedDeclaration' && stmt.exportKind !== 'type') {
        for (const s of stmt.specifiers ?? []) {
          if (s.exportKind === 'type') continue;
          const exportedName = s.exported?.name ?? s.exported?.value;
          if (exportedName !== 'default') continue;
          const localName = s.local?.name ?? s.local?.value ?? (s.type === 'ExportDefaultSpecifier' ? 'default' : undefined);
          const loc = s.loc?.start;
          const fallback = loc ? { line: loc.line, column: loc.column + 1 } : null;
          if (stmt.source?.value) {
            const nextStatus = resolveImportWithStatus(stmt.source.value, resolvedTarget, projectRoot, tsConfig, paths, allowUnconfiguredSrc);
            if (nextStatus.kind !== 'resolved') {
              return (!strict && fallback)
                ? { kind: 'resolved', file: resolvedTarget, exportName: 'default', ...fallback, exportType: 'default', chainFiles: [] }
                : nextStatus;
            }
            const nextRes = resolveExportInFile(
              nextStatus.file,
              localName ?? 'default',
              stmt.source.value,
              projectRoot,
              tsConfig,
              paths,
              options,
              visited,
              depth + 1,
              allowUnconfiguredSrc,
            );
            if (nextRes.kind === 'resolved') return prependChain(nextRes, resolvedTarget);
            if (!strict && fallback) {
              return { kind: 'resolved', file: resolvedTarget, exportName: 'default', ...fallback, exportType: 'default', chainFiles: [] };
            }
            return nextRes;
          }
          return followLocalOrImport(localName, 'default', 'default', fallback);
        }
      }
    }
    return { kind: 'not-found', specifier };
  }

  const exportAllSources: string[] = [];

  for (const stmt of body) {
    if (stmt.type === 'ExportNamedDeclaration' && stmt.exportKind !== 'type') {
      const decl = stmt.declaration;
      if (decl) {
        if ((decl.type === 'FunctionDeclaration' || decl.type === 'ClassDeclaration') && decl.id?.name === targetExport) {
          const loc = decl.loc?.start;
          if (loc) return { kind: 'resolved', file: resolvedTarget, exportName: targetExport, line: loc.line, column: loc.column + 1, exportType: 'named', chainFiles: [] };
        } else if (decl.type === 'VariableDeclaration') {
          for (const d of decl.declarations ?? []) {
            if (d.id?.name === targetExport) {
              const loc = d.loc?.start;
              if (loc) return { kind: 'resolved', file: resolvedTarget, exportName: targetExport, line: loc.line, column: loc.column + 1, exportType: 'named', chainFiles: [] };
            }
          }
        }
      }
      for (const s of stmt.specifiers ?? []) {
        if (s.exportKind === 'type') continue;
        const exportedName = s.exported?.name ?? s.exported?.value;
        if (exportedName !== targetExport) continue;
        const loc = s.loc?.start;
        const fallback = loc ? { line: loc.line, column: loc.column + 1 } : null;

        if (stmt.source?.value) {
          const nextStatus = resolveImportWithStatus(stmt.source.value, resolvedTarget, projectRoot, tsConfig, paths, allowUnconfiguredSrc);
          if (nextStatus.kind !== 'resolved') {
            return (!strict && fallback)
              ? { kind: 'resolved', file: resolvedTarget, exportName: targetExport, ...fallback, exportType: 'named', chainFiles: [] }
              : nextStatus;
          }
          if (s.type === 'ExportNamespaceSpecifier') {
            return { kind: 'resolved', file: nextStatus.file, exportName: '*', line: 1, column: 1, exportType: 'named', chainFiles: [resolvedTarget] };
          }
          const localName = s.local?.name ?? s.local?.value ?? (s.type === 'ExportDefaultSpecifier' ? 'default' : targetExport);
          const nextRes = resolveExportInFile(
            nextStatus.file,
            localName,
            stmt.source.value,
            projectRoot,
            tsConfig,
            paths,
            options,
            visited,
            depth + 1,
            allowUnconfiguredSrc,
          );
          if (nextRes.kind === 'resolved') return prependChain(nextRes, resolvedTarget);
          if (!strict && fallback) {
            return { kind: 'resolved', file: resolvedTarget, exportName: targetExport, ...fallback, exportType: 'named', chainFiles: [] };
          }
          return nextRes;
        }

        const localName = s.local?.name ?? targetExport;
        return followLocalOrImport(localName, 'named', targetExport, fallback);
      }
    } else if (stmt.type === 'ExportAllDeclaration' && stmt.exportKind !== 'type' && stmt.source?.value) {
      exportAllSources.push(stmt.source.value);
    }
  }

  let blockedHit: ModuleResolveStatus | null = null;
  for (const sourceSpec of exportAllSources) {
    const nextStatus = resolveImportWithStatus(sourceSpec, resolvedTarget, projectRoot, tsConfig, paths, allowUnconfiguredSrc);
    if (nextStatus.kind !== 'resolved') {
      if (!blockedHit && (nextStatus.kind === 'outside-project' || nextStatus.kind === 'external-package')) {
        blockedHit = nextStatus;
      }
      continue;
    }
    const hit = resolveExportInFile(nextStatus.file, targetExport, sourceSpec, projectRoot, tsConfig, paths, options, visited, depth + 1, allowUnconfiguredSrc);
    if (hit.kind === 'resolved') return prependChain(hit, resolvedTarget);
    if (!blockedHit && (hit.kind === 'outside-project' || hit.kind === 'external-package')) {
      blockedHit = hit;
    }
  }
  if (blockedHit) return blockedHit;

  // Fallback for files declaring a top-level binding matching targetExport without export keyword (disabled in strict mode).
  if (!strict) {
    const declLoc = localDecls.get(targetExport);
    if (declLoc) {
      return { kind: 'resolved', file: resolvedTarget, exportName: targetExport, line: declLoc.line, column: declLoc.column, exportType: 'named', chainFiles: [] };
    }
  }

  return { kind: 'not-found', specifier };
}

/** Create a project-scoped module/export resolver with optional ProjectPaths security enforcement. */
export function createModuleResolver(
  projectRoot: string,
  paths?: ProjectPaths,
  options: CreateModuleResolverOptions = {},
): ModuleResolver {
  const root = paths ? paths.root : path.resolve(projectRoot);
  const allowUnconfiguredSrc = options.allowUnconfiguredSrc ?? false;
  const tsConfig = loadTsConfigResolution(root, paths);

  const resolveImport = (specifier: string, fromFile: string, files?: ReadonlySet<string>): ImportResolution => {
    if (files?.has(fromFile)) return resolveImportWithStatus(specifier, fromFile, root, tsConfig, paths, allowUnconfiguredSrc, files);
    const fromResolved = paths ? (() => { try { return paths.resolve(fromFile, false); } catch { return ''; } })() : path.resolve(fromFile);
    if (paths && !fromResolved) {
      return { kind: 'outside-project', specifier, reason: 'Source file is outside the project' };
    }
    return resolveImportWithStatus(specifier, fromResolved, root, tsConfig, paths, allowUnconfiguredSrc);
  };

  const resolveExport = (
    specifier: string,
    importedName: string,
    fromFile: string,
    exportOptions: ResolveExportOptions = {},
  ): ModuleResolveStatus => {
    const targetStatus = resolveImport(specifier, fromFile);
    if (targetStatus.kind !== 'resolved') return targetStatus;
    return resolveExportInFile(
      targetStatus.file,
      importedName,
      specifier,
      root,
      tsConfig,
      paths,
      exportOptions,
      new Map(),
      0,
      allowUnconfiguredSrc,
    );
  };

  return { resolveImport, resolveExport };
}
