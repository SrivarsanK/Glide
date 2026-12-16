import { describe, expect, test, beforeEach, afterEach } from 'vitest';
import * as fs from 'fs';
import * as path from 'path';
import * as os from 'os';
import { buildRegistry, collectSourceFiles, watchRegistry } from '../../packages/core/src/component-registry.js';
import type { ComponentRegistry, ComponentBucket, RegistryElement } from '../../packages/core/src/component-registry.js';
import {
  sameAstroTag,
  scanRegexLiteral,
  skipBraceExpr,
  skipTemplateString,
} from '../../packages/core/src/index.js';

// ── Test helpers ──────────────────────────────────────────────────────────────

let tmpDir: string;

beforeEach(() => {
  tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'glide-registry-'));
  // Minimal package.json so detectProjectMeta works
  fs.writeFileSync(path.join(tmpDir, 'package.json'), JSON.stringify({ dependencies: { react: '*' } }));
  const srcDir = path.join(tmpDir, 'src');
  fs.mkdirSync(srcDir, { recursive: true });
});

afterEach(() => {
  fs.rmSync(tmpDir, { recursive: true, force: true });
});

function write(relPath: string, content: string): string {
  const abs = path.join(tmpDir, relPath);
  fs.mkdirSync(path.dirname(abs), { recursive: true });
  fs.writeFileSync(abs, content, 'utf-8');
  return abs;
}

function bucket(registry: ComponentRegistry, name: string): ComponentBucket | undefined {
  return registry.buckets.find(b => b.name === name);
}

// ── Tests ─────────────────────────────────────────────────────────────────────

describe('buildRegistry — JSX/TSX', () => {
  test('groups elements per named export component', () => {
    write('src/Card.tsx', `
      export function Card() {
        return (
          <div className="card">
            <h2>Title</h2>
            <p>Body</p>
          </div>
        );
      }
    `);

    const registry = buildRegistry({ projectRoot: tmpDir });
    const b = bucket(registry, 'Card');
    expect(b).toBeDefined();
    expect(b!.exportType).toBe('named');
    expect(b!.elements.length).toBeGreaterThanOrEqual(3); // div, h2, p
    const root = b!.elements.find(e => e.isRoot);
    expect(root).toBeDefined();
    expect(root!.tagName).toBe('div');
    expect(root!.classNames).toContain('card');
  });

  test('groups elements for default export component', () => {
    write('src/App.tsx', `
      export default function App() {
        return <main><span>Hello</span></main>;
      }
    `);

    const registry = buildRegistry({ projectRoot: tmpDir });
    const b = bucket(registry, 'App');
    expect(b).toBeDefined();
    expect(b!.exportType).toBe('default');
    const root = b!.elements.find(e => e.isRoot);
    expect(root!.tagName).toBe('main');
  });

  test('separates multiple components in one file', () => {
    write('src/ui.tsx', `
      export function Header() {
        return <header><nav>Nav</nav></header>;
      }
      export function Footer() {
        return <footer><small>Footer</small></footer>;
      }
    `);

    const registry = buildRegistry({ projectRoot: tmpDir });
    const names = registry.buckets.map(b => b.name);
    expect(names).toContain('Header');
    expect(names).toContain('Footer');
    // Roots should be different tags
    const hRoot = bucket(registry, 'Header')!.elements.find(e => e.isRoot);
    const fRoot = bucket(registry, 'Footer')!.elements.find(e => e.isRoot);
    expect(hRoot?.tagName).toBe('header');
    expect(fRoot?.tagName).toBe('footer');
  });

  test('arrow function component (const MyComp = () => {})', () => {
    write('src/Button.tsx', `
      export const Button = () => <button className="btn">Click</button>;
    `);

    const registry = buildRegistry({ projectRoot: tmpDir });
    const b = bucket(registry, 'Button');
    expect(b).toBeDefined();
    const root = b!.elements.find(e => e.isRoot);
    expect(root?.tagName).toBe('button');
    expect(root?.classNames).toContain('btn');
  });

  test('data-gl-source attribute used as element id', () => {
    write('src/Stamped.tsx', `
      export function Stamped() {
        return (
          <div data-gl-source="src/Stamped.tsx:3:10">
            <span data-gl-source="src/Stamped.tsx:4:12">text</span>
          </div>
        );
      }
    `);

    const registry = buildRegistry({ projectRoot: tmpDir });
    const b = bucket(registry, 'Stamped');
    const ids = b!.elements.map(e => e.id);
    expect(ids).toContain('src/Stamped.tsx:3:10');
    expect(ids).toContain('src/Stamped.tsx:4:12');
  });

  test('text content trimmed to 25 chars', () => {
    write('src/Long.tsx', `
      export function Long() {
        return <p>This is a very long piece of text that should be truncated</p>;
      }
    `);

    const registry = buildRegistry({ projectRoot: tmpDir });
    const b = bucket(registry, 'Long');
    const el = b!.elements.find(e => e.tagName === 'p');
    expect(el?.text).toBeDefined();
    expect(el!.text!.length).toBeLessThanOrEqual(25);
    expect(el!.text).toMatch(/\.\.\.$/);
  });

  test('file with no component functions treated as anonymous bucket', () => {
    write('src/template.tsx', `
      const el = <div><span>raw JSX</span></div>;
    `);

    const registry = buildRegistry({ projectRoot: tmpDir });
    expect(registry.buckets.some(b => b.file.endsWith('template.tsx'))).toBe(true);
    const b = registry.buckets.find(b => b.file.endsWith('template.tsx'))!;
    expect(b.exportType).toBe('anonymous');
    expect(b.elements[0].isRoot).toBe(true);
  });
});

