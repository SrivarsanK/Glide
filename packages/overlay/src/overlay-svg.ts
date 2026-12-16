interface OverlayRect {
  x?: number;
  y?: number;
  left?: number;
  top?: number;
  width?: number;
  height?: number;
  group?: boolean;
}

interface OverlayGuide {
  axis: 'x' | 'y';
  position: number;
}

interface OverlaySnapGuide {
  type?: string;
  axis?: 'x' | 'y';
  position?: number | string;
  x1?: number | string;
  y1?: number | string;
  x2?: number | string;
  y2?: number | string;
  text?: string;
}

interface OverlayResizeHandle {
  x: number;
  y: number;
  cursor: string;
  dir: string;
}

interface OverlaySelectedElement {
  source: string;
  tagName?: string;
}

interface OverlayState {
  selectedElement: OverlaySelectedElement | null;
  selectedRects: OverlayRect[] | null;
  selectedSources: string[];
  hoveredRect: OverlayRect | null;
  hoveredElement: { source: string } | null;
  altPressed: boolean;
  zoomLevel: number;
  guidesVisible: boolean;
  guides: OverlayGuide[];
}

interface OverlaySvgDeps {
  getState: () => OverlayState;
  parseSource: (source: string) => { file: string; line: number | string } | null;
  isSourceSelected: (source: string, selected: string[]) => boolean;
  drawPenAnchors: (rect: OverlayRect) => void;
  primaryPreview: () => HTMLIFrameElement | null;
  onResizeStart: (pos: OverlayResizeHandle, rect: OverlayRect, event: PointerEvent) => void;
  onGuideDragStart: (index: number, axis: 'x' | 'y') => void;
}

/**
 * Browser-injected SVG overlay factory (`selection-group`, snap guides, distance indicators, and user guides).
 * Serialized into the served editor script via `.toString()`, so this module must stay self-contained.
 */
