import vm from 'node:vm';
import { parse } from '@babel/parser';
import { expect, test } from 'vitest';
import { transformJSXBatch } from '../../packages/ast-writer/src/writer.js';
import { defaultTailwindTheme } from '../../packages/core/src/tailwind-tokens.js';
import { getEditorHTML } from '../../packages/overlay/src/editor-html.js';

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

test('the effects list commits every type in one write and reads computed shadows back', () => {
  const html = getEditorHTML();
  expect(html).toContain('Layer blur');
  expect(html).toContain('Background blur');
  expect(html).toContain('A center stroke has no CSS equivalent.');
  expect(html).toContain("property:'rotate'");
  const script = html.match(/<script>\s*([\s\S]*?)<\/script>/)![1];
  const names = ['computedShadowRows', 'applyShadowsToElement'];
  const found = new Map<string, string>();
  const walk = (node: any) => {
    if (!node || typeof node !== 'object') return;
    if (node.type === 'FunctionDeclaration' && names.includes(node.id?.name)) found.set(node.id.name, script.slice(node.start, node.end));
    for (const value of Object.values(node)) Array.isArray(value) ? value.forEach(walk) : walk(value);
  };
  walk(parse(script));
  const context = vm.createContext({
    selectedElement: { source: 'App.tsx:1:1' },
    sent: null as unknown,
    cssColorToHex: (color: string) => color,
  });
  vm.runInContext(`
    function sendMultiClassChange(source, styles) { sent = { source, styles }; }
    const document = { getElementById: (id) => id === 'shadows-list' ? list : null };
    ${[...found.values()].join('\n')}
    const shadowRow = {
      dataset: { shadowColor: '#abcdef' },
      querySelector: (sel) => sel === '.effect-type' ? { value: 'inner' } : null,
      querySelectorAll: (sel) => sel === '[data-effect="shadow"]' ? [{ value: '1' }, { value: '2' }, { value: '3' }, { value: '0' }] : [],
    };
    const blurRow = {
      dataset: {},
      querySelector: (sel) => sel === '.effect-type' ? { value: 'blur' } : sel === '.effect-blur-px' ? { value: '6' } : null,
      querySelectorAll: () => [],
    };
    const list = { dataset: { hadShadow: '1', hadBlur: '1' }, querySelectorAll: () => [shadowRow, blurRow] };
    applyShadowsToElement();
    const read = computedShadowRows('rgb(0, 0, 0) 4px 8px 12px 0px, inset 1px 2px 3px 4px rgb(1, 2, 3)');
  `, context);
  expect(vm.runInContext('sent', context)).toEqual({
    source: 'App.tsx:1:1',
    styles: { boxShadow: 'inset 1px 2px 3px 0px #abcdef', filter: 'blur(6px)' },
  });
  expect(vm.runInContext('read', context)).toEqual([
    { type: 'drop', x: 4, y: 8, blur: 12, spread: 0, color: 'rgb(0, 0, 0)' },
    { type: 'inner', x: 1, y: 2, blur: 3, spread: 4, color: 'rgb(1, 2, 3)' },
  ]);
});
