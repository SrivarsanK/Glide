import { expect, test } from 'vitest';
import { placeArtboard, readArtboardLayout, snapArtboard } from '../../packages/overlay/src/artboard-layout.js';

const page = { x: 0, y: 0, width: 1000, height: 800 };

test('a dragged artboard snaps on both axes at once, to edges and centres within 12 units', () => {
  // Left edge 8 from the page's right edge, top 5 from the page's top: both snap.
  const snapped = snapArtboard({ x: 1008, y: 5, width: 400, height: 300 }, [page], 12);
  expect([snapped.x, snapped.y]).toEqual([1000, 0]);
  expect(snapped.lines.map(line => [line.orientation, line.position])).toEqual([['vertical', 1000], ['horizontal', 0]]);
  // Centres line up too.
  expect(snapArtboard({ x: 297, y: 1000, width: 400, height: 300 }, [page], 12).x).toBe(300);
});

test('the nearest candidate wins on each axis, and nothing past the threshold moves the artboard', () => {
  const other = { x: 1100, y: 0, width: 300, height: 300 };
  // Right edge 3 from the other's left edge beats the left edge 10 from the page's right edge.
  expect(snapArtboard({ x: 1010, y: 400, width: 87, height: 100 }, [page, other], 12).x).toBe(1013);
  const free = snapArtboard({ x: 1500, y: 2000, width: 100, height: 100 }, [page, other], 12);
  expect(free).toEqual({ x: 1500, y: 2000, lines: [] });
});

test('a guide runs past both artboards it joins', () => {
  const [line] = snapArtboard({ x: 1004, y: 1000, width: 200, height: 100 }, [page], 12).lines;
  expect(line).toEqual({ orientation: 'vertical', position: 1000, start: -160, end: 1260 });
});

test('a new artboard lands where it was proposed if that is free, else at the top-most, left-most free place', () => {
  const size = { width: 400, height: 300 };
  expect(placeArtboard({ x: 1060, y: 0, ...size }, [page], 60)).toEqual({ x: 1060, y: 0 });
  // The row is taken by an artboard the user moved there: the next free place right of it.
  const moved = { x: 1060, y: 0, width: 400, height: 300 };
  expect(placeArtboard({ x: 1060, y: 0, ...size }, [page, moved], 60)).toEqual({ x: 1520, y: 0 });
  expect(placeArtboard({ x: 0, y: 0, ...size }, [], 60)).toEqual({ x: 0, y: 0 });
});

test('a saved layout comes back with only the values the editor would have saved', () => {
  const good = { id: 3, template: '/blog/[slug]', path: '/blog/hello', width: 800, height: 0, scheme: 'dark' };
  const raw = JSON.stringify({
    version: 1, seq: 2,
    routes: [
      good,
      { ...good, id: 3 },
      { ...good, id: 4, path: '//evil.example/x' },
      { ...good, id: 5, path: '/a?next=//evil' },
      { ...good, id: 6, path: '/a/../b' },
      { ...good, id: 7, path: '/a b' },
      { ...good, id: 8, width: 50 },
      { ...good, id: 9, height: 100 },
      { ...good, id: 10, scheme: 'blue' },
      { ...good, id: 11.5 },
      null,
    ],
    positions: {
      'route:3': { x: 10.4, y: -20.6 },
      'route:4': { x: 0, y: 0 },
      'bp:Tablet:768': { x: 5, y: 5 },
      'bp:Tablet:768:x': { x: 5, y: 5 },
      ['__proto__']: { x: 1, y: 1 },
      'bp:Phone:375': { x: Infinity, y: 0 },
      'bp:Desktop:1440': { x: 2e6, y: 0 },
    },
  });
  const layout = readArtboardLayout(raw, 12);
  expect(layout.routes).toEqual([good]);
  expect(layout.seq).toBe(3);
  expect({ ...layout.positions }).toEqual({ 'route:3': { x: 10, y: -21 }, 'bp:Tablet:768': { x: 5, y: 5 } });
  expect(Object.getPrototypeOf(layout.positions)).toBeNull();
});

test('a missing, broken or foreign layout is an empty one, and the page artboard limit holds', () => {
  for (const raw of [null, '', '{', 'null', '[]', JSON.stringify({ version: 2, routes: [] })]) {
    expect(readArtboardLayout(raw, 12)).toEqual({ routes: [], seq: 0, positions: {} });
  }
  const routes = Array.from({ length: 20 }, (_, i) => ({ id: i + 1, template: '/a', path: '/a', width: 800, height: 0, scheme: 'auto' }));
  expect(readArtboardLayout(JSON.stringify({ version: 1, routes }), 12).routes).toHaveLength(12);
});
