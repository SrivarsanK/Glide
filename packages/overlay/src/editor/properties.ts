import type { SourceChange, WorkspaceObject } from '@srivarsank/core';
import { createColorPopup } from '../color-popup.js';
import { formatComputedLineHeight, formatCssLength, parsePixels } from '../css-length.js';
import type { createPixelIcons } from '../pixel-icons.js';
import type { SourceReference } from '../source-mapping.js';
import { createEffects } from './effects.js';

/** `workspaceId` marks an object drawn outside the frame, which is written with edits of its own. */
interface Selection {
  source: string;
  workspaceId?: string;
}

/** What the page reports of an element: its computed styles, its authored `class` and `style`, and its shape attributes. */
type ElementStyles = Partial<Record<string, string>>;
type Side = 'width' | 'height';
type Box = Partial<Record<'x' | 'y' | Side, number>>;

interface PropertiesOptions {
  selected(): Selection | null;
  /** The color popup puts the selection back after the eyedropper. */
  select(element: Selection | null): void;
  /** Where the selection is and how it renders. A move or a resize from the panel is written into both. */
  rect(): Box | null;
  styles(): ElementStyles | null;
  parse(source: string): SourceReference | null;
  /** The page, whose wrapper shows the page color. */
  home(): HTMLIFrameElement;
  icons: Pick<ReturnType<typeof createPixelIcons>, 'setIcon' | 'hydrate'>;
  toast(kind: 'info', message: string): void;
  /** Writes one change to the selection. */
  edit(change: SourceChange): void;
  /** Writes styles in the project's own format. `tokens` names the theme color picked for a property. */
  editStyles(source: string, styles: Record<string, string>, tokens?: Record<string, string>): void;
  editClasses(source: string, styles: Record<string, string>): void;
  move(source: string, offset: Record<string, string>): void;
  editDrawn(source: string, change: SourceChange): void;
  resizeDrawn(source: string, size: Partial<Record<Side, number>>): void;
  /** Writes the element's tag. False when it cannot be sent. */
  retag(tagName: string): boolean;
  openComponent(name: string): void;
}

/** The elements that can turn into one another. Components render what they decide. */
export const RETAG_TAGS = ['div', 'section', 'header', 'footer', 'nav', 'main', 'article', 'aside', 'ul', 'ol', 'li', 'a', 'button',
  'p', 'span', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'label', 'figure', 'figcaption'];
const TAG_NAMES: Record<string, string> = {
  div: 'Frame', section: 'Frame', span: 'Text', p: 'Text', img: 'Image', button: 'Button', input: 'Input', a: 'Link',
  h1: 'Heading 1', h2: 'Heading 2', h3: 'Heading 3', h4: 'Heading 4', h5: 'Heading 5', h6: 'Heading 6',
};

/** Buttons of which one is on, each with the value it writes. */
const DIRECTIONS = { 'flex-row': 'row', 'flex-col': 'column' };
const JUSTIFY = { 'jc-start': 'flex-start', 'jc-center': 'center', 'jc-end': 'flex-end', 'jc-between': 'space-between', 'jc-around': 'space-around' };
const ALIGN_ITEMS = { 'ai-start': 'flex-start', 'ai-center': 'center', 'ai-end': 'flex-end', 'ai-stretch': 'stretch' };
const TEXT_ALIGN = { 'ta-left': 'left', 'ta-center': 'center', 'ta-right': 'right', 'ta-justify': 'justify' };
const GRADIENTS = { 'grad-linear': 'linear', 'grad-radial': 'radial' };

