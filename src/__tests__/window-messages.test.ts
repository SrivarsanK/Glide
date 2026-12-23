import { expect, test } from 'vitest';
import { artboardMessageAction, trustedArtboard, trustedWindowMessage } from '../../packages/core/src/window-messages.js';
import { getEditorHTML } from '../../packages/overlay/src/editor-html.js';
import { buildBridgeScript } from '../../packages/vite-plugin/src/index.js';
import { buildGlideBridgeInlineScript } from '../../packages/server/src/ws-server.js';
import { DEFAULT_CONFIG, relaxCspHeaderValue } from '../../packages/core/src/index.js';

test('requires the exact frame and origin and a well-formed Glide message', () => {
  const frame = {}, data = { type: 'glide:inline-text-edit' };
  const event = { source: frame, origin: 'http://localhost:7777', data };
  expect(trustedWindowMessage(event, frame, 'http://localhost:7777/proxy/')).toBe(true);
  expect(trustedWindowMessage({ ...event, source: {} }, frame, 'http://localhost:7777')).toBe(false);
  expect(trustedWindowMessage({ ...event, origin: 'https://evil.example' }, frame, 'http://localhost:7777')).toBe(false);
  for (const payload of [null, [], 'glide:edit', {}, { type: 'foreign' }]) expect(trustedWindowMessage({ ...event, data: payload }, frame, 'http://localhost:7777')).toBe(false);
  expect(trustedWindowMessage(event, frame, '')).toBe(false);
});

test('the served shell and both bridge paths embed the same boundary check', () => {
  for (const code of [getEditorHTML(), buildBridgeScript('data-gl-source', 'data-hover', 'data-selected', 8), buildGlideBridgeInlineScript(DEFAULT_CONFIG)]) {
    expect(code).toContain('event.source !== source');
    expect(code).toContain('event.origin !== origin');
  }
});

const ORIGIN = 'http://localhost:7777';
const artboard = (src = `${ORIGIN}/`) => ({ src, contentWindow: {} as unknown });
const from = (frame: { contentWindow: unknown }, over: object = {}) =>
  ({ source: frame.contentWindow, origin: ORIGIN, data: { type: 'glide:element-selected' }, ...over });
const trustedBy = (event: any, frames: any[]) => trustedArtboard(event, frames, trustedWindowMessage);

test('every artboard is trusted on its own window, not on the page it shares an origin with', () => {
  const page = artboard(), mirror = artboard(`${ORIGIN}/about?x=1`);
  expect(trustedBy(from(page), [page, mirror])).toBe(page);
  expect(trustedBy(from(mirror), [page, mirror])).toBe(mirror);
  // A relative URL is read against the editor, as the page preview's is.
  const relative = artboard('/about');
  expect(trustedArtboard(from(relative, { origin: 'http://127.0.0.1:7777' }), [artboard('http://127.0.0.1:7777/'), relative], trustedWindowMessage, 'http://127.0.0.1:7777/__glide/')).toBe(relative);
});

test('a window the editor did not embed as an artboard is never trusted', () => {
  const page = artboard(), mirror = artboard();
  const stranger = artboard();
  expect(trustedBy(from(stranger), [page, mirror])).toBeNull();
  // A frame nested inside an artboard (an embedded widget) is a different window from the artboard's.
  expect(trustedBy({ ...from(mirror), source: {} }, [page, mirror])).toBeNull();
  expect(trustedBy({ ...from(mirror), source: null }, [page, mirror])).toBeNull();
  expect(trustedBy({ ...from(mirror), source: undefined }, [page, mirror])).toBeNull();
});

test('an artboard that was removed stops being trusted, because the editor reads its frames per message', () => {
  const page = artboard(), mirror = artboard();
  const event = from(mirror);
  expect(trustedBy(event, [page, mirror])).toBe(mirror);
  expect(trustedBy(event, [page])).toBeNull();
  mirror.contentWindow = null;
  expect(trustedBy(event, [page, mirror])).toBeNull();
  expect(trustedBy({ ...event, source: null }, [page, mirror])).toBeNull();
});

test('each artboard must send the origin of its own URL and a well-formed Glide message', () => {
  const page = artboard(), mirror = artboard();
  for (const frame of [page, mirror]) {
    expect(trustedBy(from(frame, { origin: 'https://evil.example' }), [page, mirror])).toBeNull();
    expect(trustedBy(from(frame, { origin: 'http://localhost:7778' }), [page, mirror])).toBeNull();
    for (const data of [null, [], 'glide:edit', {}, { type: 'foreign' }, { type: 5 }, { type: 'glide:' + 'x'.repeat(80) }]) {
      expect(trustedBy(from(frame, { data }), [page, mirror])).toBeNull();
    }
  }
});

