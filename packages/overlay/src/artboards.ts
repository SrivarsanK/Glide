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

/**
 * A route of the page's own app, or null when it is refused. The origin comes from the page's address, never from
 * the route, and with a proxy path (`appBase`, empty when hosted) the result stays inside it.
 */
export function routeSrc(path: string, pageUrl: string, base: string, appBase: string): string | null {
  const proxied = (pathname: string) => !appBase || pathname === appBase || pathname.startsWith(appBase + '/');
  try {
    if (!pageUrl || typeof path !== 'string' || path.charAt(0) !== '/' || path.charAt(1) === '/' || path.includes('\\')) return null;
    const page = new URL(pageUrl, base);
    if (page.origin === 'null' || !proxied(page.pathname)) return null;
    const src = page.origin + appBase + path;
    const parsed = new URL(src);
    return parsed.origin === page.origin && proxied(parsed.pathname) ? src : null;
  } catch { return null; }
}

/**
 * The address for the other artboards when the page reports `href`: through the proxy path when there is one.
 * An address on another origin, or outside the proxy path, gives `assigned`, the address the page was given.
 */
export function proxyPath(href: string, assigned: string, base: string, appBase: string): string {
  try {
    const editorOrigin = new URL(base).origin;
    const ready = new URL(href, base);
    const current = new URL(assigned || base, base);
    const path = ready.pathname + ready.search + ready.hash;
    const proxied = path === appBase || path.startsWith(appBase + '/');
    if (assigned && ready.origin === current.origin) {
      if (path === current.pathname + current.search + current.hash || (appBase && !proxied)) return assigned;
      return current.origin === editorOrigin ? path : ready.href;
    }
    if (appBase && current.origin === editorOrigin) return proxied ? path : appBase + path;
    return assigned;
  } catch { return assigned; }
}
