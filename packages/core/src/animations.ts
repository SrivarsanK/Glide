/**
 * E4 Animation layer: presets, validation, deterministic class/token naming,
 * CSS shorthand parsing, and JS-animation detection.
 * All animation state lives in project source (Tailwind @theme / tailwind.config / CSS).
 */

export const ANIMATION_TRIGGERS = ['enter', 'in-view', 'loop'] as const;
export type AnimationTrigger = typeof ANIMATION_TRIGGERS[number];

export const ANIMATION_PRESETS = [
  'fade',
  'slide-up',
  'slide-down',
  'slide-left',
  'slide-right',
  'scale',
  'blur',
] as const;
export type AnimationPreset = typeof ANIMATION_PRESETS[number];

export type AnimationFormat = 'tailwind-v4' | 'tailwind-v3' | 'css';

export interface AnimationSpec {
  trigger: AnimationTrigger;
  preset: AnimationPreset;
  duration: string;
  delay: string;
  easing: string;
  repeat: string;
}

export interface AnimationTokens {
  spec: AnimationSpec;
  keyframeName: string;
  keyframeSteps: Record<string, Record<string, string>>;
  tokenName: string;
  cssClassName: string;
  tailwindClasses: string;
  cssClasses: string;
  cssValue: string;
}

export interface JsAnimationDetection {
  library: 'framer-motion' | 'gsap' | 'motion-js';
  reason: string;
}

export interface InspectedAnimation {
  animation: AnimationSpec | null;
  sourceFormat: AnimationFormat | null;
  className: string | null;
  keyframeName: string | null;
  jsAnimation: JsAnimationDetection | null;
  customAnimation: string | null;
}

export const VIEW_TIMELINE_CLASS = 'glide-view-timeline';
export const VIEW_TIMELINE_RANGE = 'entry 0% cover 35%';

const NAMED_EASINGS = new Set(['linear', 'ease', 'ease-in', 'ease-out', 'ease-in-out']);

const ENTER_KEYFRAMES: Record<AnimationPreset, { name: string; steps: Record<string, Record<string, string>> }> = {
  fade: {
    name: 'glide-fade-in',
    steps: { from: { opacity: '0' }, to: { opacity: '1' } },
  },
  'slide-up': {
    name: 'glide-slide-up',
    steps: {
      from: { opacity: '0', transform: 'translateY(20px)' },
      to: { opacity: '1', transform: 'translateY(0)' },
    },
  },
  'slide-down': {
    name: 'glide-slide-down',
    steps: {
      from: { opacity: '0', transform: 'translateY(-20px)' },
      to: { opacity: '1', transform: 'translateY(0)' },
    },
  },
  'slide-left': {
    name: 'glide-slide-left',
    steps: {
      from: { opacity: '0', transform: 'translateX(24px)' },
      to: { opacity: '1', transform: 'translateX(0)' },
    },
  },
  'slide-right': {
    name: 'glide-slide-right',
    steps: {
      from: { opacity: '0', transform: 'translateX(-24px)' },
      to: { opacity: '1', transform: 'translateX(0)' },
    },
  },
  scale: {
    name: 'glide-scale-in',
    steps: {
      from: { opacity: '0', transform: 'scale(0.92)' },
      to: { opacity: '1', transform: 'scale(1)' },
    },
  },
  blur: {
    name: 'glide-blur-in',
    steps: {
      from: { opacity: '0', filter: 'blur(8px)' },
      to: { opacity: '1', filter: 'blur(0)' },
    },
  },
};

