export interface SourceReference {
  file: string;
  line: number;
  column: number;
  hash: string | null;
}

export interface SelectionRemap {
  oldSourceId: string;
  oldHash: string;
  newHash: string;
  newCoordinates: { line: number; column: number };
}

interface TreeNode {
  id: string;
  hash?: string;
  children?: TreeNode[];
}

/** Self-contained so the same typed implementation can run in the served shell. */
export function createSourceMapping() {
  function parse(source: unknown, currentFile?: string | null): SourceReference | null {
    if (typeof source !== 'string') return null;
    const local = source.match(/^line:([0-9]+):col:([0-9]+)(?::([a-fA-F0-9]+))?$/);
    // Non-greedy filename also handles hashes consisting entirely of digits.
    const full = local ? null : source.match(/^(.*?):([0-9]+):([0-9]+)(?::([a-fA-F0-9]+))?$/);
    const file = local ? currentFile : full?.[1];
    const parts = local || full?.slice(1);
    if (!file || !parts) return null;
    const line = Number(parts[1]);
    const column = Number(parts[2]) + (local ? 1 : 0);
    if (!Number.isSafeInteger(line) || line < 1 || !Number.isSafeInteger(column) || column < 1) return null;
    return { file: file.split(String.fromCharCode(92)).join('/'), line, column, hash: parts[3] || null };
  }

  function remap(source: string, remaps: SelectionRemap[], currentFile?: string | null): string {
    const target = parse(source, currentFile);
    if (!target) return source;
    const id = `${target.file}:${target.line}:${target.column}`;
    const match = remaps.find(item => item.oldSourceId === id && (!target.hash || target.hash === item.oldHash));
    if (!match) return source;
    return `${target.file}:${match.newCoordinates.line}:${match.newCoordinates.column}:${match.newHash}`;
  }

  /** The inverse of remap: the stamp the page still shows for a saved source, until it re-renders. */
  function unmap(source: string, remaps: SelectionRemap[], currentFile?: string | null): string {
    const target = parse(source, currentFile);
    if (!target) return source;
    const match = remaps.find(item => item.newCoordinates.line === target.line && item.newCoordinates.column === target.column
      && parse(item.oldSourceId)?.file === target.file);
    return match ? match.oldSourceId : source;
  }

  /** What the element at a source position in a file's layer tree holds: the hash of its source, its children included. */
  function elementAt(nodes: TreeNode[] | null | undefined, source: unknown, currentFile?: string | null): string | null {
    const target = parse(source, currentFile);
    if (!target) return null;
    for (const node of nodes || []) {
      const here = parse(node.id, target.file);
      if (here && here.line === target.line && here.column === target.column) return node.hash || here.hash;
      const inside = elementAt(node.children, source, currentFile);
      if (inside) return inside;
    }
    return null;
  }
  return { parse, remap, unmap, elementAt };
}
