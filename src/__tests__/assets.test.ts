import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import vm from 'node:vm';
import { parse } from '@babel/parser';
import { afterEach, describe, expect, test, vi } from 'vitest';
import WebSocket from 'ws';
import { DEFAULT_CONFIG } from '@srivarsank/core';
import { getEditorHTML } from '../../packages/overlay/src/editor-html.js';
import { GlideServer, listProjectAssets, readImageDimensions, readProjectAsset, saveUploadedAsset } from '@srivarsank/server';
import { contentDigest } from '../../packages/server/src/mutation-service.js';

const tempRoots: string[] = [];
afterEach(() => {
  while (tempRoots.length) {
    fs.rmSync(tempRoots.pop()!, { recursive: true, force: true });
  }
});

function saveFixture() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'glide-assets-'));
  tempRoots.push(root);
  const project = path.join(root, 'project');
  const source = path.join(root, 'photo.png');
  fs.mkdirSync(project);
  fs.writeFileSync(source, 'image bytes');
  return { root, project, source };
}

test('copies an asset into the project and preserves existing uploads', () => {
  const f = saveFixture();
  expect(saveUploadedAsset(f.project, f.source, 'logo.png')).toBe('/assets/logo.png');
  const destination = path.join(f.project, 'public/assets/logo.png');
  expect(fs.readFileSync(destination, 'utf8')).toBe('image bytes');
  fs.writeFileSync(f.source, 'new bytes');
  expect(() => saveUploadedAsset(f.project, f.source, 'logo.png')).toThrow();
  expect(fs.readFileSync(destination, 'utf8')).toBe('image bytes');
});

test('rejects filename traversal and a public directory linked outside the project', () => {
  const f = saveFixture();
  for (const name of ['../escape.tsx', '..\\escape.tsx', '/escape.tsx', 'logo.png:stream', 'logo.png.']) {
    expect(() => saveUploadedAsset(f.project, f.source, name)).toThrow('INVALID_PATH');
  }
  fs.symlinkSync(f.root, path.join(f.project, 'public'), process.platform === 'win32' ? 'junction' : 'dir');
  expect(() => saveUploadedAsset(f.project, f.source, 'logo.png')).toThrow('INVALID_PATH');
  expect(fs.existsSync(path.join(f.root, 'assets'))).toBe(false);
});

