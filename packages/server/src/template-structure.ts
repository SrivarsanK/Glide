/**
 * Insert, delete and move for Vue, Svelte, Astro and HTML.
 * The element is a source slice. A binding keeps its text. A move in or out of a loop or
 * slot is refused, because the destination does not bind the same names.
 */
import { updateClassString } from '@srivarsank/ast-writer';
import { camelToKebab, computeNodeHash, drawnShape, parseSourceRef, type DrawnShape, type TailwindTheme } from '@srivarsank/core';

export interface TemplateSpan {
  line: number;
  column: number;
  start: number;
  end: number;
  /** Offset of `<` in the closing tag. A last child is inserted on that line. */
  innerEnd: number;
  container: boolean;
  /** False when the element has no closing tag Glide can find. Void and self-closing stay true. */
  whole?: boolean;
  /** True when the tag sits inside `{...}` in an Astro template. */
  inExpression?: boolean;
  /** Start offsets of the loops, slots and snippets around this element, outermost first. */
  scopes?: number[];
  /** True when the element binds names for its children, such as its own v-for or slot. */
  binds?: boolean;
  /** False for nodes included for span/selection indexing (e.g. Svelte SlotElement) that stay read-only to batch edits. */
  editable?: boolean;
}

interface Change {
  type: string;
  elementType?: string;
  width?: number;
  height?: number;
  siblingId?: string;
  parentId?: string;
  position?: string;
  detached?: boolean;
  drawn?: boolean;
  authoringRepresentation?: string;
  axis?: string;
  x1?: number;
  y1?: number;
  x2?: number;
  y2?: number;
  sides?: number;
  inner?: number;
  anchors?: string;
}

function parentOf(spans: TemplateSpan[], child: TemplateSpan): TemplateSpan | undefined {
  return spans.filter(span => span !== child && span.start < child.start && span.end >= child.end)
    .sort((a, b) => b.start - a.start)[0];
}

function at(spans: TemplateSpan[], line: number, column: number): TemplateSpan | undefined {
  return spans.find(span => span.line === line && span.column === column);
}

function point(ref: unknown): { line: number; column: number; hash?: string } | null {
  if (typeof ref !== 'string' || !ref) return null;
  const parsed = parseSourceRef(ref, { allowHash: true, allowLocal: true, minCoord: 0 });
  if (!parsed) throw new Error('INVALID_TARGET: Select an authored source element. A canvas selector is not a source reference.');
  // A local reference counts its columns from 0.
  return { line: parsed.line, column: parsed.column + (parsed.local ? 1 : 0), ...(parsed.hash ? { hash: parsed.hash } : {}) };
}

function lineStart(code: string, offset: number): number {
  return code.lastIndexOf('\n', Math.max(0, offset - 1)) + 1;
}

function indentOf(code: string, offset: number): string {
  return /^\s*/.exec(code.slice(lineStart(code, offset)))?.[0] ?? '';
}

/** Put `markup` on its own line. A closing tag that shares a line is broken onto the next one. */
function place(code: string, offset: number, markup: string, indent: string): { code: string; at: number; length: number; markupAt: number } {
  const nl = code.includes('\r\n') ? '\r\n' : '\n';
  const line = lineStart(code, offset);
  const before = code.slice(line, offset);
  if (before.trim() === '') {
    const piece = indent + markup + nl;
    return { code: code.slice(0, line) + piece + code.slice(line), at: line, length: piece.length, markupAt: line + indent.length };
  }
  const lead = /^\s*/.exec(before)?.[0] ?? '';
  const piece = nl + indent + markup + nl + lead;
  return { code: code.slice(0, offset) + piece + code.slice(offset), at: offset, length: piece.length, markupAt: offset + nl.length + indent.length };
}

