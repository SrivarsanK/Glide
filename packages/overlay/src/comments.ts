export interface CanvasComment {
  id: string;
  x: number;
  y: number;
  author: string;
  text: string;
  timestamp: number;
  /** The element under the pin, when there was one. */
  source?: string;
  tag?: string;
  /** The version of the file that `source` is a place in. Without it, the one the editor knows. */
  digest?: string;
  /** A request is a comment for the user's agent. */
  kind?: 'request';
  /** The anchored element was deleted. `source` stays its last reference. */
  gone?: boolean;
  /** Digest of the file before that delete. Matching bytes clear `gone`. */
  reviveDigest?: string;
  /** Digest of the file that deleted the anchor. */
  goneDigest?: string;
  /** History entry that deleted the anchor. Landing on it sets `gone` again. */
  goneEntry?: string;
  /** History entry whose bytes match `source`. A restoration before it detaches the anchor. */
  verifiedEntry?: string;
  /** The latest saves this anchor followed. Every open tab hears of an agent's save, and it moves the note once. */
  follows?: string[];
  done?: { note: string; at: number };
}

/** Canvas comments and agent requests. Self-contained, so the editor injects it with toString(). */
export function createComments() {
  /** Saved comments. Old ones, without an element, load unchanged; unreadable entries are dropped. */
  function load(raw: string | null): CanvasComment[] {
    try {
      const list = JSON.parse(raw || '[]');
      return Array.isArray(list) ? list.filter(item => item && typeof item.id === 'string') : [];
    } catch (_) {
      return [];
    }
  }

  /** After a save, each live anchor takes its element's new reference. A deleted one keeps its last reference. */
  function remap(list: CanvasComment[], map: (source: string) => string): CanvasComment[] {
    return list.map(item => (item.source && !item.gone ? { ...item, source: map(item.source) } : item));
  }

  function open(list: CanvasComment[]): CanvasComment[] {
    return list.filter(item => item.kind === 'request' && !item.done);
  }

  function resolve(list: CanvasComment[], id: string, note: string, at: number): CanvasComment[] {
    if (!open(list).some(item => item.id === id)) throw new Error('INVALID_TARGET: No open request has that id. Call get_requests for the open ones.');
    return list.map(item => (item.id === id ? { ...item, done: { note, at } } : item));
  }

  return { load, remap, open, resolve };
}
