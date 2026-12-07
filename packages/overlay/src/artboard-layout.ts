/*
 * Artboard snapping and placement on the canvas.
 *
 * Portions ported from Onlook (https://github.com/onlook-dev/onlook), branch v1,
 * commit 423e2e924366419e418ee049093872d535eea41a:
 *   - apps/web/client/src/components/store/editor/snap/index.ts (calculateSnapTarget, calculateSnapCandidates, createSnapLine)
 *   - packages/utility/src/frame.ts (calculateNonOverlappingPosition and its helpers)
 * Copyright Onlook contributors. Licensed under the Apache License, Version 2.0
 * (http://www.apache.org/licenses/LICENSE-2.0). Distributed on an "AS IS" BASIS, WITHOUT WARRANTIES OR
 * CONDITIONS OF ANY KIND.
 *
 * Changes made for Glide (Apache-2.0 section 4(b)):
 *   - Rewritten as two self-contained functions over plain { x, y, width, height } rectangles, without
 *     MobX, the editor engine or frame ids, so the editor page can inject them with Function#toString.
 *   - snapArtboard snaps X and Y independently: the best vertical and the best horizontal candidate both
 *     apply, where the original kept only the single nearest candidate, so only one axis could snap.
 *   - Snap lines carry no id or frame ids, and are computed from the snapped position.
 *   - placeArtboard takes the spacing as an argument instead of a fixed 100.
 */

interface Rect { x: number; y: number; width: number; height: number }
interface SnapLine { orientation: 'vertical' | 'horizontal'; position: number; start: number; end: number }

/** Snaps a dragged artboard to the edges and centres of the others, on each axis, within `threshold` canvas units. */
export function snapArtboard(drag: Rect, others: Rect[], threshold: number): { x: number; y: number; lines: SnapLine[] } {
  const EXTENSION = 160;
  const bounds = (r: Rect) => ({ left: r.x, top: r.y, right: r.x + r.width, bottom: r.y + r.height, centerX: r.x + r.width / 2, centerY: r.y + r.height / 2 });
  const d = bounds(drag);
  type Candidate = { offset: number; distance: number; position: number; other: ReturnType<typeof bounds> };
  let bestX: Candidate | null = null;
  let bestY: Candidate | null = null;
  for (const other of others) {
    const o = bounds(other);
    const pairs: [boolean, number, number][] = [
      [true, d.left, o.left], [true, d.right, o.left], [true, d.left, o.right], [true, d.right, o.right], [true, d.centerX, o.centerX],
      [false, d.top, o.top], [false, d.bottom, o.top], [false, d.top, o.bottom], [false, d.bottom, o.bottom], [false, d.centerY, o.centerY],
    ];
    for (const [vertical, from, to] of pairs) {
      const distance = Math.abs(from - to);
      if (distance > threshold) continue;
      const candidate = { offset: to - from, distance, position: to, other: o };
      if (vertical) { if (!bestX || distance < bestX.distance) bestX = candidate; }
      else if (!bestY || distance < bestY.distance) bestY = candidate;
    }
  }
  const x = drag.x + (bestX ? bestX.offset : 0);
  const y = drag.y + (bestY ? bestY.offset : 0);
  const s = bounds({ x, y, width: drag.width, height: drag.height });
  const lines: SnapLine[] = [];
  if (bestX) lines.push({ orientation: 'vertical', position: bestX.position, start: Math.min(s.top, bestX.other.top) - EXTENSION, end: Math.max(s.bottom, bestX.other.bottom) + EXTENSION });
  if (bestY) lines.push({ orientation: 'horizontal', position: bestY.position, start: Math.min(s.left, bestY.other.left) - EXTENSION, end: Math.max(s.right, bestY.other.right) + EXTENSION });
  return { x, y, lines };
}

