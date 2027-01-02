/**
 * Write an edited syntax tree back by splicing only the changed text into the
 * original source, so everything else stays byte for byte. Each node of an
 * editable tree remembers the parsed node it was copied from. A node with an
 * original is written as its own source, and a node without one is new.
 *
 * A change that cannot be written this way is refused.
 *
 * Trees are copied and compared field by field, which Babel's types do not cover. So nodes are `any` here.
 */

import _generate from '@babel/generator';
import * as t from '@babel/types';
import { parseTSX } from '@srivarsank/core';

type GenerateFn = typeof _generate.default;
const generate = ((_generate as unknown as { default?: GenerateFn }).default ?? _generate) as unknown as GenerateFn;

type ParseOptions = { jsx?: boolean; filePath?: string };

/** Links a copied node to its original. Babel's own clones drop it, so a clone counts as new. */
const ORIGINAL = Symbol('original');

/** The node of the untouched source that `node` was copied from, or undefined for a node that an edit created. */
export const originalOf = <T extends t.Node>(node: T): T | undefined => (node as any)[ORIGINAL];

/** Parse a file into a tree that can be changed. `originalOf` leads from each node to the untouched one. */
export function parseEditable(source: string, options: ParseOptions = {}): t.File {
  return editableCopy(parseTSX(source, options));
}

function editableCopy<T extends t.Node>(node: T): T {
  const copy: any = { ...node, [ORIGINAL]: node };
  // An edit can change these in place. Locations and comments are shared, and nothing changes them.
  if (copy.extra) copy.extra = { ...copy.extra };
  if (copy.type === 'TemplateElement') copy.value = { ...copy.value };
  for (const key of t.VISITOR_KEYS[copy.type]) {
    const child = copy[key];
    if (Array.isArray(child)) copy[key] = child.map(item => item && editableCopy(item));
    else if (child) copy[key] = editableCopy(child);
  }
  return copy;
}

interface Range { start: number; end: number }
interface Splice extends Range { text: string }

const fail = (): never => {
  throw new Error('UNSUPPORTED_OPERATION: Glide cannot write this change without rewriting the code around it. Make it in source.');
};

/** Fields that hold no code. Babel clears the comments of a node that is moved. */
const SKIPPED = new Set(['loc', 'start', 'end', 'range', 'extra', 'tokens', ...t.COMMENT_KEYS]);
const COMMA_LISTS = new Set(['ObjectExpression.properties', 'CallExpression.arguments', 'NewExpression.arguments',
  'OptionalCallExpression.arguments', 'ArrayExpression.elements']);
/** Attributes of a new element that do not fit on a line of this width each get their own. */
const LINE_WIDTH = 74;
const BRACKETS: Record<string, [string, string]> = { ObjectExpression: ['{', '}'], ArrayExpression: ['[', ']'] };

const isNode = (value: any): boolean => !!value && typeof value === 'object' && typeof value.type === 'string';
/** Whether prefixing reprinted newlines with `indent` would alter a multi-line literal or preformatted JSX text. */
function hasUnsafeMultilineLiteral(node: any): boolean {
  let unsafe = false;
  const walk = (item: any, preserveText: boolean): void => {
    if (unsafe || !isNode(item)) return;
    if (item.type === 'TemplateElement' && /[\r\n]/.test(`${item.value?.raw ?? ''}${item.value?.cooked ?? ''}`)) {
      unsafe = true;
      return;
    }
    if (item.type === 'StringLiteral' && /[\r\n]/.test(String(item.extra?.raw ?? ''))) {
      unsafe = true;
      return;
    }
    const nextPreserve = preserveText || (item.type === 'JSXElement' && item.openingElement?.name?.type === 'JSXIdentifier'
      && (item.openingElement.name.name === 'pre' || item.openingElement.name.name === 'textarea'));
    if (nextPreserve && item.type === 'JSXText' && /[\r\n]/.test(String(item.value ?? ''))) {
      unsafe = true;
      return;
    }
    for (const key of t.VISITOR_KEYS[item.type] ?? []) {
      const val = item[key];
      if (Array.isArray(val)) for (const child of val) walk(child, nextPreserve);
      else walk(val, nextPreserve);
    }
  };
  walk(node, false);
  return unsafe;
}

