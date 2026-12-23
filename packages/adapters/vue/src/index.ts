import { escapeTemplateClass, formattingWhitespace, loadVueCompilerSfc, mergeInlineStyle } from '@srivarsank/core';

const VOID = new Set(['area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input', 'link', 'meta', 'param', 'source', 'track', 'wbr']);

interface VueLoc {
  start: { line: number; column: number; offset: number };
  end: { line: number; column: number; offset: number };
  source: string;
}

interface VuePropNode {
  type: number;
  name: string;
  arg?: { isStatic?: boolean; content?: string };
  value?: { content: string };
  loc: VueLoc;
}

interface VueChildNode {
  type: number;
  content?: string;
  tag?: string;
  tagType?: number;
  isSelfClosing?: boolean;
  props?: VuePropNode[];
  children?: VueChildNode[];
  loc: VueLoc;
}

interface VueElementNode extends VueChildNode {
  type: 1;
  tag: string;
  tagType: number;
  props: VuePropNode[];
  children: VueChildNode[];
}

function matchClosingTag(source: string, tag: string): RegExpExecArray | null {
  const escaped = tag.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp(`</(${escaped})(\\s*)>$`, 'i').exec(source);
}

function parseVue(code: string, resolveFrom?: string) {
  return loadVueCompilerSfc({ resolveFrom }).parse(code);
}