/** Where a new artboard lands: where it was proposed if that is free, else the top-most, then left-most free corner. */
export function placeArtboard(proposed: Rect, existing: Rect[], spacing: number): { x: number; y: number } {
  const overlaps = (point: { x: number; y: number }) => existing.some(other =>
    point.x < other.x + other.width + spacing && point.x + proposed.width > other.x - spacing &&
    point.y < other.y + other.height + spacing && point.y + proposed.height > other.y - spacing);
  const start = { x: proposed.x, y: proposed.y };
  if (existing.length === 0 || !overlaps(start)) return start;
  const anchors: { x: number; y: number }[] = [];
  for (const other of existing) {
    anchors.push(
      { x: other.x + other.width + spacing, y: other.y },
      { x: other.x, y: other.y + other.height + spacing },
      { x: other.x + other.width + spacing, y: other.y + other.height + spacing },
    );
  }
  anchors.push(start);
  const free = anchors.filter(point => !overlaps(point)).sort((a, b) => Math.abs(a.y - b.y) > 10 ? a.y - b.y : a.x - b.x);
  if (free.length > 0) return free[0];
  let right = proposed.x;
  let top = proposed.y;
  for (const other of existing) {
    if (other.x + other.width > right) { right = other.x + other.width; top = other.y; }
  }
  return { x: right + spacing, y: top };
}

// Glide's own code from here on (not ported).

interface SavedRoute { id: number; template: string; path: string; width: number; height: number; scheme: 'auto' | 'light' | 'dark' }

/**
 * The artboard layout the editor saved for this project, checked again on the way in: page artboards whose
 * values still pass the rules they were added under, and positions that are plain finite numbers. Anything
 * else is dropped, so a stale or hand-edited entry can neither point an artboard elsewhere nor break the canvas.
 */
export function readArtboardLayout(raw: string | null, max: number): { routes: SavedRoute[]; seq: number; positions: Record<string, { x: number; y: number }> } {
  const positions: Record<string, { x: number; y: number }> = Object.create(null);
  let data: any = null;
  try { data = JSON.parse(raw || 'null'); } catch { data = null; }
  if (!data || typeof data !== 'object' || data.version !== 1) return { routes: [], seq: 0, positions };
  // A saved path was filled and encoded when it was added: one leading slash, no query, fragment, space, backslash or dot segment.
  const safe = (value: unknown) => typeof value === 'string' && value.length <= 2048 && value.charAt(0) === '/' && value.charAt(1) !== '/' &&
    !/[\u0000- \u007f\\?#]/.test(value) && !value.split('/').some(segment => segment === '.' || segment === '..');
  const routes: SavedRoute[] = [];
  const ids = new Set<number>();
  for (const item of Array.isArray(data.routes) ? data.routes : []) {
    if (routes.length >= max) break;
    if (!item || typeof item !== 'object') continue;
    const { id, template, path, width, height, scheme } = item;
    if (!Number.isInteger(id) || id < 1 || id > 1e9 || ids.has(id) || !safe(path) || !safe(template)) continue;
    if (!Number.isInteger(width) || width < 100 || width > 4000) continue;
    if (!(height === 0 || (Number.isInteger(height) && height >= 200 && height <= 20000))) continue;
    if (scheme !== 'auto' && scheme !== 'light' && scheme !== 'dark') continue;
    ids.add(id);
    routes.push({ id, template, path, width, height, scheme });
  }
  const seq = Math.max(Number.isInteger(data.seq) && data.seq > 0 && data.seq <= 1e9 ? data.seq : 0, ...routes.map(route => route.id));
  const saved = data.positions && typeof data.positions === 'object' ? data.positions : {};
  for (const key of Object.keys(saved)) {
    const match = /^(?:bp:[^:]{1,64}:\d{1,5}|route:(\d{1,10}))$/.exec(key);
    if (!match || (match[1] && !ids.has(Number(match[1])))) continue;
    const point = saved[key];
    if (!point || !Number.isFinite(point.x) || !Number.isFinite(point.y) || Math.abs(point.x) > 1e6 || Math.abs(point.y) > 1e6) continue;
    positions[key] = { x: Math.round(point.x), y: Math.round(point.y) };
  }
  return { routes, seq, positions };
}
