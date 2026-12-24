import type { ComponentTreeNode } from '@srivarsank/core';
import { createLayerSeparation } from '../layer-separation.js';
import type { SourceReference } from '../source-mapping.js';
import type { createArtboards } from './artboards.js';
import { normalizePathSlash, sameSourceFile } from './file-versions.js';
import type { createEditorTransport } from './transport.js';

interface LayersOptions {
  dom: { list: HTMLElement; count: HTMLElement; search: HTMLInputElement; searchButton: HTMLElement; searchBox: HTMLElement };
  /** Where this project's lock and hide flags are kept in this browser. They are workspace state and never reach source. */
  storageKey: string;
  artboards: Pick<ReturnType<typeof createArtboards>, 'home' | 'active' | 'frames' | 'specs' | 'width' | 'activate'>;
  transport: Pick<ReturnType<typeof createEditorTransport>, 'isOpen' | 'send'>;
  icons: { render(name: string, size?: number): string; hydrate(root: HTMLElement): void };
  escape(text: string): string;
  currentFile(): string | null;
  openFile(file: string): void;
  parse(source: string): SourceReference | null;
  sameSource(a: string, b: string): boolean;
  /** Whether the element at this source is selected. */
  selected(source: string): boolean;
  anySelected(): boolean;
  /** The elements of an artboard's page. The page answers, so the shape is not certain. */
  domTree(frame: HTMLIFrameElement): Promise<unknown>;
  /** A row was clicked, so whatever is selected outside the tree no longer is. */
  picking(): void;
  /** A component renders no element of its own, so the canvas cannot select it. */
  pickComponent(source: string, name: string): void;
  editText(source: string, text: string, node: ComponentTreeNode): void;
}

/** An artboard as the panel lists it. An artboard that is not on the canvas yet has no frame. */
interface Group { key: string; label: string; meta: string; frame: HTMLIFrameElement | undefined; nodes: ComponentTreeNode[] }

/** Where a row stands: how deep, whether it is the last child, and the same for each row above it from the second level on. */
interface Place { depth: number; last: boolean; ancestorsLast: boolean[] }

const ICON_TAGS: Record<string, string[]> = {
  triangle: ['svg'], image: ['img'], link: ['a'], button: ['button'], input: ['input', 'textarea', 'select'],
  type: ['p', 'span', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'label', 'em', 'strong', 'small', 'b', 'i', 'code', 'pre', 'blockquote',
    'kbd', 'samp', 'q', 'cite', 'abbr', 'time', 'sub', 'sup', 'mark', 'del', 's', 'ins'],
  list: ['ul', 'ol', 'li'], nav: ['nav'], section: ['section', 'article', 'header', 'footer', 'main', 'aside'],
};
const DROP_LINE = '2px solid var(--accent-color)';

const isComponent = (name: string) => !!name && name[0] === name[0].toUpperCase() && name[0] !== name[0].toLowerCase();

/** A source tree names an element by its line and column in the file. The page's own tree already names it by its source. */
function sourceOf(id: string, file: string | null): string {
  const [, line, column] = /^line:(\d+):col:(\d+)(?::[a-fA-F\d]+)?$/.exec(id) ?? [];
  if (!line) return id;
  return (file ? normalizePathSlash(file) + ':' : '') + Number(line) + ':' + (Number(column) + 1);
}

/** The elements in a page's answer, each once. A page can answer with anything, so only what the panel can draw gets in. */
function pageNodes(answer: unknown, seen = new Set<unknown>()): ComponentTreeNode[] {
  if (!Array.isArray(answer)) return [];
  const text = (value: unknown) => (typeof value === 'string' ? value : undefined);
  return answer.flatMap(item => {
    if (typeof item?.id !== 'string' || typeof item.name !== 'string' || seen.has(item)) return [];
    seen.add(item);
    return [{
      id: item.id, name: item.name, className: text(item.className), text: text(item.text),
      alt: text(item.alt), src: text(item.src), imageLabel: text(item.imageLabel), children: pageNodes(item.children, seen),
    }];
  });
}

