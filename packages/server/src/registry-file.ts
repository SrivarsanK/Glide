import * as fs from 'node:fs';
import * as path from 'node:path';
import { buildRegistry, formatErrorMessage, formatGlideLog, isGlideDebug, watchRegistry, type ComponentRegistry } from '@srivarsank/core';
import { ProjectPaths } from './project-paths.js';

function readPriorCompleteBuckets(
  filePath: string,
): { buckets: ComponentRegistry['buckets']; preservedFrom: string } | null {
  try {
    if (!fs.existsSync(filePath)) return null;
    const parsed = JSON.parse(fs.readFileSync(filePath, 'utf-8')) as Partial<ComponentRegistry>;
    if (!parsed || typeof parsed !== 'object' || !Array.isArray(parsed.buckets)) return null;
    if (!parsed.incomplete) {
      return { buckets: parsed.buckets, preservedFrom: typeof parsed.generatedAt === 'string' ? parsed.generatedAt : '' };
    }
    if (typeof parsed.incomplete.preservedFrom === 'string') {
      return { buckets: parsed.buckets, preservedFrom: parsed.incomplete.preservedFrom };
    }
    return null;
  } catch {
    return null;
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
  writeFile: (filePath: string, data: string, encoding: BufferEncoding) => void = fs.writeFileSync,
): () => Promise<void> {
  const paths = new ProjectPaths(projectRoot);
  const file = path.join(paths.root, 'glide-components.json');
  let lastComplete: { buckets: ComponentRegistry['buckets']; preservedFrom: string } | null = null;
  try {
    lastComplete = readPriorCompleteBuckets(paths.metadataFile(file));
  } catch {
    // Let write() report metadata path errors consistently.
  }
  const write = (registry: ComponentRegistry, verb: string) => {
    try {
      const target = paths.metadataFile(file);
      let toWrite = registry;
      let preserved: { buckets: ComponentRegistry['buckets']; preservedFrom: string } | null = null;
      if (registry.incomplete) {
        console.warn(
          formatGlideLog(
            'warn',
            `Component registry scan incomplete (${registry.incomplete.skippedFiles.length} file(s) skipped): ${registry.incomplete.reason}`,
          ),
        );
        preserved = readPriorCompleteBuckets(target) ?? lastComplete;
        if (preserved) {
          toWrite = {
            ...registry,
            buckets: preserved.buckets,
            incomplete: {
              ...registry.incomplete,
              preservedFrom: preserved.preservedFrom,
            },
          };
          log(`Preserved prior complete ${path.basename(file)} buckets with incomplete marker.`);
        }
      }
      writeFile(target, JSON.stringify(toWrite, null, 2), 'utf-8');
      if (!registry.incomplete) {
        lastComplete = { buckets: registry.buckets, preservedFrom: registry.generatedAt };
      } else if (preserved) {
        lastComplete = preserved;
      }
      onUpdate?.(toWrite);
      log(`Component registry ${verb} -> ${path.basename(file)} (${toWrite.buckets.length} buckets)`);
    } catch (error) {
      console.warn(formatGlideLog('warn', `Registry write failed: ${formatErrorMessage(error)}`));
    }
  };
  try { write(buildRegistry({ projectRoot: paths.root }), 'written'); }
  catch (error) { console.warn(formatGlideLog('warn', `Registry build failed: ${formatErrorMessage(error)}`)); }
  const watcher = watchRegistry(paths.root, registry => write(registry, 'updated'));
  return async () => { await watcher.close(); };
}
