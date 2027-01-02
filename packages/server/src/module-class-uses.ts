import fs from 'node:fs';
import path from 'node:path';
import { collectSourceFiles, composesClass, type createModuleResolver } from '@srivarsank/core';
import { countModuleClass } from '@srivarsank/ast-writer';

type Uses = ReturnType<typeof countModuleClass>;

const FILES = new Set('jsx tsx js ts mjs cjs mts cts vue svelte astro html css scss sass less styl'.split(' ').map(name => `.${name}`));

/** What each file says about CSS Modules. Reading a whole project takes too long to do it for every selection. */
// shortcut: the first selection reads every file at once, 1.3 s for 1,000 components with a stylesheet each. Do it when the server starts if that gets in the way.
const known = new Map<string, { specifiers: string[]; uses: Map<string, Uses> }>();

/** For a file that changed on disk. */
export function forgetModuleUses(file: string): void { known.delete(path.resolve(file)); }

/** How many elements of the project have the class. With `more`, other uses cannot be read, so there can be more elements. */
export function projectModuleUses(root: string, sheet: string, className: string, resolver: ReturnType<typeof createModuleResolver>): Uses {
  const all: Uses = { uses: 0, more: false }, files = collectSourceFiles(path.resolve(root), FILES), names = new Set(files.map(file => path.basename(file)));
  const leadsToSheet = (specifier: string, file: string): boolean => {
    if (specifier.startsWith('.')) return path.relative(path.resolve(path.dirname(file), specifier), sheet) === '';
    // shortcut: an alias that gives the file another name is found only when no file has that name. A lookup takes 1 ms, so cache them before looking up all.
    const name = path.posix.basename(specifier);
    if (name !== path.basename(sheet) && names.has(name)) return false;
    const target = resolver.resolveImport(specifier, file);
    return target.kind === 'resolved' && path.relative(target.file, sheet) === '';
  };
  for (const file of files) {
    let seen = known.get(file);
    if (!seen) known.set(file, seen = { specifiers: moduleSpecifiers(file), uses: new Map() });
    // The config of the project decides what a specifier means, and it can change while this file stays the same.
    const own = seen.specifiers.filter(specifier => leadsToSheet(specifier, file)), isItself = path.relative(file, sheet) === '';
    if (!own.length && !isItself) continue;
    const key = [className, ...own].join('\n'), uses = seen.uses.get(key) ?? usesIn(file, className, own, isItself);
    seen.uses.set(key, uses);
    all.uses += uses.uses;
    all.more ||= uses.more;
  }
  return all;
}

function moduleSpecifiers(file: string): string[] {
  let code = '';
  try { code = fs.readFileSync(file, 'utf8'); } catch { /* It is gone, so it uses nothing. */ }
  return code.includes('.module.css') ? [...new Set(code.split(/['"`]/).filter(text => text.endsWith('.module.css')))] : [];
}

function usesIn(file: string, className: string, own: string[], isItself: boolean): Uses {
  // Only JSX and plain CSS can be read here. Any other file counts as one that can have more uses.
  try {
    const code = fs.readFileSync(file, 'utf8');
    return file.endsWith('.css') ? { uses: 0, more: composesClass(code, className, from => from ? own.includes(from) : isItself) } : countModuleClass(code, specifier => own.includes(specifier), className, file);
  } catch { return { uses: 0, more: true }; }
}
