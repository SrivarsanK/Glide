import * as fs from 'node:fs';
import * as path from 'node:path';
import { buildRegistry, formatErrorMessage, formatGlideLog, isGlideDebug, watchRegistry, type ComponentRegistry } from '@srivarsank/core';
import { ProjectPaths } from './project-paths.js';

function hasCompleteRegistryOnDisk(filePath: string): boolean {
  try {
    if (!fs.existsSync(filePath)) return false;
    const parsed = JSON.parse(fs.readFileSync(filePath, 'utf-8')) as { buckets?: unknown; incomplete?: unknown };
    return Boolean(parsed && typeof parsed === 'object' && Array.isArray(parsed.buckets) && parsed.buckets.length > 0 && !parsed.incomplete);
  } catch {
    return false;
  }
}

/**
 * Write glide-components.json in the project root and keep it current while
 * source files change. Returns a function that stops the watcher.
 */
export function maintainRegistryFile(
  projectRoot: string,
  log: (message: string) => void = (message) => {
    if (isGlideDebug()) console.log(formatGlideLog('debug', message));
  },
  onUpdate?: (registry: ComponentRegistry) => void,
): () => Promise<void> {
  const paths = new ProjectPaths(projectRoot);
  const file = path.join(paths.root, 'glide-components.json');
  const write = (registry: ComponentRegistry, verb: string) => {
    try {
      const target = paths.metadataFile(file);
      if (registry.incomplete) {
        console.warn(
          formatGlideLog(
            'warn',
            `Component registry scan incomplete (${registry.incomplete.skippedFiles.length} file(s) skipped): ${registry.incomplete.reason}`,
          ),
        );
        if (hasCompleteRegistryOnDisk(target)) {
          log(`Preserved existing complete ${path.basename(file)} instead of overwriting with an incomplete scan.`);
          return;
        }
      }
      fs.writeFileSync(target, JSON.stringify(registry, null, 2), 'utf-8');
      onUpdate?.(registry);
      log(`Component registry ${verb} -> ${path.basename(file)} (${registry.buckets.length} buckets)`);
    } catch (error) {
      console.warn(formatGlideLog('warn', `Registry write failed: ${formatErrorMessage(error)}`));
    }
  };
  try { write(buildRegistry({ projectRoot: paths.root }), 'written'); }
  catch (error) { console.warn(formatGlideLog('warn', `Registry build failed: ${formatErrorMessage(error)}`)); }
  const watcher = watchRegistry(paths.root, registry => write(registry, 'updated'));
  return async () => { await watcher.close(); };
}
