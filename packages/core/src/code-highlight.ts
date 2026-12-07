/**
 * Zero-dependency syntax tokenizer and source span helpers for Glide's read-only Code panel (E6).
 *
 * `createCodeHighlighter` is intentionally self-contained with no outer references so
 * `packages/overlay/src/editor-html.ts` can embed it directly via `.toString()`.
 */

export type CodeLanguage = 'tsx' | 'jsx' | 'ts' | 'js' | 'vue' | 'svelte' | 'astro' | 'html' | 'css' | 'text';

export type CodeTokenType = 'plain' | 'comment' | 'string' | 'keyword' | 'tag' | 'attr' | 'number' | 'punctuation';

export interface CodeToken {
  type: CodeTokenType;
  text: string;
}

/** Upper bound for full-file source payloads streamed to the editor's read-only Code panel. */
export const CODE_PANEL_MAX_BYTES = 512 * 1024;

export function detectCodeLanguage(filePath: string): CodeLanguage {
  const lower = String(filePath || '').toLowerCase();
  if (lower.endsWith('.tsx')) return 'tsx';
  if (lower.endsWith('.jsx')) return 'jsx';
  if (lower.endsWith('.ts') || lower.endsWith('.mts') || lower.endsWith('.cts')) return 'ts';
  if (lower.endsWith('.js') || lower.endsWith('.mjs') || lower.endsWith('.cjs')) return 'js';
  if (lower.endsWith('.vue')) return 'vue';
  if (lower.endsWith('.svelte')) return 'svelte';
  if (lower.endsWith('.astro')) return 'astro';
  if (lower.endsWith('.html') || lower.endsWith('.htm') || lower.endsWith('.svg')) return 'html';
  if (lower.endsWith('.css') || lower.endsWith('.scss') || lower.endsWith('.less')) return 'css';
  return 'text';
}

/** Convert a 0-based string offset into 1-based line and column numbers (LF and CRLF safe). */
export function offsetToLineColumn(code: string, offset: number): { line: number; column: number } {
  const clamped = Math.max(0, Math.min(code.length, offset));
  let line = 1;
  let lineStart = 0;
  for (let i = 0; i < clamped; i++) {
    if (code.charCodeAt(i) === 10) {
      line++;
      lineStart = i + 1;
    }
  }
  return { line, column: clamped - lineStart + 1 };
}

/**
 * Self-contained syntax tokenizer embedded into the editor page and tested in Vitest.
 * Guarantee: concatenating every token's `text` on a line reproduces the exact input line.
 */
