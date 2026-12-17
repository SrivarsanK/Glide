import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, test } from 'vitest';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..');

describe('Official MCP Registry manifest', () => {
  test('server.json aligns with package.json metadata and schema constraints', () => {
    const pkg = JSON.parse(readFileSync(resolve(root, 'package.json'), 'utf8'));
    const server = JSON.parse(readFileSync(resolve(root, 'server.json'), 'utf8'));

    expect(pkg.mcpName).toBe('io.github.SrivarsanK/glide');
    expect(server.name).toBe(pkg.mcpName);
    expect(server.version).toBe(pkg.version);
    expect(server.description.length).toBeGreaterThanOrEqual(1);
    expect(server.description.length).toBeLessThanOrEqual(100);
    expect(server.repository).toEqual({
      url: 'https://github.com/SrivarsanK/Glide',
      source: 'github',
    });

    expect(Array.isArray(server.packages)).toBe(true);
    expect(server.packages.length).toBeGreaterThan(0);

    const npmPkg = server.packages[0];
    expect(npmPkg.registryType).toBe('npm');
    expect(npmPkg.registryBaseUrl).toBe('https://registry.npmjs.org');
    expect(npmPkg.identifier).toBe(pkg.name);
    expect(npmPkg.version).toBe(pkg.version);
    expect(npmPkg.transport).toEqual({ type: 'stdio' });
    expect(npmPkg.packageArguments).toContainEqual({
      type: 'positional',
      value: 'mcp',
    });
  });
});
