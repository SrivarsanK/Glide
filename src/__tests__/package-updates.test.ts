import { afterEach, describe, expect, test } from 'vitest';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { DEFAULT_CONFIG } from '../../packages/core/src/index.js';
import { getEditorHTML } from '../../packages/overlay/src/editor-html.js';
import { createPixelIcons } from '../../packages/overlay/src/pixel-icons.js';
import { computeLineDiff, createStudioShell } from '../../packages/overlay/src/studio-shell.js';
import { getEditorAsset } from '../../packages/server/src/editor-assets.js';
import {
  compareSemver,
  computeMissedReleases,
  detectPackageManager,
  fetchNpmUpdateStatus,
  parseChangelogMarkdown,
  readBundledChangelog,
  readInstalledGlideVersion,
  runPackageUpdate,
} from '../../packages/server/src/package-updates.js';
import { GlideServer } from '../../packages/server/src/ws-server.js';

const tempDirs: string[] = [];
const activeServers: GlideServer[] = [];

function mkTempProject(name: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), `glide-upd-${name}-`));
  tempDirs.push(dir);
  return dir;
}

afterEach(async () => {
  delete process.env.GLIDE_DISABLE_UPDATE_CHECK;
  while (activeServers.length > 0) {
    await activeServers.pop()?.stop();
  }
  while (tempDirs.length > 0) {
    fs.rmSync(tempDirs.pop()!, { recursive: true, force: true });
  }
});

