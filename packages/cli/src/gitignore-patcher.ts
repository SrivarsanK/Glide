/**
 * Pure `.gitignore` matcher and idempotent patcher for `glide-components.json`.
 */

export type GitignorePatchResult =
  | { status: 'updated'; content: string }
  | { status: 'already-ignored' };

const REGISTRY_FILE = 'glide-components.json';

type GlobToken =
  | { kind: 'star' }
  | { kind: 'any' }
  | { kind: 'lit'; ch: string }
  | { kind: 'class'; negate: boolean; ranges: Array<[string, string]> };

function parseGlobTokens(pattern: string): GlobToken[] {
  const tokens: GlobToken[] = [];
  let hasUnclosedBracket = false;
  for (let i = 0; i < pattern.length; i++) {
    const ch = pattern[i];
    if (ch === '*') {
      if (tokens[tokens.length - 1]?.kind !== 'star') tokens.push({ kind: 'star' });
    } else if (ch === '?') {
      tokens.push({ kind: 'any' });
    } else if (ch === '\\') {
      tokens.push({ kind: 'lit', ch: i + 1 < pattern.length ? pattern[++i] : '\\' });
    } else if (ch === '[' && !hasUnclosedBracket) {
      let j = i + 1;
      let negate = false;
      if (j < pattern.length && (pattern[j] === '!' || pattern[j] === '^')) {
        negate = true;
        j++;
      }
      const ranges: Array<[string, string]> = [];
      const start = j;
      let closed = false;
      while (j < pattern.length) {
        if (pattern[j] === ']' && j > start) {
          closed = true;
          break;
        }
        const lo = pattern[j] === '\\' && j + 1 < pattern.length ? pattern[++j] : pattern[j];
        if (j + 2 < pattern.length && pattern[j + 1] === '-' && pattern[j + 2] !== ']') {
          j += 2;
          const hi = pattern[j] === '\\' && j + 1 < pattern.length ? pattern[++j] : pattern[j];
          ranges.push([lo, hi]);
        } else {
          ranges.push([lo, lo]);
        }
        j++;
      }
      if (closed) {
        tokens.push({ kind: 'class', negate, ranges });
        i = j;
      } else {
        hasUnclosedBracket = true;
        tokens.push({ kind: 'lit', ch: '[' });
      }
    } else {
      tokens.push({ kind: 'lit', ch });
    }
  }
  return tokens;
}

function tokenMatchesChar(tok: GlobToken, ch: string): boolean {
  if (tok.kind === 'any') return true;
  if (tok.kind === 'lit') return tok.ch === ch;
  if (tok.kind === 'class') {
    const inRange = tok.ranges.some(([lo, hi]) => ch >= lo && ch <= hi);
    return tok.negate ? !inRange : inRange;
  }
  return false;
}

function globMatch(pattern: string, text: string): boolean {
  const tokens = parseGlobTokens(pattern);
  let p = 0;
  let ti = 0;
  let star = -1;
  let match = 0;
  while (ti < text.length) {
    if (p < tokens.length && tokens[p].kind !== 'star' && tokenMatchesChar(tokens[p], text[ti])) {
      p++;
      ti++;
    } else if (p < tokens.length && tokens[p].kind === 'star') {
      star = p++;
      match = ti;
    } else if (star !== -1) {
      p = star + 1;
      ti = ++match;
    } else {
      return false;
    }
  }
  while (p < tokens.length && tokens[p].kind === 'star') p++;
  return p === tokens.length;
}

function stripTrailingUnescapedSpaces(rawLine: string): string {
  let end = rawLine.length;
  while (end > 0 && rawLine[end - 1] === ' ') end--;
  if (end === rawLine.length) return rawLine;
  let backslashes = 0;
  for (let i = end - 1; i >= 0 && rawLine[i] === '\\'; i--) backslashes++;
  return backslashes % 2 === 1 ? rawLine.slice(0, end + 1) : rawLine.slice(0, end);
}

function matchesRootFilename(pattern: string, filename: string): boolean {
  if (!pattern || pattern.endsWith('/')) return false;
  let normalized = pattern.startsWith('/') ? pattern.slice(1) : pattern;
  while (normalized.startsWith('**/')) normalized = normalized.slice(3);
  if (!normalized || normalized.includes('/')) return false;
  return globMatch(normalized, filename);
}

/** Whether a `.gitignore` file currently ignores `glide-components.json` at the project root. */
export function isGlideRegistryIgnored(gitignoreContent: string): boolean {
  let ignored = false;
  for (const rawLine of gitignoreContent.split(/\r?\n/)) {
    const line = stripTrailingUnescapedSpaces(rawLine);
    if (!line || line.trim() === '' || line.startsWith('#')) continue;
    const negated = line.startsWith('!');
    const pattern = negated ? line.slice(1) : line;
    if (matchesRootFilename(pattern, REGISTRY_FILE)) {
      ignored = !negated;
    }
  }
  return ignored;
}

/** Idempotently append `glide-components.json` to `.gitignore` content, preserving line endings. */
export function patchGitignoreContent(gitignoreContent: string | null): GitignorePatchResult {
  if (gitignoreContent !== null && isGlideRegistryIgnored(gitignoreContent)) {
    return { status: 'already-ignored' };
  }
  if (!gitignoreContent || gitignoreContent.length === 0) {
    return { status: 'updated', content: `${REGISTRY_FILE}\n` };
  }
  const eol = gitignoreContent.includes('\r\n') ? '\r\n' : '\n';
  const separator = gitignoreContent.endsWith('\n') ? '' : eol;
  return { status: 'updated', content: `${gitignoreContent}${separator}${REGISTRY_FILE}${eol}` };
}
