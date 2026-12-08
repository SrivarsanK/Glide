import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { afterEach, expect, test } from 'vitest';
import { encode } from '@jridgewell/sourcemap-codec';
import { ProjectPaths } from '../../packages/server/src/project-paths.js';
import { frameModuleUrl, parseStackFrame, projectSource, resolveOwnerSource } from '../../packages/server/src/source-map-resolve.js';

const roots: string[] = [];

afterEach(() => {
  while (roots.length) fs.rmSync(roots.pop()!, { recursive: true, force: true });
});

function project(): ProjectPaths {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'glide-d4-'));
  roots.push(root);
  return new ProjectPaths(root);
}

function write(paths: ProjectPaths, relative: string, text: string): string {
  const full = path.join(paths.root, relative);
  fs.mkdirSync(path.dirname(full), { recursive: true });
  fs.writeFileSync(full, text);
  return full;
}

/** 1-based generated line, 0-based generated column, 1-based source line, 0-based source column. */
function mapping(source: string, generatedLine: number, generatedColumn: number, sourceLine: number, sourceColumn: number, extra?: [number, number, number]) {
  const lines: number[][][] = [];
  for (let index = 1; index < generatedLine; index++) lines.push([]);
  const segments = [[generatedColumn, 0, sourceLine - 1, sourceColumn]];
  if (extra) segments.push([extra[0], 0, extra[1] - 1, extra[2]]);
  lines.push(segments);
  return { version: 3, sources: [source], names: [], mappings: encode(lines as never) };
}

function inline(map: unknown): string {
  return `//# sourceMappingURL=data:application/json;base64,${Buffer.from(JSON.stringify(map)).toString('base64')}\n`;
}

test('parses V8 frames, webpack-internal urls, about urls, and the bare form', () => {
  expect(parseStackFrame('    at App (http://127.0.0.1:5201/src/App.jsx:55:21)')).toEqual({
    url: 'http://127.0.0.1:5201/src/App.jsx', line: 55, column: 21,
  });
  expect(parseStackFrame('at ClientProbe (webpack-internal:///(app-pages-browser)/./app/client.tsx:8:87)')).toEqual({
    url: 'webpack-internal:///(app-pages-browser)/./app/client.tsx', line: 8, column: 87,
  });
  expect(parseStackFrame('at Home (about://React/Server/webpack-internal:///(rsc)/./app/page.tsx?3:13:88)')).toEqual({
    url: 'about://React/Server/webpack-internal:///(rsc)/./app/page.tsx', line: 13, column: 88,
  });
  const chunk = 'C:%5Capp%5C.next%5Cserver%5Cchunks%5Cssr%5C%5Broot-of-the-server%5D__hash._.js';
  expect(parseStackFrame(`at Home (about://React/Server/${chunk}?2:63:306)`)).toEqual({
    url: `about://React/Server/${chunk}`, line: 63, column: 306,
  });
  expect(parseStackFrame('http://127.0.0.1:5201/src/App.jsx:55:21')).toEqual({
    url: 'http://127.0.0.1:5201/src/App.jsx', line: 55, column: 21,
  });
  expect(parseStackFrame('Error: react-stack-top-frame')).toBeNull();
  expect(parseStackFrame('    at foo (native)')).toBeNull();
});

test('a stack column is 1-based, and subtracting one lands on the angle bracket', async () => {
  const paths = project();
  const source = '  return <div id="client-probe">client</div>;\n';
  write(paths, 'app/client.tsx', `"use client";\n\nexport function ClientProbe() {\n${source}}\n`);
  const fileUrl = pathToFileURL(path.join(paths.root, 'app/client.tsx')).href;
  // Generated column 255 is stack column 256. Column 256 is the next character, the tag name.
  const map = mapping(fileUrl, 13, 255, 4, 9, [256, 4, 10]);
  const moduleUrl = 'http://127.0.0.1:5203/_next/static/chunks/client.js';
  const text = `${'\n'.repeat(12)}return jsxDEV("div"\n${inline(map)}`;
  const resolved = await resolveOwnerSource({
    frames: [`at ClientProbe (${moduleUrl}:13:256)`],
  }, paths, url => url === moduleUrl ? text : null);
  expect(resolved).toEqual({ file: 'app/client.tsx', line: 4, column: 10, sourcesContent: null });
  expect(source[9]).toBe('<');
});

