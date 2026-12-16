import { DEFAULT_CONFIG } from './config.js';
import { trustedWindowMessage } from './window-messages.js';
import { createFrameQueries } from './frame-queries.js';
import { glideBridge } from './bridge-script.js';
import { createStaticFreeze } from './static-freeze.js';
import { createBridgeSnap } from './bridge-snap.js';
import { createBridgeDom } from './bridge-dom.js';
import { createBridgePreview } from './bridge-preview.js';

const NONCE_VALUE_RE = /^[A-Za-z0-9+/=_-]+$/;
const NONCE_TOKEN_RE = /^'nonce-([A-Za-z0-9+/=_-]+)'$/i;
const RAW_TEXT_TAGS = new Set(['script', 'style', 'textarea', 'title']);
const OPEN_TAG_STICKY_RE = /<([A-Za-z][A-Za-z0-9:_-]*)(?=[\s/>])/y;

function parseCspDirectives(csp: string): string[][] {
  return csp
    .split(';')
    .map(part => part.trim().split(/\s+/).filter(Boolean))
    .filter(tokens => tokens.length > 0);
}

function allowsBridgeScript(tokens: string[]): boolean {
  return tokens.slice(1).some(token => {
    const lower = token.toLowerCase();
    return lower === "'self'" || lower === '*' || NONCE_TOKEN_RE.test(token);
  });
}

function nonceFromCspString(csp: string): string | null {
  const directives = parseCspDirectives(csp);
  for (const target of ['script-src-elem', 'script-src', 'default-src']) {
    const found = directives.find(tokens => tokens[0].toLowerCase() === target);
    if (!found) continue;
    for (const token of found.slice(1)) {
      const match = NONCE_TOKEN_RE.exec(token);
      if (match) return match[1];
    }
  }
  return null;
}

/**
 * Strip `frame-ancestors` so Glide can embed the app in its iframe, and ensure
 * external first-party `/__glide_bridge.js` execution is permitted without adding `'unsafe-inline'`.
 */
export function relaxDevCspHeader(cspValue: string): string {
  const directives = parseCspDirectives(cspValue)
    .filter(tokens => tokens[0].toLowerCase() !== 'frame-ancestors');
  if (!directives.length) return '';

  const ensureSelf = (tokens: string[]): string[] => {
    if (allowsBridgeScript(tokens)) return tokens;
    return [tokens[0], ...tokens.slice(1).filter(t => t.toLowerCase() !== "'none'"), "'self'"];
  };

  const elemIdx = directives.findIndex(tokens => tokens[0].toLowerCase() === 'script-src-elem');
  const scriptIdx = directives.findIndex(tokens => tokens[0].toLowerCase() === 'script-src');
  const defaultIdx = directives.findIndex(tokens => tokens[0].toLowerCase() === 'default-src');

  if (elemIdx >= 0) {
    directives[elemIdx] = ensureSelf(directives[elemIdx]);
  } else if (scriptIdx >= 0) {
    directives[scriptIdx] = ensureSelf(directives[scriptIdx]);
  } else if (defaultIdx >= 0 && !allowsBridgeScript(directives[defaultIdx])) {
    directives.push([
      'script-src',
      ...directives[defaultIdx].slice(1).filter(t => t.toLowerCase() !== "'none'"),
      "'self'",
    ]);
  }

  return directives.map(tokens => tokens.join(' ')).join('; ');
}

/** Relax a string or string-array CSP header value, returning `null` when nothing remains to send. */
export function relaxCspHeaderValue(value: unknown): string | string[] | null {
  if (typeof value === 'string') return relaxDevCspHeader(value) || null;
  if (Array.isArray(value)) {
    const relaxed = value.map(item => relaxDevCspHeader(String(item))).filter(Boolean);
    return relaxed.length > 0 ? relaxed : null;
  }
  return null;
}

