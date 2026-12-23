/**
 * @srivarsank/server — WebSocket server, undo manager, and asset handling.
 */

export { GlideServer, buildGlideBridgeInlineScript } from './ws-server.js';
export { ProjectPaths } from './project-paths.js';
export { maintainRegistryFile } from './registry-file.js';
export type { AssetCategory, EditChange, EditCallback, ProjectAsset } from '@srivarsank/core';
export { saveUploadedAsset, listProjectAssets, readProjectAsset, readImageDimensions } from './assets.js';
export { HistoryStore } from './history-manager.js';
export { detectPackageManager, executePackageManagerCommand, readInstalledGlideVersion, type PackageManagerCommand } from './package-updates.js';
