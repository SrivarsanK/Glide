import { describe, expect, test } from 'vitest';
import { jsxElementRange } from '@srivarsank/ast-writer';
import {
  CODE_PANEL_MAX_BYTES,
  createCodeHighlighter,
  detectCodeLanguage,
  offsetToLineColumn,
} from '@srivarsank/core';

describe('E6 code panel core helpers', () => {
  test('detectCodeLanguage maps framework and stylesheet extensions', () => {
    expect(detectCodeLanguage('src/App.tsx')).toBe('tsx');
    expect(detectCodeLanguage('src/Card.JSX')).toBe('jsx');
    expect(detectCodeLanguage('src/Page.vue')).toBe('vue');
    expect(detectCodeLanguage('src/Hero.svelte')).toBe('svelte');
    expect(detectCodeLanguage('src/Layout.astro')).toBe('astro');
    expect(detectCodeLanguage('index.html')).toBe('html');
    expect(detectCodeLanguage('styles/theme.css')).toBe('css');
    expect(detectCodeLanguage('notes.txt')).toBe('text');
  });

  test('offsetToLineColumn maps 0-based offsets to 1-based line and column for LF and CRLF', () => {
    const lf = 'line1\n  <div>hi</div>\nline3';
    expect(offsetToLineColumn(lf, 0)).toEqual({ line: 1, column: 1 });
    expect(offsetToLineColumn(lf, 8)).toEqual({ line: 2, column: 3 });
    expect(offsetToLineColumn(lf, lf.length)).toEqual({ line: 3, column: 6 });

    const crlf = 'a\r\nb\r\nc';
    expect(offsetToLineColumn(crlf, crlf.indexOf('b'))).toEqual({ line: 2, column: 1 });
    expect(offsetToLineColumn(crlf, crlf.indexOf('c'))).toEqual({ line: 3, column: 1 });
  });

  test('jsxElementRange returns exact 1-based start and end line/column span', () => {
    const code = [
      'export function Hero() {',
      '  return (',
      '    <section className="p-4">',
      '      <h1>Hello</h1>',
      '    </section>',
      '  );',
      '}',
    ].join('\n');
    const span = jsxElementRange(code, 3, 5);
    expect(span).not.toBeNull();
    expect(span!.name).toBe('section');
    expect(span!.startLine).toBe(3);
    expect(span!.startColumn).toBe(5);
    expect(span!.endLine).toBe(5);
    expect(span!.endColumn).toBe(15);
    expect(code.slice(span!.start, span!.end)).toBe('<section className="p-4">\n      <h1>Hello</h1>\n    </section>');
  });

  test('createCodeHighlighter tokenizes TSX, comments, strings, tags, attrs losslessly', () => {
    const highlighter = createCodeHighlighter();
    const sample = [
      'import React from "react";',
      '/* block',
      '   comment */',
      'export function Card() {',
      '  // line comment',
      '  const count = 42;',
      '  return <button className="px-4" disabled>{count}</button>;',
      '}',
    ].join('\n');
    const lines = highlighter.tokenizeLines(sample, 'tsx');
    expect(lines).toHaveLength(8);
    sample.split('\n').forEach((expected, idx) => {
      expect(lines[idx].map(t => t.text).join('')).toBe(expected);
    });
    expect(lines[0].some(t => t.type === 'keyword' && t.text === 'import')).toBe(true);
    expect(lines[0].some(t => t.type === 'string' && t.text === '"react"')).toBe(true);
    expect(lines[1]).toEqual([{ type: 'comment', text: '/* block' }]);
    expect(lines[2]).toEqual([{ type: 'comment', text: '   comment */' }]);
    expect(lines[5].some(t => t.type === 'number' && t.text === '42')).toBe(true);
    expect(lines[6].some(t => t.type === 'tag' && t.text === 'button')).toBe(true);
    expect(lines[6].some(t => t.type === 'attr' && t.text === 'className')).toBe(true);
  });

  test('createCodeHighlighter handles HTML comments, CSS tokens, and untrusted payloads safely', () => {
    const highlighter = createCodeHighlighter();
    const html = '<!-- multi\nline -->\n<div data-x="<script>alert(1)</script>">ok</div>';
    const htmlLines = highlighter.tokenizeLines(html, 'html');
    expect(htmlLines[0]).toEqual([{ type: 'comment', text: '<!-- multi' }]);
    expect(htmlLines[1]).toEqual([{ type: 'comment', text: 'line -->' }]);
    expect(htmlLines[2].map(t => t.text).join('')).toBe('<div data-x="<script>alert(1)</script>">ok</div>');

    const css = '@theme {\n  --color-brand: #0ea5e9;\n  padding: 16px;\n}';
    const cssLines = highlighter.tokenizeLines(css, 'css');
    expect(cssLines[0].some(t => t.type === 'keyword' && t.text === '@theme')).toBe(true);
    expect(cssLines[1].some(t => t.type === 'attr' && t.text === '--color-brand')).toBe(true);
    expect(cssLines[1].some(t => t.type === 'number' && t.text === '#0ea5e9')).toBe(true);
    expect(cssLines[2].some(t => t.type === 'number' && t.text === '16px')).toBe(true);
    expect(CODE_PANEL_MAX_BYTES).toBe(512 * 1024);
  });
});