function findNode(nodes: ComponentTreeNode[], matches: (node: ComponentTreeNode) => boolean): ComponentTreeNode | null {
  for (const node of nodes) {
    const found = matches(node) ? node : findNode(node.children, matches);
    if (found) return found;
  }
  return null;
}

function hasMatch(node: ComponentTreeNode, query: string): boolean {
  return [node.name, node.className, node.text].some(value => value?.toLowerCase().includes(query))
    || node.children.some(child => hasMatch(child, query));
}

/** What a row is called, and the smaller type beside it: text by its words, an image by its name, the rest by their tag. */
function describe(node: ComponentTreeNode): { label: string; type: string } {
  const firstClass = node.className?.split(' ').find(Boolean);
  const classTag = firstClass ? '.' + firstClass : '';
  const words = node.text?.trim();
  if (words) return { label: words, type: node.name + classTag };
  if (!['img', 'image'].includes(node.name.toLowerCase())) return { label: node.name, type: classTag };
  const file = normalizePathSlash(node.src?.split('?')[0].split('#')[0]).split('/').pop();
  return { label: node.imageLabel || node.alt || file || 'Image', type: 'img' + classTag };
}

function guides({ depth, last, ancestorsLast }: Place): string {
  if (depth < 2) return '';
  const slots = [...ancestorsLast.map(ended => (ended ? '' : ' lg-v')), last ? ' lg-last' : ' lg-branch'];
  return '<span class="layer-guides" aria-hidden="true">' + slots.map(line => `<span class="lg-slot${line}"></span>`).join('') + '</span>';
}

function pressable(element: HTMLElement): void {
  element.tabIndex = 0;
  element.addEventListener('keydown', event => {
    if (event.target !== element || (event.key !== 'Enter' && event.key !== ' ')) return;
    event.preventDefault();
    event.stopPropagation();
    element.click();
  });
}

/** The part of a row's markup that a class names. */
const part = (row: HTMLElement, selector: string) => row.querySelector<HTMLElement>(selector)!;
const isIn = (event: Event, selector: string) => !!(event.target as Element).closest(selector);
const post = (frame: HTMLIFrameElement | undefined, message: object) => frame?.contentWindow?.postMessage(message, '*');

/**
 * The Layers panel: the elements of each artboard as a tree. The page's come from the open source file, or from the page
 * itself while no file is open. Another artboard's always come from its page.
 */