// compiler-sfc 3.5 template AST locations refer to the complete authored SFC.
function target(code: string, id: string, resolveFrom?: string): VueElementNode | null {
  const parsed = parseVue(code, resolveFrom);
  if (parsed.errors.length || !parsed.descriptor.template?.ast) throw new Error('UNSUPPORTED_OPERATION: A valid HTML Vue template is required.');
  if (parsed.descriptor.template.lang && parsed.descriptor.template.lang !== 'html') throw new Error('UNSUPPORTED_OPERATION: Template preprocessors are not supported.');
  const coordinates = id.match(/^.*?:(\d+):(\d+)(?::[a-fA-F0-9]+)?$/);
  const matches: VueElementNode[] = [];
  function walk(node: VueChildNode) {
    if (node.type === 1) {
      const el = node as VueElementNode;
      const stamped = el.props.some(p => p.type === 6 && p.name === 'data-gl-source' && p.value?.content === id);
      const located = coordinates && el.loc.start.line === Number(coordinates[1]) && el.loc.start.column === Number(coordinates[2]);
      if (stamped || located) matches.push(el);
    }
    for (const child of node.children || []) walk(child);
  }
  walk(parsed.descriptor.template.ast as unknown as VueChildNode);
  if (matches.length > 1) throw new Error('INVALID_TARGET: Select exactly one authored Vue template node.');
  if (matches.length === 0) return null;
  return matches[0];
}
function escape(value: string) {
  return value.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/{/g, '&#123;').replace(/}/g, '&#125;');
}
function replace(code: string, start: number, end: number, text: string, resolveFrom?: string) {
  const result = code.slice(0, start) + text + code.slice(end);
  if (parseVue(result, resolveFrom).errors.length) throw new Error('INVALID_OUTPUT: The edit produced an invalid SFC.');
  return result;
}
/** The static attribute `name`, or null; throws when a binding may set it or it is duplicated. */
function staticAttribute(node: VueElementNode, name: string): VuePropNode | null {
  if (node.props.some(p => p.type === 7 && p.name === 'bind'
    && (!p.arg || !p.arg.isStatic || p.arg.content?.toLowerCase() === name.toLowerCase()))) throw new Error('UNSUPPORTED_OPERATION: Preserve the dynamic Vue binding in source.');
  // HTML attribute names ignore case, and the parser keeps them as written.
  const attrs = node.props.filter(p => p.type === 6 && p.name.toLowerCase() === name.toLowerCase());
  if (attrs.length > 1) throw new Error('UNSUPPORTED_OPERATION: Duplicate attributes are ambiguous.');
  return attrs[0] ?? null;
}
function attribute(code: string, id: string, name: string, value: string | true | null | Record<string, string>, resolveFrom?: string) {
  const node = target(code, id, resolveFrom);
  if (node === null) throw new Error('NODE_NOT_FOUND: No template element exists here.');
  const attr = staticAttribute(node, name);
  if (value === null) {
    if (!attr) return code;
    let start = attr.loc.start.offset;
    while (start > 0 && /\s/.test(code[start - 1])) start--;
    const end = attr.loc.end.offset;
    const sep = start < attr.loc.start.offset && code[end] && !/[\s/>]/.test(code[end]) ? ' ' : '';
    return replace(code, start, end, sep, resolveFrom);
  }
  const esc = name.toLowerCase() === 'class' ? (v: string) => escapeTemplateClass(v) : escape;
  const text = value === true ? name : `${name}="${esc(typeof value === 'string' ? value : mergeInlineStyle(attr?.value?.content || '', value))}"`;
  if (attr) return replace(code, attr.loc.start.offset, attr.loc.end.offset, text, resolveFrom);
  const offset = node.props.length ? node.props[node.props.length - 1].loc.end.offset : node.loc.start.offset + node.tag.length + 1;
  return replace(code, offset, offset, ` ${text}`, resolveFrom);
}
/** A static attribute's value (true when it has none) or null when it is absent; throws when it is bound. */
export function readVueAttribute(code: string, id: string, name: string, resolveFrom?: string): string | true | null {
  const node = target(code, id, resolveFrom);
  if (node === null) throw new Error('NODE_NOT_FOUND: No template element exists here.');
  const attr = staticAttribute(node, name);
  return attr ? attr.value?.content ?? true : null;
}
/** Add, change (text, or true for a bare attribute) or remove (null) a static attribute on an HTML element. */
export function updateVueSFCAttribute(code: string, id: string, name: string, value: string | true | null, resolveFrom?: string): string {
  // tagType 0 is a plain element; components, slots and <template> decide what they render.
  const node = target(code, id, resolveFrom);
  if (node === null) throw new Error('NODE_NOT_FOUND: No template element exists here.');
  if (node.tagType !== 0) throw new Error('UNSUPPORTED_OPERATION: Components take props they declare; set this on an HTML element, or add the prop in source.');
  return attribute(code, id, name, value, resolveFrom);
}
function htmlElement(code: string, id: string, resolveFrom?: string): VueElementNode {
  const node = target(code, id, resolveFrom);
  if (node === null) throw new Error('NODE_NOT_FOUND: No template element exists here.');
  if (node.tagType !== 0) throw new Error('UNSUPPORTED_OPERATION: Only HTML elements can change their tag; a component decides what it renders.');
  return node;
}
/** The element at `id` with what a retag checks: its ancestors (nearest first), children and descendants. */
export function readVueTag(code: string, id: string, resolveFrom?: string) {
  const node = htmlElement(code, id, resolveFrom);
  const all: VueElementNode[] = [];
  const walk = (item: VueChildNode) => { if (item.type === 1) all.push(item as VueElementNode); for (const child of item.children || []) walk(child); };
  for (const child of (parseVue(code, resolveFrom).descriptor.template?.ast?.children || []) as unknown as VueChildNode[]) walk(child);
  const start = (item: VueElementNode) => item.loc.start.offset, end = (item: VueElementNode) => item.loc.end.offset;
  // A <template> wrapper (v-for, v-if, slots; tagType 3) renders only its children, so it is see-through here.
  const rendered = (item: VueElementNode) => item.tagType !== 3;
  const inside = all.filter(item => start(item) > start(node) && end(item) <= end(node) && rendered(item));
  const focusable = (item: VueElementNode) => item.props.some(p =>
    (p.type === 6 && p.name.toLowerCase() === 'tabindex')
    || (p.type === 7 && p.name === 'bind' && p.arg?.content?.toLowerCase() === 'tabindex'));
  const children = (item: VueElementNode): string[] => item.children.filter((child): child is VueElementNode => child.type === 1)
    .flatMap(child => rendered(child) ? [child.tag] : children(child));
  return { name: node.tag,
    ancestors: all.filter(item => start(item) < start(node) && end(item) >= end(node) && rendered(item)).reverse().map(item => item.tag),
    childTags: children(node),
    descendants: inside.map(item => ({ tag: item.tag, focusable: focusable(item) })) };
}
/** Rename the element at `id`, opening and closing tag together. */
export function renameVueTag(code: string, id: string, to: string, resolveFrom?: string): string {
  const node = htmlElement(code, id, resolveFrom);
  if (VOID.has(node.tag.toLowerCase())) throw new Error(`UNSUPPORTED_OPERATION: <${node.tag}> has no content to keep; replace it in source.`);
  const start = node.loc.start.offset, end = node.loc.end.offset;
  const closeMatch = node.isSelfClosing ? null : matchClosingTag(String(node.loc.source), String(node.tag));
  if (!node.isSelfClosing && !closeMatch) throw new Error(`UNSUPPORTED_OPERATION: <${node.tag}> has no closing tag Glide can find; change it in source.`);
  let next = code;
  if (closeMatch) {
    const closeStart = end - closeMatch[0].length;
    next = next.slice(0, closeStart + 2) + to + next.slice(closeStart + 2 + closeMatch[1].length);
  }
  return replace(code, 0, code.length, next.slice(0, start + 1) + to + next.slice(start + 1 + node.tag.length), resolveFrom);
}
export function updateVueSFCClass(code: string, id: string, classes: string, resolveFrom?: string): string { return attribute(code, id, 'class', classes, resolveFrom); }
export function updateVueSFCStyle(code: string, id: string, styles: Record<string, string>, resolveFrom?: string): string { return attribute(code, id, 'style', styles, resolveFrom); }
export function updateVueSFCText(code: string, id: string, text: string, resolveFrom?: string): string {
  const node = target(code, id, resolveFrom);
  if (node === null) throw new Error('NODE_NOT_FOUND: No template element exists here.');
  if (node.props.some(p => p.type === 7 && ['text', 'html', 'pre'].includes(p.name))) throw new Error('UNSUPPORTED_OPERATION: Text is controlled by a directive.');
  const literals = node.children.filter(child => child.type === 2 && child.content?.trim());
  if (literals.length !== 1) throw new Error('UNSUPPORTED_OPERATION: Select one literal text segment.');
  const child = literals[0], raw = child.loc.source;
  const index = node.children.indexOf(child);
  const [lead, trail] = formattingWhitespace(raw, { before: index > 0, after: index < node.children.length - 1 });
  return replace(code, child.loc.start.offset, child.loc.end.offset, lead + escape(text) + trail, resolveFrom);
}

