/**
 * E3 Layer separation: workspace-only lock/hide flags per artboard (stored in
 * editor localStorage, never in source) and select-behind cycling helper.
 * Self-contained (no imports), because editor-html.ts embeds its source text.
 */
export function createLayerSeparation(storage?: { getItem(key: string): string | null; setItem(key: string, value: string): void } | null, storageKey = 'glide_layer_workspace_v1') {
  type ArtboardFlags = { locked: string[]; hidden: string[] };
  type Persisted = Record<string, ArtboardFlags>;

  function normalizeSource(source: string): string {
    if (typeof source !== 'string') return '';
    return source.replace(/^(.+?:\d+:\d+):[a-fA-F0-9]+$/, '$1').trim();
  }

  function sanitizeList(value: unknown): string[] {
    if (!Array.isArray(value)) return [];
    const seen = new Set<string>();
    const out: string[] = [];
    for (let i = 0; i < value.length && out.length < 500; i++) {
      const clean = normalizeSource(String(value[i] || ''));
      if (clean && !seen.has(clean)) { seen.add(clean); out.push(clean); }
    }
    return out;
  }

  let state: Persisted = Object.create(null);

  function load(): void {
    state = Object.create(null);
    if (!storage) return;
    try {
      const raw = storage.getItem(storageKey);
      if (!raw) return;
      const parsed = JSON.parse(raw);
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return;
      for (const key of Object.keys(parsed)) {
        if (key === '__proto__' || key === 'constructor' || key === 'prototype') continue;
        const entry = parsed[key];
        if (!entry || typeof entry !== 'object') continue;
        const locked = sanitizeList(entry.locked);
        const hidden = sanitizeList(entry.hidden);
        if (locked.length || hidden.length) state[key] = { locked, hidden };
      }
    } catch (_) {}
  }

  function save(): void {
    if (!storage) return;
    try {
      const out: Record<string, ArtboardFlags> = {};
      for (const key of Object.keys(state)) {
        const entry = state[key];
        if (entry && (entry.locked.length || entry.hidden.length)) {
          out[key] = { locked: entry.locked.slice(), hidden: entry.hidden.slice() };
        }
      }
      storage.setItem(storageKey, JSON.stringify(out));
    } catch (_) {}
  }

  function ensure(artboardKey: string): ArtboardFlags {
    if (!state[artboardKey]) state[artboardKey] = { locked: [], hidden: [] };
    return state[artboardKey];
  }

  function toggleFlag(artboardKey: string, kind: 'locked' | 'hidden', source: string): boolean {
    const clean = normalizeSource(source);
    if (!artboardKey || !clean) return false;
    const entry = ensure(artboardKey);
    const list = entry[kind];
    const idx = list.indexOf(clean);
    let active = false;
    if (idx >= 0) {
      list.splice(idx, 1);
    } else {
      list.push(clean);
      active = true;
    }
    if (!entry.locked.length && !entry.hidden.length) delete state[artboardKey];
    save();
    return active;
  }

  function toggleLock(artboardKey: string, source: string): boolean {
    return toggleFlag(artboardKey, 'locked', source);
  }

  function toggleHide(artboardKey: string, source: string): boolean {
    return toggleFlag(artboardKey, 'hidden', source);
  }

  function isLocked(artboardKey: string, source: string): boolean {
    const clean = normalizeSource(source);
    const entry = state[artboardKey];
    return !!(clean && entry && entry.locked.indexOf(clean) >= 0);
  }

  function isHidden(artboardKey: string, source: string): boolean {
    const clean = normalizeSource(source);
    const entry = state[artboardKey];
    return !!(clean && entry && entry.hidden.indexOf(clean) >= 0);
  }

  function flagsFor(artboardKey: string): ArtboardFlags {
    const entry = state[artboardKey];
    return entry
      ? { locked: entry.locked.slice(), hidden: entry.hidden.slice() }
      : { locked: [], hidden: [] };
  }

  function pruneArtboards(validKeys: string[]): void {
    const keep = new Set(validKeys);
    let changed = false;
    for (const key of Object.keys(state)) {
      if (!keep.has(key)) { delete state[key]; changed = true; }
    }
    if (changed) save();
  }

  /** Given top-to-bottom stacked elements at a pointer, pick the next layer behind `current`. */
  function nextStackedTarget<T>(stack: T[], current: T | null): T | null {
    if (!stack || stack.length === 0) return null;
    if (!current) return stack[0];
    const idx = stack.indexOf(current);
    if (idx < 0) return stack[0];
    return stack[(idx + 1) % stack.length];
  }

  load();
  return {
    normalizeSource,
    toggleLock,
    toggleHide,
    isLocked,
    isHidden,
    flagsFor,
    pruneArtboards,
    nextStackedTarget,
  };
}
