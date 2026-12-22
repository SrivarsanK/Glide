import { afterEach, describe, expect, it } from 'vitest';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import WebSocket from 'ws';
import {
  ANIMATION_PRESETS,
  ANIMATION_TRIGGERS,
  animationTokens,
  checkedAnimationSpec,
  defaultTailwindTheme,
  detectTemplateJsAnimation,
  extractAnimationClasses,
  parseAnimationShorthand,
  readPlainCssAnimation,
  readV4Animation,
  writePlainCssAnimation,
  writeV4Animation,
  type AnimationSpec,
} from '@srivarsank/core';
import {
  inspectJSXAnimation,
  readV3Animation,
  transformJSXBatch,
  writeV3Animation,
} from '@srivarsank/ast-writer';
import { getEditorHTML } from '@srivarsank/overlay';
import { GlideServer } from '@srivarsank/server';
import { contentDigest } from '../../packages/server/src/mutation-service.js';
import { transformTemplateBatch } from '../../packages/server/src/template-mutations.js';

const tempDirs: string[] = [];

function makeTempProject(files: Record<string, string>): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'glide-e4-'));
  tempDirs.push(dir);
  for (const [rel, content] of Object.entries(files)) {
    const full = path.join(dir, rel);
    fs.mkdirSync(path.dirname(full), { recursive: true });
    fs.writeFileSync(full, content, 'utf8');
  }
  return dir;
}

afterEach(() => {
  while (tempDirs.length) {
    const dir = tempDirs.pop()!;
    try { fs.rmSync(dir, { recursive: true, force: true }); } catch {}
  }
});

async function connectWs(server: GlideServer): Promise<{ ws: WebSocket; send: (msg: Record<string, unknown>) => Promise<any> }> {
  const port = (server as any).servedPort();
  const token = (server as any).sessionToken;
  const ws = new WebSocket(`ws://127.0.0.1:${port}`, { headers: { Origin: `http://127.0.0.1:${port}` } });
  const queue: any[] = [];
  const waiters: Array<(msg: any) => boolean> = [];

  ws.on('message', raw => {
    const msg = JSON.parse(String(raw));
    for (let i = 0; i < waiters.length; i++) {
      if (waiters[i](msg)) {
        waiters.splice(i, 1);
        return;
      }
    }
    queue.push(msg);
  });

  await new Promise<void>((resolve, reject) => {
    ws.once('open', () => resolve());
    ws.once('error', reject);
  });

  const waitFor = (pred: (msg: any) => boolean) => new Promise<any>((resolve, reject) => {
    const existing = queue.findIndex(pred);
    if (existing >= 0) {
      resolve(queue.splice(existing, 1)[0]);
      return;
    }
    const timer = setTimeout(() => reject(new Error('Timed out waiting for WS message')), 5000);
    waiters.push(msg => {
      if (!pred(msg)) return false;
      clearTimeout(timer);
      resolve(msg);
      return true;
    });
  });

  ws.send(JSON.stringify({ type: 'hello', token }));
  await waitFor(m => m.type === 'authenticated');

  return {
    ws,
    send: async (msg: Record<string, unknown>) => {
      ws.send(JSON.stringify(msg));
      if (msg.type === 'inspect-animation') {
        return waitFor(m => m.type === 'element-animation' && m.requestId === msg.requestId);
      }
      return waitFor(m => m.type === 'status');
    },
  };
}

