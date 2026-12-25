type EffectType = 'drop' | 'inner' | 'blur' | 'backdrop';

interface Effect {
  type: EffectType;
  x?: number;
  y?: number;
  blur?: number;
  spread?: number;
  color?: string;
}

interface EffectsOptions {
  dom: { list: HTMLElement; add: HTMLElement; remove: HTMLElement };
  selected(): { source: string } | null;
  toHex(color: string): string;
  /** Opens the color popup at the swatch, which it paints. `picked` gets each color the user tries. */
  pickColor(swatch: HTMLElement, picked: (hex: string) => void): void;
  /** Writes all the effects of the element at `source` at once. */
  commit(source: string, styles: Record<string, string>): void;
}

const EFFECT_NAMES: Record<EffectType, string> = {
  drop: 'Drop shadow', inner: 'Inner shadow', blur: 'Layer blur', backdrop: 'Background blur',
};
const isBlur = (type: string) => type === 'blur' || type === 'backdrop';

/** Splits a computed `box-shadow` at the commas between its shadows, not at the ones inside a color. */
function shadowLayers(value: string): string[] {
  const layers = [''];
  let depth = 0;
  for (const char of value) {
    if (char === ',' && !depth) { layers.push(''); continue; }
    if (char === '(') depth++;
    if (char === ')') depth--;
    layers[layers.length - 1] += char;
  }
  return layers;
}

function readShadows(value: string | undefined, toHex: (color: string) => string): Effect[] {
  if (!value || value === 'none') return [];
  return shadowLayers(value).map(layer => {
    const body = layer.replace(/\binset\b/g, ' ');
    const [x = 0, y = 0, blur = 0, spread = 0] = (body.match(/-?[\d.]+px/g) ?? []).map(parseFloat);
    const color = body.replace(/-?[\d.]+px/g, ' ').replace(/\s+/g, ' ').trim();
    return { type: /\binset\b/.test(layer) ? 'inner' : 'drop', x, y, blur, spread, color: toHex(color) };
  });
}

function readBlurs(value: string | undefined, type: EffectType): Effect[] {
  return [...(value ?? '').matchAll(/blur\((-?[\d.]+)px\)/g)].map(([, radius]) => ({ type, blur: parseFloat(radius) }));
}

/** The shadows and blurs of the selected element, one row each. A field writes when it commits, not on every key. */
export function createEffects(options: EffectsOptions) {
  const { list } = options.dom;
  /** The properties the element has a value for now. Taking away the last effect of one writes `none`. */
  let present = new Set<string>();

  function apply(): void {
    const element = options.selected();
    if (!element) return;
    const parts: Record<string, string[]> = { boxShadow: [], filter: [], backdropFilter: [] };
    list.querySelectorAll<HTMLElement>('.shadow-row').forEach(row => {
      const type = row.querySelector<HTMLSelectElement>('.effect-type')!.value;
      if (isBlur(type)) {
        const radius = row.querySelector<HTMLInputElement>('.effect-blur-px')!.value || '0';
        parts[type === 'blur' ? 'filter' : 'backdropFilter'].push(`blur(${radius}px)`);
        return;
      }
      const fallbacks = ['0', '4', '12', '0'];
      const lengths = [...row.querySelectorAll<HTMLInputElement>('input[data-effect="shadow"]')].map((input, index) => `${input.value || fallbacks[index]}px`);
      parts.boxShadow.push(`${type === 'inner' ? 'inset ' : ''}${lengths.join(' ')} ${row.dataset.shadowColor}`);
    });
    const styles: Record<string, string> = {};
    for (const [property, values] of Object.entries(parts)) {
      if (values.length || present.has(property)) styles[property] = values.join(property === 'boxShadow' ? ', ' : ' ') || 'none';
    }
    present = new Set(Object.keys(parts).filter(property => parts[property].length));
    if (Object.keys(styles).length) options.commit(element.source, styles);
  }

  function append(effect: Effect): void {
    const { type, x = 0, y = 4, blur = isBlur(type) ? 8 : 12, spread = 0, color = '#000000' } = effect;
    const row = document.createElement('div');
    row.className = 'shadow-row';
    row.dataset.shadowColor = color;
    const names = Object.entries(EFFECT_NAMES).map(([value, name]) => `<option value="${value}"${value === type ? ' selected' : ''}>${name}</option>`);
    row.innerHTML = `<select class="props-select effect-type" title="Effect" style="font-size:10px;width:108px;flex-shrink:0;">${names.join('')}</select>`
      + `<input data-effect="shadow" type="number" class="props-input" placeholder="X" value="${x}" style="width:36px;" title="X offset">`
      + `<input data-effect="shadow" type="number" class="props-input" placeholder="Y" value="${y}" style="width:36px;" title="Y offset">`
      + `<input data-effect="shadow" type="number" class="props-input" placeholder="Blur" value="${blur}" style="width:40px;" title="Blur">`
      + `<input data-effect="blur" type="number" class="props-input effect-blur-px" placeholder="Blur" value="${blur}" style="width:52px;display:none;" title="Blur radius">`
      + `<input data-effect="shadow" type="number" class="props-input" placeholder="Spread" value="${spread}" style="width:44px;" title="Spread">`
      + `<div data-effect="shadow" class="color-swatch shadow-swatch" style="width:22px;height:22px;flex-shrink:0;background:${color};cursor:pointer;"></div>`
      + '<button type="button" style="background:none;border:none;color:var(--danger);cursor:pointer;font-size:14px;" title="Delete">✕</button>';

    const select = row.querySelector<HTMLSelectElement>('.effect-type')!;
    const showFields = () => row.querySelectorAll<HTMLElement>('[data-effect]').forEach(field => {
      field.style.display = (field.dataset.effect === 'blur') === isBlur(select.value) ? '' : 'none';
    });
    showFields();
    select.addEventListener('change', () => { showFields(); apply(); });
    row.querySelectorAll('input').forEach(input => input.addEventListener('change', apply));
    const swatch = row.querySelector<HTMLElement>('.shadow-swatch')!;
    swatch.addEventListener('click', event => {
      event.stopPropagation();
      options.pickColor(swatch, hex => {
        row.dataset.shadowColor = hex;
        apply();
      });
    });
    row.querySelector('button')!.addEventListener('click', () => { row.remove(); apply(); });
    // A collapsed section hides its list; a row added to it shows.
    list.style.display = '';
    list.appendChild(row);
  }

  options.dom.add.addEventListener('click', event => {
    event.stopPropagation();
    append({ type: 'drop' });
    apply();
  });
  options.dom.remove.addEventListener('click', event => {
    event.stopPropagation();
    list.lastElementChild?.remove();
    apply();
  });

  return {
    /** Lists the effects of an element. A row being edited keeps the list as it is. */
    show(styles: Partial<Record<string, string>>): void {
      if (list.contains(document.activeElement)) return;
      const found: Record<string, Effect[]> = {
        boxShadow: readShadows(styles.boxShadow, options.toHex),
        filter: readBlurs(styles.filter, 'blur'),
        backdropFilter: readBlurs(styles.backdropFilter, 'backdrop'),
      };
      present = new Set(Object.keys(found).filter(property => found[property].length));
      list.replaceChildren();
      Object.values(found).flat().forEach(append);
    },
  };
}
