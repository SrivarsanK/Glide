import vm from 'node:vm';
import { describe, expect, test } from 'vitest';
import { createBridgeSnap } from '../../packages/core/src/bridge-snap.js';

function rect(left: number, top: number, width: number, height: number) {
  return { left, top, right: left + width, bottom: top + height, width, height };
}

describe('createBridgeSnap', () => {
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