describe('package-updates parser, semver, and packument resolution', () => {
  test('compareSemver orders patch, minor, major, v-prefix, and prerelease versions', () => {
    expect(compareSemver('3.1.0', '3.1.0')).toBe(0);
    expect(compareSemver('v3.1.1', '3.1.0')).toBeGreaterThan(0);
    expect(compareSemver('3.2.0', '3.1.9')).toBeGreaterThan(0);
    expect(compareSemver('4.0.0', '3.99.99')).toBeGreaterThan(0);
    expect(compareSemver('3.2.0-beta.1', '3.2.0')).toBeLessThan(0);
    expect(compareSemver('3.2.0', '3.2.0-beta.1')).toBeGreaterThan(0);
  });

  test('parseChangelogMarkdown parses CHANGELOG.md releases and categories cleanly', () => {
    const sample = [
      '# Changelog',
      '',
      '## [3.2.1] — 2026-12-09',
      '### Breaking',
      '- Requires **Node.js >= 22.22.0** for bridge v2.',
      '### Added',
      '- **Multi-release updater**: Checks `registry.npmjs.org/@srivarsank/glide`.',
      '',
      '## [3.1.0] - 2026-12-07',
      '### Fixed',
      '- **Windows test hang**: Resolved git cleanup timeout.',
      '',
      '### Docs',
      '- Updated README table.',
    ].join('\n');

    const parsed = parseChangelogMarkdown(sample);
    expect(parsed).toHaveLength(2);
    expect(parsed[0]).toMatchObject({
      version: '3.2.1',
      date: '2026-12-09',
      latest: true,
    });
    expect(parsed[0].sections.map(s => s.kind)).toEqual(['Breaking', 'Added']);
    expect(parsed[0].sections[0].items[0].detail).toContain('Node.js >= 22.22.0');
    expect(parsed[0].sections[1].items[0]).toEqual({
      title: 'Multi-release updater',
      detail: 'Checks `registry.npmjs.org/@srivarsank/glide`.',
    });
    expect(parsed[1]).toMatchObject({ version: '3.1.0', date: '2026-12-07', latest: false });
    expect(parsed[1].sections.map(s => s.kind)).toEqual(['Fixed', 'Docs']);

    const bundled = readBundledChangelog();
    expect(bundled.length).toBeGreaterThanOrEqual(4);
    expect(bundled.some(r => r.version === '3.1.0')).toBe(true);
    expect(readInstalledGlideVersion()).toMatch(/^\d+\.\d+\.\d+/);
  });

  test('computeMissedReleases returns 0, 1, or every intermediate missed update chronologically', () => {
    const packument = {
      'dist-tags': { latest: '3.2.1' },
      versions: {
        '3.0.0': { description: 'v3' },
        '3.1.0': { description: 'current' },
        '3.1.1': { description: 'patch release description' },
        '3.2.0': { description: 'minor release description' },
        '3.2.1': { description: 'latest patch description' },
        '3.3.0-next.1': { description: 'prerelease skipped' },
      },
      time: {
        '3.1.1': '2026-12-08T10:00:00.000Z',
        '3.2.0': '2026-12-08T15:00:00.000Z',
        '3.2.1': '2026-12-09T02:00:00.000Z',
      },
    };
    const notes = parseChangelogMarkdown([
      '## [3.2.0] — 2026-12-08',
      '### Added',
      '- **Carbon Obsidian UI**: New dark workbench with 8-bit icons.',
      '',
      '## [3.1.1] — 2026-12-08',
      '### Fixed',
      '- **Subprocess Tailwind**: Isolated v3 configs cleanly.',
    ].join('\n'));

    expect(computeMissedReleases('3.2.1', packument, notes)).toEqual([]);

    const oneMissed = computeMissedReleases('3.2.0', packument, notes);
    expect(oneMissed.map(r => r.version)).toEqual(['3.2.1']);
    expect(oneMissed[0].latest).toBe(true);
    expect(oneMissed[0].sections[0].items[0].detail).toBe('latest patch description');

    const threeMissed = computeMissedReleases('3.1.0', packument, notes);
    expect(threeMissed.map(r => r.version)).toEqual(['3.1.1', '3.2.0', '3.2.1']);
    expect(threeMissed[0].latest).toBe(false);
    expect(threeMissed[0].sections[0].items[0].title).toBe('Subprocess Tailwind');
    expect(threeMissed[1].sections[0].items[0].title).toBe('Carbon Obsidian UI');
    expect(threeMissed[2].latest).toBe(true);
    expect(threeMissed[2].date).toBe('2026-12-09');
  });

  test('detectPackageManager handles npm (-D vs prod), pnpm, yarn, and bun', () => {
    const npmDevDir = mkTempProject('npm-dev');
    fs.writeFileSync(path.join(npmDevDir, 'package.json'), JSON.stringify({
      name: 'app',
      devDependencies: { '@srivarsank/glide': '^3.1.0' },
    }));
    expect(detectPackageManager(npmDevDir)).toMatchObject({
      manager: 'npm',
      devFlag: true,
      displayCommand: 'npm install -D @srivarsank/glide@latest',
    });

    const npmProdDir = mkTempProject('npm-prod');
    fs.writeFileSync(path.join(npmProdDir, 'package.json'), JSON.stringify({
      name: 'app',
      dependencies: { '@srivarsank/glide': '^3.1.0' },
    }));
    expect(detectPackageManager(npmProdDir)).toMatchObject({
      manager: 'npm',
      devFlag: false,
      displayCommand: 'npm install @srivarsank/glide@latest',
    });

    const pnpmDir = mkTempProject('pnpm');
    fs.writeFileSync(path.join(pnpmDir, 'package.json'), JSON.stringify({ name: 'app' }));
    fs.writeFileSync(path.join(pnpmDir, 'pnpm-lock.yaml'), 'lockfileVersion: 9.0\n');
    expect(detectPackageManager(pnpmDir).displayCommand).toBe('pnpm add -D @srivarsank/glide@latest');

    const yarnDir = mkTempProject('yarn');
    fs.writeFileSync(path.join(yarnDir, 'package.json'), JSON.stringify({ name: 'app' }));
    fs.writeFileSync(path.join(yarnDir, 'yarn.lock'), '# yarn lockfile\n');
    expect(detectPackageManager(yarnDir).displayCommand).toBe('yarn add -D @srivarsank/glide@latest');

    const bunDir = mkTempProject('bun');
    fs.writeFileSync(path.join(bunDir, 'package.json'), JSON.stringify({ name: 'app' }));
    fs.writeFileSync(path.join(bunDir, 'bun.lock'), '{}\n');
    expect(detectPackageManager(bunDir).displayCommand).toBe('bun add -d @srivarsank/glide@latest');
  });

  test('detectPackageManager honors the packageManager field', () => {
    const pnpmFieldDir = mkTempProject('pm-pnpm');
    fs.writeFileSync(path.join(pnpmFieldDir, 'package.json'), JSON.stringify({
      name: 'app',
      packageManager: 'pnpm@9.15.0',
    }));
    expect(detectPackageManager(pnpmFieldDir)).toMatchObject({
      manager: 'pnpm',
      binary: 'pnpm',
      displayCommand: 'pnpm add -D @srivarsank/glide@latest',
    });

    const yarnFieldDir = mkTempProject('pm-yarn');
    fs.writeFileSync(path.join(yarnFieldDir, 'package.json'), JSON.stringify({
      name: 'app',
      packageManager: 'yarn@4.5.0+sha256:abcdef',
    }));
    expect(detectPackageManager(yarnFieldDir).displayCommand).toBe('yarn add -D @srivarsank/glide@latest');

    const bunFieldDir = mkTempProject('pm-bun');
    fs.writeFileSync(path.join(bunFieldDir, 'package.json'), JSON.stringify({
      name: 'app',
      packageManager: 'bun@1.1.0',
    }));
    expect(detectPackageManager(bunFieldDir).displayCommand).toBe('bun add -d @srivarsank/glide@latest');

    const npmFieldDir = mkTempProject('pm-npm');
    fs.writeFileSync(path.join(npmFieldDir, 'package.json'), JSON.stringify({
      name: 'app',
      packageManager: 'npm@10.0.0',
    }));
    expect(detectPackageManager(npmFieldDir).displayCommand).toBe('npm install -D @srivarsank/glide@latest');
  });

  test('detectPackageManager gives local lockfiles precedence over the packageManager field', () => {
    const dir = mkTempProject('pm-precedence');
    fs.writeFileSync(path.join(dir, 'package.json'), JSON.stringify({
      name: 'app',
      packageManager: 'yarn@4.5.0',
    }));
    fs.writeFileSync(path.join(dir, 'pnpm-lock.yaml'), 'lockfileVersion: 9.0\n');
    expect(detectPackageManager(dir).manager).toBe('pnpm');
  });

  test('detectPackageManager finds lockfiles in ancestor directories', () => {
    const root = mkTempProject('mono-root');
    const appDir = path.join(root, 'apps', 'web');
    fs.mkdirSync(appDir, { recursive: true });
    fs.writeFileSync(path.join(root, 'pnpm-lock.yaml'), 'lockfileVersion: 9.0\n');
    fs.writeFileSync(path.join(appDir, 'package.json'), JSON.stringify({ name: 'web' }));
    expect(detectPackageManager(appDir)).toMatchObject({
      manager: 'pnpm',
      displayCommand: 'pnpm add -D @srivarsank/glide@latest',
    });

    const yarnRoot = mkTempProject('mono-yarn-root');
    const yarnApp = path.join(yarnRoot, 'apps', 'web');
    fs.mkdirSync(yarnApp, { recursive: true });
    fs.writeFileSync(path.join(yarnRoot, 'yarn.lock'), '# yarn lockfile\n');
    fs.writeFileSync(path.join(yarnApp, 'package.json'), JSON.stringify({ name: 'web' }));
    expect(detectPackageManager(yarnApp).manager).toBe('yarn');

    const bunRoot = mkTempProject('mono-bun-root');
    const bunApp = path.join(bunRoot, 'apps', 'web');
    fs.mkdirSync(bunApp, { recursive: true });
    fs.writeFileSync(path.join(bunRoot, 'bun.lock'), '{}\n');
    fs.writeFileSync(path.join(bunApp, 'package.json'), JSON.stringify({ name: 'web' }));
    expect(detectPackageManager(bunApp).manager).toBe('bun');
  });

  test('detectPackageManager stops walking up at a directory containing .git', () => {
    const root = mkTempProject('mono-git-root');
    const gitDir = path.join(root, 'apps', 'web');
    fs.mkdirSync(gitDir, { recursive: true });
    fs.mkdirSync(path.join(root, 'apps', '.git'));
    fs.writeFileSync(path.join(root, 'pnpm-lock.yaml'), 'lockfileVersion: 9.0\n');
    expect(detectPackageManager(gitDir).manager).toBe('npm');
  });

  test('detectPackageManager ignores malformed packageManager values', () => {
    const dir = mkTempProject('pm-invalid');
    fs.writeFileSync(path.join(dir, 'package.json'), JSON.stringify({
      name: 'app',
      packageManager: 'unknown@1.0.0',
    }));
    expect(detectPackageManager(dir).manager).toBe('npm');

    const otherDir = mkTempProject('pm-invalid2');
    fs.writeFileSync(path.join(otherDir, 'package.json'), JSON.stringify({
      name: 'app',
      packageManager: 'pnpm-not-a-manager',
    }));
    expect(detectPackageManager(otherDir).manager).toBe('npm');
  });

  test('fetchNpmUpdateStatus and runPackageUpdate use mocked fetch/exec safely', async () => {
    const project = mkTempProject('runner');
    fs.writeFileSync(path.join(project, 'package.json'), JSON.stringify({
      name: 'consumer',
      devDependencies: { '@srivarsank/glide': '3.1.0' },
    }));

    const mockFetch: typeof fetch = async (input) => {
      const url = String(input);
      if (url.includes('registry.npmjs.org')) {
        return new Response(JSON.stringify({
          'dist-tags': { latest: '3.2.1' },
          versions: { '3.1.0': {}, '3.1.1': {}, '3.2.1': {} },
          time: { '3.1.1': '2026-12-08T00:00:00Z', '3.2.1': '2026-12-09T00:00:00Z' },
        }), { status: 200 });
      }
      return new Response([
        '## [3.2.1] — 2026-12-09',
        '### Added',
        '- **Multi updater**: Shows missed updates.',
      ].join('\n'), { status: 200 });
    };

    const status = await fetchNpmUpdateStatus('3.1.0', project, { fetchImpl: mockFetch });
    expect(status.ok).toBe(true);
    expect(status.status).toBe('available');
    expect(status.pendingReleases.map(r => r.version)).toEqual(['3.1.1', '3.2.1']);
    expect(status.pendingReleases[1].sections[0].items[0].title).toBe('Multi updater');

    const executed: string[][] = [];
    const installRes = await runPackageUpdate(project, '3.1.0', {
      fetchImpl: mockFetch,
      execCommand: async (file, args) => {
        executed.push([file, ...args]);
        return { stdout: 'added 1 package', stderr: '' };
      },
    });
    expect(installRes.ok).toBe(true);
    expect(installRes.appliedVersions).toEqual(['3.1.1', '3.2.1']);
    expect(installRes.targetVersion).toBe('3.2.1');
    expect(executed).toHaveLength(1);
    expect(executed[0]).toContain('@srivarsank/glide@latest');

    const noPkgDir = mkTempProject('no-pkg');
    const refused = await runPackageUpdate(noPkgDir, '3.1.0', { fetchImpl: mockFetch });
    expect(refused.ok).toBe(false);
    expect(refused.error).toContain('No package.json');

    const offlineStatus = await fetchNpmUpdateStatus('3.1.0', project, {
      fetchImpl: async () => { throw new Error('network down'); },
    });
    expect(offlineStatus.ok).toBe(false);
    expect(offlineStatus.status).toBe('offline');
  });
});