describe('buildRegistry — Vue SFC', () => {
  test('creates one bucket per SFC file', () => {
    write('src/MyComp.vue', `
      <template>
        <div class="wrapper" data-gl-source="src/MyComp.vue:2:8">
          <p data-gl-source="src/MyComp.vue:3:10">Hello</p>
        </div>
      </template>
      <script>export default { name: 'MyComp' };</script>
      <style>.wrapper { color: red; }</style>
    `);

    const registry = buildRegistry({ projectRoot: tmpDir });
    const b = bucket(registry, 'MyComp');
    expect(b).toBeDefined();
    expect(b!.exportType).toBe('sfc');
    const root = b!.elements.find(e => e.isRoot);
    expect(root?.tagName).toBe('div');
    expect(root?.id).toBe('src/MyComp.vue:2:8');
    expect(root?.classNames).toContain('wrapper');
  });

  test('root element is flagged isRoot = true', () => {
    write('src/Layout.vue', `
      <template>
        <section>
          <header>Header</header>
        </section>
      </template>
    `);

    const registry = buildRegistry({ projectRoot: tmpDir });
    const b = bucket(registry, 'Layout');
    const roots = b!.elements.filter(e => e.isRoot);
    expect(roots).toHaveLength(1);
    expect(roots[0].tagName).toBe('section');
  });
});

describe('buildRegistry — Svelte', () => {
  test('creates one bucket per Svelte file', () => {
    write('src/Counter.svelte', `
      <script>let count = 0;</script>
      <div class="counter" data-gl-source="src/Counter.svelte:2:6">
        <button>Count: {count}</button>
      </div>
      <style>.counter { color: red; }</style>
    `);

    const registry = buildRegistry({ projectRoot: tmpDir });
    const b = bucket(registry, 'Counter');
    expect(b).toBeDefined();
    expect(b!.exportType).toBe('sfc');
    const root = b!.elements.find(e => e.isRoot);
    expect(root?.tagName).toBe('div');
    expect(root?.classNames).toContain('counter');
  });
});