export function createLayers(options: LayersOptions) {
  const { dom, artboards, icons, escape, currentFile, transport } = options;
  let storage: Storage | undefined;
  try { storage = localStorage; } catch { /* no storage: the flags last as long as the editor does */ }
  const flags = createLayerSeparation(storage, options.storageKey);
  /** The page's elements. Null before there is anything to list. */
  let tree: ComponentTreeNode[] | null = null;
  /** The elements each artboard's page reported, by artboard. */
  const pageTrees = new Map<string, ComponentTreeNode[]>();
  const openArtboards = new Set(['home']);
  /** Rows that show their children: the page's by node id, another artboard's by its key and the node id. */
  const openNodes = new Set<string>();
  const roots = new Set<string>();
  /** The file whose tree is on its way. */
  let requested = '';
  const tagIcons = new Map(Object.entries(ICON_TAGS).flatMap(([name, tags]) => {
    const svg = icons.render(name, 12);
    return tags.map(tag => [tag, svg] as const);
  }));
  const componentIcon = icons.render('component', 12), elementIcon = icons.render('square', 12);

  const icon = (tag: string) => tagIcons.get(tag.toLowerCase()) ?? (isComponent(tag) ? componentIcon : elementIcon);
  const rows = () => document.querySelectorAll<HTMLElement>('.layer-item');
  const keyOf = (frame: HTMLIFrameElement) => (frame !== artboards.home() && frame.dataset.key) || 'home';

  function openAll(nodes: ComponentTreeNode[], prefix = ''): void {
    nodes.forEach(node => { openNodes.add(prefix + node.id); openAll(node.children, prefix); });
  }

  function syncFlags(frame: HTMLIFrameElement): void {
    post(frame, { type: 'glide:set-layer-flags', ...flags.flagsFor(keyOf(frame)) });
  }

  function request(frame: HTMLIFrameElement): void {
    if (!frame.contentWindow) return;
    // Its address is set, but the page there has not replaced the blank one yet.
    if (frame.contentDocument?.URL === 'about:blank' && frame.getAttribute('src')) return;
    const key = keyOf(frame);
    void options.domTree(frame).then(answer => {
      const nodes = pageNodes(answer);
      if (!nodes.length) return;
      pageTrees.set(key, nodes);
      if (!openNodes.has(key + ':' + nodes[0].id)) openAll(nodes, key + ':');
      render();
    });
  }

  function requestMissing(frame: HTMLIFrameElement): void {
    if (!pageTrees.has(keyOf(frame))) request(frame);
  }

  function groups(): Group[] {
    const frames = artboards.frames();
    return [
      {
        key: 'home', label: normalizePathSlash(currentFile()).split('/').pop() || 'Page', meta: artboards.width() + 'px',
        frame: artboards.home(), nodes: tree?.length ? tree : pageTrees.get('home') ?? [],
      },
      ...artboards.specs().map(spec => ({
        key: spec.key, label: spec.name, meta: spec.width + 'px',
        frame: frames.find(frame => frame.dataset.key === spec.key), nodes: pageTrees.get(spec.key) ?? [],
      })),
    ];
  }

  function header(group: Group, open: boolean): HTMLElement {
    const element = document.createElement('div');
    element.className = 'layer-artboard-row' + (group.frame === artboards.active() ? ' active' : '');
    element.dataset.artboardKey = group.key;
    element.setAttribute('role', 'button');
    const show = () => {
      openArtboards.add(group.key);
      if (!group.nodes.length && group.frame) request(group.frame);
    };

    const caret = document.createElement('span');
    caret.className = 'layer-caret';
    caret.innerHTML = '<svg width="9" height="9" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" style="transform:' + (open ? 'rotate(90deg)' : 'none') + ';transition:transform 0.15s ease"><polyline points="9 18 15 12 9 6"></polyline></svg>';
    caret.addEventListener('click', event => {
      event.stopPropagation();
      if (!openArtboards.delete(group.key)) show();
      render();
    });
    const title = document.createElement('span');
    title.textContent = group.label;
    title.style.cssText = 'overflow: hidden; text-overflow: ellipsis; white-space: nowrap;';
    element.append(caret, title);
    const { locked, hidden } = flags.flagsFor(group.key);
    if (locked.length + hidden.length) {
      const badge = document.createElement('span');
      badge.className = 'layer-artboard-badge';
      badge.textContent = locked.length + hidden.length + ' hidden/locked';
      badge.title = locked.length + ' locked, ' + hidden.length + ' hidden on canvas';
      element.append(badge);
    }
    const meta = document.createElement('span');
    meta.className = 'layer-artboard-meta';
    meta.textContent = group.meta;
    element.append(meta);

    element.addEventListener('click', () => {
      if (group.frame && group.frame !== artboards.active()) artboards.activate(group.frame);
      if (openArtboards.has(group.key)) return;
      show();
      render();
    });
    pressable(element);
    return element;
  }

  function editInPlace(row: HTMLElement, node: ComponentTreeNode, source: string): void {
    if (row.querySelector('.layer-inline-input')) return;
    const before = node.text ?? '';
    const input = document.createElement('input');
    input.type = 'text';
    input.className = 'layer-inline-input';
    input.value = before;
    input.setAttribute('spellcheck', 'false');
    const type = row.querySelector<HTMLElement>('.layer-tag');
    if (type) type.style.display = 'none';
    part(row, '.layer-name').replaceChildren(input);
    input.focus();
    input.select();

    // Enter and Escape take the field away, which can also blur it.
    let done = false;
    const finish = (save: boolean) => {
      if (done) return;
      done = true;
      if (save && input.value !== before) options.editText(source, input.value, node);
      else render();
    };
    for (const type of ['click', 'dblclick', 'mousedown']) input.addEventListener(type, event => event.stopPropagation());
    input.addEventListener('keydown', event => {
      if (event.key !== 'Enter' && event.key !== 'Escape') return;
      event.preventDefault();
      event.stopPropagation();
      finish(event.key === 'Enter');
    });
    input.addEventListener('blur', () => finish(true));
  }

  function select(row: HTMLElement, node: ComponentTreeNode, source: string, group: Group, add: boolean): void {
    if (group.frame && group.frame !== artboards.active()) artboards.activate(group.frame);
    options.picking();
    const component = isComponent(node.name);
    if (add && !component) row.classList.toggle('active');
    else {
      rows().forEach(other => other.classList.remove('active'));
      row.classList.add('active');
    }
    if (component) options.pickComponent(source, node.name);
    else post(group.frame ?? artboards.active(), { type: 'glide:select-element-by-id', id: source, isShift: add });
  }

  /** The page's rows can be dragged, because its tree is the source file's. */
  function reorderable(row: HTMLElement, node: ComponentTreeNode, source: string): void {
    const isAbove = (event: DragEvent) => {
      const box = row.getBoundingClientRect();
      return event.clientY - box.top < box.height / 2;
    };
    const line = (top: string, bottom: string) => { row.style.borderTop = top; row.style.borderBottom = bottom; };
    row.setAttribute('draggable', 'true');
    row.addEventListener('dragstart', event => {
      event.dataTransfer!.setData('text/plain', source);
      row.style.opacity = '0.4';
      event.stopPropagation();
    });
    row.addEventListener('dragend', () => { row.style.opacity = ''; });
    row.addEventListener('dragover', event => {
      event.preventDefault();
      if (isAbove(event)) line(DROP_LINE, '');
      else line('', DROP_LINE);
    });
    row.addEventListener('dragleave', () => line('', ''));
    row.addEventListener('drop', event => {
      event.preventDefault();
      line('', '');
      const dragged = event.dataTransfer!.getData('text/plain');
      if (!dragged || dragged === source) return;
      const parent = findNode(tree ?? [], other => other.children.some(child => child.id === node.id));
      if (!parent || !transport.isOpen()) return;
      transport.send({
        type: 'reorder', file: currentFile() ?? '', targetId: dragged,
        parentId: sourceOf(parent.id, currentFile()), siblingId: source, position: isAbove(event) ? 'before' : 'after',
      });
    });
  }

  function rowMarkup(node: ComponentTreeNode, place: Place, open: boolean, locked: boolean, hidden: boolean): string {
    const { label, type } = describe(node);
    const id = escape(node.id), name = escape(node.name);
    const small = (icon: string) => `<i data-lucide="${icon}" style="width: 12px; height: 12px;"></i>`;
    const caret = node.children.length ? '<span class="layer-caret">' : '<span class="layer-caret" style="visibility:hidden">';
    return guides(place)
      + caret + icons.render(open && node.children.length ? 'chevron-down' : 'chevron-right', 10) + '</span>'
      + '<span class="layer-icon-svg">' + icon(node.name) + '</span>'
      + '<span class="layer-label">'
      + `<span class="layer-name layer-name-text" title="${escape(label)}">${escape(label)}</span>`
      + (type ? `<span class="layer-tag" title="${escape(type)}">${escape(type)}</span>` : '')
      + '</span><div class="layer-actions">'
      + (isComponent(node.name) ? `<button class="layer-action-btn jump-btn" data-component-name="${name}" title="Jump to <${name}> definition">${icons.render('arrow-up-right', 11)}</button>` : '')
      + `<button class="layer-action-btn edit-btn" data-node-id="${id}" title="Edit text directly">${icons.render('edit', 11)}</button>`
      + `<button class="layer-action-btn lock-btn${locked ? ' locked-state' : ''}" data-node-id="${id}" title="${locked ? 'Unlock layer on canvas' : 'Lock layer (clicks pass through on canvas)'}" aria-pressed="${locked}">${small(locked ? 'lock' : 'unlock')}</button>`
      + `<button class="layer-action-btn eye-btn${hidden ? ' hidden-state' : ''}" data-node-id="${id}" title="${hidden ? 'Show layer on canvas' : 'Hide layer on canvas only (never edits source)'}" aria-pressed="${hidden}">${small(hidden ? 'eye-off' : 'eye')}</button>`
      + '</div>';
  }

  function nodeRow(node: ComponentTreeNode, group: Group, place: Place, openKey: string): HTMLElement {
    const home = group.key === 'home';
    const source = sourceOf(node.id, currentFile());
    const locked = flags.isLocked(group.key, source), hidden = flags.isHidden(group.key, source);
    const row = document.createElement('div');
    row.className = 'layer-item';
    row.setAttribute('aria-label', 'Select ' + node.name);
    row.dataset.nodeId = node.id;
    row.dataset.artboardKey = group.key;
    row.dataset.source = source;
    row.style.paddingLeft = '6px';
    row.classList.toggle('locked-node', locked);
    row.classList.toggle('hidden-node', hidden);
    row.classList.toggle('component-root', isComponent(node.name));
    row.classList.toggle('group-container', node.name.toLowerCase() === 'div' && node.id.includes('group'));
    row.classList.toggle('active', group.frame === artboards.active() && options.selected(source));
    row.innerHTML = rowMarkup(node, place, openNodes.has(openKey), locked, hidden);
    if (home && isComponent(node.name)) roots.add(source);

    /** A button in the row, which is pressed without selecting the row. */
    const button = (selector: string, pressed: () => void) => part(row, selector).addEventListener('click', event => {
      event.preventDefault();
      event.stopPropagation();
      pressed();
    });
    const setFlag = (toggle: (key: string, source: string) => boolean) => () => {
      toggle(group.key, source);
      if (group.frame) syncFlags(group.frame);
      render();
    };
    if (isComponent(node.name)) button('.jump-btn', () => {
      transport.send({ type: 'resolve_component', file: currentFile() ?? undefined, componentName: node.name, openInEditor: true });
    });
    if (node.children.length) button('.layer-caret', () => {
      if (!openNodes.delete(openKey)) openNodes.add(openKey);
      render();
    });
    button('.edit-btn', () => editInPlace(row, node, source));
    button('.lock-btn', setFlag(flags.toggleLock));
    button('.eye-btn', setFlag(flags.toggleHide));

    row.addEventListener('click', event => {
      if (!isIn(event, '.layer-actions, .layer-caret')) select(row, node, source, group, event.shiftKey || event.ctrlKey || event.metaKey);
    });
    row.addEventListener('dblclick', event => {
      if (isIn(event, '.layer-actions, .layer-caret, .layer-inline-input')) return;
      event.preventDefault();
      event.stopPropagation();
      editInPlace(row, node, source);
    });
    const point = (message: object) => { if (group.frame === artboards.active()) post(group.frame, message); };
    row.addEventListener('mouseenter', () => point({ type: 'glide:hover-element-by-id', id: source }));
    row.addEventListener('mouseleave', () => point({ type: 'glide:hover-element-exit' }));
    pressable(row);
    if (home) reorderable(row, node, source);
    return row;
  }

  function render(): void {
    const query = dom.search.value.trim().toLowerCase();
    const listed = groups();
    let count = 0;
    roots.clear();
    dom.list.replaceChildren();
    const add = (nodes: ComponentTreeNode[], group: Group, depth: number, ancestorsLast: boolean[]) => nodes.forEach((node, index) => {
      if (query && !hasMatch(node, query)) return;
      const place = { depth, last: index === nodes.length - 1, ancestorsLast };
      const openKey = group.key === 'home' ? node.id : group.key + ':' + node.id;
      count++;
      dom.list.append(nodeRow(node, group, place, openKey));
      if (openNodes.has(openKey)) add(node.children, group, depth + 1, depth === 1 ? [] : [...ancestorsLast, place.last]);
    });
    for (const group of listed) {
      const open = openArtboards.has(group.key) || (!!query && group.nodes.some(node => hasMatch(node, query)));
      dom.list.append(header(group, open));
      if (open) add(group.nodes, group, 1, []);
    }
    dom.count.textContent = (listed.length > 1 ? listed.length + ' artboards · ' : '') + count + ' elements';
    if (!count && listed.length === 1) {
      const empty = document.createElement('div');
      empty.style.cssText = 'padding:16px;text-align:center;color:var(--text-secondary);font-size:12px;';
      empty.textContent = 'No elements found';
      dom.list.append(empty);
    }
    post(artboards.active(), { type: 'glide:update-component-roots', roots: [...roots] });
    icons.hydrate(dom.list);
  }

  dom.searchButton.addEventListener('click', () => {
    dom.searchBox.style.display = 'block';
    dom.search.focus();
  });
  dom.search.addEventListener('input', render);
  dom.search.addEventListener('keydown', event => {
    if (event.key !== 'Escape') return;
    dom.search.value = '';
    dom.search.blur();
    render();
  });

  return {
    render, icon, syncFlags, request, requestMissing,
    /** The components the panel lists from source. The canvas outlines them. */
    componentRoots: () => [...roots],
    /** The element of the page at a source. */
    find: (source: string) => findNode(tree ?? [], node => options.sameSource(sourceOf(node.id, currentFile()), source)),

    /** Lists the open file's elements, all open. An object drawn on the canvas is in the file too, but has a list of its own. */
    load(next: ComponentTreeNode[], drawnSources: string[]): void {
      const listed = (nodes: ComponentTreeNode[]): ComponentTreeNode[] => nodes
        .filter(node => !drawnSources.some(source => options.sameSource(sourceOf(node.id, currentFile()), source)))
        .map(node => ({ ...node, children: listed(node.children) }));
      tree = listed(next);
      openNodes.clear();
      openAll(tree);
      render();
      if (!options.anySelected()) return;
      requestAnimationFrame(() => document.querySelector('.layer-item.active')?.scrollIntoView({ behavior: 'smooth', block: 'nearest' }));
    },

    /** The page moved on: nothing is listed until the next tree. */
    clear(): void { tree = null; requested = ''; },
    /** A tree request was answered, so the next one may ask for the same file. */
    requestAnswered(): void { requested = ''; },

    /** An artboard's page reported its elements. */
    pageTree(frame: HTMLIFrameElement, answer: unknown): void {
      const key = keyOf(frame), home = frame === artboards.home(), nodes = pageNodes(answer);
      if (nodes.length) pageTrees.set(key, nodes);
      if (home) {
        if (tree?.length) return;
        tree = nodes;
        if (!openNodes.size) openAll(nodes);
      } else {
        if (!nodes.length) return;
        openAll(nodes, key + ':');
      }
      render();
    },

    /** The canvas selected an element: marks its row, or first asks for the tree of the file it is in. */
    follow(source: string): void {
      if (!source) return;
      const file = options.parse(source)?.file;
      if (file && !transport.isOpen()) options.openFile(file);
      else if (file && (!sameSourceFile(file, currentFile()) || !tree?.length)) {
        const asked = normalizePathSlash(file).toLowerCase();
        if (asked !== requested) {
          requested = asked;
          transport.send({ type: 'get-tree', file });
          return;
        }
      } else if (file) options.openFile(file);
      rows().forEach(row => {
        const own = row.dataset.source ?? '';
        if (!options.sameSource(own, source)) row.classList.toggle('active', row.classList.contains('active') && options.selected(own));
        else if (!row.classList.contains('active')) {
          row.classList.add('active');
          row.scrollIntoView({ block: 'nearest', behavior: 'instant' });
        }
      });
    },

    /** Marks the rows of the selected elements. */
    highlight: () => rows().forEach(row => row.classList.toggle('active', options.selected(row.dataset.source ?? ''))),
    /** Marks the rows of the element under the pointer on the canvas. */
    hover: (source: string | null) => rows().forEach(row => {
      row.classList.toggle('hovered', !!source && options.sameSource(row.dataset.source ?? '', source));
    }),

    /** An artboard got the editing stage. */
    activated(frame: HTMLIFrameElement): void {
      openArtboards.add(keyOf(frame));
      if (frame !== artboards.home()) requestMissing(frame);
      if (tree) render();
    },

    /** The canvas drew its artboards again, with these beside the page. */
    artboardsRendered(keys: Set<string>): void {
      for (const key of pageTrees.keys()) if (key !== 'home' && !keys.has(key)) pageTrees.delete(key);
      for (const frame of artboards.frames()) {
        if (frame === artboards.home()) continue;
        requestMissing(frame);
        syncFlags(frame);
      }
      if (tree || pageTrees.size) render();
    },
  };
}
