/** Kept self-contained so editor-html.ts can inject it via fn.toString(). */
export function formatComputedLineHeight(raw: unknown): string {
  const trimmed = String(raw ?? '').trim();
  if (!trimmed || trimmed === 'normal') return '';
  const match = /^(\d*\.?\d+)([a-z]+|%)?$/i.exec(trimmed);
  if (!match) return '';
  const num = Number(match[1]);
  return Number.isFinite(num) ? String(num) + (match[2] || '') : '';
}
