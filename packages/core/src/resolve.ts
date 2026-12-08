/**
 * resolve.ts — Component definition resolver for Glide.
 *
 * Traces a component identifier (e.g. "Button" or "Card.Title") back to its
 * original definition coordinates (file, line, column).
 *
 * Resolution precedence:
 *   1. Local definition in current file (function/const/class)
 *   2. Import statement in current file (default, named, or namespace import)
 *      - Traces relative imports (./Button, ../Button)
 *      - Traces aliased imports (@/components/Button, ~/components/Button)
 *      - Resolves target AST to find exact export/declaration line
 *      - Handles Vue SFC, Svelte, and Astro components
 *   3. Project ComponentRegistry fallback (glide-components.json)
 */

import * as fs from 'fs';
import * as path from 'path';
import _traverse from '@babel/traverse';
import { parseTSX } from './tsx-parser.js';
import type { ComponentDefinition } from './types.js';

const traverse = (_traverse as any).default ?? _traverse;

export interface ResolveComponentOptions {
  /** Optional source code of current file (read from disk if omitted) */
  sourceCode?: string;
  /** Absolute or relative path to current file */
  filepath: string;
  /** Name of the component tag, e.g. "Button" or "Header.Title" */
  componentName: string;
  /** Optional project root directory (defaults to directory containing package.json or filepath) */
  projectRoot?: string;
}

const CANDIDATE_EXTENSIONS = ['.tsx', '.jsx', '.ts', '.js', '.vue', '.svelte', '.astro'];
const INDEX_FILES = [
  'index.tsx',
  'index.jsx',
  'index.ts',
  'index.js',
  'index.vue',
  'index.svelte',
  'index.astro'
];

function findProjectRoot(startDir: string): string {
  let cur = path.resolve(startDir);
  while (cur !== path.dirname(cur)) {
    if (fs.existsSync(path.join(cur, 'package.json'))) {
      return cur;
    }
    cur = path.dirname(cur);
  }
  return path.resolve(startDir);
}

const ESM_TS_MAP: Record<string, string[]> = {
  '.js': ['.tsx', '.ts', '.jsx'],
  '.jsx': ['.tsx'],
  '.mjs': ['.mts', '.tsx', '.ts'],
  '.cjs': ['.cts', '.tsx', '.ts'],
};

function isTopLevelDeclaration(p: any): boolean {
  const parent = p.parentPath;
  if (!parent) return false;
  if (p.isVariableDeclarator()) {
    const grand = parent.parentPath;
    return parent.isVariableDeclaration() && !!(grand?.isProgram() || grand?.isExportNamedDeclaration());
  }
  return parent.isProgram() || parent.isExportNamedDeclaration() || parent.isExportDefaultDeclaration();
}

