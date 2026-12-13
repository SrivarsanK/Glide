import * as fs from 'fs';
import * as path from 'path';
import { randomBytes } from 'node:crypto';
import { isIgnoredWatchPath } from '@srivarsank/core';
import { ProjectPaths } from './project-paths.js';

export type AssetCategory = 'image' | 'icon' | 'video' | 'audio' | 'font';

export interface ProjectAsset {
  /** Project-relative path using forward slashes (e.g. `public/assets/hero.png`). */
  relPath: string;
  /** Basename of the asset file. */
  name: string;
  /** Lowercase file extension including the dot. */
  ext: string;
  category: AssetCategory;
  sizeBytes: number;
  width?: number;
  height?: number;
  /** Public web URL (e.g. `/assets/hero.png`) for static-dir assets, or project-relative path for `src/assets/`. */
  webUrl: string;
  /** Authenticated/origin-checked editor thumbnail endpoint. */
  previewUrl: string;
  /** Source root bucket (`public`, `static`, or `src/assets`). */
  directory: 'public' | 'static' | 'src/assets';
  /** True when the asset can be placed directly as `<img src="/..." />`. */
  insertable: boolean;
  /** Project-relative source/stylesheet paths that reference this asset. */
  usedIn: string[];
}

const ALLOWED_ASSET_EXTS = new Set([
  '.png', '.jpg', '.jpeg', '.gif', '.webp', '.avif', '.ico', '.bmp',
  '.mp4', '.webm', '.ogg', '.mp3', '.wav', '.m4a',
  '.woff', '.woff2', '.ttf', '.otf',
]);

const BROWSABLE_ASSET_EXTS = new Set([...ALLOWED_ASSET_EXTS, '.svg']);

const ASSET_MIME_TYPES: Record<string, string> = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.avif': 'image/avif',
  '.ico': 'image/x-icon',
  '.bmp': 'image/bmp',
  '.svg': 'image/svg+xml',
  '.mp4': 'video/mp4',
  '.webm': 'video/webm',
  '.ogg': 'video/ogg',
  '.mp3': 'audio/mpeg',
  '.wav': 'audio/wav',
  '.m4a': 'audio/mp4',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
  '.otf': 'font/otf',
};

const SOURCE_SEARCH_EXTS = new Set([
  '.tsx', '.jsx', '.ts', '.js', '.mjs', '.cjs',
  '.vue', '.svelte', '.astro', '.html', '.htm',
  '.css', '.scss', '.less', '.mdx',
]);

const MAX_ASSET_BYTES = 10 * 1024 * 1024;
const MAX_SVG_ASSET_BYTES = 512 * 1024;
const MAX_LISTED_ASSETS = 500;
const MAX_SCANNED_SOURCES = 1000;
const MAX_SOURCE_SCAN_BYTES = 512 * 1024;
const DIMENSION_HEADER_BYTES = 64 * 1024;

function assetCategoryOf(ext: string): AssetCategory {
  if (ext === '.svg' || ext === '.ico') return 'icon';
  if (ext === '.mp4' || ext === '.webm' || ext === '.ogg') return 'video';
  if (ext === '.mp3' || ext === '.wav' || ext === '.m4a') return 'audio';
  if (ext === '.woff' || ext === '.woff2' || ext === '.ttf' || ext === '.otf') return 'font';
  return 'image';
}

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

