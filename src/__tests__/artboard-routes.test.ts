import { expect, test } from 'vitest';
import { fillRoute, routeParams } from '../../packages/overlay/src/artboards.js';

test('a route lists the values it needs, in order', () => {
  expect(routeParams('/about')).toEqual([]);
  expect(routeParams('/blog/[slug]')).toEqual([{ name: 'slug', rest: false, optional: false }]);
  expect(routeParams('/[lang]/docs/[...path]/[[...tail]]')).toEqual([
    { name: 'lang', rest: false, optional: false }, { name: 'path', rest: true, optional: false }, { name: 'tail', rest: true, optional: true },
  ]);
  expect(routeParams('/post-[id]')).toEqual([{ name: 'id', rest: false, optional: false }]);
});

test('values fill the segments they belong to', () => {
  expect(fillRoute('/about', [])).toBe('/about');
  expect(fillRoute('/', [])).toBe('/');
  expect(fillRoute('/blog/[slug]', ['hello-world'])).toBe('/blog/hello-world');
  expect(fillRoute('/docs/[...path]', ['a/b/c'])).toBe('/docs/a/b/c');
  expect(fillRoute('/post-[id]', ['7'])).toBe('/post-7');
  expect(fillRoute('/[lang]/blog/[slug]', ['en', 'x'])).toBe('/en/blog/x');
  // Optional segments may stay empty.
  expect(fillRoute('/docs/[[...path]]', [''])).toBe('/docs');
  expect(fillRoute('/docs/[[...path]]', ['intro'])).toBe('/docs/intro');
  expect(fillRoute('/[[lang]]', [])).toBe('/');
});

test('a value cannot leave its segment, add a query, a fragment, an origin or another path', () => {
  expect(fillRoute('/blog/[slug]', ['a?x=1#top'])).toBe('/blog/a%3Fx%3D1%23top');
  expect(fillRoute('/blog/[slug]', ['a b'])).toBe('/blog/a%20b');
  expect(fillRoute('/blog/[slug]', ['%2e%2e'])).toBe('/blog/%252e%252e');
  for (const bad of ['', '  ', '.', '..', 'a/b', '/etc', 'a\\b', 'a\nb', 'a\u0000b', 'a\u007fb']) {
    expect(fillRoute('/blog/[slug]', [bad]), JSON.stringify(bad)).toBeNull();
  }
  for (const bad of ['a/../b', 'a//b', '/a', 'a/.']) expect(fillRoute('/docs/[...path]', [bad]), bad).toBeNull();
  // Too few values for a required segment.
  expect(fillRoute('/[a]/[b]', ['x'])).toBeNull();
});

test('only a path that starts with one slash is a route', () => {
  for (const bad of ['', 'about', '//evil.example/x', 'https://evil.example/', '/a\\b', '/a?x=1', '/a#top', '/a\u0000/b', '/a/../b']) {
    expect(fillRoute(bad, []), JSON.stringify(bad)).toBeNull();
  }
  // Optional segments adjacent to dots must not collapse into dot segments, and lone surrogates must return null.
  expect(fillRoute('/[[a]].[[b]]', ['', ''])).toBeNull();
  expect(fillRoute('/[[a]]..[[b]]', ['', ''])).toBeNull();
  expect(fillRoute('/blog/[slug]', ['\uD800'])).toBeNull();
});
