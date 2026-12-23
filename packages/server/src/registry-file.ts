import { randomUUID } from 'node:crypto';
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

function writeRegistryAtomic(target: string, content: string): void {
  let existingMode: number | null = null;
  let hasExisting = false;
  try {
    const fd = fs.openSync(target, 'r+');
    try {
      existingMode = fs.fstatSync(fd).mode & 0o777;
      hasExisting = true;
    } finally {
      fs.closeSync(fd);
    }
  } catch (err: unknown) {
    if ((err as NodeJS.ErrnoException | null)?.code !== 'ENOENT') throw err;
  }
  const dir = path.dirname(target);
  fs.mkdirSync(dir, { recursive: true });
  const temp = path.join(dir, `.${path.basename(target)}.glide-tmp-${randomUUID()}`);
  try {
    // Stage with restrictive 0600 permissions whenever replacing an existing index so rebuilds never widen access,
    // then restore the original POSIX mode unconditionally before renaming into place.
    fs.writeFileSync(temp, content, hasExisting ? { encoding: 'utf-8', mode: 0o600 } : 'utf-8');
    if (existingMode !== null && process.platform !== 'win32') {
      fs.chmodSync(temp, existingMode);
    }
    fs.renameSync(temp, target);
  } catch (err) {
    try { fs.unlinkSync(temp); } catch {}
    throw err;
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
      let toWrite = registry;
      if (registry.incomplete) {
        console.warn(
          formatGlideLog(
            'warn',
            `Component registry scan incomplete (${registry.incomplete.skippedFiles.length} file(s) skipped): ${registry.incomplete.reason}`,
          ),
        );
        const prior = readPriorCompleteBuckets(target);
        if (prior) {
          toWrite = {
            ...registry,
            buckets: prior.buckets,
            incomplete: {
              ...registry.incomplete,
              preservedFrom: prior.preservedFrom,
            },
          };
          log(`Preserved prior complete ${path.basename(file)} buckets with incomplete marker.`);
        }
      }
      writeRegistryAtomic(target, JSON.stringify(toWrite, null, 2));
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
