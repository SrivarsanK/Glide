import * as fs from 'node:fs';
import * as path from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import * as t from '@babel/types';
import { computeNodeHash, parseTSX, sameContent, sourceKind, type Actor, type MutationResult } from '@srivarsank/core';
import { isTemplateFile, listTemplateSpans } from './template-mutations.js';

/** How many saves of one file an edit can be behind and still be followed. */
const KEPT_REVISIONS = 100;
/** The same for a file with a change in History. Undo and Redo need every save since. */
const KEPT_FOR_HISTORY = 1_000;
const KEPT_DIGESTS = 10_000;
/** Each of them is read again whenever a page renders, which takes about half a millisecond on Windows. */
const KEPT_FILES = 200;

export function contentDigest(content: string): string {
  return createHash('sha256').update(content).digest('hex');
}

/** Another name for a version with this digest, for when other elements can be in it than in one that had the name before. */
export const markDigest = (digest: string) => `${digest}~${randomUUID().slice(0, 8)}`;

/** Where an element starts, both counted from one. */
export interface Place { line: number; column: number; hash?: string }

/** Where a save left an element, and the hash of its source before and after. */
export interface Move extends Place { hash: string; oldHash: string }

export type Revived = NonNullable<MutationResult['changedFiles'][number]['revived']>;

export interface Revision {
  actor: Actor;
  /** Which editor page the user saved from. Each tab is one. */
  page?: string;
  before: string;
  beforeDigest: string;
  /** Every element that is still there, by its `line:column` before. */
  moves: Map<string, Move>;
  /** Elements whose text the save set, or that another program changed. */
  rewritten: Set<string>;
  /** What an agent added, to know the same request when it comes again. */
  added?: string[];
  /** The elements that a step of an undo, redo or jump brought back: each place, in the version it is from and after this step. */
  revived?: Revived;
  /** Another program left the file empty or broken, which says nothing about its elements. */
  unreadable?: boolean;
  /** For an undo, redo or jump, each of its steps, as if it had been a save of its own. */
  steps?: Revision[];
}

type Save = Omit<Revision, 'before' | 'beforeDigest'> & {
  /** The version that Undo or Redo brings back, with the same elements in it. */
  back?: string;
};

interface Element { line: number; column: number; endLine: number; start: number; end: number; tag: string; hash: string }

interface FileLog {
  file: string;
  content: string;
  digest: string;
  revisions: Revision[];
  /** The elements known to be in `content`, for when it does not parse. */
  elements: Element[];
  /**
   * The digests of the first contents the file had. When this is full, or missing because the file left the log before, every
   * other content counts as one that came back.
   */
  known?: Set<string>;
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
export const lineHunks = (before: string, after: string) => listHunks(before.split('\n'), after.split('\n'));

/** The same for two texts that are cut into other pieces than lines. */
export function listHunks(a: string[], b: string[]): LineHunk[] {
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

/** Where a change is from these lines of the older text. They are the same lines in the newer one only when it is `apart`. */
function besideHunk({ first, last, removed }: LineHunk, line: number, endLine: number) {
  // The lines are still whole if the change fits above them or below them. If both fit, equal lines took their place,
  // and if the first one can be one of the removed ones, the lines that are left can be their equal neighbour.
  const above = first + removed < line, below = last >= endLine;
  const firstLineRemoved = removed > 0 && first < line && line <= last + removed;
  return { above, firstLineRemoved, apart: above !== below && !firstLineRemoved };
}

/** Where a place in the older text is now, or undefined when the change can have touched its line. */
function followLine(hunks: LineHunk[], { line, column }: Place): Place | undefined {
  const beside = hunks.map(hunk => ({ ...besideHunk(hunk, line, line), shift: hunk.added - hunk.removed }));
  return beside.every(({ apart }) => apart) ? { line: beside.reduce((at, { above, shift }) => at + (above ? shift : 0), line), column } : undefined;
}

/** Every element that has a known end, with the lines it spans, or null when the file does not parse. */
export function listElements(file: string, code: string, unclosed = false): Element[] | null {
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
      return { line, column, start, end, endLine: line + source.split('\n').length - 1, tag: /^<[^\s/>]*/.exec(source)?.[0] ?? '', hash: computeNodeHash(source) };
    });
  } catch { return null; }
}

