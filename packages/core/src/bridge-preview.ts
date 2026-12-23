type PreviewTimerId = ReturnType<typeof setTimeout>;
type PreviewSetTimeoutFn = (fn: () => void, ms: number) => PreviewTimerId;
type PreviewClearTimeoutFn = (id: PreviewTimerId | null | undefined) => void;

interface PreviewTextEntry {
  nodes: Node[];
  node?: ChildNode | null;
  originalValue?: string;
  savedValue?: string;
  value?: string | null;
  seq?: number;
  history: Array<{ seq: number; value: string }>;
}

interface PreviewStyleEntry {
  id: string;
  styles: Record<string, string>;
  propSeq: Record<string, number>;
  seq: number;
}

interface PendingSettle {
  upTo: number;
  versions: Set<number> | null;
  excludeEl: Element | null;
  excludeProps?: string[];
  timer: PreviewTimerId | null;
}

/**
 * Self-contained optimistic preview stylesheet and text-node cache injected into the page bridge via `.toString()`.
 * Keeps inline styles untouched by the bridge and uses passed native timers so frozen page timers are respected.
 */
export function createBridgePreview(nativeSetTimeout: PreviewSetTimeoutFn, nativeClearTimeout: PreviewClearTimeoutFn) {
  const optimisticStyles = new Map<Element, PreviewStyleEntry>();
  const optimisticTexts = new Map<Element, PreviewTextEntry>();
  let optimisticSeq = 0;
  let nextElementId = 0;
  const pendingSettles: PendingSettle[] = [];

  function renderOptimisticStyles() {
    let node = document.getElementById('__glide_optimistic__') as HTMLStyleElement | null;
    if (!node) {
      if (!optimisticStyles.size) return;
      node = document.createElement('style');
      node.id = '__glide_optimistic__';
      (document.head || document.documentElement).appendChild(node);
    }
    const sheet = node.sheet;
    if (!sheet) return;
    while (sheet.cssRules.length) sheet.deleteRule(0);
    optimisticStyles.forEach(function(entry) {
      const rule = sheet.cssRules[sheet.insertRule('[data-glide-optimistic="' + entry.id + '"]{}', sheet.cssRules.length)] as CSSStyleRule | undefined;
      if (!rule) return;
      for (const prop in entry.styles) {
        const name = prop.indexOf('-') === -1 ? prop.replace(/[A-Z]/g, function(c) { return '-' + c.toLowerCase(); }) : prop;
        rule.style.setProperty(name, entry.styles[prop], 'important');
      }
    });
  }

  function showsPreview(el: Element, entry: { node?: ChildNode | null; value?: string | null }) {
    const node = entry.node;
    return node ? el.childNodes.length === 1 && el.firstChild === node && node.nodeValue === entry.value : el.childNodes.length === 0;
  }

  function rollbackTextEntry(el: Element, entry: PreviewTextEntry, saved: boolean) {
    if (entry.originalValue !== undefined) {
      const control = el as HTMLInputElement | HTMLTextAreaElement;
      if (!saved && control.value === entry.value) {
        control.value = entry.originalValue;
      }
    } else if (showsPreview(el, entry)) {
      if (!saved && entry.savedValue !== undefined) {
        el.textContent = entry.savedValue;
      } else if (!saved || entry.nodes.length > 1) {
        el.textContent = '';
        entry.nodes.forEach(function(n) { el.appendChild(n); });
      }
    }
  }

  function reconcileTextEntry(el: Element, entry: PreviewTextEntry, matches: (seq: number) => boolean, saved: boolean) {
    let lastMatchedValue: string | undefined;
    let matchedAny = false;
    const remaining: Array<{ seq: number; value: string }> = [];
    for (let i = 0; i < entry.history.length; i++) {
      const item = entry.history[i];
      if (matches(item.seq)) {
        matchedAny = true;
        lastMatchedValue = item.value;
      } else {
        remaining.push(item);
      }
    }
    if (!matchedAny) return;
    entry.history = remaining;
    if (saved) {
      if (lastMatchedValue !== undefined) {
        if (entry.originalValue !== undefined) entry.originalValue = lastMatchedValue;
        else entry.savedValue = lastMatchedValue;
      }
      if (remaining.length > 0) {
        entry.seq = remaining[remaining.length - 1].seq;
        return;
      }
      optimisticTexts.delete(el);
      rollbackTextEntry(el, entry, true);
      return;
    }
    if (remaining.length > 0) {
      const fallback = remaining[remaining.length - 1];
      if (entry.originalValue !== undefined) {
        const control = el as HTMLInputElement | HTMLTextAreaElement;
        if (control.value !== entry.value) {
          optimisticTexts.delete(el);
          return;
        }
        control.value = fallback.value;
        entry.value = fallback.value;
      } else {
        if (!showsPreview(el, entry)) {
          optimisticTexts.delete(el);
          return;
        }
        el.textContent = fallback.value;
        entry.node = el.firstChild;
        entry.value = el.firstChild ? el.firstChild.nodeValue : '';
      }
      entry.seq = fallback.seq;
      return;
    }
    optimisticTexts.delete(el);
    rollbackTextEntry(el, entry, false);
  }

  function clearOptimistic(
    upTo: number,
    saved: boolean,
    versions: Set<number> | null,
    excludeEl?: Element | null,
    excludeProps?: string[]
  ) {
    function matches(seq: number): boolean {
      return versions ? versions.has(seq) : seq <= upTo;
    }
    optimisticStyles.forEach(function(entry, el) {
      const hasExclude = !!(excludeEl && el === excludeEl && excludeProps && excludeProps.length > 0);
      for (const prop in entry.styles) {
        if (!Object.prototype.hasOwnProperty.call(entry.styles, prop)) continue;
        const pSeq = entry.propSeq[prop] ?? entry.seq;
        if (!matches(pSeq)) continue;
        if (hasExclude && excludeProps!.indexOf(prop) !== -1) continue;
        delete entry.styles[prop];
        delete entry.propSeq[prop];
      }
      if (Object.keys(entry.styles).length === 0) {
        optimisticStyles.delete(el);
        el.removeAttribute('data-glide-optimistic');
      }
    });
    optimisticTexts.forEach(function(entry, el) {
      reconcileTextEntry(el, entry, matches, saved);
    });
    renderOptimisticStyles();
  }

  function settleEntry(entry: PendingSettle) {
    const idx = pendingSettles.indexOf(entry);
    if (idx === -1) return;
    pendingSettles.splice(idx, 1);
    nativeClearTimeout(entry.timer);
    clearOptimistic(entry.upTo, true, entry.versions, entry.excludeEl, entry.excludeProps);
  }

  function applyText(el: Element, value: string, version?: number) {
    const seq = typeof version === 'number' ? version : ++optimisticSeq;
    if (seq > optimisticSeq) optimisticSeq = seq;
    const tag = el.tagName.toLowerCase();
    if (tag === 'input' || tag === 'textarea') {
      const control = el as HTMLInputElement | HTMLTextAreaElement;
      let textEntry = optimisticTexts.get(el) || null;
      if (!textEntry || textEntry.originalValue === undefined || control.value !== textEntry.value) {
        textEntry = { nodes: [], originalValue: control.value, history: [] };
      }
      control.value = value;
      textEntry.value = control.value;
      textEntry.seq = seq;
      textEntry.history.push({ seq: seq, value: control.value });
      optimisticTexts.set(el, textEntry);
      return;
    }
    if (!el.children || el.children.length === 0) {
      let textEntry = optimisticTexts.get(el) || null;
      if (!textEntry || !showsPreview(el, textEntry)) {
        textEntry = { nodes: Array.prototype.slice.call(el.childNodes) as Node[], history: [] };
      }
      el.textContent = value;
      textEntry.node = el.firstChild;
      textEntry.value = el.firstChild ? el.firstChild.nodeValue : '';
      textEntry.seq = seq;
      textEntry.history.push({ seq: seq, value: textEntry.value || '' });
      optimisticTexts.set(el, textEntry);
    }
  }

  function applyStyle(el: Element, styles: Record<string, string> | undefined, version?: number) {
    const entry = optimisticStyles.get(el) || { id: String(++nextElementId), styles: {}, propSeq: {}, seq: 0 };
    const nextStyles = styles || {};
    const seq = typeof version === 'number' ? version : ++optimisticSeq;
    if (seq > optimisticSeq) optimisticSeq = seq;
    for (const prop in nextStyles) {
      if (Object.prototype.hasOwnProperty.call(nextStyles, prop)) {
        entry.styles[prop] = nextStyles[prop];
        entry.propSeq[prop] = seq;
      }
    }
    entry.seq = seq;
    optimisticStyles.set(el, entry);
    el.setAttribute('data-glide-optimistic', entry.id);
    renderOptimisticStyles();
  }

  function scheduleClear(
    shouldSettle: boolean,
    excludeEl?: Element | null,
    excludeProps?: string[],
    upToVersion?: number,
    versions?: number[]
  ) {
    const versionSet = Array.isArray(versions) ? new Set<number>(versions) : null;
    const upTo = typeof upToVersion === 'number' ? upToVersion : optimisticSeq;
    const exEl = excludeEl || null;
    const exProps = excludeProps && excludeProps.length ? excludeProps.slice() : undefined;
    if (!shouldSettle) {
      clearOptimistic(upTo, false, versionSet, exEl, exProps);
      return;
    }
    optimisticTexts.forEach(function(entry) {
      let latestSaved: string | undefined;
      for (let i = 0; i < entry.history.length; i++) {
        const item = entry.history[i];
        const matched = versionSet ? versionSet.has(item.seq) : item.seq <= upTo;
        if (matched) latestSaved = item.value;
      }
      if (latestSaved !== undefined) {
        if (entry.originalValue !== undefined) entry.originalValue = latestSaved;
        else entry.savedValue = latestSaved;
      }
    });
    const pending: PendingSettle = {
      upTo: upTo,
      versions: versionSet,
      excludeEl: exEl,
      excludeProps: exProps,
      timer: null,
    };
    pendingSettles.push(pending);
    pending.timer = nativeSetTimeout(function() { settleEntry(pending); }, 1000);
  }

  function clearElement(el: Element, properties?: string[], clearText?: boolean, onlyVersion?: number) {
    let dirty = false;
    if (clearText) {
      const textEntry = optimisticTexts.get(el);
      if (textEntry) {
        reconcileTextEntry(el, textEntry, function(seq) {
          return typeof onlyVersion !== 'number' || seq === onlyVersion;
        }, false);
      }
    }
    const entry = optimisticStyles.get(el);
    if (entry && (!clearText || (Array.isArray(properties) && properties.length > 0))) {
      if (Array.isArray(properties) && properties.length > 0) {
        for (let i = 0; i < properties.length; i++) {
          const prop = properties[i];
          if (Object.prototype.hasOwnProperty.call(entry.styles, prop)) {
            if (typeof onlyVersion === 'number' && entry.propSeq[prop] !== onlyVersion) continue;
            delete entry.styles[prop];
            delete entry.propSeq[prop];
            dirty = true;
          }
        }
        if (Object.keys(entry.styles).length === 0) {
          optimisticStyles.delete(el);
          el.removeAttribute('data-glide-optimistic');
          dirty = true;
        }
      } else if (typeof onlyVersion !== 'number' || entry.seq === onlyVersion) {
        optimisticStyles.delete(el);
        el.removeAttribute('data-glide-optimistic');
        dirty = true;
      }
    }
    if (dirty) renderOptimisticStyles();
  }

  function settleIfPending() {
    while (pendingSettles.length) settleEntry(pendingSettles[0]);
  }

  return {
    applyText: applyText,
    applyStyle: applyStyle,
    clearElement: clearElement,
    scheduleClear: scheduleClear,
    settleIfPending: settleIfPending,
  };
}
