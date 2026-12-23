import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';

interface AtomicWriteOptions {
  /** Expected file content before replacement, or `null` when creating a new file without clobbering. */
  expectedExisting: string | null;
  /** Optional POSIX file mode for newly created files (omitted to respect process umask). */
  newFileMode?: number;
  /** When set, refuse to write if `filePath` (or any symlink target it resolves to) escapes this root directory. */
  containWithin?: string;
}

const LINK_UNSUPPORTED_CODES = new Set(['EPERM', 'ENOTSUP', 'EXDEV', 'ENOSYS', 'EOPNOTSUPP']);

function isInsideRoot(realRoot: string, candidate: string, allowEqual: boolean): boolean {
  const rel = path.relative(realRoot, candidate);
  if (rel === '') return allowEqual;
  return rel !== '..' && !rel.startsWith(`..${path.sep}`) && !path.isAbsolute(rel);
}

/**
 * Verify that `filePath` (following any symlinks on existing files or ancestor directories)
 * stays strictly within `containWithin`, returning the canonical target path.
 */
export function assertContainedPath(filePath: string, containWithin: string): string {
  const realRoot = fs.realpathSync.native(containWithin);
  const absolute = path.resolve(filePath);
  const label = path.basename(filePath);

  if (fs.existsSync(absolute)) {
    const realTarget = fs.realpathSync.native(absolute);
    if (!isInsideRoot(realRoot, realTarget, false)) {
      throw new Error(`Refusing to modify "${label}" because it resolves outside the project directory.`);
    }
    return realTarget;
  }

  if (fs.lstatSync(absolute, { throwIfNoEntry: false })?.isSymbolicLink()) {
    throw new Error(`Refusing to modify "${label}" because a symbolic link with no valid target exists at that path.`);
  }

  let parent = path.dirname(absolute);
  while (!fs.existsSync(parent)) {
    if (fs.lstatSync(parent, { throwIfNoEntry: false })?.isSymbolicLink()) {
      throw new Error(`Refusing to modify "${label}" because a parent symbolic link has no valid target.`);
    }
    const next = path.dirname(parent);
    if (next === parent) break;
    parent = next;
  }
  const realParent = fs.realpathSync.native(parent);
  if (!isInsideRoot(realRoot, realParent, true)) {
    throw new Error(`Refusing to modify "${label}" because its parent resolves outside the project directory.`);
  }
  const resolved = path.resolve(realParent, path.relative(parent, absolute));
  if (!isInsideRoot(realRoot, resolved, false)) {
    throw new Error(`Refusing to modify "${label}" because it resolves outside the project directory.`);
  }
  return resolved;
}

/** Write a file atomically via a sibling temp file, preserving symlinks, file write boundaries, and POSIX owner, group and mode. */
export function writeFileAtomic(filePath: string, content: string, options: AtomicWriteOptions): void {
  // When updating an existing symlink, target its resolved file so the symlink stays attached to the shared file.
  let targetPath = filePath;
  if (options.containWithin) {
    targetPath = assertContainedPath(filePath, options.containWithin);
  } else if (options.expectedExisting !== null && fs.lstatSync(filePath).isSymbolicLink()) {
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
      tempCreated = true;
      fs.writeFileSync(temp, content, { encoding: 'utf8', mode: 0o600 });
      if (process.platform !== 'win32') {
        // Keep the owner and group before widening the mode, or fail: the mode grants access to whoever they are.
        const staged = fs.statSync(temp);
        if (staged.uid !== openStat.uid || staged.gid !== openStat.gid) fs.chownSync(temp, openStat.uid, openStat.gid);
        fs.chmodSync(temp, existingMode);
      }

      if (options.containWithin && assertContainedPath(filePath, options.containWithin) !== targetPath) {
        throw new Error('File changed on disk while updating it; left unchanged to avoid overwriting concurrent edits.');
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
  if (options.containWithin && assertContainedPath(filePath, options.containWithin) !== targetPath) {
    throw new Error('File appeared on disk while creating it; left unchanged to avoid overwriting concurrent edits.');
  }
  const temp = path.join(dir, `.${path.basename(targetPath)}.glide-tmp-${randomUUID()}`);
  try {
    const writeOptions: fs.WriteFileOptions = options.newFileMode !== undefined
      ? { encoding: 'utf8', mode: options.newFileMode }
      : 'utf8';
    fs.writeFileSync(temp, content, writeOptions);
    if (options.newFileMode !== undefined && process.platform !== 'win32') {
      fs.chmodSync(temp, options.newFileMode);
    }
    if (options.containWithin && assertContainedPath(filePath, options.containWithin) !== targetPath) {
      throw new Error('File appeared on disk while creating it; left unchanged to avoid overwriting concurrent edits.');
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