const keyOf = ({ line, column }: Place) => `${line}:${column}`;

/**
 * What the element at `place` is in, from the outside in: the nearest element around it, and the fragments between the two.
 * With `beside`, also the element that is so many places after it.
 */
function containersOf(file: string, code: string, place: Place, beside = 0): (Place & { fragment: boolean })[] | undefined {
  const nodes: (Place & { start: number; end: number; fragment: boolean; children?: t.Node[] })[] = [];
  try {
    if (isTemplateFile(file)) nodes.push(...listTemplateSpans(file, code).map(span => ({ ...span, fragment: false })));
    else {
      t.traverseFast(parseTSX(code, { filePath: file }), node => {
        if (!t.isJSXElement(node) && !t.isJSXFragment(node)) return;
        const { loc, children } = node;
        nodes.push({ line: loc!.start.line, column: loc!.start.column + 1, start: node.start!, end: node.end!, fragment: t.isJSXFragment(node), children });
      });
    }
  } catch { return undefined; }
  const inner = nodes.find(node => keyOf(node) === keyOf(place));
  const around = nodes.filter(({ start, end }) => inner && start < inner.start && inner.end <= end);
  const siblings = around.at(-1)?.children?.filter(child => t.isJSXElement(child)) ?? [];
  const next = beside ? siblings[siblings.findIndex(child => child.start === inner?.start) + beside] : undefined;
  return [...around.slice(Math.max(around.map(node => !node.fragment).lastIndexOf(true), 0)), ...nodes.filter(({ start }) => start === next?.start)];
}

/** Whether the tab that sends an edit made this save too. */
const isOwn = (save: Revision, sender: Actor, page?: string) => save.actor === 'you' && sender === 'you' && save.page === page;

