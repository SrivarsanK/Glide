import type { SourceEdit } from '@srivarsank/core';

/** A preview ends a second after the save. After that, a page that builds slowly is asked again. */
const WAITS = [1200, 1000, 2000];

interface ClassCheckOptions {
  /** The selected element, when its styles go into a CSS class. */
  selected(): { source: string; className: string } | null;
  /** Asks the page which of these styles something else decides on the element. */
  ask(source: string, styles: Record<string, string>): Promise<string[] | null>;
  warn(message: string): void;
}

/** A rule can lose to a stronger one or to the element's own style. This tells the user when a saved style does not show. */
export function createClassCheck({ selected, ask, warn }: ClassCheckOptions) {
  let styles: Record<string, string> = {}, round = 0;

  function cancel(): void {
    styles = {};
    round++;
  }

  /** For every save, also an undo. The message offers to undo the last one, so anything that is not for the class ends the check. */
  function saved(edits: SourceEdit[]): void {
    const at = selected(), own: Record<string, string> = {};
    for (const { breakpoint, pseudoState, change } of edits) {
      // Another width or state can be the one on screen, so only the normal look is checked.
      if (breakpoint || pseudoState || change.breakpoint || change.pseudoState) continue;
      if (change.classTarget?.kind !== 'css-class' || change.classTarget.className !== at?.className) continue;
      Object.assign(own, change.type === 'class' ? { [change.property!]: change.value } : change.value);
    }
    for (const name of Object.keys(own)) if (own[name] === '') delete own[name];
    if (!at || !Object.keys(own).length) return cancel();
    Object.assign(styles, own);
    void check(at, ++round);
  }

  async function check(at: { source: string; className: string }, mine: number): Promise<void> {
    let lost: string[] = [];
    for (const wait of WAITS) {
      await new Promise(resolve => setTimeout(resolve, wait));
      if (mine !== round) return;
      if (selected()?.source !== at.source) return cancel();
      lost = await ask(at.source, styles) ?? [];
      if (mine !== round) return;
      if (!lost.length) return cancel();
    }
    cancel();
    warn(`Saved in .${at.className}, but this element shows another ${lost.join(', ')}. Its own style or a stronger rule wins.`);
  }

  return { saved };
}
