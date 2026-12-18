import type { WebSocket } from 'ws';
import * as fs from 'fs';
import { sourceKind } from '@srivarsank/core';
import { activeVariants, forwardsClassName } from '@srivarsank/ast-writer';
import { contentDigest } from './mutation-service.js';
import type { GlideWsContext } from './ws-protocol.js';

/** Inspect component className forwarding and active cva variants across enclosing call sites. */
export function handleInspectScopes(ws: WebSocket, message: any, ctx: GlideWsContext): void {
  try {
    const levels: any[] = Array.isArray(message.levels) ? message.levels.slice(0, 8) : [];
    if (levels.length < 2 || levels.some(level => typeof level?.file !== 'string'
      || !Number.isInteger(level.line) || !Number.isInteger(level.column))) {
      throw new Error('INVALID_MESSAGE: Edit scopes need the element and at least one component usage.');
    }
    const byRequested = new Map<string, { canonical: string; code: string }>();
    const byCanonical = new Map<string, {
      file: string;
      canonicalFile: string;
      relativeFile: string;
      digest: string;
      aliases?: string[];
    }>();
    const read = (requested: string) => {
      let entry = byRequested.get(requested);
      if (!entry) {
        const canonical = ctx.projectPaths.sourceFile(requested);
        if (sourceKind(canonical) !== 'jsx') throw new Error('UNSUPPORTED_ADAPTER: Edit scopes currently require JSX or TSX.');
        const code = fs.readFileSync(canonical, 'utf8');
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
    // A usage edit reaches the element only if every level below it passes className on.
    const forwards = levels.slice(0, -1).map((level, index) => {
      const entry = read(level.file);
      const ownerName = typeof levels[index + 1]?.name === 'string' ? levels[index + 1].name : undefined;
      return forwardsClassName(entry.code, level.line, level.column, entry.canonical, ownerName);
    });
    const props = levels[1].props && typeof levels[1].props === 'object' ? levels[1].props : {};
    const first = read(levels[0].file);
    const rootName = typeof levels[1]?.name === 'string' ? levels[1].name : undefined;
    const variants = activeVariants(first.code, levels[0].line, levels[0].column, props, first.canonical, rootName);
    levels.forEach(level => read(level.file));
    ws.send(JSON.stringify({
      type: 'edit-scopes',
      requestId: message.requestId,
      success: true,
      forwards,
      variants,
      files: [...byCanonical.values()],
    }));
  } catch (error: any) {
    ws.send(JSON.stringify({ type: 'edit-scopes', requestId: message.requestId, success: false, error: error.message }));
  }
}
