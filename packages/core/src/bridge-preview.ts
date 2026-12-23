type PreviewTimerId = ReturnType<typeof setTimeout>;
type PreviewSetTimeoutFn = (fn: () => void, ms: number) => PreviewTimerId;
type PreviewClearTimeoutFn = (id: PreviewTimerId | null | undefined) => void;

interface PreviewTextEntry {
  nodes: Node[];
  node?: ChildNode | null;
  originalValue?: string;
  value?: string | null;
  seq?: number;
}

interface PreviewStyleEntry {
  id: string;
  styles: Record<string, string>;
  propSeq: Record<string, number>;
  seq: number;
}

/**
 * Self-contained optimistic preview stylesheet and text-node cache injected into the page bridge via `.toString()`.
 * Keeps inline styles untouched by the bridge and uses passed native timers so frozen page timers are respected.
 */
export function createBridgePreview(nativeSetTimeout: PreviewSetTimeoutFn, nativeClearTimeout: PreviewClearTimeoutFn) {
  const optimisticStyles = new Map<Element, PreviewStyleEntry>();
  const optimisticTexts = new Map<Element, PreviewTextEntry>();
  let optimisticSeq = 0;
  let optimisticSettle: {
    upTo: number;
    saved: boolean;
    excludeEl?: Element | null;
    excludeProps?: string[];
    timer: PreviewTimerId | null;
  } | null = null;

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
    } else if (showsPreview(el, entry) && (!saved || entry.nodes.length > 1)) {
      el.textContent = '';
      entry.nodes.forEach(function(n) { el.appendChild(n); });
    }
  }

  function clearOptimistic(upTo: number, saved: boolean, excludeEl?: Element | null, excludeProps?: string[]) {
    optimisticStyles.forEach(function(entry, el) {
      const hasExclude = !!(excludeEl && el === excludeEl && excludeProps && excludeProps.length > 0);
      for (const prop in entry.styles) {
        if (!Object.prototype.hasOwnProperty.call(entry.styles, prop)) continue;
        const pSeq = entry.propSeq[prop] ?? entry.seq;
        if (pSeq > upTo) continue;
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
      if ((entry.seq ?? 0) > upTo) return;
      optimisticTexts.delete(el);
      rollbackTextEntry(el, entry, saved);
    });
    renderOptimisticStyles();
  }

  function settle() {
    if (!optimisticSettle) return;
    nativeClearTimeout(optimisticSettle.timer);
    const settled = optimisticSettle;
    optimisticSettle = null;
    clearOptimistic(settled.upTo, settled.saved, settled.excludeEl, settled.excludeProps);
  }

  function applyText(el: Element, value: string) {
    const tag = el.tagName.toLowerCase();
    if (tag === 'input' || tag === 'textarea') {
      const control = el as HTMLInputElement | HTMLTextAreaElement;
      let textEntry = optimisticTexts.get(el) || null;
      if (!textEntry || textEntry.originalValue === undefined || control.value !== textEntry.value) {
        textEntry = { nodes: [], originalValue: control.value };
      }
      control.value = value;
      textEntry.value = control.value;
      textEntry.seq = ++optimisticSeq;
      optimisticTexts.set(el, textEntry);
      return;
    }
    if (!el.children || el.children.length === 0) {
      let textEntry = optimisticTexts.get(el) || null;
      if (!textEntry || !showsPreview(el, textEntry)) {
        textEntry = { nodes: Array.prototype.slice.call(el.childNodes) as Node[] };
      }
      el.textContent = value;
      textEntry.node = el.firstChild;
      textEntry.value = el.firstChild ? el.firstChild.nodeValue : '';
      textEntry.seq = ++optimisticSeq;
      optimisticTexts.set(el, textEntry);
    }
  }

  function applyStyle(el: Element, styles: Record<string, string> | undefined) {
    const entry = optimisticStyles.get(el) || { id: String(++optimisticSeq), styles: {}, propSeq: {}, seq: 0 };
    const nextStyles = styles || {};
    const seq = ++optimisticSeq;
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

  function scheduleClear(shouldSettle: boolean, excludeEl?: Element | null, excludeProps?: string[]) {
    if (optimisticSettle) settle();
    optimisticSettle = {
      upTo: optimisticSeq,
      saved: !!shouldSettle,
      excludeEl: excludeEl || null,
      excludeProps: excludeProps && excludeProps.length ? excludeProps.slice() : undefined,
      timer: null,
    };
    if (shouldSettle) {
      optimisticTexts.forEach(function(entry, el) {
        if (entry.originalValue !== undefined) {
          entry.originalValue = (el as HTMLInputElement | HTMLTextAreaElement).value;
        }
      });
      optimisticSettle.timer = nativeSetTimeout(settle, 1000);
    } else {
      settle();
    }
  }

  function clearElement(el: Element, properties?: string[], clearText?: boolean) {
    let dirty = false;
    if (clearText) {
      const textEntry = optimisticTexts.get(el);
      if (textEntry) {
        optimisticTexts.delete(el);
        rollbackTextEntry(el, textEntry, false);
      }
    }
    const entry = optimisticStyles.get(el);
    if (entry && (!clearText || (Array.isArray(properties) && properties.length > 0))) {
      if (Array.isArray(properties) && properties.length > 0) {
        for (let i = 0; i < properties.length; i++) {
          if (Object.prototype.hasOwnProperty.call(entry.styles, properties[i])) {
            delete entry.styles[properties[i]];
            delete entry.propSeq[properties[i]];
            dirty = true;
          }
        }
        if (Object.keys(entry.styles).length === 0) {
          optimisticStyles.delete(el);
          el.removeAttribute('data-glide-optimistic');
          dirty = true;
        }
      } else {
        optimisticStyles.delete(el);
        el.removeAttribute('data-glide-optimistic');
        dirty = true;
      }
    }
    if (dirty) renderOptimisticStyles();
  }

  function settleIfPending() {
    if (optimisticSettle) settle();
  }

  return {
    applyText: applyText,
    applyStyle: applyStyle,
    clearElement: clearElement,
    scheduleClear: scheduleClear,
    settleIfPending: settleIfPending,
  };
}
