import { afterEach, expect, test, vi } from 'vitest';
import { DEFAULT_CONFIG } from '../../packages/core/src/index.js';
import { createProperties, RETAG_TAGS } from '../../packages/overlay/src/editor/properties.js';
import { getEditorBodyMarkup } from '../../packages/overlay/src/editor-markup.js';
import { createSourceMapping } from '../../packages/overlay/src/source-mapping.js';
import { constant, declarations, run } from './editor-script.js';
import { FakeElement, fakeDocument } from './fake-dom.js';

afterEach(() => { vi.unstubAllGlobals(); });

const SOURCE = 'src/App.tsx:4:7';
const DRAWN = { source: 'src/App.tsx:90:3', workspaceId: 'w1' };
const BOX = { x: 10, y: 20, width: 200, height: 100 };

/** What a browser paints for a color. One it cannot parse leaves the color before it. */
const PAINTED: Record<string, number[]> = { '#000000': [0, 0, 0], 'rgb(1, 2, 3)': [1, 2, 3], 'oklch(0.7 0.1 200)': [18, 52, 86], 'rgba(9, 9, 9, 0.5)': [9, 9, 9] };
function fakeCanvasElement() {
  const canvas = new FakeElement('canvas');
  let pixel = PAINTED['#000000'];
  Object.assign(canvas, { getContext: () => ({ clearRect() {}, fillRect() {}, getImageData: () => ({ data: [...pixel, 255] }), set fillStyle(color: string) { pixel = PAINTED[color] ?? pixel; } }) });
  return canvas;
}

/** The Design tab on the editor's own markup, with an element selected. `written()` is what it wrote since the last call. */
function setup() {
  const body = new FakeElement('div');
  body.innerHTML = getEditorBodyMarkup(DEFAULT_CONFIG);
  const fake = fakeDocument(body);
  const page = { ...fake, activeElement: null as FakeElement | null, addEventListener() {},
    createElement: (tag: string) => (tag === 'canvas' ? fakeCanvasElement() : fake.createElement(tag)) };
  vi.stubGlobal('document', page);
  vi.stubGlobal('window', { innerWidth: 1200, innerHeight: 800 });
  const editor = {
    selected: { source: SOURCE } as { source: string; workspaceId?: string } | null,
    rect: { ...BOX } as Record<string, number> | null,
    styles: { left: '5px', top: 'auto', display: 'flex' } as Record<string, string> | null,
  };
  let calls: unknown[][] = [];
  const record = (name: string) => (...args: unknown[]) => { calls.push([name, ...args]); };
  const icons = new Map<string, string>();
  const properties = createProperties({
    selected: () => editor.selected,
    select: element => { editor.selected = element; },
    rect: () => editor.rect,
    styles: () => editor.styles,
    parse: source => createSourceMapping().parse(source, null),
    home: () => page.getElementById('app-iframe') as any, // `any`: a fake element has only the parts this module uses
    icons: { setIcon: (element, name) => { icons.set(element.id, name); }, hydrate: () => {} },
    toast: record('toast'), edit: record('edit'), editStyles: record('styles'), editClasses: record('classes'), move: record('move'),
    editDrawn: record('drawn'), resizeDrawn: record('resize'), openComponent: record('component'),
    retag: record('retag'),
  });
  const el = (id: string) => page.getElementById(id) ?? expect.fail(`no #${id} in the editor markup`);
  return {
    editor, properties, page, el, icons,
    written() { const all = calls; calls = []; return all; },
    click: (id: string, event?: object) => el(id).fire('click', event),
    /** Types a value and leaves the field. */
    type(id: string, value: string) { const field = el(id); field.value = value; field.fire('input'); field.fire('change'); },
    key(id: string, key: string, more: object = {}) {
      let prevented = false;
      el(id).fire('keydown', { key, shiftKey: false, preventDefault() { prevented = true; }, ...more });
      return prevented;
    },
    values: (...ids: string[]) => ids.map(id => el(id).value),
    shown: (id: string) => el(id).style.display !== 'none',
    /** Which of the buttons is on. */
    active: (...ids: string[]) => ids.filter(id => el(id).classList.contains('active')),
  };
}
const edit = (property: string, value: string) => ['edit', { type: 'class', property, value }];

test('the panel shows the page without a selection, and opens on an element with its tag and the tags it can turn into', () => {
  const panel = setup();
  panel.properties.clear();
  expect([panel.shown('no-selection-msg'), panel.shown('props-content'), panel.shown('btn-jump-definition')]).toEqual([true, false, false]);

  panel.properties.open('section');
  expect([panel.shown('no-selection-msg'), panel.shown('props-content')]).toEqual([false, true]);
  const picker = panel.el('selected-tag-picker');
  expect([panel.el('selected-tag').textContent, panel.shown('selected-tag'), panel.shown('selected-tag-picker')]).toEqual(['<section>', false, true]);
  expect([picker.value, picker.options.map(option => option.value)]).toEqual(['section', RETAG_TAGS]);
  expect(panel.shown('btn-jump-definition')).toBe(false);

  // An image cannot turn into another tag, and neither can an element without a source position.
  panel.properties.open('img');
  expect([panel.el('selected-tag').textContent, panel.shown('selected-tag'), panel.shown('selected-tag-picker')]).toEqual(['<img>', true, false]);
  panel.editor.selected = { source: 'body>div:nth(2)' };
  panel.properties.open('div');
  expect([panel.shown('selected-tag-picker'), panel.shown('section-extract')]).toEqual([false, false]);
  panel.properties.clear();
  expect(panel.el('selected-tag').textContent).toBe('');
});

test('the sidebar names an element in plain words', () => {
  const panel = setup();
  const name = (tag?: string) => { panel.properties.open(tag); return panel.el('selected-element-title-sidebar').textContent; };
  expect([name('div'), name('P'), name('h2'), name('video'), name('Card'), name(undefined)]).toEqual(['Frame', 'Text', 'Heading 2', 'Video', 'Card', 'Rectangle']);
});

test.each([['src/App.tsx', true], ['src/App.JS', true], ['src/App.vue', false], ['index.html', false]])('extracting a component is offered in %s: %s', (file, offered) => {
  const panel = setup();
  panel.editor.selected = { source: `${file}:4:7` };
  panel.properties.open('div');
  expect(panel.shown('section-extract')).toBe(offered);
});

