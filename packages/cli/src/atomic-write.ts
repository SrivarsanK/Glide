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
const DIR_PERMISSION_CODES = new Set(['EACCES', 'EPERM', 'EROFS']);

/** Write the full UTF-8 buffer to an already-open writable descriptor from byte offset 0. */
function writeAllToFd(fd: number, content: string): void {
  const buf = Buffer.from(content, 'utf8');
  fs.ftruncateSync(fd, 0);
  let written = 0;
  while (written < buf.length) {
    written += fs.writeSync(fd, buf, written, buf.length - written, written);
  }
  try { fs.fsyncSync(fd); } catch {}
}

/** Write a file atomically via a sibling temp file, preserving symlinks, file write boundaries, and POSIX permissions. */
export function writeFileAtomic(filePath: string, content: string, options: AtomicWriteOptions): void {
  // When updating an existing symlink, target its resolved file so the symlink stays attached to the shared file.
  let targetPath = filePath;
  if (options.expectedExisting !== null && fs.lstatSync(filePath).isSymbolicLink()) {
    targetPath = fs.realpathSync(filePath);
  }
  const dir = path.dirname(targetPath);

  if (options.expectedExisting !== null) {
    // Open read-write ('r+') first so the OS enforces write permission on the target file itself
    // rather than relying only on parent-directory rename authority.
    let fd: number | null = fs.openSync(targetPath, 'r+');
    const closeFd = () => {
      if (fd !== null) {
        fs.closeSync(fd);
        fd = null;
      }
    };
    const temp = path.join(dir, `.${path.basename(targetPath)}.glide-tmp-${randomUUID()}`);
    let tempCreated = false;
    try {
      const existingMode = fs.fstatSync(fd).mode & 0o777;
      const current = fs.readFileSync(fd, 'utf8');
      if (current !== options.expectedExisting) {
        throw new Error('File changed on disk while updating it; left unchanged to avoid overwriting concurrent edits.');
      }

      try {
        fs.writeFileSync(temp, content, { encoding: 'utf8', mode: 0o600 });
        tempCreated = true;
      } catch (stageErr: unknown) {
        const code = (stageErr as NodeJS.ErrnoException | null)?.code;
        // When the file itself is writable ('r+') but its parent directory disallows creating siblings,
        // update the existing descriptor in place rather than failing a write the operator is allowed to make.
        if (code && DIR_PERMISSION_CODES.has(code)) {
          writeAllToFd(fd, content);
          return;
        }
        throw stageErr;
      }

      if (process.platform !== 'win32') {
        fs.chmodSync(temp, existingMode);
      }
      closeFd();

      try {
        fs.renameSync(temp, targetPath);
        tempCreated = false;
      } catch (renameErr: unknown) {
        const code = (renameErr as NodeJS.ErrnoException | null)?.code;
        if (process.platform !== 'win32' && code && DIR_PERMISSION_CODES.has(code)) {
          try { fs.unlinkSync(temp); } catch {}
          tempCreated = false;
          fd = fs.openSync(targetPath, 'r+');
          if (fs.readFileSync(fd, 'utf8') !== options.expectedExisting) {
            throw new Error('File changed on disk while updating it; left unchanged to avoid overwriting concurrent edits.');
          }
          writeAllToFd(fd, content);
          return;
        }
        throw renameErr;
      }
      return;
    } finally {
      closeFd();
      if (tempCreated) {
        try { fs.unlinkSync(temp); } catch {}
      }
    }
  }

  fs.mkdirSync(dir, { recursive: true });
  const temp = path.join(dir, `.${path.basename(targetPath)}.glide-tmp-${randomUUID()}`);
  try {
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
