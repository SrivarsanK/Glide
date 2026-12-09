/**
 * Footer Release Changelog + server-backed multi-release npm updater UI.
 * Self-contained (no imports, no template literals, no escapeHtml declaration)
 * so editor-html.ts embeds it cleanly via createUpdateUI.toString().
 */
export function createUpdateUI(opts: {
  token: string;
  escapeHtml: (str: string) => string;
  showToast: (kind: string, message: string) => void;
  pixelIcons: { render: (name: string, size?: number, extraClass?: string) => string; hydrate: (root?: ParentNode | null) => void };
}) {
  const esc = opts.escapeHtml;
  const backtick = String.fromCharCode(96);
  const inlineCodeRe = new RegExp(backtick + '([^' + backtick + ']+)' + backtick, 'g');

  function formatInlineCode(text: string): string {
    return esc(text || '').replace(inlineCodeRe, '<code>$1</code>');
  }

  interface ChangelogEntry {
    title: string;
    detail: string;
  }
  interface ChangelogGroup {
    kind: string;
    items: ChangelogEntry[];
  }
  interface ReleaseRecord {
    version: string;
    date: string;
    latest: boolean;
    summary?: string;
    sections: ChangelogGroup[];
  }

  const state = {
    currentVersion: '0.0.0',
    latestVersion: '0.0.0',
    releases: [] as ReleaseRecord[],
    pendingReleases: [] as ReleaseRecord[],
    updateStatus: 'idle' as 'idle' | 'checking' | 'available' | 'updating' | 'up-to-date' | 'offline',
    installCommand: 'npm install -D @srivarsank/glide@latest',
    changelogFilter: 'all',
    changelogSeen: false,
    promptDismissed: false,
    updateLogLines: [] as string[],
    lastError: '',
  };

  function getEl<T extends HTMLElement>(id: string): T | null {
    return document.getElementById(id) as T | null;
  }

  function formatBullets(items: ChangelogEntry[]): string {
    return items.map(function (it) {
      if (it.title) {
        return '<li class="cl-item"><strong>' + formatInlineCode(it.title) + '</strong>: ' + formatInlineCode(it.detail) + '</li>';
      }
      return '<li class="cl-item">' + formatInlineCode(it.detail) + '</li>';
    }).join('');
  }

  function renderVersionHeaders(): void {
    const btnVer = getEl('changelog-btn-version');
    const latestPill = getEl('changelog-latest-pill');
    const label = state.currentVersion && state.currentVersion !== '0.0.0'
      ? 'v' + state.currentVersion
      : 'Changelog';
    if (btnVer) btnVer.textContent = state.currentVersion && state.currentVersion !== '0.0.0' ? label : '';
    if (latestPill) {
      const topVer = state.releases[0]?.version || state.currentVersion;
      latestPill.textContent = topVer && topVer !== '0.0.0' ? 'v' + topVer + ' \u00b7 Latest' : 'Releases';
    }
  }

  function renderChangelog(): void {
    const body = getEl('changelog-body');
    if (!body) return;
    const filter = state.changelogFilter;
    const filterButtons = document.querySelectorAll('[data-cl-filter]');
    for (let i = 0; i < filterButtons.length; i++) {
      const btn = filterButtons[i] as HTMLElement;
      btn.classList.toggle('is-active', btn.getAttribute('data-cl-filter') === filter);
    }

    const filtered: ReleaseRecord[] = [];
    for (let i = 0; i < state.releases.length; i++) {
      const rel = state.releases[i];
      const sections = rel.sections.filter(function (sec) {
        return filter === 'all' || sec.kind === filter;
      });
      if (sections.length > 0) {
        filtered.push({
          version: rel.version,
          date: rel.date,
          latest: rel.latest,
          sections: sections,
        });
      }
    }

    if (!filtered.length) {
      body.innerHTML = '<div class="cl-empty">No changelog entries match "' + esc(filter) + '".</div>';
      return;
    }

    body.innerHTML = filtered.map(function (rel) {
      const sectionsHtml = rel.sections.map(function (sec) {
        const badgeClass = 'badge-chip--' + sec.kind.toLowerCase().replace(/[^a-z0-9-]/g, '');
        return '<div class="cl-group">' +
          '<div class="cl-group-head"><span class="badge-chip ' + badgeClass + '">' + esc(sec.kind) + '</span></div>' +
          '<ul class="cl-list">' + formatBullets(sec.items) + '</ul>' +
        '</div>';
      }).join('');

      return '<article class="cl-release">' +
        '<div class="cl-release-head">' +
          '<div class="cl-release-title">' +
            '<span class="cl-version">v' + esc(rel.version) + '</span>' +
            (rel.latest ? '<span class="badge-chip badge-chip--pass">Latest</span>' : '') +
          '</div>' +
          '<span class="cl-date">' + esc(rel.date) + '</span>' +
        '</div>' +
        sectionsHtml +
      '</article>';
    }).join('');
  }

  function renderUpdateButton(): void {
    const btn = getEl('btn-update');
    const lbl = getEl('update-btn-label');
    const ico = getEl('update-btn-ico');
    const dot = getEl('update-avail-dot');
    if (!btn || !lbl || !ico || !dot) return;

    const s = state.updateStatus;
    const count = state.pendingReleases.length;
    btn.classList.toggle('is-available', s === 'available');
    btn.classList.toggle('is-checking', s === 'checking');
    btn.classList.toggle('is-updating', s === 'updating');
    btn.setAttribute('aria-busy', String(s === 'checking' || s === 'updating'));
    dot.hidden = s !== 'available';

    const iconName = s === 'up-to-date' ? 'check' : 'update';
    const colorCls = (s === 'available' || s === 'up-to-date') ? 'is-color' : '';
    ico.innerHTML = opts.pixelIcons.render(iconName, 12, colorCls);

    if (s === 'checking') lbl.textContent = 'Checking\u2026';
    else if (s === 'available') {
      lbl.textContent = count > 1
        ? 'Update v' + state.latestVersion + ' (' + count + ')'
        : 'Update v' + state.latestVersion;
    } else if (s === 'updating') lbl.textContent = 'Updating\u2026';
    else if (s === 'up-to-date') lbl.textContent = 'Up to date';
    else if (s === 'offline') lbl.textContent = 'Update offline';
    else lbl.textContent = 'Check updates';
  }

  function renderUpdatePrompt(): void {
    const prompt = getEl('update-prompt');
    const dialog = getEl<HTMLDialogElement>('update-dialog');
    if (!prompt) return;
    const pending = state.pendingReleases;
    const shouldShow = state.updateStatus === 'available' &&
      pending.length > 0 &&
      !state.promptDismissed &&
      !(dialog && dialog.open);
    prompt.hidden = !shouldShow;
    if (!shouldShow) return;

    const pill = getEl('prompt-missed-pill');
    const verLine = getEl('prompt-ver-line');
    const preview = getEl('prompt-changes-preview');
    if (pill) pill.textContent = pending.length === 1 ? '1 update' : pending.length + ' updates';
    if (verLine) verLine.textContent = '@srivarsank/glide v' + state.currentVersion + ' -> v' + state.latestVersion + ' (npm latest)';
    if (preview) {
      preview.innerHTML = pending.slice().reverse().map(function (rel) {
        return '<li class="update-prompt-item">' +
          '<span class="update-prompt-item-ver">v' + esc(rel.version) + '</span>' +
          '<span>' + formatInlineCode(rel.summary || 'Release notes included.') + '</span>' +
        '</li>';
      }).join('');
    }
  }

  function renderUpdateDialog(): void {
    const pending = state.pendingReleases;
    const upToDate = state.updateStatus === 'up-to-date' || (state.updateStatus !== 'offline' && pending.length === 0 && state.currentVersion !== '0.0.0');
    const offline = state.updateStatus === 'offline';

    const pill = getEl('update-version-pill');
    const curVerEl = getEl('upd-cur-ver');
    const latVerEl = getEl('upd-lat-ver');
    const cmdEl = getEl('upd-cli-cmd');
    const pathEl = getEl('update-version-path');
    const missedHead = getEl('update-missed-heading');
    const missedRange = getEl('update-missed-range');
    const listEl = getEl('update-releases-list');
    const logEl = getEl('update-log');
    const runBtn = getEl<HTMLButtonElement>('btn-run-update');
    const recheckBtn = getEl<HTMLButtonElement>('btn-recheck-update');

    if (pill) {
      pill.textContent = offline
        ? 'Registry unreachable'
        : upToDate
          ? 'v' + state.currentVersion + ' \u00b7 Latest'
          : 'v' + state.currentVersion + ' -> v' + state.latestVersion + ' (' + pending.length + ' missed)';
    }
    if (curVerEl) curVerEl.textContent = 'v' + state.currentVersion;
    if (latVerEl) latVerEl.textContent = offline ? 'Offline' : 'v' + state.latestVersion;
    if (cmdEl) {
      cmdEl.textContent = upToDate
        ? '@srivarsank/glide@' + state.currentVersion + ' installed'
        : state.installCommand;
    }

    if (pathEl) {
      if (offline) {
        pathEl.innerHTML = '<span class="update-path-label">Status</span>' +
          '<span class="ver-chip ver-chip--installed">' + esc(state.lastError || 'Cannot reach registry.npmjs.org') + '</span>';
      } else if (upToDate) {
        pathEl.innerHTML = '<span class="update-path-label">Status</span>' +
          '<span class="ver-chip ver-chip--latest">v' + esc(state.currentVersion) + ' (synced with npm latest)</span>';
      } else {
        const chips = [
          '<span class="update-path-label">Path</span>',
          '<span class="ver-chip ver-chip--installed">v' + esc(state.currentVersion) + '</span>',
        ];
        for (let i = 0; i < pending.length; i++) {
          const isLast = i === pending.length - 1;
          chips.push('<span class="update-path-arrow">-&gt;</span>');
          chips.push('<span class="ver-chip ' + (isLast ? 'ver-chip--latest' : 'ver-chip--missed') + '">v' + esc(pending[i].version) + '</span>');
        }
        pathEl.innerHTML = chips.join('');
      }
    }

    if (missedHead && missedRange && listEl) {
      if (offline) {
        missedHead.textContent = 'Registry check offline';
        missedRange.textContent = 'v' + state.currentVersion;
        listEl.innerHTML = '<div class="cl-empty">Unable to reach npm registry right now. Retry when online or run CLI command above.</div>';
      } else if (upToDate) {
        missedHead.textContent = 'All npm updates applied';
        missedRange.textContent = 'v' + state.currentVersion;
        listEl.innerHTML = '';
      } else {
        missedHead.textContent = pending.length === 1
          ? '1 update to apply'
          : pending.length + ' missed updates to apply';
        missedRange.textContent = 'v' + pending[0].version + ' .. v' + pending[pending.length - 1].version;
        listEl.innerHTML = pending.map(function (rel, idx) {
          const isLatest = rel.version === state.latestVersion;
          const sectionsHtml = rel.sections.map(function (sec) {
            const badgeClass = 'badge-chip--' + sec.kind.toLowerCase().replace(/[^a-z0-9-]/g, '');
            return '<div class="cl-group">' +
              '<div class="cl-group-head"><span class="badge-chip ' + badgeClass + '">' + esc(sec.kind) + '</span></div>' +
              '<ul class="cl-list">' + formatBullets(sec.items) + '</ul>' +
            '</div>';
          }).join('');
          return '<article class="update-release-card' + (isLatest ? ' is-latest' : '') + '" data-release-ver="' + esc(rel.version) + '">' +
            '<div class="update-release-head">' +
              '<div class="update-release-title">' +
                '<span class="cl-version">v' + esc(rel.version) + '</span>' +
                '<span class="badge-chip ' + (isLatest ? 'badge-chip--pass' : 'badge-chip--fixed') + '">' + (isLatest ? 'npm latest' : 'Missed #' + (idx + 1)) + '</span>' +
              '</div>' +
              '<span class="cl-date">' + esc(rel.date ? rel.date + ' \u00b7 ' : '') + 'Step ' + (idx + 1) + ' of ' + pending.length + '</span>' +
            '</div>' +
            (rel.summary ? '<p class="update-release-summary">' + formatInlineCode(rel.summary) + '</p>' : '') +
            sectionsHtml +
          '</article>';
        }).join('');
      }
    }

    if (logEl) {
      logEl.hidden = state.updateLogLines.length === 0;
      logEl.innerHTML = state.updateLogLines.map(function (line) {
        return '<div class="update-log-line"><span class="update-log-prefix">&gt;</span><span>' + esc(line) + '</span></div>';
      }).join('');
    }

    if (runBtn) {
      runBtn.disabled = state.updateStatus === 'updating' || upToDate || offline;
      runBtn.textContent = state.updateStatus === 'updating'
        ? 'Updating\u2026'
        : upToDate
          ? 'Installed'
          : 'Update to v' + (state.latestVersion || 'latest');
    }
    if (recheckBtn) {
      recheckBtn.disabled = state.updateStatus === 'checking' || state.updateStatus === 'updating';
    }
  }

  function loadChangelog(): void {
    fetch('/__glide/changelog', { cache: 'no-store' })
      .then(function (res) { return res.ok ? res.json() : null; })
      .then(function (data) {
        if (!data) return;
        if (typeof data.currentVersion === 'string' && data.currentVersion) {
          state.currentVersion = data.currentVersion;
          if (state.latestVersion === '0.0.0') state.latestVersion = data.currentVersion;
        }
        if (Array.isArray(data.releases)) state.releases = data.releases;
        renderVersionHeaders();
        const clDialog = getEl<HTMLDialogElement>('changelog-dialog');
        if (clDialog && clDialog.open) renderChangelog();
      })
      .catch(function () { /* Keep shell responsive offline */ });
  }

  function checkForUpdates(checkOpts?: { silent?: boolean }): void {
    if (state.updateStatus === 'checking' || state.updateStatus === 'updating') return;
    const silent = Boolean(checkOpts && checkOpts.silent);
    state.updateStatus = 'checking';
    state.lastError = '';
    renderUpdateButton();
    renderUpdatePrompt();
    const dialog = getEl<HTMLDialogElement>('update-dialog');
    if (dialog && dialog.open) renderUpdateDialog();

    fetch('/__glide/update-check', {
      method: 'GET',
      cache: 'no-store',
      headers: { 'X-Glide-Token': opts.token },
    })
      .then(function (res) { return res.json(); })
      .then(function (data) {
        if (data && typeof data.currentVersion === 'string') state.currentVersion = data.currentVersion;
        if (data && typeof data.latestVersion === 'string') state.latestVersion = data.latestVersion;
        if (data && typeof data.installCommand === 'string') state.installCommand = data.installCommand;
        state.pendingReleases = Array.isArray(data && data.pendingReleases) ? data.pendingReleases : [];
        state.lastError = data && data.error ? String(data.error) : '';

        if (data && data.ok) {
          state.updateStatus = state.pendingReleases.length > 0 ? 'available' : 'up-to-date';
          if (!silent) state.promptDismissed = false;
        } else {
          state.updateStatus = 'offline';
        }
        renderVersionHeaders();
        renderUpdateButton();
        renderUpdatePrompt();
        if (dialog && dialog.open) renderUpdateDialog();

        if (!silent) {
          if (state.updateStatus === 'available') {
            if (!(dialog && dialog.open)) {
              opts.showToast('info', 'npm latest v' + state.latestVersion + ' ready (' + state.pendingReleases.length + ' updates)');
            }
          } else if (state.updateStatus === 'up-to-date') {
            opts.showToast('success', '@srivarsank/glide v' + state.currentVersion + ' matches npm latest');
          } else {
            opts.showToast('error', state.lastError || 'Unable to reach registry.npmjs.org');
          }
        }
      })
      .catch(function (err) {
        state.updateStatus = 'offline';
        state.lastError = err && err.message ? err.message : 'Unable to reach registry.npmjs.org';
        renderUpdateButton();
        renderUpdatePrompt();
        if (dialog && dialog.open) renderUpdateDialog();
        if (!silent) opts.showToast('error', state.lastError);
      });
  }

  function runInstall(): void {
    if (state.updateStatus === 'updating' || !state.pendingReleases.length) return;
    const applied = state.pendingReleases.slice();
    state.updateStatus = 'updating';
    state.updateLogLines = ['Running: ' + state.installCommand + ' \u2026'];
    renderUpdateButton();
    renderUpdatePrompt();
    renderUpdateDialog();

    fetch('/__glide/update-install', {
      method: 'POST',
      cache: 'no-store',
      headers: { 'X-Glide-Token': opts.token },
    })
      .then(function (res) {
        return res.json().then(function (data) { return { ok: res.ok, data: data }; });
      })
      .then(function (result) {
        const data = result.data || {};
        state.updateLogLines = Array.isArray(data.logs) ? data.logs : [];
        if (result.ok && data.ok) {
          const targetVer = String(data.targetVersion || state.latestVersion);
          state.currentVersion = targetVer;
          state.latestVersion = targetVer;
          state.pendingReleases = [];
          state.updateStatus = 'up-to-date';
          state.promptDismissed = true;

          for (let i = 0; i < state.releases.length; i++) state.releases[i].latest = false;
          for (let i = 0; i < applied.length; i++) {
            const rel = applied[i];
            if (!state.releases.some(function (r) { return r.version === rel.version; })) {
              state.releases.unshift({
                version: rel.version,
                date: rel.date,
                latest: rel.version === targetVer,
                sections: rel.sections,
              });
            }
          }
          renderVersionHeaders();
          opts.showToast('success', 'Installed @srivarsank/glide@' + targetVer + '. Restart dev server to load changes.');
        } else {
          state.updateStatus = state.pendingReleases.length ? 'available' : 'offline';
          opts.showToast('error', data.error || 'Package update failed.');
        }
        renderUpdateButton();
        renderUpdatePrompt();
        renderUpdateDialog();
      })
      .catch(function (err) {
        state.updateStatus = state.pendingReleases.length ? 'available' : 'offline';
        const msg = err && err.message ? err.message : 'Package update failed.';
        state.updateLogLines.push('Error: ' + msg);
        renderUpdateButton();
        renderUpdatePrompt();
        renderUpdateDialog();
        opts.showToast('error', msg);
      });
  }

  function init(): void {
    const changelogDialog = getEl<HTMLDialogElement>('changelog-dialog');
    const updateDialog = getEl<HTMLDialogElement>('update-dialog');
    const updatePrompt = getEl('update-prompt');

    if (changelogDialog) opts.pixelIcons.hydrate(changelogDialog);
    if (updateDialog) opts.pixelIcons.hydrate(updateDialog);
    if (updatePrompt) opts.pixelIcons.hydrate(updatePrompt);

    const btnChangelog = getEl('btn-changelog');
    const btnCloseChangelog = getEl('btn-close-changelog');
    if (btnChangelog && changelogDialog) {
      btnChangelog.addEventListener('click', function () {
        state.changelogSeen = true;
        const dot = getEl('changelog-unread-dot');
        if (dot) dot.hidden = true;
        renderVersionHeaders();
        renderChangelog();
        changelogDialog.showModal();
      });
    }
    if (btnCloseChangelog && changelogDialog) {
      btnCloseChangelog.addEventListener('click', function () { changelogDialog.close(); });
    }
    if (changelogDialog) {
      changelogDialog.addEventListener('click', function (ev) {
        if (ev.target === changelogDialog) changelogDialog.close();
      });
    }

    const filterBar = getEl('changelog-filters');
    if (filterBar) {
      filterBar.addEventListener('click', function (ev) {
        const target = (ev.target as HTMLElement | null)?.closest('[data-cl-filter]') as HTMLElement | null;
        if (!target) return;
        state.changelogFilter = target.getAttribute('data-cl-filter') || 'all';
        renderChangelog();
      });
    }

    const btnUpdate = getEl('btn-update');
    const btnPromptOpen = getEl('btn-prompt-open');
    const btnPromptLater = getEl('btn-prompt-later');
    const btnDismissPrompt = getEl('btn-dismiss-prompt');
    const btnCloseUpdate = getEl('btn-close-update');
    const btnCancelUpdate = getEl('btn-cancel-update');
    const btnRecheckUpdate = getEl('btn-recheck-update');
    const btnRunUpdate = getEl('btn-run-update');

    if (btnUpdate && updateDialog) {
      btnUpdate.addEventListener('click', function () {
        if (state.updateStatus === 'idle') {
          checkForUpdates({ silent: false });
          return;
        }
        renderUpdatePrompt();
        renderUpdateDialog();
        updateDialog.showModal();
        renderUpdatePrompt();
      });
    }
    if (btnPromptOpen && updateDialog) {
      btnPromptOpen.addEventListener('click', function () {
        renderUpdateDialog();
        updateDialog.showModal();
        renderUpdatePrompt();
      });
    }

    function dismissPrompt(): void {
      state.promptDismissed = true;
      renderUpdatePrompt();
    }
    if (btnPromptLater) btnPromptLater.addEventListener('click', dismissPrompt);
    if (btnDismissPrompt) btnDismissPrompt.addEventListener('click', dismissPrompt);
    if (btnCloseUpdate && updateDialog) {
      btnCloseUpdate.addEventListener('click', function () { updateDialog.close(); });
    }
    if (btnCancelUpdate && updateDialog) {
      btnCancelUpdate.addEventListener('click', function () { updateDialog.close(); });
    }
    if (btnRecheckUpdate) {
      btnRecheckUpdate.addEventListener('click', function () { checkForUpdates({ silent: false }); });
    }
    if (btnRunUpdate) {
      btnRunUpdate.addEventListener('click', runInstall);
    }
    if (updateDialog) {
      updateDialog.addEventListener('click', function (ev) {
        if (ev.target === updateDialog) updateDialog.close();
      });
      updateDialog.addEventListener('close', function () {
        renderUpdatePrompt();
      });
    }

    renderVersionHeaders();
    renderUpdateButton();
    loadChangelog();
    setTimeout(function () { checkForUpdates({ silent: true }); }, 900);
  }

  return {
    init,
    loadChangelog,
    checkForUpdates,
    renderChangelog,
    renderUpdateDialog,
    renderUpdatePrompt,
  };
}
