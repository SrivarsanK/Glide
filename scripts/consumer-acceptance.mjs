import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync, spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { chromium } from 'playwright';
import { createServer as createNetServer } from 'node:net';

const root = fileURLToPath(new URL('../', import.meta.url));
const temp = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'glide-consumer-')));
const npmCli = [process.env.npm_execpath,
  path.join(path.dirname(process.execPath), 'node_modules/npm/bin/npm-cli.js'),
  path.resolve(path.dirname(process.execPath), '../lib/node_modules/npm/bin/npm-cli.js'),
].find(candidate => candidate && fs.existsSync(candidate));
assert.ok(npmCli, 'Run this test with npm run test:consumer so npm is available.');
// npm run exports the developer's own npm settings as npm_config_* variables. A user-level
// "allow-scripts" setting makes the nested project install fail, so it is not passed on.
const npmEnv = Object.fromEntries(Object.entries(process.env).filter(([key]) => !/^npm_config_allow[-_]scripts$/i.test(key)));
const runNpm = (args, cwd) => execFileSync(process.execPath, [npmCli, ...args], {
  cwd, encoding: 'utf8', timeout: 180000, env: npmEnv,
});
let cli, browser, vite, production;
let passed = false;
const rootManifest = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
const packageVersion = rootManifest.version;
async function waitForSource(project, predicate) {
  const deadline = Date.now() + 10000;
  while (Date.now() < deadline) {
    if (predicate(fs.readFileSync(path.join(project, 'App.tsx'), 'utf8'))) return;
    await new Promise(resolve => setTimeout(resolve, 100));
  }
  throw new Error('Timed out waiting for the browser mutation to persist.');
}
// Each write reloads the preview a few hundred ms later, or folds into a reload already under way.
// Until it stops navigating it has no place to measure, and Glide refuses to draw.
// shortcut: a fixed 1s quiet window, not a reload signal; lengthen it if CI shows reloads later than that.
async function settlePreview(page, frame) {
  let lastNavigation = Date.now();
  const markNavigation = f => { if (f.parentFrame()) lastNavigation = Date.now(); };
  page.on('framenavigated', markNavigation);
  for (const deadline = Date.now() + 10000; Date.now() - lastNavigation < 1000;) {
    assert.ok(Date.now() < deadline, 'Preview kept reloading after a write');
    await page.waitForTimeout(100);
  }
  page.off('framenavigated', markNavigation);
  await frame.locator('main').waitFor();
}
try {
  const packed = JSON.parse(runNpm(['pack', '--json', '--pack-destination', temp], root));
  fs.writeFileSync(path.join(temp, 'package.json'), JSON.stringify({ name: 'glide-isolated-consumer', private: true, type: 'module' }));
  // vite is an optional peerDependency of @srivarsank/glide, so a Vite consumer installs its own vite alongside Glide.
  runNpm(['install', '--ignore-scripts', '--no-audit', '--no-fund', '--registry=https://registry.npmjs.org', `vite@${rootManifest.devDependencies.vite}`, path.join(temp, packed[0].filename)], temp);
  const requireConsumer = createRequire(path.join(temp, 'package.json'));
  const entry = requireConsumer.resolve('@srivarsank/glide');
  assert.ok(entry.startsWith(temp), 'Consumer must resolve the installed tarball');
  assert.equal(fs.lstatSync(path.dirname(entry)).isSymbolicLink(), false);
  const cliPath = path.join(path.dirname(entry), 'cli.js');
  const empty = path.join(temp, 'empty');
  fs.mkdirSync(empty);
  fs.writeFileSync(path.join(empty, 'glide.config.js'), 'throw new Error("Help must not load config");');
  const before = fs.readdirSync(empty);
  for (const flag of ['--help', '-h', '--version', '-v']) {
    const output = execFileSync(process.execPath, [cliPath, flag], { cwd: empty, encoding: 'utf8', timeout: 10000 });
    if (flag.includes('help') || flag === '-h') assert.match(output, /Usage: glide/);
    else assert.equal(output.trim(), packageVersion);
    assert.deepEqual(fs.readdirSync(empty), before, 'Informational flags must not write files');
  }
  console.log('PASS: isolated install and side-effect-free CLI flags');
  const { VERSION } = await import(pathToFileURL(entry));
  assert.equal(VERSION, JSON.parse(fs.readFileSync(path.join(root, 'package.json'))).version);

  const project = path.join(temp, 'project');
  fs.mkdirSync(project);
  fs.writeFileSync(path.join(project, 'index.html'), '<html><head><style>@keyframes entrance { from { opacity: 0; transform: translateY(8px); } to { opacity: 1; transform: none; } } main { animation: entrance 20s ease; }</style></head><body><script type="module" src="/App.tsx"></script></body></html>');
  fs.writeFileSync(path.join(project, 'App.tsx'), `function h(tag, attrs, ...children) {
    const el = document.createElement(tag);
    for (const [key, value] of Object.entries(attrs || {})) {
      if (key === 'style') Object.assign(el.style, value);
      else el.setAttribute(key === 'className' ? 'class' : key, value);
    }
    el.append(...children.filter(child => child !== false && child !== null)); return el;
  }
  document.body.append(<button style={{ width: '160px', height: '60px' }}>Consumer button</button>);
  document.body.append(<main style={{ position: 'relative', width: '600px', height: '300px', marginTop: '140px' }}></main>);
`);
  const { createServer, build, preview } = await import(pathToFileURL(requireConsumer.resolve('vite')));
  const { glideSourceStamping } = await import(pathToFileURL(requireConsumer.resolve('@srivarsank/glide/vite-plugin')));
  vite = await createServer({ root: project, configFile: false, optimizeDeps: { noDiscovery: true }, oxc: { jsx: { runtime: 'classic', pragma: 'h' } }, plugins: [glideSourceStamping()], server: { host: '127.0.0.1', port: 0, watch: { usePolling: true } } });
  await vite.listen();
  const targetPort = vite.httpServer.address().port;
  const reserve = createNetServer();
  await new Promise(resolve => reserve.listen(0, '127.0.0.1', resolve));
  const editorPort = reserve.address().port;
  await new Promise(resolve => reserve.close(resolve));
  fs.writeFileSync(path.join(project, 'glide.config.json'), JSON.stringify({ port: editorPort, targetPort, defaultViewport: { width: 800, height: 600 } }));
  cli = spawn(process.execPath, [cliPath, '--no-skills'], { cwd: project, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
  let logs = '';
  cli.stdout.on('data', data => { logs += data; });
  cli.stderr.on('data', data => { logs += data; });
  // Wait for the installed CLI to report a listening server.
  const origin = await new Promise((resolve, reject) => {
    const deadline = Date.now() + 20000;
    const poll = setInterval(() => {
      const cleanLogs = logs.replace(/\x1b\[[0-9;]*m/g, '');
      const match = cleanLogs.match(/Editor:\s+https?:\/\/(?:localhost|127\.0\.0\.1|\[::1\]):(\d+)/);
      if (match && Number(match[1]) > 0) { clearInterval(poll); resolve(`http://127.0.0.1:${match[1]}`); }
      else if (Date.now() > deadline || cli.exitCode !== null) { clearInterval(poll); reject(new Error(logs)); }
    }, 100);
  });
  browser = await chromium.launch({ headless: true });
  const page = await browser.newPage({ viewport: { width: 1600, height: 1000 } });
  const outbound = [];
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.route('**/*', route => {
    const url = new URL(route.request().url());
    if (!['127.0.0.1', 'localhost'].includes(url.hostname)) { outbound.push(url.href); return route.abort(); }
    return route.continue();
  });
  // Vite's HMR client connects to the editor port; the proxy must hand it to Vite.
  const hmrSockets = new Set();
  const hmrConnected = new Promise(resolve => page.on('websocket', socket => {
    if (!socket.url().includes('token=')) return;
    socket.on('framereceived', ({ payload }) => { if (String(payload).includes('"type":"connected"')) { hmrSockets.add(socket); resolve(true); } });
    socket.on('close', () => hmrSockets.delete(socket));
  }));
  await page.goto(origin);
  await page.locator('#mode-btn-live').click();
  await page.waitForFunction(() => document.querySelectorAll('svg.lucide').length > 10);
  await page.evaluate(() => document.fonts.ready);
  const frame = page.frameLocator('#app-iframe');
  await frame.locator('main').waitFor();
  assert.equal(await Promise.race([hmrConnected, new Promise(resolve => setTimeout(resolve, 10000, false))]), true,
    'Preview HMR socket must reach the dev server through the editor port');
  // Design mode finishes entrance animations: the content shows at its end state, not removed or at opacity 0.
  for (let deadline = Date.now() + 10000; !(await frame.locator('html').evaluate(() => window.__glide_frozen__));) {
    assert.ok(Date.now() < deadline, 'Design mode must settle the page');
    await new Promise(resolve => setTimeout(resolve, 100));
  }
  assert.equal(await frame.locator('main').evaluate(el => getComputedStyle(el).opacity), '1', 'Design mode must not freeze entrance animations at opacity zero');
  assert.equal(await frame.locator('main').evaluate(el => getComputedStyle(el).animationName), 'entrance', 'the authored animation stays; it is finished, not removed');
  await page.locator('#btn-help-floating').click();
  await page.locator('#editor-shortcut-dialog').waitFor({ state: 'visible' });
  await page.getByRole('button', { name: 'Close shortcuts' }).click();
  for (const screenWidth of [1280, 1600]) {
    await page.setViewportSize({ width: screenWidth, height: 1000 });
    const headerSize = await page.locator('header').evaluate(el => ({width: el.clientWidth, scroll: el.scrollWidth, children: [...el.children].map(child => ({class: child.className, width: child.getBoundingClientRect().width, right: child.getBoundingClientRect().right}))}));
    assert.ok(headerSize.scroll <= headerSize.width + 1, `Editor header must fit at ${screenWidth}px: ${JSON.stringify(headerSize)}`);
    await page.locator('#zoom-label').click();
    await page.locator('[data-canvas-zoom="0.5"]').click();
    assert.equal(await page.locator('#zoom-label').textContent(), '50%');
    await page.locator('#zoom-label').click();
    await page.locator('[data-canvas-zoom="1"]').click();
  }
  await frame.getByRole('button', { name: 'Consumer button' }).click();
  // Selection reaches the editor by postMessage after the click resolves.
  const selectedSource = await (await page.waitForFunction(() => selectedElement?.source)).jsonValue();
  await page.locator('#zoom-label').click();
  await page.locator('[data-canvas-zoom="selection"]').click();
  assert.equal(await page.evaluate(() => selectedElement.source), selectedSource, 'Zoom menu must retain selection');
  const fitButton = await frame.getByRole('button', { name: 'Consumer button' }).boundingBox();
  const fitCanvas = await page.locator('#canvas-container').boundingBox();
  assert.ok(Math.abs(fitButton.x + fitButton.width / 2 - fitCanvas.x - fitCanvas.width / 2) < 2, 'Fit selection centers the selected element');
  await page.locator('#zoom-fit').click();
  if (process.env.GLIDE_ACCEPTANCE_SCREENSHOT) {
    await page.screenshot({ path: process.env.GLIDE_ACCEPTANCE_SCREENSHOT }).catch(error => console.warn('No screenshot:', error.message));
  }
  console.log('PASS: polished shell at 1280/1600, shortcut help, zoom presets, fit selection');
  const breakpointBefore = await page.locator('#edit-breakpoint').inputValue();
  const socketsPerPage = hmrSockets.size;
  await page.locator('#btn-breakpoints').click();
  assert.equal(await page.locator('#edit-breakpoint').inputValue(), breakpointBefore, 'The breakpoint toggle must not move the breakpoint select');
  const mirrorCount = await page.locator('#breakpoint-mirrors iframe').count();
  assert.ok(mirrorCount >= 1 && mirrorCount <= 3, 'At most three breakpoint mirrors');
  assert.deepEqual(await page.locator('#breakpoint-mirrors iframe').evaluateAll(frames => frames.map(frame => parseFloat(frame.style.width))), [375, 768]);
  const mirrors = page.frameLocator('#breakpoint-mirrors iframe');
  for (let i = 0; i < mirrorCount; i++) {
    await mirrors.nth(i).getByRole('button', { name: 'Consumer button' }).waitFor();
    assert.equal(await page.locator('#breakpoint-mirrors iframe').nth(i).evaluate(el => getComputedStyle(el).pointerEvents), 'auto', 'a mirror is an artboard: it takes clicks');
  }
  // Vite sends a reload only to the pages connected at that moment. One still reconnecting from the last save misses it and
  // keeps the old source, so a width is set with every page connected, and is done when every page has reloaded for it.
  const setWidth = async (value, saved) => {
    const everyPageConnected = async (since = []) => {
      const deadline = Date.now() + 10000;
      while (hmrSockets.size !== socketsPerPage * (1 + mirrorCount) || since.some(socket => hmrSockets.has(socket))) {
        assert.ok(Date.now() < deadline, `Every page reconnects around the ${value}px save`);
        await new Promise(resolve => setTimeout(resolve, 50));
      }
    };
    await everyPageConnected();
    const before = [...hmrSockets];
    await page.locator('#prop-w').fill(value);
    await page.locator('#prop-w').press('Enter');
    await waitForSource(project, saved);
    await everyPageConnected(before);
  };
  await page.locator('#edit-representation').selectOption('inline');
  await setWidth('240', code => code.includes('240'));
  await page.waitForFunction(() => document.querySelector('#prop-w')?.value === '240');
  const waitForWidth = async (locator, expected, message) => {
    const deadline = Date.now() + 10000;
    let shown = '';
    while (Date.now() < deadline) {
      try {
        shown = await locator.evaluate(el => getComputedStyle(el).width);
        if (shown === expected) return;
      } catch {
        // Button detaches briefly while Vite reloads the frame.
      }
      await new Promise(resolve => setTimeout(resolve, 100));
    }
    assert.equal(shown, expected, message);
  };
  await waitForWidth(frame.getByRole('button', { name: 'Consumer button' }), '240px', 'A saved edit shows on the main page after hot reload');
  for (let i = 0; i < mirrorCount; i++) {
    const button = mirrors.nth(i).getByRole('button', { name: 'Consumer button' });
    await waitForWidth(button, '240px', 'A saved edit shows in every preview after hot reload');
    await mirrors.nth(i).locator('[data-glide-highlight]').waitFor();
  }
  // A click in a mirror takes the editing stage: the selection, its handles and the next edit are that artboard's.
  const stageHolder = () => page.evaluate(() => {
    const stage = document.getElementById('frame-wrapper');
    return { holdsPage: stage.contains(document.getElementById('app-iframe')), holdsMirror: stage.querySelectorAll('iframe.breakpoint-mirror').length,
      parts: ['overlay-svg', 'draw-preview', 'iframe-blocker', 'grid-overlay'].every(id => document.getElementById(id).parentElement === stage) };
  });
  assert.deepEqual(await stageHolder(), { holdsPage: true, holdsMirror: 0, parts: true }, 'the page has the stage until another artboard is clicked');
  const mirrorButton = mirrors.first().getByRole('button', { name: 'Consumer button' });
  await mirrorButton.click();
  await page.waitForFunction(() => !document.getElementById('frame-wrapper').contains(document.getElementById('app-iframe')));
  assert.deepEqual(await stageHolder(), { holdsPage: false, holdsMirror: 1, parts: true }, 'the stage moves into the mirror that was clicked');
  assert.equal(await page.evaluate(() => primaryPreview().classList.contains('breakpoint-mirror')), true);
  await page.waitForFunction(selected => selectedElement && selectedElement.source === selected, selectedSource);
  await page.locator('#selection-group > rect').first().waitFor();
  const mirrorOutline = await page.locator('#selection-group > rect').first().evaluate(el => {
    const r = el.getBoundingClientRect();
    return { x: r.x, y: r.y, width: r.width, height: r.height };
  });
  const inMirror = await mirrorButton.boundingBox();
  assert.ok(Math.abs(mirrorOutline.x - inMirror.x) < 3 && Math.abs(mirrorOutline.y - inMirror.y) < 3 && Math.abs(mirrorOutline.width - inMirror.width) < 3,
    `the selection outline sits on the element in the mirror: ${JSON.stringify(mirrorOutline)} vs ${JSON.stringify(inMirror)}`);
  // An edit made on the mirror is written once, and the page shows it.
  await setWidth('250', code => code.includes('250'));
  assert.equal((fs.readFileSync(path.join(project, 'App.tsx'), 'utf8').match(/250/g) || []).length, 1, 'an edit on a mirror is one write');
  await waitForWidth(frame.getByRole('button', { name: 'Consumer button' }), '250px', 'An edit on a mirror shows on the main page after hot reload');
  // The later checks start from the 240px width.
  await setWidth('240', code => code.includes('240') && !code.includes('250'));
  await waitForWidth(frame.getByRole('button', { name: 'Consumer button' }), '240px', 'Main page reflects 240px before reclaiming stage');
  // Clicking the page gives the stage back; opening Live Preview leaves artboards frozen and mirrors interactive for Select.
  await frame.getByRole('button', { name: 'Consumer button' }).click();
  await page.waitForFunction(() => document.getElementById('frame-wrapper').contains(document.getElementById('app-iframe')));
  assert.deepEqual(await stageHolder(), { holdsPage: true, holdsMirror: 0, parts: true });
  await mirrorButton.click();
  await page.waitForFunction(() => !document.getElementById('frame-wrapper').contains(document.getElementById('app-iframe')));
  await page.locator('#btn-live-preview').click();
  await page.locator('#live-preview-panel.open').waitFor();
  assert.equal(await page.locator('#breakpoint-mirrors iframe').first().evaluate(el => getComputedStyle(el).pointerEvents), 'auto');
  await page.locator('#btn-live-preview').click();
  await page.waitForFunction(() => !document.getElementById('live-preview-panel').classList.contains('open'));
  // Any tool but Select, and a pan, act on the page alone: the stage goes back to it and no artboard takes the pointer.
  const pointerOf = selector => page.locator(selector).first().evaluate(el => getComputedStyle(el).pointerEvents);
  await mirrorButton.click();
  await page.waitForFunction(() => !document.getElementById('frame-wrapper').contains(document.getElementById('app-iframe')));
  await page.evaluate(() => setTool('rect'));
  assert.deepEqual(await stageHolder(), { holdsPage: true, holdsMirror: 0, parts: true }, 'a drawing tool acts on the page');
  assert.equal(await pointerOf('#breakpoint-mirrors iframe'), 'none', 'mirrors do not take the pointer while another tool is chosen');
  await page.evaluate(() => setTool('select'));
  assert.equal(await pointerOf('#breakpoint-mirrors iframe'), 'auto');
  await page.evaluate(() => { window.focus(); if (document.activeElement && document.activeElement.blur) document.activeElement.blur(); });
  await page.keyboard.down('Space');
  assert.equal(await pointerOf('#breakpoint-mirrors iframe'), 'none', 'a pan passes over the mirrors');
  assert.equal(await pointerOf('#app-iframe'), 'none', 'and over the page');
  await page.keyboard.up('Space');
  assert.equal(await pointerOf('#breakpoint-mirrors iframe'), 'auto');
  assert.equal(await pointerOf('#app-iframe'), 'auto');
  // Loading a route is the page's: its ready message must be heard in full.
  await mirrorButton.click();
  await page.waitForFunction(() => !document.getElementById('frame-wrapper').contains(document.getElementById('app-iframe')));
  await page.evaluate(() => loadApp(document.getElementById('app-url').value));
  assert.deepEqual(await stageHolder(), { holdsPage: true, holdsMirror: 0, parts: true }, 'loading a route takes the stage back to the page');
  await frame.getByRole('button', { name: 'Consumer button' }).waitFor();
  console.log('PASS: a click in a mirror takes the editing stage, an edit there is one write, the page, Preview, other tools, a pan and a route load take it back');
  // E1c: a page of the app is an artboard of its own, with its own width, height and colour scheme.
  await page.evaluate(() => {
    document.querySelectorAll('#breakpoint-mirrors iframe').forEach(el => { el.__kept = true; });
    renderRoutes([{ path: '/about', file: 'about.tsx', dynamic: false }, { path: '/blog/[slug]', file: 'blog.tsx', dynamic: true }]);
  });
  const routeFrames = page.locator('#breakpoint-mirrors iframe[data-kind="route"]');
  const addPage = index => page.evaluate(i => document.querySelectorAll('.page-add')[i].click(), index);
  await addPage(0);
  await routeFrames.first().waitFor();
  const aboutSrc = await routeFrames.first().evaluate(el => el.src);
  const pageSrc = await page.locator('#app-iframe').evaluate(el => el.src);
  assert.equal(new URL(aboutSrc).origin, new URL(pageSrc).origin, 'a page artboard is on the origin of the page');
  assert.ok(new URL(aboutSrc).pathname.endsWith('/about'), aboutSrc);
  await page.frameLocator('#breakpoint-mirrors iframe[data-kind="route"]').first().getByRole('button', { name: 'Consumer button' }).waitFor();
  assert.equal(await page.locator('#breakpoint-mirrors iframe[data-kind="breakpoint"]').evaluateAll(list => list.every(el => el.__kept)), true, 'adding a page does not reload the breakpoint previews');
  const routeColumn = page.locator('#breakpoint-mirrors .breakpoint-column:has(iframe[data-kind="route"])').first();
  await routeColumn.getByRole('button', { name: 'Settings' }).click();
  await routeColumn.getByLabel('Width').fill('500');
  await routeColumn.getByLabel('Width').dispatchEvent('change');
  await routeColumn.getByLabel('Height').fill('640');
  await routeColumn.getByLabel('Height').dispatchEvent('change');
  assert.deepEqual(await routeFrames.first().evaluate(el => [el.style.width, el.style.height]), ['500px', '640px']);
  await routeColumn.getByLabel('Scheme').selectOption('dark');
  const schemeIn = selector => page.frameLocator(selector).first().locator('html').evaluate(el => el.style.colorScheme);
  const routeSelector = '#breakpoint-mirrors iframe[data-kind="route"]';
  const deadline = Date.now() + 10000;
  while (Date.now() < deadline && (await schemeIn(routeSelector)) !== 'dark') await new Promise(resolve => setTimeout(resolve, 100));
  assert.equal(await schemeIn(routeSelector), 'dark');
  assert.equal(await schemeIn('#app-iframe'), '', 'a colour scheme is set in its artboard only');
  assert.equal(await routeFrames.first().evaluate(el => el.__kept), undefined);
  await routeFrames.first().evaluate(el => { el.__kept = true; });
  await page.locator('#btn-breakpoints').click();
  await page.locator('#btn-breakpoints').click();
  assert.equal(await routeFrames.first().evaluate(el => el.__kept), true, 'turning breakpoints off and on leaves a page artboard where it is');
  page.once('dialog', dialog => dialog.accept('hello'));
  await addPage(1);
  await page.waitForFunction(() => document.querySelectorAll('#breakpoint-mirrors iframe[data-kind="route"]').length === 2);
  assert.ok(new URL(await routeFrames.nth(1).evaluate(el => el.src)).pathname.endsWith('/blog/hello'));
  for (let left = 2; left > 0; left--) {
    await page.locator('#breakpoint-mirrors button[aria-label="Remove artboard"]').first().click();
    assert.equal(await routeFrames.count(), left - 1);
  }
  console.log('PASS: page artboards take their own width, height and colour scheme, dynamic routes ask for a value, and none of it reloads the others');
  // E1d: an artboard moves by its name, 5 px before it does, in canvas units under zoom; it snaps unless Ctrl or Cmd is held,
  // and its place is saved once, when the pointer is released. Layout is workspace state: nothing reaches the source.
  const sourceBeforeLayout = fs.readFileSync(path.join(project, 'App.tsx'), 'utf8');
  await page.evaluate(() => {
    window.__layoutWrites = 0;
    const set = Storage.prototype.setItem;
    Storage.prototype.setItem = function (key, value) { if (String(key).indexOf('glide_artboards:') === 0) window.__layoutWrites++; return set.call(this, key, value); };
  });
  const layoutWrites = () => page.evaluate(() => window.__layoutWrites);
  const phoneColumn = page.locator('#breakpoint-mirrors .breakpoint-column[data-key="bp:Phone:375"]');
  const placeOf = locator => locator.evaluate(el => [parseFloat(el.style.left), parseFloat(el.style.top)]);
  const pageWidth = await page.locator('#app-iframe').evaluate(el => el.offsetWidth);
  const startPlace = await placeOf(phoneColumn);
  assert.deepEqual(startPlace, [pageWidth + 60, 0], 'artboards start in a row right of the page');
  // Bring the artboard into view: earlier checks left the canvas panned elsewhere.
  const centreOn = locator => locator.evaluate(el => {
    const box = el.getBoundingClientRect(), view = document.getElementById('canvas-container').getBoundingClientRect();
    panX += view.left + view.width / 2 - (box.left + box.width / 2);
    panY += view.top + view.height / 2 - (box.top + box.height / 2);
    applyTransform();
  });
  const zoomBeforeLayout = await page.evaluate(() => zoomLevel);
  await page.evaluate(() => zoomCanvasTo(0.5));
  await centreOn(phoneColumn);
  const zoom = await page.evaluate(() => zoomLevel);
  assert.equal(zoom, 0.5);
  const grabName = async () => { const box = await phoneColumn.locator('.breakpoint-label').first().boundingBox(); return { x: box.x + 8, y: box.y + box.height / 2 }; };
  const widthBeforeDrag = await page.locator('#app-iframe').evaluate(el => el.style.width);
  let grab = await grabName();
  await page.keyboard.down('Control');
  await page.mouse.move(grab.x, grab.y);
  await page.mouse.down();
  await page.mouse.move(grab.x + 3, grab.y);
  assert.deepEqual(await placeOf(phoneColumn), startPlace, 'a move inside the dead zone is not a drag');
  await page.mouse.move(grab.x + 3, grab.y + 200 * zoom, { steps: 6 });
  assert.equal(await layoutWrites(), 0, 'nothing is saved while the artboard is moving');
  await page.mouse.up();
  await page.keyboard.up('Control');
  const draggedPlace = await placeOf(phoneColumn);
  assert.ok(Math.abs(draggedPlace[0] - (startPlace[0] + 3 / zoom)) <= 1 && Math.abs(draggedPlace[1] - 200) <= 1, `moved by the pointer under zoom: ${draggedPlace}`);
  assert.equal(await layoutWrites(), 1, 'one save when the pointer is released');
  assert.equal(await page.locator('#app-iframe').evaluate(el => el.style.width), widthBeforeDrag, 'a drag that ends on the name is not a click on it');
  // Without Ctrl, a left edge 6 units from the page's right edge snaps onto it, with a guide while the pointer is down.
  grab = await grabName();
  await page.mouse.move(grab.x, grab.y);
  await page.mouse.down();
  await page.mouse.move(grab.x + (pageWidth + 6 - draggedPlace[0]) * zoom, grab.y, { steps: 6 });
  assert.ok(await page.locator('#breakpoint-mirrors .artboard-guide').count() >= 1, 'a snap shows its guide');
  await page.mouse.up();
  const snappedPlace = await placeOf(phoneColumn);
  assert.deepEqual(snappedPlace, [pageWidth, draggedPlace[1]], 'the artboard snapped to the page edge');
  assert.equal(await page.locator('#breakpoint-mirrors .artboard-guide').count(), 0);
  assert.equal(await layoutWrites(), 2);
  await page.evaluate(value => zoomCanvasTo(value), zoomBeforeLayout);
  // A page artboard and every place come back after a reload, for this project only.
  await addPage(0);
  await routeFrames.first().waitFor();
  const layoutKey = await page.evaluate(() => Object.keys(localStorage).find(key => key.indexOf('glide_artboards:') === 0));
  assert.match(layoutKey, /^glide_artboards:[a-f0-9]{16}$/, 'the layout is kept per project, under a hash');
  await page.reload();
  await frame.getByRole('button', { name: 'Consumer button' }).waitFor();
  await page.locator('#btn-breakpoints').click();
  await phoneColumn.waitFor();
  await page.waitForFunction(() => { const el = document.querySelector('#breakpoint-mirrors iframe[data-kind="route"]'); return el && el.src; });
  assert.deepEqual(await placeOf(phoneColumn), snappedPlace, 'a moved artboard is where it was left after a reload');
  assert.ok(new URL(await routeFrames.first().evaluate(el => el.src)).pathname.endsWith('/about'), 'a page artboard comes back after a reload');
  assert.equal(fs.readFileSync(path.join(project, 'App.tsx'), 'utf8'), sourceBeforeLayout, 'layout never reaches the source');
  await page.locator('#breakpoint-mirrors button[aria-label="Remove artboard"]').click();
  await page.evaluate(key => localStorage.removeItem(key), layoutKey);
  console.log('PASS: artboards drag by their name with a dead zone, zoom and Ctrl-to-free; they snap with a guide; one save on release; layout survives a reload and stays out of source');
  await phoneColumn.locator('.breakpoint-label').first().click();
  assert.equal(await page.locator('#app-iframe').evaluate(el => parseFloat(el.style.width)), 375);
  assert.equal(await page.locator('#edit-breakpoint').inputValue(), '', 'A preset width suggests Base when it is under every named breakpoint');
  await page.evaluate(() => artboards.setWidth(1440));
  assert.deepEqual(outbound, [], 'Editor must not request remote assets');
  assert.deepEqual(errors, [], 'Served editor must run without browser errors');
  for (const asset of ['lucide.js', ...[300, 400, 500, 600, 700].map(w => `inter-${w}.woff2`)]) {
    const response = await fetch(`${origin}/__glide_assets__/${asset}`);
    assert.equal(response.status, 200, asset);
    assert.ok((await response.arrayBuffer()).byteLength > 1000);
  }
  console.log('PASS: installed CLI, offline editor icons/fonts, browser edit persisted to source');

  // Real pointer gestures must persist without a CSS/JSON position sidecar.
  await page.reload();
  const button = frame.getByRole('button', { name: 'Consumer button' });
  await button.waitFor();
  // A hidden or locked layer keeps the button that undoes it on screen when the pointer is elsewhere.
  const layerId = await page.locator('#layers-list .layer-item:has(.eye-btn)').last().getAttribute('data-node-id');
  const layerRow = page.locator(`#layers-list .layer-item[data-node-id="${layerId}"]`);
  const stateOf = async control => {
    await page.mouse.move(0, 0);
    return layerRow.locator(control).evaluate(el => {
      document.activeElement?.blur();
      const box = el.getBoundingClientRect();
      const hit = document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2);
      return { visible: box.width > 0 && getComputedStyle(el.parentElement).opacity === '1', clickable: el.contains(hit) };
    });
  };
  for (const [control, flag] of [['.eye-btn', 'hidden-node'], ['.lock-btn', 'locked-node']]) {
    assert.deepEqual(await stateOf(control), { visible: false, clickable: false }, `${control} is hidden and catches no clicks on an ordinary layer`);
    await layerRow.hover();
    await layerRow.locator(control).click();
    assert.ok((await layerRow.getAttribute('class')).split(' ').includes(flag), `${control} sets ${flag}`);
    assert.deepEqual(await stateOf(control), { visible: true, clickable: true }, `${control} must stay visible and clickable on a ${flag} layer`);
    await layerRow.locator(control).click();
    assert.ok(!(await layerRow.getAttribute('class')).split(' ').includes(flag), `${control} clears ${flag}`);
  }
  await button.click();
  // The label names the tag and source line, and keeps its screen size when the zoom changes.
  const label = page.locator('#selection-group .glide-selection-label');
  await label.waitFor();
  assert.match(await label.textContent(), /^button {2}App\.tsx:\d+$/);
  // The Design panel's selectors stay pinned, on top, and opaque while its properties scroll under them.
  const pinned = await page.evaluate(() => {
    const panel = document.getElementById('glide-design-panel');
    const bar = panel.querySelector('.design-controls-sticky');
    const before = panel.scrollTop;
    panel.scrollTop = panel.scrollHeight;
    const box = bar.getBoundingClientRect();
    const background = getComputedStyle(bar).backgroundColor;
    const seen = {
      scrolled: panel.scrollTop,
      offset: box.top - panel.getBoundingClientRect().top,
      onTop: bar.contains(document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2)),
      alpha: background.startsWith('rgba') ? parseFloat(background.split(',')[3]) : 1,
      outside: ['edit-breakpoint', 'edit-pseudo-state', 'edit-representation', 'edit-scope-row'].filter(id => !bar.contains(document.getElementById(id))),
    };
    panel.scrollTop = before;
    return seen;
  });
  assert.ok(pinned.scrolled > 0, 'The Design panel must overflow, or this check proves nothing');
  assert.ok(Math.abs(pinned.offset) <= 1, `Design selectors moved ${pinned.offset}px from the panel top while scrolling`);
  assert.ok(pinned.onTop, 'Scrolled properties paint over the Design selectors');
  assert.equal(pinned.alpha, 1, 'The Design selectors need an opaque background');
  assert.deepEqual(pinned.outside, [], 'Breakpoint, State, Format, and scope controls belong in the pinned bar');
  // Every field in the Design panel has a name a screen reader can announce.
  const unnamed = await page.evaluate(() => [...document.querySelectorAll('#glide-design-panel input, #glide-design-panel select, #glide-design-panel textarea')]
    .filter(el => !el.getAttribute('aria-label') && !el.getAttribute('title') && el.labels.length === 0)
    .map(el => el.id || el.outerHTML.slice(0, 80)));
  if (unnamed.length) console.log('Design panel fields without a name:', unnamed.join(', '));
  assert.deepEqual(unnamed, [], `Design panel fields without a name: ${unnamed.join(', ')}`);
  const zoomBefore = await page.evaluate(() => zoomLevel);
  const pillHeight = async () => (await label.locator('rect').boundingBox()).height;
  const atStart = await pillHeight();
  await page.evaluate(zoom => zoomCanvasTo(zoom * 2), zoomBefore);
  const zoomed = await pillHeight();
  await page.evaluate(zoom => zoomCanvasTo(zoom), zoomBefore);
  assert.ok(Math.abs(atStart - 20) < 1 && Math.abs(zoomed - 20) < 1, `label height ${atStart}px, then ${zoomed}px after zooming`);
  const bounds = await button.boundingBox();
  // A click that wobbles a few screen pixels selects; it must not move the element.
  const beforeWobble = fs.readFileSync(path.join(project, 'App.tsx'), 'utf8');
  await page.mouse.move(bounds.x + bounds.width / 2, bounds.y + bounds.height / 2);
  await page.mouse.down();
  await page.mouse.move(bounds.x + bounds.width / 2 + 3, bounds.y + bounds.height / 2, { steps: 3 });
  await page.mouse.up();
  await page.waitForTimeout(800);
  assert.equal(fs.readFileSync(path.join(project, 'App.tsx'), 'utf8'), beforeWobble, 'A wobbling click must not move the element');
  // A box around several elements cannot be resized: the resize would write one element's size.
  assert.equal(await page.evaluate(() => {
    const real = selectedRects;
    selectedRects = [{ x: 0, y: 0, width: 40, height: 20 }, { x: 80, y: 60, width: 40, height: 20 }];
    drawOverlay();
    const handles = document.querySelectorAll('#selection-group rect[width="8"]').length;
    selectedRects = real;
    drawOverlay();
    return handles;
  }), 0);
  await page.mouse.move(bounds.x + bounds.width / 2, bounds.y + bounds.height / 2);
  await page.mouse.down();
  await page.mouse.move(bounds.x + bounds.width / 2 + 32, bounds.y + bounds.height / 2 + 24, { steps: 6 });
  await page.mouse.up();
  // The page reports the drag, and the page can forge that, so the move waits for Apply even in Instant mode.
  await page.waitForTimeout(300);
  assert.doesNotMatch(fs.readFileSync(path.join(project, 'App.tsx'), 'utf8'), /left:/, 'A drag on the page must not write before Apply');
  await page.locator('#staging-apply-btn').click();
  await waitForSource(project, code => /left:/.test(code) && /top:/.test(code));
  await page.reload();
  await button.click();
  const handle = page.locator('#selection-group rect[width="8"]').nth(2);
  await handle.waitFor({ state: 'visible' });
  const handleBounds = await handle.boundingBox();
  assert.ok(handleBounds, 'Resize handle must be visible');
  await page.mouse.move(handleBounds.x + 4, handleBounds.y + 4);
  await page.mouse.down();
  await page.mouse.move(handleBounds.x + 44, handleBounds.y + 24, { steps: 6 });
  await page.mouse.up();
  await waitForSource(project, code => !/width:\s*['"]240px['"]/.test(code));
  await page.reload();
  const measure = el => {
    const style = getComputedStyle(el);
    return Object.fromEntries(['width', 'height', 'left', 'top', 'position'].map(key => [key, style[key]]));
  };
  const edited = await button.evaluate(measure);
  assert.ok(parseFloat(edited.width) > 240 && parseFloat(edited.height) > 60, 'Resize must alter rendered size');
  assert.equal(edited.position, 'relative');
  assert.equal(fs.existsSync(path.join(project, 'glide-positions.json')), false);
  assert.equal(await frame.locator('#__glide_positions__').count(), 0);

  // Exercise the selector fallback panel with an uninstrumented runtime node.
  await button.evaluate(el => {
    const node = document.createElement('button');
    node.textContent = 'Unmapped runtime node';
    node.style.cssText = 'display:block;margin-top:120px';
    document.body.appendChild(node);
  });
  await frame.getByRole('button', { name: 'Unmapped runtime node' }).click();
  console.log('Fallback selection:', await page.evaluate(() => ({
    selected: typeof selectedElement === 'undefined' ? null : selectedElement,
    pending: typeof isPendingPositionUpdate === 'undefined' ? null : isPendingPositionUpdate,
    banner: document.getElementById('source-mapping-error')?.outerHTML,
  })));
  await page.locator('#source-mapping-error').waitFor({ state: 'visible' });
  assert.equal(await page.locator('#props-content').evaluate(el => el.inert), true);
  await button.click();
  await page.locator('#source-mapping-error').waitFor({ state: 'hidden' });

  // Draw through the real canvas gesture and verify both source and runtime geometry.
  await page.reload();
  await frame.locator('main').waitFor();
  await page.waitForFunction(() => typeof currentFile === 'string' && fileDigests.size > 0);
  const iframeBounds = await page.locator('#app-iframe').boundingBox();
  const scale = iframeBounds.width / 800;
  const mainBounds = await frame.locator('main').boundingBox();
  await page.evaluate(() => setTool('rect'));
  await page.mouse.move(mainBounds.x + 40 * scale, mainBounds.y + 40 * scale);
  await page.mouse.down();
  await page.mouse.move(mainBounds.x + 160 * scale, mainBounds.y + 120 * scale, { steps: 8 });
  await page.mouse.up();
  await waitForSource(project, code => /backgroundColor:/.test(code));
  const shape = frame.locator('main > div');
  await shape.waitFor();
  const shapeStyle = await shape.evaluate(measure);
  // Drawn elements join the layout at the drawn size instead of being pinned with left/top.
  assert.equal(shapeStyle.position, 'static');
  assert.ok(Math.abs(parseFloat(shapeStyle.width) - 120) <= 1);
  assert.ok(Math.abs(parseFloat(shapeStyle.height) - 80) <= 1);
  await shape.click();
  await page.locator('#btn-move-to-canvas').click();
  await waitForSource(project, code => /false &&/.test(code));
  await page.locator('[data-workspace-id]').waitFor();
  await shape.waitFor({ state: 'detached' });
  await page.reload();
  await page.locator('[data-workspace-id]').waitFor();
  assert.equal(await frame.locator('main > div').count(), 0);
  const wsRow = page.locator('#workspace-layers [data-workspace-layer]').first();
  await wsRow.hover();
  await wsRow.getByRole('button', { name: 'Restore', exact: true }).click();
  await waitForSource(project, code => !/data-gl-workspace-id/.test(code));
  await shape.waitFor();
  assert.deepEqual(await shape.evaluate(measure), shapeStyle);
  await page.locator('#btn-live-preview').click();
  await page.frameLocator('#live-preview-iframe').locator('html:not([data-glide-design-mode])').waitFor();
  await frame.locator('html[data-glide-design-mode]').waitFor();
  await page.locator('#btn-live-preview-close').click();
  assert.equal(await page.locator('#app-iframe').evaluate(el => el.clientHeight), 600);
  console.log('PASS: drawn coordinates, source-backed detach/reload/restore, Live Preview panel, fixed viewport');

  await page.evaluate(() => { zoomCanvasTo(0.5); setTool('text'); });
  const zoomedFrame = await page.locator('#app-iframe').boundingBox();
  await page.mouse.click(zoomedFrame.x - 70, zoomedFrame.y + 30);
  await waitForSource(project, code => /false &&/.test(code) && /New text/.test(code));
  const outside = page.locator('[data-workspace-id]');
  await outside.waitFor();
  assert.equal(await frame.getByText('New text', { exact: true }).count(), 0);
  await page.locator('#workspace-layers [data-workspace-layer]').first().dblclick();
  const textInput = page.getByRole('textbox', { name: 'Canvas object text', exact: true });
  await textInput.fill('Canvas draft');
  await textInput.press('Tab');
  await waitForSource(project, code => /Canvas draft/.test(code));
  await outside.filter({ hasText: 'Canvas draft' }).waitFor();
  await settlePreview(page, frame);
  await page.evaluate(() => setTool('text'));
  await page.mouse.click(zoomedFrame.x - 70, zoomedFrame.y + 130);
  const second = outside.filter({ hasText: 'New text' });
  await second.waitFor();
  await settlePreview(page, frame);
  // The editor hears of a newer version before the list of drawn objects does. The edit goes with the version of the list, and the
  // press on another object, which ends the field, does not make it an edit of that one.
  await page.getByLabel('Select Canvas draft', { exact: true }).click();
  await page.evaluate(() => setFileDigest(currentFile, 'newer'));
  await page.locator('#prop-text-content').fill('Canvas note');
  await second.click();
  await waitForSource(project, code => /Canvas note/.test(code) && /New text/.test(code));
  await outside.filter({ hasText: 'Canvas note' }).waitFor();
  const secondRow = page.getByLabel('Select New text', { exact: true });
  await secondRow.hover();
  await secondRow.getByRole('button', { name: 'Delete', exact: true }).click();
  await waitForSource(project, code => !/New text/.test(code));
  await second.waitFor({ state: 'detached' });
  await outside.filter({ hasText: 'Canvas note' }).waitFor();
  await settlePreview(page, frame);
  const outsideBounds = await outside.boundingBox();
  const destinationBounds = await frame.locator('main').boundingBox();
  await page.mouse.move(outsideBounds.x + 5, outsideBounds.y + 5);
  await page.mouse.down();
  await page.mouse.move(destinationBounds.x + 180, destinationBounds.y + 90, { steps: 10 });
  await page.mouse.up();
  await waitForSource(project, code => !/data-gl-workspace-id/.test(code));
  const note = frame.getByText('Canvas note', { exact: true });
  await note.waitFor();
  await note.click();
  await page.waitForFunction(() => selectedElement && selectedElement.source && selectedSources.length === 1);
  await page.evaluate(() => triggerDelete());
  await waitForSource(project, code => !/Canvas note/.test(code));
  await note.waitFor({ state: 'detached' });
  let idleReloads = 0;
  const countReload = f => { if (f.parentFrame()) idleReloads++; };
  page.on('framenavigated', countReload);
  await page.waitForTimeout(750);
  page.off('framenavigated', countReload);
  assert.equal(idleReloads, 0, 'Idle editor must not continuously reload');
  console.log('PASS: outside text creation/edit, drag into frame, source deletion, and idle refresh stability');

  // A final runtime bound must not be dropped while persistence is pending.
  await shape.click();
  await page.evaluate(() => { isPendingPositionUpdate = true; });
  // The shape is in flow, so a transform (not `top`) is what moves it.
  const restingShape = await shape.boundingBox();
  await shape.evaluate(el => { el.style.transform = 'translateY(35px)'; });
  const shapeTop = await shape.evaluate(el => el.getBoundingClientRect().top);
  await page.waitForFunction(expectedTop => {
    return selectedRect && Math.abs(selectedRect.y - expectedTop) < 1;
  }, shapeTop);
  const actualShape = await shape.boundingBox();
  assert.ok(actualShape.y - restingShape.y > 10, 'The pending-save check must move the shape');
  const outlineRect = page.locator('#selection-group rect').first();
  await outlineRect.waitFor();
  const outline = await outlineRect.boundingBox();
  assert.ok(Math.abs(outline.y - actualShape.y) < 2, 'Selection outline must track the runtime element while a save is pending');
  await page.evaluate(() => { isPendingPositionUpdate = false; });
  await shape.evaluate(el => { el.style.transform = ''; });

  const activeFile = await page.evaluate(() => currentFile);
  await shape.evaluate(el => {
    const source = el.getAttribute('data-gl-source');
    for (let i = 0; i < 20; i++) {
      window.parent.postMessage({ type: 'glide:element-hovered', source: 'Other.tsx:1:1' }, '*');
      window.parent.postMessage({ type: 'glide:element-selected', source }, '*');
    }
  });
  await page.waitForTimeout(250);
  assert.equal(await page.evaluate(() => currentFile), activeFile, 'Hover must not switch the source tree');
  console.log('PASS: selection alignment during persistence and stable source tree during cross-file hover');

  fs.appendFileSync(path.join(project, 'App.tsx'), `\n['First instance', 'Second instance'].forEach(label => document.body.append(<p className="repeated">{label}</p>));\n`);
  const repeated = frame.locator('.repeated');
  await repeated.nth(1).waitFor();
  await repeated.nth(1).click();
  await page.waitForFunction(() => document.getElementById('source-mapping-error').textContent.includes('all 2 rendered instances'));
  await repeated.nth(1).evaluate(el => window.postMessage({ type: 'glide:select-element-by-id', id: el.getAttribute('data-gl-source') }, '*'));
  await page.waitForTimeout(100);
  assert.ok(await repeated.nth(1).evaluate(el => el.hasAttribute('data-glide-selected')), 'Source selection must retain the selected repeated DOM instance');
  console.log('PASS: shared-template warning and repeated instance selection');

  await build({ root: project, configFile: false, oxc: { jsx: { runtime: 'classic', pragma: 'h' } }, plugins: [], logLevel: 'error' });
  production = await preview({ root: project, configFile: false, plugins: [], preview: { host: '127.0.0.1', port: 0 } });
  await page.goto(`http://127.0.0.1:${production.httpServer.address().port}`);
  const productionButton = page.getByRole('button', { name: 'Consumer button' });
  assert.deepEqual(await productionButton.evaluate(measure), edited, 'Layout must survive a production build without Glide');
  assert.equal(await productionButton.getAttribute('data-gl-source'), null);
  assert.deepEqual(outbound, []);
  assert.deepEqual(errors, []);
  console.log('PASS: pointer drag/resize, unmapped panel feedback, and production layout without Glide');
  passed = true;
} finally {
  await browser?.close();
  if (cli && cli.exitCode === null) { cli.kill(); await new Promise(resolve => cli.once('exit', resolve)); }
  await vite?.close();
  if (production) await new Promise(resolve => production.httpServer.close(resolve));
  if (passed) {
    try {
      fs.rmSync(temp, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 });
    } catch (err) {
      // On Windows, native .node bindings loaded from temp/node_modules (e.g. rolldown) stay locked until this process exits.
      if (process.platform !== 'win32' || !['EPERM', 'EBUSY'].includes(err?.code)) throw err;
      console.log(`Consumer fixture left for OS temp cleanup (${err.code}): ${temp}`);
    }
  } else {
    // Keep the isolated consumer for inspecting failures; it never uses workspace links.
    console.log(`Consumer fixture kept for inspection: ${temp}`);
  }
}
