// Real-browser check of the editor hosted by the Vite dev server: the editor and the app have
// different origins, edits still work, and app scripts cannot reach the editor. Run after npm run build.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createRequire } from 'node:module';

const repo = fileURLToPath(new URL('../', import.meta.url));
const requireRepo = createRequire(path.join(repo, 'package.json'));
const { chromium } = requireRepo('playwright');
const { createServer } = await import(pathToFileURL(requireRepo.resolve('vite')));
const { glideSourceStamping } = await import(pathToFileURL(path.join(repo, 'dist/vite-plugin.js')));

const project = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'glide-hosted-check-')));
fs.writeFileSync(path.join(project, 'index.html'), '<html><head></head><body><script type="module" src="/App.tsx"></script></body></html>');
fs.writeFileSync(path.join(project, 'App.tsx'), `function h(tag, attrs, ...children) {
  const el = document.createElement(tag);
  for (const [key, value] of Object.entries(attrs || {})) {
    if (key === 'style') Object.assign(el.style, value);
    else el.setAttribute(key === 'className' ? 'class' : key, value);
  }
  el.append(...children.filter(child => child !== false && child !== null)); return el;
}
document.body.append(<button style={{ width: '160px', height: '60px' }}>Hosted button</button>);
globalThis.h = h;
import('./Panel.tsx');
`);
// A second file that is never selected: drawing into it needs a digest the editor has not loaded.
fs.writeFileSync(path.join(project, 'Panel.tsx'), `document.body.append(<main style={{ position: 'relative', width: '600px', height: '300px', marginTop: '40px' }}><input /></main>);
`);
fs.writeFileSync(path.join(project, 'glide.config.json'), JSON.stringify({ defaultViewport: { width: 800, height: 600 } }));
const read = (file = 'App.tsx') => fs.readFileSync(path.join(project, file), 'utf8');
async function waitForSource(predicate, what, file) {
  const deadline = Date.now() + 10000;
  while (Date.now() < deadline) { if (predicate(read(file))) return; await new Promise(r => setTimeout(r, 100)); }
  throw new Error('Timed out waiting for: ' + what);
}

