import { createHash } from 'node:crypto';
import * as t from '@babel/types';
import { parseTSX, sourceKind, type ExternalSymbolResolver, type JsAnimationDetection, type SourceProps, type TailwindTheme } from '@srivarsank/core';
import { inspectJSXAnimation, inspectJSXProps, transformJSXTransaction, type JSXMutation } from '@srivarsank/ast-writer';
import { findTemplateElementRange, inspectTemplateAnimation, listTemplateSpans, transformTemplateBatch } from './template-mutations.js';

/** An element, or a JSX fragment, at its place in the text. Line and column are counted from one. */
export interface ElementRecord {
  line: number;
  column: number;
  start: number;
  end: number;
  /** False when a template element has no closing tag that Glide can find. */
  whole: boolean;
  fragment?: boolean;
  /** Where the elements directly inside it start. Only JSX tells. */
  children?: number[];
}

export type DocumentEdit = Pick<JSXMutation, 'line' | 'column' | 'hash' | 'breakpoint' | 'pseudoState' | 'authoringRepresentation' | 'change'>;
type Point = { line: number; column: number };

export interface EditResult {
  code: string;
  created: Point[];
  removed: Point[];
  /** Where every other element was, and where it is now. */
  remaps: { oldLine: number; oldColumn: number; oldHash: string; newHash: string; newCoordinates: Point }[];
}

/**
 * One version of a source file. Every format that Glide edits has one, so only this file knows how they differ.
 * It never changes: an edit gives the new text and leaves the document as it is.
 */
export interface SourceDocument {
  readonly file: string;
  readonly code: string;
  readonly digest: string;
  /** Every element, from the top of the file. Throws when the text does not parse, and is empty for a file without markup. */
  elements(): readonly ElementRecord[];
  /** The element that starts here. It has a reason when Glide can show it but not edit it. */
  element(line: number, column: number): ElementRecord & { readOnlyReason?: string } | null;
  inspectProps(line: number, column: number): SourceProps;
  inspectAnimation(line: number, column: number): { className: string | null; dynamicClassName?: boolean; jsAnimation: JsAnimationDetection | null };
  applyBatch(edits: DocumentEdit[], options: { theme: TailwindTheme }): EditResult;
}

/** What one save writes to one file. The resolver finds classes that the file imports. */
export interface DocumentBatch {
  document: SourceDocument;
  edits: DocumentEdit[];
  resolveExternalSymbol?: ExternalSymbolResolver;
}

export const NO_PROPS = 'UNSUPPORTED_ADAPTER: Property editing currently requires JSX or TSX.';
const KEPT_DOCUMENTS = 32;
const documents = new Map<string, SourceDocument>();

export function contentDigest(content: string): string {
  return createHash('sha256').update(content).digest('hex');
}

/** The document of a file with this text. The last one of each file is kept, so that its elements are read once. */
export function openDocument(file: string, code: string): SourceDocument {
  const kept = documents.get(file);
  documents.delete(file);
  const document = kept?.code === code ? kept : createDocument(file, code);
  documents.set(file, document);
  if (documents.size > KEPT_DOCUMENTS) documents.delete(documents.keys().next().value!);
  return document;
}

/** Write edits to several files at once. JSX files go together, because one can change a class that another one defines. */
export function applyDocuments(batches: DocumentBatch[], options: { theme: TailwindTheme }) {
  const templates = new Map(batches.filter(isTemplate).map(batch => [batch, batch.document.applyBatch(batch.edits, options)]));
  const scripts = batches.filter(batch => !isTemplate(batch));
  const { files, ...others } = transformJSXTransaction(scripts.map(({ document, edits, resolveExternalSymbol }) => ({
    filePath: document.file, source: document.code, operations: edits, resolveExternalSymbol,
  })), options);
  return { files: batches.map((batch): EditResult => templates.get(batch) ?? files[scripts.indexOf(batch)]), ...others };
}

const isTemplate = ({ document }: DocumentBatch) => sourceKind(document.file) === 'template';

type Format = Omit<SourceDocument, 'file' | 'code' | 'digest' | 'elements'>;

function createDocument(file: string, code: string): SourceDocument {
  const template = sourceKind(file) === 'template';
  let digest: string | undefined, known: ElementRecord[] | undefined;
  const elements = () => known ??= template ? templateElements(file, code) : scriptElements(file, code);
  return {
    file, code, elements,
    get digest() { return digest ??= contentDigest(code); },
    ...(template ? templateFormat(file, code) : scriptFormat(file, code, elements)),
  };
}

/** The elements of JSX and TSX. A plain script has none. */
function scriptElements(file: string, code: string): ElementRecord[] {
  const found: ElementRecord[] = [];
  if (sourceKind(file) !== 'jsx') return found;
  t.traverseFast(parseTSX(code, { filePath: file }), node => {
    if (!t.isJSXElement(node) && !t.isJSXFragment(node)) return;
    const { line, column } = node.loc!.start;
    found.push({
      line, column: column + 1, start: node.start!, end: node.end!, whole: true, fragment: t.isJSXFragment(node),
      children: node.children.flatMap(child => t.isJSXElement(child) ? [child.start!] : []),
    });
  });
  return found;
}

function scriptFormat(file: string, code: string, elements: () => ElementRecord[]): Format {
  return {
    element: (line, column) => elements().find(item => !item.fragment && item.line === line && item.column === column) ?? null,
    inspectProps: (line, column) => {
      if (sourceKind(file) !== 'jsx') throw new Error(NO_PROPS);
      return inspectJSXProps(code, line, column, file);
    },
    inspectAnimation: (line, column) => inspectJSXAnimation(code, line, column, file),
    applyBatch: (edits, { theme }) => transformJSXTransaction([{ filePath: file, source: code, operations: edits }], { theme }).files[0],
  };
}

/** The elements of Vue, Svelte, Astro and HTML. */
function templateElements(file: string, code: string): ElementRecord[] {
  return listTemplateSpans(file, code).map(({ line, column, start, end, whole }) => ({ line, column, start, end, whole: whole !== false }));
}

function templateFormat(file: string, code: string): Format {
  return {
    element: (line, column) => { const range = findTemplateElementRange(file, code, line, column); return range && { line, column, ...range }; },
    inspectProps: () => { throw new Error(NO_PROPS); },
    inspectAnimation: (line, column) => inspectTemplateAnimation(file, code, line, column),
    applyBatch: (edits, { theme }) => transformTemplateBatch(file, code, edits, theme),
  };
}
