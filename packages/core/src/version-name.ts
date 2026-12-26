/**
 * Whether two versions of a file hold the same text. A version is named by the digest of its content. When the file comes back
 * to an older content with other elements in it, a mark after a `~` sets the new version apart.
 */
export function sameContent(a: string, b: string): boolean {
  return a.split('~')[0] === b.split('~')[0];
}
