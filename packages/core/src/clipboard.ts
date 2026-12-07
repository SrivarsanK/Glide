import parseDOMModule from 'html-dom-parser';

const parseDOM = (parseDOMModule as any).default || parseDOMModule;

/** SVGs larger than this byte threshold are saved as asset files and inserted as `<img>`. */
export const SVG_INLINE_LIMIT_BYTES = 4096;

const GLIDE_TOKEN_RE = /<!--glide-clipboard:([A-Za-z0-9_-]{8,128})-->/;

/** Embed a per-copy Glide nonce marker into clipboard `text/html`. */
export function wrapGlideClipboardHtml(html: string, token: string): string {
  return `<!--glide-clipboard:${token}-->${html}`;
}

/** Extract Glide's copy nonce from clipboard `text/html`, or null when absent. */
export function extractGlideClipboardToken(html: string | null | undefined): string | null {
  if (typeof html !== 'string') return null;
  const match = GLIDE_TOKEN_RE.exec(html);
  return match ? match[1] : null;
}

export interface ClipboardInput {
  html?: string;
  text?: string;
  svg?: string;
  hasImage?: boolean;
  glideToken?: string | null;
}

export type ClipboardClassification =
  | { kind: 'glide-internal' }
  | { kind: 'image' }
  | { kind: 'svg'; content: string; large: boolean }
  | { kind: 'html'; content: string }
  | { kind: 'text'; content: string }
  | null;

function stripLeadingXmlPreamble(raw: string): string {
  return raw
    .replace(/^\uFEFF/, '')
    .replace(/^\s*(?:<\?xml[\s\S]*?\?>\s*|<!DOCTYPE[\s\S]*?>\s*|<!--[\s\S]*?-->\s*)*/i, '')
    .trim();
}

function extractSvgSnippet(raw: string | undefined): string | null {
  if (typeof raw !== 'string') return null;
  const cleaned = stripLeadingXmlPreamble(raw);
  if (/^<svg[\s>]/i.test(cleaned) && /<\/svg>\s*$/i.test(cleaned)) return cleaned;
  return null;
}

/**
 * Classify a paste event payload in E8 priority order:
 * 1. Glide internal copy (verified by HTML marker + in-memory nonce)
 * 2. Image file
 * 3. SVG text (inline vs large asset)
 * 4. HTML
 * 5. Plain text
 */
export function classifyClipboardPayload(input: ClipboardInput): ClipboardClassification {
  if (input.glideToken && extractGlideClipboardToken(input.html) === input.glideToken) {
    return { kind: 'glide-internal' };
  }
  if (input.hasImage) return { kind: 'image' };
  const svg = extractSvgSnippet(input.svg) ?? extractSvgSnippet(input.text) ?? extractSvgSnippet(input.html);
  if (svg) {
    return { kind: 'svg', content: svg, large: Buffer.byteLength(svg, 'utf8') > SVG_INLINE_LIMIT_BYTES };
  }
  if (typeof input.html === 'string' && input.html.trim()) {
    return { kind: 'html', content: input.html };
  }
  if (typeof input.text === 'string' && input.text.trim()) {
    return { kind: 'text', content: input.text };
  }
  return null;
}

const HTML_TAGS = new Set([
  'div', 'section', 'header', 'footer', 'nav', 'main', 'article', 'aside',
  'ul', 'ol', 'li', 'a', 'button', 'p', 'span',
  'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'label', 'figure', 'figcaption',
  'img', 'strong', 'em', 'small', 'b', 'i', 'br', 'hr', 'blockquote', 'pre', 'code',
]);

const VOID_HTML_TAGS = new Set(['img', 'br', 'hr']);

const SVG_TAG_CASE: Record<string, string> = {
  svg: 'svg',
  g: 'g',
  path: 'path',
  circle: 'circle',
  rect: 'rect',
  line: 'line',
  polyline: 'polyline',
  polygon: 'polygon',
  ellipse: 'ellipse',
  defs: 'defs',
  lineargradient: 'linearGradient',
  radialgradient: 'radialGradient',
  stop: 'stop',
  clippath: 'clipPath',
  mask: 'mask',
  title: 'title',
  desc: 'desc',
};

