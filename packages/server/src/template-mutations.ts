import { checkAttributeValue, checkRetag, layoutStyles, RETAG_TARGETS, templateAttributeName, updateClassString, type JSXMutation, type RetagSurroundings } from '@srivarsank/ast-writer';
import { assertTransitionResult, checkTransitionName, clampShapeCount, clampShapeInner, clearNullTransitionName, computeNodeHash, detectTemplateJsAnimation, isOptionalCompilerError, mutationVariants, nameSetters, polygonPoints, skipBraceExpr, transitionNameOf, type JsAnimationDetection, type TailwindTheme } from '@srivarsank/core';
import { acceptVue, listVueSpans, readVueAttribute, readVueClass, readVueTag, renameVueTag, updateVueSFCAttribute, updateVueSFCClass, updateVueSFCStyle, updateVueSFCText } from '@srivarsank/adapter-vue';
import { assertAstroTemplate, listAstroSpans, readAstroAttributeAt, readAstroClassAt, readAstroTagAt, renameAstroTagAt, setAstroAttributeAt, setAstroClassAt, setAstroStyleAt, setAstroTextAt } from '@srivarsank/adapter-astro';
import { acceptSvelte, listSvelteSpans, readSvelteAttributeAt, readSvelteClassAt, readSvelteTagAt, renameSvelteTagAt, setSvelteAttributeAt, setSvelteClassAt, setSvelteStyleAt, setSvelteTextAt } from '@srivarsank/adapter-svelte';
import { alignSpans, applyTemplateStructure, type TemplateSpan } from './template-structure.js';

type Edit = Pick<JSXMutation, 'line' | 'column' | 'hash' | 'breakpoint' | 'pseudoState' | 'authoringRepresentation' | 'change'>;
type Remap = { oldLine: number; oldColumn: number; oldHash: string; newHash: string; newCoordinates: { line: number; column: number } };
type Point = { line: number; column: number };

/** How one template language finds an element by the position of its opening tag and rewrites it. */
interface TemplateWriter {
  label: string;
  spans(code: string): TemplateSpan[];
  accept(code: string): void;
  readClass(code: string, line: number, column: number): string | null;
  setClass(code: string, line: number, column: number, classes: string): string;
  setStyle(code: string, line: number, column: number, styles: Record<string, string>): string;
  setText(code: string, line: number, column: number, text: string): string;
  readAttribute(code: string, line: number, column: number, name: string): string | true | null;
  setAttribute(code: string, line: number, column: number, name: string, value: string | true | null): string;
  readTag(code: string, line: number, column: number): Omit<RetagSurroundings, 'attribute'> & { name: string };
  renameTag(code: string, line: number, column: number, to: string): string;
}

const vueId = (line: number, column: number) => `vue:${line}:${column}`;
const writerFactories: Record<string, (file: string) => TemplateWriter> = {
  '.vue': file => ({ label: 'Vue',
    spans: code => listVueSpans(code, file),
    accept: code => acceptVue(code, file),
    readClass: (code, line, column) => readVueClass(code, vueId(line, column), file),
    setClass: (code, line, column, classes) => updateVueSFCClass(code, vueId(line, column), classes, file),
    setStyle: (code, line, column, styles) => updateVueSFCStyle(code, vueId(line, column), styles, file),
    setText: (code, line, column, text) => updateVueSFCText(code, vueId(line, column), text, file),
    readAttribute: (code, line, column, name) => readVueAttribute(code, vueId(line, column), name, file),
    setAttribute: (code, line, column, name, value) => updateVueSFCAttribute(code, vueId(line, column), name, value, file),
    readTag: (code, line, column) => readVueTag(code, vueId(line, column), file),
    renameTag: (code, line, column, to) => renameVueTag(code, vueId(line, column), to, file) }),
  '.svelte': file => ({ label: 'Svelte',
    spans: code => listSvelteSpans(code, file),
    accept: code => acceptSvelte(code, file),
    readClass: (code, line, column) => readSvelteClassAt(code, line, column, file),
    setClass: (code, line, column, classes) => setSvelteClassAt(code, line, column, classes, file),
    setStyle: (code, line, column, styles) => setSvelteStyleAt(code, line, column, styles, file),
    setText: (code, line, column, text) => setSvelteTextAt(code, line, column, text, file),
    readAttribute: (code, line, column, name) => readSvelteAttributeAt(code, line, column, name, file),
    setAttribute: (code, line, column, name, value) => setSvelteAttributeAt(code, line, column, name, value, file),
    readTag: (code, line, column) => readSvelteTagAt(code, line, column, file),
    renameTag: (code, line, column, to) => renameSvelteTagAt(code, line, column, to, file) }),
  '.astro': () => ({ label: 'Astro', spans: listAstroSpans, accept: assertAstroTemplate, readClass: readAstroClassAt,
    setClass: setAstroClassAt, setStyle: setAstroStyleAt, setText: setAstroTextAt,
    readAttribute: readAstroAttributeAt, setAttribute: setAstroAttributeAt, readTag: readAstroTagAt, renameTag: renameAstroTagAt }),
  // Plain HTML uses the same tag scanner; it has no expressions, so braces in text are literal.
  '.html': () => ({ label: 'HTML',
    spans: code => listAstroSpans(code, false),
    accept: code => assertAstroTemplate(code, false),
    readClass: (code, line, column) => readAstroClassAt(code, line, column, false),
    setClass: (code, line, column, classes) => setAstroClassAt(code, line, column, classes, false),
    setStyle: (code, line, column, styles) => setAstroStyleAt(code, line, column, styles, false),
    setText: (code, line, column, text) => setAstroTextAt(code, line, column, text, true, false),
    readAttribute: (code, line, column, name) => readAstroAttributeAt(code, line, column, name, false),
    setAttribute: (code, line, column, name, value) => setAstroAttributeAt(code, line, column, name, value, false),
    readTag: (code, line, column) => readAstroTagAt(code, line, column, false),
    renameTag: (code, line, column, to) => renameAstroTagAt(code, line, column, to, false) }),
};

