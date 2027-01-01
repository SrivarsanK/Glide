import { afterEach, expect, test } from 'vitest';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { parse } from '@babel/parser';
import * as t from '@babel/types';
import { MutationService, contentDigest } from '../../packages/server/src/mutation-service.js';
import { listWorkspaceObjects } from '../../packages/ast-writer/src/workspace.js';
import { createWorkspaceCanvas } from '../../packages/overlay/src/workspace-canvas.js';

const roots: string[] = [];
afterEach(() => { for (const root of roots.splice(0)) fs.rmSync(root, { recursive: true, force: true }); });
function fixture(source = 'const App = () => <main><section /><aside /></main>; // keep') {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'glide-workspace-'));
  roots.push(root);
  const file = path.join(root, 'App.tsx');
  fs.writeFileSync(file, source);
  const service = new MutationService(root);
  let id = 0;
  const read = () => fs.readFileSync(file, 'utf8');
  const reference = (tag: string) => {
    const code = read(), offset = code.indexOf(tag);
    if (offset < 0) throw new Error(`Missing fixture target ${tag}`);
    const before = code.slice(0, offset).split('\n');
    return { line: before.length, column: before.at(-1)!.length + 1 };
  };
  const ref = (tag: string) => { const loc = reference(tag); return `App.tsx:${loc.line}:${loc.column}`; };
  const run = (tag: string, change: any) => service.execute(`tx-${++id}`, [{ operationId: 'one', filePath: 'App.tsx',
    expectedDigest: contentDigest(read()), ...reference(tag), change }]);
  return { read, ref, run, objects: () => listWorkspaceObjects(read(), 'App.tsx') };
}

test('creates a source-backed dormant object, edits and moves it, then attaches without losing its identity', async () => {
  const f = fixture();
  let result = await f.run('<section', { type: 'insert', elementType: 'rectangle', width: 160, height: 90,
    detached: true, workspaceId: 'shape-1', x: -220, y: 12 });
  expect(result.success, result.error).toBe(true);
  expect(f.objects()).toMatchObject([{ id: 'shape-1', x: -220, y: 12, width: 160, height: 90, tagName: 'div' }]);
  const beforeEdit = f.objects()[0].source;
  const ast = parse(f.read(), { sourceType: 'module', plugins: ['jsx'] });
  let inactive = false;
  t.traverseFast(ast, node => { if (t.isLogicalExpression(node, { operator: '&&' }) && t.isBooleanLiteral(node.left, { value: false })) inactive = true; });
  expect(inactive).toBe(true);
  result = await f.run('<div', { type: 'style', value: { backgroundColor: '#ff0000' } });
  expect(result.success, result.error).toBe(true);
  expect(result.selectionRemaps.some(item => item.oldSourceId === beforeEdit)).toBe(true);
  result = await f.run('<div', { type: 'workspace-position', x: -120, y: 24 });
  expect(result.success, result.error).toBe(true);
  expect(f.objects()[0]).toMatchObject({ x: -120, y: 24, styles: { backgroundColor: '#ff0000' } });
  result = await f.run('<div', { type: 'attach', parentId: f.ref('<aside'), x: 15, y: 20 });
  expect(result.success, result.error).toBe(true);
  expect(f.objects()).toEqual([]);
  expect(f.read()).not.toContain('false &&');
  expect(f.read()).not.toContain('data-gl-workspace');
  expect(f.read()).toContain('15px');
  expect(f.read()).toContain('#ff0000');
  expect(f.read()).toContain('// keep');
});

test('detach and default attach preserve authored bindings, children and unrelated source exactly', async () => {
  const source = "// preserve\nconst App = ({ label, onClick }) => <main><button onClick={onClick} style={{ color: 'red' }}>{label}<b>Bold</b></button><aside /></main>;\n";
  const f = fixture(source);
  const detached = await f.run('<button', { type: 'detach', workspaceId: 'button-1', x: 1200, y: 40 });
  expect(detached.success, detached.error).toBe(true);
  expect(f.objects()[0]).toMatchObject({ id: 'button-1', children: [{ tagName: 'b', text: 'Bold' }] });
  const attached = await f.run('<button', { type: 'attach' });
  expect(attached.success, attached.error).toBe(true);
  const before = parse(source, { sourceType: 'module', plugins: ['jsx'] });
  const after = parse(f.read(), { sourceType: 'module', plugins: ['jsx'] });
  const clean = (value: any) => JSON.parse(JSON.stringify(value, (key, val) => ['start', 'end', 'loc', 'extra', 'tokens'].includes(key) ? undefined : val));
  expect(clean(after)).toEqual(clean(before));
  expect(f.read()).toContain('onClick={onClick}');
  expect(f.read()).toContain('{label}<b>Bold</b>');
  expect(f.read()).toContain('// preserve');
});