test('jump to definition asks for the selected component', () => {
  const panel = setup();
  panel.click('btn-jump-definition');
  expect(panel.written()).toEqual([]);
  panel.properties.open('Button');
  expect(panel.shown('btn-jump-definition')).toBe(true);
  panel.click('btn-jump-definition');
  expect(panel.written()).toEqual([['component', 'Button']]);
});

test('picking a tag asks for it, and the picker goes back to the tag the source has', () => {
  const panel = setup();
  panel.properties.open('div');
  panel.type('selected-tag-picker', 'main');
  expect([panel.written(), panel.values('selected-tag-picker')]).toEqual([[['retag', 'main']], ['div']]);
});

test('selecting an element fills every field from its computed styles', () => {
  const panel = setup();
  panel.properties.fill({
    display: 'inline-flex', flexDirection: 'column', justifyContent: 'space-between', alignItems: 'stretch', gap: '12px', rowGap: '8px', textAlign: 'right',
    marginTop: '1px', marginBottom: '2px', marginLeft: '3px', marginRight: '4px', paddingTop: '5px', paddingBottom: '6px', paddingLeft: '7px', paddingRight: '8px',
    borderTopLeftRadius: '9px', borderTopRightRadius: '10px', borderBottomRightRadius: '11px', borderBottomLeftRadius: '12px',
    fontFamily: '"Open Sans", serif', fontSize: '18px', fontWeight: '700', lineHeight: '24px', letterSpacing: '2px', color: 'rgb(1, 2, 3)', backgroundColor: 'oklch(0.7 0.1 200)',
    borderColor: '#ff0000', borderWidth: '2px', borderStyle: 'dashed', outlineStyle: 'solid', outlineWidth: '2px', opacity: '0.333',
    transform: 'matrix(0.707107, 0.707107, -0.707107, 0.707107, 0, 0)', shapeSides: '5', shapeInner: '0.4',
  }, { x: 10.4, y: 20.6, width: 200.5, height: 99.4 }, 'Hello');
  const values = (...ids: string[]) => panel.values(...ids).join(' ');
  expect(values('prop-x', 'prop-y', 'prop-w', 'prop-h', 'prop-rotation')).toBe('10 21 201 99 45');
  expect(values('prop-mt', 'prop-mb', 'prop-ml', 'prop-mr', 'prop-pt', 'prop-pb', 'prop-pl', 'prop-pr')).toBe('1 2 3 4 5 6 7 8');
  expect(values('prop-br-tl', 'prop-br-tr', 'prop-br-br', 'prop-br-bl', 'prop-gap', 'prop-row-gap')).toBe('9 10 11 12 12 8');
  expect(values('prop-font-size', 'prop-font-weight', 'prop-line-height', 'prop-letter-spacing', 'prop-font-family')).toBe('18 700 24px 2 "Open Sans", serif');
  expect(values('prop-color-hex', 'prop-bg-hex', 'prop-border-color', 'fill-mode-select')).toBe('#010203 #123456 #ff0000 solid');
  expect(panel.el('color-swatch-bg').style.background).toBe('#123456');
  expect(values('prop-border-width', 'prop-border-style', 'prop-stroke-position', 'prop-opacity', 'prop-opacity-slider')).toBe('2 dashed outside 33 33');
  expect(values('prop-sides', 'prop-inner', 'prop-text-content')).toBe('5 0.4 Hello');
  expect([panel.el('prop-text-char-count').textContent, panel.el('prop-text-preview-label').textContent]).toEqual(['5 chars', '18px Open Sans']);
  expect(panel.active('flex-row', 'flex-col', 'jc-start', 'jc-between', 'ai-center', 'ai-stretch', 'ta-left', 'ta-right')).toEqual(['flex-col', 'jc-between', 'ai-stretch', 'ta-right']);
  const sections = ['section-content', 'section-flex', 'section-auto-layout', 'section-shape', 'shape-inner-row'];
  expect(sections.filter(panel.shown)).toEqual(['section-content', 'section-flex', 'section-shape', 'shape-inner-row']);

  // The next element has none of it: a plain block without text, fill or outline.
  panel.properties.fill({ display: 'block', backgroundColor: 'rgba(0, 0, 0, 0)', textAlign: 'start' }, {});
  expect(sections.filter(panel.shown)).toEqual(['section-auto-layout']);
  expect(values('prop-x', 'prop-w', 'prop-br-tl', 'prop-border-width', 'prop-rotation', 'prop-opacity')).toBe('0 0 0 0 0 100');
  expect(values('fill-mode-select', 'prop-stroke-position')).toBe('none inside');
  expect(panel.active('ta-left', 'ta-right')).toEqual(['ta-left']);
  // A hidden element has no layout to turn on, and an outline without a width is no stroke.
  panel.properties.fill({ display: 'none', outlineStyle: 'solid', outlineWidth: '0px' }, {});
  expect([sections.filter(panel.shown), values('prop-stroke-position')]).toEqual([[], 'inside']);
  expect(panel.written()).toEqual([]);
});

test('a color the browser cannot read shows as black, not as the color read before it', () => {
  const panel = setup();
  panel.properties.fill({ color: 'rgb(1, 2, 3)' }, BOX);
  panel.properties.fill({ color: 'nonsense' }, BOX);
  expect(panel.values('prop-color-hex')).toEqual(['#000000']);
});

test('the rotation field reads the matrix that getComputedStyle reports', () => {
  const panel = setup();
  const degrees = (transform?: string) => { panel.properties.fill({ transform }, BOX); return panel.el('prop-rotation').value; };
  expect(['none', undefined, 'rotate(-12.5deg)', 'matrix(0.707107, 0.707107, -0.707107, 0.707107, 0, 0)', 'matrix(6.12323e-17, -1, 1, 6.12323e-17, 0, 0)'].map(degrees))
    .toEqual(['0', '0', '-12.5', '45', '-90']);
});

