import * as fs from 'node:fs';
import * as path from 'node:path';
import { createHash } from 'node:crypto';
import * as t from '@babel/types';
import { computeNodeHash, parseTSX, sourceKind, type Actor } from '@srivarsank/core';
import { isTemplateFile, listTemplateSpans } from './template-mutations.js';

/** How many saves of one file an edit can be behind and still be followed. */
const KEPT_REVISIONS = 100;

export function contentDigest(content: string): string {
  return createHash('sha256').update(content).digest('hex');
}

/** Where an element starts, both counted from one. */
export interface Place { line: number; column: number; hash?: string }

/** Where a save left an element, and the hash of its source before and after. */
export interface Move extends Place { hash: string; oldHash: string }

interface Revision {
  actor: Actor;
  /** Which editor page the user saved from. Each tab is one. */
  page?: string;
  before: string;
  beforeDigest: string;
  /** Every element that is still there, by its `line:column` before. */
  moves: Map<string, Move>;
  /** Elements whose text the save set, or that another program changed. */
  rewritten: Set<string>;
  /** Elements that the edits of the save were made on. */
  edited?: Set<string>;
  /** Whether an element is not there any more. */
  lost?: boolean;
  /** An undo or redo. What it brings back is the same element as before. */
  restored?: boolean;
  /** What an agent added, to know the same request when it comes again. */
  added?: string[];
}

type Save = Omit<Revision, 'before' | 'beforeDigest'>;

interface Element { line: number; column: number; endLine: number; tag: string; hash: string }

interface FileLog {
  file: string;
  content: string;
  digest: string;
  revisions: Revision[];
  /** The elements known to be in `content`, for when it does not parse. */
  elements: Element[];
  /** How many saves there were, and which was the last one that lost an element. */
  saves: number;
  lastLoss: number;
  /**
   * The versions whose saves are no longer in `revisions`, each with the number of the save that ended it.
   * shortcut: one entry for each save past the first 100, about 10 MB after 100,000, and equal elements that Glide made trade
   * places that long ago count as unmoved. Upgrade when versions get a number of their own.
   */
  forgotten: Map<string, number>;
  /** By version, the places where an equal element stands now, since the one before it was gone when the file came back to it. */
  replaced: Map<string, Set<string>>;
}

/** A save made outside Glide. */
export interface OutsideSave {
  file: string;
  content: string;
  oldDigest: string;
  newDigest: string;
  moves: Map<string, Move>;
  /** Elements in `moves` that hold something else now. */
  rewritten: string[];
  /** Elements that are gone or cannot be recognised, by `line:column` before the save. */
  gone: string[];
  /** Elements that were not there before, by `line:column` after the save. */
  created: string[];
  /** What `replacedNow` gives after the save. */
  replaced: string[];
}

export interface LineHunk {
  /** Lines of the older text above the change. */
  start: number;
  removed: number;
  added: number;
  /**
   * The lowest and highest `start` that describe the same change. They differ when equal lines meet: after one of
   * two equal rows is deleted, nothing says which one it was.
   */
  first: number;
  last: number;
}

/** The groups of lines that differ between two texts, from top to bottom. */
export function lineHunks(before: string, after: string): LineHunk[] {
  const a = before.split('\n'), b = after.split('\n');
  let top = 0, aEnd = a.length, bEnd = b.length;
  while (top < aEnd && top < bEnd && a[top] === b[top]) top++;
  while (aEnd > top && bEnd > top && a[aEnd - 1] === b[bEnd - 1]) { aEnd--; bEnd--; }

  const rows = aEnd - top, columns = bEnd - top, width = columns + 1;
  // shortcut: past 4 million pairs of lines the whole middle is one change, so a larger rewrite refuses more elements
  // than it must. Upgrade to a Myers diff if that happens to real files.
  const compared = rows * columns <= 4_000_000;
  /** How many lines the rest of both texts share, from line i of one and line j of the other. */
  const shared = new Uint32Array(compared ? (rows + 1) * width : 0);
  const same = (i: number, j: number) => compared && i < rows && j < columns && a[top + i] === b[top + j];
  for (let i = rows - 1; compared && i >= 0; i--) {
    for (let j = columns - 1; j >= 0; j--) {
      shared[i * width + j] = same(i, j) ? shared[(i + 1) * width + j + 1] + 1
        : Math.max(shared[(i + 1) * width + j], shared[i * width + j + 1]);
    }
  }

  const hunks: LineHunk[] = [];
  let i = 0, j = 0;
  while (i < rows || j < columns) {
    const from = i, into = j;
    while ((i < rows || j < columns) && !same(i, j)) {
      if (!compared) { i = rows; j = columns; }
      else if (j === columns || (i < rows && shared[(i + 1) * width + j] >= shared[i * width + j + 1])) i++;
      else j++;
    }
    hunks.push({ start: top + from, removed: i - from, added: j - into, first: top + from, last: top + from });
    while (same(i, j)) { i++; j++; }
  }

  let shift = 0;
  hunks.forEach((hunk, index) => {
    const { start, removed, added } = hunk;
    if (!removed || !added) {
      const lines = removed ? a : b, size = removed || added, at = removed ? start : start + shift;
      const above = hunks[index - 1], below = hunks[index + 1];
      const lowest = above ? above.start + above.removed : 0, highest = (below ? below.start : a.length) - removed;
      const line = (position: number) => lines[at + position - start];
      while (hunk.first > lowest && line(hunk.first - 1) === line(hunk.first - 1 + size)) hunk.first--;
      while (hunk.last < highest && line(hunk.last) === line(hunk.last + size)) hunk.last++;
    }
    shift += added - removed;
  });
  return hunks;
}

