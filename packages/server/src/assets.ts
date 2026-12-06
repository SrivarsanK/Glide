import * as fs from 'fs';
import * as path from 'path';
import { randomBytes } from 'node:crypto';
import { ProjectPaths } from './project-paths.js';

const ALLOWED_ASSET_EXTS = new Set([
  '.png', '.jpg', '.jpeg', '.gif', '.webp', '.avif', '.ico', '.bmp',
  '.mp4', '.webm', '.ogg', '.mp3', '.wav', '.m4a',
  '.woff', '.woff2', '.ttf', '.otf',
]);

const MAX_ASSET_BYTES = 10 * 1024 * 1024;
const MAX_SVG_ASSET_BYTES = 512 * 1024;

function validateAssetName(fileName: string, allowSvg = false): { ext: string; stem: string } {
  if (!fileName || fileName === '.' || fileName === '..' || /[\\/:<>"|?*\0]/.test(fileName) || /[. ]$/.test(fileName)) {
    throw new Error('INVALID_PATH: Asset names must be plain filenames.');
  }
  const ext = path.extname(fileName).toLowerCase();
  const allowed = ALLOWED_ASSET_EXTS.has(ext) || (allowSvg && ext === '.svg');
  if (!allowed) {
    throw new Error(`INVALID_ASSET: Unsupported asset file type "${ext || '(none)'}". Upload an image, media, or font asset.`);
  }
  const stem = path.basename(fileName, ext).replace(/[^A-Za-z0-9._-]+/g, '-').replace(/^-+|-+$/g, '') || 'asset';
  return { ext, stem };
}

export function saveUploadedAsset(
  projectRoot: string,
  sourcePath: string,
  fileName: string
): string {
  validateAssetName(fileName);
  const paths = new ProjectPaths(projectRoot);
  const assetsDir = paths.resolve('public/assets', false);

  if (!fs.existsSync(assetsDir)) {
    fs.mkdirSync(assetsDir, { recursive: true });
  }

  const destPath = paths.resolve(path.join(assetsDir, fileName), false);
  // Never follow or overwrite an existing asset (including a hard link).
  fs.copyFileSync(sourcePath, destPath, fs.constants.COPYFILE_EXCL);

  // Return the URL-encoded relative web URL for preview rendering
  return `/assets/${encodeURIComponent(fileName)}`;
}

/** Save uploaded bytes (e.g. a pasted image or sanitized large SVG) under `public/assets/` without overwriting existing files. */
export function saveUploadedAssetBuffer(
  projectRoot: string,
  bytes: Uint8Array,
  fileName: string,
  options?: { allowSvg?: boolean }
): string {
  const { ext, stem } = validateAssetName(fileName, options?.allowSvg === true);
  const limit = ext === '.svg' ? MAX_SVG_ASSET_BYTES : MAX_ASSET_BYTES;
  if (!bytes.byteLength || bytes.byteLength > limit) {
    throw new Error(`INVALID_ASSET: Asset size must be between 1 byte and ${Math.round(limit / 1024)} KB.`);
  }
  const paths = new ProjectPaths(projectRoot);
  const assetsDir = paths.resolve('public/assets', false);
  if (!fs.existsSync(assetsDir)) {
    fs.mkdirSync(assetsDir, { recursive: true });
  }
  let targetName = `${stem}${ext}`;
  for (let attempt = 0; attempt < 5; attempt++) {
    const candidate = paths.resolve(path.join(assetsDir, targetName), false);
    try {
      fs.writeFileSync(candidate, bytes, { flag: 'wx' });
      return `/assets/${encodeURIComponent(targetName)}`;
    } catch (error: any) {
      if (error?.code !== 'EEXIST') throw error;
      targetName = `${stem}-${randomBytes(4).toString('hex')}${ext}`;
    }
  }
  throw new Error('INVALID_ASSET: Could not allocate a unique asset filename.');
}
