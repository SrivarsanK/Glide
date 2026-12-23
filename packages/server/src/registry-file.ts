import * as fs from 'node:fs';
import * as path from 'node:path';
import { buildRegistry, formatErrorMessage, formatGlideLog, isGlideDebug, watchRegistry, type ComponentRegistry } from '@srivarsank/core';
import { ProjectPaths } from './project-paths.js';

type PriorBucketsResult =
  | { status: 'found'; buckets: ComponentRegistry['buckets']; preservedFrom: string }
  | { status: 'absent' }
  | { status: 'unreadable' };

function readPriorCompleteBuckets(filePath: string): PriorBucketsResult {
  let raw: string;
  try {
    raw = fs.readFileSync(filePath, 'utf-8');
  } catch (err: unknown) {
    return (err as NodeJS.ErrnoException | null)?.code === 'ENOENT' ? { status: 'absent' } : { status: 'unreadable' };
  }
  try {
    const parsed = JSON.parse(raw) as Partial<ComponentRegistry>;
    if (!parsed || typeof parsed !== 'object' || !Array.isArray(parsed.buckets)) return { status: 'absent' };
    if (!parsed.incomplete) {
      return { status: 'found', buckets: parsed.buckets, preservedFrom: typeof parsed.generatedAt === 'string' ? parsed.generatedAt : '' };
    }
    if (typeof parsed.incomplete.preservedFrom === 'string') {
      return { status: 'found', buckets: parsed.buckets, preservedFrom: parsed.incomplete.preservedFrom };
    }
    return { status: 'absent' };
  } catch {
    return { status: 'absent' };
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
    const seeded = readPriorCompleteBuckets(paths.metadataFile(file));
    if (seeded.status === 'found') {
      lastComplete = { buckets: seeded.buckets, preservedFrom: seeded.preservedFrom };
    }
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
        const priorOnDisk = readPriorCompleteBuckets(target);
        if (priorOnDisk.status === 'found') {
          preserved = { buckets: priorOnDisk.buckets, preservedFrom: priorOnDisk.preservedFrom };
        } else if (lastComplete) {
          preserved = lastComplete;
        } else if (priorOnDisk.status === 'unreadable') {
          // Do not overwrite an existing unreadable (e.g. write-only 0200) index with partial data on an incomplete scan.
          log(`Preserved unreadable ${path.basename(file)} unchanged during incomplete scan.`);
          return;
        }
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
      let priorRaw: string | null = null;
      try {
        priorRaw = fs.readFileSync(target, 'utf-8');
      } catch {
        // Write-only or missing file: no restore source available.
      }
      const json = JSON.stringify(toWrite, null, 2);
      try {
        writeFile(target, json, 'utf-8');
      } catch (writeError) {
        if (priorRaw !== null) {
          try {
            // Undo only our own partial write. Anything else on disk is a newer index from another process.
            const onDisk = fs.readFileSync(target);
            if (Buffer.from(json).subarray(0, onDisk.length).equals(onDisk)) writeFile(target, priorRaw, 'utf-8');
          } catch { /* best effort */ }
        }
        throw writeError;
      }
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
