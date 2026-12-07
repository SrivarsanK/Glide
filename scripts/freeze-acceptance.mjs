// Real-browser check of static mode (Batch E1a): in design mode the page settles and then holds
// still, with entrance content visible, while the bridge's own loops keep running. Run after
// npm run build.
//
// The fixtures reproduce how each kind of animation runs, without adding the libraries:
// Motion (Framer Motion's engine) animates opacity with WAAPI and other values on a
// requestAnimationFrame loop, and GSAP drives every tween and ScrollTrigger scrub from one
// requestAnimationFrame ticker.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createRequire } from 'node:module';

const repo = fileURLToPath(new URL('../', import.meta.url));
const requireRepo = createRequire(path.join(repo, 'package.json'));
const { chromium } = requireRepo('playwright');
const { createServer } = await import(pathToFileURL(requireRepo.resolve('vite')));
const { glideSourceStamping } = await import(pathToFileURL(path.join(repo, 'dist/vite-plugin.js')));

const project = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'glide-freeze-check-')));
fs.writeFileSync(path.join(project, 'index.html'), `<!doctype html>
<html><head><style>
  body { margin: 0; font: 16px sans-serif; }
  section { height: 110px; margin: 8px; padding: 8px; border: 1px solid #ccc; position: relative; overflow: hidden; }
  /* CSS keyframes: an entrance that starts hidden and fills forwards, and an endless spin. */
  @keyframes fade-in { from { opacity: 0; transform: translateY(24px); } to { opacity: 1; transform: none; } }
  @keyframes spin { to { transform: rotate(360deg); } }
  .css-enter { opacity: 0; animation: fade-in 0.6s ease-out 0.2s forwards; }
  .css-spin { width: 40px; height: 40px; background: #f60; animation: spin 1s linear infinite; }
  /* Tailwind v4's animate-pulse and animate-bounce, as Tailwind writes them. */
  @keyframes pulse { 50% { opacity: 0.5; } }
  .animate-pulse { animation: pulse 2s cubic-bezier(0.4, 0, 0.6, 1) infinite; }
  @keyframes bounce { 0%, 100% { transform: translateY(-25%); animation-timing-function: cubic-bezier(0.8, 0, 1, 1); } 50% { transform: none; animation-timing-function: cubic-bezier(0, 0, 0.2, 1); } }
  .animate-bounce { animation: bounce 1s infinite; }
  /* A CSS scroll-driven animation. */
  @keyframes grow { from { transform: scaleX(0.2); } to { transform: scaleX(1); } }
  .progress { height: 8px; background: #06f; transform-origin: left; animation: grow linear both; animation-timeline: scroll(root); }
</style></head><body>
  <div class="progress"></div>
  <section><p class="css-enter" id="css-enter">CSS entrance</p><div class="css-spin"></div></section>
  <section><p class="animate-pulse" id="tw-pulse">Tailwind pulse</p><div class="animate-bounce" style="width: 30px; height: 30px; background: #0a0"></div></section>
  <section><p id="motion-fade" style="opacity: 0">Motion fade-in</p><p id="motion-js" style="opacity: 0">Motion JS value</p></section>
  <section style="height: 200px"><div id="parallax" style="height: 60px; background: #90f">Parallax layer</div><div id="ticker" style="width: 30px; height: 30px; background: #c00"></div></section>
  <section><p id="slide">Slide 0</p><p id="slide-chain">Chain 0</p></section>
  <div style="height: 1500px"></div>
  <script type="module" src="/fixtures.js"></script>
</body></html>
`);
fs.writeFileSync(path.join(project, 'fixtures.js'), `
const fade = document.getElementById('motion-fade');
fade.animate([{ opacity: 0, transform: 'translateY(20px)' }, { opacity: 1, transform: 'none' }], { duration: 800, easing: 'ease-out', fill: 'forwards' })
  .finished.then(() => { fade.style.opacity = '1'; });
const jsValue = document.getElementById('motion-js');
const start = performance.now();
requestAnimationFrame(function step(time) {
  const progress = Math.min(1, (time - start) / 700);
  jsValue.style.opacity = String(progress);
  jsValue.style.transform = 'translateX(' + (1 - progress) * 40 + 'px)';
  if (progress < 1) requestAnimationFrame(step);
});
const parallax = document.getElementById('parallax');
const ticker = document.getElementById('ticker');
requestAnimationFrame(function tick(time) {
  parallax.style.transform = 'translateY(' + window.scrollY * 0.5 + 'px)';
  ticker.style.transform = 'rotate(' + (time / 5) % 360 + 'deg)';
  requestAnimationFrame(tick);
});
let slide = 0;
setInterval(() => { document.getElementById('slide').textContent = 'Slide ' + ++slide; }, 300);
let chain = 0;
(function next() { setTimeout(() => { document.getElementById('slide-chain').textContent = 'Chain ' + ++chain; next(); }, 300); })();
`);
fs.writeFileSync(path.join(project, 'glide.config.json'), JSON.stringify({ defaultViewport: { width: 800, height: 600 } }));

// Poll from Node: Playwright's in-page polling runs on requestAnimationFrame or a setTimeout chain,
// and a frozen page holds both, as it holds the app's own.
async function waitInFrame(frame, predicate, timeout = 5000) {
  const deadline = Date.now() + timeout;
  while (!(await frame.evaluate(predicate))) {
    if (Date.now() > deadline) throw new Error('Timed out waiting for: ' + predicate);
    await new Promise(r => setTimeout(r, 100));
  }
}

