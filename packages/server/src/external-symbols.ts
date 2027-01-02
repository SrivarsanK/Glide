import * as fs from 'node:fs';
import { sourceKind, type ExternalSymbolResolver, type ModuleResolver } from '@srivarsank/core';

interface ResolvedExternalSymbolInfo {
  file: string;
  exportName: string;
  source: string;
  chainFiles: string[];
  fromFile: string;
}

export interface FileSymbolResolverOptions {
  /** Override file reading (for example to read folded in-memory mutation buffers). */
  readFile?: (canonicalFile: string) => string | null;
  /** Called whenever a symbol resolves to an editable in-project module. */
  onResolve?: (resolved: ResolvedExternalSymbolInfo) => void;
}

/**
 * Adapt a project `ModuleResolver` into an `ExternalSymbolResolver` anchored at `fromFile`.
 * Enforces `strictExports: true` and classifies non-editable targets as `blocked`.
 */
export function createFileSymbolResolver(
  resolver: ModuleResolver,
  fromFile: string,
  options: FileSymbolResolverOptions = {},
): ExternalSymbolResolver {
  return (specifier, importedName, fromFileOverride) => {
    const anchorFile = fromFileOverride ?? fromFile;
    const status = resolver.resolveExport(specifier, importedName, anchorFile, {
      strictExports: true,
      readFile: options.readFile,
    });
    if (status.kind === 'external-package' || status.kind === 'outside-project') {
      return { kind: 'blocked', reason: status.reason };
    }
    if (status.kind === 'not-found') {
      return null;
    }
    if (status.file === anchorFile) {
      return { kind: 'blocked', reason: 'Circular import back to this file (read-only)' };
    }
    const kind = sourceKind(status.file);
    // A stylesheet has no symbols. It is only for who asks for the whole file.
    if (kind !== 'jsx' && kind !== 'ts' && !(kind === 'css' && importedName === '*')) {
      return { kind: 'blocked', reason: 'Imported from an unsupported file type (read-only)' };
    }
    let source: string | null = options.readFile?.(status.file) ?? null;
    if (source === null) {
      try {
        source = fs.readFileSync(status.file, 'utf8');
      } catch {
        return null;
      }
    }
    options.onResolve?.({
      file: status.file,
      exportName: status.exportName,
      source,
      chainFiles: status.chainFiles,
      fromFile: anchorFile,
    });
    return {
      kind: 'resolved',
      file: status.file,
      exportName: status.exportName,
      source,
      chainFiles: status.chainFiles,
    };
  };
}
