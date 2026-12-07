import { expect, test } from 'vitest';
import { transformJSXBatch } from '../../packages/ast-writer/src/writer.js';
import { glideBridge, penPath, polygonPoints, defaultTailwindTheme } from '../../packages/core/src/index.js';
import { getEditorHTML } from '../../packages/overlay/src/editor-html.js';
import { transformTemplateBatch } from '../../packages/server/src/template-mutations.js';

const theme = defaultTailwindTheme();
const app = 'const App = () => <main></main>;';
const at = (code: string, needle: string) => {
  const index = code.indexOf(needle);
  const before = code.slice(0, index);
  return { line: before.split('\n').length, column: index - before.lastIndexOf('\n') };
};
const insert = (change: Record<string, unknown>, options?: { theme?: ReturnType<typeof defaultTailwindTheme> }) =>
  transformJSXBatch(app, [{ ...at(app, '<main'), change: { type: 'insert', ...change } as any }], options).code;
const attr = (source: string, needle: string, property: string, value: unknown) =>
  transformJSXBatch(source, [{ ...at(source, needle), change: { type: 'attribute', property, value } as any }]).code;

test('a polygon starts at the top and a star uses twice as many points', () => {
  const triangle = polygonPoints(100, 100, 3);
  expect(triangle.startsWith('50,0 ')).toBe(true);
  expect(triangle.split(' ')).toHaveLength(3);
  expect(polygonPoints(100, 100, 2).split(' ')).toHaveLength(3);
  expect(polygonPoints(100, 100, 40).split(' ')).toHaveLength(12);
  expect(polygonPoints(80, 40, 5, 0.4).split(' ')).toHaveLength(10);
  expect(polygonPoints(80, 40, 5, 0.05)).toBe(polygonPoints(80, 40, 5, 0.2));
});

test('an axis-aligned line is a 1px edge and a diagonal or arrow is svg', () => {
  const across = insert({ elementType: 'line', width: 120, height: 0, axis: 'horizontal' });
  expect(across).toContain('borderTop: "1px solid currentColor"');
  expect(across).toContain('height: "0"');
  expect(across).not.toContain('<svg');
  const down = insert({ elementType: 'line', width: 0, height: 80, axis: 'vertical' });
  expect(down).toContain('borderLeft: "1px solid currentColor"');
  expect(down).toContain('width: "0"');
  const diagonal = insert({ elementType: 'line', width: 80, height: 40, axis: 'diagonal', x1: 0, y1: 40, x2: 80, y2: 0 });
  expect(diagonal).toContain('viewBox="0 0 80 40"');
  expect(diagonal).toContain('<line');
  expect(diagonal).not.toContain('<polygon');
  const arrow = insert({ elementType: 'arrow', width: 100, height: 12, axis: 'horizontal', x1: 0, y1: 6, x2: 100, y2: 6 });
  expect(arrow).toContain('<svg');
  expect(arrow).toContain('<line');
  expect(arrow).toContain('<polygon');
  expect(arrow).toContain('strokeWidth="1"');
  expect(() => insert({ elementType: 'union', width: 10, height: 10 })).toThrow(/Unknown inserted element type/);
});

test('a polygon and a star record the values that redraw them, and one attribute edit rewrites points', () => {
  const polygon = insert({ elementType: 'polygon', width: 100, height: 80, sides: 3 });
  expect(polygon).toContain('viewBox="0 0 100 80"');
  expect(polygon).toContain('data-sides="3"');
  expect(polygon).toContain(`points="${polygonPoints(100, 80, 3)}"`);
  expect(polygon).not.toContain('data-inner');
  const star = insert({ elementType: 'star', width: 100, height: 80, sides: 5, inner: 0.4 });
  expect(star).toContain('data-sides="5"');
  expect(star).toContain('data-inner="0.4"');
  expect(star).toContain(`points="${polygonPoints(100, 80, 5, 0.4)}"`);
  const redrawn = attr(polygon, '<polygon', 'data-sides', '6');
  expect(redrawn).toContain('data-sides="6"');
  expect(redrawn).toContain(`points="${polygonPoints(100, 80, 6)}"`);
  expect(redrawn.match(/points="/g)).toHaveLength(1);
  const clamped = attr(polygon, '<polygon', 'data-sides', '99');
  expect(clamped).toContain('data-sides="12"');
  expect(clamped).toContain(`points="${polygonPoints(100, 80, 12)}"`);
  const tightened = attr(star, '<polygon', 'data-inner', '0.1');
  expect(tightened).toContain('data-inner="0.2"');
  expect(tightened).toContain(`points="${polygonPoints(100, 80, 5, 0.2)}"`);
  const bare = attr(app.replace('<main></main>', '<main><polygon points="0,0 1,1 0,1" data-sides="3" /></main>'), '<polygon', 'data-sides', '4');
  expect(bare).toContain('points="0,0 1,1 0,1"');
  expect(bare).toContain('data-sides="4"');
});

test('a Tailwind project still writes a line inline and a polygon box as classes', () => {
  const tailwind = { ...defaultTailwindTheme(), version: 4 as const };
  const line = insert({ elementType: 'line', width: 100, height: 0, axis: 'horizontal', authoringRepresentation: 'tailwind' }, { theme: tailwind });
  expect(line).toContain('borderTop: "1px solid currentColor"');
  expect(line).not.toContain('className');
  const polygon = insert({ elementType: 'polygon', width: 100, height: 80, sides: 3, authoringRepresentation: 'tailwind' }, { theme: tailwind });
  expect(polygon).toContain('viewBox="0 0 100 80"');
  expect(polygon).toMatch(/className="[^"]*w-\[100px\]/);
  expect(polygon).toMatch(/className="[^"]*h-20/);
});

