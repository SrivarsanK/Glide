/**
 * Compiler-based Svelte template edits. Elements are found by the exact position
 * of their opening tag in the parsed template, never by a text search.
 */
import { escapeTemplateClass, formattingWhitespace, loadSvelteCompiler, mergeInlineStyle } from '@srivarsank/core';

const VOID = new Set(['area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input', 'link', 'meta', 'param', 'source', 'track', 'wbr']);

interface SvelteAttributePart {
  type: string;
  data?: string;
  start?: number;
  end?: number;
}

interface SvelteAttributeNode {
  type: string;
  name?: string;
  value?: boolean | SvelteAttributePart | SvelteAttributePart[];
  start: number;
  end: number;
}

interface SvelteTextNode {
  type: string;
  data: string;
  start: number;
  end: number;
}

interface SvelteElementNode {
  type: string;
  name: string;
  start: number;
  end: number;
  attributes?: SvelteAttributeNode[];
  fragment?: { nodes: Array<SvelteTextNode | SvelteAstNode> };
}

interface SvelteAstNode {
  type?: string;
  name?: string;
  start?: number;
  end?: number;
  attributes?: SvelteAttributeNode[];
  body?: SvelteAstNode;
  fallback?: SvelteAstNode;
  pending?: SvelteAstNode;
  then?: SvelteAstNode;
  catch?: SvelteAstNode;
  fragment?: { nodes: Array<SvelteTextNode | SvelteAstNode> };
  [key: string]: unknown;
}

interface SvelteRootAst {
  fragment: SvelteAstNode;
}

function matchClosingTag(source: string, tag: string): RegExpExecArray | null {
  const escaped = tag.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp(`</(${escaped})(\\s*)>$`, 'i').exec(source);
}

/** Blank non-CSS `<style lang="...">` bodies (preserving newlines and offsets) so Svelte's parser accepts preprocessed styles. */
function maskPreprocessedStyles(code: string): string {
  return code.replace(
    /(<style\b[^>]*\blang\s*=\s*(?:"(?!css")[^"]*"|'(?!css')[^']*'|(?!=css\b)[^\s>]+)[^>]*>)([\s\S]*?)(?=<\/style\s*>)/gi,
    (_m, open: string, body: string) => open + body.replace(/[^\n]/g, ' ')
  );
}

function isUnsupportedCompilerError(error: unknown): boolean {
  return error instanceof Error && error.message.startsWith('UNSUPPORTED_OPERATION:');
}

function parseSvelte(code: string, resolveFrom?: string): SvelteRootAst {
  const { parse } = loadSvelteCompiler({ resolveFrom });
  const run = (src: string): SvelteRootAst => {
    const ast = parse(src, { modern: true }) as unknown as SvelteRootAst;
    if (!ast || typeof ast !== 'object' || !ast.fragment) {
      throw new Error('UNSUPPORTED_OPERATION: Editing .svelte files requires Svelte 5. Upgrade to svelte@^5 or edit this file in source.');
    }
    return ast;
  };
  try {
    return run(code);
  } catch (err) {
    if (isUnsupportedCompilerError(err)) throw err;
    const masked = maskPreprocessedStyles(code);
    if (masked === code) throw err;
    return run(masked);
  }
}

function collectNodes(code: string, includeComponents: boolean, resolveFrom?: string): SvelteElementNode[] {
  let root: SvelteRootAst;
  try { root = parseSvelte(code, resolveFrom); }
  catch (err) {
    if (isUnsupportedCompilerError(err)) throw err;
    throw new Error('UNSUPPORTED_OPERATION: A valid Svelte component is required.');
  }
  const found: SvelteElementNode[] = [];
  const walk = (node: unknown) => {
    if (!node || typeof node !== 'object') return;
    if (Array.isArray(node)) { node.forEach(walk); return; }
    const ast = node as SvelteAstNode;
    if (ast.type === 'RegularElement' || (includeComponents && ast.type === 'Component')) {
      found.push(ast as unknown as SvelteElementNode);
    }
    for (const [key, child] of Object.entries(ast)) {
      // Attributes and expressions hold no template elements.
      if (!['attributes', 'expression', 'test', 'metadata'].includes(key)) walk(child);
    }
  };
  walk(root.fragment);
  return found.sort((a, b) => a.start - b.start);
}

function elements(code: string, resolveFrom?: string): SvelteElementNode[] {
  return collectNodes(code, false, resolveFrom);
}