let vite, browser;
try {
  vite = await createServer({ root: project, configFile: false, logLevel: 'silent', optimizeDeps: { noDiscovery: true }, oxc: { jsx: { runtime: 'classic', pragma: 'h' } },
    plugins: [glideSourceStamping()], server: { host: '127.0.0.1', port: 0, watch: { usePolling: true } } });
  await vite.listen();
  const port = vite.httpServer.address().port;
  browser = await chromium.launch({ headless: true });
  const page = await browser.newPage({ viewport: { width: 1600, height: 1000 } });
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));

  // Opened by name, the editor moves to the loopback IP; the preview stays on "localhost".
  for (let attempt = 0; attempt < 20; attempt++) {
    await page.goto(`http://localhost:${port}/__glide/`);
    if (page.url().includes('/__glide/') && await page.locator('#app-iframe').count()) break;
    await new Promise(r => setTimeout(r, 250));
  }
  assert.equal(new URL(page.url()).origin, `http://127.0.0.1:${port}`);
  await page.locator('#mode-btn-live').click();
  const frame = page.frameLocator('#app-iframe');
  await frame.locator('main').waitFor();
  assert.equal(new URL(await page.locator('#app-iframe').getAttribute('src'), page.url()).origin, `http://localhost:${port}`);
  assert.equal(await page.evaluate(() => { try { return !!document.getElementById('app-iframe').contentDocument; } catch { return false; } }), false,
    'the editor must not be able to read the preview document either: the origins differ');
  console.log('PASS: editor on 127.0.0.1, preview on localhost');

  // Selection and an edit still work across the two origins.
  await frame.getByRole('button', { name: 'Hosted button' }).click();
  await page.waitForFunction(() => typeof selectedElement !== 'undefined' && selectedElement && selectedElement.source);
  assert.equal(await page.locator('#edit-representation').inputValue(), 'inline', 'a project without Tailwind writes inline styles by default');
  await page.waitForFunction(() => !/Reading/.test(document.getElementById('source-props').textContent));
  assert.doesNotMatch(await page.locator('#source-props').textContent(), /STALE_DIGEST/, 'props load on the first selection in a file');
  await page.locator('#prop-w').fill('240');
  await page.locator('#prop-w').press('Enter');
  await waitForSource(code => code.includes('240'), 'width edit');
  console.log('PASS: select and edit across origins');

  // The context menu opens at the pointer when the canvas is zoomed.
  await page.locator('#zoom-label').click();
  await page.locator('[data-canvas-zoom="0.5"]').click();
  // The width save reloads the page (no HMR here) whenever the polling watcher notices it, which on
  // Linux can be now; a right-click during the reload has no bridge to answer it, so click again.
  let target;
  for (let attempt = 1; ; attempt++) {
    try {
      target = await frame.getByRole('button', { name: 'Hosted button' }).boundingBox({ timeout: 3000 });
      if (!target) throw new Error('Hosted button detached during reload');
      await page.mouse.click(target.x + 10, target.y + 10, { button: 'right' });
      await page.locator('#glide-context-menu').waitFor({ state: 'visible', timeout: 3000 });
      break;
    } catch (error) {
      if (attempt === 5) throw error;
      await new Promise(resolve => setTimeout(resolve, 200));
    }
  }
  const menu = await page.locator('#glide-context-menu').boundingBox();
  assert.ok(Math.abs(menu.x - target.x - 10) < 3 && Math.abs(menu.y - target.y - 10) < 3, `menu at ${menu.x},${menu.y}, pointer at ${target.x + 10},${target.y + 10}`);
  await page.keyboard.press('Escape');
  await page.locator('#zoom-fit').click();

  // A PNG export draws the markup through an SVG image; the page has an <input>, which XML must close.
  const download = page.waitForEvent('download', { timeout: 10000 });
  await page.evaluate(() => triggerExport('PNG', '1x'));
  assert.match((await download).suggestedFilename(), /\.png$/);
  console.log('PASS: context menu at the pointer under zoom, PNG export');

  // Drawing asks the page for the container through the bridge.
  await frame.locator('main').waitFor();
  await page.evaluate(() => setTool('rect'));
  const box = await frame.locator('main').boundingBox();
  await page.mouse.move(box.x + 40, box.y + 40);
  await page.mouse.down();
  await page.mouse.move(box.x + 160, box.y + 120, { steps: 6 });
  await page.mouse.up();
  await waitForSource(code => (code.match(/<div/g) || []).length >= 1, 'drawn rectangle', 'Panel.tsx');
  console.log('PASS: draw a shape through the bridge query, into a file that was never selected');
  // The preview reloads for the changed file; the next step runs a script in it.
  await frame.locator('main div').waitFor();

  // A script in the app cannot reach the editor or its token.
  const appFrame = page.frames().find(item => item.url().startsWith(`http://localhost:${port}/`));
  const attack = await appFrame.evaluate(async port => {
    const result = {};
    try { result.parentDocument = !!window.parent.document; } catch { result.parentDocument = false; }
    const body = async url => { try { return await (await fetch(url)).text(); } catch { return null; } };
    result.ownOrigin = await body('/__glide/');
    result.editorOrigin = await body(`http://127.0.0.1:${port}/__glide/`);
    const socket = url => new Promise(resolve => {
      const ws = new WebSocket(url);
      ws.onopen = () => resolve('open'); ws.onerror = () => resolve('refused'); ws.onclose = () => resolve('refused');
    });
    result.socketEditorHost = await socket(`ws://127.0.0.1:${port}/__glide/ws`);
    result.socketAppHost = await socket(`ws://localhost:${port}/__glide/ws`);
    // Embedding the app root on the editor's loopback IP must redirect back to localhost, never executing on 127.0.0.1.
    result.nestedOrigin = await new Promise(resolve => {
      const iframe = document.createElement('iframe');
      iframe.src = `http://127.0.0.1:${port}/`;
      iframe.onload = () => { try { resolve(iframe.contentWindow.location.origin); } catch { resolve('cross-origin'); } iframe.remove(); };
      document.body.appendChild(iframe);
    });
    return result;
  }, port);
  assert.deepEqual(attack, { parentDocument: false, ownOrigin: null, editorOrigin: null, socketEditorHost: 'refused', socketAppHost: 'refused', nestedOrigin: `http://localhost:${port}` });
  // A hostile glide:dom-tree message from the app iframe must not inject HTML/JS via node.id.
  await page.evaluate(() => { layers.clear(); window.__glideXssCheck = false; });
  await appFrame.evaluate(() => {
    window.parent.postMessage({
      type: 'glide:dom-tree',
      tree: [{ id: '"><img src=x onerror="window.__glideXssCheck=true">', name: 'div', children: [] }],
    }, '*');
  });
  await page.waitForTimeout(250);
  assert.equal(await page.evaluate(() => window.__glideXssCheck), false, 'Layers panel must escape node.id in innerHTML');
  console.log('PASS: app scripts cannot read the editor page, fetch the token, or open the editor socket');

  // Artboards: a mirror of the page is a second window the editor listens to. It is trusted on its own origin, the
  // page's origin and nothing else, and it is heard in full only while it holds the editing stage.
  await page.evaluate(() => setTool('select'));
  await page.locator('#btn-breakpoints').click();
  const mirrorIframe = page.locator('#breakpoint-mirrors iframe').first();
  assert.equal(new URL(await mirrorIframe.getAttribute('src'), page.url()).origin, `http://localhost:${port}`, 'a mirror loads on the preview origin, never the editor origin');
  assert.equal(await page.evaluate(() => { try { return !!document.querySelector('#breakpoint-mirrors iframe').contentDocument; } catch { return false; } }), false,
    'the editor cannot read a mirror either');
  const mirrorFrame = await (await mirrorIframe.elementHandle()).contentFrame();
  await mirrorFrame.getByRole('button', { name: 'Hosted button' }).waitFor();
  const holdsPage = () => page.evaluate(() => document.getElementById('frame-wrapper').contains(document.getElementById('app-iframe')));
  await frame.getByRole('button', { name: 'Hosted button' }).click();
  // The rectangle drawn in Panel.tsx can still be selected.
  const hostedSource = await (await page.waitForFunction(() => selectedElement?.source?.startsWith('App.tsx:') && selectedElement.source)).jsonValue();
  assert.equal(await holdsPage(), true);
  const diskBefore = read();
  // Everything the editor's own listener is offered, so a message that was delivered and then ignored can be told from one that never came.
  await page.evaluate(() => { window.__delivered = []; window.addEventListener('message', event => window.__delivered.push(event.data && event.data.source), true); });
  const delivered = source => page.waitForFunction(source => window.__delivered.includes(source), source);
  const reset = () => page.evaluate(() => { staging.discard(); layers.clear(); altPressed = false; window.__delivered.length = 0; });
  const seen = () => page.evaluate(() => ({ staged: staging.count() > 0, forgedTree: !!layers.find('forged-node'),
    forgedSelection: JSON.stringify(selectedSources).includes('Forged.tsx'), alt: altPressed }));
  await reset();
  const forge = (target, source) => target.evaluate(source => {
    const post = message => window.parent.postMessage(message, '*');
    post({ type: 'glide:inline-text-edit', source, value: 'Forged text' });
    post({ type: 'glide:element-drag-end', source, clientX: 10, clientY: 10, dx: 500, dy: 500, rect: { x: 500, y: 500, width: 10, height: 10 } });
    post({ type: 'glide:dom-tree', tree: [{ id: 'forged-node', name: 'forged', children: [] }] });
    post({ type: 'glide:alt-state', pressed: true });
    // A frame inside an artboard is not an artboard, however it is dressed.
    const nested = document.createElement('iframe');
    nested.srcdoc = '<script>top.postMessage({ type: "glide:element-selected", source: "Forged.tsx:1:1", rect: { x: 1, y: 1, width: 5, height: 5 } }, "*")<\/script>';
    document.body.appendChild(nested);
  }, source);
  // The page holds the stage, so what the page says is heard. This proves the forged messages do their work when they come from the right window.
  await forge(appFrame, hostedSource);
  await delivered('Forged.tsx:1:1');
  await page.waitForTimeout(300);
  assert.deepEqual(await seen(), { staged: true, forgedTree: true, forgedSelection: false, alt: true }, 'the page, which holds the stage, is heard; a frame nested in it is not');
  await reset();
  // The same messages from a mirror that does not hold the stage change nothing.
  await forge(mirrorFrame, hostedSource);
  await delivered('Forged.tsx:1:1');
  await page.waitForTimeout(300);
  assert.deepEqual(await seen(), { staged: false, forgedTree: false, forgedSelection: false, alt: false }, 'a mirror that does not hold the stage cannot stage an edit, replace the layers, or select');
  assert.equal(await holdsPage(), true, 'a frame inside an artboard cannot take the stage');
  assert.equal(read(), diskBefore, 'nothing was written');
  // A mirror that really is on another origin is not an artboard, even when its messages carry the origin it truly has.
  const foreign = http.createServer((req, res) => {
    res.setHeader('Content-Type', 'text/html');
    res.end('<script>setInterval(() => parent.postMessage({ type: "glide:element-selected", source: "Foreign.tsx:1:1", rect: { x: 1, y: 1, width: 5, height: 5 } }, "*"), 100)</script>');
  });
  await new Promise(resolve => foreign.listen(0, '127.0.0.1', resolve));
  try {
    await page.evaluate(url => { document.querySelector('#breakpoint-mirrors iframe').src = url; }, `http://127.0.0.1:${foreign.address().port}/`);
    await delivered('Foreign.tsx:1:1');
    await page.waitForTimeout(300);
    assert.equal(await holdsPage(), true, 'an artboard on another origin cannot take the stage');
    assert.equal(await page.evaluate(() => JSON.stringify(selectedSources).includes('Foreign.tsx')), false, 'nor select');
  } finally { foreign.close(); }
  // A mirror on the page's origin takes the stage when it is clicked, across the editor's own origin.
  await page.evaluate(() => { document.getElementById('btn-breakpoints').click(); document.getElementById('btn-breakpoints').click(); });
  const freshMirror = await (await page.locator('#breakpoint-mirrors iframe').first().elementHandle()).contentFrame();
  await freshMirror.getByRole('button', { name: 'Hosted button' }).click();
  await page.waitForFunction(() => !document.getElementById('frame-wrapper').contains(document.getElementById('app-iframe')));
  await page.waitForFunction(source => selectedElement && selectedElement.source === source, hostedSource);
  // The mirrors go while one holds the stage: it returns to the page first and is never left in a removed column.
  await page.locator('#btn-breakpoints').click();
  assert.equal(await holdsPage(), true, 'removing the mirrors returns the stage to the page');
  assert.equal(await page.evaluate(() => ['overlay-svg', 'draw-preview', 'iframe-blocker'].every(id => document.getElementById('frame-wrapper').contains(document.getElementById(id)))), true);
  console.log('PASS: mirrors are artboards: trusted per window and origin, heard only while they hold the stage, never from another origin');
  // A page artboard is on the preview origin, never the editor's, and it is as untrusted as a mirror while it does not hold the stage.
  await page.evaluate(() => { renderRoutes([{ path: '/about', file: 'about.tsx', dynamic: false }]); document.querySelector('.page-add').click(); });
  const routeIframe = page.locator('#breakpoint-mirrors iframe[data-kind="route"]');
  await routeIframe.waitFor();
  const routeUrl = new URL(await routeIframe.getAttribute('src'), page.url());
  assert.equal(routeUrl.origin, `http://localhost:${port}`, 'a page artboard loads on the preview origin');
  assert.equal(routeUrl.pathname, '/about');
  const routeFrame = await (await routeIframe.elementHandle()).contentFrame();
  await routeFrame.getByRole('button', { name: 'Hosted button' }).waitFor();
  await reset();
  await forge(routeFrame, hostedSource);
  await delivered('Forged.tsx:1:1');
  await page.waitForTimeout(300);
  assert.deepEqual(await seen(), { staged: false, forgedTree: false, forgedSelection: false, alt: false }, 'a page artboard that does not hold the stage changes nothing');
  assert.equal(read(), diskBefore, 'nothing was written');
  await page.locator('#breakpoint-mirrors button[aria-label="Remove artboard"]').click();
  assert.equal(await routeIframe.count(), 0);
  console.log('PASS: page artboards load on the preview origin and are heard only while they hold the stage');
  // Live Preview loads on the preview origin, runs unfrozen, and is never trusted by the editor.
  await page.locator('#btn-live-preview').click();
  const liveIframe = page.locator('#live-preview-iframe');
  await page.locator('#live-preview-panel.open').waitFor();
  await page.waitForFunction(() => (document.getElementById('live-preview-iframe').getAttribute('src') || '').startsWith('http://localhost:'));
  const liveUrl = new URL(await liveIframe.getAttribute('src'), page.url());
  assert.equal(liveUrl.origin, `http://localhost:${port}`, 'Live Preview loads on the preview origin');
  const liveFrame = await (await liveIframe.elementHandle()).contentFrame();
  await liveFrame.getByRole('button', { name: 'Hosted button' }).waitFor();
  assert.equal(await liveFrame.evaluate(() => window.__glide_frozen__), false, 'Live Preview runs unfrozen');
  await reset();
  await forge(liveFrame, hostedSource);
  await delivered('Forged.tsx:1:1');
  await page.waitForTimeout(300);
  assert.deepEqual(await seen(), { staged: false, forgedTree: false, forgedSelection: false, alt: false }, 'Live Preview is never trusted to stage edits, replace layers, or select');
  assert.equal(read(), diskBefore, 'nothing was written from Live Preview');
  await page.locator('#btn-live-preview-close').click();
  console.log('PASS: Live Preview loads on the preview origin, runs unfrozen, and is never trusted by the editor');

  // A file saved outside Glide puts another element on the line an edit was aimed at. The edit goes with its own element.
  await page.locator('#mode-btn-staged').click();
  const hostedButton = frame.getByRole('button', { name: 'Hosted button' });
  const saveOutside = async (from, to, label) => {
    const code = read().replace(from, to);
    assert.notEqual(code, read());
    fs.writeFileSync(path.join(project, 'App.tsx'), code);
    if (label) await frame.getByText(label, { exact: true }).waitFor();
    return code;
  };
  const addLink = label => saveOutside('document.body.append(<button', `document.body.append(<a style={{ width: '50px' }}>${label}</a>);\ndocument.body.append(<button`, label);
  // The page can show a save before the editor hears of it. The editor then ends a selection that it is not sure of, and asks for
  // another click. Only that notice allows one here.
  await page.evaluate(() => {
    const notices = document.getElementById('toast-container');
    new MutationObserver(() => { if (notices.textContent.includes('Select the element again')) window.clickAgain = true; }).observe(notices, { childList: true });
  });
  const pickButton = async () => {
    await page.evaluate(() => { document.getElementById('toast-container').textContent = ''; window.clickAgain = false; }); // a notice covers the button
    await hostedButton.click();
    await page.waitForFunction(() => clickAgain || (selectedElement && selectedElement.source && !/Reading/.test(document.getElementById('source-props').textContent)));
  };
  const stageWidth = async value => {
    for (let clicks = 0; ; clicks++) {
      try {
        await page.locator('#prop-w').fill(value, { timeout: 5000 });
        await page.locator('#prop-w').press('Enter', { timeout: 5000 });
        return await page.waitForFunction(() => staging.count() === 1, null, { timeout: 5000 });
      } catch (error) {
        if (clicks === 2 || !await page.evaluate(() => clickAgain)) throw error;
        await pickButton();
      }
    }
  };
  const buttonLine = () => read().split('\n').findIndex(line => line.includes('<button')) + 1;
  const followed = line => page.waitForFunction(line => selectedElement && selectedElement.source.includes(`:${line}:`), line, { timeout: 5000 });
  await pickButton();
  await stageWidth('311');
  await addLink('First');
  await followed(buttonLine());
  await page.evaluate(() => staging.apply());
  await waitForSource(code => /<button[^>]*311/.test(code), 'the staged edit on its own element, one line further down');
  assert.equal(read().match(/311/g).length, 1);
  await page.waitForFunction(() => transport.pending() === 0 && staging.count() === 0);

  // The same selection goes on through the next save, and the page can be clicked right after it.
  await addLink('Second');
  await followed(buttonLine());
  await pickButton();
  await stageWidth('322');
  await page.evaluate(() => staging.apply());
  await waitForSource(code => /<button[^>]*322/.test(code), 'the edit on the element selected again');
  assert.equal(read().match(/322/g).length, 1);
  await page.waitForFunction(() => transport.pending() === 0 && staging.count() === 0);

  // An element that the other program changed itself: its staged edit is refused, however often it is applied, and stays.
  await stageWidth('333');
  const savedOutside = await saveOutside('<button', '<button title="Outside"');
  await frame.locator('button[title="Outside"]').waitFor();
  for (let attempt = 0; attempt < 2; attempt++) {
    await page.evaluate(() => staging.apply());
    await page.waitForFunction(() => transport.pending() === 0);
    assert.equal(read(), savedOutside, 'nothing is written over what the other program changed');
    assert.equal(await page.evaluate(() => staging.count()), 1, 'and the edit stays staged');
  }
  await page.evaluate(() => staging.discard());
  console.log('PASS: an edit follows its element through outside saves, and is refused when that element was changed');
  assert.deepEqual(errors, [], 'no browser errors');
  console.log('PASS: no browser errors');
} finally {
  await browser?.close();
  await vite?.close();
  fs.rmSync(project, { recursive: true, force: true });
}

