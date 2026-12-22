// @ts-nocheck
// Plain JavaScript: the editor injects this function's source into its page script.

/** One width under the first breakpoint, then the theme. Device presets when the project has no theme. */
export function previewWidths(breakpoints) {
  const parsed = [];
  if (breakpoints) {
    for (const [name, value] of breakpoints) {
      const match = String(value).trim().match(/^([\d.]+)(px|rem|em)$/i);
      if (!match) continue;
      const amount = Number(match[1]);
      if (!Number.isFinite(amount) || amount <= 0) continue;
      const width = Math.round(match[2].toLowerCase() === 'px' ? amount : amount * 16);
      if (width >= 100) parsed.push({ name, width });
    }
  }
  if (!parsed.length) {
    return [{ name: 'Phone', width: 375 }, { name: 'Tablet', width: 768 }, { name: 'Desktop', width: 1440 }];
  }
  // A theme's own breakpoint (v4 `--breakpoint-xs`) comes after the defaults it extends.
  parsed.sort((a, b) => a.width - b.width);
  return [{ name: 'base', width: Math.max(100, parsed[0].width - 1) }, ...parsed];
}

/** Minimum viewport width in pixels for a Tailwind breakpoint name, or null when unrecognised. */
export function breakpointMinWidth(breakpoint, breakpoints) {
  if (!breakpoint) return 0;
  const key = String(breakpoint).trim().toLowerCase();
  if (!key) return 0;
  if (breakpoints) {
    for (const [name, value] of breakpoints) {
      if (String(name).trim().toLowerCase() !== key) continue;
      const match = String(value).trim().match(/^([\d.]+)(px|rem|em)$/i);
      if (!match) continue;
      const amount = Number(match[1]);
      if (Number.isFinite(amount) && amount > 0) {
        return match[2].toLowerCase() === 'px' ? amount : amount * 16;
      }
    }
  }
  const defaults = { sm: 640, md: 768, lg: 1024, xl: 1280, '2xl': 1536 };
  return Object.prototype.hasOwnProperty.call(defaults, key) ? defaults[key] : null;
}

/** Width of an artboard iframe in CSS pixels (prefers the frame's real rendered width over fallback `homeWidth`). */
export function artboardFrameWidth(frame, homeFrame, homeWidth) {
  if (!frame) return 0;
  const styled = frame.style && parseFloat(frame.style.width);
  if (Number.isFinite(styled) && styled > 0) return styled;
  const attr = frame.getAttribute && parseFloat(frame.getAttribute('width') || '');
  if (Number.isFinite(attr) && attr > 0) return attr;
  if (Number.isFinite(frame.clientWidth) && frame.clientWidth > 0) return frame.clientWidth;
  if (frame === homeFrame && Number.isFinite(homeWidth) && homeWidth > 0) return homeWidth;
  return 0;
}

/** Artboard frames that should receive a live or staged preview for `breakpoint` (empty = all). */
export function previewTargetFrames(frames, homeFrame, homeWidth, breakpoint, breakpoints) {
  const list = (frames || []).filter(frame => frame && frame.contentWindow);
  if (!breakpoint) return list;
  const minWidth = breakpointMinWidth(breakpoint, breakpoints);
  if (minWidth === null) return list;
  return list.filter(frame => artboardFrameWidth(frame, homeFrame, homeWidth) >= minWidth);
}

/** Expected recipient origin for postMessage to an artboard iframe, or null when missing or cross-origin vs home. */
export function previewFrameOrigin(frame, homeFrame, baseHref) {
  const urlOf = (item) => {
    if (!item) return '';
    const src = item.src && item.src !== 'about:blank' ? item.src : '';
    const attr = item.getAttribute && item.getAttribute('data-glide-src');
    return src || attr || '';
  };
  const originOf = (url) => {
    if (!url) return '';
    try {
      const parsed = new URL(url, baseHref || undefined);
      return parsed.origin && parsed.origin !== 'null' ? parsed.origin : '';
    } catch (e) {
      return '';
    }
  };
  const frameOrigin = originOf(urlOf(frame));
  if (!frameOrigin) return null;
  if (homeFrame && frame !== homeFrame) {
    const homeOrigin = originOf(urlOf(homeFrame));
    if (!homeOrigin || frameOrigin !== homeOrigin) return null;
  }
  return frameOrigin;
}
