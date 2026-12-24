import { placeArtboard, readArtboardLayout, snapArtboard } from '../artboard-layout.js';
import { fillRoute, proxyPath, routeParams, routeSrc } from '../artboards.js';
import { previewFrameOrigin, previewTargetFrames, previewWidths } from '../previews.js';

type Breakpoints = [name: string, minWidth: string][] | null;
type RouteArtboard = ReturnType<typeof readArtboardLayout>['routes'][number];
type SnapLines = ReturnType<typeof snapArtboard>['lines'];
interface Point { x: number; y: number }
interface NamedWidth { name: string; width: number }

/** An artboard other than the page. Its key survives a render. A height of 0 fits the content. */
type ArtboardSpec = NamedWidth & { key: string; height: number; scheme: RouteArtboard['scheme'] }
  & ({ kind: 'breakpoint' } | { kind: 'route'; id: number; path: string });

interface ArtboardsOptions {
  dom: {
    /** The page itself: the first artboard, which owns the route and the viewport size. */
    page: HTMLIFrameElement;
    /** Holds every other artboard. */
    host: HTMLElement;
    container: HTMLElement;
    breakpointsButton: HTMLElement;
    breakpointSelect: HTMLSelectElement;
  };
  /** Where this project's layout is kept in this browser. It is workspace state and never reaches source. */
  layoutKey: string;
  /** The proxy path of the standalone server, empty when the app's own server hosts the editor. */
  appBase: string;
  /** What the editor holds for every page it embeds. */
  canvas(): { zoom: number; snapObject: boolean; snapPixel: boolean; componentRoots: string[]; guides: unknown[] };
  /** Whether the Select tool is on. */
  selecting(): boolean;
  selectedSource(): string;
  /** The address the page last reported, empty before it does. */
  pageHref(): string;
  toast(kind: 'error', message: string): void;
  commitField(): void;
  clearSelection(): void;
  synced(frame: HTMLIFrameElement): void;
  activated(frame: HTMLIFrameElement): void;
  rendered(keys: Set<string>): void;
  /** The address the artboards show may have changed. */
  addressed(): void;
  /** An artboard has another width, so other breakpoints reach it. */
  widthChanged(): void;
  resized(width: number, height: number): void;
}

const MAX_ROUTE_ARTBOARDS = 12;
const ARTBOARD_GAP = 60;
/** What moves with the editing stage from one artboard to another. */
const STAGE_IDS = ['grid-overlay', 'iframe-blocker', 'draw-preview', 'overlay-svg', 'comments-container', 'asset-drop-shield'];

function columnRect(column: HTMLElement) {
  return { x: parseFloat(column.style.left) || 0, y: parseFloat(column.style.top) || 0, width: column.offsetWidth, height: column.offsetHeight };
}

function placeColumn(column: HTMLElement, point: Point): void {
  column.style.left = point.x + 'px';
  column.style.top = point.y + 'px';
}

/**
 * The artboards on the canvas: the page, the page again at other breakpoints, and other pages of the app. All are
 * real pages with the bridge in them, trusted one by one (trustedArtboard) and never added by a message. The editing
 * stage (selection, handles, guides, tools) sits on one of them, the active artboard, and moves when a click selects
 * somewhere else.
 */