// Loop keyframes start and end at the resting visible state so static artboards (currentTime = 0) stay visible.
const LOOP_KEYFRAMES: Record<AnimationPreset, { name: string; steps: Record<string, Record<string, string>> }> = {
  fade: {
    name: 'glide-fade-loop',
    steps: { '0%, 100%': { opacity: '1' }, '50%': { opacity: '0.35' } },
  },
  'slide-up': {
    name: 'glide-slide-up-loop',
    steps: { '0%, 100%': { transform: 'translateY(0)' }, '50%': { transform: 'translateY(-8px)' } },
  },
  'slide-down': {
    name: 'glide-slide-down-loop',
    steps: { '0%, 100%': { transform: 'translateY(0)' }, '50%': { transform: 'translateY(8px)' } },
  },
  'slide-left': {
    name: 'glide-slide-left-loop',
    steps: { '0%, 100%': { transform: 'translateX(0)' }, '50%': { transform: 'translateX(-8px)' } },
  },
  'slide-right': {
    name: 'glide-slide-right-loop',
    steps: { '0%, 100%': { transform: 'translateX(0)' }, '50%': { transform: 'translateX(8px)' } },
  },
  scale: {
    name: 'glide-scale-loop',
    steps: { '0%, 100%': { transform: 'scale(1)' }, '50%': { transform: 'scale(1.04)' } },
  },
  blur: {
    name: 'glide-blur-loop',
    steps: { '0%, 100%': { filter: 'blur(0)' }, '50%': { filter: 'blur(4px)' } },
  },
};

const KEYFRAME_LOOKUP = new Map<string, { preset: AnimationPreset; isLoop: boolean }>();
for (const preset of ANIMATION_PRESETS) {
  KEYFRAME_LOOKUP.set(ENTER_KEYFRAMES[preset].name, { preset, isLoop: false });
  KEYFRAME_LOOKUP.set(LOOP_KEYFRAMES[preset].name, { preset, isLoop: true });
}

const TRIGGER_DEFAULTS: Record<AnimationTrigger, { duration: string; delay: string; easing: string; repeat: string }> = {
  enter: { duration: '500ms', delay: '0ms', easing: 'ease-out', repeat: '1' },
  'in-view': { duration: '500ms', delay: '0ms', easing: 'ease-out', repeat: '1' },
  loop: { duration: '1500ms', delay: '0ms', easing: 'ease-in-out', repeat: 'infinite' },
};

function parseCssTimeMs(raw: unknown, allowZero: boolean, label: string): string {
  if (typeof raw === 'number') {
    if (!Number.isFinite(raw) || raw < 0 || (!allowZero && raw === 0) || raw > 60000) {
      throw new Error(`INVALID_OPERATION: Animation ${label} must be between ${allowZero ? '0' : '1'}ms and 60000ms.`);
    }
    return `${Math.round(raw)}ms`;
  }
  if (typeof raw !== 'string') {
    throw new Error(`INVALID_OPERATION: Animation ${label} must be a CSS time such as 500ms.`);
  }
  const clean = raw.trim().toLowerCase();
  const match = clean.match(/^(\d+(?:\.\d+)?)(ms|s)$/);
  if (!match) {
    throw new Error(`INVALID_OPERATION: Animation ${label} must be a CSS time such as 500ms or 0.5s.`);
  }
  const value = Number(match[1]);
  const ms = Math.round(match[2] === 's' ? value * 1000 : value);
  if (!Number.isFinite(ms) || ms < 0 || (!allowZero && ms <= 0) || ms > 60000) {
    throw new Error(`INVALID_OPERATION: Animation ${label} must be between ${allowZero ? '0' : '1'}ms and 60000ms.`);
  }
  return `${ms}ms`;
}

function normalizeEasing(raw: unknown): string {
  if (typeof raw !== 'string') {
    throw new Error('INVALID_OPERATION: Animation easing must be a CSS timing function.');
  }
  const clean = raw.trim().toLowerCase();
  if (NAMED_EASINGS.has(clean)) return clean;
  const bezier = clean.match(/^cubic-bezier\(\s*([+-]?\d*\.?\d+)\s*,\s*([+-]?\d*\.?\d+)\s*,\s*([+-]?\d*\.?\d+)\s*,\s*([+-]?\d*\.?\d+)\s*\)$/);
  if (bezier) {
    const nums = bezier.slice(1).map(Number);
    if (nums.every(Number.isFinite) && nums[0] >= 0 && nums[0] <= 1 && nums[2] >= 0 && nums[2] <= 1) {
      return `cubic-bezier(${nums.join(',')})`;
    }
  }
  throw new Error('INVALID_OPERATION: Animation easing must be linear, ease, ease-in, ease-out, ease-in-out, or a valid cubic-bezier(...).');
}