function writerFor(file: string): TemplateWriter | undefined {
  const extension = Object.keys(writerFactories).find(item => file.toLowerCase().endsWith(item));
  return extension ? writerFactories[extension](file) : undefined;
}

/** Whether edits to this file go through a template writer instead of the JSX writer. */
export function isTemplateFile(file: string): boolean {
  return !!writerFor(file);
}

/** Every element of a template that has a known end. */
export function listTemplateSpans(file: string, code: string): TemplateSpan[] {
  return writerFor(file)!.spans(code).filter(span => span.whole !== false);
}

/** Blank `{#...}`, `{/...}`, `{:...}`, and `{@...}` Svelte block delimiters while keeping every offset and newline intact. */
function maskSvelteBlocks(code: string): string {
  const blank = (segment: string) => segment.replace(/[^\r\n]/g, ' ');
  const out: string[] = [];
  let cursor = 0;
  let i = 0;
  const blankRange = (from: number, to: number) => {
    if (from > cursor) out.push(code.slice(cursor, from));
    out.push(blank(code.slice(from, to)));
    cursor = to;
  };
  while (i < code.length) {
    if (code.startsWith('<!--', i)) {
      const close = code.indexOf('-->', i + 4);
      i = close < 0 ? code.length : close + 3;
      continue;
    }
    if (code[i] === '<' && /[a-zA-Z]/.test(code[i + 1] ?? '')) {
      const rawMatch = /^<(script|style|textarea|title)(?=[\s/>])/i.exec(code.slice(i, i + 20));
      let j = i + 2;
      let quote = '';
      let selfClosing = false;
      while (j < code.length) {
        const ch = code[j];
        if (quote) {
          if (ch === quote) quote = '';
          j++;
          continue;
        }
        if (ch === '{') {
          const end = skipBraceExpr(code, j);
          j = end < 0 ? code.length : end;
          continue;
        }
        if (ch === '"' || ch === "'") { quote = ch; j++; continue; }
        if (ch === '>') {
          selfClosing = code[j - 1] === '/';
          j++;
          break;
        }
        j++;
      }
      if (rawMatch && !selfClosing) {
        const closeRe = new RegExp(`</${rawMatch[1]}\\s*>`, 'gi');
        closeRe.lastIndex = j;
        const closeMatch = closeRe.exec(code);
        i = closeMatch ? closeMatch.index + closeMatch[0].length : code.length;
        continue;
      }
      i = j;
      continue;
    }
    if (code[i] === '{') {
      let sigilIdx = i + 1;
      while (sigilIdx < code.length && /\s/.test(code[sigilIdx])) sigilIdx++;
      const sigil = code[sigilIdx];
      if (sigil === '/') {
        const kwMatch = /^\/(?:if|each|await|key|snippet)(?=[\s}])/.exec(code.slice(sigilIdx, sigilIdx + 12));
        if (kwMatch) {
          let end = sigilIdx + kwMatch[0].length;
          while (end < code.length && /\s/.test(code[end])) end++;
          if (code[end] === '}') {
            blankRange(i, end + 1);
            i = end + 1;
            continue;
          }
        }
      }
      if (
        (sigil === '#' && /^#(?:if|each|await|key|snippet)(?![a-zA-Z0-9_$])/.test(code.slice(sigilIdx, sigilIdx + 12)))
        || (sigil === ':' && /^:(?:else|then|catch)(?![a-zA-Z0-9_$])/.test(code.slice(sigilIdx, sigilIdx + 12)))
        || (sigil === '@' && /^@(?:html|debug|const|render|attach)(?![a-zA-Z0-9_$])/.test(code.slice(sigilIdx, sigilIdx + 12)))
      ) {
        const end = skipBraceExpr(code, i);
        const to = end < 0 ? code.length : end;
        blankRange(i, to);
        i = to;
        continue;
      }
      // Skip ordinary `{...}` interpolations intact so strings like `{"{@ literal"}` or regexes like `{/[}]/}` stay untouched.
      const exprEnd = skipBraceExpr(code, i);
      if (exprEnd > i) {
        i = exprEnd;
        continue;
      }
    }
    i++;
  }
  if (cursor < code.length) out.push(code.slice(cursor));
  return out.join('');
}

