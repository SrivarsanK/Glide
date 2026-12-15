/** Self-contained CSS length helpers injected into editor-html.ts via fn.toString(). */

export function parsePixels(val: unknown): number | '' {
  if (!val) return '';
  return parseInt(String(val), 10) || 0;
}

export function formatComputedLineHeight(raw: unknown): string {
  const trimmed = String(raw ?? '').trim();
  if (!trimmed || trimmed === 'normal') return '';
  const match = /^(\d*\.?\d+)([a-z]+|%)?$/i.exec(trimmed);
  if (!match) return '';
  const num = Number(match[1]);
  return Number.isFinite(num) ? String(num) + (match[2] || '') : '';
}

export function formatCssLength(raw: unknown, allowUnitless = false): string {
  const trimmed = String(raw ?? '').trim();
  if (!trimmed) return '';
  if (/^-?\d*\.?\d+$/.test(trimmed)) {
    return allowUnitless ? trimmed : trimmed + 'px';
  }
  return trimmed;
}
