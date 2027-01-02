import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import vm from 'node:vm';
import { parse } from '@babel/parser';
import { afterEach, describe, expect, test, vi } from 'vitest';
import WebSocket from 'ws';
import { jsxElementRange } from '@srivarsank/ast-writer';
import {
  CODE_PANEL_MAX_BYTES,
  DEFAULT_CONFIG,
  createCodeHighlighter,
  createLineIndex,
  detectCodeLanguage,
  offsetToLineColumn,
} from '@srivarsank/core';
import { declarations } from './editor-script.js';
import { getEditorHTML } from '../../packages/overlay/src/editor-html.js';
import { GlideServer } from '@srivarsank/server';

const tempRoots: string[] = [];
afterEach(() => {
  while (tempRoots.length) {
    const dir = tempRoots.pop()!;
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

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

  test('detects JSON, JSONC, and MDX regardless of case', () => {
    expect(detectCodeLanguage('package.json')).toBe('json');
    expect(detectCodeLanguage('glide.config.JSONC')).toBe('json');
    expect(detectCodeLanguage('pages/Guide.MDX')).toBe('mdx');
  });

  test('highlights JSON keys, values and JSONC comments losslessly', () => {
    const source = [
      '{ // settings',
      '  "server" /* comment between key',
      '              and separator */ : "https://example.org/path",',
      '  "enabled": true, "disabled": false, "empty": null,',
      '  "items": ["value", { "nested": -1.25e+3 }]',
      '}',
      '',
    ];
    const lines = createCodeHighlighter().tokenizeLines(source.join('\n'), 'json');
    expect(lines.map(line => line.map(token => token.text).join(''))).toEqual(source);
    expect(lines[0]).toEqual([
      { type: 'punctuation', text: '{' },
      { type: 'plain', text: ' ' },
      { type: 'comment', text: '// settings' },
    ]);
    expect(lines[1]).toContainEqual({ type: 'attr', text: '"server"' });
    expect(lines[2]).toContainEqual({ type: 'comment', text: '              and separator */' });
    expect(lines[2]).toContainEqual({ type: 'punctuation', text: ':' });
    expect(lines[2]).toContainEqual({ type: 'string', text: '"https://example.org/path"' });
    expect(lines[3].filter(token => token.type === 'keyword').map(token => token.text)).toEqual(['true', 'false', 'null']);
    expect(lines[4]).toContainEqual({ type: 'string', text: '"value"' });
    expect(lines[4]).toContainEqual({ type: 'attr', text: '"nested"' });
    expect(lines[4]).toContainEqual({ type: 'number', text: '-1.25e+3' });
  });

  test('highlights MDX module syntax and multiline JSX while preserving Markdown prose', () => {
    const source = [
      'import { Card } from "./Card";',
      'export const title = "Example";',
      '# A guide to true/false',
      "Don't highlight https://example.org or `<Card />` here.",
      '~~~jsx',
      '<Card disabled />',
      '~~~',
      'See <Card',
      '  title="Example"',
      '  count={2}',
      '>plain true and false</Card>',
    ];
    const lines = createCodeHighlighter().tokenizeLines(source.join('\n'), 'mdx');
    expect(lines.map(line => line.map(token => token.text).join(''))).toEqual(source);
    expect(lines[0]).toContainEqual({ type: 'keyword', text: 'import' });
    expect(lines[0]).toContainEqual({ type: 'string', text: '"./Card"' });
    expect(lines[1]).toContainEqual({ type: 'keyword', text: 'export' });
    for (const index of [2, 3, 4, 5, 6]) {
      expect(lines[index]).toEqual([{ type: 'plain', text: source[index] }]);
    }
    expect(lines[7]).toContainEqual({ type: 'tag', text: 'Card' });
    expect(lines[8]).toContainEqual({ type: 'attr', text: 'title' });
    expect(lines[9]).toContainEqual({ type: 'number', text: '2' });
    expect(lines[10]).toContainEqual({ type: 'plain', text: 'plain true and false' });
    expect(lines[10]).toContainEqual({ type: 'tag', text: 'Card' });
  });

  test('keeps unequal backtick runs, multiline code spans, and unmatched runs lossless in MDX', () => {
    const source = [
      'Use `<Card',
      '  title="x" />` here, then <Card />.',
      'Use ``<Card title="`" /> ``` more`` and <Real />.',
      'An unmatched ` or `` before <Visible />.',
      '',
      'A new paragraph with a ` and <Visible />.',
    ];
    const lines = createCodeHighlighter().tokenizeLines(source.join('\n'), 'mdx');
    expect(lines.map(line => line.map(token => token.text).join(''))).toEqual(source);
    expect(lines[0]).toEqual([{ type: 'plain', text: source[0] }]);
    expect(lines[1].find(token => token.type === 'plain')?.text).toBe('  title="x" />` here, then ');
    expect(lines[1].filter(token => token.type === 'tag').map(token => token.text)).toEqual(['Card']);
    expect(lines[2].filter(token => token.type === 'tag').map(token => token.text)).toEqual(['Real']);
    for (const index of [3, 5]) expect(lines[index]).toContainEqual({ type: 'tag', text: 'Visible' });
  });

  test('keeps escapes literal in MDX prose without disabling real tags or closing code spans', () => {
    const source = [
      'Write \\<Card',
      '# Heading true and false',
      'A \\` literal, <First />, and \\` <Second />.',
      'A `code with a slash \\` and <Third />.',
      'A double slash \\\\<Fourth />.',
    ];
    const lines = createCodeHighlighter().tokenizeLines(source.join('\n'), 'mdx');
    expect(lines.map(line => line.map(token => token.text).join(''))).toEqual(source);
    expect(lines[0]).toEqual([{ type: 'plain', text: source[0] }]);
    expect(lines[1]).toEqual([{ type: 'plain', text: source[1] }]);
    expect(lines.slice(2).map(line => line.filter(token => token.type === 'tag').map(token => token.text)))
      .toEqual([['First', 'Second'], ['Third'], ['Fourth']]);
  });

  test('highlights multiline MDX modules and restores prose at the statement boundary', () => {
    const source = [
      'import {',
      '  Card,',
      '  Box /* a brace } in a comment */',
      '}',
      'from "./cards"',
      '# A heading after the import',
      'export const config =',
      '  { ready: true, title: "Example" };',
      'export {',
      '  Box',
      '} from "./box";',
      '',
      '# A heading with true and "quotes"',
    ];
    const lines = createCodeHighlighter().tokenizeLines(source.join('\n'), 'mdx');
    expect(lines.map(line => line.map(token => token.text).join(''))).toEqual(source);
    expect(lines[2]).toContainEqual({ type: 'comment', text: '/* a brace } in a comment */' });
    expect(lines[4]).toContainEqual({ type: 'string', text: '"./cards"' });
    expect(lines[7]).toContainEqual({ type: 'keyword', text: 'true' });
    expect(lines[7]).toContainEqual({ type: 'string', text: '"Example"' });
    expect(lines[10]).toContainEqual({ type: 'string', text: '"./box"' });
    for (const index of [5, 12]) expect(lines[index]).toEqual([{ type: 'plain', text: source[index] }]);
  });

  test('does not treat an inline triple-backtick code span as an MDX fenced block', () => {
    const source = [
      '```foo```',
      '<Badge label="ok" />',
    ];
    const lines = createCodeHighlighter().tokenizeLines(source.join('\n'), 'mdx');
    expect(lines.map(line => line.map(token => token.text).join(''))).toEqual(source);
    expect(lines[1]).toContainEqual({ type: 'tag', text: 'Badge' });
    expect(lines[1]).toContainEqual({ type: 'string', text: '"ok"' });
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

    // Multi-line template literals stay highlighted as strings across lines without flipping trailing code.
    const tpl = 'const msg = `hello\nreturn world`;\nconst x = 1;';
    const tplLines = highlighter.tokenizeLines(tpl, 'tsx');
    expect(tplLines[1]).toEqual([
      { type: 'string', text: 'return world`' },
      { type: 'punctuation', text: ';' },
    ]);
    expect(tplLines[2].some(t => t.type === 'keyword' && t.text === 'const')).toBe(true);
  });

  test('createCodeHighlighter keeps an apostrophe in markup text out of strings', () => {
    const highlighter = createCodeHighlighter();
    const samples = [
      { line: "const a = <p>Don't stop</p>;", text: "Don't stop" },
      { line: "<p>It's here</p>", text: "It's here" },
    ];
    for (const lang of ['tsx', 'jsx', 'vue', 'svelte', 'astro', 'html'] as const) {
      for (const { line, text } of samples) {
        const tokens = highlighter.tokenizeLines(line, lang)[0];
        expect(tokens.map(t => t.text).join('')).toBe(line);
        expect(tokens.some(t => t.type === 'string')).toBe(false);
        expect(tokens.find(t => t.text === text)).toEqual({ type: 'plain', text });
        const closeIndex = tokens.findIndex(t => t.text === '</');
        expect(tokens.slice(closeIndex).some(t => t.type === 'tag' && t.text === 'p')).toBe(true);
      }
    }

    const code = "'a' className='box' return'x'";
    const codeTokens = highlighter.tokenizeLines(code, 'tsx')[0];
    expect(codeTokens.map(t => t.text).join('')).toBe(code);
    expect(codeTokens.filter(t => t.type === 'string').map(t => t.text)).toEqual(["'a'", "'box'", "'x'"]);

    const tag = "<p className='box'>Don't</p>";
    const tagTokens = highlighter.tokenizeLines(tag, 'tsx')[0];
    expect(tagTokens.map(t => t.text).join('')).toBe(tag);
    expect(tagTokens.filter(t => t.type === 'string').map(t => t.text)).toEqual(["'box'"]);

    const accented = "<p>José's café</p>";
    const accentedTokens = highlighter.tokenizeLines(accented, 'tsx')[0];
    expect(accentedTokens.map(t => t.text).join('')).toBe(accented);
    expect(accentedTokens.some(t => t.type === 'string')).toBe(false);
    expect(accentedTokens.find(t => t.text === "José's café")).toEqual({ type: 'plain', text: "José's café" });

    const contractions = [
      "<p>Now let's begin</p>",
      "<p>Check each case's result</p>",
      "<p>do's and don'ts</p>",
    ];
    for (const contraction of contractions) {
      const contractionTokens = highlighter.tokenizeLines(contraction, 'tsx')[0];
      expect(contractionTokens.map(t => t.text).join('')).toBe(contraction);
      expect(contractionTokens.some(t => t.type === 'string')).toBe(false);
      const contractionCloseIndex = contractionTokens.findIndex(t => t.text === '</');
      expect(contractionTokens.slice(contractionCloseIndex).some(t => t.type === 'tag' && t.text === 'p')).toBe(true);
    }

    const keywordStrings = [
      "void'x'", "instanceof'x'", "keyof'x'", "extends'x'", "satisfies'x'", "return's'", "delete've'",
    ];
    for (const sample of keywordStrings) {
      const line = `<p>${sample}</p>`;
      const tokens = highlighter.tokenizeLines(line, 'tsx')[0];
      expect(tokens.map(t => t.text).join('')).toBe(line);
      expect(tokens.some(t => t.type === 'string' && t.text.startsWith("'"))).toBe(true);
      expect(tokens.some(t => t.type === 'tag' && t.text === 'p')).toBe(true);
    }

    const keywordContractionStrings = [
      { line: "return's value';", literal: "'s value'" },
      { line: "import's.css';", literal: "'s.css'" },
      { line: "return's value'", literal: "'s value'" },
    ];
    for (const { line, literal } of keywordContractionStrings) {
      const tokens = highlighter.tokenizeLines(line, 'tsx')[0];
      expect(tokens.map(t => t.text).join('')).toBe(line);
      expect(tokens.filter(t => t.type === 'string').map(t => t.text)).toEqual([literal]);
    }

    const astral = "<p>𐐀's café</p>";
    const astralTokens = highlighter.tokenizeLines(astral, 'tsx')[0];
    expect(astralTokens.map(t => t.text).join('')).toBe(astral);
    expect(astralTokens.some(t => t.type === 'string')).toBe(false);
    expect(astralTokens.find(t => t.text === "𐐀's café")).toEqual({ type: 'plain', text: "𐐀's café" });

    const astralKeyword = "<p>𐐀in's</p>";
    const astralKeywordTokens = highlighter.tokenizeLines(astralKeyword, 'tsx')[0];
    expect(astralKeywordTokens.map(t => t.text).join('')).toBe(astralKeyword);
    expect(astralKeywordTokens.some(t => t.type === 'string')).toBe(false);

    const astralKeywordSuffix = "<p>𐐀in'side</p>";
    const astralKeywordSuffixTokens = highlighter.tokenizeLines(astralKeywordSuffix, 'tsx')[0];
    expect(astralKeywordSuffixTokens.map(t => t.text).join('')).toBe(astralKeywordSuffix);
    expect(astralKeywordSuffixTokens.some(t => t.type === 'string')).toBe(false);
    expect(astralKeywordSuffixTokens.find(t => t.text === "'side")).toEqual({ type: 'plain', text: "'side" });

    const stringsAfterKeywords = "yield'x' delete've'";
    const keywordTokens = highlighter.tokenizeLines(stringsAfterKeywords, 'tsx')[0];
    expect(keywordTokens.map(t => t.text).join('')).toBe(stringsAfterKeywords);
    expect(keywordTokens.filter(t => t.type === 'string').map(t => t.text)).toEqual(["'x'", "'ve'"]);
  });

  test('detects YAML extensions and highlights mappings, scalars, comments, and markers losslessly', () => {
    expect(detectCodeLanguage('.github/workflows/ci.yml')).toBe('yaml');
    expect(detectCodeLanguage('PNPM-WORKSPACE.YAML')).toBe('yaml');

    const highlighter = createCodeHighlighter();
    const source = [
      '---',
      '# workflow config',
      'name: "CI Pipeline"',
      'enabled: true',
      'disabled: false',
      'retries: 3',
      'empty: null',
      'tilde: ~',
      'color: "#fff"',
      'url: https://example.com#section',
      'items: [1, 2, \'three\']',
      '- step: build',
      '- - nested: 1',
      '--- inline: val',
      '... # footer',
    ];
    const lines = highlighter.tokenizeLines(source.join('\n'), 'yaml');
    expect(lines.map(line => line.map(token => token.text).join(''))).toEqual(source);

    expect(lines[0]).toEqual([{ type: 'punctuation', text: '---' }]);
    expect(lines[1]).toEqual([{ type: 'comment', text: '# workflow config' }]);
    expect(lines[2]).toContainEqual({ type: 'attr', text: 'name' });
    expect(lines[2]).toContainEqual({ type: 'string', text: '"CI Pipeline"' });
    expect(lines[3]).toContainEqual({ type: 'keyword', text: 'true' });
    expect(lines[4]).toContainEqual({ type: 'keyword', text: 'false' });
    expect(lines[5]).toContainEqual({ type: 'number', text: '3' });
    expect(lines[6]).toContainEqual({ type: 'keyword', text: 'null' });
    expect(lines[7]).toContainEqual({ type: 'keyword', text: '~' });
    expect(lines[8].some(token => token.type === 'comment')).toBe(false);
    expect(lines[9].some(token => token.type === 'comment')).toBe(false);
    expect(lines[10]).toContainEqual({ type: 'string', text: "'three'" });
    expect(lines[11]).toContainEqual({ type: 'punctuation', text: '-' });
    expect(lines[11]).toContainEqual({ type: 'attr', text: 'step' });
    expect(lines[12].filter(token => token.type === 'punctuation').map(token => token.text)).toEqual(['-', '-', ':']);
    expect(lines[12]).toContainEqual({ type: 'attr', text: 'nested' });
    expect(lines[13]).toContainEqual({ type: 'punctuation', text: '---' });
    expect(lines[13]).toContainEqual({ type: 'attr', text: 'inline' });
    expect(lines[14]).toEqual([
      { type: 'punctuation', text: '...' },
      { type: 'plain', text: ' ' },
      { type: 'comment', text: '# footer' },
    ]);

    const quotedAndNumbers = [
      '"a b": "a\\"b\\\\"',
      "'it''s': 3#tag",
      'flag: true#tag',
      'nums: [0, 012, 1., -42, -3.14, .5, -.5, 1.25e-3, 0xff, 0o755, .inf, -.inf, .nan]',
      'version: 1.2.3',
      'date: 2026-12-17',
      'bools: [True, TRUE, False, FALSE, Null, NULL, tRuE]',
    ];
    const extra = highlighter.tokenizeLines(quotedAndNumbers.join('\r\n'), 'yaml');
    expect(extra.map(line => line.map(token => token.text).join(''))).toEqual(quotedAndNumbers);
    expect(extra[0]).toContainEqual({ type: 'attr', text: '"a b"' });
    expect(extra[0]).toContainEqual({ type: 'string', text: '"a\\"b\\\\"' });
    expect(extra[1]).toContainEqual({ type: 'attr', text: "'it''s'" });
    expect(extra[1].some(token => token.type === 'number')).toBe(false);
    expect(extra[2].some(token => token.type === 'keyword')).toBe(false);
    expect(extra[3].filter(token => token.type === 'number').map(token => token.text)).toEqual([
      '0', '012', '1.', '-42', '-3.14', '.5', '-.5', '1.25e-3', '0xff', '0o755', '.inf', '-.inf', '.nan',
    ]);
    expect(extra[4].some(token => token.type === 'number')).toBe(false);
    expect(extra[5].some(token => token.type === 'number')).toBe(false);
    expect(extra[6].filter(token => token.type === 'keyword').map(token => token.text)).toEqual([
      'True', 'TRUE', 'False', 'FALSE', 'Null', 'NULL',
    ]);
  });

  test('preserves YAML plain-scalar, block-scalar, anchor/tag, and multiline quote boundaries across lines', () => {
    const highlighter = createCodeHighlighter();
    const plainAndBlock = [
      "note: Use 'foo to start",
      'quote: Say "hello',
      'pattern: ^[a-z',
      'expr: a{b',
      'description: Fast, simple, this is true',
      'title: Phase 1 overview',
      'url: https://example.com:',
      'steps:',
      '  - run: |-',
      '      if [ "$VAR" = "1" ]; then',
      '        # bash comment',
      "        echo 'hi",
      '      fi',
      '',
      '    env:',
      '      OK: true',
      'msg: >2+ # folded',
      '  line 1',
      'next: false',
      '? mykey',
      ': |',
      '  explicit body',
      'afterExplicit: true',
      'nested:',
      '  |',
      '    indented block',
      'afterIndented: 7',
      'Fn::Base64: !Sub |',
      '  #!/bin/bash',
      '  "unclosed',
      'NextResource: !!bool true',
      'defaults: &cfg {',
      '  port: 8080,',
      '  ssl: true',
      '}',
      'afterAnchor: false',
      '--- |',
      '  root scalar',
      '...',
      'afterRoot: 1',
      'dedentComment: |',
      '    text',
      '  # outside inferred indent',
      'explicitDedent: |2',
      '  text',
      ' # outside explicit indent',
      'multilinePlain: hello',
      '  "world',
      'afterPlain: true',
      'last: 1',
      'separateExplicit:',
      '  |2',
      '  text',
      ' # outside separate explicit indent',
      'afterSeparate: true',
      'anchoredBlock:',
      '  &body',
      '  |2',
      '  "unclosed',
      'taggedBlock:',
      '  !!str',
      '  |2',
      '  "also unclosed',
      'afterProps: true',
    ];
    const lines = highlighter.tokenizeLines(plainAndBlock.join('\n'), 'yaml');
    expect(lines.map(line => line.map(token => token.text).join(''))).toEqual(plainAndBlock);

    for (const idx of [0, 1, 2, 3]) {
      expect(lines[idx].some(token => token.type === 'string')).toBe(false);
    }
    expect(lines[1]).toContainEqual({ type: 'attr', text: 'quote' });
    expect(lines[2]).toContainEqual({ type: 'attr', text: 'pattern' });
    expect(lines[3]).toContainEqual({ type: 'attr', text: 'expr' });
    expect(lines[4]).toEqual([
      { type: 'attr', text: 'description' },
      { type: 'punctuation', text: ':' },
      { type: 'plain', text: ' Fast, simple, this is true' },
    ]);
    expect(lines[5].some(token => token.type === 'number')).toBe(false);
    expect(lines[6]).toEqual([
      { type: 'attr', text: 'url' },
      { type: 'punctuation', text: ':' },
      { type: 'plain', text: ' https://example.com:' },
    ]);
    expect(lines[8]).toContainEqual({ type: 'punctuation', text: '|-' });
    for (const idx of [9, 10, 11, 12]) {
      expect(lines[idx]).toEqual([{ type: 'string', text: plainAndBlock[idx] }]);
    }
    expect(lines[14]).toContainEqual({ type: 'attr', text: 'env' });
    expect(lines[15]).toContainEqual({ type: 'attr', text: 'OK' });
    expect(lines[15]).toContainEqual({ type: 'keyword', text: 'true' });
    expect(lines[16]).toContainEqual({ type: 'punctuation', text: '>2+' });
    expect(lines[16]).toContainEqual({ type: 'comment', text: '# folded' });
    expect(lines[17]).toEqual([{ type: 'string', text: '  line 1' }]);
    expect(lines[18]).toContainEqual({ type: 'attr', text: 'next' });
    expect(lines[18]).toContainEqual({ type: 'keyword', text: 'false' });
    expect(lines[20]).toContainEqual({ type: 'punctuation', text: ':' });
    expect(lines[20]).toContainEqual({ type: 'punctuation', text: '|' });
    expect(lines[21]).toEqual([{ type: 'string', text: '  explicit body' }]);
    expect(lines[22]).toContainEqual({ type: 'attr', text: 'afterExplicit' });
    expect(lines[22]).toContainEqual({ type: 'keyword', text: 'true' });
    expect(lines[25]).toEqual([{ type: 'string', text: '    indented block' }]);
    expect(lines[26]).toContainEqual({ type: 'attr', text: 'afterIndented' });
    expect(lines[26]).toContainEqual({ type: 'number', text: '7' });
    expect(lines[27]).toContainEqual({ type: 'attr', text: 'Fn::Base64' });
    expect(lines[27]).toContainEqual({ type: 'punctuation', text: '|' });
    expect(lines[29]).toEqual([{ type: 'string', text: '  "unclosed' }]);
    expect(lines[30]).toContainEqual({ type: 'attr', text: 'NextResource' });
    expect(lines[30]).toContainEqual({ type: 'keyword', text: 'true' });
    expect(lines[31]).toContainEqual({ type: 'punctuation', text: '{' });
    expect(lines[32]).toContainEqual({ type: 'attr', text: 'port' });
    expect(lines[32]).toContainEqual({ type: 'number', text: '8080' });
    expect(lines[33]).toContainEqual({ type: 'keyword', text: 'true' });
    expect(lines[34]).toEqual([{ type: 'punctuation', text: '}' }]);
    expect(lines[35]).toContainEqual({ type: 'attr', text: 'afterAnchor' });
    expect(lines[35]).toContainEqual({ type: 'keyword', text: 'false' });
    expect(lines[37]).toEqual([{ type: 'string', text: '  root scalar' }]);
    expect(lines[38]).toEqual([{ type: 'punctuation', text: '...' }]);
    expect(lines[39]).toContainEqual({ type: 'attr', text: 'afterRoot' });
    expect(lines[39]).toContainEqual({ type: 'number', text: '1' });
    expect(lines[41]).toEqual([{ type: 'string', text: '    text' }]);
    expect(lines[42]).toEqual([
      { type: 'plain', text: '  ' },
      { type: 'comment', text: '# outside inferred indent' },
    ]);
    expect(lines[44]).toEqual([{ type: 'string', text: '  text' }]);
    expect(lines[45]).toEqual([
      { type: 'plain', text: ' ' },
      { type: 'comment', text: '# outside explicit indent' },
    ]);
    expect(lines[47]).toEqual([{ type: 'plain', text: '  "world' }]);
    expect(lines[48]).toContainEqual({ type: 'attr', text: 'afterPlain' });
    expect(lines[48]).toContainEqual({ type: 'keyword', text: 'true' });
    expect(lines[49]).toContainEqual({ type: 'attr', text: 'last' });
    expect(lines[49]).toContainEqual({ type: 'number', text: '1' });
    expect(lines[51]).toContainEqual({ type: 'punctuation', text: '|2' });
    expect(lines[52]).toEqual([{ type: 'string', text: '  text' }]);
    expect(lines[53]).toEqual([
      { type: 'plain', text: ' ' },
      { type: 'comment', text: '# outside separate explicit indent' },
    ]);
    expect(lines[54]).toContainEqual({ type: 'attr', text: 'afterSeparate' });
    expect(lines[54]).toContainEqual({ type: 'keyword', text: 'true' });
    expect(lines[58]).toEqual([{ type: 'string', text: '  "unclosed' }]);
    expect(lines[59]).toContainEqual({ type: 'attr', text: 'taggedBlock' });
    expect(lines[62]).toEqual([{ type: 'string', text: '  "also unclosed' }]);
    expect(lines[63]).toContainEqual({ type: 'attr', text: 'afterProps' });
    expect(lines[63]).toContainEqual({ type: 'keyword', text: 'true' });

    const multilineQuotes = [
      'double: "line1',
      '# not a comment" # trailing',
      "single: 'line1",
      "it''s # still quoted' # end",
      'trailing: "line1',
      'line2" foo: bar',
    ];
    const mqLines = highlighter.tokenizeLines(multilineQuotes.join('\n'), 'yaml');
    expect(mqLines.map(line => line.map(token => token.text).join(''))).toEqual(multilineQuotes);
    expect(mqLines[1]).toContainEqual({ type: 'string', text: '# not a comment"' });
    expect(mqLines[1]).toContainEqual({ type: 'comment', text: '# trailing' });
    expect(mqLines[3]).toContainEqual({ type: 'string', text: "it''s # still quoted'" });
    expect(mqLines[3]).toContainEqual({ type: 'comment', text: '# end' });
    expect(mqLines[5]).toEqual([
      { type: 'string', text: 'line2"' },
      { type: 'plain', text: ' foo: bar' },
    ]);
  });

  test('highlights YAML flow mappings, compact flow sequences, embedded key punctuation, and embedded VM execution', () => {
    const highlighter = createCodeHighlighter();
    const flowAndKeys = [
      'root: {first: 1, second: 2}',
      '{"first":1}',
      '[first: 1, "second":2, \'third\': true]',
      'foo#bar: true',
      'foo:bar: false',
      'spaced : 42',
      'plain # not: a key',
      '{foo#bar: 1, foo:bar: 2}',
      'items: [',
      '  1, # one',
      '  true # two',
      ']',
      'values: [!<tag:yaml.org,2002:bool> true, false]',
    ];
    const lines = highlighter.tokenizeLines(flowAndKeys.join('\n'), 'yaml');
    expect(lines.map(line => line.map(token => token.text).join(''))).toEqual(flowAndKeys);

    expect(lines[0].filter(token => token.type === 'attr').map(token => token.text)).toEqual(['root', 'first', 'second']);
    expect(lines[1]).toContainEqual({ type: 'attr', text: '"first"' });
    expect(lines[1]).toContainEqual({ type: 'number', text: '1' });
    expect(lines[2].filter(token => token.type === 'attr').map(token => token.text)).toEqual(['first', '"second"', "'third'"]);
    expect(lines[2]).toContainEqual({ type: 'keyword', text: 'true' });
    expect(lines[3]).toContainEqual({ type: 'attr', text: 'foo#bar' });
    expect(lines[4]).toContainEqual({ type: 'attr', text: 'foo:bar' });
    expect(lines[5]).toEqual([
      { type: 'attr', text: 'spaced' },
      { type: 'plain', text: ' ' },
      { type: 'punctuation', text: ':' },
      { type: 'plain', text: ' ' },
      { type: 'number', text: '42' },
    ]);
    expect(lines[6]).toEqual([
      { type: 'plain', text: 'plain ' },
      { type: 'comment', text: '# not: a key' },
    ]);
    expect(lines[7].filter(token => token.type === 'attr').map(token => token.text)).toEqual(['foo#bar', 'foo:bar']);
    expect(lines[9]).toContainEqual({ type: 'number', text: '1' });
    expect(lines[9]).toContainEqual({ type: 'comment', text: '# one' });
    expect(lines[10]).toContainEqual({ type: 'keyword', text: 'true' });
    expect(lines[10]).toContainEqual({ type: 'comment', text: '# two' });
    expect(lines[12].filter(token => token.type === 'keyword').map(token => token.text)).toEqual(['true', 'false']);

    const longFlowMap = '{' + 'a, '.repeat(16000) + 'a:b}';
    const longMapTokens = highlighter.tokenizeLines(longFlowMap, 'yaml');
    expect(longMapTokens[0].map(token => token.text).join('')).toBe(longFlowMap);
    expect(longMapTokens[0].some(token => token.type === 'attr')).toBe(false);

    const longFlowSeq = '[' + 'a, '.repeat(16000) + 'a:b]';
    const longSeqTokens = highlighter.tokenizeLines(longFlowSeq, 'yaml');
    expect(longSeqTokens[0].map(token => token.text).join('')).toBe(longFlowSeq);

    const embedded = vm.runInNewContext('(' + createCodeHighlighter.toString() + ')()');
    const vmLines = embedded.tokenizeLines('name: "Glide"\nenabled: true', 'yaml');
    expect(vmLines[0]).toContainEqual({ type: 'attr', text: 'name' });
    expect(vmLines[0]).toContainEqual({ type: 'string', text: '"Glide"' });
    expect(vmLines[1]).toContainEqual({ type: 'keyword', text: 'true' });
  });
});

describe('TOML Code panel highlighting', () => {
  const highlighter = createCodeHighlighter();

  test('detects TOML extensions regardless of case', () => {
    expect(detectCodeLanguage('config/Cargo.toml')).toBe('toml');
    expect(detectCodeLanguage('config/PYPROJECT.TOML')).toBe('toml');
    expect(detectCodeLanguage('config/Cargo.toml.bak')).toBe('text');
  });

  test('highlights table headers, dotted and quoted keys, and nested inline tables', () => {
    const source = [
      '  [ owner . "details]" ] # header',
      "[[array.of.'tables']]# array header",
      '"a\\"=#" . \'b.c\' . 123 = { true = [false, { "nested#key".leaf = "value=1" }] }',
      'empty = { "" = \'\' }',
      'items = [',
      '  [1, 2], # nested array',
      '  {inner = {leaf = true}, sibling = 3},',
      ']',
      '[next]',
    ];
    const rows = highlighter.tokenizeLines(source.join('\n'), 'toml');
    expect(rows.map(row => row.map(token => token.text).join(''))).toEqual(source);
    expect(rows[0]).toEqual([
      { type: 'plain', text: '  ' },
      { type: 'punctuation', text: '[' },
      { type: 'plain', text: ' ' },
      { type: 'attr', text: 'owner . "details]"' },
      { type: 'plain', text: ' ' },
      { type: 'punctuation', text: ']' },
      { type: 'plain', text: ' ' },
      { type: 'comment', text: '# header' },
    ]);
    expect(rows[1]).toEqual([
      { type: 'punctuation', text: '[[' },
      { type: 'attr', text: "array.of.'tables'" },
      { type: 'punctuation', text: ']]' },
      { type: 'comment', text: '# array header' },
    ]);
    expect(rows[2].filter(token => token.type === 'attr').map(token => token.text)).toEqual([
      '"a\\"=#" . \'b.c\' . 123', 'true', '"nested#key".leaf',
    ]);
    expect(rows[2]).toContainEqual({ type: 'keyword', text: 'false' });
    expect(rows[2]).toContainEqual({ type: 'string', text: '"value=1"' });
    expect(rows[3]).toContainEqual({ type: 'attr', text: '""' });
    expect(rows[3]).toContainEqual({ type: 'string', text: "''" });
    expect(rows[5].filter(token => token.type === 'attr')).toEqual([]);
    expect(rows[5].filter(token => token.type === 'number').map(token => token.text)).toEqual(['1', '2']);
    expect(rows[6].filter(token => token.type === 'attr').map(token => token.text)).toEqual(['inner', 'leaf', 'sibling']);
    expect(rows[8]).toContainEqual({ type: 'attr', text: 'next' });
  });

  test.each(['\n', '\r\n'])('preserves every line with %j endings across multiline strings', newline => {
    const source = [
      '# comment "without a closing quote',
      'basic = "escaped \\"# and \\\\"# trailing',
      "literal = 'C:\\new\\path\\'# trailing",
      'multi = ["""first\\',
      '   # still a string',
      '',
      '   \\""" escaped delimiter, end"""", true]',
      "literal_multi = '''",
      '  [header.lookalike] # inside',
      "  literal \\'''''# outside",
      'one_line = """a # hash""" # outside',
      'broken = "unterminated',
      'recovered = false',
      '',
    ];
    const rows = highlighter.tokenizeLines(source.join(newline), 'toml');
    expect(rows.map(row => row.map(token => token.text).join(''))).toEqual(source);
    expect(rows[0]).toEqual([{ type: 'comment', text: source[0] }]);
    expect(rows[1]).toContainEqual({ type: 'string', text: '"escaped \\"# and \\\\"' });
    expect(rows[2]).toContainEqual({ type: 'string', text: "'C:\\new\\path\\'" });
    for (const i of [1, 2]) expect(rows[i]).toContainEqual({ type: 'comment', text: '# trailing' });
    expect(rows[4]).toEqual([{ type: 'string', text: source[4] }]);
    expect(rows[5]).toEqual([]);
    expect(rows[6]).toContainEqual({ type: 'string', text: '   \\""" escaped delimiter, end""""' });
    expect(rows[6]).toContainEqual({ type: 'keyword', text: 'true' });
    expect(rows[8]).toEqual([{ type: 'string', text: source[8] }]);
    expect(rows[9]).toContainEqual({ type: 'string', text: "  literal \\'''''" });
    for (const i of [9, 10]) expect(rows[i]).toContainEqual({ type: 'comment', text: '# outside' });
    expect(rows[10]).toContainEqual({ type: 'string', text: '"""a # hash"""' });
    expect(rows[12]).toContainEqual({ type: 'keyword', text: 'false' });
  });

  test('recognizes whole numeric, boolean, and temporal values', () => {
    const numbers = ['0', '+1_000', '-42', '0xDEAD_BEEF', '0o7_55', '0b1101_0010', '+0.0', '3.141_592', '-2E-0_5', '1e6', 'inf', '+inf', '-inf', 'nan', '+nan', '-nan'];
    const times = ['1979-05-27', '07:32:00.123', '1979-05-27T07:32:00Z', '1979-05-27 07:32:00.999-07:00', '1979-05-27t07:32:00z', '1979-05-27T07:32:00', '1979-05-27T07:32:00+02:30'];
    const source = [
      'numbers = [' + numbers.join(', ') + ']',
      'times = [' + times.join(', ') + ']',
      'booleans = [true, false, trueish, False, null]',
      'invalid = [01, 1__0, 0xG1, 1.2.3, nanosecond, 42oops]',
      'flag=true# adjacent comment',
    ];
    const rows = highlighter.tokenizeLines(source.join('\n'), 'toml');
    expect(rows.map(row => row.map(token => token.text).join(''))).toEqual(source);
    expect(rows[0].filter(token => token.type === 'number').map(token => token.text)).toEqual(numbers);
    expect(rows[1].filter(token => token.type === 'number').map(token => token.text)).toEqual(times);
    expect(rows[2].filter(token => token.type === 'keyword').map(token => token.text)).toEqual(['true', 'false']);
    expect(rows[3].some(token => token.type === 'number' || token.type === 'keyword')).toBe(false);
    expect(rows[4]).toContainEqual({ type: 'keyword', text: 'true' });
    expect(rows[4]).toContainEqual({ type: 'comment', text: '# adjacent comment' });
  });

  test('recovers after malformed headers or mismatched brackets and highlights Unicode keys and compact inline tables', () => {
    const source = [
      '[[jobs.run]',
      'name = "a"',
      '[ "unclosed ]',
      '"café" = 1',
      'a = [{ x = [1, 2 }]',
      '[recovered]',
      't={a=1,b=true}',
      'five = """end""""" # trailing',
    ];
    const rows = highlighter.tokenizeLines(source.join('\n'), 'toml');
    expect(rows.map(row => row.map(token => token.text).join(''))).toEqual(source);
    expect(rows[1]).toContainEqual({ type: 'attr', text: 'name' });
    expect(rows[1]).toContainEqual({ type: 'string', text: '"a"' });
    expect(rows[3]).toContainEqual({ type: 'attr', text: '"café"' });
    expect(rows[3]).toContainEqual({ type: 'number', text: '1' });
    expect(rows[5]).toContainEqual({ type: 'attr', text: 'recovered' });
    expect(rows[6].filter(token => token.type === 'attr').map(token => token.text)).toEqual(['t', 'a', 'b']);
    expect(rows[6]).toContainEqual({ type: 'number', text: '1' });
    expect(rows[6]).toContainEqual({ type: 'keyword', text: 'true' });
    expect(rows[7]).toContainEqual({ type: 'string', text: '"""end"""""' });
    expect(rows[7]).toContainEqual({ type: 'comment', text: '# trailing' });
  });

  test('runs the embedded editor highlighter in an isolated VM', () => {
    const embedded: ReturnType<typeof createCodeHighlighter> = vm.runInNewContext(
      `${declarations('createCodeHighlighter')}\ncreateCodeHighlighter();`,
    );
    const source = ['[[jobs.run]]', 'steps = [{ command = "echo # ok", enabled = true }] # comment'];
    const rows = embedded.tokenizeLines(source.join('\r\n'), 'toml');
    expect(rows.map(row => row.map(token => token.text).join(''))).toEqual(source);
    expect(rows[0]).toContainEqual({ type: 'attr', text: 'jobs.run' });
    expect(rows[1]).toContainEqual({ type: 'string', text: '"echo # ok"' });
    expect(rows[1]).toContainEqual({ type: 'keyword', text: 'true' });
    expect(rows[1]).toContainEqual({ type: 'comment', text: '# comment' });
  });
});

describe('E6 server get-element-source full file and exact spans', () => {
  test('returns exact spans, language, and full file for TSX, Vue, Svelte, Astro, and HTML; caps huge files and refuses traversal', async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'glide-e6-srv-'));
    tempRoots.push(root);
    const tsxCode = [
      'export function App() {',
      '  return (',
      '    <main className="p-6">',
      '      <button type="button">',
      '        Click',
      '      </button>',
      '    </main>',
      '  );',
      '}',
      '',
    ].join('\n');
    const vueCode = '<template>\n  <section>\n    <p class="lead">Hi</p>\n  </section>\n</template>\n';
    const svelteCode = '<main>\n  <h2>Title</h2>\n</main>\n';
    const astroCode = '---\nconst title = "Hi";\n---\n<article>\n  <p>{title}</p>\n</article>\n';
    const htmlCode = '<!doctype html>\n<html>\n<body>\n  <div class="box"><span>OK</span></div>\n</body>\n</html>\n';
    const hugeCode = 'export function Big() {\n  return (\n    <div>ok</div>\n  );\n}\n' + '// ' + 'x'.repeat(CODE_PANEL_MAX_BYTES + 2048) + '\n';

    fs.mkdirSync(path.join(root, 'src'), { recursive: true });
    fs.writeFileSync(path.join(root, 'src', 'App.tsx'), tsxCode);
    fs.writeFileSync(path.join(root, 'src', 'Card.vue'), vueCode);
    fs.writeFileSync(path.join(root, 'src', 'Hero.svelte'), svelteCode);
    fs.writeFileSync(path.join(root, 'src', 'Page.astro'), astroCode);
    fs.writeFileSync(path.join(root, 'index.html'), htmlCode);
    fs.writeFileSync(path.join(root, 'src', 'Huge.tsx'), hugeCode);

    const server = new GlideServer(0, 5173, DEFAULT_CONFIG, root);
    await server.start();
    try {
      const port = (server as any).servedPort();
      const token = (server as any).sessionToken;
      const ws = new WebSocket(`ws://127.0.0.1:${port}`, { headers: { Origin: `http://127.0.0.1:${port}` } });
      await new Promise<void>(resolve => ws.once('open', () => resolve()));

      let reqSeq = 0;
      const ask = (payload: Record<string, unknown>) => new Promise<any>((resolve, reject) => {
        const requestId = ++reqSeq;
        const timer = setTimeout(() => reject(new Error('WS timeout')), 5000);
        const onMsg = (raw: WebSocket.RawData) => {
          const msg = JSON.parse(raw.toString());
          if (msg.type === 'element-source' && msg.requestId === requestId) {
            clearTimeout(timer);
            ws.off('message', onMsg);
            resolve(msg);
          }
        };
        ws.on('message', onMsg);
        ws.send(JSON.stringify({ type: 'get-element-source', requestId, ...payload }));
      });

      ws.send(JSON.stringify({ type: 'hello', token }));
      await new Promise(resolve => setTimeout(resolve, 40));

      // TSX with includeFile: true
      const tsx = await ask({ file: 'src/App.tsx', line: 4, column: 7, includeFile: true });
      expect(tsx.success).toBe(true);
      expect(tsx.relFile).toBe('src/App.tsx');
      expect(tsx.language).toBe('tsx');
      expect(tsx.span.startLine).toBe(4);
      expect(tsx.span.endLine).toBe(6);
      expect(tsx.code).toBe('<button type="button">\n        Click\n      </button>');
      expect(tsx.fullCode).toBe(tsxCode);
      expect(tsx.truncated).toBe(false);

      // Without includeFile, fullCode stays omitted (lightweight for E8 copy)
      const brief = await ask({ file: 'src/App.tsx', line: 4, column: 7 });
      expect(brief.success).toBe(true);
      expect(brief.fullCode).toBeUndefined();

      expect((await ask({ file: 'src/App.tsx', line: 4, column: 8 })).error).toMatch(/^INVALID_TARGET: /);

      // Vue, Svelte, Astro, HTML exact template spans
      const vue = await ask({ file: 'src/Card.vue', line: 3, column: 5, includeFile: true });
      expect(vue.success).toBe(true);
      expect(vue.language).toBe('vue');
      expect(vue.code).toBe('<p class="lead">Hi</p>');
      expect(vue.span.startLine).toBe(3);
      expect(vue.span.endLine).toBe(3);

      const svelte = await ask({ file: 'src/Hero.svelte', line: 2, column: 3, includeFile: true });
      expect(svelte.success).toBe(true);
      expect(svelte.language).toBe('svelte');
      expect(svelte.code).toBe('<h2>Title</h2>');
      expect(svelte.span.startLine).toBe(2);

      const astro = await ask({ file: 'src/Page.astro', line: 4, column: 1, includeFile: true });
      expect(astro.success).toBe(true);
      expect(astro.language).toBe('astro');
      expect(astro.code).toBe('<article>\n  <p>{title}</p>\n</article>');
      expect(astro.span.startLine).toBe(4);
      expect(astro.span.endLine).toBe(6);

      const html = await ask({ file: 'index.html', line: 4, column: 3, includeFile: true });
      expect(html.success).toBe(true);
      expect(html.language).toBe('html');
      expect(html.code).toBe('<div class="box"><span>OK</span></div>');
      expect(html.span.startLine).toBe(4);

      // Oversized file gets truncated cleanly at line boundary
      const huge = await ask({ file: 'src/Huge.tsx', line: 3, column: 5, includeFile: true });
      expect(huge.success).toBe(true);
      expect(huge.truncated).toBe(true);
      expect(Buffer.byteLength(huge.fullCode, 'utf8')).toBeLessThanOrEqual(CODE_PANEL_MAX_BYTES);

      // Path traversal refused
      const escape = await ask({ file: '../outside.tsx', line: 1, column: 1, includeFile: true });
      expect(escape.success).toBe(false);

      ws.close();
    } finally {
      await server.stop();
    }
  });
});

