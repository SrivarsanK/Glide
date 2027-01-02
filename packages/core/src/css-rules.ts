import postcss, { type AtRule, type ChildNode, type Container, type Declaration, type Root, type Rule } from 'postcss';
import { camelToKebab } from './style-utils.js';

/** Which rule of a class to change: the one for a state, and the one from a screen width up. */
export interface ClassRuleScope {
  pseudoState?: string;
  /** In px or rem. */
  minWidth?: string;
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
  // Another stylesheet can make the text vertical too. The editor then tells after the save that the value does not show, but it checks the normal look only.
  const vertical = !!(scope.pseudoState || scope.minWidth) || /writing-mode\s*:\s*(?!horizontal|\s)/i.test(css);
  const where = `${selector}${scope.minWidth ? ` from ${scope.minWidth} up` : ''}`;
  const matches = containers(root).filter(one => one.selectors.includes(selector) && sameWidth(one.widths, scope.minWidth));
  const own = matches.filter(one => one.selectors.length === 1).map(one => one.node);
  if (!own.length) refuse(`The stylesheet has no rule that is just for ${where}. Add one in source first.`);
  for (const [property, value] of entries) {
    const setters = matches.filter(one => declarations(one.node).some(decl => overlap(nameOf(decl), property, vertical)));
    if (setters.some(one => one.selectors.length > 1)) refuse(`A rule that ${where} shares with other selectors sets ${property}. Edit it in source.`);
    if (setters.length > 1 || (!setters.length && own.length > 1)) refuse(`The stylesheet has more than one rule for ${where}. Edit ${property} in source.`);
    write(setters[0]?.node ?? own[0], property, value, where, vertical);
  }
  return root.toString();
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
    for (const [names, from] of value.split(',').map(part => part.trim().split(/\s+from\s+/))) {
      found ||= names.split(/\s+/).includes(className) && isSheet(from?.slice(1, -1));
    }
  });
  return found;
}

/** Every block with declarations, with its whole selectors and the widths it is for. One under another condition is left out. */
function containers(root: Root): { node: Rule | AtRule; selectors: string[]; widths: string[] }[] {
  const found: { node: Rule | AtRule; selectors: string[]; widths: string[] }[] = [];
  const visit = (parent: Container, outer: string[], widths: string[]) => parent.each(node => {
    if (node.type === 'rule') {
      const selectors = node.selectors.flatMap(text => nested(text.replace(/:local\(([^()]*)\)/g, '$1').trim(), outer));
      found.push({ node, selectors, widths });
      visit(node, selectors, widths);
    } else if (node.type === 'atrule' && node.nodes) {
      const width = /^\(\s*(?:min-width\s*:|width\s*>=)\s*([\d.]+(?:px|rem|em))\s*\)$/.exec(node.params)?.[1];
      if (node.name !== 'layer' && !(node.name === 'media' && width)) return;
      const inside = width ? [...widths, width] : widths;
      if (outer.length) found.push({ node, selectors: outer, widths: inside });
      visit(node, outer, inside);
    }
  });
  visit(root, [], []);
  return found;
}

/** `&` is the selector around it. Without one, the selector is for what is inside. */
function nested(text: string, outer: string[]): string[] {
  if (!outer.length) return [text];
  return outer.map(around => text.includes('&') ? text.replaceAll('&', around) : `${around} ${text}`);
}

const pixels = (width: string) => parseFloat(width) * (/em$/.test(width) ? 16 : 1);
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