describe('buildRegistry — HTML', () => {
  test('creates one bucket per HTML file, skips head/script/style', () => {
    write('src/index.html', `
      <!DOCTYPE html>
      <html>
        <head><title>Test</title></head>
        <body>
          <div id="app">
            <h1>Hello</h1>
          </div>
        </body>
      </html>
    `);

    const registry = buildRegistry({ projectRoot: tmpDir });
    const b = registry.buckets.find(b => b.file.endsWith('index.html'));
    expect(b).toBeDefined();
    const tags = b!.elements.map(e => e.tagName);
    expect(tags).not.toContain('head');
    expect(tags).not.toContain('script');
    expect(tags).not.toContain('style');
    // body, div, h1 present
    expect(tags).toContain('div');
    expect(tags).toContain('h1');
  });

  test('assigns unique line:column IDs with forward slashes across JSX, Vue, Svelte, Astro, and HTML', () => {
    write('src/Win.tsx', 'export function Win() {\n  return <div><span>One</span><span>Two</span></div>;\n}\n');
    write('src/View.vue', '<script setup>\nconst x = 1;\n</script>\n<template>\n  <div>\n    <p>One</p>\n    <p>Two</p>\n  </div>\n</template>\n');
    write('src/View.svelte', '<script>\nlet x = 1;\n</script>\n<section>\n  <p>One</p>\n  <p>Two</p>\n</section>\n');
    write('src/Page.astro', '---\nconst title = "Hi";\n---\n<main>\n  <h1>{title}</h1>\n  <p>Body</p>\n</main>\n');
    write('src/plain.html', '<main>\n  <p>First</p>\n  <p>Second</p>\n</main>\n');

    const registry = buildRegistry({ projectRoot: tmpDir });
    for (const name of ['Win', 'View', 'Page', 'plain']) {
      const matches = registry.buckets.filter(b => b.name === name);
      expect(matches.length).toBeGreaterThanOrEqual(1);
      for (const b of matches) {
        const ids = b.elements.map(e => e.id);
        expect(new Set(ids).size).toBe(ids.length);
        for (const el of b.elements) {
          expect(el.id).not.toContain('\\');
          expect(el.line).toBeGreaterThanOrEqual(1);
          expect(el.column).toBeGreaterThanOrEqual(1);
          expect(el.id).toMatch(/:\d+:\d+$/);
        }
      }
    }
    const astroBucket = registry.buckets.find(b => b.file.endsWith('Page.astro'))!;
    expect(astroBucket.elements.find(e => e.tagName === 'main')).toMatchObject({ line: 4, column: 1 });
    expect(astroBucket.elements.find(e => e.tagName === 'h1')).toMatchObject({ line: 5, column: 3 });
    const vueBucket = registry.buckets.find(b => b.file.endsWith('View.vue'))!;
    expect(vueBucket.elements.find(e => e.tagName === 'div')).toMatchObject({ line: 5, column: 3 });
    const svelteBucket = registry.buckets.find(b => b.file.endsWith('View.svelte'))!;
    expect(svelteBucket.elements.find(e => e.tagName === 'section')).toMatchObject({ line: 4, column: 1 });
  });
});

describe('buildRegistry — co-located CSS', () => {
  test('finds co-located .css file with same stem', () => {
    write('src/Card.tsx', `
      export function Card() { return <div className="card">Card</div>; }
    `);
    write('src/Card.css', `.card { color: blue; }`);

    const registry = buildRegistry({ projectRoot: tmpDir });
    const b = bucket(registry, 'Card');
    expect(b!.cssFiles.some(f => f.endsWith('Card.css'))).toBe(true);
  });

  test('reports empty cssFiles when no co-located CSS', () => {
    write('src/NoStyle.tsx', `
      export function NoStyle() { return <span>plain</span>; }
    `);

    const registry = buildRegistry({ projectRoot: tmpDir });
    const b = bucket(registry, 'NoStyle');
    expect(b!.cssFiles).toHaveLength(0);
  });
});

describe('buildRegistry — registry metadata', () => {
  test('includes projectRoot, generatedAt, framework', () => {
    write('src/App.tsx', `export default function App() { return <div />; }`);

    const registry = buildRegistry({ projectRoot: tmpDir });
    expect(registry.projectRoot).toBe(tmpDir);
    expect(registry.framework).toBe('react');
    expect(() => new Date(registry.generatedAt)).not.toThrow();
    expect(isNaN(new Date(registry.generatedAt).getTime())).toBe(false);
  });
});

