import type { SourceEdit } from '@srivarsank/core';

/** A preview ends a second after the save. After that, a page that builds slowly is asked again. */
const WAITS = [1200, 1000, 2000];

interface Selected { source: string; className: string; stylesheet?: string }

interface ClassCheckOptions {
  /** The selected element, when its styles go into a CSS class. */
  selected(): Selected | null;
  /** Asks the page which of these styles something else decides on the element. */
  ask(source: string, styles: Record<string, string>): Promise<string[] | null>;
  warn(message: string): void;
}

/** A rule can lose to a stronger one or to the element's own style. This tells the user when a saved style does not show. */
export function createClassCheck({ selected, ask, warn }: ClassCheckOptions) {
  let round = 0;

  /** For every save, also an undo. The message offers to undo the last one, so each save ends the check of the one before. */
  function saved(edits: SourceEdit[]): void {
    const at = selected(), styles: Record<string, string> = {}, mine = ++round;
    for (const { breakpoint, pseudoState, sideEffectDigests, change } of edits) {
      // Another width or state can be the one on screen, so only the normal look is checked.
      if (breakpoint || pseudoState || change.breakpoint || change.pseudoState) continue;
      if (change.classTarget?.kind !== 'css-class' || change.classTarget.className !== at?.className || !(at?.stylesheet && sideEffectDigests?.[at.stylesheet])) continue;
      Object.assign(styles, change.type === 'class' ? { [change.property!]: change.value } : change.value);
    }
    for (const name of Object.keys(styles)) if (styles[name] === '') delete styles[name];
    if (at && Object.keys(styles).length) void check(at, styles, mine);
  }

  async function check(at: Selected, styles: Record<string, string>, mine: number): Promise<void> {
    const isOver = () => mine !== round || selected()?.source !== at.source;
    let lost: string[] = [];
    for (const wait of WAITS) {
      await new Promise(resolve => setTimeout(resolve, wait));
      if (isOver()) return;
      lost = await ask(at.source, styles) ?? [];
      if (isOver() || !lost.length) return;
    }
    warn(`Saved in .${at.className}, but this element shows another ${lost.join(', ')}. Its own style or a stronger rule wins.`);
  }

  return { saved };
}
