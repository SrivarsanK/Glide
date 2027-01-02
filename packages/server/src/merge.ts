import type { TailwindTheme } from '@srivarsank/core';
import { setSameProperty } from '@srivarsank/ast-writer';
import { listElements, listHunks, type LineHunk } from './revisions.js';
import { setSameStyle } from './style-overlap.js';

/** Merges one thing that both changed. Undefined is one that is not there. Null when it cannot. */
type MergeBoth = (base: string | undefined, ours: string | undefined, theirs: string | undefined) => string | undefined | null;
/** Something in a tag, a class list or a style, with the white space before it. */
interface Item { space: string; text: string }

/** Replaced pieces one by one, so that a tag and the text after it are two changes. */
const onePiece = (hunks: LineHunk[]) => hunks.flatMap(whole => (whole.removed === whole.added
  ? Array.from({ length: whole.removed }, (_, i) => ({ ...whole, start: whole.start + i, removed: 1, added: 1, whole }))
  : [{ ...whole, whole }]));

/** Whether two changes touch. Two that only add something at the same place do too: nothing says which comes first. */
function touch(a: LineHunk, b: LineHunk): boolean {
  const aEnd = a.last + a.removed, bEnd = b.last + b.removed;
  return (a.first < bEnd && b.first < aEnd) || (a.first === aEnd && b.first === bEnd && a.first === b.first);
}

/** Makes the change from `base` to `ours` in `theirs`, piece by piece. */
function mergePieces(base: string[], ours: string[], theirs: string[], both: MergeBoth): string[] | null {
  const others = onePiece(listHunks(base, theirs)), result = [...theirs];
  let moved = 0;
  for (const change of onePiece(listHunks(base, ours))) {
    let pieces = ours.slice(change.start + moved, change.start + moved + change.added), above = 0;
    for (const other of others) {
      const paired = change.removed === 1 && change.added === 1 && other.removed === 1 && other.added === 1;
      if (paired && other.start === change.start) {
        const merged = both(base[change.start], pieces[0], theirs[change.start + above]);
        if (merged === null || merged === undefined) return null;
        pieces = [merged];
      } else if (!paired && touch(change.whole, other.whole)) return null;
      else if (other.start < change.start || other.last + other.removed <= change.first) above += other.added - other.removed;
    }
    result.splice(change.start + above + moved, change.removed, ...pieces);
    moved += change.added - change.removed;
  }
  return result;
}

/**
 * Whether ours changed a name that competes with one the others changed. Both are lists, with a place for each string the names are in.
 * Two names do not clash when both sides changed both.
 */
function clash(ours: string[][], others: string[][], compete: (a: string, b: string) => boolean, apart = (_i: number, _j: number) => false): boolean {
  return ours.some((mine, i) => others.some((theirs, j) => !apart(i, j) && mine.some(a => theirs.some(b =>
    !(others[i].includes(a) && ours[j].includes(b)) && compete(a, b)))));
}

/**
 * Merges things that have a name, such as attributes. One that only ours has goes back to its old place.
 * Null when ours and theirs changed two that `compete`.
 */
function mergeNamed(
  base: Item[], ours: Item[], theirs: Item[], nameOf: (text: string) => string, both: MergeBoth, compete = (_a: string, _b: string) => false,
): Item[] | null {
  const byName = (items: Item[]) => new Map(items.map(item => [nameOf(item.text), item]));
  const [was, wanted, now] = [base, ours, theirs].map(byName);
  // The same name twice: nothing says which one changed.
  if (was.size !== base.length || wanted.size !== ours.length || now.size !== theirs.length) return null;
  const names = [...new Set([...was.keys(), ...wanted.keys(), ...now.keys()])];
  const [mine, others] = [wanted, now].map(side => names.filter(name => was.get(name)?.text !== side.get(name)?.text));
  if (clash([mine], [others], compete)) return null;
  const result = [...theirs], at = (name: string) => result.findIndex(item => nameOf(item.text) === name);
  for (const name of mine) {
    const before = was.get(name)?.text, after = wanted.get(name)?.text, there = now.get(name)?.text;
    if (after === there) continue;
    const text = there === before ? after : both(before, after, there);
    if (text === null) return null;
    if (there !== undefined) result.splice(at(name), 1, ...(text === undefined ? [] : [{ ...now.get(name)!, text }]));
    else if (text !== undefined) {
      const above = ours.slice(0, ours.indexOf(wanted.get(name)!)).reverse().find(item => at(nameOf(item.text)) >= 0);
      result.splice(above ? at(nameOf(above.text)) + 1 : 0, 0, { ...wanted.get(name)!, text });
    }
  }
  return result;
}

