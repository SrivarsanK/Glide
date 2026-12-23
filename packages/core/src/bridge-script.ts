// The bridge handles browser DOM/events and React fiber internals whose runtime shapes aren't stable enough to model.
type BridgeAny = any;
interface BridgeRect { left: number; top: number; right: number; bottom: number; width: number; height: number; }
interface BridgeUserGuide { axis: string; position: number; }
interface BridgeDebugHint {
  type?: string; source?: string; tagName?: string;
  frames?: string[]; fileName?: string; lineNumber?: number; columnNumber?: number;
}

/**
 * Runs in the user's page inside the editor iframe, never in Node. buildBridgeScript sends this
 * function's source text, so the body must not use imports or anything declared outside it.
 * __GLIDE_*_ATTR__ strings are replaced with the configured attribute names.
 */
export function glideBridge(
  snapThresholdPx: number,
  trustedWindowMessage: BridgeAny,
  createFrameQueries: BridgeAny,
  createStaticFreeze: BridgeAny,
  createBridgeSnap: BridgeAny,
  createBridgeDom: BridgeAny,
  createBridgePreview: BridgeAny,
  maxGapDetection?: number,
  maxDistanceIndicator?: number,
) {
  var win: BridgeAny = window;
  // ── GUARD: Only activate inside the Glide editor iframe ──────────────
  // When accessed directly in a browser tab (localhost:5173), window === window.top.
  // We bail out immediately so end-users see a normal, uneditable page.
  if (window === window.top) return;

  if (win.__glide_initialized__) return;
  win.__glide_initialized__ = true;

  // shortcut: a published page does not load this bridge, so a "none" link still cross-fades there.
  var skipViewTransition = false;
  document.addEventListener('click', function (event: BridgeAny) {
    // Design mode cancels the click, so it must not decide the next real navigation.
    var designing = document.documentElement && document.documentElement.hasAttribute('data-glide-design-mode');
    if (designing) { skipViewTransition = false; return; }
    var link = event.target && event.target.closest && event.target.closest('a[href]');
    if (!link) return;
    skipViewTransition = link.getAttribute('data-transition') === 'none';
  }, true);
  window.addEventListener('pageswap', function (event: BridgeAny) {
    if (skipViewTransition && event.viewTransition && event.viewTransition.skipTransition) event.viewTransition.skipTransition();
    skipViewTransition = false;
  });

  function replayElementAnimation(sourceId: unknown) {
    var norm = typeof sourceId === 'string'
      ? sourceId.replace(/^(.+?:\d+:\d+):[a-fA-F0-9]+$/, '$1').replace(/\\/g, '/').toLowerCase().trim()
      : '';
    if (!norm) return;
    var nodes = document.querySelectorAll('[__GLIDE_SOURCE_ATTR__]');
    for (var ri = 0; ri < nodes.length; ri++) {
      var rNode: BridgeAny = nodes[ri];
      var attr = rNode.getAttribute('__GLIDE_SOURCE_ATTR__') || '';
      var key = attr.replace(/^(.+?:\d+:\d+):[a-fA-F0-9]+$/, '$1').replace(/\\/g, '/').toLowerCase().trim();
      if (key !== norm) continue;
      var prevAnim = rNode.style ? rNode.style.animation : '';
      if (rNode.style) {
        rNode.style.animation = 'none';
        void rNode.offsetWidth;
        rNode.style.animation = prevAnim;
      }
      if (typeof rNode.getAnimations === 'function') {
        try {
          var anims = rNode.getAnimations();
          for (var ra = 0; ra < anims.length; ra++) {
            anims[ra].currentTime = 0;
            anims[ra].play();
          }
        } catch (_) {}
      }
    }
  }

  // ── E2 LIVE PREVIEW FRAME ─────────────────────────────────────────────
  // The dedicated Live Preview iframe runs the real app un-frozen and un-intercepted:
  // no static freeze, no design-mode CSS, no selection hooks, and no outbound postMessage
  // traffic. It listens only to trusted editor commands to reload or replay animations.
  if (window.name === '__glide_live_preview__') {
    win.__glide_frozen__ = false;
    window.addEventListener('message', function(e: BridgeAny) {
      var locOrigin = window.location && window.location.origin && window.location.origin !== 'null' ? window.location.origin : '';
      var editorUrl = (win.location && win.location.ancestorOrigins && win.location.ancestorOrigins[0]) || document.referrer || locOrigin;
      if (!trustedWindowMessage(e, window.parent, editorUrl)) return;
      if (!e.data) return;
      if (e.data.type === 'glide:reload') {
        try { window.location.reload(); } catch (_) {}
        return;
      }
      if (e.data.type === 'glide:replay-animation') {
        replayElementAnimation(e.data.source || '');
        return;
      }
    });
    return;
  }

  // ── STATIC FREEZE (E1a) ──────────────────────────────────────────────
  // Save the native frame and timer APIs before the app can run, then hand the app wrapped ones.
  // Every bridge loop below uses these saved natives, so selection, drag and mutation frames keep
  // running while the app's own animations and timers are frozen.
  var staticFreeze = createStaticFreeze(window);
  var nativeRaf = staticFreeze.natives.raf;
  var nativeCancelRaf = staticFreeze.natives.cancelRaf;
  var nativeSetTimeout = staticFreeze.natives.setTimeout;
  var nativeClearTimeout = staticFreeze.natives.clearTimeout;
  var nativeSetInterval = staticFreeze.natives.setInterval;
  var nativeClearInterval = staticFreeze.natives.clearInterval;

  // Inject highlight styles
  var style = document.createElement('style');
  style.id = '__glide_styles__';
  style.textContent = [
    '[__GLIDE_HOVER_ATTR__]{outline:2px solid rgba(56,189,248,0.6)!important;outline-offset:1px;}',
    '[__GLIDE_SELECTED_ATTR__]{outline:2px solid #38bdf8!important;outline-offset:2px;}',
    '[data-glide-highlight]{outline:2px solid #f59e0b!important;outline-offset:2px;}',
    // Editing must preserve authored layout, typography and gradient paint. Animations are not
    // removed here: "animation: none" would leave entrance content at its hidden start. The static
    // freeze finishes or pauses them instead.
    'html[data-glide-design-mode] *, html[data-glide-design-mode] *::before, html[data-glide-design-mode] *::after { transition: none !important; caret-color: transparent; }',
    'html[data-glide-design-mode] [contenteditable="true"] { caret-color: auto; }',
    // E3 workspace-only lock & hide: active only in design mode, never mutates authored source or Preview.
    'html[data-glide-design-mode] [data-glide-locked="1"], html[data-glide-design-mode] [data-glide-locked="1"] * { pointer-events: none !important; }',
    'html[data-glide-design-mode] [data-glide-hidden="1"] { visibility: hidden !important; opacity: 0 !important; pointer-events: none !important; }',
    'html[data-glide-design-mode] [data-glide-hidden="1"] * { pointer-events: none !important; }',
    'html[data-glide-design-mode] [data-glide-empty-frame="1"] { outline: 1.5px dashed rgba(56, 189, 248, 0.78); outline-offset: -1.5px; }'
  ].join(' ');
  document.head.appendChild(style);
  var interactionMode = false;
  var schemeAdded: string[] = [], schemeRemoved: string[] = [];
  var workspaceLocked: Record<string, boolean> = Object.create(null);
  var workspaceHidden: Record<string, boolean> = Object.create(null);
  // A suffix-matched flag keeps its stamp while that stamp is unmounted, so it cannot move to a farther file meanwhile.
  var layerFlagPins: Record<string, string> = Object.create(null);
  function isWorkspaceBlocked(el: BridgeAny): boolean {
    var cur = el;
    while (cur && cur.nodeType === 1) {
      if (cur.getAttribute && (cur.getAttribute('data-glide-locked') === '1' || cur.getAttribute('data-glide-hidden') === '1')) return true;
      cur = cur.parentElement || cur.parentNode;
    }
    return false;
  }
  var bridgeDom = createBridgeDom('__GLIDE_SOURCE_ATTR__', isWorkspaceBlocked);
  var bridgePreview = createBridgePreview(nativeSetTimeout, nativeClearTimeout);
  function normLayerId(id: unknown): string {
    if (typeof id !== 'string') return '';
    return id.trim().replace(/^(.+?:\d+:\d+):[a-fA-F0-9]+$/, '$1').replace(/\\/g, '/').replace(/^\.\//, '').toLowerCase();
  }
  function isAbsLayerPath(id: string): boolean {
    return id.charAt(0) === '/' || /^[a-z]:\//.test(id);
  }
  function layerIdMatches(stampKey: string, flagKey: string): boolean {
    if (!stampKey || !flagKey) return false;
    if (stampKey === flagKey) return true;
    var stampAbs = isAbsLayerPath(stampKey);
    var flagAbs = isAbsLayerPath(flagKey);
    if (stampAbs === flagAbs) return false;
    var abs = stampAbs ? stampKey : flagKey;
    var rel = stampAbs ? flagKey : stampKey;
    var suffix = '/' + rel;
    return abs.length >= suffix.length && abs.slice(abs.length - suffix.length) === suffix;
  }
  function applyWorkspaceLayerFlags() {
    var prevLocked = document.querySelectorAll('[data-glide-locked="1"]');
    for (var pl = 0; pl < prevLocked.length; pl++) prevLocked[pl].removeAttribute('data-glide-locked');
    var prevHidden = document.querySelectorAll('[data-glide-hidden="1"]');
    for (var ph = 0; ph < prevHidden.length; ph++) prevHidden[ph].removeAttribute('data-glide-hidden');
    var allStamped = document.querySelectorAll('[__GLIDE_SOURCE_ATTR__]');
    var stampedKeys: string[] = [];
    for (var i = 0; i < allStamped.length; i++) {
      stampedKeys.push(normLayerId(allStamped[i].getAttribute('__GLIDE_SOURCE_ATTR__') || ''));
    }
    var applyFlagMap = function(map: Record<string, boolean>, attr: string) {
      for (var fk in map) {
        if (!fk || fk.indexOf('__glide_cst_') === 0) continue;
        var exactFound = false;
        for (var ei = 0; ei < stampedKeys.length; ei++) {
          if (stampedKeys[ei] === fk) {
            allStamped[ei].setAttribute(attr, '1');
            exactFound = true;
          }
        }
        if (exactFound) continue;
        var fkAbs = isAbsLayerPath(fk);
        var bestLen = fkAbs ? -1 : Number.MAX_SAFE_INTEGER;
        var matchedIdx: number[] = [];
        for (var si = 0; si < stampedKeys.length; si++) {
          var sk = stampedKeys[si];
          if (!layerIdMatches(sk, fk)) continue;
          if (fkAbs ? (sk.length > bestLen) : (sk.length < bestLen)) {
            bestLen = sk.length;
            matchedIdx = [si];
          } else if (sk.length === bestLen) {
            matchedIdx.push(si);
          }
        }
        // A pin moves only to a closer match once it mounts, never to a farther one when its stamp unmounts.
        var pin = layerFlagPins[fk];
        if (pin && !(matchedIdx.length && (fkAbs ? bestLen > pin.length : bestLen < pin.length))) {
          for (var pi = 0; pi < stampedKeys.length; pi++) {
            if (stampedKeys[pi] === pin) allStamped[pi].setAttribute(attr, '1');
          }
          continue;
        }
        if (matchedIdx.length) layerFlagPins[fk] = stampedKeys[matchedIdx[0]];
        for (var mi = 0; mi < matchedIdx.length; mi++) {
          allStamped[matchedIdx[mi]].setAttribute(attr, '1');
        }
      }
    };
    applyFlagMap(workspaceLocked, 'data-glide-locked');
    applyFlagMap(workspaceHidden, 'data-glide-hidden');
    var cstApply = function(map: Record<string, boolean>, attr: string) {
      for (var k in map) {
        if (k.indexOf('__glide_cst_') !== 0) continue;
        try {
          var hit = document.querySelector(k.slice('__glide_cst_'.length));
          if (hit) hit.setAttribute(attr, '1');
        } catch (_) {}
      }
    };
    cstApply(workspaceLocked, 'data-glide-locked');
    cstApply(workspaceHidden, 'data-glide-hidden');
    if (hovered && isWorkspaceBlocked(hovered)) {
      hovered.removeAttribute('__GLIDE_HOVER_ATTR__');
      hovered = null;
      window.parent.postMessage({ type: 'glide:element-hover-exit' }, '*');
    }
    if (selected && isWorkspaceBlocked(selected)) {
      selected.removeAttribute('__GLIDE_SELECTED_ATTR__');
      selected = null;
      window.parent.postMessage({ type: 'glide:clear-selection' }, '*');
    }
  }
  var emptyFrameTags: Record<string, boolean> = Object.create(null);
  ['div', 'section', 'article', 'aside', 'header', 'footer', 'nav', 'main'].forEach(function(tag) { emptyFrameTags[tag] = true; });
  function applyEmptyFrameGuides() {
    if (!document || typeof document.querySelectorAll !== 'function') return;
    var prevEmpty = document.querySelectorAll('[data-glide-empty-frame]');
    for (var pe = 0; pe < prevEmpty.length; pe++) {
      if (typeof prevEmpty[pe].removeAttribute === 'function') prevEmpty[pe].removeAttribute('data-glide-empty-frame');
    }
    var rootEl = document.documentElement;
    if (!rootEl || typeof rootEl.hasAttribute !== 'function' || !rootEl.hasAttribute('data-glide-design-mode')) return;
    if (typeof window.getComputedStyle !== 'function') return;
    var allStamped = document.querySelectorAll('[__GLIDE_SOURCE_ATTR__]');
    for (var i = 0; i < allStamped.length; i++) {
      var el: BridgeAny = allStamped[i];
      var tag = String(el.localName || el.tagName || '').toLowerCase();
      if (!emptyFrameTags[tag]) continue;
      if (el.children && el.children.length > 0) continue;
      if (String(el.textContent || '').trim() !== '') continue;
      if (typeof el.getBoundingClientRect !== 'function' || typeof el.setAttribute !== 'function') continue;
      var rect = el.getBoundingClientRect();
      if (!rect || rect.width < 8 || rect.height < 8) continue;
      var cs = window.getComputedStyle(el);
      if (!cs) continue;
      var bg = String(cs.backgroundColor || '').trim().toLowerCase();
      var noBg = bg === '' || bg === 'transparent' || bg === 'rgba(0, 0, 0, 0)' || bg === 'rgba(0,0,0,0)';
      var noImg = !cs.backgroundImage || cs.backgroundImage === 'none';
      var bw = (parseFloat(cs.borderTopWidth) || 0) + (parseFloat(cs.borderRightWidth) || 0)
        + (parseFloat(cs.borderBottomWidth) || 0) + (parseFloat(cs.borderLeftWidth) || 0);
      if (noBg && noImg && bw === 0) el.setAttribute('data-glide-empty-frame', '1');
    }
  }
  if (document.documentElement) document.documentElement.setAttribute('data-glide-design-mode', '');
  staticFreeze.setStatic(true);

  var hovered: BridgeAny = null;
  var selected: BridgeAny = null;
  // Where the selection sits among the stamped elements: a remount after a save can move every stamp.
  var selectedSlot: { index: number; count: number } | null = null;
  function rememberSlot(el: BridgeAny) {
    var stamped = document.querySelectorAll('[__GLIDE_SOURCE_ATTR__]');
    selectedSlot = { index: Array.prototype.indexOf.call(stamped, el), count: stamped.length };
  }
  var readyStateSent = false;
  var readyInterval: BridgeAny = null;

  // ── CST: CSS Selector Tree element detection (100% fallback) ──────────
  // Generates a unique CSS selector path for ANY DOM element, even those
  // without the Vite-stamped source attribute. Used as a stable identifier
  // so the editor can track, highlight, and inspect any clicked element.
  // Like sendMsg() but works for ANY element — with or without sourceAttr.
  function sendMsgForAny(type: string, el: BridgeAny, isShift?: boolean, refresh?: boolean) {
    announceRender();
    // Held back by a drag: its end restores the element's styles, which reports the element again.
    if (stampsDirty) return;
    if (type === 'glide:element-selected' && !refresh) pickedSinceRender = true;
    if (type === 'glide:element-selected') rememberSlot(el);
    var src = bridgeDom.getElId(el);
    var r = el.getBoundingClientRect();
    var cs = window.getComputedStyle(el);
    var computedStyles = {
      tagName: el.tagName.toLowerCase(),
      display: cs.display, flexDirection: cs.flexDirection,
      justifyContent: cs.justifyContent, alignItems: cs.alignItems,
      flexWrap: cs.flexWrap, gap: cs.gap, rowGap: cs.rowGap, columnGap: cs.columnGap,
      marginTop: cs.marginTop, marginBottom: cs.marginBottom,
      marginLeft: cs.marginLeft, marginRight: cs.marginRight,
      paddingTop: cs.paddingTop, paddingBottom: cs.paddingBottom,
      paddingLeft: cs.paddingLeft, paddingRight: cs.paddingRight,
      fontFamily: cs.fontFamily, fontSize: cs.fontSize, fontWeight: cs.fontWeight,
      lineHeight: cs.lineHeight, letterSpacing: cs.letterSpacing,
      textAlign: cs.textAlign, textDecoration: cs.textDecoration,
      color: cs.color, backgroundColor: cs.backgroundColor,
      background: cs.background, backgroundImage: cs.backgroundImage,
      opacity: cs.opacity, borderColor: cs.borderColor, borderWidth: cs.borderWidth,
      borderStyle: cs.borderStyle,
      borderRadius: cs.borderRadius,
      borderTopLeftRadius: cs.borderTopLeftRadius,
      borderTopRightRadius: cs.borderTopRightRadius,
      borderBottomRightRadius: cs.borderBottomRightRadius,
      borderBottomLeftRadius: cs.borderBottomLeftRadius,
      boxShadow: cs.boxShadow, filter: cs.filter, backdropFilter: cs.backdropFilter,
      outlineWidth: cs.outlineWidth, outlineStyle: cs.outlineStyle, outlineColor: cs.outlineColor,
      shapeSides: (el.getAttribute && el.getAttribute('data-sides')) || '',
      shapeInner: (el.getAttribute && el.getAttribute('data-inner')) || '',
      shapeWidth: (el.getAttribute && el.getAttribute('data-width')) || '',
      shapeHeight: (el.getAttribute && el.getAttribute('data-height')) || '',
      pathD: (el.tagName && String(el.tagName).toLowerCase() === 'path' && el.getAttribute('d')) || '',
      pathBox: (function () {
        if (!el.getBBox || !el.tagName || String(el.tagName).toLowerCase() !== 'path') return '';
        try {
          var b = el.getBBox();
          return b.x + ',' + b.y + ',' + b.width + ',' + b.height;
        } catch (err) { return ''; }
      })(),
      transform: cs.transform,
      width: cs.width, height: cs.height, position: cs.position,
      top: cs.top, left: cs.left, flex: cs.flex, flexGrow: cs.flexGrow,
      alignSelf: cs.alignSelf,
      className: typeof el.className === 'string' ? el.className : ((el.getAttribute && el.getAttribute('class')) || ''),
      inlineStyle: (el.getAttribute && el.getAttribute('style')) || ''
    };
    var isUnstamped = !(el.hasAttribute && el.hasAttribute('__GLIDE_SOURCE_ATTR__'));
    window.parent.postMessage({
      type: type,
      source: src,
      isUnstamped: isUnstamped,
      tagName: el.tagName.toLowerCase(),
      classNames: el.className,
      isShift: !!isShift,
      refresh: !!refresh,
      rect: { left: r.left, top: r.top, width: r.width, height: r.height }
    }, '*');
    if (type !== 'glide:element-deselected') {
      window.parent.postMessage({
        type: 'glide:overlay',
        source: src,
        isUnstamped: isUnstamped,
        isShift: !!isShift,
        refresh: !!refresh,
        rect: { x: r.left, y: r.top, width: r.width, height: r.height },
        isHover: type === 'glide:element-hovered',
        owners: type === 'glide:element-hovered' ? [] : glideOwners(el),
        computedStyles: computedStyles,
        textContent: bridgeDom.getElementTextContent(el)
      }, '*');
    }
    postResolveSource(type, el, src);
  }

  var treeDirty = false;
  // Stamped elements were added or removed, or stamps moved: the source was re-rendered. A class change may be the
  // editor's preview, and a <style> swap is Tailwind's CSS update; neither means the stamps are current.
  var stampsDirty = false;
  // Newer than the selection the editor names in answer to the render.
  var pickedSinceRender = false;
  function sendDirtyTree() {
    treeDirty = false;
    if (stampsDirty) pickedSinceRender = false;
    sendDOMTree(stampsDirty);
    stampsDirty = false;
  }
  // Goes before any report with a source. Until the editor hears of a render, it takes a line for one from before
  // the last save and moves it on, to another element. A drag holds both back until it ends.
  function announceRender() {
    if (stampsDirty && !isDragging) sendDirtyTree();
  }

  // `rendered`: the page was just rendered from source (loaded, or elements or stamps changed), so its stamps are current.
  function sendDOMTree(rendered?: boolean) {
    var body = document.body;
    if (!body) return;
    var tree: BridgeAny[] = [];
    for (var i = 0; i < body.children.length; i++) {
      var node = bridgeDom.serializeDOMNode(body.children[i], 0);
      if (node) tree.push(node);
    }
    window.parent.postMessage({ type: 'glide:dom-tree', tree: tree, rendered: !!rendered }, '*');
    // Also send scene nodes (with rects) for the SceneGraph hit-test
    var sceneNodes: BridgeAny[] = [];
    for (var j = 0; j < body.children.length; j++) {
      var sn = bridgeDom.serializeSceneNode(body.children[j], 0);
      if (sn) sceneNodes.push(sn);
    }
    window.parent.postMessage({ type: 'glide:scene-nodes', nodes: sceneNodes }, '*');
  }

  function sendReadyState() {
    if (readyStateSent) return;
    // Try sourceAttr element first; fall back to any visible element in body
    var el = document.querySelector('[__GLIDE_SOURCE_ATTR__]') || (document.body && (document.body.firstElementChild || (document.body.children && document.body.children[0])));
    if (el) {
      var src = (el.getAttribute && el.getAttribute('__GLIDE_SOURCE_ATTR__')) || bridgeDom.getElId(el);
      window.parent.postMessage({ type: 'glide:ready', source: src, href: (window.location && window.location.href) || '' }, '*');
      sendDOMTree(true);
      applyEmptyFrameGuides();
      readyStateSent = true;
      if (readyInterval) { nativeClearInterval(readyInterval); readyInterval = null; }
    }
  }

  win.__glide_refresh_selection__ = function() {
    if (selected) {
      sendMsg('glide:element-selected', selected, false, true);
    }
  };

  win.__glide_update_selection_node__ = function() {
    var all = document.querySelectorAll('[__GLIDE_SOURCE_ATTR__]');
    if (selected && selected.isConnected === false) {
      var src = selected.getAttribute('__GLIDE_SOURCE_ATTR__');
      // A remount after a save can move every stamp, so another element may now carry the old one.
      // With the same stamped elements, the selection is the element in its place.
      var replacement: BridgeAny = selectedSlot && selectedSlot.index >= 0 && selectedSlot.count === all.length ? all[selectedSlot.index] : null;
      if (!replacement && src) {
        for (var i = 0; i < all.length; i++) {
          if (all[i].getAttribute('__GLIDE_SOURCE_ATTR__') === src) {
            replacement = all[i];
            break;
          }
        }
      }
      selected = replacement;
      if (selected) selected.setAttribute('__GLIDE_SELECTED_ATTR__', '');
      else window.parent.postMessage({ type: 'glide:clear-selection', lost: true }, '*');
    }
    if (hovered && hovered.isConnected === false) {
      var hoverSrc = hovered.getAttribute('__GLIDE_SOURCE_ATTR__');
      var hoverReplacement: BridgeAny = null;
      if (hoverSrc) {
        for (var j = 0; j < all.length; j++) {
          if (all[j].getAttribute('__GLIDE_SOURCE_ATTR__') === hoverSrc) {
            hoverReplacement = all[j];
            break;
          }
        }
      }
      hovered = hoverReplacement;
      if (!hovered) window.parent.postMessage({ type: 'glide:element-hover-exit' }, '*');
    }
  };

  // Components that hold el, innermost first. React keeps each component's props on its
  // fiber, and the __GLIDE_SOURCE_ATTR__ prop there is where that component is used, not where it is defined.
  function glideComponentName(type: BridgeAny): string {
    if (!type) return 'Component';
    return type.displayName || type.name || (type.render && (type.render.displayName || type.render.name))
      || (type.type && glideComponentName(type.type)) || 'Component';
  }
  // React keeps two records of each component and swaps them when it renders. An element, or a record of an
  // earlier render, can point at the one that is out of date, which still names the line from before a save.
  function glideCurrentFiber(fiber: BridgeAny): BridgeAny {
    if (!fiber || !fiber.alternate) return fiber;
    if (!fiber.return) return fiber.stateNode && fiber.stateNode.current === fiber.alternate ? fiber.alternate : fiber;
    for (var child = glideCurrentFiber(fiber.return).child; child; child = child.sibling) {
      if (child === fiber || child === fiber.alternate) return child;
    }
    return fiber;
  }
  function glideRootElement(fiber: BridgeAny): BridgeAny {
    for (var child = fiber.child; child; child = child.child) {
      if (typeof child.type === 'string') return child.stateNode;
    }
    return null;
  }
  // An element with no data-gl-source can still name its file from React's dev fiber.
  // The page is untrusted: at most 8 frames, each cut to 2 KB, and source numbers stay in range.
  function glideDebugHint(el: BridgeAny): BridgeDebugHint | null {
    try {
      if (!el || (el.getAttribute && el.getAttribute('__GLIDE_SOURCE_ATTR__'))) return null;
      var names = Object.keys(el);
      var key = '';
      for (var i = 0; i < names.length; i++) {
        if (names[i].indexOf('__reactFiber$') === 0 || names[i].indexOf('__reactInternalInstance$') === 0) { key = names[i]; break; }
      }
      if (!key || !el[key]) return null;
      var fiber = el[key];
      var stack = fiber._debugStack;
      if (stack && typeof stack !== 'string') stack = stack.stack ? String(stack.stack) : '';
      if (typeof stack === 'string' && stack) {
        var lines = stack.split('\n');
        var frames: string[] = [];
        for (var j = 0; j < lines.length && frames.length < 8; j++) {
          var line = lines[j];
          if (typeof line !== 'string' || line.indexOf('://') === -1) continue;
          frames.push(line.length > 2048 ? line.slice(0, 2048) : line);
        }
        if (frames.length) return { frames: frames };
      }
      var source = fiber._debugSource;
      if (!source || typeof source.fileName !== 'string' || !source.fileName) return null;
      var lineNumber = source.lineNumber;
      var columnNumber = source.columnNumber;
      if (lineNumber !== (lineNumber | 0) || columnNumber !== (columnNumber | 0)) return null;
      if (lineNumber < 1 || columnNumber < 1 || lineNumber > 1000000 || columnNumber > 1000000) return null;
      return {
        fileName: source.fileName.length > 2048 ? source.fileName.slice(0, 2048) : source.fileName,
        lineNumber: lineNumber,
        columnNumber: columnNumber
      };
    } catch (err) { return null; }
  }
  function postResolveSource(type: string, el: BridgeAny, src: string) {
    if (type !== 'glide:element-selected') return;
    var hint = glideDebugHint(el);
    if (!hint) return;
    hint.type = 'glide:resolve-source';
    hint.source = src;
    hint.tagName = el.tagName ? String(el.tagName).toLowerCase() : '';
    window.parent.postMessage(hint, '*');
  }

  function glideOwners(el: BridgeAny) {
    var owners: Array<{ name: string; source: string; props: Record<string, unknown>; root: boolean }> = [];
    try {
      var key = Object.keys(el).find(function(name) { return name.indexOf('__reactFiber$') === 0; });
      if (!key) return owners;
      // React's development build records the component that created each element. The definition of
      // that component holds el, also when el is not its root, and also when el is passed to another
      // component as a child. A production build has no record: only a component whose root is el is found.
      var own = glideCurrentFiber(el[key]);
      var dev = '_debugOwner' in own;
      // A className reaches el through a further component only if that component has the same root.
      var anchor = el;
      for (var fiber = glideCurrentFiber(dev ? own._debugOwner : own.return), depth = 0; fiber && depth < 50 && owners.length < 6;
        fiber = glideCurrentFiber(dev ? fiber._debugOwner : fiber.return), depth++) {
        if (!dev && typeof fiber.type === 'string') break;
        var props = fiber.memoizedProps;
        if (!fiber.type || !props || typeof props !== 'object') { if (dev) break; continue; }
        var root = glideRootElement(fiber);
        if (root !== anchor && (owners.length || !dev)) break;
        var stamp = props['__GLIDE_SOURCE_ATTR__'];
        // A component that library code created has no usage in source to edit.
        if (typeof stamp !== 'string') { if (dev) break; continue; }
        if (owners.length && owners[owners.length - 1].source === stamp) continue;
        anchor = root;
        var simple: Record<string, unknown> = {};
        Object.keys(props).forEach(function(name) {
          var value = props[name];
          if (name !== 'children' && name !== '__GLIDE_SOURCE_ATTR__' && name.indexOf('data-gl-') !== 0
            && (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean')) simple[name] = value;
        });
        owners.push({ name: glideComponentName(fiber.type), source: stamp, props: simple, root: root === el });
      }
    } catch (e) { /* Owner data is optional; selection works without it. */ }
    return owners;
  }

  // `refresh` re-reports an element that is already selected (it moved or re-rendered); it is not a click.
  function sendMsg(type: string, el: BridgeAny, isShift?: boolean, refresh?: boolean) {
    return sendMsgForAny(type, el, isShift, refresh);
  }

  var isDragging = false;
  var dragCandidate: BridgeAny = null;
  var dragPointerId: number | null = null;
  var startX = 0;
  var startY = 0;
  var dragEl: BridgeAny = null;
  var initialMarginLeft = 0;
  var initialMarginTop = 0;
  var initialLeft = 0;
  var initialTop = 0;
  var initialPosition = 'static';
  var currentDx = 0;
  var currentDy = 0;
  // The editor's canvas zoom: page pixels times this are screen pixels.
  var canvasZoom = 1;
  var rafId: BridgeAny = null;
  var dragOriginalStyles: BridgeAny = null;
  var dragBaseTransform = '';

  function captureInlineStyles(el: BridgeAny, properties: string[]): Record<string, { value: string; priority: string }> {
    var saved: Record<string, { value: string; priority: string }> = {};
    properties.forEach(function(property) {
      saved[property] = { value: el.style.getPropertyValue(property), priority: el.style.getPropertyPriority(property) };
    });
    return saved;
  }

  function restoreInlineStyles(el: BridgeAny, saved: Record<string, { value: string; priority: string }> | null) {
    if (!saved) return;
    Object.keys(saved).forEach(function(property) {
      var original = saved[property];
      if (original.value) el.style.setProperty(property, original.value, original.priority);
      else el.style.removeProperty(property);
    });
  }

  var isMarqueeing = false;
  var wasMarqueeing = false;
  var marqueePointerId: number | null = null;
  var marqueeStartX = 0;
  var marqueeStartY = 0;
  var componentRoots = new Set<string>();

  // ── Snap state ─────────────────────────────────────────────────────────
  var bridgeSnap = createBridgeSnap(snapThresholdPx, maxGapDetection, maxDistanceIndicator);
  var snapObjectEnabled = true;   // toggled by editor (postMessage)
  var snapPixelEnabled  = true;   // toggled by editor (postMessage)
  var gridVisible       = false;  // toggled by editor (postMessage)
  var snapDisabledForDrag = false; // true while Ctrl/Cmd is held during a drag
  var dragStartRect: BridgeRect | null = null; // live rect captured fresh on drag start
  var siblingRects: BridgeRect[] = [];         // fresh rects of siblings, captured on drag start
  var userGuides: BridgeUserGuide[] = [];      // synchronized user-created ruler guides

  // Collect fresh sibling rects from the same parent. Called on drag start.
  function collectSiblingRects(el: BridgeAny): BridgeRect[] {
    var parent = el.parentNode;
    if (!parent) return [];
    var rects: BridgeRect[] = [];
    if (parent && parent.getBoundingClientRect && parent.tagName.toLowerCase() !== 'body' && parent.tagName.toLowerCase() !== 'html') {
      rects.push(parent.getBoundingClientRect());
    }
    var children = parent.querySelectorAll('[__GLIDE_SOURCE_ATTR__]');
    for (var i = 0; i < children.length; i++) {
      if (children[i] === el) continue; // skip the dragged element itself
      // Fresh getBoundingClientRect — never cached.
      rects.push(children[i].getBoundingClientRect());
    }
    return rects;
  }

  function resolveSelectTarget(el: BridgeAny, isCmdClick: boolean): BridgeAny {
    if (isCmdClick) return el;
    var ancestors: BridgeAny[] = [];
    var curr = el;
    while (curr) {
      if (curr.hasAttribute && curr.hasAttribute('__GLIDE_SOURCE_ATTR__')) {
        ancestors.push(curr);
      }
      curr = curr.parentNode;
    }
    var compAncestors = ancestors.filter(function(node) {
      var src = node.getAttribute('__GLIDE_SOURCE_ATTR__');
      return componentRoots.has(src);
    });
    if (compAncestors.length === 0) return el;
    for (var i = compAncestors.length - 1; i >= 0; i--) {
      if (compAncestors[i].hasAttribute('__GLIDE_SELECTED_ATTR__')) {
        if (i > 0) return compAncestors[i - 1];
        return el;
      }
    }
    return compAncestors[compAncestors.length - 1];
  }

  function snapGridOrPixel(dx: number, dy: number): { dx: number; dy: number } {
    if (snapDisabledForDrag || (!gridVisible && !snapPixelEnabled)) return { dx: dx, dy: dy };
    var step = gridVisible ? 8 : 1;
    var snapL = Math.round((initialLeft + dx) / step) * step;
    var snapT = Math.round((initialTop + dy) / step) * step;
    return { dx: snapL - initialLeft, dy: snapT - initialTop };
  }

  function rafDragLoop() {
    if (!isDragging || !dragEl || !dragStartRect) { rafId = null; return; }
    // Compute snap every frame using FRESH rect from dragStartRect (captured on pointerdown).
    // siblingRects are also captured fresh on pointerdown — do not reuse across drags.
    var snap = snapObjectEnabled && !snapDisabledForDrag
      ? bridgeSnap.resolveObjectSnap(dragStartRect, currentDx, currentDy, siblingRects, userGuides)
      : { dx: currentDx, dy: currentDy, guides: [] };
    var gridSnapped = snapGridOrPixel(snap.dx, snap.dy);
    var snappedDx = gridSnapped.dx;
    var snappedDy = gridSnapped.dy;

    dragEl.style.transform = 'translate(' + snappedDx + 'px, ' + snappedDy + 'px)' + (dragBaseTransform ? ' ' + dragBaseTransform : '');
    dragEl.style.zIndex = '9999';
    window.parent.postMessage({ type: 'glide:drag-delta', dx: snappedDx, dy: snappedDy, guides: snap.guides }, '*');
    rafId = nativeRaf(rafDragLoop);
  }

  document.addEventListener('pointerdown', function(e: BridgeAny) {
    if (interactionMode) return;
    if (typeof e.button === 'number' && e.button !== 0) return;
    if (e.target && (e.target.contentEditable === 'true' || (e.target.closest && e.target.closest('[contenteditable="true"]')))) {
      return;
    }
    var target: BridgeAny = e.target;
    if (target && target.nodeType === 3) target = target.parentNode;
    var isShift = !!e.shiftKey;
    var isCmdClick = !!(e.metaKey || e.ctrlKey);
    // ── CST DETECTION: prefer sourceAttr ancestor, fall back to point-at ──
    var el: BridgeAny = target && target.closest && target.closest('[__GLIDE_SOURCE_ATTR__]');
    if (el && isWorkspaceBlocked(el)) el = null;
    if (isCmdClick && !isShift) {
      var behind = bridgeDom.resolveSelectBehind(e.clientX, e.clientY, selected);
      if (behind) el = behind;
    }
    if (!el) {
      // No stamp (or hit a workspace-locked/hidden element) → resolve via elementsFromPoint/elementFromPoint
      el = bridgeDom.resolveElementAtPoint(e.clientX, e.clientY, true);
      if (el && (el === document.body || el === document.documentElement)) el = null;
    }

    if (el) {
      // Clear hover when starting a drag
      if (hovered) {
        hovered.removeAttribute('__GLIDE_HOVER_ATTR__');
        hovered = null;
        window.parent.postMessage({ type: 'glide:element-hover-exit' }, '*');
      }

      // Use resolveSelectTarget only for source-attributed elements
      var isStamped = el.hasAttribute('__GLIDE_SOURCE_ATTR__');
      var selectTarget = isStamped ? resolveSelectTarget(el, isCmdClick) : el;
      dragCandidate = isStamped ? selectTarget : null;
      dragEl = null;
      isDragging = false;
      dragPointerId = isStamped ? e.pointerId : null;
      startX = e.clientX;
      startY = e.clientY;
      currentDx = 0;
      currentDy = 0;

      if (!isShift) {
        var old = document.querySelectorAll('[__GLIDE_SELECTED_ATTR__]');
        for (var i = 0; i < old.length; i++) {
          old[i].removeAttribute('__GLIDE_SELECTED_ATTR__');
        }
      }

      if (isShift && selectTarget.hasAttribute('__GLIDE_SELECTED_ATTR__')) {
        selectTarget.removeAttribute('__GLIDE_SELECTED_ATTR__');
        sendMsgForAny('glide:element-deselected', selectTarget, isShift);
        selected = document.querySelector('[__GLIDE_SELECTED_ATTR__]');
        if (selected) {
          if (selected.hasAttribute('__GLIDE_SOURCE_ATTR__')) {
            sendMsg('glide:element-selected', selected, false, true);
          } else {
            sendMsgForAny('glide:element-selected', selected, false, true);
          }
        }
      } else {
        selected = selectTarget;
        selectTarget.setAttribute('__GLIDE_SELECTED_ATTR__', '');
        sendMsgForAny('glide:element-selected', selectTarget, isShift);
      }

      var cs = window.getComputedStyle(selectTarget);
      initialPosition = cs.position;
      initialMarginLeft = parseInt(cs.marginLeft) || 0;
      initialMarginTop = parseInt(cs.marginTop) || 0;
      var styleLeft = cs.left;
      var styleTop = cs.top;
      initialLeft = styleLeft === 'auto' ? 0 : (parseInt(styleLeft) || 0);
      initialTop = styleTop === 'auto' ? 0 : (parseInt(styleTop) || 0);

      var r = selectTarget.getBoundingClientRect();
      dragStartRect = { left: r.left, right: r.right, top: r.top, bottom: r.bottom, width: r.width, height: r.height };
      siblingRects  = collectSiblingRects(selectTarget);
      snapDisabledForDrag = false; // reset; Ctrl/Cmd on pointermove will set this

      e.preventDefault();
      e.stopPropagation();
    } else {
      // Clear hover when starting a marquee selection
      if (hovered) {
        hovered.removeAttribute('__GLIDE_HOVER_ATTR__');
        hovered = null;
        window.parent.postMessage({ type: 'glide:element-hover-exit' }, '*');
      }

      isMarqueeing = true;
      marqueePointerId = e.pointerId;
      marqueeStartX = e.clientX;
      marqueeStartY = e.clientY;
      try { document.documentElement.setPointerCapture(e.pointerId); } catch(err) {}
      window.parent.postMessage({
        type: 'glide:marquee-start',
        x: marqueeStartX,
        y: marqueeStartY
      }, '*');
      e.preventDefault();
      e.stopPropagation();
    }
  }, true);

  document.addEventListener('pointermove', function(e: BridgeAny) {
    if (interactionMode) return;
    if (dragCandidate && !isDragging) {
      if (typeof e.buttons === 'number' && (e.buttons & 1) === 0) {
        dragCandidate = null;
        dragPointerId = null;
        return;
      }
      // 4 screen pixels at any zoom, so a click that wobbles never moves the element.
      var moveDist = Math.hypot(e.clientX - startX, e.clientY - startY) * canvasZoom;
      if (moveDist >= 4) {
        isDragging = true;
        dragEl = dragCandidate;
        dragOriginalStyles = captureInlineStyles(dragEl, ['transform', 'z-index', 'transition', 'transition-property']);
        var transform = window.getComputedStyle(dragEl).transform;
        dragBaseTransform = transform && transform !== 'none' ? transform : '';
        dragEl.style.setProperty('transition', 'none', 'important');
        dragEl.style.setProperty('transition-property', 'none', 'important');
        try { dragEl.setPointerCapture(dragPointerId); } catch(err) {}

        var r = dragStartRect!;
        window.parent.postMessage({
          type: 'glide:element-drag-start',
          source: dragEl.getAttribute('__GLIDE_SOURCE_ATTR__'),
          initialMarginLeft: initialMarginLeft,
          initialMarginTop: initialMarginTop,
          clientX: startX,
          clientY: startY,
          rect: {
            x: r.left,
            y: r.top,
            width: r.width,
            height: r.height
          }
        }, '*');

        if (!rafId) rafId = nativeRaf(rafDragLoop);
      }
    }

    if (isDragging && dragEl) {
      // Ctrl/Cmd held during drag disables object-snap dynamically
      // (mirrors Figma's documented Ctrl/Cmd override behavior).
      snapDisabledForDrag = !!(e.ctrlKey || e.metaKey);

      currentDx = e.clientX - startX;
      currentDy = e.clientY - startY;

      if (selected !== dragEl) {
        var old = document.querySelectorAll('[__GLIDE_SELECTED_ATTR__]');
        for (var i = 0; i < old.length; i++) {
          old[i].removeAttribute('__GLIDE_SELECTED_ATTR__');
        }
        selected = dragEl;
        dragEl.setAttribute('__GLIDE_SELECTED_ATTR__', '');
        sendMsg('glide:element-selected', dragEl, false);
      }

      e.preventDefault();
      e.stopPropagation();
    } else if (isMarqueeing) {
      if (typeof e.buttons === 'number' && (e.buttons & 1) === 0) {
        isMarqueeing = false;
        if (marqueePointerId !== null) {
          try { document.documentElement.releasePointerCapture(marqueePointerId); } catch(err) {}
          marqueePointerId = null;
        }
        window.parent.postMessage({ type: 'glide:marquee-cancel' }, '*');
        return;
      }
      window.parent.postMessage({
        type: 'glide:marquee-move',
        startX: marqueeStartX,
        startY: marqueeStartY,
        x: e.clientX,
        y: e.clientY
      }, '*');
      e.preventDefault();
      e.stopPropagation();
    } else {
      var target: BridgeAny = e.target;
      if (target && target.nodeType === 3) target = target.parentNode;
      // ── CST HOVER DETECTION ───────────────────────────────────────────
      var el: BridgeAny = target && target.closest && target.closest('[__GLIDE_SOURCE_ATTR__]');
      if (el && isWorkspaceBlocked(el)) el = null;
      if (!el) {
        el = bridgeDom.resolveElementAtPoint(e.clientX, e.clientY, true);
        if (el && (el === document.body || el === document.documentElement)) el = null;
      }
      if (el) {
        if (hovered !== el) {
          if (hovered) hovered.removeAttribute('__GLIDE_HOVER_ATTR__');
          hovered = el;
          el.setAttribute('__GLIDE_HOVER_ATTR__', '');
          sendMsgForAny('glide:element-hovered', el);
        }
      } else if (hovered) {
        hovered.removeAttribute('__GLIDE_HOVER_ATTR__');
        hovered = null;
        window.parent.postMessage({ type: 'glide:element-hover-exit' }, '*');
      }
    }
  }, true);

  // Ends an element drag where the pointer was released. The editor can take the release instead (its pointer
  // blocker covers the page), so it ends a drag too, at the last position this page saw.
  function finishDrag(clientX: number, clientY: number, pointerId: number | null) {
    isDragging = false;
    if (rafId) { nativeCancelRaf(rafId); rafId = null; }
    try { dragEl.releasePointerCapture(pointerId); } catch(err) {}

    // Apply snap to get the final snapped deltas.
    var snapResult = dragStartRect && snapObjectEnabled && !snapDisabledForDrag
      ? bridgeSnap.resolveObjectSnap(dragStartRect, currentDx, currentDy, siblingRects, userGuides)
      : { dx: currentDx, dy: currentDy, guides: [] };
    // Pixel-grid snap: separate final pass after object-snap (spec constraint #5).
    var gridSnapped = snapGridOrPixel(snapResult.dx, snapResult.dy);
    var finalDx = gridSnapped.dx;
    var finalDy = gridSnapped.dy;

    var finalLeft = initialLeft + finalDx;
    var finalTop  = initialTop  + finalDy;

    // Clear guide lines on drag end.
    window.parent.postMessage({ type: 'glide:snap-guides-clear' }, '*');

    restoreInlineStyles(dragEl, dragOriginalStyles);
    dragOriginalStyles = null;
    dragBaseTransform = '';

    // Record pre-drag inline styles in the shared preview snapshot map before applying
    // optimistic layout offsets (without !important) so Staged Discard/Before and Undo restore cleanly.
    var nextPosition = initialPosition === 'static' ? 'relative' : initialPosition;
    if (!dragEl.__glide_original_styles__) dragEl.__glide_original_styles__ = {};
    if (!('position' in dragEl.__glide_original_styles__)) dragEl.__glide_original_styles__.position = dragEl.style.position || '';
    if (!('left' in dragEl.__glide_original_styles__)) dragEl.__glide_original_styles__.left = dragEl.style.left || '';
    if (!('top' in dragEl.__glide_original_styles__)) dragEl.__glide_original_styles__.top = dragEl.style.top || '';
    dragEl.style.position = nextPosition;
    dragEl.style.left = finalLeft + 'px';
    dragEl.style.top = finalTop + 'px';

    var finalR = dragEl.getBoundingClientRect();

    announceRender();
    window.parent.postMessage({
      type: 'glide:element-drag-end',
      clientX: clientX,
      clientY: clientY,
      outsideViewport: clientX < 0 || clientY < 0 || clientX > window.innerWidth || clientY > window.innerHeight,
      layoutPosition: initialPosition,
      source: dragEl.getAttribute('__GLIDE_SOURCE_ATTR__'),
      dx: finalLeft,
      dy: finalTop,
      rect: {
        x: finalR.left,
        y: finalR.top,
        width: finalR.width,
        height: finalR.height
      }
    }, '*');

    dragEl = null;
    dragCandidate = null;
  }

  document.addEventListener('pointerup', function(e: BridgeAny) {
    if (interactionMode) return;
    // Only the pointer that started a drag ends it; another finger or pen lifting leaves the drag going.
    if (isDragging && dragEl && e.pointerId !== dragPointerId) return;
    if (isDragging && dragEl) {
      finishDrag(e.clientX, e.clientY, e.pointerId);
      e.preventDefault();
      e.stopPropagation();
    } else if (isMarqueeing) {
      isMarqueeing = false;
      if (marqueePointerId !== null) {
        try { document.documentElement.releasePointerCapture(marqueePointerId); } catch(err) {}
        marqueePointerId = null;
      }
      wasMarqueeing = true;
      nativeSetTimeout(function() { wasMarqueeing = false; }, 50);
      var isShift = e.shiftKey || e.ctrlKey || e.metaKey;
      window.parent.postMessage({
        type: 'glide:marquee-end',
        startX: marqueeStartX,
        startY: marqueeStartY,
        endX: e.clientX,
        endY: e.clientY,
        isRightToLeft: (e.clientX < marqueeStartX),
        isShift: isShift
      }, '*');
      e.preventDefault();
      e.stopPropagation();
    } else {
      if (dragCandidate) {
        if (rafId) { nativeCancelRaf(rafId); rafId = null; }
        dragCandidate = null;
      }
      dragEl = null;
      isDragging = false;
    }
  }, true);

  document.addEventListener('pointercancel', function() {
    if (rafId) { nativeCancelRaf(rafId); rafId = null; }
    // The editor counts a drag as open until it hears of its end.
    if (isDragging && dragEl) window.parent.postMessage({ type: 'glide:element-drag-cancel' }, '*');
    if (dragEl) restoreInlineStyles(dragEl, dragOriginalStyles);
    dragOriginalStyles = null;
    dragEl = dragCandidate = null;
    var wasMarquee = isMarqueeing;
    if (marqueePointerId !== null) {
      try { document.documentElement.releasePointerCapture(marqueePointerId); } catch(err) {}
      marqueePointerId = null;
    }
    isDragging = isMarqueeing = false;
    window.parent.postMessage({ type: 'glide:snap-guides-clear' }, '*');
    if (wasMarquee) window.parent.postMessage({ type: 'glide:marquee-cancel' }, '*');
  }, true);

  document.addEventListener('contextmenu', function(e: BridgeAny) {
    if (interactionMode) return;
    // ── CST CONTEXTMENU DETECTION ─────────────────────────────────────
    var target: BridgeAny = e.target;
    if (target && target.nodeType === 3) target = target.parentNode;
    // Try sourceAttr walk-up first
    var srcEl: BridgeAny = target && target.closest && target.closest('[__GLIDE_SOURCE_ATTR__]');
    if (srcEl && isWorkspaceBlocked(srcEl)) srcEl = null;
    if (!srcEl) {
      // CST fallback
      srcEl = bridgeDom.resolveElementAtPoint(e.clientX, e.clientY, true);
      if (srcEl && (srcEl === document.body || srcEl === document.documentElement)) srcEl = null;
    }
    if (srcEl) {
      e.preventDefault();
      var layerStack: Array<{ source: string; tagName: string; name: string }> = [];
      var curr: BridgeAny = srcEl;
      while (curr && curr !== document.body && curr !== document.documentElement) {
        if (curr.hasAttribute && curr.hasAttribute('__GLIDE_SOURCE_ATTR__')) {
          var src = curr.getAttribute('__GLIDE_SOURCE_ATTR__') || '';
          var tagName = (curr.tagName || '').toLowerCase();
          var name = curr.getAttribute('data-gl-name') || tagName;
          layerStack.push({ source: src, tagName: tagName, name: name });
        }
        curr = curr.parentElement;
      }
      window.parent.postMessage({
        type: 'glide:contextmenu',
        source: bridgeDom.getElId(srcEl),
        clientX: e.clientX,
        clientY: e.clientY,
        layerStack: layerStack
      }, '*');
    }
  }, true);

  document.addEventListener('click', function(e: BridgeAny) {
    if (interactionMode || (e.target && e.target.isContentEditable)) return;
    var target: BridgeAny = e.target;
    if (target && target.nodeType === 3) target = target.parentNode;
    var el: BridgeAny = target && target.closest && target.closest('[__GLIDE_SOURCE_ATTR__]');
    if (el && isWorkspaceBlocked(el)) el = null;
    if (!el) el = bridgeDom.resolveElementAtPoint(e.clientX, e.clientY, true);
    if (el) {
      e.preventDefault();
      e.stopPropagation();
    } else if (!e.target || !e.target.closest || !e.target.closest('#glide-context-menu')) {
      if (!wasMarqueeing) {
        var old = document.querySelectorAll('[__GLIDE_SELECTED_ATTR__]');
        for (var i = 0; i < old.length; i++) {
          old[i].removeAttribute('__GLIDE_SELECTED_ATTR__');
        }
        selected = null;
        window.parent.postMessage({ type: 'glide:clear-selection' }, '*');
      }
    }
  }, true);

  document.addEventListener('dblclick', function(e: BridgeAny) {
    if (interactionMode || (e.target && e.target.isContentEditable)) return;
    var target: BridgeAny = e.target;
    if (target && target.nodeType === 3) target = target.parentNode;
    var el: BridgeAny = target && target.closest && target.closest('[__GLIDE_SOURCE_ATTR__]');
    if (el && isWorkspaceBlocked(el)) el = null;
    if (!el) el = bridgeDom.resolveElementAtPoint(e.clientX, e.clientY, true);
    if (el) {
      e.preventDefault();
      e.stopPropagation();
      var old = document.querySelectorAll('[__GLIDE_SELECTED_ATTR__]');
      for (var i = 0; i < old.length; i++) {
        old[i].removeAttribute('__GLIDE_SELECTED_ATTR__');
      }
      selected = el;
      el.setAttribute('__GLIDE_SELECTED_ATTR__', '');
      sendMsg('glide:element-selected', el, false);

      var textVal = bridgeDom.getElementTextContent(el);
      // Rich text/container edits need a source-aware operation; contentEditable
      // would flatten their nested markup before a source write can validate it.
      if (typeof textVal === 'string' && (!el.children || el.children.length === 0)) {
        var originalText = el.textContent;
        var originalContentEditable = el.getAttribute('contenteditable');
        el.contentEditable = "true";
        el.focus();

        // Select all text content
        var range = document.createRange();
        range.selectNodeContents(el);
        var sel = window.getSelection();
        if (sel) {
          sel.removeAllRanges();
          sel.addRange(range);
        }

        // Add visual indicator styling
        var prevOutline = el.style.outline;
        var prevOutlineOffset = el.style.outlineOffset;
        el.style.outline = '2px dashed #38bdf8';
        el.style.outlineOffset = '2px';

        win.__glide_inline_editing__ = el;

        var finished = false;
        function commitInlineEdit() {
          if (finished) return;
          finished = true;
          el.removeEventListener('blur', onBlur);
          el.removeEventListener('keydown', onKeyDown);
          if (originalContentEditable === null) el.removeAttribute('contenteditable');
          else el.setAttribute('contenteditable', originalContentEditable);
          el.style.outline = prevOutline;
          el.style.outlineOffset = prevOutlineOffset;
          win.__glide_inline_editing__ = null;

          var newText = el.textContent ? el.textContent.trim() : '';
          var src = (el.getAttribute && el.getAttribute('__GLIDE_SOURCE_ATTR__')) || el.getAttribute('data-gl-source') || bridgeDom.getElId(el);
          if (newText !== (originalText ? originalText.trim() : '')) {
            // The edit is trimmed, but an edge space that separates the text from adjacent page text is a word break.
            var value = newText, before = el.previousSibling, after = el.nextSibling;
            if (value && (originalText || '').charAt(0) === ' ' && before && before.nodeType === 3 && (before.nodeValue || '').slice(-1).trim()) value = ' ' + value;
            if (value && (originalText || '').slice(-1) === ' ' && after && after.nodeType === 3 && (after.nodeValue || '').charAt(0).trim()) value += ' ';
            if (!('__glide_original_text__' in el) || ('__glide_preview_text__' in el && originalText !== el.__glide_preview_text__)) {
              el.__glide_original_text__ = originalText;
            }
            el.__glide_preview_text__ = el.textContent;
            announceRender();
            window.parent.postMessage({
              type: 'glide:inline-text-edit',
              source: src,
              value: value
            }, '*');
          }
        }

        function onBlur() {
          commitInlineEdit();
        }

        function onKeyDown(ev: BridgeAny) {
          if (ev.key === 'Enter' && !ev.shiftKey) {
            ev.preventDefault();
            el.blur();
          }
          if (ev.key === 'Escape') {
            ev.preventDefault();
            el.textContent = originalText;
            el.blur();
          }
        }

        el.addEventListener('blur', onBlur);
        el.addEventListener('keydown', onKeyDown);
      }
    }
  }, true);

  window.addEventListener('keydown', function(e: BridgeAny) {
    if (e.key === 'Alt') {
      window.parent.postMessage({ type: 'glide:alt-state', pressed: true }, '*');
    }
    if (interactionMode || win.__glide_inline_editing__) return;
    var t: BridgeAny = e.target;
    if (t && t.closest && t.closest('input, textarea, select, [contenteditable]:not([contenteditable="false"])')) return;
    var ctrl = !!(e.ctrlKey || e.metaKey);
    if (!ctrl && e.key === 'Escape') {
      e.preventDefault();
      window.parent.postMessage({ type: 'glide:shortcut', action: 'escape' }, '*');
    }
  });
  window.addEventListener('keyup', function(e: BridgeAny) {
    if (e.key === 'Alt') {
      window.parent.postMessage({ type: 'glide:alt-state', pressed: false }, '*');
    }
  });

  function stripSourceHash(id: unknown): string {
    return typeof id === 'string' ? id.replace(/^(.+?:\d+:\d+):[a-fA-F0-9]+$/, '$1') : '';
  }

  function highlightSource(source: unknown) {
    var marked = document.querySelectorAll('[data-glide-highlight]');
    for (var i = 0; i < marked.length; i++) marked[i].removeAttribute('data-glide-highlight');
    if (typeof source !== 'string' || !source) return;
    var wanted = stripSourceHash(source);
    var all = document.querySelectorAll('[__GLIDE_SOURCE_ATTR__]');
    for (var j = 0; j < all.length; j++) {
      var value = all[j].getAttribute('__GLIDE_SOURCE_ATTR__') || '';
      if (value === source || stripSourceHash(value) === wanted) all[j].setAttribute('data-glide-highlight', '');
    }
  }

  function resolveElementById(targetId: string): BridgeAny {
    if (!targetId) return null;
    var baseId = stripSourceHash(targetId);
    // A repeated JSX template has several DOM instances. Keep the clicked one.
    if (selected && selected.isConnected) {
      var selAttr = selected.getAttribute('__GLIDE_SOURCE_ATTR__');
      if (selAttr === targetId || selAttr === baseId) return selected;
    }
    var pcst = '__glide_cst_';
    if (targetId.indexOf(pcst) === 0) {
      try { return document.querySelector(targetId.slice(pcst.length)); } catch(err) {}
    }
    // 1. Exact data-gl-source match (with or without trailing :hash)
    var candidates = baseId && baseId !== targetId ? [targetId, baseId] : [targetId];
    for (var c = 0; c < candidates.length; c++) {
      try {
        var exact = document.querySelector('[__GLIDE_SOURCE_ATTR__="' + candidates[c].replace(/\\/g, '\\\\').replace(/"/g, '\\"') + '"]');
        if (exact) return exact;
      } catch(err) {}
    }
    // 2. Normalized path match (casing, backslashes vs forward slashes)
    var normTarget = (baseId || targetId).replace(/\\/g, '/').toLowerCase();
    var allStamped = document.querySelectorAll('[__GLIDE_SOURCE_ATTR__]');
    for (var i = 0; i < allStamped.length; i++) {
      var s = (allStamped[i].getAttribute('__GLIDE_SOURCE_ATTR__') || '').replace(/\\/g, '/').toLowerCase();
      if (s === normTarget) return allStamped[i];
    }
    // Never resolve by line/column alone: unrelated files share coordinates.
    return null;
  }

  window.addEventListener('message', function(e: BridgeAny) {
    // The editor may have another origin than this page. The referrer names it only until
    // the page navigates; ancestorOrigins names the embedding page for the whole session.
    var locOrigin = window.location && window.location.origin && window.location.origin !== 'null' ? window.location.origin : '';
    var editorUrl = (win.location && win.location.ancestorOrigins && win.location.ancestorOrigins[0]) || document.referrer || locOrigin;
    if (!trustedWindowMessage(e, window.parent, editorUrl)) return;
    if (!e.data) return;
    if (e.data.type === 'glide:query') {
      var answer = null;
      try {
        answer = createFrameQueries(window, { source: '__GLIDE_SOURCE_ATTR__', selected: '__GLIDE_SELECTED_ATTR__', hover: '__GLIDE_HOVER_ATTR__' })(e.data.query, e.data.payload);
      } catch (_) {}
      window.parent.postMessage({ type: 'glide:query-result', id: e.data.id, result: answer }, '*');
      return;
    }
    if (e.data.type === 'glide:set-layer-flags') {
      workspaceLocked = Object.create(null);
      workspaceHidden = Object.create(null);
      var lockList = Array.isArray(e.data.locked) ? e.data.locked : [];
      var hideList = Array.isArray(e.data.hidden) ? e.data.hidden : [];
      for (var li = 0; li < lockList.length; li++) {
        var lk = normLayerId(lockList[li]);
        if (lk) workspaceLocked[lk] = true;
      }
      for (var hi = 0; hi < hideList.length; hi++) {
        var hk = normLayerId(hideList[hi]);
        if (hk) workspaceHidden[hk] = true;
      }
      // Resending a flag keeps its pin; a flag that was cleared drops it.
      for (var pk in layerFlagPins) {
        if (!workspaceLocked[pk] && !workspaceHidden[pk]) delete layerFlagPins[pk];
      }
      applyWorkspaceLayerFlags();
      return;
    }
    if (e.data.type === 'glide:set-color-scheme') {
      // An artboard's scheme lives in this document only (color-scheme and the dark/light class on <html>), never in the app's storage,
      // so the other artboards of the same origin keep theirs. Media queries on prefers-color-scheme are not reachable from a page.
      var schemeRoot = document.documentElement, scheme = e.data.scheme;
      if (schemeRoot && (scheme === 'light' || scheme === 'dark' || scheme === 'auto')) {
        for (var sa = 0; sa < schemeAdded.length; sa++) schemeRoot.classList.remove(schemeAdded[sa]);
        for (var sr = 0; sr < schemeRemoved.length; sr++) schemeRoot.classList.add(schemeRemoved[sr]);
        schemeAdded = []; schemeRemoved = [];
        schemeRoot.style.removeProperty('color-scheme');
        if (scheme !== 'auto') {
          var otherScheme = scheme === 'dark' ? 'light' : 'dark';
          schemeRoot.style.setProperty('color-scheme', scheme);
          if (schemeRoot.classList.contains(otherScheme)) { schemeRoot.classList.remove(otherScheme); schemeRemoved.push(otherScheme); }
          if (!schemeRoot.classList.contains(scheme)) { schemeRoot.classList.add(scheme); schemeAdded.push(scheme); }
        }
      }
      return;
    }
    if (e.data.type === 'glide:reload') {
      try { window.location.reload(); } catch (_) {}
      return;
    }
    if (e.data.type === 'glide:replay-animation') {
      replayElementAnimation(e.data.source || '');
      return;
    }
    if (e.data.type === 'glide:set-interaction-mode') {
      interactionMode = !!e.data.enabled;
      staticFreeze.setStatic(!interactionMode);
      if (document.documentElement) {
        if (interactionMode) document.documentElement.removeAttribute('data-glide-design-mode');
        else document.documentElement.setAttribute('data-glide-design-mode', '');
      }
      if (interactionMode) {
        if (hovered) hovered.removeAttribute('__GLIDE_HOVER_ATTR__');
        hovered = null;
        var marked = document.querySelectorAll('[__GLIDE_SELECTED_ATTR__]');
        for (var m = 0; m < marked.length; m++) marked[m].removeAttribute('__GLIDE_SELECTED_ATTR__');
      } else if (selected && selected.isConnected !== false) {
        selected.setAttribute('__GLIDE_SELECTED_ATTR__', '');
        sendMsg('glide:element-selected', selected, false, true);
      }
      applyEmptyFrameGuides();
      return;
    }
    if (e.data.type === 'glide:end-drag') {
      // Only the pointer that started the drag ends it; another finger or pen lifting does not.
      if (isDragging && dragEl && e.data.pointerId === dragPointerId) finishDrag(startX + currentDx, startY + currentDy, dragPointerId);
      return;
    }
    if (e.data.type === 'glide:scroll-by') {
      window.scrollBy({
        top: e.data.y,
        left: e.data.x,
        behavior: 'auto'
      });
    }
    if (e.data.type === 'glide:optimistic-text' || e.data.type === 'glide:preview-text') {
      var el: BridgeAny = resolveElementById(e.data.source || e.data.sourceId || e.data.id);
      if (el) {
        if (e.data.type === 'glide:preview-text') {
          var isControl = el.tagName.toLowerCase() === 'input' || el.tagName.toLowerCase() === 'textarea';
          var currentVal = isControl ? el.value : el.textContent;
          if (!('__glide_original_text__' in el) || ('__glide_preview_text__' in el && currentVal !== el.__glide_preview_text__)) {
            el.__glide_original_text__ = currentVal;
          }
          if (isControl) {
            el.value = e.data.value;
            el.__glide_preview_text__ = el.value;
          } else if (!el.children || el.children.length === 0) {
            el.textContent = e.data.value;
            el.__glide_preview_text__ = el.textContent;
          }
        } else {
          bridgePreview.applyText(el, e.data.value, typeof e.data.version === 'number' ? e.data.version : undefined);
        }
      }
    }
    if (e.data.type === 'glide:optimistic-style') {
      var el: BridgeAny = resolveElementById(e.data.id || e.data.sourceId || e.data.source);
      if (el) bridgePreview.applyStyle(el, e.data.styles, typeof e.data.version === 'number' ? e.data.version : undefined);
    }
    // A failed save drops its previews now. A saved one waits for the page to re-render from source, which
    // can not be told apart from other page updates: the next one, or a second, whichever comes first.
    if (e.data.type === 'glide:clear-optimistic') {
      if (e.data.sourceId) {
        var clearEl = resolveElementById(e.data.sourceId);
        if (clearEl) {
          bridgePreview.clearElement(
            clearEl,
            Array.isArray(e.data.properties) ? e.data.properties : undefined,
            !!e.data.clearText,
            typeof e.data.onlyVersion === 'number' ? e.data.onlyVersion : undefined
          );
        }
      } else {
        var excludeEl = e.data.excludeSourceId ? resolveElementById(e.data.excludeSourceId) : null;
        var excludeProps = Array.isArray(e.data.excludeProperties) ? e.data.excludeProperties : undefined;
        var upToVersion = typeof e.data.upToVersion === 'number' ? e.data.upToVersion : undefined;
        var versions = Array.isArray(e.data.versions) ? e.data.versions : undefined;
        bridgePreview.scheduleClear(!!e.data.settle, excludeEl, excludeProps, upToVersion, versions);
      }
    }
    if (e.data.type === 'glide:preview-style') {
      var pid = e.data.sourceId || e.data.source || e.data.id;
      var pstyles = e.data.styles;
      var pel = resolveElementById(pid);
      if (pel && pstyles) {
        if (!pel.__glide_original_styles__) pel.__glide_original_styles__ = {};
        if (!pel.__glide_preview_styles__) pel.__glide_preview_styles__ = {};
        var useCssom = !!(pel.style && typeof pel.style.getPropertyValue === 'function' && typeof pel.style.setProperty === 'function');
        for (var pprop in pstyles) {
          if (!Object.prototype.hasOwnProperty.call(pstyles, pprop)) continue;
          var styleKey = useCssom
            ? (pprop.indexOf('-') === -1 ? pprop.replace(/[A-Z]/g, function(c) { return '-' + c.toLowerCase(); }) : pprop)
            : pprop;
          var curStyleVal = useCssom ? (pel.style.getPropertyValue(styleKey) || '') : (pel.style[styleKey] || '');
          var curStylePrio = useCssom && typeof pel.style.getPropertyPriority === 'function'
            ? (pel.style.getPropertyPriority(styleKey) || '')
            : '';
          var prevStyle = pel.__glide_preview_styles__[styleKey];
          if (!(styleKey in pel.__glide_original_styles__) || (prevStyle && (curStyleVal !== prevStyle.value || curStylePrio !== prevStyle.priority))) {
            pel.__glide_original_styles__[styleKey] = { value: curStyleVal, priority: curStylePrio };
          }
          var nextStyleVal = pstyles[pprop] == null ? '' : String(pstyles[pprop]);
          if (useCssom) {
            if (nextStyleVal) pel.style.setProperty(styleKey, nextStyleVal);
            else if (typeof pel.style.removeProperty === 'function') pel.style.removeProperty(styleKey);
            else pel.style.setProperty(styleKey, '');
            pel.__glide_preview_styles__[styleKey] = {
              value: pel.style.getPropertyValue(styleKey) || '',
              priority: typeof pel.style.getPropertyPriority === 'function' ? (pel.style.getPropertyPriority(styleKey) || '') : ''
            };
          } else {
            pel.style[styleKey] = nextStyleVal;
            pel.__glide_preview_styles__[styleKey] = { value: pel.style[styleKey] || '', priority: '' };
          }
        }
      }
    }
    if (e.data.type === 'glide:clear-preview') {
      var cid = e.data.sourceId || e.data.source || e.data.id;
      var ctargets: BridgeAny[] = [];
      if (cid) {
        var cel = resolveElementById(cid);
        if (cel) ctargets.push(cel);
      } else {
        document.querySelectorAll('*').forEach(function(node: BridgeAny) {
          if (node.__glide_original_styles__ || '__glide_original_text__' in node) ctargets.push(node);
        });
      }
      ctargets.forEach(function(targetEl) {
        if (targetEl.__glide_original_styles__) {
          var targetUseCssom = !!(targetEl.style && typeof targetEl.style.getPropertyValue === 'function' && typeof targetEl.style.setProperty === 'function');
          for (var p in targetEl.__glide_original_styles__) {
            if (!Object.prototype.hasOwnProperty.call(targetEl.__glide_original_styles__, p)) continue;
            var origEntry = targetEl.__glide_original_styles__[p];
            var origVal = typeof origEntry === 'string' ? origEntry : origEntry.value;
            var origPrio = typeof origEntry === 'string' ? '' : origEntry.priority;
            var appliedStyle = targetEl.__glide_preview_styles__ && targetEl.__glide_preview_styles__[p];
            var liveVal = targetUseCssom ? (targetEl.style.getPropertyValue(p) || '') : (targetEl.style[p] || '');
            var livePrio = targetUseCssom && typeof targetEl.style.getPropertyPriority === 'function'
              ? (targetEl.style.getPropertyPriority(p) || '')
              : '';
            if (!appliedStyle || (liveVal === appliedStyle.value && livePrio === appliedStyle.priority)) {
              if (targetUseCssom) {
                if (origVal) targetEl.style.setProperty(p, origVal, origPrio);
                else if (typeof targetEl.style.removeProperty === 'function') targetEl.style.removeProperty(p);
                else targetEl.style.setProperty(p, '');
              } else {
                targetEl.style[p] = origVal;
              }
            }
          }
          delete targetEl.__glide_original_styles__;
          delete targetEl.__glide_preview_styles__;
        }
        if ('__glide_original_text__' in targetEl) {
          if (targetEl.tagName.toLowerCase() === 'input' || targetEl.tagName.toLowerCase() === 'textarea') {
            if (!('__glide_preview_text__' in targetEl) || targetEl.value === targetEl.__glide_preview_text__) {
              targetEl.value = targetEl.__glide_original_text__;
            }
          } else if (!targetEl.children || targetEl.children.length === 0) {
            if (!('__glide_preview_text__' in targetEl) || targetEl.textContent === targetEl.__glide_preview_text__) {
              targetEl.textContent = targetEl.__glide_original_text__;
            }
          }
          delete targetEl.__glide_original_text__;
          delete targetEl.__glide_preview_text__;
        }
      });
    }
    if (e.data.type === 'glide:resize-start') {
      var el = resolveElementById(e.data.source);
      if (el) {
        if (!el.__glide_resize_styles__) el.__glide_resize_styles__ = captureInlineStyles(el, ['transition', 'transition-property']);
        el.style.setProperty('transition', 'none', 'important');
        el.style.setProperty('transition-property', 'none', 'important');
      }
    }
    if (e.data.type === 'glide:resize-end') {
      var el = resolveElementById(e.data.source);
      if (el) {
        nativeRaf(function() {
          nativeRaf(function() {
            if (el) {
              restoreInlineStyles(el, el.__glide_resize_styles__);
              delete el.__glide_resize_styles__;
            }
          });
        });
      }
    }
    if (e.data.type === 'glide:update-component-roots') {
      componentRoots = new Set(e.data.roots || []);
    }
    if (e.data.type === 'glide:update-user-guides') {
      userGuides = e.data.guides || [];
    }
    if (e.data.type === 'glide:set-snap-object') {
      snapObjectEnabled = !!e.data.enabled;
    }
    if (e.data.type === 'glide:set-snap-pixel') {
      snapPixelEnabled = !!e.data.enabled;
    }
    if (e.data.type === 'glide:set-grid-visible') {
      gridVisible = !!e.data.enabled;
    }
    if (e.data.type === 'glide:set-zoom') {
      var zoom = Number(e.data.zoom);
      if (zoom > 0 && isFinite(zoom)) canvasZoom = zoom;
    }
    if (e.data.type === 'glide:select-marquee') {
      var x = e.data.x;
      var y = e.data.y;
      var w = e.data.w;
      var h = e.data.h;
      var isRightToLeft = e.data.isRightToLeft;
      var isShift = e.data.isShift;
      var elements = document.querySelectorAll('[__GLIDE_SOURCE_ATTR__]');
      var newSelectionEls: BridgeAny[] = [];
      for (var i = 0; i < elements.length; i++) {
        var el: BridgeAny = elements[i];
        var elRect = el.getBoundingClientRect();
        if (isRightToLeft) {
          var overlaps = !(elRect.left > x + w || elRect.right < x || elRect.top > y + h || elRect.bottom < y);
          if (overlaps) {
            newSelectionEls.push(el);
          }
        } else {
          var enclosed = (elRect.left >= x && elRect.right <= x + w && elRect.top >= y && elRect.bottom <= y + h);
          if (enclosed) {
            newSelectionEls.push(el);
          }
        }
      }
      if (!isShift) {
        var old = document.querySelectorAll('[__GLIDE_SELECTED_ATTR__]');
        for (var i = 0; i < old.length; i++) {
          old[i].removeAttribute('__GLIDE_SELECTED_ATTR__');
        }
      }
      newSelectionEls.forEach(function(el) {
        el.setAttribute('__GLIDE_SELECTED_ATTR__', '');
      });
      var allSelected = document.querySelectorAll('[__GLIDE_SELECTED_ATTR__]');
      if (allSelected.length > 0) {
        window.parent.postMessage({ type: 'glide:clear-selection' }, '*');
        for (var i = 0; i < allSelected.length; i++) {
          sendMsg('glide:element-selected', allSelected[i], true);
        }
      } else if (!isShift) {
        window.parent.postMessage({ type: 'glide:clear-selection' }, '*');
      }
    }
    if (e.data.type === 'glide:select-elements-batch') {
      var sources = e.data.sources || [];
      var isShift = e.data.isShift;
      if (!isShift) {
        var old = document.querySelectorAll('[__GLIDE_SELECTED_ATTR__]');
        for (var i = 0; i < old.length; i++) {
          old[i].removeAttribute('__GLIDE_SELECTED_ATTR__');
        }
      }
      sources.forEach(function(src: string) {
        var el = resolveElementById(src);
        if (el) {
          el.setAttribute('__GLIDE_SELECTED_ATTR__', '');
        }
      });
      var allSelected = document.querySelectorAll('[__GLIDE_SELECTED_ATTR__]');
      if (allSelected.length > 0) {
        window.parent.postMessage({ type: 'glide:clear-selection' }, '*');
        for (var i = 0; i < allSelected.length; i++) {
          sendMsg('glide:element-selected', allSelected[i], true);
        }
      } else if (!isShift) {
        window.parent.postMessage({ type: 'glide:clear-selection' }, '*');
      }
    }
    if (e.data.type === 'glide:request-dom-tree') {
      sendDOMTree();
    }
    if (e.data.type === 'glide:request-scene-nodes') {
      sendDOMTree();
    }

    if (e.data.type === 'glide:select-element-by-id') {
      var el = resolveElementById(e.data.id);
      var isShift = e.data.isShift;
      if (e.data.refresh) {
        // Usages of one component share its source, so `owners` names the usages each element was picked in.
        var usageOf = function(item: BridgeAny) { return glideOwners(item).map(function(owner) { return owner.source; }).join(); };
        var keyOf = function(item: BridgeAny) {
          var source = item.getAttribute('__GLIDE_SOURCE_ATTR__');
          return source ? source + ',' + usageOf(item) : item;
        };
        var find = function(id: string) {
          var found = resolveElementById(id);
          var usage = ((e.data.owners || {})[id] || []).map(stripSourceHash).join();
          if (!found || !usage) return found;
          var source = found.getAttribute('__GLIDE_SOURCE_ATTR__');
          // None may match: that usage is gone, or React has not taken over a server-rendered page yet.
          return [found].concat(Array.from(document.querySelectorAll('[__GLIDE_SOURCE_ATTR__]'))).find(function(item: BridgeAny) {
            return item.getAttribute('__GLIDE_SOURCE_ATTR__') === source && usageOf(item) === usage;
          }) || null;
        };
        var drawn = !!el;
        el = find(e.data.id);
        // The user selected another element since the render this answers.
        if (pickedSinceRender && selected && el !== selected) return;
        if (!el) {
          // The page may still be drawing the element, unless it had one and lost it, or now shows another usage in its place.
          if (selected ? !drawn : !e.data.lost) return;
          document.querySelectorAll('[__GLIDE_SELECTED_ATTR__]').forEach(function(item) { item.removeAttribute('__GLIDE_SELECTED_ATTR__'); });
          selected = null;
          window.parent.postMessage({ type: 'glide:clear-selection' }, '*');
          return;
        }
        // A page that rebuilt its elements lost its marks, may have guessed one by its old line, and may
        // have reused a marked element for another source. A right mark stays: of repeated rows, it is the picked one.
        var others = (e.data.others || []).map(find).filter(Boolean);
        var wanted = others.concat(el).map(keyOf);
        var kept: BridgeAny[] = [];
        document.querySelectorAll('[__GLIDE_SELECTED_ATTR__]').forEach(function(item: BridgeAny) {
          if (item !== selected && wanted.indexOf(keyOf(item)) !== -1) kept.push(keyOf(item));
          else item.removeAttribute('__GLIDE_SELECTED_ATTR__');
        });
        others.forEach(function(other: BridgeAny) {
          if (kept.indexOf(keyOf(other)) === -1) other.setAttribute('__GLIDE_SELECTED_ATTR__', '');
        });
      } else if (el && !isShift) {
        var old = document.querySelectorAll('[__GLIDE_SELECTED_ATTR__]');
        for (var i = 0; i < old.length; i++) {
          old[i].removeAttribute('__GLIDE_SELECTED_ATTR__');
        }
      }
      if (el) {
        if (isShift && el.hasAttribute('__GLIDE_SELECTED_ATTR__')) {
          el.removeAttribute('__GLIDE_SELECTED_ATTR__');
          sendMsg('glide:element-deselected', el, isShift);
          selected = document.querySelector('[__GLIDE_SELECTED_ATTR__]');
          if (selected) sendMsg('glide:element-selected', selected, false, true);
        } else {
          selected = el;
          el.setAttribute('__GLIDE_SELECTED_ATTR__', '');
          if (e.data.scrollIntoView) el.scrollIntoView({ behavior: 'instant', block: 'nearest' });
          sendMsg('glide:element-selected', el, isShift, e.data.refresh);
        }
      }
    }
    if (e.data.type === 'glide:hover-element-by-id') {
      var el = resolveElementById(e.data.id);
      if (el) {
        if (hovered && hovered !== el) {
          hovered.removeAttribute('__GLIDE_HOVER_ATTR__');
        }
        hovered = el;
        el.setAttribute('__GLIDE_HOVER_ATTR__', '');
        sendMsg('glide:element-hovered', el, false);
      }
    }
    if (e.data.type === 'glide:hover-element-exit') {
      if (hovered) {
        hovered.removeAttribute('__GLIDE_HOVER_ATTR__');
        hovered = null;
      }
      window.parent.postMessage({ type: 'glide:element-hover-exit' }, '*');
    }
    if (e.data.type === 'glide:clear-selection') {
      var old = document.querySelectorAll('[__GLIDE_SELECTED_ATTR__]');
      for (var i = 0; i < old.length; i++) {
        old[i].removeAttribute('__GLIDE_SELECTED_ATTR__');
      }
      selected = null;
    }
    if (e.data.type === 'glide:refresh-selection') {
      if (win.__glide_refresh_selection__) {
        win.__glide_refresh_selection__();
      }
    }
    if (e.data.type === 'glide:highlight') highlightSource(e.data.source);
  });
  document.addEventListener('dragstart', function(e) {
    if (interactionMode) return;
    // Prevent native dragging of buttons, links, images, etc. inside the iframe
    e.preventDefault();
  }, true);

  document.addEventListener('selectstart', function(e) {
    // Prevent text selection highlight during active element dragging
    if (isDragging) {
      e.preventDefault();
    }
  }, true);

  document.addEventListener('pointerleave', function() {
    if (interactionMode) return;
    if (hovered) {
      hovered.removeAttribute('__GLIDE_HOVER_ATTR__');
      hovered = null;
      window.parent.postMessage({ type: 'glide:element-hover-exit' }, '*');
    }
  }, true);

  // Sync selection/hover outline on iframe scroll events
  window.addEventListener('scroll', function() {
    if (interactionMode) return;
    if (selected) {
      sendMsg('glide:element-selected', selected, false, true);
    }
    if (hovered) {
      sendMsg('glide:element-hovered', hovered);
    }
  }, true);

  // Sync selection/hover outline on window resize events
  window.addEventListener('resize', function() {
    if (interactionMode) return;
    if (selected) {
      sendMsg('glide:element-selected', selected, false, true);
    }
    if (hovered) {
      sendMsg('glide:element-hovered', hovered);
    }
  });

  // Real-time selection outline alignment loop
  var lastSentRect: BridgeRect | null = null;
  function updateSelectionLoop() {
    if (selected && selected.isConnected !== false && !isDragging && !interactionMode) {
      var r = selected.getBoundingClientRect();
      if (!lastSentRect ||
          lastSentRect.left !== r.left ||
          lastSentRect.top !== r.top ||
          lastSentRect.width !== r.width ||
          lastSentRect.height !== r.height) {
        lastSentRect = { left: r.left, top: r.top, width: r.width, height: r.height, right: r.right, bottom: r.bottom };
        sendMsg('glide:element-selected', selected, false, true);
      }
    } else {
      lastSentRect = null;
    }
    if (typeof nativeRaf === 'function') nativeRaf(updateSelectionLoop);
  }
  if (typeof nativeRaf === 'function') nativeRaf(updateSelectionLoop);

  // Ignore our highlight bookkeeping and coalesce application updates once per
  // animation frame. Telemetry must never feed back into another DOM refresh.
  if (typeof MutationObserver !== 'undefined') {
    var mutationFrame: BridgeAny = null;
    function stamped(node: BridgeAny): boolean {
      return node.nodeType === 1 && (node.hasAttribute('__GLIDE_SOURCE_ATTR__') || !!node.querySelector('[__GLIDE_SOURCE_ATTR__]'));
    }
    function rendersSource(record: BridgeAny): boolean {
      if (record.type === 'attributes') return record.attributeName === '__GLIDE_SOURCE_ATTR__';
      return record.type === 'childList' && (Array.prototype.some.call(record.addedNodes || [], stamped)
        || Array.prototype.some.call(record.removedNodes || [], stamped));
    }
    var observer = new MutationObserver(function(records) {
      var relevant = false;
      var contentChanged = false;
      records.forEach(function(record) {
        if (record.type === 'attributes' && (record.attributeName === '__GLIDE_HOVER_ATTR__' || record.attributeName === '__GLIDE_SELECTED_ATTR__' || record.attributeName === 'data-glide-highlight' || record.attributeName === 'data-glide-design-mode' || record.attributeName === 'data-glide-optimistic' || record.attributeName === 'data-glide-locked' || record.attributeName === 'data-glide-hidden' || record.attributeName === 'data-glide-empty-frame')) return;
        var target: BridgeAny = record.target.nodeType === 1 ? record.target : record.target.parentElement;
        if (target && ((target.id || '').indexOf('__glide_') === 0 || (target.closest && target.closest('[data-glide-bridge]')))) return;
        relevant = true;
        if (record.type !== 'attributes' || record.attributeName === 'class') contentChanged = true;
        if (record.type !== 'attributes' || record.attributeName === '__GLIDE_SOURCE_ATTR__' || record.attributeName === 'class' || record.attributeName === 'data-gl-name') treeDirty = true;
        if (rendersSource(record)) stampsDirty = true;
      });
      if (relevant) bridgePreview.settleIfPending();
      if (relevant) staticFreeze.noteMutation(contentChanged);
      if (!relevant || mutationFrame !== null) return;
      mutationFrame = nativeRaf(function() {
        mutationFrame = null;
        if (isDragging || win.__glide_inline_editing__) return;
        sendReadyState();
        // The tree goes first: it tells the editor the page re-rendered, so the stamps that follow are current.
        if (treeDirty) sendDirtyTree();
        applyWorkspaceLayerFlags();
        applyEmptyFrameGuides();
        win.__glide_update_selection_node__();
        if (selected && !interactionMode) sendMsg('glide:element-selected', selected, false, true);
        if (hovered && !interactionMode) sendMsg('glide:element-hovered', hovered);
      });
    });
    observer.observe(document.documentElement, {
      childList: true,
      subtree: true,
      attributes: true,
      characterData: true
    });
  }

  // Post document height back to parent on load, resize, and DOM mutations
  var lastHeight = 0;
  function sendHeight() {
    var h = document.body ? document.body.scrollHeight : 0;
    if (h && h !== lastHeight) {
      lastHeight = h;
      window.parent.postMessage({ type: 'glide:document-height', height: h }, '*');
    }
  }
  window.addEventListener('load', sendHeight);
  window.addEventListener('resize', sendHeight);
  if (typeof ResizeObserver !== 'undefined' && document.body) {
    new ResizeObserver(sendHeight).observe(document.body);
  }
  if (typeof nativeSetInterval === 'function') {
    nativeSetInterval(sendHeight, 500);
    // Start polling to send ready state as soon as elements exist
    readyInterval = nativeSetInterval(sendReadyState, 200);
  }
  if (document.readyState === 'complete' || document.readyState === 'interactive') {
    sendReadyState();
  } else {
    window.addEventListener('DOMContentLoaded', sendReadyState);
  }
}