/** Find the exact source byte span for an element in a Vue, Svelte, Astro, or HTML template. */
export function findTemplateElementRange(
  file: string,
  code: string,
  line: number,
  column: number,
): { start: number; end: number; whole: boolean; readOnlyReason?: string } | null {
  const writer = writerFor(file);
  if (!writer) return null;
  try {
    const span = writer.spans(code).find(item => item.line === line && item.column === column);
    return span ? { start: span.start, end: span.end, whole: span.whole !== false } : null;
  } catch (err) {
    if (isOptionalCompilerError(err)) {
      // Svelte 4 / missing svelte/compiler still supports read-only markup inspection while refusing writes.
      if (file.toLowerCase().endsWith('.svelte')) {
        try {
          const masked = maskSvelteBlocks(code);
          const fallbackSpan = listAstroSpans(masked, true).find(item => item.line === line && item.column === column);
          if (fallbackSpan) {
            return { start: fallbackSpan.start, end: fallbackSpan.end, whole: fallbackSpan.whole !== false, readOnlyReason: err.message };
          }
        } catch {
          // Fall through to surface the optional compiler prerequisite error.
        }
      }
      throw err;
    }
    return null;
  }
}

/** Inspect a template element's authored class attribute and check for JS animation directives/hooks. */
export function inspectTemplateAnimation(
  file: string,
  code: string,
  line: number,
  column: number,
): { className: string | null; jsAnimation: JsAnimationDetection | null } {
  const writer = writerFor(file);
  if (!writer) throw new Error('UNSUPPORTED_OPERATION: Glide cannot inspect animations in this file type.');
  const span = writer.spans(code).find(item => item.line === line && item.column === column);
  if (!span) throw new Error(`NODE_NOT_FOUND: No template element exists at ${line}:${column}.`);
  let end = span.start;
  let quote = '';
  for (let i = span.start; i < code.length; i++) {
    const ch = code[i];
    if (quote) { if (ch === '\\') { i++; continue; } if (ch === quote) quote = ''; continue; }
    if (ch === '"' || ch === "'" || ch === '`') { quote = ch; continue; }
    if (ch === '>') { end = i + 1; break; }
  }
  const openingTag = code.slice(span.start, end);
  const className = writer.readClass(code, line, column);
  const idAttr = writer.readAttribute(code, line, column, 'id');
  const refAttr = writer.readAttribute(code, line, column, 'ref');
  const jsAnimation = detectTemplateJsAnimation(openingTag, code, {
    id: typeof idAttr === 'string' ? idAttr : null,
    ref: typeof refAttr === 'string' ? refAttr : null,
  });
  return { className, jsAnimation };
}

