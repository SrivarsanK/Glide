interface SnapRect {
  left: number;
  top: number;
  right: number;
  bottom: number;
  width: number;
  height: number;
  isParent?: boolean;
}

// Project both directions onto the same axis. For x, low/high are the top and bottom.
interface Span {
  start: number;
  end: number;
  low: number;
  high: number;
}

interface SnapLine {
  pos: number;
  center: boolean;
  order: number;
  low: number;
  high: number;
}

interface GapTarget {
  pos: number;
  low: number;
  high: number;
  first: number;
  second: number;
  size: number;
}

interface SnapUserGuide {
  axis: string;
  position: number;
}

type SnapGuide =
  | { type: 'snap-line'; x1: number; y1: number; x2: number; y2: number }
  | { type: 'snap-line'; axis: 'x' | 'y'; position: number }
  | { type: 'distance-indicator'; x1: number; y1: number; x2: number; y2: number; text: string };

/**
 * Self-contained snapping and gap/distance guide engine injected into the page bridge via `.toString()`.
 * Keeps no imports or outer module references so serialized bridge output compiles cleanly in page context.
 */
export function createBridgeSnap(
  snapThresholdPx: number,
  maxGapDetection?: number,
  maxDistanceIndicator?: number,
) {
  const gapDetectionLimit = typeof maxGapDetection === 'number' && maxGapDetection > 0 ? maxGapDetection : 500;
  const distanceIndicatorLimit = typeof maxDistanceIndicator === 'number' && maxDistanceIndicator > 0 ? maxDistanceIndicator : 120;
  const tieTolerance = 1e-9; // Decimal CSS coordinates can round differently on either side of an anchor.

  function lowerBound<K extends 'pos' | 'start' | 'end'>(items: Record<K, number>[], key: K, value: number) {
    let lo = 0;
    let hi = items.length;
    while (lo < hi) {
      const mid = (lo + hi) >>> 1;
      if (items[mid][key] < value) lo = mid + 1;
      else hi = mid;
    }
    return lo;
  }

  function contains(outer: Span, inner: Span) {
    return outer.start <= inner.start && outer.end >= inner.end && outer.low <= inner.low && outer.high >= inner.high;
  }

  // Sweep the trailing edges. At A.end, the active boxes already extend into
  // the corridor. Each new leading edge B.start closes another part of A's
  // visible band for subsequent boxes. Touching a boundary does not block.
  function gapTargets(starts: Span[], ends: Span[], size: number) {
    const targets: GapTarget[] = [];
    const active = new Set<Span>();
    const blockers: Span[] = [];
    // Outer placements introduce a second corridor. The prefix maximum lets
    // us stop looking left as soon as no earlier box can reach that corridor.
    const farthestEnd: number[] = [];
    let farthest = -Infinity;
    for (const s of starts) {
      farthest = Math.max(farthest, s.end);
      farthestEnd.push(farthest);
    }
    function clearExtension(left: number, right: number, low: number, high: number, a: Span, b: Span) {
      for (let i = lowerBound(starts, 'start', right) - 1; i >= 0 && farthestEnd[i] > left; i--) {
        const c = starts[i];
        if (c.end <= left || c.low >= high || c.high <= low) continue;
        if (contains(c, a) && contains(c, b)) continue;
        return false;
      }
      return true;
    }

    let next = 0;
    for (const a of ends) {
      while (next < starts.length && starts[next].start <= a.end) {
        const c = starts[next++];
        if (c.end > a.end) active.add(c);
      }
      active.delete(a);
      blockers.length = 0;
      for (const c of active) {
        if (c.end > a.end && c.low < a.high && c.high > a.low) blockers.push(c);
      }

      let limit = a.end + size + 2 * gapDetectionLimit;
      for (let j = next; j < starts.length; j++) {
        const b = starts[j];
        if (b.start > limit) break;
        const low = Math.max(a.low, b.low);
        const high = Math.min(a.high, b.high);
        if (low >= high) continue;

        let visible = true;
        for (const c of blockers) {
          if (c.start >= b.start) break;
          if (c.low >= high || c.high <= low) continue;
          // A group around the pair does not occupy the space between the two.
          if (contains(c, a) && contains(c, b)) continue;
          visible = false;
          break;
        }
        blockers.push(b);
        if (low === a.low && high === a.high) limit = b.start;
        if (!visible) continue;

        const gap = b.start - a.end;
        if (gap < gapDetectionLimit) {
          if (clearExtension(b.end, b.end + gap, low, high, a, b)) {
            targets.push({ pos: b.end + gap, low, high, first: a.end, second: b.end, size: gap });
          }
          if (clearExtension(a.start - gap, a.start, low, high, a, b)) {
            targets.push({ pos: a.start - gap - size, low, high, first: a.start - gap, second: a.end, size: gap });
          }
        }
        const side = (gap - size) / 2;
        if (side > 0 && side < gapDetectionLimit) {
          targets.push({ pos: a.end + side, low, high, first: a.end, second: b.start - side, size: side });
        }
      }
    }
    return targets.sort((a, b) => a.pos - b.pos);
  }

  function prepareAxis(axis: 'x' | 'y', origin: number, size: number, siblings: SnapRect[]) {
    const starts: Span[] = [];
    let parent: Span | null = null;
    const lines = new Map<number, SnapLine>();
    function addLine(pos: number, center: boolean, span: Span) {
      const line = lines.get(pos);
      if (!line) {
        lines.set(pos, { pos, center, order: starts.length, low: span.low, high: span.high });
        return;
      }
      line.low = Math.min(line.low, span.low);
      line.high = Math.max(line.high, span.high);
      if (line.center && !center) {
        line.center = false;
        line.order = starts.length;
      }
    }
    for (const r of siblings) {
      if (r.width <= 0 || r.height <= 0) continue;
      const span = axis === 'x'
        ? { start: r.left, end: r.right, low: r.top, high: r.bottom }
        : { start: r.top, end: r.bottom, low: r.left, high: r.right };
      starts.push(span);
      if (r.isParent) parent = span;
      addLine(span.start, false, span);
      addLine(span.end, false, span);
      addLine((span.start + span.end) / 2, true, span);
    }
    starts.sort((a, b) => a.start - b.start);
    const ends = starts.slice().sort((a, b) => a.end - b.end);
    // The parent only aligns. Its children can overflow it, so its box says nothing about the gaps between them.
    const inGaps = (span: Span) => span !== parent;
    return {
      axis, origin, size, starts, ends,
      lines: Array.from(lines.values()).sort((a, b) => a.pos - b.pos),
      gaps: gapTargets(starts.filter(inGaps), ends.filter(inGaps), size),
      // Reuse only the search state. Returned guide arrays belong to the caller.
      start: origin,
      line: null as SnapLine | null,
      ruler: null as number | null,
      gap: null as GapTarget | null,
    };
  }

  type Axis = ReturnType<typeof prepareAxis>;

  function align(axis: Axis, offset: number, rulers: SnapUserGuide[]) {
    const start = axis.origin + offset;
    axis.start = start;
    axis.line = null;
    axis.ruler = null;
    axis.gap = null;
    let best = Infinity;
    let center = true;
    let rank = Infinity;
    // Keep the original anchor and sibling order for ties after edge priority.
    for (let i = 0; i < 3; i++) {
      const shift = i === 0 ? 0 : i === 1 ? axis.size : axis.size / 2;
      const anchor = start + shift;
      const base = i * (axis.starts.length + 1);
      for (let j = lowerBound(axis.lines, 'pos', anchor - snapThresholdPx); j < axis.lines.length; j++) {
        const line = axis.lines[j];
        if (line.pos > anchor + snapThresholdPx) break;
        const delta = Math.abs(line.pos - anchor);
        if (delta > best + tieTolerance) continue;
        if (Math.abs(delta - best) <= tieTolerance && (line.center !== center ? line.center : base + line.order >= rank)) continue;
        best = delta;
        center = line.center;
        rank = base + line.order;
        axis.line = line;
        axis.ruler = null;
        axis.start = line.pos - shift;
      }
      // Ruler guides can change during a drag without invalidating sibling geometry.
      for (const ruler of rulers) {
        if (ruler.axis !== axis.axis) continue;
        const delta = Math.abs(ruler.position - anchor);
        if (delta > snapThresholdPx || delta > best + tieTolerance || (Math.abs(delta - best) <= tieTolerance && !center)) continue;
        best = delta;
        center = false;
        rank = base + axis.starts.length + 1;
        axis.line = null;
        axis.ruler = ruler.position;
        axis.start = ruler.position - shift;
      }
    }
  }

  function distribute(axis: Axis, cross: Axis) {
    if (axis.line || axis.ruler !== null) return;
    let best = snapThresholdPx;
    for (let i = lowerBound(axis.gaps, 'pos', axis.start - best); i < axis.gaps.length; i++) {
      const gap = axis.gaps[i];
      if (gap.pos >= axis.start + best) break;
      if (gap.low >= cross.start + cross.size || gap.high <= cross.start) continue;
      if (cross.gap && (gap.pos >= cross.gap.high || gap.pos + axis.size <= cross.gap.low)) continue;
      const delta = Math.abs(gap.pos - axis.start);
      if (delta < best) {
        best = delta;
        axis.gap = gap;
      }
    }
    if (axis.gap) axis.start = axis.gap.pos;
  }

  function distance(guides: SnapGuide[], axis: Axis, start: number, end: number, mid: number) {
    const text = Math.round(end - start) + 'px';
    guides.push(axis.axis === 'x'
      ? { type: 'distance-indicator', x1: start, y1: mid, x2: end, y2: mid, text }
      : { type: 'distance-indicator', x1: mid, y1: start, x2: mid, y2: end, text });
  }

  function drawGuides(guides: SnapGuide[], axis: Axis, cross: Axis) {
    const { line, ruler, gap } = axis;
    const end = cross.start + cross.size;
    if (line) {
      const low = Math.min(cross.start, line.low);
      const high = Math.max(end, line.high);
      guides.push(axis.axis === 'x'
        ? { type: 'snap-line', x1: line.pos, y1: low, x2: line.pos, y2: high }
        : { type: 'snap-line', x1: low, y1: line.pos, x2: high, y2: line.pos });
    } else if (ruler !== null) {
      guides.push({ type: 'snap-line', axis: axis.axis, position: ruler });
    } else if (gap) {
      const mid = (Math.max(cross.start, gap.low) + Math.min(end, gap.high)) / 2;
      distance(guides, axis, gap.first, gap.first + gap.size, mid);
      distance(guides, axis, gap.second, gap.second + gap.size, mid);
    }
  }

  function nearbyDistances(guides: SnapGuide[], axis: Axis, cross: Axis) {
    const end = axis.start + axis.size;
    const crossEnd = cross.start + cross.size;
    const mid = cross.start + cross.size / 2;
    for (let i = lowerBound(axis.ends, 'end', axis.start) - 1; i >= 0; i--) {
      const s = axis.ends[i];
      if (axis.start - s.end >= distanceIndicatorLimit) break;
      if (Math.abs(cross.start - s.low) < 2 || Math.abs(crossEnd - s.high) < 2) {
        distance(guides, axis, s.end, axis.start, mid);
      }
    }
    for (let i = lowerBound(axis.starts, 'start', end); i < axis.starts.length; i++) {
      const s = axis.starts[i];
      if (s.start - end >= distanceIndicatorLimit) break;
      if (s.start > end && (Math.abs(cross.start - s.low) < 2 || Math.abs(crossEnd - s.high) < 2)) {
        distance(guides, axis, end, s.start, mid);
      }
    }
  }

  const noRulers: SnapUserGuide[] = [];

  function prepareSnapIndex(dragRect: SnapRect, siblings: SnapRect[]) {
    const x = prepareAxis('x', dragRect.left, dragRect.width, siblings);
    const y = prepareAxis('y', dragRect.top, dragRect.height, siblings);
    return function resolve(dx: number, dy: number, userGuides = noRulers) {
      align(x, dx, userGuides);
      align(y, dy, userGuides);
      distribute(x, y);
      distribute(y, x);
      const guides: SnapGuide[] = [];
      drawGuides(guides, x, y);
      drawGuides(guides, y, x);
      if (!x.gap && !y.gap) {
        nearbyDistances(guides, x, y);
        nearbyDistances(guides, y, x);
      }
      return {
        dx: x.line || x.gap || x.ruler !== null ? x.start - x.origin : dx,
        dy: y.line || y.gap || y.ruler !== null ? y.start - y.origin : dy,
        guides,
      };
    };
  }

  function resolveObjectSnap(dragRect: SnapRect, dx: number, dy: number, siblings: SnapRect[], userGuides?: SnapUserGuide[]) {
    return prepareSnapIndex(dragRect, siblings)(dx, dy, userGuides);
  }

  return { prepareSnapIndex, resolveObjectSnap };
}