test('deleting a detached object removes its whole inactive expression and remaps remaining nodes', async () => {
  const f = fixture('const App = () => <main><span>A</span><span>B</span></main>;');
  expect((await f.run('<span>A', { type: 'detach', workspaceId: 'one', x: -100, y: 0 })).success).toBe(true);
  const source = f.objects()[0].source;
  const deleted = await f.run('<span', { type: 'delete' });
  expect(deleted.success, deleted.error).toBe(true);
  expect(deleted.deletedSourceIds).toContain(source);
  expect(f.read()).not.toContain('false &&');
  expect(f.read()).not.toContain('>A</span>');
  expect(f.read()).toContain('>B</span>');
});

test('newly drawn styled objects can be duplicated and moved', async () => {
  const f = fixture();
  expect((await f.run('<section', { type: 'insert', elementType: 'rectangle', width: 120, height: 90, x: 20, y: 30 })).success).toBe(true);
  const duplicate = await f.run('<div', { type: 'duplicate' });
  expect(duplicate.success, duplicate.error).toBe(true);
  const move = await f.run('<div', { type: 'reparent', parentId: f.ref('<aside') });
  expect(move.success, move.error).toBe(true);
  expect(f.read().match(/120px/g)).toHaveLength(2);
  expect(f.read()).toContain('20px');
});

test('reparenting keeps dynamic bindings in the same scope', async () => {
  const f = fixture('const App = ({ label, onClick }) => <main><section><button onClick={onClick}>{label}</button></section><aside /></main>;');
  const result = await f.run('<button', { type: 'reparent', parentId: f.ref('<aside') });
  expect(result.success, result.error).toBe(true);
  expect(f.read()).toContain('onClick={onClick}>{label}</button>');
});

test('attaching across lexical scopes fails before writing any source', async () => {
  const f = fixture('const A = ({ label }) => <main><span>{label}</span></main>; const B = () => <aside />;');
  expect((await f.run('<span', { type: 'detach', workspaceId: 'one', x: -100, y: 0 })).success).toBe(true);
  const source = f.read();
  const result = await f.run('<span', { type: 'attach', parentId: f.ref('<aside') });
  expect(result.error).toContain('lexical scopes');
  expect(f.read()).toBe(source);
});

test.each([{ x: Number.NaN, y: 2 }, { x: 2 }, { x: 2, y: Infinity }])('rejects invalid canvas coordinates %j without writing', async coordinates => {
  const f = fixture();
  const source = f.read();
  const result = await f.run('<section', { type: 'insert', elementType: 'text', ...coordinates });
  expect(result.success).toBe(false);
  expect(f.read()).toBe(source);
});

test('rejects duplicate workspace identity and moving live nodes with workspace-position', async () => {
  const f = fixture();
  expect((await f.run('<section', { type: 'detach', workspaceId: 'one', x: -100, y: 0 })).success).toBe(true);
  const source = f.read();
  expect((await f.run('<aside', { type: 'detach', workspaceId: 'one', x: -200, y: 0 })).error).toContain('already exists');
  expect((await f.run('<aside', { type: 'workspace-position', x: -200, y: 0 })).error).toContain('detached');
  expect(f.read()).toBe(source);
});

test('rejects grouping a live sibling with a detached workspace object without mutating source', async () => {
  const f = fixture('const App = () => <main><p>One</p><span>Draft</span><aside>Keep</aside></main>;');
  expect((await f.run('<span', { type: 'detach', workspaceId: 'draft-1', x: -120, y: 0 })).success).toBe(true);
  const before = f.read();
  const result = await f.run('<p', { type: 'group', sources: [f.ref('<p'), f.ref('<span')] });
  expect(result.success).toBe(false);
  expect(result.error).toContain('UNSUPPORTED_OPERATION');
  expect(f.read()).toBe(before);
  expect(f.read()).toContain('<aside>Keep</aside>');
  expect(f.read()).not.toContain('<div></div>');
});

