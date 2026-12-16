declare function requestAnimationFrame(cb: (time: number) => void): number;
declare function cancelAnimationFrame(id: number): void;

interface FreezeTimerEntry {
  interval?: boolean;
  fn: (...args: any[]) => unknown;
  args: any[];
  ms?: number;
  held?: boolean;
  nid: ReturnType<typeof setTimeout> | ReturnType<typeof setInterval> | null;
}

/**
 * Static mode for a design surface (Batch E1a). Runs in the user's page: buildBridgeScript sends
 * this function's source text, so it must not use imports or anything declared outside it.
 *
 * It saves the native timer and frame APIs first, then wraps the window's copies for the app. The
 * bridge keeps calling the saved natives, so its own loops never freeze. In static mode the app's
 * intervals, timeouts scheduled from inside a timer (carousels, polling loops) and media are held,
 * finite animations are finished (entrance animations end visible, not at opacity 0) and the rest
 * are paused; once the page settles, the app's animation frames are held too. One-shot timeouts
 * keep running: React Refresh schedules its HMR update with one, so a frozen page still shows writes.
 */
export function createStaticFreeze(win: any) {
  var doc = win.document;
  function pick(own: any, global: any) { return typeof own === 'function' ? own : global; }
  var raf = pick(win.requestAnimationFrame, typeof requestAnimationFrame === 'function' ? requestAnimationFrame : null);
  var cancelRaf = pick(win.cancelAnimationFrame, typeof cancelAnimationFrame === 'function' ? cancelAnimationFrame : null);
  var setT = pick(win.setTimeout, typeof setTimeout === 'function' ? setTimeout : null);
  var clearT = pick(win.clearTimeout, typeof clearTimeout === 'function' ? clearTimeout : null);
  var setI = pick(win.setInterval, typeof setInterval === 'function' ? setInterval : null);
  var clearI = pick(win.clearInterval, typeof clearInterval === 'function' ? clearInterval : null);
  function bound(fn: any) { return fn ? function(..._args: any[]) { return fn.apply(win, arguments); } : null; }
  var natives = {
    raf: bound(raf), cancelRaf: bound(cancelRaf),
    setTimeout: bound(setT), clearTimeout: bound(clearT),
    setInterval: bound(setI), clearInterval: bound(clearI)
  };

  var QUIET_MS = 300;
  var SETTLE_CAP_MS = 3000;
  var staticMode = false;
  var frozen = false;
  var settleToken = 0;
  var lastMutationAt = 0;
  var heldFrames: Record<string, (time: number) => void> = {};
  var frameIds: Record<string, number> = {};
  var frameSeq = 0;
  // App timer ids get their own range so they never collide with a native id passed straight through.
  var timers: Record<string, FreezeTimerEntry> = {};
  var timerSeq = 0x40000000;
  var timerDepth = 0;
  var timerEpoch = 0;
  var pausedAnimations: any[] = [];
  var pausedMedia: any[] = [];
  function now() { return Date.now(); }

  // Promise chains continue a few microtasks after the callback (await sleep(ms) loops), so a
  // timeout scheduled there still counts as recurring.
  function runAppTimer(fn: (...args: any[]) => unknown, args: any[]) {
    if (!staticMode) {
      fn.apply(win, args);
      return;
    }
    var epoch = timerEpoch;
    timerDepth++;
    try { fn.apply(win, args); } finally {
      if (typeof Promise === 'function') {
        var hops = 4;
        var drop = function() {
          if (epoch !== timerEpoch) return;
          if (--hops > 0) Promise.resolve().then(drop);
          else if (timerDepth > 0) timerDepth--;
        };
        Promise.resolve().then(drop);
      } else if (epoch === timerEpoch && timerDepth > 0) {
        timerDepth--;
      }
    }
  }

  function startTimeout(id: string | number, entry: FreezeTimerEntry) {
    entry.held = false;
    entry.nid = natives.setTimeout!(function() { delete timers[id]; runAppTimer(entry.fn, entry.args); }, entry.ms);
  }

  function startInterval(id: string | number, entry: FreezeTimerEntry) {
    if (entry.nid !== null && entry.nid !== undefined) return;
    entry.nid = natives.setInterval!(function() {
      if (!timers[id] || staticMode) return;
      runAppTimer(entry.fn, entry.args);
    }, entry.ms);
  }

  function pauseIntervals() {
    Object.keys(timers).forEach(function(id) {
      var entry = timers[id];
      if (entry && entry.interval && entry.nid !== null && entry.nid !== undefined) {
        natives.clearInterval!(entry.nid);
        entry.nid = null;
      }
    });
  }

  function resumeIntervals() {
    Object.keys(timers).forEach(function(id) {
      var entry = timers[id];
      if (entry && entry.interval && (entry.nid === null || entry.nid === undefined)) {
        startInterval(id, entry);
      }
    });
  }

  if (raf) {
    win.requestAnimationFrame = function(cb: any) {
      if (typeof cb !== 'function') return natives.raf!(cb);
      var id = ++frameSeq;
      frameIds[id] = natives.raf!(function(time: number) {
        delete frameIds[id];
        if (frozen) { heldFrames[id] = cb; return; }
        cb(time);
      });
      return id;
    };
    win.cancelAnimationFrame = function(id: number) {
      delete heldFrames[id];
      if (frameIds[id] !== undefined) { natives.cancelRaf!(frameIds[id]); delete frameIds[id]; }
    };
  }
  if (setT) {
    win.setTimeout = function(fn: any, ms?: number) {
      if (typeof fn !== 'function') return natives.setTimeout!.apply(null, arguments as any);
      var id = ++timerSeq;
      var entry: FreezeTimerEntry = { fn: fn, args: Array.prototype.slice.call(arguments, 2), ms: ms, held: false, nid: null };
      timers[id] = entry;
      if (staticMode && timerDepth > 0) entry.held = true;
      else startTimeout(id, entry);
      return id;
    };
  }
  if (setI) {
    win.setInterval = function(fn: any, ms?: number) {
      if (typeof fn !== 'function') return natives.setInterval!.apply(null, arguments as any);
      var id = ++timerSeq;
      var entry: FreezeTimerEntry = { interval: true, fn: fn, args: Array.prototype.slice.call(arguments, 2), ms: ms, nid: null };
      timers[id] = entry;
      if (!staticMode) startInterval(id, entry);
      return id;
    };
  }
  // The two clear functions are interchangeable, as in the HTML spec.
  function clearAppTimer(id: number) {
    var entry = timers[id];
    if (!entry) { if (clearT) natives.clearTimeout!(id); return; }
    delete timers[id];
    if (entry.nid === null || entry.nid === undefined) return;
    if (entry.interval) natives.clearInterval!(entry.nid); else natives.clearTimeout!(entry.nid);
  }
  if (clearT) win.clearTimeout = clearAppTimer;
  if (clearI) win.clearInterval = clearAppTimer;

  function animations() {
    try { return doc && typeof doc.getAnimations === 'function' ? doc.getAnimations() : []; } catch (_) { return []; }
  }
  function timingOf(animation: any) {
    try { return animation.effect && animation.effect.getComputedTiming ? animation.effect.getComputedTiming() : null; } catch (_) { return null; }
  }
  // Scroll- and view-driven animations run on their own timeline: they rest where they are.
  function onDocumentTimeline(animation: any) {
    return !animation.timeline || !doc || animation.timeline === doc.timeline;
  }
  function endless(animation: any) {
    var timing = timingOf(animation);
    return !!timing && timing.endTime === Infinity;
  }
  function hidesAtEnd(animation: any) {
    try {
      if (!animation.effect || typeof animation.effect.getKeyframes !== 'function') return false;
      var frames = animation.effect.getKeyframes();
      if (!frames || frames.length < 2) return false;
      var first = frames[0];
      var last = frames[frames.length - 1];
      var lastOpacity = last && last.opacity !== undefined ? parseFloat(last.opacity) : NaN;
      var firstOpacity = first && first.opacity !== undefined ? parseFloat(first.opacity) : NaN;
      if (lastOpacity === 0 && (isNaN(firstOpacity) || firstOpacity > 0)) return true;
      if (last && last.visibility === 'hidden' && (!first || first.visibility !== 'hidden')) return true;
      return false;
    } catch (_) { return false; }
  }
  function finiteRunning() {
    return animations().some(function(a: any) { return a.playState === 'running' && onDocumentTimeline(a) && !endless(a) && !hidesAtEnd(a); });
  }
  function stillAnimations(finishFinite: boolean) {
    animations().forEach(function(a: any) {
      if (pausedAnimations.indexOf(a) >= 0) return;
      try {
        if (!onDocumentTimeline(a) || endless(a) || hidesAtEnd(a)) {
          if (a.playState === 'paused') return;
          // Pause first: a pause still pending from before would land a frame past 0.
          a.pause();
          if (onDocumentTimeline(a)) a.currentTime = 0;
          pausedAnimations.push(a);
        } else if (finishFinite && a.playState === 'running') {
          a.finish();
        }
      } catch (_) {}
    });
  }

  function pauseMedia(media: any) {
    if (!media || typeof media.pause !== 'function') return;
    if (media.paused === false) media.pause();
    if (pausedMedia.indexOf(media) < 0) pausedMedia.push(media);
  }
  function pauseAllMedia() {
    var list = doc && doc.querySelectorAll ? doc.querySelectorAll('video, audio') : [];
    for (var i = 0; i < list.length; i++) if (list[i].paused === false) pauseMedia(list[i]);
  }
  // Media events don't bubble, so listen in the capture phase. Autoplay and play() both land here.
  if (doc && doc.addEventListener) {
    doc.addEventListener('play', function(event: any) { if (staticMode) pauseMedia(event.target); }, true);
  }

  function whenLoaded(done: () => void) {
    var fontsThen = function() {
      var fonts = doc && doc.fonts && doc.fonts.ready;
      if (fonts && typeof fonts.then === 'function') fonts.then(done, done); else done();
    };
    if (!doc || doc.readyState === 'complete' || !win.addEventListener) fontsThen();
    else win.addEventListener('load', fontsThen, { once: true });
  }

  function releaseFrames() {
    var held = heldFrames;
    heldFrames = {};
    Object.keys(held).forEach(function(id) {
      frameIds[id] = natives.raf!(function(time: number) {
        delete frameIds[id];
        if (frozen) { heldFrames[id] = held[id]; return; }
        held[id](time);
      });
    });
  }

  function freeze() {
    frozen = true;
    stillAnimations(true);
    pauseAllMedia();
    win.__glide_frozen__ = true;
  }

  function settle() {
    var token = ++settleToken;
    frozen = false;
    win.__glide_frozen__ = false;
    releaseFrames();
    whenLoaded(function() {
      if (token !== settleToken || !staticMode) return;
      var started = now();
      var tick = function() {
        if (token !== settleToken || !staticMode) return;
        // Finish CSS and WAAPI entrances at once, so content shows without waiting out a long
        // animation; the quiet period is for JS-driven ones.
        stillAnimations(true);
        var t = now();
        if ((t - lastMutationAt >= QUIET_MS && !finiteRunning()) || t - started >= SETTLE_CAP_MS) freeze();
        else natives.setTimeout!(tick, 50);
      };
      tick();
    });
  }

  return {
    natives: natives,
    setStatic: function(on: boolean) {
      on = !!on;
      if (on === staticMode) return;
      staticMode = on;
      if (on) { pauseIntervals(); pauseAllMedia(); settle(); return; }
      settleToken++;
      timerEpoch++;
      timerDepth = 0;
      frozen = false;
      win.__glide_frozen__ = false;
      releaseFrames();
      Object.keys(timers).forEach(function(id) { if (timers[id].held) startTimeout(id, timers[id]); });
      resumeIntervals();
      pausedAnimations.forEach(function(a) { try { a.play(); } catch (_) {} });
      pausedAnimations = [];
      pausedMedia.forEach(function(m) { try { var p = m.play(); if (p && p.catch) p.catch(function() {}); } catch (_) {} });
      pausedMedia = [];
    },
    // The bridge reports page mutations. New content (a remount after a write) may start JS
    // animations, so a frozen page settles again; anything else only resets the quiet period.
    noteMutation: function(contentChanged?: boolean) {
      lastMutationAt = now();
      if (!staticMode || !frozen) return;
      if (contentChanged) settle();
      else natives.raf!(function() { if (frozen) stillAnimations(true); });
    }
  };
}