test('a sectioned map resolves, and a node_modules frame is skipped for the next project frame', async () => {
  const paths = project();
  write(paths, 'app/page.tsx', 'export default function Home() {\n  return (\n    <main>\n      <div id="server-probe">server</div>\n    </main>\n  );\n}\n');
  const fileUrl = pathToFileURL(path.join(paths.root, 'app/page.tsx')).href;
  const inner = mapping(fileUrl, 1, 0, 4, 6);
  const sectioned = { version: 3, sections: [{ offset: { line: 0, column: 0 }, map: inner }] };
  const chunk = path.join(paths.root, '.next', 'server', 'chunks', 'ssr', '[root-of-the-server]__hash._.js');
  fs.mkdirSync(path.dirname(chunk), { recursive: true });
  fs.writeFileSync(chunk, `jsxDEV("div"\n${inline(sectioned)}`);
  const encoded = chunk.replace(/\\/g, '%5C').replace(/^\w:/, match => match);
  const vendor = 'http://127.0.0.1:5203/_next/static/chunks/react.js';
  const vendorMap = inline(mapping(pathToFileURL(path.join(paths.root, 'node_modules', 'react', 'index.js')).href, 1, 0, 1, 0));
  write(paths, 'node_modules/react/index.js', 'export {}\n');
  const resolved = await resolveOwnerSource({
    frames: [
      `at fakeJSXCallSite (${vendor}:1:1)`,
      `at Home (about://React/Server/${encoded}?2:1:1)`,
    ],
  }, paths, url => {
    if (url === vendor) return `jsxDEV\n${vendorMap}`;
    if (url.startsWith('file:')) return fs.readFileSync(fileURLToPath(url), 'utf8');
    return null;
  });
  expect(resolved).toEqual({ file: 'app/page.tsx', line: 4, column: 7, sourcesContent: null });
});

test('a webpack-internal eval map and a file url both land in the project', async () => {
  const paths = project();
  write(paths, 'app/client.tsx', 'export function ClientProbe() {\n  return <div id="client-probe">client</div>;\n}\n');
  const fileUrl = pathToFileURL(path.join(paths.root, 'app/client.tsx')).href;
  const url = 'webpack-internal:///(app-pages-browser)/./app/client.tsx';
  const map = mapping(fileUrl, 1, 20, 2, 9);
  const b64 = Buffer.from(JSON.stringify(map)).toString('base64');
  const raw = `eval("__webpack\\n//# sourceMappingURL=data:application/json;charset=utf-8;base64,${b64}\\n//# sourceURL=${url}\\n")`;
  const resolved = await resolveOwnerSource({
    frames: [`at ClientProbe (${url}:1:21)`],
  }, paths, asked => asked === url ? raw : null);
  expect(resolved).toEqual({ file: 'app/client.tsx', line: 2, column: 10, sourcesContent: null });
});

test('Vite joins a filename source with the module url, and refuses a remote frame', async () => {
  const paths = project();
  write(paths, 'src/App.jsx', 'function App() {\n  return (\n    <div id="probe">plain</div>\n  )\n}\n');
  const moduleUrl = 'http://127.0.0.1:5201/src/App.jsx';
  const text = `jsxDEV("div"\n${inline(mapping('App.jsx', 1, 0, 3, 4))}`;
  const seen: string[] = [];
  const resolved = await resolveOwnerSource({
    frames: [
      'at App (http://evil.example/src/App.jsx:1:1)',
      `at App (${moduleUrl}:1:1)`,
    ],
  }, paths, url => { seen.push(url); return url === moduleUrl ? text : null; });
  expect(resolved).toEqual({ file: 'src/App.jsx', line: 3, column: 5, sourcesContent: null });
  expect(seen).toEqual([moduleUrl]);
  expect(frameModuleUrl('http://evil.example/src/App.jsx', paths.root)).toBeNull();
  expect(projectSource('App.jsx', moduleUrl, paths)).toBe('src/App.jsx');
});

