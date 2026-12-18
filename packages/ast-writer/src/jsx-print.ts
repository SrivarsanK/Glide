import traverseModule, { type NodePath } from '@babel/traverse';
import * as t from '@babel/types';
import { print as recastPrint } from 'recast';
import { parseTSX } from '@srivarsank/core';
import { spliceChanges } from './splice.js';

type TraverseFn = typeof traverseModule.default;
const traverse = ((traverseModule as unknown as { default?: TraverseFn }).default ?? traverseModule) as unknown as TraverseFn;
export function createTsParser(options: { jsx?: boolean; filePath?: string } = {}) {
  return {
    parse(source: string) {
      return parseTSX(source, { tokens: true, ...options });
    },
  };
}

function detectIndent(source: string): { tabWidth: number; useTabs: boolean } {
  let tabLines = 0;
  let spaceLines = 0;
  let minSpaces = Infinity;
  for (const line of source.split(/\r?\n/)) {
    if (!line.trim()) continue;
    const match = /^([ \t]+)/.exec(line);
    if (!match) continue;
    const ws = match[1];
    if (ws.startsWith('\t')) tabLines++;
    else if (!ws.startsWith(' *')) {
      spaceLines++;
      if (ws.length >= 2 && ws.length < minSpaces) minSpaces = ws.length;
    }
  }
  if (tabLines > spaceLines) return { tabWidth: 2, useTabs: true };
  return { tabWidth: Number.isFinite(minSpaces) ? (minSpaces >= 4 ? 4 : 2) : 2, useTabs: false };
}

export function printEditedResult(
  source: string,
  ast: t.File,
  options: { untouchedAst?: t.File; jsx?: boolean; filePath?: string } = {},
): { code: string; ast: t.File | null } {
  // Recast prints every changed string with one quote style. Keep single quotes when every changed string had them.
  const quotes = new Set<string>();
  traverse(ast, { StringLiteral(p: NodePath<t.StringLiteral>) {
    const raw = p.node.extra?.raw;
    if (typeof raw === 'string' && p.node.extra?.rawValue !== p.node.value) quotes.add(raw[0]);
  } });
  const { tabWidth, useTabs } = detectIndent(source);
  const printOpts = {
    tabWidth,
    useTabs,
    lineTerminator: source.includes('\r\n') ? '\r\n' : '\n',
    ...(quotes.size === 1 && quotes.has("'") ? { quote: 'single' as const } : {}),
  };
  const spliced = spliceChanges(
    source,
    ast,
    code => parseTSX(code, { jsx: options.jsx, filePath: options.filePath }),
    node => recastPrint(node, printOpts).code,
    options.untouchedAst,
  );
  if (spliced !== null) return spliced as { code: string; ast: t.File | null };
  return { code: recastPrint(ast, printOpts).code, ast: null };
}

/** Print an edited file. Edits are spliced into the source where possible, so nothing else changes. */
export function printEdited(source: string, ast: t.File, options: { untouchedAst?: t.File; jsx?: boolean; filePath?: string } = {}): string {
  return printEditedResult(source, ast, options).code;
}
