import * as fs from 'node:fs';
import * as path from 'node:path';
import * as t from '@babel/types';
import { buildComponentTree, detectProjectMeta, listRoutes, loadTailwindTheme, MCP_TOOLS, MCP_INSTRUCTIONS, MCP_PROTOCOLS, MCP_GUIDE, parseSourceRef, parseTSX, sourceKind } from '@srivarsank/core';
import type { ComponentTreeNode, MutationResult } from '@srivarsank/core';
import type { MutationService } from './mutation-service.js';
import { readInstalledGlideVersion } from './package-updates.js';
import type { ProjectPaths } from './project-paths.js';
import { findTemplateElementRange, isTemplateFile } from './template-mutations.js';

/** What the MCP tools need from the running Glide server. */
export interface McpContext {
  paths: ProjectPaths;
  mutations: MutationService;
  /**
   * The version of each file the agent's references belong to, for edits sent without one.
   * shortcut: every agent shares it, so one agent's read counts for another. Upgrade when agents are told apart.
   */
  lastRead: Map<string, string>;
  entryFile(): string | null;
  /** Asks the open editor a question; rejects when no editor is connected. */
  askEditor(query: string, payload?: unknown): Promise<any>;
  /** Called after an edit is saved, so an open editor can follow what moved and reload what changed. */
  committed?(files: string[], result: MutationResult): void;
  /** Set when a position came from a React fiber. Returns the refusal, or null when the edit may proceed. */
  ownerEditError?(file: string, line: number, column: number, expectedDigest?: string): string | null;
  /** Digest and element hash frozen when that fiber position was proved. */
  ownerProof?(file: string, line: number, column: number, expectedDigest?: string): { digest: string; hash: string } | null;
}


const hint = ' Elements may have moved or changed: find yours again with get_tree, then retry.';

type Rpc = { jsonrpc?: string; id?: string | number | null; method?: string; params?: any };

/** One JSON-RPC message or batch in, the response out (null when only notifications came in). */
export async function handleMcp(body: unknown, ctx: McpContext): Promise<unknown> {
  if (Array.isArray(body)) {
    const replies = (await Promise.all(body.map(item => answer(item, ctx)))).filter(reply => reply !== null);
    return replies.length ? replies : null;
  }
  return answer(body, ctx);
}

async function answer(message: unknown, ctx: McpContext): Promise<unknown> {
  const rpc = (message && typeof message === 'object' ? message : {}) as Rpc;
  if (rpc.id === undefined || rpc.id === null) return null; // a notification needs no reply
  const reply = (result: unknown) => ({ jsonrpc: '2.0', id: rpc.id, result });
  const fail = (code: number, text: string) => ({ jsonrpc: '2.0', id: rpc.id, error: { code, message: text } });
  switch (rpc.method) {
    case 'initialize': {
      const asked = rpc.params?.protocolVersion;
      return reply({ protocolVersion: MCP_PROTOCOLS.includes(asked) ? asked : MCP_PROTOCOLS[0], capabilities: { tools: {} },
        serverInfo: { name: 'glide', version: readInstalledGlideVersion() }, instructions: MCP_INSTRUCTIONS });
    }
    case 'ping': return reply({});
    case 'tools/list': return reply({ tools: MCP_TOOLS });
    case 'tools/call': {
      try {
        const data = await callTool(String(rpc.params?.name), rpc.params?.arguments ?? {}, ctx);
        if (data && typeof data === 'object' && typeof (data as any).image === 'string' && typeof (data as any).mimeType === 'string') {
          const { image, mimeType, ...rest } = data as { image: string; mimeType: string };
          return reply({ content: [{ type: 'image', data: image, mimeType }, { type: 'text', text: JSON.stringify(rest, null, 2) }] });
        }
        return reply({ content: [{ type: 'text', text: JSON.stringify(data, null, 2) }] });
      } catch (error: any) {
        // Tool errors go back to the agent as results it can read and act on.
        return reply({ content: [{ type: 'text', text: String(error?.message ?? error) }], isError: true });
      }
    }
    default: return fail(-32601, `Method not found: ${rpc.method}`);
  }
}

/** `file:line:column` (columns from one) or the editor's `line:L:col:C` form. */
export function parseReference(reference: unknown): { file: string; line: number; column: number } {
  const parsed = parseSourceRef(reference, { allowHash: true, requireFile: true, minCoord: 1 });
  if (!parsed) throw new Error('INVALID_TARGET: Pass a source reference such as src/App.tsx:12:5.');
  return { file: parsed.file, line: parsed.line, column: parsed.column };
}