/** The whitespace that ends just before `at`. */
function spaceBefore(text: string, at: number): string {
  let start = at;
  while (start > 0 && /\s/.test(text[start - 1])) start--;
  return text.slice(start, at);
}

/** The start of a tag or a list of types. `<` and a comment right after it can read as the start of a closing tag. */
const open = (text: string): string => text.startsWith('/') ? '< ' + text : '<' + text;

/** One level of indentation, as the file has it. */
function indentUnit(source: string): string {
  let tabLines = 0;
  let spaceLines = 0;
  let minSpaces = Infinity;
  for (const line of source.split(/\r?\n/)) {
    if (!line.trim()) continue;
    const match = /^([ \t]+)/.exec(line);
    if (!match) continue;
    const ws = match[1];
    if (ws.startsWith('\t')) tabLines++;
    else if (!ws.startsWith(' *')) {
      spaceLines++;
      if (ws.length >= 2 && ws.length < minSpaces) minSpaces = ws.length;
    }
  }
  if (tabLines > spaceLines) return '\t';
  return Number.isFinite(minSpaces) && minSpaces >= 4 ? '    ' : '  ';
}

/** Write a tree from `parseEditable` back into its source, and give the tree of the result. Nothing but the edit changes. */
export function printEdited(source: string, ast: t.File, options: ParseOptions = {}): { code: string; ast: t.File } {
  const original = originalOf(ast)!;
  const printer = new SplicePrinter(source, original, indentUnit(source));
  printer.diff(ast, original, null);
  const code = printer.apply(0, source.length);
  let checked: t.File;
  try { checked = parseTSX(code, options); } catch { throw new Error('INVALID_OUTPUT: The edited source could not be parsed.'); }
  if (!sameTree(checked, ast)) throw new Error('INVALID_OUTPUT: The edited source does not match the requested change.');
  return { code, ast: checked };
}

class SplicePrinter {
  private splices: Splice[] = [];
  private quotes = { js: { '"': 0, "'": 0 }, jsx: { '"': 0, "'": 0 } };
  private eol: string;
  private comments: t.Comment[];

  constructor(private source: string, original: t.File, private unit: string) {
    this.eol = source.includes('\r\n') ? '\r\n' : '\n';
    this.comments = original.comments ?? [];
    const count = (node: t.Node, kind: 'js' | 'jsx', by: number) => { this.quotes[kind][source[node.start!] as '"' | "'"] += by; };
    t.traverseFast(original, node => {
      if (t.isStringLiteral(node)) count(node, 'js', 1);
      // The string in an attribute is visited by itself too.
      else if (t.isJSXAttribute(node) && t.isStringLiteral(node.value)) { count(node.value, 'jsx', 1); count(node.value, 'js', -1); }
    });
  }

  private text(node: any): string {
    return this.source.slice(node.start, node.end);
  }

  /** The whitespace at the start of the line that holds `at`. */
  private indentAt(at: number): string {
    return /^[ \t]*/.exec(this.source.slice(this.source.lastIndexOf('\n', at - 1) + 1))![0];
  }

  private splice(start: number, end: number, text: string): void {
    this.splices.push({ start, end, text });
  }

  /** New text with the line breaks of the file. */
  private breaks(text: string): string {
    return text.replace(/\r?\n/g, this.eol);
  }

  /** The source between two places, with the splices made so far. */
  apply(from: number, to: number): string {
    const splices = this.splices.sort((a, b) => a.start - b.start || a.end - b.end);
    let code = '', at = from;
    for (const { start, end, text } of splices) {
      if (start < at) fail();
      code += this.source.slice(at, start) + text;
      at = end;
    }
    return code + this.source.slice(at, to);
  }

