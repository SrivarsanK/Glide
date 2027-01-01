import * as crypto from 'crypto';
import * as path from 'path';
import { HistoryEntry, HistoryRemap, HistoryStepName, FileDiff, parseSourceRef } from '@srivarsank/core';

/** What one step of Undo, Redo or a jump does to one file. */
export interface RestoreStep {
  after: string;
  /** The version it leads to, and what gives the step the versions that the file really had. */
  version?: string;
  rename(from: string, to: string): void;
  selectionRemaps: HistoryRemap[];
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

function sameSourceId(a: string, b: string, projectRoot?: string): boolean {
  if (a === b) return true;
  const pa = parseSourceId(a);
  const pb = parseSourceId(b);
  if (!pa || !pb || pa.line !== pb.line || pa.column !== pb.column) return false;
  return matchesPath(pa.file, pb.file, projectRoot);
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

function composeTransitions(first: HistoryTransition, second: HistoryTransition, projectRoot?: string): HistoryTransition {
  const consumedSecondRemaps = new Set<HistoryRemap>();
  const consumedSecondDeletes = new Set<string>();
  const deleted = new Set<string>(first.deletedSourceIds);
  const created: string[] = [];
  const remaps: HistoryRemap[] = [];

  const firstMidIds = new Set<string>();
  for (const r1 of first.selectionRemaps) {
    const p1 = parseSourceId(r1.oldSourceId);
    if (p1) firstMidIds.add(`${p1.file}:${r1.newCoordinates.line}:${r1.newCoordinates.column}`);
  }

  for (const r1 of first.selectionRemaps) {
    const p1 = parseSourceId(r1.oldSourceId);
    if (!p1) continue;
    const midId = `${p1.file}:${r1.newCoordinates.line}:${r1.newCoordinates.column}`;
    const exactDeletes = second.deletedSourceIds.filter(d2 => d2 === midId);
    const matchingDeletes = exactDeletes.length
      ? exactDeletes
      : second.deletedSourceIds.filter(d2 => sameSourceId(d2, midId, projectRoot));
    if (matchingDeletes.length) {
      for (const d2 of second.deletedSourceIds) {
        if (d2 === midId || (sameSourceId(d2, midId, projectRoot) && !firstMidIds.has(d2))) {
          consumedSecondDeletes.add(d2);
        }
      }
      deleted.add(r1.oldSourceId);
      continue;
    }

    const r2 =
      second.selectionRemaps.find(r => !consumedSecondRemaps.has(r) && r.oldSourceId === midId && hashesCompatible(r1.newHash, r.oldHash))
      ?? second.selectionRemaps.find(r => r.oldSourceId === midId && hashesCompatible(r1.newHash, r.oldHash))
      ?? second.selectionRemaps.find(r => !consumedSecondRemaps.has(r) && sameSourceId(r.oldSourceId, midId, projectRoot) && hashesCompatible(r1.newHash, r.oldHash))
      ?? second.selectionRemaps.find(r => sameSourceId(r.oldSourceId, midId, projectRoot) && hashesCompatible(r1.newHash, r.oldHash));
    if (r2) {
      consumedSecondRemaps.add(r2);
      for (const r2Alias of second.selectionRemaps) {
        if (sameSourceId(r2Alias.oldSourceId, midId, projectRoot) && !firstMidIds.has(r2Alias.oldSourceId)) {
          consumedSecondRemaps.add(r2Alias);
        }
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
    const matchedDeletes = second.deletedSourceIds.filter(d2 => sameSourceId(d2, c1, projectRoot));
    if (matchedDeletes.length) {
      for (const d2 of matchedDeletes) consumedSecondDeletes.add(d2);
      continue;
    }
    const r2 =
      second.selectionRemaps.find(r => r.oldSourceId === c1)
      ?? second.selectionRemaps.find(r => sameSourceId(r.oldSourceId, c1, projectRoot));
    if (r2) {
      for (const r2Alias of second.selectionRemaps) {
        if (sameSourceId(r2Alias.oldSourceId, c1, projectRoot)) consumedSecondRemaps.add(r2Alias);
      }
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

export class HistoryStore {
  private maxHistory = 100;
  private stack: HistoryEntry[] = [];
  private currentIndex = -1;
  private readonly projectRoot?: string;

  constructor(projectRoot?: string) {
    this.projectRoot = projectRoot ? normalizePath(projectRoot).replace(/\/+$/, '') : undefined;
  }

  public setLimit(limit: number): void {
    this.maxHistory = Math.min(Math.max(limit, 1), 1000);
  }

  public push(entry: Omit<HistoryEntry, 'id' | 'timestamp'>): void {
    this.stack = this.stack.slice(0, this.currentIndex + 1);
    const now = Date.now();

    if (entry.squashKey && this.stack.length > 0) {
      const last = this.stack[this.stack.length - 1];
      const windowMs = entry.squashWindowMs ?? 2000;
      const contiguous = entry.diffs.every(newDiff => {
        const existing = last.diffs.find(d => d.file === newDiff.file);
        return !existing || existing.after === newDiff.before;
      });
      if (last.squashKey === entry.squashKey && now - last.timestamp < windowMs && contiguous) {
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
        this.currentIndex = this.stack.length - 1;
        return;
      }
    }

    const full: HistoryEntry = {
      id: crypto.randomUUID(),
      timestamp: now,
      ...entry
    };

    this.stack.push(full);
    this.currentIndex = this.stack.length - 1;

    if (this.stack.length > this.maxHistory) {
      this.stack.shift();
      this.currentIndex = this.stack.length - 1;
    }
  }

  public undo(): FileDiff[] | null {
    if (this.currentIndex < 0) return null;
    const entry = this.stack[this.currentIndex];
    this.currentIndex -= 1;
    return entry.diffs;
  }

  public redo(): FileDiff[] | null {
    if (this.currentIndex >= this.stack.length - 1) return null;
    this.currentIndex += 1;
    const entry = this.stack[this.currentIndex];
    return entry.diffs;
  }

  public jumpTo(targetIndex: number): { file: string; content: string }[] {
    if (targetIndex < -1 || targetIndex >= this.stack.length) return [];
    const writes: { file: string; content: string }[] = [];

    if (targetIndex > this.currentIndex) {
      for (let i = this.currentIndex + 1; i <= targetIndex; i++) {
        for (const diff of this.stack[i].diffs) {
          writes.push({ file: diff.file, content: diff.after });
        }
      }
    } else if (targetIndex < this.currentIndex) {
      for (let i = this.currentIndex; i > targetIndex; i--) {
        for (const diff of this.stack[i].diffs) {
          writes.push({ file: diff.file, content: diff.before });
        }
      }
    }

    this.currentIndex = targetIndex;
    return writes;
  }

  /** Every version that Undo and Redo can bring back. */
  public versions(): Set<string> {
    return new Set(this.stack.flatMap(({ diffs }) => diffs.flatMap(({ versions }) => versions ?? [])));
  }

  /** The steps by name, for a reply. The full entries hold whole files, and HISTORY_UPDATE already carries them. */
  public getPosition(): { stack: HistoryStepName[]; currentIndex: number } {
    return { stack: this.stack.map(({ id, timestamp }) => ({ id, timestamp })), currentIndex: this.currentIndex };
  }

  public getState(): { stack: HistoryEntry[]; currentIndex: number } {
    return structuredClone({ stack: this.stack, currentIndex: this.currentIndex });
  }

  public prepareRestore(targetIndex: number) {
    if (!Number.isInteger(targetIndex) || targetIndex < -1 || targetIndex >= this.stack.length) {
      throw new Error('INVALID_HISTORY: The history index is outside the available range.');
    }
    const fingerprint = JSON.stringify(this.getState());
    const writes = new Map<string, FileDiff & { steps: RestoreStep[] }>();
    let transition: HistoryTransition = { selectionRemaps: [], deletedSourceIds: [], createdSourceIds: [] };
    const direction = targetIndex > this.currentIndex ? 1 : -1;
    for (let i = this.currentIndex; i !== targetIndex; i += direction) {
      const entry = this.stack[direction === 1 ? i + 1 : i];
      const step = direction === 1 ? entryTransition(entry) : invertEntry(entry, this.projectRoot);
      for (const diff of entry.diffs) {
        const before = direction === 1 ? diff.before : diff.after;
        const after = direction === 1 ? diff.after : diff.before;
        const previous = writes.get(diff.file);
        if (previous && previous.after !== before) {
          throw new Error('HISTORY_CONFLICT: The snapshots contain an external change.');
        }
        const versions: FileDiff['versions'] = diff.versions && (direction === 1 ? diff.versions : [diff.versions[1], diff.versions[0]]);
        writes.set(diff.file, {
          file: diff.file, before: previous?.before ?? before, after,
          // An Undo can name them too: a repeated request is for the version it brings back, and only saves after that one count.
          added: [...(previous?.added ?? []), ...(diff.added ?? [])],
          versions: previous ? joinVersions(previous.versions, versions) : versions,
          steps: [...(previous?.steps ?? []), {
            after, version: versions?.[1], selectionRemaps: step.selectionRemaps,
            rename: (from, to) => { diff.versions = direction === 1 ? [from, to] : [to, from]; },
          }],
        });
      }
      transition = composeTransitions(transition, step, this.projectRoot);
    }
    return {
      writes: [...writes.values()],
      selectionRemaps: transition.selectionRemaps,
      deletedSourceIds: transition.deletedSourceIds,
      createdSourceIds: transition.createdSourceIds,
      confirm: () => {
        if (JSON.stringify(this.getState()) !== fingerprint) {
          throw new Error('HISTORY_CONFLICT: History changed during restoration.');
        }
        if (targetIndex === this.currentIndex) return;
        this.currentIndex = targetIndex;
        // An undo asked for before this move can arrive after it. With a new time, it no longer names this step.
        if (targetIndex >= 0) this.stack[targetIndex].timestamp++;
      },
    };
  }

  public clear(): void {
    this.stack = [];
    this.currentIndex = -1;
  }

  /**
   * Mark history entries touching `filePath` as stale when `currentContent` diverges from
   * the expected live state at `currentIndex` (or clear their drift marker if reverted to match).
   */
  public markFileDrifted(filePath: string, currentContent?: string): boolean {
    const norm = normalizePath(filePath);
    let expected: string | undefined;
    for (let i = this.currentIndex; i >= 0; i--) {
      const diff = findMatchingDiff(norm, this.stack[i].diffs, this.projectRoot);
      if (diff) {
        expected = diff.after;
        break;
      }
    }
    if (expected === undefined) {
      for (let i = this.currentIndex + 1; i < this.stack.length; i++) {
        const diff = findMatchingDiff(norm, this.stack[i].diffs, this.projectRoot);
        if (diff) {
          expected = diff.before;
          break;
        }
      }
    }

    const matchesExpected = currentContent !== undefined && expected !== undefined && currentContent === expected;
    let changed = false;

    for (const entry of this.stack) {
      if (!entry.diffs.some(d => diffMatchesPath(d, norm, this.projectRoot))) continue;
      const existing = entry.driftedFiles ?? [];
      const hasFile = existing.some(f => matchesPath(f, norm, this.projectRoot));
      if (matchesExpected) {
        if (hasFile || entry.stale) {
          const nextFiles = existing.filter(f => !matchesPath(f, norm, this.projectRoot));
          if (nextFiles.length) entry.driftedFiles = nextFiles;
          else delete entry.driftedFiles;
          if (!nextFiles.length && entry.stale) delete entry.stale;
          changed = true;
        }
      } else {
        if (!entry.stale) {
          entry.stale = true;
          changed = true;
        }
        if (!hasFile) {
          entry.driftedFiles = [...existing, norm];
          changed = true;
        }
      }
    }

    return changed;
  }

  /**
   * Drop invalidated redo tail entries and the stale undo prefix while keeping contiguous clean entries.
   */
  public pruneStale(): number {
    const originalLength = this.stack.length;
    let firstStaleRedo = originalLength;
    for (let i = this.currentIndex + 1; i < originalLength; i++) {
      if (this.stack[i].stale) {
        firstStaleRedo = i;
        break;
      }
    }
    if (firstStaleRedo < originalLength) {
      this.stack.length = firstStaleRedo;
    }

    let lastStaleUndo = -1;
    for (let i = Math.min(this.currentIndex, this.stack.length - 1); i >= 0; i--) {
      if (this.stack[i].stale) {
        lastStaleUndo = i;
        break;
      }
    }
    if (lastStaleUndo >= 0) {
      this.stack = this.stack.slice(lastStaleUndo + 1);
      this.currentIndex = Math.max(-1, this.currentIndex - (lastStaleUndo + 1));
    }

    return originalLength - this.stack.length;
  }
}