/** Fields that write a length to one property. */
const SPACING = {
  'prop-mt': 'marginTop', 'prop-mb': 'marginBottom', 'prop-ml': 'marginLeft', 'prop-mr': 'marginRight',
  'prop-pt': 'paddingTop', 'prop-pb': 'paddingBottom', 'prop-pl': 'paddingLeft', 'prop-pr': 'paddingRight',
};
const CORNERS = {
  'prop-br-tl': 'borderTopLeftRadius', 'prop-br-tr': 'borderTopRightRadius',
  'prop-br-br': 'borderBottomRightRadius', 'prop-br-bl': 'borderBottomLeftRadius',
};
const LENGTHS = {
  ...SPACING, ...CORNERS, 'prop-gap': 'gap', 'prop-row-gap': 'rowGap',
  'prop-font-size': 'fontSize', 'prop-line-height': 'lineHeight', 'prop-letter-spacing': 'letterSpacing',
};
const EDGES = { 'align-left': 'marginLeft', 'align-right': 'marginRight', 'align-top': 'marginTop', 'align-bottom': 'marginBottom' };
const CENTERS = { 'align-horizontal-centers': ['marginLeft', 'marginRight'], 'align-vertical-centers': ['marginTop', 'marginBottom'] };

/** An element of the editor page, which ships with this script. An icon swaps its element, so look it up at every use. */
const byId = <T extends HTMLElement = HTMLInputElement>(id: string) => document.getElementById(id) as T;
const onClick = (id: string, run: (event: MouseEvent) => void) => byId(id).addEventListener('click', run);
const onChange = (id: string, run: (field: HTMLInputElement) => void) => { const field = byId(id); field.addEventListener('change', () => run(field)); };
const display = (id: string, value: string) => { byId(id).style.display = value; };
const paint = (id: string, background: string) => { byId(id).style.background = background; };

/** Shows a value, except in a field the user is typing in. */
function show(id: string, value: string | number): void {
  const field = byId(id);
  if (document.activeElement !== field) field.value = String(value);
}

function markActive(group: Record<string, string>, activeId: string): void {
  Object.keys(group).forEach(id => byId(id).classList.toggle('active', id === activeId));
}
function markValue(group: Record<string, string>, value: string | undefined, fallback = ''): void {
  markActive(group, Object.keys(group).find(id => group[id] === value) ?? fallback);
}

function inlineValue(style: string, property: string): string {
  const found = style.split(';').find(part => part.includes(':') && part.slice(0, part.indexOf(':')).trim().toLowerCase() === property);
  return found ? found.slice(found.indexOf(':') + 1).trim() : '';
}

/** Whether an element hugs its content, fills its parent or has a size, read from what the author wrote before the computed pixels. */
function sizeMode(side: Side, styles: ElementStyles): 'hug' | 'fill' | 'fixed' {
  const value = inlineValue(styles.inlineStyle || '', side) || styles[side] || '';
  const classes = (styles.className || '').split(/\s+/).map(name => name.replace(/^!|!$/g, ''));
  const has = (...names: string[]) => names.some(name => classes.includes(name));
  const axis = side[0];
  if (value === 'auto' || value.includes('fit-content') || has(`${axis}-fit`, `${axis}-auto`, `${axis}-max`, `${axis}-min`)) return 'hug';
  if (value === '100%' || has(`${axis}-full`, 'flex-1', 'grow', 'self-stretch')
    || styles.flexGrow === '1' || styles.flex === '1' || styles.alignSelf === 'stretch') return 'fill';
  return 'fixed';
}

