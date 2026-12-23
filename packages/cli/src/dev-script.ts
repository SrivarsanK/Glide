import * as fs from 'node:fs';
import * as path from 'node:path';
import type { ConfigKind } from './config-patcher.js';

/** Flags that take a value. After any other flag, a bare word can be its value or the root folder. */
const VALUE_FLAG = /^(?:-[cdflm]|--(?:config|port|host|base|mode|logLevel|open|debug|filter|configLoader|site|outDir|allowed-hosts))$/;
const SCRIPT_RUNNER = /^(?:npm|pnpm|yarn|bun|run-p|run-s|npm-run-all|--run)$/;
/** How concurrently names a script: `npm:client`. */
const SCRIPT_PREFIX = /^(?:npm|pnpm|yarn|bun):/;
const PACKAGE_TOOL = /^(?:npm|npx|pnpm|pnpx|yarn|bun|bunx)$/;
/** The ways to start a program that keep the folder and pass every flag on. Another program can come in between, such as cross-env. */
const PLAIN_LAUNCH = /^(?:npm exec --|npx(?: -y| --yes)?|pnpx|pnpm(?: exec| dlx)?|yarn(?: run| exec| dlx)?|bunx(?: --bun)?|bun(?: --bun| run| x)*)(?: (?!-|workspace|(?:exec|dlx|run|x) ).+)?$/;
/** Starts a program in another folder, as in `env -C web vite`. */
const FOLDER_FLAG = /^(?:-C|--(?:chdir|cwd|dir)(?:=|$))/;
/** Tools that run Vite with another config: electron-vite has its own file, and VitePress uses the one in its docs folder. */
const OTHER_CONFIG_TOOL = /^(?:electron-vite|vitepress)(?:@.+|\.(?:m?js|cmd))?$/;
const HARMLESS_RUNNER_FLAG = /^(?:-[spl]|--(?:silent|parallel|sequential|print-label))$/;

export function inFolder(folder: string, file: string): string {
  return path.isAbsolute(file) ? file : path.posix.join(folder, file);
}

/**
 * Find the configs that the dev script loads, relative to the project. One that ends in a slash is a folder, where
 * the default file names apply. `clear` is false when a command has a form that this function does not know, so an
 * unusual script ends in manual setup and not in an edit of the wrong file.
 */