const DROP_SUBTREE_TAGS = new Set([
  'script', 'style', 'iframe', 'object', 'embed', 'applet', 'link', 'meta', 'base',
  'noscript', 'template', 'foreignobject', 'use', 'image', 'animate', 'animatemotion',
  'animatetransform', 'set', 'feimage', 'head', 'textarea', 'select', 'option', 'input',
]);

const HTML_ATTR_MAP: Record<string, string> = {
  href: 'href',
  target: 'target',
  rel: 'rel',
  id: 'id',
  type: 'type',
  title: 'title',
  alt: 'alt',
  src: 'src',
  name: 'name',
  placeholder: 'placeholder',
  disabled: 'disabled',
  popover: 'popover',
  popovertarget: 'popoverTarget',
  popovertargetaction: 'popoverTargetAction',
  role: 'role',
  for: 'htmlFor',
  htmlfor: 'htmlFor',
  width: 'width',
  height: 'height',
};

const SVG_ATTR_MAP: Record<string, { jsx: string; xml: string }> = {
  viewbox: { jsx: 'viewBox', xml: 'viewBox' },
  xmlns: { jsx: 'xmlns', xml: 'xmlns' },
  width: { jsx: 'width', xml: 'width' },
  height: { jsx: 'height', xml: 'height' },
  fill: { jsx: 'fill', xml: 'fill' },
  'fill-rule': { jsx: 'fillRule', xml: 'fill-rule' },
  fillrule: { jsx: 'fillRule', xml: 'fill-rule' },
  'fill-opacity': { jsx: 'fillOpacity', xml: 'fill-opacity' },
  fillopacity: { jsx: 'fillOpacity', xml: 'fill-opacity' },
  stroke: { jsx: 'stroke', xml: 'stroke' },
  'stroke-width': { jsx: 'strokeWidth', xml: 'stroke-width' },
  strokewidth: { jsx: 'strokeWidth', xml: 'stroke-width' },
  'stroke-linecap': { jsx: 'strokeLinecap', xml: 'stroke-linecap' },
  strokelinecap: { jsx: 'strokeLinecap', xml: 'stroke-linecap' },
  'stroke-linejoin': { jsx: 'strokeLinejoin', xml: 'stroke-linejoin' },
  strokelinejoin: { jsx: 'strokeLinejoin', xml: 'stroke-linejoin' },
  'stroke-dasharray': { jsx: 'strokeDasharray', xml: 'stroke-dasharray' },
  strokedasharray: { jsx: 'strokeDasharray', xml: 'stroke-dasharray' },
  'stroke-dashoffset': { jsx: 'strokeDashoffset', xml: 'stroke-dashoffset' },
  strokedashoffset: { jsx: 'strokeDashoffset', xml: 'stroke-dashoffset' },
  'stroke-miterlimit': { jsx: 'strokeMiterlimit', xml: 'stroke-miterlimit' },
  strokemiterlimit: { jsx: 'strokeMiterlimit', xml: 'stroke-miterlimit' },
  'stroke-opacity': { jsx: 'strokeOpacity', xml: 'stroke-opacity' },
  strokeopacity: { jsx: 'strokeOpacity', xml: 'stroke-opacity' },
  opacity: { jsx: 'opacity', xml: 'opacity' },
  cx: { jsx: 'cx', xml: 'cx' },
  cy: { jsx: 'cy', xml: 'cy' },
  r: { jsx: 'r', xml: 'r' },
  rx: { jsx: 'rx', xml: 'rx' },
  ry: { jsx: 'ry', xml: 'ry' },
  x: { jsx: 'x', xml: 'x' },
  y: { jsx: 'y', xml: 'y' },
  x1: { jsx: 'x1', xml: 'x1' },
  y1: { jsx: 'y1', xml: 'y1' },
  x2: { jsx: 'x2', xml: 'x2' },
  y2: { jsx: 'y2', xml: 'y2' },
  points: { jsx: 'points', xml: 'points' },
  d: { jsx: 'd', xml: 'd' },
  transform: { jsx: 'transform', xml: 'transform' },
  preserveaspectratio: { jsx: 'preserveAspectRatio', xml: 'preserveAspectRatio' },
  offset: { jsx: 'offset', xml: 'offset' },
  'stop-color': { jsx: 'stopColor', xml: 'stop-color' },
  stopcolor: { jsx: 'stopColor', xml: 'stop-color' },
  'stop-opacity': { jsx: 'stopOpacity', xml: 'stop-opacity' },
  stopopacity: { jsx: 'stopOpacity', xml: 'stop-opacity' },
  gradientunits: { jsx: 'gradientUnits', xml: 'gradientUnits' },
  gradienttransform: { jsx: 'gradientTransform', xml: 'gradientTransform' },
  'clip-rule': { jsx: 'clipRule', xml: 'clip-rule' },
  cliprule: { jsx: 'clipRule', xml: 'clip-rule' },
  'clip-path': { jsx: 'clipPath', xml: 'clip-path' },
  clippath: { jsx: 'clipPath', xml: 'clip-path' },
  mask: { jsx: 'mask', xml: 'mask' },
  'vector-effect': { jsx: 'vectorEffect', xml: 'vector-effect' },
  vectoreffect: { jsx: 'vectorEffect', xml: 'vector-effect' },
  id: { jsx: 'id', xml: 'id' },
  role: { jsx: 'role', xml: 'role' },
};

