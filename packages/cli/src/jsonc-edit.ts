/**
 * Comment- and formatting-preserving JSONC insertion helper for `.vscode/mcp.json`.
 */

function skipJsoncString(src: string, start: number): number {
  let i = start + 1;
  while (i < src.length) {
    const ch = src[i];
    if (ch === '\\') { i += 2; continue; }
    if (ch === '"') return i + 1;
    i++;
  }
  return -1;
}

function skipJsoncWsAndComments(src: string, from: number, limit = src.length): number {
  let i = from;
  while (i < limit) {
    const ch = src[i];
    if (ch === ' ' || ch === '\t' || ch === '\r' || ch === '\n') { i++; continue; }
    const next = src[i + 1];
    if (ch === '/' && next === '/') {
      i += 2;
      while (i < limit && src[i] !== '\r' && src[i] !== '\n') i++;
      continue;
    }
    if (ch === '/' && next === '*') {
      const end = src.indexOf('*/', i + 2);
      if (end === -1 || end + 2 > limit) return limit;
      i = end + 2;
      continue;
    }
    break;
  }
  return i;
}

function findJsoncMatchingClose(src: string, openPos: number, limit = src.length): number {
  const openChar = src[openPos];
  const closeChar = openChar === '{' ? '}' : ']';
  let depth = 1;
  let i = openPos + 1;
  while (i < limit) {
    const ch = src[i];
    if (ch === '"') {
      const next = skipJsoncString(src, i);
      if (next < 0) return -1;
      i = next;
      continue;
    }
    const next = src[i + 1];
    if (ch === '/' && next === '/') {
      i += 2;
      while (i < limit && src[i] !== '\r' && src[i] !== '\n') i++;
      continue;
    }
    if (ch === '/' && next === '*') {
      const end = src.indexOf('*/', i + 2);
      if (end === -1 || end + 2 > limit) return -1;
      i = end + 2;
      continue;
    }
    if (ch === openChar) depth++;
    else if (ch === closeChar && --depth === 0) return i;
    i++;
  }
  return -1;
}

function skipJsoncValue(src: string, start: number, limit: number): number {
  const ch = src[start];
  if (ch === '{' || ch === '[') {
    const close = findJsoncMatchingClose(src, start, limit);
    return close >= 0 ? close + 1 : -1;
  }
  if (ch === '"') return skipJsoncString(src, start);
  let i = start;
  while (i < limit && !' \t\r\n,}]/:'.includes(src[i])) i++;
  return i > start ? i : -1;
}

function jsoncLineIndentAt(src: string, offset: number): string {
  const lineStart = src.lastIndexOf('\n', Math.max(0, offset - 1)) + 1;
  let i = lineStart;
  while (i < src.length && (src[i] === ' ' || src[i] === '\t')) i++;
  return src.slice(lineStart, i);
}

function scanJsoncSameLineComments(src: string, offset: number, limit: number): { pos: number; consumedComment: boolean } {
  let i = offset;
  let lastSafe = offset;
  let consumedComment = false;
  while (i < limit) {
    const ch = src[i];
    const next = src[i + 1];
    if (ch === ' ' || ch === '\t') { i++; continue; }
    if (ch === '\r' || ch === '\n') return { pos: lastSafe, consumedComment };
    if (ch === '/' && next === '/') {
      i += 2;
      while (i < limit && src[i] !== '\r' && src[i] !== '\n') i++;
      return { pos: i, consumedComment: true };
    }
    if (ch === '/' && next === '*') {
      const end = src.indexOf('*/', i + 2);
      if (end === -1 || end + 2 > limit) return { pos: limit, consumedComment: true };
      i = end + 2;
      lastSafe = i;
      consumedComment = true;
      continue;
    }
    return { pos: lastSafe, consumedComment };
  }
  return { pos: lastSafe, consumedComment };
}

interface JsoncObjectPropertySpan {
  key: string;
  keyStart: number;
  valStart: number;
  valEnd: number;
  commaPos: number;
}

function listJsoncObjectProperties(src: string, objOpen: number, objClose: number): JsoncObjectPropertySpan[] | null {
  const props: JsoncObjectPropertySpan[] = [];
  let i = skipJsoncWsAndComments(src, objOpen + 1, objClose);
  while (i < objClose) {
    if (src[i] !== '"') return null;
    const keyStart = i;
    const keyEnd = skipJsoncString(src, i);
    if (keyEnd < 0 || keyEnd > objClose) return null;
    let key: string;
    try { key = JSON.parse(src.slice(keyStart, keyEnd)); } catch { return null; }
    const colon = skipJsoncWsAndComments(src, keyEnd, objClose);
    if (src[colon] !== ':') return null;
    const valStart = skipJsoncWsAndComments(src, colon + 1, objClose);
    if (valStart >= objClose) return null;
    const valEnd = skipJsoncValue(src, valStart, objClose);
    if (valEnd < 0 || valEnd > objClose) return null;
    const afterVal = skipJsoncWsAndComments(src, valEnd, objClose);
    let commaPos = -1;
    if (afterVal < objClose && src[afterVal] === ',') {
      commaPos = afterVal;
      i = skipJsoncWsAndComments(src, afterVal + 1, objClose);
    } else {
      i = afterVal;
    }
    props.push({ key, keyStart, valStart, valEnd, commaPos });
  }
  return props;
}