function normalizeRepeat(raw: unknown, trigger: AnimationTrigger): string {
  if (raw === undefined || raw === null || raw === '') {
    return TRIGGER_DEFAULTS[trigger].repeat;
  }
  const clean = String(raw).trim().toLowerCase();
  if (clean === 'infinite') {
    if (trigger === 'in-view') {
      throw new Error('INVALID_OPERATION: In-view scroll animations cannot repeat infinitely.');
    }
    return 'infinite';
  }
  if (/^[1-9]\d?$/.test(clean)) return clean;
  throw new Error('INVALID_OPERATION: Animation repeat count must be an integer from 1 to 99 or "infinite".');
}

/** Validate and canonicalize an animation specification before writing to source. */
export function checkedAnimationSpec(raw: unknown): AnimationSpec {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw new Error('INVALID_OPERATION: An animation needs a trigger and preset.');
  }
  const input = raw as Record<string, unknown>;
  const trigger = input.trigger;
  if (typeof trigger !== 'string' || !(ANIMATION_TRIGGERS as readonly string[]).includes(trigger)) {
    throw new Error('INVALID_OPERATION: Animation trigger must be enter, in-view, or loop.');
  }
  const preset = input.preset;
  if (typeof preset !== 'string' || !(ANIMATION_PRESETS as readonly string[]).includes(preset)) {
    throw new Error('INVALID_OPERATION: Animation preset must be fade, slide-up, slide-down, slide-left, slide-right, scale, or blur.');
  }
  const defaults = TRIGGER_DEFAULTS[trigger as AnimationTrigger];
  const duration = input.duration === undefined || input.duration === ''
    ? defaults.duration
    : parseCssTimeMs(input.duration, false, 'duration');
  const delay = input.delay === undefined || input.delay === ''
    ? defaults.delay
    : parseCssTimeMs(input.delay, true, 'delay');
  const easing = input.easing === undefined || input.easing === ''
    ? defaults.easing
    : normalizeEasing(input.easing);
  const repeat = normalizeRepeat(input.repeat, trigger as AnimationTrigger);
  return {
    trigger: trigger as AnimationTrigger,
    preset: preset as AnimationPreset,
    duration,
    delay,
    easing,
    repeat,
  };
}

function shortHash(input: string): string {
  let hash = 0x811c9dc5;
  for (let i = 0; i < input.length; i++) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash.toString(16).padStart(8, '0').slice(0, 6);
}

/** Compute deterministic keyframe, token, class names, and CSS animation shorthand for a spec. */
export function animationTokens(raw: AnimationSpec): AnimationTokens {
  const spec = checkedAnimationSpec(raw);
  const def = spec.trigger === 'loop' ? LOOP_KEYFRAMES[spec.preset] : ENTER_KEYFRAMES[spec.preset];
  const defaults = TRIGGER_DEFAULTS[spec.trigger];

  const parts = ['glide', spec.preset];
  if (spec.trigger === 'in-view') parts.push('view');
  if (spec.trigger === 'loop') parts.push('loop');
  if (spec.duration !== defaults.duration) parts.push(spec.duration);
  if (spec.delay !== defaults.delay) parts.push(`d${spec.delay}`);
  if (spec.easing !== defaults.easing) {
    parts.push(NAMED_EASINGS.has(spec.easing) ? spec.easing : `cb-${shortHash(spec.easing)}`);
  }
  if (spec.repeat !== defaults.repeat) {
    parts.push(spec.repeat === 'infinite' ? 'xinf' : `x${spec.repeat}`);
  }

  const tokenName = parts.join('-');
  const cssClassName = `glide-anim-${tokenName.slice('glide-'.length)}`;
  const tailwindClasses = spec.trigger === 'in-view'
    ? `motion-safe:supports-[animation-timeline:view()]:animate-${tokenName} ${VIEW_TIMELINE_CLASS}`
    : `motion-safe:animate-${tokenName}`;

  const shorthand = [def.name, spec.duration, spec.easing];
  if (spec.delay !== '0ms') shorthand.push(spec.delay);
  if (spec.repeat !== '1') shorthand.push(spec.repeat);
  if (spec.trigger !== 'loop' || spec.repeat !== 'infinite') shorthand.push('both');

  return {
    spec,
    keyframeName: def.name,
    keyframeSteps: def.steps,
    tokenName,
    cssClassName,
    tailwindClasses,
    cssClasses: cssClassName,
    cssValue: shorthand.join(' '),
  };
}

