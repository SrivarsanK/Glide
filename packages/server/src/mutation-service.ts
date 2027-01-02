import * as fs from 'node:fs';
import * as path from 'node:path';
import { randomUUID } from 'node:crypto';
import { transformJSXTransaction, v3ColorVariable, writeV3Animation, writeV3Theme, type JSXMutation } from '@srivarsank/ast-writer';
import { checkedAnimationSpec, checkedThemeToken, createModuleResolver, ensureViewTimelineRule, ensureViewTransition, findMainStylesheet, findThemeStylesheet, findVariableStylesheet, loadTailwindTheme, parseSourceRef, parseTSX, sameContent, sourceKind, themeConfigFile, v4ColorVariable, writeColorVariable, writePlainCssAnimation, writeV4Animation, writeV4Theme, type Actor, type ExternalSymbolResolver, type FileDiff, type HistoryRemap, type ModuleResolver, type MutationResult, type MutationScope, type SourceChange, type TailwindTheme, type ThemeTokenWrite } from '@srivarsank/core';
import { createFileSymbolResolver } from './external-symbols.js';
import type { HistoryAction, HistoryStore, RestoreOrigin, RestoreStep } from './history-manager.js';
import { mergeChange } from './merge.js';
import { ProjectPaths } from './project-paths.js';
import { RevisionLog, changedPlaces, compareVersions, contentDigest, listElements, markDigest, type Move, type OutsideSave, type Place, type Revision, type Revived } from './revisions.js';
import { isTemplateFile, transformTemplateBatch } from './template-mutations.js';

export { contentDigest };

/**
 * Windows refuses to replace a file that another process (the dev server's watcher, antivirus)
 * has open for a moment. Retry briefly, as graceful-fs does, instead of failing the edit.
 */
export function retryBusy(rename: typeof fs.renameSync): typeof fs.renameSync {
  return (from, to) => {
    for (let attempt = 0; ; attempt++) {
      try { return rename(from, to); } catch (error: any) {
        if (!['EPERM', 'EACCES', 'EBUSY'].includes(error?.code) || attempt >= 40) throw error;
        Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 25);
      }
    }
  };
}

export interface ThemeChange extends ThemeTokenWrite {
  type: 'theme';
}

export interface MutationOperation extends MutationScope {
  operationId: string;
  filePath: string;
  expectedDigest: string;
  line: number;
  column: number;
  hash?: string;
  sideEffectDigests?: Record<string, string>;
  ifUnchanged?: boolean;
  /** Refuse the edit when an element it names is at another place now. */
  ifInPlace?: boolean;
  change: SourceChange | ThemeChange;
}

export function isThemeChange(change: MutationOperation['change'] | undefined): change is ThemeChange {
  return !!change && change.type === 'theme' && 'kind' in change && (change.kind === 'color' || change.kind === 'font');
}

function isThemeConfig(file: string): boolean {
  return /^tailwind\.config\.(js|cjs|mjs|ts|cts|mts)$/i.test(path.basename(file));
}

