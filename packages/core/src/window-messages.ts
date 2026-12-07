/** Shared by the shell and both injected bridges; no runtime imports. */
export function trustedWindowMessage(event: { source: unknown; origin: string; data: any }, source: unknown, url: string, base?: string): boolean {
  if (!source || event.source !== source || !url) return false;
  try {
    const origin = new URL(url, base).origin;
    if (origin === 'null' || event.origin !== origin) return false;
  } catch { return false; }
  const data = event.data;
  return !!data && typeof data === 'object' && !Array.isArray(data)
    && typeof data.type === 'string' && data.type.startsWith('glide:') && data.type.length <= 80;
}

type ArtboardFrame = { src: string; contentWindow: unknown } | null | undefined;

/**
 * The artboard a message came from, or null. Each artboard is held to the rule the page preview has
 * (trustedWindowMessage: its own window, and the origin of its own URL) and must also share the
 * page's origin; the first frame is the page. The frames are the editor's own iframes, read when the
 * message arrives, so a message can never add a window and a removed artboard stops being trusted at
 * once. The editor injects this function's source, so it stays self-contained.
 */
export function trustedArtboard<T extends ArtboardFrame>(
  event: { source: unknown; origin: string; data: any }, frames: T[], trusted: typeof trustedWindowMessage, base?: string,
): T | null {
  const originOf = (frame: ArtboardFrame) => { if (!frame || !frame.src) return ''; try { return new URL(frame.src, base).origin; } catch { return ''; } };
  for (const frame of frames) {
    if (!frame || !frame.contentWindow || frame.contentWindow !== event.source) continue;
    if (frame !== frames[0] && (!originOf(frames[0]) || originOf(frames[0]) === 'null' || originOf(frame) !== originOf(frames[0]))) return null;
    return trusted(event, frame.contentWindow, frame.src, base) ? frame : null;
  }
  return null;
}

/**
 * What the editor does with a message from a trusted artboard. Only the active artboard, the one
 * that owns the selection and the editing stage, is heard in full. Another artboard may say it is
 * ready, report its content height (the editor sizes only that artboard's own frame with it), answer
 * a query the editor asked it, or take the stage with a click (never a re-report of a selection it
 * was told to drop). Anything else is ignored: its coordinates belong to a stage that is not on it.
 * `locked` is a preview or a gesture in progress, when the stage must stay where it is.
 */
export function artboardMessageAction(
  data: { type: string; refresh?: boolean }, active: boolean, locked: boolean,
): 'process' | 'ready' | 'size' | 'activate' | 'ignore' {
  if (active || data.type === 'glide:query-result') return 'process';
  if (data.type === 'glide:ready') return 'ready';
  if (data.type === 'glide:document-height') return 'size';
  if (locked || data.refresh) return 'ignore';
  return data.type === 'glide:element-selected' || data.type === 'glide:marquee-start' ? 'activate' : 'ignore';
}
