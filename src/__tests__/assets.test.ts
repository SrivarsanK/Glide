import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { afterEach, describe, expect, test } from 'vitest';
import { listProjectAssets, readImageDimensions, readProjectAsset } from '@srivarsank/server';

const tempRoots: string[] = [];
afterEach(() => {
  while (tempRoots.length) {
    fs.rmSync(tempRoots.pop()!, { recursive: true, force: true });
  }
});

function makePngHeader(width: number, height: number): Buffer {
  const buf = Buffer.alloc(24);
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(buf, 0);
  buf.writeUInt32BE(13, 8);
  buf.write('IHDR', 12, 'ascii');
  buf.writeUInt32BE(width, 16);
  buf.writeUInt32BE(height, 20);
  return buf;
}

function makeGifHeader(width: number, height: number): Buffer {
  const buf = Buffer.alloc(10);
  buf.write('GIF89a', 0, 'ascii');
  buf.writeUInt16LE(width, 6);
  buf.writeUInt16LE(height, 8);
  return buf;
}

function makeJpegHeader(width: number, height: number): Buffer {
  // SOI + APP0 (4 bytes) + SOF0 (11 bytes)
  const buf = Buffer.alloc(2 + 6 + 11);
  buf[0] = 0xff; buf[1] = 0xd8;
  buf[2] = 0xff; buf[3] = 0xe0; buf.writeUInt16BE(4, 4);
  buf[8] = 0xff; buf[9] = 0xc0; buf.writeUInt16BE(9, 10);
  buf[12] = 8;
  buf.writeUInt16BE(height, 13);
  buf.writeUInt16BE(width, 15);
  return buf;
}

function makeWebpVp8xHeader(width: number, height: number): Buffer {
  const buf = Buffer.alloc(30);
  buf.write('RIFF', 0, 'ascii');
  buf.writeUInt32LE(22, 4);
  buf.write('WEBP', 8, 'ascii');
  buf.write('VP8X', 12, 'ascii');
  buf.writeUInt32LE(10, 16);
  const w = width - 1;
  const h = height - 1;
  buf[24] = w & 0xff; buf[25] = (w >> 8) & 0xff; buf[26] = (w >> 16) & 0xff;
  buf[27] = h & 0xff; buf[28] = (h >> 8) & 0xff; buf[29] = (h >> 16) & 0xff;
  return buf;
}

