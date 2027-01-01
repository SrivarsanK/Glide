/** The version of each source file this editor last heard of. An edit names it, so the server can refuse a stale one. */
const fileDigests = new Map<string, string>();
/** The version and tag a source-mapped stamp was proved against, by stamp. */
export const ownerProofs = new Map<string, { digest: string; hash: string }>();
const sourceFileAliases = new Map<string, string>();

export function normalizePathSlash(str: unknown): string {
  if (!str || typeof str !== 'string') return '';
  return str.split(String.fromCharCode(92)).join('/');
}

export function registerSourceAlias(canonical: string, alias: string): void {
  const normCanon = normalizePathSlash(canonical);
  const normAlias = normalizePathSlash(alias);
  if (!normCanon || !normAlias) return;
  sourceFileAliases.set(normAlias, normCanon);
  const lowerAlias = /^[a-z]:/i.test(normAlias) ? normAlias.charAt(0).toLowerCase() + normAlias.slice(1) : normAlias;
  if (lowerAlias !== normAlias) sourceFileAliases.set(lowerAlias, normCanon);
}

export function sameSourceFile(a: unknown, b: unknown): boolean {
  const low = (s: string) => (/^[a-z]:/i.test(s) ? s.charAt(0).toLowerCase() + s.slice(1) : s);
  const normA = normalizePathSlash(a);
  const normB = normalizePathSlash(b);
  const first = sourceFileAliases.get(normA) || sourceFileAliases.get(low(normA)) || normA;
  const second = sourceFileAliases.get(normB) || sourceFileAliases.get(low(normB)) || normB;
  if (!first || !second) return false;
  return /^[a-z]:/i.test(first) && /^[a-z]:/i.test(second)
    ? first.toLowerCase() === second.toLowerCase() : first === second;
}

/** Stores a file's digest under this spelling, canonical Windows drive casing, and every alias. */
export function setFileDigest(file: string, digest: string): void {
  const low = (s: string) => (/^[a-z]:/i.test(s) ? s.charAt(0).toLowerCase() + s.slice(1) : s);
  const key = normalizePathSlash(file);
  if (!key) return;
  const canon = low(key);
  fileDigests.set(key, digest);
  if (canon !== key) fileDigests.set(canon, digest);
  sourceFileAliases.forEach((_canonical, alias) => {
    if (sameSourceFile(alias, key)) {
      fileDigests.set(alias, digest);
      const aliasCanon = low(alias);
      if (aliasCanon !== alias) fileDigests.set(aliasCanon, digest);
    }
  });
}

/** Every file with a version here, under one name each. */
export function knownFiles(): string[] {
  return [...new Set([...fileDigests.keys()].map(file => sourceFileAliases.get(file) ?? file))];
}

export function getFileDigest(file: string): string | undefined {
  const key = normalizePathSlash(file);
  if (!key) return undefined;
  if (fileDigests.has(key)) return fileDigests.get(key);
  const canon = /^[a-z]:/i.test(key) ? key.charAt(0).toLowerCase() + key.slice(1) : key;
  if (fileDigests.has(canon)) return fileDigests.get(canon);
  for (const [k, v] of fileDigests.entries()) {
    if (sameSourceFile(k, key)) return v;
  }
  return undefined;
}
