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

/** Write a file atomically via a sibling temp file, guarding against concurrent edits and preserving POSIX permissions. */
export function writeFileAtomic(filePath: string, content: string, options: AtomicWriteOptions): void {
  const dir = path.dirname(filePath);
  fs.mkdirSync(dir, { recursive: true });
  const temp = path.join(dir, `.${path.basename(filePath)}.glide-tmp-${randomUUID()}`);
  try {
    if (options.expectedExisting !== null) {
      fs.writeFileSync(temp, content, { encoding: 'utf8', mode: 0o600 });
      const fd = fs.openSync(filePath, 'r');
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
      if (process.platform !== 'win32' && existingMode !== 0o600) {
        fs.chmodSync(temp, existingMode);
      }
      fs.renameSync(temp, filePath);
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
      fs.linkSync(temp, filePath);
    } catch (linkErr: unknown) {
      const code = (linkErr as NodeJS.ErrnoException | null)?.code;
      if (code === 'EEXIST') {
        throw new Error('File appeared on disk while creating it; left unchanged to avoid overwriting concurrent edits.');
      }
      if (code && LINK_UNSUPPORTED_CODES.has(code)) {
        // Fallback for filesystems without hardlinks: open exclusively with O_CREAT | O_EXCL so creation never clobbers.
        let fd: number;
        try {
          fd = options.newFileMode !== undefined
            ? fs.openSync(filePath, 'wx', options.newFileMode)
            : fs.openSync(filePath, 'wx');
        } catch (openErr: unknown) {
          if ((openErr as NodeJS.ErrnoException | null)?.code === 'EEXIST') {
            throw new Error('File appeared on disk while creating it; left unchanged to avoid overwriting concurrent edits.');
          }
          throw openErr;
        }
        try {
          fs.writeFileSync(fd, content, 'utf8');
          if (options.newFileMode !== undefined && process.platform !== 'win32') {
            fs.fchmodSync(fd, options.newFileMode);
          }
        } catch (writeErr) {
          try { fs.closeSync(fd); } catch {}
          try { fs.unlinkSync(filePath); } catch {}
          throw writeErr;
        }
        fs.closeSync(fd);
        return;
      }
      throw linkErr;
    }
  } finally {
    try { fs.unlinkSync(temp); } catch {}
  }
}