/** Split CSS animation shorthand into top-level whitespace tokens (preserving cubic-bezier(...) args). */
function splitShorthandTokens(value: string): string[] {
  const tokens: string[] = [];
  let current = '';
  let depth = 0;
  for (let i = 0; i < value.length; i++) {
    const ch = value[i];
    if (ch === '(') { depth++; current += ch; continue; }
    if (ch === ')') { depth = Math.max(0, depth - 1); current += ch; continue; }
    if (depth === 0 && /\s/.test(ch)) {
      if (current) { tokens.push(current); current = ''; }
      continue;
    }
    current += ch;
  }
  if (current) tokens.push(current);
  return tokens;
}

/** Parse a CSS `animation` shorthand referencing a Glide keyframe back into an AnimationSpec. */
export function parseAnimationShorthand(shorthand: string, hasViewTimeline = false): AnimationSpec | null {
  if (typeof shorthand !== 'string' || !shorthand.trim()) return null;
  const tokens = splitShorthandTokens(shorthand.trim());
  let keyframe: { preset: AnimationPreset; isLoop: boolean } | null = null;
  const times: string[] = [];
  let easing = '';
  let repeat = '';

  for (const token of tokens) {
    const lower = token.toLowerCase();
    const matchedKf = KEYFRAME_LOOKUP.get(lower);
    if (matchedKf) {
      keyframe = matchedKf;
      continue;
    }
    if (/^\d+(?:\.\d+)?(?:ms|s)$/.test(lower)) {
      try {
        times.push(parseCssTimeMs(lower, times.length > 0, 'time'));
      } catch {
        return null;
      }
      continue;
    }
    if (NAMED_EASINGS.has(lower) || lower.startsWith('cubic-bezier(')) {
      try { easing = normalizeEasing(lower); } catch { return null; }
      continue;
    }
    if (lower === 'infinite' || /^[1-9]\d?$/.test(lower)) {
      repeat = lower;
      continue;
    }
  }

  if (!keyframe || times.length === 0) return null;
  const trigger: AnimationTrigger = keyframe.isLoop ? 'loop' : hasViewTimeline ? 'in-view' : 'enter';
  try {
    return checkedAnimationSpec({
      trigger,
      preset: keyframe.preset,
      duration: times[0],
      delay: times[1] ?? '0ms',
      easing: easing || 'ease',
      repeat: repeat || '1',
    });
  } catch {
    return null;
  }
}

const VALID_ANIMATION_CLASS_TOKEN = /^(?:motion-safe:)?(?:supports-\[animation-timeline:view\(\)\]:)?(?:animate-[a-z0-9-]+|glide-view-timeline|glide-anim-[a-z0-9-]+)$/;

/** Verify that every token written via `property: 'animation'` is an allowlisted animation class. */
export function isValidAnimationClassList(value: string): boolean {
  const tokens = value.trim().split(/\s+/).filter(Boolean);
  if (!tokens.length) return false;
  return tokens.every(token => VALID_ANIMATION_CLASS_TOKEN.test(token));
}

