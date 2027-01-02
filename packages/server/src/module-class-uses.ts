import fs from 'node:fs';
import path from 'node:path';
import { collectSourceFiles, type createModuleResolver } from '@srivarsank/core';
import { countModuleClass } from '@srivarsank/ast-writer';

type Uses = ReturnType<typeof countModuleClass>;

/** What each source file says about CSS Modules. Reading a whole project takes too long to do it for every selection. */
// shortcut: the first selection reads every file at once, 0.8 s for 1,000 of them. Do it when the server starts if that gets in the way.
const known = new Map<string, { sheets: string[]; uses: Map<string, Uses> }>();

/** For a file that changed on disk. */
export function forgetModuleUses(file: string): void { known.delete(path.resolve(file)); }

/** How many elements of the project have the class. With `more`, other uses cannot be read, so there can be more elements. */
export function projectModuleUses(root: string, sheet: string, className: string, resolver: ReturnType<typeof createModuleResolver>): Uses {
  const all: Uses = { uses: 0, more: false }, key = `${className} ${sheet}`;
  for (const file of collectSourceFiles(path.resolve(root))) {
    let seen = known.get(file);
    if (!seen) known.set(file, seen = { sheets: sheetNames(file), uses: new Map() });
    if (!seen.sheets.includes(path.basename(sheet))) continue;
    const uses = seen.uses.get(key) ?? usesIn(file, sheet, className, resolver);
    seen.uses.set(key, uses);
    all.uses += uses.uses;
    all.more ||= uses.more;
  }
  return all;
}

function sheetNames(file: string): string[] {
  let code = '';
  try { code = fs.readFileSync(file, 'utf8'); } catch { /* It is gone, so it uses nothing. */ }
  return code.includes('.module.css') ? code.split(/['"`]/).filter(text => text.endsWith('.module.css')).map(text => path.posix.basename(text)) : [];
}

function usesIn(file: string, sheet: string, className: string, resolver: ReturnType<typeof createModuleResolver>): Uses {
  const isSheet = (specifier: string) => {
    const target = resolver.resolveImport(specifier, file);
    return target.kind === 'resolved' && path.relative(target.file, sheet) === '';
  };
  // A template does not parse as TSX, so it counts as a file that cannot be read.
  try { return countModuleClass(fs.readFileSync(file, 'utf8'), isSheet, className, file); } catch { return { uses: 0, more: true }; }
}
