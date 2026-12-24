import vm from 'node:vm';
import { parse } from '@babel/parser';
import * as t from '@babel/types';
import { describe, expect, test } from 'vitest';
import { getEditorHTML } from '../../packages/overlay/src/editor-html.js';
import { servedArtboards } from './editor-script.js';

const script = getEditorHTML().match(/<script>\s*([\s\S]*?)<\/script>/)?.[1] ?? '';
const ast = parse(script);
const functionNames = new Set([
  'framePointFromClient', 'zoomCanvasTo', 'applyTransform', 'scaleSelectionLabel',
  'fitToScreen',
]);
const functions = ast.program.body
  .filter(node => node.type === 'FunctionDeclaration' && functionNames.has(node.id?.name ?? ''))
  .map(node => script.slice(node.start!, node.end!)).join('\n');

function messageBranch(type: string): string {
  const escaped = type.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const matcher = new RegExp(`^if\\s*\\(\\s*data\\.type === ['"]${escaped}['"]\\s*\\)$`);
  const branches: t.IfStatement[] = [];
  t.traverseFast(ast, node => {
    if (t.isIfStatement(node) && t.isBlockStatement(node.consequent)
      && matcher.test(script.slice(node.start!, node.consequent.start!).trim())) branches.push(node);
  });
  if (!branches.length) throw new Error(`Missing message branch: ${type}`);
  return script.slice(branches[0].start!, branches[0].end!);
}

function canvasHarness() {
  const context = vm.createContext({});
  vm.runInContext(`
    let zoomLevel = 0.5, panX = 73, panY = -42;
    const studioShell = null;
    let rulerUpdates = 0;
    function drawRulers() { rulerUpdates++; }
    function style() {
      return { removeProperty(key) { delete this[key]; } };
    }
    const frame = {
      style: style(), dataset: {},
      get clientWidth() { return parseFloat(this.style.width) || 800; },
      get clientHeight() { return parseFloat(this.style.height) || 600; },
      getBoundingClientRect() {
        return {
          left: 890 + panX - this.clientWidth * zoomLevel / 2,
          top: 520 + panY - this.clientHeight * zoomLevel / 2,
          width: this.clientWidth * zoomLevel, height: this.clientHeight * zoomLevel,
        };
      },
      contentWindow: { postMessage() {} },
    };
    const wrapper = { style: style() };
    const container = {
      clientWidth: 1200, clientHeight: 800,
      getBoundingClientRect() { return { left: 290, top: 120, width: 1200, height: 800 }; },
    };
    const elements = {
      'app-iframe': frame, 'frame-wrapper': wrapper, 'canvas-container': container,
      'canvas-viewport': { style: style() }, 'zoom-label': {},
      'breakpoint-mirrors': { classList: { toggle() {} }, querySelectorAll: () => [] },
      'draw-zoom-select': {}, 'canvas-loading': { style: style() },
    };
    const document = { getElementById(id) { return elements[id] || null; }, querySelectorAll() { return []; } };
    let layerTree = [{ id: 'existing' }];
    let expandedNodeIds = new Set();
    const snapObjectEnabled = true, snapPixelEnabled = true;
    const staging = { reconcile() {} };
    function renderLayersTree() {}
    function pageRendered() {}
    ${servedArtboards()}
    ${functions}
    function receive(data) {
      ${messageBranch('glide:document-height')}
      ${messageBranch('glide:dom-tree')}
    }
  `, context);
  return (code: string) => vm.runInContext(code, context);
}

describe('served canvas viewport behavior', () => {
  test('converts client coordinates from the actual panned and scaled iframe bounds', () => {
    const run = canvasHarness();
    expect(run('framePointFromClient(813, 428)')).toEqual({ x: 100, y: 200 });
    expect(run('framePointFromClient(713, 303)')).toEqual({ x: -100, y: -50 });
  });

  test('keeps the same source point underneath the pointer across zoom changes', () => {
    const run = canvasHarness();
    const before = run('framePointFromClient(813, 428)');
    run('zoomCanvasTo(1.75, 813, 428)');
    expect(run('framePointFromClient(813, 428)')).toEqual(before);
    run('zoomCanvasTo(0.2, 813, 428)');
    const after = run('framePointFromClient(813, 428)');
    expect(after.x).toBeCloseTo(before.x);
    expect(after.y).toBeCloseTo(before.y);
  });

  test('keeps selected viewport resolution when document content changes repeatedly', () => {
    const run = canvasHarness();
    run(`
      wrapper.style.height = '2040px';
      artboards.setWidth(375);
      artboards.setHeight(812);
      for (const height of [2000, 4000, 6000, 1000]) {
        receive({ type: 'glide:document-height', height });
        receive({ type: 'glide:dom-tree', tree: [] });
      }
    `);
    expect(run('frame.clientWidth')).toBe(375);
    expect(run('frame.clientHeight')).toBe(812);
    expect(run('wrapper.style.height')).toBeUndefined();
    expect(run('frame.dataset.documentHeight')).toBe('1000');
  });

  test('fits small host windows without negative scale or altering source viewport size', () => {
    const run = canvasHarness();
    run('container.clientWidth = 60; container.clientHeight = 50; fitToScreen()');
    expect(run('zoomLevel')).toBeGreaterThan(0);
    expect(run('({ x: panX, y: panY })')).toEqual({ x: 0, y: 0 });
    expect(run('frame.clientWidth')).toBe(800);
    expect(run('frame.clientHeight')).toBe(600);
  });
});