export function configsFromDevScript(scripts: Record<string, unknown>, kind: ConfigKind, project: string): { configs: string[]; clear: boolean } {
  const program = new RegExp(`^${kind}(?:@.+|\\.(?:m?js|cmd))?$`);
  const configs = new Set<string>();
  const started = new Set(['dev']);
  let clear = true;
  let unknownConfig = false;

  function readServer(args: string[], wrapped: boolean): void {
    if (kind === 'vite' ? ['build', 'preview', 'optimize'].includes(args[0]) : args[0] !== 'dev' && !args[0]?.startsWith('-')) return;
    if (args[0] === 'dev' || args[0] === 'serve') args = args.slice(1);
    const files: string[] = [];
    const roots: string[] = [];
    for (let i = 0; i < args.length; i++) {
      // Vite ignores everything after a bare --.
      if (args[i] === '--') clear = false;
      const [name, ...inline] = args[i].split('=');
      if (!name.startsWith('-')) {
        const isRoot = kind === 'vite' && i === 0
          && fs.statSync(path.resolve(project, args[i]), { throwIfNoEntry: false })?.isDirectory();
        if (isRoot) roots.push(args[i]);
        else if (/\s/.test(args[i])) readScript(args[i]);
        else clear = false;
        continue;
      }
      const isRootFlag = kind === 'astro' && name === '--root';
      const hasNext = args[i + 1] !== undefined && !args[i + 1].startsWith('-');
      const value = inline.length > 0 ? inline.join('=') : hasNext && (isRootFlag || VALUE_FLAG.test(name)) ? args[++i] : undefined;
      // Astro has no -c.
      const isConfigFlag = name === '--config' || (kind === 'vite' && name === '-c');
      if (!isRootFlag && !isConfigFlag) continue;
      if (value === undefined) clear = false;
      else (isRootFlag ? roots : files).push(value);
    }
    // The tools do not agree on which of two equal flags wins. Under another program, the flags can belong to that program.
    if (files.length > 1 || roots.length > 1 || (wrapped && files.length + roots.length > 0)) clear = false;
    const root = inFolder('./', `${roots[0] ?? '.'}/`);
    // Vite finds a named config from the working folder, and Astro from the root.
    if (files.length === 0) configs.add(root);
    for (const file of files) configs.add(inFolder(kind === 'astro' ? root : './', file));
  }

  /** Read the package scripts that a name or a pattern stands for, and say whether there are any. */
  function follow(name: string): boolean {
    const matches = Object.keys(scripts).filter(key => name.endsWith('*') ? key.startsWith(name.replace(/\*+$/, '')) : key === name);
    if (name.includes('*') && matches.length === 0) clear = false;
    for (const match of matches) {
      if (started.has(match)) continue;
      started.add(match);
      readScript(scripts[match]);
    }
    return matches.length > 0;
  }

  function readScript(script: unknown, moved = false): void {
    if (typeof script !== 'string') return;
    for (const command of script.match(/(?:"[^"]*"|'[^']*'|[^"'&|;()])+/g) ?? []) {
      const raw = command.match(/(?:"[^"]*"|'[^']*'|[^\s"'])+/g) ?? [];
      const words = raw.map(word => word.replace(/"([^"]*)"|'([^']*)'/g, (_, double, single) => double ?? single));
      if (/^(?:cd|chdir|pushd)$/.test(words[0])) moved = true;
      const runner = words.findIndex((word, index) => SCRIPT_RUNNER.test(word) || (index === 0 && SCRIPT_PREFIX.test(word)));
      const runsScripts = runner !== -1 && !words.some(word => /^(?:exec|x|dlx)$/.test(word));
      const at = words.findIndex((word, index) => program.test(path.win32.basename(word))
        // Words in quotes are a command, unless they are the path of the program.
        && (!/\s/.test(word) || path.win32.isAbsolute(word))
        && !(runsScripts && index > runner && scripts[word] !== undefined));
      // Whole commands in quotes and script names, as concurrently takes them.
      const before = at === -1 ? words : words.slice(0, at);
      const elsewhere = moved || before.some(word => FOLDER_FLAG.test(word));
      // The flags of npm or npx can start the program in another folder, or never reach it.
      const plainUntil = (end: number) => !words.slice(0, end)
        .some((word, index) => PACKAGE_TOOL.test(word) && !PLAIN_LAUNCH.test(words.slice(index, end).join(' ')));
      for (const [index, word] of before.entries()) {
        if (/\s/.test(word)) readScript(word, elsewhere || !plainUntil(index));
        else if (SCRIPT_PREFIX.test(word)) follow(word.replace(SCRIPT_PREFIX, ''));
      }
      // Another folder has its own configs and scripts.
      if (elsewhere && (at !== -1 || runner !== -1 || before.some(word => SCRIPT_PREFIX.test(word)))) clear = false;
      if (at !== -1) {
        if (!plainUntil(at)) clear = false;
        readServer(words.slice(at + 1), at > 0 && /^["']/.test(raw[at]));
        continue;
      }
      if (words.some(word => OTHER_CONFIG_TOOL.test(path.win32.basename(word)))) unknownConfig = true;
      if (runner === -1) {
        if (words.some(word => /^--(?:config|root)(?:=|$)/.test(word))) unknownConfig = true;
        continue;
      }
      const runsMany = /^(?:run-|npm-run-all)/.test(words[runner]);
      let named = SCRIPT_PREFIX.test(words[runner]);
      for (const word of words.slice(runner + 1)) {
        // This can name another package, or pass a config or a root folder to the script that runs.
        if ((/^-|^workspace|\s/.test(word) || (named && !runsMany)) && !HARMLESS_RUNNER_FLAG.test(word)) clear = false;
        if (follow(word)) named = true;
      }
    }
  }

  readScript(scripts.dev);
  if (configs.size === 0) {
    configs.add('./');
    // No known server, so another tool or the flag of an unknown command can name the config.
    if (unknownConfig) clear = false;
  }
  return { configs: [...configs], clear };
}
