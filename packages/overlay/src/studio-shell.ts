/**
 * Hybrid Studio Shell Controller (topbar popovers, 8-bit icon rail, Pages/MCP panels,
 * Artboard chrome bar, Dark/Light theme toggle, and live WATCH AST diff drawer).
 * Self-contained (zero imports, zero template literals, zero escapeHtml declarations)
 * so editor-html.ts embeds its source cleanly via .toString().
 */

interface DiffLineEntry {
  type: 'ctx' | 'del' | 'add';
  line: number;
  text: string;
}

export function computeLineDiff(beforeText: string, afterText: string): {
  lines: Array<{ type: 'ctx' | 'del' | 'add'; line: number; text: string }>;
  adds: number;
  dels: number;
} {
  const rawBefore = typeof beforeText === 'string' ? beforeText.replace(/\r\n/g, '\n') : '';
  const rawAfter = typeof afterText === 'string' ? afterText.replace(/\r\n/g, '\n') : '';
  if (rawBefore === rawAfter) {
    return { lines: [], adds: 0, dels: 0 };
  }
  const a = rawBefore ? rawBefore.split('\n') : [];
  const b = rawAfter ? rawAfter.split('\n') : [];

  let prefix = 0;
  const minLen = Math.min(a.length, b.length);
  while (prefix < minLen && a[prefix] === b[prefix]) {
    prefix++;
  }

  let suffix = 0;
  while (
    suffix < minLen - prefix &&
    a[a.length - 1 - suffix] === b[b.length - 1 - suffix]
  ) {
    suffix++;
  }

  const midA = a.slice(prefix, a.length - suffix);
  const midB = b.slice(prefix, b.length - suffix);
  const ops: DiffLineEntry[] = [];
  let adds = 0;
  let dels = 0;

  if (prefix > 0) {
    const startCtx = Math.max(0, prefix - 2);
    for (let i = startCtx; i < prefix; i++) {
      ops.push({ type: 'ctx', line: i + 1, text: a[i] });
    }
  }

  const m = midA.length;
  const n = midB.length;
  if (m === 0 || n === 0 || m * n > 25000) {
    for (let i = 0; i < m; i++) {
      ops.push({ type: 'del', line: prefix + i + 1, text: midA[i] });
      dels++;
    }
    for (let j = 0; j < n; j++) {
      ops.push({ type: 'add', line: prefix + j + 1, text: midB[j] });
      adds++;
    }
  } else {
    const dp: number[] = new Array((m + 1) * (n + 1)).fill(0);
    const cols = n + 1;
    for (let i = m - 1; i >= 0; i--) {
      for (let j = n - 1; j >= 0; j--) {
        if (midA[i] === midB[j]) {
          dp[i * cols + j] = dp[(i + 1) * cols + (j + 1)] + 1;
        } else {
          const down = dp[(i + 1) * cols + j];
          const right = dp[i * cols + (j + 1)];
          dp[i * cols + j] = down >= right ? down : right;
        }
      }
    }

    let i = 0;
    let j = 0;
    let sameRun = 0;
    while (i < m || j < n) {
      if (i < m && j < n && midA[i] === midB[j]) {
        sameRun++;
        if (sameRun <= 2) {
          ops.push({ type: 'ctx', line: prefix + j + 1, text: midB[j] });
        }
        i++;
        j++;
      } else if (j < n && (i === m || dp[i * cols + (j + 1)] >= dp[(i + 1) * cols + j])) {
        sameRun = 0;
        ops.push({ type: 'add', line: prefix + j + 1, text: midB[j] });
        adds++;
        j++;
      } else if (i < m) {
        sameRun = 0;
        ops.push({ type: 'del', line: prefix + i + 1, text: midA[i] });
        dels++;
        i++;
      }
    }
  }

  if (suffix > 0) {
    const endCtx = Math.min(2, suffix);
    const tailStartB = b.length - suffix;
    for (let i = 0; i < endCtx; i++) {
      ops.push({ type: 'ctx', line: tailStartB + i + 1, text: b[tailStartB + i] });
    }
  }

  return { lines: ops.slice(0, 140), adds, dels };
}

