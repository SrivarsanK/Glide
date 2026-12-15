/**
 * Turn a computed line-height into the value shown in the Line Height input.
 * "normal" and empty values become '' so the Auto placeholder shows. Explicit
 * units (px, rem, em, %) are kept so an unchanged round trip keeps the exact
 * line height. Unitless numbers pass through as multipliers.
 * Injected into editor-html.ts via fn.toString(): keep it self-contained.
 */
export function formatComputedLineHeight(raw: unknown): string {
  const trimmed = String(raw == null ? '' : raw).trim();
  if (!trimmed || trimmed === 'normal') return '';
  const match = /^(-?\d*\.?\d+)([a-z]+|%)?$/i.exec(trimmed);
  if (!match) return '';
  return String(Number(match[1])) + (match[2] || '');
}
