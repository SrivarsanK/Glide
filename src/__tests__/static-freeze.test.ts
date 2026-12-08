import { afterEach, expect, test, vi } from 'vitest';
import { createStaticFreeze } from '../../packages/core/src/static-freeze.js';
import { glideBridge } from '../../packages/core/src/bridge-script.js';

type Timer = { fn: () => void; interval: boolean };

function fakePage() {
  const frames = new Map<number, (time: number) => void>();
  const timers = new Map<number, Timer>();
  const listeners: Record<string, Array<(event: any) => void>> = {};
  const animations: any[] = [];
  const media: any[] = [];
  let ids = 0;
  const doc = {
    readyState: 'complete',
    timeline: { kind: 'document' },
    getAnimations: () => animations,
    querySelectorAll: () => media,
    addEventListener: (type: string, fn: (event: any) => void) => { (listeners[type] ??= []).push(fn); },
  };
  const win: any = {
    document: doc,
    requestAnimationFrame: (cb: (time: number) => void) => { frames.set(++ids, cb); return ids; },
    cancelAnimationFrame: (id: number) => frames.delete(id),
    setTimeout: (fn: () => void) => { timers.set(++ids, { fn, interval: false }); return ids; },
    clearTimeout: (id: number) => timers.delete(id),
    setInterval: (fn: () => void) => { timers.set(++ids, { fn, interval: true }); return ids; },
    clearInterval: (id: number) => timers.delete(id),
  };
  return {
    win, doc, animations, media, listeners,
    frame() { const due = [...frames.values()]; frames.clear(); due.forEach(cb => cb(16)); },
    tick() {
      const due = [...timers.entries()];
      due.forEach(([id, timer]) => { if (!timer.interval) timers.delete(id); timer.fn(); });
    },
  };
}

function animation(endTime: number, timeline?: object) {
  return {
    playState: 'running', currentTime: 400, timeline,
    effect: { getComputedTiming: () => ({ endTime }) },
    finish() { this.playState = 'finished'; },
    pause() { this.playState = 'paused'; },
    play() { this.playState = 'running'; },
  };
}

// Recurring-timer tracking ends a few microtasks after the callback.
const microtasks = async () => { for (let i = 0; i < 20; i++) await Promise.resolve(); };

afterEach(() => vi.useRealTimers());

test('the bridge keeps its loops on the saved natives while the app frames are held', () => {
  const page = fakePage();
  const freeze = createStaticFreeze(page.win);
  const app: string[] = [];
  page.win.requestAnimationFrame(() => app.push('app frame'));
  freeze.setStatic(true);
  expect(page.win.__glide_frozen__).toBe(true);

  let bridgeFrames = 0;
  freeze.natives.raf(() => bridgeFrames++);
  page.frame();
  expect(bridgeFrames).toBe(1);
  expect(app).toEqual([]);

  freeze.setStatic(false);
  page.frame();
  expect(app).toEqual(['app frame']);
});

test('a held frame the app cancels never runs', () => {
  const page = fakePage();
  const freeze = createStaticFreeze(page.win);
  freeze.setStatic(true);
  const ran: number[] = [];
  const id = page.win.requestAnimationFrame(() => ran.push(1));
  page.frame();
  page.win.cancelAnimationFrame(id);
  freeze.setStatic(false);
  page.frame();
  expect(ran).toEqual([]);
});

test('intervals skip their ticks in static mode and resume after it', () => {
  const page = fakePage();
  const freeze = createStaticFreeze(page.win);
  let slides = 0;
  page.win.setInterval(() => slides++, 400);
  freeze.setStatic(true);
  page.tick();
  page.tick();
  expect(slides).toBe(0);
  freeze.setStatic(false);
  page.tick();
  expect(slides).toBe(1);
});

