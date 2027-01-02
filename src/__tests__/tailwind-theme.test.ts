import { afterEach, describe, expect, test } from 'vitest';
import * as fs from 'node:fs';
import * as path from 'node:path';
import * as os from 'node:os';
import { transformJSXBatch, updateClassString } from '../../packages/ast-writer/src/writer.js';
import { planClassEdit } from '../../packages/ast-writer/src/tailwind-class-plan.js';
import { loadTailwindTheme, themePanel } from '../../packages/core/src/tailwind-theme.js';
import { colorToken, defaultTailwindTheme, fontFamilyToken, isFontFamilyValue, parseColor, type TailwindTheme } from '../../packages/core/src/tailwind-tokens.js';
import { HistoryStore } from '../../packages/server/src/history-manager.js';
import { MutationService, contentDigest } from '../../packages/server/src/mutation-service.js';

const roots: string[] = [];
afterEach(() => { for (const root of roots.splice(0)) fs.rmSync(root, { recursive: true, force: true }); });

function project(files: Record<string, string>): string {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'glide-theme-'));
  roots.push(root);
  for (const [file, content] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
    fs.writeFileSync(path.join(root, file), content);
  }
  return root;
}

test('fontFamily tokens compare exact stacks or primary names, preferring the existing or project token', () => {
  const theme = defaultTailwindTheme();
  theme.fontFamilies.set('display', '"Geist Mono", monospace');
  theme.fontFamilies.set('heading', "'Geist Mono', monospace");
  theme.fontFamilies.set('editor', 'Geist Mono, serif');
  theme.projectFonts.add('display');
  expect(fontFamilyToken('  "GEIST mono"  ', theme)).toBe('display');
  expect(fontFamilyToken('  "GEIST   mono"  ', theme)).toBeNull();
  expect(fontFamilyToken('Geist Mono , monospace', theme, ['heading'])).toBe('heading');
  expect(fontFamilyToken('Geist Mono, serif', theme)).toBe('editor');
  expect(fontFamilyToken('Geist Mono, fantasy', theme)).toBeNull();
  expect(isFontFamilyValue('display', theme)).toBe(true);
  for (const suffix of ['sans', 'mono', '[family-name:var(--brand)]', '(family-name:--brand)', "['Inter']", '["Geist_Mono"]', '[serif]', '[ui-rounded]', '[Inter]']) {
    expect(isFontFamilyValue(suffix, theme)).toBe(true);
  }
  for (const suffix of ['thin', 'extralight', 'light', 'normal', 'medium', 'semibold', 'bold', 'extrabold', 'black',
    '[550]', '[-550]', '[-1e3]', '[--font-sans]', '[number:550]', '[weight:var(--w)]', '(weight:--w)', '[var(--font-sans)]', '(--font-sans)']) {
    expect(isFontFamilyValue(suffix, theme)).toBe(false);
  }
});

const V4_DEFAULTS = `@theme default {
  --color-gray-700: oklch(37.3% 0.034 259.733);
  --color-blue-500: #3b82f6;
  --text-sm: 0.875rem;
  --text-sm--line-height: calc(1.25 / 0.875);
  --text-lg: 1.125rem;
  --text-shadow-sm: 0px 1px 2px rgb(0 0 0 / 0.075);
  --breakpoint-sm: 40rem;
  --breakpoint-md: 48rem;
  --spacing: 0.25rem;
  --font-sans: ui-sans-serif, system-ui, sans-serif;
  --font-weight-normal: 400;
}`;

function v4Project(): string {
  return project({
    'node_modules/tailwindcss/package.json': JSON.stringify({ name: 'tailwindcss', version: '4.1.0' }),
    'node_modules/tailwindcss/theme.css': V4_DEFAULTS,
    'src/index.css': `@import "tailwindcss";
@theme inline {
  --color-primary: var(--primary);
  --text-body: 1rem;
  --breakpoint-3xl: 120rem;
  --font-display: "Oswald", var(--brand-font);
}
:root { --primary: #6d28d9; --brand-font: sans-serif; }
.dark { --primary: #a78bfa; }`,
  });
}

/** Apply one class edit to `jsx` and return the edited JSX line. */
function edit(jsx: string, change: any, theme?: TailwindTheme): string {
  const source = `export default function A({ className }: any) {\n  return ${jsx};\n}\n`;
  const column = source.split('\n')[1].indexOf('<') + 1;
  return transformJSXBatch(source, [{ line: 2, column, change }], { theme }).code.split('\n')[1].trim();
}

