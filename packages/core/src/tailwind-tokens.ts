/**
 * Tailwind theme tokens — classify utility classes and map edited values back
 * to the project's own tokens. Pure functions; loading lives in tailwind-theme.ts.
 */

export interface TailwindTheme {
  version: 3 | 4 | null;
  /** Color token → resolved CSS value ('' when only the name is known). */
  colors: Map<string, string>;
  /** Color tokens the project defines, preferred over Tailwind's palette. */
  projectColors: Set<string>;
  /** `.dark` value of a token whose theme value is `var(--x)` or `hsl(var(--x))`. */
  darkColors?: Map<string, string>;
  /** Font-size token → CSS length. */
  fontSizes: Map<string, string>;
  /** Font-family token → CSS font stack. */
  fontFamilies: Map<string, string>;
  /** Font families the project defines, preferred over Tailwind's defaults. */
  projectFonts: Set<string>;
  /** Resolved v3 font-weight names: a colliding family utility sets both properties. */
  fontWeightTokens?: Set<string>;
  /** Spacing token → CSS length. */
  spacing: Map<string, string>;
  /** v4 spacing multiplier (e.g. '0.25rem'): `p-6` is 6 steps. */
  spacingStep?: string;
  /** Breakpoint name → CSS length, in ascending order. */
  breakpoints: Map<string, string>;
}

const PALETTE = ['slate', 'gray', 'zinc', 'neutral', 'stone', 'red', 'orange', 'amber', 'yellow', 'lime', 'green',
  'emerald', 'teal', 'cyan', 'sky', 'blue', 'indigo', 'violet', 'purple', 'fuchsia', 'pink', 'rose'];
const SHADES = ['50', '100', '200', '300', '400', '500', '600', '700', '800', '900', '950'];
const FONT_SIZES: [string, string][] = [['xs', '0.75rem'], ['sm', '0.875rem'], ['base', '1rem'], ['lg', '1.125rem'],
  ['xl', '1.25rem'], ['2xl', '1.5rem'], ['3xl', '1.875rem'], ['4xl', '2.25rem'], ['5xl', '3rem'], ['6xl', '3.75rem'],
  ['7xl', '4.5rem'], ['8xl', '6rem'], ['9xl', '8rem']];
export const FONT_WEIGHT_TOKENS = ['thin', 'extralight', 'light', 'normal', 'medium', 'semibold', 'bold', 'extrabold', 'black'];
const FONT_FAMILIES: [string, string][] = [
  ['sans', 'ui-sans-serif, system-ui, sans-serif'],
  ['serif', 'ui-serif, Georgia, serif'],
  ['mono', 'ui-monospace, monospace'],
];
// Keys shared by the v3 scale and v4 multiples, so either version accepts them.
const SPACING_STEPS = [0.5, 1, 1.5, 2, 2.5, 3, 3.5, 4, 5, 6, 7, 8, 9, 10, 11, 12, 14, 16, 20, 24, 28, 32, 36, 40,
  44, 48, 52, 56, 60, 64, 72, 80, 96];
const BREAKPOINTS: [string, string][] = [['sm', '40rem'], ['md', '48rem'], ['lg', '64rem'], ['xl', '80rem'], ['2xl', '96rem']];

/** Tailwind's default token names. Colors carry no values, so they classify but never match. */
export function defaultTailwindTheme(): TailwindTheme {
  const colors = new Map<string, string>([['inherit', ''], ['current', ''], ['transparent', 'transparent'],
    ['black', '#000'], ['white', '#fff']]);
  for (const family of PALETTE) for (const shade of SHADES) colors.set(`${family}-${shade}`, '');
  return {
    version: null,
    colors,
    projectColors: new Set(),
    fontSizes: new Map(FONT_SIZES),
    fontFamilies: new Map(FONT_FAMILIES),
    projectFonts: new Set(),
    spacing: new Map([['0', '0px'], ['px', '1px'], ...SPACING_STEPS.map(step => [String(step), `${step * 0.25}rem`] as [string, string])]),
    breakpoints: new Map(BREAKPOINTS),
  };
}

export interface RGBA { r: number; g: number; b: number; a: number }