describe('E4 core animation presets, validation, and shorthand parsing', () => {
  it('validates and roundtrips all presets across enter, in-view, and loop triggers', () => {
    for (const trigger of ANIMATION_TRIGGERS) {
      for (const preset of ANIMATION_PRESETS) {
        const spec = checkedAnimationSpec({
          trigger,
          preset,
          duration: trigger === 'loop' ? '1.2s' : '600ms',
          delay: '150ms',
          easing: 'cubic-bezier(0.34, 1.56, 0.64, 1)',
          repeat: trigger === 'loop' ? 'infinite' : '2',
        });
        expect(spec.duration).toBe(trigger === 'loop' ? '1200ms' : '600ms');
        expect(spec.easing).toBe('cubic-bezier(0.34,1.56,0.64,1)');

        const tokens = animationTokens(spec);
        expect(tokens.tailwindClasses).toContain('motion-safe:');
        if (trigger === 'in-view') {
          expect(tokens.tailwindClasses).toContain('supports-[animation-timeline:view()]:animate-');
          expect(tokens.tailwindClasses).toContain('glide-view-timeline');
        }
        const parsed = parseAnimationShorthand(tokens.cssValue, trigger === 'in-view');
        expect(parsed).toEqual(spec);
      }
    }
  });

  it('produces distinct tokens for different timing parameters and rejects invalid inputs', () => {
    const a = animationTokens(checkedAnimationSpec({ trigger: 'enter', preset: 'fade' }));
    const b = animationTokens(checkedAnimationSpec({ trigger: 'enter', preset: 'fade', duration: '800ms', delay: '200ms' }));
    expect(a.tokenName).toBe('glide-fade');
    expect(b.tokenName).toBe('glide-fade-800ms-d200ms');
    expect(a.tokenName).not.toBe(b.tokenName);

    expect(() => checkedAnimationSpec({ trigger: 'in-view', preset: 'fade', repeat: 'infinite' })).toThrow(/INVALID_OPERATION/);
    expect(() => checkedAnimationSpec({ trigger: 'enter', preset: 'fade', duration: '0ms' })).toThrow(/INVALID_OPERATION/);
    expect(() => checkedAnimationSpec({ trigger: 'enter', preset: 'fade', easing: 'ease-out; color: red' })).toThrow(/INVALID_OPERATION/);
    expect(() => checkedAnimationSpec({ trigger: 'enter', preset: 'fade', easing: 'cubic-bezier(2,0,0,1)' })).toThrow(/INVALID_OPERATION/);
    expect(() => checkedAnimationSpec({ trigger: 'enter', preset: 'bounce' as any })).toThrow(/INVALID_OPERATION/);
  });

  it('extracts base-scope animation classes while ignoring responsive/hover-scoped animate-* classes', () => {
    const extracted = extractAnimationClasses('p-4 md:animate-pulse hover:animate-bounce motion-safe:supports-[animation-timeline:view()]:animate-glide-slide-up-view glide-view-timeline');
    expect(extracted).toEqual({
      tailwindToken: 'glide-slide-up-view',
      hasViewTimeline: true,
      cssClass: null,
      customClass: null,
    });
    expect(extractAnimationClasses('p-4 animate-spin')).toEqual({
      tailwindToken: null,
      hasViewTimeline: false,
      cssClass: null,
      customClass: 'animate-spin',
    });
  });
});

describe('E4 Tailwind v4, Tailwind v3, and plain CSS writers/readers', () => {
  it('writes and reads Tailwind v4 @theme --animate-*, @keyframes, and safe in-view @supports rule', () => {
    const baseCss = '@import "tailwindcss";\n\n@theme {\n  --color-brand: #0d99ff;\n}\n';
    const spec: AnimationSpec = {
      trigger: 'in-view',
      preset: 'slide-up',
      duration: '650ms',
      delay: '100ms',
      easing: 'ease-out',
      repeat: '1',
    };
    const tokens = animationTokens(spec);
    const next = writeV4Animation(baseCss, spec);

    expect(next).toContain('--color-brand: #0d99ff;');
    expect(next).toContain(`--animate-${tokens.tokenName}: ${tokens.cssValue};`);
    expect(next).toContain('@keyframes glide-slide-up');
    expect(next).toContain('@media (prefers-reduced-motion: no-preference)');
    expect(next).toContain('@supports (animation-timeline: view())');
    expect(next).toContain('.glide-view-timeline');
    expect(next).toContain('animation-timeline: view()');

    // Idempotent when written twice (no duplicate @keyframes or .glide-view-timeline).
    const twice = writeV4Animation(next, spec);
    expect(twice.match(/@keyframes glide-slide-up/g)?.length).toBe(1);
    expect(twice.match(/\.glide-view-timeline/g)?.length).toBe(1);

    expect(readV4Animation(next, tokens.tokenName, true)).toEqual(spec);
  });

  it('writes and reads Tailwind v3 theme.extend.animation and keyframes, refusing spread configs', () => {
    const cfg = `export default {\n  content: ['./src/**/*.{ts,tsx}'],\n  theme: {\n    extend: {\n      colors: { brand: '#0d99ff' },\n    },\n  },\n};\n`;
    const spec: AnimationSpec = {
      trigger: 'loop',
      preset: 'scale',
      duration: '1500ms',
      delay: '0ms',
      easing: 'ease-in-out',
      repeat: 'infinite',
    };
    const tokens = animationTokens(spec);
    const next = writeV3Animation(cfg, spec);
    expect(next).toContain("brand: '#0d99ff'");
    expect(next).toContain(tokens.tokenName);
    expect(next).toContain('glide-scale-loop');
    expect(readV3Animation(next, tokens.tokenName, false)).toEqual(spec);

    const spreadCfg = 'const shared = {};\nexport default { ...shared, theme: { extend: {} } };\n';
    expect(() => writeV3Animation(spreadCfg, spec)).toThrow(/UNSUPPORTED_OPERATION/);
  });

  it('writes plain CSS animations inside prefers-reduced-motion and wraps in-view inside @supports so unsupported browsers stay visible', () => {
    const baseCss = 'body { margin: 0; }\n';
    const enterSpec = checkedAnimationSpec({ trigger: 'enter', preset: 'blur', duration: '400ms' });
    const inViewSpec = checkedAnimationSpec({ trigger: 'in-view', preset: 'fade', duration: '500ms' });
    let css = writePlainCssAnimation(baseCss, enterSpec);
    css = writePlainCssAnimation(css, inViewSpec);

    expect(css).toContain('@keyframes glide-blur-in');
    expect(css).toContain('@keyframes glide-fade-in');
    expect(css).toContain('@media (prefers-reduced-motion: no-preference)');
    expect(css).toContain('@supports (animation-timeline: view())');
    expect(css).toContain('.glide-anim-blur-400ms');
    expect(css).toContain('.glide-anim-fade-view');
    // Unconditional .glide-anim-fade-view must not exist outside @supports (prevents stuck opacity: 0).
    const supportsIndex = css.indexOf('@supports (animation-timeline: view())');
    const viewClassIndex = css.indexOf('.glide-anim-fade-view');
    expect(supportsIndex).toBeGreaterThan(-1);
    expect(viewClassIndex).toBeGreaterThan(supportsIndex);

    expect(readPlainCssAnimation(css, animationTokens(enterSpec).cssClassName)).toEqual(enterSpec);
    expect(readPlainCssAnimation(css, animationTokens(inViewSpec).cssClassName)).toEqual(inViewSpec);
  });
});

