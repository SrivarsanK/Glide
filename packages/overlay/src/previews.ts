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
