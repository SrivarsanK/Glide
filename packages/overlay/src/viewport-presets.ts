interface ViewportPresetItem {
  id: string;
  name: string;
  width: number;
  height: number;
}

interface ViewportPresetGroup {
  category: string;
  items: ViewportPresetItem[];
}

interface ViewportPresetsDeps {
  defaultWidth: number;
  defaultHeight: number;
  getHomePreview: () => HTMLElement | null;
  getIframeWidth: () => number;
  setIframeWidth: (w: number) => void;
  setIframeHeight: (h: number) => void;
  fitToScreen: () => void;
  closeStudioPopovers: (id: string) => void;
}

/**
 * Browser-injected Figma frame viewport preset dropdown and custom W x H controller.
 * Serialized into the served editor script via `.toString()`, so this module must stay self-contained.
 */
export function createViewportPresets(deps: ViewportPresetsDeps) {
  const viewportPresets: ViewportPresetGroup[] = [
    {
      category: 'Phone',
      items: [
        { id: 'iphone-17', name: 'iPhone 17', width: 402, height: 874 },
        { id: 'iphone-17-pro', name: 'iPhone 17 Pro', width: 402, height: 874 },
        { id: 'iphone-17-pro-max', name: 'iPhone 17 Pro Max', width: 440, height: 956 },
        { id: 'iphone-air', name: 'iPhone Air', width: 420, height: 912 },
        { id: 'iphone-16', name: 'iPhone 16', width: 393, height: 852 },
        { id: 'iphone-16-pro', name: 'iPhone 16 Pro', width: 402, height: 874 },
        { id: 'iphone-16-pro-max', name: 'iPhone 16 Pro Max', width: 440, height: 956 },
        { id: 'iphone-16-plus', name: 'iPhone 16 Plus', width: 430, height: 932 },
        { id: 'iphone-14-15-pro', name: 'iPhone 14 & 15 Pro', width: 393, height: 852 },
        { id: 'iphone-14-15-pro-max', name: 'iPhone 14 & 15 Pro Max', width: 430, height: 932 },
        { id: 'iphone-13-14', name: 'iPhone 13 & 14', width: 390, height: 844 },
        { id: 'iphone-14-plus', name: 'iPhone 14 Plus', width: 428, height: 926 },
        { id: 'iphone-13-mini', name: 'iPhone 13 mini', width: 375, height: 812 },
        { id: 'iphone-se', name: 'iPhone SE', width: 320, height: 568 },
        { id: 'iphone-se-3', name: 'iPhone SE (3rd gen)', width: 375, height: 667 },
        { id: 'android-compact', name: 'Android Compact', width: 412, height: 917 },
        { id: 'android-medium', name: 'Android Medium', width: 700, height: 840 },
        { id: 'android-small', name: 'Android Small', width: 360, height: 640 },
        { id: 'android-large', name: 'Android Large', width: 360, height: 800 },
      ],
    },
    {
      category: 'Tablet',
      items: [
        { id: 'ipad-a16', name: 'iPad (A16)', width: 820, height: 1180 },
        { id: 'ipad-pro-11-m4', name: 'iPad Pro 11" (M4)', width: 834, height: 1210 },
        { id: 'ipad-pro-13-m4', name: 'iPad Pro 13" (M4)', width: 1032, height: 1376 },
        { id: 'surface-pro-8', name: 'Surface Pro 8', width: 1440, height: 960 },
        { id: 'ipad-mini-8-3', name: 'iPad mini 8.3"', width: 744, height: 1133 },
        { id: 'ipad', name: 'iPad', width: 768, height: 1024 },
        { id: 'ipad-pro-11', name: 'iPad Pro 11"', width: 834, height: 1194 },
        { id: 'ipad-pro-12-9', name: 'iPad Pro 12.9"', width: 1024, height: 1366 },
        { id: 'android-expanded', name: 'Android Expanded', width: 1280, height: 800 },
      ],
    },
    {
      category: 'Desktop',
      items: [
        { id: 'macbook-air', name: 'MacBook Air', width: 1280, height: 832 },
        { id: 'macbook-pro-14', name: 'MacBook Pro 14"', width: 1512, height: 982 },
        { id: 'macbook-pro-16', name: 'MacBook Pro 16"', width: 1728, height: 1117 },
        { id: 'desktop', name: 'Desktop', width: 1440, height: 1024 },
        { id: 'wireframe', name: 'Wireframe', width: 1440, height: 1024 },
        { id: 'tv', name: 'TV', width: 1280, height: 720 },
        { id: 'full-hd', name: 'Full HD (1080p)', width: 1920, height: 1080 },
        { id: 'qhd', name: 'QHD (1440p)', width: 2560, height: 1440 },
        { id: '4k-uhd', name: '4K UHD', width: 3840, height: 2160 },
      ],
    },
    {
      category: 'Presentation',
      items: [
        { id: 'slide-16-9', name: 'Slide 16:9', width: 1920, height: 1080 },
        { id: 'slide-4-3', name: 'Slide 4:3', width: 1024, height: 768 },
      ],
    },
    {
      category: 'Watch',
      items: [
        { id: 'watch-s10-42', name: 'Apple Watch Series 10 42mm', width: 187, height: 223 },
        { id: 'watch-s10-46', name: 'Apple Watch Series 10 46mm', width: 208, height: 248 },
        { id: 'watch-ultra-2', name: 'Apple Watch Ultra 2', width: 205, height: 251 },
        { id: 'watch-41', name: 'Apple Watch 41mm', width: 176, height: 215 },
        { id: 'watch-45', name: 'Apple Watch 45mm', width: 198, height: 242 },
      ],
    },
    {
      category: 'Paper',
      items: [
        { id: 'paper-a4', name: 'A4', width: 595, height: 842 },
        { id: 'paper-a5', name: 'A5', width: 420, height: 595 },
        { id: 'paper-a6', name: 'A6', width: 297, height: 420 },
        { id: 'paper-letter', name: 'Letter', width: 612, height: 792 },
        { id: 'paper-tabloid', name: 'Tabloid', width: 792, height: 1224 },
      ],
    },
    {
      category: 'Social Media',
      items: [
        { id: 'twitter-post', name: 'X / Twitter Post', width: 1200, height: 675 },
        { id: 'twitter-header', name: 'X / Twitter Header', width: 1500, height: 500 },
        { id: 'facebook-post', name: 'Facebook Post', width: 1200, height: 630 },
        { id: 'facebook-cover', name: 'Facebook Cover', width: 820, height: 312 },
        { id: 'instagram-post', name: 'Instagram Post', width: 1080, height: 1080 },
        { id: 'instagram-story', name: 'Instagram Story', width: 1080, height: 1920 },
        { id: 'dribbble-shot', name: 'Dribbble Shot', width: 400, height: 300 },
        { id: 'dribbble-shot-hd', name: 'Dribbble Shot HD', width: 800, height: 600 },
        { id: 'linkedin-cover', name: 'LinkedIn Cover', width: 1584, height: 396 },
        { id: 'youtube-thumb', name: 'YouTube Thumbnail', width: 1280, height: 720 },
      ],
    },
    {
      category: 'Figma Community',
      items: [
        { id: 'plugin-icon', name: 'Plugin Icon', width: 128, height: 128 },
        { id: 'profile-banner', name: 'Profile Banner', width: 1680, height: 240 },
        { id: 'plugin-file-cover', name: 'Plugin File Cover', width: 1920, height: 960 },
      ],
    },
  ];

  const hasDoc = typeof document !== 'undefined';
  const vpWidthInput = hasDoc ? (document.getElementById('viewport-width-input') as HTMLInputElement | null) : null;
  const vpHeightInput = hasDoc ? (document.getElementById('viewport-height-input') as HTMLInputElement | null) : null;
  const vpSearchInput = hasDoc ? (document.getElementById('viewport-preset-search') as HTMLInputElement | null) : null;
  const vpSwapBtn = hasDoc ? document.getElementById('btn-viewport-swap') : null;
  const viewportTrigger = hasDoc ? document.getElementById('viewport-dropdown-trigger') : null;
  const viewportMenu = hasDoc ? document.getElementById('viewport-dropdown-menu') : null;
  let activeViewportPresetId: string | null = null;

  function getCurrentViewportHeight() {
    const frame = deps.getHomePreview();
    const styledH = frame ? parseInt(frame.style.height, 10) : NaN;
    if (Number.isFinite(styledH) && styledH >= 100) return styledH;
    const inputH = vpHeightInput ? parseInt(vpHeightInput.value, 10) : NaN;
    if (Number.isFinite(inputH) && inputH >= 100) return inputH;
    return deps.defaultHeight;
  }

  function findMatchingPreset(w: number, h: number) {
    if (activeViewportPresetId) {
      for (let i = 0; i < viewportPresets.length; i++) {
        const items = viewportPresets[i].items;
        for (let j = 0; j < items.length; j++) {
          if (items[j].id === activeViewportPresetId && items[j].width === w && items[j].height === h) {
            return items[j];
          }
        }
      }
    }
    for (let i = 0; i < viewportPresets.length; i++) {
      const items = viewportPresets[i].items;
      for (let j = 0; j < items.length; j++) {
        if (items[j].width === w && items[j].height === h) {
          return items[j];
        }
      }
    }
    return null;
  }

  function syncViewportTriggerLabel(w?: number | string, h?: number | string) {
    const wNum = Math.round(Number(w) || deps.getIframeWidth() || deps.defaultWidth);
    const hNum = Math.round(Number(h) || getCurrentViewportHeight());
    const matched = findMatchingPreset(wNum, hNum);
    const triggerText = hasDoc ? document.getElementById('viewport-trigger-text') : null;
    const label = matched ? matched.name : (wNum + ' \u00d7 ' + hNum);
    if (triggerText) triggerText.textContent = label;
    if (viewportTrigger) {
      viewportTrigger.title = (matched ? matched.name + ' (' + wNum + ' \u00d7 ' + hNum + ')' : 'Custom ' + wNum + ' \u00d7 ' + hNum) + ' \u2014 Figma Frame Resolutions';
    }
  }

  function closeViewportMenu() {
    if (viewportMenu) viewportMenu.style.display = 'none';
    if (viewportTrigger) viewportTrigger.setAttribute('aria-expanded', 'false');
  }

  function selectPreset(item: ViewportPresetItem) {
    activeViewportPresetId = item.id;
    if (vpWidthInput) vpWidthInput.value = String(item.width);
    if (vpHeightInput) vpHeightInput.value = String(item.height);
    deps.setIframeWidth(item.width);
    deps.setIframeHeight(item.height);
    deps.fitToScreen();
    syncViewportTriggerLabel(item.width, item.height);
    closeViewportMenu();
  }

  function buildViewportDropdown(query?: string) {
    if (!hasDoc) return;
    const list = document.getElementById('viewport-preset-list');
    if (!list) return;
    list.innerHTML = '';

    const q = String(query || '').trim().toLowerCase();
    const curW = Math.round(Number(deps.getIframeWidth()) || deps.defaultWidth);
    const curH = getCurrentViewportHeight();
    const fallbackPresetId = activeViewportPresetId ? null : findMatchingPreset(curW, curH)?.id ?? null;
    let renderedCount = 0;

    viewportPresets.forEach((group) => {
      const catMatch = !q || group.category.toLowerCase().indexOf(q) !== -1;
      const matchedItems = catMatch
        ? group.items
        : group.items.filter((item) => {
            const hay = (
              item.name + ' ' +
              item.width + 'x' + item.height + ' ' +
              item.width + ' \u00d7 ' + item.height + ' ' +
              item.width + ' ' + item.height
            ).toLowerCase();
            return hay.indexOf(q) !== -1;
          });

      if (matchedItems.length === 0) return;

      const header = document.createElement('div');
      header.className = 'vp-group-header';
      const catSpan = document.createElement('span');
      catSpan.textContent = group.category;
      const countSpan = document.createElement('span');
      countSpan.className = 'vp-group-count';
      countSpan.textContent = String(matchedItems.length);
      header.appendChild(catSpan);
      header.appendChild(countSpan);
      list.appendChild(header);

      matchedItems.forEach((item) => {
        renderedCount++;
        const isSelected = activeViewportPresetId
          ? activeViewportPresetId === item.id && curW === item.width && curH === item.height
          : fallbackPresetId === item.id;
        const row = document.createElement('button');
        row.type = 'button';
        row.className = 'vp-item' + (isSelected ? ' is-selected' : '');
        row.setAttribute('role', 'option');
        row.setAttribute('aria-selected', isSelected ? 'true' : 'false');
        row.setAttribute('data-preset-id', item.id);

        const nameSpan = document.createElement('span');
        nameSpan.className = 'vp-item-name';
        nameSpan.textContent = item.name;

        const dimsSpan = document.createElement('span');
        dimsSpan.className = 'vp-item-dims';
        dimsSpan.textContent = item.width + ' \u00d7 ' + item.height;

        row.appendChild(nameSpan);
        row.appendChild(dimsSpan);
        row.addEventListener('click', () => {
          selectPreset(item);
        });
        list.appendChild(row);
      });
    });

    if (renderedCount === 0) {
      const empty = document.createElement('div');
      empty.className = 'vp-empty';
      empty.textContent = 'No matching resolutions. Enter custom W \u00d7 H above.';
      list.appendChild(empty);
    }
  }

  if (viewportMenu) {
    viewportMenu.addEventListener('click', (e: MouseEvent) => {
      e.stopPropagation();
    });
  }

  if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
    window.addEventListener('click', (e: MouseEvent) => {
      const container = hasDoc ? document.getElementById('viewport-dropdown-container') : null;
      if (container && viewportMenu && !container.contains(e.target as Node | null)) {
        closeViewportMenu();
      }
    });
  }

  if (viewportTrigger) {
    viewportTrigger.addEventListener('click', (e: MouseEvent) => {
      e.stopPropagation();
      if (!viewportMenu) return;
      const isOpen = viewportMenu.style.display === 'flex';
      if (isOpen) {
        closeViewportMenu();
        return;
      }
      deps.closeStudioPopovers('viewport-dropdown-menu');
      if (vpSearchInput) vpSearchInput.value = '';
      if (vpWidthInput) vpWidthInput.value = String(Math.round(Number(deps.getIframeWidth()) || deps.defaultWidth));
      if (vpHeightInput) vpHeightInput.value = String(getCurrentViewportHeight());
      buildViewportDropdown('');
      viewportMenu.style.display = 'flex';
      const rect = viewportTrigger.getBoundingClientRect();
      viewportMenu.style.position = 'fixed';
      viewportMenu.style.top = (rect.bottom + 6) + 'px';
      viewportMenu.style.left = Math.max(8, Math.min(rect.left, window.innerWidth - 300)) + 'px';
      viewportTrigger.setAttribute('aria-expanded', 'true');
      if (vpSearchInput) vpSearchInput.focus();
    });
  }

  if (vpSearchInput) {
    vpSearchInput.addEventListener('input', () => {
      buildViewportDropdown(vpSearchInput.value);
    });
    vpSearchInput.addEventListener('keydown', (e: KeyboardEvent) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        const firstOption = document.querySelector('#viewport-preset-list .vp-item') as HTMLButtonElement | null;
        if (firstOption) firstOption.click();
      } else if (e.key === 'Escape') {
        e.stopPropagation();
        closeViewportMenu();
        if (viewportTrigger) viewportTrigger.focus();
      }
    });
  }

  if (vpSwapBtn) {
    vpSwapBtn.addEventListener('click', () => {
      const curW = (vpWidthInput ? parseInt(vpWidthInput.value, 10) : NaN) || deps.getIframeWidth() || deps.defaultWidth;
      const curH = (vpHeightInput ? parseInt(vpHeightInput.value, 10) : NaN) || getCurrentViewportHeight();
      if (curW >= 100 && curW <= 4000 && curH >= 100 && curH <= 4000) {
        activeViewportPresetId = null;
        const nextW = curH;
        const nextH = curW;
        if (vpWidthInput) vpWidthInput.value = String(nextW);
        if (vpHeightInput) vpHeightInput.value = String(nextH);
        deps.setIframeWidth(nextW);
        deps.setIframeHeight(nextH);
        deps.fitToScreen();
        syncViewportTriggerLabel(nextW, nextH);
        buildViewportDropdown(vpSearchInput ? vpSearchInput.value : '');
      }
    });
  }

  if (vpWidthInput && vpHeightInput) {
    const updateCustomSize = () => {
      const w = parseInt(vpWidthInput.value, 10);
      const h = parseInt(vpHeightInput.value, 10);
      activeViewportPresetId = null;
      if (!isNaN(w) && w >= 100 && w <= 4000) {
        deps.setIframeWidth(w);
      }
      if (!isNaN(h) && h >= 100 && h <= 4000) {
        deps.setIframeHeight(h);
      }
      syncViewportTriggerLabel(
        !isNaN(w) && w >= 100 && w <= 4000 ? w : deps.getIframeWidth(),
        !isNaN(h) && h >= 100 && h <= 4000 ? h : getCurrentViewportHeight(),
      );
      buildViewportDropdown(vpSearchInput ? vpSearchInput.value : '');
    };

    vpWidthInput.addEventListener('input', updateCustomSize);
    vpWidthInput.addEventListener('change', updateCustomSize);
    vpWidthInput.addEventListener('keydown', (e: KeyboardEvent) => {
      if (e.key === 'Enter') {
        updateCustomSize();
        vpWidthInput.blur();
      } else if (e.key === 'Escape') {
        closeViewportMenu();
      }
    });

    vpHeightInput.addEventListener('input', updateCustomSize);
    vpHeightInput.addEventListener('change', updateCustomSize);
    vpHeightInput.addEventListener('keydown', (e: KeyboardEvent) => {
      if (e.key === 'Enter') {
        updateCustomSize();
        vpHeightInput.blur();
      } else if (e.key === 'Escape') {
        closeViewportMenu();
      }
    });
  }

  return {
    getCurrentViewportHeight,
    findMatchingPreset,
    syncViewportTriggerLabel,
    closeViewportMenu,
    buildViewportDropdown,
    selectPreset,
    clearActivePreset() {
      activeViewportPresetId = null;
    },
    setWidthInput(w: number) {
      if (vpWidthInput) vpWidthInput.value = String(w);
    },
  };
}