/** Where the value at `from` ends: at a character of `stop` that is not in quotes or brackets. -1 when a quote stays open. */
function valueEnd(code: string, from: number, stop: RegExp): number {
  let depth = 0, i = from;
  for (; i < code.length; i++) {
    const char = code[i];
    if (char === '"' || char === "'" || char === '`') {
      // A backslash means something in an expression, and nothing in the text of an attribute.
      do { i = code.indexOf(char, i + 1); } while (i > 0 && depth && code[i - 1] === '\\');
      if (i < 0) return -1;
    } else if ('{[('.includes(char)) depth++;
    else if ('}])'.includes(char)) depth--;
    else if (!depth && stop.test(char)) return i;
  }
  return i;
}

/** Cuts text into items that end at a character of `stop`, which goes with none of them. Null when a quote stays open. */
function cut(code: string, stop: RegExp): Item[] | null {
  const items: Item[] = [];
  for (let from = 0; from < code.length;) {
    const space = /^\s*/.exec(code.slice(from))![0], end = valueEnd(code, from + space.length, stop);
    if (end < 0) return null;
    items.push({ space, text: code.slice(from + space.length, end).trimEnd() });
    from = /\s/.test(code[end] ?? '') ? end : end + 1;
  }
  return items;
}

interface List { open: string; items: Item[]; joint: string; close: string }