describe('Tailwind class edits keep classes they cannot classify', () => {
  test('a color edit keeps a custom font-size token', () => {
    expect(edit('<p className="text-body text-gray-700">Hi</p>', { type: 'class', property: 'color', value: '#ff0000' }))
      .toBe('return <p className="text-body text-[#ff0000]">Hi</p>;');
  });

  test('a color edit keeps an arbitrary rem font size', () => {
    expect(edit('<h1 className="text-[1.125rem] font-bold">T</h1>', { type: 'class', property: 'color', value: '#ff0000' }))
      .toBe('return <h1 className="text-[1.125rem] font-bold text-[#ff0000]">T</h1>;');
  });

  test('a font-size edit keeps an unknown text token and replaces only sizes', () => {
    expect(updateClassString('text-body text-sm text-red-500', 'fontSize', 18)).toBe('text-body text-red-500 text-lg');
    expect(updateClassString('text-red-500 text-[13px]', 'fontSize', 18)).toBe('text-red-500 text-[18px]');
  });

  test('background and border color edits keep non-color utilities', () => {
    expect(updateClassString('bg-cover bg-center bg-red-500', 'backgroundColor', '#000')).toBe('bg-cover bg-center bg-black');
    expect(updateClassString('border-t border-2 border-red-500', 'borderColor', '#fff')).toBe('border-t border-2 border-white');
  });

  test('arbitrary values with spaces stay one class', () => {
    expect(updateClassString('p-2', 'backgroundColor', 'rgb(1 2 3)')).toBe('p-2 bg-[rgb(1_2_3)]');
  });

  test('flex alignment maps CSS keywords to valid Tailwind utilities', () => {
    expect(updateClassString('flex justify-start justify-items-center justify-self-end', 'justifyContent', 'space-between'))
      .toBe('flex justify-items-center justify-self-end justify-between');
    expect(updateClassString('flex justify-between', 'justifyContent', 'flex-start')).toBe('flex justify-start');
    expect(updateClassString('flex justify-start', 'justifyContent', 'flex-end')).toBe('flex justify-end');
    expect(updateClassString('flex', 'justifyContent', 'space-around')).toBe('flex justify-around');
    expect(updateClassString('flex', 'justifyContent', 'space-evenly')).toBe('flex justify-evenly');
    expect(updateClassString('flex items-center', 'alignItems', 'flex-start')).toBe('flex items-start');
    expect(updateClassString('flex items-start', 'alignItems', 'flex-end')).toBe('flex items-end');
  });

  test('inset properties preserve units, handle decimals, and replace negative classes', () => {
    expect(updateClassString('relative', 'left', '12.5px')).toBe('relative left-[12.5px]');
    expect(updateClassString('relative', 'left', '50%')).toBe('relative left-[50%]');
    expect(updateClassString('relative', 'top', '2rem')).toBe('relative top-[2rem]');
    expect(updateClassString('relative', 'right', -12.5)).toBe('relative right-[-12.5px]');
    expect(updateClassString('relative -left-4 -top-2', 'left', '8px')).toBe('relative -top-2 left-[8px]');
    expect(updateClassString('relative -top-2', 'top', '0px')).toBe('relative top-[0px]');
    expect(updateClassString('relative -right-1', 'right', '4px')).toBe('relative right-[4px]');
    expect(updateClassString('relative -bottom-1', 'bottom', '4px')).toBe('relative bottom-[4px]');
  });

  test('borderWidth replaces bare border and decimal/unit arbitrary widths without touching border colors', () => {
    expect(updateClassString('rounded border border-red-500', 'borderWidth', '2px'))
      .toBe('rounded border-red-500 border-[2px]');
    expect(updateClassString('rounded border border-red-500', 'borderWidth', ''))
      .toBe('rounded border-red-500');
    expect(updateClassString('border-[1.5px] border-t border-red-500', 'borderWidth', '3px'))
      .toBe('border-t border-red-500 border-[3px]');
    expect(updateClassString('border', 'borderWidth', '1.5')).toBe('border-[1.5px]');
    expect(updateClassString('border-[1.5px] border-red-500', 'borderColor', '#fff'))
      .toBe('border-[1.5px] border-white');
  });

  test('flexWrap, overflow, and zIndex rewrite cleanly, respect scopes, and refuse relative keyword edits', () => {
    expect(updateClassString('flex flex-row flex-1 flex-nowrap', 'flexWrap', 'wrap')).toBe('flex flex-row flex-1 flex-wrap');
    expect(updateClassString('flex flex-wrap-reverse', 'flexWrap', '')).toBe('flex');
    expect(updateClassString('overflow-x-auto overflow-y-hidden overflow-visible', 'overflow', 'hidden'))
      .toBe('overflow-x-auto overflow-y-hidden overflow-hidden');
    expect(updateClassString('overflow-hidden', 'overflow', '')).toBe('');
    expect(updateClassString('relative z-10', 'zIndex', 30)).toBe('relative z-30');
    expect(updateClassString('relative -z-20', 'zIndex', -10)).toBe('relative -z-10');
    expect(updateClassString('relative z-20', 'zIndex', 'auto')).toBe('relative z-auto');
    expect(updateClassString('relative z-[999]', 'zIndex', 25)).toBe('relative z-[25]');
    expect(updateClassString('relative -z-[15]', 'zIndex', '')).toBe('relative');

    expect(updateClassString('flex-nowrap md:flex-nowrap hover:overflow-hidden md:z-10', 'flexWrap', 'wrap', 'md'))
      .toBe('flex-nowrap hover:overflow-hidden md:z-10 md:flex-wrap');
    expect(updateClassString('overflow-visible hover:overflow-hidden', 'overflow', 'scroll', undefined, 'hover'))
      .toBe('overflow-visible hover:overflow-scroll');

    expect(() => updateClassString('flex-wrap', 'flexWrap', '+=1')).toThrow(/UNSUPPORTED_OPERATION/);
    expect(() => updateClassString('overflow-hidden', 'overflow', '-=1')).toThrow(/UNSUPPORTED_OPERATION/);
    expect(() => updateClassString('relative z-20', 'zIndex', '+=10')).toThrow(/UNSUPPORTED_OPERATION/);

    expect(planClassEdit(['flex-wrap'], 'flexWrap', 'nowrap')?.overlapsPartial('flex-')).toBe(true);
    expect(planClassEdit(['overflow-hidden'], 'overflow', 'auto')?.overlapsPartial('overflow-')).toBe(true);
    expect(planClassEdit(['z-10'], 'zIndex', 20)?.overlapsPartial('z-')).toBe(true);
    expect(updateClassString('relative -z-auto', 'zIndex', 10)).toBe('relative -z-auto z-10');
  });

  test('Tailwind important modifiers are matched and replaced across properties', () => {
    expect(updateClassString('!p-4 text-sm', 'padding', '8px')).toBe('text-sm p-2');
    expect(updateClassString('p-4! text-sm', 'padding', '8px')).toBe('text-sm p-2');
    expect(updateClassString('bg-red-500! p-2', 'backgroundColor', '#000')).toBe('p-2 bg-black');
    expect(updateClassString('!bg-red-500 p-2', 'backgroundColor', '#000')).toBe('p-2 bg-black');
    expect(updateClassString('!-left-4 relative', 'left', '10px')).toBe('relative left-[10px]');
    expect(updateClassString('!border border-red-500', 'borderWidth', '2px')).toBe('border-red-500 border-[2px]');
    expect(updateClassString('md:!p-4 p-2', 'padding', '32px', 'md')).toBe('p-2 md:p-8');
    expect(updateClassString('!p-4', 'padding', '+=4px')).toBe('p-5');
  });
});

