import fs from 'node:fs';
import path from 'node:path';
import { collectSourceFiles, composesClass, unescaped, type createModuleResolver } from '@srivarsank/core';
import { countModuleClass } from '@srivarsank/ast-writer';

type Uses = ReturnType<typeof countModuleClass>;

const FILES = new Set('jsx tsx js ts mjs cjs mts cts mdx vue svelte astro html css scss sass less styl'.split(' ').map(name => `.${name}`));

/** What each file says about CSS Modules. Reading a whole project takes too long to do it for every selection. */
// shortcut: the first selection reads every file at once, 1.3 s for 1,000 components with a stylesheet each. Do it when the server starts if that gets in the way.
const known = new Map<string, { specifiers: string[]; uses: Map<string, Uses> }>();

/** For a file that changed on disk. */
export function forgetModuleUses(file: string): void { known.delete(path.resolve(file)); }

/** How many elements of the project have the class. With `more`, other uses cannot be read, so there can be more elements. */
export function projectModuleUses(root: string, sheet: string, className: string, resolver: ReturnType<typeof createModuleResolver>): Uses {
  const all: Uses = { uses: 0, more: false }, files = new Set(collectSourceFiles(path.resolve(root), FILES));
  for (const file of files) {
    let seen = known.get(file);
    try { if (!seen) known.set(file, seen = { specifiers: moduleSpecifiers(fs.readFileSync(file, 'utf8')), uses: new Map() }); }
    catch (error) {
      all.more ||= (error as NodeJS.ErrnoException).code !== 'ENOENT';
      continue;
    }
    // The config of the project decides what a specifier means, and it can change while this file stays the same.
    const own = seen.specifiers.filter(specifier => {
      const target = resolver.resolveImport(specifier, file, files);
      // Only the bundler knows this one, so it can be the stylesheet.
      all.more ||= target.kind === 'not-found' || target.kind === 'external-package';
      return target.kind === 'resolved' && path.relative(target.file, sheet) === '';
    }), isItself = path.relative(file, sheet) === '';
    if (!own.length && !isItself) continue;
    const key = [className, ...own].join('\n'), uses = seen.uses.get(key) ?? usesIn(file, className, own, isItself);
    seen.uses.set(key, uses);
    all.uses += uses.uses;
    all.more ||= uses.more;
  }
  return all;
}

/** Not `*.module.css`, which a type declaration says about all of them. */
function moduleSpecifiers(code: string): string[] {
  return /\.module\.css|\\[ux\d]/.test(code) ? [...new Set(code.split(/['"`]/).map(unescaped).filter(text => /^(?!\*).*[^/]\.module\.css$/.test(text)))] : [];
}

function usesIn(file: string, className: string, own: string[], isItself: boolean): Uses {
  // Only JSX and plain CSS can be read here. Any other file counts as one that can have more uses.
  try {
    const code = fs.readFileSync(file, 'utf8');
    return file.endsWith('.css') ? { uses: 0, more: composesClass(code, className, from => from ? own.includes(from) : isItself) } : countModuleClass(code, specifier => own.includes(specifier), className, file);
  } catch { return { uses: 0, more: true }; }
}