function position(code: string, offset: number): { line: number; column: number } {
  const before = code.slice(0, offset);
  return { line: before.split('\n').length, column: offset - before.lastIndexOf('\n') };
}

function target(code: string, line: number, column: number, resolveFrom?: string): SvelteElementNode | null {
  return elements(code, resolveFrom).find(node => {
    const at = position(code, node.start);
    return at.line === line && at.column === column;
  }) ?? null;
}

function escape(value: string): string {
  return value.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/{/g, '&#123;').replace(/}/g, '&#125;');
}

function replace(code: string, start: number, end: number, text: string, resolveFrom?: string): string {
  const result = code.slice(0, start) + text + code.slice(end);
  try { parseSvelte(result, resolveFrom); }
  catch (err) {
    if (isUnsupportedCompilerError(err)) throw err;
    throw new Error('INVALID_OUTPUT: The edit produced an invalid Svelte component.');
  }
  return result;
}

/** The literal value of a static attribute; throws when the attribute is dynamic or ambiguous. */
function staticAttribute(node: SvelteElementNode, name: string): { attribute: SvelteAttributeNode; value: string } | null {
  const attrs = node.attributes ?? [];
  if (attrs.some(item => item.type === 'SpreadAttribute')) {
    throw new Error(`UNSUPPORTED_OPERATION: ${name} may come from a spread attribute.`);
  }
  const lower = name.toLowerCase();
  if (lower === 'style' && attrs.some(item => item.type === 'StyleDirective')) {
    throw new Error('UNSUPPORTED_OPERATION: Preserve the dynamic Svelte style directive in source.');
  }
  if (lower === 'class' && attrs.some(item => item.type === 'ClassDirective')) {
    throw new Error('UNSUPPORTED_OPERATION: Preserve the dynamic Svelte class directive in source.');
  }
  if (attrs.some(item => item.type === 'BindDirective' && item.name?.toLowerCase() === lower)) {
    throw new Error(`UNSUPPORTED_OPERATION: Preserve the dynamic Svelte bind:${name} directive in source.`);
  }
  // HTML attribute names ignore case, and the parser keeps them as written.
  const matches = attrs.filter(item => item.type === 'Attribute' && item.name?.toLowerCase() === lower);
  if (matches.length > 1) throw new Error('UNSUPPORTED_OPERATION: Duplicate attributes are ambiguous.');
  const attribute = matches[0];
  if (!attribute) return null;
  const parts: SvelteAttributePart[] = attribute.value === true || attribute.value === false || attribute.value === undefined
    ? []
    : Array.isArray(attribute.value) ? attribute.value : [attribute.value];
  if (parts.some(part => part.type !== 'Text')) {
    throw new Error(`UNSUPPORTED_OPERATION: Preserve the dynamic Svelte ${name} in source.`);
  }
  return { attribute, value: parts.map(part => part.data ?? '').join('') };
}

function setAttribute(code: string, line: number, column: number, name: string, next: (current: string) => string, resolveFrom?: string): string {
  const node = target(code, line, column, resolveFrom);
  if (!node) throw new Error(`NODE_NOT_FOUND: No template element exists at ${line}:${column}.`);
  const current = staticAttribute(node, name);
  const esc = name.toLowerCase() === 'class' ? (v: string) => escapeTemplateClass(v, true) : escape;
  const text = `${name}="${esc(next(current?.value ?? ''))}"`;
  if (current) return replace(code, current.attribute.start, current.attribute.end, text, resolveFrom);
  const offset = node.start + 1 + node.name.length;
  return replace(code, offset, offset, ' ' + text, resolveFrom);
}

/** The element at line:column with what a retag checks: its ancestors (nearest first), children and descendants. */
export function readSvelteTagAt(code: string, line: number, column: number, resolveFrom?: string) {
  const node = target(code, line, column, resolveFrom);
  if (!node) throw new Error(`NODE_NOT_FOUND: No template element exists at ${line}:${column}.`);
  const all = collectNodes(code, true, resolveFrom);
  const inside = all.filter(item => item.start > node.start && item.end <= node.end);
  return { name: node.name,
    ancestors: all.filter(item => item.start < node.start && item.end >= node.end).reverse().map(item => item.name),
    childTags: inside.filter(item => !inside.some(other => other.start < item.start && other.end >= item.end)).map(item => item.name),
    descendants: inside.map(item => ({ tag: item.name,
      focusable: (item.attributes || []).some(attribute => attribute.type === 'Attribute' && attribute.name?.toLowerCase() === 'tabindex') })) };
}