/** Every element that has a known end, with the lines it spans, or null when the file does not parse. */
function listElements(file: string, code: string, unclosed = false): Element[] | null {
  try {
    const spans: { line: number; column: number; start: number; end: number }[] = [];
    if (isTemplateFile(file)) spans.push(...listTemplateSpans(file, code).filter(span => unclosed || span.whole !== false));
    else if (sourceKind(file) === 'jsx') {
      t.traverseFast(parseTSX(code, { filePath: file }), node => {
        if (t.isJSXElement(node)) spans.push({ line: node.loc!.start.line, column: node.loc!.start.column + 1, start: node.start!, end: node.end! });
      });
    }
    return spans.map(({ line, column, start, end }) => {
      const source = code.slice(start, end);
      return { line, column, endLine: line + source.split('\n').length - 1, tag: /^<[^\s/>]*/.exec(source)?.[0] ?? '', hash: computeNodeHash(source) };
    });
  } catch { return null; }
}

const keyOf = ({ line, column }: Place) => `${line}:${column}`;

/** Whether the tab that sends an edit made this save too. */
const isOwn = (save: Revision, sender: Actor, page?: string) => save.actor === 'you' && sender === 'you' && save.page === page;

/** Follows an element through one save. */
function step(save: Revision, at: Place, sender: Actor, type: string, page?: string): Place {
  const { actor, moves, rewritten } = save;
  const key = keyOf(at), move = moves.get(key);
  if (rewritten.has(key) && (!move || actor === 'external')) {
    throw new Error('CONFLICT: This element changed outside Glide after you made this edit. Select it again.');
  }
  if (!move || (at.hash && at.hash !== 'nohash' && at.hash !== move.oldHash)) {
    throw new Error('STALE_NODE: This element was deleted or replaced after you made this edit.');
  }
  // Only a page knows its own typing. An agent gets a new version with every answer, so an older one has not seen this text.
  const own = isOwn(save, sender, page);
  const changed = move.hash !== move.oldHash;
  if ((!own && ((type === 'text' && rewritten.has(key)) || (type === 'delete' && changed))) || (type === 'unchanged' && changed)) {
    throw new Error(`CONFLICT: ${actor === 'agent' ? 'An agent' : own ? 'A newer edit' : sender === 'you' ? 'Another tab' : 'The user'} changed this element after you ${
      sender === 'you' ? 'made this edit' : 'read it'}, and saving would lose that.`);
  }
  // Nobody tells an agent where its own edit moved things, so the line it names now may be the old one or the new one.
  // Agents have no names, so the edit of another one counts too.
  if (actor === 'agent' && sender === 'agent' && key !== keyOf(move)) {
    throw new Error('STALE_NODE: An earlier edit by an agent moved this element.');
  }
  return move;
}

/**
 * The last saves of every file Glide has read, and who made them. An edit names the version it was made on; the log
 * finds the same element in the newest version, or refuses when it cannot tell exactly which one that is.
 */
export class RevisionLog {
  private files = new Map<string, FileLog>();

  /** `outside` hears of every save another program made, as soon as Glide reads the file. */
  constructor(private readonly outside?: (save: OutsideSave) => void) {}

