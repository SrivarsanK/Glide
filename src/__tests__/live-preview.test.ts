import vm from 'node:vm';
import { describe, expect, it } from 'vitest';
import { glideBridge } from '../../packages/core/src/bridge-script.js';
import { createBridgeSnap } from '../../packages/core/src/bridge-snap.js';
import { createBridgeDom } from '../../packages/core/src/bridge-dom.js';
import { createBridgePreview } from '../../packages/core/src/bridge-preview.js';
import { trustedWindowMessage } from '../../packages/core/src/window-messages.js';
import { resolveLivePreviewUrl } from '../../packages/overlay/src/live-preview.js';
import { getEditorHTML } from '../../packages/overlay/src/editor-html.js';

describe('E2 resolveLivePreviewUrl', () => {
  it('follows same-origin active artboard routes in hosted mode', () => {
    const res = resolveLivePreviewUrl(
      'http://localhost:5173/pricing?plan=pro#faq',
      'http://localhost:5173/',
      'http://127.0.0.1:5173/__glide/',
      '',
    );
    expect(res).toEqual({
      iframeUrl: 'http://localhost:5173/pricing?plan=pro#faq',
      popoutUrl: 'http://localhost:5173/pricing?plan=pro#faq',
      routeLabel: '/pricing?plan=pro#faq',
    });
  });

  it('strips standalone proxy prefix for routeLabel and enforces prefix containment', () => {
    const ok = resolveLivePreviewUrl(
      'http://localhost:7777/__glide_proxy__/about',
      'http://localhost:7777/__glide_proxy__/',
      'http://localhost:7777/',
      '/__glide_proxy__',
    );
    expect(ok).toEqual({
      iframeUrl: 'http://localhost:7777/__glide_proxy__/about',
      popoutUrl: 'http://localhost:7777/__glide_proxy__/about',
      routeLabel: '/about',
    });

    // An active URL escaping the proxy prefix falls back to home.
    const escaped = resolveLivePreviewUrl(
      'http://localhost:7777/__glide/secret',
      'http://localhost:7777/__glide_proxy__/',
      'http://localhost:7777/',
      '/__glide_proxy__',
    );
    expect(escaped?.iframeUrl).toBe('http://localhost:7777/__glide_proxy__/');
    expect(escaped?.routeLabel).toBe('/');
  });

  it('refuses foreign origins, non-HTTP(S) schemes, and control characters', () => {
    // Cross-origin active URL falls back to safe home URL.
    const foreignActive = resolveLivePreviewUrl(
      'https://evil.example/phish',
      'http://localhost:5173/',
      'http://127.0.0.1:5173/__glide/',
      '',
    );
    expect(foreignActive?.iframeUrl).toBe('http://localhost:5173/');

    // javascript: active URL falls back to safe home URL.
    const jsActive = resolveLivePreviewUrl(
      'javascript:alert(1)',
      'http://localhost:5173/',
      'http://127.0.0.1:5173/__glide/',
      '',
    );
    expect(jsActive?.iframeUrl).toBe('http://localhost:5173/');

    // Unsafe home URL returns null.
    expect(resolveLivePreviewUrl('', 'javascript:alert(1)', 'http://localhost:5173/', '')).toBeNull();
    expect(resolveLivePreviewUrl('', 'data:text/html,hi', 'http://localhost:5173/', '')).toBeNull();
    expect(resolveLivePreviewUrl('', 'http://localhost:5173/\nfoo', 'http://localhost:5173/', '')).toBeNull();
    expect(resolveLivePreviewUrl('', '', 'http://localhost:5173/', '')).toBeNull();
  });
});