  /** Compare an edited node with its original. `parent` is the original parent. */
  diff(node: any, old: any, parent: any): void {
    if (node.type !== old.type) fail();
    if (old.type === 'JSXElement' && !old.closingElement && node.closingElement) {
      // `<div />` that gets children.
      this.diff(node.openingElement, old.openingElement, old);
      this.splice(old.end, old.end, this.printChildren(node.children, this.indentAt(old.start)) + this.print(node.closingElement, old));
      return;
    }
    if (old.type === 'ObjectProperty' && old.shorthand && !node.shorthand) {
      const { start, end } = old;
      this.splice(start, end, `${this.print(node.key, node)}: ${this.text(old.value)}`);
      return;
    }
    for (const key of new Set([...Object.keys(node), ...Object.keys(old)])) {
      if (SKIPPED.has(key) || key.startsWith('_')) continue;
      const next = node[key], prev = old[key];
      if (next === prev) continue;
      if (Array.isArray(next) && Array.isArray(prev)) this.diffList(old, key, next, prev);
      else if (isNode(next) && isNode(prev)) {
        if (originalOf(next) === prev) this.diff(next, prev, old);
        else this.splice(prev.start, prev.end, this.print(next, old, prev));
      } else if (isNode(next) && prev == null && old.type === 'JSXAttribute' && key === 'value') {
        // A boolean shorthand attribute that gained a value.
        this.splice(old.name.end, old.name.end, '=' + this.print(next, old));
      } else if (next == null && isNode(prev) && old.type === 'JSXAttribute' && key === 'value') {
        // A valued attribute switched to a boolean shorthand attribute.
        this.splice(old.name.end, prev.end, '');
      } else if (old.type === 'JSXOpeningElement' && key === 'selfClosing' && !next) {
        let slash = old.end - 1;
        while (this.source[slash] !== '/' || this.comments.some(comment => comment.start! <= slash && slash < comment.end!)) slash--;
        this.splice(this.gapBefore(slash), slash + 1 + /^\s*/.exec(this.source.slice(slash + 1))![0].length, '');
      } else if (old.type === 'JSXIdentifier' && key === 'name' && typeof next === 'string') {
        const { start, end } = old;
        this.splice(start, end, next);
      } else if (old.type === 'StringLiteral' && key === 'value' && typeof next === 'string') {
        const { start, end } = old;
        this.splice(start, end, quoteString(next, this.source[start], parent?.type === 'JSXAttribute'));
      } else if (old.type === 'JSXText' && key === 'value' && typeof next === 'string') {
        const { start, end } = old;
        this.splice(start, end, this.remap(old, prev, next, JSX_CHARS));
      } else if (old.type === 'TemplateElement' && key === 'value') {
        if (next?.raw === prev?.raw && next?.cooked === prev?.cooked) continue;
        const { start, end } = old;
        this.splice(start, end, this.remap(old, prev.raw, next.raw, TEMPLATE_CHARS));
      } else if (!sameValue(next, prev)) fail();
    }
  }

