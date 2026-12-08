import { describe, expect, test } from 'vitest';
import { decode } from '@jridgewell/sourcemap-codec';
import * as babel from '@babel/core';
import * as os from 'os';
import glideSourceStampingPlugin from '../../packages/babel-plugin/src/index.js';
import { glideSourceStamping } from '../../packages/vite-plugin/src/index.js';
import * as fs from 'fs';
import * as path from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

describe('glideSourceStamping Vite Plugin', () => {
  test('injects data-gl-source attributes in dev mode', () => {
    const plugin = glideSourceStamping();

    // Simulate configResolved for serve (dev mode)
    if (plugin.configResolved && typeof plugin.configResolved === 'function') {
      plugin.configResolved({ command: 'serve', root: '/project' } as any);
    }

    const code = `
      export function App() {
        return (
          <div className="container">
            <h1>Hello World</h1>
            <p>Test</p>
          </div>
        );
      }
    `;

    const filePath = '/project/src/App.tsx';

    if (plugin.transform) {
      const result = (plugin.transform as any).handler.call({} as any, code, filePath);
      expect(result).not.toBeNull();

      const transformedCode = (result as any).code;
      expect(transformedCode).toContain('data-gl-source="src/App.tsx:4:11"');
      expect(transformedCode).toContain('data-gl-source="src/App.tsx:5:13"');
      expect(transformedCode).toContain('data-gl-source="src/App.tsx:6:13"');
      expect(transformedCode).not.toContain('/project/src/App.tsx');
      // Bridge is injected via transformIndexHtml, NOT as a module import
      expect(transformedCode).not.toContain("import { GlideBridge");
    } else {
      throw new Error('transform method not found on plugin');
    }
  });

  test('injects external bridge script tag into index.html, propagates CSP nonces, and serves /__glide_bridge.js', async () => {
    const plugin = glideSourceStamping({ editor: false }) as any;
    await plugin.configResolved({ command: 'serve', root: '/project', base: '/sub/' });

    const html = '<html><!-- <head></head> --><head><script nonce="abc123"></script></head><body></body></html>';
    const result = plugin.transformIndexHtml.handler(html);
    expect(result).toContain('<!-- <head></head> --><head><script src="/sub/__glide_bridge.js" data-glide-bridge="1" nonce="abc123"></script><script nonce="abc123"></script></head>');

    const metaHtml = '<html><head><meta http-equiv="Content-Security-Policy" content="script-src \'nonce-meta_99\'"></head><body></body></html>';
    expect(plugin.transformIndexHtml.handler(metaHtml)).toContain(
      '<head><script src="/sub/__glide_bridge.js" data-glide-bridge="1" nonce="meta_99"></script>',
    );

    const middlewares: Array<(req: any, res: any, next: () => void) => void> = [];
    const upstreamHeaders: Record<string, any> = {};
    const removedHeaders: string[] = [];
    let writeHeadResult: Record<string, any> = {};
    let endedBody = '';
    const baseRes: any = {
      statusCode: 200,
      setHeader(k: string, v: any) { upstreamHeaders[k.toLowerCase()] = v; return this; },
      removeHeader(k: string) { removedHeaders.push(k.toLowerCase()); delete upstreamHeaders[k.toLowerCase()]; },
      writeHead(_code: number, h?: Record<string, any>) { writeHeadResult = h ?? {}; return this; },
      end(chunk?: any) { endedBody = chunk ? String(chunk) : ''; },
    };
    plugin.configureServer({
      middlewares: { use(fn: any) { middlewares.push(fn); } },
      config: { server: { port: 5173 }, logger: { info() {}, error() {} } },
    });

    // Serve bridge endpoint
    let idx = 0;
    const run = (reqUrl: string, resObj: any) => {
      idx = 0;
      const next = () => { if (idx < middlewares.length) middlewares[idx++]({ url: reqUrl, method: 'GET' }, resObj, next); };
      next();
    };
    run('/sub/__glide_bridge.js?t=1', baseRes);
    expect(baseRes.statusCode).toBe(200);
    expect(upstreamHeaders['content-type']).toBe('application/javascript; charset=utf-8');
    expect(endedBody).toContain('__glide_initialized__');
    expect(endedBody).toContain('data-gl-source');

    // Relax CSP on app HTML response (both setHeader and capitalized writeHead)
    const cspRes: any = {
      statusCode: 200,
      setHeader(k: string, v: any) { upstreamHeaders[k.toLowerCase()] = v; return this; },
      removeHeader(k: string) { removedHeaders.push(k.toLowerCase()); delete upstreamHeaders[k.toLowerCase()]; },
      writeHead(_code: number, h?: Record<string, any>) { writeHeadResult = h ?? {}; return this; },
      end() {},
    };
    run('/', cspRes);
    cspRes.setHeader('Content-Security-Policy', "default-src 'none'; script-src 'none'; frame-ancestors 'self'");
    expect(upstreamHeaders['content-security-policy']).toBe("default-src 'none'; script-src 'self'");
    expect(upstreamHeaders['content-security-policy']).not.toContain('unsafe-inline');
    cspRes.setHeader('Content-Security-Policy', "frame-ancestors 'none'");
    expect(removedHeaders).toContain('content-security-policy');
    cspRes.writeHead(200, {
      'X-Frame-Options': 'DENY',
      'Content-Security-Policy': "frame-ancestors 'none'; default-src 'self'",
    });
    expect(writeHeadResult['X-Frame-Options']).toBeUndefined();
    expect(writeHeadResult['Content-Security-Policy']).toBe("default-src 'self'");
  });

  test('does not inject data-gl-source in production build mode', () => {
    const plugin = glideSourceStamping();

    // Simulate configResolved for build (production mode)
    if (plugin.configResolved && typeof plugin.configResolved === 'function') {
      plugin.configResolved({ command: 'build', root: '/project' } as any);
    }

    const code = `
      export function App() {
        return (
          <div className="container">
            <h1>Hello World</h1>
          </div>
        );
      }
    `;

    const filePath = '/project/src/App.tsx';

    if (plugin.transform) {
      const result = (plugin.transform as any).handler.call({} as any, code, filePath);
      expect(result).toBeNull();
    }
  });

  test('skips node_modules files', () => {
    const plugin = glideSourceStamping();

    if (plugin.configResolved && typeof plugin.configResolved === 'function') {
      plugin.configResolved({ command: 'serve', root: '/project' } as any);
    }

    const code = `<div>Test</div>`;
    const filePath = '/project/node_modules/library/App.tsx';

    if (plugin.transform) {
      const result = (plugin.transform as any).handler.call({} as any, code, filePath);
      expect(result).toBeNull();
    }
  });

  test('skips non-JSX/TSX files', () => {
    const plugin = glideSourceStamping();

    if (plugin.configResolved && typeof plugin.configResolved === 'function') {
      plugin.configResolved({ command: 'serve', root: '/project' } as any);
    }

    const code = `const a = 1;`;
    const filePath = '/project/src/index.ts';

    if (plugin.transform) {
      const result = (plugin.transform as any).handler.call({} as any, code, filePath);
      expect(result).toBeNull();
    }
  });

  test('skips Vue/Svelte/Astro virtual script/style modules and Vite asset query imports', () => {
    const plugin = glideSourceStamping({ editor: false });

    if (plugin.configResolved && typeof plugin.configResolved === 'function') {
      plugin.configResolved({ command: 'serve', root: '/project' } as any);
    }

    const handler = (plugin.transform as any).handler;
    const tsCode = 'const list = ref<string[]>([]);\nconst ok = count<limit;\n';
    const cssCode = 'a > b { color: red; }\n';
    const rawHtml = '<div class="card">Hello</div>\n';

    expect(handler.call({}, tsCode, '/project/src/App.vue?vue&type=script&setup=true&lang.ts')).toBeNull();
    expect(handler.call({}, cssCode, '/project/src/App.vue?vue&type=style&index=0&scoped=1&lang.css')).toBeNull();
    expect(handler.call({}, cssCode, '/project/src/App.svelte?svelte&type=style&lang.css')).toBeNull();
    expect(handler.call({}, tsCode, '/project/src/Page.astro?astro&type=script&index=0&lang.ts')).toBeNull();
    expect(handler.call({}, cssCode, '/project/src/Page.astro?astro&type=style&index=0&lang.css')).toBeNull();
    expect(handler.call({}, rawHtml, '/project/src/App.vue?raw')).toBeNull();
    expect(handler.call({}, rawHtml, '/project/src/App.tsx?raw')).toBeNull();
    expect(handler.call({}, rawHtml, '/project/src/page.html?url')).toBeNull();
    expect(handler.call({}, rawHtml, '/project/src/page.html?inline')).toBeNull();
    expect(handler.call({}, tsCode, '/project/src/worker.tsx?worker')).toBeNull();
    expect(handler.call({}, tsCode, '/project/src/worker.tsx?sharedworker')).toBeNull();

    // Regular files and HMR cache-busted module queries still stamp.
    const stampedVue = handler.call({}, '<template><div v-if="a<b">Hi</div></template>', '/project/src/App.vue?t=1700000000');
    expect(stampedVue).not.toBeNull();
    expect(stampedVue.code).toContain('<div data-gl-source="src/App.vue:1:11" v-if="a<b">Hi</div>');
  });

  test('never injects legacy position sidecars into the development app', () => {
    const plugin = glideSourceStamping();

    const mockRoot = path.resolve(__dirname, '../../tmp-test-root');
    if (!fs.existsSync(mockRoot)) {
      fs.mkdirSync(mockRoot, { recursive: true });
    }
    const posFile = path.join(mockRoot, 'glide-positions.json');
    const mockPositions = {
      'src/App.tsx:10:5': { position: 'relative', left: '10px' },
      'src/App.tsx:20:5': null
    };
    fs.writeFileSync(posFile, JSON.stringify(mockPositions), 'utf-8');

    if (plugin.configResolved && typeof plugin.configResolved === 'function') {
      plugin.configResolved({ command: 'serve', root: mockRoot } as any);
    }

    try {
      if (plugin.transformIndexHtml) {
        const html = '<html><head></head><body></body></html>';
        const result = (plugin.transformIndexHtml as any).handler(html);

        expect(result).not.toContain('src/App.tsx:10:5');
        expect(result).not.toContain('__glide_positions__');
        expect(result).not.toContain('glide:positions-updated');
        expect(result).not.toContain('src/App.tsx:20:5');
      }
    } finally {
      if (fs.existsSync(posFile)) {
        fs.unlinkSync(posFile);
      }
      if (fs.existsSync(mockRoot)) {
        fs.rmdirSync(mockRoot);
      }
    }
  });

  test('babel-plugin skips Fragment / React.Fragment / aliased Fragment and guards NODE_ENV=production', () => {
    const code = `
      import React, { Fragment, Fragment as F } from 'react';
      export function App() {
        return (
          <React.Fragment>
            <Fragment>
              <F>
                <div>Hello</div>
              </F>
            </Fragment>
          </React.Fragment>
        );
      }
    `;
    const devOut = babel.transformSync(code, {
      filename: '/project/src/App.tsx',
      configFile: false,
      babelrc: false,
      parserOpts: { plugins: ['jsx', 'typescript'] },
      plugins: [glideSourceStampingPlugin],
    })!.code!;
    expect(devOut).toContain('<React.Fragment>');
    expect(devOut).toContain('<Fragment>');
    expect(devOut).toContain('<F>');
    expect(devOut).toContain('project/src/App.tsx:8:17">Hello</div>');

    const prevEnv = process.env.NODE_ENV;
    process.env.NODE_ENV = 'production';
    try {
      const prodOut = babel.transformSync(code, {
        filename: '/project/src/App.tsx',
        configFile: false,
        babelrc: false,
        parserOpts: { plugins: ['jsx', 'typescript'] },
        plugins: [glideSourceStampingPlugin],
      })!.code!;
      expect(prodOut).not.toContain('data-gl-source');
    } finally {
      if (prevEnv === undefined) delete process.env.NODE_ENV;
      else process.env.NODE_ENV = prevEnv;
    }
  });

  test('vite-plugin awaits configResolved, guards SSR window in HMR snippet, and ignores Astro frontmatter/comment <head>', async () => {
    const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'glide-vite-cfg-'));
    try {
      fs.writeFileSync(path.join(tmpRoot, 'glide.config.json'), JSON.stringify({ sourceAttribute: 'data-custom-source' }), 'utf-8');
      const plugin = glideSourceStamping({ editor: false }) as any;
      await plugin.configResolved({ command: 'serve', root: tmpRoot });

      const jsxRes = plugin.transform.handler.call({}, 'export const A = () => <div>Hi</div>;', path.join(tmpRoot, 'src', 'A.tsx'));
      expect(jsxRes.code).toContain('data-custom-source=');
      expect(jsxRes.code).toContain("typeof window !== 'undefined' && window !== window.top");

      const astroPage = [
        '---',
        'const fake = "<head><title>Not real</title></head>";',
        'const md = `\n---\n<head><title>Nested</title></head>\n---\n`;',
        '---',
        '<!-- <head>commented</head> -->',
        '<html>',
        '  <head><title>Real</title></head>',
        '  <body><main>Hi</main></body>',
        '</html>',
      ].join('\n');
      const astroRes = plugin.transform.handler.call({}, astroPage, path.join(tmpRoot, 'src', 'pages', 'index.astro'));
      expect(astroRes.code).toContain('const fake = "<head><title>Not real</title></head>";');
      expect(astroRes.code).toContain('<head><title>Nested</title></head>');
      expect(astroRes.code).toContain('<!-- <head>commented</head> -->');
      expect(astroRes.code).toContain('  <head><script is:inline src="/__glide_bridge.js" data-glide-bridge="1"></script>');
    } finally {
      fs.rmSync(tmpRoot, { recursive: true, force: true });
    }
  });

  test('skips React non-DOM wrappers and R3F intrinsics while keeping SVG filters, relative rootDir, modern TSX, and V3 source maps intact', () => {
    const plugin = glideSourceStamping({ editor: false }) as any;
    plugin.configResolved({ command: 'serve', root: '/repo' });

    const code = [
      "import cfg from './cfg.json' with { type: 'json' };",
      "import React, { StrictMode, Profiler, Suspense as Wait } from 'react';",
      'function dec(_v: any, _ctx: any) {}',
      'class Model { @dec accessor name = cfg.name; }',
      'export function Scene() {',
      '  using _g = { [Symbol.dispose]() {} };',
      '  return (',
      '    <Wait fallback={<div />}>',
      '      <StrictMode><Profiler id="p" onRender={() => {}}><React.Suspense><ThemeContext.Provider value={1}><ThemeContext.Consumer>{() => (',
      '        <section className="a"><List<string> items={[]}/>',
      '          <mesh><boxGeometry /><meshStandardMaterial /><ambientLight /></mesh>',
      '          <svg><defs><linearGradient id="g" /><filter><fePointLight x={1} /><feDistantLight azimuth={2} /></filter></defs></svg>',
      '          <Button label={new Model().name} />',
      '        </section>',
      '      )}</ThemeContext.Consumer></ThemeContext.Provider></React.Suspense></Profiler></StrictMode>',
      '    </Wait>',
      '  );',
      '}',
      '',
    ].join('\n');

    // 1. Standalone babel-plugin honors rootDir and skips all non-DOM wrappers & R3F intrinsics.
    const babelOut = babel.transformSync(code, {
      filename: '/repo/src/Scene.tsx',
      configFile: false,
      babelrc: false,
      parserOpts: { plugins: ['jsx', 'typescript', 'decorators-legacy', 'decoratorAutoAccessors', 'explicitResourceManagement', 'importAttributes'] },
      plugins: [[glideSourceStampingPlugin, { rootDir: '/repo' }]],
    })!.code!;
    for (const skipped of ['<Wait', '<StrictMode', '<Profiler', '<React.Suspense', '<ThemeContext.Provider', '<ThemeContext.Consumer', '<mesh', '<boxGeometry', '<meshStandardMaterial', '<ambientLight']) {
      expect(babelOut).toContain(skipped);
      expect(babelOut).not.toMatch(new RegExp(`${skipped.replace('.', '\\.')}\\b[^{>]*data-gl-source`));
    }
    expect(babelOut).toContain('data-gl-source="src/Scene.tsx:');

    // 2. vite-plugin parses modern TSX via offset splicing, stamps SVG fe* filters, and produces accurate V3 sourcemaps.
    const viteRes = plugin.transform.handler.call({}, code, '/repo/src/Scene.tsx');
    expect(viteRes).not.toBeNull();
    const out: string = viteRes.code;
    for (const skipped of ['<Wait', '<StrictMode', '<Profiler', '<React.Suspense', '<ThemeContext.Provider', '<ThemeContext.Consumer', '<mesh', '<boxGeometry', '<meshStandardMaterial', '<ambientLight']) {
      expect(out).not.toMatch(new RegExp(`${skipped.replace('.', '\\.')}\\b[^{>]*data-gl-source`));
    }
    expect(out).toContain('<List<string> items={[]} data-gl-source="src/Scene.tsx:10:32"/>');
    expect(out).toContain('<linearGradient id="g" data-gl-source="src/Scene.tsx:12:22" />');
    expect(out).toContain('<fePointLight x={1} data-gl-source="src/Scene.tsx:12:55" />');
    expect(out).toContain('<feDistantLight azimuth={2} data-gl-source="src/Scene.tsx:12:77" />');
    expect(out).toContain('<Button label={new Model().name} data-gl-source="src/Scene.tsx:13:11" />');

    // Verify decoded V3 source map maps same-line elements after an insertion back to original columns.
    const decoded = decode(viteRes.map.mappings);
    const line10Orig = code.split('\n')[9];
    const line10Gen = out.split('\n')[9];
    const origListCol = line10Orig.indexOf('<List');
    const genListCol = line10Gen.indexOf('<List');
    const line10Segments = decoded[9];
    const postSectionSeg = line10Segments.filter(seg => seg[0] <= genListCol).at(-1)!;
    expect(postSectionSeg).toBeDefined();
    expect(genListCol - postSectionSeg[0]).toBe(origListCol - postSectionSeg[3]!);
    expect(decoded[12][0]).toEqual([0, 0, 12, 0]);
  });
});