test('templates keep viewBox and stroke-width, and redraw a polygon in one edit', () => {
  const page = '<main>\n</main>\n';
  const draw = (file: string, change: Record<string, unknown>) =>
    transformTemplateBatch(file, file.endsWith('.vue') ? `<template>\n${page}</template>\n` : page,
      [{ ...at(file.endsWith('.vue') ? `<template>\n${page}</template>\n` : page, '<main'), change: { type: 'insert', ...change } as any }], theme).code;
  for (const file of ['App.vue', 'App.svelte', 'Page.astro', 'index.html']) {
    const line = draw(file, { elementType: 'line', width: 90, height: 0, axis: 'horizontal' });
    expect(line, file).toContain('border-top: 1px solid currentColor');
    expect(line, file).not.toContain('<svg');
    const arrow = draw(file, { elementType: 'arrow', width: 40, height: 12, x1: 0, y1: 6, x2: 40, y2: 6 });
    expect(arrow, file).toContain('viewBox="0 0 40 12"');
    expect(arrow, file).toContain('stroke-width="1"');
    expect(arrow, file).not.toContain('view-box');
    expect(arrow, file).not.toContain('strokeWidth');
    const polygon = draw(file, { elementType: 'polygon', width: 100, height: 80, sides: 3 });
    expect(polygon, file).toContain(`points="${polygonPoints(100, 80, 3)}"`);
    const code = polygon;
    const next = transformTemplateBatch(file, code, [{ ...at(code, '<polygon'), change: { type: 'attribute', property: 'data-sides', value: '4' } as any }], theme).code;
    expect(next, file).toContain('data-sides="4"');
    expect(next, file).toContain(`points="${polygonPoints(100, 80, 4)}"`);
    expect(next.match(/points="/g), file).toHaveLength(1);
  }
  expect(() => transformTemplateBatch('index.html', page, [{ ...at(page, '<main'), change: { type: 'insert', elementType: 'line', detached: true } as any }], theme)).toThrow(/pasteboard/);
});

test('a pen writes one straight path and one anchor edit replaces d', () => {
  const d = penPath('0,0 40,10.2 10,20');
  expect(d).toBe('M 0 0 L 40 10.2 L 10 20');
  const pen = insert({ elementType: 'path', width: 40, height: 20, anchors: '0,0 40,10 10,20' });
  expect(pen).toContain('viewBox="0 0 40 20"');
  expect(pen).toContain('d="M 0 0 L 40 10 L 10 20"');
  expect(pen).toContain('fill="none"');
  expect(pen).toContain('strokeWidth="1"');
  const moved = attr(pen, '<path', 'd', 'M 0 0 L 30 10 L 10 20');
  expect(moved).toContain('d="M 0 0 L 30 10 L 10 20"');
  expect(moved.match(/ d="/g)).toHaveLength(1);
  expect(() => attr(pen, '<path', 'd', 'M 0 0 C 1 1 2 2 3 3')).toThrow(/M and L/);
  expect(() => insert({ elementType: 'path', width: 40, height: 20, anchors: '0,0' })).toThrow(/2 to 128/);
  const page = '<main>\n</main>\n';
  const htmlPen = transformTemplateBatch('index.html', page, [{ ...at(page, '<main'), change: { type: 'insert', elementType: 'path', width: 40, height: 20, anchors: '0,0 40,10 10,20' } as any }], theme).code;
  expect(htmlPen).toContain('viewBox="0 0 40 20"');
  expect(htmlPen).toContain('stroke-width="1"');
  expect(htmlPen).not.toContain('strokeWidth');
  const edited = transformTemplateBatch('index.html', htmlPen, [{ ...at(htmlPen, '<path'), change: { type: 'attribute', property: 'd', value: 'M 1 2 L 3 4' } as any }], theme).code;
  expect(edited).toContain('d="M 1 2 L 3 4"');
});

test('the editor offers the shape tools and the page reports the shape fields', () => {
  const html = getEditorHTML();
  expect(html).toContain('data-tool="line"');
  expect(html).toContain('data-tool="arrow"');
  expect(html).toContain('data-tool="polygon"');
  expect(html).toContain('data-tool="star"');
  expect(html).toContain('data-tool="pen"');
  expect(html).toContain("property: 'data-sides'");
  expect(html).toContain("property: 'd'");
  expect(html.indexOf("setTool('arrow')")).toBeLessThan(html.indexOf("setTool('line')"));
  expect(html.indexOf("setTool('line')")).toBeLessThan(html.indexOf("setTool('pen')"));
  const script = html.slice(html.lastIndexOf('<script>') + 8, html.lastIndexOf('</script>'));
  expect(() => new Function(script)).not.toThrow();
  expect(glideBridge.toString()).toContain('shapeSides');
  expect(glideBridge.toString()).toContain('data-inner');
  expect(glideBridge.toString()).toContain('pathD');

  const readPenMatch = script.match(/function readPen\(d\) \{[\s\S]*?\n\s{10}\}/);
  expect(readPenMatch).not.toBeNull();
  const readPen = new Function(readPenMatch![0] + '\nreturn readPen;')();
  expect(readPen('M 0 0  L 10\n20\tL 30 40')).toEqual([
    { x: 0, y: 0 },
    { x: 10, y: 20 },
    { x: 30, y: 40 },
  ]);
});