describe('collectSourceFiles', () => {
  test('ignores node_modules and dist', () => {
    write('src/App.tsx', `export default function App() { return <div />; }`);
    write('node_modules/react/index.js', `module.exports = {};`);
    write('dist/app.js', `console.log("built");`);

    const files = collectSourceFiles(tmpDir);
    expect(files.some(f => f.includes('node_modules'))).toBe(false);
    expect(files.some(f => f.includes('dist'))).toBe(false);
    expect(files.some(f => f.endsWith('App.tsx'))).toBe(true);
  });

  test('finds files in nested subdirectories', () => {
    write('src/components/ui/Button.tsx', `export function Button() { return <button />; }`);
    write('src/pages/Home.tsx', `export function Home() { return <div />; }`);

    const files = collectSourceFiles(path.join(tmpDir, 'src'));
    expect(files.some(f => f.endsWith('Button.tsx'))).toBe(true);
    expect(files.some(f => f.endsWith('Home.tsx'))).toBe(true);
  });
});

describe('watchRegistry', () => {
  test('rebuilds on source edits under a build ancestor directory while ignoring node_modules and dist', async () => {
    const outer = fs.mkdtempSync(path.join(os.tmpdir(), 'glide-watch-reg-'));
    const projectRoot = path.join(outer, 'build', 'app');
    fs.mkdirSync(path.join(projectRoot, 'src', 'node_modules', 'dep'), { recursive: true });
    fs.mkdirSync(path.join(projectRoot, 'src', 'dist'), { recursive: true });
    fs.writeFileSync(path.join(projectRoot, 'package.json'), JSON.stringify({ dependencies: { react: '*' } }));
    fs.writeFileSync(path.join(projectRoot, 'src', 'App.tsx'), `export function App() { return <div>Initial</div>; }`);
    fs.writeFileSync(path.join(projectRoot, 'src', 'node_modules', 'dep', 'index.js'), `export const dep = 1;`);
    fs.writeFileSync(path.join(projectRoot, 'src', 'dist', 'out.js'), `export const out = 1;`);

    const updates: ComponentRegistry[] = [];
    let resolveUpdate!: (reg: ComponentRegistry) => void;
    let timeoutId!: ReturnType<typeof setTimeout>;
    const updated = new Promise<ComponentRegistry>((resolve, reject) => {
      resolveUpdate = (reg) => { clearTimeout(timeoutId); resolve(reg); };
      timeoutId = setTimeout(() => reject(new Error('Timed out waiting for watchRegistry update')), 4000);
    });

    const watcher = watchRegistry(projectRoot, reg => {
      updates.push(reg);
      if (reg.buckets.some(b => b.name === 'Hero')) resolveUpdate(reg);
    });

    try {
      await Promise.race([
        new Promise<void>(resolve => watcher.once('ready', () => resolve())),
        new Promise<void>(resolve => setTimeout(resolve, 300)),
      ]);
      fs.writeFileSync(path.join(projectRoot, 'src', 'node_modules', 'dep', 'index.js'), `export const dep = 2;`);
      fs.writeFileSync(path.join(projectRoot, 'src', 'dist', 'out.js'), `export const out = 2;`);
      await new Promise(resolve => setTimeout(resolve, 450));
      expect(updates).toHaveLength(0);

      fs.writeFileSync(path.join(projectRoot, 'src', 'App.tsx'), `export function Hero() { return <section>Updated</section>; }`);
      const next = await updated;
      expect(next.buckets.some(b => b.name === 'Hero')).toBe(true);
    } finally {
      await watcher.close();
      fs.rmSync(outer, { recursive: true, force: true });
    }
  });

  test('closing watchRegistry cancels any pending debounced rebuild', async () => {
    write('src/App.tsx', `export function App() { return <div>One</div>; }`);
    let calls = 0;
    const watcher = watchRegistry(tmpDir, () => { calls++; });
    await Promise.race([
      new Promise<void>(resolve => watcher.once('ready', () => resolve())),
      new Promise<void>(resolve => setTimeout(resolve, 300)),
    ]);
    // Watcher must handle error events without throwing uncaught exceptions.
    expect(() => watcher.emit('error', new Error('EPERM'))).not.toThrow();
    // Trigger change handler directly and close immediately before the 300ms debounce expires.
    watcher.emit('change', path.join(tmpDir, 'src', 'App.tsx'));
    await watcher.close();
    await new Promise(resolve => setTimeout(resolve, 400));
    expect(calls).toBe(0);
  });
});