/** Add, change or remove one attribute with the same rules as JSX (props.ts), with names as HTML spells them. */
function writeAttribute(writer: TemplateWriter, code: string, line: number, column: number, property: unknown, raw: unknown, getSpans?: () => TemplateSpan[]): string {
  const name = templateAttributeName(String(property ?? ''));
  if (!name) throw new Error(`UNSUPPORTED_OPERATION: ${property} is not an attribute the editor can set. Edit it in source.`);
  let value = checkAttributeValue(name, raw);
  if (name === 'data-sides' && typeof value === 'string') value = String(clampShapeCount(value, 3));
  if (name === 'data-inner' && typeof value === 'string') value = String(clampShapeInner(value));
  if (name === 'id' && typeof value === 'string') {
    const duplicate = (getSpans ? getSpans() : writer.spans(code)).filter(span => span.editable !== false).some(pos => {
      if (pos.line === line && pos.column === column) return false;
      try {
        return writer.readAttribute(code, pos.line, pos.column, 'id') === value;
      } catch {
        return false;
      }
    });
    if (duplicate) throw new Error(`INVALID_PROP: The id "${value}" is already used in this file.`);
  }
  code = writer.setAttribute(code, line, column, name, value);
  // One attribute edit redraws the polygon. points is computed, so it does not go through the allowlist.
  if ((name === 'data-sides' || name === 'data-inner') && value !== null && writer.readTag(code, line, column).name.toLowerCase() === 'polygon') {
    const read = (key: string) => writer.readAttribute(code, line, column, key);
    const width = read('data-width');
    const height = read('data-height');
    const sides = read('data-sides');
    const inner = read('data-inner');
    if (typeof width === 'string' && typeof height === 'string' && typeof sides === 'string') {
      const points = polygonPoints(Number(width), Number(height), Number(sides), typeof inner === 'string' ? Number(inner) : undefined);
      code = writer.setAttribute(code, line, column, 'points', points);
    }
  }
  // A new tab must not get a handle on this page.
  if (name === 'target' && value === '_blank') {
    const rel = writer.readAttribute(code, line, column, 'rel');
    const tokens = typeof rel === 'string' ? rel.split(/\s+/).filter(Boolean) : [];
    code = writer.setAttribute(code, line, column, 'rel', [...new Set([...tokens, 'noopener', 'noreferrer'])].join(' '));
  }
  return code;
}

