/**
 * Zero-dependency syntax tokenizer and source span helpers for Glide's read-only Code panel (E6).
 *
 * `createCodeHighlighter` is intentionally self-contained with no outer references so
 * `packages/overlay/src/editor-html.ts` can embed it directly via `.toString()`.
 */

export type CodeLanguage = 'tsx' | 'jsx' | 'ts' | 'js' | 'vue' | 'svelte' | 'astro' | 'html' | 'css' | 'json' | 'yaml' | 'toml' | 'mdx' | 'text';

type CodeTokenType = 'plain' | 'comment' | 'string' | 'keyword' | 'tag' | 'attr' | 'number' | 'punctuation';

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
  if (lower.endsWith('.json') || lower.endsWith('.jsonc')) return 'json';
  if (lower.endsWith('.yml') || lower.endsWith('.yaml')) return 'yaml';
  if (lower.endsWith('.toml')) return 'toml';
  if (lower.endsWith('.mdx')) return 'mdx';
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

/** Build an O(n) newline offset table for O(log lines) offset-to-position and O(1) position-to-offset lookups. */
export function createLineIndex(code: string): {
  position(offset: number): { line: number; column: number };
  offsetAt(line: number, column: number): number;
} {
  const starts = [0];
  for (let i = 0; i < code.length; i++) {
    if (code.charCodeAt(i) === 10) starts.push(i + 1);
  }
  return {
    position(offset: number) {
      const clamped = Math.max(0, Math.min(code.length, offset));
      let lo = 0;
      let hi = starts.length - 1;
      while (lo < hi) {
        const mid = (lo + hi + 1) >> 1;
        if (starts[mid] <= clamped) lo = mid;
        else hi = mid - 1;
      }
      return { line: lo + 1, column: clamped - starts[lo] + 1 };
    },
    offsetAt(line: number, column: number) {
      if (!Number.isInteger(line) || !Number.isInteger(column) || line < 1 || line > starts.length || column < 1) return -1;
      const start = starts[line - 1];
      const end = line < starts.length ? starts[line] - 1 : code.length;
      const offset = start + column - 1;
      return offset <= end ? offset : -1;
    },
  };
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
  const STRING_START_KEYWORDS = new Set([
    'return', 'case', 'typeof', 'from', 'import', 'in', 'of', 'as', 'default',
    'throw', 'await', 'else', 'yield', 'delete', 'void', 'instanceof', 'keyof',
    'extends', 'satisfies',
  ]);
  const WORD_CHAR = /[\p{L}\p{M}\p{N}_$]/u;
  const CONTRACTION_SUFFIX = /^(?:re|ve|ll|s|t|d|m)(?![\p{L}\p{M}\p{N}_$'])/u;
  const prevChar = (text: string, index: number) => {
    if (index <= 0) return { start: 0, char: '' };
    const low = text.charCodeAt(index - 1);
    const high = index >= 2 ? text.charCodeAt(index - 2) : 0;
    const start = low >= 0xdc00 && low <= 0xdfff && high >= 0xd800 && high <= 0xdbff ? index - 2 : index - 1;
    return { start, char: text.slice(start, index) };
  };
  const BACKTICK = String.fromCharCode(96);
  const JSON_VALUE = /true\b|false\b|null\b|-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[Ee][+-]?\d+)?/y;
  const YAML_BLOCK_SCALAR = /[|>](?:[+-][1-9]?|[1-9][+-]?)?/y;
  const YAML_KEYWORD = /(?:true|True|TRUE|false|False|FALSE|null|Null|NULL|~)/y;
  const YAML_NUMBER = /(?:0x[0-9a-fA-F]+|0o[0-7]+|[+-]?\.(?:inf|Inf|INF)|\.(?:nan|NaN|NAN)|[+-]?(?:\.\d+|\d+(?:\.\d*)?)(?:[eE][+-]?\d+)?)/y;

  function pushToken(list: CodeToken[], type: CodeTokenType, text: string) {
    if (!text) return;
    const prev = list.length ? list[list.length - 1] : null;
    if (prev && prev.type === type) {
      prev.text += text;
    } else {
      list.push({ type, text });
    }
  }

  function skipSpaces(line: string, idx: number): number {
    let j = idx;
    const n = line.length;
    while (j < n && (line[j] === ' ' || line[j] === '\t')) j++;
    return j;
  }

  function isYamlSep(line: string, idx: number, inFlow: boolean): boolean {
    if (idx >= line.length) return true;
    const ch = line[idx];
    return ch === ' ' || ch === '\t' || (inFlow && '[]{},'.includes(ch));
  }

  function isYamlScalarEnd(line: string, idx: number, inFlow: boolean): boolean {
    const j = skipSpaces(line, idx);
    if (j === line.length) return true;
    if (line[j] === '#' && j > idx) return true;
    return inFlow && (line[j] === ',' || line[j] === ']' || line[j] === '}');
  }

  function matchYamlAtom(line: string, start: number, re: RegExp, inFlow: boolean): string | null {
    re.lastIndex = start;
    const match = re.exec(line);
    if (match && isYamlScalarEnd(line, start + match[0].length, inFlow)) return match[0];
    return null;
  }

  function emitYamlKey(tokens: CodeToken[], line: string, start: number, keyEnd: number, colonAt: number): void {
    pushToken(tokens, 'attr', line.slice(start, keyEnd));
    pushToken(tokens, 'plain', line.slice(keyEnd, colonAt));
    pushToken(tokens, 'punctuation', ':');
  }

  function scanYamlQuote(line: string, start: number, quote: string): { end: number; closed: boolean } {
    let j = start;
    const n = line.length;
    while (j < n) {
      if (quote === '"' && line[j] === '\\' && j + 1 < n) {
        j += 2;
        continue;
      }
      if (quote === "'" && line[j] === "'" && j + 1 < n && line[j + 1] === "'") {
        j += 2;
        continue;
      }
      if (line[j] === quote) return { end: j + 1, closed: true };
      j++;
    }
    return { end: n, closed: false };
  }

  // Linear key scan bounded to the current flow entry so pathological lines never go quadratic.
  // Allows embedded # (without preceding whitespace) and : (without following separator).
  function findYamlKeyEnd(line: string, start: number, inFlow: boolean): { keyEnd: number; colonAt: number } | null {
    const n = line.length;
    const first = line[start];
    if (' \t#"\'[]{},|>&*!%@'.includes(first) || first === BACKTICK) return null;
    if ((first === '?' || first === ':' || first === '-') && isYamlSep(line, start + 1, inFlow)) return null;

    let keyEnd = start;
    for (let j = start; j < n; j++) {
      const ch = line[j];
      if (ch === '#' && j > start && (line[j - 1] === ' ' || line[j - 1] === '\t')) return null;
      if (ch === '[' || ch === ']' || ch === '{' || ch === '}' || (inFlow && ch === ',')) return null;
      if (ch === ':' && isYamlSep(line, j + 1, inFlow)) {
        return { keyEnd, colonAt: j };
      }
      if (ch !== ' ' && ch !== '\t') keyEnd = j + 1;
    }
    return null;
  }

  function tokenizeYamlLines(lines: string[]): CodeToken[][] {
    const result: CodeToken[][] = [];
    const containers: string[] = [];
    let quote: string | null = null;
    let blockScalar: { min: number; content: number | null } | null = null;
    let plainScalarIndent: number | null = null;
    let pendingBlockIndent: number | null = null;
    let expect: 'key' | 'value' | null = null;

    for (const line of lines) {
      const tokens: CodeToken[] = [];
      const n = line.length;
      let i = 0;
      let blockIndent = -1;
      let lineIndent = 0;
      while (lineIndent < n && line[lineIndent] === ' ') lineIndent++;
      const isBlank = line.trim().length === 0;
      const isDocEdge = lineIndent === 0 && /^(?:---|\.\.\.)(?=[ \t]|$)/.test(line);

      if (blockScalar !== null) {
        if (isBlank) {
          pushToken(tokens, 'plain', line);
          result.push(tokens);
          continue;
        }
        const required = blockScalar.content ?? blockScalar.min;
        if (!isDocEdge && lineIndent >= required) {
          if (blockScalar.content === null) blockScalar.content = lineIndent;
          pushToken(tokens, 'string', line);
          result.push(tokens);
          continue;
        }
        blockScalar = null;
      }

      if (plainScalarIndent !== null) {
        if (isBlank) {
          pushToken(tokens, 'plain', line);
          result.push(tokens);
          continue;
        }
        if (!isDocEdge && lineIndent > plainScalarIndent && line[lineIndent] !== '#') {
          let j = lineIndent;
          while (j < n) {
            if (line[j] === '#' && (line[j - 1] === ' ' || line[j - 1] === '\t')) break;
            j++;
          }
          pushToken(tokens, 'plain', line.slice(0, j));
          if (j < n) {
            pushToken(tokens, 'comment', line.slice(j));
            plainScalarIndent = null;
          }
          result.push(tokens);
          continue;
        }
        plainScalarIndent = null;
      }

      if (quote !== null) {
        const span = scanYamlQuote(line, 0, quote);
        pushToken(tokens, 'string', line.slice(0, span.end));
        if (!span.closed) {
          result.push(tokens);
          continue;
        }
        quote = null;
        expect = null;
        i = span.end;
      } else {
        const docMarker = /^(---|\.\.\.)(?=[ \t]|$)/.exec(line);
        if (docMarker) {
          containers.length = 0;
          pendingBlockIndent = null;
          pushToken(tokens, 'punctuation', docMarker[1]);
          i = docMarker[1].length;
          expect = docMarker[1] === '---' ? 'key' : null;
        } else if (containers.length === 0) {
          expect = 'key';
        }
      }

      const hasColon = line.indexOf(':', i) !== -1;
      while (i < n) {
        const ch = line[i];
        const inFlow = containers.length > 0;

        if (ch === ' ' || ch === '\t') {
          const end = skipSpaces(line, i + 1);
          pushToken(tokens, 'plain', line.slice(i, end));
          i = end;
          continue;
        }

        if (ch === '#' && (i === 0 || line[i - 1] === ' ' || line[i - 1] === '\t')) {
          pushToken(tokens, 'comment', line.slice(i));
          break;
        }

        if (expect !== null && (ch === '&' || ch === '!')) {
          let j = i + 1;
          if (ch === '!' && line[j] === '<') {
            const close = line.indexOf('>', j + 1);
            j = close === -1 ? n : close + 1;
          } else {
            while (j < n && !isYamlSep(line, j, inFlow)) j++;
          }
          pushToken(tokens, 'plain', line.slice(i, j));
          i = j;
          continue;
        }

        if (expect !== null && (ch === '"' || ch === "'")) {
          const span = scanYamlQuote(line, i + 1, ch);
          const colonAt = skipSpaces(line, span.end);
          // YAML 1.2 flow mappings allow adjacent colon after quoted keys ({"a":1}).
          const isKey = span.closed && expect === 'key' && colonAt < n && line[colonAt] === ':' &&
            (inFlow || isYamlSep(line, colonAt + 1, false));
          if (isKey) {
            if (!inFlow) blockIndent = i;
            emitYamlKey(tokens, line, i, span.end, colonAt);
            expect = 'value';
            i = colonAt + 1;
            continue;
          }
          pushToken(tokens, 'string', line.slice(i, span.end));
          if (!span.closed) quote = ch;
          expect = null;
          i = span.end;
          continue;
        }

        if (!inFlow && expect === 'key' && ch === '-' && isYamlSep(line, i + 1, false)) {
          blockIndent = i;
          pushToken(tokens, 'punctuation', '-');
          i++;
          continue;
        }

        if (expect !== null && (ch === '{' || ch === '[')) {
          pushToken(tokens, 'punctuation', ch);
          containers.push(ch);
          expect = 'key';
          i++;
          continue;
        }

        if (inFlow && (ch === '}' || ch === ']' || ch === ',')) {
          pushToken(tokens, 'punctuation', ch);
          if (ch === '}' || ch === ']') {
            containers.pop();
            expect = null;
          } else {
            expect = 'key';
          }
          i++;
          continue;
        }

        if (!inFlow && expect !== null && (ch === '|' || ch === '>')) {
          const header = matchYamlAtom(line, i, YAML_BLOCK_SCALAR, false);
          if (header) {
            pushToken(tokens, 'punctuation', header);
            let baseIndent = -1;
            if (blockIndent >= 0) baseIndent = blockIndent;
            else if (pendingBlockIndent !== null && lineIndent > pendingBlockIndent) baseIndent = pendingBlockIndent;
            else if (lineIndent > 0) baseIndent = lineIndent - 1;
            const digitMatch = /[1-9]/.exec(header);
            if (digitMatch) {
              const explicit = (baseIndent >= 0 ? baseIndent : 0) + Number(digitMatch[0]);
              blockScalar = { min: explicit, content: explicit };
            } else {
              blockScalar = { min: baseIndent + 1, content: null };
            }
            expect = null;
            i += header.length;
            continue;
          }
        }

        if (expect === 'key' && hasColon) {
          const key = findYamlKeyEnd(line, i, inFlow);
          if (key) {
            if (!inFlow) blockIndent = i;
            emitYamlKey(tokens, line, i, key.keyEnd, key.colonAt);
            expect = 'value';
            i = key.colonAt + 1;
            continue;
          }
        }

        if (ch === ':' && isYamlSep(line, i + 1, inFlow)) {
          if (!inFlow && blockIndent < 0) blockIndent = i;
          pushToken(tokens, 'punctuation', ':');
          expect = 'value';
          i++;
          continue;
        }

        if (expect !== null) {
          const kw = matchYamlAtom(line, i, YAML_KEYWORD, inFlow);
          if (kw) {
            pushToken(tokens, 'keyword', kw);
            expect = null;
            i += kw.length;
            continue;
          }
          const num = matchYamlAtom(line, i, YAML_NUMBER, inFlow);
          if (num) {
            pushToken(tokens, 'number', num);
            expect = null;
            i += num.length;
            continue;
          }
        }

        let j = i + 1;
        while (j < n) {
          const c = line[j];
          if (c === '#' && (line[j - 1] === ' ' || line[j - 1] === '\t')) break;
          if (inFlow && (c === ',' || c === ']' || c === '}')) break;
          j++;
        }
        pushToken(tokens, 'plain', line.slice(i, j));
        if (!inFlow && expect !== null && j === n) {
          plainScalarIndent = blockIndent >= 0 ? blockIndent : lineIndent;
        }
        expect = null;
        i = j;
      }

      if (containers.length === 0 && quote === null && blockScalar === null && plainScalarIndent === null) {
        if (blockIndent >= 0 && expect !== null) {
          pendingBlockIndent = blockIndent;
        } else if (expect === null || (pendingBlockIndent !== null && !isBlank && line[lineIndent] !== '#' && lineIndent <= pendingBlockIndent)) {
          pendingBlockIndent = null;
        }
      } else {
        pendingBlockIndent = null;
      }

      result.push(tokens);
    }

    return result;
  }

  function scanTomlString(line: string, start: number, delimiter: string): number {
    for (let i = start; i < line.length; i++) {
      if (delimiter[0] === '"' && line[i] === '\\') {
        i++;
      } else if (line.startsWith(delimiter, i)) {
        let end = i + delimiter.length;
        // Multiline strings may end with one or two quotes before the closing delimiter.
        if (delimiter.length === 3) {
          while (end < i + 5 && line[end] === delimiter[0]) end++;
        }
        return end;
      }
    }
    return -1;
  }

  function tokenizeTomlLines(lines: string[]): CodeToken[][] {
    const keyPart = /(?:[A-Za-z0-9_-]+|"(?:[^"\\]|\\.)*"|'[^']*')/.source;
    const keyPath = keyPart + '(?:' + /[ \t]*\.[ \t]*/.source + keyPart + ')*';
    const key = new RegExp(keyPath + /(?=[ \t]*=)/.source, 'y');
    const header = new RegExp(
      /(\[\[?)([ \t]*)/.source + '(' + keyPath + ')' + /([ \t]*)(\]\]?)(?=[ \t]*(?:#|$))/.source,
      'y',
    );
    const digits = /\d(?:_?\d)*/.source;
    const decimal = /[+-]?(?:0|[1-9](?:_?\d)*)/.source + '(?:\\.' + digits + ')?(?:[eE][+-]?' + digits + ')?';
    const time = /\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?/.source;
    const dateTime = /\d{4}-\d{2}-\d{2}/.source + '(?:[Tt ]' + time + /(?:[Zz]|[+-]\d{2}:\d{2})?/.source + ')?';
    const atom = new RegExp(
      '(?:' + dateTime + '|' + time + '|' +
      /0x[\da-fA-F](?:_?[\da-fA-F])*|0o[0-7](?:_?[0-7])*|0b[01](?:_?[01])*/.source + '|' +
      decimal + '|' + /[+-]?(?:inf|nan)|true|false/.source +
      ')' + /(?=[ \t,#\]}]|$)/.source,
      'y',
    );
    const plain = /[^ \t"'#\[\]{},=]+/y;
    const containers: string[] = [];
    let multiline = '';
    let expectKey = false;
    let sawEquals = false;

    return lines.map(line => {
      const tokens: CodeToken[] = [];
      let i = 0;
      if (!multiline && containers.length === 0) {
        expectKey = true;
        sawEquals = false;
        const start = skipSpaces(line, 0);
        header.lastIndex = start;
        const heading = line[start] === '[' ? header.exec(line) : null;
        if (heading && heading[1].length === heading[5].length) {
          pushToken(tokens, 'plain', line.slice(0, start));
          pushToken(tokens, 'punctuation', heading[1]);
          pushToken(tokens, 'plain', heading[2]);
          pushToken(tokens, 'attr', heading[3]);
          pushToken(tokens, 'plain', heading[4]);
          pushToken(tokens, 'punctuation', heading[5]);
          i = header.lastIndex;
          expectKey = false;
        }
      }

      while (i < line.length) {
        const ch = line[i];
        if (!multiline) {
          if (ch === ' ' || ch === '\t') {
            const end = skipSpaces(line, i + 1);
            pushToken(tokens, 'plain', line.slice(i, end));
            i = end;
            continue;
          }
          if (ch === '#') {
            pushToken(tokens, 'comment', line.slice(i));
            break;
          }
          if (expectKey) {
            expectKey = false;
            key.lastIndex = i;
            const match = key.exec(line);
            if (match) {
              pushToken(tokens, 'attr', match[0]);
              i = key.lastIndex;
              continue;
            }
          }
        }

        if (multiline || ch === '"' || ch === "'") {
          const delimiter = multiline || (line[i + 1] === ch && line[i + 2] === ch ? ch + ch + ch : ch);
          const end = scanTomlString(line, multiline ? i : i + delimiter.length, delimiter);
          multiline = end === -1 && delimiter.length === 3 ? delimiter : '';
          const next = end === -1 ? line.length : end;
          pushToken(tokens, 'string', line.slice(i, next));
          i = next;
          continue;
        }

        if ('[]{},='.includes(ch)) {
          if (ch === '=') {
            if (containers.length === 0) sawEquals = true;
            expectKey = false;
          } else if (ch === '[' || ch === '{') {
            if (containers.length > 0 || sawEquals) containers.push(ch);
            expectKey = containers[containers.length - 1] === '{';
          } else if (ch === ']' || ch === '}') {
            const open = ch === ']' ? '[' : '{';
            const match = containers.lastIndexOf(open);
            if (match !== -1) containers.length = match;
            expectKey = false;
          } else if (ch === ',') {
            expectKey = containers[containers.length - 1] === '{';
          }
          pushToken(tokens, 'punctuation', ch);
          i++;
          continue;
        }

        atom.lastIndex = i;
        const value = atom.exec(line)?.[0];
        if (value) {
          pushToken(tokens, value === 'true' || value === 'false' ? 'keyword' : 'number', value);
          i = atom.lastIndex;
        } else {
          plain.lastIndex = i;
          const text = plain.exec(line)?.[0] ?? ch;
          pushToken(tokens, 'plain', text);
          i += text.length;
        }
      }

      return tokens;
    });
  }

  // Index each maximal run once, grouped by Markdown paragraph and delimiter length.
  // Each per-length cursor moves only forward as the tokenizer walks the source.
  function mdxSpanIndex(lines: string[]) {
    type Runs = { starts: number[]; cursor: number };
    const rows: { offset: number; runs: Map<number, Runs> }[] = [];
    const empty = new Map<number, Runs>();
    let paragraph: Map<number, Runs> | null = null;
    let offset = 0;
    for (const line of lines) {
      if (!line.trim() || /^ {0,3}(?:`{3,}[^`]*|~{3,}.*)$/.test(line)) {
        paragraph = null;
      } else {
        for (const match of line.matchAll(/`+/g)) {
          paragraph ??= new Map();
          const length = match[0].length;
          let bucket = paragraph.get(length);
          if (!bucket) {
            bucket = { starts: [], cursor: 0 };
            paragraph.set(length, bucket);
          }
          bucket.starts.push(offset + match.index!);
        }
      }
      rows.push({ offset, runs: paragraph ?? empty });
      offset += line.length + 1;
    }
    return rows;
  }

  function tokenizeLines(code: string, language?: string): CodeToken[][] {
    const lang = language || 'tsx';
    const rawLines = String(code || '').replace(/\r\n/g, '\n').replace(/\r/g, '\n').split('\n');
    if (lang === 'yaml') return tokenizeYamlLines(rawLines);
    if (lang === 'toml') return tokenizeTomlLines(rawLines);
    const isCss = lang === 'css';
    const isJson = lang === 'json';
    const isMdx = lang === 'mdx';
    const isMarkup = isMdx || lang === 'tsx' || lang === 'jsx' || lang === 'html' || lang === 'vue' || lang === 'svelte' || lang === 'astro';
    const hasJs = lang !== 'html' && lang !== 'css' && lang !== 'text';
    const result: CodeToken[][] = [];
    const mdxSpans = isMdx ? mdxSpanIndex(rawLines) : [];

    let inBlockComment = false;
    let inHtmlComment = false;
    let inTemplateString = false;
    let inTag = false;
    let tagBraceDepth = 0;
    const jsonContainers: string[] = [];
    let jsonKey = false;
    let mdxFence: string | null = null;
    let mdxSpanEnd = -1;
    let mdxJsContinuation = false;
    let mdxJsDepth = 0;

    for (let li = 0; li < rawLines.length; li++) {
      const line = rawLines[li];
      const tokens: CodeToken[] = [];
      let i = 0;
      const n = line.length;
      const mdxRow = mdxSpans[li];
      const lineOffset = mdxRow?.offset ?? 0;
      const inMdxSpan = mdxSpanEnd > lineOffset;
      const mdxJsLine = isMdx && !inMdxSpan && !mdxFence &&
        (mdxJsContinuation || (!inTag && !inHtmlComment && /^\s*(?:import|export)\b/.test(line)));
      if (isMdx && !inMdxSpan && !mdxJsLine && !inTag && !inBlockComment && !inHtmlComment && !inTemplateString) {
        const fence = /^ {0,3}(`{3,}|~{3,})(.*)$/.exec(line);
        if (mdxFence || (fence && (fence[1][0] !== '`' || !fence[2].includes('`')))) {
          if (mdxFence && fence && fence[1][0] === mdxFence[0] &&
              fence[1].length >= mdxFence.length && !fence[2].trim()) {
            mdxFence = null;
          } else if (!mdxFence && fence) {
            mdxFence = fence[1];
          }
          pushToken(tokens, 'plain', line);
          result.push(tokens);
          continue;
        }
      }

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

        const mdxProse = isMdx && !mdxJsLine && !inTag;

        // Markdown escapes are literal in prose, but inside a code span even a
        // backslash followed by backticks can be the closing run.
        if (mdxProse && lineOffset + i < mdxSpanEnd) {
          const end = Math.min(n, mdxSpanEnd - lineOffset);
          pushToken(tokens, 'plain', line.slice(i, end));
          i = end;
          continue;
        }
        if (mdxProse && ch === '\\' && /[!-/:-@\[-`{-~]/.test(next)) {
          pushToken(tokens, 'plain', line.slice(i, i + 2));
          i += 2;
          continue;
        }
        if (mdxProse && ch === BACKTICK) {
          let end = i + 1;
          while (line[end] === BACKTICK) end++;
          const length = end - i;
          const bucket = mdxRow.runs.get(length);
          if (bucket) {
            while (bucket.cursor < bucket.starts.length && bucket.starts[bucket.cursor] < lineOffset + end) {
              bucket.cursor++;
            }
            if (bucket.cursor < bucket.starts.length) {
              mdxSpanEnd = bucket.starts[bucket.cursor] + length;
              end = Math.min(n, mdxSpanEnd - lineOffset);
            }
          }
          pushToken(tokens, 'plain', line.slice(i, end));
          i = end;
          continue;
        }

        // Comments
        if ((hasJs || isCss) && !mdxProse && ch === '/' && next === '*') {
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
        if (hasJs && !mdxProse && ch === '/' && next === '/' && (!inTag || tagBraceDepth > 0)) {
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

        // In markup, an apostrophe in text such as Don't is not a string start.
        // It starts a string only when a word that can precede a string comes before it, as in return'x'.
        let textApostrophe = false;
        if (isMarkup && ch === "'" && WORD_CHAR.test(prevChar(line, i).char)) {
          let w = i;
          let wordChar = prevChar(line, w);
          while (w > 0 && WORD_CHAR.test(wordChar.char)) {
            w = wordChar.start;
            wordChar = prevChar(line, w);
          }
          let suffixIsText = CONTRACTION_SUFFIX.test(line.slice(i + 1));
          if (suffixIsText) {
            // A closed string that ends before a code delimiter or the line end is not prose.
            let closing = i + 1;
            while (closing < n) {
              if (line[closing] === '\\' && closing + 1 < n) {
                closing += 2;
                continue;
              }
              if (line[closing] === "'") {
                break;
              }
              closing += 1;
            }
            if (closing < n) {
              const after = line[closing + 1];
              if (after === undefined || /[;),\]}:]/.test(after)) {
                suffixIsText = false;
              }
            }
          }
          textApostrophe = !STRING_START_KEYWORDS.has(line.slice(w, i)) || suffixIsText;
        }

        if (!mdxProse && !textApostrophe && (ch === '"' || (!isJson && (ch === "'" || (hasJs && ch === BACKTICK))))) {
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
          pushToken(tokens, isJson && jsonKey ? 'attr' : 'string', line.slice(i, j));
          if (isJson) jsonKey = false;
          i = j;
          continue;
        }

        if (isJson) {
          JSON_VALUE.lastIndex = i;
          const value = JSON_VALUE.exec(line);
          if (value) {
            pushToken(tokens, /[tfn]/.test(ch) ? 'keyword' : 'number', value[0]);
            i = JSON_VALUE.lastIndex;
            continue;
          }
          if (ch === '{' || ch === '[') jsonContainers.push(ch);
          if (ch === '}' || ch === ']') jsonContainers.pop();
          if (ch === '{' || ch === ',') jsonKey = jsonContainers[jsonContainers.length - 1] === '{';
          if (ch === '[' || ch === ']' || ch === '}' || ch === ':') jsonKey = false;
          pushToken(tokens, /[{}\[\]:,]/.test(ch) ? 'punctuation' : 'plain', ch);
          i++;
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
          if ((mdxProse || !afterExpr) && nameStart < n && /[A-Za-z_]/.test(line[nameStart])) {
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

        if (mdxProse) {
          pushToken(tokens, 'plain', ch);
          i++;
          continue;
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
          if (mdxJsLine && !inTag) {
            if (ch === '{' || ch === '(' || ch === '[') mdxJsDepth++;
            if (ch === '}' || ch === ')' || ch === ']') mdxJsDepth = Math.max(0, mdxJsDepth - 1);
          }
          pushToken(tokens, 'punctuation', ch);
          i++;
          continue;
        }

        pushToken(tokens, 'plain', ch);
        i++;
      }

      if (mdxJsLine) {
        let lastToken: CodeToken | undefined;
        for (let ti = tokens.length - 1; ti >= 0; ti--) {
          const token = tokens[ti];
          if (token.type !== 'comment' && token.text.trim()) {
            lastToken = token;
            break;
          }
        }
        const tail = lastToken?.text.trimEnd() ?? '';
        mdxJsContinuation = mdxJsDepth > 0 || inBlockComment || inTemplateString || inTag ||
          (lastToken?.type === 'punctuation' && /(?:[=,+?:]|=>)$/.test(tail)) ||
          (lastToken?.type === 'keyword' && /^(?:import|export|from|default)$/.test(tail)) ||
          (!tail.endsWith(';') && /^\s*from\s*['"]/.test(rawLines[li + 1] ?? ''));
      }

      result.push(tokens);
    }

    return result;
  }

  return { tokenizeLines };
}