const SAFE_URL_SCHEMES: Record<string, Set<string>> = {
  href: new Set(['http', 'https', 'mailto', 'tel']),
  src: new Set(['http', 'https']),
};

const SVG_PATH_D_RE = /^[MmLlHhVvCcSsQqTtAaZz0-9.,+\-\sEe]+$/;
const SVG_TRANSFORM_RE = /^(?:\s*(?:translate|scale|rotate|skewX|skewY|matrix)\s*\(\s*[0-9.,+\-\sEe]+\s*\)\s*)+$/;
const LOCAL_URL_REF_RE = /^url\(\s*#[A-Za-z][\w-]*\s*\)$/;
const SAFE_ID_RE = /^[A-Za-z][\w-]*$/;

function safeUrl(attr: 'href' | 'src', raw: string): string | null {
  const value = raw.trim();
  if (!value) return null;
  if (/&(#|[a-z][a-z0-9]*;)/i.test(value)) return null;
  const scheme = value.replace(/[\x00-\x20]/g, '').match(/^([a-z][a-z0-9+.-]*):/i)?.[1].toLowerCase();
  if (scheme && !SAFE_URL_SCHEMES[attr].has(scheme)) return null;
  return value;
}

function safeStyleObject(raw: string): Record<string, string> | null {
  const out: Record<string, string> = {};
  for (const piece of raw.split(';')) {
    const colon = piece.indexOf(':');
    if (colon < 0) continue;
    const rawProp = piece.slice(0, colon).trim().toLowerCase();
    const val = piece.slice(colon + 1).trim();
    if (!rawProp || !val) continue;
    if (!/^[a-z][a-z0-9-]*$/.test(rawProp)) continue;
    if (rawProp === 'behavior' || rawProp === '-moz-binding') continue;
    if (/(?:expression|url)\s*\(|javascript:|vbscript:|@import|[{}<>\\]/i.test(val)) continue;
    const camel = rawProp.replace(/-([a-z0-9])/g, (_, ch: string) => ch.toUpperCase());
    out[camel] = val;
  }
  return Object.keys(out).length ? out : null;
}

function safeSvgAttrValue(jsxName: string, raw: string): string | null {
  const value = raw.trim();
  if (!value || /javascript:|vbscript:|expression\s*\(/i.test(value)) return null;
  if (jsxName === 'xmlns') return value === 'http://www.w3.org/2000/svg' ? value : null;
  if (jsxName === 'id') return SAFE_ID_RE.test(value) ? value : null;
  if (jsxName === 'd') return value.length <= 100000 && SVG_PATH_D_RE.test(value) ? value : null;
  if (jsxName === 'transform' || jsxName === 'gradientTransform') return SVG_TRANSFORM_RE.test(value) ? value : null;
  if (jsxName === 'clipPath' || jsxName === 'mask') return LOCAL_URL_REF_RE.test(value) ? value : null;
  if ((jsxName === 'fill' || jsxName === 'stroke') && /url\s*\(/i.test(value)) {
    return LOCAL_URL_REF_RE.test(value) ? value : null;
  }
  return value;
}

function escapeXmlAttr(value: string): string {
  return value.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

function escapeXmlText(value: string): string {
  return value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

function formatJsxAttr(name: string, value: string | true): string {
  if (value === true) return name;
  // Use string literal attribute when clean; expression container when quotes/newlines/entities appear.
  if (!/["'\r\n]|&(?:#\d+|#x[0-9a-f]+|[a-z][a-z0-9]*);/i.test(value)) {
    return `${name}="${value}"`;
  }
  return `${name}={${JSON.stringify(value)}}`;
}

function formatJsxStyle(style: Record<string, string>): string {
  const entries = Object.entries(style).map(([k, v]) => `${/^[A-Za-z_$][\w$]*$/.test(k) ? k : JSON.stringify(k)}: ${JSON.stringify(v)}`);
  return `style={{ ${entries.join(', ')} }}`;
}

function formatJsxText(text: string): string {
  if (!text) return '';
  if (!/[{}<>]/.test(text) && !/&(?:#\d+|#x[0-9a-f]+|[a-z][a-z0-9]*);/i.test(text) && !/^\s+$/.test(text)) return text;
  if (!text.trim()) return ' ';
  return `{${JSON.stringify(text)}}`;
}

interface CleanNode {
  kind: 'element' | 'text';
  tag?: string;
  svg?: boolean;
  jsxAttrs?: Array<{ name: string; value: string | true | Record<string, string> }>;
  xmlAttrs?: Array<{ name: string; value: string }>;
  children?: CleanNode[];
  text?: string;
}

function cleanDomNodes(nodes: any[], inSvg: boolean, seenIds: Set<string>): CleanNode[] {
  const out: CleanNode[] = [];
  for (const node of nodes || []) {
    if (!node) continue;
    if (node.type === 'comment' || node.type === 'directive') continue;
    if (node.type === 'text') {
      const data = typeof node.data === 'string' ? node.data : '';
      if (!data) continue;
      if (!data.trim()) {
        if (!inSvg) out.push({ kind: 'text', text: ' ' });
        continue;
      }
      out.push({ kind: 'text', text: data });
      continue;
    }
    if (node.type !== 'tag' && node.type !== 'script' && node.type !== 'style') continue;
    const rawTag = String(node.name || '').trim();
    const lower = rawTag.toLowerCase();
    if (!lower || DROP_SUBTREE_TAGS.has(lower)) continue;
    if (lower === 'title' && !inSvg) continue;

    const svgTag = SVG_TAG_CASE[lower];
    const isSvgElement = Boolean(svgTag && (inSvg || lower === 'svg'));
    if (!isSvgElement && !HTML_TAGS.has(lower)) {
      // Unwrap harmless document/formatting wrappers while keeping their safe inner content.
      out.push(...cleanDomNodes(node.children || [], inSvg, seenIds));
      continue;
    }

    const tag = isSvgElement ? svgTag : lower;
    const rawAttrs: Record<string, string> = node.attribs || {};
    const jsxAttrs: Array<{ name: string; value: string | true | Record<string, string> }> = [];
    const xmlAttrs: Array<{ name: string; value: string }> = [];
    const usedJsxNames = new Set<string>();

    const addAttr = (jsxName: string, xmlName: string, val: string | true) => {
      const dedupeKey = jsxName.toLowerCase();
      if (usedJsxNames.has(dedupeKey)) return;
      usedJsxNames.add(dedupeKey);
      jsxAttrs.push({ name: jsxName, value: val });
      xmlAttrs.push({ name: xmlName, value: val === true ? '' : val });
    };

    for (const [rawKey, rawVal] of Object.entries(rawAttrs)) {
      const keyLower = rawKey.toLowerCase();
      if (!keyLower || keyLower.startsWith('on') || keyLower.startsWith('data-gl-') || keyLower.startsWith('data-glide-')) continue;
      if (keyLower.includes(':')) continue; // drop xlink:*, xml:*, xmlns:*
      const value = typeof rawVal === 'string' ? rawVal : '';

      if (keyLower === 'class' || keyLower === 'classname') {
        const cleaned = value.trim().replace(/\s+/g, ' ');
        if (cleaned) addAttr('className', 'class', cleaned);
        continue;
      }
      if (keyLower === 'style') {
        const styleObj = safeStyleObject(value);
        if (styleObj && !usedJsxNames.has('style')) {
          usedJsxNames.add('style');
          jsxAttrs.push({ name: 'style', value: styleObj });
          const inlineCss = Object.entries(styleObj)
            .map(([k, v]) => `${k.replace(/[A-Z]/g, m => `-${m.toLowerCase()}`)}:${v}`)
            .join(';');
          xmlAttrs.push({ name: 'style', value: inlineCss });
        }
        continue;
      }
      if (/^aria-[a-z]+$/.test(keyLower)) {
        if (value) addAttr(keyLower, keyLower, value);
        continue;
      }
      if (isSvgElement) {
        const mapped = SVG_ATTR_MAP[keyLower];
        if (!mapped) continue;
        const checked = safeSvgAttrValue(mapped.jsx, value);
        if (!checked) continue;
        if (mapped.jsx === 'id') {
          if (seenIds.has(checked)) continue;
          seenIds.add(checked);
        }
        addAttr(mapped.jsx, mapped.xml, checked);
        continue;
      }
      const htmlName = HTML_ATTR_MAP[keyLower];
      if (!htmlName) continue;
      if (htmlName === 'href' || htmlName === 'src') {
        const checked = safeUrl(htmlName, value);
        if (checked) addAttr(htmlName, keyLower, checked);
        continue;
      }
      if (htmlName === 'id') {
        if (!SAFE_ID_RE.test(value.trim()) || seenIds.has(value.trim())) continue;
        seenIds.add(value.trim());
        addAttr('id', 'id', value.trim());
        continue;
      }
      if (htmlName === 'disabled') {
        addAttr('disabled', 'disabled', true);
        continue;
      }
      if (htmlName === 'width' || htmlName === 'height') {
        if (tag === 'img' && /^\d+(?:\.\d+)?$/.test(value.trim())) addAttr(htmlName, htmlName, value.trim());
        continue;
      }
      if (value || htmlName === 'alt') addAttr(htmlName, keyLower, value);
    }

    if (tag === 'a') {
      const targetAttr = jsxAttrs.find(a => a.name === 'target');
      if (targetAttr && targetAttr.value === '_blank') {
        const relAttr = jsxAttrs.find(a => a.name === 'rel');
        const tokens = new Set([
          ...(relAttr && typeof relAttr.value === 'string' ? relAttr.value.split(/\s+/).filter(Boolean) : []),
          'noopener',
          'noreferrer',
        ]);
        const merged = [...tokens].join(' ');
        if (relAttr) relAttr.value = merged;
        else addAttr('rel', 'rel', merged);
      }
    }

    if (isSvgElement && tag === 'svg' && !xmlAttrs.some(a => a.name === 'xmlns')) {
      xmlAttrs.unshift({ name: 'xmlns', value: 'http://www.w3.org/2000/svg' });
    }

    const children = VOID_HTML_TAGS.has(tag) ? [] : cleanDomNodes(node.children || [], isSvgElement, seenIds);
    out.push({ kind: 'element', tag, svg: isSvgElement, jsxAttrs, xmlAttrs, children });
  }
  return out;
}

function serializeJsx(node: CleanNode): string {
  if (node.kind === 'text') return formatJsxText(node.text || '');
  const attrs = (node.jsxAttrs || []).map(attr => {
    if (attr.name === 'style' && typeof attr.value === 'object') return formatJsxStyle(attr.value);
    return formatJsxAttr(attr.name, attr.value as string | true);
  });
  const open = attrs.length ? `<${node.tag} ${attrs.join(' ')}` : `<${node.tag}`;
  const kids = (node.children || []).map(serializeJsx).join('');
  if (!kids) return `${open} />`;
  return `${open}>${kids}</${node.tag}>`;
}

function serializeSvgXml(node: CleanNode): string {
  if (node.kind === 'text') return escapeXmlText(node.text || '');
  const attrs = (node.xmlAttrs || []).map(attr => `${attr.name}="${escapeXmlAttr(attr.value)}"`);
  const open = attrs.length ? `<${node.tag} ${attrs.join(' ')}` : `<${node.tag}`;
  const kids = (node.children || []).map(serializeSvgXml).join('');
  if (!kids) return `${open} />`;
  return `${open}>${kids}</${node.tag}>`;
}

/**
 * Sanitize untrusted HTML or SVG clipboard markup into static JSX ready for `insert-markup`.
 * When `kind === 'svg'`, also returns sanitized standalone `svgXml` for saving large SVGs as assets.
 */
export function sanitizeClipboardMarkup(
  raw: string,
  kind: 'html' | 'svg'
): { jsx: string; count: number; svgXml?: string } {
  if (typeof raw !== 'string' || !raw.trim()) {
    throw new Error('INVALID_OPERATION: Clipboard content is empty.');
  }
  const source = kind === 'svg' ? stripLeadingXmlPreamble(raw) : raw;
  const parsed = parseDOM(source, {
    xmlMode: kind === 'svg',
    lowerCaseTags: false,
    lowerCaseAttributeNames: false,
    recognizeSelfClosing: true,
  });
  const cleaned = cleanDomNodes(parsed, kind === 'svg', new Set<string>());
  // Top-level nodes for insert-markup must be elements; wrap stray text runs in <p>.
  const elements: CleanNode[] = [];
  for (const item of cleaned) {
    if (item.kind === 'element') {
      elements.push(item);
    } else if (item.text && item.text.trim()) {
      elements.push({ kind: 'element', tag: 'p', svg: false, jsxAttrs: [], xmlAttrs: [], children: [{ kind: 'text', text: item.text.trim() }] });
    }
  }
  if (!elements.length) {
    throw new Error('UNSUPPORTED_OPERATION: Pasted content had no safe elements Glide can insert.');
  }
  const jsxParts = elements.map(serializeJsx);
  const jsx = jsxParts.length === 1 ? jsxParts[0] : `<>${jsxParts.join('')}</>`;
  if (kind === 'svg') {
    const svgRoot = elements.find(el => el.tag === 'svg');
    if (!svgRoot) {
      throw new Error('UNSUPPORTED_OPERATION: Pasted SVG had no safe <svg> element.');
    }
    return { jsx, count: elements.length, svgXml: serializeSvgXml(svgRoot) };
  }
  return { jsx, count: elements.length };
}

/** Convert plain clipboard text into one safe JSX paragraph element. */
export function plainTextToJsx(raw: string): string {
  const text = raw.replace(/\r\n?/g, '\n').trim();
  if (!text) throw new Error('INVALID_OPERATION: Clipboard text is empty.');
  return `<p>${formatJsxText(text)}</p>`;
}