/** Degrees of a transform; getComputedStyle reports a rotation as matrix(cos, sin, …). */
function rotationOf(transform: string): number {
  const rotate = transform.match(/rotate\((-?[\d.]+)deg\)/);
  if (rotate) return parseFloat(rotate[1]);
  const matrix = transform.match(/matrix\(([^,]+),\s*([^,]+)/);
  return matrix ? Math.round(Math.atan2(parseFloat(matrix[2]), parseFloat(matrix[1])) * 180 / Math.PI) : 0;
}

/** Any CSS color the browser knows, such as the oklch() Tailwind 4 serves, as #rrggbb: paint one pixel and read it. */
function createColorReader(): (color: string) => string {
  let probe: CanvasRenderingContext2D | null = null;
  return color => {
    if (color.startsWith('#')) return color;
    probe ??= document.createElement('canvas').getContext('2d', { willReadFrequently: true })!;
    probe.clearRect(0, 0, 1, 1);
    probe.fillStyle = '#000000';
    probe.fillStyle = color; // a color the browser cannot parse leaves the black
    probe.fillRect(0, 0, 1, 1);
    return '#' + [...probe.getImageData(0, 0, 1, 1).data].slice(0, 3).map(channel => channel.toString(16).padStart(2, '0')).join('');
  };
}

/** The Design tab: what the selected element looks like, and the controls that change it. Without a selection it shows the page's own color. */
export function createProperties(options: PropertiesOptions) {
  const { selected, edit, editStyles, editClasses } = options;
  const readColor = createColorReader();
  let gradient = 'linear';
  let aspectLocked = false;
  let pageShown = true;
  const flipped = { h: false, v: false };

  const popup = createColorPopup({
    getSelectedElement: selected,
    setSelectedElement: options.select,
    sendStylePropsChange: editStyles,
  });
  const effects = createEffects({
    dom: { list: byId('shadows-list'), add: byId('btn-add-effect'), remove: byId('btn-remove-effect') },
    selected,
    toHex: popup.cssColorToHex,
    pickColor: (swatchEl, onSelect) => popup.openColorPopup(swatchEl, { swatchEl, styleProp: null, onSelect }),
    commit: editClasses,
  });

  // ── Fill ──

  function showFill(mode: string): void {
    byId('fill-mode-select').value = mode;
    display('fill-solid-controls', mode === 'solid' ? 'block' : 'none');
    display('fill-gradient-controls', mode === 'gradient' ? 'block' : 'none');
  }

  function gradientOf(start: string, end: string): Record<string, string> {
    const shape = gradient === 'linear' ? `linear-gradient(${byId('prop-grad-angle').value || '90'}deg` : 'radial-gradient(circle';
    const backgroundImage = `${shape}, ${start}, ${end})`;
    paint('grad-preview', backgroundImage);
    return { backgroundImage, backgroundColor: 'transparent' };
  }

  function writeGradient(): void {
    const element = selected();
    if (element) editClasses(element.source, gradientOf(byId('prop-grad-start-hex').value || '#000000', byId('prop-grad-end-hex').value || '#ffffff'));
  }

  function writeFill(mode: string, color: string): void {
    const element = selected();
    if (!element) return;
    showFill(mode);
    if (mode === 'gradient') writeGradient();
    else editClasses(element.source, { backgroundImage: 'none', backgroundColor: mode === 'solid' ? color : 'transparent' });
  }

  onClick('btn-add-fill', event => {
    event.stopPropagation();
    if (!selected()) return;
    const field = byId('prop-bg-hex');
    const color = field.value.trim() || '#38bdf8';
    if (!field.value.trim()) field.value = color;
    paint('color-swatch-bg', color);
    writeFill('solid', color);
  });
  onClick('btn-remove-fill', event => {
    event.stopPropagation();
    writeFill('none', '');
  });
  onChange('fill-mode-select', field => writeFill(field.value, byId('prop-bg-hex').value || '#000000'));
  Object.entries(GRADIENTS).forEach(([id, type]) => onClick(id, () => {
    gradient = type;
    markActive(GRADIENTS, id);
    writeGradient();
  }));
  byId('prop-grad-angle').addEventListener('input', writeGradient);

  // ── Stroke ──

  /** A center stroke has no CSS, so the choice goes back to what it was. */
  function refuseCenterStroke(): boolean {
    const position = byId('prop-stroke-position');
    if (position.value !== 'center') return false;
    position.value = position.dataset.prev || 'inside';
    options.toast('info', 'A center stroke has no CSS equivalent.');
    return true;
  }

  /** An outside stroke is an outline, which is written whole. An inside one is a border, written by `inside`. */
  function writeStroke(inside: (source: string) => void): void {
    const element = selected();
    if (!element || refuseCenterStroke()) return;
    if (byId('prop-stroke-position').value !== 'outside') { inside(element.source); return; }
    const style = byId('prop-border-style').value;
    const outline = [
      formatCssLength(byId('prop-border-width').value || '1'),
      style && style !== 'none' ? style : 'solid',
      byId('prop-border-color').value || '#000000',
    ].join(' ');
    editClasses(element.source, { outline, borderWidth: '', borderStyle: '' });
  }

  onChange('prop-border-width', field => writeStroke(() => edit({ type: 'class', property: 'borderWidth', value: formatCssLength(field.value) })));
  onChange('prop-border-style', field => writeStroke(() => edit({ type: 'class', property: 'borderStyle', value: field.value })));
  onChange('prop-stroke-position', field => {
    if (!selected() || refuseCenterStroke()) return;
    field.dataset.prev = field.value;
    writeStroke(source => editClasses(source, {
      outline: '',
      borderWidth: formatCssLength(byId('prop-border-width').value),
      borderStyle: byId('prop-border-style').value,
      borderColor: byId('prop-border-color').value || '#000000',
    }));
  });

  // ── Colors ──

  function writeGradientColors(start: string, end: string): void {
    const element = selected();
    if (element) editStyles(element.source, gradientOf(start, end));
  }

  function paintPage(color: string): void {
    const wrapper = options.home().parentElement;
    if (wrapper) wrapper.style.backgroundColor = color;
  }

  /** Each color: its swatch, its hex field, and the style it writes or what it does instead. */
  const colors: [swatchId: string, hexInputId: string, target: string | ((color: string) => void)][] = [
    ['color-swatch-text', 'prop-color-hex', 'color'],
    ['color-swatch-bg', 'prop-bg-hex', 'backgroundColor'],
    ['color-swatch-border', 'prop-border-color', borderColor => writeStroke(source => editStyles(source, { borderColor }))],
    ['color-swatch-grad-start', 'prop-grad-start-hex', color => writeGradientColors(color, byId('prop-grad-end-hex').value)],
    ['color-swatch-grad-end', 'prop-grad-end-hex', color => writeGradientColors(byId('prop-grad-start-hex').value, color)],
    ['color-swatch-page', 'prop-page-bg-hex', paintPage],
  ];
  colors.forEach(([swatchId, hexInputId, target]) => {
    // The popup is Glide's own: opening the system color dialog from a script blocks Chrome's event loop and crashes the browser.
    onClick(swatchId, () => popup.openColorPopup(byId(swatchId), typeof target === 'string'
      ? { swatchId, hexInputId, styleProp: target } : { swatchId, hexInputId, styleProp: null, onSelect: target }));
    onChange(hexInputId, field => {
      const hex = field.value.trim();
      if (!/^#[0-9a-fA-F]{3,6}$/.test(hex)) return;
      paint(swatchId, hex);
      const element = selected();
      if (typeof target !== 'string') target(hex);
      else if (element) editStyles(element.source, { [target]: hex });
    });
  });

  onClick('btn-toggle-page-visibility', () => {
    pageShown = !pageShown;
    paintPage(pageShown ? byId('prop-page-bg-hex').value || '#1E1E1E' : 'transparent');
    const button = byId('btn-toggle-page-visibility');
    button.innerHTML = `<i data-lucide="${pageShown ? 'eye' : 'eye-off'}" style="width: 14px; height: 14px;"></i>`;
    options.icons.hydrate(button);
  });

  // ── Position and size ──

  ([['prop-x', 'x', 'left'], ['prop-y', 'y', 'top']] as const).forEach(([id, axis, property]) => {
    onChange(id, field => {
      const element = selected(), rect = options.rect();
      const value = parseFloat(field.value);
      if (!element || !rect || !Number.isFinite(value)) return;
      const next = Math.round(value);
      const distance = Math.round(value - Math.round(rect[axis] || 0));
      if (element.workspaceId) {
        rect[axis] = next;
        options.editDrawn(element.source, { type: 'workspace-position', x: Math.round(rect.x || 0), y: Math.round(rect.y || 0) });
        return;
      }
      if (!distance) return;
      const styles = options.styles();
      const offset = Math.round((parseFloat(styles?.[property] ?? '') || 0) + distance) + 'px';
      rect[axis] = next;
      if (styles) styles[property] = offset;
      options.move(element.source, { [property]: offset });
    });
    byId(id).addEventListener('keydown', event => {
      if (event.key !== 'Enter') return;
      event.preventDefault();
      byId(id).blur();
    });
  });

  ([['prop-w', 'width', 'prop-h', 'height'], ['prop-h', 'height', 'prop-w', 'width']] as const).forEach(([id, side, otherId, other]) => {
    onChange(id, field => {
      const element = selected(), rect = options.rect();
      const value = parseFloat(field.value);
      if (!element || isNaN(value)) return;
      const ratio = aspectLocked && rect?.width && rect.height ? rect[other]! / rect[side]! : 0;
      if (element.workspaceId) {
        if (value < 1 || value > 10000) {
          if (rect?.[side]) field.value = String(Math.round(rect[side]));
          return;
        }
        const size: Partial<Record<Side, number>> = { [side]: Math.round(value) };
        if (ratio) size[other] = Math.max(1, Math.min(10000, Math.round(size[side]! * ratio)));
        showBox(size);
        if (rect) Object.assign(rect, size);
        options.resizeDrawn(element.source, size);
        return;
      }
      if (!ratio) { editStyles(element.source, { [side]: value + 'px' }); return; }
      const paired = Math.round(value * ratio);
      byId(otherId).value = String(paired);
      editStyles(element.source, side === 'width' ? { width: value + 'px', height: paired + 'px' } : { width: paired + 'px', height: value + 'px' });
    });
    onChange(`${id}-mode`, mode => {
      const element = selected();
      if (!element) return;
      const field = byId(id);
      field.disabled = mode.value === 'hug' || mode.value === 'fill';
      const size = mode.value === 'hug' ? 'fit-content' : mode.value === 'fill' ? '100%' : (field.value || 100) + 'px';
      editStyles(element.source, { [side]: size });
    });
  });

  onClick('btn-lock-aspect', () => {
    aspectLocked = !aspectLocked;
    byId('btn-lock-aspect').classList.toggle('active', aspectLocked);
    byId('btn-lock-aspect').style.color = aspectLocked ? 'var(--accent-color)' : '#b3b3b3';
  });

  onChange('prop-rotation', field => edit({ type: 'class', property: 'rotate', value: (field.value || '0') + 'deg' }));
  byId('prop-rotation').addEventListener('keydown', event => {
    // Shift and an arrow go to the next multiple of 15.
    if (!event.shiftKey || (event.key !== 'ArrowUp' && event.key !== 'ArrowDown')) return;
    event.preventDefault();
    const field = byId('prop-rotation');
    const degrees = parseFloat(field.value) || 0;
    field.value = String(15 * (event.key === 'ArrowUp' ? Math.ceil((degrees + 0.1) / 15) : Math.floor((degrees - 0.1) / 15)));
    field.dispatchEvent(new Event('change'));
  });

  (['h', 'v'] as const).forEach(axis => onClick(`btn-flip-${axis}`, () => {
    if (!selected()) return;
    flipped[axis] = !flipped[axis];
    byId(`btn-flip-${axis}`).classList.toggle('active', flipped[axis]);
    const value = `rotate(${byId('prop-rotation').value || 0}deg) scaleX(${flipped.h ? -1 : 1}) scaleY(${flipped.v ? -1 : 1})`;
    edit({ type: 'class', property: 'transform', value });
  }));

  Object.entries(EDGES).forEach(([id, property]) => onClick(id, () => edit({ type: 'class', property, value: '0px' })));
  Object.entries(CENTERS).forEach(([id, margins]) => onClick(id, () => {
    const element = selected();
    if (element) editClasses(element.source, Object.fromEntries(margins.map(margin => [margin, 'auto'])));
  }));

  // ── Layout, text and appearance ──

  onClick('btn-auto-layout', () => edit({ type: 'multi-class', value: { display: 'flex', flexDirection: 'column' } }));
  onClick('btn-remove-auto-layout', () => edit({ type: 'class', property: 'display', value: 'block' }));
  Object.entries({ flexDirection: DIRECTIONS, justifyContent: JUSTIFY, alignItems: ALIGN_ITEMS, textAlign: TEXT_ALIGN }).forEach(([property, group]) => {
    Object.entries(group).forEach(([id, value]) => onClick(id, () => {
      markActive(group, id);
      edit({ type: 'class', property, value });
    }));
  });
  Object.entries(LENGTHS).forEach(([id, property]) => onChange(id, field => {
    edit({ type: 'class', property, value: formatCssLength(field.value, property === 'lineHeight') });
  }));
  onChange('prop-font-family', field => edit({ type: 'class', property: 'fontFamily', value: field.value }));
  onChange('prop-font-weight', field => edit({ type: 'class', property: 'fontWeight', value: field.value }));
  onChange('prop-sides', field => edit({ type: 'attribute', property: 'data-sides', value: field.value || '3' }));
  onChange('prop-inner', field => edit({ type: 'attribute', property: 'data-inner', value: field.value || '0.4' }));

  const text = byId('prop-text-content');
  text.addEventListener('input', () => {
    countText();
    // An outside-frame object writes once, on change: it skips staging, and a write per keystroke would race the file digest.
    if (!selected()?.workspaceId) edit({ type: 'text', value: text.value });
  });
  text.addEventListener('change', () => {
    const element = selected();
    if (element?.workspaceId) options.editDrawn(element.source, { type: 'text', value: text.value });
  });
  // Enter ends the edit, as in the other fields; it must not write a line break into the source. Shift+Enter still adds one.
  text.addEventListener('keydown', event => {
    if (event.key === 'Enter' && !event.shiftKey && !event.isComposing) { event.preventDefault(); text.blur(); }
  });

  function writeOpacity(percent: string): void {
    const element = selected();
    if (element) editStyles(element.source, { opacity: String(Number(percent) / 100) });
  }
  byId('prop-opacity-slider').addEventListener('input', () => {
    const { value } = byId('prop-opacity-slider');
    byId('prop-opacity').value = value;
    writeOpacity(value);
  });
  onChange('prop-opacity', field => {
    byId('prop-opacity-slider').value = field.value;
    writeOpacity(field.value);
  });

  onClick('btn-visibility-toggle', () => {
    const element = selected(), styles = options.styles();
    if (!element || !styles) return;
    const hidden = styles.display === 'none';
    options.icons.setIcon(byId('icon-visibility'), hidden ? 'eye' : 'eye-off');
    // Showing removes the hiding, so the element keeps its own display (a flex frame stays flex).
    editStyles(element.source, { display: hidden ? '' : 'none' });
  });

  // ── Header and sections ──

  onChange('selected-tag-picker', picker => {
    // Show the tag the source has until the save re-renders it; a refused change leaves it as it was.
    if (options.retag(picker.value)) picker.value = picker.dataset.current || picker.value;
  });
  onClick('btn-jump-definition', () => {
    const { component } = byId('btn-jump-definition').dataset;
    if (component) options.openComponent(component);
  });

  document.querySelectorAll<HTMLElement>('.props-section').forEach(section => {
    const title = section.querySelector<HTMLElement>('.props-section-title');
    if (!title) return;
    const chevron = document.createElement('i');
    chevron.setAttribute('data-lucide', 'chevron-down');
    chevron.setAttribute('data-section-chevron', '1');
    chevron.style.cssText = 'width: 10px; height: 10px; transition: transform 0.15s; margin-left: auto;';
    title.style.cssText = 'display: flex; align-items: center; justify-content: space-between; cursor: pointer; user-select: none;';
    title.appendChild(chevron);
    title.addEventListener('click', event => {
      if ((event.target as Element).closest('button, select, input, [id^="btn-"]')) return;
      const content = ([...section.children] as HTMLElement[]).filter(child => child !== title);
      const collapsed = content[0]?.style.display === 'none';
      content.forEach(child => { child.style.display = collapsed ? '' : 'none'; });
      title.querySelector<HTMLElement>('[data-section-chevron]')!.style.transform = collapsed ? 'rotate(0deg)' : 'rotate(-90deg)';
    });
  });

  // ── What the panel shows ──

  function countText(): void { byId('prop-text-char-count').textContent = text.value.length + ' chars'; }

  /** A resize on the canvas shows its size as it goes, also in a field that has the focus. */
  function showBox(box: Box): void {
    const fields = { x: 'prop-x', y: 'prop-y', width: 'prop-w', height: 'prop-h' };
    Object.entries(box).forEach(([key, value]) => { byId(fields[key as keyof Box]).value = String(Math.round(value)); });
  }

  function showSize(rect: Box): void {
    show('prop-x', Math.round(rect.x || 0));
    show('prop-y', Math.round(rect.y || 0));
    show('prop-w', Math.round(rect.width || 0));
    show('prop-h', Math.round(rect.height || 0));
  }

  function showMode(id: string, mode: string): void {
    show(`${id}-mode`, mode);
    byId(id).disabled = mode !== 'fixed';
  }

  function showColor(hexInputId: string, swatchId: string, color: string): void {
    const hex = readColor(color);
    show(hexInputId, hex);
    paint(swatchId, hex);
  }

  function showBackground(styles: ElementStyles): void {
    const image = styles.backgroundImage || '', color = styles.backgroundColor;
    if (image.includes('gradient')) {
      showFill('gradient');
      gradient = image.includes('radial-gradient') ? 'radial' : 'linear';
      markValue(GRADIENTS, gradient);
      const angle = gradient === 'linear' && image.match(/(\d+)deg/);
      if (angle) show('prop-grad-angle', angle[1]);
      const colors = image.match(/(#[0-9a-fA-F]{3,8}|(?:rgba?|hsla?|oklch|oklab|lch|lab|color)\(.*?\))/g);
      if (colors && colors.length >= 2) {
        showColor('prop-grad-start-hex', 'color-swatch-grad-start', colors[0]);
        showColor('prop-grad-end-hex', 'color-swatch-grad-end', colors[1]);
      }
      paint('grad-preview', image);
    } else if (color && color !== 'rgba(0, 0, 0, 0)' && color !== 'transparent') {
      showColor('prop-bg-hex', 'color-swatch-bg', color);
      showFill('solid');
    } else {
      showFill('none');
    }
  }

  return {
    /** Nothing is selected: the panel shows the page's own properties. */
    clear(): void {
      display('no-selection-msg', 'flex');
      display('props-content', 'none');
      display('btn-jump-definition', 'none');
      byId('selected-tag').textContent = '';
    },

    /** Opens the panel for an element. A component has no styles to fill in, only this. */
    open(tagName: string | undefined): void {
      const element = selected();
      const parsed = element && options.parse(element.source);
      const tag = (tagName || '').toLowerCase();
      const retaggable = !!parsed && RETAG_TAGS.includes(tag);
      const isComponent = /^[A-Z]/.test(tagName || '');
      display('no-selection-msg', 'none');
      display('props-content', 'block');
      byId('props-content').classList.remove('is-workspace-object');
      byId('selected-tag').textContent = `<${tagName || '?'}>`;
      display('selected-tag', retaggable ? 'none' : '');
      display('selected-tag-picker', retaggable ? '' : 'none');
      if (retaggable) {
        const picker = byId('selected-tag-picker');
        picker.replaceChildren(...RETAG_TAGS.map(name => {
          const option = document.createElement('option');
          option.value = name;
          option.textContent = `<${name}>`;
          return option;
        }));
        picker.value = picker.dataset.current = tag;
      }
      // Extraction writes a function component, so only JSX and TSX files offer it.
      display('section-extract', retaggable && /\.[jt]sx?$/i.test(parsed.file) ? 'block' : 'none');
      display('btn-jump-definition', isComponent ? 'inline-flex' : 'none');
      if (isComponent) byId('btn-jump-definition').dataset.component = tagName;
      byId('selected-element-title-sidebar').textContent = TAG_NAMES[tag] || (tag ? tag[0].toUpperCase() + tag.slice(1) : 'Rectangle');
    },

    /** Fills the panel from what the page reports. A field being typed in keeps its text. */
    fill(styles: ElementStyles, rect: Box, content?: string | null): void {
      const hasText = content !== undefined && content !== null;
      display('section-content', hasText ? 'block' : 'none');
      if (hasText) {
        show('prop-text-content', content);
        byId('prop-text-char-count').textContent = content.length + ' chars';
        const family = styles.fontFamily ? styles.fontFamily.split(',')[0].replace(/['"]/g, '') : 'Inter';
        byId('prop-text-preview-label').textContent = `${parsePixels(styles.fontSize) || 12}px ${family}`;
      }

      showSize(rect);
      showMode('prop-w', sizeMode('width', styles));
      showMode('prop-h', sizeMode('height', styles));
      show('prop-rotation', rotationOf(styles.transform || ''));

      const isFlex = styles.display === 'flex' || styles.display === 'inline-flex';
      display('section-flex', isFlex ? 'block' : 'none');
      display('section-auto-layout', isFlex || styles.display === 'none' ? 'none' : 'block');
      if (isFlex) {
        markValue(DIRECTIONS, styles.flexDirection, 'flex-row');
        markValue(JUSTIFY, styles.justifyContent);
        markValue(ALIGN_ITEMS, styles.alignItems);
        show('prop-gap', parsePixels(styles.gap) || '');
        show('prop-row-gap', parsePixels(styles.rowGap) || '');
      }
      Object.entries(SPACING).forEach(([id, property]) => show(id, parsePixels(styles[property])));
      Object.entries(CORNERS).forEach(([id, property]) => show(id, parsePixels(styles[property]) || 0));

      if (styles.fontFamily) show('prop-font-family', styles.fontFamily);
      if (styles.fontSize) show('prop-font-size', parsePixels(styles.fontSize));
      if (styles.fontWeight) show('prop-font-weight', styles.fontWeight);
      if (styles.lineHeight) show('prop-line-height', formatComputedLineHeight(styles.lineHeight));
      if (styles.letterSpacing) show('prop-letter-spacing', parsePixels(styles.letterSpacing));
      markValue(TEXT_ALIGN, styles.textAlign, 'ta-left');
      if (styles.color) showColor('prop-color-hex', 'color-swatch-text', styles.color);
      showBackground(styles);

      if (styles.borderColor) showColor('prop-border-color', 'color-swatch-border', styles.borderColor);
      show('prop-border-width', parsePixels(styles.borderWidth) || 0);
      if (styles.borderStyle) show('prop-border-style', styles.borderStyle);
      const position = byId('prop-stroke-position');
      if (document.activeElement !== position) {
        const outside = styles.outlineStyle && styles.outlineStyle !== 'none' && styles.outlineWidth && styles.outlineWidth !== '0px';
        position.value = position.dataset.prev = outside ? 'outside' : 'inside';
      }

      // The field and the slider are one control: typing in either keeps both.
      const focused = document.activeElement?.id;
      if (focused !== 'prop-opacity' && focused !== 'prop-opacity-slider') {
        const opacity = Math.round(parseFloat(styles.opacity || '1') * 100);
        show('prop-opacity', opacity);
        show('prop-opacity-slider', opacity);
      }
      options.icons.setIcon(byId('icon-visibility'), styles.display === 'none' ? 'eye-off' : 'eye');

      display('section-shape', styles.shapeSides ? 'block' : 'none');
      if (styles.shapeSides) show('prop-sides', styles.shapeSides);
      display('shape-inner-row', styles.shapeInner ? '' : 'none');
      if (styles.shapeInner) show('prop-inner', styles.shapeInner);
      effects.show(styles);
    },

    /** An object drawn outside the frame has a position, a size and a text; it cannot hug or fill. */
    showDrawn(object: Pick<WorkspaceObject, 'x' | 'y' | Side | 'text'>): void {
      byId('props-content').classList.add('is-workspace-object');
      showSize(object);
      showMode('prop-w', 'fixed');
      showMode('prop-h', 'fixed');
      display('section-content', 'block');
      show('prop-text-content', object.text || '');
      countText();
    },
    showBox,

    /** A theme color picked in the popup. */
    pickToken: popup.selectThemeToken,
  };
}