test('React 18 uses _debugSource when it points at the bracket, and the served module when Vite shifted the line', async () => {
  const paths = project();
  const full = write(paths, 'src/App.jsx', 'function App() {\n  return (\n    <div id="probe">plain</div>\n  )\n}\n');
  const direct = await resolveOwnerSource({ fileName: full.replace(/\\/g, '/'), lineNumber: 3, columnNumber: 5 }, paths, () => null);
  expect(direct).toEqual({ file: 'src/App.jsx', line: 3, column: 5, sourcesContent: null });

  const shiftedName = full.replace(/\\/g, '/');
  const body = `  return jsxDEV("div", { id: "probe" }, void 0, false, {\n    fileName: "${shiftedName}",\n    lineNumber: 22,\n    columnNumber: 5\n  });\n`;
  const call = body.indexOf('jsxDEV');
  const map = mapping('App.jsx', 1, call, 3, 4);
  const moduleUrl = 'http://127.0.0.1:5173/src/App.jsx';
  const recovered = await resolveOwnerSource({
    fileName: shiftedName, lineNumber: 22, columnNumber: 5,
  }, paths, url => url === moduleUrl ? body + inline(map) : null, 'http://127.0.0.1:5173');
  expect(recovered).toEqual({ file: 'src/App.jsx', line: 3, column: 5, sourcesContent: null });

  const winName = full.replace(/\//g, '\\');
  const winBody = `  return jsxDEV("div", { id: "probe" }, void 0, false, {\n    fileName: ${JSON.stringify(winName)},\n    lineNumber: 22,\n    columnNumber: 5\n  });\n`;
  const winRecovered = await resolveOwnerSource({
    fileName: winName, lineNumber: 22, columnNumber: 5,
  }, paths, url => url === moduleUrl ? winBody + inline(map) : null, 'http://127.0.0.1:5173');
  expect(winRecovered).toEqual({ file: 'src/App.jsx', line: 3, column: 5, sourcesContent: null });
});

test('a cross-origin sourceMappingURL on an HTTP module is not fetched', async () => {
  const paths = project();
  write(paths, 'src/App.jsx', 'const App = () => <div />;\n');
  const moduleUrl = 'http://127.0.0.1:5173/src/App.jsx';
  const fetched: string[] = [];
  const text = 'jsxDEV("div")\n//# sourceMappingURL=http://127.0.0.1:9222/secret.map\n';
  const resolved = await resolveOwnerSource({
    frames: [`at App (${moduleUrl}:1:1)`],
  }, paths, url => { fetched.push(url); return url === moduleUrl ? text : null; });
  expect(resolved).toBeNull();
  expect(fetched).toEqual([moduleUrl]);
});

test('two positions in one module resolve to their own lines and return the file text', async () => {
  const paths = project();
  const file = 'export function Page() {\n  return (\n    <main>\n      <h1>Hi</h1>\n      <p>There</p>\n    </main>\n  );\n}\n';
  write(paths, 'app/page.tsx', file);
  const fileUrl = pathToFileURL(path.join(paths.root, 'app/page.tsx')).href;
  const map = mapping(fileUrl, 1, 0, 4, 6, [10, 5, 6]);
  (map as { sourcesContent?: string[] }).sourcesContent = [file];
  const moduleUrl = 'http://127.0.0.1:5203/_next/static/chunks/page.js';
  const text = `jsx\n${inline(map)}`;
  const load = (url: string) => url === moduleUrl ? text : null;
  const heading = await resolveOwnerSource({ frames: [`at Page (${moduleUrl}:1:1)`] }, paths, load);
  const paragraph = await resolveOwnerSource({ frames: [`at Page (${moduleUrl}:1:11)`] }, paths, load);
  expect(heading).toEqual({ file: 'app/page.tsx', line: 4, column: 7, sourcesContent: file });
  expect(paragraph).toEqual({ file: 'app/page.tsx', line: 5, column: 7, sourcesContent: file });
});

test('parses and resolves V8 ForwardRef/Memo frames and Firefox/Safari @ frames', async () => {
  expect(parseStackFrame('    at ForwardRef(Button) (http://127.0.0.1:5201/src/Button.tsx:10:5)')).toEqual({
    url: 'http://127.0.0.1:5201/src/Button.tsx', line: 10, column: 5,
  });
  expect(parseStackFrame('    at Memo(ForwardRef(Card)) (http://127.0.0.1:5201/src/Card.tsx:22:9)')).toEqual({
    url: 'http://127.0.0.1:5201/src/Card.tsx', line: 22, column: 9,
  });
  expect(parseStackFrame('    at async ForwardRef(Page) (webpack-internal:///(rsc)/./app/page.tsx:13:88)')).toEqual({
    url: 'webpack-internal:///(rsc)/./app/page.tsx', line: 13, column: 88,
  });
  expect(parseStackFrame('Button@http://127.0.0.1:5201/src/Button.tsx:10:5')).toEqual({
    url: 'http://127.0.0.1:5201/src/Button.tsx', line: 10, column: 5,
  });
  expect(parseStackFrame('@http://127.0.0.1:5201/src/App.tsx:5:3')).toEqual({
    url: 'http://127.0.0.1:5201/src/App.tsx', line: 5, column: 3,
  });
  expect(parseStackFrame('App/render<@http://127.0.0.1:5201/@fs/src/App.tsx:12:4')).toEqual({
    url: 'http://127.0.0.1:5201/@fs/src/App.tsx', line: 12, column: 4,
  });
  expect(parseStackFrame('ForwardRef(Button)@webpack-internal:///(app-pages-browser)/./app/client.tsx:8:87')).toEqual({
    url: 'webpack-internal:///(app-pages-browser)/./app/client.tsx', line: 8, column: 87,
  });

  const paths = project();
  write(paths, 'src/Button.tsx', 'export const Button = () => {\n  return <button>Save</button>;\n};\n');
  const credFrame = parseStackFrame('http://user:pass@127.0.0.1:5201/src/Button.tsx:1:1');
  expect(credFrame?.url).toBe('http://user:pass@127.0.0.1:5201/src/Button.tsx');
  expect(frameModuleUrl(credFrame!.url, paths.root)).toBeNull();

  const moduleUrl = 'http://127.0.0.1:5201/src/Button.tsx';
  const text = `jsxDEV("button"\n${inline(mapping('Button.tsx', 1, 0, 2, 9))}`;
  const load = (url: string) => url === moduleUrl ? text : null;

  expect(await resolveOwnerSource({
    frames: [`at ForwardRef(Button) (${moduleUrl}:1:1)`],
  }, paths, load)).toEqual({ file: 'src/Button.tsx', line: 2, column: 10, sourcesContent: null });

  expect(await resolveOwnerSource({
    frames: [`Button@${moduleUrl}:1:1`],
  }, paths, load)).toEqual({ file: 'src/Button.tsx', line: 2, column: 10, sourcesContent: null });
});

