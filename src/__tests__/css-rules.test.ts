import { describe, expect, test } from 'vitest';
import { writeClassRule } from '../../packages/core/src/css-rules.js';

const HOVER = { pseudoState: 'hover' }, WIDE = { minWidth: '768px' };
/** Hover, on an element that always has these attributes. */
const HAS = { ...HOVER, attributes: { 'aria-current': 'page', type: 'checkbox', 'data-size': 'sm md-1', 'data-label': 'a (b)::c', 'data-quote': 'a "]b', 'data-space': 'a\u00a0b c', 'data-path': 'a\\61 x41', 'data-and': 'a & b' } };

const CARD = `/* Cards */
.card {
  color: red; /* brand */
  padding: 8px 12px;
}

.card:hover { color: blue }

@media (min-width: 768px) {
  .card { padding: 24px; }
}

.card .title { color: green; }
`;
const write = (css: string, styles: Record<string, string>, scope?: Parameters<typeof writeClassRule>[3]) => writeClassRule(css, 'card', styles, scope);

describe('writing into the rule of a class', () => {
  test('changes only the value', () => {
    expect(write(CARD, { color: '#2563eb' })).toBe(CARD.replace('color: red;', 'color: #2563eb;'));
  });

  test('adds a property after the last one, written like it', () => {
    expect(write(CARD, { borderRadius: '8px' })).toBe(CARD.replace('8px 12px;\n', '8px 12px;\n  border-radius: 8px;\n'));
    expect(write('.card{color:red}', { padding: '4px' })).toBe('.card{color:red;padding:4px}');
    expect(write('.card { color: red; }', { padding: '4px' })).toBe('.card { color: red; padding: 4px; }');
    expect(write('.card {\n\tcolor: red;\n\n\t&:hover { color: blue; }\n}\n', { padding: '4px' })).toBe('.card {\n\tcolor: red;\n\tpadding: 4px;\n\n\t&:hover { color: blue; }\n}\n');
  });

  test('fills an empty rule', () => {
    expect(write('.a {\n  color: red;\n}\n.card {}\n', { padding: '4px' })).toBe('.a {\n  color: red;\n}\n.card {\n  padding: 4px;\n}\n');
  });

  test('an empty value removes the property, and one that is not there is left alone', () => {
    expect(write(CARD, { padding: '', margin: '' })).toBe(CARD.replace('  padding: 8px 12px;\n', ''));
  });

  test('keeps CRLF and comments', () => {
    const crlf = CARD.replace(/\n/g, '\r\n');
    expect(write(crlf, { color: 'navy', margin: '0' })).toBe(crlf.replace('color: red;', 'color: navy;').replace('8px 12px;\r\n', '8px 12px;\r\n  margin: 0;\r\n'));
  });

  test('of two rules for the class, the one that sets the property is changed', () => {
    expect(write('.card { color: red; } .card { margin: 0; }', { color: 'navy', margin: '1px' })).toBe('.card { color: navy; } .card { margin: 1px; }');
  });

  test('a new property stays on one line after a value that starts on the next line', () => {
    const css = '.card {\n  box-shadow:\n    0 0 1px red,\n    0 0 2px blue;\n}\n';
    expect(writeClassRule(css, 'card', { width: '4px' })).toBe(css.replace('blue;', 'blue;\n  width: 4px;'));
  });

  test('a comment before a value stays, and a new property gets neither it nor an old browser hack', () => {
    expect(write('.card { color: /* brand */ red; }', { color: 'navy', margin: '0' })).toBe('.card { color: /* brand */ navy; margin: 0; }');
    expect(write('.card { *zoom: 1; }', { margin: '0' })).toBe('.card { *zoom: 1; margin: 0; }');
  });

  test('a rule in a layer, a :local() rule and a custom property work too', () => {
    expect(write('@layer components { .card { color: red; } }', { color: 'navy' })).toBe('@layer components { .card { color: navy; } }');
    expect(write(':local(.card) { --Pad: 1px; }', { '--Pad': '2px' })).toBe(':local(.card) { --Pad: 2px; }');
  });
});