  /** Align a list by original identity. Only the list edits Glide makes are supported. */
  private diffList(old: any, key: string, next: any[], prev: any[]): void {
    if (next.some(item => item === null) || prev.some(item => item === null)) {
      if (next.length !== prev.length || next.some((item, index) => (item === null) !== (prev[index] === null))) fail();
    }
    const origins = next.map(item => item ? prev.indexOf(originalOf(item)) : -1);
    const kept = origins.filter(index => index >= 0);
    const list = `${old.type}.${key}`, children = list === 'JSXElement.children' || list === 'JSXFragment.children';
    if (kept.some((index, i) => i > 0 && index <= kept[i - 1])) return children ? this.replaceChildren(old, next) : fail();
    const mark = this.splices.length;
    next.forEach((item, index) => { if (origins[index] >= 0) this.diff(item, prev[origins[index]], old); });
    const removed = prev.flatMap((item, index) => item && !kept.includes(index) ? [index] : []);
    const added = next.flatMap((item, index) => item && origins[index] < 0 ? [index] : []);
    if (!removed.length && !added.length) return;
    if (prev.includes(null)) fail();

    if (list === 'JSXOpeningElement.attributes'
      && (!added.length || added.every((index, i) => index === kept.length + i))) {
      if (removed.length) this.removeAttributes(prev, removed);
      if (added.length) this.insertAttributes(old, kept.length ? prev : [], added.map(index => next[index]));
    } else if (COMMA_LISTS.has(list) && !removed.length && added.every((index, i) => index === i)) {
      this.insertItems(old, prev, added.map(index => next[index]), 'start');
    } else if (COMMA_LISTS.has(list) && (!added.length || added[0] === kept.length)) {
      const items = added.map(index => next[index]), last = prev.length - 1, replaced = items.length > 0 && removed.includes(last);
      if (replaced) this.replaceItem(old, prev[last], items);
      else if (items.length) this.insertItems(old, prev, items, 'end');
      this.removeItems(old, prev, replaced ? removed.slice(0, -1) : removed);
    } else if (children && removed.length === 1
      && t.isJSXText(prev[removed[0]]) && added.every((index, i) => index === added[0] + i)
      && origins.slice(0, added[0]).every(index => index < removed[0])
      && origins.slice(added[added.length - 1] + 1).every(index => index > removed[0])) {
      // A text child replaced by text and string expressions, as text edits with markup do.
      const text = prev[removed[0]], { start, end } = text;
      const printed = added.map(index => this.print(next[index], old)).join('');
      this.splice(start, end, this.remap(text, text.value, printed, JSX_CHARS));
    } else if (children && !added.length && removed.length >= 1) {
      this.removeChildren(prev, removed);
    } else if (children
      && added.length >= 1
      && added.every((index, i) => index === added[0] + i)
      && removed.every((index, i) => index === removed[0] + i)
      && (removed.length === 0 || (
        origins.slice(0, added[0]).every(index => index >= 0 && index < removed[0])
        && origins.slice(added[added.length - 1] + 1).every(index => index > removed[removed.length - 1])
      ))) {
      this.spliceChildren(old, next, prev, origins, removed, added);
    } else if (children) {
      this.splices.length = mark;
      this.replaceChildren(old, next);
    } else if (list === 'Program.body' && !removed.length && added.length === 1) {
      const printed = this.print(next[added[0]], old, undefined, '');
      if (added[0] < prev.length) {
        const lineStart = this.source.lastIndexOf('\n', prev[added[0]].start - 1) + 1;
        this.splice(lineStart, lineStart, printed + this.eol + this.eol);
      } else {
        const prefix = this.source && !this.source.endsWith('\n') ? this.eol + this.eol : this.eol;
        this.splice(this.source.length, this.source.length, prefix + printed + this.eol);
      }
    } else fail();
  }

  /** Write all children again, for changes such as a new order. Those that stay keep their own source. */
  private replaceChildren(old: any, children: any[]): void {
    const { end } = old.openingElement ?? old.openingFragment, { start } = old.closingElement ?? old.closingFragment;
    let indent = this.indentAt(end);
    this.splice(end, start, children.map((child, index) => {
      let text = this.print(child, old, undefined, indent);
      if (!t.isJSXText(child)) return text;
      // The line break before the closing tag has one level less than the children, and now a child follows it.
      if (originalOf(child) === old.children.at(-1) && index < children.length - 1 && /[\r\n][ \t]*$/.test(text)) text += this.unit;
      indent = /[\r\n]([ \t]*)$/.exec(text)?.[1] ?? indent;
      return this.breaks(text);
    }).join(''));
  }

  /** The source of a text whose value goes from `before` to `after`. What did not change stays as written, such as `&nbsp;`. */
  private remap(node: any, before: string, after: string, chars: RegExp): string {
    const raw = this.text(node).match(chars) ?? [];
    if (raw.length !== before.length) return this.breaks(after);
    let prefix = 0, suffix = 0;
    while (prefix < before.length && prefix < after.length && before[prefix] === after[prefix]) prefix++;
    while (suffix < before.length - prefix && suffix < after.length - prefix
      && before[before.length - 1 - suffix] === after[after.length - 1 - suffix]) suffix++;
    return raw.slice(0, prefix).join('') + this.breaks(after.slice(prefix, after.length - suffix))
      + raw.slice(before.length - suffix).join('');
  }

  private removeAttributes(prev: any[], removed: number[]): void {
    for (const index of removed) {
      const { start, end } = prev[index];
      this.splice(this.gapBefore(start), end, '');
    }
  }