describe('E4 ast-writer class rule and JS animation detection', () => {
  it('replaces and clears base animation classes while preserving scoped classes and cn() expressions', () => {
    const theme = { ...defaultTailwindTheme(), version: 4 as const };
    const source = `import { cn } from './cn';\nconst Card = () => <div className={cn("p-4 md:animate-pulse motion-safe:animate-glide-fade", true && "rounded")}>Hi</div>;\n`;
    const updated = transformJSXBatch(source, [{
      line: 2, column: 20,
      change: { type: 'class', property: 'animation', value: 'motion-safe:supports-[animation-timeline:view()]:animate-glide-slide-up-view glide-view-timeline' },
    }], { theme }).code;
    expect(updated).toContain('p-4 md:animate-pulse motion-safe:supports-[animation-timeline:view()]:animate-glide-slide-up-view glide-view-timeline');
    expect(updated).not.toContain('motion-safe:animate-glide-fade');

    const cleared = transformJSXBatch(updated, [{
      line: 2, column: 20,
      change: { type: 'class', property: 'animation', value: '' },
    }], { theme }).code;
    expect(cleared).toContain('cn("p-4 md:animate-pulse", true && "rounded")');
    expect(cleared).not.toContain('glide-view-timeline');
    expect(cleared).not.toContain('glide-slide-up');

    expect(() => transformJSXBatch(source, [{
      line: 2, column: 20,
      change: { type: 'class', property: 'animation', value: 'bg-red-500' },
    }], { theme })).toThrow(/INVALID_OPERATION/);
  });

  it('edits animation classes across Vue and HTML templates through transformTemplateBatch', () => {
    const theme = { ...defaultTailwindTheme(), version: 4 as const };
    const vue = '<template>\n  <section class="p-4 motion-safe:animate-glide-fade">Hello</section>\n</template>\n';
    const next = transformTemplateBatch('Card.vue', vue, [{
      line: 2, column: 3,
      change: { type: 'class', property: 'animation', value: 'motion-safe:animate-glide-scale-loop' },
    }], theme).code;
    expect(next).toContain('class="p-4 motion-safe:animate-glide-scale-loop"');

    const cleared = transformTemplateBatch('Card.vue', next, [{
      line: 2, column: 3,
      change: { type: 'class', property: 'animation', value: '' },
    }], theme).code;
    expect(cleared).toContain('class="p-4"');
  });

  it('detects Framer Motion, GSAP, AOS, Svelte, and Vue JS animations without false positives', () => {
    const framerTag = `import { motion } from 'framer-motion';\nexport const A = () => <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }}>Hi</motion.div>;\n`;
    expect(inspectJSXAnimation(framerTag, 2, 24).jsAnimation?.library).toBe('framer-motion');

    const framerProps = `export const A = () => <Card whileInView={{ opacity: 1 }}>Hi</Card>;\n`;
    expect(inspectJSXAnimation(framerProps, 1, 24).jsAnimation?.library).toBe('framer-motion');

    const gsapRef = `import gsap from 'gsap';\nexport const A = () => {\n  const boxRef = useRef(null);\n  useEffect(() => { gsap.to(boxRef.current, { x: 40 }); }, []);\n  return <div ref={boxRef} className="p-4">Box</div>;\n};\n`;
    expect(inspectJSXAnimation(gsapRef, 5, 10).jsAnimation?.library).toBe('gsap');

    const plain = `export const A = () => <div id="hero" className="p-4">Plain</div>;\n`;
    expect(inspectJSXAnimation(plain, 1, 24)).toEqual({
      className: 'p-4',
      dynamicClassName: false,
      jsAnimation: null,
    });

    expect(detectTemplateJsAnimation('<div transition:fade>', '<div transition:fade>Hi</div>')?.library).toBe('motion-js');
    expect(detectTemplateJsAnimation('<div v-motion>', '<div v-motion>Hi</div>')?.library).toBe('motion-js');
    expect(detectTemplateJsAnimation('<div id="hero">', '<script>import gsap from "gsap"; gsap.from("#hero", { y: 20 });</script><div id="hero"></div>', { id: 'hero' })?.library).toBe('gsap');
    expect(detectTemplateJsAnimation('<div id="hero">', '<div id="hero"></div>', { id: 'hero' })).toBeNull();
  });
});