describe('Tailwind theme', () => {
  test('v4 reads @theme blocks, resolves var() against :root, and marks project tokens', () => {
    const theme = loadTailwindTheme(v4Project());
    expect(theme.version).toBe(4);
    expect(theme.colors.get('primary')).toBe('#6d28d9');
    expect(theme.darkColors?.get('primary')).toBe('#a78bfa');
    expect(theme.projectColors.has('primary')).toBe(true);
    expect(theme.projectColors.has('blue-500')).toBe(false);
    expect(theme.fontFamilies.get('sans')).toBe('ui-sans-serif, system-ui, sans-serif');
    expect(theme.fontFamilies.get('display')).toBe('"Oswald", sans-serif');
    expect(theme.fontFamilies.has('weight-normal')).toBe(false);
    expect(theme.projectFonts.has('display')).toBe(true);
    expect(theme.projectFonts.has('sans')).toBe(false);
    expect(theme.fontSizes.get('body')).toBe('1rem');
    expect(theme.fontSizes.has('sm--line-height')).toBe(false);
    expect(theme.fontSizes.has('shadow-sm')).toBe(false);
    expect(updateClassString('text-shadow-sm text-sm', 'fontSize', 18, undefined, undefined, theme)).toBe('text-shadow-sm text-lg');
    expect([...theme.breakpoints.keys()]).toEqual(['sm', 'md', '3xl']);
    expect(theme.spacingStep).toBe('0.25rem');
  });

  test('v4 edits write theme tokens instead of raw values', () => {
    const theme = loadTailwindTheme(v4Project());
    expect(edit('<button className="px-4">Go</button>', { type: 'class', property: 'backgroundColor', value: '#6d28d9' }, theme))
      .toBe('return <button className="px-4 bg-primary">Go</button>;');
    expect(edit('<button className="bg-primary px-4">Go</button>', { type: 'class', property: 'backgroundColor', value: '#3b82f6' }, theme))
      .toBe('return <button className="px-4 bg-blue-500">Go</button>;');
    expect(edit('<p className="text-gray-700">Hi</p>', { type: 'class', property: 'color', value: 'rgb(109 40 217 / 0.5)' }, theme))
      .toBe('return <p className="text-primary/50">Hi</p>;');
    expect(edit('<div className="rounded-lg border p-6">card</div>', { type: 'class', property: 'width', value: '320px' }, theme))
      .toBe('return <div className="rounded-lg border p-6 w-80">card</div>;');
    expect(edit('<div className="p-2">x</div>', { type: 'class', property: 'padding', value: '10px' }, theme))
      .toBe('return <div className="p-2.5">x</div>;');
    expect(edit('<div className="p-2">x</div>', { type: 'class', property: 'padding', value: '13px' }, theme))
      .toBe('return <div className="p-[13px]">x</div>;');
  });

  test('a color no token matches stays arbitrary', () => {
    const theme = loadTailwindTheme(v4Project());
    expect(edit('<p className="text-primary">Hi</p>', { type: 'class', property: 'color', value: '#123456' }, theme))
      .toBe('return <p className="text-[#123456]">Hi</p>;');
  });

  test('breakpoints come from the theme', () => {
    const theme = loadTailwindTheme(v4Project());
    expect(edit('<div className="p-2">x</div>', { type: 'class', property: 'padding', value: '16px', breakpoint: '3xl', authoringRepresentation: 'tailwind' }, theme))
      .toBe('return <div className="p-2 3xl:p-4">x</div>;');
    expect(() => edit('<div className="p-2">x</div>', { type: 'class', property: 'padding', value: '16px', breakpoint: 'lg' }, theme))
      .toThrow('UNSUPPORTED_SCOPE');
  });

  test('v3 uses the project resolveConfig and resolves shadcn-style channels', () => {
    const root = project({
      'node_modules/tailwindcss/package.json': JSON.stringify({ name: 'tailwindcss', version: '3.4.17' }),
      'node_modules/tailwindcss/loadConfig.js': 'module.exports = file => require(file);',
      'node_modules/tailwindcss/resolveConfig.js': `module.exports = config => ({ theme: {
        colors: { red: { 500: '#ef4444' }, ...config.theme.extend.colors },
        fontSize: { sm: ['0.875rem', { lineHeight: '1.25rem' }], ...config.theme.extend.fontSize },
        spacing: { 0: '0px', 4: '1rem', 18: '4.5rem' },
        fontFamily: { sans: ['ui-sans-serif', 'system-ui'], ...(config.theme.extend.fontFamily || {}) },
        fontWeight: config.theme.extend.fontWeight,
        screens: { sm: '640px', tablet: { min: '900px' } },
      } });`,
      'tailwind.config.cjs': `module.exports = { theme: { extend: {
        colors: { brand: { DEFAULT: 'hsl(var(--brand) / <alpha-value>)', foreground: '#fff' } },
        fontSize: { body: ['1rem', { lineHeight: '1.5rem' }] },
        fontWeight: { display: '650' },
        fontFamily: { display: ['Oswald', { fontFeatureSettings: '"liga"' }, 'sans-serif'], quote: 'Newsreader' },
      } } };`,
      'src/app.css': ':root { --brand: 262 83% 58%; }',
    });
    const theme = loadTailwindTheme(root);
    expect(theme.version).toBe(3);
    expect(theme.colors.get('brand')).toBe('hsl(262 83% 58%)');
    expect([...theme.projectColors]).toEqual(['brand', 'brand-foreground']);
    expect(theme.fontFamilies.get('sans')).toBe('ui-sans-serif, system-ui');
    expect(theme.fontFamilies.get('display')).toBe('Oswald, sans-serif');
    expect(theme.fontFamilies.get('quote')).toBe('Newsreader');
    expect(() => updateClassString('font-display font-serif', 'fontFamily', 'Newsreader', undefined, undefined, theme))
      .toThrow('sets both font-family and font-weight');
    expect(updateClassString('font-sans font-[var(--font-sans)] font-[Open_Sans]', 'fontFamily', 'Oswald', undefined, undefined, theme))
      .toBe('font-[var(--font-sans)] font-[Open_Sans] font-[family-name:Oswald]');
    expect([...theme.projectFonts]).toEqual(['display', 'quote']);
    expect(theme.fontSizes.get('body')).toBe('1rem');
    expect([...theme.breakpoints.keys()]).toEqual(['sm', 'tablet']);
    expect(colorToken('hsl(262 83% 58%)', theme)).toBe('brand');
    expect(updateClassString('text-body text-red-500', 'color', '#fff', undefined, undefined, theme)).toBe('text-body text-brand-foreground');
    expect(updateClassString('m-4', 'margin', '72px', 'tablet', undefined, theme)).toBe('m-4 tablet:m-18');
  });

  test('without Tailwind installed, default token names are used', () => {
    const theme = loadTailwindTheme(project({ 'src/index.css': 'body { margin: 0; }' }));
    expect(theme.version).toBeNull();
    expect(theme.fontSizes.has('lg')).toBe(true);
    expect(theme.fontFamilies.get('mono')).toBe('ui-monospace, monospace');
    expect(theme.projectFonts.size).toBe(0);
  });

  test('the cache picks up stylesheet changes', async () => {
    const root = v4Project();
    expect(loadTailwindTheme(root).colors.get('primary')).toBe('#6d28d9');
    const css = path.join(root, 'src/index.css');
    fs.writeFileSync(css, fs.readFileSync(css, 'utf8').replace('#6d28d9', '#0f766e'));
    fs.utimesSync(css, new Date(), new Date(Date.now() + 5000));
    expect(loadTailwindTheme(root).colors.get('primary')).toBe('#0f766e');
  });

  test('v4 ignores @media (prefers-color-scheme: dark) :root overrides while preserving @layer base vars and 0/px spacing', () => {
    const root = project({
      'node_modules/tailwindcss/package.json': JSON.stringify({ name: 'tailwindcss', version: '4.1.0' }),
      'node_modules/tailwindcss/theme.css': V4_DEFAULTS,
      'src/index.css': `@import "tailwindcss";
@theme inline {
  --color-primary: var(--primary);
}
@layer base {
  :root { --primary: #6d28d9; }
}
@media (prefers-color-scheme: dark) {
  :root { --primary: #a78bfa; }
}`,
    });
    const theme = loadTailwindTheme(root);
    expect(theme.colors.get('primary')).toBe('#6d28d9');
    expect(theme.darkColors).toBeUndefined();
    expect(theme.spacing.get('0')).toBe('0px');
    expect(theme.spacing.get('px')).toBe('1px');
    expect(updateClassString('p-4', 'padding', '0px', undefined, undefined, theme)).toBe('p-0');
    expect(updateClassString('p-4', 'padding', '1px', undefined, undefined, theme)).toBe('p-px');
  });
});

