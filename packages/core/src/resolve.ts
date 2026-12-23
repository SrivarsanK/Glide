/**
 * resolve.ts — Component definition resolver for Glide.
 *
 * Traces a component identifier (e.g. "Button" or "Card.Title") back to its
 * original definition coordinates (file, line, column).
 *
 * Resolution precedence:
 *   1. Local definition in current file (function/const/class)
 *   2. Import statement in current file (default, named, or namespace import)
 *      via module-resolve.ts (tsconfig paths, ESM mapping, barrel chains, SFCs)
 *   3. Project ComponentRegistry fallback (glide-components.json)
 */

import * as fs from 'fs';
import * as path from 'path';
import _traverse from '@babel/traverse';
import { createModuleResolver } from './module-resolve.js';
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

function isTopLevelDeclaration(p: any): boolean {
  const parent = p.parentPath;
  if (!parent) return false;
  if (p.isVariableDeclarator()) {
    const grand = parent.parentPath;
    return parent.isVariableDeclaration() && !!(grand?.isProgram() || grand?.isExportNamedDeclaration());
  }
  return parent.isProgram() || parent.isExportNamedDeclaration() || parent.isExportDefaultDeclaration();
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
      const ast = parseTSX(code, { filePath: resolvedFilepath });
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
        const resolver = createModuleResolver(projectRoot, undefined, { allowUnconfiguredSrc: true });
        const resolved = resolver.resolveExport(importInfo.specifier, importInfo.targetExport, resolvedFilepath, {
          strictExports: false,
        });
        if (resolved.kind === 'resolved') {
          return {
            componentName,
            file: resolved.file,
            line: resolved.line,
            column: resolved.column,
            isLocal: resolved.file === resolvedFilepath,
            exportType: resolved.exportType,
          };
        }
        const targetPath = resolver.resolveImport(importInfo.specifier, resolvedFilepath);
        if (targetPath.kind === 'resolved') {
          return {
            componentName,
            file: path.resolve(targetPath.file),
            line: 1,
            column: 1,
            isLocal: false,
            exportType: importInfo.targetExport === 'default' ? 'default' : 'named',
          };
        }
      }
    } catch {
      // AST parse error in current file — continue to fallback
    }
  }

  // 3. Fallback: Search glide-components.json in projectRoot
  try {
    const regPath = path.join(projectRoot, 'glide-components.json');
    if (fs.existsSync(regPath)) {
      const reg = JSON.parse(fs.readFileSync(regPath, 'utf-8'));
      const isPreserved = Boolean(
        reg && typeof reg === 'object'
        && reg.incomplete && typeof reg.incomplete === 'object'
        && reg.incomplete.preservedFrom !== undefined,
      );
      if (!isPreserved && reg?.buckets && Array.isArray(reg.buckets)) {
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
