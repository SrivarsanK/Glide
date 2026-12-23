import { createRequire } from 'node:module';
import { existsSync, readFileSync } from 'node:fs';
import * as path from 'node:path';
import { fileURLToPath } from 'node:url';

const resolveAsset = createRequire(import.meta.url).resolve;
const moduleDir = path.dirname(fileURLToPath(import.meta.url));
const assetSearchDirs = [
  path.resolve(moduleDir, 'assets'),
  path.resolve(moduleDir, '../assets'),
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
  | { kind: 'bundled'; relativePath: string; fallbackTarget?: string; contentType: string };

const assets: Record<string, AssetSpec> = {
  '/__glide_assets__/lucide.js': {
    kind: 'bundled',
    relativePath: 'lucide.js',
    fallbackTarget: 'lucide/dist/umd/lucide.min.js',
    contentType: 'text/javascript; charset=utf-8',
  },
  ...Object.fromEntries([300, 400, 500, 600, 700].map(weight => [
    `/__glide_assets__/inter-${weight}.woff2`,
    {
      kind: 'bundled',
      relativePath: `fonts/inter-${weight}.woff2`,
      fallbackTarget: `@fontsource/inter/files/inter-latin-${weight}-normal.woff2`,
      contentType: 'font/woff2',
    } as AssetSpec,
  ])),
  ...Object.fromEntries(brandkitFontFiles.map(fileName => [
    `/__glide_assets__/${fileName}`,
    {
      kind: 'bundled',
      relativePath: `fonts/${fileName}`,
      contentType: 'font/woff2',
    } as AssetSpec,
  ])),
};

function resolveBundledAssetPath(relativePath: string): string | null {
  for (const dir of assetSearchDirs) {
    const candidate = path.join(dir, relativePath);
    if (existsSync(candidate)) return candidate;
  }
  return null;
}

/** Exact allowlist: editor assets never resolve a user-controlled filesystem path. */
export function getEditorAsset(pathname: string) {
  const asset = Object.hasOwn(assets, pathname) ? assets[pathname] : undefined;
  if (!asset) return null;
  const bundledPath = resolveBundledAssetPath(asset.relativePath);
  if (bundledPath) return { body: readFileSync(bundledPath), contentType: asset.contentType };
  if (asset.fallbackTarget) {
    return { body: readFileSync(resolveAsset(asset.fallbackTarget)), contentType: asset.contentType };
  }
  return null;
}