export function createStudioShell(opts: {
  escapeHtml: (str: string) => string;
  pixelIcons: {
    render: (name: string, size?: number, extraClass?: string) => string;
    hydrate: (root?: ParentNode | null) => void;
  };
  showToast: (kind: string, message: string) => void;
  lineDiff: (beforeText: string, afterText: string) => {
    lines: Array<{ type: 'ctx' | 'del' | 'add'; line: number; text: string }>;
    adds: number;
    dels: number;
  };
  onViewportPreset: (w: number) => void;
  onOpenHistory: () => void;
  onCloseHistory: () => void;
  onOpenAssets: () => void;
  onCloseAssets: () => void;
  onToggleCode: () => void;
  onRouteSelect: (path: string) => void;
  onUndoLast: () => void;
  onOpenBranchModal: () => void;
  onOpenPublishModal: () => void;
  onReloadTarget: () => void;
}) {
  const esc = opts.escapeHtml;
  const lineDiff = opts.lineDiff;

  const POPOVER_PAIRS = [
    { triggerId: 'btn-branch-menu', menuId: 'menu-branch' },
    { triggerId: 'btn-port-pill', menuId: 'menu-port' },
    { triggerId: 'btn-route-pill', menuId: 'menu-route' },
    { triggerId: 'btn-canvas-prefs', menuId: 'menu-canvas-prefs' },
  ];

  interface AgentActivityItem {
    time: string;
    actor: string;
    action: string;
    detail: string;
  }

  const state = {
    activeRail: 'layers',
    diffOpen: true,
    latestDiffText: '',
    currentFile: '',
    currentBranch: 'main',
    dirtyCount: 0,
    connectionState: 'disconnected',
    routes: [] as Array<{ path: string; file: string; dynamic?: boolean }>,
    agentActivity: [] as AgentActivityItem[],
    theme: 'dark' as 'dark' | 'light',
  };
  let suppressLegacyRailSync = false;

  function getEl<T extends HTMLElement>(id: string): T | null {
    return document.getElementById(id) as T | null;
  }

  function formatShortFile(filePath: string): string {
    if (!filePath) return 'Page';
    const norm = String(filePath).replace(/\\/g, '/');
    const parts = norm.split('/');
    return parts[parts.length - 1] || norm;
  }

  function closeAllPopovers(exceptMenuId?: string): void {
    for (let i = 0; i < POPOVER_PAIRS.length; i++) {
      const pair = POPOVER_PAIRS[i];
      const menu = getEl(pair.menuId);
      const trigger = getEl(pair.triggerId);
      if (pair.menuId === exceptMenuId) continue;
      if (menu) menu.hidden = true;
      if (trigger) trigger.setAttribute('aria-expanded', 'false');
    }
    if (exceptMenuId !== 'viewport-dropdown-menu') {
      const vpMenu = getEl('viewport-dropdown-menu');
      const vpTrigger = getEl('viewport-dropdown-trigger');
      if (vpMenu) vpMenu.style.display = 'none';
      if (vpTrigger) vpTrigger.setAttribute('aria-expanded', 'false');
    }
  }

  function wirePopovers(): void {
    for (let i = 0; i < POPOVER_PAIRS.length; i++) {
      const pair = POPOVER_PAIRS[i];
      const trigger = getEl(pair.triggerId);
      const menu = getEl(pair.menuId);
      if (!trigger || !menu) continue;
      trigger.addEventListener('click', function (ev) {
        ev.stopPropagation();
        const willOpen = menu.hidden;
        closeAllPopovers(willOpen ? pair.menuId : undefined);
        menu.hidden = !willOpen;
        trigger.setAttribute('aria-expanded', willOpen ? 'true' : 'false');
        if (willOpen) syncPrefsMenuLabels();
      });
      menu.addEventListener('click', function (ev) {
        ev.stopPropagation();
      });
    }

    document.addEventListener('click', function () {
      closeAllPopovers();
    });
    document.addEventListener('keydown', function (ev) {
      if (ev.key === 'Escape') {
        closeAllPopovers();
      }
    });
  }

  function syncPrefsMenuLabels(): void {
    const pairs = [
      { sourceId: 'btn-toggle-guides', labelId: 'state-rulers' },
      { sourceId: 'btn-toggle-grid', labelId: 'state-grid' },
      { sourceId: 'btn-snap-object', labelId: 'state-snap-obj' },
      { sourceId: 'btn-snap-pixel', labelId: 'state-snap-pixel' },
      { sourceId: 'btn-branching', labelId: 'state-branching' },
    ];
    for (let i = 0; i < pairs.length; i++) {
      const src = getEl(pairs[i].sourceId);
      const lbl = getEl(pairs[i].labelId);
      if (src && lbl) {
        const isOn = src.classList.contains('active');
        lbl.textContent = isOn ? 'On' : 'Off';
        lbl.className = 'popover-meta ' + (isOn ? 'is-on' : '');
      }
    }
  }

  function renderMcpPanel(): void {
    const feed = getEl('mcp-activity-list');
    const badge = getEl('rail-mcp-badge');
    const connBadge = getEl('mcp-connection-badge');
    const count = state.agentActivity.length;
    if (badge) {
      if (count > 0) {
        badge.textContent = String(count);
        badge.hidden = false;
      } else {
        badge.hidden = true;
      }
    }
    if (connBadge) {
      const isConn = state.connectionState === 'connected';
      connBadge.textContent = isConn ? 'WS Online' : (state.connectionState === 'connecting' ? 'Connecting' : 'Standby');
      connBadge.className = 'badge-chip ' + (isConn ? 'badge-chip--pass' : 'badge-chip--stale');
    }
    if (!feed) return;
    if (count === 0) {
      feed.innerHTML =
        '<div class="mcp-empty-note">Listening for MCP client tool calls &amp; AST transactions over Glide Bridge.<br><br>Install in Claude / Cursor / Codex via <span class="px-mono">glide mcp</span>.</div>';
      return;
    }
    let html = '';
    for (let i = 0; i < state.agentActivity.length; i++) {
      const item = state.agentActivity[i];
      html += '<div class="mcp-card">';
      html += '<div class="card-top-row"><span class="badge-chip badge-chip--mcp">' + esc(item.actor) + '</span><span class="popover-meta">' + esc(item.time) + '</span></div>';
      html += '<div style="font-size:11.5px;font-weight:500;color:var(--ink-1);">' + esc(item.action) + '</div>';
      if (item.detail) {
        html += '<div class="card-sub-row"><span>' + esc(item.detail) + '</span></div>';
      }
      html += '</div>';
    }
    feed.innerHTML = html;
  }

  function recordAgentActivity(actor: string, action: string, detail?: string): void {
    const now = new Date();
    const hh = String(now.getHours()).padStart(2, '0');
    const mm = String(now.getMinutes()).padStart(2, '0');
    const ss = String(now.getSeconds()).padStart(2, '0');
    state.agentActivity.unshift({
      time: hh + ':' + mm + ':' + ss,
      actor: actor || 'AST',
      action: action || 'Update',
      detail: detail || '',
    });
    if (state.agentActivity.length > 25) state.agentActivity.length = 25;
    renderMcpPanel();
  }

  function syncRailButtons(): void {
    const buttons = document.querySelectorAll('.left-rail .rail-btn[data-rail]');
    for (let i = 0; i < buttons.length; i++) {
      const btn = buttons[i] as HTMLElement;
      const isActive = btn.getAttribute('data-rail') === state.activeRail;
      btn.classList.toggle('is-active', isActive);
      btn.setAttribute('aria-pressed', isActive ? 'true' : 'false');
    }
  }

  function showLeftDrawerIfCollapsed(): void {
    const leftSidebar = getEl('glide-layers');
    const btnLeft = getEl('toggle-left-sidebar');
    if (leftSidebar && leftSidebar.classList.contains('collapsed')) {
      leftSidebar.classList.remove('collapsed');
      if (btnLeft) btnLeft.classList.add('active');
    }
  }

  function setRailMode(mode: string, fromLegacy?: boolean): void {
    if (fromLegacy && suppressLegacyRailSync) return;
    const next = mode || 'layers';
    state.activeRail = next;
    syncRailButtons();
    if (!fromLegacy) {
      showLeftDrawerIfCollapsed();
    }

    const pagesPanel = getEl('glide-pages-panel');
    const mcpPanel = getEl('glide-mcp-panel');
    const historyEl = getEl('glide-history');
    const assetsEl = getEl('glide-assets');

    if (pagesPanel) pagesPanel.style.display = next === 'pages' ? 'flex' : 'none';
    if (mcpPanel) mcpPanel.style.display = next === 'mcp' ? 'flex' : 'none';

    if (!fromLegacy) {
      suppressLegacyRailSync = true;
      try {
        if (next === 'history') {
          if (historyEl && historyEl.style.display !== 'flex') opts.onOpenHistory();
        } else {
          if (historyEl && historyEl.style.display === 'flex') opts.onCloseHistory();
        }
        if (next === 'assets') {
          if (assetsEl && assetsEl.style.display !== 'flex') opts.onOpenAssets();
        } else {
          if (assetsEl && assetsEl.style.display === 'flex') opts.onCloseAssets();
        }
      } finally {
        suppressLegacyRailSync = false;
      }
    }

    if (next === 'mcp') renderMcpPanel();
    if (next === 'layers') {
      const searchWrap = getEl('search-container');
      if (searchWrap) searchWrap.style.display = 'block';
    }
  }

  function wireLeftRail(): void {
    const railButtons = document.querySelectorAll('.left-rail .rail-btn[data-rail]');
    for (let i = 0; i < railButtons.length; i++) {
      const btn = railButtons[i] as HTMLElement;
      if (btn.id === 'btn-toggle-history' || btn.id === 'btn-toggle-assets') continue;
      btn.addEventListener('click', function () {
        const target = btn.getAttribute('data-rail') || 'layers';
        if (target === state.activeRail && target !== 'layers') {
          setRailMode('layers');
        } else {
          setRailMode(target);
        }
      });
    }
    const pagesBack = getEl('btn-pages-back');
    if (pagesBack) pagesBack.addEventListener('click', function () { setRailMode('layers'); });
    const mcpBack = getEl('btn-mcp-back');
    if (mcpBack) mcpBack.addEventListener('click', function () { setRailMode('layers'); });
  }

  function applyTheme(theme: 'dark' | 'light', save?: boolean): void {
    state.theme = theme === 'light' ? 'light' : 'dark';
    document.documentElement.setAttribute('data-theme', state.theme);
    const btn = getEl('btn-theme-toggle');
    if (btn) {
      const icoName = state.theme === 'dark' ? 'moon' : 'sun';
      btn.innerHTML = opts.pixelIcons.render(icoName, 16);
      btn.title = state.theme === 'dark'
        ? 'Carbon Obsidian Dark (click for Daylight Ash Light)'
        : 'Daylight Ash Light (click for Carbon Obsidian Dark)';
      btn.setAttribute('aria-pressed', state.theme === 'light' ? 'true' : 'false');
    }
    if (save) {
      try { localStorage.setItem('glide_editor_theme', state.theme); } catch (_) {}
    }
  }

  function wireTheme(): void {
    let saved: 'dark' | 'light' = 'dark';
    try {
      const raw = localStorage.getItem('glide_editor_theme');
      if (raw === 'light') saved = 'light';
    } catch (_) {}
    applyTheme(saved, false);
    const btn = getEl('btn-theme-toggle');
    if (btn) {
      btn.addEventListener('click', function () {
        applyTheme(state.theme === 'dark' ? 'light' : 'dark', true);
      });
    }
  }

  function wireTopbarControls(): void {
    const vpBtns = document.querySelectorAll('.topbar [data-vp]');
    for (let i = 0; i < vpBtns.length; i++) {
      const btn = vpBtns[i] as HTMLElement;
      btn.addEventListener('click', function () {
        const w = parseInt(btn.getAttribute('data-vp') || '', 10);
        if (Number.isFinite(w) && w > 0) opts.onViewportPreset(w);
      });
    }

    const rowMap = [
      { rowId: 'toggle-rulers-row', targetId: 'btn-toggle-guides' },
      { rowId: 'toggle-grid-row', targetId: 'btn-toggle-grid' },
      { rowId: 'toggle-snap-obj-row', targetId: 'btn-snap-object' },
      { rowId: 'toggle-snap-pixel-row', targetId: 'btn-snap-pixel' },
      { rowId: 'toggle-branching-row', targetId: 'btn-branching' },
    ];
    for (let i = 0; i < rowMap.length; i++) {
      const item = rowMap[i];
      const row = getEl(item.rowId);
      if (!row) continue;
      row.addEventListener('click', function () {
        const target = getEl(item.targetId);
        if (target) target.click();
        syncPrefsMenuLabels();
      });
    }

    const btnNewBranch = getEl('btn-menu-new-branch');
    if (btnNewBranch) {
      btnNewBranch.addEventListener('click', function () {
        closeAllPopovers();
        opts.onOpenBranchModal();
      });
    }
    const btnPublish = getEl('btn-menu-publish-pr');
    if (btnPublish) {
      btnPublish.addEventListener('click', function () {
        closeAllPopovers();
        opts.onOpenPublishModal();
      });
    }
    const btnReload = getEl('btn-port-reload');
    if (btnReload) {
      btnReload.addEventListener('click', function () {
        closeAllPopovers();
        opts.onReloadTarget();
      });
    }
    const btnSearchLayers = getEl('btn-search-layers');
    if (btnSearchLayers) {
      btnSearchLayers.addEventListener('click', function () {
        setRailMode('layers');
        const input = getEl<HTMLInputElement>('layer-search-input');
        if (input) input.focus();
      });
    }
  }

  function setDiffOpen(open: boolean): void {
    state.diffOpen = !!open;
    const drawer = getEl('ast-diff-drawer');
    const toggleBtn = getEl('btn-toggle-diff');
    if (drawer) {
      drawer.hidden = !state.diffOpen;
      drawer.classList.toggle('is-collapsed', !state.diffOpen);
    }
    if (toggleBtn) {
      toggleBtn.classList.toggle('active', state.diffOpen);
      toggleBtn.classList.toggle('is-active', state.diffOpen);
      toggleBtn.setAttribute('aria-pressed', state.diffOpen ? 'true' : 'false');
    }
  }

  function renderDiffState(info: {
    file?: string;
    before?: string;
    after?: string;
    stagedCount?: number;
    description?: string;
    dirtyCount?: number;
  }): void {
    const plusEl = getEl('dock-diff-plus');
    const minusEl = getEl('dock-diff-minus');
    const fileEl = getEl('ast-diff-file');
    const statusEl = getEl('ast-diff-status');
    const bodyEl = getEl('ast-diff-body');
    const dirtyEl = getEl('git-dirty-count');

    const file = info.file || state.currentFile || 'Waiting for source selection...';
    if (fileEl) fileEl.textContent = file;

    if (typeof info.dirtyCount === 'number') {
      state.dirtyCount = info.dirtyCount;
      if (dirtyEl) dirtyEl.textContent = info.dirtyCount + ' modified';
    }

    if (info.before !== undefined && info.after !== undefined && info.before !== info.after) {
      const diff = lineDiff(info.before, info.after);
      if (plusEl) plusEl.textContent = '+' + diff.adds;
      if (minusEl) minusEl.textContent = '-' + diff.dels;
      if (statusEl) {
        statusEl.className = 'badge-chip badge-chip--pass';
        statusEl.textContent = (info.description ? info.description + ' \u00b7 ' : 'Synced \u00b7 ') + '+' + diff.adds + ' -' + diff.dels;
      }
      const rawLines: string[] = [];
      let html = '';
      for (let i = 0; i < diff.lines.length; i++) {
        const entry = diff.lines[i];
        const sig = entry.type === 'add' ? '+' : (entry.type === 'del' ? '-' : ' ');
        const cls = entry.type === 'add' ? 'diff-line--add' : (entry.type === 'del' ? 'diff-line--del' : 'diff-line--ctx');
        rawLines.push(sig + ' ' + entry.text);
        html += '<div class="diff-line ' + cls + '"><span class="diff-ln">' + entry.line + '</span><span class="diff-sig">' + sig + '</span><span>' + esc(entry.text || ' ') + '</span></div>';
      }
      state.latestDiffText = '--- a/' + file + '\n+++ b/' + file + '\n' + rawLines.join('\n');
      if (bodyEl) bodyEl.innerHTML = html;
      return;
    }

    const staged = info.stagedCount || 0;
    if (plusEl) plusEl.textContent = staged > 0 ? '~' + staged : '+0';
    if (minusEl) minusEl.textContent = '-0';
    if (statusEl) {
      statusEl.className = 'badge-chip ' + (staged > 0 ? 'badge-chip--stale' : 'badge-chip--pass');
      statusEl.textContent = staged > 0
        ? ('Staged \u00b7 ' + staged + ' pending write' + (staged === 1 ? '' : 's'))
        : 'Watching \u00b7 clean';
    }
    state.latestDiffText = '';
    if (bodyEl) {
      bodyEl.innerHTML = staged > 0
        ? '<div class="diff-line diff-line--ctx"><span class="diff-ln">--</span><span class="diff-sig">~</span><span>' + staged + ' edit' + (staged === 1 ? '' : 's') + ' buffered in Staged mode. Click Apply Changes or switch to Instant to write and inspect the AST diff.</span></div>'
        : '<div class="diff-line diff-line--ctx"><span class="diff-ln">1</span><span class="diff-sig"> </span><span>Select or edit any element to inspect live source diffs written to disk.</span></div>';
    }
  }

  function wireDiffDrawer(): void {
    const toggleBtn = getEl('btn-toggle-diff');
    if (toggleBtn) {
      toggleBtn.addEventListener('click', function () {
        setDiffOpen(!state.diffOpen);
      });
    }
    const closeBtn = getEl('btn-close-diff');
    if (closeBtn) {
      closeBtn.addEventListener('click', function () {
        setDiffOpen(false);
      });
    }
    const undoBtn = getEl('btn-undo-diff');
    if (undoBtn) {
      undoBtn.addEventListener('click', function () {
        opts.onUndoLast();
      });
    }
    const copyBtn = getEl('btn-copy-diff');
    if (copyBtn) {
      copyBtn.addEventListener('click', function () {
        if (!state.latestDiffText) {
          opts.showToast('info', 'No committed AST diff to copy yet.');
          return;
        }
        if (navigator.clipboard && navigator.clipboard.writeText) {
          navigator.clipboard.writeText(state.latestDiffText)
            .then(function () { opts.showToast('success', 'Copied AST diff to clipboard'); })
            .catch(function () { opts.showToast('error', 'Could not copy diff to clipboard'); });
        }
      });
    }
    document.addEventListener('keydown', function (ev) {
      if (ev.ctrlKey || ev.metaKey || ev.altKey) return;
      if (ev.key !== 'd' && ev.key !== 'D') return;
      const target = ev.target as HTMLElement | null;
      if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.tagName === 'SELECT' || target.isContentEditable)) return;
      ev.preventDefault();
      setDiffOpen(!state.diffOpen);
    });
    renderDiffState({});
    setDiffOpen(true);
  }

  function syncConnection(connState: string, urlValue?: string): void {
    state.connectionState = connState || 'disconnected';
    const portDot = getEl('header-port-dot');
    const portLabel = getEl('header-port-label');
    const statusChip = getEl('port-menu-status');
    const hostEl = getEl('port-menu-host');
    const astDot = getEl('status-ast-dot');
    const astLabel = getEl('status-ast-label');

    let parsedPort = '5173';
    let parsedHost = urlValue || 'http://localhost:5173';
    try {
      const parsed = new URL(parsedHost, window.location.href);
      parsedPort = parsed.port || (parsed.protocol === 'https:' ? '443' : '80');
      parsedHost = parsed.host;
    } catch (_) {}

    if (portLabel) portLabel.textContent = parsedPort;
    if (hostEl) hostEl.textContent = parsedHost;
    if (portDot) {
      portDot.className = 'px-dot ' + (connState === 'connected' ? 'px-dot--pass' : (connState === 'connecting' ? 'px-dot--staged' : 'px-dot--warn'));
    }
    if (statusChip) {
      statusChip.textContent = connState === 'connected' ? 'Connected' : (connState === 'connecting' ? 'Connecting' : 'Disconnected');
      statusChip.className = 'badge-chip ' + (connState === 'connected' ? 'badge-chip--pass' : 'badge-chip--stale');
    }
    if (astDot) {
      astDot.className = 'px-dot ' + (connState === 'connected' ? 'px-dot--pass' : (connState === 'connecting' ? 'px-dot--staged' : 'px-dot--warn'));
    }
    if (astLabel) {
      astLabel.textContent = connState === 'connected' ? 'AST Ready' : (connState === 'connecting' ? 'Connecting' : 'Offline');
    }
    renderMcpPanel();
  }

  function syncFileAndBranch(filePath?: string, branchName?: string): void {
    if (filePath !== undefined) state.currentFile = filePath;
    if (branchName !== undefined && branchName) state.currentBranch = branchName;
    const shortName = formatShortFile(state.currentFile);
    const chromeFile = getEl('artboard-chrome-file');
    const menuFile = getEl('menu-branch-file');
    const menuBranch = getEl('menu-branch-name');
    const statusRef = getEl('status-source-ref');
    if (chromeFile) chromeFile.textContent = shortName;
    if (menuFile) menuFile.textContent = state.currentFile || shortName;
    if (menuBranch) menuBranch.textContent = state.currentBranch;
    if (statusRef && state.currentFile) statusRef.textContent = state.currentFile;
  }

  function syncViewport(width: number, height: number | string): void {
    const dimLabel = getEl('artboard-chrome-dim');
    const wNum = Math.round(Number(width) || 1440);
    const hText = height && Number(height) > 0 ? String(Math.round(Number(height))) : 'auto';
    if (dimLabel) dimLabel.textContent = wNum + ' \u00d7 ' + hText;
    const vpBtns = document.querySelectorAll('.topbar [data-vp]');
    for (let i = 0; i < vpBtns.length; i++) {
      const btn = vpBtns[i] as HTMLElement;
      const v = parseInt(btn.getAttribute('data-vp') || '', 10);
      btn.classList.toggle('is-active', v === wNum);
    }
  }

  function syncRoutes(routes: Array<{ path: string; file: string; dynamic?: boolean }>, activeUrl?: string): void {
    state.routes = Array.isArray(routes) ? routes : [];
    const routeListEl = getEl('route-menu-list');
    const routeCountEl = getEl('route-menu-count');
    const routeLabel = getEl('header-route-label');
    const liveRouteLabel = getEl('live-preview-route');

    let currentPath = '/';
    try {
      if (activeUrl) currentPath = new URL(activeUrl, window.location.href).pathname || '/';
    } catch (_) {}

    if (routeLabel) routeLabel.textContent = currentPath;
    if (liveRouteLabel) liveRouteLabel.textContent = currentPath;
    if (routeCountEl) routeCountEl.textContent = state.routes.length + ' route' + (state.routes.length === 1 ? '' : 's');

    if (!routeListEl) return;
    if (state.routes.length === 0) {
      routeListEl.innerHTML = '<div class="popover-meta" style="padding:6px 8px;">Single-page / Vite SPA (' + esc(currentPath) + ')</div>';
      return;
    }
    let html = '';
    for (let i = 0; i < state.routes.length; i++) {
      const r = state.routes[i];
      const active = r.path === currentPath;
      html += '<button type="button" class="popover-row' + (active ? ' is-selected' : '') + '" data-route-path="' + esc(r.path) + '"' + (r.dynamic ? ' disabled' : '') + '>';
      html += '<span class="popover-row-label px-mono">' + esc(r.path) + '</span>';
      html += '<span class="popover-meta">' + esc(formatShortFile(r.file)) + '</span>';
      html += '</button>';
    }
    routeListEl.innerHTML = html;
    const rows = routeListEl.querySelectorAll('[data-route-path]');
    for (let i = 0; i < rows.length; i++) {
      const row = rows[i] as HTMLElement;
      row.addEventListener('click', function () {
        const path = row.getAttribute('data-route-path');
        closeAllPopovers();
        if (path) opts.onRouteSelect(path);
      });
    }
  }

  function syncStagedCount(count: number): void {
    const pill = getEl('staged-count-pill');
    if (pill) {
      if (count > 0) {
        pill.textContent = String(count);
        pill.hidden = false;
      } else {
        pill.hidden = true;
      }
    }
  }

  function syncHistoryDiff(stack: Array<{ file?: string; description?: string; actor?: string; diffs?: Array<{ file: string; before: string; after: string }> }>, currentIndex: number, stagedCount: number): void {
    const histDot = getEl('rail-history-dot');
    const hasStack = Array.isArray(stack) && stack.length > 0 && currentIndex >= 0;
    const dirtyCount = Array.isArray(stack) ? stack.filter(({ actor }) => actor !== 'external').length : 0;
    if (histDot) histDot.hidden = !hasStack;

    if (hasStack) {
      const entry = stack[currentIndex];
      const firstDiff = entry && Array.isArray(entry.diffs) ? entry.diffs[0] : null;
      if (firstDiff) {
        renderDiffState({
          file: firstDiff.file || state.currentFile,
          before: firstDiff.before,
          after: firstDiff.after,
          stagedCount: stagedCount,
          description: entry.description || 'AST edit',
          dirtyCount,
        });
        return;
      }
    }
    renderDiffState({
      file: state.currentFile,
      stagedCount: stagedCount,
      dirtyCount,
    });
  }

  function init(): void {
    wirePopovers();
    wireLeftRail();
    wireTheme();
    wireTopbarControls();
    wireDiffDrawer();
  }

  return {
    init,
    setRailMode,
    setDiffOpen,
    closePopovers: closeAllPopovers,
    syncConnection,
    syncFileAndBranch,
    syncViewport,
    syncRoutes,
    syncStagedCount,
    syncHistoryDiff,
    syncPrefsMenuLabels,
    recordAgentActivity,
    applyTheme,
  };
}
