/** Editor-only chrome. Page content remains isolated in the preview iframe. */
export const editorChromeCSS = `
  :root {
    --bg-void: #050507;
    --bg-panel-alt: #121318;
    --bg-elevated: #22242B;
    --bg-hover: #2A2D36;
    --bg-field: #1B1D24;
    --bg-active: #E4E6EC;
    --fg-on-active: #09090B;

    --ink-1: #F5F6F8;
    --ink-2: #C8CBD3;
    --ink-muted: #8C909C;

    --rule: #2F323B;
    --rule-strong: #434754;
    --rule-subtle: #20222A;

    --sig-pass: #4ADE80;
    --sig-pass-bg: rgba(74, 222, 128, 0.14);
    --sig-staged: #F59E0B;
    --sig-staged-bg: rgba(245, 158, 11, 0.14);
    --sig-fail: #F87171;
    --sig-fail-bg: rgba(248, 113, 113, 0.14);
    --sig-select: #38BDF8;
    --sig-select-bg: rgba(56, 189, 248, 0.14);
    --sig-mcp: #A78BFA;
    --sig-mcp-bg: rgba(167, 139, 250, 0.14);

    --px-hi: #E4E6EC;
    --px-mid: #9EA2AE;
    --px-lo: #636773;

    --font-display: 'Pixelify Sans', monospace;
    --font-stamp: 'Silkscreen', monospace;
    --font-ui: 'Geist Variable', 'Inter', system-ui, sans-serif;
    --font-mono: 'Geist Mono Variable', ui-monospace, SFMono-Regular, monospace;

    --text-primary: var(--ink-1);
    --text-secondary: var(--ink-2);
    --chrome-field: var(--bg-field);
    --chrome-hover: var(--bg-hover);
    --chrome-selected: var(--sig-select-bg);
    --chrome-shadow: 0 10px 28px rgba(5, 5, 7, 0.62), 0 0 0 1px var(--rule-strong);
    --shadow-pixel: 3px 3px 0 var(--bg-void);
    --shadow-pixel-sm: 2px 2px 0 var(--bg-void);
  }
  [data-theme="light"] {
    color-scheme: light;
    --bg-canvas: #E9EBEF;
    --bg-void: #D0D3DB;
    --bg-panel: #F4F5F7;
    --bg-panel-alt: #EDF0F4;
    --bg-elevated: #FFFFFF;
    --bg-hover: #E2E5EC;
    --bg-field: #FFFFFF;
    --bg-active: #0E0F12;
    --fg-on-active: #F5F6F8;

    --ink-1: #0E0F12;
    --ink-2: #3A3D46;
    --ink-muted: #5C606C;
    --ink-dim: #6C707D;

    --rule: #D0D3DB;
    --rule-strong: #B6BAC6;
    --rule-subtle: #E1E3EA;

    --sig-pass: #16A34A;
    --sig-pass-bg: rgba(22, 163, 74, 0.12);
    --sig-staged: #D97706;
    --sig-staged-bg: rgba(217, 119, 6, 0.14);
    --sig-fail: #DC2626;
    --sig-fail-bg: rgba(220, 38, 38, 0.12);
    --sig-select: #0284C7;
    --sig-select-bg: rgba(2, 132, 199, 0.12);
    --sig-mcp: #7C3AED;
    --sig-mcp-bg: rgba(124, 58, 237, 0.12);

    --px-hi: #16171C;
    --px-mid: #5C606C;
    --px-lo: #8C909C;

    --bg-base: var(--bg-canvas);
    --bg-surface: var(--bg-panel);
    --bg-panel-elevated: var(--bg-elevated);
    --bg-element: var(--bg-field);
    --border-subtle: var(--rule);
    --border-color: var(--rule);
    --text-primary: var(--ink-1);
    --text-secondary: var(--ink-muted);
    --chrome-field: var(--bg-field);
    --chrome-hover: var(--bg-hover);
    --chrome-selected: var(--sig-select-bg);
    --chrome-shadow: 0 8px 24px rgba(14, 15, 18, 0.14), 0 0 0 1px var(--rule-strong);
    --shadow-pixel: 3px 3px 0 #C4C8D2;
    --shadow-pixel-sm: 2px 2px 0 #C4C8D2;
  }

  /* 8-bit Crisp Pixel-Stepped Vector Icons */
  .px-ico {
    display: inline-block;
    vertical-align: middle;
    flex-shrink: 0;
    color: inherit;
  }
  .px-ico .px-sub {
    opacity: 0.42;
  }
  .px-acc {
    fill: currentColor;
    transition: fill 110ms ease;
  }
  .is-color .px-acc,
  button:hover .px-acc,
  .tool-btn:hover .px-acc,
  .rail-btn:hover .px-acc,
  .rail-btn.is-active .px-acc,
  .dock-diff-btn:hover .px-acc,
  .dock-diff-btn.is-active .px-acc,
  .header-sidebar-btn:hover .px-acc,
  .connection-btn:hover .px-acc,
  .layer-item:hover .px-acc,
  .status-action-btn:hover .px-acc {
    fill: var(--px-color);
  }
  .tool-btn.active,
  .header-sidebar-btn.active {
    background: var(--bg-active) !important;
    border-color: var(--bg-active) !important;
    color: var(--fg-on-active) !important;
  }
  .tool-btn.active .px-acc,
  .header-sidebar-btn.active .px-acc {
    fill: currentColor !important;
  }

  body {
    font-family: var(--font-ui);
    font-size: 12px;
    line-height: 1.4;
    background: var(--bg-canvas);
    color: var(--ink-1);
    -webkit-font-smoothing: antialiased;
  }
  code, pre, .px-mono, #status-source-ref, #cursor-pos, #layer-count, .layer-tag {
    font-family: var(--font-mono);
    font-variant-numeric: tabular-nums;
  }

  /* ── SINGLE-ROW HYBRID STUDIO TOPBAR (40px) ── */
  body > header.topbar {
    height: 40px;
    min-height: 40px;
    display: grid;
    grid-template-columns: minmax(0, 1fr) auto minmax(0, 1fr);
    grid-template-rows: 40px;
    align-items: center;
    gap: 8px;
    padding: 0 10px;
    background: var(--bg-panel);
    border-bottom: 1px solid var(--rule);
    z-index: 60;
    position: relative;
    overflow: visible;
  }
  body > header.topbar > * { flex-shrink: 0; }
  .topbar-left {
    display: flex;
    align-items: center;
    gap: 6px;
    min-width: 0;
  }
  .topbar-center {
    display: flex;
    align-items: center;
    justify-content: center;
    gap: 6px;
    min-width: 0;
  }
  .topbar-right {
    display: flex;
    align-items: center;
    justify-content: flex-end;
    gap: 6px;
    min-width: 0;
  }
  .brand-lockup {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    margin-right: 2px;
    flex-shrink: 0;
  }
  .logo-wordmark {
    font-family: var(--font-display);
    font-weight: 600;
    font-size: 16px;
    line-height: 1;
    letter-spacing: 0.01em;
    color: var(--ink-1);
  }
  .top-pill {
    position: relative;
    height: 28px;
    padding: 0 8px;
    border-radius: 4px;
    border: 1px solid var(--rule);
    background: var(--bg-field);
    color: var(--ink-2);
    font-family: var(--font-ui);
    font-size: 11px;
    display: inline-flex;
    align-items: center;
    gap: 6px;
    cursor: pointer;
    white-space: nowrap;
    flex-shrink: 0;
    transition: background-color 110ms ease, border-color 110ms ease, color 110ms ease;
  }
  .top-pill:hover { background: var(--bg-hover); border-color: var(--rule-strong); color: var(--ink-1); }
  .top-pill[aria-expanded="true"],
  .top-pill.active,
  .top-pill.is-active { background: var(--bg-elevated); border-color: var(--rule-strong); color: var(--ink-1); }
  .top-pill-ico { width: 28px; height: 28px; padding: 0; justify-content: center; }
  .pill-file-name {
    font-weight: 600;
    color: var(--ink-1);
    max-width: 118px;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .pill-branch {
    display: inline-flex;
    align-items: center;
    gap: 4px;
    color: var(--ink-muted);
    font-family: var(--font-mono);
    font-size: 10.5px;
    max-width: 92px;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  #active-branch-name { color: var(--sig-staged) !important; font-family: var(--font-mono); }
  #header-route-label { max-width: 84px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }

  /* Popovers */
  .popover-anchor { position: relative; display: inline-flex; align-items: center; flex-shrink: 0; }
  .popover-menu {
    position: absolute;
    top: calc(100% + 6px);
    left: 0;
    min-width: 224px;
    padding: 6px;
    background: var(--bg-panel);
    border: 1px solid var(--rule-strong);
    border-radius: 6px;
    box-shadow: var(--chrome-shadow);
    z-index: 120;
    flex-direction: column;
    gap: 3px;
  }
  .popover-menu:not([hidden]) { display: flex; }
  .popover-menu--wide { min-width: 268px; }
  .popover-menu--right { left: auto; right: 0; }
  .popover-heading {
    padding: 4px 8px 6px;
    color: var(--ink-muted);
    border-bottom: 1px solid var(--rule-subtle);
    margin-bottom: 3px;
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
  }
  .popover-row {
    width: 100%;
    min-height: 28px;
    padding: 4px 8px;
    border: none;
    border-radius: 4px;
    background: transparent;
    color: var(--ink-2);
    font-family: var(--font-ui);
    font-size: 11.5px;
    text-align: left;
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 10px;
    cursor: pointer;
  }
  .popover-row:hover:not(:disabled) { background: var(--bg-hover); color: var(--ink-1); }
  .popover-row.is-selected { background: var(--bg-elevated); color: var(--ink-1); }
  .popover-row:disabled { opacity: 0.45; cursor: not-allowed; }
  .popover-row-label { display: inline-flex; align-items: center; gap: 7px; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .popover-meta { font-family: var(--font-mono); font-size: 10.5px; color: var(--ink-muted); flex-shrink: 0; }
  .popover-meta.is-on { color: var(--sig-pass); font-weight: 600; }
  .popover-footer-actions {
    margin-top: 4px;
    padding-top: 6px;
    border-top: 1px solid var(--rule-subtle);
    display: flex;
    gap: 6px;
  }
  .popover-field-row {
    display: flex;
    align-items: center;
    gap: 6px;
    padding: 4px 6px;
    background: var(--bg-field);
    border: 1px solid var(--rule);
    border-radius: 4px;
  }
  .popover-scroll-list { max-height: 240px; overflow-y: auto; display: flex; flex-direction: column; gap: 2px; }

  .zoom-group {
    height: 28px;
    border-radius: 4px;
    border: 1px solid var(--rule);
    background: var(--bg-field);
    display: inline-flex;
    align-items: center;
    overflow: hidden;
    flex-shrink: 0;
  }
  .zoom-step-btn {
    width: 24px;
    height: 26px;
    border: none;
    background: transparent;
    color: var(--ink-2);
    font-family: var(--font-mono);
    font-size: 14px;
    font-weight: 500;
    line-height: 1;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    cursor: pointer;
  }
  .zoom-step-btn:hover { background: var(--bg-hover); color: var(--ink-1); }
  .zoom-pct-btn {
    min-width: 40px;
    height: 26px;
    padding: 0 5px;
    border: none;
    border-left: 1px solid var(--rule-subtle);
    border-right: 1px solid var(--rule-subtle);
    background: transparent;
    color: var(--ink-1);
    font-family: var(--font-mono);
    font-variant-numeric: tabular-nums;
    font-size: 11px;
    cursor: pointer;
  }
  .zoom-pct-btn:hover { background: var(--bg-hover); }
  .zoom-fit-btn {
    height: 26px;
    padding: 0 7px;
    border: none;
    border-left: 1px solid var(--rule-subtle);
    background: transparent;
    color: var(--ink-2);
    font-family: var(--font-ui);
    font-size: 11px;
    font-weight: 500;
    cursor: pointer;
  }
  .zoom-fit-btn:hover { background: var(--bg-hover); color: var(--ink-1); }

  .staged-count-badge {
    min-width: 15px;
    height: 15px;
    padding: 0 4px;
    border-radius: 2px;
    background: var(--sig-staged);
    color: #09090B;
    font-family: var(--font-stamp);
    font-size: 8px;
    line-height: 15px;
    text-align: center;
  }

  #app-url { flex: 1; min-width: 0; background: transparent; border: none; color: var(--ink-1) !important; font-family: var(--font-mono) !important; font-size: 11px !important; outline: none; }
  .header-sidebar-btn, .connection-btn, .zoom-btn, .device-btn, .icon-btn,
  .staging-btn, .writeback-mode-btn {
    font-family: var(--font-ui);
    transition: background-color 110ms ease, border-color 110ms ease, color 110ms ease;
  }
  .header-sidebar-btn {
    width: 28px;
    height: 28px;
    border-radius: 4px;
    border: 1px solid var(--rule);
    background: var(--bg-field);
    color: var(--ink-2);
    display: inline-flex;
    align-items: center;
    justify-content: center;
    flex-shrink: 0;
  }
  .header-sidebar-btn:hover { background: var(--bg-hover); border-color: var(--rule-strong); color: var(--ink-1); }
  .connection-btn {
    height: 26px;
    padding: 0 9px;
    font-size: 11px;
    border-radius: 4px;
    border: 1px solid var(--rule);
  }
  .connection-btn.connected {
    background: var(--sig-pass-bg);
    color: var(--sig-pass);
    border-color: rgba(74, 222, 128, 0.35);
  }
  .connection-btn.disconnected {
    background: var(--sig-fail-bg);
    color: var(--sig-fail);
    border-color: rgba(248, 113, 113, 0.35);
  }
  #btn-live-preview, #btn-breakpoints, #btn-move-to-canvas {
    background: var(--bg-field);
    border: 1px solid var(--rule);
    color: var(--ink-1);
    height: 28px;
    border-radius: 4px;
  }
  #btn-live-preview[aria-pressed="true"], #btn-breakpoints[aria-pressed="true"] {
    background: var(--sig-select-bg);
    border-color: rgba(56, 189, 248, 0.45);
    color: var(--ink-1);
  }
  #btn-live-preview:hover, #btn-breakpoints:hover, #btn-move-to-canvas:hover {
    background: var(--bg-hover);
    border-color: var(--rule-strong);
  }

  #live-preview-panel {
    display: none;
    flex-direction: column;
    width: 420px;
    min-width: 280px;
    max-width: 60vw;
    flex-shrink: 0;
    background: var(--bg-panel);
    border-left: 1px solid var(--rule);
    position: relative;
    z-index: 6;
  }
  #live-preview-panel.open { display: flex; }
  #live-preview-panel.resizing #live-preview-iframe { pointer-events: none; }
  #live-preview-resizer { position: absolute; top: 0; left: -3px; bottom: 0; width: 6px; cursor: col-resize; z-index: 12; }
  #live-preview-resizer:hover, #live-preview-panel.resizing #live-preview-resizer { background: rgba(56, 189, 248, 0.45); }
  .live-preview-header {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    min-height: 40px;
    padding: 6px 10px 6px 12px;
    background: var(--bg-panel-alt);
    border-bottom: 1px solid var(--rule);
    flex-shrink: 0;
  }
  .live-preview-title { display: flex; align-items: center; gap: 6px; min-width: 0; font-size: 12px; font-weight: 600; color: var(--ink-1); }
  .live-preview-dot { width: 6px; height: 6px; border-radius: 0; background: var(--sig-pass); flex-shrink: 0; }
  #live-preview-route { font-size: 11px; font-weight: 400; color: var(--ink-muted); font-family: var(--font-mono); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .live-preview-actions { display: flex; align-items: center; gap: 4px; flex-shrink: 0; }
  .live-preview-btn {
    min-height: 26px;
    padding: 0 8px;
    border: 1px solid var(--rule);
    border-radius: 4px;
    background: var(--bg-field);
    color: var(--ink-1);
    font: inherit;
    font-size: 11px;
    cursor: pointer;
    display: inline-flex;
    align-items: center;
    gap: 4px;
  }
  .live-preview-btn:hover { background: var(--bg-hover); border-color: var(--rule-strong); }
  #live-preview-iframe { flex: 1; width: 100%; height: 100%; border: 0; background: #ffffff; }

  body > header .zoom-control {
    height: 30px !important;
    background: var(--bg-field) !important;
    border: 1px solid var(--rule) !important;
    border-radius: 4px !important;
  }
  .vp-presets-anchor { position: relative; display: inline-flex; align-items: center; }
  #viewport-dropdown-trigger.vp-presets-trigger {
    display: inline-flex;
    align-items: center;
    gap: 4px;
    height: 28px;
    padding: 0 7px;
    border-left: 1px solid var(--rule-subtle);
    border-radius: 3px;
    color: var(--ink-1);
    font-size: 11px;
    white-space: nowrap;
  }
  #viewport-dropdown-trigger.vp-presets-trigger[aria-expanded="true"] {
    background: var(--bg-elevated);
    color: var(--ink-1);
  }
  #viewport-trigger-text {
    max-width: 84px;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    font-family: var(--font-ui);
    font-weight: 500;
  }
  #viewport-dropdown-menu.vp-presets-menu {
    position: fixed;
    width: 292px;
    max-height: min(72vh, 520px);
    padding: 0;
    overflow: hidden;
    z-index: 140;
    flex-direction: column;
  }
  .vp-menu-head {
    padding: 8px;
    background: var(--bg-panel-alt);
    border-bottom: 1px solid var(--rule);
    display: flex;
    flex-direction: column;
    gap: 6px;
    flex-shrink: 0;
  }
  .vp-search-wrap {
    display: flex;
    align-items: center;
    gap: 6px;
    height: 28px;
    padding: 0 8px;
    border-radius: 4px;
    border: 1px solid var(--rule);
    background: var(--bg-field);
    color: var(--ink-muted);
  }
  .vp-search-wrap:focus-within { border-color: var(--sig-select); }
  .vp-menu-search {
    flex: 1;
    min-width: 0;
    border: none;
    background: transparent;
    color: var(--ink-1);
    font-family: var(--font-ui);
    font-size: 11.5px;
    outline: none;
  }
  .vp-dims-row { display: flex; align-items: center; gap: 6px; }
  .vp-dim-field {
    flex: 1;
    min-width: 0;
    height: 26px;
    padding: 0 7px;
    border-radius: 4px;
    border: 1px solid var(--rule);
    background: var(--bg-field);
    display: inline-flex;
    align-items: center;
    gap: 5px;
    color: var(--ink-muted);
  }
  .vp-dim-field:focus-within { border-color: var(--sig-select); }
  .vp-dims-input {
    width: 100%;
    min-width: 0;
    border: none;
    background: transparent;
    color: var(--ink-1);
    font-family: var(--font-mono);
    font-size: 11px;
    font-variant-numeric: tabular-nums;
    outline: none;
    padding: 0;
  }
  .vp-dim-x { color: var(--ink-muted); font-size: 11px; flex-shrink: 0; }
  .vp-swap-btn {
    flex-shrink: 0;
    border: 1px solid var(--rule);
    background: var(--bg-field);
    color: var(--ink-2);
  }
  .vp-preset-list {
    flex: 1;
    min-height: 0;
    overflow-y: auto;
    padding: 4px 6px 6px;
    display: flex;
    flex-direction: column;
    gap: 1px;
    scrollbar-width: thin;
    scrollbar-color: var(--rule-strong) transparent;
  }
  .vp-group-header {
    display: flex;
    align-items: center;
    justify-content: space-between;
    padding: 8px 6px 4px;
    margin-top: 2px;
    border-bottom: 1px solid var(--rule-subtle);
    font-family: var(--font-stamp);
    font-size: 8.5px;
    letter-spacing: 0.06em;
    text-transform: uppercase;
    color: var(--ink-muted);
  }
  .vp-group-header:first-child { margin-top: 0; padding-top: 4px; }
  .vp-group-count { font-family: var(--font-mono); font-size: 10px; color: var(--ink-dim); }
  .vp-item {
    width: 100%;
    min-height: 28px;
    padding: 4px 8px;
    border: 1px solid transparent;
    border-radius: 4px;
    background: transparent;
    color: var(--ink-2);
    font-family: var(--font-ui);
    font-size: 11.5px;
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 10px;
    text-align: left;
    cursor: pointer;
  }
  .vp-item:hover { background: var(--bg-hover); color: var(--ink-1); }
  .vp-item.is-selected {
    background: var(--sig-select-bg);
    border-color: rgba(56, 189, 248, 0.35);
    color: var(--sig-select);
    font-weight: 600;
  }
  .vp-item-name { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .vp-item-dims {
    flex-shrink: 0;
    font-family: var(--font-mono);
    font-size: 10.5px;
    font-variant-numeric: tabular-nums;
    color: var(--ink-muted);
  }
  .vp-item.is-selected .vp-item-dims { color: var(--sig-select); }
  .vp-empty { padding: 16px 10px; text-align: center; font-size: 11px; color: var(--ink-muted); }
  .writeback-mode-pill {
    height: 28px;
    border-radius: 4px;
    padding: 2px;
    background: var(--bg-field);
    border: 1px solid var(--rule);
    box-shadow: none;
    display: inline-flex;
    align-items: center;
    gap: 2px;
    flex-shrink: 0;
  }
  .writeback-mode-btn { height: 22px; padding: 0 7px; border-radius: 3px; font-size: 11px; color: var(--ink-muted); box-shadow: none !important; display: inline-flex; align-items: center; gap: 5px; }
  .writeback-mode-btn.active { background: var(--bg-elevated); color: var(--ink-1); border: 1px solid var(--rule-strong); }
  .writeback-mode-btn.active .mode-dot { box-shadow: none; }

  .main-container { min-height: 0; flex: 1; height: auto; background: var(--bg-canvas); display: flex; overflow: hidden; }

  /* ── LEFT 42px 8-BIT ICON RAIL ── */
  .left-rail {
    width: 42px;
    flex-shrink: 0;
    background: var(--bg-panel);
    border-right: 1px solid var(--rule);
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: space-between;
    padding: 8px 0;
    z-index: 25;
  }
  .rail-group {
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 4px;
  }
  .rail-btn {
    position: relative;
    width: 32px;
    height: 32px;
    border-radius: 4px;
    border: 1px solid transparent;
    background: transparent;
    color: var(--ink-2);
    display: flex;
    align-items: center;
    justify-content: center;
    cursor: pointer;
    transition: background-color 110ms ease, border-color 110ms ease;
  }
  .rail-btn:hover { background: var(--bg-hover); color: var(--ink-1); }
  .rail-btn.active,
  .rail-btn.is-active {
    background: var(--bg-elevated);
    border-color: var(--rule-strong);
    color: var(--ink-1);
  }
  .rail-btn.is-active::before {
    content: '';
    position: absolute;
    left: -5px;
    top: 7px;
    bottom: 7px;
    width: 2px;
    background: var(--bg-active);
  }
  .rail-badge {
    position: absolute;
    top: 2px;
    right: 2px;
    min-width: 13px;
    height: 13px;
    padding: 0 3px;
    border-radius: 1px;
    background: var(--sig-mcp);
    color: #09090B;
    font-family: var(--font-stamp);
    font-size: 8px;
    display: inline-flex;
    align-items: center;
    justify-content: center;
  }
  .rail-badge[hidden], .rail-dot[hidden] { display: none !important; }
  .rail-dot {
    position: absolute;
    top: 4px;
    right: 4px;
    width: 5px;
    height: 5px;
    border-radius: 1px;
    background: var(--sig-staged);
  }

  .sidebar {
    width: 244px;
    min-width: 0;
    background: var(--bg-panel);
    border-right: 1px solid var(--rule);
    position: relative;
  }
  .sidebar-right {
    width: 280px;
    background: var(--bg-panel);
    border-left: 1px solid var(--rule);
    border-right: none;
  }
  #search-container {
    display: block;
    padding: 8px 10px;
    border-bottom: 1px solid var(--rule-subtle);
    background: var(--bg-panel);
  }
  .drawer-search-box {
    display: flex;
    align-items: center;
    gap: 6px;
    height: 28px;
    padding: 0 8px;
    border-radius: 4px;
    background: var(--bg-field);
    border: 1px solid var(--rule);
  }
  .drawer-search-box:focus-within { border-color: var(--sig-select); }
  #glide-pages-panel,
  #glide-mcp-panel {
    position: absolute;
    inset: 0;
    z-index: 99;
    background: var(--bg-panel);
    flex-direction: column;
  }
  .drawer-panel-scroll {
    flex: 1;
    min-height: 0;
    overflow-y: auto;
    padding: 8px 10px;
    display: flex;
    flex-direction: column;
    gap: 6px;
    scrollbar-width: thin;
  }
  .mcp-card {
    padding: 8px 9px;
    border-radius: 4px;
    border: 1px solid var(--rule-subtle);
    background: var(--bg-field);
    display: flex;
    flex-direction: column;
    gap: 4px;
  }
  .card-top-row { display: flex; align-items: center; justify-content: space-between; gap: 6px; }
  .card-sub-row { font-family: var(--font-mono); font-size: 10.5px; color: var(--ink-muted); overflow-wrap: anywhere; }
  .mcp-empty-note { padding: 14px 8px; text-align: center; font-size: 11px; line-height: 1.5; color: var(--ink-muted); }

  /* Right Inspector Tabs (Design | Code | Tokens) */
  .inspector-tabs {
    height: 38px;
    display: grid;
    grid-template-columns: repeat(3, 1fr);
    border-bottom: 1px solid var(--rule-subtle);
    flex-shrink: 0;
    background: var(--bg-panel);
  }
  .inspector-tab {
    border: none;
    background: transparent;
    color: var(--ink-muted);
    font-family: var(--font-ui);
    font-size: 11.5px;
    font-weight: 500;
    cursor: pointer;
    position: relative;
  }
  .inspector-tab:hover { color: var(--ink-1); background: var(--bg-hover); }
  .inspector-tab.active { color: var(--ink-1); font-weight: 600; }
  .inspector-tab.active::after {
    content: '';
    position: absolute;
    left: 12px;
    right: 12px;
    bottom: 0;
    height: 2px;
    background: var(--bg-active);
  }
  #glide-tokens-panel {
    display: none;
    flex-direction: column;
    flex: 1;
    min-height: 0;
    overflow-y: auto;
    scrollbar-width: thin;
  }
  .sidebar-header {
    min-height: 38px;
    padding: 8px 12px;
    text-transform: uppercase;
    letter-spacing: 0.08em;
    font-family: var(--font-stamp);
    font-size: 9px;
    font-weight: 400;
    color: var(--ink-muted);
    background: var(--bg-panel-alt);
    border-bottom: 1px solid var(--rule);
  }
  .design-controls-sticky {
    position: sticky;
    top: 0;
    z-index: 5;
    background: var(--bg-panel);
  }
  .sidebar .page-item {
    min-height: 30px;
    margin: 4px 8px 0;
    padding: 5px 8px !important;
    border-radius: 4px;
    border: 1px solid transparent;
    color: var(--ink-1);
  }
  .sidebar .layers-scroll { padding: 4px 0 12px; scrollbar-gutter: stable; }

  /* Orthogonal 1px Layers indentation guides & crisp rows */
  .layer-item {
    min-height: 28px;
    height: 28px;
    margin: 0 6px;
    padding: 0 8px 0 6px;
    border-radius: 4px;
    border: 1px solid transparent;
    font-size: 11.5px;
    gap: 5px;
    color: var(--ink-2);
  }
  .layer-item:hover { background: var(--bg-hover); color: var(--ink-1); }
  .layer-item.hovered { background: var(--bg-elevated); }
  .layer-item.active {
    background: var(--sig-select-bg) !important;
    border-color: rgba(56, 189, 248, 0.38);
    color: var(--ink-1) !important;
    box-shadow: none;
  }
  .layer-item.active .layer-tag,
  .layer-item.active .layer-text { color: var(--ink-2) !important; }
  .layer-item.active .layer-icon-svg { color: var(--sig-select) !important; opacity: 1; }
  .layer-item.active .layer-caret { color: var(--ink-1) !important; }

  .layer-guides {
    display: inline-flex;
    align-items: stretch;
    align-self: stretch;
    flex-shrink: 0;
    margin-right: 2px;
  }
  .lg-slot {
    position: relative;
    width: 12px;
    flex-shrink: 0;
  }
  .lg-v::before,
  .lg-branch::before,
  .lg-last::before {
    content: '';
    position: absolute;
    left: 5px;
    width: 1px;
    background: var(--rule);
  }
  .lg-v::before { top: 0; bottom: 0; }
  .lg-branch::before { top: 0; bottom: 0; }
  .lg-last::before { top: 0; height: 50%; }
  .lg-branch::after,
  .lg-last::after {
    content: '';
    position: absolute;
    left: 5px;
    top: 50%;
    width: 7px;
    height: 1px;
    background: var(--rule);
  }
  .layer-item:hover .lg-slot::before,
  .layer-item:hover .lg-slot::after,
  .layer-item.active .lg-slot::before,
  .layer-item.active .lg-slot::after {
    background: var(--rule-strong);
  }

  .layer-section-header {
    padding: 10px 12px 6px;
    font-family: var(--font-stamp);
    font-size: 8.5px;
    letter-spacing: 0.08em;
    color: var(--ink-muted);
    opacity: 1;
  }
  .layer-action-btn { min-width: 22px; min-height: 22px; border-radius: 3px; color: var(--ink-muted); justify-content: center; }
  .layer-action-btn:hover { color: var(--ink-1); background: var(--bg-hover); }
  .layer-actions { display: flex; opacity: 0; width: 0; overflow: hidden; pointer-events: none; }
  .layer-item:hover .layer-actions,
  .layer-item:focus-within .layer-actions,
  .layer-item.locked-node .layer-actions,
  .layer-item.hidden-node .layer-actions { opacity: 1; width: auto; overflow: visible; pointer-events: auto; }
  .layer-item.locked-node:not(:hover):not(:focus-within) .layer-action-btn:not(.locked-state):not(.hidden-state),
  .layer-item.hidden-node:not(:hover):not(:focus-within) .layer-action-btn:not(.locked-state):not(.hidden-state) {
    display: none;
  }
  .layer-tag { flex-shrink: 3; min-width: 0; color: var(--ink-muted); font-size: 10.5px; }
  .layer-inline-input {
    background: var(--bg-field);
    border: 1px solid var(--sig-select);
    color: var(--ink-1);
    box-shadow: 0 0 0 1px var(--sig-select-bg);
  }
  #workspace-layers:not(:empty) { border-top: 1px solid var(--rule); padding-bottom: 6px; }
  .workspace-section-header { display: flex; align-items: center; gap: 6px; }
  .workspace-section-header::after { order: 1; }
  .workspace-section-count {
    order: 2;
    font-family: var(--font-mono);
    font-size: 10px;
    color: var(--ink-muted);
    background: var(--bg-elevated);
    border: 1px solid var(--rule);
    border-radius: 3px;
    padding: 0 5px;
    line-height: 15px;
    flex-shrink: 0;
  }
  .workspace-layer-item { padding-left: 8px; }
  .workspace-layer-size {
    margin-left: auto;
    flex-shrink: 0;
    max-width: none;
    color: var(--ink-muted);
    background: transparent;
    padding: 0;
  }
  .layer-item.active .workspace-layer-size {
    color: var(--ink-2) !important;
    background: transparent !important;
  }
  .workspace-layer-item:hover .workspace-layer-size,
  .workspace-layer-item:focus-within .workspace-layer-size { display: none; }
  .workspace-delete-btn:hover { color: var(--sig-fail); }
  .workspace-preview {
    position: absolute;
    box-sizing: border-box;
    pointer-events: auto;
    cursor: move;
    user-select: none;
    overflow: hidden;
    outline: 1px solid var(--rule-strong);
    color: var(--ink-1);
  }
  .workspace-preview.is-empty-frame {
    outline: 1.5px dashed var(--sig-select);
    background-color: var(--sig-select-bg);
  }
  .workspace-preview.is-selected { outline: 2px solid var(--sig-select); }

  .props-section { padding: 14px; border-bottom: 1px solid var(--rule-subtle); }
  .props-section-title {
    font-family: var(--font-stamp);
    font-size: 9px;
    font-weight: 400;
    text-transform: uppercase;
    letter-spacing: 0.08em;
    color: var(--ink-muted);
    margin-bottom: 10px;
  }
  .props-subheader { margin: 10px 0 6px; font-size: 11px; font-weight: 500; color: var(--ink-muted); }
  .props-grid { gap: 8px; }
  .props-grid > *, .props-grid-4 > *, .props-row > * { min-width: 0; }
  .props-row { margin-bottom: 8px; }
  .props-field {
    height: 30px;
    border-radius: 4px;
    padding: 4px 8px;
    background: var(--bg-field);
    border: 1px solid var(--rule);
  }
  .props-field:hover { border-color: var(--rule-strong); }
  .props-field:focus-within { border-color: var(--sig-select); outline: 1px solid var(--sig-select); outline-offset: -1px; }
  .props-label { color: var(--ink-muted); font-weight: 500; font-size: 10.5px; }
  .props-input, .props-select { min-width: 0; font-size: 11.5px; color: var(--ink-1); font-variant-numeric: tabular-nums; }
  .props-select option { background: var(--bg-panel); color: var(--ink-1); }
  .icon-btn {
    min-height: 28px;
    background: var(--bg-field);
    border: 1px solid var(--rule);
    border-radius: 4px;
    color: var(--ink-1);
  }
  .icon-btn:hover { background: var(--bg-hover); border-color: var(--rule-strong); }
  #source-props .icon-btn { flex: none; }
  #edit-breakpoint, #edit-pseudo-state, #edit-representation, #edit-scope {
    min-width: 0;
    flex: 1;
    height: 28px;
    padding: 0 6px;
    border: 1px solid var(--rule);
    border-radius: 4px;
    color: var(--ink-1);
    background: var(--bg-field);
    font: inherit;
  }
  #layer-search-input {
    min-height: 24px;
    font-size: 11.5px !important;
    background: transparent !important;
    border: none !important;
    padding: 0 !important;
    color: var(--ink-1) !important;
    flex: 1;
    min-width: 0;
  }
  #source-mapping-error { margin: 8px; border-radius: 4px; font-size: 11.5px; line-height: 1.5; }

  /* Center Column: Canvas + Artboard Chrome + Watch AST Diff Drawer */
  .center-column {
    flex: 1;
    min-width: 0;
    min-height: 0;
    display: flex;
    flex-direction: column;
    background: var(--bg-canvas);
    overflow: hidden;
    position: relative;
  }
  .canvas-container {
    flex: 1;
    min-width: 0;
    min-height: 0;
    background-color: var(--bg-canvas);
    background-image: radial-gradient(circle, rgba(228, 230, 236, 0.1) 1px, transparent 1px);
    background-size: 16px 16px;
  }
  .preview-frame-wrapper {
    margin-top: 26px;
    border-radius: 0;
    box-shadow: 0 0 0 1px var(--rule-strong), 6px 6px 0 var(--bg-void);
  }
  .artboard-chrome-bar {
    position: absolute;
    left: 0;
    right: 0;
    top: -26px;
    height: 22px;
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 10px;
    padding: 0 2px;
    pointer-events: none;
    white-space: nowrap;
  }
  .artboard-chrome-title {
    display: inline-flex;
    align-items: center;
    gap: 8px;
    font-family: var(--font-mono);
    font-size: 11px;
    color: var(--ink-2);
  }
  .artboard-chrome-dim { color: var(--ink-muted); font-size: 10.5px; }
  .artboard-chrome-stamp {
    padding: 2px 6px;
    border-radius: 2px;
    border: 1px solid var(--rule);
    background: var(--bg-panel);
    color: var(--ink-2);
  }

  #figma-toolbar {
    position: absolute;
    bottom: 14px;
    left: 50%;
    transform: translateX(-50%);
    z-index: 100;
    display: flex;
    align-items: center;
    overflow: visible;
    border-radius: 8px;
    border: 1px solid var(--rule-strong);
    padding: 4px;
    gap: 2px;
    background: var(--bg-panel);
    box-shadow: var(--shadow-pixel), var(--chrome-shadow);
  }
  #figma-toolbar .tool-btn {
    width: 28px;
    height: 28px;
    padding: 0;
    flex-shrink: 0;
    border-radius: 4px;
    border: 1px solid transparent;
    background: transparent;
    color: var(--ink-2);
    display: inline-flex;
    align-items: center;
    justify-content: center;
    cursor: pointer;
  }
  #figma-toolbar .tool-btn:hover { background: var(--bg-hover); color: var(--ink-1); }
  #figma-toolbar .tool-btn-sep { width: 1px; height: 18px; flex-shrink: 0; margin: 0 2px; background: var(--rule); }
  #figma-toolbar .dock-split { position: relative; display: inline-flex; align-items: center; flex-shrink: 0; }
  #figma-toolbar .dock-caret-btn {
    width: 14px;
    height: 28px;
    padding: 0;
    border: 1px solid transparent;
    border-radius: 3px;
    background: transparent;
    color: var(--ink-muted);
    display: inline-flex;
    align-items: center;
    justify-content: center;
    cursor: pointer;
    flex-shrink: 0;
  }
  #figma-toolbar .dock-caret-btn:hover,
  #figma-toolbar .dock-caret-btn[aria-expanded="true"] { background: var(--bg-hover); color: var(--ink-1); }
  #figma-toolbar .dock-menu {
    position: absolute;
    left: 0;
    bottom: calc(100% + 8px);
    min-width: 168px;
    padding: 4px;
    border-radius: 6px;
    border: 1px solid var(--rule-strong);
    background: var(--bg-panel);
    box-shadow: var(--chrome-shadow);
    z-index: 140;
    display: flex;
    flex-direction: column;
    gap: 2px;
  }
  #figma-toolbar .dock-menu[hidden] { display: none !important; }
  #figma-toolbar .dock-menu-item {
    width: 100%;
    height: 28px;
    padding: 0 8px;
    border: none;
    border-radius: 4px;
    background: transparent;
    color: var(--ink-2);
    font-family: var(--font-ui);
    font-size: 11.5px;
    display: flex;
    align-items: center;
    gap: 8px;
    cursor: pointer;
    white-space: nowrap;
    text-align: left;
  }
  #figma-toolbar .dock-menu-item:hover { background: var(--bg-hover); color: var(--ink-1); }
  #figma-toolbar .dock-menu-item.active { background: var(--sig-select-bg); color: var(--ink-1); font-weight: 500; }
  #figma-toolbar .dock-menu-item kbd {
    margin-left: auto;
    font-family: var(--font-mono);
    font-size: 10px;
    color: var(--ink-muted);
  }
  #figma-toolbar .dock-diff-btn {
    height: 28px;
    padding: 0 7px;
    border: 1px solid var(--rule);
    border-radius: 4px;
    background: var(--bg-field);
    color: var(--ink-2);
    display: inline-flex;
    align-items: center;
    gap: 5px;
    cursor: pointer;
    white-space: nowrap;
    flex-shrink: 0;
  }
  #figma-toolbar .dock-diff-btn:hover { background: var(--bg-hover); border-color: var(--rule-strong); color: var(--ink-1); }
  #figma-toolbar .dock-diff-btn.active,
  #figma-toolbar .dock-diff-btn.is-active { background: var(--bg-elevated); border-color: var(--bg-active); color: var(--ink-1); }
  #figma-toolbar svg.lucide { width: 16px; height: 16px; stroke-width: 1.5; }
  #figma-toolbar .dock-caret-btn svg.lucide { width: 10px; height: 10px; stroke-width: 1.75; }
  /* createToolDock sets .dock-vertical when the canvas column is narrower than the horizontal row. */
  #figma-toolbar.dock-vertical { flex-direction: column; left: 8px; top: 50%; bottom: auto; transform: translateY(-50%); }
  #figma-toolbar.dock-vertical .tool-btn-sep { width: 18px; height: 1px; margin: 2px 0; }
  #figma-toolbar.dock-vertical .dock-split { flex-direction: column; }
  #figma-toolbar.dock-vertical .dock-caret-btn { width: 28px; height: 14px; }
  #figma-toolbar.dock-vertical .dock-caret-btn svg.lucide { transform: rotate(90deg); }
  #figma-toolbar.dock-vertical .dock-menu { left: calc(100% + 8px); top: 0; bottom: auto; }
  #figma-toolbar.dock-vertical .dock-diff-btn { flex-direction: column; width: 28px; height: auto; padding: 4px 0; gap: 2px; }
  /* An outside-frame object edits position, size and text only; the other controls still hold the last page element's values. */
  #props-content.is-workspace-object > :not(#section-geometry):not(#section-content),
  #props-content.is-workspace-object .page-only,
  #props-content.is-workspace-object #section-shape { display: none !important; }
  .reaction-selector-bar { width: max-content; max-width: calc(100% - 16px); flex-wrap: wrap; justify-content: center; }
  .diff-stat-plus { color: var(--sig-pass); font-family: var(--font-mono); font-size: 10.5px; font-variant-numeric: tabular-nums; }
  .diff-stat-minus { color: var(--sig-fail); font-family: var(--font-mono); font-size: 10.5px; font-variant-numeric: tabular-nums; }

  /* ── WATCH THE AST DIFF DRAWER ── */
  .ast-drawer {
    height: 136px;
    flex-shrink: 0;
    background: var(--bg-panel-alt);
    border-top: 1px solid var(--rule);
    display: flex;
    flex-direction: column;
    z-index: 35;
  }
  .ast-drawer[hidden],
  .ast-drawer.is-collapsed { display: none !important; }
  .ast-drawer-header {
    height: 30px;
    padding: 0 12px;
    background: var(--bg-panel);
    border-bottom: 1px solid var(--rule-subtle);
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 10px;
    flex-shrink: 0;
  }
  .ast-header-left { display: flex; align-items: center; gap: 8px; min-width: 0; }
  .ast-header-file { font-family: var(--font-mono); font-size: 11px; color: var(--ink-1); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .ast-header-right { display: flex; align-items: center; gap: 6px; flex-shrink: 0; }
  .ast-diff-body {
    flex: 1;
    min-height: 0;
    overflow: auto;
    padding: 6px 0;
    font-family: var(--font-mono);
    font-size: 11px;
    line-height: 1.5;
    scrollbar-width: thin;
    scrollbar-color: var(--rule-strong) transparent;
  }
  .diff-line { display: grid; grid-template-columns: 38px 16px minmax(0, 1fr); padding: 1px 12px; white-space: pre; }
  .diff-line--ctx { color: var(--ink-muted); }
  .diff-line--del { background: var(--sig-fail-bg); color: var(--ink-1); }
  .diff-line--add { background: var(--sig-pass-bg); color: var(--ink-1); }
  .diff-ln { color: var(--ink-dim); text-align: right; padding-right: 10px; font-variant-numeric: tabular-nums; }
  .diff-sig { font-weight: 700; }
  .diff-line--del .diff-sig { color: var(--sig-fail); }
  .diff-line--add .diff-sig { color: var(--sig-pass); }

  .staging-bar {
    bottom: 76px;
    max-width: calc(100% - 32px);
    flex-wrap: wrap;
    justify-content: center;
    gap: 8px;
    padding: 7px 10px;
    border-radius: 6px;
    border: 1px solid var(--rule-strong);
    background: var(--bg-panel);
    box-shadow: var(--shadow-pixel), var(--chrome-shadow);
    backdrop-filter: none;
    animation: none;
  }
  .staging-badge {
    padding: 3px 8px;
    border-radius: 3px;
    background: var(--sig-staged-bg);
    color: var(--sig-staged);
    font-family: var(--font-stamp);
    font-size: 9px;
    letter-spacing: 0.05em;
  }
  .staging-badge-dot { background: var(--sig-staged); border-radius: 0; box-shadow: none; }
  .staging-btn { height: 28px; border-radius: 4px; border: 1px solid var(--rule); background: var(--bg-field); color: var(--ink-1); }
  .staging-btn:hover { background: var(--bg-hover); border-color: var(--rule-strong); }
  .staging-btn.primary { background: var(--bg-active); border-color: var(--bg-active); color: var(--fg-on-active); font-weight: 600; }
  .staging-btn.primary:hover { background: var(--ink-1); box-shadow: none; }

  .toast-container { top: 32px; bottom: auto; max-width: calc(100% - 48px); }
  .toast {
    background: var(--bg-panel);
    border: 1px solid var(--rule-strong);
    box-shadow: var(--shadow-pixel);
    color: var(--ink-1);
    font-size: 12px;
    line-height: 1.5;
  }

  /* Footer Telemetry Status Bar + Changelog & Update Controls */
  .status-bar {
    height: 24px;
    min-height: 24px;
    background: var(--bg-panel-alt);
    border-top: 1px solid var(--rule);
    font-size: 10.5px;
    gap: 8px;
    padding: 0 12px;
    color: var(--ink-muted);
  }
  .status-bar > * { white-space: nowrap; flex-shrink: 0; }
  #status-source-ref, #shortcut-hint { flex-shrink: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; }
  .status-dot { width: 6px; height: 6px; border-radius: 0; background: var(--sig-pass); }
  .status-dot.error { background: var(--sig-fail); }
  .status-sep { width: 1px; height: 12px; background: var(--rule); flex-shrink: 0; }
  .status-action-btn {
    height: 18px;
    padding: 0 6px;
    border: 1px solid transparent;
    border-radius: 2px;
    background: transparent;
    color: var(--ink-2);
    font-family: var(--font-ui);
    font-size: 10.5px;
    display: inline-flex;
    align-items: center;
    gap: 5px;
    cursor: pointer;
    transition: background-color 110ms ease, border-color 110ms ease, color 110ms ease;
  }
  .status-action-btn:hover { background: var(--bg-hover); border-color: var(--rule); color: var(--ink-1); }
  .status-version { color: var(--ink-muted); font-size: 10px; }
  .status-update-ico { display: inline-flex; align-items: center; justify-content: center; }
  .status-update-btn.is-available { background: var(--sig-pass-bg); border-color: rgba(74, 222, 128, 0.35); color: var(--ink-1); }
  .status-update-btn.is-available:hover { background: rgba(74, 222, 128, 0.2); border-color: var(--sig-pass); }
  .status-update-btn.is-checking, .status-update-btn.is-updating { color: var(--ink-muted); }
  .px-dot { width: 6px; height: 6px; display: inline-block; flex-shrink: 0; }
  .px-dot--pass { background: var(--sig-pass); }
  .px-dot--staged { background: var(--sig-staged); }
  .px-dot--warn { background: var(--sig-fail); }
  .px-dot--select { background: var(--sig-select); }
  #shortcut-hint { overflow: hidden; white-space: nowrap; text-overflow: ellipsis; color: var(--ink-muted); }

  /* Reusable Stamps, Badges & Chrome Modal Controls */
  .px-stamp { font-family: var(--font-stamp); font-size: 8.5px; letter-spacing: 0.06em; text-transform: uppercase; line-height: 1.2; }
  .badge-chip {
    display: inline-flex;
    align-items: center;
    padding: 2px 6px;
    border-radius: 2px;
    font-family: var(--font-stamp);
    font-size: 8.5px;
    letter-spacing: 0.05em;
    text-transform: uppercase;
  }
  .badge-chip--pass, .badge-chip--added { background: var(--sig-pass-bg); color: var(--sig-pass); }
  .badge-chip--fixed, .badge-chip--docs { background: var(--sig-select-bg); color: var(--sig-select); }
  .badge-chip--changed, .badge-chip--stale { background: var(--sig-staged-bg); color: var(--sig-staged); }
  .badge-chip--mcp { background: var(--sig-mcp-bg); color: var(--sig-mcp); }
  .badge-chip--breaking { background: var(--sig-fail-bg); color: var(--sig-fail); }

  .icon-square-btn {
    width: 24px;
    height: 24px;
    padding: 0;
    border: 1px solid transparent;
    border-radius: 4px;
    background: transparent;
    color: var(--ink-muted);
    display: inline-flex;
    align-items: center;
    justify-content: center;
    cursor: pointer;
  }
  .icon-square-btn:hover { background: var(--bg-hover); border-color: var(--rule); color: var(--ink-1); }

  .btn-chrome-sm {
    height: 26px;
    padding: 0 10px;
    border: 1px solid var(--rule);
    border-radius: 4px;
    background: var(--bg-field);
    color: var(--ink-1);
    font-family: var(--font-ui);
    font-size: 11px;
    font-weight: 500;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    cursor: pointer;
  }
  .btn-chrome-sm:hover:not(:disabled) { background: var(--bg-hover); border-color: var(--rule-strong); }
  .btn-chrome-sm:disabled { opacity: 0.45; cursor: not-allowed; }
  .btn-chrome-sm--primary { background: var(--bg-active); border-color: var(--bg-active); color: var(--fg-on-active); font-weight: 600; }
  .btn-chrome-sm--primary:hover:not(:disabled) { background: var(--ink-1); border-color: var(--ink-1); }

  .segmented { display: inline-flex; align-items: center; background: var(--bg-field); border: 1px solid var(--rule); border-radius: 4px; padding: 2px; gap: 2px; }
  .seg-btn {
    border: none;
    background: transparent;
    color: var(--ink-muted);
    padding: 3px 8px;
    border-radius: 3px;
    font-family: var(--font-ui);
    font-size: 11px;
    font-weight: 500;
    cursor: pointer;
  }
  .seg-btn:hover { color: var(--ink-1); }
  .seg-btn.is-active { background: var(--bg-elevated); color: var(--ink-1); }

  /* Release Changelog Dialog */
  .changelog-dialog {
    margin: auto;
    width: min(620px, calc(100vw - 32px));
    max-height: min(82vh, 660px);
    padding: 0;
    border-radius: 6px;
    border: 1px solid var(--rule-strong);
    background: var(--bg-panel);
    color: var(--ink-1);
    box-shadow: var(--chrome-shadow);
    overflow: hidden;
  }
  .changelog-dialog[open] { display: flex; flex-direction: column; }
  .changelog-dialog::backdrop, .update-dialog::backdrop { background: rgba(5, 5, 7, 0.72); }
  .changelog-head {
    padding: 13px 18px 10px;
    border-bottom: 1px solid var(--rule-subtle);
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
    flex-shrink: 0;
  }
  .changelog-head-title { display: flex; align-items: center; gap: 8px; }
  .changelog-head-title h2, .update-head-title h2 {
    margin: 0;
    font-family: var(--font-display);
    font-size: 19px;
    font-weight: 500;
    line-height: 1;
    color: var(--ink-1);
  }
  .changelog-toolbar {
    padding: 8px 18px;
    background: var(--bg-panel-alt);
    border-bottom: 1px solid var(--rule);
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 10px;
    flex-shrink: 0;
  }
  .changelog-body {
    flex: 1;
    min-height: 0;
    overflow-y: auto;
    padding: 14px 18px;
    display: flex;
    flex-direction: column;
    gap: 14px;
    scrollbar-width: thin;
    scrollbar-color: var(--rule-strong) transparent;
  }
  .changelog-foot, .update-foot {
    padding: 10px 18px;
    background: var(--bg-panel-alt);
    border-top: 1px solid var(--rule);
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    flex-shrink: 0;
  }
  .cl-empty { padding: 18px 0; text-align: center; font-size: 11.5px; color: var(--ink-muted); }
  .cl-release { padding-bottom: 12px; border-bottom: 1px solid var(--rule-subtle); display: flex; flex-direction: column; gap: 8px; }
  .cl-release:last-child { padding-bottom: 0; border-bottom: none; }
  .cl-release-head { display: flex; align-items: center; justify-content: space-between; gap: 8px; }
  .cl-release-title { display: flex; align-items: center; gap: 8px; }
  .cl-version {
    font-family: var(--font-mono);
    font-size: 13.5px;
    font-weight: 700;
    font-variant-numeric: tabular-nums;
    letter-spacing: -0.01em;
    color: var(--ink-1);
  }
  .cl-date { font-family: var(--font-mono); font-size: 11px; font-variant-numeric: tabular-nums; color: var(--ink-muted); }
  .cl-group { display: flex; flex-direction: column; gap: 5px; }
  .cl-group-head { display: flex; align-items: center; }
  .cl-list { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: 4px; }
  .cl-item { position: relative; padding-left: 12px; font-size: 11.5px; line-height: 1.48; color: var(--ink-2); }
  .cl-item::before { content: ''; position: absolute; left: 0; top: 7px; width: 4px; height: 4px; background: var(--rule-strong); }
  .cl-item strong { color: var(--ink-1); font-weight: 600; }
  .cl-item code { padding: 1px 4px; border-radius: 2px; border: 1px solid var(--rule); background: var(--bg-field); font-family: var(--font-mono); font-size: 10.5px; color: var(--ink-1); }

  /* Package Update Modal + Auto-Prompt */
  .update-dialog {
    margin: auto;
    width: min(600px, calc(100vw - 32px));
    max-height: min(86vh, 720px);
    padding: 0;
    border-radius: 6px;
    border: 1px solid var(--rule-strong);
    background: var(--bg-panel);
    color: var(--ink-1);
    box-shadow: var(--chrome-shadow);
    overflow: hidden;
  }
  .update-dialog[open] { display: flex; flex-direction: column; }
  .update-head { padding: 13px 18px 10px; border-bottom: 1px solid var(--rule-subtle); display: flex; align-items: center; justify-content: space-between; gap: 12px; flex-shrink: 0; }
  .update-head-title { display: flex; align-items: center; gap: 8px; }
  .update-body {
    flex: 1;
    min-height: 0;
    overflow-y: auto;
    padding: 12px 18px;
    display: flex;
    flex-direction: column;
    gap: 10px;
    scrollbar-width: thin;
    scrollbar-color: var(--rule-strong) transparent;
  }
  .update-meta-grid { display: grid; grid-template-columns: 1.5fr 1fr 1fr; gap: 8px; }
  .update-meta-cell { padding: 8px 10px; border-radius: 4px; border: 1px solid var(--rule-subtle); background: var(--bg-field); display: flex; flex-direction: column; gap: 4px; font-size: 11.5px; }
  .update-path { padding: 8px 10px; border-radius: 4px; border: 1px solid var(--rule-subtle); background: var(--bg-canvas); display: flex; align-items: center; flex-wrap: wrap; gap: 6px; }
  .update-path-label { font-family: var(--font-stamp); font-size: 8.5px; letter-spacing: 0.06em; text-transform: uppercase; color: var(--ink-muted); margin-right: 2px; }
  .ver-chip { padding: 2px 6px; border-radius: 2px; border: 1px solid var(--rule); font-family: var(--font-mono); font-size: 10.5px; line-height: 1.3; font-variant-numeric: tabular-nums; }
  .ver-chip--installed { background: var(--bg-field); color: var(--ink-muted); }
  .ver-chip--missed { background: var(--sig-select-bg); border-color: rgba(56, 189, 248, 0.34); color: var(--sig-select); }
  .ver-chip--latest { background: var(--sig-pass-bg); border-color: rgba(74, 222, 128, 0.4); color: var(--sig-pass); font-weight: 600; }
  .update-path-arrow { font-family: var(--font-mono); font-size: 10.5px; color: var(--ink-muted); }
  .update-cmd-box { padding: 8px 10px; border-radius: 4px; border: 1px solid var(--rule); background: var(--bg-canvas); display: flex; align-items: center; gap: 8px; }
  .update-cmd-box code { font-family: var(--font-mono); font-size: 11px; color: var(--ink-1); }
  .update-missed-head { display: flex; align-items: center; justify-content: space-between; gap: 8px; }
  .update-releases-list { display: flex; flex-direction: column; gap: 8px; }
  .update-release-card { padding: 9px 11px; border-radius: 4px; border: 1px solid var(--rule); background: var(--bg-field); display: flex; flex-direction: column; gap: 6px; }
  .update-release-card.is-latest { border-color: rgba(74, 222, 128, 0.38); }
  .update-release-head { display: flex; align-items: center; justify-content: space-between; gap: 8px; flex-wrap: wrap; }
  .update-release-title { display: flex; align-items: center; gap: 6px; }
  .update-release-title .cl-version { font-size: 12.5px; }
  .update-release-summary { margin: 0; font-size: 11px; line-height: 1.45; color: var(--ink-2); }
  .update-log { padding: 8px 10px; border-radius: 4px; border: 1px solid var(--rule); background: var(--bg-canvas); font-family: var(--font-mono); font-size: 11px; line-height: 1.6; color: var(--ink-2); flex-direction: column; gap: 2px; }
  .update-log:not([hidden]) { display: flex; }
  .update-log-line { display: flex; align-items: center; gap: 6px; }
  .update-log-prefix { color: var(--sig-pass); font-weight: 700; }

  .update-prompt {
    position: fixed;
    left: 10px;
    bottom: 30px;
    z-index: 120;
    width: min(276px, calc(100vw - 32px));
    border-radius: 6px;
    border: 1px solid rgba(74, 222, 128, 0.42);
    background: var(--bg-panel);
    color: var(--ink-1);
    box-shadow: var(--chrome-shadow);
    overflow: hidden;
  }
  .update-prompt:not([hidden]) { display: flex; flex-direction: column; }
  .update-prompt-head { padding: 9px 12px 8px; border-bottom: 1px solid var(--rule-subtle); display: flex; align-items: center; justify-content: space-between; gap: 8px; }
  .update-prompt-title-wrap { display: flex; align-items: center; gap: 6px; min-width: 0; }
  .update-prompt-title { font-family: var(--font-display); font-size: 14px; font-weight: 500; color: var(--ink-1); white-space: nowrap; }
  .update-prompt-body { padding: 10px 12px; display: flex; flex-direction: column; gap: 7px; }
  .update-prompt-ver { font-family: var(--font-mono); font-size: 11px; font-weight: 600; color: var(--sig-pass); font-variant-numeric: tabular-nums; }
  .update-prompt-list { margin: 0; padding: 0; list-style: none; display: flex; flex-direction: column; gap: 6px; }
  .update-prompt-item { display: flex; align-items: baseline; gap: 6px; font-size: 11px; line-height: 1.4; color: var(--ink-2); }
  .update-prompt-item-ver { padding: 1px 4px; border-radius: 2px; border: 1px solid var(--rule); background: var(--bg-field); font-family: var(--font-mono); font-size: 10px; color: var(--ink-1); flex-shrink: 0; font-variant-numeric: tabular-nums; }
  .update-prompt-foot { padding: 8px 12px; background: var(--bg-panel-alt); border-top: 1px solid var(--rule); display: flex; align-items: center; justify-content: flex-end; gap: 6px; }

  .context-menu, .dropdown-menu, .editor-zoom-menu {
    background: var(--bg-panel) !important;
    color: var(--ink-1);
    border: 1px solid var(--rule-strong);
    padding: 6px;
    border-radius: 6px;
    box-shadow: var(--shadow-pixel), var(--chrome-shadow);
    font: inherit;
  }
  .context-menu-item { min-height: 30px; padding: 5px 8px; border-radius: 4px; }
  .context-menu-item:hover { background: var(--bg-hover); color: var(--ink-1); }
  .context-menu-item:hover .shortcut { color: var(--ink-2); }
  .editor-zoom-menu { position: fixed; inset: auto; margin: 0; width: 224px; }
  .editor-menu-heading { padding: 6px 8px 8px; font-size: 11px; color: var(--ink-muted); }
  #zoom-label { background: none; border: 0; padding: 4px; cursor: pointer; font-family: var(--font-mono); font-variant-numeric: tabular-nums; }
  .editor-zoom-menu button {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 24px;
    width: 100%;
    min-height: 30px;
    padding: 5px 8px;
    border: 0;
    border-radius: 4px;
    background: transparent;
    color: inherit;
    font: inherit;
    text-align: left;
    cursor: pointer;
  }
  .editor-zoom-menu button:hover { background: var(--bg-hover); }
  .editor-shortcut-dialog {
    margin: auto;
    width: min(560px, calc(100vw - 32px));
    max-height: calc(100vh - 64px);
    overflow: auto;
    padding: 20px 22px;
    background: var(--bg-panel);
    color: var(--ink-1);
    border: 1px solid var(--rule-strong);
    border-radius: 6px;
    box-shadow: var(--chrome-shadow);
    font: inherit;
  }
  .editor-shortcut-dialog::backdrop { background: rgba(5, 5, 7, 0.72); }
  .editor-shortcut-dialog form { display: flex; justify-content: space-between; align-items: center; gap: 16px; }
  .editor-shortcut-dialog form h2 { margin: 0; }
  .editor-shortcut-dialog p { margin: 14px 0; color: var(--ink-muted); }
  .editor-shortcut-dialog h2 { font-family: var(--font-display); font-size: 19px; font-weight: 500; margin-bottom: 14px; }
  .editor-shortcut-dialog h3 { font-family: var(--font-stamp); font-size: 9px; font-weight: 400; text-transform: uppercase; letter-spacing: 0.08em; color: var(--ink-muted); margin: 14px 0 8px; }
  .editor-shortcut-dialog dl { display: grid; grid-template-columns: 1fr auto; gap: 8px 24px; }
  .editor-shortcut-dialog dt, .editor-shortcut-dialog dd { margin: 0; }
  .editor-shortcut-dialog kbd, .editor-zoom-menu kbd { font-family: var(--font-stamp); font-size: 9px; color: var(--ink-2); }
  .editor-shortcut-dialog button { min-height: 30px; padding: 0 12px; border: 1px solid var(--rule); border-radius: 4px; background: var(--bg-field); color: inherit; font: inherit; cursor: pointer; }
  body > header :is(button, input):focus-visible,
  .sidebar :is(button, input, select, textarea, [tabindex]):focus-visible,
  #figma-toolbar button:focus-visible, .staging-bar button:focus-visible,
  .editor-zoom-menu button:focus-visible, .editor-shortcut-dialog :focus-visible,
  .status-action-btn:focus-visible, .changelog-dialog :focus-visible,
  .update-dialog :focus-visible, .update-prompt :focus-visible {
    outline: 2px solid var(--sig-select) !important;
    outline-offset: 2px;
  }
  @media (max-width: 1500px) {
    body > header.topbar { gap: 6px; padding: 0 8px; }
    .topbar-left, .topbar-center, .topbar-right { gap: 4px; }
    .pill-file-name { max-width: 96px; }
    .pill-branch { max-width: 72px; }
    .sidebar { width: 224px; }
    .sidebar-right { width: 256px; }
  }
  @media (max-width: 1360px) {
    body > header.topbar { grid-template-columns: minmax(0, auto) minmax(0, 1fr) auto; }
    .update-prompt { width: 248px; }
    .pill-file-name { max-width: 82px; }
    .pill-branch { max-width: 58px; }
    #viewport-trigger-text { max-width: 64px; }
    #live-preview-panel { width: 320px; }
  }
  @media (max-width: 1280px) {
    body > header.topbar { gap: 4px; padding: 0 8px; }
    .logo-wordmark { font-size: 14px; }
    .seg-btn { padding: 3px 6px; }
    #viewport-trigger-text { max-width: 54px; }
    .sidebar { width: 208px; }
    .sidebar-right { width: 240px; }
    .props-section { padding: 12px; }
  }
  @media (max-width: 1180px) {
    .topbar [data-vp="768"],
    .topbar [data-vp="390"] { display: none; }
  }
  @media (max-width: 1060px) {
    #writeback-mode-pill .writeback-mode-btn:not(.active) { display: none; }
    .top-pill { padding: 0 6px; gap: 4px; }
    .pill-file-name { max-width: 66px; }
    .pill-branch { max-width: 46px; }
    #header-route-label { max-width: 56px; }
  }
  @media (max-width: 980px) {
    body > header.topbar { padding: 0 6px; gap: 4px; }
    .topbar-left, .topbar-center, .topbar-right { gap: 3px; }
    .logo-wordmark { display: none; }
    #viewport-trigger-text { max-width: 48px; }
    #btn-canvas-prefs { width: 28px; padding: 0; justify-content: center; }
    #btn-canvas-prefs > span,
    #btn-canvas-prefs > [data-px="chevron-down"],
    #btn-canvas-prefs > svg.lucide-chevron-down { display: none; }
  }
  @media (max-width: 899px) {
    .topbar [data-vp="1440"],
    .pill-branch,
    #btn-live-preview > span,
    #shortcut-hint { display: none; }
    #btn-live-preview { width: 28px; padding: 0; justify-content: center; }
  }
  @media (max-width: 760px) {
    /* The zoom % menu still offers presets and Fit frame. */
    .zoom-group .zoom-step-btn,
    #zoom-fit { display: none; }
  }
  @media (prefers-reduced-motion: reduce) {
    .tool-btn, .header-sidebar-btn, .connection-btn, .layer-item, .props-field,
    .staging-btn, .writeback-mode-btn, .context-menu-item, .px-acc { transition: none; }
  }
`;