async function runCrossFileCvaHostedCheck() {
  const cvaProject = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'glide-hosted-cva-')));
  let cvaVite, cvaBrowser;
  try {
  const writeCvaFile = (relPath, content) => {
    const target = path.join(cvaProject, relPath);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, content);
  };
  writeCvaFile('index.html', '<html><head></head><body><script type="module" src="/App.tsx"></script></body></html>');
  writeCvaFile('glide.config.json', JSON.stringify({ defaultViewport: { width: 800, height: 600 } }));
  writeCvaFile('node_modules/tailwindcss/package.json', JSON.stringify({ name: 'tailwindcss', version: '4.0.0', style: 'index.css' }));
  writeCvaFile('node_modules/tailwindcss/index.css', '/* stub */\n');
  writeCvaFile('node_modules/class-variance-authority/package.json', JSON.stringify({ name: 'class-variance-authority', type: 'module', main: 'index.js' }));
  writeCvaFile('node_modules/class-variance-authority/index.js', `export function cva(base, config = {}) {
  return (props = {}) => {
    const classes = [base];
    const variants = config.variants || {};
    const defaults = config.defaultVariants || {};
    for (const [group, options] of Object.entries(variants)) {
      const key = props[group] !== undefined ? props[group] : defaults[group];
      if (key !== undefined && options[key]) classes.push(options[key]);
    }
    if (props.className) classes.push(props.className);
    if (props.class) classes.push(props.class);
    return classes.filter(Boolean).join(' ');
  };
}
`);
  writeCvaFile('node_modules/fake-ui-kit/package.json', JSON.stringify({ name: 'fake-ui-kit', type: 'module', main: 'index.js' }));
  writeCvaFile('node_modules/fake-ui-kit/index.js', `import { cva } from 'class-variance-authority';
export const pkgVariants = cva('rounded px-3', {
  variants: { tone: { info: 'bg-blue-500' } },
  defaultVariants: { tone: 'info' },
});
`);
  writeCvaFile('styles.css', '@import "tailwindcss";\n');
  writeCvaFile('src/button-variants.ts', `import { cva } from 'class-variance-authority';

export const buttonVariants = cva('rounded px-4', {
  variants: { size: { sm: 'h-8', lg: 'h-10' } },
  defaultVariants: { size: 'sm' },
});
`);
  writeCvaFile('src/Button.tsx', `import { buttonVariants } from './button-variants';
import { pkgVariants } from 'fake-ui-kit';

const cn = (...xs) => xs.filter(Boolean).join(' ');

export function Button({ size, className, children }) {
  return <button className={cn(buttonVariants({ size }), 'mt-2', className)}>{children}</button>;
}

export function OverrideButton({ size, active, children }) {
  return <button className={cn(buttonVariants({ size }), active && 'px-8')}>{children}</button>;
}

export function PkgButton({ children }) {
  return <button className={pkgVariants({ tone: 'info' })}>{children}</button>;
}
`);
  writeCvaFile('App.tsx', `import './styles.css';
import { Button, OverrideButton, PkgButton } from './src/Button';

function h(tag, attrs, ...children) {
  if (typeof tag === 'function') {
    const merged = { ...(attrs || {}), children: children.length <= 1 ? children[0] : children };
    const out = tag(merged);
    const hostFiber = out && out.__reactFiber$test;
    if (hostFiber) {
      let top = hostFiber;
      while (top.return) top = top.return;
      top.return = { type: tag, memoizedProps: merged, child: hostFiber, return: null };
    }
    return out;
  }
  const el = document.createElement(tag);
  for (const [key, value] of Object.entries(attrs || {})) {
    if (key === 'style') Object.assign(el.style, value);
    else if (value !== undefined && value !== false && value !== null) el.setAttribute(key === 'className' ? 'class' : key, String(value));
  }
  el.append(...children.flat().filter(child => child !== false && child !== null && child !== undefined));
  el.__reactFiber$test = { type: tag, stateNode: el, memoizedProps: attrs || {}, return: null };
  return el;
}
globalThis.h = h;

document.body.append(
  <main style={{ padding: '24px' }}>
    <Button size="lg">Split Button</Button>
    <OverrideButton size="sm" active>Override Button</OverrideButton>
    <PkgButton>Pkg Button</PkgButton>
  </main>
);
`);

  const readCva = rel => fs.readFileSync(path.join(cvaProject, rel), 'utf8');
  async function waitForFile(page, rel, predicate, what) {
    const deadline = Date.now() + 10000;
    while (Date.now() < deadline) {
      if (predicate(readCva(rel))) {
        await page.waitForFunction(() => transport.pending() === 0, undefined, { timeout: 5000 });
        return;
      }
      await new Promise(r => setTimeout(r, 100));
    }
    throw new Error(`Timed out waiting for ${rel}: ${what}\nActual:\n${readCva(rel)}`);
  }

    cvaVite = await createServer({
      root: cvaProject,
      configFile: false,
      logLevel: 'silent',
      optimizeDeps: { noDiscovery: true },
      oxc: { jsx: { runtime: 'classic', pragma: 'h' } },
      plugins: [glideSourceStamping()],
      server: { host: '127.0.0.1', port: 0, watch: { usePolling: true } },
    });
    await cvaVite.listen();
    const port = cvaVite.httpServer.address().port;
    cvaBrowser = await chromium.launch({ headless: true });
    const page = await cvaBrowser.newPage({ viewport: { width: 1600, height: 1000 } });
    const pageErrors = [];
    page.on('pageerror', err => pageErrors.push(err.message));

    for (let attempt = 0; attempt < 20; attempt++) {
      await page.goto(`http://localhost:${port}/__glide/`);
      if (page.url().includes('/__glide/') && await page.locator('#app-iframe').count()) break;
      await new Promise(r => setTimeout(r, 250));
    }
    await page.locator('#mode-btn-live').click();
    const frame = page.frameLocator('#app-iframe');
    await frame.getByRole('button', { name: 'Split Button' }).waitFor();

    const clickFrameButton = async label => {
      const expectedText = label === 'Split Button'
        ? 'Every <Button>'
        : label === 'Override Button'
          ? 'Every <OverrideButton>'
          : 'pkgVariants';
      for (let attempt = 1; ; attempt++) {
        try {
          const btn = frame.getByRole('button', { name: label });
          await btn.waitFor({ state: 'visible', timeout: 3000 });
          await btn.click({ timeout: 3000 });
          await page.waitForFunction(text => {
            const row = document.getElementById('edit-scope-row');
            if (!row || getComputedStyle(row).display === 'none') return false;
            const opts = Array.from(document.querySelectorAll('#edit-scope option'));
            return opts.some(o => (o.textContent || '').includes(text));
          }, expectedText, { timeout: 3000 });
          return;
        } catch (err) {
          if (attempt === 5) throw err;
          await new Promise(r => setTimeout(r, 250));
        }
      }
    };

    const setInputChange = async (id, val) => {
      const input = page.locator(id);
      await input.fill(val);
      await input.press('Tab');
    };

    // Staging runs on the change event, so wait for it and print what the editor held if it never lands.
    const waitForStaged = async (count, what) => {
      try {
        await page.waitForFunction(n => staging.count() === n, count, { timeout: 5000 });
      } catch {
        const state = await page.evaluate(() => ({
          count: staging.count(),
          scope: document.getElementById('edit-scope')?.selectedOptions[0]?.textContent,
          toasts: document.getElementById('toast-container')?.textContent || '',
        }));
        assert.fail(`${what}: expected ${count} staged entries, editor state ${JSON.stringify(state)}`);
      }
    };

    const variantInitial = readCva('src/button-variants.ts');
    const buttonTsxInitial = readCva('src/Button.tsx');

    // 1. Selecting <Button> lists imported variant & explicit shared base, excluding cva-base from auto-select.
    await clickFrameButton('Split Button');
    const scopeInfo = await page.evaluate(() => {
      const sel = document.getElementById('edit-scope');
      return {
        value: sel.value,
        selectedText: sel.options[sel.selectedIndex]?.textContent,
        options: Array.from(sel.options).map(o => ({ text: o.textContent, disabled: o.disabled })),
      };
    });
    assert.ok(scopeInfo.options.some(o => o.text === 'Every <Button size="lg"> · all buttonVariants users'), `missing variant scope: ${JSON.stringify(scopeInfo)}`);
    assert.ok(scopeInfo.options.some(o => o.text === 'buttonVariants base · all users'), `missing cva-base scope: ${JSON.stringify(scopeInfo)}`);
    assert.equal(scopeInfo.selectedText?.startsWith('This <Button>'), true, `cva-base must not be auto-selected: ${JSON.stringify(scopeInfo)}`);
    console.log('PASS: hosted cross-file cva lists variant & opt-in base scopes without auto-selecting base');

    // 2. Two consecutive Instant edits to button-variants.ts succeed without STALE_DIGEST and keep Layers intact.
    await page.locator('#edit-scope').selectOption({ label: 'buttonVariants base · all users' });
    await setInputChange('#prop-pt', '12');
    await waitForFile(page, 'src/button-variants.ts', code => code.includes('pt-3'), 'first cva-base edit (pt-3)');
    assert.equal(readCva('src/Button.tsx'), buttonTsxInitial, 'cva-base edit must leave Button.tsx unchanged');

    await setInputChange('#prop-pb', '16');
    await waitForFile(page, 'src/button-variants.ts', code => code.includes('pb-4') && code.includes('pt-3'), 'second consecutive cva-base edit (pb-4)');
    const toastTextAfterEdits = await page.locator('#toast-container').textContent();
    assert.doesNotMatch(toastTextAfterEdits || '', /STALE_DIGEST/);
    const editorState = await page.evaluate(() => ({ currentFile, layersCount: document.querySelectorAll('#layers-list .layer-item').length }));
    assert.doesNotMatch(editorState.currentFile || '', /button-variants\.ts$/);
    assert.match(editorState.currentFile || '', /(?:Button\.tsx|App\.tsx)$/);
    assert.ok(editorState.layersCount > 0, 'Layers panel tree stays populated across .ts cva edits');
    console.log('PASS: two consecutive Instant edits to button-variants.ts keep currentFile and Layers intact');

    // 3. Undo and Redo restore button-variants.ts without corrupting selection on Button.tsx.
    await page.evaluate(() => document.activeElement?.blur());
    await page.keyboard.press('Control+z');
    await waitForFile(page, 'src/button-variants.ts', code => code.includes('pt-3') && !code.includes('pb-4'), 'undo second cva-base edit');
    const selectedAfterUndo = await page.evaluate(() => selectedElement && selectedElement.source);
    assert.match(selectedAfterUndo || '', /Button\.tsx:\d+:\d+/);

    await page.keyboard.press('Control+Shift+z');
    await waitForFile(page, 'src/button-variants.ts', code => code.includes('pb-4') && code.includes('pt-3'), 'redo second cva-base edit');
    const selectedAfterRedo = await page.evaluate(() => selectedElement && selectedElement.source);
    assert.match(selectedAfterRedo || '', /Button\.tsx:\d+:\d+/);

    await page.keyboard.press('Control+z');
    await waitForFile(page, 'src/button-variants.ts', code => code.includes('pt-3') && !code.includes('pb-4'), 'undo back to first edit');
    await page.keyboard.press('Control+z');
    await waitForFile(page, 'src/button-variants.ts', code => code === variantInitial, 'undo back to initial button-variants.ts');
    console.log('PASS: Undo and Redo restore button-variants.ts while preserving Button.tsx selection');

    // 4. Runtime conditional override (active && 'px-8') refuses paddingLeft edit cleanly.
    await clickFrameButton('Override Button');
    await page.locator('#edit-scope').selectOption({ label: 'buttonVariants base · all users' });
    await page.evaluate(() => { const tc = document.getElementById('toast-container'); if (tc) tc.textContent = ''; });
    await setInputChange('#prop-pl', '16');
    await page.waitForFunction(() => /px-8|Edit that case in source/i.test(document.getElementById('toast-container')?.textContent || ''), undefined, { timeout: 5000 });
    await page.waitForFunction(() => transport.pending() === 0, undefined, { timeout: 5000 });
    assert.equal(readCva('src/button-variants.ts'), variantInitial, 'runtime override refusal leaves button-variants.ts untouched');
    console.log('PASS: runtime conditional override refuses cva-base edit cleanly');

    // 5. External node_modules cva appears as a disabled read-only scope with reason.
    await clickFrameButton('Pkg Button');
    const pkgOption = await page.evaluate(() => {
      const opts = Array.from(document.querySelectorAll('#edit-scope option'));
      return opts.map(o => ({ text: o.textContent, disabled: o.disabled, title: o.title }))
        .find(o => (o.text || '').includes('pkgVariants'));
    });
    assert.ok(pkgOption, 'pkgVariants option missing');
    assert.equal(pkgOption.disabled, true, 'node_modules cva scope must be disabled');
    assert.match(pkgOption.text || '', /fake-ui-kit|read-only/);
    assert.match(pkgOption.title || '', /fake-ui-kit/);
    console.log('PASS: external package cva renders as disabled read-only scope with reason');

    // 6. Staged batch touching <Button> own classes + button-variants.ts commits atomically and reverts on single Undo.
    await clickFrameButton('Split Button');
    await page.locator('#mode-btn-staged').click();
    await page.locator('#edit-scope').selectOption('0');
    await page.evaluate(() => { const tc = document.getElementById('toast-container'); if (tc) tc.textContent = ''; });
    await setInputChange('#prop-mt', '16');
    await waitForStaged(1, 'element own class edit must stage');
    await page.locator('#edit-scope').selectOption({ label: 'buttonVariants base · all users' });
    await setInputChange('#prop-pb', '16');
    await waitForStaged(2, 'element own class and cva-base edits must stage as 2 separate entries');
    assert.equal(readCva('src/Button.tsx'), buttonTsxInitial);
    assert.equal(readCva('src/button-variants.ts'), variantInitial);

    await page.locator('#staging-apply-btn').click();
    await waitForFile(page, 'src/Button.tsx', code => code.includes('mt-4'), 'staged atomic Button.tsx mt-4');
    await waitForFile(page, 'src/button-variants.ts', code => code.includes('pb-4'), 'staged atomic button-variants.ts pb-4');
    await page.waitForFunction(() => staging.count() === 0, undefined, { timeout: 5000 });

    await page.evaluate(() => document.activeElement?.blur());
    await page.keyboard.press('Control+z');
    await waitForFile(page, 'src/Button.tsx', code => code === buttonTsxInitial, 'single undo restores Button.tsx');
    await waitForFile(page, 'src/button-variants.ts', code => code === variantInitial, 'single undo restores button-variants.ts');
    console.log('PASS: Staged batch commits Button.tsx + button-variants.ts atomically and reverts in one Undo');

    // 7. Undo takes back only the user's class when another program has written to the same tag since.
    const buttonFile = path.join(cvaProject, 'src/Button.tsx');
    await page.locator('#mode-btn-live').click();
    await clickFrameButton('Split Button');
    await page.locator('#edit-scope').selectOption('0');
    await setInputChange('#prop-mt', '16');
    await waitForFile(page, 'src/Button.tsx', code => code.includes("'mt-4'"), 'first own class');
    await setInputChange('#prop-pt', '16');
    await waitForFile(page, 'src/Button.tsx', code => code.includes("'mt-4 pt-4'"), 'second own class');
    fs.writeFileSync(buttonFile, readCva('src/Button.tsx').replace('mt-4 pt-4', 'mt-4 pt-4 font-bold'));
    await page.evaluate(() => document.activeElement?.blur());
    await page.keyboard.press('Control+z');
    await waitForFile(page, 'src/Button.tsx', code => code.includes("'mt-4 font-bold'"), 'undo keeps the class of the other program');
    await page.locator('#btn-toggle-history').click();
    const rows = page.locator('#history-list .history-row'), outsideRow = rows.last();
    // The save by the other program is listed after the user's change, and nothing in its row can undo it.
    await outsideRow.getByText('Edited outside Glide: src/Button.tsx').waitFor();
    assert.equal(await outsideRow.getByRole('button').count(), 0);
    const ownStep = rows.nth(await rows.count() - 2);
    await ownStep.getByRole('button', { name: /^Redo/ }).click();
    await waitForFile(page, 'src/Button.tsx', code => /'mt-4 (pt-4 font-bold|font-bold pt-4)'/.test(code), 'redo from the History panel');
    await ownStep.getByRole('button', { name: /^Undo/ }).waitFor();
    const changedOutside = readCva('src/Button.tsx').replace('pt-4', 'pt-8');
    fs.writeFileSync(buttonFile, changedOutside);
    await page.keyboard.press('Control+z');
    await page.waitForFunction(() => /UNDO_CONFLICT.*Button\.tsx.*another program/.test(document.getElementById('toast-container')?.textContent), undefined, { timeout: 5000 });
    assert.equal(readCva('src/Button.tsx'), changedOutside);
    console.log('PASS: Undo and the History panel take back only the user\'s class and refuse one that another program replaced');

    assert.deepEqual(pageErrors, [], 'no browser errors in cross-file cva hosted check');
  } finally {
    await cvaBrowser?.close();
    await cvaVite?.close();
    fs.rmSync(cvaProject, { recursive: true, force: true });
  }
}

