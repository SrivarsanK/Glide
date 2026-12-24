// Real-browser canvas parity & multi-artboard timing check (Stage 1 Step 1):
// 1. After every edit kind (class, inline style, text, attribute, insert, move, group, delete, undo),
//    the settled artboard matches a fresh load of the same page byte-for-byte.
// 2. Style edits preview across every matching artboard within 100 ms (before the 150 ms save debounce),
//    breakpoint edits only preview on artboards wide enough for that breakpoint, and optimistic styles
//    clear across every artboard once HMR settles.
// Run after `npm run build`.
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

let project, vite, browser;
const readApp = () => fs.readFileSync(path.join(project, 'src/App.tsx'), 'utf8');

async function waitFor(fn, label, timeout = 10000) {
  const deadline = Date.now() + timeout;
  while (Date.now() < deadline) {
    if (await fn()) return;
    await new Promise(r => setTimeout(r, 40));
  }
  throw new Error('Timed out waiting for: ' + label);
}

async function waitForArtboardSettled(frame) {
  await waitFor(async () => {
    try {
      return await frame.evaluate(() => {
        if (window.__glide_frozen__ !== true) return false;
        const sheet = document.getElementById('__glide_optimistic__')?.sheet;
        if (sheet && sheet.cssRules.length > 0) return false;
        return document.querySelectorAll('[data-glide-optimistic]').length === 0;
      });
    } catch {
      return false;
    }
  }, 'artboard frozen with zero optimistic rules');
}

let editorSocket;

async function sendWsTransaction(page, buildMsg) {
  const message = { ...buildMsg(), transactionId: `parity-${Date.now()}-${Math.random().toString(16).slice(2, 8)}` };
  let result;
  const replied = editorSocket.waitForEvent('framereceived', {
    timeout: 8000,
    predicate: ({ payload }) => {
      const reply = JSON.parse(String(payload));
      if (reply.type !== 'status' || reply.transactionId !== message.transactionId) return false;
      result = reply;
      return true;
    },
  });
  await page.evaluate(msg => transport.send({ ...msg, expectedDigest: getFileDigest('src/App.tsx') }), message);
  await replied;
  assert.equal(result.success, true, `Transaction ${message.type} failed: ${result.error || 'unknown'}`);
  // The next transaction names the new digest, which the page has once it has read this reply.
  await page.waitForFunction(() => transport.pending() === 0);
  return result;
}

async function sourceOf(frame, selector) {
  const raw = await frame.locator(selector).getAttribute('data-gl-source');
  assert.ok(raw, `Missing data-gl-source on ${selector}`);
  const match = raw.match(/^(.*):(\d+):(\d+)(?::([a-f0-9]+))?$/);
  assert.ok(match, `Invalid data-gl-source: ${raw}`);
  return { raw, file: match[1], line: Number(match[2]), column: Number(match[3]), hash: match[4] };
}

