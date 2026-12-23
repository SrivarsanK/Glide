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
      const openStat = fs.fstatSync(fd);
      const existingMode = openStat.mode & 0o777;
      const current = fs.readFileSync(fd, 'utf8');
      if (current !== options.expectedExisting) {
        throw new Error('File changed on disk while updating it; left unchanged to avoid overwriting concurrent edits.');
      }

      // Always stage in a 0600 sibling file and fail closed if the parent directory disallows atomic replacement,
      // so the existing file is never truncated or partially rewritten on error.
      fs.writeFileSync(temp, content, { encoding: 'utf8', mode: 0o600 });
      tempCreated = true;
      if (process.platform !== 'win32') {
        fs.chmodSync(temp, existingMode);
      }

      const latestStat = fs.statSync(targetPath);
      if (latestStat.ino !== openStat.ino || latestStat.dev !== openStat.dev || latestStat.mtimeMs !== openStat.mtimeMs || latestStat.size !== openStat.size) {
        throw new Error('File changed on disk while updating it; left unchanged to avoid overwriting concurrent edits.');
      }

      // Windows blocks renaming over an open handle; POSIX keeps fd open until finally.
      if (process.platform === 'win32') {
        closeFd();
      }
      fs.renameSync(temp, targetPath);
      tempCreated = false;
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
