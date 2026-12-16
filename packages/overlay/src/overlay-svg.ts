/**
 * Browser-injected SVG overlay factory (`selection-group`, snap guides, distance indicators, and user guides).
 * Serialized into the served editor script via `.toString()`, so this module must stay self-contained.
 */
export function createOverlaySvg(deps: any) {
  const svg = typeof document !== 'undefined' ? document.getElementById('overlay-svg') : null;

  function clearOverlay() {
    const g = document.getElementById('selection-group');
    if (g) {
      g.innerHTML = '';
      g.removeAttribute('transform');
    }
    if (svg) {
      const hoverRects = Array.from(svg.querySelectorAll('.glide-hover-rect'));
      hoverRects.forEach((r: any) => svg.removeChild(r));
    }

    const gGroup = document.getElementById('snap-guides-group');
    if (gGroup) {
      gGroup.innerHTML = '';
    }

    document.querySelectorAll('.glide-measure-element').forEach((el: any) => el.remove());
  }

  function createSelectionGroup() {
    const g = document.createElementNS('http://www.w3.org/2000/svg', 'g');
    g.id = 'selection-group';
    if (svg) svg.appendChild(g);
    return g;
  }

  function scaleSelectionLabel(group: any) {
    const st = deps.getState();
    group.setAttribute(
      'transform',
      'translate(' + group.dataset.x + ',' + group.dataset.y + ') scale(' + (1 / (st.zoomLevel || 1)) + ')',
    );
  }

  function drawSelectionBox(rect: any, isHover?: boolean, label?: string) {
    const container = isHover ? svg : (document.getElementById('selection-group') || createSelectionGroup());
    if (!container) return;

    const rx = rect.x !== undefined ? rect.x : (rect.left !== undefined ? rect.left : 0);
    const ry = rect.y !== undefined ? rect.y : (rect.top !== undefined ? rect.top : 0);
    const rw = rect.width || 0;
    const rh = rect.height || 0;

    const r = document.createElementNS('http://www.w3.org/2000/svg', 'rect');
    r.setAttribute('x', rx);
    r.setAttribute('y', ry);
    r.setAttribute('width', rw);
    r.setAttribute('height', rh);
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
      const handles = [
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
        const h = document.createElementNS('http://www.w3.org/2000/svg', 'rect');
        h.setAttribute('x', String(pos.x - 4));
        h.setAttribute('y', String(pos.y - 4));
        h.setAttribute('width', '8');
        h.setAttribute('height', '8');
        h.setAttribute('fill', '#0b0e14');
        h.setAttribute('stroke', '#38bdf8');
        h.setAttribute('stroke-width', '1.5');
        h.style.cursor = pos.cursor;
        h.style.pointerEvents = 'auto';

        h.addEventListener('pointerdown', (e: any) => {
          e.stopPropagation();
          e.preventDefault();
          deps.onResizeStart(pos, rect, e);
        });
        container.appendChild(h);
      });
    }

    if (label) {
      const group = document.createElementNS('http://www.w3.org/2000/svg', 'g');
      group.setAttribute('class', 'glide-selection-label');
      group.dataset.x = String(rx + rw / 2);
      group.dataset.y = String(ry + rh);
      const text = document.createElementNS('http://www.w3.org/2000/svg', 'text');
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
      const pill = document.createElementNS('http://www.w3.org/2000/svg', 'rect');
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
    return st.selectedElement.tagName ? st.selectedElement.tagName + '  ' + place : place;
  }

  function drawDistanceIndicators(selRect: any, refRect: any) {
    if (!selRect || !refRect) return;
    const svgEl = document.getElementById('overlay-svg');
    if (!svgEl) return;

    const lines: any[] = [];

    if (selRect.x + selRect.width <= refRect.x) {
      const y = selRect.y + selRect.height / 2;
      lines.push({ x1: selRect.x + selRect.width, y1: y, x2: refRect.x, y2: y, label: Math.round(refRect.x - (selRect.x + selRect.width)) });
    } else if (refRect.x + refRect.width <= selRect.x) {
      const y = selRect.y + selRect.height / 2;
      lines.push({ x1: refRect.x + refRect.width, y1: y, x2: selRect.x, y2: y, label: Math.round(selRect.x - (refRect.x + refRect.width)) });
    }

    if (selRect.y + selRect.height <= refRect.y) {
      const x = selRect.x + selRect.width / 2;
      lines.push({ x1: x, y1: selRect.y + selRect.height, x2: x, y2: refRect.y, label: Math.round(refRect.y - (selRect.y + selRect.height)) });
    } else if (refRect.y + refRect.height <= selRect.y) {
      const x = selRect.x + selRect.width / 2;
      lines.push({ x1: x, y1: refRect.y + refRect.height, x2: x, y2: selRect.y, label: Math.round(selRect.y - (refRect.y + refRect.height)) });
    }

    lines.forEach((l) => {
      if (l.label <= 0) return;
      const line = document.createElementNS('http://www.w3.org/2000/svg', 'line');
      line.setAttribute('x1', l.x1);
      line.setAttribute('y1', l.y1);
      line.setAttribute('x2', l.x2);
      line.setAttribute('y2', l.y2);
      line.setAttribute('stroke', '#ff4444');
      line.setAttribute('stroke-width', '1.5');
      line.classList.add('glide-measure-element');
      svgEl.appendChild(line);

      const txt = document.createElementNS('http://www.w3.org/2000/svg', 'text');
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

    document.querySelectorAll('.glide-guide-line').forEach((el: any) => el.remove());
    const st = deps.getState();
    if (!st.guidesVisible) return;

    st.guides.forEach((g: any, idx: number) => {
      const line = document.createElementNS('http://www.w3.org/2000/svg', 'line');
      line.classList.add('glide-guide-line');
      line.dataset.index = String(idx);

      if (g.axis === 'x') {
        line.setAttribute('x1', g.position);
        line.setAttribute('y1', '-5000');
        line.setAttribute('x2', g.position);
        line.setAttribute('y2', '5000');
        line.style.cursor = 'ew-resize';
      } else {
        line.setAttribute('x1', '-5000');
        line.setAttribute('y1', g.position);
        line.setAttribute('x2', '5000');
        line.setAttribute('y2', g.position);
        line.style.cursor = 'ns-resize';
      }
      line.setAttribute('stroke', '#38bdf8');
      line.setAttribute('stroke-width', '1.5');
      line.setAttribute('pointer-events', 'auto');

      line.addEventListener('pointerdown', (e: any) => {
        e.stopPropagation();
        deps.onGuideDragStart(idx, g.axis);
        if (typeof line.setPointerCapture === 'function') line.setPointerCapture(e.pointerId);
      });

      line.addEventListener('dblclick', (e: any) => {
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
        st.selectedRects.forEach((r: any) => {
          if (r) {
            const rx = r.x !== undefined ? r.x : (r.left !== undefined ? r.left : 0);
            const ry = r.y !== undefined ? r.y : (r.top !== undefined ? r.top : 0);
            const rw = r.width || 0;
            const rh = r.height || 0;
            minX = Math.min(minX, rx);
            minY = Math.min(minY, ry);
            maxX = Math.max(maxX, rx + rw);
            maxY = Math.max(maxY, ry + rh);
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

  function renderSnapGuides(snapGuides: any[]) {
    if (!svg) return;
    let gGroup: any = document.getElementById('snap-guides-group');
    if (!gGroup) {
      gGroup = document.createElementNS('http://www.w3.org/2000/svg', 'g');
      gGroup.id = 'snap-guides-group';
      svg.appendChild(gGroup);
    }
    gGroup.innerHTML = '';

    snapGuides.forEach((guide: any) => {
      if (guide.type === 'distance-indicator') {
        const line = document.createElementNS('http://www.w3.org/2000/svg', 'line');
        line.setAttribute('x1', guide.x1);
        line.setAttribute('y1', guide.y1);
        line.setAttribute('x2', guide.x2);
        line.setAttribute('y2', guide.y2);
        line.setAttribute('stroke', '#ff4444');
        line.setAttribute('stroke-width', '1.5');
        gGroup.appendChild(line);

        const tick1 = document.createElementNS('http://www.w3.org/2000/svg', 'line');
        if (guide.y1 === guide.y2) {
          tick1.setAttribute('x1', guide.x1);
          tick1.setAttribute('y1', String(guide.y1 - 4));
          tick1.setAttribute('x2', guide.x1);
          tick1.setAttribute('y2', String(guide.y1 + 4));
        } else {
          tick1.setAttribute('x1', String(guide.x1 - 4));
          tick1.setAttribute('y1', guide.y1);
          tick1.setAttribute('x2', String(guide.x1 + 4));
          tick1.setAttribute('y2', guide.y1);
        }
        tick1.setAttribute('stroke', '#ff4444');
        tick1.setAttribute('stroke-width', '1.5');
        gGroup.appendChild(tick1);

        const tick2 = document.createElementNS('http://www.w3.org/2000/svg', 'line');
        if (guide.y1 === guide.y2) {
          tick2.setAttribute('x1', guide.x2);
          tick2.setAttribute('y1', String(guide.y2 - 4));
          tick2.setAttribute('x2', guide.x2);
          tick2.setAttribute('y2', String(guide.y2 + 4));
        } else {
          tick2.setAttribute('x1', String(guide.x2 - 4));
          tick2.setAttribute('y1', guide.y2);
          tick2.setAttribute('x2', String(guide.x2 + 4));
          tick2.setAttribute('y2', guide.y2);
        }
        tick2.setAttribute('stroke', '#ff4444');
        tick2.setAttribute('stroke-width', '1.5');
        gGroup.appendChild(tick2);

        const midX = (parseFloat(guide.x1) + parseFloat(guide.x2)) / 2;
        const midY = (parseFloat(guide.y1) + parseFloat(guide.y2)) / 2;

        const textBg = document.createElementNS('http://www.w3.org/2000/svg', 'rect');
        textBg.setAttribute('x', String(midX - 16));
        textBg.setAttribute('y', String(midY - 8));
        textBg.setAttribute('width', '32');
        textBg.setAttribute('height', '16');
        textBg.setAttribute('fill', '#ff4444');
        textBg.setAttribute('rx', '3');
        gGroup.appendChild(textBg);

        const text = document.createElementNS('http://www.w3.org/2000/svg', 'text');
        text.setAttribute('x', String(midX));
        text.setAttribute('y', String(midY + 4));
        text.setAttribute('text-anchor', 'middle');
        text.setAttribute('fill', '#ffffff');
        text.setAttribute('font-size', '9px');
        text.setAttribute('font-family', 'monospace');
        text.setAttribute('font-weight', '700');
        text.textContent = guide.text.replace('px', '');
        gGroup.appendChild(text);
      } else {
        const line = document.createElementNS('http://www.w3.org/2000/svg', 'line');
        if (guide.x1 !== undefined) {
          line.setAttribute('x1', guide.x1);
          line.setAttribute('y1', guide.y1);
          line.setAttribute('x2', guide.x2);
          line.setAttribute('y2', guide.y2);
        } else if (guide.axis === 'x') {
          line.setAttribute('x1', guide.position);
          line.setAttribute('y1', '0');
          line.setAttribute('x2', guide.position);
          line.setAttribute('y2', '100%');
        } else {
          line.setAttribute('x1', '0');
          line.setAttribute('y1', guide.position);
          line.setAttribute('x2', '100%');
          line.setAttribute('y2', guide.position);
        }
        line.setAttribute('stroke', '#ff4444');
        line.setAttribute('stroke-width', '1');
        gGroup.appendChild(line);
      }
    });
  }

  return {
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