describe('E2 bridge live-preview fast path and glide:replay-animation', () => {
  function mountLivePreviewBridge() {
    const winListeners: Record<string, Array<(e: any) => void>> = {};
    const docListeners: Record<string, Array<(e: any) => void>> = {};
    const posted: any[] = [];
    let reloadCount = 0;
    let freezeCalled = false;

    const waapiLog: Array<{ currentTime: number; played: boolean }> = [];
    const animObj = {
      currentTime: 500,
      play() { waapiLog.push({ currentTime: this.currentTime, played: true }); },
    };
    const styleLog: string[] = [];
    let animProp = '';
    const targetNode = {
      getAttribute: (name: string) => name === 'data-gl-source' ? 'src/App.tsx:12:4' : null,
      style: {
        get animation() { return animProp; },
        set animation(v: string) { animProp = v; styleLog.push(v); },
      },
      get offsetWidth() { styleLog.push('reflow'); return 100; },
      getAnimations: () => [animObj],
    };

    const parentWin = { postMessage: (msg: any) => posted.push(msg) };
    const win: any = {
      name: '__glide_live_preview__',
      top: {},
      parent: parentWin,
      location: {
        origin: 'http://localhost:5173',
        ancestorOrigins: ['http://127.0.0.1:5173'],
        reload: () => { reloadCount += 1; },
      },
      requestAnimationFrame: () => 1,
      setTimeout: () => 1,
      setInterval: () => 1,
      addEventListener: (type: string, fn: (e: any) => void) => { (winListeners[type] ||= []).push(fn); },
    };
    const origRaf = win.requestAnimationFrame;
    const origTimeout = win.setTimeout;
    const origInterval = win.setInterval;

    const doc: any = {
      referrer: 'http://127.0.0.1:5173/__glide/',
      documentElement: { hasAttribute: () => false },
      addEventListener: (type: string, fn: (e: any) => void) => { (docListeners[type] ||= []).push(fn); },
      querySelectorAll: (sel: string) => sel === '[data-gl-source]' ? [targetNode] : [],
    };

    const script = `(${glideBridge.toString()
      .replace(/__GLIDE_SOURCE_ATTR__/g, 'data-gl-source')
      .replace(/__GLIDE_SELECTED_ATTR__/g, 'data-gl-selected')
      .replace(/__GLIDE_HOVER_ATTR__/g, 'data-gl-hover')})(8, ${trustedWindowMessage.toString()}, () => () => null, () => { freezeCalled = true; return { natives: {}, setStatic() {} }; }, ${createBridgeSnap.toString()}, ${createBridgeDom.toString()}, ${createBridgePreview.toString()})`;

    const ctx = vm.createContext({ window: win, document: doc, URL, freezeCalled: false });
    vm.runInContext(script, ctx);
    freezeCalled = ctx.freezeCalled;

    return {
      win,
      parentWin,
      winListeners,
      docListeners,
      posted,
      styleLog,
      waapiLog,
      getReloadCount: () => reloadCount,
      wasFreezeCalled: () => freezeCalled,
      timersIntact: () => win.requestAnimationFrame === origRaf && win.setTimeout === origTimeout && win.setInterval === origInterval,
    };
  }

  it('never freezes or patches timers and emits zero outbound messages', () => {
    const h = mountLivePreviewBridge();
    expect(h.win.__glide_frozen__).toBe(false);
    expect(h.wasFreezeCalled()).toBe(false);
    expect(h.timersIntact()).toBe(true);
    expect(h.docListeners.pointerdown).toBeUndefined();
    expect(h.posted).toEqual([]);
  });

  it('replays CSS and WAAPI animations on trusted glide:replay-animation and reloads on glide:reload', () => {
    const h = mountLivePreviewBridge();
    const dispatch = (origin: string, sourceWin: any, data: any) => {
      (h.winListeners.message || []).forEach(fn => fn({ origin, source: sourceWin, data }));
    };

    // Untrusted origin is ignored.
    dispatch('http://evil.example', h.parentWin, { type: 'glide:replay-animation', source: 'src/App.tsx:12:4' });
    dispatch('http://evil.example', h.parentWin, { type: 'glide:reload' });
    expect(h.styleLog).toEqual([]);
    expect(h.waapiLog).toEqual([]);
    expect(h.getReloadCount()).toBe(0);

    // Trusted editor origin replays animation (normalizing trailing :hash) and reloads.
    dispatch('http://127.0.0.1:5173', h.parentWin, { type: 'glide:replay-animation', source: 'src\\App.tsx:12:4:deadbeef' });
    expect(h.styleLog).toEqual(['none', 'reflow', '']);
    expect(h.waapiLog).toEqual([{ currentTime: 0, played: true }]);

    dispatch('http://127.0.0.1:5173', h.parentWin, { type: 'glide:reload' });
    expect(h.getReloadCount()).toBe(1);
  });
});

describe('E2 editor Live Preview panel shell wiring', () => {
  it('replaces single-iframe Preview toggle with Live Preview panel and keeps it outside artboardFrames', () => {
    const html = getEditorHTML();
    expect(html).not.toContain('btn-interaction-preview');
    expect(html).not.toContain('syncInteractionMode');
    expect(html).toContain('id="btn-live-preview"');
    expect(html).toContain('id="live-preview-panel"');
    expect(html).toContain('id="live-preview-iframe" name="__glide_live_preview__"');
    expect(html).toContain('id="btn-live-preview-popout"');
    expect(html).toMatch(/['"]noopener,noreferrer['"]/);
    expect(html).toMatch(/type:\s*['"]glide:reload['"]/);
    const artboardFramesSrc = html.slice(html.indexOf('function artboardFrames()'), html.indexOf('function artboardFrames()') + 260);
    expect(artboardFramesSrc).not.toContain('live-preview-iframe');
  });
});