/** Drop an element. A line that holds only that element goes with it. */
function remove(code: string, span: TemplateSpan): { code: string; from: number; to: number } {
  let from = span.start, to = span.end;
  const start = lineStart(code, span.start);
  const trail = /^[ \t]*(\r?\n)?/.exec(code.slice(span.end));
  if (code.slice(start, span.start).trim() === '' && trail) {
    from = start;
    to = span.end + trail[0].length;
  }
  return { code: code.slice(0, from) + code.slice(to), from, to };
}

function htmlShapeAttrs(attrs: Record<string, string>): string {
  return Object.entries(attrs).map(([name, value]) => {
    const key = name === 'strokeWidth' ? 'stroke-width' : name;
    return ` ${key}="${String(value).replace(/"/g, '&quot;')}"`;
  }).join('');
}

function shapeMarkup(shape: DrawnShape, change: Change, theme: TailwindTheme): string {
  if (shape.tag === 'div') {
    const css = Object.entries(shape.styles).map(([key, value]) => `${camelToKebab(key)}: ${value}`).join('; ');
    return `<div style="${css.replace(/"/g, '&quot;')}"></div>`;
  }
  const tailwind = change.authoringRepresentation === 'tailwind' || (!change.authoringRepresentation && theme.version !== null);
  let attr = htmlShapeAttrs(shape.attrs ?? {});
  if (Object.keys(shape.styles).length) {
    if (tailwind) {
      let classes = '';
      for (const [property, value] of Object.entries(shape.styles)) classes = updateClassString(classes, property, value, undefined, undefined, theme);
      if (classes) attr += ` class="${classes.replace(/"/g, '&quot;')}"`;
    } else {
      const css = Object.entries(shape.styles).map(([key, value]) => `${camelToKebab(key)}: ${value}`).join('; ');
      attr += ` style="${css.replace(/"/g, '&quot;')}"`;
    }
  }
  const inner = (shape.children ?? []).map(child => `<${child.tag}${htmlShapeAttrs(child.attrs)} />`).join('');
  return `<svg${attr}>${inner}</svg>`;
}

function markupFor(change: Change, theme: TailwindTheme): string {
  if (change.detached) throw new Error('UNSUPPORTED_OPERATION: The pasteboard is for JSX files. Draw inside the page.');
  const shape = drawnShape(change);
  if (shape) return shapeMarkup(shape, change, theme);
  if (!['rectangle', 'ellipse', 'frame', 'text'].includes(change.elementType || '')) throw new Error('UNSUPPORTED_OPERATION: Unknown inserted element type.');
  for (const size of [change.width, change.height]) {
    if (size !== undefined && (typeof size !== 'number' || !Number.isFinite(size) || size <= 0 || size > 10000)) throw new Error('INVALID_OPERATION: Invalid inserted dimensions.');
  }
  const text = change.elementType === 'text';
  const styles: Record<string, string> = {
    width: `${Math.round(change.width || (text ? 120 : 100))}px`,
    height: `${Math.round(change.height || (text ? 32 : 100))}px`,
    ...(text ? { display: 'inline-block' } : change.elementType === 'frame' ? {} : { backgroundColor: '#38bdf8' }),
  };
  if (change.elementType === 'ellipse') styles.borderRadius = '50%';
  const flow: Record<string, string> = change.elementType === 'frame' ? { ...styles, display: 'flex', flexDirection: 'column', gap: '16px' }
    : text ? (change.width && change.drawn !== false ? { display: 'inline-block', width: styles.width } : {}) : styles;
  const tailwind = change.authoringRepresentation === 'tailwind' || (!change.authoringRepresentation && theme.version !== null);
  let attr = '';
  if (Object.keys(flow).length) {
    if (tailwind) {
      let classes = '';
      for (const [property, value] of Object.entries(flow)) classes = updateClassString(classes, property, value, undefined, undefined, theme);
      if (classes) attr = ` class="${classes.replace(/"/g, '&quot;')}"`;
    } else {
      const css = Object.entries(flow).map(([key, value]) => `${camelToKebab(key)}: ${value}`).join('; ');
      attr = ` style="${css.replace(/"/g, '&quot;')}"`;
    }
  }
  const tag = text ? 'span' : 'div';
  return `<${tag}${attr}>${text ? 'New text' : ''}</${tag}>`;
}

