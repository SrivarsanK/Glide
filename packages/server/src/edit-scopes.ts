import type { WebSocket } from 'ws';
import * as fs from 'fs';
import * as path from 'path';
import {
  collectSourceFiles, createModuleResolver, sourceKind, writeClassRule, type ClassTarget, type ClientMessage, type CssClassScope, type CvaScope, type ScopeFile,
} from '@srivarsank/core';
import { activeCvaScopes, countModuleClass, forwardsClassName, moduleClassAt, type ActiveCvaScope } from '@srivarsank/ast-writer';
import { createFileSymbolResolver } from './external-symbols.js';
import type { GlideWsContext } from './ws-protocol.js';
import { sendMessage } from './ws-messages.js';

/** Inspect component className forwarding and active cva scopes across enclosing call sites. */
export function handleInspectScopes(ws: WebSocket, message: ClientMessage<'inspect-scopes'>, ctx: GlideWsContext): void {
  try {
    const levels = message.levels.slice(0, 8);
    if (levels.length < 1 || levels.some(level => !Number.isInteger(level.line) || !Number.isInteger(level.column))) {
      throw new Error('INVALID_MESSAGE: Edit scopes need at least the element.');
    }
    const moduleResolver = createModuleResolver(ctx.projectPaths.root, ctx.projectPaths);
    const byRequested = new Map<string, { canonical: string; code: string }>();
    const canonicalCode = new Map<string, string>();
    const byCanonical = new Map<string, ScopeFile>();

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
            digest: ctx.mutations.revisions.observe(canonical, code),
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
            digest: ctx.mutations.revisions.observe(canonical, code),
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
      return forwardsClassName(entry.code, level.line, level.column, entry.canonical, levels[index + 1].name, symbolResolverFor(entry.canonical));
    });
    const first = read(levels[0].file);
    const owner = levels.at(1);
    const rawCvaScopes: ActiveCvaScope[] = activeCvaScopes(first.code, levels[0].line, levels[0].column, owner?.props ?? {}, {
      filePath: first.canonical,
      componentName: owner?.name,
      resolveExternalSymbol: symbolResolverFor(first.canonical),
    });
    const cvaScopes: CvaScope[] = rawCvaScopes.map(scope => {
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
    const readCssClass = (): CssClassScope | undefined => {
      const found = moduleClassAt(first.code, levels[0].line, levels[0].column, first.canonical);
      if (!found) return undefined;
      if ('reason' in found) return { disabledReason: found.reason };
      const { specifier, className } = found;
      if (!specifier.endsWith('.css')) return { disabledReason: 'Sass, Less and Stylus files are edited in source' };
      const sheet = symbolResolverFor(first.canonical)(specifier, '*');
      if (sheet?.kind !== 'resolved') return { disabledReason: sheet?.reason ?? `Glide cannot find ${specifier}` };
      try { writeClassRule(sheet.source, className, {}); } catch (error: any) { return { disabledReason: error.message.replace(/^[A-Z_]+: /, '') }; }
      let uses = 0, more = false;
      for (const file of collectSourceFiles(ctx.projectPaths.root)) {
        const code = readCached(file);
        if (!code?.includes(path.basename(sheet.file))) continue;
        if (sourceKind(file) === 'template') { more = true; continue; }
        const isSheet = (name: string) => {
          const target = moduleResolver.resolveImport(name, file);
          return target.kind === 'resolved' && path.relative(target.file, sheet.file) === '';
        };
        try {
          const found = countModuleClass(code, isSheet, className, file);
          uses += found.uses;
          more ||= found.more;
        } catch { more = true; }
      }
      return { className, file: registerSideEffectFile(sheet.file), uses, ...(more ? { more } : {}) };
    };
    const cssClass = readCssClass();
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
    sendMessage(ws, {
      type: 'edit-scopes',
      requestId: message.requestId,
      success: true,
      forwards,
      variants,
      cvaScopes,
      ...(cssClass ? { cssClass } : {}),
      files: [...byCanonical.values()],
    });
  } catch (error: any) {
    sendMessage(ws, { type: 'edit-scopes', requestId: message.requestId, success: false, error: error.message });
  }
}