// All 148 CSS Color 4 named colors plus `transparent`.
const NAMED_COLORS: Record<string, string> = {
  aliceblue: '#f0f8ff', antiquewhite: '#faebd7', aqua: '#00ffff', aquamarine: '#7fffd4',
  azure: '#f0ffff', beige: '#f5f5dc', bisque: '#ffe4c4', black: '#000000',
  blanchedalmond: '#ffebcd', blue: '#0000ff', blueviolet: '#8a2be2', brown: '#a52a2a',
  burlywood: '#deb887', cadetblue: '#5f9ea0', chartreuse: '#7fff00', chocolate: '#d2691e',
  coral: '#ff7f50', cornflowerblue: '#6495ed', cornsilk: '#fff8dc', crimson: '#dc143c',
  cyan: '#00ffff', darkblue: '#00008b', darkcyan: '#008b8b', darkgoldenrod: '#b8860b',
  darkgray: '#a9a9a9', darkgreen: '#006400', darkgrey: '#a9a9a9', darkkhaki: '#bdb76b',
  darkmagenta: '#8b008b', darkolivegreen: '#556b2f', darkorange: '#ff8c00', darkorchid: '#9932cc',
  darkred: '#8b0000', darksalmon: '#e9967a', darkseagreen: '#8fbc8f', darkslateblue: '#483d8b',
  darkslategray: '#2f4f4f', darkslategrey: '#2f4f4f', darkturquoise: '#00ced1', darkviolet: '#9400d3',
  deeppink: '#ff1493', deepskyblue: '#00bfff', dimgray: '#696969', dimgrey: '#696969',
  dodgerblue: '#1e90ff', firebrick: '#b22222', floralwhite: '#fffaf0', forestgreen: '#228b22',
  fuchsia: '#ff00ff', gainsboro: '#dcdcdc', ghostwhite: '#f8f8ff', gold: '#ffd700',
  goldenrod: '#daa520', gray: '#808080', green: '#008000', greenyellow: '#adff2f',
  grey: '#808080', honeydew: '#f0fff0', hotpink: '#ff69b4', indianred: '#cd5c5c',
  indigo: '#4b0082', ivory: '#fffff0', khaki: '#f0e68c', lavender: '#e6e6fa',
  lavenderblush: '#fff0f5', lawngreen: '#7cfc00', lemonchiffon: '#fffacd', lightblue: '#add8e6',
  lightcoral: '#f08080', lightcyan: '#e0ffff', lightgoldenrodyellow: '#fafad2', lightgray: '#d3d3d3',
  lightgreen: '#90ee90', lightgrey: '#d3d3d3', lightpink: '#ffb6c1', lightsalmon: '#ffa07a',
  lightseagreen: '#20b2aa', lightskyblue: '#87cefa', lightslategray: '#778899', lightslategrey: '#778899',
  lightsteelblue: '#b0c4de', lightyellow: '#ffffe0', lime: '#00ff00', limegreen: '#32cd32',
  linen: '#faf0e6', magenta: '#ff00ff', maroon: '#800000', mediumaquamarine: '#66cdaa',
  mediumblue: '#0000cd', mediumorchid: '#ba55d3', mediumpurple: '#9370db', mediumseagreen: '#3cb371',
  mediumslateblue: '#7b68ee', mediumspringgreen: '#00fa9a', mediumturquoise: '#48d1cc', mediumvioletred: '#c71585',
  midnightblue: '#191970', mintcream: '#f5fffa', mistyrose: '#ffe4e1', moccasin: '#ffe4b5',
  navajowhite: '#ffdead', navy: '#000080', oldlace: '#fdf5e6', olive: '#808000',
  olivedrab: '#6b8e23', orange: '#ffa500', orangered: '#ff4500', orchid: '#da70d6',
  palegoldenrod: '#eee8aa', palegreen: '#98fb98', paleturquoise: '#afeeee', palevioletred: '#db7093',
  papayawhip: '#ffefd5', peachpuff: '#ffdab9', peru: '#cd853f', pink: '#ffc0cb',
  plum: '#dda0dd', powderblue: '#b0e0e6', purple: '#800080', rebeccapurple: '#663399',
  red: '#ff0000', rosybrown: '#bc8f8f', royalblue: '#4169e1', saddlebrown: '#8b4513',
  salmon: '#fa8072', sandybrown: '#f4a460', seagreen: '#2e8b57', seashell: '#fff5ee',
  sienna: '#a0522d', silver: '#c0c0c0', skyblue: '#87ceeb', slateblue: '#6a5acd',
  slategray: '#708090', slategrey: '#708090', snow: '#fffafa', springgreen: '#00ff7f',
  steelblue: '#4682b4', tan: '#d2b48c', teal: '#008080', thistle: '#d8bfd8',
  tomato: '#ff6347', transparent: '#00000000', turquoise: '#40e0d0', violet: '#ee82ee',
  wheat: '#f5deb3', white: '#ffffff', whitesmoke: '#f5f5f5', yellow: '#ffff00',
  yellowgreen: '#9acd32',
};

