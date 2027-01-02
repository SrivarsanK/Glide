export interface MutationScope {
  breakpoint?: string;
  pseudoState?: string;
  authoringRepresentation?: 'tailwind' | 'inline';
}

export type ClassTarget =
  | { kind: 'element' }
  | { kind: 'cva-base'; definition: string }
  | { kind: 'cva-variant'; definition: string; group: string; option: string }
  /** The rule of the CSS Modules class that the element has. */
  | { kind: 'css-class'; className: string };

export type CvaTarget = Extract<ClassTarget, { kind: 'cva-base' | 'cva-variant' }>;

export interface EditScopeDescriptor {
  kind: 'element' | 'usage' | 'cva-base' | 'cva-variant';
  source: string;
  classTarget?: ClassTarget;
  sideEffectFiles?: string[];
  label: string;
  reason?: string;
}

export interface ExternalModuleSource {
  file: string;
  exportName: string;
  source: string;
  chainFiles?: string[];
}

export type ExternalSymbolResolution =
  | ({ kind: 'resolved' } & ExternalModuleSource)
  | { kind: 'blocked'; reason: string };

export type ExternalSymbolResolver = (
  specifier: string,
  importedName: string,
  fromFile?: string,
) => ExternalSymbolResolution | null;

/** Split variants without treating colons inside arbitrary values as separators. */
export function splitClassVariants(token: string): string[] {
  const parts: string[] = [];
  let start = 0, depth = 0;
  for (let i = 0; i < token.length; i++) {
    if (token[i] === '\\') { i++; continue; }
    if (token[i] === '[' || token[i] === '(') depth++;
    if (token[i] === ']' || token[i] === ')') depth--;
    if (token[i] === ':' && depth === 0) { parts.push(token.slice(start, i)); start = i + 1; }
  }
  parts.push(token.slice(start));
  return parts;
}

/** `breakpoints` are the project's theme breakpoints; Tailwind's defaults when omitted. */
export function mutationVariants(scope: MutationScope, breakpoints: readonly string[] = ['sm', 'md', 'lg', 'xl', '2xl']): string[] {
  const breakpoint = scope.breakpoint?.replace(/:$/, '') || '';
  const pseudo = scope.pseudoState?.replace(/:$/, '') || '';
  if (breakpoint && !breakpoints.includes(breakpoint)) throw new Error('UNSUPPORTED_SCOPE: Unknown breakpoint.');
  if (pseudo && !['hover', 'focus', 'focus-visible', 'active', 'disabled'].includes(pseudo)) throw new Error('UNSUPPORTED_SCOPE: Unknown pseudo-state.');
  if (scope.authoringRepresentation && !['tailwind', 'inline'].includes(scope.authoringRepresentation)) throw new Error('UNSUPPORTED_SCOPE: Unknown authoring representation.');
  if ((breakpoint || pseudo) && scope.authoringRepresentation === 'inline') throw new Error('UNSUPPORTED_SCOPE: Inline styles cannot represent responsive or pseudo-state edits.');
  return [breakpoint, pseudo].filter(Boolean);
}
