import vm from 'node:vm';
import { parse } from '@babel/parser';
import { describe, expect, test } from 'vitest';
import { glideBridge } from '../../packages/core/src/bridge-script.js';
import { getEditorHTML } from '../../packages/overlay/src/editor-html.js';
import { previewWidths } from '../../packages/overlay/src/previews.js';

describe('preview widths', () => {
  test('picks a width under the first breakpoint, then the theme', () => {
    expect(previewWidths([['sm', '40rem'], ['md', '48rem']])).toEqual([
      { name: 'base', width: 639 },
      { name: 'sm', width: 640 },
      { name: 'md', width: 768 },
    ]);
  });

  test('falls back to device presets without a theme', () => {
    const presets = [
      { name: 'Phone', width: 375 },
      { name: 'Tablet', width: 768 },
      { name: 'Desktop', width: 1440 },
    ];
    expect(previewWidths(null)).toEqual(presets);
    expect(previewWidths([])).toEqual(presets);
  });

  test('keeps px values and skips lengths that are not a canvas width', () => {
    expect(previewWidths([['sm', '700px'], ['md', '40vw'], ['lg', '0px']])).toEqual([
      { name: 'base', width: 699 },
      { name: 'sm', width: 700 },
    ]);
  });
});

function declared(source: string, name: string): string {
  const ast = parse(source);
  let found = '';
  const walk = (node: unknown) => {
    if (!node || typeof node !== 'object') return;
    const record = node as { type?: string; start?: number; end?: number; id?: { name?: string } };
    if (record.type === 'FunctionDeclaration' && record.id?.name === name && record.start != null && record.end != null) {
      found = source.slice(record.start, record.end);
    }
    for (const value of Object.values(record)) {
      if (Array.isArray(value)) value.forEach(walk);
      else if (value && typeof value === 'object') walk(value);
    }
  };
  walk(ast);
  if (!found) throw new Error(`Missing ${name}`);
  return found;
}

test('the bridge outlines every element with a source and ignores an unknown one', () => {
  const source = glideBridge.toString();
  expect(source).toContain('glide:highlight');
  const elements = ['App.tsx:3:1', 'App.tsx:3:1:abc', 'App.tsx:9:1'].map(value => {
    const attrs = new Map<string, string>([['__GLIDE_SOURCE_ATTR__', value]]);
    return {
      getAttribute: (name: string) => attrs.get(name) ?? null,
      setAttribute: (name: string, attr: string) => attrs.set(name, attr),
      removeAttribute: (name: string) => attrs.delete(name),
      has: (name: string) => attrs.has(name),
      source: value,
    };
  });
  const document = {
    querySelectorAll(selector: string) {
      if (selector === '[data-glide-highlight]') return elements.filter(el => el.has('data-glide-highlight'));
      if (selector === '[__GLIDE_SOURCE_ATTR__]') return elements.filter(el => el.has('__GLIDE_SOURCE_ATTR__'));
      return [];
    },
  };
  const context = vm.createContext({ document });
  vm.runInContext(`${declared(source, 'stripSourceHash')}\n${declared(source, 'highlightSource')}`, context);
  vm.runInContext("highlightSource('App.tsx:3:1:fff')", context);
  expect(elements.filter(el => el.has('data-glide-highlight')).map(el => el.source)).toEqual(['App.tsx:3:1', 'App.tsx:3:1:abc']);
  vm.runInContext("highlightSource('missing.tsx:1:1')", context);
  expect(elements.some(el => el.has('data-glide-highlight'))).toBe(false);
});

test('the editor reaches the preview through one helper and can show mirrors', () => {
  const html = getEditorHTML();
  expect(html).toContain('function primaryPreview()');
  expect(html).toContain('id="btn-breakpoints"');
  expect(html).toContain('id="breakpoint-mirrors"');
  expect(html.match(/document\.getElementById\('app-iframe'\)/g)).toHaveLength(1);
});