describe('E5 asset discovery, dimensions, and preview safety', () => {
  test('readImageDimensions parses PNG, GIF, JPEG, WebP, BMP, and SVG headers safely', () => {
    expect(readImageDimensions(makePngHeader(1200, 630), '.png')).toEqual({ width: 1200, height: 630 });
    expect(readImageDimensions(makeGifHeader(320, 240), '.gif')).toEqual({ width: 320, height: 240 });
    expect(readImageDimensions(makeJpegHeader(1920, 1080), '.jpg')).toEqual({ width: 1920, height: 1080 });
    expect(readImageDimensions(makeWebpVp8xHeader(800, 450), '.webp')).toEqual({ width: 800, height: 450 });

    const bmp = Buffer.alloc(26);
    bmp.write('BM', 0, 'ascii');
    bmp.writeInt32LE(64, 18);
    bmp.writeInt32LE(-32, 22);
    expect(readImageDimensions(bmp, '.bmp')).toEqual({ width: 64, height: 32 });

    expect(readImageDimensions(Buffer.from('<svg viewBox="0 0 24 48"></svg>'), '.svg')).toEqual({ width: 24, height: 48 });
    expect(readImageDimensions(Buffer.from('<svg width="96px" height="48px"></svg>'), '.svg')).toEqual({ width: 96, height: 48 });

    // Truncated / garbage inputs return undefined without throwing
    expect(readImageDimensions(Buffer.from([0x00, 0x01]), '.png')).toBeUndefined();
    expect(readImageDimensions(Buffer.from([0xff, 0xd8, 0xff, 0xc0, 0x00, 0x00]), '.jpg')).toBeUndefined();
  });

  test('listProjectAssets scans public/, static/, and src/assets/ and computes Used In references', () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'glide-e5-list-'));
    tempRoots.push(root);
    fs.mkdirSync(path.join(root, 'public', 'assets'), { recursive: true });
    fs.mkdirSync(path.join(root, 'static'), { recursive: true });
    fs.mkdirSync(path.join(root, 'src', 'assets'), { recursive: true });
    fs.mkdirSync(path.join(root, 'src', 'components'), { recursive: true });

    fs.writeFileSync(path.join(root, 'public', 'assets', 'hero.png'), makePngHeader(640, 360));
    fs.writeFileSync(path.join(root, 'public', 'logo.svg'), '<svg viewBox="0 0 32 32"><circle cx="16" cy="16" r="10"/></svg>');
    fs.writeFileSync(path.join(root, 'public', 'promo.mp4'), Buffer.from('fake-mp4-bytes'));
    fs.writeFileSync(path.join(root, 'public', 'inter.woff2'), Buffer.from('wOF2fake'));
    fs.writeFileSync(path.join(root, 'static', 'banner.gif'), makeGifHeader(100, 50));
    fs.writeFileSync(path.join(root, 'src', 'assets', 'badge.svg'), '<svg width="20" height="20"></svg>');
    fs.writeFileSync(path.join(root, 'public', 'notes.txt'), 'not an asset');

    fs.writeFileSync(
      path.join(root, 'src', 'components', 'Hero.tsx'),
      'import badge from "../assets/badge.svg";\nexport function Hero() { return <img src="/assets/hero.png" alt="Hero" />; }\n',
    );
    fs.writeFileSync(
      path.join(root, 'src', 'styles.css'),
      '@font-face { src: url("/inter.woff2"); }\n',
    );

    const assets = listProjectAssets(root);
    const byPath = new Map(assets.map(a => [a.relPath, a]));
    expect(byPath.has('public/notes.txt')).toBe(false);

    const hero = byPath.get('public/assets/hero.png')!;
    expect(hero.category).toBe('image');
    expect(hero.width).toBe(640);
    expect(hero.height).toBe(360);
    expect(hero.webUrl).toBe('/assets/hero.png');
    expect(hero.insertable).toBe(true);
    expect(hero.usedIn).toEqual(['src/components/Hero.tsx']);

    const logo = byPath.get('public/logo.svg')!;
    expect(logo.category).toBe('icon');
    expect(logo.width).toBe(32);
    expect(logo.usedIn).toEqual([]);

    const font = byPath.get('public/inter.woff2')!;
    expect(font.category).toBe('font');
    expect(font.insertable).toBe(false);
    expect(font.usedIn).toEqual(['src/styles.css']);

    const video = byPath.get('public/promo.mp4')!;
    expect(video.category).toBe('video');
    expect(video.insertable).toBe(false);

    const banner = byPath.get('static/banner.gif')!;
    expect(banner.webUrl).toBe('/banner.gif');
    expect(banner.insertable).toBe(true);

    const badge = byPath.get('src/assets/badge.svg')!;
    expect(badge.directory).toBe('src/assets');
    expect(badge.insertable).toBe(false);
    expect(badge.usedIn).toEqual(['src/components/Hero.tsx']);
  });

  test('readProjectAsset serves allowed assets only and refuses traversal or source files', () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'glide-e5-read-'));
    tempRoots.push(root);
    fs.mkdirSync(path.join(root, 'public'), { recursive: true });
    fs.mkdirSync(path.join(root, 'src'), { recursive: true });
    fs.writeFileSync(path.join(root, 'public', 'icon.svg'), '<svg/>');
    fs.writeFileSync(path.join(root, 'src', 'secret.ts'), 'export const KEY = 1;');
    fs.writeFileSync(path.join(root, '.env'), 'SECRET=1');

    const ok = readProjectAsset(root, 'public/icon.svg');
    expect(ok).not.toBeNull();
    expect(ok!.contentType).toBe('image/svg+xml');
    expect(ok!.isSvg).toBe(true);

    expect(readProjectAsset(root, 'src/secret.ts')).toBeNull();
    expect(readProjectAsset(root, '.env')).toBeNull();
    expect(readProjectAsset(root, 'public/../.env')).toBeNull();
  });
});