test('one-shot timeouts still run, recurring ones wait for live mode', async () => {
  const page = fakePage();
  const freeze = createStaticFreeze(page.win);
  freeze.setStatic(true);
  const log: string[] = [];
  page.win.setTimeout(() => {
    log.push('carousel 1');
    page.win.setTimeout(() => log.push('carousel 2'), 400);
  }, 400);
  page.win.setTimeout(async () => {
    await Promise.resolve();
    await null;
    page.win.setTimeout(() => log.push('await loop 2'), 400);
  }, 400);
  page.tick();
  await microtasks();
  page.tick();
  expect(log).toEqual(['carousel 1']);

  // An HMR update schedules a one-shot timeout outside any app timer: it must run while frozen.
  page.win.setTimeout(() => log.push('react refresh'), 30);
  page.tick();
  expect(log).toEqual(['carousel 1', 'react refresh']);

  freeze.setStatic(false);
  page.tick();
  expect(log).toEqual(['carousel 1', 'react refresh', 'carousel 2', 'await loop 2']);
});

test('a cleared held timeout never runs, and either clear function cancels it', async () => {
  const page = fakePage();
  const freeze = createStaticFreeze(page.win);
  freeze.setStatic(true);
  const log: string[] = [];
  let held = 0;
  page.win.setTimeout(() => { held = page.win.setTimeout(() => log.push('held'), 10); }, 10);
  page.tick();
  await microtasks();
  page.win.clearInterval(held);
  freeze.setStatic(false);
  page.tick();
  expect(log).toEqual([]);
});

test('finite animations finish at once; endless and scroll-driven ones pause and resume in live mode', () => {
  const page = fakePage();
  const entrance = animation(600);
  const spinner = animation(Infinity);
  const scrollLinked = animation(100, { kind: 'scroll' });
  page.animations.push(entrance, spinner, scrollLinked);
  const freeze = createStaticFreeze(page.win);
  freeze.setStatic(true);

  expect(page.win.__glide_frozen__).toBe(true);
  expect(entrance.playState).toBe('finished');
  expect(spinner).toMatchObject({ playState: 'paused', currentTime: 0 });
  expect(scrollLinked).toMatchObject({ playState: 'paused', currentTime: 400 });

  freeze.setStatic(false);
  expect(spinner.playState).toBe('running');
  expect(scrollLinked.playState).toBe('running');
  expect(entrance.playState).toBe('finished');
});

test('a page that never goes quiet still freezes at the cap', () => {
  vi.useFakeTimers();
  vi.setSystemTime(10_000);
  const page = fakePage();
  const freeze = createStaticFreeze(page.win);
  freeze.setStatic(true);
  freeze.noteMutation(true);
  for (let t = 10_000; t < 13_000; t += 500) {
    vi.setSystemTime(t);
    freeze.noteMutation(false);
    page.tick();
    expect(page.win.__glide_frozen__).toBe(false);
  }
  vi.setSystemTime(13_100);
  freeze.noteMutation(false);
  page.tick();
  expect(page.win.__glide_frozen__).toBe(true);
});

test('media is paused in static mode and resumed in live mode', () => {
  const page = fakePage();
  const video = { paused: false, pause() { this.paused = true; }, play() { this.paused = false; return Promise.resolve(); } };
  page.media.push(video);
  const freeze = createStaticFreeze(page.win);
  freeze.setStatic(true);
  expect(video.paused).toBe(true);

  const autoplay = { paused: false, pause() { this.paused = true; }, play() { this.paused = false; } };
  page.listeners.play.forEach(listener => listener({ target: autoplay }));
  expect(autoplay.paused).toBe(true);

  freeze.setStatic(false);
  expect(video.paused).toBe(false);
  expect(autoplay.paused).toBe(false);
});

test('new content on a frozen page lets its animation frames run until it settles again', () => {
  vi.useFakeTimers();
  vi.setSystemTime(10_000);
  const page = fakePage();
  const freeze = createStaticFreeze(page.win);
  freeze.setStatic(true);
  const app: string[] = [];
  page.win.requestAnimationFrame(() => app.push('mount animation'));
  page.frame();
  expect(app).toEqual([]);

  freeze.noteMutation(true);
  expect(page.win.__glide_frozen__).toBe(false);
  page.frame();
  expect(app).toEqual(['mount animation']);

  vi.setSystemTime(10_400);
  page.tick();
  expect(page.win.__glide_frozen__).toBe(true);
});

