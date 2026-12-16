interface ColorPopupTarget {
  swatchId?: string | null;
  swatchEl?: HTMLElement | null;
  styleProp: string | null;
  hexInputId?: string | null;
  isGradient?: boolean;
  isGradEnd?: boolean;
  onSelect?: (hex: string) => void;
}

interface ColorTokenSelection {
  name: string;
  value: string;
}

interface ColorPopupDeps {
  getHomePreview: () => HTMLElement | null;
  getSelectedElement: () => { source: string } | null;
  setSelectedElement: (el: { source: string } | null) => void;
  getGradType: () => string;
  sendStylePropsChange: (source: string, props: Record<string, string>, picked?: Record<string, string>) => void;
}

interface EyeDropperWindow extends Window {
  EyeDropper: new () => { open: () => Promise<{ sRGBHex: string }> };
}

/**
 * Browser-injected color picker popup factory (`glide-color-popup`).
 * Serialized into the served editor script via `.toString()`, so this module must stay self-contained.
 */
export function createColorPopup(deps: ColorPopupDeps) {
  let _cpTarget: ColorPopupTarget | null = null;
  let _cpAnchor: HTMLElement | null = null;
  let _cpToken: ColorTokenSelection | null = null;

  function cssColorToHex(color: string) {
    if (!color || color === 'transparent' || color === 'initial') return '#000000';
    color = color.trim();
    if (/^#[0-9a-fA-F]{3,8}$/.test(color)) {
      if (color.length === 4) return '#' + color[1] + color[1] + color[2] + color[2] + color[3] + color[3];
      return color.substring(0, 7);
    }
    const m = color.match(/\d+(\.\d+)?/g);
    if (m && m.length >= 3) {
      return '#' + [m[0], m[1], m[2]].map((n) => Math.round(parseFloat(n)).toString(16).padStart(2, '0')).join('');
    }
    return '#000000';
  }

  function _applyColorToTarget(hex: string, tokenName?: string) {
    if (!_cpTarget) return;
    const { swatchId, swatchEl, styleProp, hexInputId, isGradient, isGradEnd, onSelect } = _cpTarget;
    const swatch = swatchEl || (swatchId ? document.getElementById(swatchId) : null);
    if (swatch) swatch.style.background = hex;
    if (hexInputId) {
      const hexEl = document.getElementById(hexInputId) as HTMLInputElement | null;
      if (hexEl) hexEl.value = hex;
    }
    const preview = document.getElementById('color-popup-preview');
    if (preview) preview.style.background = hex;
    const hexInput = document.getElementById('color-popup-hex') as HTMLInputElement | null;
    if (hexInput) hexInput.value = hex;

    if (typeof onSelect === 'function') {
      onSelect(hex);
      return;
    }
    if (hexInputId === 'prop-page-bg-hex') {
      const home = deps.getHomePreview();
      const fw = home && home.parentElement;
      if (fw) fw.style.backgroundColor = hex;
      return;
    }
    const selectedElement = deps.getSelectedElement();
    if (!selectedElement) return;
    if (isGradient) {
      const gv = (id: string) => (document.getElementById(id) as HTMLInputElement | null)?.value || '';
      const startHex = isGradEnd ? gv('prop-grad-start-hex') : hex;
      const endHex = isGradEnd ? hex : gv('prop-grad-end-hex');
      const angle = gv('prop-grad-angle') || '90';
      const type = deps.getGradType();
      const gradVal = type === 'linear'
        ? 'linear-gradient(' + angle + 'deg, ' + startHex + ', ' + endHex + ')'
        : 'radial-gradient(circle, ' + startHex + ', ' + endHex + ')';
      const gp = document.getElementById('grad-preview');
      if (gp) gp.style.background = gradVal;
      deps.sendStylePropsChange(selectedElement.source, { backgroundImage: gradVal, backgroundColor: 'transparent' });
    } else if (styleProp) {
      const picked: Record<string, string> = {};
      picked[styleProp] = tokenName || '';
      deps.sendStylePropsChange(selectedElement.source, { [styleProp]: hex }, picked);
    }
  }

  function closeColorPopup() {
    _cpToken = null;
    const popup = document.getElementById('glide-color-popup');
    if (popup) popup.style.display = 'none';
  }

  function applyAndClosePopup() {
    const hexInput = document.getElementById('color-popup-hex') as HTMLInputElement | null;
    const hex = hexInput ? hexInput.value.trim() : '';
    if (_cpToken && hex === _cpToken.value) {
      _applyColorToTarget(_cpToken.value, _cpToken.name);
    } else if (/^#[0-9a-fA-F]{3,8}$/.test(hex) || /^(rgba?|hsla?|oklch)\([^)]+\)$/i.test(hex)) {
      _applyColorToTarget(hex);
    }
    closeColorPopup();
  }

  // Keep standalone VM extractability for canvas-selection-regressions (uses only module locals + DOM globals).
  function openColorPopup(anchorEl: HTMLElement, config: ColorPopupTarget) {
    _cpAnchor = anchorEl;
    _cpTarget = config;
    _cpToken = null;
    const popup = document.getElementById('glide-color-popup') as HTMLElement;
    const hexInp = document.getElementById('color-popup-hex') as HTMLInputElement;
    const prev = document.getElementById('color-popup-preview') as HTMLElement;
    const swatch = config.swatchEl || (config.swatchId ? document.getElementById(config.swatchId) : null);
    const cur = cssColorToHex(swatch ? swatch.style.background : '#000000');
    hexInp.value = cur;
    prev.style.background = cur;
    const rect = anchorEl.getBoundingClientRect();
    popup.style.display = 'block';
    const pw = popup.offsetWidth || 220;
    const ph = popup.offsetHeight || 220;
    const left = Math.max(4, Math.min(rect.left, window.innerWidth - pw - 8));
    let top = rect.bottom + 6;
    if (top + ph > window.innerHeight - 4) {
      top = Math.max(4, Math.min(rect.top - ph - 6, window.innerHeight - ph - 4));
    }
    popup.style.left = left + 'px';
    popup.style.top = top + 'px';
    setTimeout(() => { hexInp.select(); hexInp.focus(); }, 30);
  }

  function selectThemeToken(name: string, value: string) {
    _cpToken = { name, value };
    const hexInput = document.getElementById('color-popup-hex') as HTMLInputElement | null;
    const preview = document.getElementById('color-popup-preview');
    if (hexInput) hexInput.value = value;
    if (preview) preview.style.background = value;
    _applyColorToTarget(value, name);
  }

  (function initColorPopup() {
    if (typeof document === 'undefined') return;
    const presets = [
      '#000000', '#ffffff', '#f8fafc', '#94a3b8', '#ef4444', '#f97316',
      '#eab308', '#22c55e', '#3b82f6', '#8b5cf6', '#ec4899', '#14b8a6',
      '#f59e0b', '#0ea5e9', '#a855f7', '#f43f5e',
    ];
    const grid = document.getElementById('color-popup-presets');
    if (grid) {
      presets.forEach((c) => {
        const s = document.createElement('div');
        s.style.cssText = 'width:100%;aspect-ratio:1/1;border-radius:3px;background:' + c + ';cursor:pointer;border:1px solid rgba(255,255,255,0.1);box-sizing:border-box;transition:transform .1s;';
        s.title = c;
        s.addEventListener('mouseenter', () => { s.style.transform = 'scale(1.15)'; });
        s.addEventListener('mouseleave', () => { s.style.transform = ''; });
        s.addEventListener('click', () => {
          _cpToken = null;
          const hexEl = document.getElementById('color-popup-hex') as HTMLInputElement | null;
          const prevEl = document.getElementById('color-popup-preview');
          if (hexEl) hexEl.value = c;
          if (prevEl) prevEl.style.background = c;
          _applyColorToTarget(c);
        });
        grid.appendChild(s);
      });
    }

    const hexInp = document.getElementById('color-popup-hex') as HTMLInputElement | null;
    if (hexInp) {
      hexInp.addEventListener('input', (e) => {
        _cpToken = null;
        const input = e.target as HTMLInputElement;
        const v = input.value.trim();
        if (/^#[0-9a-fA-F]{3,8}$/.test(v) || /^(rgba?|hsla?|oklch)\([^)]+\)$/i.test(v)) {
          const prevEl = document.getElementById('color-popup-preview');
          if (prevEl) prevEl.style.background = v;
        }
      });
      hexInp.addEventListener('keydown', (e: KeyboardEvent) => {
        if (e.key === 'Enter') { e.preventDefault(); applyAndClosePopup(); }
        if (e.key === 'Escape') { e.preventDefault(); closeColorPopup(); }
      });
    }

    const applyBtn = document.getElementById('color-popup-apply');
    if (applyBtn) applyBtn.addEventListener('click', applyAndClosePopup);

    const dropBtn = document.getElementById('color-popup-drop');
    if (dropBtn) {
      if (typeof window === 'undefined' || !('EyeDropper' in window)) {
        dropBtn.style.display = 'none';
      } else {
        const ua = navigator.userAgent;
        const chromeMatch = /Chrome\/(\d+)/.exec(ua);
        const chromeVer = chromeMatch ? parseInt(chromeMatch[1], 10) : 151;
        if (chromeVer === 150) {
          dropBtn.title = 'EyeDropper has a known Chromium 150 freeze bug — update browser to Chrome 151+';
        }
        dropBtn.addEventListener('click', async () => {
          const savedTarget = _cpTarget;
          const savedAnchor = _cpAnchor;
          const savedSelected = deps.getSelectedElement();
          closeColorPopup();
          try {
            const result = await new (window as unknown as EyeDropperWindow).EyeDropper().open();
            _cpAnchor = savedAnchor;
            _cpTarget = savedTarget;
            deps.setSelectedElement(savedSelected);
            _applyColorToTarget(result.sRGBHex);
            if (savedAnchor && savedTarget) openColorPopup(savedAnchor, savedTarget);
          } catch {
            _cpAnchor = savedAnchor;
            _cpTarget = savedTarget;
            deps.setSelectedElement(savedSelected);
            if (savedAnchor && savedTarget) {
              openColorPopup(savedAnchor, savedTarget);
            }
          }
        });
      }
    }

    document.addEventListener('pointerdown', (e: PointerEvent) => {
      const popup = document.getElementById('glide-color-popup');
      const target = e.target as Element | null;
      if (popup && popup.style.display !== 'none' && (!target || !popup.contains(target))) {
        if (!target || (!target.classList.contains('color-swatch') && !target.closest('.color-swatch'))) {
          closeColorPopup();
        }
      }
    }, true);
  })();

  return {
    cssColorToHex,
    openColorPopup,
    closeColorPopup,
    applyAndClosePopup,
    selectThemeToken,
  };
}