describe('hover and breakpoints', () => {
  test('change the rule that is there for them', () => {
    expect(write(CARD, { color: 'navy' }, { pseudoState: 'hover' })).toBe(CARD.replace('color: blue', 'color: navy'));
    expect(write(CARD, { padding: '32px' }, { minWidth: '48rem' })).toBe(CARD.replace('padding: 24px', 'padding: 32px'));
    expect(write('@media (width >= 48rem) { .card { color: red } }', { color: 'navy' }, { minWidth: '768px' })).toContain('color: navy');
  });

  test('find nested rules', () => {
    const nested = '.card { color: red; &:hover { color: blue; } @media (min-width: 768px) { color: green; } }';
    expect(write(nested, { color: 'navy' }, { pseudoState: 'hover' })).toBe(nested.replace('blue', 'navy'));
    expect(write(nested, { color: 'navy' }, { minWidth: '768px' })).toBe(nested.replace('green', 'navy'));
    expect(write(nested, { color: 'navy' })).toBe(nested.replace('red', 'navy'));
  });

  test('are refused without one', () => {
    expect(() => write(CARD, { color: 'navy' }, { pseudoState: 'focus' })).toThrow(/^UNSUPPORTED_OPERATION: .*\.card:focus/);
    expect(() => write(CARD, { color: 'navy' }, { minWidth: '1024px' })).toThrow(/^UNSUPPORTED_OPERATION: .*1024px/);
  });
});

