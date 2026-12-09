import { createRequire } from 'node:module';
import { existsSync, readFileSync } from 'node:fs';
import * as path from 'node:path';
import { fileURLToPath } from 'node:url';

const resolveAsset = createRequire(import.meta.url).resolve;
const moduleDir = path.dirname(fileURLToPath(import.meta.url));
const fontSearchDirs = [
  path.resolve(moduleDir, 'assets/fonts'),
  path.resolve(moduleDir, '../assets/fonts'),
];

const brandkitFontFiles = [
  'pixelify-sans-400.woff2',
  'pixelify-sans-500.woff2',
  'pixelify-sans-600.woff2',
  'pixelify-sans-700.woff2',
  'silkscreen-400.woff2',
  'silkscreen-700.woff2',
  'geist-wght.woff2',
  'geist-mono-wght.woff2',
] as const;

type AssetSpec =
  | { kind: 'module'; target: string; contentType: string }
  | { kind: 'font'; fileName: string; contentType: string };

const assets: Record<string, AssetSpec> = {
  '/__glide_assets__/lucide.js': {
    kind: 'module',
    target: 'lucide/dist/umd/lucide.min.js',
    contentType: 'text/javascript; charset=utf-8',
  },
  ...Object.fromEntries([300, 400, 500, 600, 700].map(weight => [
    `/__glide_assets__/inter-${weight}.woff2`,
    {
      kind: 'module',
      target: `@fontsource/inter/files/inter-latin-${weight}-normal.woff2`,
      contentType: 'font/woff2',
    } as AssetSpec,
  ])),
  ...Object.fromEntries(brandkitFontFiles.map(fileName => [
    `/__glide_assets__/${fileName}`,
    {
      kind: 'font',
      fileName,
      contentType: 'font/woff2',
    } as AssetSpec,
  ])),
};

function resolveBundledFontPath(fileName: string): string | null {
  for (const dir of fontSearchDirs) {
    const candidate = path.join(dir, fileName);
    if (existsSync(candidate)) return candidate;
  }
  return null;
}

/** Exact allowlist: editor assets never resolve a user-controlled filesystem path. */
export function getEditorAsset(pathname: string) {
  const asset = Object.hasOwn(assets, pathname) ? assets[pathname] : undefined;
  if (!asset) return null;
  if (asset.kind === 'module') {
    return { body: readFileSync(resolveAsset(asset.target)), contentType: asset.contentType };
  }
  const fontPath = resolveBundledFontPath(asset.fileName);
  return fontPath ? { body: readFileSync(fontPath), contentType: asset.contentType } : null;
}