describe('E4 GlideServer WS end-to-end transactions, read-back, undo, and JS refusal', () => {
  it('applies, inspects, undoes, and redoes a Tailwind v4 in-view animation atomically across component + CSS', async () => {
    const originalApp = `export function App() {\n  return <section className="p-6">Hero</section>;\n}\n`;
    const originalCss = `@import "tailwindcss";\n\n@theme {\n  --color-accent: #0d99ff;\n}\n`;
    const root = makeTempProject({
      'src/App.tsx': originalApp,
      'src/index.css': originalCss,
    });
    const server = new GlideServer(0, 5173, undefined, root);
    await server.start();
    const { ws, send } = await connectWs(server);
    try {
      const spec: AnimationSpec = {
        trigger: 'in-view',
        preset: 'slide-up',
        duration: '600ms',
        delay: '100ms',
        easing: 'cubic-bezier(0.34,1.56,0.64,1)',
        repeat: '1',
      };
      const missingDigest = await send({
        type: 'apply-animation',
        file: 'src/App.tsx',
        line: 2,
        column: 10,
        animation: spec,
      });
      expect(missingDigest.success).toBe(false);
      expect(missingDigest.error).toMatch(/STALE_DIGEST/);
      expect(fs.readFileSync(path.join(root, 'src/App.tsx'), 'utf8')).toBe(originalApp);
      expect(fs.readFileSync(path.join(root, 'src/index.css'), 'utf8')).toBe(originalCss);

      const applied = await send({
        type: 'apply-animation',
        file: 'src/App.tsx',
        line: 2,
        column: 10,
        expectedDigest: contentDigest(originalApp),
        animation: spec,
      });
      expect(applied.success).toBe(true);
      expect(applied.changedFiles.length).toBe(2);

      const appAfter = fs.readFileSync(path.join(root, 'src/App.tsx'), 'utf8');
      const cssAfter = fs.readFileSync(path.join(root, 'src/index.css'), 'utf8');
      expect(appAfter).toContain('motion-safe:supports-[animation-timeline:view()]:animate-glide-slide-up-view-');
      expect(appAfter).toContain('glide-view-timeline');
      expect(cssAfter).toContain('@keyframes glide-slide-up');
      expect(cssAfter).toContain('@supports (animation-timeline: view())');

      const inspected = await send({
        type: 'inspect-animation',
        requestId: 'r1',
        file: 'src/App.tsx',
        line: 2,
        column: 10,
      });
      expect(inspected.success).toBe(true);
      expect(inspected.sourceFormat).toBe('tailwind-v4');
      expect(inspected.animation).toEqual(spec);

      // Single undo restores both src/App.tsx and src/index.css atomically.
      const undone = await send({ type: 'undo' });
      expect(undone.success).toBe(true);
      expect(fs.readFileSync(path.join(root, 'src/App.tsx'), 'utf8')).toBe(originalApp);
      expect(fs.readFileSync(path.join(root, 'src/index.css'), 'utf8')).toBe(originalCss);

      // Single redo restores both files.
      const redone = await send({ type: 'redo' });
      expect(redone.success).toBe(true);
      expect(fs.readFileSync(path.join(root, 'src/App.tsx'), 'utf8')).toBe(appAfter);
      expect(fs.readFileSync(path.join(root, 'src/index.css'), 'utf8')).toBe(cssAfter);
    } finally {
      ws.close();
      await server.stop();
    }
  });

  it('applies, inspects, clears, and refuses JS-animated elements in inline-style (plain CSS) projects', async () => {
    const originalApp = [
      `import { motion } from 'framer-motion';`,
      `export function App() {`,
      `  return (`,
      `    <main>`,
      `      <div className="card">Static</div>`,
      `      <motion.div animate={{ opacity: 1 }}>Animated in JS</motion.div>`,
      `    </main>`,
      `  );`,
      `}`,
      '',
    ].join('\n');
    const originalCss = `.card { padding: 16px; }\n`;
    const root = makeTempProject({
      'src/App.tsx': originalApp,
      'src/styles.css': originalCss,
    });
    const server = new GlideServer(0, 5173, undefined, root);
    await server.start();
    const { ws, send } = await connectWs(server);
    try {
      // JS-animated element is detected and refused without modifying files.
      const jsInspect = await send({
        type: 'inspect-animation',
        requestId: 'js1',
        file: 'src/App.tsx',
        line: 6,
        column: 7,
      });
      expect(jsInspect.success).toBe(true);
      expect(jsInspect.jsAnimation?.library).toBe('framer-motion');

      // Outside shift makes the old digest fail with STALE_DIGEST before inspecting whatever moved onto that line.
      const shiftedApp = originalApp.replace('      <div className="card">Static</div>\n', '      <h1>Inserted</h1>\n      <div className="card">Static</div>\n');
      fs.writeFileSync(path.join(root, 'src/App.tsx'), shiftedApp, 'utf8');
      const staleRefused = await send({
        type: 'apply-animation',
        file: 'src/App.tsx',
        line: 5,
        column: 7,
        expectedDigest: contentDigest(originalApp),
        animation: { trigger: 'enter', preset: 'fade', duration: '500ms', delay: '0ms', easing: 'ease-out', repeat: '1' },
      });
      expect(staleRefused.success).toBe(false);
      expect(staleRefused.error).toMatch(/STALE_DIGEST/);
      expect(fs.readFileSync(path.join(root, 'src/App.tsx'), 'utf8')).toBe(shiftedApp);
      fs.writeFileSync(path.join(root, 'src/App.tsx'), originalApp, 'utf8');

      const jsRefused = await send({
        type: 'apply-animation',
        file: 'src/App.tsx',
        line: 6,
        column: 7,
        expectedDigest: contentDigest(originalApp),
        animation: { trigger: 'enter', preset: 'fade', duration: '500ms', delay: '0ms', easing: 'ease-out', repeat: '1' },
      });
      expect(jsRefused.success).toBe(false);
      expect(jsRefused.error).toMatch(/UNSUPPORTED_OPERATION/);
      expect(fs.readFileSync(path.join(root, 'src/App.tsx'), 'utf8')).toBe(originalApp);
      expect(fs.readFileSync(path.join(root, 'src/styles.css'), 'utf8')).toBe(originalCss);

      // Plain CSS enter animation works, reads back, and clears cleanly.
      const applied = await send({
        type: 'apply-animation',
        file: 'src/App.tsx',
        line: 5,
        column: 7,
        expectedDigest: contentDigest(originalApp),
        animation: { trigger: 'enter', preset: 'blur', duration: '450ms', delay: '50ms', easing: 'ease-out', repeat: '1' },
      });
      expect(applied.success).toBe(true);
      const afterAnimated = fs.readFileSync(path.join(root, 'src/App.tsx'), 'utf8');
      expect(afterAnimated).toContain('glide-anim-blur-450ms-d50ms');
      expect(fs.readFileSync(path.join(root, 'src/styles.css'), 'utf8')).toContain('@media (prefers-reduced-motion: no-preference)');

      const inspected = await send({
        type: 'inspect-animation',
        requestId: 'css1',
        file: 'src/App.tsx',
        line: 5,
        column: 7,
      });
      expect(inspected.sourceFormat).toBe('css');
      expect(inspected.animation).toEqual({
        trigger: 'enter',
        preset: 'blur',
        duration: '450ms',
        delay: '50ms',
        easing: 'ease-out',
        repeat: '1',
      });

      const cleared = await send({
        type: 'apply-animation',
        file: 'src/App.tsx',
        line: 5,
        column: 7,
        expectedDigest: contentDigest(afterAnimated),
        animation: null,
      });
      expect(cleared.success).toBe(true);
      expect(fs.readFileSync(path.join(root, 'src/App.tsx'), 'utf8')).toContain('<div className="card">Static</div>');
    } finally {
      ws.close();
      await server.stop();
    }
  });

  it('applies and undoes a Tailwind v3 in-view animation atomically across component, tailwind.config.js, and CSS', async () => {
    const originalApp = `export function App() {\n  return <div className="p-4">Card</div>;\n}\n`;
    const originalCfg = `module.exports = {\n  content: ['./src/**/*.{ts,tsx}'],\n  theme: {\n    extend: {},\n  },\n};\n`;
    const originalCss = `@tailwind base;\n@tailwind components;\n@tailwind utilities;\n`;
    const root = makeTempProject({
      'package.json': JSON.stringify({ name: 'tw3-fixture', dependencies: { tailwindcss: '3.4.0' } }),
      'node_modules/tailwindcss/package.json': JSON.stringify({ name: 'tailwindcss', version: '3.4.17' }),
      'node_modules/tailwindcss/resolveConfig.js': `module.exports = function(cfg) { return { theme: { colors: {}, fontFamily: {}, fontSize: {}, spacing: {}, screens: {} } }; };`,
      'tailwind.config.js': originalCfg,
      'src/App.tsx': originalApp,
      'src/index.css': originalCss,
    });
    const server = new GlideServer(0, 5173, undefined, root);
    await server.start();
    const { ws, send } = await connectWs(server);
    try {
      const applied = await send({
        type: 'apply-animation',
        file: 'src/App.tsx',
        line: 2,
        column: 10,
        expectedDigest: contentDigest(originalApp),
        animation: { trigger: 'in-view', preset: 'fade', duration: '500ms', delay: '0ms', easing: 'ease-out', repeat: '1' },
      });
      expect(applied.success).toBe(true);
      expect(applied.changedFiles.length).toBe(3);

      expect(fs.readFileSync(path.join(root, 'src/App.tsx'), 'utf8')).toContain('motion-safe:supports-[animation-timeline:view()]:animate-glide-fade-view glide-view-timeline');
      expect(fs.readFileSync(path.join(root, 'tailwind.config.js'), 'utf8')).toContain('glide-fade-view');
      expect(fs.readFileSync(path.join(root, 'src/index.css'), 'utf8')).toContain('.glide-view-timeline');

      const inspected = await send({
        type: 'inspect-animation',
        requestId: 'tw3',
        file: 'src/App.tsx',
        line: 2,
        column: 10,
      });
      expect(inspected.sourceFormat).toBe('tailwind-v3');
      expect(inspected.animation).toEqual({
        trigger: 'in-view',
        preset: 'fade',
        duration: '500ms',
        delay: '0ms',
        easing: 'ease-out',
        repeat: '1',
      });

      const undone = await send({ type: 'undo' });
      expect(undone.success).toBe(true);
      expect(fs.readFileSync(path.join(root, 'src/App.tsx'), 'utf8')).toBe(originalApp);
      expect(fs.readFileSync(path.join(root, 'tailwind.config.js'), 'utf8')).toBe(originalCfg);
      expect(fs.readFileSync(path.join(root, 'src/index.css'), 'utf8')).toBe(originalCss);
    } finally {
      ws.close();
      await server.stop();
    }
  });
});

describe('E4 editor HTML Animation panel', () => {
  it('renders the Animation inspector controls and Play replay message hook', () => {
    const html = getEditorHTML();
    for (const id of [
      'id="section-animation"',
      'id="anim-trigger"',
      'id="anim-preset"',
      'id="anim-duration"',
      'id="anim-delay"',
      'id="anim-easing"',
      'id="anim-repeat"',
      'id="btn-anim-apply"',
      'id="btn-anim-play"',
      'id="btn-anim-clear"',
      'id="anim-js-notice"',
      'glide:replay-animation',
    ]) {
      expect(html).toContain(id);
    }
  });
});