function channel(raw: string, scale: number): number {
  if (raw === 'none') return 0;
  return raw.endsWith('%') ? parseFloat(raw) / 100 * scale : parseFloat(raw);
}

function alpha(raw?: string): number {
  if (raw === undefined || raw === 'none') return 1;
  return raw.endsWith('%') ? parseFloat(raw) / 100 : parseFloat(raw);
}

function linearToSrgb(x: number): number {
  const v = x <= 0.0031308 ? 12.92 * x : 1.055 * Math.pow(x, 1 / 2.4) - 0.055;
  return Math.round(Math.min(1, Math.max(0, v)) * 255);
}

function srgbToLinear(c: number): number {
  const sign = c < 0 ? -1 : 1;
  const abs = Math.abs(c);
  return abs <= 0.04045 ? c / 12.92 : sign * Math.pow((abs + 0.055) / 1.055, 2.4);
}

const CSS_NUMBER = /^[+-]?(?:\d+(?:\.\d+)?|\.\d+)(?:e[+-]?\d+)?$/;
const CSS_ANGLE = /^([+-]?(?:\d+(?:\.\d+)?|\.\d+)(?:e[+-]?\d+)?)(deg|rad|grad|turn)?$/;

/** A CSS hue in degrees: unitless, deg, rad, grad, turn, or `none`; null on other units or non-finite values. */
function angle(raw: string): number | null {
  if (raw === 'none') return 0;
  const match = raw.match(CSS_ANGLE);
  if (!match) return null;
  const n = Number(match[1]);
  const degrees = match[2] === 'rad' ? n * 180 / Math.PI
    : match[2] === 'grad' ? n * 0.9
    : match[2] === 'turn' ? n * 360
    : n;
  return Number.isFinite(degrees) ? degrees : null;
}

function normalizeHue(degrees: number): number {
  return ((degrees % 360) + 360) % 360;
}

function oklabToRgb(rawL: number, A: number, B: number): [number, number, number] | null {
  const L = Math.min(1, Math.max(0, rawL));
  const l = (L + 0.3963377774 * A + 0.2158037573 * B) ** 3;
  const m = (L - 0.1055613458 * A - 0.0638541728 * B) ** 3;
  const s = (L - 0.0894841775 * A - 1.2914855480 * B) ** 3;
  if (!Number.isFinite(l) || !Number.isFinite(m) || !Number.isFinite(s)) return null;
  if (L === 0) return [0, 0, 0];
  if (L === 1) return [255, 255, 255];
  return [
    linearToSrgb(4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s),
    linearToSrgb(-1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s),
    linearToSrgb(-0.0041960863 * l - 0.7034186147 * m + 1.7076147010 * s),
  ];
}

function parseNumericComponent(raw: string, percentScale: number): number | null {
  if (raw === 'none') return 0;
  const isPercent = raw.endsWith('%');
  const numStr = isPercent ? raw.slice(0, -1) : raw;
  if (!CSS_NUMBER.test(numStr)) return null;
  const n = Number(numStr);
  const scaled = isPercent ? n / 100 * percentScale : n;
  return Number.isFinite(scaled) ? scaled : null;
}

