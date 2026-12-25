import { expect, test } from 'vitest';
import { transformJSXBatch } from '../../packages/ast-writer/src/writer.js';
import { defaultTailwindTheme } from '../../packages/core/src/tailwind-tokens.js';

function edit(source: string, marker: string, change: Record<string, unknown>, theme?: ReturnType<typeof defaultTailwindTheme>) {
  const index = source.indexOf(marker);
  const before = source.slice(0, index).split('\n');
  return transformJSXBatch(source, [{ line: before.length, column: before[before.length - 1].length + 1, change } as any], theme ? { theme } : undefined).code;
}
const app = (attributes: string) => `const App = () => <main><section ${attributes}>A</section></main>;`;
const v3 = { ...defaultTailwindTheme(), version: 3 as const };
const v4 = { ...defaultTailwindTheme(), version: 4 as const };
const effect = (property: string, value: string) => ({ type: 'class', property, value });

test('a shadow is one arbitrary class, and a single theme color is named beside it', () => {
  const one = edit(app('className="p-2"'), '<section', effect('boxShadow', '0px 4px 12px 0px #000000'));
  expect(one).toContain('shadow-[0px_4px_12px_0px_#000000]');
  expect(one).toContain('shadow-black');
  const inner = edit(app('className="p-2"'), '<section', effect('boxShadow', 'inset 0px 2px 4px 0px #000000'));
  expect(inner).toContain('shadow-[inset_0px_2px_4px_0px_#000000]');
  expect(inner).not.toContain('shadow-black');
  const many = edit(app('className="p-2"'), '<section', effect('boxShadow', '0px 4px 12px 0px #111111, inset 0px 2px 4px 0px #222222'));
  expect(many).toContain('shadow-[0px_4px_12px_0px_#111111,inset_0px_2px_4px_0px_#222222]');
});

test('a shadow edit replaces size and color classes, including at a breakpoint', () => {
  const cleared = edit(app('className="shadow-md shadow-red-500 p-2"'), '<section', effect('boxShadow', 'none'));
  expect(cleared).toContain('className="p-2 shadow-none"');
  const scoped = edit(app('className="p-2"'), '<section', { ...effect('boxShadow', '0px 1px 2px 0px #000000'), breakpoint: 'md' });
  expect(scoped).toContain('md:shadow-[0px_1px_2px_0px_#000000]');
  expect(scoped).toContain('md:shadow-black');
});

test('clearing a shadow removes its classes, and inline authoring writes the style property', () => {
  const cleared = edit(app('className="p-2 shadow-[0px_4px_12px_0px_#000]"'), '<section', effect('boxShadow', ''));
  expect(cleared).toContain('className="p-2"');
  expect(cleared).not.toContain('shadow-');
  const inline = edit(app(''), '<section', { type: 'style', authoringRepresentation: 'inline', value: { boxShadow: '0px 4px 12px 0px #000000' } });
  expect(inline).toContain('boxShadow:');
  expect(inline).toContain('0px 4px 12px 0px #000000');
});

test('blur and backdrop blur use the v3 and v4 scales, and other filters stay arbitrary', () => {
  expect(edit(app('className="p-2"'), '<section', effect('filter', 'blur(4px)'), v3)).toContain('className="p-2 blur-sm"');
  expect(edit(app('className="p-2"'), '<section', effect('filter', 'blur(4px)'), v4)).toContain('className="p-2 blur-xs"');
  expect(edit(app('className="p-2"'), '<section', effect('filter', 'blur(8px)'), v3)).toContain('className="p-2 blur"');
  expect(edit(app('className="p-2"'), '<section', effect('filter', 'blur(8px)'), v4)).toContain('className="p-2 blur-sm"');
  expect(edit(app('className="p-2"'), '<section', effect('filter', 'blur(7px)'), v4)).toContain('blur-[7px]');
  expect(edit(app('className="p-2"'), '<section', effect('filter', 'none'), v3)).toContain('blur-none');
  expect(edit(app('className="p-2"'), '<section', effect('backdropFilter', 'blur(4px)'), v4)).toContain('backdrop-blur-xs');
  expect(edit(app('className="p-2"'), '<section', effect('backdropFilter', 'blur(8px)'), v3)).toContain('className="p-2 backdrop-blur"');
  expect(edit(app('className="blur-lg p-2"'), '<section', effect('filter', 'blur(4px)'), v4)).toContain('className="p-2 blur-xs"');
  expect(edit(app('className="p-2"'), '<section', effect('filter', 'blur(4px) blur(8px)'), v4)).toContain('filter-[blur(4px)_blur(8px)]');
});

test('rotation uses rotate utilities, and an outside stroke is outline with no offset', () => {
  expect(edit(app('className="p-2"'), '<section', effect('rotate', '45deg'))).toContain('rotate-45');
  expect(edit(app('className="p-2"'), '<section', effect('rotate', '-12deg'))).toContain('-rotate-12');
  expect(edit(app('className="p-2"'), '<section', effect('rotate', '17deg'))).toContain('rotate-[17deg]');
  const outline = edit(app('className="outline-offset-2 p-2"'), '<section', effect('outline', '2px solid #000000'));
  expect(outline).toContain('outline-[2px_solid_#000000]');
  expect(outline).not.toContain('outline-offset');
  expect(edit(app('className="outline-2 p-2"'), '<section', effect('outline', 'none'))).toContain('outline-[none]');
  expect(outline).not.toContain('outline-2');
});

test('a center stroke is refused and the file stays unchanged', () => {
  const source = app('className="p-2"');
  expect(() => edit(source, '<section', effect('strokeAlign', 'center'))).toThrow(/center stroke has no CSS equivalent/);
  expect(() => edit(source, '<section', { type: 'style', value: { strokeAlign: 'center' } })).toThrow(/center stroke has no CSS equivalent/);
});

test('Tailwind v4 shadow-2xs and inset-shadow-* classes are replaced, and an rgb() shadow color still matches its theme token', () => {
  const clearedV4 = edit(app('className="shadow-2xs inset-shadow-sm p-2"'), '<section', effect('boxShadow', 'none'), v4);
  expect(clearedV4).toContain('className="p-2 shadow-none"');
  expect(clearedV4).not.toContain('shadow-2xs');
  expect(clearedV4).not.toContain('inset-shadow-sm');

  const rgbBlack = edit(app('className="p-2"'), '<section', effect('boxShadow', '0px 4px 12px 0px rgb(0, 0, 0)'));
  expect(rgbBlack).toContain('shadow-[0px_4px_12px_0px_rgb(0,0,0)]');
  expect(rgbBlack).toContain('shadow-black');
});
