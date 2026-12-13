import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { spawnSync } from 'node:child_process';
import * as fs from 'node:fs';
import * as path from 'node:path';
import * as os from 'node:os';

const SCRIPT_PATH = path.resolve(process.cwd(), 'skills/glide/scripts/verify-setup.mjs');

function runVerifier(cwd: string) {
  return spawnSync(process.execPath, [SCRIPT_PATH], {
    cwd,
    encoding: 'utf-8',
  });
}

describe('verify-setup.mjs', () => {
  let tempDir: string;

  beforeEach(() => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'glide-verify-setup-'));
  });

  afterEach(() => {
    try {
      fs.rmSync(tempDir, { recursive: true, force: true });
    } catch {
      // Ignore cleanup error on Windows
    }
  });

  it('exits 1 when package.json is missing', () => {
    const res = runVerifier(tempDir);
    expect(res.status).toBe(1);
    expect(res.stderr).toContain('No package.json found');
  });

  it('detects vite.config.mts with glideSourceStamping and .gitignore tip', () => {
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
  });

  it('recognizes Astro with astro.config.ts without missing-Vite warning', () => {
    fs.writeFileSync(
      path.join(tempDir, 'package.json'),
      JSON.stringify({ dependencies: { astro: '^5.0.0' } }),
    );
    fs.writeFileSync(path.join(tempDir, 'astro.config.ts'), 'export default {};\n');

    const res = runVerifier(tempDir);
    expect(res.status).toBe(0);
    expect(res.stdout).toContain('Astro detected: ^5.0.0');
    expect(res.stderr).not.toContain('Vite not found');
    expect(res.stderr).toContain('astro.config.ts found, but glideSourceStamping plugin is not yet registered');
  });

  it('recognizes Next.js plugin-free mode without Vite or plugin warnings', () => {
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
    expect(res.stderr).not.toContain('Vite not found');
  });
});
