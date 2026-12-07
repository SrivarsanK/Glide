/** The values a dynamic route needs, in order. `[slug]` is one segment, `[...slug]` is one or more, and `[[...slug]]` or `[[slug]]` may be left empty. */
export function routeParams(route: string): { name: string; rest: boolean; optional: boolean }[] {
  const found: { name: string; rest: boolean; optional: boolean }[] = [];
  route.replace(/\[(\[)?(\.\.\.)?([^\[\]\/]+)\](\])?/g, (_all, optional, rest, name) => {
    found.push({ name, rest: !!rest, optional: !!optional });
    return '';
  });
  return found;
}

/**
 * A route with its dynamic segments filled in, or null when the route or a value is refused. The editor
 * injects this function's source, so it stays self-contained. A value is one path segment (several for
 * `[...rest]`) and never `.`, `..`, empty, or a backslash or control character; everything else is
 * percent-encoded, so a value can never add a query, a fragment, another origin or another path.
 */
export function fillRoute(route: string, values: string[]): string | null {
  if (typeof route !== 'string' || route.charAt(0) !== '/' || route.charAt(1) === '/' || /[\u0000-\u001f\u007f\\?#]/.test(route)) return null;
  let index = 0, valid = true;
  const filled = route.replace(/\[(\[)?(\.\.\.)?([^\[\]\/]+)\](\])?/g, (_all, optional, rest) => {
    const raw = String(values[index] == null ? '' : values[index]).trim();
    index += 1;
    if (!raw) { if (!optional) valid = false; return '\u0000'; }
    if (!rest && raw.indexOf('/') >= 0) { valid = false; return ''; }
    const parts = raw.split('/').map(part => {
      if (!part || part === '.' || part === '..' || /[\u0000-\u001f\u007f\\]/.test(part)) { valid = false; return ''; }
      try { return encodeURIComponent(part); } catch { valid = false; return ''; }
    });
    return parts.join('/');
  });
  if (!valid) return null;
  const result = filled.replace(/\/?\u0000/g, '') || '/';
  if (result.charAt(0) !== '/' || result.charAt(1) === '/') return null;
  if (result.split('/').some(segment => segment === '.' || segment === '..')) return null;
  return result;
}
