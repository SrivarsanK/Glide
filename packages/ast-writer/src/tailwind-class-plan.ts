import {
  checkTransitionName,
  colorToken,
  defaultTailwindTheme,
  FONT_WEIGHT_TOKENS,
  fontFamilyArbitrary,
  fontFamilyToken,
  fontSizeToken,
  isColorValue,
  isFontFamilyValue,
  isFontSizeValue,
  isV3FontFamilyWeightCollision,
  isValidAnimationClassList,
  lengthToPx,
  mutationVariants,
  spacingToken,
  spacingTokenPx,
  splitClassVariants,
  VIEW_TIMELINE_CLASS,
  type TailwindTheme,
} from '@srivarsank/core';
import { cssPropertyDag, type PropertyNode } from '@srivarsank/core';
export const DEFAULT_THEME = defaultTailwindTheme();

/** Map internal camelCase property names to DAG CSS property names. */
const PROPERTY_TO_DAG: Record<string, string> = {
  marginLeft: 'margin-left',
  marginRight: 'margin-right',
  marginTop: 'margin-top',
  marginBottom: 'margin-bottom',
  margin: 'margin',
  marginInline: 'margin-inline',
  marginBlock: 'margin-block',
  paddingLeft: 'padding-left',
  paddingRight: 'padding-right',
  paddingTop: 'padding-top',
  paddingBottom: 'padding-bottom',
  padding: 'padding',
  paddingInline: 'padding-inline',
  paddingBlock: 'padding-block',
  width: 'width',
  height: 'height',
  gap: 'gap',
  columnGap: 'column-gap',
  rowGap: 'row-gap',
  borderRadius: 'border-radius',
  borderTopLeftRadius: 'border-top-left-radius',
  borderTopRightRadius: 'border-top-right-radius',
  borderBottomRightRadius: 'border-bottom-right-radius',
  borderBottomLeftRadius: 'border-bottom-left-radius',
  borderWidth: 'border-width',
  borderTopWidth: 'border-top-width',
  borderRightWidth: 'border-right-width',
  borderBottomWidth: 'border-bottom-width',
  borderLeftWidth: 'border-left-width',
  borderColor: 'border-color',
  borderTopColor: 'border-top-color',
  borderRightColor: 'border-right-color',
  borderBottomColor: 'border-bottom-color',
  borderLeftColor: 'border-left-color',
  borderStyle: 'border-style',
  inset: 'inset',
  top: 'top',
  right: 'right',
  bottom: 'bottom',
  left: 'left',
  insetInline: 'inset-inline',
  insetBlock: 'inset-block',
};

/** Get the DAG property name for an internal property. */
function dagProperty(property: string): string {
  return PROPERTY_TO_DAG[property] ?? property.toLowerCase().replace(/([A-Z])/g, '-$1').toLowerCase();
}

/** Check if a class matches a property using the DAG. */
function matchesPropertyDag(c: string, property: string, theme: TailwindTheme = DEFAULT_THEME): boolean {
  const parts = splitClassVariants(c);
  const name = parts[parts.length - 1].replace(/^!|!$/g, '');
  const unsigned = name.replace(/^-/, '');

  const dagProp = dagProperty(property);
  const node = cssPropertyDag.getNode(dagProp);
  if (!node) return false;

  // Check if any of the property's prefixes match
  for (const prefix of node.prefixes ?? []) {
    if (unsigned.startsWith(prefix.replace('-', ''))) return true;
    if (name.startsWith(prefix)) return true;
  }

  // For properties without DAG node prefix matching, use original logic
  switch (property) {
    case 'display':
      return DISPLAY_NAMES.has(name) && name !== 'hidden';
    case 'transitionProperty':
      return name === 'transition' || (name.startsWith('transition-') && name !== 'transition-discrete' && name !== 'transition-normal');
    case 'transitionDuration':
      return name.startsWith('duration-');
    case 'transitionTimingFunction':
      return name.startsWith('ease-');
    case 'flexDirection':
      return name === 'flex-row' || name === 'flex-col';
    case 'flexWrap':
      return name === 'flex-wrap' || name === 'flex-nowrap' || name === 'flex-wrap-reverse';
    case 'overflow':
      return name.startsWith('overflow-') && OVERFLOW_KEYWORDS.has(name.slice(9));
    case 'zIndex':
      return name === 'z-auto' || /^z-\d+$/.test(unsigned) || /^z-\[.+\]$/.test(unsigned);
    case 'justifyContent':
      return name.startsWith('justify-') && !name.startsWith('justify-items-') && !name.startsWith('justify-self-');
    case 'alignItems':
      return name.startsWith('items-');
    case 'borderStyle':
      return ['border-solid', 'border-dashed', 'border-dotted', 'border-none'].includes(name);
    case 'position':
      return ['static', 'relative', 'absolute', 'fixed', 'sticky'].includes(name);
    case 'viewTransitionName':
      return name.startsWith('[view-transition-name:');
    case 'boxShadow':
      return SHADOW_SIZES.has(name)
        || INSET_SHADOW_SIZES.has(name)
        || name.startsWith('shadow-[')
        || name.startsWith('inset-shadow-[')
        || (name.startsWith('shadow-') && isColorValue(name.slice(7), theme))
        || (name.startsWith('inset-shadow-') && isColorValue(name.slice(13), theme));
    case 'filter':
      return name === 'blur' || name === 'filter' || name.startsWith('blur-') || name.startsWith('filter-');
    case 'backdropFilter':
      return name === 'backdrop-blur' || name === 'backdrop-filter' || name.startsWith('backdrop-blur-') || name.startsWith('backdrop-filter-');
    case 'rotate':
      return name.startsWith('rotate-') || unsigned.startsWith('rotate-');
    case 'outline':
      return name === 'outline' || name.startsWith('outline-');
    case 'animation':
      return name === VIEW_TIMELINE_CLASS || name.startsWith('animate-') || name.startsWith('glide-anim-');
    case 'fontSize':
      return name.startsWith('text-') && isFontSizeValue(name.slice(5), theme) && !isColorValue(name.slice(5), theme);
    case 'fontFamily':
      return name.startsWith('font-') && isFontFamilyValue(name.slice(5), theme);
    case 'fontWeight': {
      if (!name.startsWith('font-')) return false;
      const token = name.slice(5);
      return (FONT_WEIGHT_TOKENS.includes(token) && !theme.fontFamilies.has(token))
        || FONT_WEIGHT_ARBITRARY.test(name)
        || (theme.version === 4 && FONT_WEIGHT_V4_VAR.test(name));
    }
    case 'lineHeight':
      return name.startsWith('leading-');
    case 'letterSpacing':
      return unsigned.startsWith('tracking-');
    case 'textAlign':
      return ['text-left', 'text-center', 'text-right', 'text-justify', 'text-start', 'text-end'].includes(name);
    case 'color':
      return name.startsWith('text-') && isColorValue(name.slice(5), theme) && !isFontSizeValue(name.slice(5), theme);
    case 'backgroundColor':
      return name.startsWith('bg-') && isColorValue(name.slice(3), theme);
    case 'borderColor':
      return name.startsWith('border-') && isColorValue(name.slice(7), theme);
    case 'borderWidth':
      return name === 'border' || /^border-\d+$/.test(name) || /^border-\[(?:length:)?(?:0|\d*\.?\d+(?:px|rem|em))\]$/.test(name);
    default:
      return false;
  }
}
/** `display` values and their classes; `none` is `hidden`, which hide and show toggle separately. */
const DISPLAY_CLASSES: Record<string, string> = { block: 'block', 'inline-block': 'inline-block', inline: 'inline',
  flex: 'flex', 'inline-flex': 'inline-flex', grid: 'grid', 'inline-grid': 'inline-grid', contents: 'contents', none: 'hidden' };
