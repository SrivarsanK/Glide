import { resolveLivePreviewUrl } from '../live-preview.js';
import type { createArtboards } from './artboards.js';

interface LivePreviewOptions {
  dom: {
    panel: HTMLElement;
    frame: HTMLIFrameElement;
    route: HTMLElement;
    toggle: HTMLElement;
    close: HTMLElement;
    reload: HTMLElement;
    popout: HTMLElement;
    resizer: HTMLElement;
  };
  /** The proxy path of the standalone server, empty when the app's own server hosts the editor. */
  appBase: string;
  artboards: Pick<ReturnType<typeof createArtboards>, 'home' | 'active' | 'pageSrc'>;
  toast(kind: 'info', message: string): void;
  /** The panel took room from the canvas, or gave it back. */
  resized(): void;
}

const WIDTH_KEY = 'glide_live_preview_width_v1';

/**
 * The Live Preview panel. Artboards stay frozen in design mode; the running app lives in this panel's iframe, or in a
 * window of its own, and is never trusted to send edits or a selection to the editor.
 */
export function createLivePreview(options: LivePreviewOptions) {
  const { artboards, dom: { panel, frame, toggle, resizer } } = options;
  let open = false;
  let reloadTimer: ReturnType<typeof setTimeout> | undefined;

  /** Where the running app should be: on the page artboard that has the stage, otherwise where the page is. */
  function target() {
    const home = artboards.home(), active = artboards.active();
    const homeUrl = home.getAttribute('data-glide-src') || home.src;
    const activeUrl = active.dataset.kind === 'route' ? active.getAttribute('data-glide-src') || active.src : artboards.pageSrc();
    return resolveLivePreviewUrl(activeUrl || homeUrl, homeUrl, window.location.href, options.appBase);
  }

  /** Moves the running app to where it should be. When it is there already, `reload` reloads it. */
  function sync(reload = false): void {
    const next = open && target();
    if (!next) return;
    options.dom.route.textContent = next.routeLabel || '/';
    if (frame.getAttribute('data-glide-src') !== next.iframeUrl) {
      frame.setAttribute('data-glide-src', next.iframeUrl);
      frame.src = next.iframeUrl;
    } else if (reload) {
      frame.contentWindow?.postMessage({ type: 'glide:reload' }, '*');
    }
  }

  function setOpen(next: boolean): void {
    open = next;
    toggle.setAttribute('aria-pressed', String(open));
    panel.classList.toggle('open', open);
    if (open) {
      try {
        const saved = Number(localStorage.getItem(WIDTH_KEY));
        if (saved >= 280 && saved <= 960) panel.style.width = saved + 'px';
      } catch { /* no storage: the panel keeps the width it has */ }
      sync();
    } else {
      frame.removeAttribute('data-glide-src');
      frame.src = 'about:blank';
    }
    options.resized();
  }

  function startResize(event: PointerEvent): void {
    if (event.button !== 0) return;
    event.preventDefault();
    const startWidth = panel.getBoundingClientRect().width || 420;
    let width = startWidth;
    panel.classList.add('resizing');
    const move = (to: PointerEvent) => {
      const widest = Math.min(960, Math.max(320, Math.round(window.innerWidth * 0.6)));
      width = Math.max(280, Math.min(widest, Math.round(startWidth + event.clientX - to.clientX)));
      panel.style.width = width + 'px';
    };
    const end = () => {
      panel.classList.remove('resizing');
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', end);
      window.removeEventListener('pointercancel', end);
      try { localStorage.setItem(WIDTH_KEY, String(width)); } catch { /* as above */ }
      options.resized();
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', end);
    window.addEventListener('pointercancel', end);
  }

  toggle.addEventListener('click', () => setOpen(!open));
  options.dom.close.addEventListener('click', () => setOpen(false));
  options.dom.reload.addEventListener('click', () => sync(true));
  options.dom.popout.addEventListener('click', () => {
    const next = target();
    if (next) window.open(next.popoutUrl, '_blank', 'noopener,noreferrer');
    else options.toast('info', 'Load the app before popping out Live Preview.');
  });
  resizer.addEventListener('pointerdown', startResize);

  return {
    sync,
    /** Reloads the open panel once after saves that come close together. */
    scheduleReload(): void {
      if (!open) return;
      clearTimeout(reloadTimer);
      reloadTimer = setTimeout(() => sync(true), 150);
    },
    /** Plays an element's animation again in the running app, opening the panel first when it is closed. */
    replay(source: string): void {
      const play = () => frame.contentWindow?.postMessage({ type: 'glide:replay-animation', source }, '*');
      if (open) { play(); return; }
      setOpen(true);
      frame.addEventListener('load', play, { once: true });
    },
  };
}