  private find(file: string): FileLog | undefined {
    return this.files.get(this.key(file));
  }

  private key(file: string): string {
    const full = path.resolve(file);
    return process.platform === 'win32' ? full.toLowerCase() : full;
  }

  knows(file: string): boolean {
    return !!this.find(file);
  }

  /** Looks for an outside save of a file Glide has read. A deleted file counts as an empty one. Fails when it cannot be read. */
  async refresh(file: string): Promise<void> {
    const log = this.find(file);
    if (!log) return;
    const read = () => {
      try { return fs.readFileSync(log.file, 'utf8'); }
      catch (error) { if ((error as NodeJS.ErrnoException).code === 'ENOENT') return ''; throw error; }
    };
    let content: string | undefined;
    try { content = read(); } catch { /* Read again below. */ }
    // A program that is still saving can leave the file empty, missing or locked for a moment.
    if (!content && content !== log.content) {
      await new Promise(resolve => setTimeout(resolve, 100));
      content = read();
    }
    this.observe(log.file, content!);
  }

  async refreshAll(): Promise<void> {
    await Promise.all([...this.files.values()].map(({ file }) => this.refresh(file)));
  }

  /** Takes what was just read from disk and returns its version. Every version Glide gives out must come from here. */
  observe(file: string, content: string): string {
    const log = this.find(file);
    if (log?.content === content) return log.digest;
    const digest = contentDigest(content);
    if (!log) {
      this.files.set(this.key(file), { file, content, digest, revisions: [], elements: [], saves: 0, lastLoss: 0, forgotten: new Map(), replaced: new Map() });
      return digest;
    }

    const hunks = lineHunks(log.content, content);
    const moves = new Map<string, Move>(), rewritten = new Set<string>(), elements: Element[] = [];
    const before = listElements(file, log.content) ?? log.elements, after = listElements(file, content);
    const now = new Map(after?.map(element => [keyOf(element), element]));
    for (const element of before) {
      const { line, column, endLine, hash } = element;
      let shift = 0, whole = true, found = true, deleted = false;
      for (const hunk of hunks) {
        // The element is still whole if the change fits above it or below it. If both fit, an equal element took its place,
        // and if its first line can be one of the removed ones, the element that is left can be its equal neighbour.
        const above = hunk.first + hunk.removed < line, below = hunk.last >= endLine;
        const firstLineRemoved = hunk.removed > 0 && hunk.first < line && line <= hunk.last + hunk.removed;
        if (above) shift += hunk.added - hunk.removed;
        if (above !== below && !firstLineRemoved) continue;
        whole = false;
        // A change below its first line leaves the element where it is, with something else in it.
        if (above || firstLineRemoved || hunk.last < line) found = false;
        if (!hunk.added && hunk.first < line && endLine <= hunk.last + hunk.removed) deleted = true;
      }
      const moved = { ...element, line: line + shift, endLine: endLine + shift };
      // New content that does not parse can still hold the whole element.
      const target = after ? now.get(keyOf(moved)) : whole ? moved : undefined;
      if (whole && target) elements.push(moved);
      if (found && target) moves.set(keyOf(element), { line: moved.line, column, hash: target.hash, oldHash: hash });
      if (!whole && !deleted) rewritten.add(keyOf(element));
    }
    // When elements stand in all the same places and none came from another one, each is taken for the one that was there,
    // unless it has another tag.
    if (now.size === before.length && before.every(element => now.has(keyOf(element)) && keyOf(moves.get(keyOf(element)) ?? element) === keyOf(element))) {
      for (const element of before) {
        const { line, column, tag, hash } = element, key = keyOf(element), there = now.get(key)!;
        if (!moves.has(key)) rewritten.add(key);
        if (there.tag === tag) moves.set(key, { line, column, hash: there.hash, oldHash: hash });
      }
    }
    const oldDigest = log.digest, reached = new Set([...moves.values()].map(keyOf));
    this.append(log, { actor: 'external', moves, rewritten, lost: moves.size < before.length }, content, digest, elements);
    this.outside?.({
      file, content, oldDigest, newDigest: digest, moves, rewritten: [...rewritten].filter(place => moves.has(place)),
      gone: before.map(keyOf).filter(place => !moves.has(place)), created: [...now.keys()].filter(place => !reached.has(place)),
      replaced: this.replacedNow(file),
    });
    return digest;
  }

