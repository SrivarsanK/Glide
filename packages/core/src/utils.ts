/**
 * Shared utility functions used across packages.
 */

import * as crypto from 'crypto';

export function computeNodeHash(sourceCodeSlice: string): string {
  return crypto.createHash('sha1').update(sourceCodeSlice.trim()).digest('hex').substring(0, 8);
}

/**
 * The whitespace before and after a text node to keep when its text is replaced: a run that holds a
 * line break (formatting) or that separates the text from a sibling. A same-line space at the
 * element's own edge is part of the old text, so the new text replaces it.
 */
export function formattingWhitespace(raw: string, siblings: { before?: boolean; after?: boolean } = {}): [string, string] {
  const lead = raw.match(/^\s*/)![0], trail = raw.match(/\s*$/)![0];
  return [siblings.before || lead.includes('\n') ? lead : '', siblings.after || trail.includes('\n') ? trail : ''];
}

const SKIP_STAMP_TAGS = new Set([
  'template', 'script', 'style', 'html', 'head', 'body', 'title', 'meta', 'link', 'base',
]);
// Raw-text / metadata elements whose inner body must not be scanned for child tags.
const RAW_TEXT_TAGS = new Set(['script', 'style', 'textarea', 'title', 'svelte:head']);

const ASTRO_VOID_TAGS = new Set(['area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input', 'link', 'meta', 'param', 'source', 'track', 'wbr']);
const REGEX_PREFIX_KEYWORDS = new Set(['return', 'case', 'typeof', 'in', 'new', 'void', 'delete', 'throw', 'else', 'yield', 'await', 'do', 'if']);