test('a group keeps the flow of its parent, and Ungroup takes that wrapper apart again', async () => {
  const f = fixture('const App = () => <main className="flex md:flex-col gap-4 items-center p-8 grid-cols-2" style={{ columnGap: 8, color: "red", placeItems: "start" }}><p>One</p><span>Two</span><aside>Three</aside></main>;');
  const grouped = await f.run('<p', { type: 'group', sources: [f.ref('<p'), f.ref('<span')] });
  expect(grouped.success, grouped.error).toBe(true);
  const source = f.read();
  expect(source).toContain('className="flex md:flex-col gap-4 items-center"');
  expect(source.match(/columnGap: 8/g)).toHaveLength(2);
  expect(source.match(/color: "red"/g)).toHaveLength(1);
  expect(source.match(/placeItems: "start"/g)).toHaveLength(2);
  const ungrouped = await f.run('<div', { type: 'ungroup' });
  expect(ungrouped.success, ungrouped.error).toBe(true);
  expect(f.read()).not.toContain('<div');
  expect(f.read()).toContain('<p>One</p><span>Two</span><aside>Three</aside>');

  const styled = fixture('const App = () => <main><div className="flex p-4"><p>One</p><span>Two</span></div></main>;');
  const refused = await styled.run('<div', { type: 'ungroup' });
  expect(refused.error).toContain('UNSUPPORTED_OPERATION');
});

test('a group keeps its parent\'s display at every breakpoint, from a braced string too', async () => {
  const f = fixture('const App = () => <main className={"flex md:block lg:table xl:table-row gap-4 p-8"}><p>One</p><span>Two</span><aside>Three</aside></main>;');
  const grouped = await f.run('<p', { type: 'group', sources: [f.ref('<p'), f.ref('<span')] });
  expect(grouped.success, grouped.error).toBe(true);
  expect(f.read()).toContain('<div className="flex md:block lg:table xl:table-row gap-4"><p>One</p><span>Two</span></div>');
  expect((await f.run('<div', { type: 'ungroup' })).success).toBe(true);
  expect(f.read()).toContain('<p>One</p><span>Two</span><aside>Three</aside>');
  expect(f.read()).not.toContain('<div');
});

test('a group copies no layout when the page may lay the parent out otherwise', async () => {
  for (const parent of [
    '<main className="flex gap-4" {...props}>',
    '<main {...props} className="flex gap-4">', // the spread may bring a style, which beats the classes
    '<main style={{ display: "flex", ...props.style }}>',
    '<main className="flex gap-4" style={{ ...{}, display: "block" }}>',
    '<main className="flex gap-4" style={{ display: props.row ? "flex" : "block" }}>',
    '<main className={props.row ? "flex" : "block"} style={{ gap: 8 }}>',
    '<main style={{ display: "flex", all: "revert" }}>',
  ]) {
    const f = fixture(`const App = (props: any) => ${parent}<p>One</p><span>Two</span></main>;`);
    const grouped = await f.run('<p', { type: 'group', sources: [f.ref('<p'), f.ref('<span')] });
    expect(grouped.success, grouped.error).toBe(true);
    expect(f.read()).toContain('<div><p>One</p><span>Two</span></div>');
  }
});

test('a duplicate reports where its copy is, so the editor can select it', async () => {
  const f = fixture('const App = () => <main><p>One <b>bold</b></p><aside /></main>;');
  const result = await f.run('<p', { type: 'duplicate' });
  expect(result.success, result.error).toBe(true);
  const code = f.read(), copy = code.indexOf('<p>', code.indexOf('<p>') + 1);
  expect(result.createdSourceIds).toEqual([`App.tsx:1:${copy + 1}`, `App.tsx:1:${code.indexOf('<b>', copy) + 1}`]);
});

test('detaching inside a custom component allows re-attaching back to that same component', async () => {
  const f = fixture('const App = () => <Card><span>Inside</span><OtherCard /></Card>;');
  const detached = await f.run('<span', { type: 'detach', workspaceId: 'card-item', x: 50, y: 60 });
  expect(detached.success, detached.error).toBe(true);
  expect(f.read()).toContain('false &&');
  // Attaching to a different custom component is still refused.
  const wrongDest = await f.run('<span', { type: 'attach', parentId: f.ref('<OtherCard') });
  expect(wrongDest.success).toBe(false);
  expect(wrongDest.error).toContain('UNSUPPORTED_OPERATION');
  // Re-attaching back to its original parent component succeeds.
  const reattached = await f.run('<span', { type: 'attach' });
  expect(reattached.success, reattached.error).toBe(true);
  expect(f.read()).toContain('<Card><span>Inside</span><OtherCard /></Card>');
  expect(f.read()).not.toContain('data-gl-workspace-id');
});

