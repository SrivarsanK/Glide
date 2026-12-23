import { describe, expect, test } from 'vitest';
import { findJSXElementAt, jsxElementRange, transformJSXBatch, updateClassName, updateClassString, updateJSXStyleProp, updateJSXText } from '../../packages/ast-writer/src/writer.js';
import { forwardsClassName } from '../../packages/ast-writer/src/edit-scope.js';
import { inspectJSXProps } from '../../packages/ast-writer/src/props.js';
import { buildComponentTree } from '../../packages/core/src/tree.js';
import { defaultTailwindTheme } from '../../packages/core/src/tailwind-tokens.js';

describe('AST Write-back Engine', () => {
  test('should find a JSX opening element by coordinates', () => {
    const code = `
      export function Button() {
        return (
          <button className="btn">
            Click me
          </button>
        );
      }
    `;

    // Coordinates for <button ...> (line 4, column 11)
    const node = findJSXElementAt(code, 4, 11);
    expect(node).not.toBeNull();
    expect(node.name.name).toBe('button');
  });

  test('should modify an existing className attribute and keep formatting', () => {
    const code = `
      export function Card() {
        // Important container
        return (
          <div className="card shadow">
            <h3>Title</h3>
          </div>
        );
      }
    `;

    // Coordinates for <div ...> (line 5, column 11)
    const result = updateClassName(code, 5, 11, 'className', 'card shadow rounded');

    expect(result).toContain('className="card shadow rounded"');
    // Ensure comment and indentation are preserved
    expect(result).toContain('// Important container');
    expect(result).toContain('<h3>Title</h3>');
  });

  test('should inject className if missing', () => {
    const code = `
      export function Text() {
        return (
          <span>
            Some text
          </span>
        );
      }
    `;

    // Coordinates for <span> (line 4, column 11)
    const result = updateClassName(code, 4, 11, 'className', 'text-red');

    expect(result).toContain('<span className="text-red">');
  });

  test('should translate style properties to Tailwind classes', () => {
    const code = `
      export function Box() {
        return (
          <div className="bg-white ml-2">
            Box
          </div>
        );
      }
    `;

    // Coordinates for <div ...> (line 4, column 11)
    const result = updateClassName(code, 4, 11, 'marginLeft', 16);

    // ml-2 should be replaced by ml-4
    expect(result).toContain('className="bg-white ml-4"');
  });

  test('should support active breakpoint prefix editing', () => {
    const code = `
      export function Box() {
        return (
          <div className="bg-white ml-2 md:ml-4">
            Box
          </div>
        );
      }
    `;

    // Coordinates for <div ...> (line 4, column 11), edit marginLeft under 'md' breakpoint
    const result = updateClassName(code, 4, 11, 'marginLeft', 32, 'md');

    // md:ml-4 should be replaced with md:ml-8; original ml-2 should be untouched!
    expect(result).toContain('className="bg-white ml-2 md:ml-8"');
  });

  test('should insert new breakpoint prefixed class when not present', () => {
    const code = `
      export function Box() {
        return (
          <div className="bg-white ml-2">
            Box
          </div>
        );
      }
    `;

    // Edit marginLeft under 'sm' breakpoint
    const result = updateClassName(code, 4, 11, 'marginLeft', 16, 'sm');

    // sm:ml-4 should be added; ml-2 should be untouched
    expect(result).toContain('className="bg-white ml-2 sm:ml-4"');
  });

  test('should modify the inner text child of a JSX element', () => {
    const code = `
      export function Heading() {
        return (
          <h1>
            Original Title
          </h1>
        );
      }
    `;

    // Coordinates for <h1> (line 4, column 11)
    const result = updateJSXText(code, 4, 11, 'Updated Title');
    // Format is preserved (whitespace around text kept), only the text is replaced
    expect(result).toContain('Updated Title');
    expect(result).not.toContain('Original Title');
    expect(result).toContain('<h1>');
  });

  test('should support relative spacing modifications (nudge)', () => {
    const code = `
      export function Box() {
        return (
          <div className="bg-white ml-4">
            Box
          </div>
        );
      }
    `;

    // Coordinates for <div ...> (line 4, column 11), decrease margin by 4px
    const result = updateClassName(code, 4, 11, 'marginLeft', '-=4px');
    // ml-4 (16px) - 4px = 12px -> ml-3
    expect(result).toContain('className="bg-white ml-3"');
  });

  test('should verify correct content hash and succeed', () => {
    const code = `
      export function Box() {
        return (
          <div className="bg-white ml-4">
            Box
          </div>
        );
      }
    `.trim();

    // The node slice starts at `<div ...>` and ends at `</div>`
    const nodeSlice = `<div className="bg-white ml-4">\n            Box\n          </div>`;
    const hash = computeNodeHash(nodeSlice);

    const result = updateClassName(code, 3, 11, 'className', 'bg-blue', undefined, hash);
    expect(result).toContain('className="bg-blue"');
  });

  test('should throw STALE_NODE error when hash does not match', () => {
    const code = `
      export function Box() {
        return (
          <div className="bg-white ml-4">
            Box
          </div>
        );
      }
    `.trim();

    expect(() => {
      updateClassName(code, 3, 11, 'className', 'bg-blue', undefined, 'incorrecthash');
    }).toThrow('STALE_NODE: Reference is stale');
  });

  test('updates only the selected element with a shared className', () => {
    const code = `
      export function Grid() {
        return (
          <div className="grid">
            <div className="card bg-gray-800 p-6">Card 1</div>
            <div className="card bg-gray-800 p-6">Card 2</div>
            <div className="card bg-gray-800 p-6">Card 3</div>
          </div>
        );
      }
    `;

    // Target the first card (line 5, column 13)
    const result = updateClassName(code, 5, 13, 'padding', 32); // p-6 (24px) -> p-8 (32px)

    // Keep the other cards unchanged.
    const matches = result.match(/className="card bg-gray-800 p-8"/g);
    expect(matches).not.toBeNull();
    expect(matches!.length).toBe(1);
    expect(result).toContain('<div className="card bg-gray-800 p-6">Card 2</div>');
    expect(result).toContain('<div className="card bg-gray-800 p-6">Card 3</div>');
  });

  test('keeps separate definitions and same-line siblings unchanged', () => {
    const code = 'const A = () => <><button className="p-2">A</button><button className="p-2">B</button></>;\n'
      + 'const B = () => <button className="p-2">C</button>;';
    const result = updateClassName(code, 1, code.indexOf('<button') + 1, 'padding', 16);
    expect(result.replace(/\r\n/g, '\n')).toBe(code.replace('className="p-2"', 'className="p-4"'));
  });

  test('resolves Tailwind shorthand and longhand cascade collisions', () => {
    // Shorthand edits subsume longhands in the same scope.
    expect(updateClassString('px-4 py-2', 'padding', 16)).toBe('p-4');
    expect(updateClassString('pl-2 ps-4', 'paddingInline', 16)).toBe('px-4');
    expect(updateClassString('pt-2 pb-4', 'paddingBlock', 8)).toBe('py-2');
    expect(updateClassString('mx-4 ml-2 ms-1', 'margin', 16)).toBe('m-4');
    expect(updateClassString('gap-x-4 gap-y-2', 'gap', 16)).toBe('gap-4');

    // Longhand edits decompose encompassing shorthands into non-overlapping sibling utilities.
    expect(updateClassString('size-9', 'height', 40)).toBe('w-9 h-10');
    expect(updateClassString('size-9 w-12', 'height', 40)).toBe('w-12 h-10');
    expect(updateClassString('size-9 w-12', 'height', '')).toBe('w-12');
    expect(updateClassString('p-4', 'paddingTop', 8)).toBe('px-4 pb-4 pt-2');
    expect(updateClassString('p-4 py-2', 'paddingTop', 12)).toBe('px-4 pb-2 pt-3');
    expect(updateClassString('px-4', 'paddingLeft', 8)).toBe('pr-4 pl-2');
    expect(updateClassString('-m-4', 'marginTop', 8)).toBe('-mx-4 -mb-4 mt-2');
    expect(updateClassString('gap-4', 'rowGap', 8)).toBe('gap-x-4 gap-y-2');

    // Variant prefixes, !important flags, and non-matching scopes are preserved.
    expect(updateClassString('md:size-9', 'width', 40, 'md')).toBe('md:h-9 md:w-10');
    expect(updateClassString('size-9 md:size-12', 'width', 40)).toBe('h-9 md:size-12 w-10');
    expect(updateClassString('!size-9', 'height', 40)).toBe('!w-9 h-10');

    // Unsetting drops subsumed utilities or preserves untouched axes of a decomposed shorthand.
    expect(updateClassString('size-9', 'height', '')).toBe('w-9');
    expect(updateClassString('p-4 px-2', 'padding', '')).toBe('');

    // Relative nudges inherit current pixels from encompassing shorthands.
    expect(updateClassString('p-4', 'paddingTop', '+=4px')).toBe('px-4 pb-4 pt-5');
    expect(updateClassString('size-9', 'width', '+=4px')).toBe('h-9 w-10');
  });

  test('replaces and decomposes columnGap with gap-x-*', () => {
    expect(updateClassString('gap-4', 'columnGap', 16)).toBe('gap-y-4 gap-x-4');
    expect(updateClassString('gap-4', 'columnGap', 8)).toBe('gap-y-4 gap-x-2');
    expect(updateClassString('gap-y-4 gap-4', 'columnGap', 8)).toBe('gap-y-4 gap-x-2');
    expect(updateClassString('gap-x-4 gap-4', 'columnGap', 8)).toBe('gap-y-4 gap-x-2');
    expect(updateClassString('gap-x-4', 'columnGap', 8)).toBe('gap-x-2');
  });

  test('replaces and decomposes marginInline with mx-* and marginBlock with my-*', () => {
    expect(updateClassString('m-4', 'marginInline', 32)).toBe('my-4 mx-8');
    expect(updateClassString('m-4', 'marginInline', 8)).toBe('my-4 mx-2');
    expect(updateClassString('-m-4', 'marginInline', 16)).toBe('-my-4 mx-4');
    expect(updateClassString('ms-2 me-4', 'marginInline', 8)).toBe('mx-2');

    expect(updateClassString('m-4', 'marginBlock', 32)).toBe('mx-4 my-8');
    expect(updateClassString('m-4', 'marginBlock', 8)).toBe('mx-4 my-2');
    expect(updateClassString('-m-4', 'marginBlock', 16)).toBe('-mx-4 my-4');
    expect(updateClassString('mt-2 mb-4', 'marginBlock', 8)).toBe('my-2');

    // Partial-side decomposition preserves only the opposite side not explicitly set.
    expect(updateClassString('m-4 mt-2', 'marginInline', 8)).toBe('mb-4 mt-2 mx-2');
    expect(updateClassString('m-4 ml-2', 'marginBlock', 8)).toBe('mr-4 ml-2 my-2');
  });

  test('supports negative margins for marginInline and marginBlock', () => {
    expect(updateClassString('-mx-4', 'marginInline', -16)).toBe('-mx-4');
    expect(updateClassString('mx-4', 'marginInline', -16)).toBe('-mx-4');
    expect(updateClassString('-mx-4', 'marginInline', 16)).toBe('mx-4');
    expect(updateClassString('-my-2', 'marginBlock', -16)).toBe('-my-4');
    expect(updateClassString('my-2', 'marginBlock', -16)).toBe('-my-4');
    expect(updateClassString('-my-2', 'marginBlock', 8)).toBe('my-2');
  });

  test('subsumesProperty: marginInline subsumes ml-/mr-/ms-/me- and marginBlock subsumes mt-/mb-', () => {
    expect(updateClassString('ml-4', 'marginInline', 16)).toBe('mx-4');
    expect(updateClassString('mr-4', 'marginInline', 16)).toBe('mx-4');
    expect(updateClassString('ms-4', 'marginInline', 16)).toBe('mx-4');
    expect(updateClassString('me-4', 'marginInline', 16)).toBe('mx-4');
    expect(updateClassString('mt-4', 'marginBlock', 16)).toBe('my-4');
    expect(updateClassString('mb-4', 'marginBlock', 16)).toBe('my-4');
  });

  test('relative nudges with columnGap, marginInline, and marginBlock', () => {
    expect(updateClassString('gap-4', 'columnGap', '+=4px')).toBe('gap-y-4 gap-x-5');
    expect(updateClassString('m-4', 'marginInline', '+=4px')).toBe('my-4 mx-5');
    expect(updateClassString('m-4', 'marginBlock', '+=4px')).toBe('mx-4 my-5');
  });

  test('relative margin axis edits read equal side values and reject differing ones', () => {
    expect(updateClassString('ml-2 mr-2', 'marginInline', '+=4px')).toBe('mx-3');
    expect(updateClassString('mt-2 mb-2', 'marginBlock', '+=4px')).toBe('my-3');
    expect(updateClassString('mx-2', 'marginInline', '+=4px')).toBe('mx-3');
    expect(updateClassString('my-2', 'marginBlock', '+=4px')).toBe('my-3');
    expect(() => updateClassString('ml-2 mr-4', 'marginInline', '+=4px')).toThrow('UNSUPPORTED_OPERATION');
    expect(() => updateClassString('mt-2 mb-4', 'marginBlock', '+=4px')).toThrow('UNSUPPORTED_OPERATION');
    expect(() => updateClassString('ml-2 mr-4', 'marginInline', '-=4px')).toThrow('UNSUPPORTED_OPERATION');
    // Side utilities override a plain shorthand fallback; a partial override creates differing sides.
    expect(updateClassString('m-4 ml-2 mr-2', 'marginInline', '+=4px')).toBe('my-4 mx-3');
    expect(() => updateClassString('m-4 ml-2', 'marginInline', '+=4px')).toThrow('UNSUPPORTED_OPERATION');
    // `!` importance wins within each side over shadowed plain utilities.
    expect(updateClassString('!ml-0 ml-4 !mr-0 mr-4', 'marginInline', '+=4px')).toBe('mx-1');
    expect(updateClassString('!m-4 ml-2 mr-2', 'marginInline', '+=4px')).toBe('!my-4 mx-5');
    expect(() => updateClassString('!m-4 !ml-2 mr-2', 'marginInline', '+=4px')).toThrow('UNSUPPORTED_OPERATION');
    // Conflicting equal-importance utilities on a single side still refuse.
    expect(() => updateClassString('ml-2 ms-4 mr-2', 'marginInline', '+=4px')).toThrow('UNSUPPORTED_OPERATION');
    // Unresolved side utilities (such as `ml-auto`) refuse instead of assuming zero.
    expect(() => updateClassString('ml-auto mr-0', 'marginInline', '+=4px')).toThrow('UNSUPPORTED_OPERATION');
    // An important shorthand shadows conflicting plain side utilities.
    expect(updateClassString('!m-4 ml-2 ms-4 mr-2', 'marginInline', '+=4px')).toBe('!my-4 mx-5');
    // Important shorthand beats plain direct utility for non-axis properties too.
    expect(updateClassString('!gap-4 gap-x-2', 'columnGap', '+=4px')).toBe('!gap-y-4 gap-x-5');
  });

  test('decomposition refuses multi-value arbitrary shorthands without emitting invalid CSS', () => {
    expect(() => updateClassString('m-[10px_20px]', 'marginInline', 8)).toThrow('UNSUPPORTED_OPERATION');
    expect(() => updateClassString('m-[10px_20px]', 'marginBlock', 8)).toThrow('UNSUPPORTED_OPERATION');
    expect(() => updateClassString('gap-[10px_20px]', 'columnGap', 8)).toThrow('UNSUPPORTED_OPERATION');
    expect(() => updateClassString('gap-[10px_20px]', 'rowGap', 8)).toThrow('UNSUPPORTED_OPERATION');
    expect(() => updateClassString('p-[10px_20px]', 'paddingInline', 8)).toThrow('UNSUPPORTED_OPERATION');
    // Single-value arbitrary expressions with underscores inside calc() still decompose cleanly.
    expect(updateClassString('m-[calc(1rem_+_4px)]', 'marginInline', 8)).toBe('my-[calc(1rem_+_4px)] mx-2');
    // Unrelated edits on elements carrying multi-value shorthands remain unaffected.
    expect(updateClassString('m-[10px_20px] gap-2', 'columnGap', 16)).toBe('m-[10px_20px] gap-y-2 gap-x-4');
  });

  test('decomposition preserves an important sibling a plain counterpart cannot override', () => {
    expect(updateClassString('!m-4 my-2', 'marginInline', 8)).toBe('!my-4 my-2 mx-2');
    expect(updateClassString('!m-4 mx-2', 'marginBlock', 8)).toBe('!mx-4 mx-2 my-2');
    expect(updateClassString('!gap-4 gap-y-2', 'columnGap', 8)).toBe('!gap-y-4 gap-y-2 gap-x-2');
    expect(updateClassString('!gap-4 gap-x-2', 'rowGap', 8)).toBe('!gap-x-4 gap-x-2 gap-y-2');
    // Suppression stays when the counterpart does override the decomposed sibling.
    expect(updateClassString('!m-4 !my-2', 'marginInline', 8)).toBe('!my-2 mx-2');
    expect(updateClassString('m-4 my-2', 'marginInline', 8)).toBe('my-2 mx-2');
    expect(updateClassString('!gap-4 !gap-y-2', 'columnGap', 8)).toBe('!gap-y-2 gap-x-2');
    expect(updateClassString('gap-4 gap-y-2', 'columnGap', 8)).toBe('gap-y-2 gap-x-2');
  });

  test('rewrites font weights while preserving font families', () => {
    expect(updateClassString('font-sans font-mono font-display font-[family-name:Inter] font-light', 'fontWeight', 700))
      .toBe('font-sans font-mono font-display font-[family-name:Inter] font-bold');
    expect(updateClassString('font-[550] font-serif', 'fontWeight', 575)).toBe('font-serif font-[575]');
  });

  test('rewrites line height while preserving font-size slash modifiers', () => {
    expect(updateClassString('text-lg/7 leading-tight', 'lineHeight', 1.4)).toBe('text-lg/7 leading-[1.4]');
    expect(updateClassString('leading-[1.4]', 'lineHeight', '22px')).toBe('leading-[22px]');
  });

  test('rewrites negative tracking and adds px to unitless letter spacing', () => {
    expect(updateClassString('-tracking-[0.02em]', 'letterSpacing', '-0.04em')).toBe('tracking-[-0.04em]');
    expect(updateClassString('tracking-[-0.04em]', 'letterSpacing', -1)).toBe('tracking-[-1px]');
  });

  test.each([
    ['fontWeight', 'font-light', 'font-medium', 700, 'font-bold'],
    ['lineHeight', 'leading-6', 'leading-relaxed', 1.5, 'leading-[1.5]'],
    ['letterSpacing', 'tracking-tighter', 'tracking-wide', '0.02em', 'tracking-[0.02em]'],
  ])('scopes and unsets %s in Tailwind classes and JSX cn()', (property, base, previous, value, replacement) => {
    const classes = `${base} md:${previous} hover:${previous}`;
    expect(updateClassString(classes, property, value, 'md')).toBe(`${base} hover:${previous} md:${replacement}`);
    expect(updateClassString(classes, property, '', undefined, 'hover')).toBe(`${base} md:${previous}`);

    const source = `export function Card({ active }: { active: boolean }) {
  return <div className={cn('${previous}', active && 'font-mono')}>Card</div>;
}
`;
    const operation = { line: 2, column: 10, change: { type: 'class' as const, property, value } };
    expect(transformJSXBatch(source, [operation]).code).toContain(`cn('${replacement}', active && 'font-mono')`);
  });

  test('fontFamily replaces or unsets only family utilities in the edited scope', () => {
    const theme = defaultTailwindTheme();
    theme.version = 4;
    theme.fontFamilies.set('display', '"Inter", sans-serif');
    theme.projectFonts.add('display');
    const weights = 'font-thin font-extralight font-light font-normal font-medium font-semibold font-bold font-extrabold font-black font-[550] font-[-550] font-[-1e3] font-[number:600] font-[weight:var(--w)] font-(weight:--w) font-[var(--font-sans)] font-(--font-sans)';
    const existing = `${weights} font-serif font-['Geist'] font-[system-ui] md:font-mono hover:font-serif`;
    expect(updateClassString(existing, 'fontFamily', '"Inter", sans-serif', undefined, undefined, theme))
      .toBe(`${weights} md:font-mono hover:font-serif font-display`);
    expect(updateClassString(existing, 'fontFamily', '', undefined, undefined, theme))
      .toBe(`${weights} md:font-mono hover:font-serif`);
    expect(updateClassString('font-mono md:hover:font-serif md:hover:font-bold md:font-serif', 'fontFamily', 'Open Sans, sans-serif', 'md', 'hover', theme))
      .toBe('font-mono md:hover:font-bold md:font-serif md:hover:font-[family-name:Open_Sans,sans-serif]');
    expect(updateClassString('font-[family-name:var(--old)] font-(family-name:--old-2)', 'fontFamily', 'var(--local-font)', undefined, undefined, theme))
      .toBe('font-[family-name:var(--local-font)]');
  });

  test('fontFamily replaces important v4 family aliases without touching named weights', () => {
    const v4 = { ...defaultTailwindTheme(), version: 4 as const };
    const colliding = { ...v4, fontFamilies: new Map([...v4.fontFamilies, ['bold', 'Inter'], ['thin', 'Oswald']]) };
    expect(updateClassString('font-bold! font-extrabold', 'fontFamily', 'Oswald', undefined, undefined, colliding))
      .toBe('font-extrabold font-thin');
    expect(updateClassString('font-bold! font-serif', 'fontFamily', 'Oswald', undefined, undefined, v4))
      .toBe('font-bold! font-[family-name:Oswald]');
    expect(() => updateClassString('!font-bold font-serif', 'fontFamily', 'Oswald', undefined, undefined, { ...colliding, version: 3 }))
      .toThrow('UNSUPPORTED_OPERATION');
  });

  test('fontFamily replaces arbitrary family names that look like weight keywords', () => {
    for (const version of [3, 4] as const) {
      const theme = { ...defaultTailwindTheme(), version };
      const oldFamily = version === 3 ? '!font-[bold]' : 'font-[bold]!';
      expect(updateClassString(oldFamily + ' font-bold font-[550]', 'fontFamily', 'Oswald', undefined, undefined, theme))
        .toBe('font-bold font-[550] font-[family-name:Oswald]');
    }
  });

  test('fontFamily accepts variable fallbacks only after an unambiguous family', () => {
    for (const version of [3, 4] as const) {
      const theme = { ...defaultTailwindTheme(), version };
      const oldFamily = version === 3 ? '!font-[Inter,var(--fallback,serif)]' : 'font-[Inter,var(--fallback,serif)]!';
      expect(updateClassString(oldFamily + ' font-[var(--w)] font-bold', 'fontFamily', 'Oswald', undefined, undefined, theme))
        .toBe('font-[var(--w)] font-bold font-[family-name:Oswald]');
    }
    const v4 = { ...defaultTailwindTheme(), version: 4 as const };
    expect(updateClassString('font-[var(--w),Inter] font-(--w)', 'fontFamily', 'Oswald', undefined, undefined, v4))
      .toBe('font-[var(--w),Inter] font-(--w) font-[family-name:Oswald]');
    const v3 = { ...defaultTailwindTheme(), version: 3 as const };
    expect(updateClassString('!font-[var(--w),Inter] font-[var(--w)]', 'fontFamily', 'Oswald', undefined, undefined, v3))
      .toBe('font-[var(--w)] font-[family-name:Oswald]');
    expect(() => updateClassString('font-sans', 'fontFamily', '+=2', undefined, undefined, v4))
      .toThrow(/Relative fontFamily edits are not supported/);
  });

  test('fontFamily keeps literal generic spellings separate from CSS generics', () => {
    const theme = { ...defaultTailwindTheme(), version: 4 as const };
    theme.fontFamilies.set('literal', '"ui-serif", Georgia');
    theme.fontFamilies.set('display', 'Inter, sans-serif');
    expect(updateClassString('font-serif', 'fontFamily', '"ui-serif"', undefined, undefined, theme))
      .toBe('font-literal');
    expect(updateClassString('font-literal', 'fontFamily', 'ui-serif', undefined, undefined, theme))
      .toBe('font-serif');
    theme.fontFamilies.delete('literal');
    expect(updateClassString('font-serif', 'fontFamily', "'ui-serif'", undefined, undefined, theme))
      .toBe("font-[family-name:'ui-serif']");
    expect(updateClassString('font-serif', 'fontFamily', '"Inter"', undefined, undefined, theme))
      .toBe('font-display');
    expect(updateClassString('font-serif', 'fontFamily', '"O\'Neil", serif', undefined, undefined, theme))
      .toBe('font-[family-name:"O\'Neil",serif]');
  });

  test('fontFamily only writes complete variables with nonempty fallbacks', () => {
    const theme = { ...defaultTailwindTheme(), version: 4 as const };
    const edit = (value: string) => updateClassString('font-serif', 'fontFamily', value, undefined, undefined, theme);
    expect(edit('var(--primary, var(--secondary, "A  B"), serif)'))
      .toBe('font-[family-name:var(--primary,_var(--secondary,_"A__B"),_serif)]');
    for (const value of ['var(--primary, )', 'var(--primary, serif) extra', 'var(--primary, calc(1))',
      'var(--primary, var(--secondary, ))', 'var(--primary, "A B"']) {
      expect(edit(value)).toBe('font-serif');
    }
  });

  test('fontFamily keeps quoted whitespace and CSS-wide keywords literal', () => {
    const theme = { ...defaultTailwindTheme(), version: 3 as const };
    theme.fontFamilies.set('single-space', 'A B');
    theme.fontFamilies.set('double-space', '"A  B"');
    const edit = (value: string) => updateClassString('font-serif', 'fontFamily', value, undefined, undefined, theme);
    expect(edit('"A  B"')).toBe('font-double-space');
    expect(edit('"A B"')).toBe('font-single-space');
    theme.fontFamilies.delete('double-space');
    expect(edit('"A  B"')).toBe('font-[family-name:"A__B"]');
    expect(edit('" A B "')).toBe('font-[family-name:"_A_B_"]');
    for (const keyword of ['inherit', 'initial', 'unset', 'revert', 'revert-layer']) {
      theme.fontFamilies.set('keyword', keyword);
      expect(edit(keyword)).toBe('font-keyword');
      expect(edit(`"${keyword}"`)).toBe(`font-[family-name:"${keyword}"]`);
    }
  });

  test('both v3 typography edits refuse a custom dual-purpose token only in scope', () => {
    const theme = { ...defaultTailwindTheme(), version: 3 as const, fontWeightTokens: new Set(['display']) };
    theme.fontFamilies.set('display', 'Inter');
    const source = `export function Title({ wide }: { wide: boolean }) {
  return <h1 className={cn('underline', wide && 'font-display')}>Hi</h1>;
}
`;
    for (const [property, value] of [['fontFamily', 'Oswald'], ['fontWeight', 650]] as const) {
      expect(() => updateClassString('md:!font-display', property, value, 'md', undefined, theme))
        .toThrow('sets both font-family and font-weight');
      expect(updateClassString('md:!font-display', property, value, undefined, undefined, theme))
        .toContain('md:!font-display');
      expect(() => transformJSXBatch(source, [
        { line: 2, column: 10, change: { type: 'class', property, value } },
      ], { theme })).toThrow('UNSUPPORTED_OPERATION');
    }
  });

  test('fontFamily rewrites JSX class strings and refuses dynamic font templates', () => {
    const operation = { line: 2, column: 10, change: { type: 'class' as const, property: 'fontFamily', value: '"Open Sans", sans-serif' } };
    const source = 'export function Title() {\n  return <h1 className="font-serif font-bold">Hi</h1>;\n}\n';
    const updated = transformJSXBatch(source, [operation]).code;
    expect(updated).toContain('font-bold font-[family-name:');
    expect(updated).toContain('Open_Sans');
    expect(updated).not.toContain('font-serif');
    expect(transformJSXBatch(updated, [{ ...operation, change: { ...operation.change, value: '' } }]).code)
      .toContain('className={"font-bold"}');
    const dynamic = "export function Title({v}) {\n  return <h1 className={cn('font-serif', `font-${v}`)}>Hi</h1>;\n}\n";
    expect(() => transformJSXBatch(dynamic, [operation])).toThrow('built at runtime');
  });

  test('maps fontWeight keywords, matches hinted weight utilities, and rejects unsupported values', () => {
    expect(updateClassString('font-light', 'fontWeight', 'normal')).toBe('font-normal');
    expect(updateClassString('font-light', 'fontWeight', 'bold')).toBe('font-bold');
    expect(updateClassString('font-[number:var(--w)] font-[var(--font-sans)]', 'fontWeight', 600))
      .toBe('font-[var(--font-sans)] font-semibold');
    expect(updateClassString('font-[weight:var(--w)] font-(--font-sans)', 'fontWeight', ''))
      .toBe('font-(--font-sans)');
    expect(updateClassString('font-(weight:--w) font-[bold]', 'fontWeight', 500))
      .toBe('font-[bold] font-medium');

    const source = `export function Title() {\n  return <h1 className="font-normal">Hi</h1>;\n}\n`;
    for (const invalid of ['bolder', 'lighter', '0', '-100', 'constructor', '__proto__']) {
      expect(() => transformJSXBatch(source, [
        { line: 2, column: 10, change: { type: 'class', property: 'fontWeight', value: invalid } },
      ])).toThrow('UNSUPPORTED_OPERATION');
    }

    // Tailwind v4 resolves unhinted font-[var(--...)] and font-(--...) to font-weight; family-name hints stay untouched.
    const v4 = { ...defaultTailwindTheme(), version: 4 as const };
    expect(updateClassString('font-[var(--w)]! font-[family-name:var(--font-sans)]', 'fontWeight', 500, undefined, undefined, v4))
      .toBe('font-[family-name:var(--font-sans)] font-medium');
    expect(updateClassString('font-(--w) font-(family-name:--font-sans)', 'fontWeight', '', undefined, undefined, v4))
      .toBe('font-(family-name:--font-sans)');

    // A loaded font family named after a weight token is preserved in v4, refused as dual-purpose in v3, and avoided when emitting weights.
    const colliding = { ...defaultTailwindTheme(), version: 4 as const, fontFamilies: new Map([...defaultTailwindTheme().fontFamilies, ['bold', 'CustomBold']]) };
    expect(updateClassString('font-bold font-light', 'fontWeight', 500, undefined, undefined, colliding))
      .toBe('font-bold font-medium');
    expect(updateClassString('font-light', 'fontWeight', 700, undefined, undefined, colliding))
      .toBe('font-[700]');
    expect(updateClassString('font-light', 'fontWeight', 'bold', undefined, undefined, colliding))
      .toBe('font-[700]');
    const collidingV3 = { ...colliding, version: 3 as const };
    expect(() => updateClassString('!font-bold font-light', 'fontWeight', 500, undefined, undefined, collidingV3))
      .toThrow('UNSUPPORTED_OPERATION');
    expect(updateClassString('font-light', 'fontWeight', 700, undefined, undefined, collidingV3))
      .toBe('font-[700]');
  });

  test('refuses relative typography edits instead of silently dropping units', () => {
    expect(() => updateClassString('leading-[22px]', 'lineHeight', '+=2px')).toThrow('UNSUPPORTED_OPERATION');
    expect(() => updateClassString('leading-[1.4]', 'lineHeight', '+=0.2')).toThrow('UNSUPPORTED_OPERATION');
    expect(() => updateClassString('tracking-[0.02em]', 'letterSpacing', '+=1px')).toThrow('UNSUPPORTED_OPERATION');
    expect(() => updateClassString('font-light', 'fontWeight', '+=100')).toThrow('UNSUPPORTED_OPERATION');
  });

  test('refuses runtime-built typography classes inside cn() and selected cva variant options', () => {
    const cases: Array<[string, string, string | number]> = [
      ["cn('font-light', `font-${v}`)", 'fontWeight', 700],
      ["cn('font-light', `font${v}`)", 'fontWeight', 700],
      ["cn('leading-tight', `leading-${v}`)", 'lineHeight', 1.5],
      ["cn('leading-tight', `leading${v}`)", 'lineHeight', 1.5],
      ["cn('tracking-wide', `tracking-${v}`)", 'letterSpacing', '0.02em'],
      ["cn('tracking-wide', `tracking${v}`)", 'letterSpacing', '0.02em'],
      ["cn('tracking-wide', `-tracking-${v}`)", 'letterSpacing', '-0.02em'],
      ["cn('tracking-wide', `-tracking${v}`)", 'letterSpacing', '-0.02em'],
    ];
    for (const [expr, property, value] of cases) {
      const source = `export function Card({ v }: { v: string }) {\n  return <div className={${expr}}>Card</div>;\n}\n`;
      expect(() => transformJSXBatch(source, [
        { line: 2, column: 10, change: { type: 'class', property, value } },
      ])).toThrow('UNSUPPORTED_OPERATION');
    }

    const unrelated = `export function Card({ v }: { v: string }) {\n  return <div className={cn('font-light', \`btn\${v}\`)}>Card</div>;\n}\n`;
    expect(transformJSXBatch(unrelated, [
      { line: 2, column: 10, change: { type: 'class', property: 'fontWeight', value: 700 } },
    ]).code).toContain("cn('font-bold', `btn${v}`)");

    const cvaSource = `const card = cva('p-4', {
  variants: { size: { lg: \`font-light font-\${v}\` } },
});
export function Card({ v }: { v: string }) {
  return <div className={card({ size: 'lg' })}>Card</div>;
}
`;
    expect(() => transformJSXBatch(cvaSource, [
      { line: 5, column: 10, change: { type: 'class', property: 'fontWeight', value: 500, variant: { group: 'size', option: 'lg' } } },
    ])).toThrow('UNSUPPORTED_OPERATION');

    const importantBaseCva = `const card = cva('leading-[30px]!', {
  variants: { size: { lg: 'leading-[22px]' } },
});
export function Card() {
  return <div className={card({ size: 'lg' })}>Card</div>;
}
`;
    expect(() => transformJSXBatch(importantBaseCva, [
      { line: 5, column: 10, change: { type: 'class', property: 'lineHeight', value: '24px', variant: { group: 'size', option: 'lg' } } },
    ])).toThrow('UNSUPPORTED_OPERATION');
  });

  test('variant scopes and unsetting with columnGap, marginInline, and marginBlock', () => {
    expect(updateClassString('md:gap-4', 'columnGap', 16, 'md')).toBe('md:gap-y-4 md:gap-x-4');
    expect(updateClassString('md:m-4', 'marginInline', 16, 'md')).toBe('md:my-4 md:mx-4');
    expect(updateClassString('md:m-4', 'marginBlock', 16, 'md')).toBe('md:mx-4 md:my-4');
    expect(updateClassString('gap-x-4', 'columnGap', '')).toBe('');
    expect(updateClassString('mx-4', 'marginInline', '')).toBe('');
    expect(updateClassString('my-4', 'marginBlock', '')).toBe('');
  });

  test('JSX cn() overlap detection for columnGap, marginInline, and marginBlock', () => {
    const apply = (jsx: string, property: string, value: string) => {
      const source = `export function Card({ active }: { active: boolean }) {\n  return ${jsx};\n}\n`;
      return transformJSXBatch(source, [
        { line: 2, column: 10, change: { type: 'class', property, value } },
      ]).code;
    };

    // Non-Tailwind mc-* class must not falsely block marginBlock edits.
    expect(apply("<div className={cn('my-2', active && 'mc-card')}>Card</div>", 'marginBlock', '16px'))
      .toContain("cn('my-4', active && 'mc-card')");

    // True dynamic overlaps must be rejected.
    expect(() => apply("<div className={cn('my-2', active && 'mt-4')}>Card</div>", 'marginBlock', '16px'))
      .toThrow();
    expect(() => apply("<div className={cn('mx-2', active && 'ms-4')}>Card</div>", 'marginInline', '16px'))
      .toThrow();
    expect(() => apply("<div className={cn('gap-x-2', active && 'gap-4')}>Card</div>", 'columnGap', '16px'))
      .toThrow();
  });

  test('parses decorators, accessor, using, and import attributes consistently across writer, inspector, scope, and tree', () => {
    const code = [
      "import cfgA from './a.json' with { type: 'json' };",
      "import cfgB from './b.json' assert { type: 'json' };",
      'function dec(_v: any, _ctx: any) {}',
      'class Model {',
      '  @dec accessor label = cfgA.name ?? cfgB.name;',
      '}',
      'export function Panel({ className }: { className?: string }) {',
      '  using _guard = { [Symbol.dispose]() {} };',
      '  return <section className={className}><h2 className="p-2">{new Model().label}</h2></section>;',
      '}',
      '',
    ].join('\n');
    const h2Line = 9;
    const h2Col = code.split('\n')[h2Line - 1].indexOf('<h2') + 1;
    const secCol = code.split('\n')[h2Line - 1].indexOf('<section') + 1;

    expect(findJSXElementAt(code, h2Line, h2Col)).not.toBeNull();
    expect(jsxElementRange(code, h2Line, h2Col)?.name).toBe('h2');
    expect(inspectJSXProps(code, h2Line, h2Col).tag).toBe('h2');
    expect(forwardsClassName(code, h2Line, secCol)).toBe(true);
    expect(buildComponentTree(code, 'Panel.tsx')).toHaveLength(1);

    const edited = transformJSXBatch(code, [
      { line: h2Line, column: h2Col, change: { type: 'class', property: 'padding', value: '16px' } } as any,
    ]);
    expect(edited.code).toContain('<h2 className="p-4">');
    expect(edited.code).toContain('@dec accessor label');
    expect(edited.code).toContain('using _guard');
  });

  test('updateJSXStyleProp handles boolean attributes and removes empty final style props', () => {
    const withBool = '<button disabled style={{ color: "blue" }}>Go</button>';
    expect(updateJSXStyleProp(withBool, 1, 1, { color: 'red' })).toBe('<button disabled style={{ color: "red" }}>Go</button>');

    const clearStyle = '<button style={{ color: "blue" }}>Go</button>';
    expect(updateJSXStyleProp(clearStyle, 1, 1, { color: '' })).toBe('<button>Go</button>');
  });

  test('updateClassName and transformJSXBatch preserve HTML character entities via JSX expression containers', () => {
    for (const token of ["content-['&amp;']", "content-['&copy;']", "content-['&#169;']"]) {
      const viaLegacy = updateClassName('<div className="a" />', 1, 1, 'className', token);
      expect(viaLegacy).toContain('className={');
      expect(viaLegacy).toContain(token);
      expect(findJSXElementAt(viaLegacy, 1, 1)).not.toBeNull();

      const batch = transformJSXBatch('const C = () => (<div className="a" />);', [
        { line: 1, column: 18, change: { type: 'class', property: 'className', value: token } },
      ]);
      expect(batch.code).toContain(token);
    }

    expect(updateClassName('<div className="a" />', 1, 1, 'className', "content-['hello']")).toBe('<div className="content-[\'hello\']" />');
    expect(updateClassName('<div className="a" />', 1, 1, 'padding', '16px')).toBe('<div className="a p-4" />');
  });

  test('transformJSXBatch validates className against final mutated AST after inline viewTransitionName cleanup', () => {
    const code = 'export const Hero = () => <div className="[view-transition-name:hero] p-2" />;';
    const col = code.indexOf('<div') + 1;

    for (const clearOp of [
      { type: 'style' as const, value: { viewTransitionName: '' } },
      { type: 'class' as const, authoringRepresentation: 'inline' as const, property: 'viewTransitionName', value: '' },
      { type: 'multi-class' as const, authoringRepresentation: 'inline' as const, value: { viewTransitionName: '' } },
    ]) {
      const result = transformJSXBatch(code, [
        { line: 1, column: col, change: { type: 'class', property: 'padding', value: '16px' } },
        { line: 1, column: col, change: clearOp },
      ]);
      expect(result.code).toBe('export const Hero = () => <div className="p-4" />;');
    }

    const withEntity = 'export const Icon = () => <div className={"[view-transition-name:hero] content-[\'&copy;\']"} />;';
    const entityCol = withEntity.indexOf('<div') + 1;
    const entityCleared = transformJSXBatch(withEntity, [
      { line: 1, column: entityCol, change: { type: 'style', value: { viewTransitionName: '' } } },
    ]);
    expect(entityCleared.code).toContain("className={\"content-['&copy;']\"}");
  });

  test('traverseFast and lazy scope paths edit 2,000-line static JSX and still resolve cn()/spread bindings', async () => {
    const { findJSXElementAt, jsxElementRange } = await import('../../packages/ast-writer/src/writer.js');
    const big = [
      'export function BigPage() {',
      '  return (',
      '    <main>',
      ...Array.from({ length: 1994 }, (_, i) => `      <p className="row-${i}">Row ${i}</p>`),
      '    </main>',
      '  );',
      '}',
      '',
    ].join('\n');

    expect(findJSXElementAt(big, 1997, 7)?.name).toMatchObject({ name: 'p' });
    expect(jsxElementRange(big, 1997, 7)).toMatchObject({ name: 'p', startLine: 1997, startColumn: 7 });

    const edited = transformJSXBatch(big, [
      { line: 1997, column: 7, change: { type: 'class', property: 'padding', value: '16px' } },
    ]);
    expect(edited.code.split('\n')[1996]).toBe('      <p className="row-1993 p-4">Row 1993</p>');
    expect(edited.remaps).toHaveLength(1995);

    // Static className + spread still resolves Babel scope so omitted props pass spreadOmitsProp
    const withSpread = [
      'export function SpreadBtn({ className, ...rest }: any) {',
      '  return <button className="p-2" {...rest}>Save</button>;',
      '}',
    ].join('\n');
    const spreadCol = withSpread.split('\n')[1].indexOf('<button') + 1;
    expect(transformJSXBatch(withSpread, [
      { line: 2, column: spreadCol, change: { type: 'class', property: 'padding', value: '16px' } },
    ]).code).toContain('<button className="p-4" {...rest}>Save</button>');

    // Dynamic cva() className resolves Babel scope lazily and edits the cva base string
    const withCva = [
      'const btn = cva("p-2");',
      'export function CvaBtn({ className }: any) {',
      '  return <button className={cn(btn(), className)}>Save</button>;',
      '}',
    ].join('\n');
    const cvaCol = withCva.split('\n')[2].indexOf('<button') + 1;
    expect(transformJSXBatch(withCva, [
      { line: 3, column: cvaCol, change: { type: 'class', property: 'padding', value: '16px' } },
    ]).code).toContain('const btn = cva("p-4");');
  });
});
import { computeNodeHash } from '../../packages/ast-writer/src/writer.js';

