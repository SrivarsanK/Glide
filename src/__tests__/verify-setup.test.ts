import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { spawnSync } from 'node:child_process';
import * as fs from 'node:fs';
import * as path from 'node:path';
import * as os from 'node:os';
import { fileURLToPath } from 'node:url';
import {
  isSupportedNodeVersion,
  isGlideRegistryIgnored,
  verifySetup,
} from '../../skills/glide/scripts/verify-setup.mjs';

const SCRIPT_PATH = fileURLToPath(new URL('../../skills/glide/scripts/verify-setup.mjs', import.meta.url));

function runVerifier(cwd: string) {
  return spawnSync(process.execPath, [SCRIPT_PATH], {
    cwd,
    encoding: 'utf-8',
  });
}

function captureIo() {
  const logs: string[] = [];
  const warns: string[] = [];
  const errors: string[] = [];
  return {
    io: {
      log: (...args: unknown[]) => logs.push(args.join(' ')),
      warn: (...args: unknown[]) => warns.push(args.join(' ')),
      error: (...args: unknown[]) => errors.push(args.join(' ')),
    },
    logs,
    warns,
    errors,
  };
}

describe('verify-setup.mjs', () => {
  let tempDir: string;

  beforeEach(() => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'glide-verify-setup-'));
  });

  afterEach(() => {
    fs.rmSync(tempDir, { recursive: true, force: true, maxRetries: 3 });
  });

  describe('isSupportedNodeVersion', () => {
    it('enforces Node.js >= 22.22.0', () => {
      expect(isSupportedNodeVersion('20.19.0')).toBe(false);
      expect(isSupportedNodeVersion('22.21.0')).toBe(false);
      expect(isSupportedNodeVersion('22.21.9')).toBe(false);
      expect(isSupportedNodeVersion('22.22.0-rc.1')).toBe(false);
      expect(isSupportedNodeVersion('22.22.0foo')).toBe(false);
      expect(isSupportedNodeVersion('22.22.0')).toBe(true);
      expect(isSupportedNodeVersion('v22.22.0')).toBe(true);
      expect(isSupportedNodeVersion('22.22.1')).toBe(true);
      expect(isSupportedNodeVersion('24.0.0-nightly.1')).toBe(true);
      expect(isSupportedNodeVersion('24.0.0')).toBe(true);
      expect(isSupportedNodeVersion('invalid')).toBe(false);
    });
  });

  describe('isGlideRegistryIgnored', () => {
    it('evaluates comments, negations, globs, and non-matching filenames in order', () => {
      expect(isGlideRegistryIgnored('glide-components.json\n')).toBe(true);
      expect(isGlideRegistryIgnored('/glide-components.json\r\n')).toBe(true);
      expect(isGlideRegistryIgnored('**/glide-components.json\n')).toBe(true);
      expect(isGlideRegistryIgnored('glide-*.json\n')).toBe(true);
      expect(isGlideRegistryIgnored('glide-components.json   \n')).toBe(true);

      expect(isGlideRegistryIgnored('# glide-components.json\n')).toBe(false);
      expect(isGlideRegistryIgnored('!glide-components.json\n')).toBe(false);
      expect(isGlideRegistryIgnored('glide-components.json.bak\n')).toBe(false);
      expect(isGlideRegistryIgnored('glide-components.json/\n')).toBe(false);
      expect(isGlideRegistryIgnored('nested/glide-components.json\n')).toBe(false);

      expect(isGlideRegistryIgnored('glide-components.json\n!glide-components.json\n')).toBe(false);
      expect(isGlideRegistryIgnored('*.json\n!glide-components.json\n')).toBe(false);
      expect(isGlideRegistryIgnored('glide-components.json\\ \n')).toBe(false);
      expect(isGlideRegistryIgnored('glide-components\\.json\n')).toBe(true);
      expect(isGlideRegistryIgnored('glide-components.json\n!glide-components\\.json\n')).toBe(false);
      expect(isGlideRegistryIgnored('glide-[c]omponents.json\n')).toBe(true);
      expect(isGlideRegistryIgnored('glide-[a-z]omponents.json\n!glide-[!x]omponents.json\n')).toBe(false);
      expect(isGlideRegistryIgnored('*'.repeat(200) + 'x\n')).toBe(false);
      expect(isGlideRegistryIgnored('['.repeat(20000) + '\n')).toBe(false);
      expect(isGlideRegistryIgnored('!glide-components.json\nglide-components.json\n')).toBe(true);
    });
  });

  it('reports deterministic Node version warnings and passes at or above 22.22.0', () => {
    fs.writeFileSync(
      path.join(tempDir, 'package.json'),
      JSON.stringify({ devDependencies: { vite: '^6.0.0' } }),
    );

    const below = captureIo();
    expect(verifySetup({ cwd: tempDir, nodeVersion: '22.21.0', io: below.io })).toBe(0);
    expect(below.warns.join('\n')).toContain('Node.js 22.21.0 detected. Glide requires Node.js >= 22.22.0.');
    expect(below.logs.join('\n')).not.toContain('meets >= 22.22.0');

    for (const version of ['22.22.0', '24.0.0']) {
      const ok = captureIo();
      expect(verifySetup({ cwd: tempDir, nodeVersion: version, io: ok.io })).toBe(0);
      expect(ok.logs.join('\n')).toContain(`Node.js ${version} meets >= 22.22.0`);
      expect(ok.warns.join('\n')).not.toContain('Glide requires Node.js');
    }
  });

  it('exits 1 when package.json is missing', () => {
    const res = runVerifier(tempDir);
    expect(res.status).toBe(1);
    expect(res.stderr).toContain('No package.json found');
  });

  it('detects vite.config.mts and vite.config.cts with glideSourceStamping and .gitignore tip', () => {
    fs.writeFileSync(
      path.join(tempDir, 'package.json'),
      JSON.stringify({ devDependencies: { vite: '^6.0.0', '@srivarsank/glide': '^3.1.0' } }),
    );
    fs.writeFileSync(
      path.join(tempDir, 'vite.config.mts'),
      "import { glideSourceStamping } from '@srivarsank/glide/vite-plugin';\nexport default { plugins: [glideSourceStamping()] };\n",
    );
    fs.writeFileSync(path.join(tempDir, '.gitignore'), 'node_modules\n');

    const res = runVerifier(tempDir);
    expect(res.status).toBe(0);
    expect(res.stdout).toContain('Vite detected: ^6.0.0');
    expect(res.stdout).toContain('glideSourceStamping plugin configured in vite.config.mts');
    expect(res.stdout).toContain('add glide-components.json to .gitignore');

    fs.rmSync(path.join(tempDir, 'vite.config.mts'));
    fs.writeFileSync(
      path.join(tempDir, 'vite.config.cts'),
      "const { glideSourceStamping } = require('@srivarsank/glide/vite-plugin');\nmodule.exports = { plugins: [glideSourceStamping()] };\n",
    );
    const ctsRes = runVerifier(tempDir);
    expect(ctsRes.status).toBe(0);
    expect(ctsRes.stdout).toContain('glideSourceStamping plugin configured in vite.config.cts');

    fs.writeFileSync(
      path.join(tempDir, 'vite.config.cts'),
      "const { glideSourceStamping } = require('@srivarsank/glide/vite-plugin');\nconst unusedPlugin = glideSourceStamping();\nmodule.exports = {};\n",
    );
    const unusedRes = runVerifier(tempDir);
    expect(unusedRes.status).toBe(0);
    expect(unusedRes.stderr).toContain('vite.config.cts found, but glideSourceStamping plugin is not yet registered');
    expect(unusedRes.stdout).toContain('To configure, add to your vite.config.cts:');
  });

  it('prints Astro-specific vite.plugins hint when astro.config.ts does not register glideSourceStamping under vite.plugins', () => {
    fs.writeFileSync(
      path.join(tempDir, 'package.json'),
      JSON.stringify({ dependencies: { astro: '^5.0.0' } }),
    );
    fs.writeFileSync(
      path.join(tempDir, 'astro.config.ts'),
      "// TODO: register glideSourceStamping()\nimport { glideSourceStamping } from '@srivarsank/glide/vite-plugin';\nconst unusedPlugin = glideSourceStamping();\nconst note = 'plugins: [glideSourceStamping()]';\nexport default { plugins: [glideSourceStamping()] };\n",
    );

    const res = runVerifier(tempDir);
    expect(res.status).toBe(0);
    expect(res.stdout).toContain('Astro detected: ^5.0.0');
    expect(res.stderr).not.toContain('Vite not found');
    expect(res.stderr).toContain('astro.config.ts found, but glideSourceStamping plugin is not yet registered');
    expect(res.stdout).toContain('To configure, add to your astro.config.ts:');
    expect(res.stdout).toContain('vite: { plugins: [glideSourceStamping()] }');
    expect(res.stdout).not.toContain('vite.config.ts');
    expect(res.stdout).toContain('add glide-components.json to .gitignore');
    expect(fs.existsSync(path.join(tempDir, '.gitignore'))).toBe(false);
  });

  it('detects configured astro.config.mts without emitting a setup hint', () => {
    fs.writeFileSync(
      path.join(tempDir, 'package.json'),
      JSON.stringify({ dependencies: { astro: '^5.0.0' } }),
    );
    fs.writeFileSync(
      path.join(tempDir, 'astro.config.mts'),
      "import { glideSourceStamping } from '@srivarsank/glide/vite-plugin';\nexport default { vite: { plugins: [glideSourceStamping()] } };\n",
    );

    const res = runVerifier(tempDir);
    expect(res.status).toBe(0);
    expect(res.stdout).toContain('glideSourceStamping plugin configured in astro.config.mts');
    expect(res.stdout).not.toContain('To configure, add to your');
  });

  it('recognizes Next.js plugin-free mode without Vite warning or plugin setup tip', () => {
    fs.writeFileSync(
      path.join(tempDir, 'package.json'),
      JSON.stringify({ dependencies: { next: '^15.0.0' } }),
    );
    fs.writeFileSync(path.join(tempDir, '.gitignore'), 'node_modules\nglide-components.json\n');

    const res = runVerifier(tempDir);
    expect(res.status).toBe(0);
    expect(res.stdout).toContain('Next.js detected: ^15.0.0');
    expect(res.stdout).toContain('npx @srivarsank/glide 3000');
    expect(res.stdout).toContain('glide-components.json is ignored in .gitignore');
    expect(res.stdout).not.toContain('To configure, add to your');
    expect(res.stderr).not.toContain('Vite not found');
  });

  it('still shows .gitignore tip for commented, negated, or .bak entries', () => {
    fs.writeFileSync(
      path.join(tempDir, 'package.json'),
      JSON.stringify({ dependencies: { next: '^15.0.0' } }),
    );

    for (const content of [
      '# glide-components.json\n',
      'glide-components.json\n!glide-components.json\n',
      'glide-components.json.bak\n',
    ]) {
      fs.writeFileSync(path.join(tempDir, '.gitignore'), content);
      const res = runVerifier(tempDir);
      expect(res.status).toBe(0);
      expect(res.stdout).toContain('add glide-components.json to .gitignore');
      expect(res.stdout).not.toContain('glide-components.json is ignored in .gitignore');
    }
  });
});