  private removeChildren(prev: any[], removed: number[]): void {
    for (const index of removed) {
      const { start, end } = prev[index];
      const lineStart = this.source.lastIndexOf('\n', start - 1) + 1;
      const before = this.source.slice(lineStart, start);
      const afterMatch = /^[ \t]*(\r?\n)/.exec(this.source.slice(end));
      const standalone = !removed.includes(index - 1) && !removed.includes(index + 1)
        && /^[ \t]*$/.test(before) && !!afterMatch
        && !this.splices.some(s => s.end > lineStart && s.start < end + afterMatch[0].length);
      if (standalone && afterMatch) {
        this.splice(lineStart, end + afterMatch[0].length, '');
      } else {
        this.splice(start, end, '');
      }
    }
  }

  private spliceChildren(old: any, next: any[], prev: any[], origins: number[], removed: number[], added: number[]): void {
    const [spliceStart, spliceEnd]: [number, number] = (() => {
      if (removed.length > 0) {
        return [prev[removed[0]].start, prev[removed[removed.length - 1]].end];
      }
      const a0 = added[0], a1 = added[added.length - 1];
      if (a0 > 0) {
        const at = prev[origins[a0 - 1]].end;
        return [at, at];
      }
      if (a1 + 1 < next.length) {
        const at = prev[origins[a1 + 1]].start;
        return [at, at];
      }
      if (old.type === 'JSXElement' && old.closingElement) {
        const at = old.openingElement.end;
        return [at, at];
      }
      return fail();
    })();
    let indent = this.indentAt(spliceStart);
    const printed = added.map(index => {
      const item = next[index];
      if (!t.isJSXText(item)) return this.print(item, old, undefined, indent);
      const text = item.value.replace(/\r?\n/g, this.eol), nl = text.lastIndexOf('\n');
      if (nl >= 0) indent = /^[ \t]*/.exec(text.slice(nl + 1))![0];
      return text;
    }).join('');
    this.splice(spliceStart, spliceEnd, printed);
  }

  private insertAttributes(opening: any, prev: any[], items: any[]): void {
    const texts = items.map(item => this.print(item, opening));
    if (prev.length) {
      const last = prev[prev.length - 1];
      const gap = spaceBefore(this.source, last.start) || ' ';
      this.splice(last.end, last.end, texts.map(text => gap + text).join(''));
    } else {
      const anchor = (opening.typeArguments ?? opening.typeParameters ?? opening.name).end;
      this.splice(anchor, anchor, texts.map(text => ' ' + text).join(''));
    }
  }

  private removeItems(container: any, prev: any[], removed: number[]): void {
    /** Whether only commas are between the items from `from` to `to`. */
    const clean = (from: number, to: number) => prev.slice(from, to).every((item, i) => /^\s*,\s*$/.test(this.source.slice(item.end, prev[from + i + 1].start)));
    for (let first = 0; first < removed.length;) {
      let last = first;
      while (removed[last + 1] === removed[last] + 1) last++;
      const i = removed[first], j = removed[last], next = prev[j + 1];
      if (next && clean(i, j + 1)) this.splice(prev[i].start, next.start, '');
      else if (!next && i > 0 && clean(i - 1, j)) this.splice(prev[i - 1].end, prev[j].end, '');
      else for (let index = i; index <= j; index++) this.removeItem(prev[index], prev[index + 1]?.start ?? container.end);
      first = last + 1;
    }
  }

  /** Take out one item and its comma, which is before `until`. The comments around it stay. */
  private removeItem({ start, end }: any, until: number): void {
    const after = this.source.slice(end, until), [space, comma] = /^[ \t]*(,?)[ \t]*/.exec(after)!;
    const line = /(?:^|\n)([ \t]*)$/.exec(this.source.slice(0, start)), lineEnd = /^\r?\n/.exec(after.slice(space.length));
    if (line && lineEnd) this.splice(start - line[1].length, end + space.length + lineEnd[0].length, '');
    else this.splice(start, end + space.length, '');
    const later = after.replace(/\/\*[^]*?\*\/|\/\/.*/g, comment => ' '.repeat(comment.length)).indexOf(',');
    if (!comma && later >= 0) this.splice(end + later, end + later + 1, '');
  }

  /** Other items in the place of one. */
  private replaceItem(container: any, { start, end }: any, items: any[]): void {
    const gap = spaceBefore(this.source, start);
    this.splice(start, end, items.map(item => this.print(item, container)).join(',' + (gap.includes('\n') ? gap : ' ')));
  }

