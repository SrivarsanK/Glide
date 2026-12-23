import type { SourceChange } from '@srivarsank/core';

/**
 * Click interactions: reads one from an element's rendered attributes and plans the single
 * source change that writes it. Self-contained, because the editor embeds it as source text.
 */
export function createInteractions() {
  type Info = { tag: string; href: string | null; target: string | null; rel: string | null;
    type?: string | null; popoverTarget?: string | null; popoverAction?: string | null; inPopover?: string | null; overlayMixed?: boolean;
    transition?: string | null };
  type Action = 'none' | 'page' | 'url' | 'scroll' | 'open-overlay' | 'close-overlay';
  type Choice = { action: Action; value: string; newTab?: boolean; transition?: 'dissolve' | 'none' };

  /** The interaction an element has now; the source is its only record. */
  function read(info: Info | null): Choice {
    if (info && info.tag === 'button' && info.popoverTarget) {
      return { action: info.popoverAction === 'hide' ? 'close-overlay' : 'open-overlay', value: info.popoverTarget };
    }
    if (!info || info.tag !== 'a' || info.href === null) return { action: 'none', value: '' };
    if (info.href.startsWith('#')) return { action: 'scroll', value: info.href.slice(1) };
    if (/^[a-z][a-z0-9+.-]*:/i.test(info.href)) return { action: 'url', value: info.href, newTab: info.target === '_blank' };
    return { action: 'page', value: info.href, transition: info.transition === 'none' ? 'none' : 'dissolve' };
  }

  /** What is wrong with a choice, or '' when it can be written. */
  function problem(choice: Choice, ids: string[], overlays: string[] = [], info?: Info | null): string {
    const value = choice.value.trim();
    if (choice.action === 'page' && !value.startsWith('/')) return 'A page path starts with /, like /pricing.';
    if (choice.action === 'url' && !/^(https?:\/\/|mailto:|tel:)\S/i.test(value)) return 'Enter a web address (https://…), a mailto: or a tel: link.';
    if (choice.action === 'scroll' && !ids.includes(value)) return 'Choose an element on this page that has an id.';
    const overlay = choice.action === 'open-overlay' || choice.action === 'close-overlay';
    // A submit button would send its form instead of toggling the overlay.
    if (overlay && info && info.tag === 'button' && info.type && info.type !== 'button') return 'This button submits a form. Change its type to "button" first.';
    if (choice.action === 'open-overlay' && !overlays.includes(value)) {
      return 'Choose an overlay. To make one, give a frame an id and the popover attribute (Add attribute).';
    }
    if (choice.action === 'close-overlay' && info && info.overlayMixed) {
      return 'This element renders in more than one overlay, so one Close target cannot fit them all. Give each overlay its own button in source.';
    }
    if (choice.action === 'close-overlay' && !(info && info.inPopover)) return 'Close overlay works on a button inside an overlay that has an id.';
    // A popover target is found by id, so a shared id could close a different element.
    if (choice.action === 'close-overlay' && !overlays.includes(info!.inPopover!)) return 'The overlay around this button shares its id with another element. Give it a unique id first.';
    return '';
  }

  /** One `retag` change: the element becomes a link or an overlay button, or stops being one. */
  function plan(choice: Choice, info: Info): SourceChange {
    // Only the rel this panel writes for a new tab is removed; a rel written by hand stays.
    const ownRel = info.rel === 'noopener noreferrer';
    const noOverlay = { popoverTarget: null, popoverTargetAction: null };
    const noLink = { href: null, target: null, ...(ownRel ? { rel: null } : {}), 'data-transition': null };
    // A hand-written rel keeps the <a>; without href it is no longer a link, which read() already treats as none.
    const keepAnchor = info.tag === 'a' && !!info.rel && !ownRel;
    if (choice.action === 'none') return { type: 'retag', tagName: info.tag === 'a' && !keepAnchor ? 'div' : info.tag, attributes: { ...noLink, ...noOverlay } };
    if (choice.action === 'open-overlay' || choice.action === 'close-overlay') {
      const target = choice.action === 'close-overlay' ? info.inPopover! : choice.value.trim();
      return { type: 'retag', tagName: 'button', attributes: { ...noLink, type: 'button', popoverTarget: target,
        popoverTargetAction: choice.action === 'close-overlay' ? 'hide' : null } };
    }
    const newTab = choice.action === 'url' && !!choice.newTab;
    const href = choice.action === 'scroll' ? '#' + choice.value.trim() : choice.value.trim();
    const page = choice.action === 'page';
    const skip = page && choice.transition === 'none';
    // A button's `type` means nothing on a link, and the retag refuses to leave it behind.
    return { type: 'retag', tagName: 'a', ...(page ? { pageTransition: skip ? 'none' : 'dissolve' } : {}),
      attributes: { href, target: newTab ? '_blank' : null, ...noOverlay, 'data-transition': skip ? 'none' : null,
      ...(!newTab && ownRel ? { rel: null } : {}), ...(info.tag === 'button' ? { type: null } : {}) } };
  }

  /** The classes an element changes to while hovered, pressed or focused (base scope only). */
  function states(className: string) {
    const found: Record<string, string[]> = { hover: [], active: [], 'focus-visible': [] };
    for (const name of className.split(/\s+/)) {
      const match = name.match(/^(hover|active|focus-visible):(.+)$/);
      if (match) found[match[1]].push(match[2]);
    }
    return found;
  }

  /** The element's own animation (base scope), from its classes or inline style; '' duration means none. */
  function animation(className: string, style: string) {
    const ease: Record<string, string> = { linear: 'linear', in: 'ease-in', out: 'ease-out', 'in-out': 'ease-in-out' };
    const own = ' ' + className + ' ';
    // Inline declarations win over classes, so they are what the element actually uses.
    const inline = (name: string) => style.match(new RegExp('(?:^|;)\\s*' + name + '\\s*:\\s*([^;]+)'))?.[1].trim();
    const classDuration = own.match(/ duration-(\d+) /) ? own.match(/ duration-(\d+) /)![1] + 'ms' : own.match(/ duration-\[([^\]]+)\] /)?.[1];
    // A transition utility on its own brings Tailwind's default duration.
    const utility = / transition(-(all|colors|opacity|shadow|transform))? /.test(own);
    const duration = inline('transition-duration') ?? classDuration ?? (utility ? '150ms' : '');
    const easing = inline('transition-timing-function')
      ?? (own.match(/ ease-(linear|in-out|in|out) /) ? ease[own.match(/ ease-(linear|in-out|in|out) /)![1]] : own.match(/ ease-\[([^\]]+)\] /)?.[1])
      ?? 'ease-out';
    return { duration, easing, inline: inline('transition-duration') !== undefined || inline('transition-timing-function') !== undefined };
  }

  /** The name that matches this element to one on another page, or ''. */
  function sharedName(className: string, style: string) {
    const fromStyle = style.match(/(?:^|;)\s*view-transition-name\s*:\s*([\w-]+)/);
    const fromClass = className.match(/\[view-transition-name:([\w-]+)\]/);
    return (fromStyle && fromStyle[1]) || (fromClass && fromClass[1]) || '';
  }

  return { read, problem, plan, states, animation, sharedName };
}
