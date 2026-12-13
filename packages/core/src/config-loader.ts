import * as fs from 'fs';
import * as path from 'path';
import { createJiti } from 'jiti';
import { resolveConfig, GlideConfig, DEFAULT_CONFIG, DeepPartial } from './config.js';

const JS_CONFIG_FILES = ['glide.config.ts', 'glide.config.mts', 'glide.config.cts', 'glide.config.js', 'glide.config.mjs', 'glide.config.cjs'];

function isConfigObject(value: unknown): value is DeepPartial<GlideConfig> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function warnConfigLoadFailure(file: string, error: unknown): void {
  console.warn(`[Glide] Could not load ${file}; using default configuration.`, error);
}

export async function loadConfigFromDisk(projectRoot: string): Promise<GlideConfig> {
  // JSON: read directly, no transpilation needed
  const jsonPath = path.join(projectRoot, 'glide.config.json');
  if (fs.existsSync(jsonPath)) {
    try {
      const raw: unknown = JSON.parse(fs.readFileSync(jsonPath, 'utf-8'));
      if (!isConfigObject(raw)) {
        warnConfigLoadFailure('glide.config.json', new TypeError('config must be a JSON object'));
        return DEFAULT_CONFIG;
      }
      return resolveConfig(raw);
    } catch (error) {
      warnConfigLoadFailure('glide.config.json', error);
      return DEFAULT_CONFIG;
    }
  }

  // TS/JS/MJS: jiti transpiles + imports on the fly (TypeScript works with no build step)
  const jiti = createJiti(projectRoot, { interopDefault: true });
  for (const file of JS_CONFIG_FILES) {
    const p = path.join(projectRoot, file);
    if (!fs.existsSync(p)) continue;
    try {
      const mod = await jiti.import<DeepPartial<GlideConfig>>(p, { default: true });
      if (!isConfigObject(mod)) {
        warnConfigLoadFailure(file, new TypeError(`${file} must export a configuration object`));
        return DEFAULT_CONFIG;
      }
      return resolveConfig(mod);
    } catch (error) {
      warnConfigLoadFailure(file, error);
      return DEFAULT_CONFIG;
    }
  }

  return DEFAULT_CONFIG;
}