describe('E6 editor Code panel markup and shortcut', () => {
  test('serves Design/Code tabs, read-only actions, and toggles via Ctrl+Alt+C without clashing with Ctrl+C', () => {
    const html = getEditorHTML();
    expect(html).toContain('id="tab-inspector-design"');
    expect(html).toContain('id="tab-inspector-code"');
    expect(html).toContain('id="glide-code-panel"');
    expect(html).toContain('id="btn-toggle-code"');
    expect(html).toContain('id="btn-code-copy"');
    expect(html).toContain('id="btn-code-open"');

    const script = html.match(/<script>\s*([\s\S]*?)<\/script>/)![1];
    const ast = parse(script);
    let handlerSrc = '';
    const walk = (node: any) => {
      if (!node || typeof node !== 'object' || handlerSrc) return;
      if (node.type === 'CallExpression' && node.callee?.property?.name === 'addEventListener'
        && node.arguments[0]?.value === 'keydown') {
        const cb = node.arguments[1];
        const slice = script.slice(cb.start, cb.end);
        if (slice.includes('toggleCodePanel')) handlerSrc = slice;
      }
      for (const v of Object.values(node)) {
        if (Array.isArray(v)) v.forEach(walk);
        else if (v && typeof v === 'object') walk(v);
      }
    };
    walk(ast);
    expect(handlerSrc).toBeTruthy();

    const toggleCodePanel = vi.fn();
    const triggerCopy = vi.fn();
    const ctx = vm.createContext({
      toggleCodePanel,
      triggerCopy,
      selectedElement: { source: 'src/App.tsx:4:7' },
      document: { querySelector: () => null },
    });
    const handle = vm.runInContext('(' + handlerSrc + ')', ctx);
    const mkEvt = (key: string, extra: Record<string, unknown>) => ({
      key, code: '', ctrlKey: false, metaKey: false, shiftKey: false, altKey: false,
      target: { closest: () => null }, preventDefault: vi.fn(), ...extra,
    });

    handle(mkEvt('c', { ctrlKey: true, altKey: true }));
    expect(toggleCodePanel).toHaveBeenCalledTimes(1);
    expect(triggerCopy).not.toHaveBeenCalled();

    handle(mkEvt('c', { ctrlKey: true }));
    expect(triggerCopy).toHaveBeenCalledTimes(1);
    expect(toggleCodePanel).toHaveBeenCalledTimes(1);
  });

  test('createLineIndex matches offsetToLineColumn across LF, CRLF, and empty lines and rejects out-of-range columns', () => {
    for (const sample of ['<div></div>', 'a\nb\n\nc', 'line1\r\n  <span>hi</span>\r\n\r\nend']) {
      const index = createLineIndex(sample);
      for (let offset = 0; offset <= sample.length; offset++) {
        const pos = index.position(offset);
        expect(pos).toEqual(offsetToLineColumn(sample, offset));
        expect(index.offsetAt(pos.line, pos.column)).toBe(offset);
      }
      expect(index.position(-5)).toEqual({ line: 1, column: 1 });
      expect(index.position(sample.length + 50)).toEqual(offsetToLineColumn(sample, sample.length));
      expect(index.offsetAt(0, 1)).toBe(-1);
      expect(index.offsetAt(1, 0)).toBe(-1);
      expect(index.offsetAt(99, 1)).toBe(-1);
      expect(index.offsetAt(1, 999)).toBe(-1);
    }
  });
});