/** The static class of the node at `id`, or null when no such node exists. */
export function readVueClass(code: string, id: string, resolveFrom?: string): string | null {
  const node = target(code, id, resolveFrom);
  if (node === null) return null;
  return staticAttribute(node, 'class')?.value?.content ?? '';
}

export interface VueSpan {
  line: number;
  column: number;
  start: number;
  end: number;
  innerEnd: number;
  container: boolean;
  /** Start offsets of the v-for and slot elements around this one, outermost first. */
  scopes: number[];
  /** True when this element has its own v-for or slot, so its children read names it binds. */
  binds: boolean;
}

const TEXT_ONLY = new Set(['textarea', 'title']);

/** Every template element as a source slice. A container can take a drawn child. */
export function listVueSpans(code: string, resolveFrom?: string): VueSpan[] {
  const parsed = parseVue(code, resolveFrom);
  if (parsed.errors.length) throw new Error('UNSUPPORTED_OPERATION: A valid HTML Vue template is required.');
  const ast = parsed.descriptor.template?.ast;
  if (!ast) return [];
  if (parsed.descriptor.template?.lang && parsed.descriptor.template.lang !== 'html') throw new Error('UNSUPPORTED_OPERATION: Template preprocessors are not supported.');
  const result: VueSpan[] = [];
  const walk = (node: VueChildNode, scopes: number[]) => {
    if (node.type === 1) {
      const el = node as VueElementNode;
      const start = el.loc.start.offset, end = el.loc.end.offset, tag = el.tag;
      const closeMatch = el.isSelfClosing ? null : matchClosingTag(el.loc.source, tag);
      const textOnly = TEXT_ONLY.has(tag.toLowerCase());
      const container = el.tagType === 0 && !el.isSelfClosing && !VOID.has(tag.toLowerCase()) && !textOnly && !!closeMatch;
      const binds = el.props.some(prop => prop.type === 7 && ['for', 'slot', 'slot-scope'].includes(prop.name));
      result.push({
        line: el.loc.start.line, column: el.loc.start.column, start, end, innerEnd: container && closeMatch ? end - closeMatch[0].length : end, container, scopes, binds,
      });
      for (const child of el.children) walk(child, binds ? [...scopes, start] : scopes);
      return;
    }
    for (const child of node.children || []) walk(child, scopes);
  };
  walk(ast as unknown as VueChildNode, []);
  return result;
}

/** Re-parse after a structural edit. A broken SFC is refused rather than written. */
export function acceptVue(code: string, resolveFrom?: string): void {
  const parsed = parseVue(code, resolveFrom);
  if (parsed.errors.length || !parsed.descriptor.template?.ast) throw new Error('INVALID_OUTPUT: The edit produced an invalid SFC.');
  if (parsed.descriptor.template.lang && parsed.descriptor.template.lang !== 'html') throw new Error('UNSUPPORTED_OPERATION: Template preprocessors are not supported.');
}

/** Every template element in document order, with the one-based position of its opening tag. */
export function listVueElements(code: string, resolveFrom?: string): { line: number; column: number }[] {
  const ast = parseVue(code, resolveFrom).descriptor.template?.ast;
  const result: { line: number; column: number }[] = [];
  const walk = (node: VueChildNode) => {
    if (node.type === 1) result.push({ line: node.loc.start.line, column: node.loc.start.column });
    for (const child of node.children || []) walk(child);
  };
  if (ast) walk(ast as unknown as VueChildNode);
  return result;
}
