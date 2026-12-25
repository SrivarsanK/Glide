// A small DOM for editor modules that build elements: ids, classes, data attributes, the selectors the editor
// uses, listeners, sizes taken from inline styles, and iframes that keep what they are sent. `any` marks the parts
// that stand in for a DOM type without having all of it.

import parseDOMModule from 'html-dom-parser';

type Listener = (event: any) => void;

const parseDOM = (parseDOMModule as any).default || parseDOMModule;

const kebab = (name: string) => name.replace(/[A-Z]/g, letter => '-' + letter.toLowerCase());

function matches(element: FakeElement, selector: string): boolean {
  const [, tag, id, classes, attributes, not] = /^(\w+)?(#[\w-]+)?((?:\.[\w-]+)*)((?:\[[^\]]+\])*)(?::not\((.+)\))?$/.exec(selector)
    ?? (() => { throw new Error(`The fake DOM cannot match ${selector}`); })();
  return (!tag || element.tag === tag)
    && (!id || element.id === id.slice(1))
    && classes.split('.').filter(Boolean).every(name => element.classList.contains(name))
    && [...attributes.matchAll(/\[([\w-]+)(?:(\^?)="([^"]*)")?\]/g)].every(([, name, prefix, value]) => {
      const held = element.getAttribute(name);
      return value === undefined ? held !== null : prefix ? !!held?.startsWith(value) : held === value;
    })
    && !(not && matches(element, not));
}

export class FakeElement {
  parentElement: FakeElement | null = null;
  children: FakeElement[] = [];
  style: any = { removeProperty(name: string) { delete this[name]; } };
  textContent = '';
  value: any = '';
  disabled = false;
  /** How often it left its parent: a real iframe reloads each time. */
  detached = 0;
  posted: any[] = [];
  origins: string[] = [];
  contentWindow: any;
  /** What it was asked to scroll with, each time it was brought into view. */
  scrolled: object[] = [];
  private markup = '';
  private attributes = new Map<string, string>();
  private listeners: { type: string; listener: Listener; once: boolean }[] = [];
  dataset: any = new Proxy({}, {
    get: (_target, name: string) => this.getAttribute('data-' + kebab(name)) ?? undefined,
    set: (_target, name: string, value) => { this.setAttribute('data-' + kebab(name), String(value)); return true; },
  });
  classList = {
    contains: (name: string) => this.className.split(' ').includes(name),
    add: (name: string) => { this.classList.toggle(name, true); },
    remove: (name: string) => { this.classList.toggle(name, false); },
    toggle: (name: string, on = !this.classList.contains(name)) => {
      const others = this.className.split(' ').filter(item => item && item !== name);
      this.className = (on ? [...others, name] : others).join(' ');
      return on;
    },
  };

  constructor(public tag: string, id = '') {
    this.id = id;
    if (tag === 'iframe') this.contentWindow = { postMessage: (message: any, origin: string) => { this.posted.push(message); this.origins.push(origin); } };
  }

  get id() { return this.getAttribute('id') ?? ''; }
  set id(value: string) { this.setAttribute('id', value); }
  get className() { return this.getAttribute('class') ?? ''; }
  set className(value: string) { this.setAttribute('class', value); }
  get src() { return this.getAttribute('src') ?? ''; }
  set src(value: string) { this.setAttribute('src', value); }
  getAttribute(name: string) { return this.attributes.get(name) ?? null; }
  setAttribute(name: string, value: string) { this.attributes.set(name, String(value)); }
  removeAttribute(name: string) { this.attributes.delete(name); }

  get isConnected(): boolean { return this.tag === 'body' || !!this.parentElement?.isConnected; }
  /** An iframe is as large as its inline style; anything else is as large as its largest child. */
  get offsetWidth(): number { return this.tag === 'iframe' ? parseFloat(this.style.width) || 0 : Math.max(0, ...this.children.map(child => child.offsetWidth)); }
  get offsetHeight(): number { return this.tag === 'iframe' ? parseFloat(this.style.height) || 0 : Math.max(0, ...this.children.map(child => child.offsetHeight)); }
  get clientWidth() { return this.offsetWidth; }
  get clientHeight() { return this.offsetHeight; }
  getBoundingClientRect(): object { return { width: parseFloat(this.style.width) || 0 }; }
  scrollIntoView(options: object) { this.scrolled.push(options); }
  focus() {}
  blur() {}
  select() {}
  click() { this.fire('click'); }

  /** The markup it was last given, parsed into children. A child added later is not in it. */
  get innerHTML() { return this.markup; }
  set innerHTML(html: string) {
    this.replaceChildren();
    this.markup = html;
    const build = (parent: FakeElement, nodes: any[]) => nodes.forEach(node => {
      if (node.type === 'text') { parent.append(node.data); return; }
      const child = new FakeElement(node.name);
      for (const [name, value] of Object.entries(node.attribs ?? {})) child.setAttribute(name, value as string);
      build(child, node.children ?? []);
      const chosen = node.name === 'select' ? child.children.find(option => option.getAttribute('selected') !== null) ?? child.children[0] : child;
      child.value = chosen?.getAttribute('value') ?? '';
      parent.append(child);
    });
    if (html) build(this, parseDOM(html));
  }
  replaceChildren(...items: (FakeElement | string)[]) {
    [...this.children].forEach(child => child.remove());
    this.textContent = this.markup = '';
    this.append(...items);
  }
  closest(selectors: string): FakeElement | null {
    return selectors.split(/,\s*/).some(selector => matches(this, selector)) ? this : this.parentElement?.closest(selectors) ?? null;
  }

  append(...items: (FakeElement | string)[]) {
    for (const item of items) {
      if (typeof item === 'string') { this.textContent += item; continue; }
      item.remove();
      item.parentElement = this;
      this.children.push(item);
    }
  }
  appendChild(child: FakeElement) { this.append(child); return child; }
  remove() {
    if (!this.parentElement) return;
    this.parentElement.children = this.parentElement.children.filter(child => child !== this);
    this.parentElement = null;
    this.detached++;
  }

  querySelectorAll(selector: string): FakeElement[] {
    const [first, ...rest] = selector.split(/\s+(?![^[]*\])/);
    const found: FakeElement[] = [];
    const walk = (element: FakeElement) => element.children.forEach(child => { if (matches(child, first)) found.push(child); walk(child); });
    walk(this);
    return rest.length ? found.flatMap(element => element.querySelectorAll(rest.join(' '))) : found;
  }
  querySelector(selector: string) { return this.querySelectorAll(selector)[0] ?? null; }
  get options() { return this.children; }
  get lastElementChild() { return this.children.at(-1) ?? null; }
  contains(other: FakeElement | null): boolean { return !!other && (other === this || this.contains(other.parentElement)); }

  addEventListener(type: string, listener: Listener, options?: boolean | { once?: boolean }) {
    this.listeners.push({ type, listener, once: typeof options === 'object' && !!options.once });
  }
  removeEventListener(type: string, listener: Listener) {
    this.listeners = this.listeners.filter(item => item.type !== type || item.listener !== listener);
  }
  /** Runs the element's own listeners in the order they were added, and returns whether the event would go on to its ancestors. */
  fire(type: string, event: object = {}) {
    let bubbles = true;
    const full = { button: 0, pointerId: 1, ctrlKey: false, metaKey: false, currentTarget: this, target: this,
      preventDefault() {}, stopPropagation() { bubbles = false; }, ...event };
    for (const item of [...this.listeners]) {
      if (item.type !== type) continue;
      if (item.once) this.removeEventListener(type, item.listener);
      item.listener(full);
    }
    return bubbles;
  }
  dispatchEvent(event: { type: string }) { return this.fire(event.type); }
  setPointerCapture() {}
}

/** A document whose body holds the given elements. */
export function fakeDocument(...elements: FakeElement[]) {
  const body = new FakeElement('body');
  body.append(...elements);
  return {
    body,
    createElement: (tag: string) => new FakeElement(tag),
    getElementById: (id: string) => body.querySelector('#' + id),
    querySelector: (selector: string) => body.querySelector(selector),
    querySelectorAll: (selector: string) => body.querySelectorAll(selector),
  };
}

/** The canvas as the editor page lays it out: the page in its wrapper with the parts of the stage, and an empty artboard host. */
export function fakeCanvas() {
  const stageParts = ['grid-overlay', 'iframe-blocker', 'draw-preview', 'overlay-svg', 'comments-container', 'workspace-objects'];
  const page = new FakeElement('iframe', 'app-iframe');
  const wrapper = new FakeElement('div', 'frame-wrapper');
  const host = new FakeElement('div', 'breakpoint-mirrors');
  const container = new FakeElement('div', 'canvas-container');
  const breakpointsButton = new FakeElement('button', 'btn-breakpoints');
  const breakpointSelect = new FakeElement('select', 'edit-breakpoint');
  wrapper.append(page, ...stageParts.map(id => new FakeElement('div', id)));
  container.append(wrapper, host);
  return { document: fakeDocument(container, breakpointsButton, breakpointSelect), page, wrapper, host, container, breakpointsButton, breakpointSelect };
}

/** A localStorage that keeps its items in `items`. */
export function fakeStorage(items: Record<string, string> = {}) {
  return { items, getItem: (key: string) => items[key] ?? null, setItem: (key: string, value: string) => { items[key] = value; } };
}
