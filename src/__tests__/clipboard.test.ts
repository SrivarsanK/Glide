import { expect, test } from 'vitest';
import {
  SVG_INLINE_LIMIT_BYTES,
  classifyClipboardPayload,
  extractGlideClipboardToken,
  plainTextToJsx,
  sanitizeClipboardMarkup,
  wrapGlideClipboardHtml,
} from '../../packages/core/src/clipboard.js';
import { transformJSXBatch } from '../../packages/ast-writer/src/writer.js';

const app = 'const App = () => (\n  <main>\n    <p>Hello</p>\n  </main>\n);\n';
const at = (code: string, needle: string) => {
  const index = code.indexOf(needle);
  const before = code.slice(0, index);
  return { line: before.split('\n').length, column: index - before.lastIndexOf('\n') };
};

test('clipboard classification follows E8 priority and verifies Glide copy via marker nonce, not plain text', () => {
  const token = 'tok_12345678abcd';
  const wrapped = wrapGlideClipboardHtml('<div>Hi</div>', token);
  expect(extractGlideClipboardToken(wrapped)).toBe(token);
  expect(extractGlideClipboardToken('<div>Hi</div>')).toBeNull();

  // Matching nonce wins over everything else (even if image/text also present).
  expect(classifyClipboardPayload({ html: wrapped, text: '<div />', hasImage: true, glideToken: token }))
    .toEqual({ kind: 'glide-internal' });

  // External image whose text happens to match Glide's last copy still classifies as image (no nonce!).
  expect(classifyClipboardPayload({ html: '<div>Hi</div>', text: '<div>Hi</div>', hasImage: true, glideToken: token }))
    .toEqual({ kind: 'image' });

  // Wrong or stale nonce is not treated as internal.
  expect(classifyClipboardPayload({ html: wrapGlideClipboardHtml('<div>Hi</div>', 'other_token_999'), text: 'Hi', glideToken: token }))
    .toEqual({ kind: 'html', content: wrapGlideClipboardHtml('<div>Hi</div>', 'other_token_999') });

  // SVG beats HTML and text, and flags large SVGs over SVG_INLINE_LIMIT_BYTES.
  const smallSvg = '<svg viewBox="0 0 24 24"><path d="M 0 0 L 10 10" /></svg>';
  expect(classifyClipboardPayload({ text: smallSvg, html: '<span>ignored</span>' }))
    .toEqual({ kind: 'svg', content: smallSvg, large: false });

  const largeSvg = `<svg viewBox="0 0 24 24"><path d="M 0 0 ${'L 1 1 '.repeat(900)}" /></svg>`;
  expect(Buffer.byteLength(largeSvg, 'utf8')).toBeGreaterThan(SVG_INLINE_LIMIT_BYTES);
  expect(classifyClipboardPayload({ svg: largeSvg })).toEqual({ kind: 'svg', content: largeSvg, large: true });

  expect(classifyClipboardPayload({ html: '<p>Hello</p>', text: 'Hello' })).toEqual({ kind: 'html', content: '<p>Hello</p>' });
  expect(classifyClipboardPayload({ text: 'Just text' })).toEqual({ kind: 'text', content: 'Just text' });
  expect(classifyClipboardPayload({ text: '   ' })).toBeNull();
});

test('HTML sanitizer strips scripts, handlers, comments, and unsafe URLs while converting to JSX', () => {
  const dirty = `
    <!-- secret comment -->
    <div class="card  p-4" data-gl-source="x:1:1" onclick="alert(1)" style="background-color: #fff; font-size: 14px; background-image: url(javascript:alert(1)); behavior: url(evil.htc)">
      <script>alert('xss')</script>
      <label for="email">Email {test}</label>
      <a href="javascript:alert(1)" target="_blank">Bad</a>
      <a href="https://example.com" target="_blank">Good</a>
      <img src="data:image/svg+xml,<svg onload=alert(1)>" alt="bad" />
      <img src="https://example.com/a.png" alt="ok" width="100" height="50" />
    </div>
  `;
  const { jsx, count } = sanitizeClipboardMarkup(dirty, 'html');
  expect(count).toBe(1);
  expect(jsx).toContain('className="card p-4"');
  expect(jsx).toContain('htmlFor="email"');
  expect(jsx).toContain('backgroundColor: "#fff"');
  expect(jsx).toContain('fontSize: "14px"');
  expect(jsx).toContain('href="https://example.com"');
  expect(jsx).toContain('rel="noopener noreferrer"');
  expect(jsx).toContain('src="https://example.com/a.png"');
  expect(jsx).not.toContain('script');
  expect(jsx).not.toContain('onclick');
  expect(jsx).not.toContain('javascript:');
  expect(jsx).not.toContain('data-gl-source');
  expect(jsx).not.toContain('secret comment');
  expect(jsx).not.toContain('data:image');

  const inserted = transformJSXBatch(app, [{ ...at(app, '<main'), change: { type: 'insert-markup', markup: jsx } as any }]).code;
  expect(inserted).toContain('className="card p-4"');
  expect(inserted).toContain('htmlFor="email"');

  expect(() => sanitizeClipboardMarkup('<script>alert(1)</script><!-- only -->', 'html')).toThrow(/no safe elements/);
});