test('the bridge never calls the frame or timer APIs the app sees', () => {
  const body = glideBridge.toString();
  expect(body).not.toMatch(/(?<![\w.])(requestAnimationFrame|cancelAnimationFrame|setTimeout|clearTimeout|setInterval|clearInterval)\s*\(/);
});

test('static mode clears native intervals instead of spinning and re-arms surviving ones on resume', () => {
  const page = fakePage();
  const clearCalls: number[] = [];
  const origClearInterval = page.win.clearInterval;
  page.win.clearInterval = (id: number) => { clearCalls.push(id); return origClearInterval(id); };
  const setCalls: number[] = [];
  const origSetInterval = page.win.setInterval;
  page.win.setInterval = (fn: () => void) => { const id = origSetInterval(fn); setCalls.push(id); return id; };

  const freeze = createStaticFreeze(page.win);
  let a = 0, b = 0, c = 0;
  page.win.setInterval(() => a++, 200);
  const removedId = page.win.setInterval(() => b++, 200);
  expect(setCalls).toHaveLength(2);

  freeze.setStatic(true);
  expect(clearCalls).toHaveLength(2);
  page.tick();
  page.tick();
  expect(a).toBe(0);
  expect(b).toBe(0);

  // Interval scheduled in static mode does not arm a native handle until resume; cleared one stays dead.
  const duringStatic = page.win.setInterval(() => c++, 200);
  expect(setCalls).toHaveLength(2);
  page.win.clearInterval(removedId);

  freeze.setStatic(false);
  expect(setCalls).toHaveLength(4);
  expect(duringStatic).toBeGreaterThan(0);
  page.tick();
  expect(a).toBe(1);
  expect(b).toBe(0);
  expect(c).toBe(1);
});

test('toggling static mode resets pending timer causality so stale microtasks cannot starve one-shot timers', async () => {
  const page = fakePage();
  const freeze = createStaticFreeze(page.win);
  freeze.setStatic(true);
  const log: string[] = [];
  page.win.setTimeout(() => {
    log.push('outer');
  }, 50);
  page.tick();
  // Toggle off and immediately back on before microtask tail drains.
  freeze.setStatic(false);
  freeze.setStatic(true);
  await microtasks();
  page.win.setTimeout(() => { log.push('one-shot'); }, 50);
  page.tick();
  expect(log).toEqual(['outer', 'one-shot']);
});

test('exit animations that hide content pause at frame 0 instead of finishing while entrance animations finish', () => {
  const page = fakePage();
  const entrance = {
    ...animation(500),
    effect: {
      getComputedTiming: () => ({ endTime: 500 }),
      getKeyframes: () => [{ opacity: '0' }, { opacity: '1' }],
    },
  };
  const exitFade = {
    ...animation(500),
    effect: {
      getComputedTiming: () => ({ endTime: 500 }),
      getKeyframes: () => [{ opacity: '1' }, { opacity: '0' }],
    },
  };
  const exitHidden = {
    ...animation(500),
    effect: {
      getComputedTiming: () => ({ endTime: 500 }),
      getKeyframes: () => [{ visibility: 'visible' }, { visibility: 'hidden' }],
    },
  };
  page.animations.push(entrance, exitFade, exitHidden);
  const freeze = createStaticFreeze(page.win);
  freeze.setStatic(true);

  expect(entrance.playState).toBe('finished');
  expect(exitFade).toMatchObject({ playState: 'paused', currentTime: 0 });
  expect(exitHidden).toMatchObject({ playState: 'paused', currentTime: 0 });

  freeze.setStatic(false);
  expect(exitFade.playState).toBe('running');
  expect(exitHidden.playState).toBe('running');
  expect(entrance.playState).toBe('finished');
});