  private insertItems(container: any, prev: any[], items: any[], at: 'start' | 'end'): void {
    const texts = items.map(item => this.print(item, container));
    const comment = container.innerComments?.at(-1);
    if (!prev.length && comment) {
      const gap = spaceBefore(this.source, comment.start);
      let separator = ' ';
      if (gap.includes('\n')) separator = gap;
      else if (comment.type === 'CommentLine') separator = this.eol + this.indentAt(comment.start) + this.unit;
      this.splice(comment.end, comment.end, separator + texts.join(',' + separator));
    } else if (!prev.length) {
      const { start, end } = container;
      const [opener, closer] = BRACKETS[container.type] ?? ['(', ')'];
      const match = new RegExp(`\\${opener}\\s*\\${closer}$`).exec(this.source.slice(start, end)) ?? fail();
      const inner = container.type === 'ObjectExpression' ? ` ${texts.join(', ')} ` : texts.join(', ');
      this.splice(start + match.index + 1, end - 1, inner);
    } else if (at === 'start') {
      const first = prev[0];
      const gap = spaceBefore(this.source, first.start);
      const separator = gap.includes('\n') ? gap : ' ';
      this.splice(first.start, first.start, texts.map(text => text + ',' + separator).join(''));
    } else {
      const last = prev[prev.length - 1];
      const gap = spaceBefore(this.source, last.start);
      const separator = gap.includes('\n') ? gap : ' ';
      const comma = /^\s*,/.exec(this.source.slice(last.end));
      if (comma) this.splice(last.end + comma[0].length, last.end + comma[0].length, texts.map(text => separator + text + ',').join(''));
      else this.splice(last.end, last.end, texts.map(text => ',' + separator + text).join(''));
    }
  }

  /** The source of a node that was there before, with the changes inside it, at the indentation of its new place. */
  private moved(node: any, indent?: string): string {
    const old: any = originalOf(node), outer = this.splices;
    this.splices = [];
    this.diff(node, old, null);
    const text = this.apply(old.start, old.end);
    // A closing tag at the start of its line has the element's indentation, also when the element starts after another one.
    const lastLine = this.source.slice(this.source.lastIndexOf('\n', old.end - 1) + 1, old.end);
    const from = /^[ \t]*(?=<\/|\/?>)/.exec(lastLine)?.[0] ?? this.indentAt(old.start);
    this.splices = outer;
    if (indent === undefined || indent === from || hasUnsafeMultilineLiteral(node)) return text;
    return text.split('\n').map((line, i) => i && line.trim() && line.startsWith(from) ? indent + line.slice(from.length) : line).join('\n');
  }

  /** Where the white space before `at` starts, or `at` itself when a comment before it needs the line break. */
  private gapBefore(at: number): number {
    const start = at - spaceBefore(this.source, at).length;
    return this.comments.some(comment => comment.type === 'CommentLine' && comment.end === start) ? at : start;
  }

  /** A comment in new code. As a block, it fits on any line. */
  private comment({ type, value }: any): string {
    if (value.includes('*/')) fail();
    return this.breaks(`/*${value}${type === 'CommentLine' ? ' ' : ''}*/`);
  }

  /** All comments of these nodes, for the end of a new tag. */
  private commentsOf(...nodes: any[]): string {
    return nodes.flatMap(node => t.COMMENT_KEYS.flatMap(key => node[key] ?? [])).map(comment => ' ' + this.comment(comment)).join('');
  }

  /**
   * New nodes that follow each other, with the comments around them. Babel gives a comment between two nodes to one
   * or both of them, so each is written once: with the node whose line it ends, else with the next one.
   */
  private list(nodes: any[], parent: any, indent?: string): string[] {
    const around = (node: any, key: 'leadingComments' | 'trailingComments'): any[] => (node && !originalOf(node) && node[key]) || [];
    const endsLine = (comment: any, node: any) => comment.type === 'CommentLine' && comment.loc?.start.line === node?.loc?.end.line;
    const text = (comment: any) => this.comment(comment);
    return nodes.map((node, index) => {
      const next = around(nodes[index + 1], 'leadingComments');
      const before = around(node, 'leadingComments').filter(comment => !endsLine(comment, nodes[index - 1]));
      const after = [...next.filter(comment => endsLine(comment, node)), ...around(node, 'trailingComments').filter(comment => !next.includes(comment))];
      return [...before.map(text), this.print(node, parent, undefined, indent), ...after.map(text)].join(' ');
    });
  }