function labToRgb(rawL: number, a: number, b: number): [number, number, number] | null {
  const L = Math.min(100, Math.max(0, rawL));
  const kappa = 24389 / 27;
  const epsilon = 216 / 24389;
  const f1 = (L + 16) / 116;
  const f0 = a / 500 + f1;
  const f2 = f1 - b / 200;
  const f0Cube = f0 ** 3;
  const f2Cube = f2 ** 3;
  if (!Number.isFinite(f0Cube) || !Number.isFinite(f2Cube)) return null;
  const x = f0Cube > epsilon ? f0Cube : (116 * f0 - 16) / kappa;
  const y = L > kappa * epsilon ? f1 ** 3 : L / kappa;
  const z = f2Cube > epsilon ? f2Cube : (116 * f2 - 16) / kappa;
  const X50 = x * (0.3457 / 0.3585);
  const Y50 = y;
  const Z50 = z * ((1 - 0.3457 - 0.3585) / 0.3585);
  // Bradford chromatic adaptation: D50 -> D65
  const X65 = 0.9554734527042182 * X50 - 0.023098536874261423 * Y50 + 0.0632593086610217 * Z50;
  const Y65 = -0.028369706963208136 * X50 + 1.0099954580058226 * Y50 + 0.021041398966943008 * Z50;
  const Z65 = 0.012314001688319899 * X50 - 0.020507696433477912 * Y50 + 1.3303659366080753 * Z50;
  const lr = 3.2409699419045213 * X65 - 1.5373831775700935 * Y65 - 0.4986107602930033 * Z65;
  const lg = -0.9692436362808798 * X65 + 1.8759675015077206 * Y65 + 0.0415550574071756 * Z65;
  const lb = 0.0556300796969936 * X65 - 0.2039769588889766 * Y65 + 1.0569715142428786 * Z65;
  if (!Number.isFinite(lr) || !Number.isFinite(lg) || !Number.isFinite(lb)) return null;
  return [linearToSrgb(lr), linearToSrgb(lg), linearToSrgb(lb)];
}

const LAB_SPACES = {
  lab: { lScale: 100, c1Scale: 125, polar: false, toRgb: labToRgb },
  lch: { lScale: 100, c1Scale: 150, polar: true, toRgb: labToRgb },
  oklab: { lScale: 1, c1Scale: 0.4, polar: false, toRgb: oklabToRgb },
  oklch: { lScale: 1, c1Scale: 0.4, polar: true, toRgb: oklabToRgb },
} as const;

function parseCss4Body(body: string): { channels: string[]; a: number } | null {
  if (body.includes(',')) return null;
  const parts = body.split('/');
  if (parts.length > 2) return null;
  const channels = trimCssWhitespace(parts[0]).split(/[ \t\n\r\f]+/);
  let a = 1;
  if (parts.length === 2) {
    const parsed = parseNumericComponent(trimCssWhitespace(parts[1]), 1);
    if (parsed === null) return null;
    a = Math.min(1, Math.max(0, parsed));
  }
  return { channels, a };
}

function parseLabSpace(fn: keyof typeof LAB_SPACES, body: string): RGBA | null {
  const parsed = parseCss4Body(body);
  if (!parsed || parsed.channels.length !== 3) return null;
  const space = LAB_SPACES[fn];
  const L = parseNumericComponent(parsed.channels[0], space.lScale);
  const c1 = parseNumericComponent(parsed.channels[1], space.c1Scale);
  if (L === null || c1 === null) return null;
  let cA = c1;
  let cB: number;
  if (space.polar) {
    const hue = angle(parsed.channels[2]);
    if (hue === null) return null;
    const C = Math.max(0, c1);
    const rad = normalizeHue(hue) * Math.PI / 180;
    cA = C * Math.cos(rad);
    cB = C * Math.sin(rad);
  } else {
    const parsedB = parseNumericComponent(parsed.channels[2], space.c1Scale);
    if (parsedB === null) return null;
    cB = parsedB;
  }
  const rgb = space.toRgb(L, cA, cB);
  if (!rgb) return null;
  const [r, g, b] = rgb;
  return { r, g, b, a: parsed.a };
}

function hslToRgb(hue: number, s: number, l: number): [number, number, number] {
  const h = normalizeHue(hue);
  const k = (n: number) => (n + h / 30) % 12;
  const f = (n: number) => l - s * Math.min(l, 1 - l) * Math.max(-1, Math.min(k(n) - 3, 9 - k(n), 1));
  return [f(0), f(8), f(4)];
}