/** Indent of a child on its own line, or one step in from the parent when every child shares its line. */
function childIndent(code: string, parent: TemplateSpan, spans: TemplateSpan[], source?: TemplateSpan): string {
  const child = spans.find(span => span !== source && parentOf(spans, span) === parent && lineStart(code, span.start) !== lineStart(code, parent.start));
  return child ? indentOf(code, child.start) : indentOf(code, parent.start) + '  ';
}

/** Where a sibling insert or a move lands, and the indent the new line uses. */
function landing(code: string, spans: TemplateSpan[], parent: TemplateSpan, change: Change, source?: TemplateSpan): { at: number; indent: string; scopes: number[] } {
  const indent = childIndent(code, parent, spans, source);
  const siblingPoint = point(change.siblingId);
  if (!siblingPoint) return { at: parent.innerEnd, indent, scopes: [...(parent.scopes ?? []), ...(parent.binds ? [parent.start] : [])] };
  const sibling = at(spans, siblingPoint.line, siblingPoint.column);
  if (!sibling || sibling === source || parentOf(spans, sibling) !== parent) {
    throw new Error('INVALID_TARGET: The sibling must be a direct child of the destination.');
  }
  if (siblingPoint.hash && siblingPoint.hash !== 'nohash' && computeNodeHash(code.slice(sibling.start, sibling.end)) !== siblingPoint.hash) {
    throw new Error('STALE_NODE: The referenced node changed.');
  }
  if (change.position === 'after') {
    let end = sibling.end;
    if (code[end] === '\r') end++;
    if (code[end] === '\n') end++;
    return { at: end, indent, scopes: sibling.scopes ?? [] };
  }
  if (change.position !== undefined && change.position !== 'before') throw new Error('INVALID_OPERATION: Invalid sibling position.');
  return { at: sibling.start, indent, scopes: sibling.scopes ?? [] };
}

export interface StructureEdit {
  code: string;
  removedFrom: number;
  removedTo: number;
  insertedAt: number;
  insertedLength: number;
  /** The moved element's old start and end, and where its `<` lands in the new code. */
  moved: { start: number; end: number; at: number } | null;
}

/**
 * Apply one insert, delete, reorder or reparent. For an insert, `line`/`column` is the parent.
 * For a delete or a move, it is the element itself.
 */
function refuseExpression(span: TemplateSpan): void {
  if (span.inExpression) throw new Error('UNSUPPORTED_OPERATION: This element is inside an expression. Edit it in source.');
}

function refusePartial(span: TemplateSpan): void {
  if (span.whole === false) throw new Error('UNSUPPORTED_OPERATION: This element has no closing tag, so Glide cannot move or delete it. Close it in source.');
}

/**
 * A move keeps the loops and slots around the element. Leaving or entering one changes what its
 * expressions can read and how often it renders, so that is refused without parsing what it reads.
 * A sibling can sit in a block inside the parent, so the landing spot's scopes decide.
 */
function sameScope(own: number[] = [], around: number[]): boolean {
  return around.length === own.length && around.every((at, index) => at === own[index]);
}

