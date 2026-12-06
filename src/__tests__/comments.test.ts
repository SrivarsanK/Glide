import { expect, test } from 'vitest';
import * as vm from 'node:vm';
import { createComments } from '../../packages/overlay/src/comments.js';

const comments = createComments();
const old = { id: 'c_1', x: 10, y: 20, author: 'Ana', text: 'Nice', timestamp: 1 };
const request = { id: 'c_2', x: 0, y: 0, author: 'Ana', text: 'Make this blue', timestamp: 2, source: 'src/App.tsx:5:3', tag: 'button', kind: 'request' };

test('old comments load unchanged, and broken storage loads as none', () => {
  expect(comments.load(JSON.stringify([old, request]))).toEqual([old, request]);
  expect(comments.load(null)).toEqual([]);
  expect(comments.load('{nope')).toEqual([]);
  expect(comments.load('{"id":"c_1"}')).toEqual([]);
  expect(comments.load(JSON.stringify([old, null, { text: 'no id' }]))).toEqual([old]);
});

test('an anchor follows its element across a save', () => {
  const moved = comments.remap([old, request], source => source === 'src/App.tsx:5:3' ? 'src/App.tsx:6:3' : source);
  expect(moved[0]).toEqual(old);
  expect(moved[1].source).toBe('src/App.tsx:6:3');
});

test('a deleted anchor keeps its last reference and does not follow a later save', () => {
  const gone = { ...request, gone: true, reviveDigest: 'before', goneDigest: 'deleted', goneEntry: 'delete', verifiedEntry: 'move' };
  expect(comments.load(JSON.stringify([gone]))[0]).toMatchObject({ source: 'src/App.tsx:5:3', gone: true, reviveDigest: 'before', goneDigest: 'deleted', goneEntry: 'delete', verifiedEntry: 'move' });
  const moved = comments.remap([gone, request], () => 'src/App.tsx:9:1');
  expect(moved[0]).toMatchObject({ source: 'src/App.tsx:5:3', gone: true });
  expect(moved[1].source).toBe('src/App.tsx:9:1');
  expect(comments.open([gone]).map(item => item.id)).toEqual(['c_2']);
});

test('only open requests are listed, and an unknown or resolved id is refused', () => {
  const list = [old, request];
  expect(comments.open(list).map(item => item.id)).toEqual(['c_2']);
  const done = comments.resolve(list, 'c_2', 'Turned it blue', 5);
  expect(done[1].done).toEqual({ note: 'Turned it blue', at: 5 });
  expect(comments.open(done)).toEqual([]);
  expect(() => comments.resolve(done, 'c_2', '', 6)).toThrow(/INVALID_TARGET/);
  expect(() => comments.resolve(list, 'c_1', '', 6)).toThrow(/INVALID_TARGET/);
  expect(() => comments.resolve(list, 'c_9', '', 6)).toThrow(/INVALID_TARGET/);
});

test('the module runs on its own, as the editor injects it', () => {
  const injected = vm.runInNewContext(`(${createComments.toString()})()`);
  expect(injected.open(injected.load(JSON.stringify([request]))).length).toBe(1);
});