/** Apply class, style, layout, text, attribute, retag, insert, delete and move edits to a Vue, Svelte, Astro or HTML template. */
export function transformTemplateBatch(file: string, source: string, edits: Edit[], theme: TailwindTheme): { code: string; removed: Point[]; created: Point[]; remaps: Remap[] } {
  const writer = writerFor(file);
  if (!writer) throw new Error('UNSUPPORTED_OPERATION: Glide cannot save edits to this file type yet. Edit it in source.');
  for (const edit of edits) {
    const target = edit.change?.classTarget;
    if (edit.change?.variant || (target && target.kind !== 'element')) {
      throw new Error(target?.kind === 'cva-base'
        ? 'UNSUPPORTED_OPERATION: Base edits need a JSX cva className.'
        : 'UNSUPPORTED_OPERATION: Variant edits need a JSX cva className.');
    }
  }
  const structural = new Set(['delete', 'insert', 'reorder', 'reparent']);
  if (edits.some(edit => structural.has(edit.change.type))) {
    if (edits.length !== 1) throw new Error('UNSUPPORTED_OPERATION: A structural action must have its own transaction.');
    const edit = edits[0];
    const before = writer.spans(source);
    const targetSpan = before.find(item => item.line === edit.line && item.column === edit.column);
    if (targetSpan && edit.hash && edit.hash !== 'nohash' && computeNodeHash(source.slice(targetSpan.start, targetSpan.end)) !== edit.hash) {
      throw new Error('STALE_NODE: Reference is stale. Read the file again.');
    }
    const applied = applyTemplateStructure(source, before, edit.line, edit.column, edit.change, theme);
    writer.accept(applied.code);
    const aligned = alignSpans(before, writer.spans(applied.code), applied);
    const point = (span: Point) => ({ line: span.line, column: span.column });
    return {
      code: applied.code,
      removed: aligned.removed.map(point),
      created: aligned.created.map(point),
      remaps: aligned.remaps.map(item => ({
        oldLine: item.old.line,
        oldColumn: item.old.column,
        oldHash: computeNodeHash(source.slice(item.old.start, item.old.end)),
        newHash: computeNodeHash(applied.code.slice(item.next.start, item.next.end)),
        newCoordinates: point(item.next),
      })),
    };
  }
  const beforeSpans = writer.spans(source);
  const before = beforeSpans.filter(span => span.editable !== false);
  const beforeSpanByPos = new Map(beforeSpans.map(span => [`${span.line}:${span.column}`, span]));
  for (const edit of edits) {
    if (!edit.hash || edit.hash === 'nohash') continue;
    const span = beforeSpanByPos.get(`${edit.line}:${edit.column}`);
    if (span && computeNodeHash(source.slice(span.start, span.end)) !== edit.hash) {
      throw new Error('STALE_NODE: Reference is stale. Read the file again.');
    }
  }
  let code = source;
  let spanCache: { code: string; spans: TemplateSpan[] } = { code: source, spans: beforeSpans };
  const currentSpans = () => spanCache.code === code ? spanCache.spans : (spanCache = { code, spans: writer.spans(code) }).spans;
  for (const edit of edits) checkTransitionName(transitionNameOf(edit.change) ?? '');
  // The last name each element is given, and its opening tag when that clears it. Read right after its own
  // edits: the loop runs from the end of the file, so nothing before the element has moved yet.
  const names: string[] = [];
  const cleared = new Map<string, string>();
  // Later positions first: an edit never moves a target that is still to come.
  const ordered = [...edits].sort((a, b) => b.line - a.line || b.column - a.column);
  for (const edit of ordered) {
    const { line, column, change: raw } = edit;
    const change = {
      ...clearNullTransitionName(raw),
      breakpoint: edit.breakpoint ?? raw.breakpoint,
      pseudoState: edit.pseudoState ?? raw.pseudoState,
      authoringRepresentation: edit.authoringRepresentation ?? raw.authoringRepresentation,
    };
    if (!currentSpans().some(at => at.editable !== false && at.line === line && at.column === column)) throw new Error(`NODE_NOT_FOUND: No template element exists at ${line}:${column}.`);
    const scoped = mutationVariants(change, [...theme.breakpoints.keys()]).length > 0;
    const clearsName = (values: Record<string, unknown>) => Object.prototype.hasOwnProperty.call(values, 'viewTransitionName') && (values.viewTransitionName == null || values.viewTransitionName === '');
    const opening = () => {
      const span = currentSpans().find(item => item.line === line && item.column === column);
      if (!span) return '';
      let end = span.start;
      let quote = '';
      for (let i = span.start; i < code.length; i++) {
        const ch = code[i];
        if (quote) { if (ch === '\\') { i++; continue; } if (ch === quote) quote = ''; continue; }
        if (ch === '"' || ch === "'" || ch === '`') { quote = ch; continue; }
        if (ch === '>') { end = i + 1; break; }
      }
      return code.slice(span.start, end);
    };
    const tailwind = (values: Record<string, unknown>) => {
      const current = writer.readClass(code, line, column) ?? '';
      let classes = current;
      for (const [property, value] of Object.entries(values)) {
        classes = updateClassString(classes, property, value, change.breakpoint, change.pseudoState, theme, change.tokens?.[property] || change.token);
      }
      if (classes !== current) code = writer.setClass(code, line, column, classes);
      // A class clear must also drop an inline name. Do not add style="" when there was none.
      if (clearsName(values) && /view-transition-name\s*:|viewTransitionName/.test(nameSetters(opening()))) {
        code = writer.setStyle(code, line, column, { viewTransitionName: '' });
      }
    };
    const inline = (values: Record<string, unknown>) => {
      if (scoped) throw new Error('UNSUPPORTED_OPERATION: Scoped styles require Tailwind authoring.');
      const tag = opening();
      const clearing = clearsName(values);
      const onlyClear = clearing && Object.keys(values).every(key => key === 'viewTransitionName');
      const styleValues = Object.fromEntries(Object.entries(values).map(([key, value]) => [key, value == null ? '' : String(value)]));
      // A class-only name has no style attribute. Clearing it must not add style="". Attribute names ignore case.
      if (!onlyClear || writer.readAttribute(code, line, column, 'style') !== null) {
        code = writer.setStyle(code, line, column, styleValues);
      }
      if (!clearing || !tag.includes('[view-transition-name:')) return;
      const current = writer.readClass(code, line, column) ?? '';
      const classes = updateClassString(current, 'viewTransitionName', '', change.breakpoint, change.pseudoState, theme);
      if (classes !== current) code = writer.setClass(code, line, column, classes);
    };
    const values = change.value && typeof change.value === 'object' && !Array.isArray(change.value) ? change.value : null;
    switch (change.type) {
      case 'class':
        if (!change.property) throw new Error('INVALID_OPERATION: Class edits need a property.');
        (change.authoringRepresentation === 'inline' ? inline : tailwind)({ [change.property]: change.value });
        break;
      case 'multi-class':
        if (!values) throw new Error('INVALID_OPERATION: Expected class properties.');
        (change.authoringRepresentation === 'inline' ? inline : tailwind)(values);
        break;
      case 'style':
        if (!values) throw new Error('INVALID_OPERATION: Expected style properties.');
        (change.authoringRepresentation === 'tailwind' ? tailwind : inline)(values);
        break;
      case 'layout': {
        const styles = layoutStyles(change.value, change.layoutPosition);
        (change.authoringRepresentation === 'tailwind' ? tailwind : inline)(styles);
        break;
      }
      case 'text':
        if (typeof change.value !== 'string') throw new Error('INVALID_OPERATION: Text must be a string.');
        code = writer.setText(code, line, column, change.value);
        break;
      case 'attribute':
        code = writeAttribute(writer, code, line, column, change.property, change.value, currentSpans);
        break;
      case 'retag': {
        // The JSX rules (structure.ts): check the tag, set the attributes, then check validity and rename.
        const from = writer.readTag(code, line, column).name, to = String(change.tagName ?? '');
        if (!/^[a-z]/.test(from)) throw new Error('UNSUPPORTED_OPERATION: Only HTML elements can change their tag; a component decides what it renders.');
        if (!RETAG_TARGETS.has(to)) throw new Error(`UNSUPPORTED_OPERATION: <${to}> is not a tag the editor can switch to.`);
        const attributes = change.attributes && typeof change.attributes === 'object' ? change.attributes : {};
        const entries = Object.entries(attributes);
        const orderedAttrs = [
          ...entries.filter(([name, value]) => !(name.toLowerCase() === 'target' && value === '_blank')),
          ...entries.filter(([name, value]) => name.toLowerCase() === 'target' && value === '_blank'),
        ];
        for (const [name, value] of orderedAttrs) code = writeAttribute(writer, code, line, column, name, value, currentSpans);
        if (entries.some(([name]) => name.toLowerCase() === 'rel')
          && !entries.some(([name, value]) => name.toLowerCase() === 'target' && value === '_blank')
          && writer.readAttribute(code, line, column, 'target') === '_blank') {
          code = writeAttribute(writer, code, line, column, 'target', '_blank', currentSpans);
        }
        if (from === to) break;
        checkRetag(from, to, { ...writer.readTag(code, line, column), attribute: name => writer.readAttribute(code, line, column, name) });
        // A button inside a form submits it unless it says otherwise.
        if (to === 'button' && writer.readAttribute(code, line, column, 'type') === null) code = writer.setAttribute(code, line, column, 'type', 'button');
        code = writer.renameTag(code, line, column, to);
        break;
      }
      default:
        throw new Error(`UNSUPPORTED_OPERATION: ${writer.label} templates do not support "${change.type}" edits yet. Edit this in source.`);
    }
    const name = transitionNameOf(change);
    if (name !== null) {
      names.push(name);
      cleared.delete(line + ':' + column);
      if (name === '') cleared.set(line + ':' + column, opening());
    }
  }
  assertTransitionResult(code, names, cleared.values());
  const afterSpans = currentSpans();
  const after = afterSpans.filter(span => span.editable !== false);
  if (after.length !== before.length) throw new Error('INVALID_OUTPUT: The template structure changed unexpectedly.');
  const afterSpanByPos = new Map(afterSpans.map(span => [`${span.line}:${span.column}`, span]));
  return { code, removed: [], created: [], remaps: before.map((node, index) => {
    const next = after[index];
    const oldSpan = beforeSpanByPos.get(`${node.line}:${node.column}`);
    const newSpan = afterSpanByPos.get(`${next.line}:${next.column}`);
    return {
      oldLine: node.line,
      oldColumn: node.column,
      oldHash: oldSpan ? computeNodeHash(source.slice(oldSpan.start, oldSpan.end)) : '00000000',
      newHash: newSpan ? computeNodeHash(code.slice(newSpan.start, newSpan.end)) : '00000000',
      newCoordinates: { line: next.line, column: next.column },
    };
  }) };
}
