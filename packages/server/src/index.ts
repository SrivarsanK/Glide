/**
 * @srivarsank/server — WebSocket server, undo manager, and asset handling.
 */

export { GlideServer, buildGlideBridgeInlineScript } from './ws-server.js';
export { ProjectPaths } from './project-paths.js';
export { maintainRegistryFile } from './registry-file.js';
export type { EditChange, EditMessage, EditCallback } from './ws-server.js';
export { saveUploadedAsset, listProjectAssets, readProjectAsset, readImageDimensions, type ProjectAsset, type AssetCategory } from './assets.js';
export { pushHistory, undo, redo, jumpTo, getHistoryState, clearHistory, setHistoryLimit, HistoryStore } from './history-manager.js';
