import { describe, expect, test, vi } from 'vitest';
import * as fs from 'fs';
import * as path from 'path';
import { detectProjectMeta } from '../../packages/core/src/detect.js';

vi.mock('fs', () => ({
  existsSync: vi.fn(),
  readFileSync: vi.fn(),
  mkdirSync: vi.fn(),
  writeFileSync: vi.fn(),
}));

describe('Project Metadata & IDE Configuration', () => {
  test('should detect Next.js React project structure', () => {
    const existsSpy = vi.spyOn(fs, 'existsSync').mockReturnValue(true);
    const readSpy = vi.spyOn(fs, 'readFileSync').mockReturnValue(
      JSON.stringify({
        dependencies: {
          react: '^18.0.0',
          next: '^14.0.0',
        },
      })
    );

    const meta = detectProjectMeta('/projects/app');

    expect(meta.framework).toBe('react');
    expect(meta.metaFramework).toBe('next');
    expect(meta.srcDir).toBe(path.join('/projects/app', 'src'));
  });

  test('should detect Nuxt Vue project structure', () => {
    const existsSpy = vi.spyOn(fs, 'existsSync').mockReturnValueOnce(true).mockReturnValueOnce(false);
    const readSpy = vi.spyOn(fs, 'readFileSync').mockReturnValue(
      JSON.stringify({
        dependencies: {
          vue: '^3.0.0',
          nuxt: '^3.0.0',
        },
      })
    );

    const meta = detectProjectMeta('/projects/vue-app');

    expect(meta.framework).toBe('vue');
    expect(meta.metaFramework).toBe('nuxt');
    expect(meta.srcDir).toBe('/projects/vue-app'); // no src folder simulated
  });

  test('should detect SvelteKit in dependencies', () => {
    vi.spyOn(fs, 'existsSync').mockReturnValueOnce(true).mockReturnValue(false);
    vi.spyOn(fs, 'readFileSync').mockReturnValue(
      JSON.stringify({
        dependencies: {
          svelte: '^5.0.0',
          '@sveltejs/kit': '^2.0.0',
        },
      })
    );

    const meta = detectProjectMeta('/projects/sveltekit-app');

    expect(meta.framework).toBe('svelte');
    expect(meta.metaFramework).toBe('sveltekit');
    expect(meta.srcDir).toBe('/projects/sveltekit-app');
  });

  test('should detect SvelteKit in devDependencies', () => {
    vi.spyOn(fs, 'existsSync').mockReturnValueOnce(true).mockReturnValue(false);
    vi.spyOn(fs, 'readFileSync').mockReturnValue(
      JSON.stringify({
        devDependencies: {
          '@sveltejs/kit': '^2.0.0',
        },
      })
    );

    const meta = detectProjectMeta('/projects/sveltekit-dev-app');

    expect(meta.framework).toBe('svelte');
    expect(meta.metaFramework).toBe('sveltekit');
  });

  test('plain Vite + Svelte without SvelteKit keeps no meta framework', () => {
    vi.spyOn(fs, 'existsSync').mockReturnValueOnce(true).mockReturnValue(false);
    vi.spyOn(fs, 'readFileSync').mockReturnValue(
      JSON.stringify({
        dependencies: {
          svelte: '^5.0.0',
          vite: '^8.0.0',
        },
      })
    );

    const meta = detectProjectMeta('/projects/svelte-vite-app');

    expect(meta.framework).toBe('svelte');
    expect(meta.metaFramework).toBe('none');
  });

});