test('the fill controls follow the background: a gradient with its type, angle and two colors, a solid color, or none', () => {
  const panel = setup();
  const fill = (backgroundImage: string, backgroundColor = 'transparent') => {
    panel.properties.fill({ backgroundImage, backgroundColor }, BOX);
    return [panel.el('fill-mode-select').value, ...['fill-solid-controls', 'fill-gradient-controls'].filter(panel.shown)];
  };
  expect(fill('linear-gradient(45deg, rgb(1, 2, 3), oklch(0.7 0.1 200))')).toEqual(['gradient', 'fill-gradient-controls']);
  expect(panel.values('prop-grad-angle', 'prop-grad-start-hex', 'prop-grad-end-hex')).toEqual(['45', '#010203', '#123456']);
  expect(panel.active('grad-linear', 'grad-radial')).toEqual(['grad-linear']);
  expect(fill('radial-gradient(circle, #111111, #222222)')).toEqual(['gradient', 'fill-gradient-controls']);
  expect([panel.active('grad-linear', 'grad-radial'), panel.values('prop-grad-angle', 'prop-grad-start-hex')]).toEqual([['grad-radial'], ['45', '#111111']]);
  // The type it read is the one the next color writes.
  panel.type('prop-grad-end-hex', '#333333');
  expect(panel.written()).toEqual([['styles', SOURCE, { backgroundImage: 'radial-gradient(circle, #111111, #333333)', backgroundColor: 'transparent' }]]);
  expect(fill('none', 'rgb(1, 2, 3)')).toEqual(['solid', 'fill-solid-controls']);
  expect(fill('url("a.png")')).toEqual(['none']);
});

test('W/H mode reads authored inlineStyle and Tailwind classes instead of snapping back to fixed', () => {
  const panel = setup();
  const modes = (styles: Record<string, string>) => {
    panel.properties.fill({ width: '240px', height: '40px', ...styles }, BOX);
    return [...panel.values('prop-w-mode', 'prop-h-mode'), panel.el('prop-w').disabled, panel.el('prop-h').disabled];
  };
  expect(modes({})).toEqual(['fixed', 'fixed', false, false]);
  expect(modes({ inlineStyle: 'width: fit-content; height: 100%;' })).toEqual(['hug', 'fill', true, true]);
  expect(modes({ className: 'w-full h-fit p-2' })).toEqual(['fill', 'hug', true, true]);
  expect(modes({ className: '!w-max self-stretch!' })).toEqual(['hug', 'fill', true, true]);
  expect(modes({ height: 'auto', flexGrow: '1' })).toEqual(['fill', 'hug', true, true]);
  // A declaration without a value is not a size.
  expect(modes({ width: '100%', inlineStyle: 'widths' })).toEqual(['fill', 'fixed', true, false]);
  // What the author wrote inline wins over the computed size, also around a value that holds semicolons.
  expect(modes({ width: '100%', inlineStyle: 'background: url(data:a;b); WIDTH : 30px' })).toEqual(['fixed', 'fixed', false, false]);
});

test('the line height keeps its unit from the page to the field and back into the source', () => {
  const panel = setup();
  expect(panel.el('prop-line-height').getAttribute('type')).toBe('text');
  for (const [computed, value] of [['24px', '24px'], ['normal', ''], ['24.5px', '24.5px'], ['24.0px', '24px'], ['1.5rem', '1.5rem'], ['1.4', '1.4'], ['150%', '150%'], ['0px', '0px'], ['-10px', '']]) {
    panel.properties.fill({ lineHeight: computed }, BOX);
    expect(panel.values('prop-line-height')).toEqual([value]);
    panel.el('prop-line-height').fire('change');
    expect(panel.written()).toEqual([edit('lineHeight', value)]);
  }
});

test('a refresh from the page keeps the text of a field being typed in, and updates the others', () => {
  const panel = setup();
  const refresh = (focused: string, typed: string, styles: Record<string, string>) => {
    panel.el(focused).value = typed;
    panel.page.activeElement = panel.el(focused);
    panel.properties.fill(styles, BOX, 'From the page');
    return panel.el(focused).value;
  };
  expect(refresh('prop-pb', '16', { paddingBottom: '1px', paddingTop: '8px' })).toBe('16');
  expect(panel.values('prop-pt', 'prop-text-content')).toEqual(['8', 'From the page']);
  const CASES: [string, string, Record<string, string>][] = [
    ['prop-border-width', '12', { borderWidth: '2px' }], ['prop-border-style', 'dashed', { borderStyle: 'solid' }], ['prop-br-tl', '14', { borderTopLeftRadius: '4px' }],
    ['prop-grad-angle', '135', { backgroundImage: 'linear-gradient(45deg, #111111, #222222)' }], ['prop-w-mode', 'fill', { inlineStyle: 'width: fit-content' }],
    ['prop-x', '77', {}], ['prop-text-content', 'Hel', {}], ['prop-stroke-position', 'outside', {}], ['prop-color-hex', '#ab', { color: '#ffffff' }],
  ];
  for (const [id, typed, styles] of CASES) expect(refresh(id, typed, styles), id).toBe(typed);
  // The opacity field and its slider are one control.
  for (const id of ['prop-opacity', 'prop-opacity-slider']) {
    panel.el('prop-opacity').value = panel.el('prop-opacity-slider').value = '75';
    refresh(id, '75', { opacity: '0.2' });
    expect(panel.values('prop-opacity', 'prop-opacity-slider'), id).toEqual(['75', '75']);
  }
  panel.page.activeElement = null;
  panel.properties.fill({ paddingBottom: '1px', opacity: '0.2' }, BOX);
  expect(panel.values('prop-pb', 'prop-opacity')).toEqual(['1', '20']);
});

test.each([
  ['prop-mt', 'marginTop'], ['prop-mb', 'marginBottom'], ['prop-ml', 'marginLeft'], ['prop-mr', 'marginRight'],
  ['prop-pt', 'paddingTop'], ['prop-pb', 'paddingBottom'], ['prop-pl', 'paddingLeft'], ['prop-pr', 'paddingRight'],
  ['prop-br-tl', 'borderTopLeftRadius'], ['prop-br-tr', 'borderTopRightRadius'], ['prop-br-br', 'borderBottomRightRadius'], ['prop-br-bl', 'borderBottomLeftRadius'],
  ['prop-gap', 'gap'], ['prop-row-gap', 'rowGap'], ['prop-font-size', 'fontSize'], ['prop-letter-spacing', 'letterSpacing'], ['prop-border-width', 'borderWidth'],
])('%s writes %s with its unit', (id, property) => {
  const panel = setup();
  panel.type(id, '12');
  panel.type(id, '1.5rem');
  expect(panel.written()).toEqual([edit(property, '12px'), edit(property, '1.5rem')]);
});

