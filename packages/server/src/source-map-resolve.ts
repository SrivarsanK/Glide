import * as fs from 'node:fs';
import * as path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { AnyMap, originalPositionFor } from '@jridgewell/trace-mapping';
import type { ProjectPaths } from './project-paths.js';

const FRAME_LIMIT = 8;
const TEXT_LIMIT = 2048;
const POSITION_LIMIT = 1_000_000;
const MODULE_LIMIT = 2_000_000;

export interface StackFrame {
  url: string;
  line: number;
  column: number;
}

export interface ResolvedSource {
  file: string;
  line: number;
  column: number;
  /** The mapped file's `sourcesContent`, or null when the map has none. */
  sourcesContent: string | null;
}

function extractV8ParenLocation(trimmed: string): string | null {
  if (!/^\s*at\s+/.test(trimmed) || !trimmed.endsWith(')')) return null;
  let depth = 0;
  for (let i = trimmed.length - 1; i >= 0; i--) {
    const ch = trimmed[i];
    if (ch === ')') depth++;
    else if (ch === '(') {
      if (--depth === 0) return trimmed.slice(i + 1, -1).trim();
    }
  }
  return null;
}

/**
 * A V8 `at name (url:line:col)` frame, Firefox/Safari `name@url:line:col`, or the bare `url:line:col` form.
 * Column stays 1-based.
 */
export function parseStackFrame(frame: string): StackFrame | null {
  if (typeof frame !== 'string' || !frame.trim()) return null;
  const trimmed = frame.trim().slice(0, TEXT_LIMIT);
  let location: string;
  if (/^\s*at\s+/.test(trimmed)) {
    location = extractV8ParenLocation(trimmed) ?? trimmed.replace(/^\s*at\s+(?:async\s+)?/, '').trim();
  } else {
    const schemeIdx = trimmed.indexOf('://');
    const atIdx = schemeIdx > 0 ? trimmed.lastIndexOf('@', schemeIdx - 1) : -1;
    location = (atIdx >= 0 ? trimmed.slice(atIdx + 1) : trimmed).trim();
  }
  const match = /:(\d+):(\d+)\s*$/.exec(location);
  if (!match) return null;
  const line = Number(match[1]);
  const column = Number(match[2]);
  if (!usablePosition(line) || !usablePosition(column)) return null;
  const url = location.slice(0, match.index).split('?')[0];
  if (!url || url.length > TEXT_LIMIT) return null;
  return { url, line, column };
}

function boundStackFrames(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  const frames: string[] = [];
  for (const item of value) {
    if (typeof item !== 'string' || !item.trim()) continue;
    frames.push(item.slice(0, TEXT_LIMIT));
    if (frames.length === FRAME_LIMIT) break;
  }
  return frames;
}

function boundDebugSource(fileName: unknown, lineNumber: unknown, columnNumber: unknown): { fileName: string; lineNumber: number; columnNumber: number } | null {
  if (typeof fileName !== 'string' || !fileName.trim()) return null;
  if (!usablePosition(lineNumber) || !usablePosition(columnNumber)) return null;
  return { fileName: fileName.slice(0, TEXT_LIMIT), lineNumber, columnNumber };
}

function usablePosition(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= 1 && value <= POSITION_LIMIT;
}

/** The module a frame names, or null when the URL is not one this resolver may read. */
export function frameModuleUrl(frameUrl: string, root: string): string | null {
  const bare = frameUrl.split('?')[0];
  if (bare.startsWith('http://') || bare.startsWith('https://')) {
    let parsed: URL;
    try { parsed = new URL(bare); } catch { return null; }
    if (parsed.username || parsed.password || (parsed.hostname !== '127.0.0.1' && parsed.hostname !== 'localhost')) return null;
    return parsed.href;
  }
  if (bare.startsWith('webpack-internal://')) return bare;
  const prefix = 'about://React/Server/';
  if (!bare.startsWith(prefix)) return null;
  let inner = '';
  try { inner = decodeURIComponent(bare.slice(prefix.length)).split('?')[0]; } catch { return null; }
  if (inner.startsWith('webpack-internal://')) return inner;
  const resolved = path.resolve(inner);
  const nextRoot = path.join(root, '.next');
  const relative = path.relative(nextRoot, resolved);
  if (!relative || relative.startsWith('..') || path.isAbsolute(relative)) return null;
  return pathToFileURL(resolved).href;
}