function trimCssWhitespace(value: string): string {
  const whitespace = ' \t\n\r\f';
  let start = 0;
  let end = value.length;
  while (start < end && whitespace.includes(value[start])) start++;
  while (end > start && whitespace.includes(value[end - 1])) end--;
  return value.slice(start, end);
}

function parseHwbOrColor(fn: 'hwb' | 'color', body: string): RGBA | null {
  const parsed = parseCss4Body(body);
  if (!parsed) return null;
  const { channels, a } = parsed;
  const colorSpace = fn === 'color' ? channels.shift() : undefined;
  if (fn === 'color' && colorSpace !== 'srgb' && colorSpace !== 'srgb-linear' && colorSpace !== 'display-p3') {
    return null;
  }
  if (channels.length !== 3) return null;

  const clamp = (n: number) => Math.min(1, Math.max(0, n));
  if (fn === 'hwb') {
    const [h, w, b] = channels;
    if ([w, b].some(raw => raw !== 'none' && !raw.endsWith('%'))) return null;
    const hue = angle(h);
    const white = parseNumericComponent(w, 1);
    const black = parseNumericComponent(b, 1);
    if (hue === null || white === null || black === null) return null;
    const sum = white + black;
    const rgb = sum >= 1
      ? [white / sum, white / sum, white / sum]
      : hslToRgb(hue, 1, 0.5).map(v => v * (1 - black) + (1 - v) * white);
    const [r, g, bOut] = rgb.map(v => Math.round(clamp(v) * 255));
    return { r, g, b: bOut, a };
  }

  const c0 = parseNumericComponent(channels[0], 1);
  const c1 = parseNumericComponent(channels[1], 1);
  const c2 = parseNumericComponent(channels[2], 1);
  if (c0 === null || c1 === null || c2 === null) return null;

  if (colorSpace === 'srgb-linear') {
    return { r: linearToSrgb(c0), g: linearToSrgb(c1), b: linearToSrgb(c2), a };
  }
  if (colorSpace === 'display-p3') {
    const lr = srgbToLinear(c0);
    const lg = srgbToLinear(c1);
    const lb = srgbToLinear(c2);
    if (!Number.isFinite(lr) || !Number.isFinite(lg) || !Number.isFinite(lb)) return null;
    return {
      r: linearToSrgb(1.2249401762805586 * lr - 0.2249401762805586 * lg),
      g: linearToSrgb(-0.04205695470968816 * lr + 1.0420569547096882 * lg),
      b: linearToSrgb(-0.01963755459033443 * lr - 0.07863604555079434 * lg + 1.0982736001411288 * lb),
      a,
    };
  }

  const [r, g, b] = [c0, c1, c2].map(v => Math.round(clamp(v) * 255));
  return { r, g, b, a };
}