function readOpeningTagAttrs(
  html: string,
  tagNameEnd: number,
): { attrs: Record<string, string>; tagEnd: number; selfClosing: boolean } {
  const attrs: Record<string, string> = {};
  let i = tagNameEnd;
  let selfClosing = false;

  while (i < html.length) {
    while (i < html.length && /\s/.test(html[i])) i++;
    if (i >= html.length) break;
    if (html[i] === '>') {
      return { attrs, tagEnd: i + 1, selfClosing };
    }
    if (html[i] === '/' && html[i + 1] === '>') {
      selfClosing = true;
      return { attrs, tagEnd: i + 2, selfClosing };
    }
    if (html[i] === '/') {
      i++;
      continue;
    }

    const nameStart = i;
    while (i < html.length && !/[\s=/>"'`]/.test(html[i])) i++;
    const name = html.slice(nameStart, i).toLowerCase();
    if (!name) {
      i++;
      continue;
    }

    while (i < html.length && /\s/.test(html[i])) i++;
    if (html[i] !== '=') {
      attrs[name] = '';
      continue;
    }
    i++;
    while (i < html.length && /\s/.test(html[i])) i++;
    if (i >= html.length) break;

    const ch = html[i];
    if (ch === '"' || ch === "'") {
      const q = ch;
      i++;
      const valStart = i;
      while (i < html.length && html[i] !== q) i++;
      attrs[name] = html.slice(valStart, i);
      if (html[i] === q) i++;
    } else {
      const valStart = i;
      while (i < html.length && !/[\s>]/.test(html[i])) i++;
      attrs[name] = html.slice(valStart, i);
    }
  }

  return { attrs, tagEnd: html.length, selfClosing };
}

/**
 * Extract an active CSP script nonce from HTTP CSP headers, `<script nonce="...">`,
 * or `<meta http-equiv="Content-Security-Policy" content="...">`.
 */
export function extractCspNonce(html: string, cspHeader?: string | string[]): string | null {
  const headerList = Array.isArray(cspHeader) ? cspHeader : cspHeader ? [cspHeader] : [];
  for (const header of headerList) {
    const found = nonceFromCspString(String(header));
    if (found) return found;
  }

  let i = 0;
  while (i < html.length) {
    const lt = html.indexOf('<', i);
    if (lt < 0) break;
    if (html.startsWith('<!--', lt)) {
      const end = html.indexOf('-->', lt + 4);
      i = end < 0 ? html.length : end + 3;
      continue;
    }
    OPEN_TAG_STICKY_RE.lastIndex = lt;
    const openMatch = OPEN_TAG_STICKY_RE.exec(html);
    if (!openMatch) {
      i = lt + 1;
      continue;
    }
    const tagLower = openMatch[1].toLowerCase();
    const parsed = readOpeningTagAttrs(html, lt + openMatch[0].length);
    if (tagLower === 'script' && parsed.attrs.nonce && NONCE_VALUE_RE.test(parsed.attrs.nonce.trim())) {
      return parsed.attrs.nonce.trim();
    }
    if (tagLower === 'meta' && parsed.attrs['http-equiv']?.trim().toLowerCase() === 'content-security-policy' && parsed.attrs.content) {
      const metaNonce = nonceFromCspString(parsed.attrs.content);
      if (metaNonce) return metaNonce;
    }
    if (!parsed.selfClosing && RAW_TEXT_TAGS.has(tagLower)) {
      const escapedTag = openMatch[1].replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      const closeRe = new RegExp(`</${escapedTag}\\s*>`, 'ig');
      closeRe.lastIndex = parsed.tagEnd;
      const closeMatch = closeRe.exec(html);
      i = closeMatch ? closeMatch.index + closeMatch[0].length : html.length;
      continue;
    }
    i = parsed.tagEnd;
  }

  return null;
}

/**
 * Build an external `<script>` tag pointing at Glide's served bridge endpoint,
 * forwarding an active CSP nonce when one is present on the document.
 */
export function buildBridgeScriptTag(options?: { src?: string; nonce?: string | null; isInline?: boolean }): string {
  const src = (options?.src || '/__glide_bridge.js').replace(/&/g, '&amp;').replace(/"/g, '&quot;');
  const rawNonce = options?.nonce?.trim() || '';
  const nonce = rawNonce && NONCE_VALUE_RE.test(rawNonce) ? rawNonce : null;
  return `<script${options?.isInline ? ' is:inline' : ''} src="${src}" data-glide-bridge="1"${nonce ? ` nonce="${nonce}"` : ''}></script>`;
}

/**
 * Inline bridge script injected into the browser — zero Node.js dependencies.
 * Shared by both the Vite plugin and the standalone proxy server so both paths
 * run the exact same selection, drag, preview, and frame-query logic.
 */
export function buildBridgeScript(
  sourceAttr: string,
  hoverAttr: string,
  selectedAttr: string,
  snapThresholdPx: number,
  maxGapDetection: number = DEFAULT_CONFIG.maxGapDetection,
  maxDistanceIndicator: number = DEFAULT_CONFIG.maxDistanceIndicator,
): string {
  const gapLimit = typeof maxGapDetection === 'number' && Number.isFinite(maxGapDetection) && maxGapDetection > 0
    ? maxGapDetection
    : DEFAULT_CONFIG.maxGapDetection;
  const distLimit = typeof maxDistanceIndicator === 'number' && Number.isFinite(maxDistanceIndicator) && maxDistanceIndicator > 0
    ? maxDistanceIndicator
    : DEFAULT_CONFIG.maxDistanceIndicator;
  const call = `(${glideBridge.toString()})(${snapThresholdPx}, ${trustedWindowMessage.toString()}, ${createFrameQueries.toString()}, ${createStaticFreeze.toString()}, ${createBridgeSnap.toString()}, ${createBridgeDom.toString()}, ${createBridgePreview.toString()}, ${gapLimit}, ${distLimit});`;
  // Replacer functions insert the names literally; a replacement string would expand `$&`.
  return '\n' + call
    .replace(/__GLIDE_SOURCE_ATTR__/g, () => sourceAttr)
    .replace(/__GLIDE_HOVER_ATTR__/g, () => hoverAttr)
    .replace(/__GLIDE_SELECTED_ATTR__/g, () => selectedAttr) + '\n';
}