export function matchesSideEffectDigestKey(
  absFile: string,
  relFile: string,
  key: string,
  caseInsensitive: boolean,
): boolean {
  const absNorm = absFile.replace(/\\/g, '/');
  const relNorm = relFile.replace(/\\/g, '/').replace(/^\.\//, '');
  const k = key.replace(/\\/g, '/').replace(/^\.\//, '');
  if (caseInsensitive) return k.toLowerCase() === absNorm.toLowerCase() || k.toLowerCase() === relNorm.toLowerCase();
  return k === absNorm || k === relNorm;
}

interface BufferState {
  file: string;
  before: string;
  after: string;
  mode: number;
  temporary?: string;
  aliases?: Set<string>;
  /** The version of `before`. */
  digest: string;
  /** Where this save leaves the elements, and which ones get new text. */
  moves: Map<string, Move>;
  rewritten: Set<string>;
  added: string[];
  /** For Undo and Redo, the version that the save brings back, and the steps that lead there. */
  back?: string;
  steps?: RestoreStep[];
  /** The name that History has for the file. */
  name?: string;
  /** The version of `after`, once it is saved. */
  version?: string;
}

const placeKey = ({ line, column }: Place) => `${line}:${column}`;

/** The elements that one step of a restoration brings back from another version than the one it leads to. */
function broughtBack(origin: RestoreOrigin | undefined, moves: ReadonlyMap<string, Place>): Revived {
  const stayed = new Set([...moves.values()].map(placeKey));
  return [...origin?.moves ?? []].map(([from, now]) => ({ version: origin!.version, from, to: placeKey(now) })).filter(({ to }) => !stayed.has(to));
}

/** The same for all steps of a restoration of one file. `moves`, `brought` and `created` are what each step does. */
function findRevived(digest: string, steps: RestoreStep[], moves: ReadonlyMap<string, Place>[], brought: Revived[], created: string[][]): Revived {
  let revived: Revived = [], version: string | undefined = digest;
  steps.forEach(({ versions }, i) => {
    revived = revived.flatMap(item => { const now = moves[i].get(item.to); return now ? [{ ...item, to: placeKey(now) }] : []; });
    revived.push(...brought[i]);
    // Up to the first step with changes by others in it, each leads to a version that the file had. For the last step that says enough.
    version = version && versions?.[0] === version ? versions[1] : undefined;
    if (version && i < steps.length - 1) for (const at of created[i]) revived.push({ version, from: at, to: at });
  });
  return revived;
}

/** The place that a source reference names. A local reference counts its columns from 0. */
function refPlace(ref: string | undefined) {
  const point = parseSourceRef(ref, { allowLocal: true, minCoord: 0 });
  return point && { ...point, column: point.column + (point.local ? 1 : 0) };
}

/** Whether an edit works on the place its element has among others, or puts something there, and does not name that place. */
const usesPlace = ({ type, placement, parentId }: SourceChange) =>
  type === 'duplicate' || type === 'arrange' || placement === 'after' || (type === 'attach' && !parentId);

/** Points an edit made on an older version at the same elements in the newest one. */
function followEdit(edit: MutationOperation & { change: SourceChange }, buffer: BufferState, revisions: RevisionLog, actor: Actor, page?: string): MutationOperation & { change: SourceChange } {
  if (edit.expectedDigest === buffer.digest) return edit;
  const { source, parentId, siblingId, sources, variant, classTarget, action, newIndex } = edit.change;
  if (newIndex !== undefined) throw new Error('STALE_DIGEST: The file changed, and this position can be another one now.');
  if (variant || (classTarget && classTarget.kind !== 'element')) revisions.refuseOutsideSaves(buffer.file, edit.expectedDigest);
  const type = edit.ifUnchanged ? 'unchanged' : edit.change.type;
  const follow = (place: Place) => {
    const now = revisions.follow(buffer.file, edit.expectedDigest, actor, type, place, page);
    if (edit.ifInPlace && placeKey(now) !== placeKey(place)) throw new Error('STALE_NODE: The file changed after you read it.');
    return now;
  };
  const followRef = <T extends string | undefined>(ref: T): T => {
    const point = refPlace(ref);
    if (!point) return ref;
    const { line, column, hash } = follow(point);
    return (point.local ? `line:${line}:col:${column - 1}` : `${point.file}:${line}:${column}`) + (hash ? `:${hash}` : '') as T;
  };
  const followed: MutationOperation & { change: SourceChange } = {
    ...edit, ...follow(edit), expectedDigest: buffer.digest,
    change: {
      ...edit.change, source: followRef(source), parentId: followRef(parentId), siblingId: followRef(siblingId),
      ...(sources ? { sources: sources.map(followRef) } : {}),
    },
  };
  const refuseOther = (place: Place, beside?: number) => revisions.refuseOtherParent(buffer.file, edit.expectedDigest, actor, place, page, beside);
  // One step forward or backward crosses the element next to it.
  if (usesPlace(edit.change)) refuseOther(edit, action === 'forward' ? 1 : action === 'backward' ? -1 : 0);
  const sibling = refPlace(siblingId);
  if (sibling) refuseOther(sibling);
  return followed;
}

/** Apply edits in memory before any file write. */
export class MutationService {
  private queue: Promise<unknown> = Promise.resolve();
  private completed = new Map<string, { signature: string; result: MutationResult; applied?: MutationOperation[] }>();
  /** The IDs that were in `completed` before. shortcut: a request repeated after 100,000 later ones runs again, keep more when that can happen. */
  private forgotten = new Set<string>();
  readonly projectRoot: string;
  readonly revisions: RevisionLog;
  private paths: ProjectPaths;

  constructor(projectRoot: string, private readonly options: {
    rename?: typeof fs.renameSync;
    onPersist?: (diffs: FileDiff[], operations: MutationOperation[], meta: { selectionRemaps: HistoryRemap[]; deletedSourceIds: string[]; createdSourceIds: string[]; actor: Actor }) => void;
    onRestore?: (diffs: { file: string; before: string; after: string }[]) => void;
    /** Tailwind theme for class edits; defaults to the project's own theme. */
    theme?: () => TailwindTheme;
    /** Called for every file that a save wrote, with where its elements went. A jump through History is one save for each of its steps. */
    onSaved?: (file: string, moves: ReadonlyMap<string, Place>, from: string, to: string, origin?: RestoreOrigin) => void;
    /** Why the element at this place cannot be edited, if it is known to be read-only. */
    readOnlyReason?: (file: string, line: number, column: number) => string | undefined;
    /** Called as soon as Glide reads a file that another program saved. */
    onOutsideSave?: (save: OutsideSave) => void;
    onUnseenSave?: (file: string) => void;
    /** Whether anything is known about elements of this file that holds only as long as its version has a name. */
    needsVersion?: (file: string) => boolean;
    /** The versions that Undo and Redo can ask about. */
    keptVersions?: () => Set<string>;
  } = {}) {
    this.paths = new ProjectPaths(projectRoot);
    this.revisions = new RevisionLog(options.onOutsideSave, file => this.paths.contains(file), options.onUnseenSave, options.needsVersion, options.keptVersions);
    this.projectRoot = this.paths.root;
  }

  private readonly theme = (): TailwindTheme => this.options.theme?.() ?? loadTailwindTheme(this.projectRoot);

  /** What a transaction saved, with each operation on the element it was applied to. An outside save can have moved that one. */
  applied(transactionId: string): MutationOperation[] {
    return this.completed.get(transactionId)?.applied ?? [];
  }

  /** `page` tells the user's editor tabs apart. `beforeSave` runs after every check, right before the files are written. */
  execute(transactionId: string, operations: MutationOperation[], actor: Actor = 'you', page?: string, beforeSave?: () => void): Promise<MutationResult> {
    const run = this.queue.then(() => this.apply(transactionId, operations, actor, page, undefined, beforeSave));
    this.queue = run.catch(() => undefined);
    return run;
  }

  /** The answer to a request that is sent again. It was saved already, so without its answer it is refused. */
  private answered(transactionId: string, signature: string): MutationResult | undefined {
    const previous = this.completed.get(transactionId);
    if (previous && previous.signature !== signature) throw new Error('TRANSACTION_CONFLICT: This ID belongs to another request.');
    if (this.forgotten.has(transactionId)) throw new Error('ALREADY_SAVED: This was saved before. Look at the file as it is now, and try again only if it is missing.');
    return previous?.result;
  }

  /** Results are kept only so a retried request gets the same answer. In a long session the oldest leaves its ID. */
  private remember(transactionId: string, answer: { signature: string; result: MutationResult; applied?: MutationOperation[] }): void {
    this.completed.set(transactionId, answer);
    if (this.completed.size <= 200) return;
    const oldest = this.completed.keys().next().value!;
    this.completed.delete(oldest);
    this.forgotten.add(oldest);
    if (this.forgotten.size > 100_000) this.forgotten.delete(this.forgotten.keys().next().value!);
  }

  restoreHistory(transactionId: string, history: HistoryStore, action: HistoryAction, page?: string): Promise<MutationResult> {
    const run = this.queue.then(() => {
      if (!transactionId) throw new Error('INVALID_TRANSACTION: A transaction needs an ID.');
      const signature = `history:${JSON.stringify(action)}`;
      const previous = this.answered(transactionId, signature);
      if (previous) return previous;
      // A place that a lookup on the page could not make out stays read-only for edits that are made there. This takes back a
      // change that Glide recorded itself, and finds it in the file and not on the page.
      const plan = history.prepareRestore(action, {
        read: name => {
          const file = this.paths.sourceFile(name), content = fs.readFileSync(file, 'utf8');
          return { content, version: this.revisions.observe(file, content) };
        },
        savers: (name, content, version) => this.revisions.saversSince(this.paths.sourceFile(name), content, version),
        isReplaced: (name, version, places, isBack) => this.revisions.isReplaced(this.paths.sourceFile(name), version, places, isBack),
        theme: this.theme,
      });
      if (!plan.writes.length) {
        plan.confirm();
        const result: MutationResult = {
          transactionId, success: true, changedFiles: [], operationResults: [], selectionRemaps: [], deletedSourceIds: [], createdSourceIds: [],
        };
        this.remember(transactionId, { signature, result });
        return result;
      }
      const operations = plan.writes.map((diff, index): MutationOperation => ({
        operationId: `${transactionId}:${index}`, filePath: diff.file, expectedDigest: contentDigest(diff.before),
        line: 1, column: 1, change: { type: 'restore' },
      }));
      return this.apply(transactionId, operations, 'you', page, {
        writes: plan.writes,
        confirm: plan.confirm,
        unfinished: plan.unfinished,
        signature,
        selectionRemaps: plan.selectionRemaps,
        deletedSourceIds: plan.deletedSourceIds,
        createdSourceIds: plan.createdSourceIds,
      });
    });
    this.queue = run.catch(() => undefined);
    return run;
  }

  private openBuffer(file: string, before = fs.readFileSync(file, 'utf8'), mode = fs.statSync(file).mode): BufferState {
    return {
      file, before, after: before, mode, digest: this.revisions.observe(file, before),
      moves: new Map(), rewritten: new Set(), added: [],
    };
  }

  private verifySideEffectDigest(
    buffer: BufferState,
    operations: MutationOperation[],
    requireDigest = false,
  ): void {
    const absNorm = buffer.file.replace(/\\/g, '/');
    const relNorm = this.paths.relative(buffer.file);
    const caseInsensitive = process.platform === 'win32' || /^[a-z]:/i.test(absNorm);
    let matched = 0;
    for (const op of operations) {
      if (!op.sideEffectDigests) continue;
      for (const [key, expected] of Object.entries(op.sideEffectDigests)) {
        if (!matchesSideEffectDigestKey(absNorm, relNorm, key, caseInsensitive)) continue;
        matched++;
        this.revisions.refuseOutsideSaves(buffer.file, expected);
      }
    }
    if (requireDigest && matched === 0) {
      throw new Error(`STALE_DIGEST: Digest required for side-effect file ${relNorm}.`);
    }
  }

  private resolveFile(file: string): string {
    const resolved = this.paths.sourceFile(file);
    const kind = sourceKind(resolved);
    if (kind === 'other' || kind === 'css') {
      throw new Error('UNSUPPORTED_OPERATION: Glide cannot save edits to this file type yet. Edit it in source.');
    }
    return resolved;
  }

  private apply(transactionId: string, operations: MutationOperation[], actor: Actor, page: string | undefined, restoration?: {
    writes: (FileDiff & { steps: RestoreStep[] })[];
    confirm: () => void;
    /** Called for a file that could not be put back when the restore failed. */
    unfinished: (file: string) => void;
    signature: string;
    selectionRemaps?: HistoryRemap[];
    deletedSourceIds?: string[];
    createdSourceIds?: string[];
  }, beforeSave?: () => void): MutationResult {
    const failure = (error: string): MutationResult => ({
      transactionId, success: false, error, changedFiles: [], selectionRemaps: [],
      operationResults: operations.map(op => ({ operationId: op.operationId, ok: false, error })),
    });
    const buffers = new Map<string, BufferState>();
    const written: BufferState[] = [];
    const rename = retryBusy(this.options.rename ?? fs.renameSync);
    /** Whether the file's path still leads to that file. A folder above it can be a link to another one by now. */
    const inPlace = ({ file }: BufferState) => {
      const themeFile = path.extname(file).toLowerCase() === '.css' || isThemeConfig(file);
      return (themeFile ? this.paths.sourceFile(file) : this.resolveFile(file)) === file;
    };
    try {
      if (!transactionId || !operations.length) throw new Error('INVALID_TRANSACTION: A transaction needs an ID and operations.');
      const signature = restoration?.signature || contentDigest(JSON.stringify(operations));
      const previous = this.answered(transactionId, signature);
      if (previous) return previous;
      const ids = new Set<string>();
      const targets = operations.map(op => {
        if (!op.operationId || ids.has(op.operationId)) throw new Error('INVALID_OPERATION: Operation IDs must be unique.');
        ids.add(op.operationId);
        if (!Number.isInteger(op.line) || op.line < 1 || !Number.isInteger(op.column) || op.column < 1) {
          throw new Error('INVALID_TARGET: Source coordinates are missing.');
        }
        const css = path.extname(op.filePath).toLowerCase() === '.css';
        const config = isThemeConfig(op.filePath);
        const themeWrite = isThemeChange(op.change);
        // A page transition's stylesheet is restored with history. A theme token is written to the v4 stylesheet or the v3 config.
        if ((css || config) && !restoration && !themeWrite) throw new Error('UNSUPPORTED_OPERATION: Glide cannot save edits to this file type yet. Edit it in source.');
        if (themeWrite && !css && !config) throw new Error('INVALID_TARGET: A theme token is written in the Tailwind stylesheet or config.');
        const file = css || config ? this.paths.sourceFile(op.filePath) : this.resolveFile(op.filePath);
        let buffer = buffers.get(file);
        if (!buffer) {
          buffer = this.openBuffer(file);
          buffers.set(file, buffer);
        }
        // Only elements can be followed. Undo and theme edits replace what they saw.
        if ((restoration || themeWrite) && !sameContent(op.expectedDigest, buffer.digest)) {
          throw new Error(`STALE_DIGEST: File changed before operation ${op.operationId}.`);
        }
        return buffer;
      });
      let selectionRemaps: HistoryRemap[] = (restoration?.selectionRemaps ?? []).map(remap => ({
        ...remap,
        newCoordinates: { ...remap.newCoordinates },
      }));
      // A change can name its file by another spelling than its buffer: a lower-case drive letter, or a link inside the project.
      const spellings = new Map<string, BufferState | undefined>();
      const bufferNamed = (file: string): BufferState | undefined => {
        if (!spellings.has(file)) {
          let buffer: BufferState | undefined;
          try { buffer = buffers.get(this.paths.sourceFile(file)); } catch { /* A step in the history can name a link that is gone. */ }
          spellings.set(file, buffer);
        }
        return spellings.get(file);
      };
      let deletedSourceIds: string[] = [...(restoration?.deletedSourceIds ?? [])];
      let createdSourceIds: string[] = [...(restoration?.createdSourceIds ?? [])];
      const applied = [...operations];
      const rewrittenSourceIds: string[] = [];
      const variableWrites: { file: string; variable: string; channels: boolean; hasAlphaSlot?: boolean; dark: boolean; value: string }[] = [];
      const externalSnapshots = new Map<string, { content: string; mode: number }>();
      const openSideEffectBuffer = (
        targetFile: string,
        opts: { requireDigest?: boolean; ops?: MutationOperation[] } = {},
      ): BufferState => {
        const resolved = this.paths.sourceFile(targetFile);
        let existing = buffers.get(resolved);
        if (!existing) {
          const snap = externalSnapshots.get(resolved);
          existing = this.openBuffer(resolved, snap?.content, snap?.mode);
          buffers.set(resolved, existing);
        }
        this.verifySideEffectDigest(existing, opts.ops ?? operations, opts.requireDigest ?? false);
        if (opts.requireDigest && opts.ops) {
          this.verifySideEffectDigest(existing, operations, false);
        }
        return existing;
      };
      const readBuffer = (canonical: string): string | null => {
        const existing = buffers.get(canonical);
        if (existing) return existing.before;
        const snap = externalSnapshots.get(canonical);
        if (snap) return snap.content;
        try {
          const content = fs.readFileSync(canonical, 'utf8');
          const mode = fs.statSync(canonical).mode;
          externalSnapshots.set(canonical, { content, mode });
          return content;
        } catch {
          return null;
        }
      };
      const recordRemaps = (
        buffer: BufferState,
        remaps: Array<{ oldLine: number; oldColumn: number; oldHash: string; newHash: string; newCoordinates: { line: number; column: number } }>,
        removed: Array<{ line: number; column: number }> = [],
      ) => {
        const newDigest = contentDigest(buffer.after);
        const canonical = buffer.file.replace(/\\/g, '/');
        const aliases = new Set([canonical, ...(buffer.aliases ?? [])]);
        for (const { oldLine, oldColumn, oldHash, newHash, newCoordinates } of remaps) {
          buffer.moves.set(`${oldLine}:${oldColumn}`, { ...newCoordinates, hash: newHash, oldHash });
        }
        for (const file of aliases) {
          rewrittenSourceIds.push(...[...buffer.rewritten].map(place => `${file}:${place}`));
          deletedSourceIds.push(...removed.map(node => `${file}:${node.line}:${node.column}`));
          selectionRemaps.push(...remaps.map(remap => ({
            oldSourceId: `${file}:${remap.oldLine}:${remap.oldColumn}`,
            oldHash: remap.oldHash, newHash: remap.newHash,
            newDigest,
            newCoordinates: remap.newCoordinates,
            ...(buffer.rewritten.has(`${remap.oldLine}:${remap.oldColumn}`) ? { rewritten: true } : {}),
          })));
        }
      };
      const recordFileResult = (
        buffer: BufferState,
        edits: MutationOperation[],
        transformed: {
          code: string;
          created: Array<{ line: number; column: number }>;
          removed: Array<{ line: number; column: number }>;
          remaps: Array<{ oldLine: number; oldColumn: number; oldHash: string; newHash: string; newCoordinates: { line: number; column: number } }>;
        },
      ) => {
        createdSourceIds.push(...transformed.created.map(node => `${edits[0].filePath.replace(/\\/g, '/')}:${node.line}:${node.column}`));
        const canonical = buffer.file.replace(/\\/g, '/');
        for (const edit of edits) {
          const alias = edit.filePath.replace(/\\/g, '/');
          if (alias && alias !== canonical) {
            (buffer.aliases ??= new Set()).add(alias);
          }
          if (edit.change.type === 'text') buffer.rewritten.add(placeKey(edit));
        }
        recordRemaps(buffer, transformed.remaps, transformed.removed);
      };
      let moduleResolver: ModuleResolver | null = null;
      const getModuleResolver = () => (moduleResolver ??= createModuleResolver(this.projectRoot, this.paths));
      let cachedTheme: TailwindTheme | undefined;
      const getTheme = () => (cachedTheme ??= this.theme());
      const jsxBatches: Array<{
        buffer: BufferState;
        edits: MutationOperation[];
        resolvedChains: Map<string, Set<string>>;
        resolveExternalSymbol: ExternalSymbolResolver;
      }> = [];
      const primaryBuffers = [...buffers.values()];
      for (const buffer of primaryBuffers) {
        if (restoration) {
          const { file: name, after, versions, steps, added = [] } = restoration.writes[targets.indexOf(buffer)];
          // Without `versions`, the file is not at the version that this starts from, so it does not go back to an older one either.
          // With the same text it still does the same at every place, so its moves hold for the elements that are there now.
          Object.assign(buffer, { name, after, added, steps, back: versions?.[1] });
          if (!isTemplateFile(buffer.file) && sourceKind(buffer.file) !== 'css') {
            parseTSX(buffer.after, { filePath: buffer.file, ...(isThemeConfig(buffer.file) ? { jsx: false } : {}) });
          }
          continue;
        }
        const sent = operations.filter((_, index) => targets[index] === buffer);
        if (path.extname(buffer.file).toLowerCase() === '.css' || isThemeConfig(buffer.file)) {
          let next = buffer.before;
          const configFile = isThemeConfig(buffer.file);
          const write = configFile ? writeV3Theme : writeV4Theme;
          for (const edit of sent) {
            if (!isThemeChange(edit.change)) throw new Error('INVALID_OPERATION: A change kind is required.');
            const ref = edit.change.kind === 'color'
              ? (configFile ? v3ColorVariable(next, edit.change.name) : v4ColorVariable(next, edit.change.name))
              : null;
            if (ref) {
              const cssFile = findVariableStylesheet(this.projectRoot, ref.variable, edit.change.mode === 'dark');
              if (!cssFile) throw new Error("UNSUPPORTED_OPERATION: This token's CSS variable is not in a stylesheet.");
              variableWrites.push({
                file: this.paths.sourceFile(cssFile), variable: ref.variable, channels: ref.channels,
                hasAlphaSlot: ref.hasAlphaSlot, dark: edit.change.mode === 'dark', value: checkedThemeToken(edit.change),
              });
              continue;
            }
            if (edit.change.mode === 'dark') throw new Error('UNSUPPORTED_OPERATION: This token has no .dark value.');
            next = write(next, edit.change);
          }
          buffer.after = next;
          continue;
        }
        const edits = sent.map(edit => {
          const change = edit.change;
          if (!change || typeof change.type !== 'string') throw new Error('INVALID_OPERATION: A change kind is required.');
          if (isThemeChange(change)) throw new Error('INVALID_TARGET: A theme token is written in a stylesheet.');
          const refs = [change.source, change.parentId, change.siblingId, ...(change.sources || [])].filter(Boolean);
          for (const ref of refs) {
            if (typeof ref !== 'string') throw new Error('INVALID_TARGET: Invalid source reference.');
            if (/^line:[1-9]\d*:col:\d+(?::[a-fA-F0-9]+)?$/.test(ref)) continue;
            const match = ref.match(/^(.*?):\d+:\d+(?::[a-fA-F0-9]+)?$/);
            if (!match) throw new Error('INVALID_TARGET: Select an authored source element. A canvas selector is not a source reference.');
            // Windows paths may differ only in drive-letter/case spelling. Compare
            // resolved filesystem identities rather than their displayed strings.
            if (path.relative(this.resolveFile(match[1]), buffer.file) !== '') throw new Error('INVALID_TARGET: Structural references must belong to the same file.');
          }
          if (actor === 'agent' && (change.type === 'insert-markup' || change.type === 'duplicate')) {
            const added = JSON.stringify([edit.expectedDigest, edit.line, edit.column, change]);
            this.revisions.refuseRepeat(buffer.file, edit.expectedDigest, added);
            buffer.added.push(added);
          }
          const followed = followEdit({ ...edit, change }, buffer, this.revisions, actor, page);
          const { parentId, sources = [] } = followed.change;
          // Read-only means that a lookup could not tell what the page shows there. What an element is in comes from the file, so a
          // component with that mark still takes something next to an element written inside it.
          for (const place of [followed, ...[parentId, ...sources].map(refPlace)]) {
            const readOnly = place && this.options.readOnlyReason?.(buffer.file, place.line, place.column);
            if (readOnly) throw new Error(readOnly);
          }
          applied[operations.indexOf(edit)] = followed;
          return followed;
        });
        if (isTemplateFile(buffer.file)) {
          const transformed = transformTemplateBatch(buffer.file, buffer.before, edits, getTheme());
          buffer.after = transformed.code;
          recordFileResult(buffer, edits, transformed);
          continue;
        }
        const resolvedChains = new Map<string, Set<string>>();
        const recordChain = (target: string, files: Iterable<string>) => {
          let set = resolvedChains.get(target);
          if (!set) {
            set = new Set<string>();
            resolvedChains.set(target, set);
          }
          for (const cf of files) set.add(cf);
        };
        const resolveExternalSymbol = createFileSymbolResolver(getModuleResolver(), buffer.file, {
          readFile: readBuffer,
          onResolve: ({ file, chainFiles, fromFile }) => {
            recordChain(file, chainFiles);
            if (fromFile && fromFile !== buffer.file) {
              recordChain(file, [fromFile, ...(resolvedChains.get(fromFile) ?? [])]);
            }
          },
        });
        jsxBatches.push({ buffer, edits, resolvedChains, resolveExternalSymbol });
      }
      if (jsxBatches.length > 0) {
        const tx = transformJSXTransaction(
          jsxBatches.map(item => ({
            filePath: item.buffer.file,
            source: item.buffer.before,
            operations: item.edits as JSXMutation[],
            resolveExternalSymbol: item.resolveExternalSymbol,
          })),
          { theme: getTheme() },
        );
        const batchByFile = new Map(jsxBatches.map(item => [item.buffer.file, item]));
        for (const sideEffect of tx.sideEffects) {
          const extKind = sourceKind(sideEffect.targetFile);
          if (extKind !== 'jsx' && extKind !== 'ts') {
            throw new Error('UNSUPPORTED_OPERATION: Cross-file edits only support JSX and TypeScript files.');
          }
          const sourceBatch = sideEffect.sourceFile ? batchByFile.get(sideEffect.sourceFile) : undefined;
          const sourceOps = sourceBatch?.edits ?? operations;
          const extBuffer = openSideEffectBuffer(sideEffect.targetFile, { requireDigest: true, ops: sourceOps });
          const extRel = this.paths.relative(extBuffer.file);
          const extCanonical = extBuffer.file.replace(/\\/g, '/');
          if (extRel && extRel !== extCanonical) {
            (extBuffer.aliases ??= new Set()).add(extRel);
          }
          for (const chainFile of sourceBatch?.resolvedChains.get(sideEffect.targetFile) ?? []) {
            // Lock intermediate barrel files in the buffer map so pre-persist check() catches TOCTOU.
            openSideEffectBuffer(chainFile, { requireDigest: true, ops: sourceOps });
          }
        }
        for (const extEdit of tx.externalEdits) {
          const extKind = sourceKind(extEdit.file);
          if (extKind !== 'jsx' && extKind !== 'ts') {
            throw new Error('UNSUPPORTED_OPERATION: Cross-file edits only support JSX and TypeScript files.');
          }
          const extBuffer = openSideEffectBuffer(extEdit.file);
          if (extBuffer.after !== extBuffer.before || targets.includes(extBuffer)) {
            throw new Error('UNSUPPORTED_OPERATION: Cannot combine theme and cross-file cva edits to the same file in one transaction.');
          }
          extBuffer.after = extEdit.code;
          if (extEdit.remaps?.length) {
            recordRemaps(extBuffer, extEdit.remaps);
          }
        }
        tx.files.forEach((transformed, index) => {
          const { buffer, edits } = jsxBatches[index];
          buffer.after = transformed.code;
          recordFileResult(buffer, edits, transformed);
        });
      }
      for (const edit of variableWrites) {
        const css = openSideEffectBuffer(edit.file);
        css.after = writeColorVariable(css.after, edit.variable, edit.value, { dark: edit.dark, channels: edit.channels, hasAlphaSlot: edit.hasAlphaSlot });
      }
      if (!restoration && operations.some(op => !isThemeChange(op.change) && op.change.pageTransition === 'dissolve')) {
        const cssFile = findMainStylesheet(this.projectRoot);
        if (!cssFile) throw new Error('UNSUPPORTED_OPERATION: Add a stylesheet before turning on page transitions.');
        const css = openSideEffectBuffer(cssFile);
        css.after = ensureViewTransition(css.after);
      }
      if (!restoration) {
        for (const op of operations) {
          const effect = isThemeChange(op.change) ? undefined : op.change?.animationEffect;
          if (!effect) continue;
          const spec = checkedAnimationSpec(effect.spec);
          if (effect.format === 'tailwind-v4') {
            const cssFile = findThemeStylesheet(this.projectRoot);
            if (!cssFile) throw new Error('UNSUPPORTED_OPERATION: Add a Tailwind stylesheet before adding an animation.');
            const css = openSideEffectBuffer(cssFile);
            css.after = writeV4Animation(css.after, spec);
          } else if (effect.format === 'tailwind-v3') {
            const cfgFile = themeConfigFile(this.projectRoot);
            if (!cfgFile) throw new Error('UNSUPPORTED_OPERATION: Add a Tailwind config file before adding an animation.');
            const cfg = openSideEffectBuffer(cfgFile);
            cfg.after = writeV3Animation(cfg.after, spec);
            if (spec.trigger === 'in-view') {
              const cssFile = findMainStylesheet(this.projectRoot);
              if (!cssFile) throw new Error('UNSUPPORTED_OPERATION: Add a stylesheet before adding an in-view scroll animation.');
              const css = openSideEffectBuffer(cssFile);
              css.after = ensureViewTimelineRule(css.after);
            }
          } else if (effect.format === 'css') {
            const cssFile = findMainStylesheet(this.projectRoot);
            if (!cssFile) throw new Error('UNSUPPORTED_OPERATION: Add a stylesheet before adding an animation.');
            const css = openSideEffectBuffer(cssFile);
            css.after = writePlainCssAnimation(css.after, spec);
          }
        }
      }
      for (const buffer of buffers.values()) {
        if (buffer.after !== buffer.before) {
          buffer.temporary = path.join(path.dirname(buffer.file), `.glide-${randomUUID()}.tmp`);
          fs.writeFileSync(buffer.temporary, buffer.after, { encoding: 'utf8', flag: 'wx', mode: buffer.mode });
        }
      }
      const check = (buffer: BufferState) => {
        if (!inPlace(buffer) || fs.readFileSync(buffer.file, 'utf8') !== buffer.before) {
          throw new Error('STALE_DIGEST: File changed before persistence.');
        }
      };
      for (const buffer of buffers.values()) check(buffer);
      beforeSave?.();
      for (const buffer of buffers.values()) {
        if (!buffer.temporary) {
          // The text can be the same with other elements in it. Then only the version changes.
          if (buffer.steps && buffer.back !== buffer.digest) written.push(buffer);
          continue;
        }
        check(buffer);
        rename(buffer.temporary, buffer.file);
        buffer.temporary = undefined;
        written.push(buffer);
      }
      if (restoration) {
        // Steps that cancel each other out can still name elements. A file that stays at its version has the ones it had.
        const changed = (id: string) => {
          const place = parseSourceRef(id, { allowHash: false }), buffer = place && bufferNamed(place.file);
          return !!buffer && written.includes(buffer);
        };
        selectionRemaps = selectionRemaps.filter(remap => changed(remap.oldSourceId));
        deletedSourceIds = deletedSourceIds.filter(changed);
        createdSourceIds = createdSourceIds.filter(changed);
      }
      for (const remap of restoration ? selectionRemaps : []) {
        const place = parseSourceRef(remap.oldSourceId, { allowHash: false });
        const buffer = place && bufferNamed(place.file);
        if (!buffer) continue;
        buffer.moves.set(placeKey(place), { ...remap.newCoordinates, hash: remap.newHash, oldHash: remap.oldHash });
        if (!remap.rewritten || remap.newHash === remap.oldHash) continue;
        buffer.rewritten.add(placeKey(place));
        rewrittenSourceIds.push(remap.oldSourceId);
      }
      restoration?.confirm();
      for (const buffer of written) {
        const { moves, rewritten, added, back } = buffer;
        buffer.version = this.revisions.commit(buffer.file, buffer.after, { actor, page, moves, rewritten, added, back });
      }
      for (const remap of selectionRemaps) {
        const place = parseSourceRef(remap.oldSourceId, { allowHash: false });
        const buffer = place && bufferNamed(place.file);
        // A file that the edit did not change stays at its version.
        if (buffer) remap.newDigest = buffer.version ?? buffer.digest;
      }
      if (restoration) {
        if (written.length) this.options.onRestore?.(written.map(({ file, before, after }) => ({ file, before, after })));
      } else if (written.length) {
        this.options.onPersist?.(
          written.map(({ file, before, after, digest, version, added, aliases }) => ({
            file,
            before,
            after,
            versions: [digest, version!],
            ...(added.length ? { added } : {}),
            ...(aliases?.size ? { aliases: [...aliases] } : {}),
          })),
          applied,
          {
            selectionRemaps,
            deletedSourceIds,
            createdSourceIds,
            actor,
          },
        );
      }
      const revived = new Map<string, Revived>();
      for (const { file, before, moves, digest, version, steps = [] } of written) {
        if (!steps.length) this.options.onSaved?.(file, moves, digest, version!);
        // A file can be there under more than one name.
        const placesOf = (ids: string[]) => [...new Set(ids.flatMap(id => {
          const place = parseSourceRef(id, { allowHash: false });
          return place && bufferNamed(place.file)?.file === file ? [placeKey(place)] : [];
        }))];
        const moved: Map<string, Place>[] = [], saves: Revision[] = [];
        let from = digest, old = before;
        for (const step of steps) {
          // Another program can have put the same text back since. Then History gets the names that the versions have now.
          const to = step === steps.at(-1) ? version! : step.versions?.[0] === from ? step.versions![1] : markDigest(contentDigest(step.after));
          const stepMoves = new Map<string, Place>();
          for (const { oldSourceId, newCoordinates } of step.selectionRemaps) {
            const place = parseSourceRef(oldSourceId, { allowHash: false });
            if (place && bufferNamed(place.file)?.file === file) stepMoves.set(placeKey(place), newCoordinates);
          }
          const origin = step.origin?.version === to ? undefined : step.origin;
          step.rename(from, to);
          this.options.onSaved?.(file, stepMoves, from, to, origin);
          moved.push(stepMoves);
          saves.push({ actor, before: old, beforeDigest: from, moves: stepMoves as Map<string, Move>, rewritten: new Set(), revived: broughtBack(origin, stepMoves) });
          [from, old] = [to, step.after];
        }
        revived.set(file, findRevived(digest, steps, moved, saves.map(save => save.revived!), steps.map(step => placesOf(step.createdSourceIds))));
        // A jump is one save, but a change in History can name the version after any of its steps.
        if (saves.length) this.revisions.noteSteps(file, saves);
      }
      const result: MutationResult = {
        transactionId, success: true,
        changedFiles: written.map(buffer => ({
          path: buffer.file,
          relativePath: this.paths.relative(buffer.file),
          oldDigest: buffer.digest,
          newDigest: buffer.version!,
          revisionId: randomUUID(),
          ...(revived.get(buffer.file)?.length ? { revived: revived.get(buffer.file) } : {}),
        })),
        operationResults: operations.map(op => ({ operationId: op.operationId, ok: true })),
        selectionRemaps,
        deletedSourceIds,
        createdSourceIds,
        rewrittenSourceIds,
      };
      this.remember(transactionId, { signature, result, applied });
      return result;
    } catch (error) {
      let reason = error instanceof Error ? error.message : String(error);
      for (const buffer of written.reverse()) {
        if (buffer.after === buffer.before) continue;
        let recovery: string | undefined;
        try {
          const conflict = new Error(`RECOVERY_CONFLICT: Could not put ${this.paths.relative(buffer.file)} back, because another program changed it at the same moment.`);
          let here = false;
          try { here = inPlace(buffer); } catch { /* It leads out of the project. */ }
          if (!here) throw conflict;
          const now = fs.readFileSync(buffer.file, 'utf8');
          // An undo is also taken out of a text that another program saved in between, if that can be done exactly.
          const back = now === buffer.after ? buffer.before : restoration ? mergeChange(buffer.file, buffer.after, buffer.before, now, this.theme) : null;
          // An element that the other program put in the place of the one that changed is not for Glide to change.
          const replaced = () => {
            const { gone } = compareVersions(buffer.file, buffer.after, now);
            return changedPlaces(buffer.file, buffer.after, buffer.before).some(place => gone.includes(place));
          };
          if (back === null || (now !== buffer.after && replaced()) || (back !== buffer.before && !listElements(buffer.file, back))) throw conflict;
          recovery = path.join(path.dirname(buffer.file), `.glide-${randomUUID()}.tmp`);
          fs.writeFileSync(recovery, back, { encoding: 'utf8', flag: 'wx', mode: buffer.mode });
          retryBusy((from, to) => {
            // What another program saved since must not be lost, also while the file is busy.
            if (fs.readFileSync(to, 'utf8') !== now) throw conflict;
            (this.options.rename ?? fs.renameSync)(from, to);
          })(recovery, buffer.file);
          recovery = undefined;
        } catch (rollbackError) {
          reason += ` ${String(rollbackError)}`;
          if (buffer.name) restoration?.unfinished(buffer.name);
        } finally {
          if (recovery) {
            try { fs.rmSync(recovery, { force: true }); } catch {}
          }
        }
      }
      return failure(reason);
    } finally {
      for (const buffer of buffers.values()) {
        if (buffer.temporary) {
          try { fs.rmSync(buffer.temporary, { force: true }); } catch {}
        }
      }
    }
  }
}