/** Reads the classes or the inline styles of an attribute, unless some of it is only known when the page runs. */
function readList(attribute: string): List | null {
  const [, open, content, close] = /^((?:class|className|style)=["'])([^{]*)(["'])$/.exec(attribute)
    ?? /^(style=\{\{)([\s\S]*)(\}\})$/.exec(attribute) ?? [];
  if (content === undefined || /\/[/*]/.test(content)) return null;
  const joint = open.startsWith('class') ? '' : open.endsWith('{') ? ',' : ';';
  const items = cut(content, joint ? new RegExp(joint) : /\s/)?.filter(({ text }) => text), body = content.trimEnd();
  return items ? { open, items, joint, close: (joint && body.endsWith(joint) ? joint : '') + content.slice(body.length) + close } : null;
}

/** Merges the classes or the inline styles of one attribute. */
function mergeList(theme: () => TailwindTheme, base?: string, ours?: string, theirs?: string): string | undefined | null {
  const lists = [base, ours, theirs].map(attribute => (attribute === undefined ? undefined : readList(attribute)));
  const written = lists[2] ?? lists[1] ?? lists[0];
  if (!written || lists.includes(null)) return null;
  const [was, wanted, now] = lists.map(list => list?.items ?? []);
  const classes = !written.joint, nameOf = (text: string) => (classes ? text : text.split(':')[0].trim().replace(/^(["'])(.*)\1$/, '$2'));
  const items = mergeNamed(was, wanted.map(item => ({ ...item, space: now[0]?.space ?? item.space })), now, nameOf, () => null,
    classes ? (a, b) => setSameProperty(a, b, theme()) : setSameStyle);
  if (!items) return null;
  // Each side left the attribute to the other one's value, and now both are gone.
  if (!items.length) return undefined;
  const { open, joint, close } = written, first = written.items[0]?.space ?? '';
  return open + items.map(({ space, text }, i) => (i ? space || (joint ? '' : ' ') : first) + text).join(joint) + close;
}

/** Cuts an opening tag into its name, its attributes and its end. Null for anything else. */
function readTag(piece: string): Item[] | null {
  const end = piece.endsWith('/>') ? '/>' : '>';
  if (!/^\s*<[^\s/>]/.test(piece) || !piece.endsWith('>')) return null;
  const items = cut(piece.slice(0, -end.length), /\s/), close = items?.at(-1)?.text === '' ? items.pop()!.space : '';
  return items && [...items, { space: close, text: end }];
}

/** Merges the classes in the strings of an expression, such as `cn('p-2', active && 'm-2')`. Null when more than those changed. */
function mergeStrings(theme: () => TailwindTheme, base = '', ours = '', theirs = ''): string | null {
  const [was, wanted, now] = [base, ours, theirs].map(text => text.split(/("[^"\n]*"|'[^'\n]*')/));
  if (!/^class(?:Name|:list)?=\{/.test(base) || was.length !== wanted.length || was.length !== now.length) return null;
  // The classes that each side added to a string or took out of it.
  const [mine, others] = [wanted, now].map(side => was.map((piece, i) => {
    const [a, b] = [piece, side[i]].map(text => (i % 2 ? text.slice(1, -1).split(/\s+/).filter(Boolean) : []));
    return [...a.filter(name => !b.includes(name)), ...b.filter(name => !a.includes(name))];
  }));
  // The strings of `on ? 'a' : 'b'` never apply together: after the first comes a colon, and nothing up to the second ends the alternative.
  const apart = (i: number, j: number) => /^\s*:[^,)\]}]*$/.test(was.slice(Math.min(i, j) + 1, Math.max(i, j)).filter((_, at) => at % 2 === 0).join(''));
  if (clash(mine, others, (a, b) => setSameProperty(a, b, theme()), apart)) return null;
  const merged = was.map((piece, i) => {
    if (piece === wanted[i] && (piece === now[i] || i % 2)) return now[i];
    if (i % 2 && piece === now[i]) return wanted[i];
    return i % 2 ? mergeList(theme, ...[piece, wanted[i], now[i]].map(text => `class=${text}`))?.slice('class='.length) : null;
  });
  return merged.every(piece => typeof piece === 'string') ? merged.join('') : null;
}

/** Merges the attributes of an opening tag. */
function mergeTag(theme: () => TailwindTheme, base: string, ours: string, theirs: string): string | null {
  if (ours === theirs) return ours;
  const [was, wanted, now] = [base, ours, theirs].map(readTag);
  if (!was || !wanted || !now || was[0].text !== wanted[0].text || was[0].text !== now[0].text) return null;
  const nameOf = (text: string) => /^[^\s={]+|^[\s\S]+/.exec(text)![0];
  const merged = mergeNamed(was, wanted, now, nameOf, (a, b, c) => {
    const list = mergeList(theme, a, b, c);
    return list === null ? mergeStrings(theme, a, b, c) : list;
  });
  return merged && merged.map(({ space, text }) => space + text).join('');
}

/** The elements, with where each starts in the text. Null when it does not parse. */
function placeElements(file: string, code: string) {
  const starts = [0];
  for (const line of code.split('\n')) starts.push(starts.at(-1)! + line.length + 1);
  return listElements(file, code)?.map(({ line, column, endLine }) => ({ line, endLine, start: starts[line - 1] + column - 1 })) ?? null;
}

/** Whether both changed lines of one opening tag. An element in one of its attributes, such as `icon={<b />}`, is not a part of it. */
function shareTag(file: string, base: string, ours: string, theirs: string): boolean {
  const sides = [ours, theirs].map(side => listHunks(base.split('\n'), side.split('\n'))), elements = placeElements(file, base) ?? [];
  return elements.some(({ line, endLine, start }) => {
    const end = valueEnd(base, start, />/), last = Math.min(endLine, end < 0 ? endLine : line + base.slice(start, end).split('\n').length - 1);
    if (last === line) return false;
    const inner = elements.filter(element => element.start > start && element.start < end);
    // A hunk counts lines from 0. What it adds goes before its line.
    const inside = (hunk: LineHunk, from: number, to: number) => hunk.first + Math.min(hunk.removed, 1) >= from && hunk.last + hunk.removed <= to - (hunk.removed ? 0 : 1);
    return sides.every(hunks => hunks.some(hunk => hunk.first < last && hunk.last + hunk.removed >= line
      && !inner.some(element => inside(hunk, element.line, element.endLine))));
  });
}

/** The text in pieces: every opening tag is one, with the indent before it, and the rest is cut at line starts and before other tags. */
function pieces(file: string, code: string): string[] | null {
  const places = placeElements(file, code), result: string[] = [];
  if (!places) return null;
  let from = 0;
  for (const start of places.map(place => place.start).sort((a, b) => a - b)) {
    if (start < from) continue;
    const end = valueEnd(code, start, />/), between = code.slice(from, start), indent = /\n[^\S\n]*$/.exec(between)?.[0] ?? '';
    if (end < 0) return null;
    result.push(...between.slice(0, between.length - indent.length).split(/(?=\n)|(?<=\S)(?=<)/), indent + code.slice(start, end + 1));
    from = end + 1;
  }
  return [...result, ...code.slice(from).split(/(?=\n)|(?<=\S)(?=<)/)].filter(Boolean);
}

/**
 * Makes the change from `base` to `ours` in `theirs`, which also comes from `base`. Null when both changed the same thing,
 * or when nothing says which of some equal lines the change is for. The same thing is a line, or in a line with elements
 * the same text, attribute, class or inline style.
 */
export function mergeChange(file: string, base: string, ours: string, theirs: string, theme: () => TailwindTheme): string | null {
  if (theirs === base || theirs === ours) return ours;
  const lines = mergePieces(base.split('\n'), ours.split('\n'), theirs.split('\n'), (_base, a, b) => (a === b ? a : null));
  // Lines that fit together can still be of one tag, whose name, classes and styles go together too.
  if (lines && !shareTag(file, base, ours, theirs)) return lines.join('\n');
  const [was, wanted, now] = [base, ours, theirs].map(code => pieces(file, code));
  if (!was || !wanted || !now) return null;
  return mergePieces(was, wanted, now, (a, b, c) => mergeTag(theme, a!, b!, c!))?.join('') ?? null;
}