function insertPropertyIntoJsoncBlock(
  src: string,
  objOpen: number,
  objClose: number,
  propKey: string,
  propValue: object,
): string | null {
  const props = listJsoncObjectProperties(src, objOpen, objClose);
  if (!props) return null;
  const eol = src.includes('\r\n') ? '\r\n' : '\n';
  const indentMatch = /\n([ \t]+)\S/.exec(src);
  let indentUnit = '  ';
  if (indentMatch) {
    if (indentMatch[1].startsWith('\t')) {
      indentUnit = '\t';
    } else if (indentMatch[1].length >= 4) {
      indentUnit = '    ';
    }
  }
  const formattedVal = JSON.stringify(propValue, null, indentUnit);
  const rawPair = `${JSON.stringify(propKey)}: ${formattedVal}`;
  const indentPair = (indent: string) => rawPair.split('\n').map(line => indent + line).join(eol);

  if (props.length === 0) {
    const closeIndent = jsoncLineIndentAt(src, objClose);
    const entryIndent = closeIndent + indentUnit;
    const inner = src.slice(objOpen + 1, objClose);
    if (!inner.trim()) {
      return `${src.slice(0, objOpen + 1)}${eol}${indentPair(entryIndent)}${eol}${closeIndent}${src.slice(objClose)}`;
    }
    const closeLineStart = src.lastIndexOf('\n', Math.max(0, objClose - 1)) + 1;
    if (!src.slice(closeLineStart, objClose).trim()) {
      return `${src.slice(0, closeLineStart)}${indentPair(entryIndent)}${eol}${src.slice(closeLineStart)}`;
    }
    return `${src.slice(0, objClose)}${eol}${indentPair(entryIndent)}${eol}${closeIndent}${src.slice(objClose)}`;
  }

  const last = props[props.length - 1];
  const multiLine = src.slice(objOpen, objClose).includes('\n');
  if (!multiLine) {
    const inlinePair = `${JSON.stringify(propKey)}: ${JSON.stringify(propValue)}`;
    if (last.commaPos >= 0) {
      return `${src.slice(0, last.commaPos + 1)} ${inlinePair},${src.slice(last.commaPos + 1)}`;
    }
    return `${src.slice(0, last.valEnd)}, ${inlinePair}${src.slice(last.valEnd)}`;
  }

  const entryIndent = jsoncLineIndentAt(src, last.keyStart);
  if (last.commaPos >= 0) {
    const scan = scanJsoncSameLineComments(src, last.commaPos + 1, objClose);
    return `${src.slice(0, scan.pos)}${eol}${indentPair(entryIndent)},${src.slice(scan.pos)}`;
  }
  const scan = scanJsoncSameLineComments(src, last.valEnd, objClose);
  if (!scan.consumedComment) {
    return `${src.slice(0, last.valEnd)},${eol}${indentPair(entryIndent)}${src.slice(last.valEnd)}`;
  }
  return `${src.slice(0, last.valEnd)},${src.slice(last.valEnd, scan.pos)}${eol}${indentPair(entryIndent)}${src.slice(scan.pos)}`;
}

/** Insert a new `glide` entry into a JSONC config file while preserving comments, trailing commas, and sibling entries. */
export function insertGlideIntoJsonc(raw: string, sectionKey: string, entryValue: object): string | null {
  const start = raw.startsWith('\uFEFF') ? 1 : 0;
  const rootOpen = skipJsoncWsAndComments(raw, start, raw.length);
  if (raw[rootOpen] !== '{') return null;
  const rootClose = findJsoncMatchingClose(raw, rootOpen, raw.length);
  if (rootClose < 0) return null;
  const rootProps = listJsoncObjectProperties(raw, rootOpen, rootClose);
  if (!rootProps) return null;
  const sections = rootProps.filter(prop => prop.key === sectionKey);
  if (sections.length > 1) return null;
  const section = sections[0];
  if (section) {
    if (raw[section.valStart] !== '{') return null;
    const sectionProps = listJsoncObjectProperties(raw, section.valStart, section.valEnd - 1);
    if (!sectionProps || sectionProps.some(prop => prop.key === 'glide')) return null;
    return insertPropertyIntoJsoncBlock(raw, section.valStart, section.valEnd - 1, 'glide', entryValue);
  }
  return insertPropertyIntoJsoncBlock(raw, rootOpen, rootClose, sectionKey, { glide: entryValue });
}