/** Zero-dependency header parser for PNG, GIF, JPEG, WebP, BMP, and SVG dimensions. */
export function readImageDimensions(bytes: Uint8Array, ext: string): { width: number; height: number } | undefined {
  const buf = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const valid = (w: number, h: number) =>
    Number.isFinite(w) && Number.isFinite(h) && w > 0 && h > 0 && w <= 65535 && h <= 65535
      ? { width: Math.round(w), height: Math.round(h) }
      : undefined;

  const lower = ext.toLowerCase();
  try {
    if (lower === '.png') {
      if (buf.length >= 24 && buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47
        && buf.toString('ascii', 12, 16) === 'IHDR') {
        return valid(buf.readUInt32BE(16), buf.readUInt32BE(20));
      }
      return undefined;
    }

    if (lower === '.gif') {
      if (buf.length >= 10) {
        const sig = buf.toString('ascii', 0, 6);
        if (sig === 'GIF87a' || sig === 'GIF89a') {
          return valid(buf.readUInt16LE(6), buf.readUInt16LE(8));
        }
      }
      return undefined;
    }

    if (lower === '.bmp') {
      if (buf.length >= 26 && buf[0] === 0x42 && buf[1] === 0x4d) {
        return valid(buf.readInt32LE(18), Math.abs(buf.readInt32LE(22)));
      }
      return undefined;
    }

    if (lower === '.jpg' || lower === '.jpeg') {
      if (buf.length < 4 || buf[0] !== 0xff || buf[1] !== 0xd8) return undefined;
      let offset = 2;
      while (offset + 4 <= buf.length) {
        while (offset < buf.length && buf[offset] !== 0xff) offset++;
        while (offset < buf.length && buf[offset] === 0xff) offset++;
        if (offset >= buf.length) break;
        const marker = buf[offset++];
        if (marker === 0xd8 || marker === 0xd9 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) continue;
        if (offset + 2 > buf.length) break;
        const segLen = buf.readUInt16BE(offset);
        if (segLen < 2 || offset + segLen > buf.length) break;
        const isSof = (marker >= 0xc0 && marker <= 0xc3) || (marker >= 0xc5 && marker <= 0xc7)
          || (marker >= 0xc9 && marker <= 0xcb) || (marker >= 0xcd && marker <= 0xcf);
        if (isSof && segLen >= 7) {
          const height = buf.readUInt16BE(offset + 3);
          const width = buf.readUInt16BE(offset + 5);
          return valid(width, height);
        }
        offset += segLen;
      }
      return undefined;
    }

    if (lower === '.webp') {
      if (buf.length < 30 || buf.toString('ascii', 0, 4) !== 'RIFF' || buf.toString('ascii', 8, 12) !== 'WEBP') {
        return undefined;
      }
      const chunk = buf.toString('ascii', 12, 16);
      if (chunk === 'VP8 ' && buf[23] === 0x9d && buf[24] === 0x01 && buf[25] === 0x2a) {
        return valid(buf.readUInt16LE(26) & 0x3fff, buf.readUInt16LE(28) & 0x3fff);
      }
      if (chunk === 'VP8L' && buf[20] === 0x2f) {
        const bits = buf.readUInt32LE(21);
        return valid((bits & 0x3fff) + 1, ((bits >> 14) & 0x3fff) + 1);
      }
      if (chunk === 'VP8X') {
        const width = (buf[24] | (buf[25] << 8) | (buf[26] << 16)) + 1;
        const height = (buf[27] | (buf[28] << 8) | (buf[29] << 16)) + 1;
        return valid(width, height);
      }
      return undefined;
    }

    if (lower === '.svg') {
      const head = buf.subarray(0, 8192).toString('utf8');
      const tagMatch = /<svg\b([^>]*)>/i.exec(head);
      if (!tagMatch) return undefined;
      const attrs = tagMatch[1];
      const wMatch = /\bwidth\s*=\s*["']\s*([0-9]+(?:\.[0-9]+)?)(?:px)?\s*["']/i.exec(attrs);
      const hMatch = /\bheight\s*=\s*["']\s*([0-9]+(?:\.[0-9]+)?)(?:px)?\s*["']/i.exec(attrs);
      if (wMatch && hMatch) return valid(Number(wMatch[1]), Number(hMatch[1]));
      const vbMatch = /\bviewBox\s*=\s*["']\s*[-+]?[0-9.]+[\s,]+[-+]?[0-9.]+[\s,]+([0-9.]+)[\s,]+([0-9.]+)\s*["']/i.exec(attrs);
      if (vbMatch) return valid(Number(vbMatch[1]), Number(vbMatch[2]));
      return undefined;
    }

    if (lower === '.ico') {
      if (buf.length < 6) return undefined;
      if (buf[0] !== 0x00 || buf[1] !== 0x00) return undefined;
      if (buf.readUInt16LE(2) !== 1) return undefined;
      const count = buf.readUInt16LE(4);
      if (count < 1) return undefined;

      let best: { width: number; height: number } | undefined;

      for (let i = 0; i < count; i++) {
        const entryOffset = 6 + i * 16;
        if (entryOffset + 16 > buf.length) break;

        const widthByte = buf[entryOffset];
        const heightByte = buf[entryOffset + 1];

        const width = widthByte === 0 ? 256 : widthByte;
        const height = heightByte === 0 ? 256 : heightByte;

        const result = valid(width, height);
        if (result) {
          if (
            !best ||
            result.width > best.width ||
            (result.width === best.width && result.height > best.height)
          ) {
            best = result;
          }
        }
      }

      return best;
    }

    if (lower === '.avif') {
      if (buf.length < 8) return undefined;

      let ftypMajorBrand: string | undefined;
      let ftypCompatibleBrands: string[] = [];
      let foundFtyp = false;

      let pos = 0;
      while (pos + 8 <= buf.length && !foundFtyp) {
        if (pos + 8 > buf.length) break;
        const size = buf.readUInt32BE(pos);
        const type = buf.toString('ascii', pos + 4, pos + 8);

        if (type === 'ftyp') {
          if (pos + 12 > buf.length) {
            pos++;
            continue;
          }
          ftypMajorBrand = buf.toString('ascii', pos + 8, pos + 12);
          let compOffset = pos + 16;
          while (compOffset + 4 <= buf.length) {
            const brand = buf.toString('ascii', compOffset, compOffset + 4);
            ftypCompatibleBrands.push(brand);
            compOffset += 4;
          }
          foundFtyp = true;
        }

        if (size === 0) {
          break;
        }
        if (size === 1) {
          if (pos + 16 > buf.length) break;
          const extendedSize = buf.readUInt32BE(pos + 8) * 4294967296 + buf.readUInt32BE(pos + 12);
          if (extendedSize === 0) break;
          pos += extendedSize;
          continue;
        }
        pos += size;
      }

      if (!foundFtyp) return undefined;
      if (!['avif', 'avis', 'mif1'].includes(ftypMajorBrand!)) return undefined;

      // Walk boxes: meta -> iprp -> ipco -> ispe
      let foundDims = false;
      let dimsWidth: number | undefined;
      let dimsHeight: number | undefined;

      pos = 0;
      while (pos + 8 <= buf.length && !foundDims) {
        if (pos + 8 > buf.length) break;
        const size = buf.readUInt32BE(pos);
        const type = buf.toString('ascii', pos + 4, pos + 8);

        if (type === 'ispe') {
          if (pos + 16 <= buf.length) {
            dimsWidth = buf.readUInt32BE(pos + 8);
            dimsHeight = buf.readUInt32BE(pos + 12);
          }
          foundDims = true;
          break;
        }

        if (type === 'meta') {
          // Skip 4-byte full-box version/flags header
          // Box header is 8 bytes (size + type), then 4 bytes version/flags
          const metaInnerStart = pos + 12;

          // Walk inside meta looking for iprp
          let innerPos = metaInnerStart;
          while (innerPos + 8 <= buf.length && !foundDims) {
            if (innerPos + 8 > buf.length) break;
            const innerSize = buf.readUInt32BE(innerPos);
            const innerType = buf.toString('ascii', innerPos + 4, innerPos + 8);

            if (innerType === 'iprp') {
              // Walk iprp payload looking for ipco
              let iprpPos = innerPos + 8;
              while (iprpPos + 8 <= buf.length && !foundDims) {
                if (iprpPos + 8 > buf.length) break;
                const iprpBoxSize = buf.readUInt32BE(iprpPos);
                const iprpBoxType = buf.toString('ascii', iprpPos + 4, iprpPos + 8);

                if (iprpBoxType === 'ipco') {
                  // Walk ipco payload looking for ispe
                  let ipcoPos = iprpPos + 8;
                  while (ipcoPos + 8 <= buf.length && !foundDims) {
                    if (ipcoPos + 8 > buf.length) break;
                    const ipcoBoxSize = buf.readUInt32BE(ipcoPos);
                    const ipcoBoxType = buf.toString('ascii', ipcoPos + 4, ipcoPos + 8);

                    if (ipcoBoxType === 'ispe') {
                      // ispe: width at offset +12 from box start, height at offset +16 from box start
                      // (after the 8-byte header: 4 size + 4 type + 4 version/flags)
                      if (ipcoPos + 20 <= buf.length) {
                        dimsWidth = buf.readUInt32BE(ipcoPos + 12);
                        dimsHeight = buf.readUInt32BE(ipcoPos + 16);
                      }
                      foundDims = true;
                    }

                    if (ipcoBoxSize === 0) break;
                    if (ipcoBoxSize === 1) {
                      if (ipcoPos + 16 > buf.length) break;
                      const ipcoHigh = buf.readUInt32BE(ipcoPos + 8);
                      const ipcoLow = buf.readUInt32BE(ipcoPos + 12);
                      const ipcoSize64 = ipcoHigh * 4294967296 + ipcoLow;
                      if (ipcoSize64 === 0) break;
                      ipcoPos += ipcoSize64;
                      continue;
                    }
                    ipcoPos += ipcoBoxSize;
                  }
                }

                if (iprpBoxSize === 0) break;
                if (iprpBoxSize === 1) {
                  if (iprpPos + 16 > buf.length) break;
                  const iprpHigh = buf.readUInt32BE(iprpPos + 8);
                  const iprpLow = buf.readUInt32BE(iprpPos + 12);
                  const iprpSize64 = iprpHigh * 4294967296 + iprpLow;
                  if (iprpSize64 === 0) break;
                  iprpPos += iprpSize64;
                  continue;
                }
                iprpPos += iprpBoxSize;
              }
            }

            if (innerSize === 0) break;
            if (innerSize === 1) {
              if (innerPos + 16 > buf.length) break;
              const innerExtendedSize = buf.readUInt32BE(innerPos + 8) * 4294967296 + buf.readUInt32BE(innerPos + 12);
              if (innerExtendedSize === 0) break;
              innerPos += innerExtendedSize;
              continue;
            }
            innerPos += innerSize;
          }
        }

        if (size === 0) break;
        if (size === 1) {
          if (pos + 16 > buf.length) break;
          const extendedSize = buf.readUInt32BE(pos + 8) * 4294967296 + buf.readUInt32BE(pos + 12);
          if (extendedSize === 0) break;
          pos += extendedSize;
          continue;
        }
        pos += size;
      }

      if (foundDims && dimsWidth !== undefined && dimsHeight !== undefined) {
        return valid(dimsWidth, dimsHeight);
      }
      return undefined;
    }
  } catch {
    return undefined;
  }
  return undefined;
}

function readHeaderSlice(filePath: string, maxBytes: number): Buffer {
  const fd = fs.openSync(filePath, 'r');
  try {
    const buf = Buffer.allocUnsafe(maxBytes);
    const read = fs.readSync(fd, buf, 0, maxBytes, 0);
    return buf.subarray(0, read);
  } finally {
    fs.closeSync(fd);
  }
}

function collectSourceSearchFiles(root: string): string[] {
  const found: string[] = [];
  const walk = (dir: string, depth: number) => {
    if (depth > 8 || found.length >= MAX_SCANNED_SOURCES) return;
    let entries: fs.Dirent[];
    try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
    for (const entry of entries) {
      if (found.length >= MAX_SCANNED_SOURCES) return;
      if (entry.isSymbolicLink()) continue;
      const full = path.join(dir, entry.name);
      if (isIgnoredWatchPath(root, full)) continue;
      if (entry.isDirectory()) {
        if (entry.name.startsWith('.') || entry.name === 'public' || entry.name === 'static') continue;
        walk(full, depth + 1);
      } else if (entry.isFile() && SOURCE_SEARCH_EXTS.has(path.extname(entry.name).toLowerCase())) {
        found.push(full);
      }
    }
  };
  walk(root, 0);
  return found;
}

/** List browsable project assets under `public/`, `static/`, and `src/assets/` with sizes, dimensions, and `"Used in"` references. */
export function listProjectAssets(projectRoot: string): ProjectAsset[] {
  const paths = new ProjectPaths(projectRoot);
  const root = paths.root;
  const buckets: Array<{ dir: 'public' | 'static' | 'src/assets'; staticRoot: boolean }> = [
    { dir: 'public', staticRoot: true },
    { dir: 'static', staticRoot: true },
    { dir: 'src/assets', staticRoot: false },
  ];

  const assets: ProjectAsset[] = [];

  for (const bucket of buckets) {
    const absBucket = path.join(root, bucket.dir);
    if (!fs.existsSync(absBucket)) continue;
    let canonicalBucket: string;
    try { canonicalBucket = paths.resolve(bucket.dir, true); } catch { continue; }
    if (!fs.statSync(canonicalBucket).isDirectory()) continue;

    const walk = (dir: string, depth: number) => {
      if (depth > 8 || assets.length >= MAX_LISTED_ASSETS) return;
      let entries: fs.Dirent[];
      try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
      for (const entry of entries) {
        if (assets.length >= MAX_LISTED_ASSETS) return;
        if (entry.isSymbolicLink()) continue;
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) {
          if (entry.name.startsWith('.') || entry.name === 'node_modules') continue;
          walk(full, depth + 1);
          continue;
        }
        if (!entry.isFile()) continue;
        const ext = path.extname(entry.name).toLowerCase();
        if (!BROWSABLE_ASSET_EXTS.has(ext)) continue;

        let canonical: string;
        try { canonical = paths.resolve(full, true); } catch { continue; }
        let stat: fs.Stats;
        try { stat = fs.statSync(canonical); } catch { continue; }
        if (!stat.isFile() || stat.nlink > 1) continue;

        const relPath = path.relative(root, canonical).split(path.sep).join('/');
        const relInsideBucket = path.relative(canonicalBucket, canonical).split(path.sep).join('/');
        const category = assetCategoryOf(ext);
        let dims: { width: number; height: number } | undefined;
        if ((category === 'image' || category === 'icon') && stat.size > 0) {
          try {
            dims = readImageDimensions(readHeaderSlice(canonical, Math.min(stat.size, DIMENSION_HEADER_BYTES)), ext);
          } catch { /* ignore unreadable header */ }
        }
        const webUrl = bucket.staticRoot
          ? '/' + relInsideBucket.split('/').map(encodeURIComponent).join('/')
          : relPath;
        const insertable = bucket.staticRoot && (category === 'image' || category === 'icon');

        assets.push({
          relPath,
          name: entry.name,
          ext,
          category,
          sizeBytes: stat.size,
          ...(dims ? { width: dims.width, height: dims.height } : {}),
          webUrl,
          previewUrl: `/__glide/project-asset?path=${encodeURIComponent(relPath)}`,
          directory: bucket.dir,
          insertable,
          usedIn: [],
        });
      }
    };
    walk(canonicalBucket, 0);
  }

  if (assets.length > 0) {
    // Build needle variants for each asset and scan source files once with path-boundary checks.
    const isPathChar = (ch: string | undefined) => !!ch && /[A-Za-z0-9._-]/.test(ch);
    const hasPathMatch = (text: string, needle: string, leadingSlash: boolean): boolean => {
      let from = 0;
      while (true) {
        const idx = text.indexOf(needle, from);
        if (idx === -1) return false;
        const before = idx > 0 ? text[idx - 1] : undefined;
        const after = idx + needle.length < text.length ? text[idx + needle.length] : undefined;
        const okBefore = leadingSlash ? !isPathChar(before) && before !== '/' : !isPathChar(before);
        const okAfter = !isPathChar(after) && after !== '/';
        if (okBefore && okAfter) return true;
        from = idx + 1;
      }
    };

    const needles = assets.map(asset => {
      const items: Array<{ needle: string; leadingSlash: boolean }> = [{ needle: asset.relPath, leadingSlash: false }];
      const seen = new Set<string>([asset.relPath]);
      const add = (needle: string, leadingSlash: boolean) => {
        if (!needle || seen.has(needle)) return;
        seen.add(needle);
        items.push({ needle, leadingSlash });
      };
      if (asset.directory === 'public' || asset.directory === 'static') {
        const rawUrl = '/' + asset.relPath.slice(asset.directory.length + 1);
        add(rawUrl, true);
        add(asset.webUrl, true);
      } else if (asset.relPath.startsWith('src/')) {
        add(asset.relPath.slice('src/'.length), false);
      }
      return items;
    });

    const sourceFiles = collectSourceSearchFiles(root);
    for (const file of sourceFiles) {
      let stat: fs.Stats;
      try { stat = fs.statSync(file); } catch { continue; }
      if (!stat.isFile() || stat.size === 0 || stat.size > MAX_SOURCE_SCAN_BYTES) continue;
      let text: string;
      try { text = fs.readFileSync(file, 'utf8'); } catch { continue; }
      const relSource = path.relative(root, file).split(path.sep).join('/');
      for (let i = 0; i < assets.length; i++) {
        if (assets[i].usedIn.length >= 25) continue;
        if (needles[i].some(item => hasPathMatch(text, item.needle, item.leadingSlash))) {
          assets[i].usedIn.push(relSource);
        }
      }
    }
    for (const asset of assets) {
      asset.usedIn.sort();
    }
  }

  const categoryRank: Record<AssetCategory, number> = { image: 0, icon: 1, video: 2, audio: 3, font: 4 };
  assets.sort((a, b) => (categoryRank[a.category] - categoryRank[b.category]) || a.relPath.localeCompare(b.relPath));
  return assets;
}

/** Read a validated project asset strictly inside `public/`, `static/`, or `src/assets/` for editor previews. */
export function readProjectAsset(
  projectRoot: string,
  relPath: string,
): { body: Buffer; contentType: string; isSvg: boolean } | null {
  if (typeof relPath !== 'string' || !relPath) return null;
  const cleaned = relPath.replace(/\\/g, '/').replace(/^\/+/, '');
  const inAllowedRoot = cleaned.startsWith('public/') || cleaned.startsWith('static/') || cleaned.startsWith('src/assets/');
  if (!inAllowedRoot) return null;

  const paths = new ProjectPaths(projectRoot);
  let canonical: string;
  try {
    canonical = paths.resolve(cleaned, true);
  } catch {
    return null;
  }
  const canonicalRel = path.relative(paths.root, canonical).split(path.sep).join('/');
  if (!canonicalRel.startsWith('public/') && !canonicalRel.startsWith('static/') && !canonicalRel.startsWith('src/assets/')) {
    return null;
  }
  const ext = path.extname(canonical).toLowerCase();
  if (!BROWSABLE_ASSET_EXTS.has(ext)) return null;
  const stat = fs.statSync(canonical);
  if (!stat.isFile() || stat.nlink > 1 || stat.size > MAX_ASSET_BYTES) return null;

  return {
    body: fs.readFileSync(canonical),
    contentType: ASSET_MIME_TYPES[ext] || 'application/octet-stream',
    isSvg: ext === '.svg',
  };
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
