import vm from 'node:vm';
import { describe, expect, test } from 'vitest';
import { createBridgeSnap } from '../../packages/core/src/bridge-snap.js';

function rect(left: number, top: number, width: number, height: number) {
  return { left, top, right: left + width, bottom: top + height, width, height };
}

describe('createBridgeSnap', () => {
  test.each(['x', 'y'])('sweeps the full %s gap corridor and checks the dragged row', (axis) => {
    const box = (start: number, low: number, size = 20, height = 20) =>
      axis === 'x' ? rect(start, low, size, height) : rect(low, start, height, size);
    const snap = createBridgeSnap(5, 50, 1);
    const a = box(0, 0);
    const b = box(60, 0);
    const drag = box(0, 0);
    const move = (offset: number, cross: number, extra: ReturnType<typeof rect>[]) =>
      snap.resolveObjectSnap(drag, axis === 'x' ? offset : cross, axis === 'y' ? offset : cross, [b, ...extra, a]);
    const key = axis === 'x' ? 'dx' : 'dy';

    // A box touching the row from outside, a shared container and empty boxes cannot occlude it.
    const unrelated = [box(32, -20), box(-100, -100, 500, 300), box(33, 1, 0), box(40, 4, 5, 0)];
    expect(move(118, 0, unrelated)[key]).toBe(120);
    expect(move(-58, 0, unrelated)[key]).toBe(-60);
    expect(move(118, 60, [])[key]).toBe(118);
    // The extension must also be clear between the pair and the dragged box.
    expect(move(118, 0, [box(90, 0, 10)])[key]).toBe(118);
    expect(move(-58, 0, [box(-20, 0, 10)])[key]).toBe(-58);
    // Even a one-pixel intersection blocks the entire corridor, including a box straddling A's edge.
    expect(move(118, 0, [box(32, 19, 10)])[key]).toBe(118);
    expect(move(118, 0, [box(12, 1, 18)])[key]).toBe(118);
    // A shorter blocker can form its own 34px gap with B.
    expect(move(118, 0, [box(12, 1, 14)])[key]).toBe(114);
    expect(move(118, 0, [box(12, 1, 8)])[key]).toBe(120);
  });

  test.each(['x', 'y'])('a parent its children overflow still aligns on %s but never blocks a gap', (axis) => {
    const box = (start: number, size = 20) =>
      axis === 'x' ? rect(start, 0, size, 20) : rect(0, start, 20, size);
    const snap = createBridgeSnap(5);
    const move = (offset: number, row: ReturnType<typeof rect> & { isParent?: boolean }) => snap.resolveObjectSnap(
      box(0), axis === 'x' ? offset : 0, axis === 'y' ? offset : 0, [row, box(0), box(60)],
    )[axis === 'x' ? 'dx' : 'dy'];
    // The cards overflow the end of the first row and the start of the second.
    for (const row of [box(0, 70), box(44, 30)]) {
      expect(move(118, { ...row, isParent: true })).toBe(120);
      expect(move(118, row)).toBe(118); // Any other element there is in the way.
    }
    expect(move(43, { ...box(44, 30), isParent: true })).toBe(44);
  });

  test.each(['x', 'y'])('centers a wide card on %s and limits each side separately', (axis) => {
    const box = (start: number, size: number) =>
      axis === 'x' ? rect(start, 0, size, 20) : rect(0, start, 20, size);
    const snap = createBridgeSnap(6, 50, 1);
    const move = (offset: number, right: number) => snap.resolveObjectSnap(
      box(0, 100), axis === 'x' ? offset : 0, axis === 'y' ? offset : 0, [box(0, 20), box(right, 20)],
    );
    const key = axis === 'x' ? 'dx' : 'dy';
    const result = move(58, 200);
    expect(result[key]).toBe(60);
    const distances = result.guides.filter(g => g.type === 'distance-indicator');
    expect(distances.map(g => axis === 'x' ? [g.x1, g.x2, g.text] : [g.y1, g.y2, g.text]))
      .toEqual([[20, 60, '40px'], [160, 200, '40px']]);
    expect(move(68, 220)[key]).toBe(68); // 50px per side is at the exclusive limit.
  });

  test('prefers edges on fractional ties and merges coincident guides', () => {
    const snap = createBridgeSnap(5);
    const result = snap.resolveObjectSnap(rect(0, 50, 14, 10), 40.25, 0, [
      rect(8.25, 0, 60, 10), rect(42.25, 15, 80, 10), rect(42.25, 80, 80, 10),
    ]);
    expect(result.dx).toBe(42.25);
    expect(result.guides.filter(g => g.type === 'snap-line')).toEqual([
      { type: 'snap-line', x1: 42.25, y1: 15, x2: 42.25, y2: 90 },
    ]);
    // Subtraction of decimal CSS coordinates can make one side look slightly nearer.
    expect(snap.resolveObjectSnap(rect(0, 0, 14, 10), 100.1, 300, [
      rect(60, 0, 80, 10), rect(100.2, 40, 80, 10),
    ]).dx).toBe(100.2);
  });

  test('a serialized drag reuses the index without retaining guides or rounding offsets', () => {
    const snap = vm.runInNewContext(`(${createBridgeSnap.toString()})(5)`) as ReturnType<typeof createBridgeSnap>;
    const siblings = [rect(0, 0, 20, 20), rect(80.5, 0, 20, 20)];
    const move = snap.prepareSnapIndex(rect(0, 0, 20, 20), siblings);
    const centered = move(39, 0);
    expect(centered.dx).toBe(40.25);
    expect(move(40.25, 0).dx).toBe(40.25);
    const ruler = move(39, 0, [{ axis: 'x', position: 42.5 }]);
    expect(ruler.dx).toBe(42.5);
    expect(ruler.guides).toContainEqual({ type: 'snap-line', axis: 'x', position: 42.5 });
    expect(move(300, 300).guides).toEqual([]);
    const free = snap.prepareSnapIndex(rect(927, 300, 14, 10), []);
    expect(free(0.1, 0.1)).toEqual({ dx: 0.1, dy: 0.1, guides: [] });
    expect(centered.guides.filter(g => g.type === 'distance-indicator')).toHaveLength(2);
  });

  test('resolves 200 moves among 1,000 siblings with a sub-millisecond median after setup', () => {
    const siblings = Array.from({ length: 1000 }, (_, i) => rect(i % 40 * 72, Math.floor(i / 40) * 48, 48, 32));
    const move = createBridgeSnap(5).prepareSnapIndex(rect(0, 0, 36, 24), siblings);
    const samples: number[] = [];
    for (let i = 0; i < 200; i++) {
      const start = performance.now();
      const result = move(10.25 + i * 7, 15.75 + i * 3);
      samples.push(performance.now() - start);
      expect(Number.isFinite(result.dx) && Number.isFinite(result.dy)).toBe(true);
    }
    samples.sort((a, b) => a - b);
    expect((samples[99] + samples[100]) / 2).toBeLessThan(1);
  });

  test('snaps sibling edges, center ties favor edges, and serialized script runs cleanly in VM', () => {
    const context = vm.createContext({});
    const snap = vm.runInContext(`(${createBridgeSnap.toString()})(6, 500, 120)`, context) as ReturnType<typeof createBridgeSnap>;

    const drag = rect(10, 10, 40, 20);
    const sibling = rect(60, 100, 40, 20);
    const edgeSnap = snap.resolveObjectSnap(drag, 47, 0, [sibling], []);
    expect(edgeSnap.dx).toBe(50);
    expect(edgeSnap.guides).toContainEqual({ type: 'snap-line', x1: 60, y1: 10, x2: 60, y2: 120 });

    // Sibling right edge (50) and center of symmetric sibling coincide at equal delta -> edge must win.
    const edgeVsCenter = snap.resolveObjectSnap(rect(0, 30, 20, 20), 40, 0, [rect(50, 0, 20, 20)], []);
    expect(edgeVsCenter.dx).toBe(40);
    expect(edgeVsCenter.guides).toContainEqual({ type: 'snap-line', x1: 50, y1: 0, x2: 50, y2: 50 });
  });

  test('snaps to user ruler guides, honors gapDetectionLimit, and honors distanceIndicatorLimit', () => {
    const engine = createBridgeSnap(6, 50, 80);

    const ruler = engine.resolveObjectSnap(rect(10, 10, 20, 20), 17, 0, [], [{ axis: 'x', position: 30 }]);
    expect(ruler.dx).toBe(20);
    expect(ruler.guides).toContainEqual({ type: 'snap-line', axis: 'x', position: 30 });

    const siblingsWithin = [rect(0, 0, 20, 20), rect(60, 0, 20, 20)]; // gap = 40 < 50
    const gapSnap = engine.resolveObjectSnap(rect(0, 0, 20, 20), 118, 0, siblingsWithin, []);
    expect(gapSnap.dx).toBe(120);
    expect(gapSnap.guides.filter(g => g.type === 'distance-indicator')).toEqual([
      { type: 'distance-indicator', x1: 20, y1: 10, x2: 60, y2: 10, text: '40px' },
      { type: 'distance-indicator', x1: 80, y1: 10, x2: 120, y2: 10, text: '40px' },
    ]);

    const rightSiblings = [rect(80, 0, 20, 20), rect(140, 0, 20, 20)]; // gap = 40 < 50
    const leftGapSnap = engine.resolveObjectSnap(rect(0, 0, 20, 20), 22, 0, rightSiblings, []);
    expect(leftGapSnap.dx).toBe(20);
    expect(leftGapSnap.guides.filter(g => g.type === 'distance-indicator')).toEqual([
      { type: 'distance-indicator', x1: 40, y1: 10, x2: 80, y2: 10, text: '40px' },
      { type: 'distance-indicator', x1: 100, y1: 10, x2: 140, y2: 10, text: '40px' },
    ]);

    const verticalSiblings = [rect(0, 0, 20, 20), rect(0, 60, 20, 20)]; // gap = 40 < 50
    const vGapSnap = engine.resolveObjectSnap(rect(0, 0, 20, 20), 0, 118, verticalSiblings, []);
    expect(vGapSnap.dy).toBe(120);
    expect(vGapSnap.guides.filter(g => g.type === 'distance-indicator')).toEqual([
      { type: 'distance-indicator', x1: 10, y1: 20, x2: 10, y2: 60, text: '40px' },
      { type: 'distance-indicator', x1: 10, y1: 80, x2: 10, y2: 120, text: '40px' },
    ]);

    const siblingsOver = [rect(0, 0, 20, 20), rect(80, 0, 20, 20)]; // gap = 60 >= 50
    const noGapSnap = engine.resolveObjectSnap(rect(0, 0, 20, 20), 158, 0, siblingsOver, []);
    expect(noGapSnap.dx).toBe(158);
    expect(noGapSnap.guides.filter(g => g.type === 'distance-indicator')).toEqual([
      { type: 'distance-indicator', x1: 100, y1: 10, x2: 158, y2: 10, text: '58px' },
    ]);
  });
});