test('a plain number is a length everywhere but in the line height', () => {
  const panel = setup();
  panel.type('prop-line-height', '1.5');
  panel.type('prop-font-weight', '700');
  panel.type('prop-font-family', 'Inter');
  panel.type('prop-border-style', 'dashed');
  panel.type('prop-sides', '');
  panel.type('prop-inner', '0.7');
  expect(panel.written()).toEqual([edit('lineHeight', '1.5'), edit('fontWeight', '700'), edit('fontFamily', 'Inter'), edit('borderStyle', 'dashed'),
    ['edit', { type: 'attribute', property: 'data-sides', value: '3' }], ['edit', { type: 'attribute', property: 'data-inner', value: '0.7' }]]);
});

test.each([
  ['flexDirection', { 'flex-row': 'row', 'flex-col': 'column' }],
  ['justifyContent', { 'jc-start': 'flex-start', 'jc-center': 'center', 'jc-end': 'flex-end', 'jc-between': 'space-between', 'jc-around': 'space-around' }],
  ['alignItems', { 'ai-start': 'flex-start', 'ai-center': 'center', 'ai-end': 'flex-end', 'ai-stretch': 'stretch' }],
  ['textAlign', { 'ta-left': 'left', 'ta-center': 'center', 'ta-right': 'right', 'ta-justify': 'justify' }],
])('one %s button is on at a time, and writes its value', (property, buttons) => {
  const panel = setup();
  for (const [id, value] of Object.entries(buttons)) {
    panel.click(id);
    expect(panel.written()).toEqual([edit(property, value)]);
    expect(panel.active(...Object.keys(buttons))).toEqual([id]);
    panel.properties.fill({ display: 'flex', [property]: value }, BOX);
    expect(panel.active(...Object.keys(buttons))).toEqual([id]);
  }
});

test('the layout and align buttons write their styles', () => {
  const panel = setup();
  for (const id of ['btn-auto-layout', 'btn-remove-auto-layout', 'align-left', 'align-right', 'align-top', 'align-bottom', 'align-horizontal-centers', 'align-vertical-centers']) panel.click(id);
  expect(panel.written()).toEqual([
    ['edit', { type: 'multi-class', value: { display: 'flex', flexDirection: 'column' } }], edit('display', 'block'),
    edit('marginLeft', '0px'), edit('marginRight', '0px'), edit('marginTop', '0px'), edit('marginBottom', '0px'),
    ['classes', SOURCE, { marginLeft: 'auto', marginRight: 'auto' }], ['classes', SOURCE, { marginTop: 'auto', marginBottom: 'auto' }],
  ]);
});

test('X and Y move the element by the distance typed, from where it renders', () => {
  const panel = setup();
  panel.type('prop-x', '25');
  panel.type('prop-y', '12');
  expect(panel.written()).toEqual([['move', SOURCE, { left: '20px' }], ['move', SOURCE, { top: '-8px' }]]);
  // A second move starts where the first one ended, before the page has answered.
  panel.type('prop-x', '30');
  expect([panel.written(), panel.editor.rect, panel.editor.styles?.left]).toEqual([[['move', SOURCE, { left: '25px' }]], { ...BOX, x: 30, y: 12 }, '25px']);
  for (const value of ['30', '', 'abc']) panel.type('prop-x', value);
  panel.editor.rect = null;
  panel.type('prop-x', '99');
  expect(panel.written()).toEqual([]);

  let blurred = 0;
  panel.el('prop-x').blur = () => { blurred++; };
  expect([panel.key('prop-x', 'a'), blurred, panel.key('prop-x', 'Enter'), blurred]).toEqual([false, 0, true, 1]);
});

test('W and H write pixels, both at once while the ratio is locked', () => {
  const panel = setup();
  panel.type('prop-w', '300');
  panel.type('prop-h', 'abc');
  expect(panel.written()).toEqual([['styles', SOURCE, { width: '300px' }]]);
  panel.click('btn-lock-aspect');
  expect(panel.active('btn-lock-aspect')).toEqual(['btn-lock-aspect']);
  panel.type('prop-w', '300');
  panel.type('prop-h', '50');
  expect(panel.written()).toEqual([['styles', SOURCE, { width: '300px', height: '150px' }], ['styles', SOURCE, { width: '100px', height: '50px' }]]);
  expect(panel.values('prop-w', 'prop-h')).toEqual(['100', '50']);
  // An element without a height has no ratio to keep.
  panel.editor.rect = { ...BOX, height: 0 };
  panel.type('prop-h', '300');
  panel.click('btn-lock-aspect');
  panel.editor.rect = { ...BOX };
  panel.type('prop-w', '400');
  expect(panel.written()).toEqual([['styles', SOURCE, { height: '300px' }], ['styles', SOURCE, { width: '400px' }]]);
});

test('the W and H modes write their size, and only a fixed one can be typed', () => {
  const panel = setup();
  panel.el('prop-h').value = '40';
  for (const mode of ['hug', 'fill', 'fixed']) {
    panel.type('prop-h-mode', mode);
    expect(panel.el('prop-h').disabled, mode).toBe(mode !== 'fixed');
  }
  panel.type('prop-w-mode', 'fixed');
  expect(panel.written()).toEqual([['styles', SOURCE, { height: 'fit-content' }], ['styles', SOURCE, { height: '100%' }],
    ['styles', SOURCE, { height: '40px' }], ['styles', SOURCE, { width: '100px' }]]);
});