function resolveFileCandidate(basePath: string): string | null {
  if (fs.existsSync(basePath)) {
    try {
      const stat = fs.statSync(basePath);
      if (stat.isFile()) return basePath;
      if (stat.isDirectory()) {
        for (const idx of INDEX_FILES) {
          const idxPath = path.join(basePath, idx);
          if (fs.existsSync(idxPath) && fs.statSync(idxPath).isFile()) {
            return idxPath;
          }
        }
      }
    } catch {}
  }

  // TypeScript ESM imports write `./Button.js` or `./Button.jsx` for `.ts`/`.tsx` sources.
  const extLower = path.extname(basePath).toLowerCase();
  const mappedExts = ESM_TS_MAP[extLower];
  if (mappedExts) {
    const stem = basePath.slice(0, -extLower.length);
    for (const tsExt of mappedExts) {
      const candidate = stem + tsExt;
      if (fs.existsSync(candidate)) {
        try {
          if (fs.statSync(candidate).isFile()) return candidate;
        } catch {}
      }
    }
  }

  for (const ext of CANDIDATE_EXTENSIONS) {
    const withExt = basePath + ext;
    if (fs.existsSync(withExt)) {
      try {
        if (fs.statSync(withExt).isFile()) return withExt;
      } catch {}
    }
  }

  // Directory index check
  for (const idx of INDEX_FILES) {
    const dirIdx = path.join(basePath, idx);
    if (fs.existsSync(dirIdx)) {
      try {
        if (fs.statSync(dirIdx).isFile()) return dirIdx;
      } catch {}
    }
  }

  return null;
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

interface ResolvedExportLocation {
  file: string;
  line: number;
  column: number;
  exportType: 'default' | 'named' | 'sfc';
}

const MAX_BARREL_DEPTH = 16;

function stripJsonCommentsAndTrailingCommas(raw: string): string {
  const src = raw.startsWith('\uFEFF') ? raw.slice(1) : raw;
  let out = '';
  let i = 0;

  while (i < src.length) {
    const ch = src[i];
    if (ch === '"') {
      const start = i++;
      while (i < src.length) {
        if (src[i] === '\\') {
          i += 2;
          continue;
        }
        if (src[i] === '"') {
          i++;
          break;
        }
        i++;
      }
      out += src.slice(start, i);
      continue;
    }
    if (ch === '/' && src[i + 1] === '/') {
      i += 2;
      while (i < src.length && src[i] !== '\n' && src[i] !== '\r') i++;
      continue;
    }
    if (ch === '/' && src[i + 1] === '*') {
      i += 2;
      while (i < src.length && !(src[i] === '*' && src[i + 1] === '/')) {
        if (src[i] === '\n') out += '\n';
        i++;
      }
      if (i < src.length) i += 2;
      continue;
    }
    if (ch === ',') {
      let k = i + 1;
      while (k < src.length) {
        if (/\s/.test(src[k])) { k++; continue; }
        if (src[k] === '/' && src[k + 1] === '/') {
          k += 2;
          while (k < src.length && src[k] !== '\n' && src[k] !== '\r') k++;
          continue;
        }
        if (src[k] === '/' && src[k + 1] === '*') {
          k += 2;
          while (k < src.length && !(src[k] === '*' && src[k + 1] === '/')) k++;
          k += 2;
          continue;
        }
        break;
      }
      if (src[k] === '}' || src[k] === ']') {
        i++;
        continue;
      }
    }
    out += ch;
    i++;
  }

  return out;
}

function readJsoncFile(filePath: string): any | null {
  try {
    if (!fs.existsSync(filePath) || !fs.statSync(filePath).isFile()) return null;
    const raw = fs.readFileSync(filePath, 'utf-8');
    return JSON.parse(stripJsonCommentsAndTrailingCommas(raw));
  } catch {
    return null;
  }
}

function resolveConfigFilePath(candidate: string): string | null {
  const abs = path.resolve(candidate);
  if (fs.existsSync(abs)) {
    try {
      const stat = fs.statSync(abs);
      if (stat.isFile()) return abs;
      if (stat.isDirectory()) {
        const nested = path.join(abs, 'tsconfig.json');
        if (fs.existsSync(nested) && fs.statSync(nested).isFile()) return nested;
      }
    } catch {}
  }
  if (!abs.endsWith('.json')) {
    const withJson = `${abs}.json`;
    if (fs.existsSync(withJson)) {
      try {
        if (fs.statSync(withJson).isFile()) return withJson;
      } catch {}
    }
  }
  return null;
}

function collectSingleTsConfig(
  configPath: string,
  seenExtends: Set<string>,
): { baseUrlDir: string | null; paths: Record<string, string[]> | null; pathsDir: string | null; references: string[] } | null {
  const resolvedPath = resolveConfigFilePath(configPath);
  if (!resolvedPath || seenExtends.has(resolvedPath)) return null;
  seenExtends.add(resolvedPath);

  const parsed = readJsoncFile(resolvedPath);
  if (!parsed || typeof parsed !== 'object') return null;

  const dir = path.dirname(resolvedPath);
  let baseUrlDir: string | null = null;
  let paths: Record<string, string[]> | null = null;
  let pathsDir: string | null = null;

  const extField = parsed.extends;
  const extList = Array.isArray(extField) ? extField : typeof extField === 'string' ? [extField] : [];
  for (const extEntry of extList) {
    if (typeof extEntry !== 'string' || !extEntry) continue;
    const parent = collectSingleTsConfig(path.resolve(dir, extEntry), seenExtends);
    if (!parent) continue;
    if (parent.baseUrlDir) baseUrlDir = parent.baseUrlDir;
    if (parent.paths) {
      paths = parent.paths;
      pathsDir = parent.pathsDir;
    }
  }

  const co = parsed.compilerOptions;
  if (co && typeof co === 'object') {
    if (typeof co.baseUrl === 'string' && co.baseUrl) {
      baseUrlDir = path.resolve(dir, co.baseUrl);
      if (paths && !co.paths) {
        pathsDir = baseUrlDir;
      }
    }
    if (co.paths && typeof co.paths === 'object' && !Array.isArray(co.paths)) {
      paths = co.paths as Record<string, string[]>;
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

  return { baseUrlDir, paths, pathsDir, references };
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

function loadTsConfigResolution(projectRoot: string): TsConfigResolution {
  const baseUrls: string[] = [];
  const entries: PathPatternEntry[] = [];
  const rootConfig = ['tsconfig.json', 'jsconfig.json']
    .map(name => path.join(projectRoot, name))
    .find(candidate => fs.existsSync(candidate));
  if (!rootConfig) return { baseUrls, paths: entries };

  const rootParsed = collectSingleTsConfig(rootConfig, new Set());
  addConfigResolution(rootParsed, path.dirname(rootConfig), baseUrls, entries);

  if (rootParsed && !rootParsed.paths && rootParsed.references.length) {
    for (const refTarget of rootParsed.references) {
      const refParsed = collectSingleTsConfig(refTarget, new Set());
      const resolvedRef = resolveConfigFilePath(refTarget);
      addConfigResolution(refParsed, resolvedRef ? path.dirname(resolvedRef) : path.dirname(refTarget), baseUrls, entries);
    }
  }

  // TypeScript matches exact patterns first, then wildcards ordered by prefix+suffix length descending.
  entries.sort((a, b) => {
    if (a.hasWildcard !== b.hasWildcard) return a.hasWildcard ? 1 : -1;
    return (b.prefix.length + b.suffix.length) - (a.prefix.length + a.suffix.length);
  });

  return { baseUrls, paths: entries };
}

function resolveImportPath(
  specifier: string,
  fromFile: string,
  projectRoot: string,
  tsConfig?: TsConfigResolution,
): string | null {
  // Relative imports
  if (specifier.startsWith('.')) {
    const dir = path.dirname(fromFile);
    return resolveFileCandidate(path.resolve(dir, specifier));
  }

  // Configured tsconfig/jsconfig paths
  if (tsConfig) {
    for (const entry of tsConfig.paths) {
      if (!entry.hasWildcard) {
        if (specifier !== entry.prefix) continue;
        for (const target of entry.targets) {
          const hit = resolveFileCandidate(path.resolve(entry.baseDir, target));
          if (hit) return hit;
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
          const substituted = target.includes('*') ? target.replace('*', matched) : target;
          const hit = resolveFileCandidate(path.resolve(entry.baseDir, substituted));
          if (hit) return hit;
        }
      }
    }

    for (const baseUrl of tsConfig.baseUrls) {
      const hit = resolveFileCandidate(path.resolve(baseUrl, specifier));
      if (hit) return hit;
    }
  }

  // Fallback path alias imports: @/ or ~/
  if (specifier.startsWith('@/') || specifier.startsWith('~/')) {
    const subPath = specifier.slice(2);
    // Try <root>/src/<subPath>
    const inSrc = resolveFileCandidate(path.resolve(projectRoot, 'src', subPath));
    if (inSrc) return inSrc;
    // Try <root>/<subPath>
    const inRoot = resolveFileCandidate(path.resolve(projectRoot, subPath));
    if (inRoot) return inRoot;
  }

  // Try direct relative from src or projectRoot
  const directSrc = resolveFileCandidate(path.resolve(projectRoot, 'src', specifier));
  if (directSrc) return directSrc;

  return null;
}

function resolveExportInFile(
  targetFile: string,
  targetExport: string,
  projectRoot: string,
  tsConfig: TsConfigResolution,
  visited = new Set<string>(),
  depth = 0,
): ResolvedExportLocation | null {
  const resolvedTarget = path.resolve(targetFile);
  const visitKey = `${resolvedTarget}\0${targetExport}`;
  if (depth > MAX_BARREL_DEPTH || visited.has(visitKey)) return null;
  visited.add(visitKey);

  const ext = path.extname(resolvedTarget).toLowerCase();
  if (ext === '.vue' || ext === '.svelte' || ext === '.astro' || ext === '.html') {
    return (targetExport === 'default' || targetExport === '*')
      ? { file: resolvedTarget, line: 1, column: 1, exportType: 'sfc' }
      : null;
  }

  if (targetExport === '*') {
    return { file: resolvedTarget, line: 1, column: 1, exportType: 'named' };
  }

  let code: string;
  try {
    code = fs.readFileSync(resolvedTarget, 'utf-8');
  } catch {
    return null;
  }

  let ast: ReturnType<typeof parseTSX>;
  try {
    ast = parseTSX(code);
  } catch {
    return null;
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
      const specifier = stmt.source?.value;
      if (typeof specifier !== 'string') continue;
      for (const s of stmt.specifiers ?? []) {
        if (s.importKind === 'type' || !s.local?.name) continue;
        if (s.type === 'ImportDefaultSpecifier') {
          localImports.set(s.local.name, { specifier, targetExport: 'default' });
        } else if (s.type === 'ImportSpecifier') {
          const importedName = s.imported?.name ?? s.imported?.value ?? s.local.name;
          localImports.set(s.local.name, { specifier, targetExport: importedName });
        } else if (s.type === 'ImportNamespaceSpecifier') {
          localImports.set(s.local.name, { specifier, targetExport: '*' });
        }
      }
    }
  }

  const followLocalOrImport = (
    localName: string | undefined,
    exportType: 'default' | 'named',
    fallbackLoc: { line: number; column: number } | null,
  ): ResolvedExportLocation | null => {
    if (localName) {
      const declLoc = localDecls.get(localName);
      if (declLoc) {
        return { file: resolvedTarget, line: declLoc.line, column: declLoc.column, exportType };
      }
      const imp = localImports.get(localName);
      if (imp) {
        const nextPath = resolveImportPath(imp.specifier, resolvedTarget, projectRoot, tsConfig);
        if (nextPath) {
          const resolved = resolveExportInFile(nextPath, imp.targetExport, projectRoot, tsConfig, visited, depth + 1);
          if (resolved) return resolved;
        }
      }
    }
    return fallbackLoc ? { file: resolvedTarget, line: fallbackLoc.line, column: fallbackLoc.column, exportType } : null;
  };

  if (targetExport === 'default') {
    for (const stmt of body) {
      if (stmt.type === 'ExportDefaultDeclaration') {
        const decl = stmt.declaration;
        if (!decl) continue;
        if (decl.type === 'Identifier') {
          const loc = (decl.loc ?? stmt.loc)?.start;
          const fallback = loc ? { line: loc.line, column: loc.column + 1 } : null;
          return followLocalOrImport(decl.name, 'default', fallback);
        }
        const loc = (decl.loc ?? stmt.loc)?.start;
        if (loc) {
          return { file: resolvedTarget, line: loc.line, column: loc.column + 1, exportType: 'default' };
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
            const nextPath = resolveImportPath(stmt.source.value, resolvedTarget, projectRoot, tsConfig);
            if (!nextPath) return fallback ? { file: resolvedTarget, ...fallback, exportType: 'default' } : null;
            return resolveExportInFile(nextPath, localName ?? 'default', projectRoot, tsConfig, visited, depth + 1);
          }
          return followLocalOrImport(localName, 'default', fallback);
        }
      }
    }
    return null;
  }

  const exportAllSources: string[] = [];

  for (const stmt of body) {
    if (stmt.type === 'ExportNamedDeclaration' && stmt.exportKind !== 'type') {
      const decl = stmt.declaration;
      if (decl) {
        if ((decl.type === 'FunctionDeclaration' || decl.type === 'ClassDeclaration') && decl.id?.name === targetExport) {
          const loc = decl.loc?.start;
          if (loc) return { file: resolvedTarget, line: loc.line, column: loc.column + 1, exportType: 'named' };
        } else if (decl.type === 'VariableDeclaration') {
          for (const d of decl.declarations ?? []) {
            if (d.id?.name === targetExport) {
              const loc = d.loc?.start;
              if (loc) return { file: resolvedTarget, line: loc.line, column: loc.column + 1, exportType: 'named' };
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
          const nextPath = resolveImportPath(stmt.source.value, resolvedTarget, projectRoot, tsConfig);
          if (!nextPath) {
            return fallback ? { file: resolvedTarget, ...fallback, exportType: 'named' } : null;
          }
          if (s.type === 'ExportNamespaceSpecifier') {
            return { file: path.resolve(nextPath), line: 1, column: 1, exportType: 'named' };
          }
          const localName = s.local?.name ?? s.local?.value ?? (s.type === 'ExportDefaultSpecifier' ? 'default' : targetExport);
          return resolveExportInFile(nextPath, localName, projectRoot, tsConfig, visited, depth + 1);
        }

        const localName = s.local?.name ?? targetExport;
        return followLocalOrImport(localName, 'named', fallback);
      }
    } else if (stmt.type === 'ExportAllDeclaration' && stmt.exportKind !== 'type' && stmt.source?.value) {
      exportAllSources.push(stmt.source.value);
    }
  }

  for (const sourceSpec of exportAllSources) {
    const nextPath = resolveImportPath(sourceSpec, resolvedTarget, projectRoot, tsConfig);
    if (!nextPath) continue;
    const hit = resolveExportInFile(nextPath, targetExport, projectRoot, tsConfig, visited, depth + 1);
    if (hit) return hit;
  }

  // Fallback for files declaring a top-level binding matching targetExport without export keyword.
  const declLoc = localDecls.get(targetExport);
  if (declLoc) {
    return { file: resolvedTarget, line: declLoc.line, column: declLoc.column, exportType: 'named' };
  }

  return null;
}

export function resolveComponentDefinition(
  options: ResolveComponentOptions
): ComponentDefinition | null {
  const { filepath, componentName } = options;
  if (!filepath || !componentName) return null;

  // Root name for member expressions (e.g. "Card" from "Card.Title")
  const rootName = componentName.split('.')[0].trim();
  if (!rootName) return null;

  const resolvedFilepath = path.resolve(filepath);
  const projectRoot = options.projectRoot
    ? path.resolve(options.projectRoot)
    : findProjectRoot(path.dirname(resolvedFilepath));
  const tsConfig = loadTsConfigResolution(projectRoot);

  let code = options.sourceCode;
  if (code === undefined) {
    try {
      code = fs.readFileSync(resolvedFilepath, 'utf-8');
    } catch {
      code = '';
    }
  }

  // 1. Try resolving local definitions in the current file
  if (code) {
    try {
      const ast = parseTSX(code);
      let localLoc: { line: number; column: number } | null = null;

      traverse(ast, {
        FunctionDeclaration(p: any) {
          if (p.node.id?.name === rootName && isTopLevelDeclaration(p)) {
            const loc = p.node.loc?.start;
            if (loc && !localLoc) localLoc = { line: loc.line, column: loc.column + 1 };
          }
        },
        VariableDeclarator(p: any) {
          if (p.node.id?.name === rootName && isTopLevelDeclaration(p)) {
            const loc = p.node.loc?.start;
            if (loc && !localLoc) localLoc = { line: loc.line, column: loc.column + 1 };
          }
        },
        ClassDeclaration(p: any) {
          if (p.node.id?.name === rootName && isTopLevelDeclaration(p)) {
            const loc = p.node.loc?.start;
            if (loc && !localLoc) localLoc = { line: loc.line, column: loc.column + 1 };
          }
        }
      });

      if (localLoc) {
        return {
          componentName,
          file: resolvedFilepath,
          line: (localLoc as any).line,
          column: (localLoc as any).column,
          isLocal: true,
          exportType: 'local'
        };
      }

      // 2. Check ImportDeclarations in current file
      let matchedImport: {
        specifier: string;
        targetExport: string;
      } | null = null;

      traverse(ast, {
        ImportDeclaration(p: any) {
          if (p.node.importKind === 'type') return;
          const specifierSource = p.node.source.value;
          for (const s of p.node.specifiers) {
            if (s.importKind === 'type') continue;
            if (s.local?.name === rootName) {
              if (s.type === 'ImportDefaultSpecifier') {
                matchedImport = { specifier: specifierSource, targetExport: 'default' };
              } else if (s.type === 'ImportSpecifier') {
                const importedName = s.imported?.name ?? s.imported?.value ?? s.local.name;
                matchedImport = { specifier: specifierSource, targetExport: importedName };
              } else if (s.type === 'ImportNamespaceSpecifier') {
                matchedImport = { specifier: specifierSource, targetExport: '*' };
              }
              break;
            }
          }
        }
      });

      if (matchedImport) {
        const importInfo = matchedImport as { specifier: string; targetExport: string };
        const targetPath = resolveImportPath(importInfo.specifier, resolvedFilepath, projectRoot, tsConfig);
        if (targetPath) {
          const resolved = resolveExportInFile(targetPath, importInfo.targetExport, projectRoot, tsConfig);
          if (resolved) {
            return {
              componentName,
              file: resolved.file,
              line: resolved.line,
              column: resolved.column,
              isLocal: resolved.file === resolvedFilepath,
              exportType: resolved.exportType,
            };
          }
          return {
            componentName,
            file: path.resolve(targetPath),
            line: 1,
            column: 1,
            isLocal: false,
            exportType: importInfo.targetExport === 'default' ? 'default' : 'named',
          };
        }
      }
    } catch (e) {
      // AST parse error in current file — continue to fallback
    }
  }

  // 3. Fallback: Search glide-components.json in projectRoot
  try {
    const regPath = path.join(projectRoot, 'glide-components.json');
    if (fs.existsSync(regPath)) {
      const reg = JSON.parse(fs.readFileSync(regPath, 'utf-8'));
      if (reg?.buckets && Array.isArray(reg.buckets)) {
        const bucket = reg.buckets.find(
          (b: any) => b.name && b.name.toLowerCase() === rootName.toLowerCase()
        );
        if (bucket && bucket.file && fs.existsSync(bucket.file)) {
          return {
            componentName,
            file: path.resolve(bucket.file),
            line: bucket.line || 1,
            column: typeof bucket.column === 'number' && bucket.column >= 0 ? bucket.column + 1 : 1,
            isLocal: path.resolve(bucket.file) === resolvedFilepath,
            exportType: bucket.exportType || 'named'
          };
        }
      }
    }
  } catch {}

  return null;
}
