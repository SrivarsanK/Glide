import postcss, { type AtRule, type ChildNode, type Container, type Declaration, type Root, type Rule } from 'postcss';
import { camelToKebab } from './style-utils.js';

/** Which rule of a class to change: the one for a state, and the one from a screen width up. */
export interface ClassRuleScope {
  pseudoState?: string;
  /** In px or rem. */
  minWidth?: string;
  /** What the element always has, by the names in HTML. */
  attributes?: Record<string, string>;
}

const refuse = (reason: string): never => { throw new Error(`UNSUPPORTED_OPERATION: ${reason}`); };

/**
 * Writes style values into the rule that is just for this class, and leaves the rest of the stylesheet as it is.
 * With several rules for it, a property is changed where it is set.
 * Styles have the names that the Design panel uses. An empty value removes the property.
 */
export function writeClassRule(css: string, className: string, styles: Record<string, string>, scope: ClassRuleScope = {}): string {
  if (!/^-?[A-Za-z_][\w-]*$/.test(className)) refuse(`The class "${className}" has characters that CSS has to escape. Edit it in source.`);
  const entries = Object.entries(styles).map(([name, value]) => [checkedProperty(name), checkedValue(name, value)] as const);
  const root = parse(css), selector = `.${className}${scope.pseudoState ? `:${scope.pseudoState}` : ''}`;
  // After a save the editor tells when a value does not show, but it looks at the normal look only. What can go wrong in another one is refused here.
  const unchecked = !!(scope.pseudoState || scope.minWidth);
  // Another stylesheet can make the text vertical too.
  const vertical = unchecked || /writing-mode\s*:\s*(?!horizontal|\s)/i.test(css);
  const where = `${selector}${scope.minWidth ? ` from ${scope.minWidth} up` : ''}`;
  const all = containers(root), matches = all.filter(one => !one.condition && one.selectors.includes(selector) && sameWidth(one.widths, scope.minWidth));
  const own = matches.filter(one => one.selectors.length === 1);
  // Without a breakpoint, a rule for some widths is for another look.
  const from = pixels(scope.minWidth ?? '0'), to = scope.minWidth ? from : Infinity;
  const rivals = all.filter(one => unchecked && !matches.includes(one) && one.widths.every(width => pixels(width) <= from) && upTo(one.condition) >= to);
  if (!own.length) refuse(`The stylesheet has no rule that is just for ${where}. Add one in source first.`);
  for (const [property, value] of entries) {
    const setters = matches.filter(one => declarations(one.node).some(decl => overlap(nameOf(decl), property, vertical)));
    if (setters.some(one => one.selectors.length > 1)) refuse(`A rule that ${where} shares with other selectors sets ${property}. Edit it in source.`);
    if (setters.length > 1 || (!setters.length && own.length > 1)) refuse(`The stylesheet has more than one rule for ${where}. Edit ${property} in source.`);
    const target = setters[0] ?? own[0];
    const rival = rivals.find(one => declarations(one.node).some(decl => overlap(nameOf(decl), property, vertical) && canWin(one, decl, target, className, scope)));
    if (rival) refuse(`Another rule for ${rival.selectors.join(', ')}${rival.condition && ` in ${rival.condition}`} sets ${property} and can win over the one for ${where}. Edit it in source.`);
    write(target.node, property, value, where, vertical);
  }
  return root.toString();
}

/** Whether this declaration can win over the ones of the target, on an element with the class in this state. */
// shortcut: only rules that name the class are compared, and the order of two layers is not read. Ask the page instead once it can show a state.
function canWin(one: Block, decl: Declaration, target: Block, className: string, scope: ClassRuleScope): boolean {
  const [found, least] = [one, target].map(({ selectors }) => Math.max(0, ...selectors.map(text => weightOf(text, className, scope))));
  if (!found) return false;
  // The strongest selector of a list counts for what is nested in it, also when another one matches.
  const weight = one.inList ? Infinity : found;
  if (decl.important) return true;
  if (one.layer !== target.layer) return target.layer !== '';
  // Of two rules that count the same, one in a scope wins, and then the later one.
  return weight > least || (weight === least && (one.scope !== '' || decl.source!.start!.offset > target.node.source!.start!.offset));
}

/** The states that an element also has in this one. A rule for any other state is for another look. */
const WITH_STATE: Record<string, string[]> = { active: ['hover', 'focus', 'focus-within'], focus: ['focus-within'], 'focus-visible': ['focus', 'focus-within'] };

