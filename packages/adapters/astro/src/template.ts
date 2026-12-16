/**
 * Position-based Astro template edits. An element is the opening tag that starts
 * exactly at line:column; its attributes are scanned with quotes and `{}`
 * expressions respected. Anything dynamic or ambiguous is refused, not guessed.
 */
import { findAstroFrontmatterEnd, formattingWhitespace, mergeInlineStyle } from '@srivarsank/core';

interface Attribute { name: string; start: number; end: number; value: string | null; dynamic: boolean }
interface Tag { name: string; start: number; end: number; selfClosing: boolean; attributes: Attribute[]; spread: boolean }

const VOID = new Set(['area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input', 'link', 'meta', 'param', 'source', 'track', 'wbr']);
const REGEX_KEYWORDS = new Set(['return', 'case', 'typeof', 'in', 'new', 'void', 'delete', 'throw', 'else', 'yield', 'await', 'do']);
const invalid = (): never => { throw new Error('UNSUPPORTED_OPERATION: This tag has a form Glide cannot read safely. Edit it in source.'); };

/** Treat lowercase and ALL-CAPS HTML void tags (`<br>`, `<BR>`, `<IMG>`) as void, keeping PascalCase Astro components (`<Link>`). */
function isVoidTag(name: string): boolean {
  return (name === name.toLowerCase() || name === name.toUpperCase()) && VOID.has(name.toLowerCase());
}

/** The offset after the closing backtick of a template literal starting at `open`, handling nested `${...}` expressions. */
function findCloseTemplate(code: string, open: number): number {
  for (let i = open + 1; i < code.length; i++) {
    const ch = code[i];
    if (ch === '\\') { i++; continue; }
    if (ch === '`') return i + 1;
    if (ch === '$' && code[i + 1] === '{') {
      const end = findCloseBrace(code, i + 1);
      if (end < 0) return -1;
      i = end - 1;
    }
  }
  return -1;
}