test('rejects scriptable/executable extensions and URL-encodes asset URLs', () => {
  const f = saveFixture();
  for (const name of ['evil.html', 'icon.svg', 'payload.js', 'mod.mjs', 'noext']) {
    expect(() => saveUploadedAsset(f.project, f.source, name)).toThrow('INVALID_ASSET');
  }
  expect(saveUploadedAsset(f.project, f.source, 'hero #1.png')).toBe('/assets/hero%20%231.png');
  expect(fs.existsSync(path.join(f.project, 'public/assets/hero #1.png'))).toBe(true);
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

function makeIcoHeader(width: number, height: number, count: number = 1): Buffer {
  const buf = Buffer.alloc(6 + count * 16);
  // ICONDIR: reserved (2), type (2), count (2)
  buf.writeUInt16LE(0, 0); // reserved
  buf.writeUInt16LE(1, 2); // type 1
  buf.writeUInt16LE(count, 4); // image count

  for (let i = 0; i < count; i++) {
    const entryOffset = 6 + i * 16;
    // ICONDIRENTRY: width, height, color count, reserved, planes, bits, image size, offset
    buf[entryOffset] = width === 256 ? 0 : width <= 255 ? width : 255;
    buf[entryOffset + 1] = height === 256 ? 0 : height <= 255 ? height : 255;
    buf.writeUInt8(0, entryOffset + 2); // color count
    buf.writeUInt8(0, entryOffset + 3); // reserved
    buf.writeUInt16BE(1, entryOffset + 4); // planes
    buf.writeUInt16BE(8, entryOffset + 6); // bits per pixel
    buf.writeUInt32BE(0, entryOffset + 8); // image size
    buf.writeUInt32BE(0, entryOffset + 12); // offset
  }
  return buf;
}

function makeBox(type: string, payload: Buffer): Buffer {
  const buf = Buffer.alloc(8 + payload.length);
  buf.writeUInt32BE(buf.length, 0);
  buf.write(type, 4, 'ascii');
  payload.copy(buf, 8);
  return buf;
}

function makeFtypBox(major: string, compatible: string[], extended = false): Buffer {
  const payload = Buffer.alloc(8 + compatible.length * 4);
  payload.write(major, 0, 'ascii');
  payload.writeUInt32BE(0, 4);
  compatible.forEach((brand, i) => payload.write(brand, 8 + i * 4, 'ascii'));
  if (!extended) return makeBox('ftyp', payload);
  const header = Buffer.alloc(16);
  header.writeUInt32BE(1, 0);
  header.write('ftyp', 4, 'ascii');
  header.writeUInt32BE(0, 8);
  header.writeUInt32BE(16 + payload.length, 12);
  return Buffer.concat([header, payload]);
}

function makeIspeBox(width: number, height: number): Buffer {
  const ispe = Buffer.alloc(12);
  ispe.writeUInt32BE(0, 0); // version/flags
  ispe.writeUInt32BE(width, 4);
  ispe.writeUInt32BE(height, 8);
  return makeBox('ispe', ispe);
}

function makePitmBox(itemId: number, version = 0): Buffer {
  const payload = Buffer.alloc(version === 0 ? 6 : 8);
  payload[0] = version;
  if (version === 0) payload.writeUInt16BE(itemId, 4);
  else payload.writeUInt32BE(itemId, 4);
  return makeBox('pitm', payload);
}

function makeIpmaBox(
  entries: Array<{ itemId: number; props: number[] }>,
  version = 0,
  flags = 0,
): Buffer {
  const idBytes = version < 1 ? 2 : 4;
  const largeProp = (flags & 1) !== 0;
  const propBytes = largeProp ? 2 : 1;
  const chunks: Buffer[] = [];
  const header = Buffer.alloc(8);
  header[0] = version;
  header[1] = (flags >> 16) & 0xff;
  header[2] = (flags >> 8) & 0xff;
  header[3] = flags & 0xff;
  header.writeUInt32BE(entries.length, 4);
  chunks.push(header);
  for (const entry of entries) {
    const itemBuf = Buffer.alloc(idBytes + 1 + entry.props.length * propBytes);
    if (version < 1) itemBuf.writeUInt16BE(entry.itemId, 0);
    else itemBuf.writeUInt32BE(entry.itemId, 0);
    itemBuf[idBytes] = entry.props.length;
    entry.props.forEach((propIdx, i) => {
      const off = idBytes + 1 + i * propBytes;
      if (largeProp) itemBuf.writeUInt16BE(propIdx, off);
      else itemBuf[off] = propIdx;
    });
    chunks.push(itemBuf);
  }
  return makeBox('ipma', Buffer.concat(chunks));
}

function makeAvifMetaHeader(width: number, height: number, major = 'mif1', compatible = ['mif1', 'avif'], extendedFtyp = false): Buffer {
  const ipco = makeBox('ipco', makeIspeBox(width, height));
  const ipma = makeIpmaBox([{ itemId: 1, props: [1] }]);
  const iprp = makeBox('iprp', Buffer.concat([ipco, ipma]));
  const hdlr = makeBox('hdlr', Buffer.alloc(4));
  const pitm = makePitmBox(1);
  const meta = makeBox('meta', Buffer.concat([Buffer.alloc(4), hdlr, pitm, iprp]));
  return Buffer.concat([makeFtypBox(major, compatible, extendedFtyp), meta]);
}

function makeAvifHeader(width: number, height: number): Buffer {
  return makeAvifMetaHeader(width, height, 'avif', ['mif1', 'avif']);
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

  test('readImageDimensions parses ICO and AVIF headers', () => {
    // Single-entry ICO
    const ico1 = makeIcoHeader(128, 96, 1);
    expect(readImageDimensions(ico1, '.ico')).toEqual({ width: 128, height: 96 });

    // Multi-entry ICO (largest wins)
    const icoMulti = makeIcoHeader(16, 16, 3);
    icoMulti.writeUInt8(0, 6 + 2 * 16); // third entry: 256x256 (0 = 256 in ICO)
    icoMulti.writeUInt8(0, 6 + 2 * 16 + 1);
    expect(readImageDimensions(icoMulti, '.ico')).toEqual({ width: 256, height: 256 });

    // ICO with 0 width/height -> 256
    const icoZero = makeIcoHeader(0, 0, 1);
    expect(readImageDimensions(icoZero, '.ico')).toEqual({ width: 256, height: 256 });

    // AVIF with valid ftyp and ispe
    const avif = makeAvifHeader(1920, 1080);
    expect(readImageDimensions(avif, '.avif')).toEqual({ width: 1920, height: 1080 });

    // AVIF walking meta -> iprp -> ipco -> ispe, skipping other meta children
    expect(readImageDimensions(makeAvifMetaHeader(640, 480), '.avif')).toEqual({ width: 640, height: 480 });

    // Extended ftyp header (size=1 with a 64-bit largesize)
    expect(readImageDimensions(makeAvifMetaHeader(800, 600, 'mif1', ['mif1', 'avif'], true), '.avif')).toEqual({ width: 800, height: 600 });

    // The avif brand may be compatible rather than major; mif1/heic alone is not AVIF
    expect(readImageDimensions(makeAvifMetaHeader(320, 200, 'mif1', ['mif1', 'avif']), '.avif')).toEqual({ width: 320, height: 200 });
    expect(readImageDimensions(makeAvifMetaHeader(320, 200, 'mif1', ['mif1', 'heic']), '.avif')).toBeUndefined();

    // ispe without its FullBox version/flags header is rejected
    const shortIspe = Buffer.concat([
      makeFtypBox('avif', []),
      makeBox('meta', Buffer.concat([
        Buffer.alloc(4),
        makePitmBox(1),
        makeBox('iprp', Buffer.concat([
          makeBox('ipco', makeBox('ispe', Buffer.alloc(8))),
          makeIpmaBox([{ itemId: 1, props: [1] }]),
        ])),
      ])),
    ]);
    expect(readImageDimensions(shortIspe, '.avif')).toBeUndefined();

    // Multi-item AVIF with reordered ispe properties selects the primary item's ispe via pitm + ipma
    const reorderedMultiItem = Buffer.concat([
      makeFtypBox('avif', ['mif1', 'avif']),
      makeBox('meta', Buffer.concat([
        Buffer.alloc(4),
        makePitmBox(1),
        makeBox('iprp', Buffer.concat([
          makeBox('ipco', Buffer.concat([
            makeIspeBox(256, 256), // property #1 (secondary / tile item)
            makeBox('pixi', Buffer.alloc(4)), // property #2 (non-ispe property)
            makeIspeBox(128, 128), // property #3 (primary item)
          ])),
          makeIpmaBox([
            { itemId: 2, props: [1] },
            { itemId: 1, props: [2, 3] },
          ]),
        ])),
      ])),
    ]);
    expect(readImageDimensions(reorderedMultiItem, '.avif')).toEqual({ width: 128, height: 128 });

    // 32-bit pitm (version 1) and 16-bit ipma property indices (flags = 1)
    const wideIdsAndIndices = Buffer.concat([
      makeFtypBox('avif', ['mif1', 'avif']),
      makeBox('meta', Buffer.concat([
        Buffer.alloc(4),
        makePitmBox(70000, 1),
        makeBox('iprp', Buffer.concat([
          makeBox('ipco', Buffer.concat([makeIspeBox(512, 512), makeIspeBox(320, 240)])),
          makeIpmaBox([{ itemId: 70000, props: [2] }], 1, 1),
        ])),
      ])),
    ]);
    expect(readImageDimensions(wideIdsAndIndices, '.avif')).toEqual({ width: 320, height: 240 });

    // Missing pitm or missing ipma returns undefined instead of falling back to the first ispe
    const missingPitm = Buffer.concat([
      makeFtypBox('avif', []),
      makeBox('meta', Buffer.concat([
        Buffer.alloc(4),
        makeBox('iprp', Buffer.concat([
          makeBox('ipco', makeIspeBox(640, 480)),
          makeIpmaBox([{ itemId: 1, props: [1] }]),
        ])),
      ])),
    ]);
    expect(readImageDimensions(missingPitm, '.avif')).toBeUndefined();

    const missingIpma = Buffer.concat([
      makeFtypBox('avif', []),
      makeBox('meta', Buffer.concat([
        Buffer.alloc(4),
        makePitmBox(1),
        makeBox('iprp', makeBox('ipco', makeIspeBox(640, 480))),
      ])),
    ]);
    expect(readImageDimensions(missingIpma, '.avif')).toBeUndefined();

    // Malformed / truncated ICO returns undefined
    expect(readImageDimensions(Buffer.alloc(0), '.ico')).toBeUndefined();
    expect(readImageDimensions(Buffer.from([0x00, 0x00]), '.ico')).toBeUndefined();

    // Malformed / truncated AVIF returns undefined
    expect(readImageDimensions(Buffer.alloc(0), '.avif')).toBeUndefined();
    expect(readImageDimensions(Buffer.from([0xff]), '.avif')).toBeUndefined();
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
      'import badge from "../assets/badge.svg";\nexport function Hero() { return <><img src="/assets/hero.png" alt="Hero" /><img src="/extra/logo.svg" /><img src="/logo.svg.bak" /></>; }\n',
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

describe('E5 server asset routes and WS placement', () => {
  test('serves project-asset with sandbox CSP on SVG, lists assets, inserts <img> with dimensions, undoes in one step, and replaces <img> src via A2', async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'glide-e5-srv-'));
    tempRoots.push(root);
    fs.mkdirSync(path.join(root, 'public', 'assets'), { recursive: true });
    fs.mkdirSync(path.join(root, 'src'), { recursive: true });
    fs.writeFileSync(path.join(root, 'public', 'assets', 'hero.png'), makePngHeader(800, 600));
    fs.writeFileSync(path.join(root, 'public', 'mark.svg'), '<svg viewBox="0 0 24 24"><rect width="24" height="24"/></svg>');
    const appPath = path.join(root, 'src', 'App.tsx');
    const initialApp = [
      'export function App() {',
      '  return (',
      '    <main>',
      '      <img src="/old.png" alt="Old" />',
      '    </main>',
      '  );',
      '}',
      '',
    ].join('\n');
    fs.writeFileSync(appPath, initialApp);
    fs.writeFileSync(path.join(root, 'src', 'Card.vue'), '<template><main><p>Hi</p></main></template>\n');

    const server = new GlideServer(0, 5173, DEFAULT_CONFIG, root);
    await server.start();
    try {
      const port = (server as any).servedPort();
      const token = (server as any).sessionToken;

      const svgRes = await fetch(`http://127.0.0.1:${port}/__glide/project-asset?path=${encodeURIComponent('public/mark.svg')}`);
      expect(svgRes.status).toBe(200);
      expect(svgRes.headers.get('x-content-type-options')).toBe('nosniff');
      expect(svgRes.headers.get('content-security-policy')).toContain('sandbox');

      const blockedRes = await fetch(`http://127.0.0.1:${port}/__glide/project-asset?path=${encodeURIComponent('src/App.tsx')}`);
      expect(blockedRes.status).toBe(404);

      const ws = new WebSocket(`ws://127.0.0.1:${port}`, { headers: { Origin: `http://127.0.0.1:${port}` } });
      await new Promise<void>(resolve => ws.once('open', () => resolve()));
      const waitFor = (pred: (m: any) => boolean) => new Promise<any>((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error('WS timeout')), 5000);
        const onMsg = (raw: WebSocket.RawData) => {
          const msg = JSON.parse(raw.toString());
          if (pred(msg)) { clearTimeout(timer); ws.off('message', onMsg); resolve(msg); }
        };
        ws.on('message', onMsg);
      });

      ws.send(JSON.stringify({ type: 'hello', token }));
      await new Promise(resolve => setTimeout(resolve, 40));

      const listedPromise = waitFor(m => m.type === 'assets' && m.requestId === 1);
      ws.send(JSON.stringify({ type: 'list-assets', requestId: 1 }));
      const listed = await listedPromise;
      expect(listed.assets.map((a: any) => a.webUrl)).toEqual(['/assets/hero.png', '/mark.svg']);

      // Missing or stale digest is refused without mutating the file
      const missingDigestPromise = waitFor(m => m.type === 'status' && m.transactionId === 'e5-tx-nodigest');
      ws.send(JSON.stringify({
        type: 'insert-asset',
        transactionId: 'e5-tx-nodigest',
        file: 'src/App.tsx',
        line: 3,
        column: 5,
        webUrl: '/assets/hero.png',
        alt: 'Missing digest',
      }));
      const missingDigest = await missingDigestPromise;
      expect(missingDigest.success).toBe(false);
      expect(missingDigest.error).toContain('STALE_DIGEST');
      expect(fs.readFileSync(appPath, 'utf8')).toBe(initialApp);

      const staleDigestPromise = waitFor(m => m.type === 'status' && m.transactionId === 'e5-tx-stale');
      ws.send(JSON.stringify({
        type: 'insert-asset',
        transactionId: 'e5-tx-stale',
        file: 'src/App.tsx',
        line: 3,
        column: 5,
        expectedDigest: '0'.repeat(64),
        webUrl: '/assets/hero.png',
        alt: 'Stale digest',
      }));
      const staleDigest = await staleDigestPromise;
      expect(staleDigest.success).toBe(false);
      expect(staleDigest.error).toContain('STALE_DIGEST');
      expect(fs.readFileSync(appPath, 'utf8')).toBe(initialApp);

      // Insert image into <main> with width, height, and alt
      const insertedPromise = waitFor(m => m.type === 'status' && m.transactionId === 'e5-tx-1');
      ws.send(JSON.stringify({
        type: 'insert-asset',
        transactionId: 'e5-tx-1',
        file: 'src/App.tsx',
        line: 3,
        column: 5,
        expectedDigest: contentDigest(initialApp),
        webUrl: '/assets/hero.png',
        alt: 'Hero banner',
        width: 800,
        height: 600,
      }));
      const inserted = await insertedPromise;
      expect(inserted.success).toBe(true);
      const afterInsert = fs.readFileSync(appPath, 'utf8');
      expect(afterInsert).toContain('<img src="/assets/hero.png" alt="Hero banner" width="800" height="600" />');

      // Undo restores file cleanly in one step
      const undoPromise = waitFor(m => m.type === 'status' && m.action === 'undo');
      ws.send(JSON.stringify({ type: 'undo' }));
      expect((await undoPromise).success).toBe(true);
      expect(fs.readFileSync(appPath, 'utf8')).toBe(initialApp);

      // Alt text with quotes or entities uses a JSX expression container so Babel never throws SyntaxError
      const quotedPromise = waitFor(m => m.type === 'status' && m.transactionId === 'e5-tx-quoted');
      ws.send(JSON.stringify({
        type: 'insert-asset',
        transactionId: 'e5-tx-quoted',
        file: 'src/App.tsx',
        line: 3,
        column: 5,
        expectedDigest: contentDigest(initialApp),
        webUrl: '/assets/hero.png',
        alt: '24" Display &amp; Stand',
      }));
      expect((await quotedPromise).success).toBe(true);
      expect(fs.readFileSync(appPath, 'utf8')).toContain('alt={"24\\" Display &amp; Stand"}');
      const undoQuoted = waitFor(m => m.type === 'status' && m.action === 'undo');
      ws.send(JSON.stringify({ type: 'undo' }));
      expect((await undoQuoted).success).toBe(true);
      expect(fs.readFileSync(appPath, 'utf8')).toBe(initialApp);

      // Dropping onto existing <img> replaces its src via A2 attribute edit
      const replacePromise = waitFor(m => m.type === 'status' && m.transactionId === 'e5-tx-2');
      ws.send(JSON.stringify({
        type: 'edit',
        transactionId: 'e5-tx-2',
        file: 'src/App.tsx',
        line: 4,
        column: 7,
        expectedDigest: contentDigest(initialApp),
        change: { type: 'attribute', property: 'src', value: '/assets/hero.png' },
      }));
      const replaced = await replacePromise;
      expect(replaced.error).toBeUndefined();
      expect(replaced.success).toBe(true);
      expect(fs.readFileSync(appPath, 'utf8')).toContain('<img src="/assets/hero.png" alt="Old" />');

      // Template insert refused cleanly
      const tplPromise = waitFor(m => m.type === 'status' && m.action === 'insert-asset');
      ws.send(JSON.stringify({
        type: 'insert-asset',
        file: 'src/Card.vue',
        line: 1,
        column: 11,
        webUrl: '/assets/hero.png',
        alt: 'Hi',
      }));
      const tpl = await tplPromise;
      expect(tpl.success).toBe(false);
      expect(tpl.error).toContain('UNSUPPORTED_OPERATION');

      ws.close();
    } finally {
      await server.stop();
    }
  });
});