test('an object drawn outside the frame shows its position, size and text, and writes them with edits of its own', () => {
  const panel = setup();
  // The element selected before it hugged its content and had no text.
  panel.properties.fill({ width: 'auto', height: 'auto' }, BOX);
  panel.editor.selected = DRAWN;
  panel.properties.open('div');
  panel.properties.showDrawn({ ...BOX, text: 'Hi' });
  expect(panel.el('props-content').classList.contains('is-workspace-object')).toBe(true);
  expect(panel.values('prop-x', 'prop-y', 'prop-w', 'prop-h', 'prop-w-mode', 'prop-h-mode', 'prop-text-content')).toEqual(['10', '20', '200', '100', 'fixed', 'fixed', 'Hi']);
  expect([panel.shown('section-content'), panel.el('prop-text-char-count').textContent]).toEqual([true, '2 chars']);

  panel.type('prop-x', '-15');
  panel.type('prop-w', '300');
  // The canvas draws it no smaller than one pixel and no larger than 10000; the field goes back to what it was.
  panel.type('prop-w', '0');
  expect(panel.values('prop-w')).toEqual(['300']);
  panel.type('prop-w', '10001');
  panel.click('btn-lock-aspect');
  panel.type('prop-h', '9000');
  expect(panel.written()).toEqual([
    ['drawn', DRAWN.source, { type: 'workspace-position', x: -15, y: 20 }], ['resize', DRAWN.source, { width: 300 }],
    ['resize', DRAWN.source, { height: 9000, width: 10000 }],
  ]);
  expect([panel.values('prop-w', 'prop-h'), panel.editor.rect]).toEqual([['10000', '9000'], { x: -15, y: 20, width: 10000, height: 9000 }]);

  // It writes its text once, when the field commits: a write per key would race the version of the file.
  const text = panel.el('prop-text-content');
  text.value = 'Hello';
  text.fire('input');
  expect([panel.written(), panel.el('prop-text-char-count').textContent]).toEqual([[], '5 chars']);
  text.fire('change');
  expect(panel.written()).toEqual([['drawn', DRAWN.source, { type: 'text', value: 'Hello' }]]);

  // A refresh keeps a field being typed in, and the next element on the page is not drawn.
  panel.page.activeElement = text;
  panel.properties.showDrawn({ ...BOX, x: 11, text: 'Other' });
  expect(panel.values('prop-x', 'prop-text-content')).toEqual(['11', 'Hello']);
  panel.properties.open('div');
  expect(panel.el('props-content').classList.contains('is-workspace-object')).toBe(false);
});

test('a resize on the canvas shows the size as it goes, also in a field with the focus', () => {
  const panel = setup();
  panel.page.activeElement = panel.el('prop-w');
  panel.el('prop-h').value = '40';
  panel.properties.showBox({ x: 1.6, y: 2, width: 170 });
  expect(panel.values('prop-x', 'prop-y', 'prop-w', 'prop-h')).toEqual(['2', '2', '170', '40']);
});

test('the text field writes as it is typed, and Enter ends the edit instead of writing a line break', () => {
  const panel = setup();
  panel.type('prop-text-content', 'Hey');
  expect(panel.written()).toEqual([['edit', { type: 'text', value: 'Hey' }]]);
  expect(panel.el('prop-text-char-count').textContent).toBe('3 chars');
  let blurred = 0;
  panel.el('prop-text-content').blur = () => { blurred++; };
  expect([panel.key('prop-text-content', 'Enter', { shiftKey: true }), panel.key('prop-text-content', 'Enter', { isComposing: true }), blurred]).toEqual([false, false, 0]);
  expect([panel.key('prop-text-content', 'Enter'), blurred]).toEqual([true, 1]);
});

test('the fill buttons add a color, take it away, and switch between solid and gradient', () => {
  const panel = setup();
  panel.click('btn-add-fill');
  expect(panel.written()).toEqual([['classes', SOURCE, { backgroundImage: 'none', backgroundColor: '#38bdf8' }]]);
  expect([panel.values('prop-bg-hex', 'fill-mode-select'), panel.el('color-swatch-bg').style.background, panel.shown('fill-solid-controls')]).toEqual([['#38bdf8', 'solid'], '#38bdf8', true]);
  panel.el('prop-bg-hex').value = '#111111';
  panel.click('btn-add-fill');
  panel.click('btn-remove-fill');
  expect([panel.values('fill-mode-select'), panel.shown('fill-solid-controls')]).toEqual([['none'], false]);
  panel.type('fill-mode-select', 'gradient');
  expect(panel.shown('fill-gradient-controls')).toBe(true);
  panel.el('prop-grad-start-hex').value = '#aaaaaa';
  panel.el('prop-grad-end-hex').value = '';
  panel.click('grad-radial');
  expect(panel.active('grad-linear', 'grad-radial')).toEqual(['grad-radial']);
  panel.click('grad-linear');
  panel.el('prop-grad-angle').value = '45';
  panel.el('prop-grad-angle').fire('input');
  expect(panel.written().map(([, , styles]) => styles)).toEqual([
    { backgroundImage: 'none', backgroundColor: '#111111' }, { backgroundImage: 'none', backgroundColor: 'transparent' },
    expect.objectContaining({ backgroundColor: 'transparent' }),
    { backgroundImage: 'radial-gradient(circle, #aaaaaa, #ffffff)', backgroundColor: 'transparent' },
    { backgroundImage: 'linear-gradient(90deg, #aaaaaa, #ffffff)', backgroundColor: 'transparent' },
    { backgroundImage: 'linear-gradient(45deg, #aaaaaa, #ffffff)', backgroundColor: 'transparent' },
  ]);
  expect(panel.el('grad-preview').style.background).toBe('linear-gradient(45deg, #aaaaaa, #ffffff)');

  panel.editor.selected = null;
  panel.click('btn-add-fill');
  panel.click('btn-remove-fill');
  panel.click('grad-radial');
  expect([panel.written(), panel.values('fill-mode-select')]).toEqual([[], ['gradient']]);
});

test('a hex field writes a complete color to its property and paints its swatch', () => {
  const panel = setup();
  panel.type('prop-color-hex', ' #abc ');
  panel.type('prop-bg-hex', '#123456');
  panel.type('prop-border-color', '#ff0000');
  expect(panel.written()).toEqual([['styles', SOURCE, { color: '#abc' }], ['styles', SOURCE, { backgroundColor: '#123456' }], ['styles', SOURCE, { borderColor: '#ff0000' }]]);
  expect(['color-swatch-text', 'color-swatch-bg', 'color-swatch-border'].map(id => panel.el(id).style.background)).toEqual(['#abc', '#123456', '#ff0000']);
  for (const value of ['', '#ab', 'red', '#1234567']) panel.type('prop-color-hex', value);
  expect([panel.written(), panel.el('color-swatch-text').style.background]).toEqual([[], '#abc']);

  panel.el('prop-grad-end-hex').value = '#000000';
  panel.type('prop-grad-start-hex', '#111111');
  panel.type('prop-grad-end-hex', '#222222');
  expect(panel.written()).toEqual(['#111111, #000000', '#111111, #222222'].map(pair => (
    ['styles', SOURCE, { backgroundImage: `linear-gradient(90deg, ${pair})`, backgroundColor: 'transparent' }])));
});