const DISPLAY_NAMES = new Set(Object.values(DISPLAY_CLASSES));
/** `transition-property` values that have a class; others are arbitrary. */
const TRANSITIONS: Record<string, string> = { all: 'transition-all', none: 'transition-none', opacity: 'transition-opacity', transform: 'transition-transform' };
const EASINGS: Record<string, string> = { linear: 'ease-linear', 'ease-in': 'ease-in', 'ease-out': 'ease-out', 'ease-in-out': 'ease-in-out' };
const JUSTIFY_CONTENT: Record<string, string> = {
  'flex-start': 'start',
  'flex-end': 'end',
  'space-between': 'between',
  'space-around': 'around',
  'space-evenly': 'evenly',
};
const ALIGN_ITEMS: Record<string, string> = {
  'flex-start': 'start',
  'flex-end': 'end',
};
// Tailwind v3's duration scale; v4 accepts any whole number of milliseconds.
const DURATIONS = new Set([0, 75, 100, 150, 200, 300, 500, 700, 1000]);
const SPACING_PREFIXES: Record<string, string> = {
  marginLeft: 'ml-', marginRight: 'mr-', marginTop: 'mt-', marginBottom: 'mb-', margin: 'm-',
  paddingLeft: 'pl-', paddingRight: 'pr-', paddingTop: 'pt-', paddingBottom: 'pb-', padding: 'p-',
  paddingInline: 'px-', paddingBlock: 'py-', columnGap: 'gap-x-', width: 'w-', height: 'h-', gap: 'gap-', rowGap: 'gap-y-', marginInline: 'mx-', marginBlock: 'my-',
};
const COLOR_PREFIXES: Record<string, string> = { color: 'text-', backgroundColor: 'bg-', borderColor: 'border-' };
const OTHER_PREFIXES: Record<string, string> = {
  opacity: 'opacity-', borderRadius: 'rounded-', borderTopLeftRadius: 'rounded-tl-', borderTopRightRadius: 'rounded-tr-',
  borderBottomRightRadius: 'rounded-br-', borderBottomLeftRadius: 'rounded-bl-', borderWidth: 'border-',
  flexWrap: 'flex-', overflow: 'overflow-', zIndex: 'z-',
};
const TYPOGRAPHY_PREFIXES: Record<string, string> = {
  fontSize: 'text-', fontFamily: 'font-', fontWeight: 'font-', lineHeight: 'leading-', letterSpacing: 'tracking-',
};
const SHADOW_SIZES = new Set(['shadow', 'shadow-none', 'shadow-inner', 'shadow-2xs', 'shadow-xs', 'shadow-sm', 'shadow-md', 'shadow-lg', 'shadow-xl', 'shadow-2xl']);
const INSET_SHADOW_SIZES = new Set(['inset-shadow-none', 'inset-shadow-2xs', 'inset-shadow-xs', 'inset-shadow-sm']);
const FONT_WEIGHT_KEYWORDS = new Map<string, number>([['normal', 400], ['bold', 700]]);
const FONT_WEIGHT_ARBITRARY = /^font-(?:\[\d*\.?\d+\]|\[(?:number|weight):[^\]]+\]|\((?:number|weight):--[^)]+\))$/;
const FONT_WEIGHT_V4_VAR = /^font-(?:\[var\(--[^\]]+\)\]|\(--[^)]+\))$/;
const ROTATE_STEPS = new Set([0, 1, 2, 3, 6, 12, 45, 90, 180]);
const Z_INDEX_STEPS = new Set([0, 10, 20, 30, 40, 50]);
const OVERFLOW_KEYWORDS = new Set(['auto', 'hidden', 'clip', 'visible', 'scroll']);
const FLEX_WRAP_KEYWORDS = new Set(['wrap', 'nowrap', 'wrap-reverse']);
// v4 inserted an `xs` step and shifted the old names up. Bare `blur` is the v3 8px step only.
const BLUR_V3: Record<number, string> = { 0: 'none', 4: 'sm', 8: '', 12: 'md', 16: 'lg', 24: 'xl', 40: '2xl', 64: '3xl' };
const BLUR_V4: Record<number, string> = { 0: 'none', 4: 'xs', 8: 'sm', 12: 'md', 16: 'lg', 24: 'xl', 40: '2xl', 64: '3xl' };

export function refuseCenterStroke(property: string, value: unknown): void {
  if (property === 'strokeAlign' && String(value).trim() === 'center') {
    throw new Error('UNSUPPORTED_OPERATION: A center stroke has no CSS equivalent.');
  }
}