describe('E5 editor Assets board markup and shortcut', () => {
  test('serves Assets board UI, drop shield, upload input, and toggles via Ctrl+Alt+A', () => {
    const html = getEditorHTML();
    expect(html).toContain('id="btn-toggle-assets"');
    expect(html).toContain('id="glide-assets"');
    expect(html).toContain('id="btn-asset-upload"');
    expect(html).toContain('id="asset-upload-input"');
    expect(html).toContain('id="asset-search-input"');
    expect(html).toContain('id="assets-category-tabs"');
    expect(html).toContain('id="asset-drop-shield"');

    const script = html.match(/<script>\s*([\s\S]*?)<\/script>/)![1];
    const ast = parse(script);
    let handlerSrc = '';
    const walk = (node: any) => {
      if (!node || typeof node !== 'object' || handlerSrc) return;
      if (node.type === 'CallExpression' && node.callee?.property?.name === 'addEventListener'
        && node.arguments[0]?.value === 'keydown') {
        const cb = node.arguments[1];
        const slice = script.slice(cb.start, cb.end);
        if (slice.includes('toggleAssets')) handlerSrc = slice;
      }
      for (const v of Object.values(node)) {
        if (Array.isArray(v)) v.forEach(walk);
        else if (v && typeof v === 'object') walk(v);
      }
    };
    walk(ast);
    expect(handlerSrc).toBeTruthy();

    const toggleAssets = vi.fn();
    const ctx = vm.createContext({
      toggleAssets,
      document: { querySelector: () => null },
    });
    const handle = vm.runInContext('(' + handlerSrc + ')', ctx);
    const e = {
      key: 'a', code: '', ctrlKey: true, metaKey: false, shiftKey: false, altKey: true,
      target: { closest: () => null }, preventDefault: vi.fn(),
    };
    handle(e);
    expect(toggleAssets).toHaveBeenCalledTimes(1);
    expect(e.preventDefault).toHaveBeenCalledTimes(1);
  });
});