/** What a change did to the elements, as far as the two texts tell. `known` are the elements of an older text that does not parse. */
export function compareVersions(file: string, older: string, newer: string, known: Element[] = []) {
  const hunks = lineHunks(older, newer);
  const moves = new Map<string, Move>(), rewritten = new Set<string>(), elements: Element[] = [];
  const before = listElements(file, older) ?? known, after = listElements(file, newer);
  const now = new Map(after?.map(element => [keyOf(element), element]));
  for (const element of before) {
    const { line, column, endLine, hash } = element;
    let shift = 0, whole = true, found = true, deleted = false;
    for (const hunk of hunks) {
      const { above, firstLineRemoved, apart } = besideHunk(hunk, line, endLine);
      if (above) shift += hunk.added - hunk.removed;
      if (apart) continue;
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
  const reached = new Set([...moves.values()].map(keyOf));
  return {
    elements, moves, rewritten, unreadable: !after || !newer.trim(),
    gone: before.map(keyOf).filter(place => !moves.has(place)), created: [...now.keys()].filter(place => !reached.has(place)),
  };
}

/** What of an element is its own, without the elements in it, and how many of those there are. */
function ownParts({ start, end }: Element, elements: Element[], code: string) {
  let text = '', from = start, inside = 0;
  for (const inner of elements) {
    if (inner.start <= start || inner.start < from || inner.end > end) continue;
    text += code.slice(from, inner.start);
    from = inner.end;
    inside++;
  }
  return { text: text + code.slice(from, end), inside };
}

/**
 * The elements that a change is about. It is also about an element around those when that one's own tag or text changed, or
 * when there is one element more in it. Another one can have been renamed or replaced since.
 */
export function changedPlaces(file: string, older: string, newer: string): string[] {
  const { rewritten, gone } = compareVersions(file, older, newer), places = new Set([...rewritten, ...gone]);
  const before = listElements(file, older) ?? [], after = listElements(file, newer) ?? [], hunks = lineHunks(older, newer);
  return before.filter(element => {
    if (!places.has(keyOf(element))) return false;
    const place = followLine(hunks, element), now = place && after.find(other => keyOf(other) === keyOf(place));
    if (!now) return true;
    const was = ownParts(element, before, older), is = ownParts(now, after, newer);
    // An element less leaves its line break behind or takes it along.
    const layout = (text: string) => is.inside < was.inside ? text.replace(/\s*\n\s*/g, '\n') : text;
    return layout(was.text) !== layout(is.text) || is.inside > was.inside;
  }).map(keyOf);
}

/**
 * For an element that a change left open, the new ones it can be. A rewritten element keeps its tag. One that a program moved is
 * deleted in one place, and an equal one is new in another. Elements that can be the same ones get the same set.
 */
function newPlaces(older: Element[], newer: Element[], moves: Map<string, Move>, rewritten: Set<string>): (place: string) => Set<string> {
  const old = new Map(older.map(element => [keyOf(element), element])), reached = new Set([...moves.values()].map(keyOf));
  const tags = new Map<string, Set<string>>(), hashes = new Map<string, Set<string>>();
  for (const element of newer) {
    const place = keyOf(element);
    if (reached.has(place)) continue;
    for (const [sets, name] of [[tags, element.tag], [hashes, element.hash]] as const) sets.set(name, (sets.get(name) ?? new Set()).add(place));
  }
  return place => {
    const was = old.get(place);
    return (was && (rewritten.has(place) ? tags.get(was.tag) : hashes.get(was.hash))) ?? new Set();
  };
}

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
 * The last saves of the files Glide read last, and who made them. An edit names the version it was made on; the log
 * finds the same element in the newest version, or refuses when it cannot tell exactly which one that is.
 */
export class RevisionLog {
  private files = new Map<string, FileLog>();
  /**
   * What the newest version of each file that left the log is called. One that comes back never gets the name of an older version.
   * When this is full, the oldest name that nothing depends on goes, and a file that is not in here counts as one that was in the log.
   */
  private left = new Map<string, string>();
  /** The files that could not be read the last time all of them were looked at. */
  private unreadable = new Set<string>();

  /**
   * `outside` hears of every save another program made, as soon as Glide reads the file. `inProject` tells whether a path still
   * leads to a file of the project: a link can have taken its place. `unseen` hears of a file that was saved while it was not in
   * the log, so that nobody knows where its elements went. `needed` tells whether what Glide knows about this file is lost with its name.
   * `kept` gives the versions that Undo and Redo can ask about.
   */
  constructor(
    private readonly outside?: (save: OutsideSave) => void,
    private readonly inProject: (file: string) => boolean = () => true,
    private readonly unseen?: (file: string) => void,
    private readonly needed: (file: string) => boolean = () => false,
    private readonly kept: () => Set<string> = () => new Set(),
  ) {}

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

  /**
   * Looks for an outside save of a file Glide has read. A deleted file counts as an empty one. Fails when it cannot be read.
   * A path that leads out of the project now is left alone, and an edit of it is refused.
   */
  async refresh(file: string): Promise<void> {
    const log = this.find(file);
    if (!log) return;
    const read = () => {
      if (!this.inProject(log.file)) return log.content;
      try {
        // Reading a named pipe would stop the server.
        if (!fs.statSync(log.file).isFile()) throw new Error(`${path.basename(log.file)} is not a file.`);
        return fs.readFileSync(log.file, 'utf8');
      } catch (error) { if ((error as NodeJS.ErrnoException).code === 'ENOENT') return ''; throw error; }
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

  /** Looks for outside saves of every file. Fails for one that cannot be read, but only once until it can be read again. */
  async refreshAll(): Promise<void> {
    const known = this.unreadable, failed = new Map<string, unknown>();
    await Promise.all([...this.files.values()].map(({ file }) => this.refresh(file).catch(error => { failed.set(file, error); })));
    this.unreadable = new Set(failed.keys());
    for (const [file, error] of failed) if (!known.has(file)) throw error;
  }

  /** Starts the log of a file that has none. `changed` tells whether the file can have been saved since it left the log. */
  private open(file: string, content: string): { opened: FileLog; changed: boolean } {
    const key = this.key(file), plain = contentDigest(content), left = this.left.get(key) ?? (this.left.size < KEPT_DIGESTS ? undefined : '');
    const digest = left === undefined ? plain : sameContent(left, plain) ? left : markDigest(plain);
    const opened: FileLog = { file, content, digest, revisions: [], elements: [], known: left === undefined ? new Set([digest]) : undefined };
    this.files.set(key, opened);
    if (this.files.size > KEPT_FILES) {
      // The one read first goes, but rather one without a change that Undo or Redo can ask about.
      const logs = [...this.files], kept = this.kept();
      const [oldest, { digest: newest }] = logs.slice(0, -1).find(([, { revisions }]) => this.firstKept(revisions, kept) === revisions.length) ?? logs[0];
      this.files.delete(oldest);
      this.left.delete(oldest);
      this.left.set(oldest, newest);
      if (this.left.size > KEPT_DIGESTS) {
        for (const name of this.left.keys()) if (!this.needed(name)) { this.left.delete(name); break; }
      }
    }
    return { opened, changed: left !== undefined && digest !== left };
  }

  /** Takes what was just read from disk and returns its version. Every version Glide gives out must come from here. */
  observe(file: string, content: string): string {
    const log = this.find(file), key = this.key(file);
    // The file that was read last is the last one in the map.
    this.files.delete(key);
    if (!log) {
      const { opened, changed } = this.open(file, content);
      if (changed) this.unseen?.(file);
      return opened.digest;
    }
    this.files.set(key, log);
    if (log.content === content) return log.digest;

    const { elements, moves, rewritten, unreadable, gone, created } = compareVersions(file, log.content, content, log.elements), oldDigest = log.digest;
    const newDigest = this.append(log, { actor: 'external', moves, rewritten, unreadable }, content, elements);
    this.outside?.({ file, content, oldDigest, newDigest, moves, rewritten: [...rewritten].filter(place => moves.has(place)), gone, created });
    return newDigest;
  }

  /** Records a save Glide made to the content it last observed, and returns the new version. */
  commit(file: string, content: string, save: Save): string {
    const log = this.find(file);
    if (log) return this.append(log, save, content, []);
    // The file left the log while the save was under way. Undo and Redo still bring back the version they name.
    const { opened } = this.open(file, content);
    if (save.back) opened.digest = save.back;
    return opened.digest;
  }

  /** Adds the steps of an undo, redo or jump to the save it just made. */
  noteSteps(file: string, steps: Revision[]): void {
    const save = this.find(file)?.revisions.at(-1);
    if (save) save.steps = steps;
  }

  private append(log: FileLog, { back, ...save }: Save, content: string, elements: Element[]): string {
    const digest = back ?? this.nameVersion(log, save.moves, content);
    log.revisions.push({ ...save, before: log.content, beforeDigest: log.digest });
    if (log.revisions.length > KEPT_REVISIONS) {
      const first = this.firstKept(log.revisions, this.kept());
      log.revisions.splice(0, Math.max(Math.min(first, log.revisions.length - KEPT_REVISIONS), log.revisions.length - KEPT_FOR_HISTORY));
    }
    Object.assign(log, { content, digest, elements });
    return digest;
  }

  /** The oldest save after one of these versions, or the number of saves when there is none. */
  private firstKept(revisions: Revision[], kept: Set<string>): number {
    const first = revisions.findIndex(({ beforeDigest, steps }) => kept.has(beforeDigest) || steps?.some(step => kept.has(step.beforeDigest)));
    return first < 0 ? revisions.length : first;
  }

  /**
   * The digest of the content. When the file had that content before, and not every element is known to be the one from then,
   * the name gets a mark. The saves after it then tell an edit made on the older version from one made on this version.
   */
  private nameVersion(log: FileLog, moves: Map<string, Move>, content: string): string {
    const digest = contentDigest(content);
    if (log.known && !log.known.has(digest) && log.known.size < KEPT_DIGESTS) {
      log.known.add(digest);
      return digest;
    }
    const from = log.revisions.map(({ beforeDigest }) => sameContent(beforeDigest, digest)).lastIndexOf(true);
    const saves = [...log.revisions.slice(from).map(revision => revision.moves), moves];
    const same = from >= 0 && listElements(log.file, content, true)?.every(element => {
      const end = saves.reduce<Place | undefined>((at, save) => at && save.get(keyOf(at)), element);
      return end && keyOf(end) === keyOf(element);
    });
    return same ? log.revisions[from].beforeDigest : markDigest(digest);
  }

  /**
   * The saves that lead from a version to the newest one. When a version came back in between, what happened until then is left
   * out. A file with the same text again has another name when its elements can be other ones, so it does not count as back.
   * An edit can only ask about the last 100 saves.
   */
  private since(file: string, digest: string, limit = KEPT_REVISIONS): Revision[] {
    const log = this.find(file), saves: Revision[] = [];
    const names = log?.revisions.map(({ beforeDigest }) => beforeDigest) ?? [];
    for (let at = digest; at !== log?.digest;) {
      const last = names.lastIndexOf(at);
      if (last < Math.max(0, names.length - limit)) throw new Error('STALE_DIGEST: The file changed, and Glide does not have the version this edit was made on.');
      saves.push(log!.revisions[last]);
      at = names[last + 1] ?? log!.digest;
    }
    return saves;
  }

  /** Every save since a version in History, also between two steps of a jump, as far back as Glide has the saves. */
  private allSince(file: string, version: string): Revision[] {
    const log = this.find(file), saves = (log?.revisions ?? []).flatMap(save => save.steps ?? [save]);
    if (version === log?.digest) return [];
    const at = saves.map(({ beforeDigest }) => beforeDigest).lastIndexOf(version);
    if (at < 0) throw new Error('STALE_DIGEST: Glide does not have that version any more.');
    return saves.slice(at);
  }

  /** Who saved the file after it held this text. Empty when Glide does not know that version any more. */
  saversSince(file: string, content: string, version = contentDigest(content)): Set<Actor> {
    try { return new Set(this.allSince(file, version).map(({ actor }) => actor)); } catch { return new Set(); }
  }

  /**
   * Whether one of these elements was deleted after this version, so that an equal one in its place is another one. Where a save
   * leaves open which element it is now, each that it can be counts. When another program puts the whole text of this version
   * back, its elements count as the ones from then. `isBack` tells whether the restore that asks brings it back.
   */
  isReplaced(file: string, version: string, places: string[], isBack: (version: string, place: string) => boolean): boolean {
    let saves: Revision[];
    try { saves = this.allSince(file, version); } catch {
      throw new Error(`UNDO_CONFLICT: Glide no longer has every save of ${path.basename(file)} since this change, so it cannot tell whether the element is still the same one. Nothing changed.`);
    }
    const parsed = new Map<string, Element[]>();
    const elementsOf = (text: string) => parsed.get(text) ?? parsed.set(text, listElements(file, text) ?? []).get(text)!;
    // For each element, where it can be after the saves so far, and where it could be in the versions before. `readable` is the
    // last text with elements in it, when the newest one has none.
    const own = places.map(place => new Set([place])), seen = new Map<string, Set<string>[]>();
    let now = own, readable: string | undefined;
    for (const [index, save] of saves.entries()) {
      // A version that came back has the same elements in the same places.
      const known = seen.get(save.beforeDigest);
      if (known) [now, readable] = [known, undefined]; else if (readable === undefined) seen.set(save.beforeDigest, now);
      if (save.unreadable) { readable ??= save.before; continue; }
      const older = readable ?? save.before, newer = saves[index + 1]?.before ?? this.find(file)!.content, skipped = readable !== undefined;
      readable = undefined;
      if (save.actor === 'external' && newer === saves[0].before) { now = own; continue; }
      const compared = skipped ? compareVersions(file, older, newer) : undefined, { moves } = compared ?? save;
      let placesFor: ((place: string) => Set<string>) | undefined;
      const open = (place: string) => {
        // A save by Glide does not tell what it leaves open. For one by another program, the log compared the texts.
        placesFor ??= newPlaces(elementsOf(older), elementsOf(newer), moves,
          (compared ?? (save.actor === 'external' ? save : compareVersions(file, older, newer))).rewritten);
        return placesFor(place);
      };
      // Many elements can share a set, so each set is followed once.
      const followed = new Map([...new Set(now)].map(set => {
        const moved = new Set<string>(), others = new Set<Set<string>>();
        for (const place of set) {
          const move = moves.get(place);
          if (move) moved.add(keyOf(move)); else others.add(open(place));
        }
        return [set, others.size === 1 && !moved.size ? [...others][0] : new Set([moved, ...others].flatMap(one => [...one]))];
      }));
      now = now.map((set, i) => {
        const next = followed.get(set)!, back = (save.revived ?? []).filter(one => seen.get(one.version)?.[i].has(one.from));
        return back.length ? new Set([...next, ...back.map(({ to }) => to)]) : next;
      });
    }
    now = seen.get(this.find(file)!.digest) ?? now;
    // The same text can have the element in another place, where an equal one was.
    const same = saves[0]?.before === this.find(file)!.content;
    return now.some((set, i) => !(same ? set.has(places[i]) : set.size) && ![...seen].some(([version, then]) => [...then[i]].some(place => isBack(version, place))));
  }

  /** Where the element that an edit of this type names in an older version is now. */
  follow(file: string, digest: string, sender: Actor, type: string, place: Place, page?: string): Place {
    return this.since(file, digest).reduce((at, revision) => step(revision, at, sender, type, page), place);
  }

  /**
   * Refuses an edit that depends on what an element is in, or on the one `beside` it, when someone else changed that since this
   * version: nobody chose the new place. No save follows a fragment, so its first line has to be a line that stayed. Follow the
   * element first: this expects it to be there still.
   */
  refuseOtherParent(file: string, digest: string, sender: Actor, place: Place, page?: string, beside?: number): void {
    const saves = this.since(file, digest);
    saves.reduce((at, save, index) => {
      const now = save.moves.get(keyOf(at))!;
      if (isOwn(save, sender, page)) return now;
      const newer = saves[index + 1]?.before ?? this.find(file)!.content, hunks = lineHunks(save.before, newer);
      const expected = containersOf(file, save.before, at, beside)?.map(one => (one.fragment ? followLine(hunks, one) : save.moves.get(keyOf(one))));
      if (expected?.map(one => (one ? keyOf(one) : 'gone')).join() !== containersOf(file, newer, now, beside)?.map(keyOf).join()) {
        throw new Error(`STALE_NODE: What this element is in changed after you ${sender === 'you' ? 'made this edit. Select it again' : 'read it. Read the file again'}.`);
      }
      return now;
    }, place);
  }

  /** Refuses what an agent added already on this version. Its call has no ID, so nothing else tells a second try after a lost answer. */
  refuseRepeat(file: string, digest: string, added: string): void {
    if (this.since(file, digest).some(save => save.added?.includes(added))) {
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