  /**
   * Source for a node. `parent` is the node it goes into; `replaced` is the node it takes the place of, whose
   * quotes it keeps. With `indent`, the indentation of its line, an element is laid out over several lines when it
   * is long. Without, it goes into an existing tag and stays on one line.
   */
  private print(node: any, parent: any, replaced?: any, indent?: string): string {
    if (originalOf(node)) return this.moved(node, indent);
    const inner = indent === undefined ? undefined : indent + this.unit;
    switch (node.type) {
      case 'StringLiteral': {
        const inJSX = t.isJSXAttribute(parent), written = inJSX && asWritten(node);
        if (written) return written;
        if (t.isStringLiteral(replaced)) return quoteString(node.value, this.source[replaced.start!], inJSX);
        const counts = inJSX ? this.quotes.jsx : this.quotes.js;
        return quoteString(node.value, indent === undefined && counts["'"] > counts['"'] ? "'" : '"', inJSX);
      }
      case 'JSXText': return asWritten(node) ?? node.value;
      case 'JSXAttribute': return [node.name, node.value].flatMap(part => part ? this.list([part], node, indent) : []).join('=');
      case 'JSXExpressionContainer': return `{${this.list([node.expression], node, indent)}}`;
      case 'LogicalExpression':
        // A detached object: `false && <div />`.
        if (!t.isBooleanLiteral(node.left)) break;
        return `${this.list([node.left], node)} ${node.operator} ${this.list([node.right], node, indent)}`;
      case 'ObjectExpression': {
        if (!node.properties.length) break;
        const items = this.list(node.properties, node, inner);
        return inner === undefined ? `{ ${items.join(', ')} }`
          : `{${this.eol}${items.map((item: string) => inner + item).join(',' + this.eol)}${this.eol}${indent}}`;
      }
      case 'ObjectProperty':
        if (node.computed || node.shorthand) break;
        return `${this.list([node.key], node)}: ${this.list([node.value], node, indent)}`;
      case 'JSXFragment':
        return `<${this.commentsOf(node.openingFragment)}>${this.printChildren(node.children, indent ?? '')}</${this.commentsOf(node.closingFragment)}>`;
      case 'JSXElement': {
        const { name, attributes, selfClosing, typeArguments, typeParameters } = node.openingElement, types = typeArguments ?? typeParameters;
        const items = this.list([name, ...(types ? [types] : []), ...attributes], node, inner ?? this.unit);
        const tag = items.splice(0, types ? 2 : 1).join('');
        const broken = items.some((item: string) => item.includes('\n')) || items.join(' ').length >= LINE_WIDTH;
        const opening = open(tag) + items.map((item: string) => (broken ? this.eol + (inner ?? this.unit) : ' ') + item).join('') + this.commentsOf(node.openingElement);
        if (selfClosing) return `${opening} />`;
        const { closingElement } = node;
        return `${opening}>${this.printChildren(node.children, indent ?? '')}</${this.print(closingElement.name, node)}${this.commentsOf(closingElement.name, closingElement)}>`;
      }
      case 'TSTypeParameterInstantiation': return `${open(this.list(node.params, node).join(', '))}>`;
      case 'FunctionDeclaration': {
        // An extracted component: its body is the one `return`.
        const [statement] = node.body.body;
        if (node.params.length || node.body.body.length !== 1 || !t.isReturnStatement(statement) || !statement.argument) break;
        const value = this.print(statement.argument, statement, undefined, this.unit + this.unit);
        const result = value.includes('\n') ? `(${this.eol}${this.unit}${this.unit}${value}${this.eol}${this.unit})` : value;
        return `function ${node.id.name}() {${this.eol}${this.unit}return ${result};${this.eol}}`;
      }
    }
    // The comments around the node are not part of it.
    return this.breaks(generate({ ...node, leadingComments: null, trailingComments: null }, { jsescOption: { minimal: true } }).code);
  }

