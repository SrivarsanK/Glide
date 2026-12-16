export interface ParsedSourceRef {
  file: string;
  line: number;
  column: number;
  hash?: string;
  local: boolean;
}

export interface ParseSourceRefOptions {
  allowHash?: boolean;
  allowLocal?: boolean;
  requireFile?: boolean;
  minCoord?: number;
}

/**
 * Parse a `file:line:column[:hash]` or local `line:L:col:C[:hash]` source reference.
 * Uses non-greedy file matching when hashes are allowed so Windows drive letters and
 * all-digit hex hashes remain unambiguous.
 */
export function parseSourceRef(ref: unknown, options: ParseSourceRefOptions = {}): ParsedSourceRef | null {
  if (typeof ref !== 'string' || !ref) return null;
  const {
    allowHash = true,
    allowLocal = false,
    requireFile = false,
    minCoord = 1,
  } = options;

  if (allowLocal) {
    const localRe = allowHash
      ? /^line:(\d+):col:(\d+)(?::([a-fA-F0-9]+))?$/
      : /^line:(\d+):col:(\d+)$/;
    const local = localRe.exec(ref);
    if (local) {
      if (requireFile) return null;
      const line = Number(local[1]);
      const column = Number(local[2]);
      if (!Number.isInteger(line) || line < minCoord || !Number.isInteger(column) || column < minCoord) {
        return null;
      }
      return { file: '', line, column, ...(local[3] ? { hash: local[3] } : {}), local: true };
    }
  }

  const fullRe = allowHash
    ? /^(.*?):(\d+):(\d+)(?::([a-fA-F0-9]+))?$/
    : /^(.*):(\d+):(\d+)$/;
  const match = fullRe.exec(ref);
  if (!match) return null;

  const file = match[1];
  const line = Number(match[2]);
  const column = Number(match[3]);
  if (requireFile && !file) return null;
  if (!Number.isInteger(line) || line < minCoord || !Number.isInteger(column) || column < minCoord) {
    return null;
  }
  return { file, line, column, ...(match[4] ? { hash: match[4] } : {}), local: false };
}