export function createCodeHighlighter() {
  const KEYWORDS = new Set([
    'import', 'export', 'from', 'default', 'const', 'let', 'var', 'function', 'return',
    'if', 'else', 'for', 'while', 'do', 'switch', 'case', 'break', 'continue', 'try',
    'catch', 'finally', 'throw', 'new', 'async', 'await', 'type', 'interface', 'extends',
    'implements', 'class', 'true', 'false', 'null', 'undefined', 'as', 'typeof', 'keyof',
    'readonly', 'void', 'in', 'of', 'instanceof', 'satisfies', 'enum', 'namespace',
  ]);
  const BACKTICK = String.fromCharCode(96);

  function pushToken(list: CodeToken[], type: CodeTokenType, text: string) {
    if (!text) return;
    const prev = list.length ? list[list.length - 1] : null;
    if (prev && prev.type === type) {
      prev.text += text;
    } else {
      list.push({ type, text });
    }
  }

  function tokenizeLines(code: string, language?: string): CodeToken[][] {
    const lang = language || 'tsx';
    const isCss = lang === 'css';
    const isMarkup = lang === 'tsx' || lang === 'jsx' || lang === 'html' || lang === 'vue' || lang === 'svelte' || lang === 'astro';
    const hasJs = lang !== 'html' && lang !== 'css' && lang !== 'text';
    const rawLines = String(code || '').replace(/\r\n/g, '\n').replace(/\r/g, '\n').split('\n');
    const result: CodeToken[][] = [];

    let inBlockComment = false;
    let inHtmlComment = false;
    let inTemplateString = false;
    let inTag = false;
    let tagBraceDepth = 0;

    for (let li = 0; li < rawLines.length; li++) {
      const line = rawLines[li];
      const tokens: CodeToken[] = [];
      let i = 0;
      const n = line.length;

      while (i < n) {
        if (inBlockComment) {
          const end = line.indexOf('*/', i);
          if (end === -1) {
            pushToken(tokens, 'comment', line.slice(i));
            i = n;
          } else {
            pushToken(tokens, 'comment', line.slice(i, end + 2));
            i = end + 2;
            inBlockComment = false;
          }
          continue;
        }

        if (inHtmlComment) {
          const end = line.indexOf('-->', i);
          if (end === -1) {
            pushToken(tokens, 'comment', line.slice(i));
            i = n;
          } else {
            pushToken(tokens, 'comment', line.slice(i, end + 3));
            i = end + 3;
            inHtmlComment = false;
          }
          continue;
        }

        if (inTemplateString) {
          let j = i;
          while (j < n) {
            if (line[j] === '\\' && j + 1 < n) {
              j += 2;
              continue;
            }
            if (line[j] === BACKTICK) {
              j++;
              inTemplateString = false;
              break;
            }
            j++;
          }
          pushToken(tokens, 'string', line.slice(i, j));
          i = j;
          continue;
        }

        const ch = line[i];
        const next = i + 1 < n ? line[i + 1] : '';

        // Comments
        if ((hasJs || isCss) && ch === '/' && next === '*') {
          inBlockComment = true;
          const end = line.indexOf('*/', i + 2);
          if (end === -1) {
            pushToken(tokens, 'comment', line.slice(i));
            i = n;
          } else {
            pushToken(tokens, 'comment', line.slice(i, end + 2));
            i = end + 2;
            inBlockComment = false;
          }
          continue;
        }
        if (hasJs && ch === '/' && next === '/' && (!inTag || tagBraceDepth > 0)) {
          pushToken(tokens, 'comment', line.slice(i));
          i = n;
          continue;
        }
        if (isMarkup && ch === '<' && line.slice(i, i + 4) === '<!--') {
          inHtmlComment = true;
          const end = line.indexOf('-->', i + 4);
          if (end === -1) {
            pushToken(tokens, 'comment', line.slice(i));
            i = n;
          } else {
            pushToken(tokens, 'comment', line.slice(i, end + 3));
            i = end + 3;
            inHtmlComment = false;
          }
          continue;
        }

        // Quoted strings and single/multi-line template strings
        if (ch === '"' || ch === "'" || (hasJs && ch === BACKTICK)) {
          const quote = ch;
          let j = i + 1;
          let closed = false;
          while (j < n) {
            if (line[j] === '\\' && j + 1 < n) {
              j += 2;
              continue;
            }
            if (line[j] === quote) {
              j++;
              closed = true;
              break;
            }
            j++;
          }
          if (quote === BACKTICK && !closed) inTemplateString = true;
          pushToken(tokens, 'string', line.slice(i, j));
          i = j;
          continue;
        }

        // Inside an opening/closing tag header
        if (inTag) {
          if (ch === '{') {
            tagBraceDepth++;
            pushToken(tokens, 'punctuation', ch);
            i++;
            continue;
          }
          if (ch === '}' && tagBraceDepth > 0) {
            tagBraceDepth--;
            pushToken(tokens, 'punctuation', ch);
            i++;
            continue;
          }
          if (tagBraceDepth === 0) {
            if (ch === '/' && next === '>') {
              pushToken(tokens, 'punctuation', '/>');
              inTag = false;
              i += 2;
              continue;
            }
            if (ch === '>') {
              pushToken(tokens, 'punctuation', '>');
              inTag = false;
              i++;
              continue;
            }
            if (/[A-Za-z_@:#-]/.test(ch)) {
              let j = i + 1;
              while (j < n && /[A-Za-z0-9_.:@-]/.test(line[j])) j++;
              pushToken(tokens, 'attr', line.slice(i, j));
              i = j;
              continue;
            }
            if (ch === '=') {
              pushToken(tokens, 'punctuation', '=');
              i++;
              continue;
            }
            pushToken(tokens, 'plain', ch);
            i++;
            continue;
          }
        }

        // Tag start (<div, </div, <>, </>)
        if (isMarkup && ch === '<') {
          if (next === '>') {
            pushToken(tokens, 'punctuation', '<>');
            i += 2;
            continue;
          }
          if (next === '/' && i + 2 < n && line[i + 2] === '>') {
            pushToken(tokens, 'punctuation', '</>');
            i += 3;
            continue;
          }
          const isClose = next === '/';
          const nameStart = isClose ? i + 2 : i + 1;
          const prevChar = i > 0 ? line[i - 1] : '';
          const afterExpr = !isClose && /[A-Za-z0-9_)\]]/.test(prevChar);
          if (!afterExpr && nameStart < n && /[A-Za-z_]/.test(line[nameStart])) {
            let j = nameStart + 1;
            while (j < n && /[A-Za-z0-9_.:-]/.test(line[j])) j++;
            pushToken(tokens, 'punctuation', isClose ? '</' : '<');
            pushToken(tokens, 'tag', line.slice(nameStart, j));
            inTag = true;
            tagBraceDepth = 0;
            i = j;
            continue;
          }
        }

        // CSS rules & custom properties
        if (isCss) {
          if (ch === '@' && i + 1 < n && /[A-Za-z-]/.test(line[i + 1])) {
            let j = i + 2;
            while (j < n && /[A-Za-z0-9_-]/.test(line[j])) j++;
            pushToken(tokens, 'keyword', line.slice(i, j));
            i = j;
            continue;
          }
          if (ch === '-' && next === '-' && i + 2 < n && /[A-Za-z0-9_-]/.test(line[i + 2])) {
            let j = i + 3;
            while (j < n && /[A-Za-z0-9_-]/.test(line[j])) j++;
            pushToken(tokens, 'attr', line.slice(i, j));
            i = j;
            continue;
          }
          if (ch === '#' && i + 1 < n && /[0-9a-fA-F]/.test(line[i + 1])) {
            let j = i + 2;
            while (j < n && /[0-9a-fA-F]/.test(line[j])) j++;
            pushToken(tokens, 'number', line.slice(i, j));
            i = j;
            continue;
          }
        }

        // Numbers
        if (/[0-9]/.test(ch) && (i === 0 || !/[A-Za-z0-9_$]/.test(line[i - 1]))) {
          let j = i + 1;
          while (j < n && /[0-9.]/.test(line[j])) j++;
          if (isCss || (j < n && /[%a-zA-Z]/.test(line[j]))) {
            const unitMatch = /^(?:px|rem|em|vh|vw|ms|s|deg|%)/.exec(line.slice(j));
            if (unitMatch) j += unitMatch[0].length;
          }
          pushToken(tokens, 'number', line.slice(i, j));
          i = j;
          continue;
        }

        // Identifiers & keywords
        if (/[A-Za-z_$]/.test(ch)) {
          let j = i + 1;
          while (j < n && /[A-Za-z0-9_$-]/.test(line[j])) {
            if (line[j] === '-' && !isCss) break;
            j++;
          }
          const word = line.slice(i, j);
          if (isCss && line.slice(j).trimStart().startsWith(':')) {
            pushToken(tokens, 'attr', word);
          } else if (hasJs && KEYWORDS.has(word)) {
            pushToken(tokens, 'keyword', word);
          } else {
            pushToken(tokens, 'plain', word);
          }
          i = j;
          continue;
        }

        // Punctuation
        if (/[{}()[\];,:?.=<>!+\-/*&|]/.test(ch)) {
          pushToken(tokens, 'punctuation', ch);
          i++;
          continue;
        }

        pushToken(tokens, 'plain', ch);
        i++;
      }

      result.push(tokens);
    }

    return result;
  }

  return { tokenizeLines };
}
