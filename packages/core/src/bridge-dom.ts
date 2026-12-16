type DomAny = any;

export interface BridgeDomNode {
  id: string;
  name: string;
  className: string;
  text?: string;
  alt?: string;
  src?: string;
  imageLabel?: string;
  children: BridgeDomNode[];
}

interface BridgeSceneRect {
  left: number;
  top: number;
  right: number;
  bottom: number;
  width: number;
  height: number;
}

export interface BridgeSceneNode {
  id: string;
  tag: string;
  rect: BridgeSceneRect;
  children: BridgeSceneNode[];
}

/**
 * Self-contained DOM selector, hit-testing, and tree serializer injected into the page bridge via `.toString()`.
 * Keeps zero imports or outer runtime references so serialized bridge code runs directly inside the preview frame.
 */
export function createBridgeDom(sourceAttr: string, isWorkspaceBlocked: (el: DomAny) => boolean) {
  var SKIP_TAGS: Record<string, number> = {
    SCRIPT: 1,
    STYLE: 1,
    NOSCRIPT: 1,
    TEMPLATE: 1,
    META: 1,
    LINK: 1,
    TITLE: 1,
  };
  var MAX_DEPTH = 12;

  function getCSSPath(el: DomAny): string {
    if (!el || el === document.documentElement) return 'html';
    if (el === document.body) return 'body';
    if (el.id && /^[a-zA-Z_-][a-zA-Z0-9_-]*$/.test(el.id)) {
      return '#' + el.id;
    }
    var tag = el.tagName.toLowerCase();
    var parent = el.parentNode;
    if (!parent) return tag;
    var classes: string[] = [];
    for (var i = 0; i < el.classList.length; i++) {
      var c = el.classList[i];
      if (c.indexOf('__glide') === 0) continue;
      classes.push('.' + CSS.escape(c));
    }
    var classSel = tag + classes.join('');
    try {
      if (classes.length > 0 && parent.querySelectorAll(classSel).length === 1) {
        return getCSSPath(parent) + ' > ' + classSel;
      }
    } catch (_) {}
    var siblings = parent.children;
    var idx = 1;
    for (var j = 0; j < siblings.length; j++) {
      if (siblings[j] === el) break;
      if (siblings[j].tagName === el.tagName) idx++;
    }
    return getCSSPath(parent) + ' > ' + tag + ':nth-of-type(' + idx + ')';
  }

  function getElId(el: DomAny): string {
    var src = el.getAttribute && el.getAttribute(sourceAttr);
    if (src) return src;
    return '__glide_cst_' + getCSSPath(el);
  }

  function collectStackedElements(x: number, y: number): DomAny[] {
    var raw = typeof document.elementsFromPoint === 'function' ? document.elementsFromPoint(x, y) : [];
    var stamped: DomAny[] = [];
    var fallback: DomAny[] = [];
    for (var i = 0; i < raw.length; i++) {
      var node = raw[i];
      if (!node || node.nodeType !== 1 || node === document.body || node === document.documentElement) continue;
      if (node.id === '__glide_styles__' || (node.hasAttribute && node.hasAttribute('data-glide-bridge'))) continue;
      if (isWorkspaceBlocked(node)) continue;
      if (node.hasAttribute && node.hasAttribute(sourceAttr)) {
        if (stamped.indexOf(node) < 0) stamped.push(node);
      } else {
        var r = node.getBoundingClientRect ? node.getBoundingClientRect() : null;
        if (r && r.width > 0 && r.height > 0 && fallback.indexOf(node) < 0) fallback.push(node);
      }
    }
    return stamped.length ? stamped : fallback;
  }

  function resolveSelectBehind(x: number, y: number, currentSelected: DomAny): DomAny {
    var stack = collectStackedElements(x, y);
    if (!stack.length) return null;
    if (!currentSelected) return stack[0];
    var idx = stack.indexOf(currentSelected);
    if (idx < 0) return stack[0];
    return stack[(idx + 1) % stack.length];
  }

  function resolveElementAtPoint(x: number, y: number, preferSrc?: boolean): DomAny {
    var stacked = collectStackedElements(x, y);
    if (stacked.length) {
      if (preferSrc !== false) {
        for (var si = 0; si < stacked.length; si++) {
          if (stacked[si].hasAttribute && stacked[si].hasAttribute(sourceAttr)) return stacked[si];
        }
      }
      return stacked[0];
    }
    var direct: DomAny = document.elementFromPoint(x, y);
    if (!direct || direct === document.body || direct === document.documentElement || isWorkspaceBlocked(direct)) return null;
    if (preferSrc !== false) {
      var src = direct.closest && direct.closest('[' + sourceAttr + ']');
      if (src && !isWorkspaceBlocked(src)) return src;
    }
    var cur: DomAny = direct;
    while (cur && cur !== document.body) {
      if (cur.nodeType === 1 && !isWorkspaceBlocked(cur)) {
        var r = cur.getBoundingClientRect();
        if (r.width > 0 && r.height > 0) return cur;
      }
      cur = cur.parentNode;
    }
    return isWorkspaceBlocked(direct) ? null : direct;
  }

  function getElementTextContent(el: DomAny): string | undefined {
    if (!el || el.nodeType !== 1) return undefined;
    var tag = el.tagName.toLowerCase();
    if (tag === 'input' || tag === 'textarea') return el.value;
    if (tag === 'svg' || tag === 'img' || tag === 'canvas' || tag === 'video') return undefined;

    var directText = '';
    el.childNodes.forEach(function(n: DomAny) {
      if (n.nodeType === 3) directText += n.textContent;
    });
    directText = directText.trim();

    if (!el.children || el.children.length === 0) {
      return (directText || el.textContent || '').trim();
    }
    if (directText.length > 0) {
      return directText;
    }

    var inlineTags: Record<string, number> = {
      span: 1, b: 1, strong: 1, em: 1, i: 1, code: 1, a: 1, small: 1,
      sub: 1, sup: 1, mark: 1, u: 1, s: 1, abbr: 1, label: 1,
    };
    var isInlineOnly = true;
    for (var i = 0; i < el.children.length; i++) {
      if (!inlineTags[el.children[i].tagName.toLowerCase()]) {
        isInlineOnly = false;
        break;
      }
    }
    if (isInlineOnly) {
      return (el.innerText || el.textContent || '').trim();
    }
    return undefined;
  }

  function serializeDOMNode(el: DomAny, depth: number): BridgeDomNode | null {
    if (!el || el.nodeType !== 1) return null;
    if (SKIP_TAGS[el.tagName]) return null;
    if (el.hasAttribute('data-glide-bridge')) return null;
    if (el.id === '__glide_styles__') return null;
    var id = getElId(el);
    var tag = el.tagName.toLowerCase();
    var cls = (typeof el.className === 'string' ? el.className : (el.getAttribute('class') || '')).trim();
    var text = '';
    el.childNodes.forEach(function(n: DomAny) {
      if (n.nodeType === 3) text += n.textContent;
    });
    text = text.trim().replace(/\s+/g, ' ');
    if (!text && (!el.children || el.children.length === 0)) {
      text = (el.innerText || el.textContent || '').trim().replace(/\s+/g, ' ');
    }
    if (text) text = text.slice(0, 60);

    var alt = '';
    var src = '';
    var imageLabel = '';
    if (tag === 'img') {
      alt = el.getAttribute('alt') || '';
      src = el.getAttribute('src') || '';
      var imgName = '';
      if (src) {
        try {
          var cleanSrc = src.split('?')[0].split('#')[0];
          var lastSlash = Math.max(cleanSrc.lastIndexOf('/'), cleanSrc.lastIndexOf(String.fromCharCode(92)));
          imgName = lastSlash >= 0 ? cleanSrc.substring(lastSlash + 1) : cleanSrc;
        } catch (_) {}
      }
      imageLabel = alt || imgName || 'Image';
    }

    var children: BridgeDomNode[] = [];
    if (depth < MAX_DEPTH && el.children) {
      for (var i = 0; i < el.children.length; i++) {
        var child = serializeDOMNode(el.children[i], depth + 1);
        if (child) children.push(child);
      }
    }
    return {
      id: id,
      name: tag,
      className: cls,
      text: text || undefined,
      alt: alt || undefined,
      src: src || undefined,
      imageLabel: imageLabel || undefined,
      children: children,
    };
  }

  function serializeSceneNode(el: DomAny, depth: number): BridgeSceneNode | null {
    if (!el || el.nodeType !== 1) return null;
    if (SKIP_TAGS[el.tagName]) return null;
    if (el.hasAttribute('data-glide-bridge')) return null;
    if (el.id === '__glide_styles__') return null;
    var id = getElId(el);
    var tag = el.tagName.toLowerCase();
    var r = el.getBoundingClientRect();
    var sceneRect: BridgeSceneRect = {
      left: Math.round(r.left),
      top: Math.round(r.top),
      right: Math.round(r.right),
      bottom: Math.round(r.bottom),
      width: Math.round(r.width),
      height: Math.round(r.height),
    };
    if (sceneRect.width === 0 && sceneRect.height === 0) return null;
    var children: BridgeSceneNode[] = [];
    if (depth < MAX_DEPTH && el.children) {
      for (var i = 0; i < el.children.length; i++) {
        var child = serializeSceneNode(el.children[i], depth + 1);
        if (child) children.push(child);
      }
    }
    return { id: id, tag: tag, rect: sceneRect, children: children };
  }

  return {
    getElId: getElId,
    resolveSelectBehind: resolveSelectBehind,
    resolveElementAtPoint: resolveElementAtPoint,
    getElementTextContent: getElementTextContent,
    serializeDOMNode: serializeDOMNode,
    serializeSceneNode: serializeSceneNode,
  };
}