await runCrossFileCvaHostedCheck();

async function runCssModulesHostedCheck() {
  const root = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'glide-hosted-css-')));
  const SHEET = `.card {\n  width: 200px;\n  padding: 8px; /* space */\n}\n.card:hover {\n  width: 220px;\n}\n.title { font-size: 20px; }\n`;
  const APP = `import styles from './Card.module.css';
const h = (tag, attrs, ...children) => {
  const el = document.createElement(tag);
  for (const [key, value] of Object.entries(attrs || {})) {
    if (key === 'style') Object.assign(el.style, value);
    else el.setAttribute(key === 'className' ? 'class' : key, value);
  }
  el.append(...children);
  return el;
};
document.body.append(
  <main>
    <section id="one" className={styles.card}>One</section>
    <section id="two" className={styles.card}>Two</section>
  </main>
);
`;
  let server, chrome;
  try {
    for (const [file, text] of Object.entries({
      'index.html': '<html><head></head><body><script type="module" src="/App.tsx"></script></body></html>',
      'glide.config.json': JSON.stringify({ defaultViewport: { width: 800, height: 600 } }), 'App.tsx': APP, 'Card.module.css': SHEET,
    })) fs.writeFileSync(path.join(root, file), text);
    const readFile = file => fs.readFileSync(path.join(root, file), 'utf8');
    server = await createServer({ root, configFile: false, logLevel: 'silent', optimizeDeps: { noDiscovery: true }, oxc: { jsx: { runtime: 'classic', pragma: 'h' } },
      plugins: [glideSourceStamping()], server: { host: '127.0.0.1', port: 0, watch: { usePolling: true } } });
    await server.listen();
    chrome = await chromium.launch({ headless: true });
    const page = await chrome.newPage({ viewport: { width: 1600, height: 1000 } });
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    for (let attempt = 0; attempt < 20; attempt++) {
      await page.goto(`http://localhost:${server.httpServer.address().port}/__glide/`);
      if (page.url().includes('/__glide/') && await page.locator('#app-iframe').count()) break;
      await new Promise(resolve => setTimeout(resolve, 250));
    }
    await page.locator('#mode-btn-live').click();
    const frame = page.frameLocator('#app-iframe');
    const sheetIs = async (expected, what) => {
      for (let wait = 0; wait < 100 && readFile('Card.module.css') !== expected; wait++) await new Promise(resolve => setTimeout(resolve, 100));
      assert.equal(readFile('Card.module.css'), expected, what);
      assert.equal(readFile('App.tsx'), APP, `${what}: the component stays as it is`);
    };
    // The saved stylesheet reloads the page, so a question can get lost.
    const bothAre = async width => {
      let seen;
      for (let wait = 0; wait < 100; wait++) {
        seen = await Promise.all(['one', 'two'].map(id => frame.locator(`#${id}`).evaluate(el => getComputedStyle(el).width, undefined, { timeout: 500 }).catch(() => 'nothing')));
        if (seen.every(one => one === width)) return;
        await new Promise(resolve => setTimeout(resolve, 100));
      }
      assert.fail(`both sections should be ${width} wide, not ${seen}`);
    };
    const setWidth = async value => { await page.locator('#prop-w').fill(value); await page.locator('#prop-w').press('Enter'); };

    await frame.locator('#one').click();
    await page.mouse.move(5, 5);
    await page.waitForFunction(() => document.getElementById('edit-scope').options.length === 2);
    assert.equal(await page.locator('#edit-representation').inputValue(), 'inline', 'the project has no Tailwind');
    assert.equal(await page.locator('#edit-scope option:checked').textContent(), '.card · Card.module.css · 2 elements');
    await setWidth('300');
    await sheetIs(SHEET.replace('200px', '300px'), 'a width in the class');
    await bothAre('300px');
    await page.locator('#edit-pseudo-state').selectOption('hover');
    await setWidth('340');
    await sheetIs(SHEET.replace('200px', '300px').replace('220px', '340px'), 'a width while hovered');
    await page.locator('#edit-pseudo-state').selectOption('');
    for (const expected of [SHEET.replace('200px', '300px'), SHEET]) {
      await page.evaluate(() => triggerUndo());
      await sheetIs(expected, 'undo');
    }
    await bothAre('200px');
    console.log('PASS: a style edit changes the CSS Modules rule for every element that has the class, and undo takes it back');

    await page.locator('#mode-btn-staged').click();
    await setWidth('260');
    await page.waitForFunction(() => staging.count() === 1);
    await sheetIs(SHEET, 'a staged width is not saved');
    await page.evaluate(() => staging.apply());
    await sheetIs(SHEET.replace('200px', '260px'), 'the staged width');
    await bothAre('260px');
    await page.locator('#mode-btn-live').click();
    await page.locator('#edit-scope').selectOption('0');
    await setWidth('280');
    for (let wait = 0; wait < 100 && readFile('App.tsx') === APP; wait++) await new Promise(resolve => setTimeout(resolve, 100));
    assert.match(readFile('App.tsx'), /id="one" className=\{styles\.card\} style=\{\{ width: '280px' \}\}/, 'the element alone');
    assert.equal(readFile('Card.module.css'), SHEET.replace('200px', '260px'));
    console.log('PASS: the class also takes staged edits, and "This element" writes to the element alone');

    await frame.locator('#one[style]').waitFor();
    await page.locator('#edit-scope').selectOption('1');
    await setWidth('320');
    await page.locator('.toast', { hasText: 'Saved in .card, but this element shows another width' }).waitFor({ timeout: 10000 });
    assert.equal(await frame.locator('#one').evaluate(el => [el.getAttribute('style'), getComputedStyle(el).width].join(' ')), 'width: 280px; 280px', 'the question leaves the element as it is');
    const overruled = async id => page.evaluate(({ source, styles }) => frameAsk('overruled', { source, styles }), { styles: { width: '320px' }, source: await frame.locator(id).getAttribute('data-gl-source') });
    assert.deepEqual([await overruled('#one'), await overruled('#two')], [['width'], []], 'only the element with a style of its own');
    await page.locator('.toast-undo').click();
    for (let wait = 0; wait < 100 && readFile('Card.module.css').includes('320px'); wait++) await new Promise(resolve => setTimeout(resolve, 100));
    assert.equal(readFile('Card.module.css'), SHEET.replace('200px', '260px'), 'Undo in the message');
    console.log('PASS: a message says when the style of the element wins over its class, with Undo');
    assert.deepEqual(errors, [], 'no browser errors with CSS Modules');
  } finally {
    await chrome?.close();
    await server?.close();
    fs.rmSync(root, { recursive: true, force: true });
  }
}

await runCssModulesHostedCheck();
