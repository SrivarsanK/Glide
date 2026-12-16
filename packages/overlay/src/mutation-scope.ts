import type { MutationScope } from '@srivarsank/core';

interface ScopedChange extends Record<string, unknown> {
  type?: string;
  property?: string;
  value?: unknown;
  breakpoint?: string;
  pseudoState?: string;
  authoringRepresentation?: string;
  variant?: { group: string; option: string };
}

/** Shared by live edits and staging; capture scope when the user makes the edit. */
export function createMutationScope(read: () => MutationScope) {
  function capture<T extends ScopedChange>(change: T): T {
    if (!change?.type || !['class', 'multi-class', 'style', 'position', 'layout'].includes(change.type)) return change;
    return { ...read(), ...change };
  }
  function key(change: ScopedChange, property: string) {
    const variant = change.variant ? `${change.variant.group}=${change.variant.option}` : '';
    return JSON.stringify([change.breakpoint || '', change.pseudoState || '', change.authoringRepresentation || '', variant, property]);
  }
  function entries(change: ScopedChange): { key: string; change: ScopedChange }[] {
    change = capture(change);
    if (change.type && ['multi-class', 'style', 'layout'].includes(change.type) && change.value && typeof change.value === 'object') {
      return Object.entries(change.value).map(([property, value]) => ({
        key: key(change, property),
        change: change.type === 'multi-class'
          ? { ...change, type: 'class', property, value }
          : { ...change, value: { [property]: value } },
      }));
    }
    return [{ key: key(change, change.property || change.type || ''), change }];
  }
  return { capture, key, entries };
}