test('workspace canvas matches relative and absolute paths for the same source file via sameFile', async () => {
  const makeEl = (tag: string): any => {
    const listeners = new Map<string, Array<(ev: any) => void>>();
    const children: any[] = [];
    const el: any = {
      tagName: tag,
      dataset: {},
      style: {},
      children,
      setAttribute() {},
      addEventListener(type: string, fn: (ev: any) => void) {
        const list = listeners.get(type) ?? [];
        list.push(fn);
        listeners.set(type, list);
      },
      removeEventListener(type: string, fn: (ev: any) => void) {
        listeners.set(type, (listeners.get(type) ?? []).filter(item => item !== fn));
      },
      dispatch(type: string, ev: any) {
        for (const fn of [...(listeners.get(type) ?? [])]) fn(ev);
      },
      setPointerCapture() {},
      hasPointerCapture: () => false,
      releasePointerCapture() {},
      appendChild(child: any) { children.push(child); return child; },
      append(...items: any[]) { children.push(...items); },
      replaceChildren(...items: any[]) { children.splice(0, children.length, ...items); },
      querySelectorAll: () => [],
    };
    return el;
  };
  const prevDoc = (globalThis as any).document;
  (globalThis as any).document = { createElement: (tag: string) => makeEl(tag) };
  try {
    const mutated: any[] = [];
    const errors: string[] = [];
    const host = makeEl('div');
    const layers = makeEl('div');
    let destFile = 'App.tsx', overPage = true;
    const canvas = createWorkspaceCanvas({
      host,
      layers,
      point: (ev: any) => ({ x: ev.clientX, y: ev.clientY }),
      inside: () => overPage,
      destination: () => ({ parentId: `${destFile}:10:1`, file: destFile, x: 50, y: 60 }),
      mutate: (source, change, digest) => mutated.push({ source, change, digest }),
      error: msg => errors.push(msg),
      select() {},
      sameFile: (a, b) => a === b || (a === 'App.tsx' && b === 'C:/repo/App.tsx') || (a === 'C:/repo/App.tsx' && b === 'App.tsx'),
    });
    canvas.update('C:/repo/App.tsx', [{
      id: 'ws-1',
      source: 'C:/repo/App.tsx:15:5',
      file: 'C:/repo/App.tsx',
      x: -100,
      y: 20,
      width: 120,
      height: 32,
      tagName: 'span',
      text: 'Note',
      styles: {},
    }], 'v1');
    const el = host.children[0];
    el.dispatch('pointerdown', { button: 0, clientX: -90, clientY: 30, pointerId: 1, preventDefault() {}, stopPropagation() {} });
    el.dispatch('pointermove', { clientX: 80, clientY: 90, pointerId: 1 });
    el.dispatch('pointerup', { type: 'pointerup', clientX: 80, clientY: 90, pointerId: 1 });
    await new Promise(resolve => setTimeout(resolve, 10));
    expect(errors).toEqual([]);
    expect(mutated).toHaveLength(1);
    expect(mutated[0]).toMatchObject({ change: { type: 'attach', parentId: 'App.tsx:10:1' }, digest: 'v1' });

    // Distinct files must still be rejected.
    destFile = 'Other.tsx';
    el.dispatch('pointerdown', { button: 0, clientX: -90, clientY: 30, pointerId: 2, preventDefault() {}, stopPropagation() {} });
    el.dispatch('pointermove', { clientX: 80, clientY: 90, pointerId: 2 });
    el.dispatch('pointerup', { type: 'pointerup', clientX: 80, clientY: 90, pointerId: 2 });
    await new Promise(resolve => setTimeout(resolve, 10));
    expect(errors).toHaveLength(1);

    // Beside the page, the object only gets another position.
    overPage = false;
    const dropped = host.children[0];
    dropped.dispatch('pointerdown', { button: 0, clientX: -90, clientY: 30, pointerId: 3, preventDefault() {}, stopPropagation() {} });
    dropped.dispatch('pointermove', { clientX: -40, clientY: 90, pointerId: 3 });
    dropped.dispatch('pointerup', { type: 'pointerup', clientX: -40, clientY: 90, pointerId: 3 });
    expect(mutated.at(-1)).toEqual({ source: 'C:/repo/App.tsx:15:5', change: { type: 'workspace-position', x: -50, y: 80 }, digest: 'v1' });
  } finally {
    if (prevDoc === undefined) delete (globalThis as any).document;
    else (globalThis as any).document = prevDoc;
  }
});
