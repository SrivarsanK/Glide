#!/usr/bin/env node
import * as fs from 'fs';
import * as path from 'path';

const USAGE = `Usage: node query-components.mjs [options]

Query glide-components.json in the current directory.

Options:
  --list              List every component bucket (default when no query flag is given)
  --name <name>       Print the first bucket whose name matches exactly (case-insensitive)
  --search <term>     Print every bucket whose name contains <term> (case-insensitive)
  --file <path>       Print every bucket whose file matches or ends with <path>
  --target <id>       Print the bucket and element for an element id
  --json              Print --list, --search and --file results as JSON
  -h, --help          Show this help
`;

const VALUE_FLAGS = new Set(['--name', '--target', '--search', '--file']);
const KNOWN_FLAGS = new Set([...VALUE_FLAGS, '--list', '--json', '--help', '-h']);
const args = process.argv.slice(2);
const options = { help: false, list: false, json: false };

function main() {
  for (let i = 0; i < args.length; i += 1) {
    const arg = args[i];
    if (arg === '-h' || arg === '--help') {
      options.help = true;
    } else if (arg === '--list') {
      options.list = true;
    } else if (arg === '--json') {
      options.json = true;
    } else if (VALUE_FLAGS.has(arg)) {
      const value = args[i + 1];
      if (value === undefined || value === '' || KNOWN_FLAGS.has(value)) {
        console.error(`[Glide] Missing value for ${arg}. Run with --help for usage.`);
        process.exitCode = 1;
        return;
      }
      options[arg.slice(2)] = value;
      i += 1;
    } else {
      console.error(`[Glide] Unknown option "${arg}". Run with --help for usage.`);
      process.exitCode = 1;
      return;
    }
  }

  if (options.help) {
    console.log(USAGE);
    return;
  }

  const projectRoot = process.cwd();
  const registryPath = path.join(projectRoot, 'glide-components.json');

  if (!fs.existsSync(registryPath)) {
    console.error(`[Glide] No glide-components.json found at ${registryPath}`);
    console.error(`[Glide] Glide writes it when the editor server starts: run the dev server (with the Glide plugin) or npx @srivarsank/glide.`);
    process.exitCode = 1;
    return;
  }

  let registry;
  try {
    registry = JSON.parse(fs.readFileSync(registryPath, 'utf-8'));
  } catch (error) {
    console.error(`[Glide] Could not parse ${registryPath}: ${error.message}`);
    process.exitCode = 1;
    return;
  }

  const isElement = value => value && typeof value === 'object' && !Array.isArray(value);

  const isBucket = value => value && typeof value === 'object'
    && typeof value.name === 'string' && typeof value.file === 'string'
    && (value.elements === undefined || (Array.isArray(value.elements) && value.elements.every(isElement)));

  if (!registry || !Array.isArray(registry.buckets) || !registry.buckets.every(isBucket)) {
    console.error(`[Glide] Invalid glide-components.json at ${registryPath}: expected an object with a "buckets" array of { name, file } entries whose "elements", when present, is an array of element objects.`);
    process.exitCode = 1;
    return;
  }

  const buckets = registry.buckets;

  if (registry.incomplete) {
    const { reason, skippedFiles, preservedFrom } = registry.incomplete;
    const origin = preservedFrom ? ` The entries are from the last complete scan (${preservedFrom}).` : '';
    console.error(`[Glide] The index is incomplete: ${skippedFiles?.length ?? 0} file(s) were skipped (${reason}).${origin} Check the source before you use a location or decide that a component does not exist.`);
  }

  function rootTag(bucket) {
    const elements = Array.isArray(bucket.elements) ? bucket.elements : [];
    const rootEl = elements.find(e => e.isRoot);
    return rootEl ? `<${rootEl.tagName}>` : 'unknown';
  }

  function printBucketLines(list) {
    for (const bucket of list) {
      console.log(`  • ${String(bucket.name).padEnd(20)} ${rootTag(bucket).padEnd(10)} ${path.relative(projectRoot, bucket.file)}:${bucket.line}`);
    }
  }

  function printMatches(label, list) {
    if (options.json) {
      console.log(JSON.stringify(list, null, 2));
      return;
    }
    console.log(`[Glide Registry] ${label}: ${list.length}`);
    printBucketLines(list);
  }

  function normalizeFile(value) {
    return String(value).replace(/\\/g, '/').replace(/^\.\//, '').toLowerCase();
  }

  const hasQuery = options.list || options.name !== undefined || options.target !== undefined
    || options.search !== undefined || options.file !== undefined;

  if (!hasQuery || options.list) {
    if (options.json) {
      console.log(JSON.stringify(buckets, null, 2));
    } else {
      console.log(`[Glide Registry] Total buckets: ${buckets.length} (${registry.framework})`);
      printBucketLines(buckets);
    }
    return;
  }

  if (options.name !== undefined) {
    const targetName = options.name.toLowerCase();
    const bucket = buckets.find(b => String(b.name).toLowerCase() === targetName);
    if (!bucket) {
      console.error(`[Glide] Component bucket "${options.name}" not found.`);
      process.exitCode = 1;
      return;
    }
    console.log(JSON.stringify(bucket, null, 2));
    return;
  }

  if (options.target !== undefined) {
    const targetId = options.target;
    for (const bucket of buckets) {
      const elements = Array.isArray(bucket.elements) ? bucket.elements : [];
      const el = elements.find(e => e.id === targetId);
      if (el) {
        console.log(JSON.stringify({ bucket: bucket.name, file: bucket.file, element: el }, null, 2));
        return;
      }
    }
    console.error(`[Glide] Target element "${targetId}" not found in any bucket.`);
    process.exitCode = 1;
    return;
  }

  if (options.search !== undefined) {
    const term = options.search.toLowerCase();
    const matches = buckets.filter(b => String(b.name).toLowerCase().includes(term));
    if (matches.length === 0) {
      console.error(`[Glide] No component buckets match "${options.search}".`);
      process.exitCode = 1;
      return;
    }
    printMatches(`Matches for "${options.search}"`, matches);
    return;
  }

  if (options.file !== undefined) {
    const query = normalizeFile(options.file);
    const matches = buckets.filter(b => {
      const file = normalizeFile(b.file);
      return file === query || file.endsWith(query);
    });
    if (matches.length === 0) {
      console.error(`[Glide] No component buckets match file "${options.file}".`);
      process.exitCode = 1;
      return;
    }
    printMatches(`Matches for file "${options.file}"`, matches);
    return;
  }
}

main();