/** Rename the element at line:column, opening and closing tag together. */
export function renameSvelteTagAt(code: string, line: number, column: number, to: string, resolveFrom?: string): string {
  const node = target(code, line, column, resolveFrom);
  if (!node) throw new Error(`NODE_NOT_FOUND: No template element exists at ${line}:${column}.`);
  if (VOID.has(node.name.toLowerCase())) throw new Error(`UNSUPPORTED_OPERATION: <${node.name}> has no content to keep; replace it in source.`);
  const selfClosing = code.slice(node.end - 2, node.end) === '/>';
  const closeMatch = selfClosing ? null : matchClosingTag(code.slice(node.start, node.end), String(node.name));
  if (!selfClosing && !closeMatch) throw new Error(`UNSUPPORTED_OPERATION: <${node.name}> has no closing tag Glide can find; change it in source.`);
  let next = code;
  if (closeMatch) {
    const closeStart = node.end - closeMatch[0].length;
    next = next.slice(0, closeStart + 2) + to + next.slice(closeStart + 2 + closeMatch[1].length);
  }
  return replace(code, 0, code.length, next.slice(0, node.start + 1) + to + next.slice(node.start + 1 + node.name.length), resolveFrom);
}

/** A static attribute's value (true when it has none) or null when it is absent; throws when it is dynamic. */
export function readSvelteAttributeAt(code: string, line: number, column: number, name: string, resolveFrom?: string): string | true | null {
  const node = target(code, line, column, resolveFrom);
  if (!node) throw new Error(`NODE_NOT_FOUND: No template element exists at ${line}:${column}.`);
  const current = staticAttribute(node, name);
  return current ? (current.attribute.value === true ? true : current.value) : null;
}

/** Add, change (text, or true for a bare attribute) or remove (null) a static attribute. */
export function setSvelteAttributeAt(code: string, line: number, column: number, name: string, value: string | true | null, resolveFrom?: string): string {
  if (typeof value === 'string') return setAttribute(code, line, column, name, () => value, resolveFrom);
  const node = target(code, line, column, resolveFrom);
  if (!node) throw new Error(`NODE_NOT_FOUND: No template element exists at ${line}:${column}.`);
  const current = staticAttribute(node, name);
  if (value === true) {
    if (current) return replace(code, current.attribute.start, current.attribute.end, name, resolveFrom);
    const offset = node.start + 1 + node.name.length;
    return replace(code, offset, offset, ' ' + name, resolveFrom);
  }
  if (!current) return code;
  let start = current.attribute.start;
  while (start > 0 && /\s/.test(code[start - 1])) start--;
  const end = current.attribute.end;
  const sep = start < current.attribute.start && code[end] && !/[\s/>]/.test(code[end]) ? ' ' : '';
  return replace(code, start, end, sep, resolveFrom);
}

export interface SvelteSpan {
  line: number;
  column: number;
  start: number;
  end: number;
  innerEnd: number;
  container: boolean;
  /** Start offsets of the each, await, snippet and let: scopes around this element, outermost first. */
  scopes: number[];
  /** True when the element binds names for its children with a let: directive. */
  binds: boolean;
  /** False for non-RegularElement nodes included only for tree/span selection. */
  editable?: boolean;
}

