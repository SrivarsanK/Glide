function isJsonWhitespace(ch: string | undefined): boolean {
  return ch === ' ' || ch === '\t' || ch === '\r' || ch === '\n';
}

/** Parse JSONC (line/block comments and valid trailing commas) while rejecting malformed syntax. */
export function parseJsonc(raw: string): unknown {
  const input = raw.startsWith('\uFEFF') ? raw.slice(1) : raw;
  let stripped = '';
  let inString = false;
  for (let i = 0; i < input.length; i++) {
    const ch = input[i];
    if (inString) {
      stripped += ch;
      if (ch === '\\' && i + 1 < input.length) {
        stripped += input[++i];
      } else if (ch === '"') {
        inString = false;
      }
      continue;
    }
    if (ch === '"') {
      inString = true;
      stripped += ch;
      continue;
    }
    const next = input[i + 1];
    if (ch === '/' && next === '/') {
      i += 2;
      while (i < input.length && input[i] !== '\n' && input[i] !== '\r') i++;
      stripped += ' ';
      if (i < input.length) stripped += input[i];
      continue;
    }
    if (ch === '/' && next === '*') {
      const end = input.indexOf('*/', i + 2);
      if (end === -1) throw new SyntaxError('Unterminated block comment');
      stripped += ' ';
      i = end + 1;
      continue;
    }
    stripped += ch;
  }

  let normalized = '';
  inString = false;
  let prevNonWs = '';
  for (let i = 0; i < stripped.length; i++) {
    const ch = stripped[i];
    if (inString) {
      normalized += ch;
      if (ch === '\\' && i + 1 < stripped.length) {
        normalized += stripped[++i];
      } else if (ch === '"') {
        inString = false;
        prevNonWs = '"';
      }
      continue;
    }
    if (ch === '"') {
      inString = true;
      normalized += ch;
      continue;
    }
    if (ch === ',' && prevNonWs !== '' && !'{[,:'.includes(prevNonWs)) {
      let lookahead = i + 1;
      while (lookahead < stripped.length && isJsonWhitespace(stripped[lookahead])) lookahead++;
      const nextToken = stripped[lookahead];
      if (nextToken === '}' || nextToken === ']') continue;
    }
    normalized += ch;
    if (!isJsonWhitespace(ch)) prevNonWs = ch;
  }
  return JSON.parse(normalized);
}