test('an artboard on another origin than the page is refused even when it speaks correctly for itself', () => {
  const page = artboard();
  for (const src of ['https://evil.example/', 'http://localhost:7778/', 'https://localhost:7777/', 'http://127.0.0.1:7777/', 'http://localhost.evil.example:7777/', 'data:text/html,<p>', 'about:blank', '']) {
    const foreign = artboard(src);
    const origin = (() => { try { return new URL(src).origin; } catch { return ORIGIN; } })();
    expect(trustedBy(from(foreign, { origin }), [page, foreign]), src).toBeNull();
  }
  // The page itself is still trusted when a foreign artboard sits beside it.
  const foreign = artboard('https://evil.example/');
  expect(trustedBy(from(page), [page, foreign])).toBe(page);
});

test('without a page there is nothing to anchor an artboard to', () => {
  const mirror = artboard();
  expect(trustedBy(from(mirror), [null, mirror])).toBeNull();
  expect(trustedBy(from(mirror), [undefined, mirror])).toBeNull();
  expect(trustedBy(from(mirror), [])).toBeNull();
  // An unloaded page (empty src) must never fall back to the editor base origin.
  const emptyPage = artboard('');
  const editorOriginArtboard = artboard('http://127.0.0.1:7777/__glide/');
  expect(trustedArtboard(
    from(editorOriginArtboard, { origin: 'http://127.0.0.1:7777' }),
    [emptyPage, editorOriginArtboard],
    trustedWindowMessage,
    'http://127.0.0.1:7777/__glide/',
  )).toBeNull();
});

test('only the active artboard is heard in full; another may report ready, answer a query, or take the stage by a click', () => {
  const action = (data: any, active: boolean, locked = false) => artboardMessageAction(data, active, locked);
  for (const type of ['glide:overlay', 'glide:inline-text-edit', 'glide:element-drag-end', 'glide:shortcut']) expect(action({ type }, true)).toBe('process');
  // Edits an artboard proposes, its hover and its tree are all in the coordinates of a stage that is elsewhere.
  for (const type of ['glide:element-hovered', 'glide:overlay', 'glide:dom-tree', 'glide:shortcut', 'glide:inline-text-edit', 'glide:text-edited',
    'glide:element-drag-start', 'glide:element-drag-end', 'glide:contextmenu', 'glide:resolve-source', 'glide:clear-selection', 'glide:element-deselected',
    'glide:marquee-move', 'glide:marquee-end', 'glide:unknown']) expect(action({ type }, false), type).toBe('ignore');
  expect(action({ type: 'glide:ready' }, false)).toBe('ready');
  expect(action({ type: 'glide:document-height' }, false)).toBe('size');
  expect(action({ type: 'glide:query-result' }, false)).toBe('process');
  expect(action({ type: 'glide:element-selected' }, false)).toBe('activate');
  expect(action({ type: 'glide:marquee-start' }, false)).toBe('activate');
  // A selection the editor told an artboard to drop may still be on its way; it is not a click.
  expect(action({ type: 'glide:element-selected', refresh: true }, false)).toBe('ignore');
});

test('a preview or a gesture in progress keeps the stage where it is', () => {
  expect(artboardMessageAction({ type: 'glide:element-selected' }, false, true)).toBe('ignore');
  expect(artboardMessageAction({ type: 'glide:marquee-start' }, false, true)).toBe('ignore');
  expect(artboardMessageAction({ type: 'glide:ready' }, false, true)).toBe('ready');
  expect(artboardMessageAction({ type: 'glide:document-height' }, false, true)).toBe('size');
  expect(artboardMessageAction({ type: 'glide:document-height' }, true, true)).toBe('process');
  expect(artboardMessageAction({ type: 'glide:element-selected' }, true, true)).toBe('process');
});

test('the served shell embeds the artboard rule next to the page rule', () => {
  const html = getEditorHTML();
  expect(html).toContain('originOf(frame) !== originOf(frames[0])');
  expect(html).toMatch(/data\.type === ['"]glide:marquee-start['"]/);
});

test('relaxCspHeaderValue strips frame-ancestors and preserves valid CSP headers across strings and arrays', () => {
  expect(relaxCspHeaderValue("default-src 'self'; frame-ancestors 'none'; script-src 'self'"))
    .toBe("default-src 'self'; script-src 'self'");
  expect(relaxCspHeaderValue(["frame-ancestors 'none'", "default-src 'none'"]))
    .toEqual(["default-src 'none'; script-src 'self'"]);
  expect(relaxCspHeaderValue("frame-ancestors 'none'")).toBeNull();
  expect(relaxCspHeaderValue(undefined)).toBeNull();
  expect(relaxCspHeaderValue(42)).toBeNull();
});
