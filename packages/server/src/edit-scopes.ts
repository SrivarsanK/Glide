import type { WebSocket } from 'ws';
import * as fs from 'fs';
import { createModuleResolver, sourceKind, type ClassTarget } from '@srivarsank/core';
import { activeCvaScopes, forwardsClassName, type ActiveCvaScope } from '@srivarsank/ast-writer';
import { createFileSymbolResolver } from './external-symbols.js';
import { contentDigest } from './mutation-service.js';
import type { GlideWsContext } from './ws-protocol.js';

interface InspectedFileEntry {
  file: string;
  canonicalFile: string;
  relativeFile: string;
  digest: string;
  aliases?: string[];
}

interface WireCvaScope {
  target: Exclude<ClassTarget, { kind: 'element' }>;
  definition: string;
  shared: boolean;
  externalFile?: string;
  sideEffectFiles?: string[];
  disabledReason?: string;
}

/** Inspect component className forwarding and active cva scopes across enclosing call sites. */
export function handleInspectScopes(ws: WebSocket, message: any, ctx: GlideWsContext): void {
  try {
    const levels: any[] = Array.isArray(message.levels) ? message.levels.slice(0, 8) : [];
    if (levels.length < 1 || levels.some(level => typeof level?.file !== 'string'
      || !Number.isInteger(level.line) || !Number.isInteger(level.column))) {
      throw new Error('INVALID_MESSAGE: Edit scopes need at least the element.');
    }
    const moduleResolver = createModuleResolver(ctx.projectPaths.root, ctx.projectPaths);
    const byRequested = new Map<string, { canonical: string; code: string }>();
    const canonicalCode = new Map<string, string>();
    const byCanonical = new Map<string, InspectedFileEntry>();

    const readCached = (canonical: string): string | null => {
      const existing = canonicalCode.get(canonical);
      if (existing !== undefined) return existing;
      try {
        const code = fs.readFileSync(canonical, 'utf8');
        canonicalCode.set(canonical, code);
        return code;
      } catch {
        return null;
      }
    };

    const registerSideEffectFile = (canonical: string): string => {
      const relativeFile = ctx.projectPaths.relative(canonical);
      if (!byCanonical.has(canonical)) {
        const code = readCached(canonical);
        if (code !== null) {
          byCanonical.set(canonical, {
            file: relativeFile,
            canonicalFile: canonical,
            relativeFile,
            digest: contentDigest(code),
          });
        }
      }
      return relativeFile;
    };

    const read = (requested: string) => {
      let entry = byRequested.get(requested);
      if (!entry) {
        const canonical = ctx.projectPaths.sourceFile(requested);
        if (sourceKind(canonical) !== 'jsx') throw new Error('UNSUPPORTED_ADAPTER: Edit scopes currently require JSX or TSX.');
        const code = fs.readFileSync(canonical, 'utf8');
        canonicalCode.set(canonical, code);
        entry = { canonical, code };
        byRequested.set(requested, entry);
        const existing = byCanonical.get(canonical);
        if (!existing) {
          byCanonical.set(canonical, {
            file: requested,
            canonicalFile: canonical,
            relativeFile: ctx.projectPaths.relative(canonical),
            digest: contentDigest(code),
          });
        } else if (
          requested !== existing.file
          && requested !== existing.canonicalFile
          && requested !== existing.relativeFile
          && !existing.aliases?.includes(requested)
        ) {
          (existing.aliases ??= []).push(requested);
        }
      }
      return entry;
    };

    const symbolResolverFor = (fromCanonical: string) =>
      createFileSymbolResolver(moduleResolver, fromCanonical, { readFile: readCached });

    // A usage edit reaches the element only if every level below it passes className on.
    const forwards = levels.slice(0, -1).map((level, index) => {
      const entry = read(level.file);
      const ownerName = typeof levels[index + 1].name === 'string' ? levels[index + 1].name : undefined;
      return forwardsClassName(entry.code, level.line, level.column, entry.canonical, ownerName, symbolResolverFor(entry.canonical));
    });
    const props = levels.length > 1 && levels[1].props && typeof levels[1].props === 'object' ? levels[1].props : {};
    const first = read(levels[0].file);
    const rootName = levels.length > 1 && typeof levels[1].name === 'string' ? levels[1].name : undefined;
    const rawCvaScopes: ActiveCvaScope[] = activeCvaScopes(first.code, levels[0].line, levels[0].column, props, {
      filePath: first.canonical,
      componentName: rootName,
      resolveExternalSymbol: symbolResolverFor(first.canonical),
    });
    const cvaScopes: WireCvaScope[] = rawCvaScopes.map(scope => {
      const sideEffectFiles: string[] = [];
      let externalFile: string | undefined;
      if (scope.externalFile) {
        externalFile = registerSideEffectFile(scope.externalFile);
        sideEffectFiles.push(externalFile);
      }
      for (const cf of scope.chainFiles ?? []) {
        const relChain = registerSideEffectFile(cf);
        if (!sideEffectFiles.includes(relChain)) sideEffectFiles.push(relChain);
      }
      return {
        target: scope.target,
        definition: scope.definition,
        shared: scope.shared,
        ...(externalFile ? { externalFile } : {}),
        ...(sideEffectFiles.length ? { sideEffectFiles } : {}),
        ...(scope.disabledReason ? { disabledReason: scope.disabledReason } : {}),
      };
    });
    const variants = rawCvaScopes
      .filter((entry): entry is ActiveCvaScope & { target: Extract<ClassTarget, { kind: 'cva-variant' }> } =>
        entry.target.kind === 'cva-variant' && !entry.disabledReason)
      .map(entry => ({
        group: entry.target.group,
        option: entry.target.option,
        definition: entry.definition,
        shared: entry.shared,
      }));
    levels.forEach(level => read(level.file));
    ws.send(JSON.stringify({
      type: 'edit-scopes',
      requestId: message.requestId,
      success: true,
      forwards,
      variants,
      cvaScopes,
      files: [...byCanonical.values()],
    }));
  } catch (error: any) {
    ws.send(JSON.stringify({ type: 'edit-scopes', requestId: message.requestId, success: false, error: error.message }));
  }
}