describe('what is not clear is refused', () => {
  test.each([
    ['no rule', '.box { color: red; }'],
    ['only a part of other selectors', '.wrap .card { color: red; } .card.on { color: red; } .cards { color: red; } .card-x { color: red; }'],
    ['only a global class of that name', ':global(.card) { color: red; } :global .card { color: red; }'],
    ['only under a condition', '@supports (display: grid) { .card { color: red; } }'],
    ['two rules that set the property', '.card { color: red; } .card { color: blue; }'],
    ['two rules that do not', '.card { padding: 0; } .card { margin: 0; }'],
    ['a rule shared with another class', '.card { margin: 0; } .card, .box { color: red; }'],
    ['only a shared rule, without the property', '.card, .box { margin: 0; }'],
    ['!important', '.card { color: red !important; }'],
    ['the property twice', '.card { color: red; color: oklch(0.6 0.2 20); }'],
    ['a comment in the value', '.card { color: red /* brand */; }'],
    ['a value for old browsers only', '.card { *color: red; }'], ['a value for old browsers only, with a _', '.card { _color: red }'],
    ['a file that does not parse', '.card { color: red;'],
  ])('%s', (_name, css) => {
    expect(() => write(css, { color: 'navy' })).toThrow(/^UNSUPPORTED_OPERATION: /);
  });

  test('with the reason', () => {
    expect(() => write('.card { color: red; color: oklch(0.6 0.2 20); }', { color: 'navy' })).toThrow(/more than once/);
    for (const name of ['card:hover', 'wrap .card', '2xl']) expect(() => writeClassRule('.card:hover { color: red } .wrap .card { color: red }', name, { color: 'navy' })).toThrow(/has to escape/);
  });

  test.each([
    ['padding: 8px', 'paddingTop'], ['padding-top: 8px', 'padding'], ['padding: 8px; padding-top: 4px', 'padding'], ['padding-inline: 8px', 'paddingLeft'],
    ['border: 1px solid red', 'borderColor'], ['border-top: 1px solid red', 'borderColor'], ['border-color: red', 'borderTopColor'], ['inset: 0', 'top'],
    ['border-radius: 4px', 'borderTopLeftRadius'], ['background: red', 'backgroundColor'], ['font: 12px/1 Inter', 'lineHeight'], ['flex: 1', 'flexGrow'],
    ['gap: 4px', 'rowGap'], ['overflow: auto', 'overflowX'], ['place-items: center', 'alignItems'], ['all: unset', 'color'],
    ['COLOR: red !important', 'color'], ['Padding: 8px', 'paddingTop'], ['grid: auto / 2fr', 'gridTemplateColumns'], ['grid-row-gap: 4px', 'rowGap'], ['grid-column-gap: 4px', 'columnGap'],
    ['inline-size: 4px', 'width'], ['max-block-size: 4px', 'maxHeight'], ['scroll-margin: 4px', 'scrollMarginTop'], ['background-position-x: 4px', 'background'],
    ['white-space: pre', 'textWrapMode'], ['column-rule: 1px solid', 'columnRuleWidth'], ['word-wrap: normal', 'overflowWrap'],
    // In a right-to-left page the inline start is on the right.
    ['margin-right: 4px; margin-inline-start: 8px', 'marginRight'], ['border-start-start-radius: 4px', 'borderTopRightRadius'],
  ])('"%s" when %s changes', (authored, property) => {
    expect(() => write(`.card { ${authored}; }`, { [property]: 'inherit' })).toThrow(/^UNSUPPORTED_OPERATION: /);
  });

  test.each([
    ['margin-top: 4px; margin-inline-start: 8px', 'marginTop'], ['margin-inline: 4px', 'marginBottom'], ['padding-block-start: 4px', 'paddingLeft'], ['inline-size: 4px', 'height'],
    ['max-block-size: 4px', 'maxWidth'], ['overflow-inline: auto', 'overflowY'], ['border-start-start-radius: 4px', 'borderBottomRightRadius'], ['border-inline: 1px solid', 'borderTopColor'],
  ])('"%s" when %s changes in a stylesheet with vertical text', (authored, property) => {
    const css = `.card { ${authored}; }`;
    for (const mode of ['vertical-rl', 'var(--mode)']) expect(() => write(`.page { writing-mode: ${mode}; } ${css}`, { [property]: 'inherit' })).toThrow(/^UNSUPPORTED_OPERATION: /);
    for (const text of [css, `.page { writing-mode: horizontal-tb; } ${css}`]) expect(write(text, { [property]: 'inherit' })).toContain(': inherit');
  });

  // The editor checks the normal look after a save, and no other.
  test.each([
    ['later under a condition', HOVER, '.card:hover { color: red; } @supports (display: grid) { .card:hover { color: green; } }'],
    ['before it with !important', HOVER, '@supports (display: grid) { .card:hover { color: green !important; } } .card:hover { color: red; }'],
    ['later in a nested condition', HOVER, '.card { &:hover { color: red; @container (width > 20rem) { color: green; } } }'],
    ['for every state with !important', HOVER, '.card { color: green !important; } .card:hover { color: red; }'],
    ['outside of its layer', HOVER, '.card { color: green; } @layer ui { .card:hover { color: red; } }'],
    ['later for every width', WIDE, '@media (min-width: 48rem) { .card { color: red; } } .card { color: green; }'],
    ['later after nested CSS', WIDE, '.card { @media (min-width: 48rem) { color: red; } color: green; }'],
    ['later from a smaller width', WIDE, '@media (min-width: 48rem) { .card { color: red; } } @media (min-width: 640px) { .card, .other { color: green; } }'],
    ['with a longer selector', HOVER, '.wrap .card:hover { color: green; } .card:hover { color: red; }'],
    ['later with a longer selector for every state', HOVER, '.card:hover { color: red; } .wrap .card { color: green; }'],
    ['with an attribute that the element always has', HAS, '.card[aria-current]:hover { color: green; } .card:hover { color: red; }'],
    ['with the value that an attribute always has', HAS, `.card[ type = 'CheckBox' ]:hover { color: green; } .card:hover { color: red; }`],
    ['with two attributes, one in capitals', HAS, '.card[aria-current][TYPE]:hover { color: green; } .card:hover { color: red; }'],
    ['with text in quotes that looks like a selector', HAS, '.card[data-label="a (b)::c"]:hover { color: green; } .card:hover { color: red; }'],
    ['with escapes and a bracket in quotes', HAS, '.card[data-quote="\\61  \\"]b"]:hover { color: green; } .card:hover { color: red; }'],
    ['with a no-break space in quotes', HAS, '.card[data-space~="a\u00a0b"]:hover { color: green; } .card:hover { color: red; }'],
    ['in a page with a global class and a type', HOVER, ':global(html.dark) .card { color: green; } .card:hover { color: red; }'],
    ['in a page with a global id', HOVER, ':global(#app) .card { color: green; } .card:hover { color: red; }'],
    ['with an escaped backslash before a number', HAS, '.card[data-path="a\\\\61 \\x41"]:hover { color: green; } .card:hover { color: red; }'],
    ['with an attribute that is not read', HAS, '.card[*|type="checkbox"]:hover { color: green; } .card:hover { color: red; }'],
    ['with the class in a list with capitals', HOVER, '.wrap :IS(.x, .card):hover { color: green; } .card:hover { color: red; }'],
    ['with the class in a local list', HOVER, ':local(.card:not(.x)):hover { color: green; } .card:hover { color: red; }'],
    ['with the class among the children', HOVER, ':nth-child(1 of .card):hover { color: green; } .card:hover { color: red; }'],
    ['with the class in :not() twice', HOVER, ':not(:not(.card)):hover { color: green; } .card:hover { color: red; }'],
    ['with :not() in capitals', HOVER, '.card:NOT(:focus) { color: green; } .card:hover { color: red; }'],
    ['in a nested rule with & in quotes', HAS, '.card { &[data-and="a & b"]:hover { color: green; } } .card:hover { color: red; }'],
    ['in a nested rule with & only in quotes', HAS, '.wrap { .card[data-and="a & b"]:hover { color: green; } } .card:hover { color: red; }'],
    ['in a nested rule below an id, with an escaped &', HOVER, '#app { .x\\&y .card { color: green; } } .card:hover { color: red; }'],
    ['with the class written with an escape', HOVER, '.card-box .\\63 ard:hover { color: green; } .card:hover { color: red; }'],
    ['in a nested rule below a list with a stronger selector', HOVER, '#app:focus, .wrap { .card { color: green; } } .card:hover { color: red; }'],
    ['in a condition below such a list', HOVER, '#app:focus, .wrap { .card { @supports (display: grid) { color: green; } } } .card:hover { color: red; }'],
    ['only without an id', HOVER, '.card:not(#x) { color: green; } .card:hover { color: red; }'],
    ['with a list in a list', HOVER, '.card:hover { color: red; } .card:is(:not(:focus, :active):hover, :focus) { color: green; }'],
    ['with a list in a list in a list', HOVER, '.card:hover { color: red; } .card:is(:focus, :not(:has(:focus, .x)):hover) { color: green; }'],
    ['with the class in a list', HOVER, '.wrap :is(.x, .card):hover { color: green; } .card:hover { color: red; }'],
    ['for this state or another one', HOVER, '.card:hover { color: red; } .card:is(:focus, :hover) { color: green; }'],
    ['in a list', HOVER, '.other, .wrap .card:hover { color: green; } .card:hover { color: red; }'],
    ['with an id', HOVER, '#app .card { color: green; } .card:hover { color: red; }'],
    ['for an element type too', WIDE, 'div.card { color: green; } @media (min-width: 48rem) { .card { color: red; } }'],
    ['with :not()', HOVER, '.card:not(:disabled):hover { color: green; } .card:hover { color: red; }'],
    ['with the class twice', HOVER, '.card.card:hover { color: green; } .card:hover { color: red; }'],
    ['only without another class', HOVER, '.card:not(.big):hover { color: green; } .card:hover { color: red; }'],
    ['up to a larger width', WIDE, '@media (min-width: 48rem) { .card { color: red; } } @media (max-width: 1200px) { .card { color: green; } }'],
    ['up to a smaller width or in print', WIDE, '@media (min-width: 48rem) { .card { color: red; } } @media (max-width: 600px), print { .card { color: green; } }'],
    ['in a page with an attribute', WIDE, '[data-theme=dark] .card { color: green; } @media (min-width: 48rem) { .card { color: red; } }'],
    ['only without an attribute', HOVER, '.card:not([open]):hover { color: green; } .card:hover { color: red; }'],
    ['under a global class', HOVER, ':global(.dark) .card:hover { color: green; } .card:hover { color: red; }'],
    ['when the parent has the state', HOVER, '.wrap:hover .card { color: green; } .card { padding: 0; } .card:hover { color: red; }'],
    ['later for a state that comes with it', { pseudoState: 'active' }, '.card:active { color: red; } .card:hover { color: green; }'],
    ['before it in a scope', HOVER, '@scope (.wrap) { @supports (display: grid) { .card:hover { color: green; } } } .card:hover { color: red; }'],
    ['before it in a scope without a root', HOVER, '@scope { .card:hover { color: green; } } .card:hover { color: red; }'],
    ['before it as the root of a scope with an end', HOVER, '@scope (.card) to (.title) { :scope:hover { color: green; } } .card:hover { color: red; }'],
    ['before it as the root of a scope', HOVER, '@scope (.card) { :scope:hover { color: green; } } .card:hover { color: red; }'],
  ])('a rule that wins where the editor does not look, %s', (_name, scope, css) => {
    expect(() => write(css, { color: 'navy' }, scope)).toThrow(/^UNSUPPORTED_OPERATION: Another rule for .*\.card.* sets color and can win/);
    expect(write(css, { padding: '2px' }, scope)).toBe(css.replace('color: red;', 'color: red; padding: 2px;'));
  });

  test.each([
    ['before it under a condition', HOVER, '@supports (display: grid) { .card:hover { color: green; } } .card:hover { color: red; }'],
    ['later for every state', HOVER, '.card:hover { color: red; } .card { color: green; }'],
    ['later for another state', HOVER, '.card:hover { color: red; } .card:focus { color: green; }'],
    ['from another width up', HOVER, '.card:hover { color: red; } @media (min-width: 48rem) { .card:hover { color: green; } }'],
    ['up to another width', HOVER, '.card:hover { color: red; } @media (max-width: 48rem) { .card:hover { color: green; } }'],
    ['from a larger width up', WIDE, '.card { color: green; } @media (min-width: 48rem) { .card { color: red; } } @media (min-width: 64rem) { .card { color: green; } }'],
    ['before it in the same layer', WIDE, '@layer ui { .card { color: green; } @media (min-width: 48rem) { .card { color: red; } } }'],
    ['later in a layer', WIDE, '@media (min-width: 48rem) { .card { color: red; } } @layer ui { .card { color: green; } }'],
    ['before it with a selector that counts as much', HOVER, '.wrap .card { color: green; } .card:hover { color: red; }'],
    ['later with a longer selector that counts less', HOVER, '.card:hover { color: red; } div > .card { color: green; }'],
    ['with a longer selector for another state', HOVER, '.card:hover { color: red; } .wrap .card:focus { color: green !important; }'],
    ['for a state that it does not come with', { pseudoState: 'focus' }, '.card:focus { color: red; } .card:hover { color: green !important; }'],
    ['for the class together with another', HOVER, '.card:hover { color: red; } .card.active, .wrap .card.active:hover, .card:global(.active):hover { color: green !important; }'],
    ['with an attribute', HOVER, '.card:hover { color: red; } .card[aria-label="a .card"], .card[aria-pressed=true]:hover { color: green !important; }'],
    ['up to a smaller width', WIDE, '@media (min-width: 48rem) { .card { color: red; } } @media (max-width: 600px) { .card { color: green !important; } } @media screen and (width <= 40rem) { .card { color: green !important; } }'],
    ['for what is inside', HOVER, '.card:hover { color: red; } .card:hover > .title { color: green !important; }'],
    ['for its ::before', HOVER, '.card:hover { color: red; } .card:hover::before, .card:hover:after { color: green !important; }'],
    ['for a longer name', HOVER, '.card:hover { color: red; } .card-big:hover, .card\u00a0:hover, .card\\:x:hover { color: green !important; }'],
    ['for a global class with this name', HOVER, '.card:hover { color: red; } :global(.card):hover, :global .card:hover { color: green !important; }'],
    ['later in a scope, for every state', HOVER, '.card:hover { color: red; } @scope (.wrap) { .card { color: green; } }'],
    ['later under a condition, and the editor looks there', {}, '.card { color: red; } @supports (display: grid) { .card { color: green; } }'],
    ['with another value of an attribute that the element always has', HAS, '.card:hover { color: red; } .card[type=radio]:hover, .card[data-size="lg"]:hover, .card[data-quote="]b"]:hover { color: green; }'],
    ['with the flag that makes capitals count', HAS, '.card:hover { color: red; } .card[type="CHECKBOX" s]:hover { color: green; }'],
    ['with other capitals in a value', HAS, '.card:hover { color: red; } .card[data-size="SM md-1"]:hover { color: green; }'],
    ['for elements without the class', HOVER, '.card:hover { color: red; } :not(.card):hover, :is(.x, .card-big):hover, :has(.card):hover, :is(:not(.card)):hover { color: green !important; }'],
    ['in a nested rule before it', HOVER, '.wrap { .card { color: green; } } .card:hover { color: red; }'],
    ['in a nested rule below a list for other looks', HOVER, '.card:hover { color: red; } .card.active, .card.open { &:hover { color: green; } }'],
    ['for two other states', HOVER, '.card:hover { color: red; } .card:is(:focus:not(.x, .y), :active) { color: green; }'],
    ['in a page with a global class', HOVER, ':global(.dark) .card { color: green; } .card:hover { color: red; }'],
    ['with an attribute besides the ones that it always has', HAS, '.card:hover { color: red; } .card[type=checkbox][aria-checked="true"]:hover { color: green; }'],
  ])('but not one that cannot win, %s', (_name, scope, css) => {
    expect(write(css, { color: 'navy' }, scope)).toBe(css.replace('red', 'navy'));
  });

  test.each([['^="sm"', '^="md"'], ['$="-1"', '$="sm"'], ['*="m m"', '*="x"'], ['~="sm"', '~="s"'], ['|="sm md"', '|="sm"'], ['="SM MD-1" i', '="SM MD-1" s'], ['="SM MD-1" I', '="SM MD-1" S']])('compares an attribute with [data-size%s], and not with [data-size%s]', (match, other) => {
    const css = (test: string) => `.card:hover { color: red; } .card[data-size${test}]:hover { color: green; }`;
    expect(() => write(css(match), { color: 'navy' }, HAS)).toThrow('can win over');
    expect(write(css(other), { color: 'navy' }, HAS)).toBe(css(other).replace('red', 'navy'));
  });

  test('the reason names the condition', () => {
    expect(() => write('.card:hover { color: red; } @supports (display: grid) { .card:hover { color: green; } }', { color: 'navy' }, HOVER)).toThrow('Another rule for .card:hover in @supports (display: grid) sets color and can win over the one for .card:hover.');
  });

  test('a class whose name ends with a no-break space', () => {
    expect(write('.card { padding: 0; } .card\u00a0 { color: red; }', { color: 'navy' })).toBe('.card { padding: 0; color: navy; } .card\u00a0 { color: red; }');
  });

  test.each([['a state', { pseudoState: 'hover' }, '.card:hover { margin-top: 4px; margin-inline-start: 8px; }'], ['a breakpoint', { minWidth: '48rem' }, '@media (min-width: 48rem) { .card { margin-top: 4px; margin-inline-start: 8px; } }']])('sides that can be the same one in vertical text when %s changes', (_name, scope, css) => {
    expect(() => write(css, { marginTop: '2px' }, scope)).toThrow(/^UNSUPPORTED_OPERATION: .*can decide/);
    expect(write(css, { marginInlineStart: '2px' }, scope)).toBe(css.replace('8px', '2px'));
    expect(write('.card { margin-top: 4px; margin-inline-start: 8px; }', { marginTop: '2px' })).toBe('.card { margin-top: 2px; margin-inline-start: 8px; }');
  });

  test.each([
    ['padding: 8px; padding-top: 4px', 'paddingTop', 'padding: 8px; padding-top: 1px'], ['border: 0', 'borderRadius', 'border: 0; border-radius: 1px'],
    ['flex: 1', 'flexDirection', 'flex: 1; flex-direction: 1px'], ['padding-left: 2px', 'paddingRight', 'padding-left: 2px; padding-right: 1px'],
    ['border-width: 2px', 'borderColor', 'border-width: 2px; border-color: 1px'], ['margin-inline: auto', 'marginTop', 'margin-inline: auto; margin-top: 1px'],
    ['--Color: red', 'color', '--Color: red; color: 1px'], ['COLOR: red', 'color', 'COLOR: 1px'],
  ])('but "%s" and %s do not get in each other\'s way', (authored, property, result) => {
    expect(write(`.card { ${authored}; }`, { [property]: '1px' })).toBe(`.card { ${result}; }`);
  });

  test.each([
    ['border: 1px solid red; border-width: 2px', 'borderWidth'], ['padding: 8px; padding-top: 4px', 'paddingTop'], ['padding-top: 4px; padding: 8px', 'padding'],
  ])('"%s" when %s is removed, because the other one decides it then', (authored, property) => {
    expect(() => write(`.card { ${authored}; }`, { [property]: '' })).toThrow(/^UNSUPPORTED_OPERATION: .*also sets/);
  });

  test.each(['red; margin: 0', 'red } .x { color: blue', 'red {', 'red /* x', 'x */ red', 'red\nblue', 'url(https://x.test/a.png)', 'URL (a)', 'image-set("https://x.test/a.png" 1x)', '-webkit-image-set("a.png" 1x)', 'src("a.png")', 'calc(1px', '1px)', 'expression(alert(1))', '@import "a"',
    'red !important', 'calc(1px', '"open', 'red\\', '</style>', ' ', '+=1px'])('the value %j', value => {
    expect(() => write(CARD, { color: value })).toThrow(/^INVALID_PROP: /);
  });

  test.each(['color: red; margin', 'co lor', '', 'constructor()', '--a b'])('the property %j', property => {
    expect(() => write(CARD, { [property]: 'red' })).toThrow(/^INVALID_PROP: /);
  });

  test('a class name that CSS would have to escape', () => {
    expect(() => writeClassRule('.a\\:b { color: red; }', 'a:b', { color: 'navy' })).toThrow(/^UNSUPPORTED_OPERATION: /);
  });
});