test('SVG sanitizer converts kebab-case attributes to camelCase, allows curved paths, and blocks foreignObject/external urls', () => {
  const figmaSvg = `
    <?xml version="1.0" encoding="UTF-8"?>
    <!-- Figma copy -->
    <svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24" fill="none" onload="alert(1)">
      <defs>
        <linearGradient id="grad1" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stop-color="#0ea5e9" stop-opacity="1" />
        </linearGradient>
      </defs>
      <foreignObject><script>alert(1)</script></foreignObject>
      <use href="https://evil.example/x.svg#a" />
      <path d="M2 12 C 4 4, 20 4, 22 12 Z" stroke="url(#grad1)" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" fill="url(https://evil.example/#p)" />
    </svg>
  `;
  const { jsx, svgXml } = sanitizeClipboardMarkup(figmaSvg, 'svg');
  expect(jsx).toContain('viewBox="0 0 24 24"');
  expect(jsx).toContain('strokeWidth="2"');
  expect(jsx).toContain('strokeLinecap="round"');
  expect(jsx).toContain('strokeLinejoin="round"');
  expect(jsx).toContain('stopColor="#0ea5e9"');
  expect(jsx).toContain('gradientUnits="userSpaceOnUse"');
  expect(jsx).toContain('stroke="url(#grad1)"');
  expect(jsx).not.toContain('foreignObject');
  expect(jsx).not.toContain('<use');
  expect(jsx).not.toContain('evil.example');
  expect(jsx).not.toContain('onload');
  expect(jsx).not.toContain('Figma copy');

  expect(svgXml).toContain('xmlns="http://www.w3.org/2000/svg"');
  expect(svgXml).toContain('stroke-width="2"');
  expect(svgXml).not.toContain('foreignObject');

  const inserted = transformJSXBatch(app, [{ ...at(app, '<main'), change: { type: 'insert-markup', markup: jsx } as any }]).code;
  expect(inserted).toContain('<linearGradient');
  expect(inserted).toContain('strokeWidth="2"');
  expect(inserted).toContain('d="M2 12 C 4 4, 20 4, 22 12 Z"');
});

test('multi-element paste inserts all elements in one transaction and placement="after" inserts after a non-container', () => {
  const { jsx, count } = sanitizeClipboardMarkup('<h2>Heading</h2><p>Body copy</p>', 'html');
  expect(count).toBe(2);
  expect(jsx).toBe('<><h2>Heading</h2><p>Body copy</p></>');

  const inside = transformJSXBatch(app, [{ ...at(app, '<main'), change: { type: 'insert-markup', markup: jsx } as any }]).code;
  expect(inside).toContain('<h2>Heading</h2>');
  expect(inside).toContain('<p>Body copy</p>');

  const after = transformJSXBatch(app, [{ ...at(app, '<p>Hello'), change: { type: 'insert-markup', markup: jsx, placement: 'after' } as any }]).code;
  expect(after.indexOf('<p>Hello</p>')).toBeLessThan(after.indexOf('<h2>Heading</h2>'));
  expect(after.indexOf('<h2>Heading</h2>')).toBeLessThan(after.indexOf('<p>Body copy</p>'));
});

test('plain text paste escapes JSX braces safely', () => {
  const jsx = plainTextToJsx('Price {USD} < $100');
  const inserted = transformJSXBatch(app, [{ ...at(app, '<main'), change: { type: 'insert-markup', markup: jsx } as any }]).code;
  expect(inserted).toContain('Price {USD} < $100');
});