describe('shared JS template scanners', () => {
  test('skipBraceExpr skips nested template literals, comments, and regex character classes', () => {
    const expr = `{ const re = /[}]/; const tpl = \`v=\${a + '}'} // }\n\`; /* } */ return re.test(tpl); } after`;
    const close = skipBraceExpr(expr, 0);
    expect(expr.slice(close).trim()).toBe('after');
    const spreadExpr = `{...typeof /}/.test(x)} rest`;
    expect(spreadExpr.slice(skipBraceExpr(spreadExpr, 0)).trim()).toBe('rest');
    const divAfterComment = `{ a // comment\n/ b } rest`;
    expect(divAfterComment.slice(skipBraceExpr(divAfterComment, 0)).trim()).toBe('rest');
    const regexAfterComment = `{ const x = // comment\n/}/; } rest`;
    expect(regexAfterComment.slice(skipBraceExpr(regexAfterComment, 0)).trim()).toBe('rest');
    expect(skipBraceExpr('{ unclosed', 0)).toBe(-1);
  });

  test('skipTemplateString handles escaped backticks and nested braces', () => {
    const code = '`hello \\`${a ? `{nested}` : "ok"}\\`!` rest';
    const close = skipTemplateString(code, 0);
    expect(code.slice(close).trim()).toBe('rest');
    expect(skipTemplateString('`unterminated', 0)).toBe(-1);
  });

  test('scanRegexLiteral finds closing slash outside character classes', () => {
    const code = '/a\\/[}]/gi + 1';
    const close = scanRegexLiteral(code, 0);
    expect(code[close]).toBe('/');
    expect(code.slice(close + 1)).toBe('gi + 1');
  });

  test('sameAstroTag matches HTML tags case-insensitively while preserving PascalCase components', () => {
    expect(sameAstroTag('div', 'DIV')).toBe(true);
    expect(sameAstroTag('Card', 'Card')).toBe(true);
    expect(sameAstroTag('Card', 'card')).toBe(false);
  });
});

describe('buildRegistry multi-framework and modern TS support', () => {
  test('scans Vue, Svelte, Astro, HTML templates and TSX with explicit resource management', () => {
    write('src/Card.vue', `<template><article><h2>Title</h2></article></template>`);
    write('src/Badge.svelte', `<script>let count = 1;</script><span>{count}</span>`);
    write('src/Banner.astro', `---\nconst title = 'Hi';\n---\n<header><h1>{title}</h1></header>`);
    write('src/widget.html', `<section><button>Go</button></section>`);
    write('src/Modern.tsx', `export function Modern() {\n  using handle = { [Symbol.dispose]() {} };\n  void handle;\n  return <main><p>Ok</p></main>;\n}`);

    const registry = buildRegistry({ projectRoot: tmpDir });
    const names = registry.buckets.map(b => `${b.exportType}:${b.name}`);
    expect(names).toEqual(expect.arrayContaining([
      'sfc:Card',
      'sfc:Badge',
      'sfc:Banner',
      'html:widget',
      'named:Modern',
    ]));
    expect(registry.buckets.find(b => b.name === 'Card')?.elements.map(e => e.tagName)).toEqual(['article', 'h2']);
    expect(registry.buckets.find(b => b.name === 'Badge')?.elements.map(e => e.tagName)).toEqual(['span']);
    expect(registry.buckets.find(b => b.name === 'Banner')?.elements.map(e => e.tagName)).toEqual(['header', 'h1']);
    expect(registry.buckets.find(b => b.name === 'widget')?.elements.map(e => e.tagName)).toEqual(['section', 'button']);
    expect(registry.buckets.find(b => b.name === 'Modern')?.elements.map(e => e.tagName)).toEqual(['main', 'p']);
  });
});