function scanRegexLiteral(code: string, open: number): number {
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

function sameAstroTag(open: string, close: string): boolean {
  if (open === close) return true;
  const html = (name: string) => name === name.toLowerCase() || name === name.toUpperCase();
  return html(open) && html(close) && open.toLowerCase() === close.toLowerCase();
}

function skipTemplateString(code: string, start: number): number {
  for (let i = start + 1; i < code.length; i++) {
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

function skipBraceExpr(code: string, open: number): number {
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
    afterDot = ch === '.';
    regexAllowed = /[([,;?:=!&|^~+\-*%<>]/.test(ch);
  }
  return -1;
}

function skipVueMustache(code: string, open: number): number {
  for (let i = open + 2; i < code.length; i++) {
    const ch = code[i];
    if (ch === '"' || ch === "'") {
      for (i++; i < code.length && code[i] !== ch; i++) {
        if (code[i] === '\\') i++;
      }
      if (i >= code.length) return code.length;
    } else if (ch === '`') {
      const end = skipTemplateString(code, i);
      if (end < 0) return code.length;
      i = end - 1;
    } else if (ch === '}' && code[i + 1] === '}') {
      return i + 2;
    }
  }
  return code.length;
}

/** Return the offset immediately after a leading Astro `---` frontmatter block, or 0 when absent/unclosed. */
export function findAstroFrontmatterEnd(code: string): number {
  const open = /^\uFEFF?\s*---[ \t]*(?=\r?\n|$)/.exec(code);
  if (!open) return 0;
  let i = open[0].length;
  if (code[i] === '\r') i++;
  if (code[i] === '\n') i++;
  else return 0;

  let atLineStart = true;
  let regexAllowed = true;
  let afterDot = false;

  while (i < code.length) {
    const ch = code[i];
    if (atLineStart && code.startsWith('---', i)) {
      let end = i + 3;
      while (end < code.length && (code[end] === ' ' || code[end] === '\t')) end++;
      if (end === code.length || code[end] === '\r' || code[end] === '\n') return end;
    }
    if (ch === '\r' || ch === '\n') {
      atLineStart = true;
      afterDot = false;
      i++;
      continue;
    }
    if (ch === ' ' || ch === '\t') {
      atLineStart = false;
      i++;
      continue;
    }
    atLineStart = false;
    if (ch === '/' && code[i + 1] === '/') {
      const nl = code.indexOf('\n', i + 2);
      if (nl < 0) return 0;
      i = nl;
      regexAllowed = true;
      afterDot = false;
      continue;
    }
    if (ch === '/' && code[i + 1] === '*') {
      const end = code.indexOf('*/', i + 2);
      if (end < 0) return 0;
      i = end + 2;
      continue;
    }
    if (ch === '"' || ch === "'") {
      for (i++; i < code.length && code[i] !== ch && code[i] !== '\n' && code[i] !== '\r'; i++) {
        if (code[i] === '\\') {
          if (code[i + 1] === '\r' && code[i + 2] === '\n') i += 2;
          else i++;
        }
      }
      if (i >= code.length) return 0;
      if (code[i] === ch) {
        i++;
        regexAllowed = false;
        afterDot = false;
      }
      continue;
    }
    if (ch === '`') {
      const end = skipTemplateString(code, i);
      if (end < 0) return 0;
      i = end;
      regexAllowed = false;
      afterDot = false;
      continue;
    }
    if (ch === '/' && regexAllowed) {
      const end = scanRegexLiteral(code, i);
      if (end >= 0) {
        i = end + 1;
        regexAllowed = false;
        afterDot = false;
        continue;
      }
    }
    if (/[a-zA-Z0-9_$]/.test(ch)) {
      let end = i + 1;
      while (end < code.length && /[a-zA-Z0-9_$]/.test(code[end])) end++;
      regexAllowed = !afterDot && REGEX_PREFIX_KEYWORDS.has(code.slice(i, end));
      afterDot = false;
      i = end;
      continue;
    }
    if ((ch === '+' && code[i + 1] === '+') || (ch === '-' && code[i + 1] === '-')) {
      i += 2;
      regexAllowed = false;
      afterDot = false;
      continue;
    }
    afterDot = ch === '.';
    regexAllowed = /[([,;?:=!&|^~+\-*%<>]/.test(ch);
    i++;
  }
  return 0;
}

export function stampHTMLTemplate(code: string, filepath: string, sourceAttribute: string = 'data-gl-source'): string {
  const lowerPath = filepath.toLowerCase();
  const isAstro = lowerPath.endsWith('.astro');
  const isVue = lowerPath.endsWith('.vue');
  const isSvelte = lowerPath.endsWith('.svelte');

  let i = 0;
  // Strip Astro frontmatter only at the start of .astro files (never mid-file `---`).
  if (isAstro) {
    i = findAstroFrontmatterEnd(code);
  }

  const insertions: { pos: number; text: string }[] = [];
  let line = 1;
  let lineStart = 0;
  let scannedLinePos = 0;
  let astroExprDepth = 0;
  let astroRegexAllowed = true;
  let astroAfterDot = false;
  const astroElements: { name: string; openDepth: number }[] = [];
  const inAstroElementText = () => {
    const top = astroElements[astroElements.length - 1];
    return !!top && astroExprDepth === top.openDepth;
  };
  const inAstroJs = () => isAstro && astroExprDepth > 0 && !inAstroElementText();
  const popAstroElement = (closeName: string) => {
    for (let s = astroElements.length - 1; s >= 0; s--) {
      if (sameAstroTag(astroElements[s].name, closeName)) {
        astroElements.length = s;
        break;
      }
    }
  };

  const positionAt = (index: number): { line: number; col: number } => {
    while (scannedLinePos < index) {
      if (code.charCodeAt(scannedLinePos) === 10) {
        line++;
        lineStart = scannedLinePos + 1;
      }
      scannedLinePos++;
    }
    return { line, col: index - lineStart + 1 };
  };

  while (i < code.length) {
    const ch = code[i];

    if (isVue && ch === '{' && code[i + 1] === '{') {
      i = skipVueMustache(code, i);
      continue;
    }

    if (isSvelte && ch === '{') {
      if (/^\{\s*\/(?:if|each|await|key|snippet)\b/.test(code.slice(i, i + 24))) {
        const close = code.indexOf('}', i + 2);
        i = close >= 0 ? close + 1 : code.length;
        continue;
      }
      const end = skipBraceExpr(code, i);
      if (end > i) {
        i = end;
        continue;
      }
      i++;
      continue;
    }

    if (inAstroJs()) {
      if (/\s/.test(ch)) {
        i++;
        continue;
      }
      if (ch === '/' && code[i + 1] === '/') {
        const nl = code.indexOf('\n', i + 2);
        i = nl < 0 ? code.length : nl + 1;
        astroRegexAllowed = true;
        astroAfterDot = false;
        continue;
      }
      if (ch === '/' && code[i + 1] === '*') {
        const end = code.indexOf('*/', i + 2);
        i = end < 0 ? code.length : end + 2;
        continue;
      }
      if (ch === '"' || ch === "'") {
        for (i++; i < code.length && code[i] !== ch; i++) {
          if (code[i] === '\\') i++;
        }
        i = i < code.length ? i + 1 : code.length;
        astroRegexAllowed = false;
        astroAfterDot = false;
        continue;
      }
      if (ch === '`') {
        const end = skipTemplateString(code, i);
        i = end < 0 ? code.length : end;
        astroRegexAllowed = false;
        astroAfterDot = false;
        continue;
      }
      if (ch === '/' && astroRegexAllowed) {
        const end = scanRegexLiteral(code, i);
        if (end >= 0) {
          i = end + 1;
          astroRegexAllowed = false;
          astroAfterDot = false;
          continue;
        }
      }
      if (ch === '{') {
        astroExprDepth++;
        astroRegexAllowed = true;
        astroAfterDot = false;
        i++;
        continue;
      }
      if (ch === '}') {
        astroExprDepth = Math.max(0, astroExprDepth - 1);
        while (astroElements.length && astroElements[astroElements.length - 1].openDepth > astroExprDepth) {
          astroElements.pop();
        }
        astroRegexAllowed = false;
        astroAfterDot = false;
        i++;
        continue;
      }
      if (ch === '<') {
        if (code[i + 1] === '/') {
          const fragClose = /^<\/\s*>/.exec(code.slice(i, i + 16));
          if (fragClose && astroElements.length) {
            popAstroElement('');
            i += fragClose[0].length;
            astroRegexAllowed = false;
            astroAfterDot = false;
            continue;
          }
          const tagClose = /^<\/([a-zA-Z][a-zA-Z0-9:.-]*)\s*>/.exec(code.slice(i, i + 128));
          if (tagClose && astroElements.length) {
            popAstroElement(tagClose[1]);
            i += tagClose[0].length;
            astroRegexAllowed = false;
            astroAfterDot = false;
            continue;
          }
        }
        if (astroRegexAllowed && code[i + 1] === '>') {
          astroElements.push({ name: '', openDepth: astroExprDepth });
          i += 2;
          astroRegexAllowed = false;
          astroAfterDot = false;
          continue;
        }
        if (!astroRegexAllowed || !/[a-zA-Z]/.test(code[i + 1] ?? '')) {
          if (code[i + 1] === '<') i++;
          astroRegexAllowed = true;
          astroAfterDot = false;
          i++;
          continue;
        }
        // Valid JSX opening tag inside expression: fall through to tag scanner below.
      } else {
        if (/[a-zA-Z0-9_$]/.test(ch)) {
          let end = i + 1;
          while (end < code.length && /[a-zA-Z0-9_$]/.test(code[end])) end++;
          astroRegexAllowed = !astroAfterDot && REGEX_PREFIX_KEYWORDS.has(code.slice(i, end));
          astroAfterDot = false;
          i = end;
          continue;
        }
        if ((ch === '+' && code[i + 1] === '+') || (ch === '-' && code[i + 1] === '-')) {
          i += 2;
          astroRegexAllowed = false;
          astroAfterDot = false;
          continue;
        }
        astroAfterDot = ch === '.';
        astroRegexAllowed = /[([,;?:=!&|^~+\-*%<>]/.test(ch);
        i++;
        continue;
      }
    } else if (isAstro) {
      if (ch === '{') {
        astroExprDepth++;
        astroRegexAllowed = true;
        astroAfterDot = false;
        i++;
        continue;
      }
      if (ch === '}' && astroExprDepth > 0) {
        astroExprDepth = Math.max(0, astroExprDepth - 1);
        while (astroElements.length && astroElements[astroElements.length - 1].openDepth > astroExprDepth) {
          astroElements.pop();
        }
        astroRegexAllowed = false;
        astroAfterDot = false;
        i++;
        continue;
      }
      if (ch === '<' && astroExprDepth > 0) {
        if (code[i + 1] === '>') {
          astroElements.push({ name: '', openDepth: astroExprDepth });
          i += 2;
          astroRegexAllowed = false;
          astroAfterDot = false;
          continue;
        }
        if (code[i + 1] === '/') {
          const fragClose = /^<\/\s*>/.exec(code.slice(i, i + 16));
          if (fragClose) {
            popAstroElement('');
            i += fragClose[0].length;
            astroRegexAllowed = false;
            astroAfterDot = false;
            continue;
          }
          const tagClose = /^<\/([a-zA-Z][a-zA-Z0-9:.-]*)\s*>/.exec(code.slice(i, i + 128));
          if (tagClose) {
            popAstroElement(tagClose[1]);
            i += tagClose[0].length;
            astroRegexAllowed = false;
            astroAfterDot = false;
            continue;
          }
        }
      }
    }

    if (ch !== '<') {
      i++;
      continue;
    }

    // HTML comments
    if (code.startsWith('<!--', i)) {
      const close = code.indexOf('-->', i + 4);
      i = close === -1 ? code.length : close + 3;
      continue;
    }

    // CDATA sections
    if (code.startsWith('<![CDATA[', i)) {
      const close = code.indexOf(']]>', i + 9);
      i = close === -1 ? code.length : close + 3;
      continue;
    }

    // DOCTYPE, declarations, processing instructions, and closing tags
    const next = code[i + 1];
    if (next === '!' || next === '?' || next === '/') {
      const close = code.indexOf('>', i + 2);
      i = close === -1 ? code.length : close + 1;
      continue;
    }

    if (!next || !/[a-zA-Z]/.test(next)) {
      i++;
      continue;
    }

    let nameEnd = i + 2;
    while (nameEnd < code.length && /[a-zA-Z0-9.-]/.test(code[nameEnd])) {
      nameEnd++;
    }
    const baseName = code.slice(i + 1, nameEnd);

    // `<svelte:head>` and other namespaced tags: never insert an attribute after the prefix.
    let fullName = baseName;
    let isNamespaced = false;
    if (code[nameEnd] === ':') {
      isNamespaced = true;
      nameEnd++;
      while (nameEnd < code.length && /[a-zA-Z0-9._:-]/.test(code[nameEnd])) {
        nameEnd++;
      }
      fullName = code.slice(i + 1, nameEnd);
    }

    // Require a valid tag-name boundary (`[\s/>]`) so `a<foo_bar` or `a<b(c)` is never treated as a tag.
    const afterName = code[nameEnd];
    if (!afterName || !/[\s/>]/.test(afterName)) {
      if (isAstro && astroExprDepth > 0) astroRegexAllowed = true;
      i++;
      continue;
    }

    // Scan opening tag attributes respecting quotes and `{...}` expressions.
    let j = nameEnd;
    let closed = false;
    let selfClosing = false;
    let alreadyStamped = false;
    while (j < code.length) {
      while (j < code.length && /\s/.test(code[j])) j++;
      if (j >= code.length) break;

      if (code[j] === '>') {
        j++;
        closed = true;
        break;
      }
      if (code[j] === '/' && code[j + 1] === '>') {
        j += 2;
        selfClosing = true;
        closed = true;
        break;
      }
      if (code[j] === '{') {
        const end = skipBraceExpr(code, j);
        if (end < 0) break;
        j = end;
        continue;
      }
      if (!/[a-zA-Z_:@#$]/.test(code[j])) {
        break;
      }
      const attrStart = j;
      while (j < code.length && !/[\s=/>"'<{}]/.test(code[j])) j++;
      const attrName = code.slice(attrStart, j);
      if (attrName === sourceAttribute) alreadyStamped = true;

      while (j < code.length && /\s/.test(code[j])) j++;
      if (code[j] === '=') {
        j++;
        while (j < code.length && /\s/.test(code[j])) j++;
        const q = code[j];
        if (q === '"' || q === "'") {
          let closeQ = -1;
          if (isSvelte) {
            for (let k = j + 1; k < code.length;) {
              if (code[k] === '{') {
                const end = skipBraceExpr(code, k);
                if (end < 0) break;
                k = end;
                continue;
              }
              if (code[k] === q) {
                closeQ = k;
                break;
              }
              k++;
            }
          } else {
            closeQ = code.indexOf(q, j + 1);
          }
          if (closeQ === -1) break;
          j = closeQ + 1;
        } else if (q === '{') {
          const end = skipBraceExpr(code, j);
          if (end < 0) break;
          j = end;
        } else if (q === '`') {
          const end = skipTemplateString(code, j);
          if (end < 0) break;
          j = end;
        } else {
          while (
            j < code.length &&
            !/[\s>"'`=]/.test(code[j]) &&
            !(code[j] === '/' && code[j + 1] === '>')
          ) {
            j++;
          }
        }
      }
    }

    if (!closed) {
      if (isAstro && astroExprDepth > 0) astroRegexAllowed = true;
      i++;
      continue;
    }

    const lowerFull = fullName.toLowerCase();
    // Not stamped: non-visual/scaffolding tags, namespaced tags, and component tags (`<PlanCard>`, `<Card.Header>`).
    const shouldStamp =
      !isNamespaced &&
      !alreadyStamped &&
      !SKIP_STAMP_TAGS.has(lowerFull) &&
      !/^[A-Z]/.test(baseName) &&
      !baseName.includes('.');

    if (shouldStamp) {
      const { line: tagLine, col } = positionAt(i);
      insertions.push({
        pos: nameEnd,
        text: ` ${sourceAttribute}="${filepath}:${tagLine}:${col}"`,
      });
    }

    if (isAstro && astroExprDepth > 0) {
      if (!selfClosing && !ASTRO_VOID_TAGS.has(lowerFull) && !RAW_TEXT_TAGS.has(lowerFull)) {
        astroElements.push({ name: fullName, openDepth: astroExprDepth });
      }
      astroRegexAllowed = false;
    }

    i = j;

    // Document metadata / raw-text elements: skip inner content up to the matching closing tag.
    if (!selfClosing && RAW_TEXT_TAGS.has(lowerFull)) {
      const closePattern = new RegExp(`</${lowerFull.replace(':', '\\:')}\\s*>`, 'gi');
      closePattern.lastIndex = i;
      const closeMatch = closePattern.exec(code);
      i = closeMatch ? closeMatch.index + closeMatch[0].length : code.length;
    }
  }

  if (insertions.length === 0) return code;

  let out = '';
  let last = 0;
  for (const ins of insertions) {
    out += code.slice(last, ins.pos) + ins.text;
    last = ins.pos;
  }
  return out + code.slice(last);
}
