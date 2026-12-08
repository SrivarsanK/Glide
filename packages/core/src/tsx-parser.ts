import { parse as babelParse, parseExpression as babelParseExpression, type ParserPlugin } from '@babel/parser';

const TS_PARSER_PLUGINS: ParserPlugin[] = [
  'typescript',
  'decorators-legacy',
  'decoratorAutoAccessors',
  'explicitResourceManagement',
  'importAttributes',
  'deprecatedImportAssert',
  'topLevelAwait',
  'classProperties',
  'classPrivateProperties',
  'classPrivateMethods',
  'classStaticBlock',
  'numericSeparator',
  'optionalChaining',
  'nullishCoalescingOperator',
  'objectRestSpread',
  'optionalCatchBinding',
  'dynamicImport',
  'importMeta',
  'exportDefaultFrom',
  'exportNamespaceFrom',
  'asyncGenerators',
  'bigInt',
];

const TSX_PARSER_PLUGINS: ParserPlugin[] = ['jsx', ...TS_PARSER_PLUGINS];

/** Parse TypeScript/TSX source with the single canonical Babel dialect used across Glide. */
export function parseTSX(code: string, options: { tokens?: boolean; jsx?: boolean } = {}) {
  return babelParse(code, {
    sourceType: 'module',
    allowImportExportEverywhere: true,
    allowReturnOutsideFunction: true,
    ...(options.tokens ? { tokens: true } : {}),
    plugins: options.jsx === false ? TS_PARSER_PLUGINS : TSX_PARSER_PLUGINS,
  });
}

/** Parse a standalone TypeScript/JSX expression (for insert-markup validation). */
export function parseTSXExpression(code: string) {
  return babelParseExpression(code, { plugins: TSX_PARSER_PLUGINS });
}
