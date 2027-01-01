type Destination = { parentId: string; file: string; x: number; y: number };

interface WorkspaceObject {
  id: string;
  source: string;
  file: string;
  /** The version of the file that `source` is a place in. */
  digest?: string;
  x: number;
  y: number;
  width: number;
  height: number;
  tagName: string;
  text: string;
  styles: Record<string, string | number>;
  children?: WorkspaceObject[];
}

/** Source-derived pasteboard. No secondary object store or executable preview HTML. */
export function createWorkspaceCanvas(options: {
  host: HTMLElement;
  layers: HTMLElement;
  point(event: PointerEvent): { x: number; y: number };
  inside(x: number, y: number): boolean;
  destination(x: number, y: number): Destination | null | Promise<Destination | null>;
  mutate(source: string, change: Record<string, unknown>, digest?: string): void;
  error(message: string): void;
  select(source: string, object?: WorkspaceObject): void;
  sameFile?(a: string, b: string): boolean;
  icon?(tagName: string): string;
  actionIcons?: { restore: string; remove: string };
}) {
  const files = new Map<string, WorkspaceObject[]>();
  // Workspace ids are unique per file only, so the selection is keyed by file and id.
  let selected: { file: string; id: string } | null = null;
  let moving = false;
  let renaming = false;
  let deferredRender = false;
  const safeStyles = new Set(['color', 'backgroundColor', 'borderRadius', 'border', 'borderWidth',
    'borderStyle', 'borderColor', 'fontSize', 'fontFamily', 'fontWeight', 'lineHeight', 'textAlign',
    'padding', 'display', 'gap', 'flexDirection', 'alignItems', 'justifyContent', 'opacity', 'boxShadow']);
  const fallbackBoxSvg = '<svg viewBox="0 0 24 24" width="12" height="12" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><rect x="4" y="4" width="16" height="16" rx="2"/></svg>';
  const fallbackRestoreSvg = '<svg viewBox="0 0 24 24" width="11" height="11" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M9 14 4 9l5-5"/><path d="M4 9h10.5a5.5 5.5 0 0 1 5.5 5.5a5.5 5.5 0 0 1-5.5 5.5H11"/></svg>';
  const fallbackDeleteSvg = '<svg viewBox="0 0 24 24" width="11" height="11" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 6h18"/><path d="M8 6V4h8v2"/><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6"/></svg>';

  function preview(object: WorkspaceObject): HTMLElement {
    const element = document.createElement('div');
    for (const [key, value] of Object.entries(object.styles || {})) {
      if (safeStyles.has(key)) (element.style as any)[key] = String(value);
    }
    // A symbolic preview never executes expressions, loads URLs, or invokes components.
    element.textContent = object.text || '';
    for (const child of object.children || []) element.appendChild(preview(child));
    if (!element.textContent && /^[A-Z]/.test(object.tagName || '')) element.textContent = '<' + object.tagName + '>';
    return element;
  }
  function previewClassName(isEmpty: boolean, isSelected: boolean): string {
    return 'workspace-preview' + (isEmpty ? ' is-empty-frame' : '') + (isSelected ? ' is-selected' : '');
  }
  function rowClassName(isSelected: boolean): string {
    return 'layer-item workspace-layer-item' + (isSelected ? ' active' : '');
  }
  function actionButton(className: string, label: string, title: string, iconMarkup: string, action: () => void) {
    const el = document.createElement('button');
    el.type = 'button';
    el.className = 'layer-action-btn ' + className;
    el.setAttribute('aria-label', label);
    el.title = title;
    el.innerHTML = iconMarkup;
    el.addEventListener('click', event => {
      event.stopPropagation();
      action();
    });
    return el;
  }
  function isEmptyFrame(object: WorkspaceObject): boolean {
    const s = object.styles || {};
    const hasPaint = Boolean(s.backgroundColor || s.border || s.borderWidth || s.borderColor || s.boxShadow);
    return !object.text && !(object.children && object.children.length) && !hasPaint;
  }
  function isSelected(file: string | undefined, id: string | undefined): boolean {
    return !!selected && selected.file === file && selected.id === id;
  }
  function syncSelectionClasses() {
    options.host.querySelectorAll<HTMLElement>('[data-workspace-id]').forEach(el => {
      el.className = previewClassName(el.dataset.emptyFrame === '1', isSelected(el.dataset.workspaceFile, el.dataset.workspaceId));
    });
    options.layers.querySelectorAll<HTMLElement>('[data-workspace-layer]').forEach(el => {
      el.className = rowClassName(isSelected(el.dataset.workspaceFile, el.dataset.workspaceLayer));
    });
  }
  function choose(object: WorkspaceObject) {
    selected = { file: object.file, id: object.id };
    options.select(object.source, object);
    syncSelectionClasses();
  }
  function allObjects(): WorkspaceObject[] {
    return [...files.values()].flat();
  }
  function getSelected(): WorkspaceObject | null {
    return allObjects().find(item => isSelected(item.file, item.id)) || null;
  }
  function setSize(source: string, dims: { width?: number; height?: number }, digest?: string): boolean {
    if (!source || !dims) return false;
    const value: Record<string, string> = {};
    for (const property of ['width', 'height'] as const) {
      if (dims[property] === undefined) continue;
      const n = Number(dims[property]);
      if (!Number.isFinite(n) || n < 1 || n > 10000) return false;
      value[property] = Math.round(n) + 'px';
    }
    if (!Object.keys(value).length) return false;
    options.mutate(source, { type: 'style', value, authoringRepresentation: 'inline' }, digest);
    return true;
  }
  function render() {
    // A source update during a drag or an inline rename waits, so it cannot replace the row or preview in use.
    if (moving || renaming) { deferredRender = true; return; }
    options.host.replaceChildren(); options.layers.replaceChildren();
    const objects = allObjects();
    if (!objects.length) return;
    const header = document.createElement('div');
    header.className = 'layer-section-header workspace-section-header';
    const headingText = document.createElement('span');
    headingText.textContent = 'OUTSIDE FRAME';
    const count = document.createElement('span');
    count.className = 'workspace-section-count';
    count.textContent = String(objects.length);
    header.append(headingText, count);
    options.layers.appendChild(header);
    const restoreIcon = (options.actionIcons && options.actionIcons.restore) || fallbackRestoreSvg;
    const deleteIcon = (options.actionIcons && options.actionIcons.remove) || fallbackDeleteSvg;
    for (const object of objects) {
      const element = preview(object);
      const emptyFrame = isEmptyFrame(object);
      const displayName = object.text || object.tagName;
      element.className = previewClassName(emptyFrame, isSelected(object.file, object.id));
      element.dataset.workspaceId = object.id;
      element.dataset.workspaceFile = object.file;
      element.dataset.emptyFrame = emptyFrame ? '1' : '';
      element.setAttribute('aria-label', 'Canvas object ' + displayName);
      Object.assign(element.style, {
        left: object.x + 'px',
        top: object.y + 'px',
        width: Math.max(1, object.width || 120) + 'px',
        height: Math.max(1, object.height || 32) + 'px',
      });
      element.title = 'Drag into the frame to restore this source element';
      element.addEventListener('click', event => { event.stopPropagation(); choose(object); });
      element.addEventListener('pointerdown', event => {
        if (event.button !== 0) return;
        event.preventDefault(); event.stopPropagation(); choose(object);
        moving = true;
        const start = options.point(event);
        let x = object.x, y = object.y;
        element.setPointerCapture(event.pointerId);
        const move = (next: PointerEvent) => {
          const point = options.point(next);
          x = Math.round(object.x + point.x - start.x); y = Math.round(object.y + point.y - start.y);
          element.style.left = x + 'px'; element.style.top = y + 'px';
        };
        const finish = (next: PointerEvent) => {
          element.removeEventListener('pointermove', move);
          element.removeEventListener('pointerup', finish);
          element.removeEventListener('pointercancel', cancel);
          moving = false;
          if (element.hasPointerCapture(next.pointerId)) element.releasePointerCapture(next.pointerId);
          if (next.type === 'pointercancel') { render(); return; }
          if (Math.abs(x - object.x) + Math.abs(y - object.y) < 2) { if (deferredRender) { deferredRender = false; render(); } return; }
          const drop = options.point(next);
          if (options.inside(drop.x, drop.y)) {
            // The page may answer through the bridge, so the destination can arrive later.
            Promise.resolve(options.destination(drop.x, drop.y)).then(target => {
              const sameFile = options.sameFile ?? ((a: string, b: string) => {
                const first = a.replace(/\\/g, '/'), second = b.replace(/\\/g, '/');
                return /^[a-z]:/i.test(first) && /^[a-z]:/i.test(second)
                  ? first.toLowerCase() === second.toLowerCase() : first === second;
              });
              if (!target || !sameFile(target.file, object.file)) {
                options.error('Choose a container in the same source file to preserve this element’s bindings.');
                render(); return;
              }
              // destination offsets are for the pointer; retain the grabbed offset.
              options.mutate(object.source, { type: 'attach', parentId: target.parentId,
                x: target.x - (drop.x - x), y: target.y - (drop.y - y) }, object.digest);
              if (deferredRender) { deferredRender = false; render(); }
            });
            return;
          }
          options.mutate(object.source, { type: 'workspace-position', x, y }, object.digest);
          if (deferredRender) { deferredRender = false; render(); }
        };
        const cancel = (next: PointerEvent) => finish(next);
        element.addEventListener('pointermove', move);
        element.addEventListener('pointerup', finish);
        element.addEventListener('pointercancel', cancel);
      });
      options.host.appendChild(element);

      const row = document.createElement('div');
      row.className = rowClassName(isSelected(object.file, object.id));
      row.dataset.workspaceLayer = object.id;
      row.dataset.workspaceFile = object.file;
      row.tabIndex = 0;
      row.setAttribute('aria-label', 'Select ' + displayName);

      const iconSpan = document.createElement('span');
      iconSpan.className = 'layer-icon-svg';
      iconSpan.innerHTML = options.icon ? options.icon(object.tagName) : fallbackBoxSvg;

      const labelWrap = document.createElement('span');
      labelWrap.className = 'layer-label';

      const nameSpan = document.createElement('span');
      nameSpan.className = 'layer-name layer-name-text';
      nameSpan.textContent = displayName;
      nameSpan.title = displayName;

      const sizeSpan = document.createElement('span');
      sizeSpan.className = 'layer-tag workspace-layer-size';
      sizeSpan.textContent = Math.round(object.width) + ' \u00d7 ' + Math.round(object.height);
      sizeSpan.title = 'Width \u00d7 Height (select to edit in Inspector)';

      labelWrap.append(nameSpan, sizeSpan);

      const actions = document.createElement('div');
      actions.className = 'layer-actions';
      actions.append(
        actionButton('workspace-restore-btn', 'Restore', 'Restore into frame', restoreIcon, () => options.mutate(object.source, { type: 'attach' }, object.digest)),
        actionButton('workspace-delete-btn', 'Delete', 'Delete object', deleteIcon, () => options.mutate(object.source, { type: 'delete' }, object.digest)),
      );

      row.append(iconSpan, labelWrap, actions);

      function startInlineRename() {
        if (renaming) return;
        renaming = true;
        const initialVal = object.text || '';
        const inp = document.createElement('input');
        inp.type = 'text';
        inp.className = 'layer-inline-input';
        inp.value = initialVal;
        inp.placeholder = object.tagName;
        inp.setAttribute('aria-label', 'Canvas object text');
        inp.title = 'Edit authored text';
        inp.setAttribute('spellcheck', 'false');
        sizeSpan.style.display = 'none';
        nameSpan.replaceChildren(inp);
        if (typeof inp.focus === 'function') inp.focus();
        if (typeof inp.select === 'function') inp.select();

        let finished = false;
        const finish = (commitChanges: boolean) => {
          if (finished) return;
          finished = true;
          renaming = false;
          sizeSpan.style.display = '';
          if (commitChanges) {
            const nextText = inp.value;
            const nextDisplay = nextText || object.tagName;
            nameSpan.textContent = nextDisplay;
            nameSpan.title = nextDisplay;
            // A source update during the rename may have moved this object: write to where it is now, or drop the rename if it is gone.
            const current = allObjects().find(item => item.file === object.file && item.id === object.id);
            if (current && nextText !== initialVal) options.mutate(current.source, { type: 'text', value: nextText }, current.digest);
          } else {
            nameSpan.textContent = displayName;
            nameSpan.title = displayName;
          }
          if (deferredRender) { deferredRender = false; render(); }
        };
        const stopProp = (ev: Event) => ev.stopPropagation();
        inp.addEventListener('click', stopProp);
        inp.addEventListener('dblclick', stopProp);
        inp.addEventListener('mousedown', stopProp);
        inp.addEventListener('pointerdown', stopProp);
        inp.addEventListener('keydown', ev => {
          // Enter and Escape during IME composition confirm or cancel the candidate, not the rename.
          if (ev.isComposing) return;
          if (ev.key === 'Enter') {
            ev.preventDefault();
            ev.stopPropagation();
            finish(true);
          } else if (ev.key === 'Escape') {
            ev.preventDefault();
            ev.stopPropagation();
            finish(false);
          }
        });
        inp.addEventListener('blur', () => finish(true));
      }

      row.addEventListener('click', event => {
        const target = event.target as HTMLElement | null;
        if (target && typeof target.closest === 'function' && (target.closest('.layer-actions') || target.closest('.layer-inline-input'))) return;
        choose(object);
      });
      row.addEventListener('keydown', event => {
        if (event.target === row && (event.key === 'Enter' || event.key === ' ')) {
          event.preventDefault();
          event.stopPropagation();
          choose(object);
        }
      });
      row.addEventListener('dblclick', event => {
        const target = event.target as HTMLElement | null;
        if (target && typeof target.closest === 'function' && (target.closest('.layer-actions') || target.closest('.layer-inline-input'))) return;
        event.preventDefault();
        event.stopPropagation();
        choose(object);
        startInlineRename();
      });

      options.layers.appendChild(row);
    }
  }
  return {
    update(file: string, objects: WorkspaceObject[], digest?: string) { files.set(file, objects.map(object => ({ ...object, digest }))); render(); },
    clearSelection() { selected = null; syncSelectionClasses(); },
    getSelected,
    find: (test: (object: WorkspaceObject) => boolean) => allObjects().find(test),
    setSize,
    refresh: render,
  };
}
