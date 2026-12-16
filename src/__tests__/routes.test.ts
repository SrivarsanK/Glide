import { afterEach, expect, test } from 'vitest';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { listRoutes } from '../../packages/core/src/routes.js';

const roots: string[] = [];
afterEach(() => { for (const root of roots.splice(0)) fs.rmSync(root, { recursive: true, force: true }); });
function project(deps: Record<string, string>, files: string[]) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'glide-routes-'));
  roots.push(root);
  fs.writeFileSync(path.join(root, 'package.json'), JSON.stringify({ dependencies: deps }));
  for (const file of files) { fs.mkdirSync(path.dirname(path.join(root, file)), { recursive: true }); fs.writeFileSync(path.join(root, file), ''); }
  return root;
}
const paths = (root: string) => listRoutes(root).map(route => (route.dynamic ? '~' : '') + route.path);

test('Next.js App Router: groups, slots and private folders add nothing to the URL', () => {
  const root = project({ next: '15', react: '19' }, ['app/page.tsx', 'app/(marketing)/pricing/page.tsx', 'app/blog/[slug]/page.tsx',
    'app/@modal/login/page.tsx', 'app/_lib/page.tsx', 'app/layout.tsx', 'src/app/docs/page.mdx']);
  // app/ exists, so Next.js ignores src/app/.
  expect(paths(root)).toEqual(['/', '~/blog/[slug]', '/login', '/pricing']);
  expect(listRoutes(root).find(route => route.path === '/pricing')!.file).toBe('app/(marketing)/pricing/page.tsx');
});

test('Next.js Pages Router: index pages, and no api or reserved files', () => {
  const root = project({ next: '15' }, ['pages/index.tsx', 'pages/about.tsx', 'pages/blog/index.tsx', 'pages/api/hello.ts',
    'pages/_app.tsx', 'pages/_document.tsx', 'pages/_error.tsx', 'src/pages/team.jsx']);
  expect(paths(root)).toEqual(['/', '/about', '/blog']);
});

test('Next.js falls back to src/app and src/pages when the root folders are missing', () => {
  expect(paths(project({ next: '15' }, ['src/app/docs/page.mdx', 'src/pages/team.jsx']))).toEqual(['/docs', '/team']);
});

test('SvelteKit and Astro routes', () => {
  expect(paths(project({ '@sveltejs/kit': '2', svelte: '5' }, ['src/routes/+page.svelte', 'src/routes/(app)/settings/+page.svelte',
    'src/routes/+layout.svelte', 'src/routes/posts/[id]/+page.svelte']))).toEqual(['/', '~/posts/[id]', '/settings']);
  expect(paths(project({ astro: '5' }, ['src/pages/index.astro', 'src/pages/blog/[slug].astro', 'src/pages/about.md', 'src/pages/styles.css'])))
    .toEqual(['/', '/about', '~/blog/[slug]']);
  // React beside Astro still means Astro; @ and mixed segments are Astro's own; _ files are not routed.
  expect(paths(project({ astro: '5', react: '19', '@astrojs/react': '4' }, ['src/pages/@team/about.astro', 'src/pages/post-[slug].astro',
    'src/pages/_draft.astro', 'src/pages/_components/Card.astro']))).toEqual(['/@team/about', '~/post-[slug]']);
});

test('SvelteKit includes named-layout and layout-reset pages, but not layout or error components', () => {
  const root = project({ '@sveltejs/kit': '2', svelte: '5' }, [
    'src/routes/+page.svelte',
    'src/routes/login/+page@.svelte',
    'src/routes/(app)/settings/+page@(app).svelte',
    'src/routes/posts/[id]/+page@posts.svelte',
    'src/routes/ignored/+layout@.svelte',
    'src/routes/ignored/+error.svelte',
  ]);
  expect(listRoutes(root)).toEqual([
    { path: '/', file: 'src/routes/+page.svelte', dynamic: false },
    { path: '/login', file: 'src/routes/login/+page@.svelte', dynamic: false },
    { path: '/posts/[id]', file: 'src/routes/posts/[id]/+page@posts.svelte', dynamic: true },
    { path: '/settings', file: 'src/routes/(app)/settings/+page@(app).svelte', dynamic: false },
  ]);
});

test('Astro includes HTML pages and folder indexes without exposing private files or folders', () => {
  const root = project({ astro: '5' }, [
    'src/pages/privacy.html',
    'src/pages/docs/index.html',
    'src/pages/_preview.html',
    'src/pages/_internal/index.html',
  ]);
  expect(listRoutes(root)).toEqual([
    { path: '/docs', file: 'src/pages/docs/index.html', dynamic: false },
    { path: '/privacy', file: 'src/pages/privacy.html', dynamic: false },
  ]);
});

test('Nuxt 4 (app/pages) routes: index mapping, nested folders and dynamic segments', () => {
  const root = project({ nuxt: '4' }, ['app/pages/index.vue', 'app/pages/about.vue', 'app/pages/blog/index.vue',
    'app/pages/blog/post.vue', 'app/pages/blog/[slug].vue', 'app/pages/[...slug].vue', 'app/pages/[[optional]].vue',
    'app/pages/styles.css', 'app/pages/foo.ts', 'app/pages/bar.d.ts']);
  const found = listRoutes(root);
  expect(found.map(route => (route.dynamic ? '~' : '') + route.path)).toEqual(['/', '~/[...slug]', '~/[[optional]]', '/about', '/blog', '~/blog/[slug]', '/blog/post']);
  expect(found.find(route => route.path === '/')!.file).toBe('app/pages/index.vue');
  expect(found.find(route => route.path === '/blog')!.file).toBe('app/pages/blog/index.vue');
  expect(found.find(route => route.path === '/blog/post')!.file).toBe('app/pages/blog/post.vue');
  expect(found.find(route => route.path === '/blog/[slug]')!.dynamic).toBe(true);
  expect(found.find(route => route.path === '/').dynamic).toBe(false);
  expect(found.find(route => route.path === '/about')!.dynamic).toBe(false);
});

test('Nuxt 3 (pages/) routes', () => {
  const root = project({ nuxt: '3' }, ['pages/index.vue', 'pages/about.vue', 'pages/blog/index.vue', 'pages/blog/[id].vue']);
  expect(paths(root)).toEqual(['/', '/about', '/blog', '~/blog/[id]']);
  expect(listRoutes(root).find(route => route.path === '/blog')!.file).toBe('pages/blog/index.vue');
});

test('Nuxt prefers app/pages over pages', () => {
  expect(paths(project({ nuxt: '4' }, ['app/pages/index.vue', 'pages/index.vue', 'pages/legacy.vue'])))
    .toEqual(['/']);
  // app/pages/ takes precedence even in a Nuxt 3 project when it exists.
  expect(paths(project({ nuxt: '3' }, ['pages/index.vue', 'app/pages/ignored.vue']))).toEqual(['/ignored']);
});

test('a plain Vite app has no file routes', () => {
  expect(listRoutes(project({ react: '19', vite: '6' }, ['src/App.tsx', 'src/pages/Home.tsx']))).toEqual([]);
});