function blurUtility(clean: string, theme: TailwindTheme, backdrop: boolean): string {
  const prefix = backdrop ? 'backdrop-blur' : 'blur';
  if (clean === 'none') return prefix + '-none';
  const one = clean.match(/^blur\(([-\d.]+)px\)$/);
  const scale = theme.version === 4 ? BLUR_V4 : theme.version === 3 ? BLUR_V3 : null;
  if (one && scale && Object.prototype.hasOwnProperty.call(scale, Number(one[1]))) {
    const size = scale[Number(one[1])];
    return size ? prefix + '-' + size : prefix;
  }
  if (one) return (backdrop ? 'backdrop-' : '') + `blur-[${one[1]}px]`;
  const kind = backdrop ? 'backdrop-filter' : 'filter';
  return `${kind}-[${clean.replace(/\s+/g, '_')}]`;
}

function hasTopLevelComma(value: string): boolean {
  let depth = 0;
  for (let i = 0; i < value.length; i++) {
    const ch = value[i];
    if (ch === '(') depth++;
    else if (ch === ')' && depth > 0) depth--;
    else if (ch === ',' && depth === 0) return true;
  }
  return false;
}

/** One shadow class, plus `shadow-<color>` when a single outer shadow uses a theme color. */
function shadowUtility(clean: string, theme: TailwindTheme): string {
  if (clean === 'none') return 'shadow-none';
  const arbitrary = `shadow-[${clean.replace(/,\s+/g, ',').replace(/\s+/g, '_')}]`;
  if (hasTopLevelComma(clean) || /\binset\b/.test(clean)) return arbitrary;
  const color = clean.match(/(#[0-9a-fA-F]{3,8}|rgba?\([^)]*\)|hsla?\([^)]*\))$/);
  const token = color ? colorToken(color[1], theme) : null;
  // shortcut: both classes are written; Tailwind's stylesheet order decides which shadow paints, upgrade when Glide owns utility order.
  return token ? `${arbitrary} shadow-${token}` : arbitrary;
}

/** Only classes positively identified as setting `property` match, so unknown classes survive an edit. */
function matchesProperty(c: string, property: string, theme: TailwindTheme = DEFAULT_THEME): boolean {
  return matchesPropertyDag(c, property, theme);
}

/** The token part of a matching class (`bg-primary/50` → `primary`). */
function classToken(c: string, prefix: string): string | null {
  const parts = splitClassVariants(c);
  const name = parts[parts.length - 1].replace(/^!|!$/g, '').replace(/^-/, '');
  if (!name.startsWith(prefix)) return null;
  const token = name.slice(prefix.length);
  return token.startsWith('[') ? null : token.split('/')[0];
}

/**
 * The class for `property: value`. Uses the theme's token when the value
 * equals one exactly; otherwise an arbitrary value. `existing` holds the tokens
 * this property already uses in the edited scope.
 */
export function getNewClass(property: string, value: any, theme: TailwindTheme = DEFAULT_THEME, existing: string[] = [], preferred?: string): string {
  const clean = String(value).trim().replace(/^["']|["']$/g, '');
  // Tailwind splits classes on whitespace; arbitrary values use underscores.
  const arbitraryValue = clean.replace(/\s+/g, '_');
  const isNumber = /^-?\d*\.?\d+$/.test(clean);

  switch (property) {
    case 'viewTransitionName':
      if (!clean) return '';
      checkTransitionName(clean);
      return `[view-transition-name:${clean}]`;
    case 'display':
      return DISPLAY_CLASSES[clean] ?? '';
    case 'transitionProperty':
      return TRANSITIONS[clean] ?? `transition-[${arbitraryValue}]`;
    case 'transitionTimingFunction':
      return EASINGS[clean] ?? `ease-[${arbitraryValue}]`;
    case 'transitionDuration': {
      const ms = /^\d+ms$/.test(clean) ? Number(clean.slice(0, -2)) : /^\d*\.?\d+s$/.test(clean) ? Number(clean.slice(0, -1)) * 1000 : NaN;
      return Number.isInteger(ms) && (DURATIONS.has(ms) || theme.version === 4) ? `duration-${ms}` : `duration-[${arbitraryValue}]`;
    }
    case 'flexDirection':
      return clean === 'column' ? 'flex-col' : 'flex-row';
    case 'flexWrap':
      return FLEX_WRAP_KEYWORDS.has(clean) ? `flex-${clean}` : '';
    case 'overflow':
      return OVERFLOW_KEYWORDS.has(clean) ? `overflow-${clean}` : '';
    case 'zIndex': {
      if (clean === 'auto') return 'z-auto';
      if (isNumber) {
        const n = Number(clean);
        const abs = Math.abs(n);
        if (Z_INDEX_STEPS.has(abs)) return n < 0 ? `-z-${abs}` : `z-${abs}`;
      }
      return `z-[${arbitraryValue}]`;
    }
    case 'justifyContent':
      return `justify-${JUSTIFY_CONTENT[clean] ?? clean}`;
    case 'alignItems':
      return `items-${ALIGN_ITEMS[clean] ?? clean}`;
    case 'fontFamily': {
      const stack = String(value).trim();
      const token = fontFamilyToken(stack, theme, preferred ? [preferred, ...existing] : existing);
      if (token) return `font-${token}`;
      const arbitrary = fontFamilyArbitrary(stack);
      return arbitrary ? `font-[family-name:${arbitrary}]` : '';
    }
    case 'fontWeight': {
      const weight = FONT_WEIGHT_KEYWORDS.get(clean.toLowerCase())
        ?? (/^\d*\.?\d+$/.test(clean) ? Number(clean) : NaN);
      if (!(weight > 0 && Number.isFinite(weight))) return '';
      const token = FONT_WEIGHT_TOKENS[weight / 100 - 1];
      return token && !theme.fontFamilies.has(token) ? `font-${token}` : `font-[${weight}]`;
    }
    case 'lineHeight':
      return `leading-[${arbitraryValue}]`;
    case 'letterSpacing':
      return `tracking-[${isNumber ? `${clean}px` : arbitraryValue}]`;
    case 'textAlign':
      return `text-${clean}`;
    case 'borderStyle':
      return `border-${clean}`;
    case 'position':
      return ['static','relative','absolute','fixed','sticky'].includes(clean) ? clean : 'relative';
    case 'left':
    case 'top':
    case 'right':
    case 'bottom':
      return isNumber ? `${property}-[${clean}px]` : `${property}-[${arbitraryValue}]`;
    case 'boxShadow':
      return shadowUtility(clean, theme);
    case 'filter':
      return blurUtility(clean, theme, false);
    case 'backdropFilter':
      return blurUtility(clean, theme, true);
    case 'rotate': {
      const degrees = clean.endsWith('deg') ? clean.slice(0, -3) : clean;
      const amount = Number(degrees);
      if (!Number.isFinite(amount)) return '';
      const magnitude = Math.abs(amount);
      const body = ROTATE_STEPS.has(magnitude) ? `rotate-${magnitude}` : `rotate-[${magnitude}deg]`;
      return amount < 0 ? `-${body}` : body;
    }
    case 'outline':
      return clean === 'none' ? 'outline-[none]' : `outline-[${arbitraryValue}]`;
    case 'animation':
      if (!clean) return '';
      if (!isValidAnimationClassList(clean)) {
        throw new Error('INVALID_OPERATION: Animation classes must be allowlisted animate-*, glide-view-timeline, or glide-anim-* classes.');
      }
      return clean.split(/\s+/).filter(Boolean).join(' ');
  }

  const colorPrefix = COLOR_PREFIXES[property];
  if (colorPrefix) {
    const token = colorToken(clean, theme, preferred ? [preferred, ...existing] : existing);
    return token ? `${colorPrefix}${token}` : `${colorPrefix}[${arbitraryValue}]`;
  }

  const spacingPrefix = SPACING_PREFIXES[property];
  if (spacingPrefix) {
    const px = lengthToPx(clean);
    const token = px === null ? null : spacingToken(Math.abs(px), theme);
    if (token && px !== null && (px >= 0 || property.startsWith('margin'))) return `${px < 0 ? '-' : ''}${spacingPrefix}${token}`;
    return isNumber ? `${spacingPrefix}[${clean}px]` : `${spacingPrefix}[${arbitraryValue}]`;
  }

  if (property === 'fontSize') {
    // Font-size tokens also set line-height, so only stay on tokens when the element already uses one.
    const usesTokens = existing.some(token => theme.fontSizes.has(token));
    const px = lengthToPx(clean);
    const token = usesTokens && px !== null ? fontSizeToken(px, theme) : null;
    if (token) return `text-${token}`;
    return isNumber ? `text-[${clean}px]` : `text-[${arbitraryValue}]`;
  }

  const prefix = OTHER_PREFIXES[property];
  if (!prefix) return '';
  if (property !== 'opacity' && isNumber) return `${prefix}[${clean}px]`;
  return `${prefix}[${arbitraryValue}]`;
}

const SHORTHAND_VALUE_FALLBACKS: Record<string, readonly string[]> = {
  paddingTop: ['py-', 'p-'], paddingBottom: ['py-', 'p-'],
  paddingLeft: ['px-', 'p-'], paddingRight: ['px-', 'p-'],
  paddingInline: ['p-'], paddingBlock: ['p-'],
  marginTop: ['my-', 'm-'], marginBottom: ['my-', 'm-'],
  marginLeft: ['mx-', 'm-'], marginRight: ['mx-', 'm-'],
  marginInline: ['m-'],
  marginBlock: ['m-'],
  width: ['size-'], height: ['size-'],
  columnGap: ['gap-'],
  rowGap: ['gap-'],
};

/** Side utilities an axis property (`mx-*`, `my-*`, …) may be read back from. */
const AXIS_SIDE_PREFIXES: Record<string, readonly [readonly string[], readonly string[]]> = {
  marginInline: [['ml-', 'ms-'], ['mr-', 'me-']],
  marginBlock: [['mt-'], ['mb-']],
  paddingInline: [['pl-', 'ps-'], ['pr-', 'pe-']],
  paddingBlock: [['pt-'], ['pb-']],
};

function extractClassPx(c: string, prefix: string | undefined, theme: TailwindTheme): number | null {
  const parts = splitClassVariants(c);
  const name = parts[parts.length - 1].replace(/^!|!$/g, '');
  const jitMatch = name.match(/-\[(-?\d*\.?\d+)(?:px)?\]$/);
  if (jitMatch) {
    const raw = Number(jitMatch[1]);
    return name.startsWith('-') && !jitMatch[1].startsWith('-') ? -raw : raw;
  }
  const token = prefix ? classToken(c, prefix) : null;
  const px = token === null ? null : spacingTokenPx(token, theme);
  if (px !== null) return name.startsWith('-') ? -px : px;
  return null;
}

export function isImportantClass(cls: string): boolean {
  const leaf = splitClassVariants(cls).pop()!;
  return leaf.startsWith('!') || leaf.endsWith('!');
}

function getExistingValue(existingClasses: string, property: string, theme: TailwindTheme = DEFAULT_THEME): number {
  const classes = existingClasses.split(/\s+/).filter(Boolean);
  type Candidate = { px: number | null; important: boolean };
  type ResolvedLayer = { px: number | null; important: boolean; conflict: boolean };

  const resolveLayer = (entries: Candidate[]): ResolvedLayer | null => {
    if (entries.length === 0) return null;
    const hasImportant = entries.some(e => e.important);
    const tier = hasImportant ? entries.filter(e => e.important) : entries;
    const hasUnresolved = tier.some(e => e.px === null);
    const conflict = !hasUnresolved && tier.some(e => e.px !== tier[0].px);
    return {
      px: hasUnresolved ? null : tier[tier.length - 1].px,
      important: hasImportant,
      conflict,
    };
  };

  const pickWinner = (layers: Array<ResolvedLayer | null>): ResolvedLayer | null => {
    const present = layers.filter((x): x is ResolvedLayer => x !== null);
    if (present.length === 0) return null;
    return present.find(x => x.important) ?? present[0];
  };

  const directEntries: Candidate[] = [];
  for (const c of classes) {
    if (matchesProperty(c, property, theme)) {
      const px = extractClassPx(c, SPACING_PREFIXES[property], theme);
      if (px !== null) directEntries.push({ px, important: isImportantClass(c) });
    }
  }

  const shorthandEntries = (): Candidate[] => {
    for (const fallback of SHORTHAND_VALUE_FALLBACKS[property] ?? []) {
      const matches: Candidate[] = [];
      for (const c of classes) {
        const bare = splitClassVariants(c).pop()!.replace(/^!|!$/g, '').replace(/^-/, '');
        if (!bare.startsWith(fallback)) continue;
        if (fallback === 'gap-' && (bare.startsWith('gap-x-') || bare.startsWith('gap-y-'))) continue;
        const px = extractClassPx(c, fallback, theme);
        if (px !== null) matches.push({ px, important: isImportantClass(c) });
      }
      if (matches.length > 0) return matches;
    }
    return [];
  };

  // For axis properties (`mx-*`, `my-*`, `px-*`, `py-*`), resolve each side's
  // effective value independently (side > axis > shorthand, with `!` importance
  // taking precedence over plain utilities). Conflicts and unresolved values
  // (such as `ml-auto`) are evaluated on the winning layer so shadowed plain
  // utilities do not trigger false refusals and unresolved effective sides
  // throw UNSUPPORTED_OPERATION instead of silently defaulting to zero.
  const sides = AXIS_SIDE_PREFIXES[property];
  if (sides) {
    const directLayer = resolveLayer(directEntries);
    const shorthandLayer = resolveLayer(shorthandEntries());

    const effectiveSide = (prefixes: readonly string[]): number | null => {
      const sideMatches: Candidate[] = [];
      for (const c of classes) {
        const bare = splitClassVariants(c).pop()!.replace(/^!|!$/g, '').replace(/^-/, '');
        const prefix = prefixes.find(p => bare.startsWith(p));
        if (!prefix) continue;
        const px = extractClassPx(c, prefix, theme);
        sideMatches.push({ px, important: isImportantClass(c) });
      }
      const sideLayer = resolveLayer(sideMatches);
      const winner = pickWinner([sideLayer, directLayer, shorthandLayer]);
      if (!winner) return null;
      if (winner.px === null || (winner === sideLayer && winner.conflict)) {
        throw new Error(`UNSUPPORTED_OPERATION: The ${property} sides differ, so a relative edit has no single baseline.`);
      }
      return winner.px;
    };

    const first = effectiveSide(sides[0]);
    const second = effectiveSide(sides[1]);
    if (first !== null && second !== null) {
      if (first === second) return first;
      throw new Error(`UNSUPPORTED_OPERATION: The ${property} sides differ, so a relative edit has no single baseline.`);
    }
    const only = first ?? second;
    if (only !== null && only !== 0) {
      throw new Error(`UNSUPPORTED_OPERATION: The ${property} sides differ, so a relative edit has no single baseline.`);
    }
    return 0;
  }

  const winner = pickWinner([resolveLayer(directEntries), resolveLayer(shorthandEntries())]);
  return winner?.px ?? 0;
}

export function updateClassString(
  existingClasses: string,
  property: string,
  value: any,
  breakpoint?: string,
  pseudoState?: string,
  theme: TailwindTheme = DEFAULT_THEME,
  preferred?: string
): string {
  const variants = mutationVariants({ breakpoint, pseudoState }, [...theme.breakpoints.keys()]);
  if (property === 'className') {
    if (variants.length) throw new Error('UNSUPPORTED_SCOPE: Replace individual properties in a scoped edit.');
    return value;
  }

  const classes = existingClasses.split(/\s+/).filter(Boolean);
  const plan = planClassEdit(classes, property, value, breakpoint, pseudoState, theme, preferred);
  if (!plan) return existingClasses;
  const next = classes.flatMap(c => {
    const mapped = plan.decompose(c);
    if (mapped !== null) return mapped;
    return plan.replaces(c) || plan.subsumes(c) ? [] : [c];
  });
  return [...next, plan.added].filter(Boolean).join(' ');
}

/** Properties whose classes set part of `property`, such as `px-4` for padding. */
function overlappingProperties(property: string): string[] {
  const dagProp = dagProperty(property);
  const node = cssPropertyDag.getNode(dagProp);
  if (!node) return [property];

  // Return all properties in the same family that have prefixes
  // This includes the property itself, its longhands (if shorthand), its shorthands (if longhand),
  // axis shorthands, and logical counterparts
  const family = cssPropertyDag.getFamily(dagProp);
  const withPrefixes = family.filter((f: string) => cssPropertyDag.getNode(f)?.prefixes?.length);

  return [...new Set([property, ...withPrefixes])];
}

/** Classes that set part of a property without being one of its own, such as `size-9` for width. */
function alsoSetsRegex(property: string): RegExp | null {
  const dagProp = dagProperty(property);
  const node = cssPropertyDag.getNode(dagProp);
  if (!node) return null;

  // Special cases for properties that don't follow the family pattern
  const specialCases: Record<string, string[]> = {
    width: ['size'],
    height: ['size'],
    gap: ['gap-x', 'gap-y'],
    rowGap: ['gap-x'],
    columnGap: ['gap-y'],
    outline: ['outline-offset'],
  };

  const special = specialCases[property] ?? [];
  const prefixes: string[] = [];
  for (const s of special) {
    const sNode = cssPropertyDag.getNode(s);
    if (sNode && sNode.prefixes) {
      for (const prefix of sNode.prefixes) {
        if (prefix.endsWith('-')) {
          prefixes.push(prefix.replace('-', ''));
        } else {
          prefixes.push(prefix);
        }
      }
    }
  }

  if (prefixes.length === 0) return null;

  // Escape prefixes for regex
  const escaped = prefixes.map(p => p.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
  return new RegExp(`^(${escaped.join('|')})-`);
}

/** Whether editing `property` wholly overrides a more specific class `c` in the same scope. */
function subsumesProperty(c: string, property: string): boolean {
  const parts = splitClassVariants(c);
  const name = parts[parts.length - 1].replace(/^!|!$/g, '');
  const unsigned = name.replace(/^-/, '');

  const dagProp = dagProperty(property);
  const node = cssPropertyDag.getNode(dagProp);
  if (!node || !node.isShorthand) return false;

  // Check if the class matches any longhand that this shorthand subsumes
  const longhands = cssPropertyDag.getSubsumedLonghands(dagProp);
  for (const lh of longhands) {
    const lhNode = cssPropertyDag.getNode(lh);
    if (!lhNode) continue;
    for (const prefix of lhNode.prefixes) {
      if (unsigned.startsWith(prefix.replace('-', ''))) return true;
      if (name.startsWith(prefix)) return true;
    }
  }

  return false;
}

/** Whether an arbitrary Tailwind value (`[10px_20px]`) carries multiple top-level values. */
function isMultiValueArbitrary(val: string): boolean {
  if (!val.startsWith('[') || !val.endsWith(']')) return false;
  let depth = 0;
  for (let i = 1; i < val.length - 1; i++) {
    const ch = val[i];
    if (ch === '(') depth++;
    else if (ch === ')') depth = Math.max(0, depth - 1);
    else if (ch === '_' && depth === 0) return true;
  }
  return false;
}

/** Split an encompassing shorthand `c` into untouched sibling utilities when editing `property`. */
function decomposeShorthand(c: string, property: string, inScopeClasses: string[], theme: TailwindTheme): string[] | null {
  const parts = splitClassVariants(c);
  const rawLeaf = parts[parts.length - 1];
  const variantPrefix = parts.length > 1 ? parts.slice(0, -1).join(':') + ':' : '';
  const leadBang = rawLeaf.startsWith('!') ? '!' : '';
  const trailBang = !leadBang && rawLeaf.endsWith('!') ? '!' : '';
  const bareLeaf = rawLeaf.replace(/^!|!$/g, '');
  const sign = bareLeaf.startsWith('-') ? '-' : '';
  const unsigned = sign ? bareLeaf.slice(1) : bareLeaf;
  const emit = (prefix: string, val: string) => `${variantPrefix}${leadBang}${sign}${prefix}${val}${trailBang}`;
  const assertSingleValue = (val: string) => {
    if (isMultiValueArbitrary(val)) {
      throw new Error(`UNSUPPORTED_OPERATION: Cannot decompose multi-value shorthand "${c}" when editing ${property}.`);
    }
  };
  const shorthandImportant = leadBang !== '' || trailBang !== '';
  // A sibling utility makes the decomposed one redundant only when it can override it.
  // A plain sibling cannot override an important decomposed one, so that sibling must
  // still be emitted; removing the shorthand would otherwise change its effective value.
  const overridesDecomposed = (other: string) => isImportantClass(other) || !shorthandImportant;
  const hasOverridingExplicit = (prop: string) => inScopeClasses.some(other =>
    other !== c && matchesProperty(other, prop, theme) && overridesDecomposed(other));
  const hasOverridingBarePrefix = (prefix: string) => inScopeClasses.some(other =>
    other !== c && splitClassVariants(other).pop()!.replace(/^!|!$/g, '').replace(/^-/, '').startsWith(prefix)
    && overridesDecomposed(other));

  const dagProp = dagProperty(property);
  const node = cssPropertyDag.getNode(dagProp);
  if (!node) return null;

  // Get the shorthand class prefix (e.g., 'p-' for padding, 'm-' for margin)
  const shorthandPrefix = node.prefixes[0];
  if (!shorthandPrefix || sign || !unsigned.startsWith(shorthandPrefix.replace('-', ''))) {
    // Also check axis shorthands (e.g., px-, py-, mx-, my-)
    const axisShorthands = cssPropertyDag.getAxisShorthands(dagProp);
    for (const axis of axisShorthands) {
      const axisNode = cssPropertyDag.getNode(axis);
      if (!axisNode || !axisNode.prefixes[0]) continue;
      const axisPrefix = axisNode.prefixes[0];
      if (!sign && unsigned.startsWith(axisPrefix.replace('-', ''))) {
        return decomposeAxisShorthand(unsigned, axisPrefix, axis, property, inScopeClasses, theme, emit, assertSingleValue, hasOverridingExplicit, hasOverridingBarePrefix);
      }
    }
    return null;
  }

  // This is a main shorthand (e.g., p-4, m-4, gap-4, inset-4)
  const val = unsigned.slice(shorthandPrefix.length - 1); // Remove 'p-' prefix
  if (!val) return null;

  // Get all longhands this shorthand subsumes
  const longhands = cssPropertyDag.getSubsumedLonghands(dagProp);
  if (longhands.length === 0) return null;

  // For each longhand, check if there's an overriding explicit class in scope
  // If not, preserve the value for that longhand
  const preserved: string[] = [];
  const longhandGroups = groupLonghandsByAxis(longhands);

  for (const [axisProp, sideProps] of longhandGroups) {
    const axisNode = cssPropertyDag.getNode(axisProp);
    const axisPrefix = axisNode?.prefixes[0] ?? '';
    const sideAPrefix = cssPropertyDag.getNode(sideProps[0])?.prefixes[0] ?? '';
    const sideBPrefix = cssPropertyDag.getNode(sideProps[1])?.prefixes[0] ?? '';

    const hasAxis = hasOverridingExplicit(axisProp);
    const hasSideA = hasOverridingExplicit(sideProps[0]);
    const hasSideB = hasOverridingExplicit(sideProps[1]);

    if (!hasAxis && !hasSideA && !hasSideB) {
      // No overrides, preserve as axis shorthand
      if (axisPrefix) {
        assertSingleValue(val);
        preserved.push(emit(axisPrefix.replace('-', ''), val));
      }
    } else if (!hasSideA && !hasSideB) {
      // Axis is overridden but sides aren't, preserve as axis
      if (axisPrefix) {
        assertSingleValue(val);
        preserved.push(emit(axisPrefix.replace('-', ''), val));
      }
    } else if (!hasSideA) {
      // Only side A is free
      assertSingleValue(val);
      preserved.push(emit(sideAPrefix.replace('-', ''), val));
    } else if (!hasSideB) {
      // Only side B is free
      assertSingleValue(val);
      preserved.push(emit(sideBPrefix.replace('-', ''), val));
    }
    // If both sides are overridden, nothing to preserve
  }

  return preserved.length > 0 ? preserved : null;
}

/** Group longhands by axis (e.g., padding-top/bottom → padding-block, padding-left/right → padding-inline). */
function groupLonghandsByAxis(longhands: string[]): [string, [string, string]][] {
  const groups: [string, [string, string]][] = [];
  const seen = new Set<string>();

  for (const lh of longhands) {
    if (seen.has(lh)) continue;
    const node = cssPropertyDag.getNode(lh);
    if (!node) continue;

    // Find the axis shorthand for this longhand
    let axisProp = '';
    let sideA = '';
    let sideB = '';

    if (lh.endsWith('-top') || lh.endsWith('-start')) {
      // First side of an axis
      const base = lh.replace(/-(top|start)$/, '');
      const counterpart = lh.endsWith('-top') ? lh.replace('-top', '-bottom') : lh.replace('-start', '-end');
      if (longhands.includes(counterpart)) {
        // Check if there's an axis shorthand (e.g., padding-block for padding-top/bottom)
        const axisCandidate = base + (lh.endsWith('-top') ? '-block' : '-inline');
        if (cssPropertyDag.getNode(axisCandidate)) {
          axisProp = axisCandidate;
          sideA = lh;
          sideB = counterpart;
        } else if (base === 'padding' || base === 'margin' || base === 'inset') {
          // For 4-value shorthands, the axis is block/inline
          axisProp = base + (lh.endsWith('-top') ? '-block' : '-inline');
          sideA = lh;
          sideB = counterpart;
        }
      }
    } else if (lh.endsWith('-bottom') || lh.endsWith('-end')) {
      // Second side - skip, handled by first side
      continue;
    } else if (lh === 'width' || lh === 'height') {
      // size shorthand
      const counterpart = lh === 'width' ? 'height' : 'width';
      if (longhands.includes(counterpart)) {
        axisProp = 'size';
        sideA = lh;
        sideB = counterpart;
      }
    } else if (lh === 'row-gap' || lh === 'column-gap') {
      // gap shorthand
      const counterpart = lh === 'row-gap' ? 'column-gap' : 'row-gap';
      if (longhands.includes(counterpart)) {
        axisProp = 'gap';
        sideA = lh;
        sideB = counterpart;
      }
    }

    if (axisProp && sideA && sideB) {
      seen.add(sideA);
      seen.add(sideB);
      groups.push([axisProp, [sideA, sideB]]);
    }
  }

  return groups;
}

/** Decompose an axis shorthand (px-, py-, mx-, my-, inset-x-, inset-y-, gap-x-, gap-y-). */
function decomposeAxisShorthand(
  unsigned: string,
  axisPrefix: string,
  axisProp: string,
  property: string,
  inScopeClasses: string[],
  theme: TailwindTheme,
  emit: (prefix: string, val: string) => string,
  assertSingleValue: (val: string) => void,
  hasOverridingExplicit: (prop: string) => boolean,
  hasOverridingBarePrefix: (prefix: string) => boolean
): string[] | null {
  const val = unsigned.slice(axisPrefix.length - 1); // Remove 'px-' prefix
  if (!val) return null;

  const node = cssPropertyDag.getNode(axisProp);
  if (!node || node.longhands.length !== 2) return null;

  const [sideA, sideB] = node.longhands;
  const sideANode = cssPropertyDag.getNode(sideA);
  const sideBNode = cssPropertyDag.getNode(sideB);
  const sideAPrefix = sideANode?.prefixes[0] ?? '';
  const sideBPrefix = sideBNode?.prefixes[0] ?? '';

  // Check if we're editing one of the sides
  const dagProp = dagProperty(property);
  if (dagProp === sideA) {
    assertSingleValue(val);
    return hasOverridingExplicit(sideB) ? [] : [emit(sideBPrefix.replace('-', ''), val)];
  }
  if (dagProp === sideB) {
    assertSingleValue(val);
    return hasOverridingExplicit(sideA) ? [] : [emit(sideAPrefix.replace('-', ''), val)];
  }

  // Editing the axis itself - not a decomposition case
  return null;
}

const NOT_COLOR: Record<string, RegExp> = {
  backgroundColor: /^bg-(\[(url|image|length|size|position)|(no-)?repeat|cover|contain|auto|fixed|local|scroll|center|top|bottom|left|right|clip-|origin-|blend-|gradient-|linear-|radial-|conic-|none$)/,
  color: /^text-(left|center|right|justify|start|end|wrap|nowrap|balance|pretty|ellipsis|clip|shadow)/,
  borderColor: /^border(-[xytrblse])?(-\d+|-\[(?:length:)?(?:0|\d*\.?\d+(?:px|rem|em))\])?$|^border-(solid|dashed|dotted|double|hidden|none|collapse|separate|spacing)/,
};

/**
 * A color class the theme does not name, such as `bg-primary` without the
 * project theme. Edits are refused rather than risk an override.
 */
function mayBeColor(c: string, property: string, theme: TailwindTheme): boolean {
  const prefix = COLOR_PREFIXES[property];
  const name = splitClassVariants(c).pop()!.replace(/^!|!$/g, '');
  if (!prefix || !name.startsWith(prefix) || NOT_COLOR[property].test(name)) return false;
  return !(property === 'color' && isFontSizeValue(name.slice(prefix.length), theme));
}

export interface ClassEditPlan {
  added: string;
  /** The class sets the edited property in the edited scope, so the edit replaces it. */
  replaces(c: string): boolean;
  /** A more specific utility in scope that the edited shorthand overrides. */
  subsumes(c: string): boolean;
  /** Split an encompassing shorthand into untouched sibling utilities; null when not decomposed. */
  decompose(c: string): string[] | null;
  /** The class sets any part of the edited property in the edited scope. */
  overlaps(c: string): boolean;
  /** A class starting with this static text (`bg-` in `bg-${tone}`) may set part of the edited property. */
  overlapsPartial(prefix: string): boolean;
}

const ANIMATION_WRAPPER_VARIANTS = new Set(['motion-safe', 'supports-[animation-timeline:view()]']);

export function planClassEdit(classes: string[], property: string, value: any, breakpoint?: string, pseudoState?: string,
  theme: TailwindTheme = DEFAULT_THEME, preferred?: string): ClassEditPlan | null {
  const variants = mutationVariants({ breakpoint, pseudoState }, [...theme.breakpoints.keys()]);
  const inScope = (token: string) => {
    let prefixes = splitClassVariants(token).slice(0, -1);
    if (property === 'animation') {
      prefixes = prefixes.filter(prefix => !ANIMATION_WRAPPER_VARIANTS.has(prefix));
    }
    return prefixes.length === variants.length && variants.every(variant => prefixes.includes(variant));
  };

  let finalValue = value;
  const valStr = String(value).trim();
  const inScopeClasses = classes.filter(inScope);
  if (valStr.startsWith('+=') || valStr.startsWith('-=')) {
    if (property === 'fontFamily' || property === 'fontWeight' || property === 'lineHeight' || property === 'letterSpacing' || property === 'flexWrap' || property === 'overflow' || property === 'zIndex') {
      throw new Error(`UNSUPPORTED_OPERATION: Relative ${property} edits are not supported in Tailwind.`);
    }
    const isNegative = valStr.startsWith('-=');
    const change = Number(valStr.slice(2).replace('px', ''));
    if (!isNaN(change)) {
      const current = getExistingValue(inScopeClasses.join(' '), property, theme);
      finalValue = isNegative ? (current - change) : (current + change);
    }
  }
  const bare = (c: string) => splitClassVariants(c).pop()!.replace(/^!|!$/g, '');
  const fontCollision = (c: string) => {
    if ((property !== 'fontFamily' && property !== 'fontWeight') || theme.version !== 3) return false;
    const name = bare(c);
    return name.startsWith('font-') && isV3FontFamilyWeightCollision(name.slice(5), theme);
  };
  const dual = inScopeClasses.find(fontCollision);
  if (dual) {
    throw new Error(`UNSUPPORTED_OPERATION: \`${dual}\` sets both font-family and font-weight in Tailwind v3. Edit it in source.`);
  }

  // Hide and show toggle `hidden` beside the element's own display class, so showing restores it.
  const toggle = property === 'display' && (valStr === 'none' || valStr === '');
  // Any other empty value removes the property's classes, as an emptied inline style does.
  const unset = valStr === '' && !toggle;
  const replaces = (c: string): boolean => inScope(c)
    && (toggle ? bare(c) === 'hidden' && ownHide(c) : matchesProperty(c, property, theme));
  const usesTypographyToken = property === 'fontFamily' || property === 'fontSize';
  const prefix = COLOR_PREFIXES[property] || (usesTypographyToken ? TYPOGRAPHY_PREFIXES[property] : '');
  const existingTokens = prefix ? classes.filter(replaces).flatMap(c => classToken(c, prefix) ?? []) : [];
  // The hiding class must beat the display class: an important one wins over a plain one, and
  // Tailwind v4 orders same-property classes alphabetically, so `inline-block` beats a plain `hidden`.
  const important = (c: string) => /^!|!$/.test(splitClassVariants(c).pop()!);
  const strongHidden = theme.version === 4 ? 'hidden!' : '!hidden';
  const hiding = (displays: string[]) => displays.some(c => important(c) || (theme.version === 4 && bare(c) > 'hidden')) ? strongHidden : 'hidden';
  const displays = classes.filter(c => inScope(c) && DISPLAY_NAMES.has(bare(c)) && bare(c) !== 'hidden');
  // A display class with more variants (`md:flex` when hiding at the base) wins where it applies, so only an important hide beats it.
  const wider = classes.some(c => !inScope(c) && DISPLAY_NAMES.has(bare(c)) && bare(c) !== 'hidden'
    && variants.every(variant => splitClassVariants(c).slice(0, -1).includes(variant)));
  const newClass = toggle ? (valStr === 'none' ? (wider ? strongHidden : hiding(displays)) : '')
    : unset ? '' : getNewClass(property, finalValue, theme, existingTokens, preferred);
  if (!newClass && !toggle && !unset) return null;
  // A display edit on a hidden element keeps it hidden: the hiding class is upgraded if the new display would win.
  const hidden = classes.filter(c => inScope(c) && bare(c) === 'hidden');
  // Hide stacks an important `hidden` on an authored plain one, and show takes the important one off first, so `hidden md:flex` survives.
  function ownHide(c: string): boolean {
    return valStr === 'none' ? important(c) === important(newClass) : important(c) || !hidden.some(important);
  }
  const upgrade = property === 'display' && !toggle && !unset && hidden.length > 0 && hidden.every(c => !important(c)) && hiding([newClass]) !== 'hidden';

  const related = overlappingProperties(property);
  const relatedPrefixes = related.flatMap(p => SPACING_PREFIXES[p] || COLOR_PREFIXES[p] || OTHER_PREFIXES[p]
    || TYPOGRAPHY_PREFIXES[p] || []);
  const alsoSetsFn = (c: string) => {
    const regex = alsoSetsRegex(property);
    return regex ? regex.test(bare(c).replace(/^-/, '')) : false;
  };
  return {
    added: newClass
      ? newClass.split(' ').filter(Boolean).map(token => [...variants, token].join(':')).join(' ')
        + (upgrade ? ' ' + [...variants, hiding([newClass])].join(':') : '')
      : '',
    replaces: c => replaces(c) || (upgrade && hidden.includes(c)),
    subsumes: c => inScope(c) && subsumesProperty(c, property),
    decompose: c => (inScope(c) ? decomposeShorthand(c, property, inScopeClasses, theme) : null),
    // Showing cannot undo a `hidden` that a condition adds, so that case is refused.
    overlaps: c => inScope(c) && ((toggle && valStr === '' && bare(c) === 'hidden')
      || fontCollision(c) || related.some(p => matchesProperty(c, p, theme)) || alsoSetsFn(c) || mayBeColor(c, property, theme)),
    overlapsPartial: start => {
      const name = splitClassVariants(start).pop()!.replace(/^!|!$/g, '').replace(/^-/, '');
      return inScope(start) && ((name !== '' && relatedPrefixes.some(p => name.startsWith(p) || p.startsWith(name))) || alsoSetsFn(start));
    },
  };
}
