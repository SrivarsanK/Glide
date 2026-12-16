type PreviewAny = any;

interface PreviewTextEntry {
  nodes: PreviewAny[];
  node?: PreviewAny;
  value?: string;
  seq?: number;
}

interface PreviewStyleEntry {
  id: string;
  styles: Record<string, string>;
  seq: number;
}

/**
 * Self-contained optimistic preview stylesheet and text-node cache injected into the page bridge via `.toString()`.
 * Keeps inline styles untouched by the bridge and uses passed native timers so frozen page timers are respected.
 */
export function createBridgePreview(nativeSetTimeout: PreviewAny, nativeClearTimeout: PreviewAny) {
  var optimisticStyles = new Map<PreviewAny, PreviewStyleEntry>();
  var optimisticTexts = new Map<PreviewAny, PreviewTextEntry>();
  var optimisticSeq = 0;
  var optimisticSettle: { upTo: number; saved: boolean; timer: PreviewAny } | null = null;

  function renderOptimisticStyles() {
    var node: PreviewAny = document.getElementById('__glide_optimistic__');
    if (!node) {
      if (!optimisticStyles.size) return;
      node = document.createElement('style');
      node.id = '__glide_optimistic__';
      (document.head || document.documentElement).appendChild(node);
    }
    var sheet = node.sheet;
    if (!sheet) return;
    while (sheet.cssRules.length) sheet.deleteRule(0);
    optimisticStyles.forEach(function(entry) {
      var rule = sheet.cssRules[sheet.insertRule('[data-glide-optimistic="' + entry.id + '"]{}', sheet.cssRules.length)];
      for (var prop in entry.styles) {
        var name = prop.indexOf('-') === -1 ? prop.replace(/[A-Z]/g, function(c) { return '-' + c.toLowerCase(); }) : prop;
        rule.style.setProperty(name, entry.styles[prop], 'important');
      }
    });
  }

  function showsPreview(el: PreviewAny, entry: { node?: PreviewAny; value?: string }) {
    var node = entry.node;
    return node ? el.childNodes.length === 1 && el.firstChild === node && node.nodeValue === entry.value : el.childNodes.length === 0;
  }

  function clearOptimistic(upTo: number, saved: boolean) {
    optimisticStyles.forEach(function(entry, el) {
      if (entry.seq > upTo) return;
      optimisticStyles.delete(el);
      el.removeAttribute('data-glide-optimistic');
    });
    optimisticTexts.forEach(function(entry, el) {
      if ((entry.seq ?? 0) > upTo) return;
      optimisticTexts.delete(el);
      if (showsPreview(el, entry) && (!saved || entry.nodes.length > 1)) {
        el.textContent = '';
        entry.nodes.forEach(function(n) { el.appendChild(n); });
      }
    });
    renderOptimisticStyles();
  }

  function settle() {
    if (!optimisticSettle) return;
    nativeClearTimeout(optimisticSettle.timer);
    var settled = optimisticSettle;
    optimisticSettle = null;
    clearOptimistic(settled.upTo, settled.saved);
  }

  function applyText(el: PreviewAny, value: unknown) {
    if (el.tagName.toLowerCase() === 'input' || el.tagName.toLowerCase() === 'textarea') {
      el.value = value;
      return;
    }
    if (!el.children || el.children.length === 0) {
      var textEntry = optimisticTexts.get(el) || null;
      if (!textEntry || !showsPreview(el, textEntry)) {
        textEntry = { nodes: Array.prototype.slice.call(el.childNodes) };
      }
      el.textContent = value;
      textEntry.node = el.firstChild;
      textEntry.value = el.firstChild ? el.firstChild.nodeValue : '';
      textEntry.seq = ++optimisticSeq;
      optimisticTexts.set(el, textEntry);
    }
  }

  function applyStyle(el: PreviewAny, styles: Record<string, string> | undefined) {
    var entry = optimisticStyles.get(el) || { id: String(++optimisticSeq), styles: {}, seq: 0 };
    var nextStyles = styles || {};
    for (var prop in nextStyles) {
      if (nextStyles.hasOwnProperty(prop)) entry.styles[prop] = nextStyles[prop];
    }
    entry.seq = ++optimisticSeq;
    optimisticStyles.set(el, entry);
    el.setAttribute('data-glide-optimistic', entry.id);
    renderOptimisticStyles();
  }

  function scheduleClear(shouldSettle: boolean) {
    if (optimisticSettle) nativeClearTimeout(optimisticSettle.timer);
    optimisticSettle = { upTo: optimisticSeq, saved: !!shouldSettle, timer: null };
    if (shouldSettle) optimisticSettle.timer = nativeSetTimeout(settle, 1000);
    else settle();
  }

  function settleIfPending() {
    if (optimisticSettle) settle();
  }

  return {
    applyText: applyText,
    applyStyle: applyStyle,
    scheduleClear: scheduleClear,
    settleIfPending: settleIfPending,
  };
}