  /** Records a save Glide made to the content it last observed, and returns the new version. */
  commit(file: string, content: string, save: Save): string {
    const digest = contentDigest(content);
    this.append(this.find(file)!, save, content, digest, []);
    return digest;
  }

  private append(log: FileLog, save: Save, content: string, digest: string, elements: Element[]): void {
    log.saves++;
    if (save.lost) log.lastLoss = log.saves;
    this.noteReplaced(log, save, content, digest);
    log.revisions.push({ ...save, before: log.content, beforeDigest: log.digest });
    if (log.revisions.length > KEPT_REVISIONS) log.forgotten.set(log.revisions.shift()!.beforeDigest, log.saves - KEPT_REVISIONS);
    Object.assign(log, { content, digest, elements });
  }

  /**
   * When a save brings the file back to an older version, the digest does not tell an element that was gone meanwhile from
   * the equal one that is there now. Only Undo brings back what Glide deleted. For a forgotten version nothing says which
   * elements were gone, so all of them count when any was. A place stays in the list when Undo brings the first element back,
   * since an edit of this version can also be of the one that stood there in between.
   */
  private noteReplaced(log: FileLog, save: Save, content: string, digest: string): void {
    const last = log.revisions.map(({ beforeDigest }) => beforeDigest).lastIndexOf(digest);
    if (last < 0 && !(log.lastLoss >= (log.forgotten.get(digest) ?? Infinity))) return;
    const saves = [...log.revisions.slice(last), save], replaced = log.replaced.get(digest) ?? new Set<string>();
    for (const place of (listElements(log.file, content, true) ?? []).map(keyOf)) {
      let at = place;
      const gone = saves.find(({ moves }) => { const move = moves.get(at); if (move) at = keyOf(move); return !move; });
      if (last < 0 || (gone ? !save.restored || gone.actor === 'external' : at !== place)) replaced.add(place);
    }
    log.replaced.set(digest, replaced);
  }

  /** The saves since a version. The same content can come back, and then the last time is the one that counts. */
  private since(file: string, digest: string): Revision[] {
    const log = this.find(file);
    if (log?.digest === digest) return [];
    const from = log ? log.revisions.map(revision => revision.beforeDigest).lastIndexOf(digest) : -1;
    if (from < 0) throw new Error('STALE_DIGEST: The file changed, and Glide does not have the version this edit was made on.');
    return log!.revisions.slice(from);
  }

  /** Where the element that an edit of this type names in an older version is now. */
  follow(file: string, digest: string, sender: Actor, type: string, place: Place, page?: string): Place {
    const saves = this.since(file, digest), key = keyOf(place), first = saves[0];
    // Fast typing sends several edits on one version. The first was saved when the file was at it, so the rest go to the same element.
    const typing = first?.edited?.has(key) && isOwn(first, sender, page);
    if (saves.length && !typing && this.find(file)!.replaced.get(digest)?.has(key)) {
      throw new Error('STALE_NODE: This element was deleted, and an equal one is in its place. Select it again.');
    }
    return saves.reduce((at, revision) => step(revision, at, sender, type, page), place);
  }

  /** The places where an equal element stands since the file came back to the version it is at. */
  replacedNow(file: string): string[] {
    const log = this.find(file)!;
    return [...log.replaced.get(log.digest) ?? []];
  }

  /**
   * Refuses what an agent added already on this version. Its call has no ID, so nothing else tells a second try after a lost
   * answer. An Undo or Redo since this version can have brought back what was added before the file came back to it.
   */
  refuseRepeat(file: string, digest: string, added: string): void {
    const saves = this.since(file, digest), all = saves.some(save => save.restored) ? this.find(file)!.revisions : saves;
    if (all.some(save => save.added?.includes(added))) {
      throw new Error('STALE_DIGEST: This was added already, to the same version of the file. Read the file, and add it again only if it is missing or you want another one.');
    }
  }

  /**
   * Refuses when another program saved the file after this version, for edits that reach something other than an element.
   * Names, imports and exports decide which shared style that is, and a change to any of them can point the same edit at
   * another one. Glide's own saves change none.
   */
  refuseOutsideSaves(file: string, digest: string): void {
    if (this.since(file, digest).some(({ actor }) => actor === 'external')) {
      throw new Error(`CONFLICT: Another program changed ${path.basename(file)} after this edit was made. Select the element again.`);
    }
  }
}