describe('Color parsing', () => {
  test('hwb accepts hue units, mixes white and black, and normalizes grey', () => {
    const cyan = { r: 51, g: 230, b: 230, a: 1 };
    for (const hue of ['180', '180deg', '-0.5turn', '200grad', `${Math.PI}rad`]) {
      expect(parseColor(`hwb(${hue} 20% 10%)`)).toEqual(cyan);
    }
    expect(parseColor('hwb(45 40% 80% / 25%)')).toEqual({ r: 85, g: 85, b: 85, a: 0.25 });
    expect(parseColor('hwb(none none none / none)')).toEqual({ r: 255, g: 0, b: 0, a: 0 });
    expect(parseColor('hwb(120 0% 0% / 125%)')).toEqual({ r: 0, g: 255, b: 0, a: 1 });
    expect(parseColor('hwb(120 0% 0% / -0.25)')).toEqual({ r: 0, g: 255, b: 0, a: 0 });
  });

  test.each([
    ['hwb(0 200% 100%)', 170],
    ['hwb(0 150% 50%)', 191],
  ])('preserves the white-black ratio for %s', (value, grey) => {
    expect(parseColor(value)).toEqual({ r: grey, g: grey, b: grey, a: 1 });
  });

  test('accepts CSS whitespace in color channels and alpha', () => {
    const green = { r: 0, g: 255, b: 0, a: 0.5 };
    expect(parseColor('hwb(\r120\t0%\n0%\f/\r50%\t)')).toEqual(green);
    expect(parseColor('color(\fsrgb\t0 1\n0 / 50%\r)')).toEqual(green);
  });

  test('color(srgb) accepts numbers, percentages and missing components', () => {
    expect(parseColor('color(srgb 1 50% 0 / .5)')).toEqual({ r: 255, g: 128, b: 0, a: 0.5 });
    expect(parseColor(' COLOR(SRGB 120% -0.2 none / 200%) ')).toEqual({ r: 255, g: 0, b: 0, a: 1 });
    expect(parseColor('color(srgb none 1e-1 1 / none)')).toEqual({ r: 0, g: 26, b: 255, a: 0 });
  });

  test.each([
    'hwb(180, 20%, 10%)', 'hwb(10px 0% 0%)', 'hwb(120 .5 0%)', 'hwb(120 20%)',
    'hwb(120 20% 10% /)', 'hwb(120 20% 10% / 50% .2)', 'hwb(120 20% 10% / 1 / 1)',
    'hwb(120 foo% 0%)', 'hwb(120\u00a00% 0%)', 'hwb(120 0% 0% /\u00a050%)',
    'color(srgb\u00a00 1 0)', 'color(srgb 0 1 0 / 50%\u00a0)',
    'color(srgb 0, 1, 0)', 'color(srgb 0 1)', 'color(srgb 0 1 0 extra)',
    'color(srgb 0 1 0 / nope)', 'color(srgb 0 1e999 0)', 'color(xyz 0 1 0)',
  ])('rejects malformed or unsupported CSS color: %s', value => {
    expect(parseColor(value)).toBeNull();
  });

  test('HWB and sRGB resolve to project tokens, including in JSX write-back', () => {
    const theme = defaultTailwindTheme();
    theme.colors.set('brand', 'hwb(120 0% 0%)');
    theme.projectColors.add('brand');
    expect(colorToken('color(srgb 0 1 0 / 50%)', theme)).toBe('brand/50');
    expect(updateClassString('p-2', 'backgroundColor', 'color(srgb 0 1 0)', undefined, undefined, theme))
      .toBe('p-2 bg-brand');
    theme.colors.set('brand', 'color(srgb 0 1 0)');
    expect(colorToken('hwb(120 0% 0%)', theme)).toBe('brand');
  });

  test('accepts CSS named colors in any case, keeps transparent, rejects currentcolor and unknown words', () => {
    expect(parseColor('teal')).toEqual({ r: 0, g: 128, b: 128, a: 1 });
    expect(parseColor('TOMATO')).toEqual({ r: 255, g: 99, b: 71, a: 1 });
    expect(parseColor('RebeccaPurple')).toEqual({ r: 102, g: 51, b: 153, a: 1 });
    expect(parseColor('LightSlateGrey')).toEqual({ r: 119, g: 136, b: 153, a: 1 });
    expect(parseColor('transparent')).toEqual({ r: 0, g: 0, b: 0, a: 0 });
    expect(parseColor('currentcolor')).toBeNull();
    expect(parseColor('notacolor')).toBeNull();
  });

  test('treats none as 0 in each rgb() channel', () => {
    expect(parseColor('rgb(none 0 0)')).toEqual({ r: 0, g: 0, b: 0, a: 1 });
    expect(parseColor('rgb(none 128 255)')).toEqual({ r: 0, g: 128, b: 255, a: 1 });
    expect(parseColor('rgb(10 none 255)')).toEqual({ r: 10, g: 0, b: 255, a: 1 });
    expect(parseColor('rgb(10 20 none)')).toEqual({ r: 10, g: 20, b: 0, a: 1 });
    expect(parseColor('rgb(none none none)')).toEqual({ r: 0, g: 0, b: 0, a: 1 });
  });

  test('oklch converts to sRGB', () => {
    const red = parseColor('oklch(62.8% 0.2577 29.23)')!;
    expect(Math.abs(red.r - 255)).toBeLessThanOrEqual(1);
    expect(red.g).toBeLessThanOrEqual(1);
    expect(red.b).toBeLessThanOrEqual(1);
    expect(parseColor('#3b82f680')).toEqual({ r: 59, g: 130, b: 246, a: 0.5 });
    expect(parseColor('hsl(0 100% 50%)')).toEqual({ r: 255, g: 0, b: 0, a: 1 });
    expect(parseColor('var(--x)')).toBeNull();
  });

  test('oklab converts to sRGB with numeric, percentage and alpha forms', () => {
    const red = parseColor('oklab(0.628 0.2249 0.1258)')!;
    expect(Math.abs(red.r - 255)).toBeLessThanOrEqual(1);
    expect(red.g).toBeLessThanOrEqual(1);
    expect(red.b).toBeLessThanOrEqual(1);
    expect(red.a).toBe(1);
    expect(parseColor('oklab(62.8% 56.225% 31.45%)')).toEqual(red);
    expect(parseColor('oklab(0.628 0.2249 0.1258 / 0.5)')).toEqual({ ...red, a: 0.5 });
    expect(parseColor('oklab(1 0 0)')).toEqual({ r: 255, g: 255, b: 255, a: 1 });
    expect(parseColor('oklab(0 0 0 / 50%)')).toEqual({ r: 0, g: 0, b: 0, a: 0.5 });
    expect(parseColor('oklab(0.5 0.1)')).toBeNull();
  });

  test('oklab tokens match edited colors', () => {
    const theme = defaultTailwindTheme();
    theme.colors.set('brand', 'oklab(0.628 0.2249 0.1258)');
    theme.projectColors.add('brand');
    expect(colorToken('#ff0000', theme)).toBe('brand');
    expect(colorToken('rgb(255 0 0 / 0.5)', theme)).toBe('brand/50');
  });

  test('hsl and oklch hues accept angle units and wrap negative values', () => {
    const cyan = { r: 0, g: 255, b: 255, a: 1 };
    expect(parseColor('hsl(180 100% 50%)')).toEqual(cyan);
    expect(parseColor('hsl(180deg 100% 50%)')).toEqual(cyan);
    expect(parseColor('hsl(0.5turn 100% 50%)')).toEqual(cyan);
    expect(parseColor('hsl(200grad 100% 50%)')).toEqual(cyan);
    expect(parseColor(`hsl(${Math.PI}rad 100% 50%)`)).toEqual(cyan);
    expect(parseColor('hsl(-180deg 100% 50%)')).toEqual(cyan);
    expect(parseColor('hsl(540 100% 50%)')).toEqual(cyan);
    expect(parseColor('hsl(-60deg 100% 50%)')).toEqual({ r: 255, g: 0, b: 255, a: 1 });
    expect(parseColor('hsl(none 0% 100%)')).toEqual({ r: 255, g: 255, b: 255, a: 1 });

    const degrees = parseColor('oklch(0.6 0.15 180)');
    expect(parseColor('oklch(0.6 0.15 180deg)')).toEqual(degrees);
    expect(parseColor('oklch(0.6 0.15 0.5turn)')).toEqual(degrees);
    expect(parseColor('oklch(0.6 0.15 200grad)')).toEqual(degrees);
    expect(parseColor(`oklch(0.6 0.15 ${Math.PI}rad)`)).toEqual(degrees);
    expect(parseColor('oklch(0.6 0.15 -180deg)')).toEqual(degrees);
    expect(parseColor('oklch(0.6 0.15 540)')).toEqual(degrees);
  });

  test('unknown hue units are invalid', () => {
    expect(parseColor('hsl(120px 100% 50%)')).toBeNull();
    expect(parseColor('hsl(1foo 100% 50%)')).toBeNull();
    expect(parseColor('oklch(0.6 0.15 30vw)')).toBeNull();
    expect(parseColor('hsl(180.deg 100% 50%)')).toBeNull();
    expect(parseColor('hsl(1e400deg 100% 50%)')).toBeNull();
    expect(parseColor('oklch(0.5 0.1 1e308turn)')).toBeNull();
    expect(parseColor(`hsl(${'9'.repeat(16000)}px 100% 50%)`)).toBeNull();
  });

  test('clamps OKLab lightness to [0, 1] with pure black/white endpoints and rejects malformed oklab() syntax', () => {
    const pureWhite = { r: 255, g: 255, b: 255, a: 1 };
    const pureBlack = { r: 0, g: 0, b: 0, a: 1 };
    expect(parseColor('oklab(100% 0.1 0)')).toEqual(pureWhite);
    expect(parseColor('oklab(120% 0.1 0)')).toEqual(pureWhite);
    expect(parseColor('oklch(120% 0.1 0)')).toEqual(pureWhite);
    expect(parseColor('oklab(0% 0.1 0)')).toEqual(pureBlack);
    expect(parseColor('oklab(-20% 0.1 0)')).toEqual(pureBlack);
    expect(parseColor('oklab(0.5 0.1 0/50%)')?.a).toBe(0.5);
    expect(parseColor('oklab(0.5 0.1 0 / 120%)')?.a).toBe(1);
    expect(parseColor('oklab(0.5 0.1 0 / -10%)')?.a).toBe(0);
    expect(parseColor('oklab(none 0.1 -0.1 / none)')?.a).toBe(0);
    expect(parseColor('oklch(0.6 -0.15 180)')).toEqual(parseColor('oklch(0.6 0 180)'));
    expect(parseColor('oklch(0.6 0.15 180 / 150%)')?.a).toBe(1);
    expect(parseColor('oklch(0.6 0.15 180 / -20%)')?.a).toBe(0);
    expect(parseColor('oklch(0.6 0.15 180 / none)')?.a).toBe(0);
    expect(parseColor('oklch(0.6 50% 90deg)')).toEqual(parseColor('oklch(0.6 0.2 90deg)'));

    const theme = defaultTailwindTheme();
    theme.colors.set('bright', 'oklch(120% 0.1 0)');
    theme.projectColors.add('bright');
    expect(colorToken('#ffffff', theme)).toBe('bright');
    expect(colorToken('oklab(100% 0.1 0)', theme)).toBe('bright');

    for (const bad of [
      'constructor',
      '__proto__',
      'oklab(0.5 0.1px 0)',
      'oklab(0.5, 0.1, 0)',
      'oklab(0.5 0.1 0 / foo)',
      'oklab(0.5 0.1 0 /)',
      'oklab(0.5 0.1 0 / 0.5 / 0.2)',
      'oklab(0.5 0.1 0 0.5)',
      'oklab(0.5 0.1 0);--evil:rgb(1)',
      'oklab(1e400 0 0)',
      'oklab(0.5 1e200 0)',
      'oklab(100% 1e200 0)',
      'oklch(0.6 0.15 180 / foo)',
      'oklch(0.6 0.15 180 /)',
      'oklch(0.6 0.15 180 / 0.5 / 0.2)',
      'oklch(0.6 0.15 180 extra)',
      'oklch(0.6, 0.15, 180)',
      'oklch(0.6 0.15px 180)',
      'oklch(0.6\u00a00.15 180)',
      '\u00a0oklch(0.6 0.15 180)\u00a0',
      'oklch(1e400 0 0)',
      'oklch(0.5 1e200 0)',
    ]) {
      expect(parseColor(bad)).toBeNull();
    }
  });

  test('default theme names classify but never match a value', () => {
    expect(colorToken('#ef4444', defaultTailwindTheme())).toBeNull();
    expect(colorToken('#ffffff', defaultTailwindTheme())).toBe('white');
  });

  test('parses color(srgb-linear ...) and color(display-p3 ...) and matches theme tokens', () => {
    expect(parseColor('color(srgb-linear 1 0.5 0 / 50%)')).toEqual({ r: 255, g: 188, b: 0, a: 0.5 });
    expect(parseColor('color(srgb-linear 100% none 0% / none)')).toEqual({ r: 255, g: 0, b: 0, a: 0 });
    expect(parseColor('color(display-p3 1 0 0)')).toEqual({ r: 255, g: 0, b: 0, a: 1 });
    expect(parseColor('color(display-p3 0.9175 0.2003 0.1386 / 150%)')).toEqual({ r: 255, g: 0, b: 0, a: 1 });
    expect(parseColor('color(display-p3 50% 50% 50% / 0.25)')).toEqual({ r: 128, g: 128, b: 128, a: 0.25 });

    for (const bad of [
      'color(a98-rgb 1 0 0)',
      'color(display-p3 1, 0, 0)',
      'color(display-p3 1 0)',
      'color(srgb-linear 1 0 0 / 0.5 / 0.2)',
      'color(display-p3 1 0 foo)',
      'color(display-p3 1e200 1e200 0)',
    ]) {
      expect(parseColor(bad)).toBeNull();
    }

    const theme = defaultTailwindTheme();
    theme.colors.set('p3-red', 'color(display-p3 0.9175 0.2003 0.1386)');
    theme.colors.set('lin-green', 'color(srgb-linear 0 1 0)');
    theme.projectColors.add('p3-red');
    theme.projectColors.add('lin-green');
    expect(colorToken('#ff0000', theme)).toBe('p3-red');
    expect(colorToken('#00ff00', theme)).toBe('lin-green');
  });

  test('parses CSS Color 4 lab() and lch() colors and matches theme tokens', () => {
    expect(parseColor('lab(100 0 0)')).toEqual({ r: 255, g: 255, b: 255, a: 1 });
    expect(parseColor('lab(0 0 0)')).toEqual({ r: 0, g: 0, b: 0, a: 1 });
    expect(parseColor('LAB(54.29% 64.68% 55.85%)')).toEqual(parseColor('lab(54.29 80.85 69.8125)'));

    const labRed = parseColor('lab(54.29 80.81 69.89)')!;
    expect(Math.abs(labRed.r - 255)).toBeLessThanOrEqual(1);
    expect(labRed.g).toBeLessThanOrEqual(1);
    expect(labRed.b).toBeLessThanOrEqual(1);
    expect(parseColor('lab(54.29 80.81 69.89 / 50%)')).toEqual({ ...labRed, a: 0.5 });
    expect(parseColor('lab(none none none / none)')).toEqual({ r: 0, g: 0, b: 0, a: 0 });
    expect(parseColor('lab(120% 0 0)')).toEqual({ r: 255, g: 255, b: 255, a: 1 });
    expect(parseColor('lab(-10 0 0)')).toEqual({ r: 0, g: 0, b: 0, a: 1 });

    const lchColor = parseColor('lch(60 50 180deg)')!;
    expect(parseColor('lch(60% 50 0.5turn)')).toEqual(lchColor);
    expect(parseColor('lch(60 33.333333333333336% 200grad)')).toEqual(lchColor);
    expect(parseColor('lch(60 50% 200grad)')).toEqual(parseColor('lch(60 75 200grad)'));
    expect(parseColor(`lch(60 50 ${Math.PI}rad)`)).toEqual(lchColor);
    expect(parseColor('lch(60 50 90deg)')).toEqual({ r: 163, g: 143, b: 50, a: 1 });
    expect(parseColor('lch(60 -20 180)')).toEqual(parseColor('lch(60 0 180)'));
    expect(parseColor('lch(60 50 180 / 0.25)')?.a).toBe(0.25);

    expect(parseColor(' \t\n\f\r lab(100 0 0) \r\n\t ')).toEqual({ r: 255, g: 255, b: 255, a: 1 });
    expect(parseColor(' \t lch(60 50 180deg) \n ')).toEqual(lchColor);

    for (const bad of [
      '\u00a0lab(54.29 80.81 69.89)\u00a0',
      '\u00a0lch(60 50 180)\u00a0',
      'lab(50, 10, 10)',
      'lab(50 10)',
      'lab(50 10 10 / 0.5 / 0.2)',
      'lab(50 10 10 / )',
      'lab(50 10px 10)',
      'lab(1e400 0 0)',
      'lab(50 1e200 0)',
      'lab(50 -1e200 0)',
      'lab(50 0 1e200)',
      'lab(50\u00a010 10)',
      'oklab(0.5\u00a00.1 0)',
      'lch(50 10 30vw)',
      'lch(50, 10, 180)',
      'lch(50 10 1e308turn)',
      'lch(50 1e200 0)',
      'lch(50 1e200 180)',
      'lch(50 1e200 135)',
      'lch(50 1e106 90)',
    ]) {
      expect(parseColor(bad)).toBeNull();
    }

    const theme = defaultTailwindTheme();
    theme.colors.set('lab-red', 'lab(54.29 80.81 69.89)');
    theme.colors.set('lch-teal', 'lch(60 50 180)');
    theme.projectColors.add('lab-red');
    theme.projectColors.add('lch-teal');
    expect(colorToken('#ff0000', theme)).toBe('lab-red');
    expect(colorToken(`rgb(${lchColor.r} ${lchColor.g} ${lchColor.b})`, theme)).toBe('lch-teal');
    expect(colorToken('\u00a0lab(54.29 80.81 69.89)\u00a0', theme)).toBeNull();
    expect(colorToken('\u00a0lch(60 50 180)\u00a0', theme)).toBeNull();
  });
});