describe('editor-assets, HTTP update routes, and Carbon Obsidian overlay invariants', () => {
  test('getEditorAsset serves lucide.js, Inter fonts, and all 8 brandkit fonts while refusing traversal', () => {
    const requiredAssets = [
      '/__glide_assets__/lucide.js',
      '/__glide_assets__/inter-400.woff2',
      '/__glide_assets__/pixelify-sans-400.woff2',
      '/__glide_assets__/pixelify-sans-500.woff2',
      '/__glide_assets__/pixelify-sans-600.woff2',
      '/__glide_assets__/pixelify-sans-700.woff2',
      '/__glide_assets__/silkscreen-400.woff2',
      '/__glide_assets__/silkscreen-700.woff2',
      '/__glide_assets__/geist-wght.woff2',
      '/__glide_assets__/geist-mono-wght.woff2',
    ];
    for (const pathname of requiredAssets) {
      const asset = getEditorAsset(pathname);
      expect(asset, `Expected asset ${pathname}`).not.toBeNull();
      expect(asset!.body.byteLength).toBeGreaterThan(1000);
    }
    expect(getEditorAsset('/__glide_assets__/../../package.json')).toBeNull();
  });

  test('GlideServer exposes /__glide/changelog and token-gated /__glide/update-* routes', async () => {
    process.env.GLIDE_DISABLE_UPDATE_CHECK = '1';
    const root = mkTempProject('server-routes');
    fs.writeFileSync(path.join(root, 'package.json'), JSON.stringify({ name: 'test-app' }));

    const server = new GlideServer(0, 5173, DEFAULT_CONFIG, root);
    activeServers.push(server);
    await server.start();
    const port = (server as any).servedPort();
    const token = (server as any).sessionToken;

    const clRes = await fetch(`http://127.0.0.1:${port}/__glide/changelog`);
    expect(clRes.status).toBe(200);
    const clJson = await clRes.json() as { currentVersion: string; releases: Array<{ version: string }> };
    expect(clJson.currentVersion).toMatch(/^\d+\.\d+\.\d+/);
    expect(clJson.releases.some(r => r.version === '3.1.0')).toBe(true);

    const unauthCheck = await fetch(`http://127.0.0.1:${port}/__glide/update-check`);
    expect(unauthCheck.status).toBe(401);

    const wrongMethodCheck = await fetch(`http://127.0.0.1:${port}/__glide/update-check`, {
      method: 'POST',
      headers: { 'X-Glide-Token': token },
    });
    expect(wrongMethodCheck.status).toBe(405);

    const authCheck = await fetch(`http://127.0.0.1:${port}/__glide/update-check`, {
      headers: { 'X-Glide-Token': token },
    });
    expect(authCheck.status).toBe(200);
    const checkJson = await authCheck.json() as { status: string; installCommand: string };
    expect(checkJson.status).toBe('offline');
    expect(checkJson.installCommand).toBe('npm install -D @srivarsank/glide@latest');

    const unauthInstall = await fetch(`http://127.0.0.1:${port}/__glide/update-install`, { method: 'POST' });
    expect(unauthInstall.status).toBe(401);

    const wrongMethodInstall = await fetch(`http://127.0.0.1:${port}/__glide/update-install`, {
      method: 'GET',
      headers: { 'X-Glide-Token': token },
    });
    expect(wrongMethodInstall.status).toBe(405);
  });

  test('getEditorHTML includes Carbon Obsidian assets, Layers guides, updater controls, and full 8-bit icon coverage', () => {
    const html = getEditorHTML(DEFAULT_CONFIG, 'tok-test', { hosted: true });
    for (const fontUrl of [
      '/__glide_assets__/pixelify-sans-400.woff2',
      '/__glide_assets__/silkscreen-400.woff2',
      '/__glide_assets__/geist-wght.woff2',
      '/__glide_assets__/geist-mono-wght.woff2',
    ]) {
      expect(html).toContain(fontUrl);
    }

    for (const marker of [
      '.layer-guides',
      'id="btn-changelog"',
      'id="btn-update"',
      'id="changelog-dialog"',
      'id="update-dialog"',
      'id="update-prompt"',
      'id="update-version-path"',
      'id="update-releases-list"',
      'id="btn-branch-menu"',
      'id="btn-port-pill"',
      'id="btn-route-pill"',
      'id="btn-canvas-prefs"',
      'id="btn-theme-toggle"',
      'class="left-rail"',
      'id="glide-pages-panel"',
      'id="glide-mcp-panel"',
      'id="artboard-chrome-bar"',
      'id="ast-diff-drawer"',
      'id="btn-toggle-diff"',
      'id="tab-inspector-tokens"',
      'id="glide-tokens-panel"',
    ]) {
      expect(html).toContain(marker);
    }

    expect((html.match(/function escapeHtml\(/g) || []).length).toBe(1);

    const icons = createPixelIcons();
    const matches = [...html.matchAll(/data-(?:lucide|px)="([a-z0-9-]+)"/g)].map(m => m[1]);
    expect(matches.length).toBeGreaterThan(20);
    for (const iconName of new Set(matches)) {
      expect(icons.has(iconName), `Missing 8-bit sprite for icon "${iconName}"`).toBe(true);
    }
  });

  test('computeLineDiff produces minimal line-level diffs and clean empty states', () => {
    expect(computeLineDiff('const x = 1;\n', 'const x = 1;\n')).toEqual({
      lines: [],
      adds: 0,
      dels: 0,
    });

    const single = computeLineDiff(
      '<div className="p-2">\n  <h1>Old</h1>\n</div>',
      '<div className="p-4">\n  <h1>Old</h1>\n</div>',
    );
    expect(single.dels).toBe(1);
    expect(single.adds).toBe(1);
    expect(single.lines.some(l => l.type === 'del' && l.text.includes('p-2'))).toBe(true);
    expect(single.lines.some(l => l.type === 'add' && l.text.includes('p-4'))).toBe(true);
    expect(single.lines.some(l => l.type === 'ctx' && l.text.includes('Old'))).toBe(true);

    const multi = computeLineDiff(
      'a\nb\nc\nd\ne\nf',
      'a\nb\nx\ny\ne\nf',
    );
    expect(multi.dels).toBe(2);
    expect(multi.adds).toBe(2);
    expect(multi.lines.filter(l => l.type === 'ctx').length).toBeGreaterThanOrEqual(2);
  });

  test('createStudioShell switches directly from History or Assets to Pages or MCP without legacy reset clobber', () => {
    const mkEl = (id: string) => ({
      id,
      style: { display: 'none' },
      classList: { contains: () => false, remove: () => {}, add: () => {}, toggle: () => {} },
      setAttribute: () => {},
      hidden: false,
      textContent: '',
      innerHTML: '',
      className: '',
    });
    const elements: Record<string, ReturnType<typeof mkEl>> = {
      'glide-layers': mkEl('glide-layers'),
      'glide-pages-panel': mkEl('glide-pages-panel'),
      'glide-mcp-panel': mkEl('glide-mcp-panel'),
      'glide-history': mkEl('glide-history'),
      'glide-assets': mkEl('glide-assets'),
      'git-dirty-count': mkEl('git-dirty-count'),
    };
    const prevDoc = (globalThis as any).document;
    (globalThis as any).document = {
      getElementById: (id: string) => elements[id] || null,
      querySelectorAll: () => [],
    };
    try {
      let shell: ReturnType<typeof createStudioShell>;
      const noop = () => {};
      shell = createStudioShell({
        escapeHtml: s => s,
        pixelIcons: { render: () => '', hydrate: noop },
        showToast: noop,
        lineDiff: computeLineDiff,
        onViewportPreset: noop,
        onOpenHistory: () => { elements['glide-history'].style.display = 'flex'; shell.setRailMode('history', true); },
        onCloseHistory: () => { elements['glide-history'].style.display = 'none'; shell.setRailMode('layers', true); },
        onOpenAssets: () => { elements['glide-assets'].style.display = 'flex'; shell.setRailMode('assets', true); },
        onCloseAssets: () => { elements['glide-assets'].style.display = 'none'; shell.setRailMode('layers', true); },
        onToggleCode: noop,
        onRouteSelect: noop,
        onUndoLast: noop,
        onOpenBranchModal: noop,
        onOpenPublishModal: noop,
        onReloadTarget: noop,
      });

      const change = { description: 'Edit', actor: 'you', diffs: [{ file: 'App.tsx', before: 'a', after: 'b' }] };
      const outside = { description: 'Edited outside Glide: App.tsx', actor: 'external', diffs: [] };
      // Saves by other programs are listed in History, but they are not changes that Glide made.
      for (const [stack, current] of [[[change, outside], 0], [[outside, { ...change, undone: 1 }], -1]] as const) {
        shell.syncHistoryDiff([...stack], current, 0);
        expect(elements['git-dirty-count'].textContent).toBe('1 modified');
      }

      shell.setRailMode('history');
      expect(elements['glide-history'].style.display).toBe('flex');

      shell.setRailMode('mcp');
      expect(elements['glide-history'].style.display).toBe('none');
      expect(elements['glide-mcp-panel'].style.display).toBe('flex');

      shell.setRailMode('assets');
      expect(elements['glide-mcp-panel'].style.display).toBe('none');
      expect(elements['glide-assets'].style.display).toBe('flex');

      shell.setRailMode('pages');
      expect(elements['glide-assets'].style.display).toBe('none');
      expect(elements['glide-pages-panel'].style.display).toBe('flex');
    } finally {
      (globalThis as any).document = prevDoc;
    }
  });

  test('renders all 84 icons as clean 24x24 pixel-stepped vector SVGs with valid grid bounds', () => {
    const icons = createPixelIcons();
    const expectedNames = [
      'layers', 'file', 'image', 'clock', 'search', 'panel-left', 'panel-right', 'git-branch',
      'code', 'magnet', 'hash', 'grid', 'eye', 'eye-off', 'lock', 'unlock', 'chevron-down',
      'chevron-right', 'chevrons-up-down', 'mouse-pointer-2', 'hand', 'frame', 'square', 'circle',
      'type', 'minus', 'plus', 'arrow-up-right', 'arrow-right', 'arrow-down', 'triangle', 'star',
      'pen-tool', 'message-square', 'smile', 'pipette', 'zap', 'spark', 'trash-2', 'check',
      'check-circle', 'close', 'settings', 'align-left', 'align-center', 'align-right',
      'align-justify', 'align-start-vertical', 'align-center-vertical', 'align-end-vertical',
      'align-start-horizontal', 'align-center-horizontal', 'align-end-horizontal',
      'stretch-horizontal', 'stretch-vertical', 'flip-horizontal', 'flip-vertical', 'indent',
      'link', 'opacity', 'text-cursor-input', 'update', 'component', 'button', 'input', 'list',
      'nav', 'section', 'edit', 'mcp', 'shortcuts', 'live-preview', 'breakpoints', 'detach',
      'rulers', 'moon', 'sun', 'zoom-in', 'zoom-out', 'fit', 'globe', 'code-diff', 'copy', 'undo',
    ];

    const names = icons.iconNames();
    expect(names.length).toBe(84);
    for (const expected of expectedNames) {
      expect(icons.has(expected), `Missing icon "${expected}"`).toBe(true);
    }

    const segmentRe = /^M(\d+) (\d+)h(\d+)v(\d+)h-(\d+)z$/;
    for (const name of names) {
      const svg = icons.render(name, 16);
      expect(svg, `Empty SVG for "${name}"`).toContain('viewBox="0 0 24 24"');
      expect(svg, `Unexpected crispEdges quantization on "${name}"`).not.toContain('crispEdges');

      const dMatches = [...svg.matchAll(/<path[^>]*\sd="([^"]+)"/g)].map(m => m[1]);
      expect(dMatches.length, `Expected at least 1 <path> for "${name}"`).toBeGreaterThanOrEqual(1);

      for (const d of dMatches) {
        const subpaths = d.match(/M[^z]+z/g) || [];
        expect(subpaths.length, `Invalid path segments in "${name}": ${d}`).toBeGreaterThanOrEqual(1);
        for (const sp of subpaths) {
          const parsed = sp.match(segmentRe);
          expect(parsed, `Unexpected subpath syntax in "${name}": ${sp}`).not.toBeNull();
          const x = Number(parsed![1]);
          const y = Number(parsed![2]);
          const w = Number(parsed![3]);
          const h = Number(parsed![4]);
          const wClose = Number(parsed![5]);
          expect(wClose, `Unclosed rect in "${name}": ${sp}`).toBe(w);
          expect(w, `Non-positive width in "${name}"`).toBeGreaterThan(0);
          expect(h, `Non-positive height in "${name}"`).toBeGreaterThan(0);
          expect(x).toBeGreaterThanOrEqual(0);
          expect(y).toBeGreaterThanOrEqual(0);
          expect(x + w, `X overflow in "${name}": ${sp}`).toBeLessThanOrEqual(24);
          expect(y + h, `Y overflow in "${name}": ${sp}`).toBeLessThanOrEqual(24);
        }
      }
    }

    const overlayFiles = ['editor-html.ts', 'editor-markup.ts', 'studio-shell.ts', 'update-ui.ts'].map(f =>
      fs.readFileSync(path.join(process.cwd(), 'packages/overlay/src', f), 'utf8'),
    );
    const combinedOverlay = overlayFiles.join('\n');
    const literalRefs = [
      ...[...combinedOverlay.matchAll(/data-(?:lucide|px)="([a-z0-9-]+)"/g)].map(m => m[1]),
      ...[...combinedOverlay.matchAll(/pixelIcons\.render\('([a-z0-9-]+)'/g)].map(m => m[1]),
    ];
    expect(literalRefs.length).toBeGreaterThan(30);
    for (const ref of new Set(literalRefs)) {
      expect(icons.has(ref), `Missing overlay icon reference "${ref}"`).toBe(true);
    }
  });
});
