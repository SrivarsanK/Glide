/**
 * Answers the editor's questions about the app page: which container is at a
 * point, which sources are rendered, what an export needs.
 *
 * Self-contained, with no imports: the editor runs it directly while the
 * preview has the editor's origin, and the injected bridge runs it when the
 * preview has a different origin and the editor cannot read its document.
 */
export function createFrameQueries(win: any, attributes: { source: string; selected: string; hover: string }) {
  const doc = win.document;
  const containers = ['div', 'main', 'section', 'article', 'aside', 'header', 'footer', 'nav', 'form', 'fieldset', 'li', 'td'];

  /** The authored container at a viewport point, with the point as an offset in its containing block. */
  function containerAt(x: number, y: number) {
    let stamped = doc.elementFromPoint(x, y);
    while (stamped && (!stamped.hasAttribute(attributes.source) || containers.indexOf(stamped.localName) < 0)) stamped = stamped.parentElement;
    if (!stamped) return null;
    // Absolute offsets are relative to the containing block, not the hit node.
    let block = stamped;
    while (block && win.getComputedStyle(block).position === 'static' && win.getComputedStyle(block).transform === 'none') block = block.parentElement;
    const rect = block ? block.getBoundingClientRect() : { left: -win.scrollX, top: -win.scrollY };
    const parentId = stamped.getAttribute(attributes.source) || '';
    return {
      parentId,
      x: Math.round(x - rect.left - (block ? block.clientLeft : 0) + (block ? block.scrollLeft : 0)),
      y: Math.round(y - rect.top - (block ? block.clientTop : 0) + (block ? block.scrollTop : 0)),
      ...siblingAt(stamped, parentId, x, y),
    };
  }

  /**
   * The in-flow child a new element goes next to, in the container's reading order.
   * Only children stamped from the container's own file can be its direct JSX children.
   */
  function siblingAt(container: any, parentId: string, x: number, y: number): { siblingId?: string; position?: 'before' | 'after' } {
    const file = (id: string) => id.replace(/:\d+:\d+(?::[a-fA-F0-9]+)?$/, '');
    const style = win.getComputedStyle(container);
    const display = String(style.display || ''), direction = String(style.flexDirection || '');
    const flex = display.indexOf('flex') >= 0, reverse = flex && direction.indexOf('reverse') >= 0;
    const row = flex && direction.indexOf('row') === 0;
    const wraps = display.indexOf('grid') >= 0 || (row && style.flexWrap && style.flexWrap !== 'nowrap');
    // `wrap-reverse` stacks the lines bottom to top, whatever the row direction.
    const upward = row && style.flexWrap === 'wrap-reverse';
    const items = Array.prototype.slice.call(container.children || []).filter((child: any) => {
      const id = child.getAttribute(attributes.source), position = win.getComputedStyle(child).position;
      return id && file(id) === file(parentId) && position !== 'absolute' && position !== 'fixed';
    }).map((child: any) => ({ id: child.getAttribute(attributes.source), r: child.getBoundingClientRect() }));
    // Items of one wrapped line overlap vertically, but unequal heights align to either edge: the line spans them all.
    const lineOf = (r: any) => items.reduce((line: any, item: any) => item.r.top < line.bottom && item.r.top + item.r.height > line.top
      ? { top: Math.min(line.top, item.r.top), bottom: Math.max(line.bottom, item.r.top + item.r.height) } : line, { top: r.top, bottom: r.top + r.height });
    for (const { id, r } of items) {
      const cx = r.left + r.width / 2, cy = r.top + r.height / 2;
      // A reversed row runs right to left, also within each wrapped line.
      const later = reverse && row ? cx < x : cx > x;
      // A grid item can span rows, so only a flex line (which no item spans) takes the union.
      const line = wraps ? (flex ? lineOf(r) : { top: r.top, bottom: r.top + r.height }) : null;
      const after = line ? (upward ? line.bottom < y || (line.top < y && later) : line.top > y || (line.bottom > y && later))
        : row ? later : (reverse ? cy < y : cy > y);
      if (after) return { siblingId: id, position: 'before' };
    }
    return items.length ? { siblingId: items[items.length - 1].id, position: 'after' } : {};
  }

  function stampedElements(): any[] {
    return Array.prototype.slice.call(doc.querySelectorAll('[' + attributes.source + ']'));
  }

  /** Strip a trailing `:hash` appended after remaps so lookups match the DOM's `file:line:col` stamp. */
  function stripSourceHash(id: unknown): string {
    return typeof id === 'string' ? id.replace(/^(.+?:\d+:\d+):[a-fA-F0-9]+$/, '$1') : '';
  }

  function matchSource(el: any, source: string): boolean {
    const attr = el.getAttribute(attributes.source);
    if (!attr || !source) return false;
    return attr === source || attr === stripSourceHash(source);
  }

  /** Which of these styles something else decides, such as the element's own style or a stronger rule. */
  function overruled(source: string, styles: Record<string, string>): string[] | null {
    const same = stampedElements().filter(item => matchSource(item, source)), el = same.length > 1 ? same.find(item => item.hasAttribute(attributes.selected)) || same[0] : same[0];
    if (!el) return null;
    const own = el.getAttribute('style');
    // Design mode holds transitions, so a new value shows at once.
    const lost = Object.keys(styles).filter(name => {
      const property = name.startsWith('--') ? name : name.replace(/[A-Z]/g, letter => '-' + letter.toLowerCase());
      const read = () => win.getComputedStyle(el).getPropertyValue(property);
      const shown = read(), value = el.style.getPropertyValue(property), priority = el.style.getPropertyPriority(property);
      el.style.setProperty(property, styles[name], 'important');
      const wanted = read();
      el.style.setProperty(property, value, priority);
      return shown !== wanted;
    });
    // A page can forbid style attributes, but not this.
    el.style.cssText = own || '';
    if (own === null) el.removeAttribute('style');
    return lost;
  }

  /** The first authored block container: where a shape drawn outside the frame is kept. */
  function firstContainer() {
    const root = stampedElements().filter(el => ['div', 'main', 'section', 'article'].indexOf(el.localName) >= 0)[0];
    return root ? { parentId: root.getAttribute(attributes.source) || '' } : null;
  }

  /** The markup, styles and size that the editor needs to render an export of one element or the page. */
  function exportData(source?: string, strict?: boolean, viewport?: boolean) {
    let target = null;
    if (source) {
      target = stampedElements().filter(el => matchSource(el, source))[0] || null;
      if (!target && strict) return null;
      if (!target) target = doc.querySelector('[' + attributes.selected + ']') || null;
    }
    const label = target ? target.tagName.toLowerCase() : 'canvas';
    if (!target) target = doc.body;
    const rect = target.getBoundingClientRect();
    const size = { width: Math.max(1, Math.round(rect.width)), height: Math.max(1, Math.round(rect.height)) };
    const clone = target.cloneNode(true);
    const strip = (el: any) => { el.removeAttribute(attributes.selected); el.removeAttribute(attributes.hover); };
    strip(clone);
    Array.prototype.forEach.call(clone.querySelectorAll('*'), strip);
    if (target.tagName.toLowerCase() === 'svg') {
      return { label, width: size.width, height: size.height, svg: new win.XMLSerializer().serializeToString(clone) };
    }
    let css = '';
    for (let s = 0; s < doc.styleSheets.length; s++) {
      try {
        const rules = doc.styleSheets[s].cssRules || [];
        for (let r = 0; r < rules.length; r++) css += rules[r].cssText + '\n';
      } catch (_) { /* A stylesheet from another origin cannot be read. */ }
    }
    // The editor puts this markup in an SVG, which is XML: <input> and <img> must be closed.
    let html = new win.XMLSerializer().serializeToString(clone);
    const style = win.getComputedStyle(target);
    if (viewport && label === 'canvas' && win.innerWidth > 0 && win.innerHeight > 0) {
      // An agent sees what the user sees: the scrolled window, not the whole page squeezed under the size cap.
      size.width = Math.round(win.innerWidth);
      size.height = Math.round(win.innerHeight);
      const x = Math.round(rect.left - (parseFloat(style.marginLeft) || 0)), y = Math.round(rect.top - (parseFloat(style.marginTop) || 0));
      html = '<div style="transform:translate(' + x + 'px,' + y + 'px)">' + html + '</div>';
    }
    return { label, width: size.width, height: size.height, css, html, background: style.backgroundColor || '' };
  }

  /** Box, the styles get_selection reports, and child count, for any stamped element. */
  function inspectElement(source: string) {
    const target = stampedElements().filter(el => matchSource(el, source))[0];
    if (!target) return null;
    const rect = target.getBoundingClientRect();
    const cs = win.getComputedStyle(target);
    const keys = ['display', 'flexDirection', 'gap', 'width', 'height', 'padding', 'margin', 'color', 'backgroundColor',
      'fontSize', 'fontWeight', 'fontFamily', 'lineHeight', 'borderRadius', 'opacity'];
    const styles: Record<string, string> = {};
    for (let i = 0; i < keys.length; i++) if (cs[keys[i]] != null && cs[keys[i]] !== '') styles[keys[i]] = String(cs[keys[i]]);
    const kids = target.children;
    return {
      source: target.getAttribute(attributes.source) || source,
      tag: String(target.tagName || '').toLowerCase(),
      className: target.getAttribute('class') || '',
      box: {
        x: Math.round(rect.left + (win.scrollX || 0)),
        y: Math.round(rect.top + (win.scrollY || 0)),
        width: Math.round(rect.width),
        height: Math.round(rect.height),
      },
      styles,
      childCount: kids ? kids.length : 0,
    };
  }

  return function run(query: string, payload: any): unknown {
    payload = payload || {};
    switch (query) {
      case 'container-at': return containerAt(Number(payload.x), Number(payload.y));
      case 'first-container': return firstContainer();
      case 'element-at': {
        // The authored element under a comment pin.
        let el = doc.elementFromPoint(Number(payload.x), Number(payload.y));
        while (el && !el.hasAttribute(attributes.source)) el = el.parentElement;
        return el ? { source: el.getAttribute(attributes.source), tag: el.localName } : null;
      }
      case 'overruled': return overruled(String(payload.source), payload.styles as Record<string, string>);
      case 'sources': return stampedElements().map(el => el.getAttribute(attributes.source));
      case 'link-info': {
        const all = stampedElements().filter(item => matchSource(item, String(payload.source || ''))), el = all[0];
        if (!el) return null;
        const overlayOf = (item: any) => {
          const overlay = item.parentElement && item.parentElement.closest ? item.parentElement.closest('[popover]') : null;
          return overlay ? overlay.id || null : null;
        };
        // One source can render in several places, and Close writes one target for all of them.
        const around = all.map(overlayOf), shared = around.every(id => id === around[0]);
        return { tag: el.localName, href: el.getAttribute('href'), target: el.getAttribute('target'), rel: el.getAttribute('rel'),
          type: el.getAttribute('type'), popoverTarget: el.getAttribute('popovertarget'), popoverAction: el.getAttribute('popovertargetaction'),
          inPopover: shared ? around[0] : null, overlayMixed: !shared, className: el.getAttribute('class') || '', style: el.getAttribute('style') || '',
          transition: el.getAttribute('data-transition') };
      }
      case 'ids': {
        // How many elements use each id: a fragment link goes to the first, so only unique ids are targets.
        // No prototype, so ids like "constructor" count from zero.
        const counts: Record<string, number> = Object.create(null), popovers: Record<string, boolean> = Object.create(null);
        Array.prototype.forEach.call(doc.querySelectorAll('[id]'), (el: any) => {
          counts[el.id] = (counts[el.id] || 0) + 1;
          if (el.hasAttribute('popover')) popovers[el.id] = true;
        });
        return Object.keys(counts).filter(id => !/^_*glide/i.test(id)).map(id => ({ id, count: counts[id], popover: !!popovers[id] }));
      }
      case 'show-popover': {
        // A closed overlay is not rendered, so the editor opens it to make it selectable.
        const el = doc.getElementById(String(payload.id || ''));
        if (!el || typeof el.showPopover !== 'function') return false;
        try { el.showPopover(); return true; } catch (_) { return false; }
      }
      case 'export': return exportData(typeof payload.source === 'string' ? payload.source : undefined, payload.strict === true, payload.viewport === true);
      case 'outer-html': {
        const target = stampedElements().filter(el => matchSource(el, String(payload.source || '')))[0];
        if (!target) return null;
        const clone = target.cloneNode(true);
        const stripGlide = (el: any) => {
          const attrs = el.attributes ? Array.prototype.slice.call(el.attributes) : [];
          for (let i = 0; i < attrs.length; i++) {
            const name = String(attrs[i].name || '').toLowerCase();
            if (name.indexOf('data-gl-') === 0 || name.indexOf('data-glide-') === 0) el.removeAttribute(attrs[i].name);
          }
          el.removeAttribute(attributes.source);
          el.removeAttribute(attributes.selected);
          el.removeAttribute(attributes.hover);
        };
        stripGlide(clone);
        Array.prototype.forEach.call(clone.querySelectorAll('*'), stripGlide);
        return typeof clone.outerHTML === 'string' ? clone.outerHTML : new win.XMLSerializer().serializeToString(clone);
      }
      case 'inspect': return inspectElement(typeof payload.source === 'string' ? payload.source : '');
      case 'dom-tree': {
        const skip: Record<string, number> = { SCRIPT: 1, STYLE: 1, NOSCRIPT: 1, TEMPLATE: 1, META: 1, LINK: 1, TITLE: 1 };
        const serialize = (el: any, depth: number): any => {
          if (!el || el.nodeType !== 1) return null;
          if (skip[el.tagName]) return null;
          if (el.hasAttribute && el.hasAttribute('data-glide-bridge')) return null;
          if (el.id === '__glide_styles__' || el.id === '__glide_workspace_layers__') return null;
          const tag = String(el.tagName || '').toLowerCase();
          const stamped = el.getAttribute ? el.getAttribute(attributes.source) : null;
          let id = stamped || '';
          if (!id) {
            if (el.id && /^[a-zA-Z_-][a-zA-Z0-9_-]*$/.test(el.id)) id = '#' + el.id;
            else {
              const parts: string[] = [];
              let cur = el;
              while (cur && cur !== doc.body && cur !== doc.documentElement && parts.length < 6) {
                const t = String(cur.tagName || '').toLowerCase();
                const parent = cur.parentNode;
                let idx = 1;
                if (parent && parent.children) {
                  for (let k = 0; k < parent.children.length; k++) {
                    if (parent.children[k] === cur) break;
                    if (parent.children[k].tagName === cur.tagName) idx++;
                  }
                }
                parts.unshift(t + ':nth-of-type(' + idx + ')');
                cur = parent;
              }
              id = parts.join(' > ') || tag;
            }
          }
          const cls = (typeof el.className === 'string' ? el.className : (el.getAttribute ? (el.getAttribute('class') || '') : '')).trim();
          let text = '';
          if (el.childNodes) {
            for (let c = 0; c < el.childNodes.length; c++) {
              if (el.childNodes[c].nodeType === 3) text += el.childNodes[c].textContent || '';
            }
          }
          text = text.trim().replace(/\s+/g, ' ').slice(0, 60);
          const children: any[] = [];
          if (depth < 12 && el.children) {
            for (let i = 0; i < el.children.length; i++) {
              const child = serialize(el.children[i], depth + 1);
              if (child) children.push(child);
            }
          }
          return {
            id,
            name: tag,
            className: cls,
            text: text || undefined,
            alt: tag === 'img' && el.getAttribute ? (el.getAttribute('alt') || undefined) : undefined,
            src: tag === 'img' && el.getAttribute ? (el.getAttribute('src') || undefined) : undefined,
            children,
          };
        };
        const out: any[] = [];
        if (doc.body && doc.body.children) {
          for (let i = 0; i < doc.body.children.length; i++) {
            const node = serialize(doc.body.children[i], 0);
            if (node) out.push(node);
          }
        }
        return out;
      }
      case 'print': win.focus(); win.print(); return true;
      // The editor kept canvas notes in this origin's storage before it moved to its own origin.
      case 'notes': return win.localStorage.getItem('glide_canvas_comments');
      default: return null;
    }
  };
}
