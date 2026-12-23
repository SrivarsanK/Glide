import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';

interface AtomicWriteOptions {
  /** Expected file content before replacement, or `null` when creating a new file without clobbering. */
  expectedExisting: string | null;
  /** Optional POSIX file mode for newly created files (omitted to respect process umask). */
  newFileMode?: number;
}

const LINK_UNSUPPORTED_CODES = new Set(['EPERM', 'ENOTSUP', 'EXDEV', 'ENOSYS', 'EOPNOTSUPP']);

/** Write a file atomically via a sibling temp file, preserving symlinks and POSIX permissions without clobbering concurrent files. */
export function writeFileAtomic(filePath: string, content: string, options: AtomicWriteOptions): void {
  // When updating an existing symlink, target its resolved file so the symlink stays attached to the shared file.
  let targetPath = filePath;
  if (options.expectedExisting !== null && fs.lstatSync(filePath).isSymbolicLink()) {
    targetPath = fs.realpathSync(filePath);
  }
  const dir = path.dirname(targetPath);
  fs.mkdirSync(dir, { recursive: true });
  const temp = path.join(dir, `.${path.basename(targetPath)}.glide-tmp-${randomUUID()}`);
  try {
    if (options.expectedExisting !== null) {
      fs.writeFileSync(temp, content, { encoding: 'utf8', mode: 0o600 });
      const fd = fs.openSync(targetPath, 'r');
      let current: string;
      let existingMode: number;
      try {
        existingMode = fs.fstatSync(fd).mode & 0o777;
        current = fs.readFileSync(fd, 'utf8');
      } finally {
        fs.closeSync(fd);
      }
      if (current !== options.expectedExisting) {
        throw new Error('File changed on disk while updating it; left unchanged to avoid overwriting concurrent edits.');
      }
      if (process.platform !== 'win32') {
        fs.chmodSync(temp, existingMode);
      }
      fs.renameSync(temp, targetPath);
      return;
    }

    const writeOptions: fs.WriteFileOptions = options.newFileMode !== undefined
      ? { encoding: 'utf8', mode: options.newFileMode }
      : 'utf8';
    fs.writeFileSync(temp, content, writeOptions);
    if (options.newFileMode !== undefined && process.platform !== 'win32') {
      fs.chmodSync(temp, options.newFileMode);
    }
    try {
      fs.linkSync(temp, targetPath);
    } catch (linkErr: unknown) {
      const code = (linkErr as NodeJS.ErrnoException | null)?.code;
      if (code === 'EEXIST') {
        throw new Error('File appeared on disk while creating it; left unchanged to avoid overwriting concurrent edits.');
      }
      if (code && LINK_UNSUPPORTED_CODES.has(code)) {
        throw new Error('Could not atomically create the file without risking overwriting an existing file on this filesystem.');
      }
      throw linkErr;
    }
  } finally {
    try { fs.unlinkSync(temp); } catch {}
  }
}
