import { GlideConfig, DEFAULT_CONFIG } from '@srivarsank/core';
import { getEditorBaseStyles } from './editor-base-styles.js';
import { getEditorBodyMarkup } from './editor-markup.js';
import { getEditorScript } from './editor-bundle.js';

export interface EditorBootConfig {
  artboardLayoutKey: string;
  layerWorkspaceKey: string;
  appBase: string;
  socketPath: string;
  sessionToken: string;
  defaultViewport: { width: number; height: number };
  frameAttributes: { source: string; selected: string; hover: string };
  targetPort: number;
  localOnly: boolean;
  hosted: boolean;
  loadingStatus: string;
}

function serializeBootConfig(boot: EditorBootConfig): string {
  return JSON.stringify(boot)
    .replace(/</g, '\\u003c')
    .replace(/>/g, '\\u003e')
    .replace(/&/g, '\\u0026')
    .replace(/\u2028/g, '\\u2028')
    .replace(/\u2029/g, '\\u2029');
}

/**
 * The served editor. `hosted` means the dev server itself serves the editor at
 * /__glide/, so the app loads from the same origin and the socket is /__glide/ws;
 * otherwise the app loads through Glide's proxy and the socket is at the root.
 */
export function getEditorHTML(config: GlideConfig = DEFAULT_CONFIG, sessionToken = '', options: { hosted?: boolean; projectKey?: string } = {}): string {
  // Artboard layout and workspace layer flags are kept per project; the key is a hash the server gives, never a path.
  const projectSuffix = /^[a-f0-9]{1,64}$/.test(options.projectKey || '') ? options.projectKey : 'default';
  const targetPort = Number(config.targetPort) || 5173;
  const hosted = !!options.hosted;
  const boot: EditorBootConfig = {
    artboardLayoutKey: 'glide_artboards:' + projectSuffix,
    layerWorkspaceKey: 'glide_layer_workspace_v1:' + (projectSuffix !== 'default' ? projectSuffix : String(targetPort)),
    appBase: hosted ? '' : '/__glide_proxy__',
    socketPath: hosted ? '/__glide/ws' : '',
    sessionToken,
    defaultViewport: {
      width: config.defaultViewport.width,
      height: config.defaultViewport.height,
    },
    frameAttributes: {
      source: config.sourceAttribute,
      selected: config.selectedAttribute,
      hover: config.hoverAttribute,
    },
    targetPort,
    localOnly: !config.remoteAccess,
    hosted,
    loadingStatus: hosted ? 'Loading app...' : 'Connecting via Glide proxy...',
  };
  return `
    <!DOCTYPE html>
    <html lang="en">
      <head>
        <meta charset="UTF-8">
        <title>Glide — Code-Native Visual Designer</title>
        <link rel="icon" type="image/png" href="data:image/png;base64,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">
        <style>
${getEditorBaseStyles(config)}
        </style>
        <script src="/__glide_assets__/lucide.js"></script>
      </head>
      <body>
${getEditorBodyMarkup(config)}

        <script id="__glide_boot__" type="application/json">${serializeBootConfig(boot)}</script>
        <script>
${getEditorScript()}
        </script>
      </body>
    </html>
  `;
}
