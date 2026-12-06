/**
 * Geometry for the line, arrow, polygon and star tools.
 * polygonPoints stands alone (no imports, no helpers) so the editor can inject it.
 */

/** SVG points for a regular polygon, or a star when `inner` is set. */
export function polygonPoints(width: number, height: number, sides: number, inner?: number): string {
  function round(n: number): number {
    return Math.round(n * 100) / 100;
  }
  const n = Math.max(3, Math.min(12, Math.round(Number(sides)) || 3));
  const w = Math.max(1, Number(width) || 1);
  const h = Math.max(1, Number(height) || 1);
  const star = inner != null && Number.isFinite(Number(inner));
  const ratio = star ? Math.max(0.2, Math.min(0.8, Number(inner))) : 1;
  const count = star ? n * 2 : n;
  const parts: string[] = [];
  for (let i = 0; i < count; i++) {
    const ring = star && i % 2 === 1 ? ratio : 1;
    const angle = -Math.PI / 2 + (Math.PI * 2 * i) / count;
    parts.push(round(w / 2 + (w / 2) * ring * Math.cos(angle)) + ',' + round(h / 2 + (h / 2) * ring * Math.sin(angle)));
  }
  return parts.join(' ');
}

/** Polygon and star side counts stay between 3 and 12. */
export function clampShapeCount(sides: unknown, fallback = 3): number {
  const n = Math.round(Number(sides));
  if (!Number.isFinite(n)) return fallback;
  return Math.max(3, Math.min(12, n));
}

/** A star's inner radius stays between 0.2 and 0.8 of the outer one. */
export function clampShapeInner(inner: unknown): number {
  const n = Number(inner);
  if (!Number.isFinite(n)) return 0.4;
  return Math.round(Math.max(0.2, Math.min(0.8, n)) * 100) / 100;
}

export interface ShapeAttrs { [name: string]: string }

export interface DrawnShape {
  tag: 'div' | 'svg';
  styles: Record<string, string>;
  /** JSX spellings. `viewBox` is not kebab-cased. */
  attrs?: ShapeAttrs;
  children?: { tag: 'line' | 'polygon' | 'path'; attrs: ShapeAttrs }[];
  /** A 1px edge has no utility, so the line's box is written as inline style. */
  inline?: boolean;
}

const SHAPES = new Set(['line', 'arrow', 'polygon', 'star', 'path']);

/** Straight pen path. `anchors` is `x,y` pairs in the viewBox. Curves stay in source. */
export function penPath(anchors: string): string {
  const parts = anchors.trim().split(/\s+/).filter(Boolean);
  if (parts.length < 2 || parts.length > 128) throw new Error('INVALID_OPERATION: A pen path needs 2 to 128 points.');
  const points = parts.map(part => {
    const bits = part.split(',');
    if (bits.length !== 2) throw new Error('INVALID_OPERATION: A pen point is x,y.');
    const x = Number(bits[0]);
    const y = Number(bits[1]);
    if (!Number.isFinite(x) || !Number.isFinite(y)) throw new Error('INVALID_OPERATION: A pen point is x,y.');
    return round(x) + ' ' + round(y);
  });
  return 'M ' + points[0] + points.slice(1).map(point => ' L ' + point).join('');
}

function finite(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) ? value : undefined;
}

function round(n: number): number {
  return Math.round(n * 100) / 100;
}

function arrowHead(x1: number, y1: number, x2: number, y2: number): { x2: number; y2: number; points: string } {
  const dx = x2 - x1, dy = y2 - y1;
  const len = Math.hypot(dx, dy) || 1;
  const ux = dx / len, uy = dy / len;
  const head = Math.min(12, len * 0.45);
  const bx = x2 - ux * head, by = y2 - uy * head;
  const px = -uy * head * 0.55, py = ux * head * 0.55;
  return {
    x2: round(bx), y2: round(by),
    points: `${round(x2)},${round(y2)} ${round(bx + px)},${round(by + py)} ${round(bx - px)},${round(by - py)}`,
  };
}