const TEXT_ONLY = new Set(['textarea', 'title']);
/** Every element and component as a source slice. Only an HTML element with a closing tag can take a drawn child. */
export function listSvelteSpans(code: string, resolveFrom?: string): SvelteSpan[] {
  let root: SvelteRootAst;
  try { root = parseSvelte(code, resolveFrom); }
  catch (err) {
    if (isUnsupportedCompilerError(err)) throw err;
    throw new Error('UNSUPPORTED_OPERATION: A valid Svelte component is required.');
  }
  const result: SvelteSpan[] = [];
  const walk = (node: unknown, scopes: number[]) => {
    if (!node || typeof node !== 'object') return;
    if (Array.isArray(node)) { node.forEach(item => walk(item, scopes)); return; }
    const ast = node as SvelteAstNode;
    const nodeStart = typeof ast.start === 'number' ? ast.start : 0;
    if (ast.type === 'EachBlock') {
      walk(ast.body, [...scopes, nodeStart]);
      if (ast.fallback) walk(ast.fallback, scopes);
      return;
    }
    if (ast.type === 'AwaitBlock') {
      if (ast.pending) walk(ast.pending, scopes);
      if (ast.then) walk(ast.then, [...scopes, nodeStart]);
      // Negative, so the catch branch never shares an identity with the then branch or another block.
      if (ast.catch) walk(ast.catch, [...scopes, -1 - nodeStart]);
      return;
    }
    if (ast.type === 'SnippetBlock') {
      walk(ast.body, [...scopes, nodeStart]);
      return;
    }
    if (ast.type === 'RegularElement' || ast.type === 'Component' || ast.type === 'TitleElement' || ast.type === 'SlotElement') {
      const nodeEnd = typeof ast.end === 'number' ? ast.end : nodeStart;
      const at = position(code, nodeStart);
      const name = String(ast.name);
      const selfClosing = code.slice(nodeEnd - 2, nodeEnd) === '/>';
      const closeMatch = selfClosing ? null : matchClosingTag(code.slice(nodeStart, nodeEnd), name);
      const textOnly = TEXT_ONLY.has(name.toLowerCase());
      const container = ast.type === 'RegularElement' && !VOID.has(name.toLowerCase()) && !selfClosing && !textOnly && !!closeMatch;
      const binds = (ast.attributes || []).some(attr => attr.type === 'LetDirective');
      const editable = ast.type === 'RegularElement';
      result.push({
        line: at.line, column: at.column, start: nodeStart, end: nodeEnd, innerEnd: container && closeMatch ? nodeEnd - closeMatch[0].length : nodeEnd, container, scopes, binds, editable,
      });
      if (ast.fragment) walk(ast.fragment, binds ? [...scopes, nodeStart] : scopes);
      return;
    }
    // svelte:fragment and other special elements are not spans, but their let: still binds names below them.
    const lets = Array.isArray(ast.attributes) && ast.attributes.some(attr => attr.type === 'LetDirective');
    for (const child of Object.values(ast)) walk(child, lets ? [...scopes, nodeStart] : scopes);
  };
  walk(root.fragment, []);
  return result.sort((a, b) => a.start - b.start);
}

/** Re-parse after a structural edit. A broken component is refused rather than written. */
export function acceptSvelte(code: string, resolveFrom?: string): void {
  try { parseSvelte(code, resolveFrom); }
  catch (err) {
    if (isUnsupportedCompilerError(err)) throw err;
    throw new Error('INVALID_OUTPUT: The edit produced an invalid Svelte component.');
  }
}

/** Every template element in document order, with the one-based position of its opening tag. */
export function listSvelteElements(code: string, resolveFrom?: string): { line: number; column: number }[] {
  return elements(code, resolveFrom).map(node => position(code, node.start));
}

/** The static class of the element at line:column, or null when no such element exists. */
export function readSvelteClassAt(code: string, line: number, column: number, resolveFrom?: string): string | null {
  const node = target(code, line, column, resolveFrom);
  return node ? staticAttribute(node, 'class')?.value ?? '' : null;
}

export function setSvelteClassAt(code: string, line: number, column: number, classes: string, resolveFrom?: string): string {
  return setAttribute(code, line, column, 'class', () => classes, resolveFrom);
}

export function setSvelteStyleAt(code: string, line: number, column: number, styles: Record<string, string>, resolveFrom?: string): string {
  return setAttribute(code, line, column, 'style', current => mergeInlineStyle(current, styles), resolveFrom);
}

export function setSvelteTextAt(code: string, line: number, column: number, text: string, resolveFrom?: string): string {
  const node = target(code, line, column, resolveFrom);
  if (!node) throw new Error(`NODE_NOT_FOUND: No template element exists at ${line}:${column}.`);
  const nodes = node.fragment?.nodes ?? [];
  const literals = nodes.filter((child): child is SvelteTextNode => child.type === 'Text' && typeof child.data === 'string' && !!child.data.trim());
  if (literals.length !== 1) throw new Error('UNSUPPORTED_OPERATION: Select one literal text segment.');
  const raw = code.slice(literals[0].start, literals[0].end);
  const index = nodes.indexOf(literals[0]);
  const [lead, trail] = formattingWhitespace(raw, { before: index > 0, after: index < nodes.length - 1 });
  return replace(code, literals[0].start, literals[0].end, lead + escape(text) + trail, resolveFrom);
}