/** A part of a selector: a name with its sign, an attribute, or what is between two elements. A function also has what is in its parentheses. */
interface Part { text: string; inside?: string }

const QUOTED = String.raw`"(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*'`;
const PART = new RegExp(String.raw`${QUOTED}|\[(?:${QUOTED}|[^\]"'])*\]|(?:::?|[.#])?(?:[\w-]|[^\x00-\x7f]|\\(?:[\da-f]{1,6}\s?|.))+|[\s>+~]+|.`, 'gis');
/** Name, sign before the `=`, value with or without quotes, and flag. */
const ATTRIBUTE = new RegExp(String.raw`^\[\s*([\w-]+)\s*(?:([~|^$*]?)=\s*(?:(${QUOTED})|([^\s"'\]]+))\s*([is])?\s*)?\]$`, 'is');

const withoutEscapes = (text: string) => text.replace(/\\(?:[\da-f]{1,6}\s?|.)/gis, one => /^\\[\da-f]/i.test(one) ? unescaped(one) : one.slice(1));

function partsOf(selector: string): Part[] {
  const found: Part[] = [];
  let depth = 0;
  for (const [text] of selector.matchAll(PART)) {
    const last = found.at(-1);
    if (text === ')') depth--;
    if (depth > 0 && last) last.inside += text;
    else if (text === '(' && last) last.inside = '';
    else if (text !== ')') found.push({ text: text[0] === ':' ? text.toLowerCase() : text[0] === '.' ? withoutEscapes(text) : text });
    if (text === '(') depth++;
  }
  return found;
}
const listIn = ({ inside }: Part) => inside === undefined ? [] : postcss.list.comma(inside).map(partsOf);

/** Whether the value of an attribute matches, for each sign before the `=`. */
const MATCHES: Record<string, (has: string, value: string) => boolean> = {
  '': (has, value) => has === value,
  '~': (has, value) => has.split(/\s+/).includes(value),
  '|': (has, value) => has === value || has.startsWith(`${value}-`),
  '^': (has, value) => has.startsWith(value),
  '$': (has, value) => has.endsWith(value),
  '*': (has, value) => has.includes(value),
};

/** Whether an element that always has these attributes matches a part like `[type="radio" i]`. */
function alwaysMatches(text: string, attributes: Record<string, string>): boolean {
  const found = ATTRIBUTE.exec(text);
  // What is not read, such as `[*|type]`, can match.
  if (!found) return true;
  const [, key, sign = '', quoted, plain, flag] = found, has = attributes[key.toLowerCase()], value = quoted?.slice(1, -1) ?? plain;
  if (has === undefined) return false;
  if (value === undefined) return true;
  // HTML itself reads some values without regard to capitals, such as the one of `type`.
  const anyCase = flag ? /i/i.test(flag) : !/^(?:data|aria)-/i.test(key);
  const read = (one: string) => anyCase ? cssSpaces(one).toLowerCase() : cssSpaces(one);
  return MATCHES[sign](read(has), read(withoutEscapes(value)));
}