test('the theme panel lists project tokens and keeps the palette read-only', () => {
  const panel = themePanel(loadTailwindTheme(v4Project()));
  expect(panel.colors).toContainEqual({ name: 'primary', value: '#6d28d9', dark: '#a78bfa' });
  expect(panel.fonts.some(token => token.name === 'display')).toBe(true);
  expect(panel.palette.some(token => token.name === 'primary' || token.name === 'inherit')).toBe(false);
  expect(panel.palette.some(token => token.name === 'blue-500')).toBe(true);
});

test('picking brand-500 writes bg-brand-500, and two undos remove the class then the token', async () => {
  const css = `@import "tailwindcss";
@theme {
  --color-accent: #0ea5e9;
}
`;
  const button = 'export const A = () => <button className="px-4">Go</button>;\n';
  const root = project({
    'node_modules/tailwindcss/package.json': JSON.stringify({ name: 'tailwindcss', version: '4.1.0' }),
    'node_modules/tailwindcss/theme.css': V4_DEFAULTS,
    'src/index.css': css,
    'src/A.tsx': button,
  });
  const store = new HistoryStore();
  const service = new MutationService(root, { onPersist: diffs => store.push({ description: 'Theme', diffs }) });
  const cssPath = path.join(root, 'src/index.css');
  const added = await service.execute('add', [{
    operationId: 'add', filePath: 'src/index.css', expectedDigest: contentDigest(css),
    line: 1, column: 1, change: { type: 'theme', kind: 'color', name: 'brand-500', value: '#0ea5e9' },
  }]);
  expect(added.success).toBe(true);
  fs.utimesSync(cssPath, new Date(), new Date(Date.now() + 5000));
  const theme = loadTailwindTheme(root);
  expect(colorToken('#0ea5e9', theme)).toBe('accent');
  expect(updateClassString('px-4', 'backgroundColor', '#0ea5e9', undefined, undefined, theme, 'brand-500')).toBe('px-4 bg-brand-500');
  const painted = await service.execute('paint', [{
    operationId: 'paint', filePath: 'src/A.tsx', expectedDigest: contentDigest(button),
    line: 1, column: button.indexOf('<button') + 1,
    change: { type: 'class', property: 'backgroundColor', value: '#0ea5e9', token: 'brand-500' },
  }]);
  expect(painted.error).toBeUndefined();
  const paintedSource = fs.readFileSync(path.join(root, 'src/A.tsx'), 'utf8');
  expect(paintedSource).toContain('bg-brand-500');
  expect(paintedSource).not.toContain('bg-accent');
  expect((await service.restoreHistory('undo-paint', store, 'undo')).success).toBe(true);
  expect(fs.readFileSync(path.join(root, 'src/A.tsx'), 'utf8')).toBe(button);
  expect(fs.readFileSync(cssPath, 'utf8')).toContain('--color-brand-500: #0ea5e9;');
  expect((await service.restoreHistory('undo-token', store, 'undo')).success).toBe(true);
  expect(fs.readFileSync(cssPath, 'utf8')).toBe(css);
});