try {
  const rawProject = fs.mkdtempSync(path.join(os.tmpdir(), 'glide-parity-check-'));
  project = rawProject;
  project = fs.realpathSync.native(rawProject);
  fs.mkdirSync(path.join(project, 'src'), { recursive: true });

  // Tailwind v3 config + package.json lets Glide detect Tailwind offline while styles.css supplies deterministic rules.
  fs.writeFileSync(path.join(project, 'package.json'), JSON.stringify({ name: 'glide-parity-fixture', private: true, devDependencies: { tailwindcss: '^3.4.0' } }));
  fs.writeFileSync(path.join(project, 'tailwind.config.js'), `export default { content: ['./src/**/*.tsx'] };\n`);
  fs.writeFileSync(path.join(project, 'src/styles.css'), `*, *::before, *::after { box-sizing: border-box; }
html, body { margin: 0; padding: 0; background: #ffffff; color: #111827; font: 16px/1.5 Arial, sans-serif; }
.p-2 { padding: 8px; }
.p-4 { padding: 16px; }
.p-6 { padding: 24px; }
.p-8 { padding: 32px; }
.bg-slate-100 { background-color: #f1f5f9; }
.bg-blue-600 { background-color: #2563eb; }
.text-white { color: #ffffff; }
.rounded-lg { border-radius: 8px; }
.flex { display: flex; }
.gap-4 { gap: 16px; }
.card { border: 2px solid #cbd5e1; padding: 12px; width: 220px; }
.box { border: 2px solid #0f172a; padding: 12px; background: #e2e8f0; }
@media (min-width: 1024px) {
  .lg\\:p-8 { padding: 32px; }
}
`);

  fs.writeFileSync(path.join(project, 'index.html'), `<!doctype html>
<html>
  <head>
    <meta charset="utf-8" />
    <link rel="stylesheet" href="/src/styles.css" />
  </head>
  <body>
    <div id="root"></div>
    <script type="module" src="/src/main.tsx"></script>
  </body>
</html>
`);

  fs.writeFileSync(path.join(project, 'src/main.tsx'), `import './App.tsx';
`);

  fs.writeFileSync(path.join(project, 'src/App.tsx'), `function h(tag: string, attrs: Record<string, any> | null, ...children: any[]) {
  const el = document.createElement(tag);
  for (const [key, value] of Object.entries(attrs || {})) {
    if (value === undefined || value === null || value === false) continue;
    if (key === 'style' && typeof value === 'object') Object.assign(el.style, value);
    else if (key === 'className') el.setAttribute('class', String(value));
    else el.setAttribute(key, value === true ? '' : String(value));
  }
  const append = (item: any) => {
    if (Array.isArray(item)) item.forEach(append);
    else if (item !== false && item !== null && item !== undefined) el.append(item);
  };
  children.forEach(append);
  return el;
}
(globalThis as any).h = h;

const root = document.getElementById('root')!;
root.innerHTML = '';
root.append(
  <main id="canvas-root" className="p-4">
    <h1 id="hero-title" className="p-2">Parity Heading</h1>
    <a id="cta-link" href="/docs" className="p-2">Read docs</a>
    <section id="cards" className="flex gap-4 p-2">
      <div id="card-a" className="card p-2">Card Alpha</div>
      <div id="card-b" className="card p-2">Card Beta</div>
    </section>
  </main>
);
`);

  fs.writeFileSync(path.join(project, 'glide.config.json'), JSON.stringify({
    defaultViewport: { width: 800, height: 600 },
  }));
  vite = await createServer({
    root: project,
    configFile: false,
    logLevel: 'silent',
    optimizeDeps: { noDiscovery: true },
    oxc: { jsx: { runtime: 'classic', pragma: 'h' } },
    plugins: [glideSourceStamping()],
    server: { host: '127.0.0.1', port: 0, watch: { usePolling: true, interval: 50 } },
  });
  await vite.listen();
  const port = vite.httpServer.address().port;

  browser = await chromium.launch({ headless: true });
  const page = await browser.newPage({ viewport: { width: 1600, height: 1000 }, deviceScaleFactor: 1 });
  const freshPage = await browser.newPage({ viewport: { width: 800, height: 600 }, deviceScaleFactor: 1 });
  const errors = [];
  page.on('pageerror', err => errors.push(err.message));
  page.on('websocket', socket => { if (socket.url().endsWith('/__glide/ws')) editorSocket = socket; });

  for (let attempt = 0; attempt < 20; attempt++) {
    await page.goto(`http://localhost:${port}/__glide/`);
    if (page.url().includes('/__glide/') && await page.locator('#app-iframe').count()) break;
    await new Promise(r => setTimeout(r, 250));
  }
  await page.locator('#mode-btn-live').click();
  await page.frameLocator('#app-iframe').locator('#hero-title').waitFor();
  // The editor asks for the file on the canvas, which is index.html when the page loads before the socket is ready.
  await page.waitForFunction(async () => {
    await ensureDigest('src/App.tsx');
    return !!getFileDigest('src/App.tsx');
  });

  const iframeLocator = page.locator('#app-iframe');
  const getHomeFrame = async () => (await iframeLocator.elementHandle()).contentFrame();

  async function assertCanvasMatchesFreshLoad(label) {
    // Clear editor selection & hover so overlay chrome cannot cover the artboard, and hold zoom at 100%.
    await page.evaluate(() => {
      if (typeof clearEditorSelection === 'function') clearEditorSelection();
      if (typeof setZoom === 'function' && zoomLevel !== 1) setZoom(1);
    });
    await page.mouse.move(4, 4);
    const frame = await getHomeFrame();
    await waitForArtboardSettled(frame);
    // Give Vite full-page reload / CSS repaint one beat to finish painting before capture.
    await new Promise(r => setTimeout(r, 120));
    const settledFrame = await getHomeFrame();
    await waitForArtboardSettled(settledFrame);

    const artboardPng = await iframeLocator.screenshot();
    const artW = artboardPng.readUInt32BE(16);
    const artH = artboardPng.readUInt32BE(20);
    await freshPage.setViewportSize({ width: artW, height: artH });
    await freshPage.goto(`http://localhost:${port}/`, { waitUntil: 'networkidle' });
    await freshPage.locator('#canvas-root').waitFor();
    const freshPng = await freshPage.screenshot();
    const freshW = freshPng.readUInt32BE(16);
    const freshH = freshPng.readUInt32BE(20);
    if (!artboardPng.equals(freshPng)) {
      if (process.env.GLIDE_PARITY_DUMP) {
        fs.mkdirSync(process.env.GLIDE_PARITY_DUMP, { recursive: true });
        fs.writeFileSync(path.join(process.env.GLIDE_PARITY_DUMP, `art-${label}.png`), artboardPng);
        fs.writeFileSync(path.join(process.env.GLIDE_PARITY_DUMP, `fresh-${label}.png`), freshPng);
      }
      const [artHtml, freshHtml] = await Promise.all([
        settledFrame.evaluate(() => document.getElementById('root')?.innerHTML || ''),
        freshPage.evaluate(() => document.getElementById('root')?.innerHTML || ''),
      ]);
      assert.fail(`Canvas diverged from fresh page load after "${label}" (art=${artW}x${artH}/${artboardPng.length}B vs fresh=${freshW}x${freshH}/${freshPng.length}B)\nartHTML=${artHtml}\nfreshHTML=${freshHtml}`);
    }
  }

  // Wait for reload after each disk edit by observing a new DOM / source attribute or content.
  async function waitForDom(check, label) {
    await waitFor(async () => {
      try {
        const f = await getHomeFrame();
        return await f.evaluate(check);
      } catch {
        return false;
      }
    }, label);
  }

  // 1. Class edit (Tailwind utility)
  {
    const frame = await getHomeFrame();
    const pos = await sourceOf(frame, '#hero-title');
    await sendWsTransaction(page, () => ({
      type: 'edit', file: 'src/App.tsx', line: pos.line, column: pos.column, hash: pos.hash,
      change: { type: 'class', authoringRepresentation: 'tailwind', property: 'padding', value: '24px' },
    }));
    await waitFor(() => readApp().includes('p-6'), 'class edit on disk');
    await waitForDom(() => document.getElementById('hero-title')?.classList.contains('p-6'), 'class edit in DOM');
    await assertCanvasMatchesFreshLoad('class');
  }

  // 2. Inline style edit
  {
    const frame = await getHomeFrame();
    const pos = await sourceOf(frame, '#card-a');
    await sendWsTransaction(page, () => ({
      type: 'edit', file: 'src/App.tsx', line: pos.line, column: pos.column, hash: pos.hash,
      change: { type: 'style', authoringRepresentation: 'inline', value: { backgroundColor: '#fde68a' } },
    }));
    await waitFor(() => readApp().includes('#fde68a'), 'inline style on disk');
    await waitForDom(() => getComputedStyle(document.getElementById('card-a')).backgroundColor === 'rgb(253, 230, 138)', 'inline style in DOM');
    await assertCanvasMatchesFreshLoad('inline style');
  }

  // 3. Text edit
  {
    const frame = await getHomeFrame();
    const pos = await sourceOf(frame, '#hero-title');
    await sendWsTransaction(page, () => ({
      type: 'edit', file: 'src/App.tsx', line: pos.line, column: pos.column, hash: pos.hash,
      change: { type: 'text', value: 'Updated Parity Heading' },
    }));
    await waitFor(() => readApp().includes('Updated Parity Heading'), 'text edit on disk');
    await waitForDom(() => document.getElementById('hero-title')?.textContent?.trim() === 'Updated Parity Heading', 'text edit in DOM');
    await assertCanvasMatchesFreshLoad('text');
  }

  // 4. Attribute edit
  {
    const frame = await getHomeFrame();
    const pos = await sourceOf(frame, '#cta-link');
    await sendWsTransaction(page, () => ({
      type: 'edit', file: 'src/App.tsx', line: pos.line, column: pos.column, hash: pos.hash,
      change: { type: 'attribute', property: 'href', value: '/guides' },
    }));
    await waitFor(() => readApp().includes('/guides'), 'attribute edit on disk');
    await waitForDom(() => document.getElementById('cta-link')?.getAttribute('href') === '/guides', 'attribute edit in DOM');
    await assertCanvasMatchesFreshLoad('attribute');
  }

  // 5. Insert
  {
    const frame = await getHomeFrame();
    const pos = await sourceOf(frame, '#cards');
    await sendWsTransaction(page, () => ({
      type: 'insert', file: 'src/App.tsx', parentId: pos.raw, elementType: 'text', width: 140, height: 32,
    }));
    await waitFor(() => readApp().includes('New text'), 'insert on disk');
    await waitForDom(() => document.getElementById('cards')?.textContent?.includes('New text'), 'insert in DOM');
    await assertCanvasMatchesFreshLoad('insert');
  }

  // 6. Move (reorder card-b before card-a)
  {
    const frame = await getHomeFrame();
    const cards = await sourceOf(frame, '#cards');
    const cardB = await sourceOf(frame, '#card-b');
    const cardA = await sourceOf(frame, '#card-a');
    await sendWsTransaction(page, () => ({
      type: 'reorder', file: 'src/App.tsx', sourceId: cardB.raw, parentId: cards.raw, siblingId: cardA.raw, position: 'before',
    }));
    await waitFor(() => readApp().indexOf('card-b') < readApp().indexOf('card-a'), 'reorder on disk');
    await waitForDom(() => {
      const ids = Array.from(document.querySelectorAll('#cards > [id]')).map(el => el.id);
      return ids.indexOf('card-b') === 0 && ids.indexOf('card-a') === 1;
    }, 'reorder in DOM');
    await assertCanvasMatchesFreshLoad('move');
  }

  // 7. Group (group card-b and card-a)
  {
    const frame = await getHomeFrame();
    const cardB = await sourceOf(frame, '#card-b');
    const cardA = await sourceOf(frame, '#card-a');
    await sendWsTransaction(page, () => ({
      type: 'group', file: 'src/App.tsx', selectedIds: [cardB.raw, cardA.raw],
    }));
    await waitForDom(() => {
      const a = document.getElementById('card-a');
      const b = document.getElementById('card-b');
      return !!a && !!b && a.parentElement === b.parentElement && a.parentElement?.id !== 'cards';
    }, 'group in DOM');
    await assertCanvasMatchesFreshLoad('group');
  }

  // 8. Delete (delete cta-link)
  {
    const frame = await getHomeFrame();
    const link = await sourceOf(frame, '#cta-link');
    await sendWsTransaction(page, () => ({
      type: 'edit', file: 'src/App.tsx', line: link.line, column: link.column, hash: link.hash,
      change: { type: 'delete' },
    }));
    await waitFor(() => !readApp().includes('cta-link'), 'delete on disk');
    await waitForDom(() => !document.getElementById('cta-link'), 'delete in DOM');
    await assertCanvasMatchesFreshLoad('delete');
  }

  // 9. Undo (restores cta-link)
  {
    await sendWsTransaction(page, () => ({ type: 'undo' }));
    await waitFor(() => readApp().includes('cta-link'), 'undo on disk');
    await waitForDom(() => !!document.getElementById('cta-link'), 'undo in DOM');
    await assertCanvasMatchesFreshLoad('undo');
  }

  console.log('PASS: canvas matches fresh page load byte-for-byte across all 9 edit kinds (class, inline style, text, attribute, insert, move, group, delete, undo)');

  // 10. Multi-artboard optimistic preview timing & breakpoint filtering (with both <1024px and >=1024px artboards)
  await page.evaluate(() => { artboards.setWidth(1280); });
  await page.waitForFunction(() => parseInt(document.getElementById('app-iframe')?.style.width || '0', 10) === 1280);
  await page.locator('#btn-breakpoints').click();
  await page.waitForFunction(() => document.querySelectorAll('#breakpoint-mirrors iframe.breakpoint-mirror').length >= 2);
  const allHandles = await page.locator('#app-iframe, #breakpoint-mirrors iframe.breakpoint-mirror').elementHandles();
  const artboardFrames = [];
  for (const handle of allHandles) {
    const f = await handle.contentFrame();
    await waitFor(async () => {
      try { return await f.evaluate(() => !!document.getElementById('card-a') && window.__glide_frozen__ === true); }
      catch { return false; }
    }, 'mirror loaded');
    const width = await handle.evaluate(el => Math.round(parseFloat(el.style.width) || el.clientWidth));
    artboardFrames.push({ handle, frame: f, width });
  }
  assert.ok(artboardFrames.length >= 3, `Expected at least 3 artboards, got ${artboardFrames.length}`);
  assert.ok(artboardFrames.some(b => b.width >= 1024), `Expected at least one >=1024px artboard, got ${artboardFrames.map(b => b.width)}`);
  assert.ok(artboardFrames.some(b => b.width < 1024), `Expected at least one <1024px artboard, got ${artboardFrames.map(b => b.width)}`);

  // Install per-frame MutationObservers before dispatch so latency measures browser preview application,
  // excluding Playwright IPC round-trips and sequential polling sleeps.
  const homeFrame = await getHomeFrame();
  const cardASource = (await sourceOf(homeFrame, '#card-a')).raw;
  for (const board of artboardFrames) {
    await board.frame.evaluate(() => {
      window.__glideParityAppliedAt = null;
      const el = document.getElementById('card-a');
      const obs = new MutationObserver(() => {
        if (getComputedStyle(el).paddingTop === '32px') {
          window.__glideParityAppliedAt = performance.timeOrigin + performance.now();
          obs.disconnect();
        }
      });
      obs.observe(el, { attributes: true, attributeFilter: ['data-glide-optimistic', 'style', 'class'] });
      window.__glideParityObs = obs;
    });
  }

  const dispatchedAt = await page.evaluate((src) => {
    const t0 = performance.timeOrigin + performance.now();
    applyOptimisticStyle(src, { paddingTop: '32px' });
    return t0;
  }, cardASource);

  const latencies = [];
  for (const board of artboardFrames) {
    await waitFor(async () => {
      return await board.frame.evaluate(() => typeof window.__glideParityAppliedAt === 'number');
    }, `artboard ${board.width}px optimistic update`, 2000);
    const appliedAt = await board.frame.evaluate(() => {
      if (window.__glideParityObs) window.__glideParityObs.disconnect();
      return window.__glideParityAppliedAt;
    });
    latencies.push({ width: board.width, ms: Math.max(0, Math.round(appliedAt - dispatchedAt)) });
  }
  const maxLatency = Math.max(...latencies.map(l => l.ms));
  assert.ok(maxLatency < 100, `Expected every artboard optimistic preview < 100ms, got ${JSON.stringify(latencies)}`);

  // Clear across every artboard and verify zero leaked optimistic styles.
  await page.evaluate(() => clearOptimisticInIframe(false));
  for (const board of artboardFrames) {
    await waitFor(async () => board.frame.evaluate(() => {
      const sheet = document.getElementById('__glide_optimistic__')?.sheet;
      return (!sheet || sheet.cssRules.length === 0) && getComputedStyle(document.getElementById('card-a')).paddingTop !== '32px';
    }), `artboard ${board.width}px optimistic clear`, 2000);
  }

  // Breakpoint-scoped preview (`lg`, >= 1024px) must ONLY hit artboards >= 1024px, never narrower mirrors.
  await page.evaluate((src) => {
    applyOptimisticStyle(src, { borderRadius: '20px' }, 'lg');
  }, cardASource);
  await new Promise(r => setTimeout(r, 60));
  for (const board of artboardFrames) {
    const radius = await board.frame.evaluate(() => getComputedStyle(document.getElementById('card-a')).borderTopLeftRadius);
    if (board.width >= 1024) {
      assert.equal(radius, '20px', `Expected lg preview on ${board.width}px artboard`);
    } else {
      assert.notEqual(radius, '20px', `Unexpected lg preview leaked onto ${board.width}px artboard`);
    }
  }
  await page.evaluate(() => clearOptimisticInIframe(false));
  assert.deepEqual(errors, [], `Unexpected browser errors: ${errors.join('; ')}`);

  console.log(`PASS: multi-artboard previews updated ${artboardFrames.length} artboards in <= ${maxLatency}ms (${latencies.map(l => `${l.width}px:${l.ms}ms`).join(', ')}), scoped lg: cleanly, and cleared every artboard`);
} finally {
  if (browser) await browser.close();
  if (vite) await vite.close();
  if (project) {
    try { fs.rmSync(project, { recursive: true, force: true }); }
    catch (err) { console.log(`Parity fixture left for OS temp cleanup (${err.code || err.message}): ${project}`); }
  }
}