export function createOverlaySvg(deps: OverlaySvgDeps) {
  const svg = typeof document !== 'undefined' ? document.getElementById('overlay-svg') : null;
  const SVG_NS = 'http://www.w3.org/2000/svg';

  function rectOrigin(rect: OverlayRect): { x: number; y: number } {
    let x = 0;
    if (rect.x !== undefined) x = rect.x;
    else if (rect.left !== undefined) x = rect.left;
    let y = 0;
    if (rect.y !== undefined) y = rect.y;
    else if (rect.top !== undefined) y = rect.top;
    return { x, y };
  }

  function clearOverlay() {
    const g = document.getElementById('selection-group');
    if (g) {
      g.innerHTML = '';
      g.removeAttribute('transform');
    }
    if (svg) {
      const hoverRects = Array.from(svg.querySelectorAll('.glide-hover-rect'));
      hoverRects.forEach((r) => svg.removeChild(r));
    }

    const gGroup = document.getElementById('snap-guides-group');
    if (gGroup) {
      gGroup.innerHTML = '';
    }

    document.querySelectorAll('.glide-measure-element').forEach((el) => el.remove());
  }

  function createSelectionGroup() {
    const g = document.createElementNS(SVG_NS, 'g');
    g.id = 'selection-group';
    if (svg) svg.appendChild(g);
    return g;
  }

  function scaleSelectionLabel(group: Element) {
    const st = deps.getState();
    const el = group as HTMLElement;
    group.setAttribute(
      'transform',
      'translate(' + el.dataset.x + ',' + el.dataset.y + ') scale(' + (1 / (st.zoomLevel || 1)) + ')',
    );
  }

  function drawSelectionBox(rect: OverlayRect, isHover?: boolean, label?: string) {
    const container = isHover ? svg : (document.getElementById('selection-group') || createSelectionGroup());
    if (!container) return;

    const origin = rectOrigin(rect);
    const rx = origin.x;
    const ry = origin.y;
    const rw = rect.width || 0;
    const rh = rect.height || 0;

    const r = document.createElementNS(SVG_NS, 'rect');
    r.setAttribute('x', String(rx));
    r.setAttribute('y', String(ry));
    r.setAttribute('width', String(rw));
    r.setAttribute('height', String(rh));
    r.setAttribute('fill', isHover ? 'none' : 'rgba(56,189,248,0.06)');
    r.setAttribute('stroke', '#38bdf8');
    r.setAttribute('stroke-width', isHover ? '1' : '1.5');
    if (isHover) {
      r.setAttribute('stroke-dasharray', '4 2');
      r.setAttribute('opacity', '0.5');
      r.setAttribute('class', 'glide-hover-rect');
    }
    container.appendChild(r);

    // Resize writes one element's size, so a multi-element bounding box has no handles.
    if (!isHover && !rect.group) {
      const handles: OverlayResizeHandle[] = [
        { x: rx, y: ry, cursor: 'nwse-resize', dir: 'tl' },
        { x: rx + rw, y: ry, cursor: 'nesw-resize', dir: 'tr' },
        { x: rx + rw, y: ry + rh, cursor: 'nwse-resize', dir: 'br' },
        { x: rx, y: ry + rh, cursor: 'nesw-resize', dir: 'bl' },
        { x: rx + rw / 2, y: ry, cursor: 'ns-resize', dir: 'tc' },
        { x: rx + rw, y: ry + rh / 2, cursor: 'ew-resize', dir: 'mr' },
        { x: rx + rw / 2, y: ry + rh, cursor: 'ns-resize', dir: 'bc' },
        { x: rx, y: ry + rh / 2, cursor: 'ew-resize', dir: 'ml' },
      ];
      handles.forEach((pos) => {
        const h = document.createElementNS(SVG_NS, 'rect');
        h.setAttribute('x', String(pos.x - 4));
        h.setAttribute('y', String(pos.y - 4));
        h.setAttribute('width', '8');
        h.setAttribute('height', '8');
        h.setAttribute('fill', '#0b0e14');
        h.setAttribute('stroke', '#38bdf8');
        h.setAttribute('stroke-width', '1.5');
        h.style.cursor = pos.cursor;
        h.style.pointerEvents = 'auto';

        h.addEventListener('pointerdown', (e) => {
          e.stopPropagation();
          e.preventDefault();
          deps.onResizeStart(pos, rect, e as PointerEvent);
        });
        container.appendChild(h);
      });
    }

    if (label) {
      const group = document.createElementNS(SVG_NS, 'g');
      group.setAttribute('class', 'glide-selection-label');
      group.dataset.x = String(rx + rw / 2);
      group.dataset.y = String(ry + rh);
      const text = document.createElementNS(SVG_NS, 'text');
      text.setAttribute('y', '24');
      text.setAttribute('text-anchor', 'middle');
      text.setAttribute('font-size', '11');
      text.setAttribute('font-weight', '500');
      text.setAttribute('fill', '#0b0e14');
      text.style.fontFamily = "'JetBrains Mono', 'Fira Code', monospace";
      text.style.whiteSpace = 'pre';
      text.textContent = label;
      group.appendChild(text);
      container.appendChild(group);
      const width = (typeof text.getComputedTextLength === 'function' ? text.getComputedTextLength() : 0) || label.length * 6.6;
      const pill = document.createElementNS(SVG_NS, 'rect');
      const totalWidth = width + 16;
      pill.setAttribute('x', String(-totalWidth / 2));
      pill.setAttribute('y', '10');
      pill.setAttribute('width', String(totalWidth));
      pill.setAttribute('height', '20');
      pill.setAttribute('rx', '3');
      pill.setAttribute('fill', '#38bdf8');
      group.insertBefore(pill, text);
      scaleSelectionLabel(group);
    }
  }

  function selectionLabel() {
    const st = deps.getState();
    const parsed = st.selectedElement && deps.parseSource(st.selectedElement.source);
    if (!parsed) return '';
    const place = String(parsed.file).split(/[\\/]/).pop() + ':' + parsed.line;
    return st.selectedElement && st.selectedElement.tagName ? st.selectedElement.tagName + '  ' + place : place;
  }

  function drawDistanceIndicators(selRect: OverlayRect, refRect: OverlayRect) {
    if (!selRect || !refRect) return;
    const svgEl = document.getElementById('overlay-svg');
    if (!svgEl) return;

    const selOrigin = rectOrigin(selRect);
    const refOrigin = rectOrigin(refRect);
    const selW = selRect.width || 0;
    const selH = selRect.height || 0;
    const refW = refRect.width || 0;
    const refH = refRect.height || 0;
    const lines: Array<{ x1: number; y1: number; x2: number; y2: number; label: number }> = [];

    if (selOrigin.x + selW <= refOrigin.x) {
      const y = selOrigin.y + selH / 2;
      lines.push({ x1: selOrigin.x + selW, y1: y, x2: refOrigin.x, y2: y, label: Math.round(refOrigin.x - (selOrigin.x + selW)) });
    } else if (refOrigin.x + refW <= selOrigin.x) {
      const y = selOrigin.y + selH / 2;
      lines.push({ x1: refOrigin.x + refW, y1: y, x2: selOrigin.x, y2: y, label: Math.round(selOrigin.x - (refOrigin.x + refW)) });
    }

    if (selOrigin.y + selH <= refOrigin.y) {
      const x = selOrigin.x + selW / 2;
      lines.push({ x1: x, y1: selOrigin.y + selH, x2: x, y2: refOrigin.y, label: Math.round(refOrigin.y - (selOrigin.y + selH)) });
    } else if (refOrigin.y + refH <= selOrigin.y) {
      const x = selOrigin.x + selW / 2;
      lines.push({ x1: x, y1: refOrigin.y + refH, x2: x, y2: selOrigin.y, label: Math.round(selOrigin.y - (refOrigin.y + refH)) });
    }

    lines.forEach((l) => {
      if (l.label <= 0) return;
      const line = document.createElementNS(SVG_NS, 'line');
      line.setAttribute('x1', String(l.x1));
      line.setAttribute('y1', String(l.y1));
      line.setAttribute('x2', String(l.x2));
      line.setAttribute('y2', String(l.y2));
      line.setAttribute('stroke', '#ff4444');
      line.setAttribute('stroke-width', '1.5');
      line.classList.add('glide-measure-element');
      svgEl.appendChild(line);

      const txt = document.createElementNS(SVG_NS, 'text');
      txt.setAttribute('x', String((l.x1 + l.x2) / 2));
      txt.setAttribute('y', String((l.y1 + l.y2) / 2 - 4));
      txt.setAttribute('fill', '#ff4444');
      txt.setAttribute('font-size', '10');
      txt.setAttribute('font-family', 'monospace');
      txt.setAttribute('font-weight', 'bold');
      txt.setAttribute('text-anchor', 'middle');
      txt.textContent = l.label + 'px';
      txt.classList.add('glide-measure-element');
      svgEl.appendChild(txt);
    });
  }

  function syncUserGuidesToIframe() {
    const iframe = deps.primaryPreview();
    if (iframe && iframe.contentWindow) {
      iframe.contentWindow.postMessage({
        type: 'glide:update-user-guides',
        guides: deps.getState().guides,
      }, '*');
    }
  }

  function drawGuides() {
    const svgEl = document.getElementById('overlay-svg');
    if (!svgEl) return;

    document.querySelectorAll('.glide-guide-line').forEach((el) => el.remove());
    const st = deps.getState();
    if (!st.guidesVisible) return;

    st.guides.forEach((g, idx) => {
      const line = document.createElementNS(SVG_NS, 'line');
      line.classList.add('glide-guide-line');
      line.dataset.index = String(idx);

      if (g.axis === 'x') {
        line.setAttribute('x1', String(g.position));
        line.setAttribute('y1', '-5000');
        line.setAttribute('x2', String(g.position));
        line.setAttribute('y2', '5000');
        line.style.cursor = 'ew-resize';
      } else {
        line.setAttribute('x1', '-5000');
        line.setAttribute('y1', String(g.position));
        line.setAttribute('x2', '5000');
        line.setAttribute('y2', String(g.position));
        line.style.cursor = 'ns-resize';
      }
      line.setAttribute('stroke', '#38bdf8');
      line.setAttribute('stroke-width', '1.5');
      line.setAttribute('pointer-events', 'auto');

      line.addEventListener('pointerdown', (e) => {
        e.stopPropagation();
        deps.onGuideDragStart(idx, g.axis);
        if (typeof line.setPointerCapture === 'function') line.setPointerCapture((e as PointerEvent).pointerId);
      });

      line.addEventListener('dblclick', (e) => {
        e.stopPropagation();
        st.guides.splice(idx, 1);
        drawGuides();
        syncUserGuidesToIframe();
      });

      svgEl.appendChild(line);
    });
  }

  function drawOverlay() {
    clearOverlay();
    const st = deps.getState();
    if (st.selectedRects && st.selectedRects.length > 0) {
      if (st.selectedRects.length === 1) {
        if (st.selectedRects[0]) {
          drawSelectionBox(st.selectedRects[0], false, selectionLabel());
          deps.drawPenAnchors(st.selectedRects[0]);
          if (st.altPressed && st.hoveredRect && st.hoveredElement && !deps.isSourceSelected(st.hoveredElement.source, st.selectedSources)) {
            drawDistanceIndicators(st.selectedRects[0], st.hoveredRect);
          }
        }
      } else {
        let minX = Infinity;
        let minY = Infinity;
        let maxX = -Infinity;
        let maxY = -Infinity;
        st.selectedRects.forEach((r) => {
          if (r) {
            const origin = rectOrigin(r);
            const rw = r.width || 0;
            const rh = r.height || 0;
            minX = Math.min(minX, origin.x);
            minY = Math.min(minY, origin.y);
            maxX = Math.max(maxX, origin.x + rw);
            maxY = Math.max(maxY, origin.y + rh);
          }
        });
        if (minX !== Infinity) {
          drawSelectionBox({
            x: minX,
            y: minY,
            width: maxX - minX,
            height: maxY - minY,
            group: true,
          }, false);
        }
      }
    }
    if (st.hoveredRect && (!st.hoveredElement || !deps.isSourceSelected(st.hoveredElement.source, st.selectedSources))) {
      drawSelectionBox(st.hoveredRect, true);
    }
    drawGuides();
  }

  function renderSnapGuides(snapGuides: OverlaySnapGuide[]) {
    if (!svg) return;
    let gGroup = document.getElementById('snap-guides-group');
    if (!gGroup) {
      gGroup = document.createElementNS(SVG_NS, 'g') as unknown as HTMLElement;
      gGroup.id = 'snap-guides-group';
      svg.appendChild(gGroup);
    }
    gGroup.innerHTML = '';

    snapGuides.forEach((guide) => {
      if (guide.type === 'distance-indicator') {
        const x1 = Number(guide.x1 ?? 0);
        const y1 = Number(guide.y1 ?? 0);
        const x2 = Number(guide.x2 ?? 0);
        const y2 = Number(guide.y2 ?? 0);

        const line = document.createElementNS(SVG_NS, 'line');
        line.setAttribute('x1', String(x1));
        line.setAttribute('y1', String(y1));
        line.setAttribute('x2', String(x2));
        line.setAttribute('y2', String(y2));
        line.setAttribute('stroke', '#ff4444');
        line.setAttribute('stroke-width', '1.5');
        gGroup.appendChild(line);

        const tick1 = document.createElementNS(SVG_NS, 'line');
        if (y1 === y2) {
          tick1.setAttribute('x1', String(x1));
          tick1.setAttribute('y1', String(y1 - 4));
          tick1.setAttribute('x2', String(x1));
          tick1.setAttribute('y2', String(y1 + 4));
        } else {
          tick1.setAttribute('x1', String(x1 - 4));
          tick1.setAttribute('y1', String(y1));
          tick1.setAttribute('x2', String(x1 + 4));
          tick1.setAttribute('y2', String(y1));
        }
        tick1.setAttribute('stroke', '#ff4444');
        tick1.setAttribute('stroke-width', '1.5');
        gGroup.appendChild(tick1);

        const tick2 = document.createElementNS(SVG_NS, 'line');
        if (y1 === y2) {
          tick2.setAttribute('x1', String(x2));
          tick2.setAttribute('y1', String(y2 - 4));
          tick2.setAttribute('x2', String(x2));
          tick2.setAttribute('y2', String(y2 + 4));
        } else {
          tick2.setAttribute('x1', String(x2 - 4));
          tick2.setAttribute('y1', String(y2));
          tick2.setAttribute('x2', String(x2 + 4));
          tick2.setAttribute('y2', String(y2));
        }
        tick2.setAttribute('stroke', '#ff4444');
        tick2.setAttribute('stroke-width', '1.5');
        gGroup.appendChild(tick2);

        const midX = (x1 + x2) / 2;
        const midY = (y1 + y2) / 2;

        const textBg = document.createElementNS(SVG_NS, 'rect');
        textBg.setAttribute('x', String(midX - 16));
        textBg.setAttribute('y', String(midY - 8));
        textBg.setAttribute('width', '32');
        textBg.setAttribute('height', '16');
        textBg.setAttribute('fill', '#ff4444');
        textBg.setAttribute('rx', '3');
        gGroup.appendChild(textBg);

        const text = document.createElementNS(SVG_NS, 'text');
        text.setAttribute('x', String(midX));
        text.setAttribute('y', String(midY + 4));
        text.setAttribute('text-anchor', 'middle');
        text.setAttribute('fill', '#ffffff');
        text.setAttribute('font-size', '9px');
        text.setAttribute('font-family', 'monospace');
        text.setAttribute('font-weight', '700');
        text.textContent = (guide.text || '').replace('px', '');
        gGroup.appendChild(text);
      } else {
        const line = document.createElementNS(SVG_NS, 'line');
        if (guide.x1 !== undefined) {
          line.setAttribute('x1', String(guide.x1));
          line.setAttribute('y1', String(guide.y1 ?? 0));
          line.setAttribute('x2', String(guide.x2 ?? 0));
          line.setAttribute('y2', String(guide.y2 ?? 0));
        } else if (guide.axis === 'x') {
          line.setAttribute('x1', String(guide.position ?? 0));
          line.setAttribute('y1', '0');
          line.setAttribute('x2', String(guide.position ?? 0));
          line.setAttribute('y2', '100%');
        } else {
          line.setAttribute('x1', '0');
          line.setAttribute('y1', String(guide.position ?? 0));
          line.setAttribute('x2', '100%');
          line.setAttribute('y2', String(guide.position ?? 0));
        }
        line.setAttribute('stroke', '#ff4444');
        line.setAttribute('stroke-width', '1');
        gGroup.appendChild(line);
      }
    });
  }

  return {
    svg,
    clearOverlay,
    createSelectionGroup,
    drawSelectionBox,
    scaleSelectionLabel,
    selectionLabel,
    drawDistanceIndicators,
    drawGuides,
    drawOverlay,
    renderSnapGuides,
    syncUserGuidesToIframe,
  };
}