async function mapText(moduleText: string, moduleUrl: string, load: (url: string) => string | null | Promise<string | null>): Promise<string | null> {
  const marks = [...moduleText.matchAll(/[#@]\s*sourceMappingURL=([^\s"'\\]+)/g)];
  if (!marks.length) return null;
  const spec = marks[marks.length - 1][1];
  if (spec.startsWith('data:')) {
    const comma = spec.indexOf(',');
    if (comma < 0) return null;
    const meta = spec.slice(0, comma);
    const data = spec.slice(comma + 1);
    try {
      return meta.includes('base64') ? Buffer.from(data, 'base64').toString('utf8') : decodeURIComponent(data);
    } catch { return null; }
  }
  let mapUrl = '';
  if (moduleUrl.startsWith('http://') || moduleUrl.startsWith('https://')) {
    try {
      const resolved = new URL(spec, moduleUrl);
      if (resolved.origin !== new URL(moduleUrl).origin) return null;
      mapUrl = resolved.href;
    } catch { return null; }
  } else if (moduleUrl.startsWith('file:')) {
    try { mapUrl = pathToFileURL(path.join(path.dirname(fileURLToPath(moduleUrl)), spec)).href; } catch { return null; }
  } else return null;
  const text = await load(mapUrl);
  return typeof text === 'string' ? text : null;
}

function mappedContent(map: unknown, source: string): string | null {
  const record = map as { sections?: { map?: unknown }[] };
  const maps = Array.isArray(record?.sections) ? record.sections.map(section => section?.map) : [map];
  for (const item of maps) {
    const entry = item as { sources?: unknown; sourcesContent?: unknown } | null;
    if (!entry || !Array.isArray(entry.sources) || !Array.isArray(entry.sourcesContent)) continue;
    const index = entry.sources.indexOf(source);
    if (index >= 0 && typeof entry.sourcesContent[index] === 'string') return entry.sourcesContent[index];
  }
  return null;
}

/** Trace a 1-based stack position. The returned column is 1-based and was the `<` when the map was exact. */
async function traceModulePosition(moduleText: string, line: number, column: number, moduleUrl: string, load: (url: string) => string | null | Promise<string | null>): Promise<{ source: string; line: number; column: number; sourcesContent: string | null } | null> {
  if (!usablePosition(line) || !usablePosition(column) || moduleText.length > MODULE_LIMIT) return null;
  const raw = await mapText(moduleText, moduleUrl, load);
  if (!raw) return null;
  let map: unknown;
  try { map = JSON.parse(raw); } catch { return null; }
  let traced;
  try { traced = originalPositionFor(new AnyMap(map as never), { line, column: column - 1 }); }
  catch { return null; }
  if (!traced.source || traced.line == null || traced.column == null) return null;
  return { source: traced.source, line: traced.line, column: traced.column + 1, sourcesContent: mappedContent(map, traced.source) };
}

function relativeProjectFile(candidate: string, paths: ProjectPaths): string | null {
  try {
    const full = paths.resolve(candidate);
    const relative = path.relative(paths.root, full);
    if (!relative || relative.startsWith('..') || path.isAbsolute(relative)) return null;
    if (relative.split(path.sep).includes('.next')) return null;
    return relative.split(path.sep).join('/');
  } catch { return null; }
}

/** Map a source-map `sources` entry onto a project file. Chunks under `.next` and `node_modules` are refused. */
export function projectSource(source: string, moduleUrl: string, paths: ProjectPaths): string | null {
  if (!source || source.length > TEXT_LIMIT) return null;
  if (source.startsWith('file://')) {
    try { return relativeProjectFile(fileURLToPath(source), paths); } catch { return null; }
  }
  if (path.isAbsolute(source) || /^[a-zA-Z]:[\\/]/.test(source)) return relativeProjectFile(source, paths);
  if (source.startsWith('/')) return relativeProjectFile(decodeURIComponent(source).replace(/^\/+/, ''), paths);
  const direct = relativeProjectFile(source, paths);
  if (direct) return direct;
  if (moduleUrl.startsWith('http://') || moduleUrl.startsWith('https://')) {
    try {
      const pathname = decodeURIComponent(new URL(source, moduleUrl).pathname).replace(/^\/+/, '');
      return relativeProjectFile(pathname, paths);
    } catch { return null; }
  }
  return null;
}

function debugFile(fileName: string, paths: ProjectPaths): { relative: string; text: string } | null {
  const relative = projectSource(fileName, '', paths);
  if (!relative) return null;
  try {
    const text = fs.readFileSync(paths.resolve(relative), 'utf8');
    return text.length > MODULE_LIMIT ? null : { relative, text };
  } catch { return null; }
}

function pointsAtBracket(text: string, line: number, column: number): boolean {
  const rows = text.split(/\r?\n/);
  return rows[line - 1]?.[column - 1] === '<';
}

function recoverShiftedPosition(moduleText: string, fileName: string, lineNumber: number, columnNumber: number): { line: number; column: number } | null {
  const escaped = fileName.replace(/[.*+?^${}()|[\]\\]/g, ch => ch === '\\' ? '\\\\{1,2}' : `\\${ch}`);
  const pattern = new RegExp(`fileName:\\s*(["'])${escaped}\\1[\\s\\S]{0,240}?lineNumber:\\s*${lineNumber}\\b[\\s\\S]{0,80}?columnNumber:\\s*${columnNumber}\\b`);
  const found = pattern.exec(moduleText);
  if (!found || found.index == null) return null;
  const start = Math.max(0, found.index - 800);
  const before = moduleText.slice(start, found.index);
  const call = Math.max(before.lastIndexOf('jsxDEV'), before.lastIndexOf('jsx('));
  if (call < 0) return null;
  const at = start + call;
  const lineStart = moduleText.lastIndexOf('\n', at) + 1;
  const line = moduleText.slice(0, lineStart).split('\n').length;
  return { line, column: at - lineStart + 1 };
}

export interface OwnerResolveInput {
  frames?: unknown;
  fileName?: unknown;
  lineNumber?: unknown;
  columnNumber?: unknown;
}

/**
 * First project position for a fiber hint. `load` reads a module the frame URL already passed
 * `frameModuleUrl`. Stack columns are 1-based; the stored column matches `data-gl-source`.
 */
export async function resolveOwnerSource(input: OwnerResolveInput, paths: ProjectPaths, load: (url: string) => string | null | Promise<string | null>, devOrigin?: string | null): Promise<ResolvedSource | null> {
  const frames = boundStackFrames(input.frames);
  for (const raw of frames) {
    const frame = parseStackFrame(raw);
    if (!frame) continue;
    const moduleUrl = frameModuleUrl(frame.url, paths.root);
    if (!moduleUrl) continue;
    const moduleText = await load(moduleUrl);
    if (typeof moduleText !== 'string' || !moduleText) continue;
    const traced = await traceModulePosition(moduleText, frame.line, frame.column, moduleUrl, load);
    if (!traced) continue;
    const file = projectSource(traced.source, moduleUrl, paths);
    if (!file) continue;
    return { file, line: traced.line, column: traced.column, sourcesContent: traced.sourcesContent };
  }

  const source = boundDebugSource(input.fileName, input.lineNumber, input.columnNumber);
  if (!source) return null;
  const file = debugFile(source.fileName, paths);
  if (!file) return null;
  if (pointsAtBracket(file.text, source.lineNumber, source.columnNumber)) {
    return { file: file.relative, line: source.lineNumber, column: source.columnNumber, sourcesContent: null };
  }
  if (!devOrigin) return null;
  let moduleUrl = '';
  try { moduleUrl = new URL(file.relative, devOrigin.endsWith('/') ? devOrigin : devOrigin + '/').href; }
  catch { return null; }
  if (!frameModuleUrl(moduleUrl, paths.root)) return null;
  const moduleText = await load(moduleUrl);
  if (typeof moduleText !== 'string' || !moduleText) return null;
  const shifted = recoverShiftedPosition(moduleText, source.fileName, source.lineNumber, source.columnNumber);
  if (!shifted) return null;
  const traced = await traceModulePosition(moduleText, shifted.line, shifted.column, moduleUrl, load);
  if (!traced) return null;
  const recovered = projectSource(traced.source, moduleUrl, paths);
  if (!recovered) return null;
  return { file: recovered, line: traced.line, column: traced.column, sourcesContent: traced.sourcesContent };
}
