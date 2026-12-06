/** Longest side an agent screenshot may have. Claude resizes anything larger. */
export const SCREENSHOT_LONG_SIDE = 1568;

/**
 * Pixel size of a capture. `scale` is the export multiplier. For an agent (`cap`), the long
 * side then stops at {@link SCREENSHOT_LONG_SIDE}; a user's export keeps its full size.
 */
export function fitScreenshot(width: number, height: number, scale = 1, cap = true): { width: number; height: number } {
  // The editor pastes this function in alone, so the limit is written here, not read from the module.
  const limit = 1568;
  // JSON reads 1e309 as Infinity; a missing size is NaN. Neither may reach the canvas.
  const factor = Number(scale) > 0 && Number.isFinite(Number(scale)) ? Number(scale) : 1;
  const w = Math.max(1, Math.round(Number(width) * factor) || 1);
  const h = Math.max(1, Math.round(Number(height) * factor) || 1);
  const long = Math.max(w, h);
  if (!cap || long <= limit) return { width: w, height: h };
  const down = limit / long;
  return { width: Math.max(1, Math.round(w * down)), height: Math.max(1, Math.round(h * down)) };
}

/** The SVG the export canvas draws. A real SVG element is already one. */
export function exportMarkup(data: { width: number; height: number; svg?: string; css?: string; html?: string; background?: string }, format?: string): string {
  if (data.svg) return data.svg;
  let background = 'transparent';
  if (data.background && data.background !== 'rgba(0, 0, 0, 0)' && data.background !== 'transparent') background = data.background;
  else if (String(format || '').toUpperCase() === 'JPG') background = '#ffffff';
  return '<svg xmlns="http://www.w3.org/2000/svg" width="' + data.width + '" height="' + data.height + '" viewBox="0 0 ' + data.width + ' ' + data.height + '">'
    + '<style><![CDATA[' + (data.css || '') + ']]></style>'
    + '<foreignObject width="100%" height="100%">'
    + '<div xmlns="http://www.w3.org/1999/xhtml" style="width:100%;height:100%;box-sizing:border-box;background:' + background + ';overflow:hidden;margin:0;padding:0;">'
    + (data.html || '')
    + '</div></foreignObject></svg>';
}

/**
 * Draw export data to a PNG or JPG data URL. Self-contained aside from
 * `fitScreenshot` and `exportMarkup`, which the editor injects beside it.
 */
export function drawExport(data: { width: number; height: number; svg?: string; css?: string; html?: string; background?: string; label?: string }, scale: unknown, format: unknown, doc: any, cap = true): Promise<{ dataUrl: string; width: number; height: number; mime: string }> {
  const kind = String(format || 'PNG').toUpperCase();
  const mime = kind === 'JPG' ? 'image/jpeg' : 'image/png';
  const markup = exportMarkup(data, kind);
  const paint = (size: { width: number; height: number }) => new Promise<string>((resolve, reject) => {
    const view = doc.defaultView || doc;
    const img = new view.Image();
    img.onload = () => {
      try {
        const canvas = doc.createElement('canvas');
        canvas.width = size.width;
        canvas.height = size.height;
        const ctx = canvas.getContext('2d');
        if (kind === 'JPG') {
          ctx.fillStyle = '#ffffff';
          ctx.fillRect(0, 0, size.width, size.height);
        }
        ctx.drawImage(img, 0, 0, size.width, size.height);
        resolve(canvas.toDataURL(mime, 0.95));
      } catch (err) {
        reject(err);
      }
    };
    img.onerror = () => reject(new Error('The capture failed. A cross-origin image can block the canvas.'));
    img.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(markup);
  });
  return (async () => {
    let size = fitScreenshot(data.width, data.height, Number(scale) || 1, cap);
    let dataUrl = await paint(size);
    if (!cap) return { dataUrl, width: size.width, height: size.height, mime };
    // shortcut: shrink until the data URL is under 240000 characters, the 256KB editor socket; raise that socket limit when a capture must stay at 1568 px.
    while (dataUrl.length > 240000 && Math.max(size.width, size.height) > 320) {
      size = fitScreenshot(size.width, size.height, 0.75);
      dataUrl = await paint(size);
    }
    if (dataUrl.length > 240000) throw new Error('The capture is too large to send.');
    return { dataUrl, width: size.width, height: size.height, mime };
  })();
}