function checkBox(width: number, height: number, collapsed: 'none' | 'width' | 'height'): void {
  const bad = (size: number, allowZero: boolean) => !Number.isFinite(size) || size > 10000 || (allowZero ? size < 0 : size <= 0);
  if (bad(width, collapsed === 'width') || bad(height, collapsed === 'height')) {
    throw new Error('INVALID_OPERATION: Invalid inserted dimensions.');
  }
}

/**
 * The element a draw tool inserts, or null when `elementType` is not a shape.
 * Throws on a shape whose size is missing or out of range.
 */
export function drawnShape(change: {
  elementType?: string;
  width?: number;
  height?: number;
  axis?: string;
  x1?: number;
  y1?: number;
  x2?: number;
  y2?: number;
  sides?: number;
  inner?: number;
  anchors?: string;
}): DrawnShape | null {
  const type = change.elementType || '';
  if (!SHAPES.has(type)) return null;
  const width = finite(change.width);
  const height = finite(change.height);
  if (width === undefined || height === undefined) throw new Error('INVALID_OPERATION: Invalid inserted dimensions.');
  const axis = change.axis === 'vertical' ? 'vertical' : change.axis === 'diagonal' ? 'diagonal' : 'horizontal';
  if (type === 'line' && axis !== 'diagonal') {
    if (axis === 'vertical') {
      checkBox(width, height, 'width');
      return { tag: 'div', inline: true, styles: { width: '0', height: `${Math.round(height)}px`, borderLeft: '1px solid currentColor' } };
    }
    checkBox(width, height, 'height');
    return { tag: 'div', inline: true, styles: { width: `${Math.round(width)}px`, height: '0', borderTop: '1px solid currentColor' } };
  }
  checkBox(width, height, 'none');
  const w = Math.round(width), h = Math.round(height);
  if (type === 'path') {
    return {
      tag: 'svg', styles: { width: `${w}px`, height: `${h}px` },
      attrs: { viewBox: `0 0 ${w} ${h}`, width: String(w), height: String(h) },
      children: [{ tag: 'path', attrs: { d: penPath(change.anchors || ''), fill: 'none', stroke: 'currentColor', strokeWidth: '1' } }],
    };
  }
  const styles = { width: `${w}px`, height: `${h}px` };
  const x1 = finite(change.x1) ?? 0;
  const y1 = finite(change.y1) ?? h / 2;
  const x2 = finite(change.x2) ?? w;
  const y2 = finite(change.y2) ?? h / 2;
  if (type === 'line' || type === 'arrow') {
    const head = type === 'arrow' ? arrowHead(x1, y1, x2, y2) : null;
    return {
      tag: 'svg', styles,
      attrs: { viewBox: `0 0 ${w} ${h}`, width: String(w), height: String(h), fill: 'none', stroke: 'currentColor', strokeWidth: '1' },
      children: [
        { tag: 'line', attrs: { x1: String(round(x1)), y1: String(round(y1)), x2: String(head ? head.x2 : round(x2)), y2: String(head ? head.y2 : round(y2)) } },
        ...(head ? [{ tag: 'polygon' as const, attrs: { points: head.points, fill: 'currentColor', stroke: 'none' } }] : []),
      ],
    };
  }
  const sides = clampShapeCount(change.sides, type === 'star' ? 5 : 3);
  const inner = type === 'star' ? clampShapeInner(change.inner) : undefined;
  const attrs: ShapeAttrs = {
    points: polygonPoints(w, h, sides, inner),
    fill: 'currentColor',
    'data-width': String(w),
    'data-height': String(h),
    'data-sides': String(sides),
  };
  if (inner !== undefined) attrs['data-inner'] = String(inner);
  return {
    tag: 'svg', styles,
    attrs: { viewBox: `0 0 ${w} ${h}`, width: String(w), height: String(h) },
    children: [{ tag: 'polygon', attrs }],
  };
}