export function applyTemplateStructure(code: string, spans: TemplateSpan[], line: number, column: number, change: Change, theme: TailwindTheme): StructureEdit {
  const target = at(spans, line, column);
  if (!target) throw new Error(`NODE_NOT_FOUND: No template element exists at ${line}:${column}.`);
  const none = { removedFrom: 0, removedTo: 0, moved: null };
  if (change.type === 'delete') {
    refuseExpression(target);
    refusePartial(target);
    const cut = remove(code, target);
    return { code: cut.code, removedFrom: cut.from, removedTo: cut.to, insertedAt: 0, insertedLength: 0, moved: null };
  }
  if (change.type === 'insert') {
    refuseExpression(target);
    if (!target.container) throw new Error('UNSUPPORTED_OPERATION: Draw inside an element that can hold children.');
    const where = landing(code, spans, target, change);
    const placed = place(code, where.at, markupFor(change, theme), where.indent);
    return { code: placed.code, ...none, insertedAt: placed.at, insertedLength: placed.length };
  }
  if (change.type === 'reorder' || change.type === 'reparent') {
    const parentPoint = point(change.parentId);
    const parent = parentPoint ? at(spans, parentPoint.line, parentPoint.column) : undefined;
    if (!parent) throw new Error('INVALID_TARGET: A destination parent is required.');
    if (parentPoint?.hash && parentPoint.hash !== 'nohash' && computeNodeHash(code.slice(parent.start, parent.end)) !== parentPoint.hash) {
      throw new Error('STALE_NODE: The referenced node changed.');
    }
    refuseExpression(target);
    refusePartial(target);
    refuseExpression(parent);
    if (!parent.container) throw new Error('UNSUPPORTED_OPERATION: Move into an element that can hold children.');
    if (parent.start >= target.start && parent.end <= target.end) throw new Error('INVALID_TARGET: An element cannot move into itself or its descendants.');
    const where = landing(code, spans, parent, change, target);
    if (!sameScope(target.scopes, where.scopes)) throw new Error('UNSUPPORTED_OPERATION: Moving this element in or out of a loop or slot changes what it can read. Edit it in source.');
    if (where.at > target.start && where.at < target.end) throw new Error('INVALID_TARGET: An element cannot move into itself or its descendants.');
    const markup = code.slice(target.start, target.end);
    const cut = remove(code, target);
    let atOffset = where.at;
    if (where.at >= cut.to) atOffset = where.at - (cut.to - cut.from);
    else if (where.at > cut.from) throw new Error('INVALID_TARGET: An element cannot move into itself or its descendants.');
    const placed = place(cut.code, atOffset, markup, where.indent);
    return {
      code: placed.code, removedFrom: cut.from, removedTo: cut.to, insertedAt: placed.at, insertedLength: placed.length,
      moved: { start: target.start, end: target.end, at: placed.markupAt },
    };
  }
  throw new Error(`UNSUPPORTED_OPERATION: Templates do not support "${change.type}" edits yet. Edit this in source.`);
}

function shifted(offset: number, edit: StructureEdit): number | null {
  if (offset >= edit.removedFrom && offset < edit.removedTo) return null;
  let next = offset >= edit.removedTo ? offset - (edit.removedTo - edit.removedFrom) : offset;
  if (edit.insertedLength && next >= edit.insertedAt) next += edit.insertedLength;
  return next;
}

/** Pair elements from before the splice with elements after it. A moved element, and everything inside it, keeps its identity. */
export function alignSpans(before: TemplateSpan[], after: TemplateSpan[], edit: StructureEdit): { removed: TemplateSpan[]; created: TemplateSpan[]; remaps: { old: TemplateSpan; next: TemplateSpan }[] } {
  const starts = new Map<number, TemplateSpan>();
  for (const span of before) {
    if (edit.moved && span.start >= edit.moved.start && span.start < edit.moved.end) {
      starts.set(edit.moved.at + (span.start - edit.moved.start), span);
      continue;
    }
    const next = shifted(span.start, edit);
    if (next !== null) starts.set(next, span);
  }
  const remaps: { old: TemplateSpan; next: TemplateSpan }[] = [];
  const created: TemplateSpan[] = [];
  for (const span of after) {
    const old = starts.get(span.start);
    if (old) remaps.push({ old, next: span });
    else created.push(span);
  }
  const removed = before.filter(span => !remaps.some(item => item.old === span));
  if (remaps.length + removed.length !== before.length) throw new Error('INVALID_OUTPUT: The template structure changed unexpectedly.');
  return { removed, created, remaps };
}
