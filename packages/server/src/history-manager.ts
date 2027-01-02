import * as crypto from 'crypto';
import * as path from 'path';
import { type Actor, type HistoryEntry, type HistoryRemap, type HistoryStepName, type FileDiff, type TailwindTheme, parseSourceRef } from '@srivarsank/core';
import { lineDigest, type OwnSaves } from './editor-git.js';
import { mergeChange } from './merge.js';
import { changedPlaces, compareVersions, contentDigest, listElements } from './revisions.js';

/** What one step of Undo, Redo or a jump does to one file. */
export interface RestoreStep {
  after: string;
  /** The versions it leads from and to, and what gives the step the ones that the file really had. */
  versions?: FileDiff['versions'];
  rename(from: string, to: string): void;
  selectionRemaps: HistoryRemap[];
  createdSourceIds: string[];
  origin?: RestoreOrigin;
}

/** For a step merged with later changes, or that comes after one: the version it takes elements from, and where those are now. */
export interface RestoreOrigin {
  version: string;
  moves: ReadonlyMap<string, { line: number; column: number }>;
}

interface HistoryTransition {
  selectionRemaps: HistoryRemap[];
  deletedSourceIds: string[];
  createdSourceIds: string[];
}

function normalizePath(file: string): string {
  return file.replace(/\\/g, '/');
}