/** How much a selector counts for an element with the class in this state, or 0 when it is for something else. */
function weightOf(selector: string, className: string, { pseudoState: state = '', attributes = {} }: ClassRuleScope): number {
  const parts = partsOf(selector), last = parts.slice(parts.map(({ text }) => /^[\s>+~]/.test(text)).lastIndexOf(true) + 1);
  // `:not()` turns around what is in it. What is in `:has()` is another element.
  const isFor = (some: Part[], wanted = true): boolean => some.some(part => part.text === `.${className}` ? wanted
    : part.text !== ':has' && listIn(part).some(one => isFor(one, part.text === ':not' ? !wanted : wanted)));
  // Every name after `:global` has another name on the page.
  if (!isFor(last) || parts.some(({ text, inside }) => text === ':global' && inside === undefined)) return 0;
  if (last.some(({ text }) => /^::|^:(?:before|after|first-line|first-letter)$/.test(text))) return 0;
  // With another class or an attribute it is for another look, as `.tab.active` and `.tab[aria-selected]` are. An attribute that the element always has makes no difference.
  if (last.some(({ text }) => (text[0] === '.' && text !== `.${className}`) || text === ':global' || (text[0] === '[' && !alwaysMatches(text, attributes)))) return 0;
  const forOther = (some: Part[]): boolean => some.some(part => {
    if (part.text === ':not') return false;
    // One of the selectors in a list is enough.
    if (part.inside) return listIn(part).every(forOther);
    const found = /^:(hover|focus(?:-visible|-within)?|active|disabled)$/.exec(part.text)?.[1];
    return !!found && found !== state && !WITH_STATE[state]?.includes(found);
  });
  if (forOther(parts)) return 0;
  // What a function or an attribute counts is not read, so such a selector can win.
  const counted = parts.flatMap(part => part.text === ':global' ? partsOf(part.inside ?? '') : [part]);
  if (counted.some(({ text, inside }) => inside !== undefined || text[0] === '[')) return Infinity;
  const count = (start: RegExp) => counted.filter(({ text }) => start.test(text)).length;
  return count(/^#/) * 1e6 + count(/^[.:]/) * 1e3 + count(/^[a-z]/i);
}

function parse(css: string): Root {
  // PostCSS keeps the text of what nobody changes.
  try { return postcss.parse(css); } catch { return refuse('The stylesheet does not parse. Fix it in source first.'); }
}

function write(rule: Rule | AtRule, property: string, value: string, where: string, vertical: boolean): void {
  const all = declarations(rule), same = all.filter(decl => nameOf(decl) === property), old = same[0];
  if (same.length > 1) refuse(`The rule for ${where} sets ${property} more than once. Edit it in source.`);
  const others = all.filter(decl => decl !== old && overlap(nameOf(decl), property, vertical));
  // A later one wins over the value, and an earlier one comes back when the value is removed.
  const other = others.find(decl => !old || !value || all.indexOf(decl) > all.indexOf(old));
  if (!old && !value && !others.length) return;
  if (other) refuse(`The rule for ${where} also sets ${other.prop}, which can decide ${property} too. Edit it in source.`);
  if (old?.important || others.some(decl => decl.important)) refuse(`The rule for ${where} sets ${property} with !important. Edit it in source.`);
  if (/\S/.test(old?.raws.before ?? '')) refuse(`The rule for ${where} sets ${property} for old browsers only. Edit it in source.`);
  if (old?.raws.value) refuse(`The value of ${property} for ${where} has a comment in it. Edit it in source.`);
  if (old && value) old.value = value;
  else if (old) old.remove();
  else append(rule, property, value, all.at(-1));
}

/** A new declaration goes after the last one and looks like it. */
function append(rule: Rule | AtRule, prop: string, value: string, last: Declaration | undefined): void {
  const nodes = rule.nodes as ChildNode[], beside = last ?? nodes[0];
  // Only the white space: the raw text can hold a comment or a `*` for old browsers too. A long value can start on the next line.
  const between = last?.raws.between?.match(/^\s*:\s*/)?.[0];
  const raws = { before: beside?.raws.before?.match(/^\s*/)![0], between: between?.includes('\n') ? ': ' : between };
  const decl = postcss.decl({ prop, value, raws });
  if (last) last.after(decl);
  else rule.prepend(decl);
  if (!beside) Object.assign(rule.raws, { semicolon: true, after: undefined });
}

const nameOf = ({ prop }: Declaration) => prop.startsWith('--') ? prop : prop.toLowerCase();

const declarations = (rule: Container) => (rule.nodes ?? []).filter((node): node is Declaration => node.type === 'decl');

/** Whether a rule gives this class to its own elements too. `isSheet` gets the file that the class comes from, or nothing for a class of this stylesheet. */
export function composesClass(css: string, className: string, isSheet: (from?: string) => boolean): boolean {
  let found = false;
  parse(css).walkDecls(/^compose(?:s|-with)$/i, ({ value }) => {
    for (const [names, from] of cssSpaces(unescaped(value)).split(',').map(part => part.trim().split(/\s+from\s+/))) {
      found ||= names.split(/\s+/).includes(className) && isSheet(from?.slice(1, -1));
    }
  });
  return found;
}

/** Text with each `\u002e` and `\x2e` of JavaScript and each `\2e` of CSS as the letter that it is. */
export function unescaped(text: string): string {
  return text.replace(/\\(?:u\{([\da-f]{1,6})\}|u([\da-f]{4})|x([\da-f]{2})|([\da-f]{1,6})[ \t\n\f]?)/gi, (all, ...codes: string[]) => {
    const code = parseInt(codes.find(Boolean)!, 16);
    return code > 0x10ffff ? all : String.fromCodePoint(code);
  });
}

/** JavaScript takes a no-break space for white space. In CSS it is a letter, so here it gets to be one that no name has. */
const cssSpaces = (text: string) => text.replace(/[^\S \t\n\f\r]/g, '\uFFFD');

/** A block with declarations, with its whole selectors, whether a list of selectors is around it, the widths it is for, its layer, the root of its scope, and any condition around it. */
interface Block { node: Rule | AtRule; selectors: string[]; inList: boolean; widths: string[]; layer: string; scope: string; condition: string }

function containers(root: Root): Block[] {
  const found: Block[] = [];
  const visit = (parent: Container, outer: Omit<Block, 'node'>) => parent.each(node => {
    if (node.type === 'rule') {
      const selectors = postcss.list.comma(cssSpaces(node.selector)).flatMap(text => nested(text.replace(/:local\(([^()]*)\)/g, '$1').replace(/:scope(?![\w-])/g, `:is${outer.scope}`).trim(), outer.selectors));
      const inList = outer.selectors.length > 1;
      found.push({ ...outer, node, selectors, inList });
      visit(node, { ...outer, selectors, inList });
    } else if (node.type === 'atrule' && node.nodes) {
      const width = node.name === 'media' && /^\(\s*(?:min-width\s*:|width\s*>=)\s*([\d.]+(?:px|rem|em))\s*\)$/.exec(node.params)?.[1];
      const inside = { ...outer };
      if (width) inside.widths = [...outer.widths, width];
      else if (node.name === 'layer') inside.layer += `${node.params}.`;
      else inside.condition = `@${node.name} ${node.params}`.trim();
      if (node.name === 'scope') inside.scope = node.params.replace(/\)\s*to\s*\(.*/s, ')') || '(*)';
      if (outer.selectors.length) found.push({ ...inside, node });
      visit(node, inside);
    }
  });
  visit(root, { selectors: [], inList: false, widths: [], layer: '', scope: '', condition: '' });
  return found;
}

/** An `&` that is not in quotes and not escaped. */
const AROUND = new RegExp(String.raw`${QUOTED}|\\.|(&)`, 'gs');
/** `&` is the selector around it. Without one, the selector is for what is inside. */
function nested(text: string, outer: string[]): string[] {
  if (!outer.length) return [text];
  return outer.map(around => {
    const inside = text.replace(AROUND, (all, own) => own ? around : all);
    return inside === text ? `${around} ${text}` : inside;
  });
}

const pixels = (width: string) => parseFloat(width) * (/em$/.test(width) ? 16 : 1);
/** The largest width that a condition is for. */
const upTo = (condition: string) => pixels(/^@media (?:screen and )?\(\s*(?:max-width\s*:|width\s*<=?)\s*([\d.]+(?:px|rem|em))\s*\)$/.exec(condition)?.[1] ?? 'Infinity');
const sameWidth = (widths: string[], wanted: string | undefined) => wanted ? widths.length === 1 && pixels(widths[0]) === pixels(wanted) : !widths.length;

function checkedProperty(name: string): string {
  const property = camelToKebab(name);
  return /^(?:--[\w-]+|-?[a-z][a-z-]*)$/.test(property) ? property : invalid(`"${name}" is not a CSS property.`);
}

/** A value must stay one value: it cannot end the declaration, load something, or open what it does not close. */
function checkedValue(name: string, value: string): string {
  if (value === '') return value;
  const one = value.trim();
  if (!one || /^[-+]=|[;{}<\\\n\r]|\/\*|\*\/|!|@import|\b(?:url|src|image-set|expression)\s*\(/i.test(one)) invalid(`"${value}" cannot be written as the value of ${name}.`);
  let back: Root | undefined;
  try { back = postcss.parse(`a{b:${one}}`); } catch { /* Refused below. */ }
  const closed = (one.match(/\(/g)?.length ?? 0) === (one.match(/\)/g)?.length ?? 0);
  return closed && back?.toString() === `a{b:${one}}` ? one : invalid(`"${value}" cannot be written as the value of ${name}.`);
}

const invalid = (reason: string): never => { throw new Error(`INVALID_PROP: ${reason}`); };

const SIDES = ['top', 'right', 'bottom', 'left'];
// The direction of the page decides on which side the inline start is, so it counts as both.
// Block is top to bottom here, and `singles` adds the rest for vertical text.
const LOGICAL: Record<string, string[]> = {
  ...Object.fromEntries(['inline', 'inline-start', 'inline-end'].map(side => [side, ['left', 'right']])), block: ['top', 'bottom'], 'block-start': ['top'], 'block-end': ['bottom'],
};
const parts = (name: string, ...ends: string[]) => ends.map(end => `${name}-${end}`);
const radii = (...rows: string[]) => rows.flatMap(row => [`border-${row}-left-radius`, `border-${row}-right-radius`]);
const SHORTHANDS = new Map<string, string[]>([
  ['border-radius', radii('top', 'bottom')],
  ...['start', 'end'].flatMap((one): [string, string[]][] => [[`border-start-${one}-radius`, radii('top')], [`border-end-${one}-radius`, radii('bottom')]]),
  ...['', 'min-', 'max-'].flatMap((one): [string, string[]][] => [[`${one}inline-size`, [`${one}width`]], [`${one}block-size`, [`${one}height`]]]),
  ['background', parts('background', 'color', 'image', 'position', 'size', 'repeat', 'origin', 'clip', 'attachment')], ['background-position', parts('background-position', 'x', 'y')],
  ['font', [...parts('font', 'style', 'variant', 'weight', 'stretch', 'size', 'family'), 'line-height']],
  ['flex', parts('flex', 'grow', 'shrink', 'basis')], ['flex-flow', parts('flex', 'direction', 'wrap')],
  ['gap', ['row-gap', 'column-gap']], ['grid-gap', ['row-gap', 'column-gap']], ['grid-row-gap', ['row-gap']], ['grid-column-gap', ['column-gap']],
  ['overflow', parts('overflow', 'x', 'y')], ['overflow-inline', ['overflow-x']], ['overflow-block', ['overflow-y']], ['overscroll-behavior', parts('overscroll-behavior', 'x', 'y')],
  ['outline', parts('outline', 'width', 'style', 'color')], ['column-rule', parts('column-rule', 'width', 'style', 'color')],
  ['text-decoration', parts('text-decoration', 'line', 'style', 'color', 'thickness')], ['text-emphasis', parts('text-emphasis', 'style', 'color')],
  ['white-space', ['white-space-collapse', 'text-wrap-mode']], ['text-wrap', parts('text-wrap', 'mode', 'style')], ['word-wrap', ['overflow-wrap']],
  ['list-style', parts('list-style', 'type', 'position', 'image')], ['columns', ['column-width', 'column-count']],
  ['grid-row', parts('grid-row', 'start', 'end')], ['grid-column', parts('grid-column', 'start', 'end')], ['grid-area', ['grid-row', 'grid-column']],
  ['grid-template', parts('grid-template', 'rows', 'columns', 'areas')], ['grid', ['grid-template', ...parts('grid-auto', 'rows', 'columns', 'flow')]],
  ['place-items', ['align-items', 'justify-items']], ['place-content', ['align-content', 'justify-content']], ['place-self', ['align-self', 'justify-self']],
  ['transition', parts('transition', 'property', 'duration', 'timing-function', 'delay', 'behavior')],
  ['animation', parts('animation', 'name', 'duration', 'timing-function', 'delay', 'iteration-count', 'direction', 'fill-mode', 'play-state', 'timeline')],
  ['mask', parts('mask', 'image', 'position', 'size', 'repeat', 'origin', 'clip', 'composite', 'mode')], ['container', parts('container', 'name', 'type')],
]);

/** The single properties that this one sets. */
function singles(property: string, vertical = false): string[] {
  if (vertical) {
    // Inline and block change places, and every corner can be the first one.
    const turned = property.replace(/(inline|block)(?:-start|-end)?/, (_all, one) => one === 'block' ? 'inline' : 'block').replace(/^border-(?:start|end)-(?:start|end)-/, 'border-');
    return [...singles(property), ...singles(turned)];
  }
  const box = /^(margin|padding|border|inset|scroll-margin|scroll-padding)(?:-(top|right|bottom|left|(?:inline|block)(?:-start|-end)?))?(?:-(width|style|color))?$/.exec(property);
  if (!box) return SHORTHANDS.get(property)?.flatMap(one => singles(one)) ?? [property];
  const [, name, side, kind] = box, sides = side ? LOGICAL[side] ?? [side] : SIDES;
  if (name === 'inset') return sides;
  return sides.flatMap(one => name === 'border' ? (kind ? [kind] : ['width', 'style', 'color']).map(end => `border-${one}-${end}`) : `${name}-${one}`);
}

function overlap(a: string, b: string, vertical: boolean): boolean {
  if (a === 'all' || b === 'all') return !a.startsWith('--') && !b.startsWith('--');
  const set = singles(a, vertical);
  return singles(b, vertical).some(one => set.includes(one));
}
