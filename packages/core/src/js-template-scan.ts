/** Shared JS-in-HTML/Astro scanner primitives for template stamping and Astro edits. */

export const REGEX_PREFIX_KEYWORDS = new Set([
  'return', 'case', 'typeof', 'in', 'new', 'void', 'delete', 'throw', 'else', 'yield', 'await', 'do', 'if',
]);

/** The index of the closing `/` of a regex literal starting at `open`, or -1 when unclosed. */
export function scanRegexLiteral(code: string, open: number): number {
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

export function sameAstroTag(open: string, close: string): boolean {
  if (open === close) return true;
  const html = (name: string) => name === name.toLowerCase() || name === name.toUpperCase();
  return html(open) && html(close) && open.toLowerCase() === close.toLowerCase();
}

/** The offset after the closing backtick of a template literal starting at `open`, respecting `${...}`. */
export function skipTemplateString(code: string, open: number): number {
  for (let i = open + 1; i < code.length; i++) {
    const ch = code[i];
    if (ch === '\\') {
      i++;
      continue;
    }
    if (ch === '`') return i + 1;
    if (ch === '$' && code[i + 1] === '{') {
      const end = skipBraceExpr(code, i + 1);
      if (end < 0) return -1;
      i = end - 1;
    }
  }
  return -1;
}

/** The offset after the `}` closing `{` at `open`, skipping strings, nested templates, comments, and regex literals. */
export function skipBraceExpr(code: string, open: number): number {
  let depth = 0;
  let regexAllowed = true;
  let afterDot = false;
  for (let i = open; i < code.length; i++) {
    const ch = code[i];
    if (/\s/.test(ch)) continue;
    if (ch === '"' || ch === "'") {
      for (i++; i < code.length && code[i] !== ch; i++) {
        if (code[i] === '\\') i++;
      }
      if (i >= code.length) return -1;
      regexAllowed = false;
      afterDot = false;
      continue;
    }
    if (ch === '`') {
      const end = skipTemplateString(code, i);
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
      regexAllowed = true;
      afterDot = false;
      continue;
    }
    if (ch === '/' && code[i + 1] === '*') {
      const end = code.indexOf('*/', i + 2);
      if (end < 0) return -1;
      i = end + 1;
      continue;
    }
    if (ch === '/' && regexAllowed) {
      const end = scanRegexLiteral(code, i);
      if (end < 0) return -1;
      i = end;
      regexAllowed = false;
      afterDot = false;
      continue;
    }
    if (ch === '{') {
      depth++;
      regexAllowed = true;
      afterDot = false;
      continue;
    }
    if (ch === '}') {
      if (--depth === 0) return i + 1;
      regexAllowed = false;
      afterDot = false;
      continue;
    }
    if (/[a-zA-Z0-9_$]/.test(ch)) {
      let end = i + 1;
      while (end < code.length && /[a-zA-Z0-9_$]/.test(code[end])) end++;
      regexAllowed = !afterDot && REGEX_PREFIX_KEYWORDS.has(code.slice(i, end));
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
    if (ch === '.' && code[i + 1] === '.' && code[i + 2] === '.') {
      i += 2;
      regexAllowed = true;
      afterDot = false;
      continue;
    }
    afterDot = ch === '.';
    regexAllowed = /[([,;?:=!&|^~+\-*%<>]/.test(ch);
  }
  return -1;
}
