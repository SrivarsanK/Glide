/**
 * Resolves a safe same-origin URL for the E2 Live Preview panel and its pop-out window.
 * Anchored strictly to the home artboard's origin and proxy prefix (`appBase`), so neither
 * the embedded live preview nor a popped-out window can navigate to another origin, a
 * non-HTTP(S) scheme, or outside the standalone proxy prefix.
 *
 * Self-contained (no runtime imports), because editor-html.ts injects its source text.
 */
export function resolveLivePreviewUrl(
  activeUrl: string,
  homeUrl: string,
  base: string,
  appBase: string,
): { iframeUrl: string; popoutUrl: string; routeLabel: string } | null {
  try {
    if (typeof homeUrl !== 'string' || !homeUrl.trim()) return null;
    if (/[\u0000-\u001f\u007f]/.test(homeUrl)) return null;
    const homeParsed = new URL(homeUrl, base);
    if ((homeParsed.protocol !== 'http:' && homeParsed.protocol !== 'https:') || homeParsed.origin === 'null') return null;
    const prefix = typeof appBase === 'string' ? appBase : '';
    const withinPrefix = (pathname: string) => !prefix || pathname === prefix || pathname.indexOf(prefix + '/') === 0;
    if (!withinPrefix(homeParsed.pathname)) return null;

    let chosen = homeParsed;
    if (typeof activeUrl === 'string' && activeUrl.trim() && !/[\u0000-\u001f\u007f]/.test(activeUrl)) {
      try {
        const candidate = new URL(activeUrl, base);
        if (
          (candidate.protocol === 'http:' || candidate.protocol === 'https:')
          && candidate.origin === homeParsed.origin
          && withinPrefix(candidate.pathname)
        ) {
          chosen = candidate;
        }
      } catch (_) {}
    }

    const strippedPath = prefix && chosen.pathname.indexOf(prefix) === 0
      ? (chosen.pathname.slice(prefix.length) || '/')
      : (chosen.pathname || '/');
    const routeLabel = strippedPath + chosen.search + chosen.hash;
    return {
      iframeUrl: chosen.href,
      popoutUrl: chosen.href,
      routeLabel,
    };
  } catch (_) {
    return null;
  }
}
