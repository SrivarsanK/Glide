import type { GlideConfig } from '@srivarsank/core';
import { editorNavigationHTML } from './editor-navigation.js';

/** Static HTML shell markup inside `<body>` before the overlay client script. */
export function getEditorBodyMarkup(config: GlideConfig): string {
  return `        <!-- ═══════════════════════════════════ HEADER (40px HYBRID STUDIO) ═══════════════════════════════════ -->
        <header class="topbar" role="banner">
          <div class="topbar-left">
            <div class="brand-lockup" title="Glide Code-Native Visual Studio">
              <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 33 29" width="22" height="19" shape-rendering="crispEdges" role="img" aria-label="Glide"><path fill="#050508" d="M6 1h10v1h-10zM5 2h1v1h-1zM16 2h1v1h-1zM4 3h1v1h-1zM3 4h1v1h-1zM3 5h1v1h-1zM8 5h6v1h-6zM18 5h1v1h-1zM3 6h1v1h-1zM8 6h1v1h-1zM13 6h1v1h-1zM18 6h1v1h-1zM20 6h1v1h-1zM3 7h1v1h-1zM8 7h1v1h-1zM13 7h1v1h-1zM18 7h1v1h-1zM20 7h2v1h-2zM3 8h1v1h-1zM8 8h1v1h-1zM13 8h1v1h-1zM18 8h1v1h-1zM20 8h1v1h-1zM22 8h1v1h-1zM3 9h1v1h-1zM8 9h1v1h-1zM13 9h1v1h-1zM18 9h1v1h-1zM20 9h1v1h-1zM23 9h1v1h-1zM3 10h1v1h-1zM8 10h1v1h-1zM13 10h1v1h-1zM18 10h1v1h-1zM20 10h1v1h-1zM24 10h1v1h-1zM3 11h1v1h-1zM8 11h1v1h-1zM13 11h1v1h-1zM18 11h1v1h-1zM20 11h1v1h-1zM25 11h1v1h-1zM3 12h1v1h-1zM8 12h1v1h-1zM13 12h1v1h-1zM18 12h1v1h-1zM20 12h1v1h-1zM26 12h1v1h-1zM3 13h1v1h-1zM8 13h1v1h-1zM13 13h1v1h-1zM18 13h1v1h-1zM20 13h1v1h-1zM27 13h1v1h-1zM3 14h1v1h-1zM8 14h6v1h-6zM18 14h1v1h-1zM20 14h1v1h-1zM28 14h1v1h-1zM3 15h1v1h-1zM18 15h1v1h-1zM20 15h1v1h-1zM29 15h1v1h-1zM4 16h1v1h-1zM18 16h1v1h-1zM20 16h1v1h-1zM30 16h1v1h-1zM5 17h1v1h-1zM18 17h1v1h-1zM20 17h1v1h-1zM31 17h1v1h-1zM6 18h8v1h-8zM18 18h1v1h-1zM20 18h1v1h-1zM27 18h5v1h-5zM4 19h4v1h-4zM13 19h1v1h-1zM18 19h1v1h-1zM20 19h1v1h-1zM27 19h1v1h-1zM3 20h1v1h-1zM8 20h1v1h-1zM13 20h1v1h-1zM18 20h1v1h-1zM20 20h1v1h-1zM23 20h2v1h-2zM28 20h1v1h-1zM3 21h1v1h-1zM8 21h6v1h-6zM18 21h1v1h-1zM20 21h1v1h-1zM22 21h1v1h-1zM24 21h1v1h-1zM28 21h1v1h-1zM3 22h1v1h-1zM18 22h1v1h-1zM20 22h2v1h-2zM25 22h1v1h-1zM29 22h1v1h-1zM4 23h1v1h-1zM17 23h1v1h-1zM25 23h1v1h-1zM29 23h1v1h-1zM5 24h1v1h-1zM16 24h1v1h-1zM26 24h1v1h-1zM28 24h1v1h-1zM6 25h10v1h-10zM26 25h2v1h-2z"/><path fill="#ffffff" d="M6 2h10v1h-10zM5 3h1v1h-1zM16 3h1v1h-1zM20 3h1v1h-1zM4 4h1v1h-1zM17 4h2v1h-2zM20 4h1v1h-1zM22 4h1v1h-1zM22 9h1v1h-1zM23 10h1v1h-1zM24 11h1v1h-1zM25 12h1v1h-1zM26 13h1v1h-1zM27 14h1v1h-1zM28 15h1v1h-1zM29 16h1v1h-1zM27 17h4v1h-4zM26 18h1v1h-1zM26 19h1v1h-1zM27 20h1v1h-1zM27 21h1v1h-1zM28 22h1v1h-1zM28 23h1v1h-1z"/><path fill="#a4a8b6" d="M20 2h1v1h-1zM17 3h1v1h-1zM23 3h1v1h-1z"/><path fill="#f6f7fa" d="M6 3h10v1h-10zM5 4h12v1h-12zM5 5h3v1h-3zM15 5h3v1h-3zM5 6h3v1h-3zM15 6h3v1h-3zM5 7h3v1h-3zM15 7h3v1h-3zM5 8h3v1h-3zM15 8h3v1h-3zM5 9h3v1h-3zM15 9h3v1h-3z"/><path fill="#dadce4" d="M4 5h1v1h-1zM14 5h1v1h-1zM4 6h1v1h-1zM14 6h1v1h-1zM4 7h1v1h-1zM14 7h1v1h-1zM4 8h1v1h-1zM14 8h1v1h-1zM4 9h1v1h-1zM14 9h1v1h-1z"/><path fill="#646876" d="M2 6h1v1h-1zM10 6h1v1h-1zM12 6h1v1h-1zM1 7h1v1h-1zM9 7h1v1h-1zM11 7h1v1h-1zM2 8h1v1h-1zM12 8h1v1h-1zM1 9h1v1h-1zM11 9h1v1h-1zM2 10h1v1h-1zM12 10h1v1h-1zM1 11h1v1h-1zM11 11h1v1h-1zM2 12h1v1h-1zM12 12h1v1h-1zM1 13h1v1h-1zM11 13h1v1h-1zM2 14h1v1h-1zM1 15h1v1h-1zM2 16h1v1h-1zM1 17h1v1h-1zM3 17h1v1h-1zM2 18h1v1h-1zM4 18h1v1h-1zM3 19h1v1h-1zM9 19h1v1h-1zM11 19h1v1h-1zM10 20h1v1h-1zM12 20h1v1h-1zM2 22h1v1h-1zM1 23h1v1h-1zM3 23h1v1h-1zM2 24h1v1h-1zM4 24h1v1h-1zM1 25h1v1h-1zM3 25h1v1h-1zM5 25h1v1h-1zM2 26h1v1h-1zM4 26h1v1h-1zM6 26h1v1h-1zM8 26h1v1h-1zM10 26h1v1h-1zM12 26h1v1h-1zM3 27h1v1h-1zM5 27h1v1h-1zM7 27h1v1h-1zM9 27h1v1h-1zM11 27h1v1h-1z"/><path fill="#16171d" d="M9 6h1v1h-1zM11 6h1v1h-1zM2 7h1v1h-1zM10 7h1v1h-1zM12 7h1v1h-1zM1 8h1v1h-1zM11 8h1v1h-1zM2 9h1v1h-1zM12 9h1v1h-1zM1 10h1v1h-1zM11 10h1v1h-1zM2 11h1v1h-1zM12 11h1v1h-1zM1 12h1v1h-1zM11 12h1v1h-1zM2 13h1v1h-1zM12 13h1v1h-1zM1 14h1v1h-1zM2 15h1v1h-1zM1 16h1v1h-1zM3 16h1v1h-1zM2 17h1v1h-1zM4 17h1v1h-1zM1 18h1v1h-1zM3 18h1v1h-1zM5 18h1v1h-1zM2 19h1v1h-1zM8 19h1v1h-1zM10 19h1v1h-1zM12 19h1v1h-1zM9 20h1v1h-1zM11 20h1v1h-1zM2 23h1v1h-1zM1 24h1v1h-1zM3 24h1v1h-1zM2 25h1v1h-1zM4 25h1v1h-1zM3 26h1v1h-1zM5 26h1v1h-1zM7 26h1v1h-1zM9 26h1v1h-1zM11 26h1v1h-1zM13 26h1v1h-1zM4 27h1v1h-1zM6 27h1v1h-1zM8 27h1v1h-1zM10 27h1v1h-1zM12 27h1v1h-1z"/><path fill="#92949c" d="M21 8h1v1h-1zM21 9h1v1h-1zM21 10h1v1h-1zM21 11h1v1h-1zM21 12h1v1h-1zM21 13h1v1h-1zM21 14h1v1h-1zM21 15h1v1h-1zM21 16h1v1h-1zM21 17h1v1h-1zM21 18h1v1h-1zM21 19h1v1h-1zM23 19h2v1h-2zM21 20h2v1h-2zM25 20h1v1h-1zM21 21h1v1h-1zM25 21h1v1h-1zM26 22h1v1h-1zM26 23h1v1h-1zM27 24h1v1h-1z"/><path fill="#7e828e" d="M4 10h1v1h-1zM14 10h1v1h-1zM4 11h1v1h-1zM14 11h1v1h-1zM4 12h1v1h-1zM14 12h1v1h-1zM4 13h1v1h-1zM14 13h1v1h-1zM4 14h1v1h-1zM14 14h1v1h-1zM4 15h1v1h-1zM5 16h1v1h-1zM6 17h8v1h-8zM14 18h1v1h-1zM14 19h1v1h-1zM4 20h1v1h-1zM14 20h1v1h-1zM4 21h1v1h-1zM14 21h1v1h-1zM4 22h1v1h-1zM17 22h1v1h-1zM5 23h1v1h-1zM16 23h1v1h-1zM6 24h10v1h-10z"/><path fill="#a8acb8" d="M5 10h2v1h-2zM15 10h2v1h-2zM5 11h2v1h-2zM15 11h2v1h-2zM5 12h2v1h-2zM15 12h2v1h-2zM5 13h2v1h-2zM15 13h2v1h-2zM5 14h2v1h-2zM15 14h2v1h-2zM5 15h12v1h-12zM6 16h11v1h-11zM14 17h3v1h-3zM15 18h2v1h-2zM15 19h2v1h-2zM5 20h2v1h-2zM15 20h2v1h-2zM5 21h2v1h-2zM15 21h2v1h-2zM5 22h12v1h-12zM6 23h10v1h-10z"/><path fill="#c4c8d2" d="M7 10h1v1h-1zM17 10h1v1h-1zM7 11h1v1h-1zM17 11h1v1h-1zM7 12h1v1h-1zM17 12h1v1h-1zM7 13h1v1h-1zM17 13h1v1h-1zM7 14h1v1h-1zM17 14h1v1h-1zM17 15h1v1h-1zM17 16h1v1h-1zM17 17h1v1h-1zM17 18h1v1h-1zM17 19h1v1h-1zM7 20h1v1h-1zM17 20h1v1h-1zM7 21h1v1h-1zM17 21h1v1h-1z"/><path fill="#dcdee4" d="M22 10h1v1h-1zM22 11h2v1h-2zM22 12h3v1h-3zM22 13h4v1h-4zM22 14h5v1h-5zM22 15h6v1h-6zM22 16h7v1h-7zM22 17h5v1h-5zM22 18h4v1h-4zM22 19h1v1h-1zM25 19h1v1h-1zM26 20h1v1h-1zM26 21h1v1h-1zM27 22h1v1h-1zM27 23h1v1h-1z"/></svg>
              <span class="logo-wordmark">glide</span>
            </div>
            <button type="button" id="toggle-left-sidebar" class="header-sidebar-btn active" title="Toggle Explorer Drawer ( [ )" aria-pressed="true">
              <i data-lucide="panel-left" id="icon-toggle-left" style="width: 16px; height: 16px;"></i>
            </button>

            <div class="popover-anchor">
              <button type="button" class="top-pill px-btn" id="btn-branch-menu" aria-expanded="false" title="Active File & Git Branch">
                <span id="header-file-name" class="pill-file-name">Glide</span>
                <span id="branch-subtitle" class="pill-branch">
                  <i data-lucide="git-branch" style="width: 12px; height: 12px;"></i>
                  <strong id="active-branch-name">main</strong>
                </span>
                <i data-lucide="chevron-down" style="width: 11px; height: 11px;"></i>
              </button>
              <div class="popover-menu" id="menu-branch" hidden>
                <div class="popover-heading">
                  <span class="px-stamp">Source Control</span>
                  <span class="popover-meta" id="git-dirty-count">0 modified</span>
                </div>
                <div class="popover-row">
                  <span class="popover-row-label"><i data-px="file" data-size="14"></i> <span id="menu-branch-file">Page</span></span>
                  <span class="popover-meta">file</span>
                </div>
                <div class="popover-row is-selected">
                  <span class="popover-row-label"><i data-px="git-branch" data-size="14"></i> <span id="menu-branch-name">main</span></span>
                  <span class="popover-meta">active</span>
                </div>
                <div class="popover-footer-actions">
                  <button type="button" class="btn-chrome-sm" id="btn-menu-new-branch">New branch</button>
                  <button type="button" class="btn-chrome-sm btn-chrome-sm--primary" id="btn-menu-publish-pr">Publish PR</button>
                </div>
              </div>
            </div>

            <div class="popover-anchor">
              <button type="button" class="top-pill px-btn" id="btn-port-pill" aria-expanded="false" title="Dev Server Target">
                <span class="px-dot px-dot--warn" id="header-port-dot"></span>
                <span class="px-mono" id="header-port-label">${config.targetPort || 4321}</span>
              </button>
              <div class="popover-menu popover-menu--wide" id="menu-port" hidden>
                <div class="popover-heading">
                  <span class="px-stamp">Dev Target</span>
                  <span class="badge-chip badge-chip--changed" id="port-menu-status">Disconnected</span>
                </div>
                <div class="popover-row">
                  <span class="popover-row-label"><i data-px="globe" data-size="14"></i> <span id="port-menu-host">localhost:${config.targetPort || 4321}</span></span>
                  <span class="popover-meta">target</span>
                </div>
                <div class="popover-field-row">
                  <label for="app-url" class="px-stamp" style="color:var(--ink-muted)">URL</label>
                  <input type="text" id="app-url" value="${config.targetPort ? `http://localhost:${config.targetPort}` : 'http://localhost:4321'}">
                </div>
                <div class="popover-footer-actions">
                  <button type="button" class="connection-btn disconnected" id="btn-load" style="flex:1;">Disconnected</button>
                  <button type="button" class="btn-chrome-sm" id="btn-port-reload">Reload Frame</button>
                </div>
              </div>
            </div>
          </div>

          <div class="topbar-center">
            <div class="popover-anchor">
              <button type="button" class="top-pill px-btn" id="btn-route-pill" aria-expanded="false" title="Switch Route">
                <i data-px="file" data-size="13"></i>
                <span class="px-mono" id="header-route-label">/</span>
                <i data-px="chevron-down" style="width: 11px; height: 11px;"></i>
              </button>
              <div class="popover-menu" id="menu-route" hidden>
                <div class="popover-heading">
                  <span class="px-stamp">App Routes</span>
                  <span class="popover-meta" id="route-menu-count">0 routes</span>
                </div>
                <div id="route-menu-list" class="popover-scroll-list"></div>
              </div>
            </div>

            <div class="segmented" role="group" aria-label="Viewport Presets">
              <button type="button" class="seg-btn px-mono" data-vp="1440">1440</button>
              <button type="button" class="seg-btn px-mono" data-vp="768">768</button>
              <button type="button" class="seg-btn px-mono" data-vp="390">390</button>
              <div class="custom-dropdown vp-presets-anchor" id="viewport-dropdown-container">
                <button type="button" class="seg-btn px-btn vp-presets-trigger" id="viewport-dropdown-trigger" aria-expanded="false" aria-haspopup="listbox" title="All Figma Frame Resolutions &amp; Custom Size">
                  <span id="viewport-trigger-text">Desktop</span>
                  <i data-px="chevron-down" data-size="11"></i>
                </button>
                <div class="dropdown-menu vp-presets-menu" id="viewport-dropdown-menu" style="display: none;">
                  <div class="vp-menu-head">
                    <div class="vp-search-wrap">
                      <i data-px="search" data-size="12"></i>
                      <input type="text" id="viewport-preset-search" class="vp-menu-search" placeholder="Filter Figma frames..." autocomplete="off" aria-label="Filter Figma frame resolutions">
                    </div>
                    <div class="vp-dims-row">
                      <label class="vp-dim-field" title="Viewport Width">
                        <span class="px-stamp">W</span>
                        <input type="number" id="viewport-width-input" class="vp-dims-input" value="${config.defaultViewport.width}" min="100" max="4000" title="Viewport Width">
                      </label>
                      <span class="vp-dim-x">&times;</span>
                      <label class="vp-dim-field" title="Viewport Height">
                        <span class="px-stamp">H</span>
                        <input type="number" id="viewport-height-input" class="vp-dims-input" value="${config.defaultViewport.height}" min="100" max="4000" placeholder="Auto" title="Viewport Height">
                      </label>
                      <button type="button" class="icon-square-btn vp-swap-btn" id="btn-viewport-swap" title="Swap width and height (Portrait / Landscape)" aria-label="Swap width and height">
                        <i data-px="flip-horizontal" data-size="13"></i>
                      </button>
                    </div>
                  </div>
                  <div class="vp-preset-list" id="viewport-preset-list" role="listbox" aria-label="Figma Frame Presets"></div>
                </div>
              </div>
              <button type="button" class="seg-btn px-btn" id="btn-breakpoints" aria-pressed="false" title="Show this page at every breakpoint">
                <i data-px="breakpoints" data-size="14"></i>
              </button>
            </div>

            <div class="popover-anchor">
              <button type="button" class="top-pill px-btn" id="btn-canvas-prefs" aria-expanded="false" aria-label="Canvas Guides &amp; Preferences" title="Canvas Guides, Grid, Snap &amp; Branching">
                <i data-px="rulers" data-size="14"></i>
                <span>Guides</span>
                <i data-px="chevron-down" style="width: 11px; height: 11px;"></i>
              </button>
              <div class="popover-menu popover-menu--wide" id="menu-canvas-prefs" hidden>
                <div class="popover-heading">
                  <span class="px-stamp">Canvas Precision</span>
                  <span class="popover-meta">8px grid</span>
                </div>
                <button type="button" class="popover-row" id="toggle-rulers-row">
                  <span class="popover-row-label"><i data-px="rulers" data-size="14"></i> Rulers &amp; Guides</span>
                  <span class="popover-meta is-on" id="state-rulers">On</span>
                </button>
                <button type="button" class="popover-row" id="toggle-grid-row">
                  <span class="popover-row-label"><i data-px="grid" data-size="14"></i> 8px Overlay Grid</span>
                  <span class="popover-meta" id="state-grid">Off</span>
                </button>
                <button type="button" class="popover-row" id="toggle-snap-obj-row">
                  <span class="popover-row-label"><i data-px="magnet" data-size="14"></i> Snap to Objects</span>
                  <span class="popover-meta is-on" id="state-snap-obj">On</span>
                </button>
                <button type="button" class="popover-row" id="toggle-snap-pixel-row">
                  <span class="popover-row-label"><i data-px="hash" data-size="14"></i> Snap to Pixel Grid</span>
                  <span class="popover-meta is-on" id="state-snap-pixel">On</span>
                </button>
                <button type="button" class="popover-row" id="toggle-branching-row">
                  <span class="popover-row-label"><i data-px="git-branch" data-size="14"></i> Git Branching Mode</span>
                  <span class="popover-meta" id="state-branching">Off</span>
                </button>
              </div>
            </div>
          </div>

          <div class="topbar-right">
            <div class="writeback-mode-pill" id="writeback-mode-pill" role="radiogroup" aria-label="Code Writeback Mode" title="Target Write Mode: Instant writes directly to disk, Staged buffers edits with Apply button">
              <button type="button" class="writeback-mode-btn" id="mode-btn-live" data-mode="live" title="⚡ Instant Mode: visual edits write directly to source code on disk immediately">
                <span class="mode-dot live"></span>
                <span class="mode-label">Instant</span>
              </button>
              <button type="button" class="writeback-mode-btn active" id="mode-btn-staged" data-mode="staged" title="📦 Staged Mode: buffer edits in memory, click Apply to write">
                <span class="mode-dot staged"></span>
                <span class="mode-label">Staged</span>
                <span class="staged-count-badge" id="staged-count-pill" hidden>0</span>
              </button>
            </div>

            <button type="button" class="top-pill px-btn" id="btn-live-preview" aria-pressed="false" title="Open the Live Preview panel (animations, parallax, scrolling, and interactions)">
              <i data-px="live-preview" data-size="14"></i>
              <span>Live</span>
            </button>

            <div class="zoom-group">
              <button type="button" class="zoom-step-btn" id="zoom-out" title="Zoom out" aria-label="Zoom out">&minus;</button>
              <button type="button" class="zoom-pct-btn" id="zoom-label" popovertarget="editor-zoom-menu" aria-label="Canvas zoom options">100%</button>
              <button type="button" class="zoom-step-btn" id="zoom-in" title="Zoom in" aria-label="Zoom in">+</button>
              <button type="button" class="zoom-fit-btn" id="zoom-fit" title="Fit (Ctrl+0)">Fit</button>
            </div>

            <button type="button" class="top-pill top-pill-ico px-btn" id="btn-move-to-canvas" title="Keep the selected element in source, outside the rendered frame" aria-label="Move to canvas">
              <i data-px="detach" data-size="14"></i>
            </button>

            <button type="button" class="top-pill top-pill-ico px-btn" id="btn-theme-toggle" title="Carbon Obsidian Dark (click for Daylight Ash Light)" aria-label="Toggle theme" aria-pressed="false">
              <i data-px="moon" data-size="15"></i>
            </button>

            <button type="button" id="toggle-right-sidebar" class="header-sidebar-btn active" title="Toggle Properties Panel ( ] )" aria-pressed="true">
              <i data-lucide="panel-right" id="icon-toggle-right" style="width: 16px; height: 16px;"></i>
            </button>
          </div>

          <!-- Hidden legacy state bridge controls -->
          <div class="device-bar" id="device-bar" style="display: none !important;">
            <button class="device-btn" data-width="320" title="Mobile S">320</button>
            <button class="device-btn" data-width="375" title="Mobile M">375</button>
            <button class="device-btn" data-width="425" title="Mobile L">425</button>
            <button class="device-btn" data-width="768" title="Tablet">768</button>
            <button class="device-btn" data-width="1024" title="Laptop">1024</button>
            <button class="device-btn active" data-width="${config.defaultViewport.width}" title="Desktop">${config.defaultViewport.width}</button>
            <button class="device-btn" data-width="2560" title="4K">4K</button>
            <input class="device-custom-input" id="custom-width" type="number" placeholder="Custom" title="Custom width (px)">
            <button class="device-btn active" id="btn-snap-object" title="Snap to Sibling Objects">Snap Obj</button>
            <button class="device-btn active" id="btn-snap-pixel" title="Snap to Pixel Grid">Snap Pixel</button>
            <button class="device-btn" id="btn-toggle-grid" title="Toggle 8px Grid Overlay (Shift+G)">Grid</button>
            <button class="device-btn active" id="btn-toggle-guides" title="Toggle Rulers & Guides (Ctrl+;)">Guides</button>
            <button class="device-btn" id="btn-branching" title="Git Branching Mode">Branch</button>
          </div>
        </header>
        ${editorNavigationHTML}

        <!-- ═══════════════════════════════════ MAIN LAYOUT ═══════════════════════════════════ -->
        <div class="main-container">

          <!-- 42px 8-BIT ICON RAIL -->
          <nav class="left-rail" aria-label="Workspace Sections">
            <div class="rail-group">
              <button type="button" class="rail-btn is-active" data-rail="layers" title="Layers (1)" aria-pressed="true">
                <i data-px="layers" data-size="16"></i>
              </button>
              <button type="button" class="rail-btn" id="btn-toggle-pages" data-rail="pages" title="Pages &amp; Routes (2)" aria-pressed="false">
                <i data-px="file" data-size="16"></i>
              </button>
              <button type="button" class="rail-btn" id="btn-toggle-assets" data-rail="assets" title="Assets Board (Ctrl+Alt+A)" aria-pressed="false">
                <i data-px="image" id="icon-toggle-assets" data-size="16"></i>
              </button>
              <button type="button" class="rail-btn" id="btn-toggle-history" data-rail="history" title="History (Ctrl+Alt+H)" aria-pressed="false">
                <i data-px="clock" id="icon-toggle-history" data-size="16"></i>
                <span class="rail-dot" id="rail-history-dot" hidden></span>
              </button>
              <button type="button" class="rail-btn" id="btn-toggle-mcp" data-rail="mcp" title="MCP Agent Hub (5)" aria-pressed="false">
                <i data-px="mcp" data-size="16"></i>
                <span class="rail-badge" id="rail-mcp-badge" hidden>0</span>
              </button>
            </div>
            <div class="rail-group">
              <button type="button" class="rail-btn" id="btn-toggle-code" title="Code Panel (Ctrl+Alt+C)" aria-pressed="false">
                <i data-px="code" id="icon-toggle-code" data-size="16"></i>
              </button>
              <button type="button" class="rail-btn" id="btn-help-floating" title="Keyboard Shortcuts (?)">
                <i data-px="shortcuts" data-size="16"></i>
              </button>
            </div>
          </nav>

          <!-- LEFT SIDEBAR — LAYERS & EXPLORER DRAWER -->
          <div class="sidebar" id="glide-layers">
            <div class="sidebar-header">
              <span>Layers</span>
              <div style="display:flex;gap:8px;color:var(--text-secondary);align-items:center;">
                <span id="layer-count" style="font-size:10px;color:var(--text-secondary);font-weight:400"></span>
                <button id="btn-search-layers" title="Focus layer filter" style="background: transparent; border: none; padding: 0; color: inherit; cursor: pointer; display: flex; align-items: center;">
                  <i data-lucide="search" style="width: 12px; height: 12px;"></i>
                </button>
              </div>
            </div>

            <!-- Permanent Search Filter -->
            <div id="search-container" style="display: block;">
              <div class="drawer-search-box">
                <i data-px="search" data-size="13"></i>
                <input type="text" id="layer-search-input" placeholder="Filter nodes or classes..." aria-label="Filter layers" />
              </div>
            </div>

            <!-- Layers Scroll -->
            <div style="display: flex; flex-direction: column; flex: 1; overflow: hidden;">
              <div class="layers-scroll" id="layers-list">
                <div style="padding:20px;text-align:center;color:var(--text-secondary);font-size:12px;line-height:1.5;">
                  Click an element<br>on the canvas to<br>see layers.
                </div>
              </div>
              <div id="workspace-layers" style="max-height:35%;overflow:auto;flex-shrink:0"></div>
            </div>

            <!-- LEFT SIDEBAR — PAGES & ROUTES PANEL -->
            <div id="glide-pages-panel" style="display: none;">
              <div class="history-header" style="padding: 10px 14px; display: flex; align-items: center; border-bottom: 1px solid var(--border-color); flex-shrink: 0; height: 38px; box-sizing: border-box; justify-content: space-between;">
                <button type="button" id="btn-pages-back" style="background: transparent; border: none; color: var(--text-secondary); cursor: pointer; font-size: 11px; padding: 0;">← back</button>
                <span style="font-weight: 700; color: var(--text-primary); font-size: 11px; letter-spacing: 0.6px; text-transform: uppercase;">PAGES</span>
                <span style="color: var(--ink-muted); font-size: 10px;">routes</span>
              </div>
              <div id="pages-list" class="drawer-panel-scroll">
                <div class="page-item" style="padding: 6px 10px; font-size: 12px; display: flex; align-items: center; gap: 6px; background: rgba(255,255,255,0.05); color: var(--text-primary); cursor: pointer; font-weight: 500;">
                  <i data-lucide="file" style="width: 12px; height: 12px;"></i> <span id="active-page-name">Page 1</span>
                </div>
              </div>
              <datalist id="route-options"></datalist>
            </div>

            <!-- LEFT SIDEBAR — HISTORY PANEL (overlays layers panel when visible) -->
            <div id="glide-history" style="display: none; position: absolute; inset: 0; z-index: 100; background: var(--bg-surface); flex-direction: column;">
              <div class="history-header" style="padding: 10px 14px; display: flex; align-items: center; border-bottom: 1px solid var(--border-color); flex-shrink: 0; height: 38px; box-sizing: border-box; justify-content: space-between;">
                <button id="btn-history-back" style="background: transparent; border: none; color: var(--text-secondary); cursor: pointer; font-size: 11px; padding: 0;">← back</button>
                <span style="font-weight: 700; color: var(--text-primary); font-size: 11px; letter-spacing: 0.6px; text-transform: uppercase;">HISTORY</span>
                <span style="color: #555; font-size: 11px; cursor: not-allowed; user-select: none;" title="Disabled in v1">clear</span>
              </div>
              <div class="layers-scroll" id="history-list" style="flex: 1; overflow-y: auto;">
                <div style="padding:20px;text-align:center;color:var(--text-secondary);font-size:12px;line-height:1.5;">
                  No edits yet.<br>Make a change on the canvas to start building history.
                </div>
              </div>
            </div>
            <!-- LEFT SIDEBAR — ASSETS BOARD (overlays layers panel when visible) -->
            <div id="glide-assets" style="display: none; position: absolute; inset: 0; z-index: 101; background: var(--bg-surface); flex-direction: column;">
              <div class="history-header" style="padding: 10px 14px; display: flex; align-items: center; border-bottom: 1px solid var(--border-color); flex-shrink: 0; height: 38px; box-sizing: border-box; justify-content: space-between;">
                <button type="button" id="btn-assets-back" style="background: transparent; border: none; color: var(--text-secondary); cursor: pointer; font-size: 11px; padding: 0;">← back</button>
                <span style="font-weight: 700; color: var(--text-primary); font-size: 11px; letter-spacing: 0.6px; text-transform: uppercase;">ASSETS</span>
                <button type="button" id="btn-asset-upload" style="background: var(--bg-element); border: 1px solid var(--border-color); color: var(--text-primary); border-radius: 4px; cursor: pointer; font-size: 10.5px; font-weight: 600; padding: 2px 7px;">Upload</button>
                <input id="asset-upload-input" type="file" multiple accept="image/*,video/*,audio/*,.woff,.woff2,.ttf,.otf,.svg" style="display: none;">
              </div>
              <div class="assets-toolbar">
                <input id="asset-search-input" class="assets-search" type="text" placeholder="Search assets...">
                <div class="assets-cats" id="assets-category-tabs" role="tablist" aria-label="Asset categories">
                  <button type="button" class="assets-cat-btn active" data-asset-cat="all">All</button>
                  <button type="button" class="assets-cat-btn" data-asset-cat="image">Images</button>
                  <button type="button" class="assets-cat-btn" data-asset-cat="icon">Icons</button>
                  <button type="button" class="assets-cat-btn" data-asset-cat="media">Video</button>
                  <button type="button" class="assets-cat-btn" data-asset-cat="font">Fonts</button>
                </div>
              </div>
              <div class="assets-grid" id="assets-list">
                <div style="padding:20px;text-align:center;color:var(--text-secondary);font-size:12px;line-height:1.5;">
                  Loading project assets…
                </div>
              </div>
              <div style="padding: 6px 10px; border-top: 1px solid var(--border-color); font-size: 10px; color: var(--text-secondary); flex-shrink: 0;">
                Drag images onto canvas or click Insert.
              </div>
            </div>

            <!-- LEFT SIDEBAR — MCP AGENT HUB -->
            <div id="glide-mcp-panel" style="display: none;">
              <div class="history-header" style="padding: 10px 14px; display: flex; align-items: center; border-bottom: 1px solid var(--border-color); flex-shrink: 0; height: 38px; box-sizing: border-box; justify-content: space-between;">
                <button type="button" id="btn-mcp-back" style="background: transparent; border: none; color: var(--text-secondary); cursor: pointer; font-size: 11px; padding: 0;">← back</button>
                <span style="font-weight: 700; color: var(--text-primary); font-size: 11px; letter-spacing: 0.6px; text-transform: uppercase;">MCP HUB</span>
                <span class="badge-chip badge-chip--stale" id="mcp-connection-badge">Standby</span>
              </div>
              <div id="mcp-activity-list" class="drawer-panel-scroll"></div>
            </div>
          </div>

          <!-- CENTER COLUMN: CANVAS STAGE + WATCH AST DIFF DRAWER -->
          <div class="center-column">
          <div class="canvas-container" id="canvas-container" style="position: relative;">

            <!-- RULERS -->
            <div id="glide-rulers-corner" style="position: absolute; top: 0; left: 0; width: 20px; height: 20px; z-index: 10;"></div>
            <div id="glide-ruler-h" style="position: absolute; top: 0; left: 20px; right: 0; height: 20px; z-index: 9; overflow: hidden;">
              <canvas id="ruler-h-canvas" style="display: block; width: 100%; height: 100%;"></canvas>
            </div>
            <div id="glide-ruler-v" style="position: absolute; top: 20px; left: 0; bottom: 0; width: 20px; z-index: 9; overflow: hidden;">
              <canvas id="ruler-v-canvas" style="display: block; width: 100%; height: 100%;"></canvas>
            </div>

            <div class="canvas-viewport" id="canvas-viewport">
              <div class="preview-frame-wrapper" id="frame-wrapper">
                <!-- ARTBOARD FROZEN CHROME BAR -->
                <div class="artboard-chrome-bar" id="artboard-chrome-bar">
                  <div class="artboard-chrome-title">
                    <span id="artboard-chrome-file">Page</span>
                    <span class="artboard-chrome-dim" id="artboard-chrome-dim">${config.defaultViewport.width} &times; ${config.defaultViewport.height}</span>
                  </div>
                  <span class="artboard-chrome-stamp px-stamp">FROZEN &middot; DESIGN</span>
                </div>
                <!-- GRID OVERLAY -->
                <div id="grid-overlay" class="grid-overlay" style="display: none;"></div>

                <div class="canvas-loading" id="canvas-loading">
                  <div class="spinner"></div>
                  <span id="load-status" style="font-size:13px;color:var(--text-secondary)">Loading app…</span>
                </div>
                <iframe id="app-iframe" title="App Preview"></iframe>
                <div id="workspace-objects" style="position:absolute;inset:0;pointer-events:none;z-index:8;overflow:visible"></div>
                <!-- Transparent blocker shown during resize/drag to prevent iframe eating pointer events -->
                <div id="iframe-blocker" style="position:absolute;inset:0;z-index:9;display:none;cursor:inherit;"></div>
                <!-- Drop shield shown only while dragging an asset card from the Assets board -->
                <div id="asset-drop-shield" class="asset-drop-shield"><span class="asset-drop-pill">Drop image to place or replace &lt;img&gt;</span></div>
                <!-- Draw preview for creation tools (Frame/Rect/Text/Ellipse) -->
                <div id="draw-preview" style="position:absolute;z-index:11;display:none;pointer-events:none;box-sizing:border-box;"></div>
                <svg id="pen-overlay" style="position:absolute;inset:0;z-index:12;display:none;pointer-events:none;overflow:visible;"></svg>
                <svg id="overlay-svg" style="position:absolute;inset:0;pointer-events:none;overflow:visible;z-index:10;">
                  <defs>
                    <filter id="shadow-filter">
                      <feDropShadow dx="0" dy="2" stdDeviation="2" flood-opacity="0.3"/>
                    </filter>
                  </defs>
                  <!-- selection/hover drawn dynamically -->
                </svg>
                <!-- COMMENT PINS OVERLAY -->
                <div id="comments-container" style="position:absolute;inset:0;pointer-events:none;z-index:20;"></div>
              </div>
              <div id="breakpoint-mirrors"></div>
            </div>

            <!-- STAGED EDITS ACTION BAR -->
            <div id="staging-bar" class="staging-bar">
              <span class="staging-badge">
                <span class="staging-badge-dot"></span>
                <span id="staging-count">0 changes staged</span>
              </span>
              <button id="staging-toggle-preview" class="staging-btn secondary" title="Toggle Before/After Visual Preview">
                <i data-lucide="eye" style="width: 12px; height: 12px;"></i>
                <span id="staging-preview-label">Before</span>
              </button>
              <button id="staging-discard-btn" class="staging-btn danger" title="Discard all staged changes">
                <i data-lucide="trash-2" style="width: 12px; height: 12px;"></i>
                Discard
              </button>
              <button id="staging-apply-btn" class="staging-btn primary" title="Apply changes and commit to source code">
                <i data-lucide="check" style="width: 12px; height: 12px;"></i>
                Apply Changes
              </button>
            </div>

            <!-- TOAST CONTAINER -->
            <div id="toast-container" class="toast-container"></div>

            <!-- BRANCHING MODE DIALOGS -->
            <div id="branching-modal" class="modal-overlay" style="display: none;">
              <div class="modal-content">
                <div class="modal-header">
                  <i data-lucide="git-branch" style="width: 20px; height: 20px; color: var(--accent-color);"></i>
                  <div class="modal-title">Glide Branching Mode</div>
                </div>
                <div class="modal-body">
                  Edit visually on a safe git branch. Merge when ready.<br><br>
                  Glide will create a new branch and route all visual source edits to it. When satisfied, finalize to commit changes.
                  <input type="text" id="branch-name-input" class="modal-input" placeholder="glide/visual-edit-...">
                </div>
                <div class="modal-footer">
                  <button class="device-btn" id="btn-modal-cancel" style="height: 32px; padding: 0 16px;">Cancel</button>
                  <button class="device-btn" id="btn-modal-confirm" style="background: var(--accent-color); color: white; border: none; height: 32px; padding: 0 16px;">Start Editing</button>
                </div>
              </div>
            </div>

            <div id="finalize-modal" class="modal-overlay" style="display: none;">
              <div class="modal-content">
                <div class="modal-header">
                  <i data-lucide="check-circle" style="width: 20px; height: 20px; color: var(--success);"></i>
                  <div class="modal-title">Finalize Changes</div>
                </div>
                <div class="modal-body">
                  Staging and committing all visual edits on branch <strong id="active-branch-label">branch-name</strong>.<br><br>
                  Enter a commit message:
                  <input type="text" id="commit-msg-input" class="modal-input" placeholder="Visual style updates">
                </div>
                <div class="modal-footer">
                  <button class="device-btn" id="btn-finalize-cancel" style="height: 32px; padding: 0 16px;">Cancel</button>
                  <button class="device-btn" id="btn-finalize-confirm" style="background: var(--success); color: white; border: none; height: 32px; padding: 0 16px;">Commit Changes</button>
                </div>
              </div>
            </div>

            <div id="publish-modal" class="modal-overlay" style="display: none;">
              <div class="modal-content">
                <div class="modal-header">
                  <div class="modal-title">Push changes</div>
                </div>
                <div class="modal-body">
                  The commit is on <span id="publish-branch-label">this branch</span>.
                  <div id="publish-link" style="display:none;margin-top:8px;overflow-wrap:anywhere;"></div>
                </div>
                <div class="modal-footer">
                  <button class="device-btn" id="btn-publish-close" style="height: 32px; padding: 0 16px;">Close</button>
                  <button class="device-btn" id="btn-publish" style="background: var(--accent-color); color: white; border: none; height: 32px; padding: 0 16px;">Push and open pull request</button>
                </div>
              </div>
            </div>

            <!-- Floating Bottom Toolbar -->
            <div class="figma-toolbar" id="figma-toolbar">
              <button type="button" class="tool-btn active" id="tool-select" data-tool="select" title="Select (V)" aria-label="Select (V)">
                <i data-dock-icon="mouse-pointer-2"></i>
              </button>
              <button type="button" class="tool-btn" id="tool-hand" data-tool="hand" title="Hand (H)" aria-label="Hand (H)">
                <i data-dock-icon="hand"></i>
              </button>

              <div class="tool-btn-sep"></div>

              <button type="button" class="tool-btn" id="tool-frame" data-tool="frame" title="Frame (F)" aria-label="Frame (F)">
                <i data-dock-icon="frame"></i>
              </button>
              <div class="dock-split" id="dock-shape-group">
                <button type="button" class="tool-btn dock-group-btn" id="tool-shape-active" data-tool-group="shape" title="Rectangle (R)" aria-label="Rectangle (R)" aria-pressed="false">
                  <i data-dock-icon="square"></i>
                </button>
                <button type="button" class="dock-caret-btn" id="btn-shape-menu" aria-haspopup="menu" aria-expanded="false" aria-controls="menu-shape-tools" aria-label="More shapes" title="Shapes">
                  <i data-dock-caret="chevron-up"></i>
                </button>
                <div class="dock-menu" id="menu-shape-tools" role="menu" hidden>
                  <button type="button" class="dock-menu-item" id="tool-rect" data-tool="rect" role="menuitem" title="Rectangle (R)">
                    <i data-dock-icon="square"></i><span>Rectangle</span><kbd>R</kbd>
                  </button>
                  <button type="button" class="dock-menu-item" id="tool-ellipse" data-tool="ellipse" role="menuitem" title="Ellipse (O)">
                    <i data-dock-icon="circle"></i><span>Ellipse</span><kbd>O</kbd>
                  </button>
                  <button type="button" class="dock-menu-item" id="tool-line" data-tool="line" role="menuitem" title="Line (L)">
                    <i data-dock-icon="minus"></i><span>Line</span><kbd>L</kbd>
                  </button>
                  <button type="button" class="dock-menu-item" id="tool-arrow" data-tool="arrow" role="menuitem" title="Arrow (Shift+L)">
                    <i data-dock-icon="arrow-up-right"></i><span>Arrow</span><kbd>Shift+L</kbd>
                  </button>
                  <button type="button" class="dock-menu-item" id="tool-polygon" data-tool="polygon" role="menuitem" title="Polygon">
                    <i data-dock-icon="triangle"></i><span>Polygon</span>
                  </button>
                  <button type="button" class="dock-menu-item" id="tool-star" data-tool="star" role="menuitem" title="Star">
                    <i data-dock-icon="star"></i><span>Star</span>
                  </button>
                </div>
              </div>
              <button type="button" class="tool-btn" id="tool-text" data-tool="text" title="Text (T)" aria-label="Text (T)">
                <i data-dock-icon="type"></i>
              </button>
              <button type="button" class="tool-btn" id="tool-pen" data-tool="pen" title="Pen (P)" aria-label="Pen (P)">
                <i data-dock-icon="pen-tool"></i>
              </button>

              <div class="tool-btn-sep"></div>

              <div class="dock-split" id="dock-comment-group">
                <button type="button" class="tool-btn" id="tool-comment" data-tool="comment" title="Comment (C)" aria-label="Comment (C)">
                  <i data-dock-icon="message-square"></i>
                </button>
                <button type="button" class="dock-caret-btn" id="btn-comment-menu" aria-haspopup="menu" aria-expanded="false" aria-controls="menu-comment-tools" aria-label="Comment and reactions" title="Comment &amp; Reactions">
                  <i data-dock-caret="chevron-up"></i>
                </button>
                <div class="dock-menu" id="menu-comment-tools" role="menu" hidden>
                  <button type="button" class="dock-menu-item" data-tool="comment" role="menuitem" title="Comment (C)">
                    <i data-dock-icon="message-square"></i><span>Comment</span><kbd>C</kbd>
                  </button>
                  <button type="button" class="dock-menu-item" id="tool-reaction" data-tool="reaction" role="menuitem" title="Reactions (E)">
                    <i data-dock-icon="smile"></i><span>Reactions</span><kbd>E</kbd>
                  </button>
                </div>
              </div>

              <div class="tool-btn-sep"></div>

              <button type="button" class="dock-diff-btn is-active" id="btn-toggle-diff" title="Toggle Watch AST Diff (D)" aria-label="Toggle Watch AST Diff (D)" aria-pressed="true">
                <i data-dock-icon="file-diff"></i>
                <span class="diff-stat-plus" id="dock-diff-plus">+0</span>
                <span class="diff-stat-minus" id="dock-diff-minus">-0</span>
              </button>
            </div>

            <!-- REACTION SELECTOR BAR -->
            <div id="reaction-selector-bar" class="reaction-selector-bar" style="display: none;">
              <button class="reaction-btn" data-emoji="👍" title="Thumbs Up (1)">👍</button>
              <button class="reaction-btn" data-emoji="❤️" title="Heart (2)">❤️</button>
              <button class="reaction-btn" data-emoji="🔥" title="Fire (3)">🔥</button>
              <button class="reaction-btn" data-emoji="🎉" title="Party (4)">🎉</button>
              <button class="reaction-btn" data-emoji="🚀" title="Rocket (5)">🚀</button>
              <button class="reaction-btn" data-emoji="👀" title="Eyes (6)">👀</button>
              <button class="reaction-btn" data-emoji="💡" title="Idea (7)">💡</button>
              <button class="reaction-btn" data-emoji="💯" title="100 (8)">💯</button>
            </div>
          </div>

          <!-- COLLAPSIBLE WATCH AST DIFF DRAWER -->
          <section class="ast-drawer" id="ast-diff-drawer" aria-label="Live AST Diff">
            <div class="ast-drawer-header">
              <div class="ast-header-left">
                <span class="px-stamp" style="color:var(--ink-1)">WATCH AST</span>
                <span class="ast-header-file" id="ast-diff-file">Waiting for source selection...</span>
                <span class="badge-chip badge-chip--pass" id="ast-diff-status">Watching &middot; clean</span>
              </div>
              <div class="ast-header-right">
                <button type="button" class="btn-chrome-sm px-btn" id="btn-undo-diff" title="Undo last change (Ctrl+Z)">
                  <i data-px="undo" data-size="13"></i> Undo
                </button>
                <button type="button" class="btn-chrome-sm px-btn" id="btn-copy-diff">
                  <i data-px="copy" data-size="13"></i> Copy
                </button>
                <button type="button" class="icon-square-btn px-btn" id="btn-close-diff" aria-label="Collapse AST Diff">
                  <i data-px="close" data-size="14"></i>
                </button>
              </div>
            </div>
            <div class="ast-diff-body" id="ast-diff-body"></div>
          </section>
          </div>

          <!-- LIVE PREVIEW PANEL (E2: always interactive, never edited, untrusted) -->
          <section id="live-preview-panel" aria-label="Live Preview">
            <div id="live-preview-resizer" role="separator" aria-orientation="vertical" aria-label="Resize Live Preview"></div>
            <div class="live-preview-header">
              <div class="live-preview-title">
                <span class="live-preview-dot" aria-hidden="true"></span>
                <span>Live Preview</span>
                <span id="live-preview-route">/</span>
              </div>
              <div class="live-preview-actions">
                <button type="button" class="live-preview-btn" id="btn-live-preview-reload" title="Reload Live Preview">Reload</button>
                <button type="button" class="live-preview-btn" id="btn-live-preview-popout" title="Pop out Live Preview in its own window">Pop out</button>
                <button type="button" class="live-preview-btn" id="btn-live-preview-close" aria-label="Close Live Preview" title="Close Live Preview">&times;</button>
              </div>
            </div>
            <iframe id="live-preview-iframe" name="__glide_live_preview__" title="Live Preview"></iframe>
          </section>

          <!-- RIGHT SIDEBAR — PROPERTIES & CODE PANEL -->
          <div class="sidebar sidebar-right" id="glide-properties" style="overflow: hidden;">
            <div class="inspector-tabs" role="tablist" aria-label="Inspector mode">
              <button type="button" id="tab-inspector-design" class="inspector-tab active" role="tab" aria-selected="true">Design</button>
              <button type="button" id="tab-inspector-code" class="inspector-tab" role="tab" aria-selected="false">Code</button>
              <button type="button" id="tab-inspector-tokens" class="inspector-tab" role="tab" aria-selected="false">Tokens</button>
            </div>
            <div id="glide-code-panel" class="code-panel" role="tabpanel" aria-labelledby="tab-inspector-code">
              <div class="code-panel-bar">
                <div class="code-panel-meta">
                  <span id="code-panel-file" class="code-panel-file" title="">No element selected</span>
                  <span id="code-panel-lines" class="code-panel-lines" style="display:none;"></span>
                </div>
                <div class="code-panel-actions">
                  <button type="button" id="btn-code-copy" class="code-panel-btn" title="Copy selected element source" disabled>Copy</button>
                  <button type="button" id="btn-code-open" class="code-panel-btn" title="Open file in your editor at this element" disabled>Open in editor</button>
                  <span class="code-panel-badge">Read-only</span>
                </div>
              </div>
              <div id="code-panel-notice" class="code-panel-notice" style="display:none;"></div>
              <div id="code-panel-scroll" class="code-panel-scroll">
                <div class="code-panel-empty">Select an element on the canvas to inspect its source code.</div>
              </div>
            </div>
            <div id="glide-tokens-panel" role="tabpanel" aria-labelledby="tab-inspector-tokens">
              <div class="props-section" id="section-theme">
                <div class="props-section-title">Design Tokens &amp; Theme</div>
                <div id="theme-colors"></div>
                <div id="theme-fonts" style="margin-top:6px;"></div>
                <div style="display:flex;gap:4px;margin-top:8px;">
                  <select id="theme-add-kind" class="props-select" style="width:72px;">
                    <option value="color">Color</option>
                    <option value="font">Font</option>
                  </select>
                  <input id="theme-add-name" class="props-input" placeholder="brand-500">
                  <input id="theme-add-value" class="props-input" placeholder="#0ea5e9">
                  <button id="theme-add" type="button" class="icon-btn" title="Add token">Add</button>
                </div>
                <details style="margin-top:8px;" open>
                  <summary style="font-size:11px;cursor:pointer;">Palette</summary>
                  <div id="theme-palette"></div>
                </details>
              </div>
            </div>
            <div id="glide-design-panel" style="display: flex; flex-direction: column; flex: 1; min-height: 0; overflow-y: auto;">
            <div id="source-mapping-error" role="alert" hidden style="padding: 12px; color: #fecaca; background: #451a1a; font-size: 12px;"></div>
            <div class="design-controls-sticky">
              <div style="display: flex; gap: 6px; padding: 8px;">
                <select id="edit-breakpoint" aria-label="Edit breakpoint" title="Tailwind breakpoint">
                  <option value="">Base</option><option>sm</option><option>md</option><option>lg</option><option>xl</option><option>2xl</option>
                </select>
                <select id="edit-pseudo-state" aria-label="Edit state" title="Tailwind state">
                  <option value="">Default</option><option>hover</option><option>focus</option><option>focus-visible</option><option>active</option><option>disabled</option>
                </select>
                <select id="edit-representation" aria-label="Style format">
                  <option value="">Auto</option><option value="tailwind">Tailwind</option><option value="inline">Inline</option>
                </select>
              </div>
              <div id="edit-scope-row" style="display: none; padding: 0 8px 8px;">
                <select id="edit-scope" aria-label="Edit scope" title="Where class edits are written"></select>
              </div>
            </div>
            <div class="sidebar-header" style="display: flex; align-items: center; justify-content: space-between;">
              <div style="display: flex; align-items: center; gap: 6px; overflow: hidden;">
                <span>Properties</span>
                <span id="selected-tag" style="font-size:10px;color:var(--accent-color);font-weight:400;font-family:monospace;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;"></span>
                <select id="selected-tag-picker" class="props-select" aria-label="Change tag" title="What this element is (writes the tag in source)" style="display:none;font-size:10px;height:20px;"></select>
              </div>
              <button id="btn-jump-definition" title="Jump to Component Definition" style="display: none; background: rgba(167,139,250,0.15); border: 1px solid rgba(167,139,250,0.4); color: #c4b5fd; font-size: 10px; border-radius: 4px; padding: 2px 6px; cursor: pointer; align-items: center; gap: 4px; white-space: nowrap;">
                <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6"/><polyline points="15 3 21 3 21 9"/><line x1="10" y1="14" x2="21" y2="3"/></svg>
                <span>Jump</span>
              </button>
            </div>

            <div id="no-selection-msg" style="display: flex; flex-direction: column; height: calc(100% - 37px); text-align: left; align-items: stretch; justify-content: flex-start; gap: 0; padding: 0;">
              <div style="flex-grow: 1;">
                <!-- Page section -->
                <div class="props-section" style="padding: 12px 14px; border-bottom: 1px solid var(--border-color); display: flex; flex-direction: column; gap: 10px;">
                  <div style="font-size: 11px; font-weight: 600; color: #ffffff;">Page</div>

                  <div style="display: flex; align-items: center; justify-content: space-between;">
                    <div style="display: flex; align-items: center; gap: 8px;">
                      <div class="color-swatch" id="color-swatch-page" style="width: 24px; height: 24px; border-radius: 4px; background: #1e1e1e; cursor: pointer; border: 1px solid rgba(255,255,255,0.15);"></div>
                      <div style="display: flex; flex-direction: column; line-height: 1.2;">
                        <input type="text" id="prop-page-bg-hex" aria-label="Page background color" value="#1E1E1E" style="background: transparent; border: none; color: #ffffff; font-family: inherit; font-size: 11px; font-weight: 500; outline: none; width: 60px; text-transform: uppercase;">
                        <span style="font-size: 9px; color: #888;">100% · Solid</span>
                      </div>
                    </div>
                    <button id="btn-toggle-page-visibility" style="background: none; border: none; color: #b3b3b3; cursor: pointer; display: flex; align-items: center;" title="Toggle Page Visibility">
                      <i data-lucide="eye" style="width: 14px; height: 14px;"></i>
                    </button>
                  </div>

                  <!-- Snapping settings -->
                  <div style="display: flex; flex-direction: column; gap: 6px; margin-top: 4px; border-top: 1px solid rgba(255,255,255,0.06); padding-top: 8px;">
                    <div style="display: flex; align-items: center; gap: 8px;">
                      <input type="checkbox" id="chk-snap-object" checked style="accent-color: var(--accent-color); cursor: pointer; width: 12px; height: 12px;">
                      <label for="chk-snap-object" style="font-size: 11px; color: #b3b3b3; cursor: pointer; user-select: none;">Snap to sibling elements</label>
                    </div>
                    <div style="display: flex; align-items: center; gap: 8px;">
                      <input type="checkbox" id="chk-snap-pixel" checked style="accent-color: var(--accent-color); cursor: pointer; width: 12px; height: 12px;">
                      <label for="chk-snap-pixel" style="font-size: 11px; color: #b3b3b3; cursor: pointer; user-select: none;">Snap to pixel grid</label>
                    </div>
                  </div>

                  <div style="display: flex; align-items: center; gap: 8px; border-top: 1px solid rgba(255,255,255,0.06); padding-top: 8px;">
                    <input type="checkbox" id="chk-show-exports" checked style="accent-color: var(--accent-color); cursor: pointer; width: 12px; height: 12px;">
                    <label for="chk-show-exports" style="font-size: 11px; color: #b3b3b3; cursor: pointer; user-select: none;">Show in exports</label>
                  </div>
                </div>

                <!-- Styles section -->
                <div class="props-section" style="padding: 12px 14px; border-bottom: 1px solid var(--border-color); display: flex; justify-content: space-between; align-items: center; height: 38px;">
                  <span style="font-size: 11px; font-weight: 600; color: #ffffff;">Styles</span>
                  <div style="position: relative;">
                    <button id="btn-add-style" style="background: rgba(255,255,255,0.06); border: none; color: #ffffff; border-radius: 4px; width: 22px; height: 22px; cursor: pointer; display: flex; align-items: center; justify-content: center;" title="Add Style">
                      <i data-lucide="plus" style="width: 14px; height: 14px;"></i>
                    </button>
                    <!-- Styles popover menu -->
                    <div id="popover-styles" style="display: none; position: absolute; right: 0; top: 26px; width: 140px; background: #2c2c2c; border: 1px solid #444; border-radius: 6px; box-shadow: 0 4px 12px rgba(0,0,0,0.5); z-index: 1000; padding: 4px 0;">
                      <button class="popover-item" data-action="text" style="width: 100%; background: none; border: none; color: #fff; text-align: left; padding: 6px 12px; font-size: 11px; cursor: pointer; display: flex; align-items: center; gap: 8px; font-family: inherit;">
                        <i data-lucide="type" style="width: 12px; height: 12px; color: #b3b3b3;"></i> Text
                      </button>
                      <button class="popover-item" data-action="color" style="width: 100%; background: none; border: none; color: #fff; text-align: left; padding: 6px 12px; font-size: 11px; cursor: pointer; display: flex; align-items: center; gap: 8px; font-family: inherit;">
                        <i data-lucide="pipette" style="width: 12px; height: 12px; color: #b3b3b3;"></i> Color
                      </button>
                      <button class="popover-item" data-action="effect" style="width: 100%; background: none; border: none; color: #fff; text-align: left; padding: 6px 12px; font-size: 11px; cursor: pointer; display: flex; align-items: center; gap: 8px; font-family: inherit;">
                        <i data-lucide="zap" style="width: 12px; height: 12px; color: #b3b3b3;"></i> Effect
                      </button>
                      <button class="popover-item" data-action="layout" style="width: 100%; background: none; border: none; color: #fff; text-align: left; padding: 6px 12px; font-size: 11px; cursor: pointer; display: flex; align-items: center; gap: 8px; font-family: inherit;">
                        <i data-lucide="grid" style="width: 12px; height: 12px; color: #b3b3b3;"></i> Layout guide
                      </button>
                    </div>
                  </div>
                </div>


              </div>
            </div>

            <div id="props-content" style="display:none;">
              <div class="props-section">
                <div class="props-section-title">Authored props</div>
                <div id="source-props" style="font-size:11px;line-height:1.5;overflow-wrap:anywhere;"></div>
              </div>

               <!-- Alignment Toolbar (Figma style) -->
               <div class="props-section" style="padding: 8px 14px; border-bottom: 1px solid var(--border-color); display: flex; justify-content: space-between; align-items: center; background: rgba(0,0,0,0.08);">
                 <button class="align-btn" id="align-left" title="Align Left"><i data-lucide="align-left" style="width: 14px; height: 14px;"></i></button>
                 <button class="align-btn" id="align-horizontal-centers" title="Align Horizontal Centers"><i data-lucide="align-center-horizontal" style="width: 14px; height: 14px;"></i></button>
                 <button class="align-btn" id="align-right" title="Align Right"><i data-lucide="align-right" style="width: 14px; height: 14px;"></i></button>
                 <div style="width: 1px; height: 16px; background: var(--border-color);"></div>
                 <button class="align-btn" id="align-top" title="Align Top"><i data-lucide="align-start-horizontal" style="width: 14px; height: 14px; transform: rotate(90deg);"></i></button>
                 <button class="align-btn" id="align-vertical-centers" title="Align Vertical Centers"><i data-lucide="align-center-vertical" style="width: 14px; height: 14px; transform: rotate(90deg);"></i></button>
                 <button class="align-btn" id="align-bottom" title="Align Bottom"><i data-lucide="align-end-horizontal" style="width: 14px; height: 14px; transform: rotate(90deg);"></i></button>
               </div>

              <!-- Position & Size -->
              <div class="props-section" id="section-geometry">
                <div style="display: flex; justify-content: space-between; align-items: center; margin-bottom: 8px;">
                  <span id="selected-element-title-sidebar" style="font-size: 11px; font-weight: 600; color: #ffffff;">Rectangle</span>
                  <i data-lucide="settings" style="width: 12px; height: 12px; cursor: pointer; color: #b3b3b3;"></i>
                </div>

                <div style="display: flex; align-items: center; justify-content: space-between; margin-bottom: 4px;">
                  <div class="props-subheader" style="margin-bottom: 0;">Position</div>
                </div>
                <div class="props-grid" style="margin-bottom: 6px;">
                  <div class="props-field">
                    <span class="props-label">X</span>
                    <input class="props-input" id="prop-x" type="number" placeholder="0" aria-label="X position">
                  </div>
                  <div class="props-field">
                    <span class="props-label">Y</span>
                    <input class="props-input" id="prop-y" type="number" placeholder="0" aria-label="Y position">
                  </div>
                </div>

                <div class="props-subheader page-only">Rotation</div>
                <div class="page-only" style="display: flex; gap: 6px; margin-bottom: 6px;">
                  <div class="props-field" style="flex: 1;">
                    <span class="props-label" style="font-size: 11px; font-weight: 400;">∡</span>
                    <input class="props-input" id="prop-rotation" type="number" placeholder="0" value="0" aria-label="Rotation">
                  </div>
                  <button class="icon-btn" id="btn-flip-h" title="Flip Horizontal" style="max-width: 32px;"><i data-lucide="flip-horizontal" style="width: 12px; height: 12px;"></i></button>
                  <button class="icon-btn" id="btn-flip-v" title="Flip Vertical" style="max-width: 32px;"><i data-lucide="flip-vertical" style="width: 12px; height: 12px;"></i></button>
                </div>

                <div class="props-subheader">Layout</div>
                <div style="display: flex; align-items: center; gap: 6px; margin-bottom: 6px;">
                  <div class="props-field" style="flex: 1;">
                    <span class="props-label">W</span>
                    <input class="props-input" id="prop-w" type="number" placeholder="auto" aria-label="Width">
                  </div>
                  <div class="props-field" style="flex: 1;">
                    <span class="props-label">H</span>
                    <input class="props-input" id="prop-h" type="number" placeholder="auto" aria-label="Height">
                  </div>
                  <button class="icon-btn" id="btn-lock-aspect" title="Constrain Proportions" style="max-width: 32px; background: transparent; border: none; color: #b3b3b3;"><i data-lucide="link" style="width: 12px; height: 12px;"></i></button>
                </div>

                <div id="section-shape" style="display: none;">
                  <div class="props-subheader">Shape</div>
                  <div class="props-grid" style="margin-bottom: 6px;">
                    <div class="props-field">
                      <span class="props-label">Sides</span>
                      <input class="props-input" id="prop-sides" type="number" min="3" max="12" step="1" aria-label="Shape sides">
                    </div>
                    <div class="props-field" id="shape-inner-row" style="display: none;">
                      <span class="props-label">Inner</span>
                      <input class="props-input" id="prop-inner" type="number" min="0.2" max="0.8" step="0.05" aria-label="Shape inner radius">
                    </div>
                  </div>
                </div>

                <div class="props-grid page-only" style="margin-bottom: 4px;">
                  <div class="props-field">
                    <span class="props-label" style="font-size: 9px; width: auto; padding-right: 2px;">W Mode</span>
                    <select class="props-select" id="prop-w-mode" aria-label="Width mode">
                      <option value="fixed">Fixed</option>
                      <option value="hug">Hug</option>
                      <option value="fill">Fill</option>
                    </select>
                  </div>
                  <div class="props-field">
                    <span class="props-label" style="font-size: 9px; width: auto; padding-right: 2px;">H Mode</span>
                    <select class="props-select" id="prop-h-mode" aria-label="Height mode">
                      <option value="fixed">Fixed</option>
                      <option value="hug">Hug</option>
                      <option value="fill">Fill</option>
                    </select>
                  </div>
                </div>
              </div>

              <!-- Auto layout — shown when the element does not lay out its children yet -->
              <div class="props-section" id="section-auto-layout" style="display:none;">
                <div class="props-row">
                  <button class="icon-btn" id="btn-auto-layout" title="Lay out the children in a column (display: flex)" style="flex:1;">Add auto layout</button>
                </div>
              </div>

              <!-- Interactions — written as plain links, read back from the source -->
              <div class="props-section" id="section-interactions" style="display:none;">
                <div class="props-section-title">Interactions</div>
                <div class="props-row">
                  <span class="props-label" style="min-width:60px;">On click</span>
                  <select id="interaction-action" class="props-select" style="flex:1;" aria-label="On click">
                    <option value="none">Nothing</option><option value="page">Go to page</option><option value="url">Open URL</option><option value="scroll">Scroll to</option>
                    <option value="open-overlay">Open overlay</option><option value="close-overlay">Close overlay</option>
                  </select>
                </div>
                <div class="props-row" id="interaction-value-row">
                  <input id="interaction-value" class="props-input" style="flex:1;" aria-label="Link target" list="route-options">
                  <select id="interaction-scroll" class="props-select" style="flex:1;display:none;" aria-label="Element to scroll to"></select>
                  <select id="interaction-overlay" class="props-select" style="flex:1;display:none;" aria-label="Overlay to open"></select>
                  <button class="icon-btn" id="interaction-show" style="display:none;" title="Open the overlay on the canvas so it can be edited">Show</button>
                </div>
                <small id="interaction-hint" style="display:none;color:var(--text-secondary);"></small>
                <label class="props-row" id="interaction-newtab-row"><input type="checkbox" id="interaction-newtab"> <span>Open in a new tab</span></label>
                <label class="props-row" id="interaction-transition-row" style="display:none;">
                  <span class="props-label" style="min-width:60px;">Transition</span>
                  <select id="interaction-transition" class="props-select" style="flex:1;" aria-label="Page transition">
                    <option value="dissolve">Dissolve</option>
                    <option value="none">None (preview only)</option>
                  </select>
                </label>
                <div class="props-row" id="interaction-match-row">
                  <span class="props-label" style="min-width:60px;">Match</span>
                  <input id="interaction-match" class="props-input" style="flex:1;" aria-label="Match across pages" placeholder="Shared name">
                </div>
                <div class="props-row"><button class="icon-btn" id="interaction-apply" style="flex:1;">Apply</button></div>
                <small id="interaction-problem" style="display:none;color:var(--danger);"></small>
                <div class="props-row">
                  <span class="props-label" style="min-width:60px;">States</span>
                  <div class="icon-btn-group" style="flex:1;">
                    <button class="icon-btn" data-interaction-state="hover" title="Edit how it looks while hovered">Hover</button>
                    <button class="icon-btn" data-interaction-state="active" title="Edit how it looks while pressed">Pressed</button>
                    <button class="icon-btn" data-interaction-state="focus-visible" title="Edit how it looks when focused from the keyboard">Focus</button>
                  </div>
                </div>
                <small id="interaction-states" style="display:block;color:var(--text-secondary);"></small>
                <div class="props-row">
                  <span class="props-label" style="min-width:60px;">Animate</span>
                  <select id="interaction-duration" class="props-select" style="flex:1;" aria-label="Animation duration" title="How long changes between states take">
                    <option value="">No animation</option><option value="150ms">150 ms</option><option value="200ms">200 ms</option><option value="300ms">300 ms</option><option value="500ms">500 ms</option>
                  </select>
                  <select id="interaction-easing" class="props-select" style="flex:1;" aria-label="Easing">
                    <option value="ease-out">Ease out</option><option value="ease-in-out">Ease in and out</option><option value="ease-in">Ease in</option><option value="linear">Linear</option>
                    <option value="cubic-bezier(0.34,1.56,0.64,1)">Gentle</option><option value="cubic-bezier(0.2,0,0,1)">Quick</option>
                  </select>
                </div>
              </div>

              <!-- Animation Layer (E4) — CSS enter, in-view, and loop presets written directly to source -->
              <div class="props-section" id="section-animation" style="display:none;">
                <div style="display:flex;align-items:center;justify-content:space-between;gap:6px;margin-bottom:6px;">
                  <div class="props-section-title" style="margin-bottom:0;">Animation</div>
                  <div style="display:flex;align-items:center;gap:4px;">
                    <button type="button" class="icon-btn" id="btn-anim-play" title="Replay this animation in Live Preview" style="height:20px;padding:0 6px;font-size:10px;display:none;">Play</button>
                    <button type="button" class="icon-btn" id="btn-anim-clear" title="Remove animation classes from this element" style="height:20px;padding:0 6px;font-size:10px;display:none;">Clear</button>
                  </div>
                </div>
                <div id="anim-js-notice" style="display:none;margin-bottom:6px;padding:6px 8px;border-radius:4px;border:1px solid rgba(245,158,11,0.45);background:rgba(245,158,11,0.1);color:#fcd34d;font-size:11px;line-height:1.4;"></div>
                <div id="anim-custom-notice" style="display:none;margin-bottom:6px;padding:5px 8px;border-radius:4px;border:1px solid var(--border-color);background:var(--bg-secondary);color:var(--text-secondary);font-size:10px;line-height:1.4;"></div>
                <div id="anim-form">
                  <div class="props-row">
                    <span class="props-label" style="min-width:60px;">Trigger</span>
                    <select id="anim-trigger" class="props-select" style="flex:1;" aria-label="Animation trigger">
                      <option value="none">None</option>
                      <option value="enter">Enter</option>
                      <option value="in-view">In view (scroll)</option>
                      <option value="loop">Loop</option>
                    </select>
                  </div>
                  <div id="anim-controls" style="display:none;">
                    <div class="props-row">
                      <span class="props-label" style="min-width:60px;">Preset</span>
                      <select id="anim-preset" class="props-select" style="flex:1;" aria-label="Animation preset">
                        <option value="fade">Fade</option>
                        <option value="slide-up">Slide up</option>
                        <option value="slide-down">Slide down</option>
                        <option value="slide-left">Slide left</option>
                        <option value="slide-right">Slide right</option>
                        <option value="scale">Scale</option>
                        <option value="blur">Blur</option>
                      </select>
                    </div>
                    <div class="props-grid" style="margin-bottom:6px;">
                      <div class="props-field">
                        <span class="props-label" style="width:auto;padding-right:4px;">Dur</span>
                        <input id="anim-duration" class="props-input" type="number" min="10" max="60000" step="50" value="500" aria-label="Animation duration in ms">
                        <span style="font-size:10px;color:var(--text-secondary);">ms</span>
                      </div>
                      <div class="props-field">
                        <span class="props-label" style="width:auto;padding-right:4px;">Delay</span>
                        <input id="anim-delay" class="props-input" type="number" min="0" max="60000" step="50" value="0" aria-label="Animation delay in ms">
                        <span style="font-size:10px;color:var(--text-secondary);">ms</span>
                      </div>
                    </div>
                    <div class="props-grid" style="margin-bottom:6px;">
                      <div class="props-field">
                        <select id="anim-easing" class="props-select" aria-label="Animation easing">
                          <option value="ease-out">Ease out</option>
                          <option value="ease-in-out">Ease in-out</option>
                          <option value="ease-in">Ease in</option>
                          <option value="linear">Linear</option>
                          <option value="cubic-bezier(0.34,1.56,0.64,1)">Spring</option>
                          <option value="cubic-bezier(0.2,0,0,1)">Snappy</option>
                        </select>
                      </div>
                      <div class="props-field">
                        <select id="anim-repeat" class="props-select" aria-label="Animation repeat count">
                          <option value="1">1x</option>
                          <option value="2">2x</option>
                          <option value="3">3x</option>
                          <option value="5">5x</option>
                          <option value="infinite">Infinite</option>
                        </select>
                      </div>
                    </div>
                    <small id="anim-hint" style="display:block;color:var(--text-secondary);font-size:10px;line-height:1.4;margin-bottom:6px;"></small>
                  </div>
                  <div class="props-row">
                    <button type="button" class="icon-btn" id="btn-anim-apply" style="flex:1;">Apply animation</button>
                  </div>
                </div>
              </div>

              <!-- Component — extract the selected markup into a named component -->
              <div class="props-section" id="section-extract" style="display:none;">
                <div class="props-section-title">Component</div>
                <div class="props-row">
                  <input id="extract-name" class="props-input" style="flex:1;" placeholder="PricingCard" aria-label="Component name">
                  <button class="icon-btn" id="btn-extract" title="Move this markup into a component in the same file and use it here">Extract</button>
                </div>
              </div>

              <!-- Layout (Flex) — shown only when display=flex -->
              <div class="props-section" id="section-flex" style="display:none;">
                <div class="props-section-title">Layout (Flex)</div>
                <div class="props-row">
                  <button class="icon-btn" id="btn-remove-auto-layout" title="Stop laying out the children (display: block)" style="flex:1;">Remove auto layout</button>
                </div>
                <div class="props-row">
                  <span class="props-label" style="min-width:60px;">Direction</span>
                  <div class="icon-btn-group" style="flex:1;">
                    <button class="icon-btn" id="flex-row" title="Row" style="display: flex; align-items: center; gap: 4px;"><i data-lucide="arrow-right" style="width: 12px; height: 12px;"></i> Row</button>
                    <button class="icon-btn" id="flex-col" title="Column" style="display: flex; align-items: center; gap: 4px;"><i data-lucide="arrow-down" style="width: 12px; height: 12px;"></i> Col</button>
                  </div>
                </div>
                <div class="props-row">
                  <span class="props-label" style="min-width:60px;">Justify</span>
                  <div class="icon-btn-group" style="flex:1;">
                    <button class="icon-btn" id="jc-start" title="flex-start"><i data-lucide="align-start-vertical" style="width: 12px; height: 12px;"></i></button>
                    <button class="icon-btn" id="jc-center" title="center"><i data-lucide="align-center-vertical" style="width: 12px; height: 12px;"></i></button>
                    <button class="icon-btn" id="jc-end" title="flex-end"><i data-lucide="align-end-vertical" style="width: 12px; height: 12px;"></i></button>
                    <button class="icon-btn" id="jc-between" title="space-between"><i data-lucide="align-justify" style="width: 12px; height: 12px; transform: rotate(90deg);"></i></button>
                    <button class="icon-btn" id="jc-around" title="space-around"><i data-lucide="stretch-horizontal" style="width: 12px; height: 12px;"></i></button>
                  </div>
                </div>
                <div class="props-row">
                  <span class="props-label" style="min-width:60px;">Align</span>
                  <div class="icon-btn-group" style="flex:1;">
                    <button class="icon-btn" id="ai-start" title="flex-start"><i data-lucide="align-start-horizontal" style="width: 12px; height: 12px;"></i></button>
                    <button class="icon-btn" id="ai-center" title="center"><i data-lucide="align-center-horizontal" style="width: 12px; height: 12px;"></i></button>
                    <button class="icon-btn" id="ai-end" title="flex-end"><i data-lucide="align-end-horizontal" style="width: 12px; height: 12px;"></i></button>
                    <button class="icon-btn" id="ai-stretch" title="stretch"><i data-lucide="stretch-vertical" style="width: 12px; height: 12px;"></i></button>
                  </div>
                </div>
                <div class="props-grid">
                  <div class="props-field">
                    <span class="props-label">Gap</span>
                    <input class="props-input" id="prop-gap" type="number" placeholder="0" aria-label="Gap">
                  </div>
                  <div class="props-field">
                    <span class="props-label">Row Gap</span>
                    <input class="props-input" id="prop-row-gap" type="number" placeholder="0" aria-label="Row gap">
                  </div>
                </div>
              </div>

              <!-- Appearance -->
              <div class="props-section" id="section-appearance">
                <div class="props-section-title">Appearance</div>
                <div style="display: flex; align-items: center; gap: 8px; margin-bottom: 8px;">
                  <i data-lucide="opacity" style="width: 12px; height: 12px; color: #b3b3b3; flex-shrink: 0;"></i>
                  <input type="range" class="opacity-slider" id="prop-opacity-slider" aria-label="Opacity slider" min="0" max="100" value="100" style="flex: 1; height: 4px; accent-color: var(--accent-color);">
                  <div class="props-field" style="width: 52px; flex-shrink: 0; padding: 0 4px;">
                    <input class="props-input" id="prop-opacity" type="number" min="0" max="100" value="100" aria-label="Opacity" style="text-align: center;">
                    <span style="font-size: 10px; color: #b3b3b3;">%</span>
                  </div>
                  <button id="btn-visibility-toggle" style="background: none; border: none; color: #b3b3b3; cursor: pointer; display: flex; align-items: center;" title="Toggle Visibility">
                    <i data-lucide="eye" id="icon-visibility" style="width: 12px; height: 12px;"></i>
                  </button>
                </div>
                <div class="props-field">
                  <span class="props-label" style="font-size: 9px; width: auto; padding-right: 4px;">Blend</span>
                  <select class="props-select" id="prop-blend-mode" aria-label="Blend mode">
                    <option value="normal">Pass through</option>
                    <option value="multiply">Multiply</option>
                    <option value="screen">Screen</option>
                    <option value="overlay">Overlay</option>
                  </select>
                </div>
              </div>

              <!-- Spacing (Box Model) -->
              <div class="props-section">
                <div class="props-section-title">Spacing</div>
                <!-- Margin -->
                <div style="font-size:10px;color:#6b7280;margin-bottom:4px;font-weight:600;">Margin</div>
                <div class="box-outer" style="position:relative;margin-bottom:6px;">
                  <input class="box-input mt-input" id="prop-mt" type="number" placeholder="0" title="Margin Top">
                  <input class="box-input mb-input" id="prop-mb" type="number" placeholder="0" title="Margin Bottom">
                  <input class="box-input ml-input" id="prop-ml" type="number" placeholder="0" title="Margin Left">
                  <input class="box-input mr-input" id="prop-mr" type="number" placeholder="0" title="Margin Right">
                  <span class="box-label">M</span>
                </div>
                <!-- Padding -->
                <div style="font-size:10px;color:#6b7280;margin-bottom:4px;font-weight:600;">Padding</div>
                <div class="box-outer" style="position:relative;">
                  <input class="box-input pt-input" id="prop-pt" type="number" placeholder="0" title="Padding Top">
                  <input class="box-input pb-input" id="prop-pb" type="number" placeholder="0" title="Padding Bottom">
                  <input class="box-input ml-input" id="prop-pl" type="number" placeholder="0" title="Padding Left">
                  <input class="box-input mr-input" id="prop-pr" type="number" placeholder="0" title="Padding Right">
                  <span class="box-label">P</span>
                </div>
              </div>

              <!-- Content / Text Editing Section -->
              <div class="props-section" id="section-content" style="display:none;">
                <div class="props-section-title">Content</div>
                <div style="position:relative; margin-bottom: 6px;">
                  <textarea class="props-input" id="prop-text-content" rows="3" aria-label="Text content" style="width: 100%; box-sizing: border-box; background: #1e1e1e; border: 1px solid #444; border-radius: 4px; padding: 6px; color: #fff; font-size: 11px; outline: none; resize: vertical;" placeholder="Text content..."></textarea>
                </div>
                <div style="display: flex; justify-content: space-between; align-items: center; font-size: 9px; color: #888;">
                  <span id="prop-text-preview-label">12px Inter</span>
                  <span id="prop-text-char-count">0 chars</span>
                </div>
              </div>

              <!-- Typography -->
              <div class="props-section" id="section-typography">
                <div class="props-section-title">Typography</div>
                <!-- Font Family select -->
                <div class="props-field" style="margin-bottom: 6px;">
                  <span class="props-label" style="width: auto; padding-right: 4px;"><i data-lucide="type" style="width: 12px; height: 12px; color: #b3b3b3;"></i></span>
                  <input class="props-input" id="prop-font-family" type="text" placeholder="Inter, sans-serif" aria-label="Font family">
                </div>
                <!-- Font Weight & Size side-by-side -->
                <div class="props-grid" style="margin-bottom: 6px;">
                  <div class="props-field">
                    <select class="props-select" id="prop-font-weight" aria-label="Font weight">
                      <option value="100">Thin</option>
                      <option value="200">Extra Light</option>
                      <option value="300">Light</option>
                      <option value="400" selected>Regular</option>
                      <option value="500">Medium</option>
                      <option value="600">Semibold</option>
                      <option value="700">Bold</option>
                      <option value="800">Extra Bold</option>
                      <option value="900">Black</option>
                    </select>
                  </div>
                  <div class="props-field">
                    <span class="props-label" style="width: auto; padding-right: 2px;"><i data-lucide="text-cursor-input" style="width: 10px; height: 10px; color: #b3b3b3;"></i></span>
                    <input class="props-input" id="prop-font-size" type="number" placeholder="12" aria-label="Font size">
                  </div>
                </div>
                <!-- Line Height & Letter Spacing side-by-side -->
                <div class="props-grid" style="margin-bottom: 6px;">
                  <div class="props-field">
                    <span class="props-label" style="width: auto; padding-right: 4px;"><i data-lucide="chevrons-up-down" style="width: 10px; height: 10px; color: #b3b3b3;"></i></span>
                    <input class="props-input" id="prop-line-height" type="text" placeholder="Auto" aria-label="Line height">
                  </div>
                  <div class="props-field">
                    <span class="props-label" style="width: auto; padding-right: 4px;"><i data-lucide="indent" style="width: 10px; height: 10px; color: #b3b3b3;"></i></span>
                    <input class="props-input" id="prop-letter-spacing" type="text" placeholder="0%" aria-label="Letter spacing">
                  </div>
                </div>
                <!-- Alignment -->
                <div style="display: flex; gap: 8px; margin-bottom: 6px;">
                  <!-- Horizontal Alignment -->
                  <div class="icon-btn-group" style="flex: 1;">
                    <button class="icon-btn" id="ta-left" title="Align Left"><i data-lucide="align-left" style="width: 12px; height: 12px;"></i></button>
                    <button class="icon-btn" id="ta-center" title="Align Center"><i data-lucide="align-center" style="width: 12px; height: 12px;"></i></button>
                    <button class="icon-btn" id="ta-right" title="Align Right"><i data-lucide="align-right" style="width: 12px; height: 12px;"></i></button>
                    <button class="icon-btn" id="ta-justify" title="Justify"><i data-lucide="align-justify" style="width: 12px; height: 12px;"></i></button>
                  </div>
                </div>
                <!-- Text Color Row -->
                <div style="display: flex; align-items: center; gap: 8px; margin-top: 6px;">
                  <div class="color-swatch" id="color-swatch-text" style="width: 20px; height: 20px; border-radius: 4px; border: 1px solid #444; cursor: pointer; flex-shrink: 0; background: #fff;"></div>
                  <div class="props-field" style="flex: 1;">
                    <input class="props-input" id="prop-color-hex" type="text" placeholder="#ffffff" aria-label="Text color" style="font-family: monospace;">
                  </div>
                </div>
              </div>

              <!-- Fill / Background -->
              <div class="props-section" id="section-fill">
                <div class="props-section-title" style="display: flex; justify-content: space-between; align-items: center; margin-bottom: 8px;">
                  <span>Fill</span>
                  <div style="display: flex; align-items: center; gap: 8px; color: var(--text-secondary);">
                    <select class="props-select" id="fill-mode-select" aria-label="Fill type" style="max-width: 72px; font-size: 10px; color: #b3b3b3; border: none; background: transparent; cursor: pointer;">
                      <option value="solid">Solid</option>
                      <option value="gradient">Gradient</option>
                      <option value="none">None</option>
                    </select>
                    <button type="button" id="btn-add-fill" title="Add Fill" style="background:none;border:none;padding:2px;color:inherit;cursor:pointer;display:inline-flex;align-items:center;"><i data-lucide="plus" style="width: 12px; height: 12px;"></i></button>
                    <button type="button" id="btn-remove-fill" title="Remove Fill" style="background:none;border:none;padding:2px;color:inherit;cursor:pointer;display:inline-flex;align-items:center;"><i data-lucide="minus" style="width: 12px; height: 12px;"></i></button>
                  </div>
                </div>
                <div id="fill-solid-controls">
                  <div style="display: flex; align-items: center; gap: 8px;">
                    <div class="color-swatch" id="color-swatch-bg" style="width: 20px; height: 20px; border-radius: 4px; border: 1px solid #444; cursor: pointer; flex-shrink: 0; background: #000;"></div>
                    <div class="props-field" style="flex: 1;">
                      <input class="props-input" id="prop-bg-hex" type="text" placeholder="#000000" aria-label="Fill color" style="font-family: monospace;">
                    </div>
                    <div class="props-field" style="width: 52px; flex-shrink: 0;">
                      <input class="props-input" id="prop-bg-opacity" type="number" min="0" max="100" placeholder="100" aria-label="Fill opacity" style="text-align: center;">
                      <span style="font-size: 10px; color: #b3b3b3;">%</span>
                    </div>
                  </div>
                </div>
                <div id="fill-gradient-controls" style="display: none; margin-top: 8px;">
                  <div class="props-row" style="margin-bottom: 6px;">
                    <span class="props-label" style="width: auto; padding-right: 4px;">Type</span>
                    <div class="icon-btn-group" style="flex: 1;">
                      <button class="icon-btn active" id="grad-linear">Linear</button>
                      <button class="icon-btn" id="grad-radial">Radial</button>
                    </div>
                  </div>
                  <div class="props-field" style="margin-bottom: 6px;">
                    <span class="props-label">∡</span>
                    <input class="props-input" id="prop-grad-angle" type="number" value="90" aria-label="Gradient angle">
                  </div>
                  <div style="display: flex; align-items: center; gap: 4px; margin-bottom: 6px;">
                    <div class="color-swatch" id="color-swatch-grad-start" style="width: 16px; height: 16px; border-radius: 2px; cursor: pointer;"></div>
                    <div class="props-field" style="flex: 1;">
                      <input class="props-input" id="prop-grad-start-hex" type="text" value="#000000" aria-label="Gradient start color" style="font-family: monospace;">
                    </div>
                  </div>
                  <div style="display: flex; align-items: center; gap: 4px; margin-bottom: 6px;">
                    <div class="color-swatch" id="color-swatch-grad-end" style="width: 16px; height: 16px; border-radius: 2px; cursor: pointer;"></div>
                    <div class="props-field" style="flex: 1;">
                      <input class="props-input" id="prop-grad-end-hex" type="text" value="#ffffff" aria-label="Gradient end color" style="font-family: monospace;">
                    </div>
                  </div>
                  <div style="height: 12px; border-radius: 2px; background: linear-gradient(90deg, #000, #fff); border: 1px solid #444; margin-top: 4px;" id="grad-preview"></div>
                </div>
              </div>

              <!-- Stroke -->
              <div class="props-section" id="section-stroke">
                <div class="props-section-title" style="display: flex; justify-content: space-between; align-items: center; margin-bottom: 8px;">
                  <span>Stroke</span>
                  <div style="display: flex; gap: 8px; color: var(--text-secondary); cursor: pointer;">
                    <i data-lucide="plus" id="btn-add-stroke" style="width: 12px; height: 12px;"></i>
                    <i data-lucide="minus" id="btn-remove-stroke" style="width: 12px; height: 12px;"></i>
                  </div>
                </div>
                <div style="display: flex; align-items: center; gap: 8px; margin-bottom: 8px;">
                  <div class="color-swatch" id="color-swatch-border" style="width: 20px; height: 20px; border-radius: 4px; border: 1px solid #444; cursor: pointer; flex-shrink: 0; background: #000;"></div>
                  <div class="props-field" style="flex: 1;">
                    <input class="props-input" id="prop-border-color" type="text" placeholder="#000000" aria-label="Border color" style="font-family: monospace;">
                  </div>
                  <div class="props-field" style="width: 52px; flex-shrink: 0;">
                    <input class="props-input" id="prop-border-width" type="number" placeholder="1" aria-label="Border width" style="text-align: center;">
                    <span style="font-size: 10px; color: #b3b3b3;">px</span>
                  </div>
                </div>
                <div class="props-grid" style="margin-bottom: 8px;">
                  <div class="props-field">
                    <select class="props-select" id="prop-stroke-position" aria-label="Stroke position" style="font-size: 10px;">
                      <option value="inside">Inside</option>
                      <option value="center">Center</option>
                      <option value="outside">Outside</option>
                    </select>
                  </div>
                  <div class="props-field">
                    <select class="props-select" id="prop-border-style" aria-label="Border style" style="font-size: 10px;">
                      <option value="solid">Solid</option>
                      <option value="dashed">Dashed</option>
                      <option value="dotted">Dotted</option>
                      <option value="none">None</option>
                    </select>
                  </div>
                </div>
                <div class="props-section-title" style="margin-bottom: 6px; font-size: 9px; color: #888;">Corner Radius</div>
                <div class="props-grid-4">
                  <div class="props-field" style="padding: 0 4px;">
                    <span class="props-label" style="font-size: 8px; width: auto;">TL</span>
                    <input class="props-input" id="prop-br-tl" type="number" placeholder="0" aria-label="Top left corner radius">
                  </div>
                  <div class="props-field" style="padding: 0 4px;">
                    <span class="props-label" style="font-size: 8px; width: auto;">TR</span>
                    <input class="props-input" id="prop-br-tr" type="number" placeholder="0" aria-label="Top right corner radius">
                  </div>
                  <div class="props-field" style="padding: 0 4px;">
                    <span class="props-label" style="font-size: 8px; width: auto;">BR</span>
                    <input class="props-input" id="prop-br-br" type="number" placeholder="0" aria-label="Bottom right corner radius">
                  </div>
                  <div class="props-field" style="padding: 0 4px;">
                    <span class="props-label" style="font-size: 8px; width: auto;">BL</span>
                    <input class="props-input" id="prop-br-bl" type="number" placeholder="0" aria-label="Bottom left corner radius">
                  </div>
                </div>
              </div>

              <!-- Effects -->
              <div class="props-section" id="section-effects">
                <div class="props-section-title" style="display: flex; justify-content: space-between; align-items: center; margin-bottom: 8px;">
                  <span>Effects</span>
                  <div style="display: flex; gap: 6px; color: var(--text-secondary);">
                    <button type="button" id="btn-add-effect" title="Add effect" style="background:none;border:none;padding:2px;color:inherit;cursor:pointer;display:inline-flex;align-items:center;"><i data-lucide="plus" style="width: 12px; height: 12px;"></i></button>
                    <button type="button" id="btn-remove-effect" title="Remove effect" style="background:none;border:none;padding:2px;color:inherit;cursor:pointer;display:inline-flex;align-items:center;"><i data-lucide="minus" style="width: 12px; height: 12px;"></i></button>
                  </div>
                </div>
                <div id="shadows-list"></div>
              </div>

              <!-- Export -->
              <div class="props-section" id="section-export">
                <div class="props-section-title" style="display: flex; justify-content: space-between; align-items: center; margin-bottom: 8px;">
                  <span>Export</span>
                  <i data-lucide="plus" style="width: 12px; height: 12px; cursor: pointer; color: var(--text-secondary);"></i>
                </div>
                <div style="display: flex; align-items: center; gap: 8px;">
                  <div class="props-field" style="width: 52px; flex-shrink: 0;">
                    <select class="props-select" id="export-scale" aria-label="Export scale" style="font-size: 10px; text-align: center;">
                      <option value="1x">1x</option>
                      <option value="2x">2x</option>
                      <option value="3x">3x</option>
                    </select>
                  </div>
                  <div class="props-field" style="flex: 1;">
                    <select class="props-select" id="export-format" aria-label="Export format" style="font-size: 10px;">
                      <option value="PNG">PNG</option>
                      <option value="JPG">JPG</option>
                      <option value="SVG">SVG</option>
                      <option value="PDF">PDF</option>
                    </select>
                  </div>
                  <button class="device-btn" id="btn-export-element" style="background: #383838; color: #ffffff; border: 1px solid #444; padding: 4px 12px; border-radius: 4px; font-size: 11px; cursor: pointer; font-weight: 500;">Export</button>
                </div>
              </div>

            </div><!-- end #props-content -->
            </div><!-- end #glide-design-panel -->
          </div>

        </div><!-- end .main-container -->

        <!-- CONTEXT MENU -->
        <div id="glide-context-menu" class="context-menu" style="display:none; position:fixed; z-index:10000;">
          <div id="glide-context-menu-layers"></div>
          <div class="context-menu-item" id="menu-copy">Copy <span class="shortcut">Ctrl+C</span></div>
          <div class="context-menu-item" id="menu-paste" style="opacity:0.4;">Paste <span class="shortcut">Ctrl+V</span></div>
          <div class="context-menu-item" id="menu-duplicate">Duplicate <span class="shortcut">Ctrl+D</span></div>
          <div class="context-menu-item" id="menu-delete" style="color:#f87171;">Delete <span class="shortcut">Del</span></div>
          <div class="context-menu-separator"></div>
          <div class="context-menu-item" id="menu-group">Group Selection <span class="shortcut">Ctrl+G</span></div>
          <div class="context-menu-item" id="menu-ungroup">Ungroup Selection <span class="shortcut">Ctrl+Shift+G</span></div>
          <div class="context-menu-separator"></div>
          <div class="context-menu-item" id="menu-front">Bring to Front <span class="shortcut">]</span></div>
          <div class="context-menu-item" id="menu-back">Send to Back <span class="shortcut">[</span></div>
          <div class="context-menu-item" id="menu-forward">Bring Forward <span class="shortcut">Ctrl+]</span></div>
          <div class="context-menu-item" id="menu-backward">Send Backward <span class="shortcut">Ctrl+[</span></div>
          <div class="context-menu-separator"></div>
          <div class="context-menu-item" id="menu-export">Export Selection… <span class="shortcut">Ctrl+E</span></div>
          <div class="context-menu-item" id="menu-comment">Add Comment <span class="shortcut">C</span></div>
        </div>

        <!-- STATUS BAR -->
        <div class="status-bar">
          <div class="status-dot" id="ws-dot"></div>
          <span id="ws-status">Connecting…</span>
          <span class="px-mono" id="status-source-ref"></span>
          <span class="status-sep" aria-hidden="true"></span>
          <button type="button" class="status-action-btn" id="btn-changelog" title="View Release Changelog">
            <i data-px="spark" data-size="12"></i>
            <span>Changelog</span>
            <span class="px-mono status-version" id="changelog-btn-version"></span>
            <span class="px-dot px-dot--select" id="changelog-unread-dot" aria-hidden="true"></span>
          </button>
          <span class="status-sep" aria-hidden="true"></span>
          <button type="button" class="status-action-btn status-update-btn" id="btn-update" title="Check for @srivarsank/glide npm updates">
            <span class="status-update-ico" id="update-btn-ico"><i data-px="update" data-size="12"></i></span>
            <span id="update-btn-label">Check updates</span>
            <span class="px-dot px-dot--pass" id="update-avail-dot" hidden aria-hidden="true"></span>
          </button>
          <span style="margin-left:auto;" id="cursor-pos"></span>
          <span id="shortcut-hint" style="color:var(--text-secondary)">V=Select H=Hand F=Frame R=Rect O=Ellipse T=Text C=Comment E=Reactions</span>
        </div>

        <!-- Release Changelog Dialog -->
        <dialog class="changelog-dialog" id="changelog-dialog" aria-labelledby="changelog-heading">
          <div class="changelog-head">
            <div class="changelog-head-title">
              <i data-px="spark" data-size="16" data-px-class="is-color"></i>
              <h2 id="changelog-heading">Release Changelog</h2>
              <span class="badge-chip badge-chip--pass" id="changelog-latest-pill">Latest</span>
            </div>
            <button type="button" class="icon-square-btn" id="btn-close-changelog" aria-label="Close Changelog">
              <i data-px="close" data-size="14"></i>
            </button>
          </div>
          <div class="changelog-toolbar">
            <div class="segmented" id="changelog-filters" role="group" aria-label="Filter Changelog Entries">
              <button type="button" class="seg-btn is-active" data-cl-filter="all">All</button>
              <button type="button" class="seg-btn" data-cl-filter="Added">Added</button>
              <button type="button" class="seg-btn" data-cl-filter="Fixed">Fixed</button>
              <button type="button" class="seg-btn" data-cl-filter="Breaking">Breaking</button>
            </div>
            <span class="cl-date">SemVer · Keep a Changelog</span>
          </div>
          <div class="changelog-body" id="changelog-body"></div>
          <div class="changelog-foot">
            <span class="px-mono">@srivarsank/glide · Apache-2.0</span>
            <span class="cl-date">Esc to close</span>
          </div>
        </dialog>

        <!-- Package Update Dialog -->
        <dialog class="update-dialog" id="update-dialog" aria-labelledby="update-heading">
          <div class="update-head">
            <div class="update-head-title">
              <i data-px="update" data-size="16" data-px-class="is-color"></i>
              <h2 id="update-heading">Update Glide</h2>
              <span class="badge-chip badge-chip--pass" id="update-version-pill">Checking…</span>
            </div>
            <button type="button" class="icon-square-btn" id="btn-close-update" aria-label="Close Update Dialog">
              <i data-px="close" data-size="14"></i>
            </button>
          </div>
          <div class="update-body">
            <div class="update-meta-grid">
              <div class="update-meta-cell">
                <span class="px-stamp" style="color:var(--ink-muted)">Package</span>
                <span class="px-mono">@srivarsank/glide</span>
              </div>
              <div class="update-meta-cell">
                <span class="px-stamp" style="color:var(--ink-muted)">Installed</span>
                <span class="px-mono" id="upd-cur-ver">…</span>
              </div>
              <div class="update-meta-cell">
                <span class="px-stamp" style="color:var(--ink-muted)">npm Latest</span>
                <span class="px-mono" id="upd-lat-ver" style="color:var(--sig-pass)">…</span>
              </div>
            </div>
            <div class="update-path" id="update-version-path" aria-label="Sequential upgrade path"></div>
            <div class="update-cmd-box">
              <span class="px-stamp" style="color:var(--ink-muted)">CLI</span>
              <code id="upd-cli-cmd">npm install -D @srivarsank/glide@latest</code>
            </div>
            <div class="update-missed-head">
              <span class="px-stamp" id="update-missed-heading" style="color:var(--ink-muted)">Pending updates</span>
              <span class="px-mono" id="update-missed-range" style="color:var(--sig-pass);font-size:11px"></span>
            </div>
            <div class="update-releases-list" id="update-releases-list"></div>
            <div class="update-log" id="update-log" hidden></div>
          </div>
          <div class="update-foot">
            <button type="button" class="btn-chrome-sm" id="btn-recheck-update" style="flex:none">Check again</button>
            <div style="display:flex;gap:6px">
              <button type="button" class="btn-chrome-sm" id="btn-cancel-update" style="flex:none">Cancel</button>
              <button type="button" class="btn-chrome-sm btn-chrome-sm--primary" id="btn-run-update" style="flex:none">Update to latest</button>
            </div>
          </div>
        </dialog>

        <aside class="update-prompt" id="update-prompt" aria-label="npm package update available" hidden>
          <div class="update-prompt-head">
            <div class="update-prompt-title-wrap">
              <i data-px="update" data-size="14" data-px-class="is-color"></i>
              <span class="update-prompt-title">npm latest available</span>
              <span class="badge-chip badge-chip--pass" id="prompt-missed-pill">Update</span>
            </div>
            <button type="button" class="icon-square-btn" id="btn-dismiss-prompt" aria-label="Dismiss update prompt">
              <i data-px="close" data-size="12"></i>
            </button>
          </div>
          <div class="update-prompt-body">
            <div class="update-prompt-ver" id="prompt-ver-line">@srivarsank/glide</div>
            <ul class="update-prompt-list" id="prompt-changes-preview"></ul>
          </div>
          <div class="update-prompt-foot">
            <button type="button" class="btn-chrome-sm" id="btn-prompt-later" style="flex:none">Later</button>
            <button type="button" class="btn-chrome-sm btn-chrome-sm--primary" id="btn-prompt-open" style="flex:none">Update to latest</button>
          </div>
        </aside>

        <!-- ── Custom Colour Picker Popup (replaces native OS dialog) ─────────── -->
        <div id="glide-color-popup" style="display:none;position:fixed;z-index:99999;background:#18182b;border:1px solid rgba(255,255,255,0.13);border-radius:10px;padding:12px;box-shadow:0 8px 32px rgba(0,0,0,0.7);width:220px;box-sizing:border-box;">
          <div id="color-popup-theme" style="display:grid;grid-template-columns:repeat(8,1fr);gap:4px;"></div>
          <div id="color-popup-presets" style="display:grid;grid-template-columns:repeat(8,1fr);gap:4px;margin:8px 0 10px;"></div>
          <div style="display:flex;gap:6px;align-items:center;margin-bottom:8px;">
            <div id="color-popup-preview" style="width:30px;height:30px;border-radius:5px;border:1px solid rgba(255,255,255,0.18);flex-shrink:0;"></div>
            <input id="color-popup-hex" type="text" maxlength="64" placeholder="#000000" autocomplete="off" spellcheck="false"
              style="flex:1;background:#0d0d1a;border:1px solid rgba(255,255,255,0.14);color:#e2e8f0;padding:5px 8px;border-radius:5px;font-family:monospace;font-size:12px;outline:none;">
            <button id="color-popup-drop" title="Pick colour from screen"
              style="background:rgba(255,255,255,0.08);border:1px solid rgba(255,255,255,0.1);border-radius:5px;cursor:pointer;font-size:15px;padding:4px 7px;color:#e2e8f0;">&#x1F9EA;</button>
          </div>
          <button id="color-popup-apply"
            style="width:100%;background:#6366f1;border:none;color:#fff;padding:7px;border-radius:5px;cursor:pointer;font-size:12px;font-weight:600;letter-spacing:.4px;">Apply</button>
        </div>`;
}
