import type { GlideConfig } from '@srivarsank/core';
import { editorChromeCSS } from './editor-chrome.js';

/** Base stylesheet rules for the Glide overlay editor shell. */
export function getEditorBaseStyles(config: GlideConfig): string {
  return `          ${[300, 400, 500, 600, 700].map(weight => `@font-face {
            font-family: 'Inter'; font-style: normal; font-weight: ${weight}; font-display: swap;
            src: url('/__glide_assets__/inter-${weight}.woff2') format('woff2');
          }`).join('\n')}
          ${[400, 500, 600, 700].map(weight => `@font-face {
            font-family: 'Pixelify Sans'; font-style: normal; font-weight: ${weight}; font-display: swap;
            src: url('/__glide_assets__/pixelify-sans-${weight}.woff2') format('woff2');
          }`).join('\n')}
          ${[400, 700].map(weight => `@font-face {
            font-family: 'Silkscreen'; font-style: normal; font-weight: ${weight}; font-display: swap;
            src: url('/__glide_assets__/silkscreen-${weight}.woff2') format('woff2');
          }`).join('\n')}
          @font-face {
            font-family: 'Geist Variable'; font-style: normal; font-weight: 100 900; font-display: swap;
            src: url('/__glide_assets__/geist-wght.woff2') format('woff2');
          }
          @font-face {
            font-family: 'Geist Mono Variable'; font-style: normal; font-weight: 100 900; font-display: swap;
            src: url('/__glide_assets__/geist-mono-wght.woff2') format('woff2');
          }
          :root {
            /* CARBON OBSIDIAN THEME TOKENS */
            --bg-canvas: ${config.editorTheme.bgCanvas};
            --bg-panel: ${config.editorTheme.bgPanel};
            --bg-panel-elevated: #22242B;
            --border-subtle: ${config.editorTheme.borderColor};
            --text-primary: #F5F6F8;
            --text-secondary: #8C909C;
            --accent: ${config.editorTheme.accentColor};

            /* COMPATIBILITY ALIASES */
            --bg-base: var(--bg-canvas);
            --bg-surface: var(--bg-panel);
            --bg-element: var(--bg-panel-elevated);
            --border-color: var(--border-subtle);
            --accent-color: var(--accent);
            --accent-hover: ${config.editorTheme.accentColor};
            --danger: #F87171;
            --success: #4ADE80;
          }

          /* Lucide Icons Styling */
          .lucide {
            width: 14px;
            height: 14px;
            stroke-width: 1.5px;
            display: inline-block;
            vertical-align: middle;
          }

          /* ── UTILITY RAIL & PAGES ── */
          .utility-rail .rail-btn {
            opacity: 0.6;
            transition: opacity 0.15s, color 0.15s;
          }
          .utility-rail .rail-btn:hover {
            opacity: 1;
            color: var(--text-primary) !important;
          }
          .utility-rail .rail-btn.active {
            opacity: 1;
            color: var(--accent-color) !important;
          }

          * { box-sizing: border-box; margin: 0; padding: 0; }
          body {
            font-family: 'Inter', sans-serif;
            background: var(--bg-base);
            color: var(--text-primary);
            display: flex;
            flex-direction: column;
            height: 100vh;
            overflow: hidden;
          }

          /* ── HEADER ── */
          header {
            height: 48px;
            background: var(--bg-surface);
            border-bottom: 1px solid var(--border-color);
            display: flex;
            align-items: center;
            justify-content: space-between;
            padding: 0 16px;
            z-index: 10;
            flex-shrink: 0;
            gap: 12px;
          }
          .logo {
            font-weight: 700;
            font-size: 15px;
            color: var(--accent-color);
            display: flex;
            align-items: center;
            gap: 6px;
            white-space: nowrap;
          }
          .logo span { color: var(--text-primary); }

          /* ── FIGMA-STYLE TOOL TOOLBAR ── */
          .figma-toolbar {
            display: flex;
            align-items: center;
            background: var(--bg-element);
            border: 1px solid var(--border-color);
            border-radius: 8px;
            padding: 2px;
            gap: 1px;
          }
          .tool-btn {
            background: transparent;
            border: none;
            color: var(--text-secondary);
            width: 32px;
            height: 32px;
            border-radius: 6px;
            display: flex;
            align-items: center;
            justify-content: center;
            cursor: pointer;
            transition: all 0.15s;
            font-size: 15px;
            position: relative;
          }
          .tool-btn:hover { color: var(--text-primary); background: rgba(255,255,255,0.05); }
          .tool-btn.active { color: #ffffff !important; background: var(--accent-color) !important; }
          .tool-btn-sep { width: 1px; height: 20px; background: var(--border-color); margin: 0 4px; }

          /* ── DEVICE PREVIEW TOOLBAR ── */
          .device-bar {
            display: flex;
            align-items: center;
            gap: 4px;
          }
          .device-btn {
            background: transparent;
            border: 1px solid var(--border-color);
            color: var(--text-secondary);
            padding: 3px 7px;
            border-radius: 4px;
            font-size: 10px;
            font-weight: 600;
            cursor: pointer;
            transition: all 0.15s;
            white-space: nowrap;
          }
          .device-btn:hover { color: var(--text-primary); border-color: var(--text-secondary); }
          .device-btn.active { color: var(--accent-color); border-color: var(--accent-color); background: rgba(56,189,248,0.1); }
          .device-custom-input {
            background: var(--bg-element);
            border: 1px solid var(--border-color);
            color: var(--text-primary);
            padding: 3px 6px;
            border-radius: 4px;
            font-size: 11px;
            width: 60px;
            outline: none;
            font-family: inherit;
          }

          /* ── CONNECTION STATUS BUTTON ── */
          .connection-btn {
            height: 28px;
            padding: 0 12px;
            border-radius: 6px;
            font-size: 11px;
            font-weight: 500;
            cursor: pointer;
            transition: all 0.2s ease;
            font-family: inherit;
            display: inline-flex;
            align-items: center;
            border: 1px solid transparent;
            user-select: none;
            white-space: nowrap;
          }
          .connection-btn.disconnected {
            background: rgba(239, 68, 68, 0.1);
            color: #f87171;
            border-color: rgba(239, 68, 68, 0.2);
          }
          .connection-btn.disconnected:hover {
            background: rgba(239, 68, 68, 0.15);
            border-color: rgba(239, 68, 68, 0.3);
          }
          .connection-btn.connecting {
            background: rgba(156, 163, 175, 0.1);
            color: #d1d5db;
            border-color: rgba(156, 163, 175, 0.2);
          }
          .connection-btn.connected {
            background: rgba(34, 197, 94, 0.1);
            color: #4ade80;
            border-color: rgba(34, 197, 94, 0.2);
          }
          .connection-btn.connected:hover {
            background: rgba(34, 197, 94, 0.15);
            border-color: rgba(34, 197, 94, 0.3);
          }

          /* ── ZOOM CONTROLS ── */
          .zoom-control {
            display: flex;
            align-items: center;
            gap: 4px;
            background: var(--bg-element);
            border: 1px solid var(--border-color);
            border-radius: 6px;
            padding: 3px 8px;
          }
          .zoom-btn {
            background: none;
            border: none;
            color: var(--text-secondary);
            cursor: pointer;
            font-size: 14px;
            width: 20px;
            height: 20px;
            display: flex; align-items: center; justify-content: center;
            border-radius: 3px;
            transition: color 0.15s;
          }
          .zoom-btn:hover { color: var(--text-primary); }
          #zoom-label { font-size: 12px; color: var(--text-primary); min-width: 36px; text-align: center; }

          /* ── MAIN LAYOUT ── */
          .main-container {
            display: flex;
            flex: 1;
            height: calc(100vh - 48px);
            overflow: hidden;
          }

          /* ── SIDEBARS ── */
          .sidebar {
            width: ${config.sidebarWidth}px;
            flex-shrink: 0;
            background: var(--bg-surface);
            border-right: 1px solid var(--border-color);
            display: flex;
            flex-direction: column;
            overflow: hidden;
            position: relative;
          }
          .sidebar-right {
            border-right: none;
            border-left: 1px solid var(--border-color);
            width: ${config.sidebarWidth + 10}px;
            overflow-y: auto;
          }
          .sidebar-header {
            padding: 10px 14px;
            font-size: 11px;
            text-transform: uppercase;
            color: var(--text-secondary);
            font-weight: 700;
            border-bottom: 1px solid var(--border-color);
            display: flex;
            justify-content: space-between;
            align-items: center;
            letter-spacing: 0.6px;
            flex-shrink: 0;
          }

          /* ── LAYERS PANEL ── */
          .layers-scroll { flex: 1; overflow-y: auto; padding: 4px 2px; }

          /* Section dividers for Background vs Elements */
          .layer-section-header {
            padding: 6px 14px 4px;
            font-size: 9px;
            font-weight: 700;
            text-transform: uppercase;
            letter-spacing: 1px;
            color: var(--text-secondary);
            opacity: 0.6;
            user-select: none;
            display: flex;
            align-items: center;
            gap: 8px;
          }
          .layer-section-header::after {
            content: '';
            flex: 1;
            height: 1px;
            background: var(--border-color);
          }
          .layer-section-divider {
            height: 1px;
            background: var(--border-color);
            margin: 6px 10px;
          }

          .layer-item {
            padding: 0 8px;
            height: 28px;
            border-radius: 4px;
            font-size: 11px;
            cursor: pointer;
            display: flex;
            align-items: center;
            gap: 5px;
            margin: 1px 4px;
            transition: background 0.1s;
            user-select: none;
            position: relative;
            color: var(--text-primary);
          }
          .layer-item:hover { background: rgba(255,255,255,0.04); }
          .layer-item.hovered { background: rgba(255,255,255,0.08); }
          .layer-item.active {
            background: var(--accent-color) !important;
            color: #ffffff !important;
          }
          .layer-item.active .layer-tag { color: rgba(255,255,255,0.6) !important; }
          .layer-item.active .layer-text { color: rgba(255,255,255,0.65) !important; }
          .layer-item.active .layer-icon-svg { color: #ffffff !important; opacity: 1; }
          .layer-item.active .layer-caret { color: #ffffff !important; }

          /* Group container: teal left border + subtle bg */
          .layer-item.group-container .layer-icon-svg { color: #2dd4bf; opacity: 1; }
          .layer-item.group-container .layer-name { color: #5eead4; }
          .layer-item.group-container.active .layer-name { color: #ffffff; }

          /* caret: triangle to expand/collapse */
          .layer-caret {
            width: 14px;
            height: 14px;
            flex-shrink: 0;
            display: inline-flex;
            align-items: center;
            justify-content: center;
            color: var(--text-secondary);
            cursor: pointer;
            transition: color 0.1s;
            border-radius: 2px;
          }
          .layer-caret:hover { color: var(--text-primary); }
          /* monochrome SVG icon */
          .layer-icon-svg {
            width: 14px;
            height: 14px;
            flex-shrink: 0;
            display: inline-flex;
            align-items: center;
            justify-content: center;
            color: var(--text-secondary);
            opacity: 0.85;
          }
          .layer-item.active .layer-icon-svg { opacity: 1; }
          /* label area */
          .layer-label {
            flex: 1;
            min-width: 0;
            display: flex;
            align-items: baseline;
            gap: 5px;
            overflow: hidden;
          }
          .layer-name {
            font-size: 11px;
            font-weight: 450;
            white-space: nowrap;
            overflow: hidden;
            text-overflow: ellipsis;
            color: inherit;
            letter-spacing: 0;
          }
          .layer-tag {
            font-size: 10px;
            color: #6b7280;
            font-family: 'JetBrains Mono', 'Fira Code', monospace;
            white-space: nowrap;
            flex-shrink: 0;
            max-width: 95px;
            overflow: hidden;
            text-overflow: ellipsis;
            padding: 0 4px;
            border-radius: 2px;
            background: rgba(255,255,255,0.03);
          }
          .layer-item.active .layer-tag {
            color: rgba(255,255,255,0.7) !important;
            background: rgba(0,0,0,0.2) !important;
          }
          .layer-inline-input {
            background: #11141a;
            border: 1px solid var(--accent-color, #3b82f6);
            border-radius: 3px;
            color: #ffffff;
            font-size: 11px;
            font-family: inherit;
            padding: 1px 5px;
            height: 20px;
            line-height: 20px;
            width: 100%;
            outline: none;
            box-sizing: border-box;
            box-shadow: 0 0 0 1px rgba(59, 130, 246, 0.4);
            margin: 0;
          }
          /* text content shown when hovering — italic amber */
          .layer-text {
            font-size: 10px;
            color: #d97706;
            font-style: italic;
            white-space: nowrap;
            overflow: hidden;
            text-overflow: ellipsis;
            flex-shrink: 1;
          }
          /* component root: subtle purple left-border accent */
          .layer-item.component-root .layer-icon-svg { color: #a78bfa; opacity: 1; }
          /* hidden/locked tint */
          .layer-item.hidden-node { opacity: 0.38; }
          .layer-item.locked-node { opacity: 0.5; cursor: not-allowed; }
          /* hover actions: eye and lock */
          .layer-actions {
            display: none;
            align-items: center;
            gap: 2px;
            margin-left: auto;
            flex-shrink: 0;
          }
          .layer-item:hover .layer-actions { display: flex; }
          .layer-action-btn {
            background: none;
            border: none;
            color: var(--text-secondary);
            cursor: pointer;
            padding: 2px 3px;
            border-radius: 3px;
            font-size: 11px;
            line-height: 1;
            display: flex;
            align-items: center;
            transition: color 0.12s;
          }
          .layer-action-btn:hover { color: var(--text-primary); background: rgba(255,255,255,0.07); }
          .layer-action-btn.hidden-state { color: #ef4444; }
          .layer-action-btn.locked-state { color: var(--accent-color); }

          /* ── CANVAS ── */
          .canvas-container {
            flex: 1;
            background: var(--bg-base);
            background-image: radial-gradient(circle at 1px 1px, rgba(255,255,255,0.06) 1px, transparent 0);
            background-size: 24px 24px;
            display: flex;
            align-items: center;
            justify-content: center;
            position: relative;
            overflow: hidden;
          }
          .canvas-viewport {
            position: relative;
            transform-origin: center center;
          }
          .preview-frame-wrapper {
            background: #fff;
            border-radius: 6px;
            box-shadow: 0 25px 50px -12px rgba(0,0,0,0.8), 0 0 0 1px rgba(255,255,255,0.08);
            position: relative;
            overflow: visible;
          }
          #app-iframe {
            width: ${config.defaultViewport.width}px;
            height: ${config.defaultViewport.height}px;
            border: none;
            display: block;
          }
          #breakpoint-mirrors {
            display: none;
            position: absolute;
            left: 0;
            top: 0;
            align-items: flex-start;
            pointer-events: none;
            z-index: 4;
          }
          #breakpoint-mirrors.on { display: flex; }
          .layer-artboard-row {
            display: flex;
            align-items: center;
            gap: 6px;
            padding: 6px 8px;
            margin-top: 2px;
            font-size: 11px;
            font-weight: 600;
            color: var(--text-primary);
            background: rgba(255, 255, 255, 0.03);
            border-top: 1px solid rgba(255, 255, 255, 0.06);
            border-bottom: 1px solid rgba(255, 255, 255, 0.05);
            cursor: pointer;
            user-select: none;
          }
          .layer-artboard-row:hover { background: rgba(255, 255, 255, 0.06); }
          .layer-artboard-row.active {
            background: rgba(13, 153, 255, 0.14);
            border-left: 2px solid var(--accent-color);
            padding-left: 6px;
          }
          .layer-artboard-meta {
            margin-left: auto;
            font-size: 10px;
            font-weight: 400;
            color: var(--text-secondary);
          }
          .layer-artboard-badge {
            font-size: 9px;
            padding: 1px 4px;
            border-radius: 3px;
            background: rgba(245, 158, 11, 0.18);
            color: #fcd34d;
          }
          /* The column is exactly the artboard, so the editing stage can move into it; the title hangs above. */
          .breakpoint-column { position: absolute; pointer-events: auto; }
          .breakpoint-head { position: absolute; left: 0; bottom: calc(100% + 6px); display: flex; gap: 4px; pointer-events: auto; }
          .artboard-settings {
            position: absolute; left: 0; top: calc(100% + 12px); z-index: 30; display: grid; gap: 6px; padding: 8px;
            border-radius: 6px; border: 1px solid rgba(255,255,255,0.14); background: rgba(15, 18, 28, 0.98); color: #e8e8e8; font-size: 11px;
          }
          .artboard-settings label { display: grid; grid-template-columns: 52px 110px; align-items: center; gap: 6px; }
          .artboard-settings input, .artboard-settings select { background: #0b0e14; color: #e8e8e8; border: 1px solid rgba(255,255,255,0.14); border-radius: 4px; padding: 2px 4px; font: inherit; }
          .breakpoint-label {
            pointer-events: auto;
            height: 22px;
            padding: 0 8px;
            border-radius: 6px;
            border: 1px solid rgba(255,255,255,0.14);
            background: rgba(15, 18, 28, 0.92);
            color: #e8e8e8;
            font: 11px/22px inherit;
            cursor: pointer;
            white-space: nowrap;
          }
          .breakpoint-mirror {
            border: none;
            display: block;
            background: #fff;
            border-radius: 6px;
            box-shadow: 0 25px 50px -12px rgba(0,0,0,0.8), 0 0 0 1px rgba(255,255,255,0.08);
          }
          /* Preview runs the page itself, and a gesture that began in the editor must not be handed to a page. */
          #breakpoint-mirrors.inert .breakpoint-mirror, #breakpoint-mirrors.gesture .breakpoint-mirror { pointer-events: none; }
          #canvas-container.panning iframe { pointer-events: none; }
          /* An artboard being dragged by its name: no page takes the pointer, and the snap guides show. */
          #canvas-container.artboard-dragging iframe { pointer-events: none; }
          .breakpoint-head > .breakpoint-label:first-child { cursor: grab; }
          #canvas-container.artboard-dragging .breakpoint-label { cursor: grabbing; }
          .artboard-guide { position: absolute; background: #f24e1e; pointer-events: none; z-index: 40; }
          #btn-breakpoints[aria-pressed="true"] {
            background: rgba(13, 153, 255, 0.16);
            color: #7cc4ff;
            border-color: rgba(13, 153, 255, 0.4);
          }
          .canvas-loading {
            position: absolute;
            inset: 0;
            background: rgba(9,13,22,0.85);
            display: flex;
            flex-direction: column;
            align-items: center;
            justify-content: center;
            gap: 12px;
            z-index: 5;
            border-radius: 6px;
          }
          .spinner {
            width: 32px;
            height: 32px;
            border: 3px solid var(--border-color);
            border-top-color: var(--accent-color);
            border-radius: 50%;
            animation: spin 0.8s linear infinite;
          }
          @keyframes spin { to { transform: rotate(360deg); } }

          /* ── COLLAPSIBLE SIDEBARS ── */
          .sidebar.collapsed {
            display: none !important;
          }
          /* ── HEADER SIDEBAR TOGGLE ── */
          .header-sidebar-btn {
            width: 30px;
            height: 30px;
            background: transparent;
            border: none;
            color: var(--text-secondary);
            border-radius: 6px;
            display: flex;
            align-items: center;
            justify-content: center;
            cursor: pointer;
            transition: all 0.15s;
            flex-shrink: 0;
          }
          .header-sidebar-btn:hover {
            background: rgba(255,255,255,0.07);
            color: var(--text-primary);
          }
          .header-sidebar-btn.active {
            background: rgba(56,189,248,0.12);
            color: var(--accent-color);
          }

          /* ── CONTEXT MENU ── */
          .context-menu {
            background: var(--bg-surface);
            border: 1px solid var(--border-color);
            border-radius: 6px;
            box-shadow: 0 10px 25px -5px rgba(0,0,0,0.5), 0 0 0 1px rgba(255,255,255,0.05);
            padding: 4px;
            width: 220px;
            font-size: 12px;
            font-family: inherit;
            color: var(--text-primary);
          }
          .context-menu-item {
            padding: 6px 12px;
            display: flex;
            justify-content: space-between;
            align-items: center;
            cursor: pointer;
            border-radius: 4px;
            transition: background 0.15s;
          }
          .context-menu-item:hover {
            background: var(--accent-color);
            color: #000;
          }
          .context-menu-item.disabled {
            opacity: 0.4;
            pointer-events: none;
          }
          .context-menu-item .shortcut {
            font-size: 10px;
            color: var(--text-secondary);
          }
          .context-menu-item:hover .shortcut {
            color: #000;
          }
          .context-menu-separator {
            height: 1px;
            background: var(--border-color);
            margin: 4px 0;
          }

          /* ── SELECTION OVERLAY SVG ── */
          #overlay-svg {
            position: absolute;
            inset: 0;
            pointer-events: none;
            overflow: visible;
            z-index: 10;
          }

          /* ── PROPERTIES PANEL ── */
          /* ── PROPERTIES PANEL ── */
          .props-section {
            border-bottom: 1px solid var(--border-color);
            padding: 10px 14px;
          }
          .props-section-title {
            font-size: 10px;
            text-transform: uppercase;
            color: #888888;
            font-weight: 700;
            letter-spacing: 0.05em;
            margin-bottom: 8px;
          }
          .props-subheader {
            font-size: 9px;
            text-transform: uppercase;
            color: #888888;
            font-weight: 700;
            letter-spacing: 0.05em;
            margin: 8px 0 4px 0;
          }
          .props-grid {
            display: grid;
            grid-template-columns: 1fr 1fr;
            gap: 6px;
          }
          .props-grid-4 {
            display: grid;
            grid-template-columns: 1fr 1fr 1fr 1fr;
            gap: 4px;
          }
          .props-row {
            display: flex;
            align-items: center;
            gap: 8px;
            margin-bottom: 6px;
          }
          .props-field {
            display: flex;
            flex-direction: row;
            align-items: center;
            background: #383838;
            border: 1px solid transparent;
            border-radius: 4px;
            padding: 2px 6px;
            gap: 4px;
            height: 26px;
            box-sizing: border-box;
            transition: border-color 0.15s;
          }
          .props-field:focus-within {
            border-color: var(--accent-color);
          }
          .props-label {
            font-size: 10px;
            color: #b3b3b3;
            font-weight: 600;
            user-select: none;
            flex-shrink: 0;
            padding-right: 2px;
          }
          .props-input {
            background: transparent;
            border: none;
            color: var(--text-primary);
            font-size: 11px;
            font-family: inherit;
            outline: none;
            width: 100%;
            padding: 0;
            height: 100%;
          }
          .props-select {
            background: transparent;
            border: none;
            color: var(--text-primary);
            font-size: 11px;
            font-family: inherit;
            outline: none;
            width: 100%;
            cursor: pointer;
            height: 100%;
            padding: 0;
            color-scheme: dark;
          }
          .props-select option {
            background-color: #2c2c2c;
            color: #ffffff;
          }
          .icon-btn-group { display: flex; gap: 3px; }
          .icon-btn {
            background: #383838;
            border: 1px solid var(--border-color);
            color: var(--text-secondary);
            padding: 5px 8px;
            border-radius: 4px;
            cursor: pointer;
            font-size: 12px;
            transition: all 0.15s;
            flex: 1;
            display: flex;
            align-items: center;
            justify-content: center;
          }
          .icon-btn:hover { color: var(--text-primary); border-color: var(--text-secondary); }
          .icon-btn.active { color: var(--accent-color); border-color: var(--accent-color); background: rgba(13, 153, 255, 0.12); }

          /* Box model diagram */
          .box-model {
            position: relative;
            display: flex;
            align-items: center;
            justify-content: center;
            padding: 4px;
          }
          .box-outer {
            border: 1px dashed #4b5563;
            border-radius: 4px;
            padding: 18px;
            position: relative;
            display: flex;
            align-items: center;
            justify-content: center;
            width: 100%;
          }
          .box-inner {
            border: 1px solid #4b5563;
            border-radius: 2px;
            padding: 12px;
            display: flex;
            align-items: center;
            justify-content: center;
            width: 100%;
          }
          .box-label {
            font-size: 9px;
            color: #6b7280;
            text-transform: uppercase;
            font-weight: 600;
            letter-spacing: 0.5px;
          }
          .box-input {
            position: absolute;
            background: var(--bg-element);
            border: 1px solid var(--border-color);
            color: var(--text-primary);
            font-size: 11px;
            font-family: inherit;
            outline: none;
            width: 32px;
            text-align: center;
            padding: 2px 2px;
            border-radius: 3px;
          }
          .box-input:focus { border-color: var(--accent-color); }
          .mt-input { top: 2px; left: 50%; transform: translateX(-50%); }
          .mb-input { bottom: 2px; left: 50%; transform: translateX(-50%); }
          .ml-input { left: 2px; top: 50%; transform: translateY(-50%); }
          .mr-input { right: 2px; top: 50%; transform: translateY(-50%); }
          .pt-input { top: 2px; left: 50%; transform: translateX(-50%); }
          .pb-input { bottom: 2px; left: 50%; transform: translateX(-50%); }
          .pl-input { left: 2px; top: 50%; transform: translateY(-50%); }
          .pr-input { right: 2px; top: 50%; transform: translateY(-50%); }

          /* Color swatch */
          .color-row { display: flex; align-items: center; gap: 8px; }
          .color-swatch {
            width: 28px;
            height: 28px;
            border-radius: 4px;
            border: 1px solid var(--border-color);
            cursor: pointer;
            flex-shrink: 0;
            position: relative;
            overflow: hidden;
          }
          .color-swatch input[type="color"] {
            position: absolute;
            inset: -4px;
            width: calc(100% + 8px);
            height: calc(100% + 8px);
            opacity: 0;
            cursor: pointer;
          }
          input[type=number]::-webkit-outer-spin-button,
          input[type=number]::-webkit-inner-spin-button {
            -webkit-appearance: none;
            margin: 0;
          }
          input[type=number] {
            -moz-appearance: textfield;
          }
          .opacity-row { display: flex; align-items: center; gap: 6px; }
          .opacity-slider {
            flex: 1;
            accent-color: var(--accent-color);
          }

          /* Shadow rows */
          .shadow-row {
            display: flex;
            flex-wrap: wrap;
            align-items: center;
            gap: 4px;
            padding: 6px 0;
            border-bottom: 1px solid var(--border-color);
          }
          .shadow-row:last-child { border-bottom: none; }
          .add-btn {
            display: flex;
            align-items: center;
            gap: 4px;
            background: none;
            border: 1px dashed var(--border-color);
            color: var(--text-secondary);
            padding: 5px 10px;
            border-radius: 4px;
            cursor: pointer;
            font-size: 11px;
            width: 100%;
            justify-content: center;
            transition: all 0.15s;
          }
          .add-btn:hover { color: var(--accent-color); border-color: var(--accent-color); }

          .no-selection {
            flex: 1;
            display: flex;
            flex-direction: column;
            align-items: center;
            justify-content: center;
            gap: 8px;
            color: var(--text-secondary);
            padding: 20px;
            text-align: center;
          }
          .no-selection-icon { font-size: 32px; opacity: 0.3; }
          .no-selection-text { font-size: 12px; line-height: 1.5; }

          /* ── COMMENT PINS & NOTES ── */
          .comment-pin {
            position: absolute;
            z-index: 1000;
            cursor: pointer;
            user-select: none;
            transition: transform 0.15s ease;
          }
          .comment-pin:hover {
            transform: scale(1.1);
          }
          .pin-dot {
            width: 24px; height: 24px;
            background: #6366f1;
            border-radius: 50% 50% 50% 0;
            transform: rotate(-45deg);
            display: flex; align-items: center; justify-content: center;
            color: #fff; font-size: 11px; font-weight: 700;
            box-shadow: 0 4px 10px rgba(0,0,0,0.4);
            border: 2px solid #ffffff;
            transition: background 0.15s;
          }
          .comment-pin.request .pin-dot { background: #f59e0b; }
          .comment-pin.request.done .pin-dot { background: #10b981; }
          .comment-pin.detached .pin-dot { opacity: 0.55; border-style: dashed; }
          .comment-card-meta { font-size: 10px; color: var(--text-secondary); margin-bottom: 6px; }
          .comment-request-toggle { display: flex; align-items: center; gap: 6px; font-size: 11px; margin: 6px 0; }
          .comment-pin.active .pin-dot {
            background: #ec4899;
          }
          .pin-dot span { transform: rotate(45deg); display: inline-block; }
          .comment-card {
            position: absolute;
            top: 28px;
            left: 0;
            width: 260px;
            background: #181825;
            border: 1px solid rgba(255, 255, 255, 0.16);
            border-radius: 8px;
            padding: 10px 12px;
            box-shadow: 0 10px 30px rgba(0,0,0,0.6);
            z-index: 1005;
            font-size: 12px;
            color: #e2e8f0;
            display: flex;
            flex-direction: column;
            gap: 6px;
            box-sizing: border-box;
          }
          .comment-card-header {
            display: flex;
            align-items: center;
            justify-content: space-between;
            font-size: 11px;
            color: #94a3b8;
          }
          .comment-card-author {
            font-weight: 600;
            color: #f1f5f9;
          }
          .comment-card-text {
            color: #e2e8f0;
            line-height: 1.4;
            word-break: break-word;
            white-space: pre-wrap;
          }
          .comment-card textarea {
            width: 100%;
            box-sizing: border-box;
            background: #0f0f18;
            border: 1px solid rgba(255, 255, 255, 0.14);
            border-radius: 5px;
            color: #fff;
            padding: 6px 8px;
            font-family: inherit;
            font-size: 12px;
            resize: none;
            outline: none;
            min-height: 56px;
          }
          .comment-card input[type="text"] {
            width: 100%;
            box-sizing: border-box;
            background: #0f0f18;
            border: 1px solid rgba(255, 255, 255, 0.14);
            border-radius: 5px;
            color: #fff;
            padding: 4px 8px;
            font-family: inherit;
            font-size: 11px;
            outline: none;
          }
          .comment-card-actions {
            display: flex;
            align-items: center;
            justify-content: flex-end;
            gap: 6px;
            margin-top: 4px;
          }
          .comment-btn-primary {
            background: #6366f1;
            color: #fff;
            border: none;
            border-radius: 4px;
            padding: 4px 10px;
            font-size: 11px;
            font-weight: 600;
            cursor: pointer;
          }
          .comment-btn-secondary {
            background: transparent;
            color: #94a3b8;
            border: 1px solid rgba(255,255,255,0.15);
            border-radius: 4px;
            padding: 4px 8px;
            font-size: 11px;
            cursor: pointer;
          }
          .comment-btn-secondary:hover {
            color: #f87171;
            border-color: #f87171;
          }

          /* ── FLYING REACTIONS (Figma-style) ── */
          .flying-reaction {
            position: fixed;
            pointer-events: none;
            user-select: none;
            font-size: 26px;
            z-index: 100000;
            will-change: transform, opacity;
            animation: flyUpAndFade 1.8s cubic-bezier(0.22, 1, 0.36, 1) forwards;
          }
          @keyframes flyUpAndFade {
            0% {
              opacity: 1;
              transform: translate(0, 0) scale(0.6) rotate(0deg);
            }
            30% {
              opacity: 1;
              transform: translate(var(--drift-x, 15px), -45px) scale(1.25) rotate(var(--rot, 10deg));
            }
            100% {
              opacity: 0;
              transform: translate(var(--drift-end-x, 25px), -150px) scale(0.9) rotate(var(--rot-end, -15deg));
            }
          }
          .reaction-selector-bar {
            position: absolute;
            bottom: 68px;
            left: 50%;
            transform: translateX(-50%);
            background: #181825;
            border: 1px solid rgba(255, 255, 255, 0.16);
            border-radius: 24px;
            padding: 4px 8px;
            display: flex;
            align-items: center;
            gap: 4px;
            box-shadow: 0 8px 30px rgba(0,0,0,0.6);
            z-index: 1000;
            animation: popIn 0.15s ease-out;
          }
          @keyframes popIn {
            from { opacity: 0; transform: translateX(-50%) scale(0.85); }
            to { opacity: 1; transform: translateX(-50%) scale(1); }
          }
          .reaction-btn {
            background: transparent;
            border: none;
            font-size: 18px;
            cursor: pointer;
            padding: 4px 6px;
            border-radius: 50%;
            transition: transform 0.15s, background 0.15s;
            line-height: 1;
          }
          .reaction-btn:hover {
            transform: scale(1.3);
            background: rgba(255,255,255,0.1);
          }

          /* ── STATUS BAR ── */
          .status-bar {
            height: 24px;
            background: var(--bg-surface);
            border-top: 1px solid var(--border-color);
            display: flex;
            align-items: center;
            padding: 0 14px;
            gap: 16px;
            font-size: 11px;
            color: var(--text-secondary);
            flex-shrink: 0;
          }
          .status-dot { width: 6px; height: 6px; border-radius: 50%; background: var(--success); }
          .status-dot.error { background: var(--danger); }

          /* Scrollbar */
          ::-webkit-scrollbar { width: 4px; height: 4px; }
          ::-webkit-scrollbar-track { background: transparent; }
          ::-webkit-scrollbar-thumb { background: #374151; border-radius: 2px; }

          /* ── PAGES ── */
          .page-item {
            transition: background 0.15s;
          }
          .page-item:hover {
            background: rgba(255, 255, 255, 0.08) !important;
          }

          /* ── GRID OVERLAY ── */
          .grid-overlay {
            position: absolute;
            inset: 0;
            pointer-events: none;
            background-image:
              linear-gradient(to right, rgba(255, 255, 255, 0.05) 1px, transparent 1px),
              linear-gradient(to bottom, rgba(255, 255, 255, 0.05) 1px, transparent 1px);
            background-size: 8px 8px;
            z-index: 1;
          }

          /* ── RULERS & GUIDES ── */
          #glide-rulers-corner {
            border-right: 1px solid var(--border-color);
            border-bottom: 1px solid var(--border-color);
            background: var(--bg-surface);
          }
          #glide-ruler-h {
            border-bottom: 1px solid var(--border-color);
            background: var(--bg-surface);
          }
          #glide-ruler-v {
            border-right: 1px solid var(--border-color);
            background: var(--bg-surface);
          }

          /* ── TOAST NOTIFICATIONS ── */
          .toast-container {
            position: absolute;
            bottom: 24px;
            left: 50%;
            transform: translateX(-50%);
            z-index: 10000;
            display: flex;
            flex-direction: column;
            gap: 8px;
            pointer-events: none;
          }
          .toast {
            pointer-events: auto;
            background: rgba(15, 23, 42, 0.95);
            border: 1px solid rgba(255, 255, 255, 0.1);
            color: var(--text-primary);
            padding: 8px 16px;
            border-radius: 8px;
            font-size: 12px;
            display: flex;
            align-items: center;
            gap: 8px;
            box-shadow: 0 10px 15px -3px rgba(0, 0, 0, 0.5), 0 4px 6px -2px rgba(0, 0, 0, 0.5);
            animation: slideUp 0.2s ease-out;
          }
          .toast.success {
            border-left: 4px solid var(--success);
          }
          .toast.error {
            border-left: 4px solid var(--danger);
          }
          .toast-undo {
            color: var(--accent-color);
            text-decoration: underline;
            cursor: pointer;
            margin-left: 8px;
            font-weight: 600;
          }
          @keyframes slideUp {
            from { transform: translateY(12px); opacity: 0; }
            to { transform: translateY(0); opacity: 1; }
          }

          /* ── SAVE FLASH RING ── */
          @keyframes glide-save-ring {
            0%   { opacity: 0.9; transform: translate(-50%, -50%) scale(0.92); }
            60%  { opacity: 0.4; transform: translate(-50%, -50%) scale(1.04); }
            100% { opacity: 0;   transform: translate(-50%, -50%) scale(1.1); }
          }
          .glide-save-flash {
            position: fixed;
            left: 50%;
            bottom: 32px;
            transform: translate(-50%, -50%);
            width: 52px;
            height: 20px;
            border-radius: 99px;
            background: rgba(52,211,153,0.18);
            border: 1.5px solid rgba(52,211,153,0.7);
            pointer-events: none;
            z-index: 9999;
            animation: glide-save-ring 0.55s cubic-bezier(0.22, 1, 0.36, 1) forwards;
            display: flex;
            align-items: center;
            justify-content: center;
            font-size: 10px;
            color: rgba(52,211,153,0.9);
            font-weight: 700;
            letter-spacing: 0.05em;
          }

          /* ── WRITEBACK MODE SEGMENTED TOGGLE (INSTANT vs STAGED) ── */
          .writeback-mode-pill {
            display: inline-flex;
            align-items: center;
            background: rgba(15, 23, 42, 0.85);
            border: 1px solid var(--border-color);
            border-radius: 9999px;
            padding: 2px;
            gap: 2px;
            user-select: none;
            box-shadow: inset 0 1px 2px rgba(0, 0, 0, 0.4);
          }
          .writeback-mode-btn {
            display: inline-flex;
            align-items: center;
            gap: 6px;
            padding: 3px 10px;
            border-radius: 9999px;
            border: 1px solid transparent;
            background: transparent;
            color: var(--text-secondary);
            font-size: 11px;
            font-weight: 500;
            font-family: inherit;
            cursor: pointer;
            transition: all 0.15s ease;
            line-height: 1.2;
            white-space: nowrap;
          }
          .writeback-mode-btn:hover {
            color: var(--text-primary);
            background: rgba(255, 255, 255, 0.06);
          }
          .writeback-mode-btn.active[data-mode="live"] {
            background: rgba(16, 185, 129, 0.18);
            color: #34d399;
            font-weight: 600;
            border-color: rgba(16, 185, 129, 0.4);
            box-shadow: 0 0 10px rgba(16, 185, 129, 0.2);
          }
          .writeback-mode-btn.active[data-mode="staged"] {
            background: rgba(56, 189, 248, 0.18);
            color: #38bdf8;
            font-weight: 600;
            border-color: rgba(56, 189, 248, 0.4);
            box-shadow: 0 0 10px rgba(56, 189, 248, 0.2);
          }
          .writeback-mode-btn .mode-dot {
            width: 6px;
            height: 6px;
            border-radius: 50%;
            background: currentColor;
            opacity: 0.5;
            transition: all 0.15s ease;
          }
          .writeback-mode-btn.active .mode-dot {
            opacity: 1;
            box-shadow: 0 0 6px currentColor;
          }

          /* ── STAGED EDITS ACTION BAR ── */
          .staging-bar {
            position: absolute;
            bottom: 24px;
            left: 50%;
            transform: translateX(-50%);
            background: rgba(18, 24, 38, 0.95);
            backdrop-filter: blur(12px);
            -webkit-backdrop-filter: blur(12px);
            border: 1px solid rgba(56, 189, 248, 0.35);
            border-radius: 9999px;
            box-shadow: 0 12px 36px -4px rgba(0, 0, 0, 0.6), 0 0 0 1px rgba(255, 255, 255, 0.05);
            display: none;
            align-items: center;
            gap: 12px;
            padding: 6px 14px;
            z-index: 1000;
            font-family: inherit;
            animation: stagingBarSlideUp 0.2s cubic-bezier(0.16, 1, 0.3, 1);
          }
          @keyframes stagingBarSlideUp {
            from { opacity: 0; transform: translate(-50%, 12px); }
            to { opacity: 1; transform: translate(-50%, 0); }
          }
          .staging-badge {
            display: inline-flex;
            align-items: center;
            gap: 6px;
            background: rgba(56, 189, 248, 0.15);
            color: #38bdf8;
            font-size: 11px;
            font-weight: 600;
            padding: 3px 10px;
            border-radius: 9999px;
            letter-spacing: 0.2px;
          }
          .staging-badge-dot {
            width: 6px;
            height: 6px;
            border-radius: 50%;
            background: #38bdf8;
            box-shadow: 0 0 8px #38bdf8;
          }
          .staging-btn {
            height: 28px;
            padding: 0 12px;
            font-size: 11px;
            font-weight: 500;
            border-radius: 9999px;
            border: none;
            cursor: pointer;
            display: inline-flex;
            align-items: center;
            gap: 6px;
            transition: all 0.15s ease;
            user-select: none;
          }
          .staging-btn.secondary {
            background: rgba(255, 255, 255, 0.08);
            color: #e2e8f0;
            border: 1px solid rgba(255, 255, 255, 0.12);
          }
          .staging-btn.secondary:hover {
            background: rgba(255, 255, 255, 0.14);
            color: #ffffff;
          }
          .staging-btn.danger {
            background: rgba(244, 63, 94, 0.12);
            color: #fb7185;
            border: 1px solid rgba(244, 63, 94, 0.25);
          }
          .staging-btn.danger:hover {
            background: rgba(244, 63, 94, 0.22);
            color: #ffffff;
          }
          .staging-btn.primary {
            background: #38bdf8;
            color: #0f172a;
            font-weight: 600;
          }
          .staging-btn.primary:hover {
            background: #7dd3fc;
            box-shadow: 0 0 16px rgba(56, 189, 248, 0.4);
          }

          /* ── BRANCHING DIALOG ── */
          .modal-overlay {
            position: fixed;
            inset: 0;
            background: rgba(0, 0, 0, 0.7);
            display: flex;
            align-items: center;
            justify-content: center;
            z-index: 20000;
            backdrop-filter: blur(4px);
          }
          .modal-content {
            background: #1e1e1e;
            border: 1px solid var(--border-color);
            border-radius: 12px;
            width: 400px;
            padding: 24px;
            box-shadow: 0 20px 25px -5px rgba(0, 0, 0, 0.7), 0 10px 10px -5px rgba(0, 0, 0, 0.7);
          }
          .modal-header {
            display: flex;
            align-items: center;
            gap: 10px;
            margin-bottom: 16px;
          }
          .modal-title {
            font-size: 16px;
            font-weight: 600;
            color: var(--text-primary);
          }
          .modal-body {
            color: var(--text-secondary);
            font-size: 13px;
            line-height: 1.5;
            margin-bottom: 20px;
          }
          .modal-input {
            width: 100%;
            background: #2a2a2a;
            border: 1px solid #3a3a3a;
            color: var(--text-primary);
            padding: 8px 12px;
            border-radius: 6px;
            font-size: 12px;
          }
          .modal-input:focus {
            border-color: var(--accent-color);
          }
          .modal-footer {
            display: flex;
            justify-content: flex-end;
            gap: 8px;
          }
          .history-row:hover {
            background: rgba(255,255,255,0.04) !important;
          }
          .history-row.current:hover {
            background: rgba(13, 153, 255, 0.15) !important;
          }

          /* Sleek Custom Scrollbars */
          ::-webkit-scrollbar {
            width: 6px;
            height: 6px;
          }
          ::-webkit-scrollbar-track {
            background: transparent;
          }
          ::-webkit-scrollbar-thumb {
            background: rgba(255, 255, 255, 0.12);
            border-radius: 3px;
          }
          ::-webkit-scrollbar-thumb:hover {
            background: rgba(255, 255, 255, 0.25);
          }

          /* Figma-like Align Buttons */
          .align-btn {
            background: transparent;
            border: none;
            color: var(--text-secondary);
            cursor: pointer;
            padding: 4px;
            border-radius: 4px;
            display: flex;
            align-items: center;
            justify-content: center;
            transition: all 0.12s;
          }
          .align-btn:hover {
            color: var(--text-primary);
            background: rgba(255, 255, 255, 0.06);
          }
          .align-btn:active {
            color: var(--accent-color);
            background: rgba(13, 153, 255, 0.12);
          }

          /* Inspector Design | Code Tabs & Paper-style Read-only Code Panel (E6) */
          .inspector-tabs {
            display: flex;
            gap: 2px;
            padding: 6px 8px;
            border-bottom: 1px solid var(--border-color);
            background: var(--bg-surface);
            flex-shrink: 0;
          }
          .inspector-tab {
            flex: 1;
            height: 24px;
            border: 1px solid transparent;
            border-radius: 5px;
            background: transparent;
            color: var(--text-secondary);
            font-family: inherit;
            font-size: 11px;
            font-weight: 600;
            cursor: pointer;
            transition: background 0.12s, color 0.12s;
          }
          .inspector-tab:hover {
            color: var(--text-primary);
            background: rgba(255, 255, 255, 0.05);
          }
          .inspector-tab.active {
            color: var(--text-primary);
            background: var(--bg-element);
            border-color: var(--border-color);
          }
          .code-panel {
            display: none;
            flex-direction: column;
            flex: 1;
            min-height: 0;
            background: #141418;
          }
          .code-panel-bar {
            display: flex;
            flex-direction: column;
            gap: 6px;
            padding: 8px 10px;
            border-bottom: 1px solid var(--border-color);
            background: var(--bg-surface);
            flex-shrink: 0;
          }
          .code-panel-meta {
            display: flex;
            align-items: center;
            justify-content: space-between;
            gap: 6px;
            min-width: 0;
          }
          .code-panel-file {
            font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
            font-size: 11px;
            color: var(--text-primary);
            white-space: nowrap;
            overflow: hidden;
            text-overflow: ellipsis;
            min-width: 0;
          }
          .code-panel-lines {
            font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
            font-size: 10px;
            color: #93c5fd;
            background: rgba(13, 153, 255, 0.14);
            border: 1px solid rgba(13, 153, 255, 0.35);
            border-radius: 4px;
            padding: 1px 5px;
            white-space: nowrap;
            flex-shrink: 0;
          }
          .code-panel-actions {
            display: flex;
            align-items: center;
            gap: 6px;
          }
          .code-panel-btn {
            height: 24px;
            padding: 0 8px;
            border-radius: 5px;
            border: 1px solid var(--border-color);
            background: var(--bg-element);
            color: var(--text-primary);
            font-family: inherit;
            font-size: 11px;
            font-weight: 500;
            cursor: pointer;
            display: inline-flex;
            align-items: center;
            gap: 4px;
          }
          .code-panel-btn:hover:not(:disabled) {
            background: rgba(255, 255, 255, 0.1);
          }
          .code-panel-btn:disabled {
            opacity: 0.45;
            cursor: not-allowed;
          }
          .code-panel-badge {
            margin-left: auto;
            font-size: 10px;
            color: var(--text-secondary);
          }
          .code-panel-notice {
            padding: 6px 10px;
            font-size: 11px;
            color: #fde68a;
            background: rgba(245, 158, 11, 0.12);
            border-bottom: 1px solid rgba(245, 158, 11, 0.3);
            flex-shrink: 0;
          }
          .code-panel-scroll {
            flex: 1;
            min-height: 0;
            overflow: auto;
            padding: 8px 0;
            font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
            font-size: 11.5px;
            line-height: 1.55;
            tab-size: 2;
            color: #e2e8f0;
          }
          .code-panel-empty {
            padding: 24px 14px;
            text-align: center;
            color: var(--text-secondary);
            font-family: inherit;
            font-size: 12px;
            line-height: 1.5;
          }
          .code-line {
            display: flex;
            align-items: stretch;
            padding: 0 10px 0 0;
            border-left: 2px solid transparent;
            white-space: pre;
            min-width: max-content;
          }
          .code-line.active {
            background: rgba(13, 153, 255, 0.15);
            border-left-color: var(--accent-color);
          }
          .code-ln {
            width: 38px;
            padding: 0 8px 0 6px;
            text-align: right;
            color: #6b7280;
            user-select: none;
            flex-shrink: 0;
          }
          .code-line.active .code-ln {
            color: #93c5fd;
            font-weight: 600;
          }
          .code-txt {
            white-space: pre;
          }
          .tok-comment { color: #9ca3af; font-style: italic; }
          .tok-string { color: #86efac; }
          .tok-keyword { color: #f9a8d4; }
          .tok-tag { color: #7dd3fc; }
          .tok-attr { color: #c4b5fd; }
          .tok-number { color: #fdba74; }
          .tok-punctuation { color: #94a3b8; }

          /* Assets Board Panel (E5) */
          .assets-toolbar {
            display: flex;
            flex-direction: column;
            gap: 6px;
            padding: 8px 10px;
            border-bottom: 1px solid var(--border-color);
            flex-shrink: 0;
          }
          .assets-search {
            width: 100%;
            box-sizing: border-box;
            background: rgba(255, 255, 255, 0.05);
            border: 1px solid var(--border-color);
            border-radius: 5px;
            padding: 5px 8px;
            color: var(--text-primary);
            font-family: inherit;
            font-size: 11px;
            outline: none;
          }
          .assets-cats {
            display: flex;
            flex-wrap: wrap;
            gap: 4px;
          }
          .assets-cat-btn {
            border: 1px solid var(--border-color);
            background: transparent;
            color: var(--text-secondary);
            border-radius: 4px;
            padding: 2px 6px;
            font-family: inherit;
            font-size: 10px;
            font-weight: 600;
            cursor: pointer;
          }
          .assets-cat-btn.active {
            color: var(--text-primary);
            background: var(--bg-element);
            border-color: var(--accent-color);
          }
          .assets-grid {
            display: grid;
            grid-template-columns: 1fr;
            gap: 8px;
            padding: 10px;
            overflow-y: auto;
            flex: 1;
            min-height: 0;
            align-content: start;
          }
          .asset-card {
            display: flex;
            flex-direction: column;
            gap: 6px;
            background: rgba(255, 255, 255, 0.03);
            border: 1px solid var(--border-color);
            border-radius: 6px;
            padding: 8px;
          }
          .asset-card[draggable="true"] {
            cursor: grab;
          }
          .asset-card[draggable="true"]:hover {
            border-color: rgba(13, 153, 255, 0.6);
          }
          .asset-thumb-box {
            height: 76px;
            border-radius: 4px;
            background: #141418;
            border: 1px solid rgba(255, 255, 255, 0.07);
            display: flex;
            align-items: center;
            justify-content: center;
            overflow: hidden;
          }
          .asset-thumb-box img {
            max-width: 100%;
            max-height: 100%;
            object-fit: contain;
            display: block;
          }
          .asset-thumb-badge {
            font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
            font-size: 11px;
            font-weight: 600;
            color: var(--text-secondary);
            text-transform: uppercase;
            padding: 4px 8px;
            border-radius: 4px;
            background: rgba(255, 255, 255, 0.06);
          }
          .asset-name {
            font-size: 11px;
            font-weight: 600;
            color: var(--text-primary);
            white-space: nowrap;
            overflow: hidden;
            text-overflow: ellipsis;
          }
          .asset-sub {
            display: flex;
            align-items: center;
            justify-content: space-between;
            gap: 6px;
            font-size: 10px;
            color: var(--text-secondary);
          }
          .asset-usage {
            font-size: 10px;
            padding: 1px 5px;
            border-radius: 4px;
            background: rgba(34, 197, 94, 0.14);
            color: #86efac;
            white-space: nowrap;
          }
          .asset-usage.unused {
            background: rgba(255, 255, 255, 0.06);
            color: var(--text-secondary);
          }
          .asset-actions {
            display: flex;
            gap: 6px;
          }
          .asset-btn {
            flex: 1;
            height: 24px;
            border-radius: 5px;
            border: 1px solid var(--border-color);
            background: var(--bg-element);
            color: var(--text-primary);
            font-family: inherit;
            font-size: 10.5px;
            font-weight: 500;
            cursor: pointer;
          }
          .asset-btn:hover {
            background: rgba(255, 255, 255, 0.1);
          }
          .asset-drop-shield {
            position: absolute;
            inset: 0;
            z-index: 15;
            display: none;
            align-items: center;
            justify-content: center;
            background: rgba(13, 153, 255, 0.12);
            border: 2px dashed var(--accent-color);
            box-sizing: border-box;
          }
          .asset-drop-pill {
            background: #141418;
            color: #e2e8f0;
            border: 1px solid var(--accent-color);
            border-radius: 999px;
            padding: 6px 12px;
            font-size: 12px;
            font-weight: 600;
            pointer-events: none;
          }
          ${editorChromeCSS}`;
}