/** The offset after the `}` that closes `{` at `open`, skipping strings, nested templates, comments, and regex literals. */
function findCloseBrace(code: string, open: number): number {
  let depth = 0;
  let regexAllowed = true;
  let afterDot = false;
  for (let i = open; i < code.length; i++) {
    const ch = code[i];
    if (/\s/.test(ch)) continue;
    if (ch === '"' || ch === "'") {
      for (i++; i < code.length && code[i] !== ch; i++) if (code[i] === '\\') i++;
      if (i >= code.length) return -1;
      regexAllowed = false;
      afterDot = false;
      continue;
    }
    if (ch === '`') {
      const end = findCloseTemplate(code, i);
      if (end < 0) return -1;
      i = end - 1;
      regexAllowed = false;
      afterDot = false;
      continue;
    }
    if (ch === '/' && code[i + 1] === '/') {
      const nl = code.indexOf('\n', i + 2);
      if (nl < 0) return -1;
      i = nl;
      continue;
    }
    if (ch === '/' && code[i + 1] === '*') {
      const end = code.indexOf('*/', i + 2);
      if (end < 0) return -1;
      i = end + 1;
      continue;
    }
    if (ch === '/' && regexAllowed) {
      let inClass = false;
      for (i++; i < code.length; i++) {
        const rc = code[i];
        if (rc === '\\') { i++; continue; }
        if (rc === '[') inClass = true;
        else if (rc === ']') inClass = false;
        else if (rc === '/' && !inClass) break;
        else if (rc === '\n' || rc === '\r') return -1;
      }
      if (i >= code.length) return -1;
      regexAllowed = false;
      afterDot = false;
      continue;
    }
    if (ch === '{') { depth++; regexAllowed = true; afterDot = false; continue; }
    if (ch === '}') {
      if (--depth === 0) return i + 1;
      regexAllowed = false;
      afterDot = false;
      continue;
    }
    if (/[a-zA-Z0-9_$]/.test(ch)) {
      let end = i + 1;
      while (end < code.length && /[a-zA-Z0-9_$]/.test(code[end])) end++;
      regexAllowed = !afterDot && REGEX_KEYWORDS.has(code.slice(i, end));
      afterDot = false;
      i = end - 1;
      continue;
    }
    if ((ch === '+' && code[i + 1] === '+') || (ch === '-' && code[i + 1] === '-')) {
      i++;
      regexAllowed = false;
      afterDot = false;
      continue;
    }
    afterDot = ch === '.';
    regexAllowed = /[([,;?:=!&|^~+\-*%<>]/.test(ch);
  }
  return -1;
}

/** Frontmatter, comments, scripts, styles, and textarea/title bodies blanked out in one pass, with every offset kept. */
function mask(code: string): string {
  const blank = (segment: string) => segment.replace(/[^\n]/g, ' ');
  const out: string[] = [];
  let cursor = 0;
  let i = 0;
  const fmEnd = findAstroFrontmatterEnd(code);
  if (fmEnd > 0) {
    out.push(blank(code.slice(0, fmEnd)));
    i = cursor = fmEnd;
  }
  const flush = (from: number, to: number, replaceWithBlank: boolean) => {
    if (from > cursor) out.push(code.slice(cursor, from));
    out.push(replaceWithBlank ? blank(code.slice(from, to)) : code.slice(from, to));
    cursor = to;
  };
  while (i < code.length) {
    if (code.startsWith('<!--', i)) {
      const close = code.indexOf('-->', i + 4);
      const end = close < 0 ? code.length : close + 3;
      flush(i, end, true);
      i = end;
      continue;
    }
    if (code[i] === '<') {
      const rawMatch = /^<(script|style|textarea|title)(?=[\s/>])/i.exec(code.slice(i, i + 20));
      if (rawMatch) {
        const tag = tryReadTag(code, i, true);
        if (tag) {
          const lower = rawMatch[1].toLowerCase();
          if (lower === 'script' || lower === 'style') {
            if (tag.selfClosing) {
              flush(i, tag.end, true);
              i = tag.end;
              continue;
            }
            const closeRe = new RegExp(`</${lower}\\s*>`, 'gi');
            closeRe.lastIndex = tag.end;
            const closeMatch = closeRe.exec(code);
            const end = closeMatch ? closeMatch.index + closeMatch[0].length : code.length;
            flush(i, end, true);
            i = end;
            continue;
          }
          // Textarea and title hold text, so a `</section>` written inside one is not a tag.
          if (!tag.selfClosing) {
            const closeRe = new RegExp(`</${lower}\\s*>`, 'gi');
            closeRe.lastIndex = tag.end;
            const closeMatch = closeRe.exec(code);
            if (closeMatch) {
              flush(tag.end, closeMatch.index, true);
              i = closeMatch.index + closeMatch[0].length;
              continue;
            }
          }
          i = tag.end;
          continue;
        }
      } else if (/[a-zA-Z]/.test(code[i + 1] ?? '')) {
        const tag = tryReadTag(code, i, true);
        if (tag) { i = tag.end; continue; }
      }
    }
    i++;
  }
  if (cursor < code.length) out.push(code.slice(cursor));
  return out.join('');
}

function tagStarts(code: string, expressions = true): number[] {
  return tree(code, expressions).map(node => node.start);
}

function position(code: string, offset: number): { line: number; column: number } {
  const before = code.slice(0, offset);
  return { line: before.split('\n').length, column: offset - before.lastIndexOf('\n') };
}

/** Decode HTML character references in a single pass so `&amp;quot;` becomes `&quot;`, not `"`. */
function decodeHtmlEntities(raw: string): string {
  if (!raw.includes('&')) return raw;
  return raw.replace(/&(?:#(\d+)|#x([0-9a-fA-F]+)|([a-zA-Z]+));/g, (match, dec, hex, named) => {
    if (dec !== undefined) {
      const cp = Number.parseInt(dec, 10);
      return cp >= 0 && cp <= 0x10ffff ? String.fromCodePoint(cp) : match;
    }
    if (hex !== undefined) {
      const cp = Number.parseInt(hex, 16);
      return cp >= 0 && cp <= 0x10ffff ? String.fromCodePoint(cp) : match;
    }
    switch (named) {
      case 'quot': return '"';
      case 'apos': return "'";
      case 'lt': return '<';
      case 'gt': return '>';
      case 'amp': return '&';
      default: return match;
    }
  });
}

function tryReadTag(code: string, start: number, anyName = false): Tag | null {
  const match = /^<([a-zA-Z][a-zA-Z0-9.-]*)(?=[\s/>])/.exec(code.slice(start, start + 128));
  if (!match) return null;
  const name = match[1];
  if (!anyName && !/^[a-z][a-z0-9-]*$/.test(name)) return null;
  const attributes: Attribute[] = [];
  let spread = false, i = start + 1 + name.length;
  for (;;) {
    while (/\s/.test(code[i] ?? '')) i++;
    if (i >= code.length) return null;
    if (code[i] === '>') return { name, start, end: i + 1, selfClosing: false, attributes, spread };
    if (code.startsWith('/>', i)) return { name, start, end: i + 2, selfClosing: true, attributes, spread };
    if (code[i] === '{') {
      const close = findCloseBrace(code, i);
      if (close < 0) return null;
      const inner = code.slice(i + 1, close - 1).trim();
      // Astro shorthand `{id}` is equivalent to `id={id}`, not a spread attribute.
      if (!inner.startsWith('...') && /^[a-zA-Z_$][a-zA-Z0-9_$-]*$/.test(inner)) {
        attributes.push({ name: inner, start: i, end: close, value: null, dynamic: true });
      } else {
        spread = true;
      }
      i = close;
      continue;
    }
    if (!/[a-zA-Z_:@#$]/.test(code[i])) return null;
    const attributeStart = i;
    while (i < code.length && !/[\s=/>"'<{}]/.test(code[i])) i++;
    const attributeName = code.slice(attributeStart, i);
    if (!attributeName) return null;
    const nameEnd = i;
    let eq = i;
    while (eq < code.length && /\s/.test(code[eq])) eq++;
    let value: string | null = null, dynamic = false;
    if (code[eq] === '=') {
      i = eq + 1;
      while (i < code.length && /\s/.test(code[i])) i++;
      const quote = code[i];
      if (quote === '"' || quote === "'") {
        const close = code.indexOf(quote, i + 1);
        if (close < 0) return null;
        value = decodeHtmlEntities(code.slice(i + 1, close));
        i = close + 1;
      } else if (quote === '{') {
        dynamic = true;
        const close = findCloseBrace(code, i);
        if (close < 0) return null;
        i = close;
      } else if (quote === '`') {
        dynamic = true;
        const close = findCloseTemplate(code, i);
        if (close < 0) return null;
        i = close;
      } else {
        const valueStart = i;
        while (i < code.length && !/[\s>"'`=]/.test(code[i]) && !code.startsWith('/>', i)) i++;
        if (i === valueStart) return null;
        value = decodeHtmlEntities(code.slice(valueStart, i));
      }
    } else {
      i = nameEnd;
    }
    attributes.push({ name: attributeName, start: attributeStart, end: i, value, dynamic });
  }
}

function readTag(code: string, start: number, anyName = false): Tag {
  const name = /^<([a-zA-Z][a-zA-Z0-9.-]*)(?=[\s/>])/.exec(code.slice(start, start + 128))?.[1] ?? invalid();
  if (!anyName && !/^[a-z][a-z0-9-]*$/.test(name)) throw new Error('UNSUPPORTED_OPERATION: Components are edited where they are defined. Select an HTML element.');
  return tryReadTag(code, start, anyName) ?? invalid();
}

function target(code: string, line: number, column: number, expressions = true): Tag | null {
  const start = tagStarts(code, expressions).find(offset => {
    const at = position(code, offset);
    return at.line === line && at.column === column;
  });
  return start === undefined ? null : readTag(code, start);
}

function staticAttribute(tag: Tag, name: string): Attribute | null {
  if (tag.spread) throw new Error(`UNSUPPORTED_OPERATION: ${name} may come from a spread attribute.`);
  // HTML attribute names ignore case: `HREF` and `popoverTarget` are `href` and `popovertarget`.
  const lower = name.toLowerCase();
  if (tag.attributes.some(item => item.name.toLowerCase().startsWith(lower + ':'))) {
    throw new Error(`UNSUPPORTED_OPERATION: Preserve the dynamic Astro ${name} directive in source.`);
  }
  const matches = tag.attributes.filter(item => item.name.toLowerCase() === lower);
  if (matches.length > 1) throw new Error('UNSUPPORTED_OPERATION: Duplicate attributes are ambiguous.');
  if (matches[0]?.dynamic) throw new Error(`UNSUPPORTED_OPERATION: Preserve the dynamic Astro ${name} in source.`);
  return matches[0] ?? null;
}

function checked(before: string, after: string, expressions = true): string {
  if (tagStarts(after, expressions).length !== tagStarts(before, expressions).length) throw new Error('INVALID_OUTPUT: The edit changed the template structure.');
  return after;
}

function setAttribute(code: string, line: number, column: number, name: string, next: (current: string) => string,
  escape = (value: string) => value.replace(/"/g, '&quot;'), expressions = true): string {
  const tag = target(code, line, column, expressions);
  if (!tag) throw new Error(`NODE_NOT_FOUND: No template element exists at ${line}:${column}.`);
  const current = staticAttribute(tag, name);
  const text = `${name}="${escape(next(current?.value ?? ''))}"`;
  if (current) return checked(code, code.slice(0, current.start) + text + code.slice(current.end), expressions);
  const offset = tag.start + 1 + tag.name.length;
  return checked(code, code.slice(0, offset) + ' ' + text + code.slice(offset), expressions);
}

interface TreeNode { name: string; start: number; parent: number; close: number | null; focusable: boolean }

/** Elements matched to their closing tags. `close` is the offset of `</name`, null for self-closing and void tags. */
function tree(code: string, expressions = true): TreeNode[] {
  const clean = mask(code), nodes: TreeNode[] = [], open: number[] = [];
  let depth = 0, regexAllowed = true, afterDot = false;
  const jsxStack: { name: string; openDepth: number }[] = [];
  const inElementText = () => {
    const top = jsxStack[jsxStack.length - 1];
    return !!top && depth === top.openDepth;
  };
  const inJs = () => expressions && depth > 0 && !inElementText();
  const popOpen = (name: string) => {
    if (!['template', 'script', 'style'].includes(name.toLowerCase())) {
      let depthIdx = open.length - 1;
      while (depthIdx >= 0) {
        if (sameTag(nodes[open[depthIdx]].name, name)) break;
        depthIdx--;
      }
      // A stray closing tag closes nothing; unclosed elements in between keep close = null.
      if (depthIdx >= 0) return depthIdx;
    }
    return -1;
  };
  const popJsx = (name: string) => {
    for (let s = jsxStack.length - 1; s >= 0; s--) {
      if (sameTag(jsxStack[s].name, name)) { jsxStack.length = s; break; }
    }
  };
  for (let i = 0; i < clean.length;) {
    const ch = clean[i];
    if (inJs()) {
      if (/\s/.test(ch)) { i++; continue; }
      if (ch === '/' && clean[i + 1] === '/') {
        const nl = clean.indexOf('\n', i + 2);
        i = nl < 0 ? clean.length : nl + 1;
        regexAllowed = true;
        afterDot = false;
        continue;
      }
      if (ch === '/' && clean[i + 1] === '*') {
        const end = clean.indexOf('*/', i + 2);
        i = end < 0 ? clean.length : end + 2;
        continue;
      }
      if (ch === '"' || ch === "'") {
        for (i++; i < clean.length && clean[i] !== ch; i++) if (clean[i] === '\\') i++;
        i = i < clean.length ? i + 1 : clean.length;
        regexAllowed = false;
        afterDot = false;
        continue;
      }
      if (ch === '`') {
        const end = findCloseTemplate(clean, i);
        i = end < 0 ? clean.length : end;
        regexAllowed = false;
        afterDot = false;
        continue;
      }
      if (ch === '/' && regexAllowed) {
        const end = scanRegex(clean, i);
        if (end >= 0) { i = end + 1; regexAllowed = false; afterDot = false; continue; }
      }
      if (ch === '{') { depth++; regexAllowed = true; afterDot = false; i++; continue; }
      if (ch === '}') {
        depth = Math.max(0, depth - 1);
        while (jsxStack.length && jsxStack[jsxStack.length - 1].openDepth > depth) jsxStack.pop();
        regexAllowed = false;
        afterDot = false;
        i++;
        continue;
      }
      if (ch === '<') {
        if (clean[i + 1] === '/') {
          const fragClose = /^<\/\s*>/.exec(clean.slice(i, i + 16));
          if (fragClose && jsxStack.length) {
            popJsx('');
            i += fragClose[0].length;
            regexAllowed = false;
            afterDot = false;
            continue;
          }
          const closeMatch = /^<\/([a-zA-Z][a-zA-Z0-9.-]*)\s*>/.exec(clean.slice(i, i + 128));
          if (closeMatch && jsxStack.length) {
            const name = closeMatch[1];
            const idx = popOpen(name);
            if (idx >= 0) { nodes[open[idx]].close = i; open.length = idx; }
            popJsx(name);
            i += closeMatch[0].length;
            regexAllowed = false;
            afterDot = false;
            continue;
          }
        }
        if (regexAllowed && clean[i + 1] === '>') {
          jsxStack.push({ name: '', openDepth: depth });
          i += 2;
          regexAllowed = false;
          afterDot = false;
          continue;
        }
        if (!regexAllowed || !/[a-zA-Z]/.test(clean[i + 1] ?? '')) {
          if (clean[i + 1] === '<') i++;
          regexAllowed = true;
          afterDot = false;
          i++;
          continue;
        }
      } else {
        if (/[a-zA-Z0-9_$]/.test(ch)) {
          let end = i + 1;
          while (end < clean.length && /[a-zA-Z0-9_$]/.test(clean[end])) end++;
          regexAllowed = !afterDot && REGEX_KEYWORDS.has(clean.slice(i, end));
          afterDot = false;
          i = end;
          continue;
        }
        if ((ch === '+' && clean[i + 1] === '+') || (ch === '-' && clean[i + 1] === '-')) {
          i += 2;
          regexAllowed = false;
          afterDot = false;
          continue;
        }
        afterDot = ch === '.';
        regexAllowed = /[([,;?:=!&|^~+\-*%<>]/.test(ch);
        i++;
        continue;
      }
    } else if (expressions) {
      if (ch === '{') { depth++; regexAllowed = true; i++; continue; }
      if (ch === '}' && depth > 0) {
        depth = Math.max(0, depth - 1);
        while (jsxStack.length && jsxStack[jsxStack.length - 1].openDepth > depth) jsxStack.pop();
        regexAllowed = false;
        i++;
        continue;
      }
      if (ch === '<' && depth > 0) {
        if (clean[i + 1] === '>') {
          jsxStack.push({ name: '', openDepth: depth });
          i += 2;
          regexAllowed = false;
          continue;
        }
        if (clean[i + 1] === '/') {
          const fragClose = /^<\/\s*>/.exec(clean.slice(i, i + 16));
          if (fragClose) {
            popJsx('');
            i += fragClose[0].length;
            regexAllowed = false;
            continue;
          }
        }
      }
    }

    if (clean[i] !== '<') { i++; continue; }
    if (clean[i + 1] === '/') {
      const closeMatch = /^<\/([a-zA-Z][a-zA-Z0-9.-]*)\s*>/.exec(clean.slice(i, i + 128));
      if (!closeMatch) { i++; continue; }
      const name = closeMatch[1];
      const idx = popOpen(name);
      if (idx >= 0) { nodes[open[idx]].close = i; open.length = idx; }
      if (expressions && depth > 0) popJsx(name);
      i += closeMatch[0].length;
      regexAllowed = false;
      continue;
    }
    const openMatch = /^<([a-zA-Z][a-zA-Z0-9.-]*)(?=[\s/>])/.exec(clean.slice(i, i + 128));
    if (!openMatch) {
      if (expressions && depth > 0) regexAllowed = true;
      i++;
      continue;
    }
    const name = openMatch[1];
    const tag = tryReadTag(code, i, true);
    if (!tag) {
      if (expressions && depth > 0) regexAllowed = true;
      i++;
      continue;
    }
    if (!['template', 'script', 'style'].includes(name.toLowerCase())) {
      nodes.push({ name, start: i, parent: open.length ? open[open.length - 1] : -1, close: null,
        focusable: tag.attributes.some(item => item.name.toLowerCase() === 'tabindex') });
      if (!tag.selfClosing && !isVoidTag(name)) open.push(nodes.length - 1);
    }
    if (expressions && depth > 0) {
      if (!tag.selfClosing && !isVoidTag(name) && !TEXT_ONLY.has(name.toLowerCase())) {
        jsxStack.push({ name, openDepth: depth });
      }
      regexAllowed = false;
    }
    i = tag.end;
  }
  return nodes;
}

/** The element at line:column with what a retag checks: its ancestors (nearest first), children and descendants. */
export function readAstroTagAt(code: string, line: number, column: number, expressions = true) {
  const tag = target(code, line, column, expressions);
  if (!tag) throw new Error(`NODE_NOT_FOUND: No template element exists at ${line}:${column}.`);
  const nodes = tree(code, expressions), index = nodes.findIndex(node => node.start === tag.start);
  if (index < 0) invalid();
  const ancestors: string[] = [];
  for (let parent = nodes[index].parent; parent >= 0; parent = nodes[parent].parent) ancestors.push(nodes[parent].name);
  const within = (node: TreeNode) => { for (let p = node.parent; p >= 0; p = nodes[p].parent) if (p === index) return true; return false; };
  return { name: tag.name, ancestors, childTags: nodes.filter(node => node.parent === index).map(node => node.name),
    descendants: nodes.filter(within).map(node => ({ tag: node.name, focusable: node.focusable })) };
}

/** Rename the element at line:column, opening and closing tag together. */
export function renameAstroTagAt(code: string, line: number, column: number, to: string, expressions = true): string {
  const tag = target(code, line, column, expressions);
  if (!tag) throw new Error(`NODE_NOT_FOUND: No template element exists at ${line}:${column}.`);
  if (isVoidTag(tag.name)) throw new Error(`UNSUPPORTED_OPERATION: <${tag.name}> has no content to keep; replace it in source.`);
  const close = tree(code, expressions).find(node => node.start === tag.start)?.close ?? null;
  if (!tag.selfClosing && close === null) throw new Error(`UNSUPPORTED_OPERATION: <${tag.name}> has no closing tag Glide can find; add one in source.`);
  let next = code;
  if (close !== null) next = next.slice(0, close + 2) + to + next.slice(close + 2 + tag.name.length);
  return checked(code, next.slice(0, tag.start + 1) + to + next.slice(tag.start + 1 + tag.name.length), expressions);
}

/** A static attribute's value (true when it has none) or null when it is absent; throws when it is dynamic. */
export function readAstroAttributeAt(code: string, line: number, column: number, name: string, expressions = true): string | true | null {
  const tag = target(code, line, column, expressions);
  if (!tag) throw new Error(`NODE_NOT_FOUND: No template element exists at ${line}:${column}.`);
  const current = staticAttribute(tag, name);
  return current ? current.value ?? true : null;
}

/** Add, change (text, or true for a bare attribute) or remove (null) a static attribute. */
export function setAstroAttributeAt(code: string, line: number, column: number, name: string, value: string | true | null, expressions = true): string {
  // The value is the text the attribute should hold, so markup characters are written as references.
  if (typeof value === 'string') return setAttribute(code, line, column, name, () => value,
    text => text.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;'), expressions);
  const tag = target(code, line, column, expressions);
  if (!tag) throw new Error(`NODE_NOT_FOUND: No template element exists at ${line}:${column}.`);
  const current = staticAttribute(tag, name);
  if (value === true) {
    if (current) return checked(code, code.slice(0, current.start) + name + code.slice(current.end), expressions);
    const offset = tag.start + 1 + tag.name.length;
    return checked(code, code.slice(0, offset) + ' ' + name + code.slice(offset), expressions);
  }
  if (!current) return code;
  let start = current.start;
  while (start > 0 && /\s/.test(code[start - 1])) start--;
  const sep = start < current.start && code[current.end] && !/[\s/>]/.test(code[current.end]) ? ' ' : '';
  return checked(code, code.slice(0, start) + sep + code.slice(current.end), expressions);
}

function closingLength(code: string, name: string, close: number): number {
  const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const match = new RegExp(`^</${escaped}\\s*>`, 'i').exec(code.slice(close));
  if (!match) throw new Error('UNSUPPORTED_OPERATION: This tag has a form Glide cannot read safely. Edit it in source.');
  return match[0].length;
}

export interface AstroSpan {
  line: number;
  column: number;
  start: number;
  end: number;
  innerEnd: number;
  container: boolean;
  whole: boolean;
  inExpression: boolean;
}

const TEXT_ONLY = new Set(['textarea', 'title']);

function sameTag(open: string, close: string): boolean {
  if (open === close) return true;
  const html = (name: string) => name === name.toLowerCase() || name === name.toUpperCase();
  return html(open) && html(close) && open.toLowerCase() === close.toLowerCase();
}

/** The index of the closing `/` of a regex that starts at `open`, or -1 when it is not a regex. */
function scanRegex(code: string, open: number): number {
  let inClass = false;
  for (let i = open + 1; i < code.length; i++) {
    const ch = code[i];
    if (ch === '\\') { i++; continue; }
    if (ch === '[') inClass = true;
    else if (ch === ']') inClass = false;
    else if (ch === '/' && !inClass) return i;
    else if (ch === '\n' || ch === '\r') return -1;
  }
  return -1;
}

/**
 * Opening tags whose `<` sits inside `{...}`. Element text is not JavaScript, so an apostrophe
 * there is not a string. A brace inside a regex does not extend the expression.
 */
function expressionStarts(code: string, regex: boolean): Set<number> {
  const clean = mask(code);
  const owned = new Set<number>();
  let depth = 0;
  let quote = '';
  let block = false;
  let line = false;
  let regexAllowed = true;
  let afterDot = false;
  const elements: { name: string; openDepth: number }[] = [];
  const inElementText = () => {
    const top = elements[elements.length - 1];
    return !!top && depth === top.openDepth;
  };
  const inJs = () => depth > 0 && !inElementText();
  for (let i = 0; i < clean.length; i++) {
    const ch = clean[i];
    if (line) { if (ch === '\n') { line = false; regexAllowed = true; afterDot = false; } continue; }
    if (block) { if (clean.startsWith('*/', i)) { block = false; i++; } continue; }
    if (quote) {
      if (ch === '\\') { i++; continue; }
      if (ch === quote) { quote = ''; regexAllowed = false; afterDot = false; }
      continue;
    }
    if (inJs() && /\s/.test(ch)) continue;
    if (inJs() && clean.startsWith('/*', i)) { block = true; i++; continue; }
    if (inJs() && clean.startsWith('//', i)) { line = true; i++; continue; }
    if (inJs() && (ch === '"' || ch === "'")) { quote = ch; continue; }
    if (inJs() && ch === '`') {
      const end = findCloseTemplate(clean, i);
      if (end < 0) break;
      i = end - 1;
      regexAllowed = false;
      afterDot = false;
      continue;
    }
    if (regex && inJs() && ch === '/' && regexAllowed) {
      const end = scanRegex(clean, i);
      if (end >= 0) { i = end; regexAllowed = false; afterDot = false; continue; }
    }
    if (ch === '{') { depth++; regexAllowed = true; afterDot = false; continue; }
    if (ch === '}') {
      depth = Math.max(0, depth - 1);
      while (elements.length && elements[elements.length - 1].openDepth > depth) elements.pop();
      regexAllowed = false;
      afterDot = false;
      continue;
    }
    if (ch === '<') {
      if (clean[i + 1] === '/') {
        const fragClose = /^<\/\s*>/.exec(clean.slice(i, i + 16));
        if (fragClose && depth > 0 && elements.length) {
          for (let s = elements.length - 1; s >= 0; s--) {
            if (elements[s].name === '') { elements.length = s; break; }
          }
          i += fragClose[0].length - 1;
          regexAllowed = false;
          afterDot = false;
          continue;
        }
        const match = /^<\/([A-Za-z][A-Za-z0-9:.-]*)/.exec(clean.slice(i));
        if (match) {
          for (let s = elements.length - 1; s >= 0; s--) {
            if (sameTag(elements[s].name, match[1])) { elements.length = s; break; }
          }
          const gt = clean.indexOf('>', i);
          if (gt >= 0) i = gt;
          regexAllowed = false;
          afterDot = false;
          continue;
        }
      } else if (depth > 0 && clean[i + 1] === '>' && (inElementText() || regexAllowed)) {
        elements.push({ name: '', openDepth: depth });
        i++;
        regexAllowed = false;
        afterDot = false;
        continue;
      } else if (/[A-Za-z]/.test(clean[i + 1] ?? '')) {
        if (!inJs() || regexAllowed) {
          const tag = tryReadTag(code, i, true);
          if (tag) {
            if (depth > 0) owned.add(i);
            const container = !tag.selfClosing && !isVoidTag(tag.name) && !TEXT_ONLY.has(tag.name.toLowerCase());
            if (container && depth > 0) elements.push({ name: tag.name, openDepth: depth });
            i = tag.end - 1;
            regexAllowed = false;
            afterDot = false;
            continue;
          }
        } else if (!regex && depth > 0) {
          owned.add(i);
        }
      } else if (inJs() && !regexAllowed && clean[i + 1] === '<') {
        i++;
      }
    }
    if (!inJs()) continue;
    if (/[A-Za-z0-9_$]/.test(ch)) {
      let end = i + 1;
      while (end < clean.length && /[A-Za-z0-9_$]/.test(clean[end])) end++;
      regexAllowed = !afterDot && REGEX_KEYWORDS.has(clean.slice(i, end));
      afterDot = false;
      i = end - 1;
      continue;
    }
    if ((ch === '+' && clean[i + 1] === '+') || (ch === '-' && clean[i + 1] === '-')) {
      i++;
      regexAllowed = false;
      afterDot = false;
      continue;
    }
    afterDot = ch === '.';
    regexAllowed = /[([,;?:=!&|^~+\-*%<>]/.test(ch);
  }
  return owned;
}

/** Every element as a source slice, including components. A void or unclosed tag cannot take a drawn child. */
export function listAstroSpans(code: string, expressions = true): AstroSpan[] {
  // Whether `/` starts a regex depends on context the scanner cannot see, so an element counts as inside an
  // expression when either reading says it is. Refusing too much is safe; editing inside JavaScript is not.
  const owned = expressions ? new Set([...expressionStarts(code, true), ...expressionStarts(code, false)]) : null;
  return tree(code, expressions).map(node => {
    const at = position(code, node.start);
    const tag = tryReadTag(code, node.start, true);
    if (!tag) throw new Error('UNSUPPORTED_OPERATION: This tag has a form Glide cannot read safely. Edit it in source.');
    const end = node.close === null ? tag.end : node.close + closingLength(code, node.name, node.close);
    const whole = node.close !== null || tag.selfClosing || isVoidTag(node.name);
    const textOnly = TEXT_ONLY.has(node.name.toLowerCase());
    const container = whole && node.close !== null && !tag.selfClosing && !isVoidTag(node.name) && !textOnly;
    return { line: at.line, column: at.column, start: node.start, end, innerEnd: container ? node.close! : end, container, whole, inExpression: owned?.has(node.start) ?? false };
  });
}

/** Re-read after a structural edit. Markup the scanner cannot read is refused rather than written. */
export function assertAstroTemplate(code: string, expressions = true): void {
  try { listAstroSpans(code, expressions); }
  catch (error) {
    if (error instanceof Error && error.message.startsWith('INVALID_OUTPUT')) throw error;
    throw new Error('INVALID_OUTPUT: The edit produced an unreadable template.');
  }
}

/** Every stamped template element in document order, with the one-based position of its opening tag. */
export function listAstroElements(code: string, expressions = true): { line: number; column: number }[] {
  return tagStarts(code, expressions).map(offset => position(code, offset));
}

/** The static class of the element at line:column, or null when no such element exists. */
export function readAstroClassAt(code: string, line: number, column: number, expressions = true): string | null {
  const tag = target(code, line, column, expressions);
  return tag ? staticAttribute(tag, 'class')?.value ?? '' : null;
}

export function setAstroClassAt(code: string, line: number, column: number, classes: string, expressions = true): string {
  return setAttribute(code, line, column, 'class', () => classes, undefined, expressions);
}

export function setAstroStyleAt(code: string, line: number, column: number, styles: Record<string, string>, expressions = true): string {
  return setAttribute(code, line, column, 'style', current => mergeInlineStyle(current, styles),
    text => text.replace(/&/g, '&amp;').replace(/"/g, '&quot;'), expressions);
}

/** Replace the text of an element whose only content is literal text. In plain HTML, braces are literal text. */
export function setAstroTextAt(code: string, line: number, column: number, text: string, literalBraces = false, expressions = true): string {
  const tag = target(code, line, column, expressions);
  if (!tag) throw new Error(`NODE_NOT_FOUND: No template element exists at ${line}:${column}.`);
  if (tag.attributes.some(item => item.name.startsWith('set:'))) throw new Error('UNSUPPORTED_OPERATION: Text is controlled by a directive.');
  const close = code.indexOf('<', tag.end);
  const raw = close < 0 ? '' : code.slice(tag.end, close);
  const closeBoundary = close >= 0 && new RegExp(`^</${tag.name}\\s*>`, 'i').test(code.slice(close, close + tag.name.length + 16));
  if (tag.selfClosing || isVoidTag(tag.name) || !closeBoundary || !raw.trim() || (!literalBraces && /[{}]/.test(raw))) {
    throw new Error('UNSUPPORTED_OPERATION: Select an element that holds only literal text.');
  }
  const escaped = text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/{/g, '&#123;').replace(/}/g, '&#125;');
  const [lead, trail] = formattingWhitespace(raw);
  return checked(code, code.slice(0, tag.end) + lead + escaped + trail + code.slice(close), expressions);
}
