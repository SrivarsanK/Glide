/**
 * Compact bottom tool dock controller (Shape & Comment split-group menus, Lucide hydration,
 * and remembered shape state). Self-contained (zero imports, zero template literals) so
 * editor-html.ts embeds its source directly via createToolDock.toString().
 */
export function createToolDock(options: {
  dock: HTMLElement | null;
  storage?: { getItem(key: string): string | null; setItem(key: string, value: string): void } | null;
  storageKey?: string;
  onSelectTool: (tool: string) => void;
  onClosePopovers?: () => void;
}) {
  const SHAPES: Record<string, { icon: string; title: string }> = {
    rect: { icon: 'square', title: 'Rectangle (R)' },
    ellipse: { icon: 'circle', title: 'Ellipse (O)' },
    line: { icon: 'minus', title: 'Line (L)' },
    arrow: { icon: 'arrow-up-right', title: 'Arrow (Shift+L)' },
    polygon: { icon: 'triangle', title: 'Polygon' },
    star: { icon: 'star', title: 'Star' },
  };
  const storageKey = options.storageKey || 'glide_last_shape_tool';
  let lastShape = 'rect';
  if (options.storage) {
    try {
      const saved = options.storage.getItem(storageKey);
      if (saved && Object.prototype.hasOwnProperty.call(SHAPES, saved)) lastShape = saved;
    } catch (_) {}
  }

  function isShape(tool: string): boolean {
    return Object.prototype.hasOwnProperty.call(SHAPES, tool);
  }

  function hydrateDockIcons(root?: ParentNode | null): void {
    const scope = root || options.dock;
    if (!scope || typeof window === 'undefined') return;
    const lucideApi = (window as { lucide?: { createIcons?: (opts: Record<string, unknown>) => void; icons?: unknown } }).lucide;
    if (!lucideApi || typeof lucideApi.createIcons !== 'function') return;
    const baseIcons = lucideApi.icons ? { icons: lucideApi.icons } : {};
    lucideApi.createIcons({
      ...baseIcons,
      root: scope,
      nameAttr: 'data-dock-icon',
      attrs: { width: 16, height: 16, 'stroke-width': 1.5 },
    });
    lucideApi.createIcons({
      ...baseIcons,
      root: scope,
      nameAttr: 'data-dock-caret',
      attrs: { width: 10, height: 10, 'stroke-width': 1.75 },
    });
  }

  function renderShapeButton(): void {
    if (!options.dock) return;
    const shapeBtn = options.dock.querySelector('#tool-shape-active') as HTMLElement | null;
    if (!shapeBtn) return;
    const meta = SHAPES[lastShape] || SHAPES.rect;
    shapeBtn.title = meta.title;
    shapeBtn.setAttribute('aria-label', meta.title);
    shapeBtn.dataset.activeShape = lastShape;
    shapeBtn.innerHTML = '<i data-dock-icon="' + meta.icon + '"></i>';
    hydrateDockIcons(shapeBtn);
  }

  function closeMenus(exceptId?: string, restoreFocus = true): boolean {
    if (!options.dock) return false;
    let closed = false;
    const pairs = [
      { menuId: 'menu-shape-tools', triggerId: 'btn-shape-menu' },
      { menuId: 'menu-comment-tools', triggerId: 'btn-comment-menu' },
    ];
    for (let i = 0; i < pairs.length; i++) {
      if (pairs[i].menuId === exceptId) continue;
      const menu = options.dock.querySelector('#' + pairs[i].menuId) as HTMLElement | null;
      const trigger = options.dock.querySelector('#' + pairs[i].triggerId) as HTMLElement | null;
      const wasOpen = !!(menu && !menu.hidden);
      if (restoreFocus && wasOpen && menu && trigger && typeof document !== 'undefined') {
        // Keyboard focus in a closing menu returns to its trigger; a mouse pick leaves it alone, since mouse focus is not :focus-visible.
        const active = document.activeElement as HTMLElement | null;
        if (active && menu.contains(active) && active.matches(':focus-visible')) trigger.focus();
      }
      if (wasOpen) closed = true;
      if (menu) menu.hidden = true;
      if (trigger) trigger.setAttribute('aria-expanded', 'false');
    }
    return closed;
  }

  function toggleMenu(menuId: string, triggerId: string): void {
    if (!options.dock) return;
    const menu = options.dock.querySelector('#' + menuId) as HTMLElement | null;
    const trigger = options.dock.querySelector('#' + triggerId) as HTMLElement | null;
    if (!menu || !trigger) return;
    const willOpen = !!menu.hidden;
    closeMenus(willOpen ? menuId : undefined);
    if (willOpen && options.onClosePopovers) options.onClosePopovers();
    menu.hidden = !willOpen;
    trigger.setAttribute('aria-expanded', willOpen ? 'true' : 'false');
  }

  function syncTool(name: string): void {
    if (!options.dock) return;
    if (isShape(name)) {
      lastShape = name;
      if (options.storage) {
        try { options.storage.setItem(storageKey, lastShape); } catch (_) {}
      }
      renderShapeButton();
    }
    const buttons = options.dock.querySelectorAll('.tool-btn[data-tool]');
    for (let i = 0; i < buttons.length; i++) {
      const btn = buttons[i] as HTMLElement;
      const active = btn.dataset.tool === name;
      btn.classList.toggle('active', active);
      btn.setAttribute('aria-pressed', active ? 'true' : 'false');
    }
    const shapeBtn = options.dock.querySelector('#tool-shape-active') as HTMLElement | null;
    if (shapeBtn) {
      const shapeActive = isShape(name);
      shapeBtn.classList.toggle('active', shapeActive);
      shapeBtn.setAttribute('aria-pressed', shapeActive ? 'true' : 'false');
    }
    const items = options.dock.querySelectorAll('.dock-menu-item[data-tool]');
    for (let i = 0; i < items.length; i++) {
      const item = items[i] as HTMLElement;
      const tool = item.dataset.tool || '';
      item.classList.toggle('active', tool === name);
      if (isShape(tool)) {
        item.dataset.lastShape = tool === lastShape ? '1' : '0';
      }
    }
    closeMenus();
  }

  function init(): void {
    if (!options.dock) return;
    renderShapeButton();
    hydrateDockIcons(options.dock);

    const buttons = options.dock.querySelectorAll('.tool-btn[data-tool]');
    for (let i = 0; i < buttons.length; i++) {
      const btn = buttons[i] as HTMLElement;
      btn.setAttribute('aria-pressed', 'false');
      btn.addEventListener('click', function () {
        closeMenus();
        if (btn.dataset.tool) options.onSelectTool(btn.dataset.tool);
      });
    }

    const shapeBtn = options.dock.querySelector('#tool-shape-active') as HTMLElement | null;
    if (shapeBtn) {
      shapeBtn.addEventListener('click', function () {
        closeMenus();
        options.onSelectTool(lastShape);
      });
    }

    const shapeMenuBtn = options.dock.querySelector('#btn-shape-menu') as HTMLElement | null;
    if (shapeMenuBtn) {
      shapeMenuBtn.addEventListener('click', function (ev) {
        ev.stopPropagation();
        toggleMenu('menu-shape-tools', 'btn-shape-menu');
      });
    }

    const commentMenuBtn = options.dock.querySelector('#btn-comment-menu') as HTMLElement | null;
    if (commentMenuBtn) {
      commentMenuBtn.addEventListener('click', function (ev) {
        ev.stopPropagation();
        toggleMenu('menu-comment-tools', 'btn-comment-menu');
      });
    }

    const menuItems = options.dock.querySelectorAll('.dock-menu-item[data-tool]');
    for (let i = 0; i < menuItems.length; i++) {
      const item = menuItems[i] as HTMLElement;
      item.addEventListener('click', function (ev) {
        ev.stopPropagation();
        closeMenus();
        if (item.dataset.tool) options.onSelectTool(item.dataset.tool);
      });
    }

    // Stack the dock vertically when the canvas column cannot fit the horizontal row with 16px clear on each side.
    const dock = options.dock;
    const canvas = dock.parentElement;
    if (canvas && typeof ResizeObserver === 'function') {
      const fit = function () {
        // Measure the horizontal row each time: the diff counts change its width.
        dock.classList.remove('dock-vertical');
        dock.classList.toggle('dock-vertical', canvas.clientWidth < dock.offsetWidth + 32);
      };
      // Only the canvas is resize-observed, so resizing the dock here cannot start a ResizeObserver loop.
      new ResizeObserver(fit).observe(canvas);
      const diffBtn = dock.querySelector('#btn-toggle-diff');
      if (diffBtn && typeof MutationObserver === 'function') {
        new MutationObserver(fit).observe(diffBtn, { childList: true, characterData: true, subtree: true });
      }
    }

    if (typeof document !== 'undefined') {
      document.addEventListener('click', function (ev) {
        const target = ev.target as HTMLElement | null;
        if (target && typeof target.closest === 'function' && target.closest('#figma-toolbar')) return;
        // A prevented pointerdown (the rulers) leaves keyboard focus in the menu, so an outside click never moves focus.
        closeMenus(undefined, false);
      });
      document.addEventListener('keydown', function (ev) {
        if (ev.key === 'Escape' && closeMenus()) {
          if (typeof ev.preventDefault === 'function') ev.preventDefault();
          if (typeof ev.stopImmediatePropagation === 'function') ev.stopImmediatePropagation();
        }
      });
    }
  }

  return {
    init,
    syncTool,
    closeMenus,
    getLastShape: function () { return lastShape; },
  };
}