test('the mutation service writes the project theme token', async () => {
  const root = v4Project();
  const source = 'export const A = () => <button className="px-4 bg-gray-700">Go</button>;';
  fs.writeFileSync(path.join(root, 'A.tsx'), source);
  const result = await new MutationService(root).execute('theme', [{
    operationId: 'one', filePath: 'A.tsx', expectedDigest: contentDigest(source), line: 1,
    column: source.indexOf('<button') + 1, change: { type: 'class', property: 'backgroundColor', value: '#6d28d9' },
  }]);
  expect(result.success).toBe(true);
  expect(fs.readFileSync(path.join(root, 'A.tsx'), 'utf8')).toContain('className="px-4 bg-primary"');
});

test('v3 reads static configs via AST without executing user code and isolates dynamic configs in a sanitized subprocess', () => {
  // 1. Static ESM config must load even if loadConfig would throw.
  const staticRoot = project({
    'node_modules/tailwindcss/package.json': JSON.stringify({ name: 'tailwindcss', version: '3.4.17' }),
    'node_modules/tailwindcss/loadConfig.js': 'module.exports = () => { throw new Error("must not run static config"); };',
    'node_modules/tailwindcss/resolveConfig.js': `module.exports = config => ({ theme: {
      colors: { ...(config.theme && config.theme.extend && config.theme.extend.colors) },
      fontFamily: {},
    } });`,
    'tailwind.config.js': `import type { Config } from 'tailwindcss';
export default {
  theme: { extend: { colors: { brand: '#123456' } } },
} satisfies Config;
`,
  });
  const staticTheme = loadTailwindTheme(staticRoot);
  expect(staticTheme.version).toBe(3);
  expect(staticTheme.colors.get('brand')).toBe('#123456');

  // 2. Dynamic config runs in an isolated subprocess with stripped secrets and tracks transitive CJS dependencies.
  const prevSecret = process.env.GLIDE_TEST_SECRET;
  process.env.GLIDE_TEST_SECRET = 'top-secret';
  try {
    const dynRoot = project({
      'node_modules/tailwindcss/package.json': JSON.stringify({ name: 'tailwindcss', version: '3.4.17' }),
      'node_modules/tailwindcss/loadConfig.js': 'module.exports = file => require(file);',
      'node_modules/tailwindcss/resolveConfig.js': `module.exports = config => ({ theme: {
        colors: { ...(config.theme && config.theme.extend && config.theme.extend.colors) },
        fontFamily: {},
      } });`,
      'tokens.cjs': "module.exports = { primary: '#112233', leaked: process.env.GLIDE_TEST_SECRET || 'none' };\n",
      'tailwind.config.cjs': `const tokens = require('./tokens.cjs');
module.exports = {
  theme: {
    extend: {
      colors: {
        brand: tokens.primary,
        secretCheck: tokens.leaked,
        alias: tokens.primary,
      },
    },
  },
};
`,
    });

    const first = loadTailwindTheme(dynRoot);
    expect(first.version).toBe(3);
    expect(first.colors.get('brand')).toBe('#112233');
    expect(first.colors.get('secretCheck')).toBe('none');

    // Editing transitive ./tokens.cjs must invalidate cache without server restart.
    const tokensFile = path.join(dynRoot, 'tokens.cjs');
    fs.writeFileSync(tokensFile, "module.exports = { primary: '#abcdef', leaked: process.env.GLIDE_TEST_SECRET || 'none' };\n");
    fs.utimesSync(tokensFile, new Date(), new Date(Date.now() + 5000));

    const updated = loadTailwindTheme(dynRoot);
    expect(updated.colors.get('brand')).toBe('#abcdef');
  } finally {
    if (prevSecret === undefined) delete process.env.GLIDE_TEST_SECRET;
    else process.env.GLIDE_TEST_SECRET = prevSecret;
  }
});

test('resolves parenthesized and nested var() fallbacks and detects alternative dark selectors', () => {
  const root = project({
    'node_modules/tailwindcss/package.json': JSON.stringify({ name: 'tailwindcss', version: '4.1.0' }),
    'node_modules/tailwindcss/theme.css': V4_DEFAULTS,
    'src/index.css': `@import "tailwindcss";
@theme inline {
  --color-accent: var(--missing-accent, oklch(0.65 0.2 250));
  --color-nested: var(--outer, var(--inner, rgb(59 130 246)));
  --color-surface: var(--surface);
}
:root { --surface: #ffffff; }
[data-theme="dark"] { --surface: #09090b; }
`,
  });
  const theme = loadTailwindTheme(root);
  expect(theme.colors.get('accent')).toBe('oklch(0.65 0.2 250)');
  expect(theme.colors.get('nested')).toBe('rgb(59 130 246)');
  expect(theme.colors.get('surface')).toBe('#ffffff');
  expect(theme.darkColors?.get('surface')).toBe('#09090b');
});