  /** Children of a new element whose line is indented by `indent`. Line breaks in their text get the indentation of their new place. */
  private printChildren(children: any[], indent: string): string {
    return children.map((child, index) => {
      const inner = indent + this.unit;
      if (!t.isJSXText(child)) return this.print(child, null, undefined, inner);
      const lines = (originalOf(child) ? this.text(originalOf(child)) : this.print(child, null)).split(/\r\n|\r|\n/);
      return lines.map((line, i) => {
        if (i === 0) return line;
        if (line.trim()) return inner + line.trimStart();
        if (i < lines.length - 1) return '';
        return index === children.length - 1 ? indent : inner;
      }).join(this.eol);
    }).join('');
  }
}

/** The text or string of pasted or copied markup as it was written, unless an edit changed it. */
const asWritten = (node: any): string | undefined => node.extra?.rawValue === node.value ? node.extra?.raw : undefined;

/** A string literal in the given quotes. JSX attribute strings have no escapes. */
function quoteString(value: string, quote: string, inJSX: boolean): string {
  if (inJSX) {
    if (!value.includes(quote)) return quote + value + quote;
    const other = quote === '"' ? "'" : '"';
    return value.includes(other) ? fail() : other + value + other;
  }
  const escapes: Record<string, string> = { '\\': '\\\\', '\n': '\\n', '\r': '\\r', '\u2028': '\\u2028', '\u2029': '\\u2029', [quote]: '\\' + quote };
  return quote + value.replace(/[\\\n\r\u2028\u2029'"]/g, char => escapes[char] ?? char) + quote;
}

/** One character of a text's value, as the source has it. Babel reads CRLF as one line break, and an entity in JSX text as its character. */
const TEMPLATE_CHARS = /\r\n|[^]/g;
const JSX_CHARS = /\r\n|&#?\w+;|[^]/g;

function sameValue(a: any, b: any): boolean {
  if (a === b) return true;
  if (!a || !b || typeof a !== 'object' || typeof b !== 'object' || Array.isArray(a) !== Array.isArray(b)) return false;
  const keys = new Set([...Object.keys(a), ...Object.keys(b)]);
  return [...keys].every(key => sameValue(a[key], b[key]));
}

/** JSX text as React gets it: each line trimmed where it meets a line break, blank lines dropped, the rest joined by spaces. */
const jsxText = (text: unknown) => typeof text !== 'string' ? text : text.split(/\r\n|\r|\n/)
  .map((line, index, all) => {
    const start = index > 0 ? line.replace(/^[ \t]+/, '') : line;
    return index < all.length - 1 ? start.replace(/[ \t]+$/, '') : start;
  })
  .filter(Boolean).join(' ');

/** Texts left side by side, as removing the element between them leaves them, parse back as one. */
function joinTexts(list: any[]): any[] {
  return list.reduce((out: any[], item) => {
    const last = out[out.length - 1];
    if (item?.type === 'JSXText' && last?.type === 'JSXText') out[out.length - 1] = { ...last, value: last.value + item.value };
    else out.push(item);
    return out;
  }, []);
}

/** Whether two trees hold the same code, ignoring locations, comments and raw text. */
function sameTree(a: any, b: any): boolean {
  if (a === b) return true;
  if (Array.isArray(a) || Array.isArray(b)) {
    if (!Array.isArray(a) || !Array.isArray(b)) return false;
    [a, b] = [joinTexts(a), joinTexts(b)];
    return a.length === b.length && a.every((item: any, index: number) => sameTree(item, b[index]));
  }
  if (!isNode(a) || !isNode(b)) return (a ?? null) === (b ?? null);
  if (a.type !== b.type) return false;
  const fields = t.NODE_FIELDS[a.type];
  if (!fields) return false;
  return Object.entries(fields).every(([key, field]: [string, any]) => {
    // The opening element holds whether a JSX element closes itself.
    if (key === 'comments' || key === 'tokens' || (a.type === 'JSXElement' && key === 'selfClosing')) return true;
    const x = a[key] ?? field.default ?? null, y = b[key] ?? field.default ?? null;
    if (a.type === 'JSXText' && key === 'value') return jsxText(x) === jsxText(y);
    if (a.type === 'TemplateElement' && key === 'value') return sameValue(x, y);
    return sameTree(x, y);
  });
}