export interface ExtractedAnimationClasses {
  tailwindToken: string | null;
  hasViewTimeline: boolean;
  cssClass: string | null;
  customClass: string | null;
}

/** Extract base-scope animation classes (Glide Tailwind, Glide plain CSS, or custom animate-*) from className. */
export function extractAnimationClasses(className: string): ExtractedAnimationClasses {
  const tokens = (className || '').split(/\s+/).filter(Boolean);
  let tailwindToken: string | null = null;
  let hasViewTimeline = false;
  let cssClass: string | null = null;
  let customClass: string | null = null;

  for (const token of tokens) {
    if (token === VIEW_TIMELINE_CLASS) {
      hasViewTimeline = true;
      continue;
    }
    if (/^glide-anim-[a-z0-9-]+$/.test(token)) {
      cssClass = token;
      if (/-view(?:$|-)/.test(token)) hasViewTimeline = true;
      continue;
    }
    // Strip only base animation wrapper variants so md:animate-* or hover:animate-* stay untouched.
    let rest = token;
    let sawSupportsView = false;
    while (true) {
      if (rest.startsWith('motion-safe:')) {
        rest = rest.slice('motion-safe:'.length);
        continue;
      }
      if (rest.startsWith('supports-[animation-timeline:view()]:')) {
        rest = rest.slice('supports-[animation-timeline:view()]:'.length);
        sawSupportsView = true;
        continue;
      }
      break;
    }
    if (rest.includes(':')) continue;
    const bare = rest.replace(/^!|!$/g, '');
    if (bare.startsWith('animate-') && bare.length > 'animate-'.length) {
      const name = bare.slice('animate-'.length);
      if (name.startsWith('glide-')) {
        tailwindToken = name;
        if (sawSupportsView) hasViewTimeline = true;
      } else {
        customClass = bare;
      }
    }
  }

  return { tailwindToken, hasViewTimeline, cssClass, customClass };
}

/** Detect JS-driven animation hooks on Vue/Svelte/Astro/HTML templates so Glide leaves them alone. */
export function detectTemplateJsAnimation(
  openingTag: string,
  fullCode: string,
  attrs?: { id?: string | null; ref?: string | null },
): JsAnimationDetection | null {
  if (/\b(?:transition|in|out|animate):[A-Za-z_$][\w$]*/.test(openingTag)) {
    return { library: 'motion-js', reason: 'Element uses a Svelte JS transition/animate directive.' };
  }
  if (/\bv-motion(?:-[A-Za-z0-9_-]+)?(?=\s|=|\/|>|$)/.test(openingTag)) {
    return { library: 'motion-js', reason: 'Element uses a Vue v-motion directive.' };
  }
  if (/\bdata-aos\s*=/.test(openingTag)) {
    return { library: 'motion-js', reason: 'Element is animated by AOS (data-aos).' };
  }
  if (/\bdata-gsap\b/.test(openingTag)) {
    return { library: 'gsap', reason: 'Element is marked for GSAP animation (data-gsap).' };
  }
  if (/\bfrom\s+['"]gsap(?:\/[^'"]*)?['"]|\bgsap\.(?:to|from|fromTo|timeline)\s*\(/.test(fullCode)) {
    const id = attrs?.id?.trim();
    const ref = attrs?.ref?.trim();
    const targetsId = id && new RegExp(`['"]#${id.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}['"]`).test(fullCode);
    const targetsRef = ref && new RegExp(`\\bgsap\\.(?:to|from|fromTo)\\s*\\(\\s*${ref.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?:\\.value|\\.current)?\\b`).test(fullCode);
    if (targetsId || targetsRef) {
      return { library: 'gsap', reason: `Element is targeted by GSAP in this file (${targetsId ? `#${id}` : ref}).` };
    }
  }
  return null;
}