function cleanPathKey(file: string): string {
  return normalizePath(file).replace(/^\.\//, '').toLowerCase();
}

function pathsMatch(a: string, b: string): boolean {
  const pa = cleanPathKey(a);
  const pb = cleanPathKey(b);
  if (!pa || !pb) return pa === pb;
  return pa === pb || pa.endsWith('/' + pb) || pb.endsWith('/' + pa);
}

function isAbsolutePath(file: string): boolean {
  return file.startsWith('/') || /^[a-z]:\//i.test(file);
}

function resolvePathKey(file: string, projectRoot?: string): string {
  const norm = normalizePath(file);
  if (!projectRoot) return cleanPathKey(norm);
  if (isAbsolutePath(norm)) return path.posix.normalize(norm).toLowerCase();
  const root = normalizePath(projectRoot).replace(/\/+$/, '');
  return path.posix.normalize(`${root}/${norm}`).toLowerCase();
}

function matchesPath(a: string, b: string, projectRoot?: string): boolean {
  if (projectRoot) return resolvePathKey(a, projectRoot) === resolvePathKey(b, projectRoot);
  return pathsMatch(a, b);
}

function matchesAlias(alias: string, file: string, projectRoot?: string): boolean {
  if (projectRoot) return resolvePathKey(alias, projectRoot) === resolvePathKey(file, projectRoot);
  return cleanPathKey(alias) === cleanPathKey(file);
}

function diffMatchesPath(diff: FileDiff, file: string, projectRoot?: string): boolean {
  if (matchesPath(diff.file, file, projectRoot)) return true;
  return diff.aliases?.some(alias => matchesAlias(alias, file, projectRoot)) ?? false;
}

function parseSourceId(sourceId: string): { file: string; line: number; column: number } | null {
  const parsed = parseSourceRef(sourceId, { allowHash: false, minCoord: 1 });
  return parsed ? { file: parsed.file, line: parsed.line, column: parsed.column } : null;
}

/** For a store without a project root. */
function sameSourceId(a: string, b: string): boolean {
  if (a === b) return true;
  const pa = parseSourceId(a);
  const pb = parseSourceId(b);
  if (!pa || !pb || pa.line !== pb.line || pa.column !== pb.column) return false;
  return pathsMatch(pa.file, pb.file);
}

function hashesCompatible(a: string, b: string): boolean {
  return !a || !b || a === b || a === '00000000' || b === '00000000';
}

function fileDigest(content: string): string {
  return crypto.createHash('sha256').update(content).digest('hex');
}

function diffPaths(diff: FileDiff): string[] {
  return diff.aliases?.length ? [diff.file, ...diff.aliases] : [diff.file];
}

function findMatchingDiff(file: string, diffs: FileDiff[], projectRoot?: string): FileDiff | undefined {
  const norm = normalizePath(file);
  const exact = diffs.find(d => diffPaths(d).some(p => normalizePath(p) === norm));
  if (exact) return exact;
  const lower = norm.toLowerCase();
  const caseExact = diffs.find(d => diffPaths(d).some(p => normalizePath(p).toLowerCase() === lower));
  if (caseExact) return caseExact;
  return diffs.find(d => diffMatchesPath(d, file, projectRoot));
}

function expandIdAliases(ids: string[], remaps: HistoryRemap[], diffs: FileDiff[], projectRoot?: string): string[] {
  const out = new Set<string>();
  for (const id of ids) {
    out.add(id);
    const parsed = parseSourceId(id);
    if (!parsed) continue;
    const diff = findMatchingDiff(parsed.file, diffs, projectRoot);
    const aliases = new Set<string>([parsed.file]);
    if (diff) {
      for (const file of diffPaths(diff)) aliases.add(normalizePath(file));
    }
    for (const remap of remaps) {
      const rp = parseSourceId(remap.oldSourceId);
      if (!rp) continue;
      if ((diff && findMatchingDiff(rp.file, diffs, projectRoot) === diff) || matchesPath(rp.file, parsed.file, projectRoot)) {
        aliases.add(rp.file);
      }
    }
    for (const file of aliases) {
      out.add(`${file}:${parsed.line}:${parsed.column}`);
    }
  }
  return [...out];
}

function entryTransition(entry: Pick<HistoryEntry, 'selectionRemaps' | 'deletedSourceIds' | 'createdSourceIds'>): HistoryTransition {
  return {
    selectionRemaps: (entry.selectionRemaps ?? []).map(remap => ({
      ...remap,
      newCoordinates: { ...remap.newCoordinates },
    })),
    deletedSourceIds: [...(entry.deletedSourceIds ?? [])],
    createdSourceIds: [...(entry.createdSourceIds ?? [])],
  };
}

/** The versions that two changes lead from and to, unless something else happened between them. */
function joinVersions(first: FileDiff['versions'], second: FileDiff['versions']): FileDiff['versions'] {
  return first && second && first[1] === second[0] ? [first[0], second[1]] : undefined;
}

function invertEntry(entry: HistoryEntry, projectRoot?: string): HistoryTransition {
  const beforeDigests = new Map<FileDiff, string>();
  const getBeforeDigest = (diff: FileDiff): string => {
    let cached = beforeDigests.get(diff);
    if (!cached) {
      cached = fileDigest(diff.before);
      beforeDigests.set(diff, cached);
    }
    return cached;
  };
  const selectionRemaps: HistoryRemap[] = [];
  for (const remap of entry.selectionRemaps ?? []) {
    const parsed = parseSourceId(remap.oldSourceId);
    if (!parsed) continue;
    const diff = findMatchingDiff(parsed.file, entry.diffs, projectRoot);
    selectionRemaps.push({
      oldSourceId: `${parsed.file}:${remap.newCoordinates.line}:${remap.newCoordinates.column}`,
      oldHash: remap.newHash,
      newHash: remap.oldHash,
      newDigest: diff ? getBeforeDigest(diff) : remap.newDigest,
      newCoordinates: { line: parsed.line, column: parsed.column },
      ...(remap.rewritten ? { rewritten: true } : {}),
    });
  }
  return {
    selectionRemaps,
    deletedSourceIds: expandIdAliases(entry.createdSourceIds ?? [], entry.selectionRemaps ?? [], entry.diffs, projectRoot),
    createdSourceIds: [...new Set(entry.deletedSourceIds ?? [])],
  };
}

/** Finds the entries for the same element as an ID, in their order, without comparing it with every one. */
function bySourceId<T>(entries: T[], idOf: (entry: T) => string, projectRoot?: string): (id: string) => T[] {
  const files = new Map<string, string>();
  // IDs of the same element always share a key. Without a project root the paths can differ in length, so the key has only the
  // file name, and other files with that name are left out after the lookup.
  const keyOf = (id: string) => {
    const parsed = parseSourceId(id);
    if (!parsed) return id;
    let file = files.get(parsed.file);
    if (file === undefined) {
      file = projectRoot ? resolvePathKey(parsed.file, projectRoot) : cleanPathKey(parsed.file).split('/').pop()!;
      files.set(parsed.file, file);
    }
    return `${file}:${parsed.line}:${parsed.column}`;
  };
  const byKey = new Map<string, T[]>();
  for (const entry of entries) {
    const key = keyOf(idOf(entry)), others = byKey.get(key);
    if (others) others.push(entry);
    else byKey.set(key, [entry]);
  }
  return id => {
    const found = byKey.get(keyOf(id)) ?? [];
    return projectRoot ? found : found.filter(entry => sameSourceId(idOf(entry), id));
  };
}

function composeTransitions(first: HistoryTransition, second: HistoryTransition, projectRoot?: string): HistoryTransition {
  const consumedSecondRemaps = new Set<HistoryRemap>();
  const consumedSecondDeletes = new Set<string>();
  const deleted = new Set<string>(first.deletedSourceIds);
  const created: string[] = [];
  const remaps: HistoryRemap[] = [];
  const secondDeletesOf = bySourceId(second.deletedSourceIds, id => id, projectRoot);
  const secondRemapsOf = bySourceId(second.selectionRemaps, remap => remap.oldSourceId, projectRoot);

  const firstMidIds = new Set<string>();
  for (const r1 of first.selectionRemaps) {
    const p1 = parseSourceId(r1.oldSourceId);
    if (p1) firstMidIds.add(`${p1.file}:${r1.newCoordinates.line}:${r1.newCoordinates.column}`);
  }

  for (const r1 of first.selectionRemaps) {
    const p1 = parseSourceId(r1.oldSourceId);
    if (!p1) continue;
    const midId = `${p1.file}:${r1.newCoordinates.line}:${r1.newCoordinates.column}`;
    const matchingDeletes = secondDeletesOf(midId);
    if (matchingDeletes.length) {
      for (const d2 of matchingDeletes) {
        if (d2 === midId || !firstMidIds.has(d2)) consumedSecondDeletes.add(d2);
      }
      deleted.add(r1.oldSourceId);
      continue;
    }

    const aliases = secondRemapsOf(midId);
    const compatible = aliases.filter(r => hashesCompatible(r1.newHash, r.oldHash));
    const r2 =
      compatible.find(r => !consumedSecondRemaps.has(r) && r.oldSourceId === midId)
      ?? compatible.find(r => r.oldSourceId === midId)
      ?? compatible.find(r => !consumedSecondRemaps.has(r))
      ?? compatible[0];
    if (r2) {
      consumedSecondRemaps.add(r2);
      for (const r2Alias of aliases) {
        if (!firstMidIds.has(r2Alias.oldSourceId)) consumedSecondRemaps.add(r2Alias);
      }
      remaps.push({
        oldSourceId: r1.oldSourceId,
        oldHash: r1.oldHash,
        newHash: r2.newHash,
        newDigest: r2.newDigest,
        newCoordinates: { ...r2.newCoordinates },
        ...(r1.rewritten || r2.rewritten ? { rewritten: true } : {}),
      });
    } else {
      remaps.push({ ...r1, newCoordinates: { ...r1.newCoordinates } });
    }
  }

  for (const c1 of first.createdSourceIds) {
    const matchedDeletes = secondDeletesOf(c1);
    if (matchedDeletes.length) {
      for (const d2 of matchedDeletes) consumedSecondDeletes.add(d2);
      continue;
    }
    const aliases = secondRemapsOf(c1);
    const r2 = aliases.find(r => r.oldSourceId === c1) ?? aliases[0];
    if (r2) {
      for (const r2Alias of aliases) consumedSecondRemaps.add(r2Alias);
      const pc = parseSourceId(c1);
      created.push(pc ? `${pc.file}:${r2.newCoordinates.line}:${r2.newCoordinates.column}` : c1);
    } else {
      created.push(c1);
    }
  }

  for (const r2 of second.selectionRemaps) {
    if (!consumedSecondRemaps.has(r2)) {
      remaps.push({ ...r2, newCoordinates: { ...r2.newCoordinates } });
    }
  }
  for (const d2 of second.deletedSourceIds) {
    if (!consumedSecondDeletes.has(d2)) deleted.add(d2);
  }
  for (const c2 of second.createdSourceIds) {
    created.push(c2);
  }

  return {
    selectionRemaps: remaps,
    deletedSourceIds: [...deleted],
    createdSourceIds: [...new Set(created)],
  };
}

/** What a change does to the elements when these of its files were merged: no edit describes those texts. */
function withMerged(entry: HistoryEntry, diffs: FileDiff[], projectRoot?: string): HistoryTransition {
  const isApart = (id: string) => !diffs.some(diff => diffMatchesPath(diff, parseSourceId(id)?.file ?? '', projectRoot));
  const { selectionRemaps, deletedSourceIds, createdSourceIds } = entryTransition(entry);
  const transition: HistoryTransition = {
    selectionRemaps: selectionRemaps.filter(remap => isApart(remap.oldSourceId)),
    deletedSourceIds: deletedSourceIds.filter(isApart), createdSourceIds: createdSourceIds.filter(isApart),
  };
  for (const { file, before, after, aliases = [] } of diffs) {
    const { moves, rewritten, gone, created } = compareVersions(file, before, after);
    const newDigest = fileDigest(after);
    for (const name of new Set([normalizePath(file), ...aliases])) {
      transition.selectionRemaps.push(...[...moves].map(([place, { line, column, hash, oldHash }]) => ({
        oldSourceId: `${name}:${place}`, oldHash, newHash: hash, newDigest, newCoordinates: { line, column },
        ...(rewritten.has(place) ? { rewritten: true } : {}),
      })));
      transition.deletedSourceIds.push(...gone.map(place => `${name}:${place}`));
      transition.createdSourceIds.push(...created.map(place => `${name}:${place}`));
    }
  }
  return transition;
}

const BY: Record<Actor, string> = { you: 'a later change of yours', agent: 'an agent', external: 'another program' };

/** What to undo or redo: the newest change it applies to, one change by its ID, or everything up to an index, of this list if one is given. */
export type HistoryAction = 'undo' | 'redo' | { undo: HistoryStepName } | { redo: HistoryStepName } | number | { jump: number; stack: HistoryStepName[] };

/** Whether an entry is a change that Glide can take back now. A save by another program never is. */
const counts = ({ actor, undone }: HistoryEntry): boolean => !undone && actor !== 'external';

/** For saving to Git: how many files Glide keeps the texts of, and how many digests for one file. */
const KEPT_FILES = 1_000;
const KEPT_TEXTS = 10_000;

/**
 * The changes Glide saved, oldest first. A change that is undone stays in its place and is marked. Its diffs hold the
 * files with and without it, as they were when it was last made, undone or redone. That is why redo puts back what was
 * there at the time of the undo, and does not lose what others saved in between.
 */
export class HistoryStore {
  private maxHistory = 100;
  private stack: HistoryEntry[] = [];
  private undos = 0;
  /** Counts every change here, so that a restoration can tell that its plan is still right. */
  private version = 0;
  /** What Glide saved to each file since someone else last did. */
  private saved = new Map<string, OwnSaves>();
  /** The files that someone else saved since Glide last did. */
  private touched = new Set<string>();
  /** The files in the newest row for other programs, newest first. */
  private outside: string[] = [];
  private readonly projectRoot?: string;

  constructor(projectRoot?: string) {
    this.projectRoot = projectRoot ? normalizePath(projectRoot).replace(/\/+$/, '') : undefined;
  }

  public setLimit(limit: number): void {
    this.maxHistory = Math.min(Math.max(limit, 1), 1000);
  }

  private save(diffs: FileDiff[]): void {
    this.version++;
    for (const { file, before, after } of diffs) {
      const last = this.saved.get(file);
      const own: OwnSaves = last?.after === before ? last : { file, before, texts: new Map([[contentDigest(before), lineDigest(before)]]), earlier: last && this.past(last) };
      if (this.touched.delete(resolvePathKey(file, this.projectRoot)) && own === last) own.interrupted = true;
      own.after = after;
      own.texts.set(contentDigest(after), lineDigest(after));
      // The file that was saved last is the last one.
      this.saved.delete(file);
      this.saved.set(file, own);
      if (own.texts.size + (own.earlier?.commits.size ?? 0) > KEPT_TEXTS) this.forget(file, after);
      const whole = [...this.saved.values()].filter(one => one.after !== undefined);
      if (whole.length > KEPT_FILES) this.forget(whole[0].file, whole[0].after);
    }
  }

  /** What to remember of these saves when someone else saved the file after them. */
  private past({ before, after, texts, interrupted, earlier }: OwnSaves): OwnSaves['earlier'] {
    // Changes that do not cancel each other out are only in a commit that has the last text.
    if (before !== after) return { commits: new Map([[lineDigest(after!), true]]), other: false };
    const { commits, other } = earlier ?? { commits: new Map<string, boolean>(), other: true };
    for (const text of texts.values()) commits.set(text, false);
    if (after !== undefined) commits.set(lineDigest(after), true);
    return { commits, other: other && !interrupted };
  }

  /** Keeps only that Glide changed this file, so it has to be committed by hand unless the commit has this text. */
  private forget(file: string, after?: string): void {
    this.saved.set(file, { file, texts: new Map(), earlier: { commits: new Map(after === undefined ? [] : [[lineDigest(after), true]]), other: false } });
  }

  public push(change: Omit<HistoryEntry, 'id' | 'timestamp' | 'undone' | 'actor'> & { actor?: Actor }): void {
    const entry = { actor: 'you' as const, ...change };
    this.save(entry.diffs);
    // A new change of the user ends what they could redo. One by an agent does not.
    if (entry.actor === 'you') this.stack = this.stack.filter(({ undone }) => !undone);
    const now = Date.now();

    const last = this.stack.filter(({ actor }) => actor !== 'external').pop();
    if (entry.squashKey && last?.squashKey === entry.squashKey && last.actor === entry.actor && !last.undone) {
      const windowMs = entry.squashWindowMs ?? 2000;
      const contiguous = entry.diffs.every(newDiff => {
        const existing = last.diffs.find(d => d.file === newDiff.file);
        return !existing || existing.after === newDiff.before;
      });
      if (now - last.timestamp < windowMs && contiguous) {
        last.description = entry.description;
        // An undo names a step by its ID and time, so the time has to change with every save in it.
        last.timestamp = Math.max(now, last.timestamp + 1);
        for (const newDiff of entry.diffs) {
          const existing = last.diffs.find(d => d.file === newDiff.file);
          if (existing) {
            existing.after = newDiff.after;
            existing.versions = joinVersions(existing.versions, newDiff.versions);
            if (newDiff.aliases?.length) {
              existing.aliases = [...new Set([...(existing.aliases ?? []), ...newDiff.aliases])];
            }
          } else {
            last.diffs.push(newDiff);
          }
        }
        const composed = composeTransitions(entryTransition(last), entryTransition(entry), this.projectRoot);
        last.selectionRemaps = composed.selectionRemaps.length ? composed.selectionRemaps : undefined;
        last.deletedSourceIds = composed.deletedSourceIds.length ? composed.deletedSourceIds : undefined;
        last.createdSourceIds = composed.createdSourceIds.length ? composed.createdSourceIds : undefined;
        return;
      }
    }

    this.add({ timestamp: now, ...entry });
  }

  /** Lists that another program saved a file. Such saves share a row until Glide saves again. */
  public noteOutsideSave(file: string): void {
    this.touched.add(resolvePathKey(file, this.projectRoot));
    const last = this.stack[this.stack.length - 1], shared = last?.actor === 'external';
    this.outside = [file, ...(shared ? this.outside.filter(other => other !== file) : [])];
    const more = this.outside.length - 2;
    const row = {
      description: `Edited outside Glide: ${this.outside.slice(0, 2).join(', ')}${more > 0 ? ` and ${more} more` : ''}`,
      timestamp: Date.now(),
    };
    if (shared) Object.assign(last, row);
    else this.add({ actor: 'external', diffs: [], ...row });
  }

  private add(entry: Omit<HistoryEntry, 'id'>): void {
    this.stack.push({ id: crypto.randomUUID(), ...entry });
    // The limit is for each of them, so an agent at work does not push the user's changes out.
    const own = this.stack.filter(({ actor }) => actor === entry.actor);
    if (own.length > this.maxHistory) this.stack.splice(this.stack.indexOf(own[0]), 1);
  }

  /** The newest change by Glide that is not undone, or -1. */
  private get currentIndex(): number {
    return this.stack.map(counts).lastIndexOf(true);
  }

  /** Every version that Undo and Redo can bring back. */
  public versions(): Set<string> {
    return new Set(this.stack.flatMap(({ diffs }) => diffs.flatMap(({ versions }) => versions ?? [])));
  }

  /** The steps by name, for a reply. The full entries hold whole files, and HISTORY_UPDATE already carries them. */
  public getPosition(): { stack: Pick<HistoryEntry, 'id' | 'timestamp' | 'undone'>[]; currentIndex: number } {
    return { stack: this.stack.map(({ id, timestamp, undone }) => ({ id, timestamp, undone })), currentIndex: this.currentIndex };
  }

  public getState(): { stack: HistoryEntry[]; currentIndex: number } {
    return structuredClone({ stack: this.stack, currentIndex: this.currentIndex });
  }

  /** What Glide saved to each file since someone else last did. */
  public savedDiffs(): OwnSaves[] {
    return [...this.saved.values()];
  }

  /** The changes an action undoes or redoes, in the order to do it. */
  private chosen(action: HistoryAction): HistoryEntry[] {
    if (typeof action === 'object' && 'jump' in action) {
      // Another editor or an agent can have added or removed a row since, and then the index is for another one.
      const seen = action.stack;
      if (seen.length !== this.stack.length || this.stack.some(({ id, timestamp }, i) => id !== seen[i].id || timestamp !== seen[i].timestamp)) {
        throw new Error('HISTORY_CONFLICT: Nothing changed. The history has changed since.');
      }
      return this.chosen(action.jump);
    }
    if (typeof action === 'number') {
      if (!Number.isInteger(action) || action < -1 || action >= this.stack.length) {
        throw new Error('INVALID_HISTORY: The history index is outside the available range.');
      }
      return [
        ...this.stack.slice(action + 1).filter(counts).reverse(),
        ...this.stack.slice(0, action + 1).filter(({ undone }) => undone),
      ];
    }
    const named = typeof action === 'object' ? ('undo' in action ? action.undo : action.redo) : undefined;
    const undo = action === 'undo' || (typeof action === 'object' && 'undo' in action);
    if (!undo && action !== 'redo' && !named) throw new Error('INVALID_HISTORY: Expected undo, redo, or an integer history index.');
    const mine = this.stack.filter(entry => entry.actor === 'you' && (undo ? counts(entry) : entry.undone));
    // Another editor undid it or added to it since, or this is a request sent again after its reply was lost.
    const able = !named ? mine : this.stack.filter(entry => (undo ? counts(entry) : entry.undone) && entry.id === named.id && entry.timestamp === named.timestamp);
    if (!undo) able.sort((a, b) => a.undone! - b.undone!);
    if (!able.length) {
      // With nothing to undo it is a plain no-op for the user, not a history error.
      const stale = named && (named.id || mine.length);
      throw new Error(undo ? `NOTHING_TO_UNDO: ${stale ? 'Nothing undone. The history has changed since.' : 'Nothing to undo.'}`
        : `NOTHING_TO_REDO: ${stale ? 'Nothing redone. The history has changed since.' : 'Nothing to redo.'}`);
    }
    return able.slice(-1);
  }

  /**
   * Works out an undo, a redo or a jump against what the files hold now. Nothing changes before `confirm`.
   * `read` gives a file's text and its version, and `savers` who saved it after it held a text, at this version if that is known. `isReplaced` tells
   * whether an element of a version was deleted since. `isBack` tells whether an earlier step of this action brings it back.
   */
  public prepareRestore(action: HistoryAction, { read, savers, isReplaced, theme }: {
    read(file: string): { content: string; version?: string }; savers(file: string, content: string, version?: string): Set<Actor>; theme(): TailwindTheme;
    isReplaced(file: string, version: string, places: string[], isBack: (version: string, place: string) => boolean): boolean;
  }) {
    const { version } = this, writes = new Map<string, FileDiff & { steps: RestoreStep[] }>(), next = new Map<HistoryEntry, HistoryEntry>();
    let transition: HistoryTransition = { selectionRemaps: [], deletedSourceIds: [], createdSourceIds: [] };
    let { undos } = this;
    for (const entry of this.chosen(action)) {
      const undo = !entry.undone;
      const merged: FileDiff[] = [];
      const origins = new Map<string, RestoreOrigin>();
      const diffs = entry.diffs.map(diff => {
        const [base, ours] = undo ? [diff.after, diff.before] : [diff.before, diff.after], previous = writes.get(diff.file);
        const { content: before, version: at } = previous ? { content: previous.after, version: previous.versions?.[1] } : read(diff.file);
        const after = mergeChange(diff.file, base, ours, before, theme), held = diff.versions?.[undo ? 1 : 0];
        const replaced = () => {
          if (!held || at === held) return false;
          return isReplaced(diff.file, held, changedPlaces(diff.file, base, ours), (version, place) => !!previous?.steps.some(({ origin }, i) => {
            let now = origin?.version === version ? origin.moves.get(place) : undefined;
            // Followed back through the steps, an element that was there before the first one is not one that they bring back.
            for (; now && i >= 0; i--) {
              const { line, column } = now, stayed = previous.steps[i].selectionRemaps.find(({ oldSourceId, newCoordinates: to }) =>
                to.line === line && to.column === column && diffMatchesPath(diff, parseSourceId(oldSourceId)?.file ?? '', this.projectRoot));
              if (!stayed) return true;
              now = parseSourceId(stayed.oldSourceId)!;
            }
            return false;
          }));
        };
        if (after === null || (before !== base && !listElements(diff.file, after)) || replaced()) {
          const by = [...savers(diff.file, base, held)].map(actor => BY[actor]).join(' or ') || 'a later change';
          throw new Error(`UNDO_CONFLICT: ${path.basename(diff.file)} was changed in the same place by ${by}. Nothing was ${undo ? 'undone' : 'redone'}.`);
        }
        // With changes by others in it, the file gets a version that it was not at before. The same text can have other elements too.
        const saved = at === held ? diff.versions : undefined, version = diff.versions?.[undo ? 0 : 1];
        if (version) origins.set(diff.file, { version, moves: compareVersions(diff.file, ours, after).moves });
        const versions: FileDiff['versions'] = saved && undo ? [saved[1], saved[0]] : saved;
        writes.set(diff.file, {
          file: diff.file, before: previous?.before ?? before, after,
          // An Undo can name them too: a repeated request is for the version it brings back, and only saves after that one count.
          added: [...(previous?.added ?? []), ...(diff.added ?? [])],
          versions: previous ? joinVersions(previous.versions, versions) : versions,
          steps: previous?.steps ?? [],
        });
        const now = { ...diff, ...(undo ? { before: after, after: before } : { before, after }), versions: saved };
        if (before !== base) merged.push(now);
        return now;
      });
      // What the edit said about the elements of a file holds as long as nobody else changed that one.
      const now = merged.length ? { ...entry, ...withMerged(entry, merged, this.projectRoot), diffs } : entry;
      const step = undo ? invertEntry(now, this.projectRoot) : entryTransition(now);
      transition = composeTransitions(transition, step, this.projectRoot);
      for (const diff of now.diffs) {
        writes.get(diff.file)!.steps.push({
          after: undo ? diff.before : diff.after, versions: undo && diff.versions ? [diff.versions[1], diff.versions[0]] : diff.versions,
          selectionRemaps: step.selectionRemaps, createdSourceIds: step.createdSourceIds,
          rename: (from, to) => { diff.versions = undo ? [to, from] : [from, to]; }, origin: origins.get(diff.file),
        });
      }
      // A request from before this names the change by its old time, so it cannot undo or redo it again.
      next.set(entry, { ...now, timestamp: entry.timestamp + 1, undone: undo ? ++undos : undefined });
    }
    return {
      writes: [...writes.values()], ...transition,
      confirm: () => {
        if (this.version !== version) throw new Error('HISTORY_CONFLICT: History changed during restoration.');
        this.stack = this.stack.map(entry => next.get(entry) ?? entry);
        this.undos = undos;
        this.save([...writes.values()]);
      },
      /** For a file that could not be put back when the restore failed. */
      unfinished: (file: string) => this.forget(file),
    };
  }

  public clear(): void {
    this.version++;
    this.stack = [];
    this.saved.clear();
    this.touched.clear();
  }
}
