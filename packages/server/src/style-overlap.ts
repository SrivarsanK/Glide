/** The sides that a name can mean. A logical one depends on how the text runs, so it can be either of two. */
const SIDES: Record<string, string> = { top: 't', right: 'r', bottom: 'b', left: 'l', block: 'tb', inline: 'rl' };
/** A corner named by how the text runs, or by where it is. */
const CORNER = /^border-(?:(start|end)|top|bottom)-.+-radius$/;
const BOX = /^(?:(margin|padding|inset|border|scroll-margin|scroll-padding)(?:-|$))?(?:(top|right|bottom|left|block|inline)(?:-(start|end))?(?:-|$))?(width|style|color)?$/;

const NOTHING = /^(?!)/;
/** What a property sets besides itself. One that is not here sets every longer name, as `background` does with `background-color`. */
const PARTS: Record<string, RegExp> = {
  all: /^/, border: /^border-image/, 'border-radius': /^border-.+-radius$/, columns: /^column-(?:count|width)$/,
  flex: /^flex-(?:grow|shrink|basis)$/, 'flex-flow': /^flex-(?:direction|wrap)$/, font: /^(?:font-.+|line-height)$/, gap: /^(?:row|column)-gap$/,
  grid: /^grid-(?:template|auto)/, 'grid-area': /^grid-(?:row|column)(?:-start|-end)?$/, outline: /^outline-(?!offset)/,
  overflow: /^overflow-(?:x|y|block|inline)$/, 'place-content': /^(?:align|justify)-content$/, 'place-items': /^(?:align|justify)-items$/,
  'place-self': /^(?:align|justify)-self$/, color: NOTHING, transform: NOTHING, perspective: NOTHING, content: NOTHING, clip: NOTHING,
};

function readBox(name: string) {
  const [, family, side, end, kind] = BOX.exec(name) ?? [];
  return family || side ? { family: family || 'inset', sides: side ? SIDES[side] : 'trbl', end, kind } : null;
}

/** Whether two inline styles, named as in CSS or as in a style object, set the same property or one a part of the other's. */
export function setSameStyle(a: string, b: string): boolean {
  // Nothing says what a spread or a computed name sets.
  if (/^[.[]/.test(a) || /^[.[]/.test(b)) return true;
  if (a.startsWith('--') || b.startsWith('--')) return a === b;
  const [one, other] = [a, b].map(name => name.replace(/[A-Z]/g, letter => `-${letter.toLowerCase()}`).replace(/^-(?:webkit|moz)-/, '')
    .replace(/^grid-(?=(?:row-|column-)?gap$)/, '').replace(/inline-size$/, 'width').replace(/block-size$/, 'height'));
  const [x, y] = [one, other].map(readBox);
  if (x && y) {
    return x.family === y.family && [...x.sides].some(side => y.sides.includes(side)) && (!x.end || !y.end || x.end === y.end)
      && (!x.kind || !y.kind || x.kind === y.kind);
  }
  const corners = [one, other].map(name => CORNER.exec(name));
  if (corners[0] && corners[1] && !corners[0][1] !== !corners[1][1]) return true;
  const sets = (name: string, part: string) => (PARTS[name] ? PARTS[name].test(part) : !readBox(name) && part.startsWith(`${name}-`));
  return one === other || sets(one, other) || sets(other, one);
}