export function createArtboards(options: ArtboardsOptions) {
  const { appBase } = options;
  const { page, host, container, breakpointsButton, breakpointSelect } = options.dom;
  /** Null while the page has the stage. */
  let activeMirror: HTMLIFrameElement | null = null;
  let pageWidth = 1440;
  let breakpointsOn = false;
  let breakpoints: Breakpoints = null;
  /** The width the page had before a swap, when no breakpoint has it. */
  let displaced: NamedWidth | null = null;
  let knownRoutes: { path: string }[] = [];
  /** The page was given an address and has not reported ready yet. */
  let loading = false;
  let justDragged = false;

  let saved: string | null = null;
  try { saved = localStorage.getItem(options.layoutKey); } catch { /* no storage: the layout lasts for this visit */ }
  const layout = readArtboardLayout(saved, MAX_ROUTE_ARTBOARDS);
  let routes = layout.routes, lastRouteId = layout.seq;
  const positions = layout.positions;

  function save(): void {
    try { localStorage.setItem(options.layoutKey, JSON.stringify({ version: 1, seq: lastRouteId, routes, positions })); } catch { /* as above */ }
  }

  /** A change to the page artboards is one save and one render. */
  function commit(): void {
    save();
    render();
  }

  const active = () => (activeMirror?.isConnected ? activeMirror : page);
  const frames = () => [page, ...host.querySelectorAll<HTMLIFrameElement>('iframe.breakpoint-mirror')];
  const columns = () => [...host.querySelectorAll<HTMLElement>('.breakpoint-column')];

  function sync(frame: HTMLIFrameElement): void {
    const target = frame.contentWindow;
    if (!target) return;
    const { zoom, snapObject, snapPixel, componentRoots, guides } = options.canvas();
    target.postMessage({ type: 'glide:set-zoom', zoom }, '*');
    target.postMessage({ type: 'glide:set-snap-object', enabled: snapObject }, '*');
    target.postMessage({ type: 'glide:set-snap-pixel', enabled: snapPixel }, '*');
    target.postMessage({ type: 'glide:update-component-roots', roots: componentRoots }, '*');
    target.postMessage({ type: 'glide:update-user-guides', guides }, '*');
    // A page that reloaded has lost the scheme it was given.
    const { scheme } = frame.dataset;
    if (scheme && scheme !== 'auto') target.postMessage({ type: 'glide:set-color-scheme', scheme }, '*');
    options.synced(frame);
  }

  /** The selected element glows in every artboard but the one it is selected in. */
  function highlight(): void {
    const all = frames();
    if (all.length < 2) return;
    const source = options.selectedSource(), selectedIn = active();
    all.forEach(frame => frame.contentWindow?.postMessage({ type: 'glide:highlight', source: frame === selectedIn ? '' : source }, '*'));
  }

  /** Moves the editing stage to an artboard. */
  function activate(frame: HTMLIFrameElement): void {
    const previous = active();
    const stage = frame.parentElement;
    if (!stage || frame === previous) return;
    // A value being typed belongs to the selection it began on.
    options.commitField();
    // The selection and its handles are measured in one artboard's pixels, so another artboard starts afresh.
    previous.contentWindow?.postMessage({ type: 'glide:clear-selection' }, '*');
    options.clearSelection();
    document.getElementById('frame-wrapper')?.removeAttribute('id');
    stage.id = 'frame-wrapper';
    STAGE_IDS.forEach(id => { const part = document.getElementById(id); if (part) stage.appendChild(part); });
    activeMirror = frame === page ? null : frame;
    sync(frame);
    highlight();
    options.activated(frame);
  }

  /** Only the Select tool works inside an artboard other than the page. Any other tool acts on the page alone. */
  function syncTool(): void {
    const pageOnly = !options.selecting();
    if (pageOnly) activate(page);
    host.classList.toggle('inert', pageOnly);
  }

  /** What the breakpoint artboards show: the address the page reported, or the one it was given while it loads. */
  function pageSrc(): string {
    const assigned = page.getAttribute('data-glide-src') || '';
    const href = options.pageHref();
    return loading || !href ? assigned : proxyPath(href, assigned, window.location.href, appBase);
  }

  const routeUrl = (path: string) => routeSrc(path, page.src || page.getAttribute('data-glide-src') || '', window.location.href, appBase);

  function followPage(): void {
    const next = pageSrc();
    if (!next) return;
    if (!loading) page.setAttribute('data-glide-src', next);
    host.querySelectorAll<HTMLIFrameElement>('iframe.breakpoint-mirror:not([data-kind="route"])').forEach(frame => {
      if (frame.getAttribute('data-glide-src') === next) return;
      frame.setAttribute('data-glide-src', next);
      frame.src = next;
    });
    options.addressed();
  }

  function load(url: string): void {
    page.setAttribute('data-glide-src', url);
    loading = true;
    page.src = url;
    followPage();
    // Page artboards restored before the app had an address get theirs now.
    if (routes.length) render();
  }

  /** The page reported ready. */
  function ready(): void {
    loading = false;
    followPage();
    highlight();
  }

  /** Every artboard but the page: its breakpoints while the Breakpoints button is on, then the pages the user added. */
  function specs(): ArtboardSpec[] {
    const list: ArtboardSpec[] = [];
    if (breakpointsOn) {
      const all: NamedWidth[] = previewWidths(breakpoints);
      const kept = displaced && !all.some(item => item.width === displaced?.width) ? [displaced] : [];
      [...kept, ...all].filter(item => item.width !== pageWidth).slice(0, 3)
        .forEach(({ name, width }) => list.push({ kind: 'breakpoint', key: `bp:${name}:${width}`, name, width, height: 0, scheme: 'auto' }));
    }
    routes.forEach(({ id, path, width, height, scheme }) => list.push({ kind: 'route', key: `route:${id}`, id, name: path, path, width, height, scheme }));
    return list;
  }

  /** An artboard that fits its content follows the height its page reports. */
  function fitHeight(frame: HTMLIFrameElement, height: number): void {
    if (!Number.isFinite(height)) return;
    const next = Math.min(20000, Math.max(200, Math.round(height)));
    frame.dataset.documentHeight = String(next);
    // A few pixels are not a reason to resize, which keeps a page that is as tall as its frame from growing.
    if (frame.dataset.fit === '1' && Math.abs((parseFloat(frame.style.height) || 0) - next) >= 4) frame.style.height = next + 'px';
  }

  function applySpec(column: HTMLElement, spec: ArtboardSpec, pageHeight: string): void {
    const frame = column.querySelector('iframe')!;
    column.querySelector('.breakpoint-label')!.textContent = `${spec.name} · ${spec.width}`;
    frame.title = spec.name;
    const previousWidth = frame.style.width;
    frame.style.width = spec.width + 'px';
    if (previousWidth && previousWidth !== frame.style.width) options.widthChanged();
    const fits = spec.kind === 'route' && !spec.height;
    frame.dataset.fit = fits ? '1' : '';
    const height = fits ? frame.dataset.documentHeight : spec.height;
    frame.style.height = height ? height + 'px' : pageHeight;
    if (spec.kind === 'route' && !frame.getAttribute('src')) {
      const src = routeUrl(spec.path);
      if (src) frame.src = src;
    }
    if ((frame.dataset.scheme || 'auto') !== spec.scheme) {
      frame.dataset.scheme = spec.scheme;
      frame.contentWindow?.postMessage({ type: 'glide:set-color-scheme', scheme: spec.scheme }, '*');
    }
  }

  function headButton(text: string, title: string, onClick: (event: MouseEvent) => void): HTMLButtonElement {
    const button = document.createElement('button');
    Object.assign(button, { type: 'button', className: 'breakpoint-label', textContent: text, title });
    button.addEventListener('click', onClick);
    return button;
  }

  function buildColumn(spec: ArtboardSpec): HTMLElement {
    const column = document.createElement('div');
    column.className = 'breakpoint-column';
    column.dataset.key = spec.key;
    const head = document.createElement('div');
    head.className = 'breakpoint-head';
    const label = headButton('', 'Drag to move', event => {
      // A drag that ends on the name is not a click on it, nor on the canvas behind it.
      if (justDragged) { justDragged = false; event.stopPropagation(); return; }
      if (spec.kind === 'breakpoint') swapWithPage(spec);
    });
    label.addEventListener('pointerdown', event => startDrag(event, label, column, spec.key));
    head.append(label);
    const frame = document.createElement('iframe');
    frame.className = 'breakpoint-mirror';
    frame.setAttribute('tabindex', '-1');
    frame.dataset.key = spec.key;
    frame.dataset.kind = spec.kind;
    frame.addEventListener('load', highlight);
    if (spec.kind === 'breakpoint') {
      const src = pageSrc();
      if (src) { frame.dataset.glideSrc = src; frame.src = src; }
    } else {
      const remove = headButton('×', 'Remove this artboard', () => {
        routes = routes.filter(route => route.id !== spec.id);
        delete positions[spec.key];
        commit();
      });
      remove.setAttribute('aria-label', 'Remove artboard');
      head.append(headButton('Settings', 'Width, height and colour scheme', () => toggleSettings(spec.id, head)), remove);
    }
    column.append(head, frame);
    return column;
  }

  function toggleSettings(id: number, head: HTMLElement): void {
    const open = head.querySelector('.artboard-settings');
    if (open) { open.remove(); return; }
    const route = routes.find(item => item.id === id);
    if (!route) return;
    const panel = document.createElement('div');
    panel.className = 'artboard-settings';
    const field = <Control extends HTMLElement>(text: string, control: Control, change: () => void) => {
      const row = document.createElement('label');
      row.append(text, control);
      panel.append(row);
      control.addEventListener('change', () => { change(); commit(); });
      return control;
    };
    const number = (attributes: object) => Object.assign(document.createElement('input'), { type: 'number', ...attributes });
    const within = (value: number, min: number, max: number) => Number.isInteger(value) && value >= min && value <= max;
    const width = field('Width', number({ min: 100, max: 4000, value: route.width }), () => {
      const next = Number(width.value);
      if (within(next, 100, 4000)) route.width = next; else width.value = String(route.width);
    });
    const height = field('Height', number({ min: 200, max: 20000, placeholder: 'Fit content', value: route.height || '' }), () => {
      const next = Number(height.value);
      if (next === 0 || within(next, 200, 20000)) route.height = next; else height.value = String(route.height || '');
    });
    const scheme = field('Scheme', document.createElement('select'), () => { route.scheme = scheme.value as RouteArtboard['scheme']; });
    ['auto', 'light', 'dark'].forEach(name => scheme.append(new Option(name, name)));
    scheme.value = route.scheme;
    head.append(panel);
  }

  /** Adds a route of the app as an artboard; a dynamic one asks for its values first. */
  function addRoute(template: string): void {
    if (!knownRoutes.some(route => route.path === template)) return;
    if (routes.length >= MAX_ROUTE_ARTBOARDS) { options.toast('error', `At most ${MAX_ROUTE_ARTBOARDS} page artboards.`); return; }
    const values: string[] = [];
    for (const { name, rest, optional } of routeParams(template)) {
      const answer = window.prompt(`Value for ${name} in ${template}${rest ? ' (parts separated by /)' : ''}${optional ? ' (may be empty)' : ''}`, '');
      if (answer === null) return;
      values.push(answer);
    }
    const path = fillRoute(template, values);
    if (path === null) { options.toast('error', `That value cannot be used in ${template}.`); return; }
    if (!routeUrl(path)) { options.toast('error', 'Load the app before adding a page.'); return; }
    routes.push({ id: ++lastRouteId, template, path, width: pageWidth, height: 0, scheme: 'auto' });
    commit();
  }

  function render(): void {
    const wanted = specs();
    const keys = new Set(wanted.map(spec => spec.key));
    host.classList.toggle('on', wanted.length > 0);
    // The stage lives in the artboard it is on, so it goes back to the page before that artboard is removed.
    if (activeMirror && !keys.has(activeMirror.dataset.key ?? '')) activate(page);
    // Moving an iframe reloads it, so an artboard that stays keeps its place and a new one is appended.
    const existing = new Map<string, HTMLElement>();
    columns().forEach(column => {
      const key = column.dataset.key ?? '';
      if (keys.has(key)) existing.set(key, column); else column.remove();
    });
    const pageHeight = page.style.height || (page.offsetHeight >= 100 ? page.offsetHeight + 'px' : '');
    const shown = wanted.map(spec => {
      const column = existing.get(spec.key) ?? buildColumn(spec);
      if (!existing.has(spec.key)) host.append(column);
      applySpec(column, spec, pageHeight);
      return { key: spec.key, column };
    });
    arrange(shown);
    highlight();
    options.rendered(keys);
  }

  const pageRect = () => ({ x: 0, y: 0, width: page.offsetWidth || pageWidth, height: page.offsetHeight });

  /**
   * Positions are canvas units from the page's top-left corner. A saved place wins; every other artboard goes in the
   * row to the right of the page, or the first free place near it, so none covers another.
   */
  function arrange(shown: { key: string; column: HTMLElement }[]): void {
    const placed = [pageRect()];
    shown.forEach(({ key, column }) => {
      if (!positions[key]) return;
      placeColumn(column, positions[key]);
      placed.push(columnRect(column));
    });
    let rowRight = placed[0].width;
    shown.forEach(({ key, column }) => {
      if (positions[key]) return;
      const point = placeArtboard({ x: rowRight + ARTBOARD_GAP, y: 0, width: column.offsetWidth, height: column.offsetHeight }, placed, ARTBOARD_GAP);
      placeColumn(column, point);
      placed.push(columnRect(column));
      rowRight = Math.max(rowRight, point.x + column.offsetWidth);
    });
  }

  function drawGuides(lines: SnapLines): void {
    host.querySelectorAll('.artboard-guide').forEach(line => line.remove());
    const thick = 1 / options.canvas().zoom + 'px';
    lines.forEach(({ orientation, position, start, end }) => {
      const guide = document.createElement('div');
      guide.className = 'artboard-guide';
      const length = end - start + 'px';
      Object.assign(guide.style, orientation === 'vertical'
        ? { left: position + 'px', top: start + 'px', width: thick, height: length }
        : { left: start + 'px', top: position + 'px', width: length, height: thick });
      host.append(guide);
    });
  }

  /**
   * An artboard moves by its name: 5 screen pixels before it does, in canvas units under any zoom, snapping to the
   * others unless Ctrl or Cmd is held. Its place is saved once, when the pointer is released.
   */
  function startDrag(event: PointerEvent, handle: HTMLElement, column: HTMLElement, key: string): void {
    if (event.button !== 0 || !options.selecting()) return;
    event.stopPropagation();
    const from = columnRect(column);
    let moved = false;
    try { handle.setPointerCapture(event.pointerId); } catch { /* the pointer is already up */ }
    const move = (to: PointerEvent) => {
      if (to.pointerId !== event.pointerId) return;
      const dx = to.clientX - event.clientX, dy = to.clientY - event.clientY;
      if (!moved && Math.hypot(dx, dy) < 5) return;
      moved = true;
      container.classList.add('artboard-dragging');
      const { zoom } = options.canvas();
      const drag = { ...from, x: from.x + dx / zoom, y: from.y + dy / zoom };
      const others = [pageRect(), ...columns().filter(other => other !== column).map(columnRect)];
      const snapped = to.ctrlKey || to.metaKey ? { ...drag, lines: [] } : snapArtboard(drag, others, 12);
      placeColumn(column, snapped);
      drawGuides(snapped.lines);
    };
    const end = (up: PointerEvent) => {
      if (up.pointerId !== event.pointerId) return;
      handle.removeEventListener('pointermove', move);
      handle.removeEventListener('pointerup', end);
      handle.removeEventListener('pointercancel', end);
      drawGuides([]);
      container.classList.remove('artboard-dragging');
      if (!moved) return;
      justDragged = true;
      setTimeout(() => { justDragged = false; }, 0);
      const { x, y } = columnRect(column);
      positions[key] = { x: Math.round(x), y: Math.round(y) };
      placeColumn(column, positions[key]);
      save();
    };
    handle.addEventListener('pointermove', move);
    handle.addEventListener('pointerup', end);
    handle.addEventListener('pointercancel', end);
  }

  /** The page takes the width of a breakpoint, and the edit controls the widest breakpoint that fits it. */
  function swapWithPage({ width }: NamedWidth): void {
    const all: NamedWidth[] = previewWidths(breakpoints);
    displaced = all.some(item => item.width === pageWidth) ? null : { name: String(pageWidth), width: pageWidth };
    setWidth(width);
    const listed = new Set([...breakpointSelect.options].map(option => option.value));
    breakpointSelect.value = all.filter(item => listed.has(item.name) && item.width <= width).at(-1)?.name ?? '';
  }

  function setWidth(px: number): void {
    if (!(px >= 100 && px <= 4000)) return;
    const previous = page.style.width;
    page.style.width = px + 'px';
    pageWidth = px;
    render();
    if (previous !== page.style.width) options.widthChanged();
    options.resized(px, parseInt(page.style.height, 10) || page.clientHeight);
  }

  function setHeight(px: number): void {
    if (!(px >= 100 && px <= 4000)) return;
    page.style.height = px + 'px';
    document.getElementById('frame-wrapper')?.style.removeProperty('height');
    host.querySelectorAll<HTMLIFrameElement>('iframe[data-kind="breakpoint"]').forEach(frame => { frame.style.height = page.style.height; });
    options.resized(pageWidth, px);
  }

  /** Reaches every artboard wide enough for the breakpoint, or only the given one, each on its own origin. */
  function post(message: object, breakpoint?: string, onlyFrame?: HTMLIFrameElement): void {
    const targets: HTMLIFrameElement[] = previewTargetFrames(onlyFrame ? [onlyFrame] : frames(), page, pageWidth, breakpoint, breakpoints);
    targets.forEach(frame => {
      const origin = previewFrameOrigin(frame, page, window.location.href);
      if (origin) frame.contentWindow?.postMessage(message, origin);
    });
  }

  breakpointsButton.addEventListener('click', () => {
    breakpointsOn = !breakpointsOn;
    breakpointsButton.setAttribute('aria-pressed', String(breakpointsOn));
    render();
  });

  return {
    home: () => page, active, frames, specs, activate, sync, highlight, syncTool,
    load, ready, pageSrc, post, fitHeight,
    width: () => pageWidth, setWidth, setHeight,
    breakpoints: () => breakpoints,
    setBreakpoints(next: Breakpoints): void { breakpoints = next; if (breakpointsOn) render(); },
    setRoutes(next: { path: string }[]): void { knownRoutes = next; },
    addRoute,
  };
}