/** Parse the CSS color forms Tailwind themes use, including lab(), lch(), oklab(), oklch(), hwb(), and color(). */
export function parseColor(input: string): RGBA | null {
  const value = trimCssWhitespace(input).toLowerCase();
  if (Object.hasOwn(NAMED_COLORS, value)) return parseColor(NAMED_COLORS[value]);
  const hex = value.match(/^#([0-9a-f]{3,8})$/);
  if (hex) {
    let digits = hex[1];
    if (digits.length === 3 || digits.length === 4) digits = [...digits].map(d => d + d).join('');
    if (digits.length !== 6 && digits.length !== 8) return null;
    const n = (i: number) => parseInt(digits.slice(i, i + 2), 16);
    return { r: n(0), g: n(2), b: n(4), a: digits.length === 8 ? Math.round(n(6) / 255 * 100) / 100 : 1 };
  }
  const fn = value.match(/^(rgba?|hsla?|oklch|oklab|lch|lab|hwb|color)\(([^()]*)\)$/);
  if (!fn) return null;
  if (fn[1] === 'oklab' || fn[1] === 'oklch' || fn[1] === 'lab' || fn[1] === 'lch') return parseLabSpace(fn[1], fn[2]);
  if (fn[1] === 'hwb' || fn[1] === 'color') return parseHwbOrColor(fn[1], fn[2]);
  const parts = fn[2].replace(/,/g, ' ').replace(/\//g, ' / ').split(/\s+/).filter(Boolean);
  const slash = parts.indexOf('/');
  const [c1, c2, c3, legacyAlpha] = slash >= 0 ? parts.slice(0, slash) : parts;
  const a = alpha(slash >= 0 ? parts[slash + 1] : legacyAlpha);
  if ([c1, c2, c3].some(part => part === undefined || Number.isNaN(parseFloat(part === 'none' ? '0' : part)))) return null;
  const num = (part: string) => parseFloat(part === 'none' ? '0' : part);
  if (fn[1].startsWith('rgb')) {
    const [r, g, b] = [c1, c2, c3].map(part => Math.round(channel(part, 255)));
    return { r, g, b, a };
  }
  const hue = angle(c1);
  if (hue === null) return null;
  const [r, g, b] = hslToRgb(hue, num(c2) / 100, num(c3) / 100).map(v => Math.round(v * 255));
  return { r, g, b, a };
}

/** `var(--x)` or `hsl(var(--x))`, including shadcn's `<alpha-value>` form. */
export function colorVariableRef(value: string): { variable: string; channels: boolean; hasAlphaSlot: boolean } | null {
  const text = value.trim();
  const plain = text.match(/^var\(\s*(--[A-Za-z0-9-]+)\s*\)$/);
  if (plain) return { variable: plain[1], channels: false, hasAlphaSlot: false };
  const hsl = text.match(/^hsl\(\s*var\(\s*(--[A-Za-z0-9-]+)\s*\)(\s*\/\s*<alpha-value>)?\s*\)$/);
  if (hsl) return { variable: hsl[1], channels: true, hasAlphaSlot: !!hsl[2] };
  return null;
}

/** px for px/rem/em lengths (16px root) and bare numbers; null otherwise. */
export function lengthToPx(input: string | number): number | null {
  if (typeof input === 'number') return Number.isFinite(input) ? input : null;
  const match = input.trim().match(/^(-?\d*\.?\d+)(px|rem|em)?$/);
  if (!match) return null;
  const n = parseFloat(match[1]);
  return match[2] === 'rem' || match[2] === 'em' ? n * 16 : n;
}

/** Strip a trailing `/opacity` or `/line-height` modifier outside brackets. */
function baseValue(suffix: string): string {
  const slash = suffix.lastIndexOf('/');
  return slash > 0 && !suffix.slice(slash).includes(']') && !suffix.slice(slash).includes(')') ? suffix.slice(0, slash) : suffix;
}

function arbitrary(suffix: string): string | null {
  const match = suffix.match(/^\[(.*)\]$/) || suffix.match(/^\((.*)\)$/);
  return match ? match[1] : null;
}

const COLOR_FUNCTION = /^(#|rgba?\(|hsla?\(|oklch\(|oklab\(|lab\(|lch\(|hwb\(|color\(|color-mix\()/;

/** Is this utility value (the part after `text-`, `bg-`, …) a color? */
export function isColorValue(suffix: string, theme: TailwindTheme): boolean {
  const value = baseValue(suffix);
  const inner = arbitrary(value);
  if (inner === null) return theme.colors.has(value);
  if (inner.startsWith('color:')) return true;
  if (/^[a-z-]+:/.test(inner)) return false;
  return COLOR_FUNCTION.test(inner) || Object.hasOwn(NAMED_COLORS, inner);
}

/** Is this `text-*` value a font size? */
export function isFontSizeValue(suffix: string, theme: TailwindTheme): boolean {
  const value = baseValue(suffix);
  const inner = arbitrary(value);
  if (inner === null) return theme.fontSizes.has(value);
  if (inner.startsWith('length:') || inner.startsWith('size:')) return true;
  if (/^[a-z-]+:/.test(inner)) return false;
  return lengthToPx(inner) !== null || /^(clamp|min|max|calc)\(/.test(inner);
}

const GENERIC_FONT_FAMILIES = new Set([
  'serif', 'sans-serif', 'monospace', 'cursive', 'fantasy', 'system-ui', 'ui-serif',
  'ui-sans-serif', 'ui-monospace', 'ui-rounded', 'math', 'emoji', 'fangsong',
]);
const CSS_WIDE_KEYWORDS = new Set(['inherit', 'initial', 'unset', 'revert', 'revert-layer']);
// Escapes and ordinary characters are disjoint, as in the stack scanner.
const QUOTED_FONT_NAME = /^(["'])(?:\\.|(?!\1)[^\\\r\n\u2028\u2029])+\1$/u;
const FONT_IDENTIFIER = /^[\p{L}_-][\p{L}\p{N}\p{M}_-]*(?:\s+[\p{L}_-][\p{L}\p{N}\p{M}_-]*)*$/u;
// Walk nested calls with one cursor. Only var() is legal here; a fallback is
// a non-empty font value or stack, not an arbitrary CSS function.
function isFontVariable(value: string): boolean {
  if (!value.startsWith('var(')) return false;
  const opening = /var\(\s*--[\w-]+\s*/y;
  const space = /\s*/y;
  const literal = /(?:"(?:\\.|[^"\\\r\n])*"|'(?:\\.|[^'\\\r\n])*'|[\p{L}\p{N}\p{M}_-]+(?:\s+[\p{L}\p{N}\p{M}_-]+)*)/uy;
  let cursor = 0;
  function skipSpace() {
    space.lastIndex = cursor;
    space.exec(value);
    cursor = space.lastIndex;
  }
  function readVar(depth: number): boolean {
    if (depth === 32) return false;
    opening.lastIndex = cursor;
    if (!opening.exec(value)) return false;
    cursor = opening.lastIndex;
    while (value[cursor] === ',') {
      cursor++;
      skipSpace();
      if (value.startsWith('var(', cursor)) {
        if (!readVar(depth + 1)) return false;
      } else {
        literal.lastIndex = cursor;
        if (!literal.exec(value)) return false;
        cursor = literal.lastIndex;
      }
      skipSpace();
    }
    if (value[cursor] !== ')') return false;
    cursor++;
    return true;
  }
  return readVar(0) && cursor === value.length;
}

function fontStackParts(value: string): string[] | null {
  const parts: string[] = [];
  let start = 0;
  let depth = 0;
  let quote = '';
  for (let i = 0; i < value.length; i++) {
    const c = value[i];
    if (quote) {
      if (c === '\\') i++;
      else if (c === quote) quote = '';
    } else if (c === '"' || c === "'") quote = c;
    else if (c === '(') depth++;
    else if (c === ')') {
      if (--depth < 0) return null;
    } else if (c === ',' && depth === 0) {
      parts.push(value.slice(start, i).trim());
      start = i + 1;
    }
  }
  if (quote || depth) return null;
  parts.push(value.slice(start).trim());
  return parts.every(p => p && (QUOTED_FONT_NAME.test(p) || FONT_IDENTIFIER.test(p) || isFontVariable(p))) ? parts : null;
}

export function isV3FontFamilyWeightCollision(suffix: string, theme: TailwindTheme): boolean {
  return theme.version === 3 && theme.fontFamilies.has(suffix)
    && (FONT_WEIGHT_TOKENS.includes(suffix) || theme.fontWeightTokens?.has(suffix) === true);
}

/** Select a family, never a weight or an untyped CSS variable that Tailwind compiles as a weight. */
export function isFontFamilyValue(suffix: string, theme: TailwindTheme): boolean {
  if (isV3FontFamilyWeightCollision(suffix, theme)) return false;
  if (/^\((?:family-name|generic-name):--[\w-]+\)$/.test(suffix)) return theme.version !== 3;
  if (!suffix.startsWith('[') || !suffix.endsWith(']')) {
    // Tailwind v4 picks --font-<name> before --font-weight-<name>.
    return /^[\w-]+$/.test(suffix) && theme.fontFamilies.has(suffix)
      && (theme.version === 4 || !FONT_WEIGHT_TOKENS.includes(suffix));
  }
  const body = suffix.slice(1, -1);
  if (/^(?:family-name|generic-name):\S/.test(body)) return true;
  if (/^[a-z-]+:/i.test(body) || /^--/.test(body) || !Number.isNaN(Number(body))) return false;
  const parts = fontStackParts(body.replace(/(?<!\\)_/g, ' ').replace(/\\_/g, '_'));
  if (!parts) return false;
  if (/^var\(/i.test(body) && (theme.version !== 3 || parts.length === 1)) return false;
  return parts.every(p => QUOTED_FONT_NAME.test(p) || isFontVariable(p) || GENERIC_FONT_FAMILIES.has(p)
    || (FONT_IDENTIFIER.test(p) && Number.isNaN(Number(p)) && (theme.version === 4 || !/\s/.test(p))));
}

function normalizedFontStack(value: string): string[] | null {
  return fontStackParts(value)?.map(part => {
    if (isFontVariable(part)) return part;
    const quoted = part.startsWith('"') || part.startsWith("'");
    const name = (quoted ? part.slice(1, -1) : part.replace(/\s+/g, ' ')).toLowerCase();
    return quoted && (GENERIC_FONT_FAMILIES.has(name) || CSS_WIDE_KEYWORDS.has(name)) ? `"${name}"` : name;
  }) ?? null;
}

/** Match the full CSS stack, or the primary name when the input is just one family. */
export function fontFamilyToken(value: string, theme: TailwindTheme, preferred: string[] = []): string | null {
  const target = normalizedFontStack(value);
  if (!target) return null;
  for (const token of new Set([...preferred, ...theme.projectFonts, ...theme.fontFamilies.keys()])) {
    if (!/^[\w-]+$/.test(token) || !isFontFamilyValue(token, theme)) continue;
    const candidate = normalizedFontStack(theme.fontFamilies.get(token) ?? '');
    if (candidate && (target.length === 1 ? candidate[0] === target[0]
      : target.length === candidate.length && target.every((part, i) => part === candidate[i]))) return token;
  }
  return null;
}

/** Escape a CSS font stack for a hinted arbitrary utility, or decline unsupported syntax. */
export function fontFamilyArbitrary(value: string): string | null {
  if (/[\r\n;{}<>\[\]`\\]/.test(value)) return null;
  return fontStackParts(value)?.join(',').replace(/_/g, '\\_').replace(/\s/g, '_') ?? null;
}

/** Resolved px value of a spacing token, if the theme defines it. */
export function spacingTokenPx(token: string, theme: TailwindTheme): number | null {
  const defined = theme.spacing.get(token);
  if (defined !== undefined) return lengthToPx(defined);
  const step = theme.spacingStep && lengthToPx(theme.spacingStep);
  return step && /^\d+(\.5)?$/.test(token) ? Number(token) * step : null;
}

/** The theme's spacing token for a px length, or null when none matches exactly. */
export function spacingToken(px: number, theme: TailwindTheme): string | null {
  for (const [token, value] of theme.spacing) if (lengthToPx(value) === px) return token;
  const step = theme.spacingStep && lengthToPx(theme.spacingStep);
  if (!step || px <= 0) return null;
  const steps = px / step;
  return Number.isInteger(steps * 2) ? String(steps) : null;
}

/** The theme's font-size token for a px length, or null. */
export function fontSizeToken(px: number, theme: TailwindTheme): string | null {
  for (const [token, value] of theme.fontSizes) if (lengthToPx(value) === px) return token;
  return null;
}

/**
 * The theme's color token for a CSS color, or null. Tokens already used in
 * this scope win, then project tokens, then Tailwind's palette. Exact matches
 * only, within one 8-bit channel step to absorb color-space rounding.
 */
export function colorToken(value: string, theme: TailwindTheme, preferred: string[] = []): string | null {
  const target = parseColor(value);
  if (!target) return null;
  const order = [...new Set([...preferred, ...theme.projectColors, ...theme.colors.keys()])];
  let withOpacity: string | null = null;
  for (const name of order) {
    const raw = theme.colors.get(name);
    const color = raw ? parseColor(raw) : null;
    if (!color || ['current', 'inherit'].includes(name)) continue;
    const sameRgb = Math.abs(color.r - target.r) <= 1 && Math.abs(color.g - target.g) <= 1 && Math.abs(color.b - target.b) <= 1;
    if (!sameRgb && !(color.a === 0 && target.a === 0)) continue;
    if (Math.abs(color.a - target.a) <= 0.01) return name;
    const percent = Math.round(target.a * 100);
    if (!withOpacity && color.a === 1 && Math.abs(percent - target.a * 100) < 0.01) withOpacity = `${name}/${percent}`;
  }
  return withOpacity;
}