async function callTool(name: string, args: any, ctx: McpContext): Promise<unknown> {
  const root = ctx.paths.root;
  const relative = (file: string) => path.relative(root, file).split(path.sep).join('/');
  const read = (file: string) => { const full = ctx.paths.sourceFile(file); return { full, code: fs.readFileSync(full, 'utf8') }; };
  const readDigest = (full: string, code: string) => { const digest = ctx.mutations.revisions.observe(full, code); ctx.lastRead.set(full, digest); return digest; };
  // Template stamps are project-relative; JSX stamps are absolute. Both spellings go in one request.
  // A second lookup would run after this one returns, and can land on the element that replaced a deleted one.
  const live = async (query: string, source: unknown, extra: object = {}) => {
    const at = parseReference(source);
    const slash = (file: string) => file.split(path.sep).join('/');
    const absoluteFile = slash(path.resolve(root, at.file));
    const relativeFile = slash(path.relative(root, absoluteFile));
    const stamp = (file: string) => `${file}:${at.line}:${at.column}`;
    const files = [slash(at.file), absoluteFile];
    if (relativeFile && !relativeFile.startsWith('..') && !path.isAbsolute(relativeFile)) files.push(relativeFile);
    const sources = [...new Set(files.map(stamp))];
    return ctx.askEditor(query, { source: sources[0], sources, ...extra });
  };
  switch (name) {
    case 'get_project_info': {
      const meta = detectProjectMeta(root);
      const entry = ctx.entryFile();
      return { framework: meta.framework, metaFramework: meta.metaFramework, tailwind: loadTailwindTheme(root).version,
        entryFile: entry ? relative(entry) : null, routes: listRoutes(root) };
    }
    case 'get_selection': return ctx.askEditor('selection');
    case 'capture_screenshot': {
      const scale = args.scale != null ? { scale: args.scale } : {};
      const shot = args.source === undefined ? await ctx.askEditor('screenshot', scale) : await live('screenshot', args.source, scale);
      if (!shot || typeof shot.image !== 'string' || typeof shot.mimeType !== 'string') throw new Error(shot?.error || 'The capture failed.');
      return shot;
    }
    case 'inspect_element': {
      const found = await live('inspect', args.source);
      if (!found || found.error) throw new Error(found?.error || 'INVALID_TARGET: No element on the page has that source.');
      return found;
    }
    case 'get_requests': {
      const found = await ctx.askEditor('requests');
      if (!found || found.error) throw new Error(found?.error || 'The editor did not list its requests.');
      return found;
    }
    case 'resolve_request': {
      if (typeof args.id !== 'string' || !args.id) throw new Error('INVALID_TARGET: Pass the id of a request from get_requests.');
      const done = await ctx.askEditor('resolve-request', { id: args.id, ...(typeof args.note === 'string' ? { note: args.note } : {}) });
      if (!done || done.error) throw new Error(done?.error || 'The editor did not resolve the request.');
      return done;
    }
    case 'get_tree': {
      const { full, code } = read(String(args.file ?? ''));
      const file = relative(full);
      // The tree names JSX elements by `line:L:col:C`; agents get references they can pass back.
      const visit = (node: ComponentTreeNode): unknown => {
        const local = node.id.match(/^line:(\d+):col:(\d+)/);
        return { name: node.name, source: local ? `${file}:${local[1]}:${Number(local[2]) + 1}` : node.id,
          ...(node.className ? { className: node.className } : {}), ...(node.text ? { text: node.text } : {}),
          ...(node.children.length ? { children: node.children.map(visit) } : {}) };
      };
      return { file, digest: readDigest(full, code), elements: buildComponentTree(code, full).map(visit) };
    }
    case 'get_source': {
      const ref = parseReference(args.source);
      const { full, code } = read(ref.file);
      if (sourceKind(full) === 'jsx') {
        let element: t.JSXElement | undefined;
        t.traverseFast(parseTSX(code, { filePath: full }), node => {
          if (!element && t.isJSXElement(node) && node.loc?.start.line === ref.line && node.loc.start.column + 1 === ref.column) element = node;
        });
        if (!element) throw new Error(`INVALID_TARGET: No element starts at ${ref.line}:${ref.column} in ${relative(full)}.`);
        return { source: `${relative(full)}:${ref.line}:${ref.column}`, digest: readDigest(full, code), code: code.slice(element.start!, element.end!) };
      }
      let readOnlyReason: string | undefined;
      if (isTemplateFile(full)) {
        const range = findTemplateElementRange(full, code, ref.line, ref.column);
        if (!range) throw new Error(`INVALID_TARGET: No element starts at ${ref.line}:${ref.column} in ${relative(full)}.`);
        readOnlyReason = range.readOnlyReason;
        if (range.whole) {
          return {
            source: `${relative(full)}:${ref.line}:${ref.column}`,
            digest: readDigest(full, code),
            code: code.slice(range.start, range.end),
            ...(readOnlyReason ? { readOnly: true, readOnlyReason } : {}),
          };
        }
      }
      const text = code.split('\n').slice(ref.line - 1, ref.line + 19).join('\n');
      return {
        source: `${relative(full)}:${ref.line}:${ref.column}`,
        digest: readDigest(full, code),
        code: text,
        excerpt: { fromLine: ref.line, toLine: ref.line + text.split('\n').length - 1 },
        ...(readOnlyReason ? { readOnly: true, readOnlyReason } : {}),
      };
    }
    case 'get_guide': return MCP_GUIDE;
    case 'update_styles': case 'set_text': case 'delete_element': case 'set_attribute': case 'retag':
    case 'duplicate_element': case 'move_element': case 'extract_component': case 'insert_markup': {
      const ref = parseReference(args.source);
      const { full, code } = read(ref.file);
      const theme = loadTailwindTheme(root);
      const reference = (value: unknown) => { const at = parseReference(value); return `${relative(read(at.file).full)}:${at.line}:${at.column}`; };
      if (name === 'set_text' && typeof args.text !== 'string') throw new Error('INVALID_OPERATION: text is a string; pass "" to empty the element.');
      const change = name === 'set_text' ? { type: 'text', value: args.text }
        : name === 'delete_element' ? { type: 'delete' }
        : name === 'set_attribute' ? { type: 'attribute', property: args.name, value: args.value }
        : name === 'retag' ? { type: 'retag', tagName: args.tag, attributes: args.attributes && typeof args.attributes === 'object' ? args.attributes : undefined }
        : name === 'duplicate_element' ? { type: 'duplicate' }
        : name === 'extract_component' ? { type: 'extract', name: args.name }
        : name === 'insert_markup' ? { type: 'insert-markup', markup: args.markup, siblingId: args.sibling ? reference(args.sibling) : undefined, position: args.position }
        : name === 'move_element' ? { type: 'reparent', parentId: reference(args.parent), siblingId: args.sibling ? reference(args.sibling) : undefined,
          position: args.position }
        : { type: 'multi-class', value: args.styles ?? {}, breakpoint: args.breakpoint || undefined, pseudoState: args.state || undefined,
          // The project's own format: Tailwind classes when it has a Tailwind theme, inline styles otherwise.
          authoringRepresentation: theme.version !== null ? 'tailwind' : 'inline' };
      if (name === 'update_styles' && (typeof args.styles !== 'object' || Array.isArray(args.styles) || !args.styles)) throw new Error('INVALID_OPERATION: styles is an object of CSS properties.');
      const blocked = ctx.ownerEditError?.(relative(full), ref.line, ref.column, args.expectedDigest);
      if (blocked) throw new Error(blocked);
      const proof = ctx.ownerProof?.(relative(full), ref.line, ref.column, args.expectedDigest);
      const newest = ctx.mutations.revisions.observe(full, code);
      const version: string | undefined = proof?.digest ?? (typeof args.expectedDigest === 'string' ? args.expectedDigest : undefined);
      const expectedDigest = version ?? ctx.lastRead.get(full) ?? newest;
      // Without a version, the lines can come from Glide's last read or from the agent's own look at the file.
      for (const at of version ? [] : [args.source, args.parent, args.sibling].filter(Boolean).map(parseReference)) {
        const now = ctx.mutations.revisions.follow(full, expectedDigest, 'agent', change.type, { line: at.line, column: at.column });
        if (now.line !== at.line || now.column !== at.column) throw new Error(`STALE_NODE: The file changed after you read it.${hint}`);
      }
      const transactionId = `mcp-${Date.now()}-${Math.random().toString(36).slice(2)}`;
      const result = await ctx.mutations.execute(transactionId, [{
        operationId: 'mcp', filePath: relative(full),
        expectedDigest,
        hash: proof?.hash, line: ref.line, column: ref.column, change: change as any }], 'agent');
      if (!result.success) throw new Error((result.error ?? 'The edit was refused.') + (/^(STALE_|CONFLICT)/.test(result.error ?? '') ? hint : ''));
      // The agent's other references belong to the new version only if they came from the one before it and nothing moved.
      const inPlace = result.selectionRemaps.every(({ oldSourceId, newCoordinates }) => oldSourceId.endsWith(`:${newCoordinates.line}:${newCoordinates.column}`));
      const changed = result.changedFiles.find(file => file.path === full);
      const digest = inPlace && changed?.oldDigest === expectedDigest ? changed.newDigest : expectedDigest;
      // An edit on an older version does not undo what was read since.
      if ((ctx.lastRead.get(full) ?? expectedDigest) === expectedDigest) ctx.lastRead.set(full, digest);
      // The edit can have followed its element, or moved it. The tools that look at the page take a place without a version.
      const [edited] = ctx.mutations.applied(transactionId);
      const from = `${full.replace(/\\/g, '/')}:${edited.line}:${edited.column}`;
      const place = changed ? result.selectionRemaps.find(({ oldSourceId }) => oldSourceId === from)?.newCoordinates : edited;
      const moved = place && (place.line !== ref.line || place.column !== ref.column);
      ctx.committed?.(result.changedFiles.length ? result.changedFiles.map(file => file.path) : [full], result);
      return {
        ok: true,
        digest,
        ...(moved ? { current: { source: `${relative(full)}:${place.line}:${place.column}`, digest: changed?.newDigest ?? edited.expectedDigest } } : {}),
        ...(result.changedFiles.length > 1
          ? { changedFiles: result.changedFiles.map(file => ({ file: file.relativePath, digest: file.newDigest })) }
          : {}),
      };
    }
    default: throw new Error(`Unknown tool: ${name}`);
  }
}