let vite, browser;
try {
  vite = await createServer({ root: project, configFile: false, logLevel: 'silent', optimizeDeps: { noDiscovery: true },
    plugins: [glideSourceStamping()], server: { host: '127.0.0.1', port: 0 } });
  await vite.listen();
  const port = vite.httpServer.address().port;
  browser = await chromium.launch({ headless: true });
  const page = await browser.newPage({ viewport: { width: 1600, height: 1000 } });
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));

  for (let attempt = 0; attempt < 20; attempt++) {
    await page.goto(`http://localhost:${port}/__glide/`);
    if (page.url().includes('/__glide/') && await page.locator('#app-iframe').count()) break;
    await new Promise(r => setTimeout(r, 250));
  }
  const iframe = page.locator('#app-iframe');
  await page.frameLocator('#app-iframe').locator('#slide').waitFor();
  const frame = await (await iframe.elementHandle()).contentFrame();
  await waitInFrame(frame, () => window.__glide_frozen__ === true, 10000);

  const first = await iframe.screenshot();
  await new Promise(r => setTimeout(r, 1000));
  const second = await iframe.screenshot();
  assert.ok(first.equals(second), 'two screenshots a second apart must match once the page has settled');
  console.log('PASS: settled page holds still (CSS, Tailwind, Motion, GSAP-style, scroll-driven, carousels)');

  const shown = await frame.evaluate(() => ['css-enter', 'tw-pulse', 'motion-fade', 'motion-js', 'parallax', 'slide', 'slide-chain']
    .map(id => { const el = document.getElementById(id); const r = el.getBoundingClientRect(); return [id, getComputedStyle(el).opacity, r.width > 0 && r.height > 0]; }));
  for (const [id, opacity, sized] of shown) {
    assert.equal(opacity, '1', `${id} must be fully visible after settle, not left at its starting opacity`);
    assert.ok(sized, `${id} must have a size`);
  }
  assert.equal(await frame.locator('#slide').textContent(), 'Slide 0', 'an interval carousel must not advance in static mode');
  console.log('PASS: entrance content is visible at its end state');

  // The bridge's own frame loop still runs: moving the selected element moves its outline.
  const selections = [];
  await page.exposeFunction('__freezeSelection', rect => selections.push(rect));
  await page.evaluate(() => window.addEventListener('message', e => {
    if (e.data && e.data.type === 'glide:element-selected') window.__freezeSelection(e.data.rect);
  }));
  await frame.locator('#css-enter').click();
  await frame.evaluate(() => { document.getElementById('css-enter').style.marginLeft = '120px'; });
  const deadline = Date.now() + 5000;
  while (!selections.some(rect => rect.left >= 120) && Date.now() < deadline) await new Promise(r => setTimeout(r, 50));
  assert.ok(selections.some(rect => rect.left >= 120), 'the bridge must report the moved selection while the app is frozen');
  console.log('PASS: bridge loops keep running while the app is frozen');

  // Live Preview (E2): runs live in its own panel beside the canvas — animations, timers, and GSAP-style
  // scroll parallax run freely there while the artboard for the same route stays frozen and editable.
  await page.locator('#btn-live-preview').click();
  await page.locator('#live-preview-panel.open').waitFor();
  const liveIframe = page.locator('#live-preview-iframe');
  await page.frameLocator('#live-preview-iframe').locator('#slide').waitFor();
  const liveFrame = await (await liveIframe.elementHandle()).contentFrame();
  await waitInFrame(liveFrame, () => window.__glide_frozen__ === false, 5000);
  await waitInFrame(liveFrame, () => document.getElementById('slide').textContent !== 'Slide 0', 5000);
  await waitInFrame(liveFrame, () => !/Chain [01]$/.test(document.getElementById('slide-chain').textContent), 5000);
  // The control for the stillness check above: the same capture sees the Live Preview page move.
  const moving = await liveIframe.screenshot();
  await new Promise(r => setTimeout(r, 1000));
  assert.ok(!moving.equals(await liveIframe.screenshot()), 'Live Preview must keep running animations and timers');

  // Scroll the GSAP-style parallax fixture in Live Preview -> parallax moves while the artboard stays still and editable.
  await page.evaluate(() => fitToScreen());
  await liveFrame.evaluate(() => window.scrollTo(0, 400));
  await waitInFrame(liveFrame, () => {
    const m = (document.getElementById('parallax').style.transform || '').match(/translateY\(([0-9.]+)px\)/);
    return !!m && parseFloat(m[1]) >= 150;
  }, 5000);
  assert.equal(await frame.evaluate(() => window.__glide_frozen__), true, 'the artboard must stay frozen while Live Preview scrolls');
  assert.equal(await frame.evaluate(() => document.getElementById('parallax').style.transform), 'translateY(0px)', 'artboard parallax must stay at rest while Live Preview scrolls');
  const artboardBefore = await iframe.screenshot();
  await new Promise(r => setTimeout(r, 800));
  assert.ok(artboardBefore.equals(await iframe.screenshot()), 'the artboard must stay visually still while Live Preview runs parallax');
  await frame.locator('#tw-pulse').click();
  await page.waitForFunction(() => selectedElement && /tw-pulse|p/.test(JSON.stringify(selectedElement)));
  console.log('PASS: Live Preview runs animations, timers, and GSAP-style scroll parallax while artboard stays frozen and editable');

  await page.locator('#btn-live-preview-close').click();
  await page.waitForFunction(() => !document.getElementById('live-preview-panel').classList.contains('open'));
  assert.equal(await frame.evaluate(() => window.__glide_frozen__), true);
  console.log('PASS: Live Preview closes cleanly while artboard remains frozen');

  assert.deepEqual(errors, [], 'no page errors');
} finally {
  await browser?.close();
  await vite?.close();
  fs.rmSync(project, { recursive: true, force: true });
}