test('the color popup writes to the property of the swatch that opened it, with the name of a theme color', () => {
  const panel = setup();
  const open = (id: string) => { panel.el(id).getBoundingClientRect = () => ({ left: 0, top: 0, bottom: 10 }); panel.click(id); };
  open('color-swatch-text');
  panel.properties.pickToken('brand', '#ff0066');
  expect(panel.written()).toEqual([['styles', SOURCE, { color: '#ff0066' }, { color: 'brand' }]]);
  expect([panel.values('prop-color-hex'), panel.el('color-swatch-text').style.background]).toEqual([['#ff0066'], '#ff0066']);
  open('color-swatch-bg');
  panel.properties.pickToken('ink', '#111111');
  expect(panel.written()).toEqual([['styles', SOURCE, { backgroundColor: '#111111' }, { backgroundColor: 'ink' }]]);
  panel.click('grad-radial');
  panel.written();
  panel.el('prop-grad-start-hex').value = '#aaaaaa';
  open('color-swatch-grad-end');
  panel.properties.pickToken('ink', '#111111');
  expect(panel.written()).toEqual([['styles', SOURCE, { backgroundImage: 'radial-gradient(circle, #aaaaaa, #111111)', backgroundColor: 'transparent' }]]);
  // The page's color is not in the source; a stroke writes through its own rules.
  open('color-swatch-page');
  panel.properties.pickToken('ink', '#222222');
  expect([panel.written(), panel.el('app-iframe').parentElement!.style.backgroundColor]).toEqual([[], '#222222']);
  panel.el('prop-stroke-position').value = 'outside';
  open('color-swatch-border');
  panel.properties.pickToken('ink', '#333333');
  expect(panel.written()).toEqual([['classes', SOURCE, expect.objectContaining({ outline: expect.stringMatching(/#333333$/) })]]);
});

test('the page keeps its own color, which the eye hides and shows', () => {
  const panel = setup();
  const wrapper = panel.el('app-iframe').parentElement!;
  panel.editor.selected = null;
  panel.type('prop-page-bg-hex', '#445566');
  expect(wrapper.style.backgroundColor).toBe('#445566');
  const eye = () => panel.el('btn-toggle-page-visibility').children[0].getAttribute('data-lucide');
  panel.click('btn-toggle-page-visibility');
  expect([wrapper.style.backgroundColor, eye()]).toEqual(['transparent', 'eye-off']);
  panel.click('btn-toggle-page-visibility');
  expect([wrapper.style.backgroundColor, eye()]).toEqual(['#445566', 'eye']);
  expect(panel.written()).toEqual([]);
});

test('an inside stroke is a border, an outside one an outline, and a center one is refused', () => {
  const panel = setup();
  panel.properties.fill({ borderWidth: '2px', borderStyle: 'solid', borderColor: '#111111' }, BOX);
  panel.type('prop-stroke-position', 'outside');
  panel.type('prop-border-width', '3');
  panel.type('prop-border-style', 'none');
  panel.type('prop-border-color', '#222222');
  const outline = (value: string) => ['classes', SOURCE, { outline: value, borderWidth: '', borderStyle: '' }];
  expect(panel.written()).toEqual([outline('2px solid #111111'), outline('3px solid #111111'), outline('3px solid #111111'), outline('3px solid #222222')]);
  panel.type('prop-stroke-position', 'center');
  expect([panel.written(), panel.values('prop-stroke-position')]).toEqual([[['toast', 'info', 'A center stroke has no CSS equivalent.']], ['outside']]);
  panel.type('prop-border-style', 'dotted');
  panel.written();
  panel.type('prop-stroke-position', 'inside');
  expect(panel.written()).toEqual([['classes', SOURCE, { outline: '', borderWidth: '3px', borderStyle: 'dotted', borderColor: '#222222' }]]);
});

test('rotation writes degrees, and Shift with an arrow goes to the next multiple of 15', () => {
  const panel = setup();
  panel.type('prop-rotation', '');
  panel.type('prop-rotation', '17');
  expect(panel.written()).toEqual([edit('rotate', '0deg'), edit('rotate', '17deg')]);
  expect(panel.key('prop-rotation', 'ArrowUp')).toBe(false);
  expect(panel.key('prop-rotation', 'Enter', { shiftKey: true })).toBe(false);
  expect(panel.key('prop-rotation', 'ArrowUp', { shiftKey: true })).toBe(true);
  panel.key('prop-rotation', 'ArrowUp', { shiftKey: true });
  panel.key('prop-rotation', 'ArrowDown', { shiftKey: true });
  expect(panel.written()).toEqual([edit('rotate', '30deg'), edit('rotate', '45deg'), edit('rotate', '30deg')]);
});

test('the flip buttons keep the rotation and each other', () => {
  const panel = setup();
  panel.el('prop-rotation').value = '45';
  panel.click('btn-flip-h');
  panel.click('btn-flip-v');
  panel.click('btn-flip-h');
  expect(panel.written()).toEqual([edit('transform', 'rotate(45deg) scaleX(-1) scaleY(1)'), edit('transform', 'rotate(45deg) scaleX(-1) scaleY(-1)'), edit('transform', 'rotate(45deg) scaleX(1) scaleY(-1)')]);
  expect(panel.active('btn-flip-h', 'btn-flip-v')).toEqual(['btn-flip-v']);
  panel.editor.selected = null;
  panel.click('btn-flip-h');
  expect([panel.written(), panel.active('btn-flip-h')]).toEqual([[], []]);
});

test('opacity is one value in its field and its slider', () => {
  const panel = setup();
  panel.el('prop-opacity-slider').value = '35';
  panel.el('prop-opacity-slider').fire('input');
  expect(panel.values('prop-opacity')).toEqual(['35']);
  panel.type('prop-opacity', '80');
  expect(panel.values('prop-opacity-slider')).toEqual(['80']);
  expect(panel.written()).toEqual([['styles', SOURCE, { opacity: '0.35' }], ['styles', SOURCE, { opacity: '0.8' }]]);
});

test('hiding an element and showing it again leaves its own display in place', () => {
  const panel = setup();
  panel.click('btn-visibility-toggle');
  expect([panel.written(), panel.icons.get('icon-visibility')]).toEqual([[['styles', SOURCE, { display: 'none' }]], 'eye-off']);
  panel.editor.styles = { display: 'none' };
  panel.click('btn-visibility-toggle');
  expect([panel.written(), panel.icons.get('icon-visibility')]).toEqual([[['styles', SOURCE, { display: '' }]], 'eye']);
  panel.properties.fill({ display: 'none' }, BOX);
  expect(panel.icons.get('icon-visibility')).toBe('eye-off');
  panel.editor.styles = null;
  panel.click('btn-visibility-toggle');
  expect(panel.written()).toEqual([]);
});

test('without a selection the controls write nothing', () => {
  const panel = setup();
  panel.editor.selected = null;
  for (const id of ['prop-w', 'prop-h', 'prop-x', 'prop-opacity', 'prop-border-width', 'prop-w-mode', 'prop-color-hex', 'prop-border-color', 'prop-grad-start-hex', 'prop-stroke-position']) panel.type(id, id.endsWith('hex') ? '#111111' : '12');
  for (const id of ['btn-visibility-toggle', 'align-horizontal-centers', 'btn-flip-v', 'btn-add-effect']) panel.click(id);
  expect(panel.written()).toEqual([]);
});

test('a section folds away under its title, but not from a control in the title', () => {
  const panel = setup();
  const section = panel.el('btn-add-effect').closest('.props-section')!;
  const title = section.querySelector('.props-section-title')!;
  const content = section.children.filter(child => child !== title);
  const hidden = () => content.map(child => child.style.display === 'none');
  title.fire('click', { target: panel.el('btn-add-effect') });
  expect(hidden()).toEqual(content.map(() => false));
  title.fire('click');
  expect(hidden()).toEqual(content.map(() => true));
  const chevron = title.querySelector('[data-section-chevron]')!;
  expect(chevron.style.transform).toBe('rotate(-90deg)');
  title.fire('click');
  expect([hidden(), chevron.style.transform]).toEqual([content.map(() => false), 'rotate(0deg)']);
});

// ── Effects ──

/** The rows of the effects list: type, then the fields that show, then the color. */
const effectRows = (panel: ReturnType<typeof setup>) => panel.el('shadows-list').children.map(row => [
  row.querySelector('.effect-type')!.value, ...row.querySelectorAll('input').filter(input => input.style.display !== 'none').map(input => input.value), row.dataset.shadowColor,
].join(' '));

test('the effects list reads computed shadows and blurs, and writes every type at once', () => {
  const panel = setup();
  panel.properties.fill({
    boxShadow: 'rgb(0, 0, 0) 4px 8px 12px 0px, inset 1px 2px 3px 4px rgb(1, 2, 3), color(from rgb(4, 5, 6) srgb r g b) 1px 1px',
    filter: 'grayscale(1) blur(6px)', backdropFilter: 'blur(2.5px)',
  }, BOX);
  expect(effectRows(panel)).toEqual(['drop 4 8 12 0 #000000', 'inner 1 2 3 4 #010203', 'drop 1 1 0 0 #040506', 'blur 6 #000000', 'backdrop 2.5 #000000']);
  const spread = panel.el('shadows-list').children[1].querySelectorAll('input[data-effect="shadow"]')[3];
  spread.value = '';
  spread.fire('change');
  expect(panel.written()).toEqual([['classes', SOURCE, {
    boxShadow: '4px 8px 12px 0px #000000, inset 1px 2px 3px 0px #010203, 1px 1px 0px 0px #040506', filter: 'blur(6px)', backdropFilter: 'blur(2.5px)',
  }]]);
});

test('an added shadow is written at once, and taking the last one away clears it', () => {
  const panel = setup();
  panel.properties.fill({}, BOX);
  panel.click('btn-add-effect');
  panel.click('btn-remove-effect');
  // The list is empty and the source has none: there is nothing left to clear.
  panel.click('btn-remove-effect');
  expect(panel.written()).toEqual([['classes', SOURCE, { boxShadow: '0px 4px 12px 0px #000000' }], ['classes', SOURCE, { boxShadow: 'none' }]]);

  panel.click('btn-add-effect');
  const [row] = panel.el('shadows-list').children;
  panel.written();
  row.querySelector('.effect-type')!.value = 'backdrop';
  row.querySelector('.effect-type')!.fire('change');
  expect(effectRows(panel)).toEqual(['backdrop 12 #000000']);
  row.querySelector('button')!.fire('click');
  expect(panel.written()).toEqual([['classes', SOURCE, { boxShadow: 'none', backdropFilter: 'blur(12px)' }], ['classes', SOURCE, { backdropFilter: 'none' }]]);
});

test('a shadow takes the color picked for it, and a refresh leaves a row being edited alone', () => {
  const panel = setup();
  panel.properties.fill({ boxShadow: 'rgb(0, 0, 0) 1px 2px 3px 4px' }, BOX);
  const [row] = panel.el('shadows-list').children;
  const swatch = row.querySelector('.shadow-swatch')!;
  swatch.getBoundingClientRect = () => ({ left: 0, top: 0, bottom: 10 });
  swatch.fire('click');
  panel.properties.pickToken('brand', '#ff0066');
  expect([panel.written(), swatch.style.background]).toEqual([[['classes', SOURCE, { boxShadow: '1px 2px 3px 4px #ff0066' }]], '#ff0066']);

  panel.page.activeElement = row.querySelector('input');
  panel.properties.fill({ boxShadow: 'none' }, BOX);
  expect(effectRows(panel)).toEqual(['drop 1 2 3 4 #ff0066']);
  panel.page.activeElement = null;
  panel.properties.fill({ boxShadow: 'none' }, BOX);
  expect(effectRows(panel)).toEqual([]);
});

test('the minus button takes away the last effect, also one the source already had', () => {
  const panel = setup();
  panel.properties.fill({ boxShadow: 'rgb(0, 0, 0) 1px 2px 3px 4px', filter: 'blur(6px)' }, BOX);
  panel.click('btn-remove-effect');
  panel.click('btn-remove-effect');
  expect(panel.written()).toEqual([['classes', SOURCE, { boxShadow: '1px 2px 3px 4px #000000', filter: 'none' }], ['classes', SOURCE, { boxShadow: 'none' }]]);
});

test('a shadow added to a folded section shows', () => {
  const panel = setup();
  panel.el('shadows-list').style.display = 'none';
  panel.click('btn-add-effect');
  expect(panel.shown('shadows-list')).toBe(true);
});

// ── As the editor page wires it ──

test('the page gives each kind of write its own sender, sends a new tag with the version of the file it read, and asks the server for a component', () => {
  const sent: object[] = [], resized: unknown[] = [], drawn: unknown[] = [];
  const page = { open: true, selectedElement: { source: SOURCE } as { source: string; workspaceId?: string } | null };
  const listed = (id: string, line: number, file = 'src/App.tsx') => ({ id, file, source: `${file}:${line}:7`, digest: `list of ${file}` });
  let objects = [listed('one', 2, 'src/Other.tsx'), listed('one', 4), listed('two', 5)];
  const wiring = () => run(`${constant('shownObject')}\n${constant('properties')}\nproperties`, {
    sameSourceFile: (a: string, b: string) => a === b,
    createProperties: (options: object) => options, selectedElement: page.selectedElement, currentFile: 'src/App.tsx',
    parseSource: (source: string) => createSourceMapping().parse(source, null), getFileDigest: (file: string) => `digest of ${file}`,
    transport: { isOpen: () => page.open, send: (message: object) => sent.push(message) },
    workspaceCanvas: { setSize: (...size: unknown[]) => { resized.push(size); }, find: (test: (object: typeof objects[number]) => boolean) => objects.find(test), getSelected: () => objects[2] }, homePreview: 0, pixelIcons: 0, showToast: 0,
    sendEdit: 'one change', sendStylePropsChange: 'styles in the project format', sendMultiClassChange: 'classes', sendPositionChange: 'position', mutateWorkspace: (...edit: unknown[]) => { drawn.push(edit); },
  });
  expect(wiring()).toMatchObject({ edit: 'one change', editStyles: 'styles in the project format', editClasses: 'classes', move: 'position' });
  // The panel can know the object's place in a newer version than its list has. The canvas selects the next object before a field of
  // the panel writes its value, and that value is still for the one the panel shows.
  const write = () => {
    wiring().editDrawn('src/App.tsx:9:7', { type: 'text', value: 'New' });
    wiring().resizeDrawn('src/App.tsx:9:7', { width: 300 });
  };
  page.selectedElement = { source: 'src/App.tsx:9:7', workspaceId: 'one' };
  write();
  expect(drawn).toEqual([['src/App.tsx:4:7', { type: 'text', value: 'New' }, 'list of src/App.tsx']]);
  expect(resized).toEqual([['src/App.tsx:4:7', { width: 300 }, 'list of src/App.tsx']]);
  // It is gone from the list, or the panel shows an element of the page.
  objects = objects.slice(2);
  write();
  page.selectedElement = { source: SOURCE };
  write();
  expect([drawn.length, resized.length]).toEqual([1, 1]);
  wiring().retag('main');
  wiring().openComponent('Button');
  expect(sent).toEqual([
    { type: 'edit', file: 'src/App.tsx', line: 4, column: 7, expectedDigest: 'digest of src/App.tsx', change: { type: 'retag', tagName: 'main' } },
    { type: 'resolve_component', file: 'src/App.tsx', componentName: 'Button', openInEditor: true },
  ]);
  page.open = false;
  wiring().retag('nav');
  page.open = true;
  page.selectedElement = null;
  wiring().retag('nav');
  expect(sent).toHaveLength(2);
});

test('a theme color in the color popup picks its token', () => {
  const grid = new FakeElement('div'), picked: string[][] = [];
  run(`(${declarations('paintThemePresets')})()`, {
    document: { getElementById: () => grid, createElement: (tag: string) => new FakeElement(tag) },
    themeTokens: { colors: [{ name: 'brand', value: '#ff0066' }, { name: 'ink', value: 'oklch(0.2 0 0)' }] },
    properties: { pickToken: (...token: string[]) => { picked.push(token); } },
  });
  grid.children[1].click();
  expect(picked).toEqual([['ink', 'oklch(0.2 0 0)']]);
});

test('selecting an outside-frame object commits the pending field first, then shows the object', () => {
  const calls: unknown[] = [];
  const log = (name: string) => (value?: unknown) => { calls.push(value === undefined ? name : [name, value]); };
  const editor: Record<string, unknown> = {
    selectedElement: { source: 'src/App.tsx:1:1' }, selectionSnapshots: new Map(), layers: { highlight() {} }, clearOverlay() {}, primaryPreview: () => null,
    commitFocusedField: () => { calls.push(['commit', (editor.selectedElement as { source: string }).source]); },
    showNoSelection: log('none'), showPropsPanel: log('open'), properties: { showDrawn: log('drawn') },
  };
  const select = run(`(${declarations('selectWorkspaceObject')})`, editor);
  const object = { id: 'w1', ...BOX, tagName: 'p', text: 'Hi' };
  select(DRAWN.source, object);
  expect(calls).toEqual([['commit', 'src/App.tsx:1:1'], ['open', 'p'], ['drawn', object]]);
  expect(editor.selectedElement).toEqual(DRAWN);
  calls.length = 0;
  select(DRAWN.source, null);
  expect(calls).toEqual([['commit', DRAWN.source], 'none']);
});

test('a save refreshes the drawn object that is selected', () => {
  const shown: unknown[] = [];
  const object = { id: 'w1', source: 'src/App.tsx:91:3', ...BOX, x: 44, tagName: 'p', text: 'New' };
  const editor: Record<string, unknown> = {
    selectedElement: DRAWN, currentFile: null, acceptTreeMessage: () => true, sourceProps: { accept() {} }, acceptEditScopes() {}, normalizePathSlash: (path: string) => path,
    workspaceCanvas: { update() {}, getSelected: () => object }, properties: { showDrawn: (value: unknown) => { shown.push(value); } },
    document: { getElementById: () => null }, layers: { load() {} }, studioShell: null, activeBranch: null,
  };
  run(`(${declarations('handleServerMessage')})`, editor)({ type: 'tree', file: 'src/App.tsx', tree: [], workspaceObjects: [object] });
  expect(shown).toEqual([object]);
  expect([editor.selectedElement, editor.selectedRect]).toEqual([{ source: object.source, workspaceId: 'w1' }, { ...BOX, x: 44 }]);
});
