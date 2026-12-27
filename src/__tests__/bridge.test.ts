import { describe, expect, test, vi, beforeEach } from 'vitest';
import vm from 'vm';
import { buildBridgeScript } from '../../packages/vite-plugin/src/index.js';
import { buildGlideBridgeInlineScript } from '../../packages/server/src/ws-server.js';
import { DEFAULT_CONFIG } from '../../packages/core/src/index.js';


describe('Bridge Script Syntax & Integrity', () => {
  test('buildBridgeScript should compile without syntax error in V8', () => {
    const scriptCode = buildBridgeScript('data-gl-source', 'data-glide-hover', 'data-glide-selected', 5);
    expect(() => new vm.Script(scriptCode)).not.toThrow();
  });

  test('buildGlideBridgeInlineScript should compile without syntax error in V8', () => {
    const raw = buildGlideBridgeInlineScript(DEFAULT_CONFIG);
    const cleaned = raw.replace(/^<script[^>]*>/, '').replace(/<\/script>$/, '');
    expect(() => new vm.Script(cleaned)).not.toThrow();
  });

  test('buildGlideBridgeInlineScript should execute serializeDOMNode and sendDOMTree without runtime ReferenceError', () => {
    const raw = buildGlideBridgeInlineScript(DEFAULT_CONFIG);
    const cleaned = raw.replace(/^<script[^>]*>/, '').replace(/<\/script>$/, '');
    const messages: any[] = [];
    const sandbox = {
      window: {
        __glide_initialized__: false,
        get top() { return {}; },
        parent: {
          postMessage: (data: any) => messages.push(data)
        },
        addEventListener: () => {},
        removeEventListener: () => {},
        getComputedStyle: () => ({})
      },
      document: {
        head: { appendChild: () => {} },
        createElement: () => ({ id: '', textContent: '', appendChild: () => {} }),
        addEventListener: () => {},
        readyState: 'complete',
        body: {
          children: [
            {
              nodeType: 1,
              tagName: 'DIV',
              className: 'hero-card p-4',
              childNodes: [{ nodeType: 3, textContent: 'Hero Title' }],
              children: [],
              getAttribute: (attr: string) => (attr === 'data-gl-source' ? 'src/App.tsx:10:5' : null),
              hasAttribute: (attr: string) => attr === 'data-gl-source',
              getBoundingClientRect: () => ({ left: 10, top: 10, right: 110, bottom: 50, width: 100, height: 40 })
            }
          ]
        },
        querySelectorAll: () => [],
        querySelector: () => null
      },
      setTimeout: (fn: any) => fn(),
      clearTimeout: () => {},
      Math,
      String,
      console
    };
    (sandbox.window as any).window = sandbox.window;
    (sandbox.window as any).document = sandbox.document;

    const script = new vm.Script(cleaned);
    const context = vm.createContext(sandbox);
    expect(() => script.runInContext(context)).not.toThrow();
    expect(messages.some(m => m.type === 'glide:dom-tree')).toBe(true);
    expect(messages.some(m => m.type === 'glide:scene-nodes')).toBe(true);
    const domTreeMsg = messages.find(m => m.type === 'glide:dom-tree');
    expect(domTreeMsg.tree[0].className).toBe('hero-card p-4');
  });

  test('buildBridgeScript should execute serializeDOMNode and sendDOMTree without runtime ReferenceError', () => {
    const scriptCode = buildBridgeScript('data-gl-source', 'data-glide-hover', 'data-glide-selected', 5);
    const messages: any[] = [];
    const sandbox = {
      window: {
        __glide_initialized__: false,
        get top() { return {}; },
        parent: {
          postMessage: (data: any) => messages.push(data)
        },
        addEventListener: () => {},
        removeEventListener: () => {},
        getComputedStyle: () => ({})
      },
      document: {
        head: { appendChild: () => {} },
        createElement: () => ({ id: '', textContent: '', appendChild: () => {} }),
        addEventListener: () => {},
        readyState: 'complete',
        body: {
          firstElementChild: {
            getAttribute: () => 'src/App.tsx:1:1'
          },
          children: [
            {
              nodeType: 1,
              tagName: 'SPAN',
              className: 'badge text-sm',
              childNodes: [{ nodeType: 3, textContent: 'New' }],
              children: [],
              getAttribute: (attr: string) => (attr === 'data-gl-source' ? 'src/App.tsx:1:1' : null),
              hasAttribute: (attr: string) => attr === 'data-gl-source',
              getBoundingClientRect: () => ({ left: 20, top: 20, right: 80, bottom: 40, width: 60, height: 20 })
            }
          ]
        },
        querySelectorAll: () => [],
        querySelector: () => null
      },
      setTimeout: (fn: any) => fn(),
      clearTimeout: () => {},
      setInterval: (fn: any) => { fn(); return 123; },
      clearInterval: () => {},
      requestAnimationFrame: () => 1,
      cancelAnimationFrame: () => {},
      Math,
      String,
      console
    };
    (sandbox.window as any).window = sandbox.window;
    (sandbox.window as any).document = sandbox.document;
    (sandbox.window as any).requestAnimationFrame = sandbox.requestAnimationFrame;
    (sandbox.window as any).cancelAnimationFrame = sandbox.cancelAnimationFrame;

    const script = new vm.Script(scriptCode);
    const context = vm.createContext(sandbox);
    expect(() => script.runInContext(context)).not.toThrow();
    expect(messages.some(m => m.type === 'glide:dom-tree')).toBe(true);
    const domTreeMsg = messages.find(m => m.type === 'glide:dom-tree');
    expect(domTreeMsg.tree[0].className).toBe('badge text-sm');
  });

  test('Shift-deselecting on the canvas or from Layers omits glide:overlay so the editor does not re-select', () => {
    const scriptCode = buildBridgeScript('data-gl-source', 'data-glide-hover', 'data-glide-selected', 5);
    const messages: any[] = [];
    const windowListeners: Record<string, Function[]> = {};
    const documentListeners: Record<string, Function[]> = {};
    const attrs = new Map<string, string>([
      ['data-gl-source', 'src/App.tsx:1:1'],
      ['data-glide-selected', ''],
    ]);
    const el: any = {
      nodeType: 1,
      tagName: 'BUTTON',
      className: 'cta',
      isConnected: true,
      childNodes: [{ nodeType: 3, textContent: 'Click' }],
      children: [],
      parentNode: null,
      contentEditable: 'inherit',
      getAttribute: (attr: string) => (attrs.has(attr) ? attrs.get(attr)! : null),
      hasAttribute: (attr: string) => attrs.has(attr),
      setAttribute: (attr: string, val: string) => attrs.set(attr, val),
      removeAttribute: (attr: string) => attrs.delete(attr),
      closest: (sel: string) => (sel === '[data-gl-source]' ? el : null),
      getBoundingClientRect: () => ({ left: 20, top: 20, right: 120, bottom: 60, width: 100, height: 40 }),
    };
    const parentWindow = {
      postMessage: (data: any) => messages.push(data),
    };
    const sandbox: any = {
      window: {
        __glide_initialized__: false,
        get top() { return {}; },
        parent: parentWindow,
        location: { href: 'http://localhost:5173/', ancestorOrigins: ['http://localhost:5173'] },
        addEventListener: (ev: string, fn: Function) => { (windowListeners[ev] ||= []).push(fn); },
        removeEventListener: () => {},
        getComputedStyle: () => ({ position: 'static', marginLeft: '0px', marginTop: '0px', left: 'auto', top: 'auto' }),
      },
      document: {
        head: { appendChild: () => {} },
        referrer: 'http://localhost:5173/',
        createElement: () => ({ id: '', textContent: '', appendChild: () => {} }),
        addEventListener: (ev: string, fn: Function) => { (documentListeners[ev] ||= []).push(fn); },
        readyState: 'complete',
        body: { tagName: 'BODY', children: [el], querySelectorAll: () => [el] },
        documentElement: { tagName: 'HTML', setAttribute: () => {}, removeAttribute: () => {} },
        querySelectorAll: (sel: string) => (sel === '[data-gl-source]' || (sel === '[data-glide-selected]' && attrs.has('data-glide-selected')) ? [el] : []),
        querySelector: (sel: string) => (sel.includes('src/App.tsx:1:1') ? el : null),
      },
      URL,
      Set,
      Map,
      setTimeout: (fn: any) => fn(),
      clearTimeout: () => {},
      setInterval: () => 123,
      clearInterval: () => {},
      requestAnimationFrame: () => 1,
      cancelAnimationFrame: () => {},
      Math,
      String,
      Number,
      Boolean,
      Array,
      Object,
      parseInt,
      isFinite,
      console,
    };
    el.parentNode = sandbox.document.body;
    sandbox.window.window = sandbox.window;
    sandbox.window.document = sandbox.document;
    sandbox.window.requestAnimationFrame = sandbox.requestAnimationFrame;
    sandbox.window.cancelAnimationFrame = sandbox.cancelAnimationFrame;

    new vm.Script(scriptCode).runInContext(vm.createContext(sandbox));
    messages.length = 0;

    // 1. Canvas Shift-click deselect (sendMsgForAny)
    documentListeners.pointerdown.forEach(fn => fn({
      target: el,
      shiftKey: true,
      metaKey: false,
      ctrlKey: false,
      pointerId: 1,
      clientX: 30,
      clientY: 30,
      preventDefault: () => {},
      stopPropagation: () => {},
    }));
    expect(messages.map(m => m.type)).toEqual(['glide:element-deselected']);

    // 2. Layers-panel Shift-click deselect (sendMsg)
    attrs.set('data-glide-selected', '');
    messages.length = 0;
    windowListeners.message.forEach(fn => fn({
      source: parentWindow,
      origin: 'http://localhost:5173',
      data: { type: 'glide:select-element-by-id', id: 'src/App.tsx:1:1', isShift: true },
    }));
    expect(messages.map(m => m.type)).toEqual(['glide:element-deselected']);
  });

  test('Shift-deselecting one of two selected elements sends a refresh update for the remaining element', () => {
    const scriptCode = buildBridgeScript('data-gl-source', 'data-glide-hover', 'data-glide-selected', 5);
    const messages: any[] = [];
    const windowListeners: Record<string, Function[]> = {};
    const documentListeners: Record<string, Function[]> = {};
    const makeEl = (source: string, tagName: string, text: string) => {
      const attrs = new Map<string, string>([
        ['data-gl-source', source],
        ['data-glide-selected', ''],
      ]);
      const node: any = {
        nodeType: 1,
        tagName,
        className: 'item',
        isConnected: true,
        childNodes: [{ nodeType: 3, textContent: text }],
        children: [],
        parentNode: null,
        contentEditable: 'inherit',
        getAttribute: (attr: string) => (attrs.has(attr) ? attrs.get(attr)! : null),
        hasAttribute: (attr: string) => attrs.has(attr),
        setAttribute: (attr: string, val: string) => attrs.set(attr, val),
        removeAttribute: (attr: string) => attrs.delete(attr),
        closest: (sel: string) => (sel === '[data-gl-source]' ? node : null),
        getBoundingClientRect: () => ({ left: 20, top: 20, right: 120, bottom: 60, width: 100, height: 40 }),
      };
      return node;
    };
    const elA = makeEl('src/App.tsx:1:1', 'H1', 'Title');
    const elB = makeEl('src/App.tsx:2:1', 'P', 'Body');
    const all = [elA, elB];
    const parentWindow = { postMessage: (data: any) => messages.push(data) };
    const sandbox: any = {
      window: {
        __glide_initialized__: false,
        get top() { return {}; },
        parent: parentWindow,
        location: { href: 'http://localhost:5173/', ancestorOrigins: ['http://localhost:5173'] },
        addEventListener: (ev: string, fn: Function) => { (windowListeners[ev] ||= []).push(fn); },
        removeEventListener: () => {},
        getComputedStyle: () => ({ position: 'static', marginLeft: '0px', marginTop: '0px', left: 'auto', top: 'auto' }),
      },
      document: {
        head: { appendChild: () => {} },
        referrer: 'http://localhost:5173/',
        createElement: () => ({ id: '', textContent: '', appendChild: () => {} }),
        addEventListener: (ev: string, fn: Function) => { (documentListeners[ev] ||= []).push(fn); },
        readyState: 'complete',
        body: { tagName: 'BODY', children: all, querySelectorAll: () => all },
        documentElement: { tagName: 'HTML', setAttribute: () => {}, removeAttribute: () => {} },
        querySelectorAll: (sel: string) => {
          if (sel === '[data-gl-source]') return all;
          if (sel === '[data-glide-selected]') return all.filter(n => n.hasAttribute('data-glide-selected'));
          return [];
        },
        querySelector: (sel: string) => {
          if (sel === '[data-glide-selected]') return all.find(n => n.hasAttribute('data-glide-selected')) || null;
          return all.find(n => sel.includes(n.getAttribute('data-gl-source'))) || null;
        },
      },
      URL, Set, Map,
      setTimeout: (fn: any) => fn(),
      clearTimeout: () => {},
      setInterval: () => 123,
      clearInterval: () => {},
      requestAnimationFrame: () => 1,
      cancelAnimationFrame: () => {},
      Math, String, Number, Boolean, Array, Object, parseInt, isFinite, console,
    };
    all.forEach(n => { n.parentNode = sandbox.document.body; });
    sandbox.window.window = sandbox.window;
    sandbox.window.document = sandbox.document;
    sandbox.window.requestAnimationFrame = sandbox.requestAnimationFrame;
    sandbox.window.cancelAnimationFrame = sandbox.cancelAnimationFrame;

    new vm.Script(scriptCode).runInContext(vm.createContext(sandbox));
    messages.length = 0;

    // 1. Canvas Shift-deselect of elB leaves elA selected and refreshes elA
    documentListeners.pointerdown.forEach(fn => fn({
      target: elB,
      shiftKey: true,
      metaKey: false,
      ctrlKey: false,
      pointerId: 1,
      clientX: 30,
      clientY: 30,
      preventDefault: () => {},
      stopPropagation: () => {},
    }));
    expect(messages.map(m => ({ type: m.type, source: m.source, refresh: !!m.refresh }))).toEqual([
      { type: 'glide:element-deselected', source: 'src/App.tsx:2:1', refresh: false },
      { type: 'glide:element-selected', source: 'src/App.tsx:1:1', refresh: true },
      { type: 'glide:overlay', source: 'src/App.tsx:1:1', refresh: true },
    ]);

    // 2. Layers-panel Shift-deselect of elB leaves elA selected and refreshes elA
    elB.setAttribute('data-glide-selected', '');
    messages.length = 0;
    windowListeners.message.forEach(fn => fn({
      source: parentWindow,
      origin: 'http://localhost:5173',
      data: { type: 'glide:select-element-by-id', id: 'src/App.tsx:2:1', isShift: true },
    }));
    expect(messages.map(m => ({ type: m.type, source: m.source, refresh: !!m.refresh }))).toEqual([
      { type: 'glide:element-deselected', source: 'src/App.tsx:2:1', refresh: false },
      { type: 'glide:element-selected', source: 'src/App.tsx:1:1', refresh: true },
      { type: 'glide:overlay', source: 'src/App.tsx:1:1', refresh: true },
    ]);

    // 3. The editor names its whole selection again after a save, so the page marks exactly those elements:
    // it keeps a mark that is right, restores a lost one, and drops its own guess.
    const select = (data: object) => {
      windowListeners.message.forEach(fn => fn({ source: parentWindow, origin: 'http://localhost:5173', data: { type: 'glide:select-element-by-id', ...data } }));
      return all.filter(n => n.hasAttribute('data-glide-selected')).map(n => n.tagName);
    };
    const both = { id: 'src/App.tsx:1:1', refresh: true, others: ['src/App.tsx:2:1:ab12', 'src/App.tsx:1:1'] };
    expect(select(both)).toEqual(['H1', 'P']);
    expect(select(both)).toEqual(['H1', 'P']);
    expect(select({ id: 'src/App.tsx:2:1', refresh: true, others: ['src/App.tsx:2:1'] })).toEqual(['P']);
    // Of the rows one template line draws, the marked one is the one the user picked.
    const row = makeEl('src/App.tsx:1:1', 'LI', 'Second row');
    all.push(row);
    expect(select({ id: 'src/App.tsx:2:1', refresh: true, others: ['src/App.tsx:1:1'] })).toEqual(['P', 'LI']);
    // Frameworks reuse elements, so a save can leave a mark on one that now shows another source.
    row.setAttribute('data-gl-source', 'src/App.tsx:9:1');
    expect(select({ id: 'src/App.tsx:2:1', refresh: true, others: ['src/App.tsx:1:1', 'src/App.tsx:2:1'] })).toEqual(['H1', 'P']);

    // Two <Card>s draw the same source line. React may hand the picked one's element to its neighbour, so the usage decides.
    const card = (tag: string, line: number) => {
      const node = makeEl('src/Card.tsx:3:3', tag, tag);
      const usage = { type: function Card() {}, child: { type: 'section', stateNode: node }, memoizedProps: { 'data-gl-source': `src/App.tsx:${line}:3` } };
      all.push(Object.assign(node, { __reactFiber$x: { _debugOwner: usage } }));
      return node;
    };
    const [one, wrapper, two] = [card('ONE', 9), card('WRAPPER', 10), card('TWO', 10)];
    wrapper.setAttribute('data-gl-source', 'src/Card.tsx:2:1');
    const usage = (line: number) => ({ 'src/Card.tsx:3:3': [`src/App.tsx:${line}:3:ab12`] });
    const pick = (line: number) => ({ id: 'src/Card.tsx:3:3', refresh: true, others: ['src/Card.tsx:3:3'], owners: usage(line) });
    expect(select(pick(10))).toEqual(['TWO']);
    expect(select(pick(9))).toEqual(['ONE']);
    for (const [line, tag] of [[9, 'ONE'], [10, 'TWO']] as const) {
      expect(select({ id: 'src/App.tsx:2:1', refresh: true, others: ['src/Card.tsx:3:3', 'src/App.tsx:2:1'], owners: usage(line) })).toEqual(['P', tag]);
    }
    // The named usage is gone and another one has the mark: nothing is selected, rather than the neighbour
    // or a card that library code created, which has no usage in source.
    const library = card('LIBRARY', 12);
    delete (library as any).__reactFiber$x._debugOwner.memoizedProps['data-gl-source'];
    messages.length = 0;
    expect(select(pick(11))).toEqual([]);
    expect(messages.map(m => m.type)).toEqual(['glide:clear-selection']);
    all.splice(-1);
    // With nothing selected yet, the page may still be drawing that usage.
    messages.length = 0;
    expect(select(pick(11))).toEqual([]);
    expect(messages).toEqual([]);
    expect(select({ ...pick(11), lost: true })).toEqual([]);
    expect(messages.map(m => m.type)).toEqual(['glide:clear-selection']);
    // A server-rendered page has no records until React takes over. It cannot tell the cards apart, so the editor keeps what it knows.
    const records = [one, two].map((node: any) => node.__reactFiber$x);
    [one, two].forEach((node: any) => { delete node.__reactFiber$x; });
    messages.length = 0;
    expect(select(pick(10))).toEqual([]);
    expect(messages).toEqual([]);
    [one, two].forEach((node: any, i) => { node.__reactFiber$x = records[i]; });
    expect(select(pick(10))).toEqual(['TWO']);
    // A click on the other card wins over a selection named before it, though both have one source.
    documentListeners.pointerdown.forEach(fn => fn({ target: two, shiftKey: false, metaKey: false, ctrlKey: false, pointerId: 2, clientX: 1, clientY: 1, preventDefault() {}, stopPropagation() {} }));
    expect(select(pick(9))).toEqual(['TWO']);
    all.splice(-3);
    select({ id: 'src/App.tsx:2:1' });

    // 4. A rebuilt page that lost the element tells the editor, which names it by its new line. Only a page
    // that cannot find that one either has nothing selected.
    const replies = (data: object) => { messages.length = 0; select(data); return messages.map(m => [m.type, !!m.lost]); };
    expect(replies({ id: 'src/App.tsx:40:1', refresh: true })).toEqual([]);
    Object.assign(elB, { isConnected: false });
    all.splice(all.indexOf(elB), 1);
    messages.length = 0;
    sandbox.window.__glide_update_selection_node__();
    expect(messages.map(m => [m.type, !!m.lost])).toEqual([['glide:clear-selection', true]]);
    // A page that just loaded had nothing to lose: its app may not have drawn the element yet.
    expect(replies({ id: 'src/App.tsx:40:1', refresh: true })).toEqual([]);
    expect(replies({ id: 'src/App.tsx:40:1', refresh: true, lost: true })).toEqual([['glide:clear-selection', false]]);
  });

  test('proxy bridge shares the unified bridge implementation with Vite bridge', () => {
    const raw = buildGlideBridgeInlineScript(DEFAULT_CONFIG);
    expect(raw).toContain('glide:optimistic-style');
    expect(raw).toContain('glide:preview-style');
    expect(raw).toContain('glide:clear-preview');
    expect(raw).toContain('glide:resize-start');
    expect(raw).toContain('glide:scroll-by');
    expect(raw).toContain('glide:marquee-start');
  });

  test('right-click never starts a phantom drag and zero-button pointermove cancels dragCandidate', () => {
    const scriptCode = buildBridgeScript('data-gl-source', 'data-glide-hover', 'data-glide-selected', 5);
    const messages: any[] = [];
    const docListeners: Record<string, Function[]> = {};
    const attrs = new Map<string, string>([['data-gl-source', 'src/App.tsx:1:1']]);
    const el: any = {
      nodeType: 1, tagName: 'DIV', className: 'box', isConnected: true,
      childNodes: [{ nodeType: 3, textContent: 'Box' }], children: [], parentNode: null,
      contentEditable: 'inherit', style: { setProperty() {}, removeProperty() {}, getPropertyValue: () => '', getPropertyPriority: () => '' },
      getAttribute: (a: string) => attrs.get(a) ?? null, hasAttribute: (a: string) => attrs.has(a),
      setAttribute: (a: string, v: string) => attrs.set(a, v), removeAttribute: (a: string) => attrs.delete(a),
      closest: (s: string) => (s === '[data-gl-source]' ? el : null),
      getBoundingClientRect: () => ({ left: 10, top: 10, right: 110, bottom: 50, width: 100, height: 40 }),
    };
    const sandbox: any = {
      window: {
        __glide_initialized__: false, get top() { return {}; },
        parent: { postMessage: (d: any) => messages.push(d) },
        location: { href: 'http://localhost:5173/', ancestorOrigins: ['http://localhost:5173'] },
        addEventListener: () => {}, removeEventListener: () => {},
        getComputedStyle: () => ({ position: 'static', marginLeft: '0px', marginTop: '0px', left: 'auto', top: 'auto', transform: 'none' }),
      },
      document: {
        head: { appendChild: () => {} }, referrer: 'http://localhost:5173/',
        createElement: () => ({ id: '', textContent: '', appendChild: () => {} }),
        addEventListener: (ev: string, fn: Function) => { (docListeners[ev] ||= []).push(fn); },
        readyState: 'complete',
        body: { tagName: 'BODY', children: [el], querySelectorAll: () => [el] },
        documentElement: { tagName: 'HTML', setAttribute: () => {}, removeAttribute: () => {} },
        querySelectorAll: () => [el], querySelector: () => el,
      },
      URL, Set, Map, setTimeout: () => 1, clearTimeout: () => {}, setInterval: () => 1, clearInterval: () => {},
      requestAnimationFrame: () => 1, cancelAnimationFrame: () => {}, Math, String, Number, Boolean, Array, Object, parseInt, isFinite, console,
    };
    el.parentNode = sandbox.document.body;
    sandbox.window.window = sandbox.window;
    sandbox.window.document = sandbox.document;
    sandbox.window.requestAnimationFrame = sandbox.requestAnimationFrame;
    sandbox.window.cancelAnimationFrame = sandbox.cancelAnimationFrame;

    new vm.Script(scriptCode).runInContext(vm.createContext(sandbox));
    messages.length = 0;

    // Right-click pointerdown (button: 2) followed by mouse move with no buttons held (buttons: 0)
    docListeners.pointerdown.forEach(fn => fn({ target: el, button: 2, buttons: 2, pointerId: 1, clientX: 20, clientY: 20, preventDefault() {}, stopPropagation() {} }));
    docListeners.pointermove.forEach(fn => fn({ target: el, buttons: 0, pointerId: 1, clientX: 80, clientY: 60, preventDefault() {}, stopPropagation() {} }));
    expect(messages.some(m => m.type === 'glide:element-drag-start')).toBe(false);
    expect(messages.some(m => m.type === 'glide:element-selected')).toBe(false);

    // Left-click down then move with buttons: 0 (e.g. released outside iframe) cancels dragCandidate
    docListeners.pointerdown.forEach(fn => fn({ target: el, button: 0, buttons: 1, pointerId: 2, clientX: 20, clientY: 20, preventDefault() {}, stopPropagation() {} }));
    messages.length = 0;
    docListeners.pointermove.forEach(fn => fn({ target: el, buttons: 0, pointerId: 2, clientX: 80, clientY: 60, preventDefault() {}, stopPropagation() {} }));
    expect(messages.some(m => m.type === 'glide:element-drag-start')).toBe(false);
  });

  function setupDragBridge() {
    const scriptCode = buildBridgeScript('data-gl-source', 'data-glide-hover', 'data-glide-selected', 5);
    const messages: any[] = [];
    const docListeners: Record<string, Function[]> = {};
    const winListeners: Record<string, Function[]> = {};
    const attrs = new Map<string, string>([['data-gl-source', 'src/App.tsx:1:1']]);
    const el: any = {
      nodeType: 1, tagName: 'DIV', className: 'box', isConnected: true,
      childNodes: [{ nodeType: 3, textContent: 'Box' }], children: [], parentNode: null,
      contentEditable: 'inherit', style: { setProperty() {}, removeProperty() {}, getPropertyValue: () => '', getPropertyPriority: () => '' },
      getAttribute: (a: string) => attrs.get(a) ?? null, hasAttribute: (a: string) => attrs.has(a),
      setAttribute: (a: string, v: string) => attrs.set(a, v), removeAttribute: (a: string) => attrs.delete(a),
      closest: (s: string) => (s === '[data-gl-source]' ? el : null),
      getBoundingClientRect: () => ({ left: 10, top: 10, right: 110, bottom: 50, width: 100, height: 40 }),
    };
    const parentWindow = { postMessage: (d: any) => messages.push(d) };
    const sandbox: any = {
      window: {
        __glide_initialized__: false, get top() { return {}; }, parent: parentWindow,
        location: { href: 'http://localhost:5173/', ancestorOrigins: ['http://localhost:5173'] },
        addEventListener: (ev: string, fn: Function) => { (winListeners[ev] ||= []).push(fn); }, removeEventListener: () => {},
        getComputedStyle: () => ({ position: 'static', marginLeft: '0px', marginTop: '0px', left: 'auto', top: 'auto', transform: 'none' }),
      },
      document: {
        head: { appendChild: () => {} }, referrer: 'http://localhost:5173/',
        createElement: () => ({ id: '', textContent: '', appendChild: () => {} }),
        addEventListener: (ev: string, fn: Function) => { (docListeners[ev] ||= []).push(fn); },
        readyState: 'complete',
        body: { tagName: 'BODY', children: [el], querySelectorAll: () => [el] },
        documentElement: { tagName: 'HTML', setAttribute: () => {}, removeAttribute: () => {} },
        querySelectorAll: () => [el], querySelector: () => el,
      },
      URL, Set, Map, setTimeout: () => 1, clearTimeout: () => {}, setInterval: () => 1, clearInterval: () => {},
      requestAnimationFrame: () => 1, cancelAnimationFrame: () => {}, Math, String, Number, Boolean, Array, Object, parseInt, isFinite, console,
    };
    el.parentNode = sandbox.document.body;
    sandbox.window.window = sandbox.window;
    sandbox.window.document = sandbox.document;
    sandbox.window.requestAnimationFrame = sandbox.requestAnimationFrame;
    sandbox.window.cancelAnimationFrame = sandbox.cancelAnimationFrame;
    new vm.Script(scriptCode).runInContext(vm.createContext(sandbox));
    const send = (data: any) => (winListeners.message || []).forEach(fn => fn({ source: parentWindow, origin: 'http://localhost:5173', data }));
    const pointer = (type: string, x: number, y: number, buttons: number, pointerId = 1) =>
      (docListeners[type] || []).forEach(fn => fn({ target: el, button: 0, buttons, pointerId, clientX: x, clientY: y, preventDefault() {}, stopPropagation() {} }));
    return { el, sandbox, pointer, send, messages, docListeners };
  }

  test('measures siblings once per drag, never on clicks or for the dragged subtree', () => {
    const { el, pointer, send, messages } = setupDragBridge();
    let reads = 0;
    let left = 42;
    const sibling = { getBoundingClientRect() {
      reads++;
      return { left, right: left + 30, top: 80, bottom: 100, width: 30, height: 20 };
    } };
    const child = { getBoundingClientRect() { throw new Error('dragged child measured'); } };
    el.contains = (other: unknown) => other === child || other === el;
    el.parentNode.querySelectorAll = () => [el, child, sibling];

    pointer('pointerdown', 20, 20, 1);
    pointer('pointermove', 22, 20, 1);
    pointer('pointerup', 22, 20, 0);
    expect(reads).toBe(0);
    for (const target of [42, 38]) {
      left = target;
      pointer('pointerdown', 20, 20, 1);
      pointer('pointermove', 40, 20, 1);
      pointer('pointermove', 50, 20, 1);
      send({ type: 'glide:end-drag', pointerId: 1 });
      expect(messages.find(m => m.type === 'glide:element-drag-end')).toMatchObject({ dx: target - 10 });
      messages.length = 0;
    }
    expect(reads).toBe(2);
  });

  test('a drag snaps to an equal gap that overflows the parent', () => {
    const { el, pointer, send, messages } = setupDragBridge();
    const box = (left: number, right: number) => ({
      getBoundingClientRect: () => ({ left, right, top: 10, bottom: 50, width: right - left, height: 40 }),
    });
    el.contains = (other: unknown) => other === el;
    el.parentNode = { ...box(200, 270), tagName: 'DIV', querySelectorAll: () => [box(200, 220), box(260, 280), el] };

    pointer('pointerdown', 20, 20, 1);
    pointer('pointermove', 328, 20, 1);
    send({ type: 'glide:end-drag', pointerId: 1 });
    // 40px after the card that ends at 280, from a box that starts at 10.
    expect(messages.find(m => m.type === 'glide:element-drag-end')).toMatchObject({ dx: 310 });
  });

  test('a drag ends when the editor takes the release, and a cancelled drag tells the editor', () => {
    const { el, sandbox, pointer, send, messages, docListeners } = setupDragBridge();

    pointer('pointerdown', 20, 20, 1);
    pointer('pointermove', 50, 40, 1);
    expect(messages.some(m => m.type === 'glide:element-drag-start')).toBe(true);
    messages.length = 0;
    // Another pointer lifting, on the page or over the editor, leaves this drag going.
    pointer('pointerup', 90, 90, 0, 2);
    send({ type: 'glide:end-drag', pointerId: 2 });
    expect(messages.some(m => m.type === 'glide:element-drag-end')).toBe(false);
    // The release landed on the editor, so the page never saw it: the editor ends the drag where the page last saw the pointer.
    send({ type: 'glide:end-drag', pointerId: 1 });
    expect(messages.find(m => m.type === 'glide:element-drag-end')).toMatchObject({ clientX: 50, clientY: 40 });
    messages.length = 0;
    send({ type: 'glide:end-drag', pointerId: 1 });
    expect(messages.some(m => m.type === 'glide:element-drag-end')).toBe(false);

    pointer('pointerdown', 20, 20, 1);
    pointer('pointermove', 50, 40, 1);
    messages.length = 0;
    (docListeners.pointercancel || []).forEach(fn => fn({}));
    expect(messages.some(m => m.type === 'glide:element-drag-cancel')).toBe(true);

    // Staged offset -> drag -> staged replay -> Discard must restore the original pre-staged style on the active artboard.
    const dragProps = new Map<string, { value: string; priority: string }>([
      ['position', { value: 'relative', priority: '' }],
      ['left', { value: '10px', priority: 'important' }],
      ['top', { value: '5px', priority: '' }],
    ]);
    el.style = {
      getPropertyValue: (p: string) => dragProps.get(p)?.value ?? '',
      getPropertyPriority: (p: string) => dragProps.get(p)?.priority ?? '',
      setProperty: (p: string, v: string, prio = '') => { dragProps.set(p, { value: v, priority: prio }); },
      removeProperty: (p: string) => { dragProps.delete(p); },
    };
    sandbox.window.getComputedStyle = () => ({ position: 'relative', left: dragProps.get('left')?.value ?? '0px', top: dragProps.get('top')?.value ?? '0px', transform: 'none' });
    send({ type: 'glide:preview-style', sourceId: 'src/App.tsx:1:1', styles: { left: '20px' } });
    expect(dragProps.get('left')).toEqual({ value: '20px', priority: '' });
    pointer('pointerdown', 20, 20, 1);
    pointer('pointermove', 30, 20, 1);
    send({ type: 'glide:end-drag', pointerId: 1 });
    expect(dragProps.get('left')).toEqual({ value: '30px', priority: '' });
    // Editor replays the staged drag result; original 10px !important baseline must stay intact.
    send({ type: 'glide:preview-style', sourceId: 'src/App.tsx:1:1', styles: { position: 'relative', left: '30px', top: '5px' } });
    send({ type: 'glide:clear-preview', sourceId: 'src/App.tsx:1:1' });
    expect(dragProps.get('left')).toEqual({ value: '10px', priority: 'important' });
    expect(dragProps.get('top')).toEqual({ value: '5px', priority: '' });
  });

  test('double-click inline edit cleans up keydown on blur, emits only glide:inline-text-edit, and preview blocks scroll/resize', () => {
    const scriptCode = buildBridgeScript('data-gl-source', 'data-glide-hover', 'data-glide-selected', 5);
    const messages: any[] = [];
    const winListeners: Record<string, Function[]> = {};
    const docListeners: Record<string, Function[]> = {};
    const elListeners: Record<string, Function[]> = {};
    const attrs = new Map<string, string>([['data-gl-source', 'src/App.tsx:1:1']]);
    const el: any = {
      nodeType: 1, tagName: 'P', className: 'copy', isConnected: true,
      textContent: 'Alpha Text', childNodes: [{ nodeType: 3, textContent: 'Alpha Text' }], children: [], parentNode: null,
      contentEditable: 'inherit', isContentEditable: false,
      style: {
        outline: '', outlineOffset: '',
        setProperty(p: string, v: string) { this[p] = v; },
        removeProperty(p: string) { this[p] = ''; },
        getPropertyValue(p: string) { return this[p] || ''; },
        getPropertyPriority: () => '',
      } as Record<string, any>,
      focus() {},
      blur() { (elListeners.blur || []).slice().forEach(fn => fn()); },
      addEventListener(ev: string, fn: Function) { (elListeners[ev] ||= []).push(fn); },
      removeEventListener(ev: string, fn: Function) { elListeners[ev] = (elListeners[ev] || []).filter(f => f !== fn); },
      getAttribute: (a: string) => attrs.get(a) ?? null, hasAttribute: (a: string) => attrs.has(a),
      setAttribute: (a: string, v: string) => attrs.set(a, v), removeAttribute: (a: string) => attrs.delete(a),
      closest: (s: string) => (s === '[data-gl-source]' ? el : null),
      getBoundingClientRect: () => ({ left: 10, top: 10, right: 110, bottom: 30, width: 100, height: 20 }),
    };
    const parentWindow = { postMessage: (d: any) => messages.push(d) };
    const sandbox: any = {
      window: {
        __glide_initialized__: false, get top() { return {}; }, parent: parentWindow,
        location: { href: 'http://localhost:5173/', ancestorOrigins: ['http://localhost:5173'] },
        addEventListener: (ev: string, fn: Function) => { (winListeners[ev] ||= []).push(fn); },
        removeEventListener: () => {},
        getComputedStyle: () => ({ position: 'static', transform: 'none' }),
        getSelection: () => null,
      },
      document: {
        head: { appendChild: () => {} }, referrer: 'http://localhost:5173/',
        createElement: () => ({ id: '', textContent: '', appendChild: () => {} }),
        createRange: () => ({ selectNodeContents() {} }),
        addEventListener: (ev: string, fn: Function) => { (docListeners[ev] ||= []).push(fn); },
        readyState: 'complete',
        body: { tagName: 'BODY', children: [el], querySelectorAll: () => [el] },
        documentElement: { tagName: 'HTML', setAttribute: () => {}, removeAttribute: () => {} },
        querySelectorAll: () => [el], querySelector: () => el,
      },
      URL, Set, Map, setTimeout: () => 1, clearTimeout: () => {}, setInterval: () => 1, clearInterval: () => {},
      requestAnimationFrame: () => 1, cancelAnimationFrame: () => {}, Math, String, Number, Boolean, Array, Object, parseInt, isFinite, console,
    };
    el.parentNode = sandbox.document.body;
    sandbox.window.window = sandbox.window;
    sandbox.window.document = sandbox.document;
    sandbox.window.requestAnimationFrame = sandbox.requestAnimationFrame;
    sandbox.window.cancelAnimationFrame = sandbox.cancelAnimationFrame;

    new vm.Script(scriptCode).runInContext(vm.createContext(sandbox));
    messages.length = 0;

    // Edit #1: change to "Second Edit" and commit via blur
    docListeners.dblclick.forEach(fn => fn({ target: el, clientX: 20, clientY: 20, preventDefault() {}, stopPropagation() {} }));
    el.textContent = 'Second Edit';
    el.blur();
    expect(messages.filter(m => m.type === 'glide:inline-text-edit')).toHaveLength(1);
    expect(messages.filter(m => m.type === 'glide:text-edited')).toHaveLength(0);
    expect(elListeners.keydown || []).toHaveLength(0);

    // Edit #2: type "Aborted Gamma" then press Escape -> must revert to "Second Edit", NOT "Alpha Text"
    docListeners.dblclick.forEach(fn => fn({ target: el, clientX: 20, clientY: 20, preventDefault() {}, stopPropagation() {} }));
    el.textContent = 'Aborted Gamma';
    (elListeners.keydown || []).slice().forEach(fn => fn({ key: 'Escape', preventDefault() {} }));
    expect(el.textContent).toBe('Second Edit');

    // Preview mode must ignore scroll and resize events (never resurrect selection overlay)
    windowMessage({ type: 'glide:set-interaction-mode', enabled: true });
    messages.length = 0;
    (winListeners.scroll || []).forEach(fn => fn());
    (winListeners.resize || []).forEach(fn => fn());
    expect(messages.some(m => m.type === 'glide:overlay' || m.type === 'glide:element-selected')).toBe(false);

    // Preview style and clear-preview must resolve remapped :hash source IDs
    windowMessage({ type: 'glide:set-interaction-mode', enabled: false });
    windowMessage({ type: 'glide:preview-style', sourceId: 'src/App.tsx:1:1:deadbeef', styles: { color: 'red' } });
    expect(el.style.color).toBe('red');
    windowMessage({ type: 'glide:clear-preview', sourceId: 'src/App.tsx:1:1:deadbeef' });
    expect(el.style.color).toBe('');
    expect(el.textContent).toBe('Alpha Text');

    // Staged Inspector text A followed by inline edit B and replay B must still restore original O on Before/Discard.
    windowMessage({ type: 'glide:preview-text', source: 'src/App.tsx:1:1', value: 'Staged A' });
    expect(el.textContent).toBe('Staged A');
    docListeners.dblclick.forEach(fn => fn({ target: el, clientX: 20, clientY: 20, preventDefault() {}, stopPropagation() {} }));
    el.textContent = 'Inline B';
    el.blur();
    windowMessage({ type: 'glide:preview-text', source: 'src/App.tsx:1:1', value: 'Inline B' });
    windowMessage({ type: 'glide:clear-preview', sourceId: 'src/App.tsx:1:1' });
    expect(el.textContent).toBe('Alpha Text');

    // An intervening page-owned text change after inline commit still survives Discard.
    windowMessage({ type: 'glide:preview-text', source: 'src/App.tsx:1:1', value: 'Staged C' });
    el.textContent = 'App Owned Live';
    windowMessage({ type: 'glide:clear-preview', sourceId: 'src/App.tsx:1:1' });
    expect(el.textContent).toBe('App Owned Live');

    function windowMessage(data: any) {
      (winListeners.message || []).forEach(fn => fn({ source: parentWindow, origin: 'http://localhost:5173', data }));
    }
  });

  test('Instant previews never touch the page-owned style attribute and end with their save', () => {
    const scriptCode = buildBridgeScript('data-gl-source', 'data-glide-hover', 'data-glide-selected', 5);
    const winListeners: Record<string, Function[]> = {};
    const attrs = new Map<string, string>([['data-gl-source', 'src/App.tsx:1:1']]);
    const pageNodes = [{ nodeType: 3, nodeValue: 'You clicked ' }, { nodeType: 3, nodeValue: '0' }, { nodeType: 3, nodeValue: ' times' }];
    let nodes: any[] = pageNodes.slice();
    const el: any = {
      nodeType: 1, tagName: 'P', className: 'copy', isConnected: true, children: [], parentNode: null,
      style: { color: '' },
      get childNodes() { return nodes; },
      get firstChild() { return nodes[0] || null; },
      get textContent() { return nodes.map(n => n.nodeValue).join(''); },
      set textContent(value: string) { nodes = value ? [{ nodeType: 3, nodeValue: value }] : []; },
      appendChild(node: any) { nodes.push(node); return node; },
      addEventListener() {}, removeEventListener() {},
      getAttribute: (a: string) => attrs.get(a) ?? null, hasAttribute: (a: string) => attrs.has(a),
      setAttribute: (a: string, v: string) => attrs.set(a, v), removeAttribute: (a: string) => attrs.delete(a),
      closest: () => el,
      getBoundingClientRect: () => ({ left: 0, top: 0, right: 10, bottom: 10, width: 10, height: 10 }),
    };
    const rules: any[] = [];
    const sheet = {
      cssRules: rules,
      insertRule(text: string, index: number) { const decls: Record<string, string> = {}; rules.splice(index, 0, { text, decls, style: { setProperty: (n: string, v: string, p: string) => { decls[n] = v + ' !' + p; } } }); return index; },
      deleteRule(index: number) { rules.splice(index, 1); },
    };
    let styleNode: any = null;
    const timers: Function[] = [];
    const parentWindow = { postMessage: () => {} };
    const sandbox: any = {
      window: {
        __glide_initialized__: false, get top() { return {}; }, parent: parentWindow,
        location: { href: 'http://localhost:5173/', ancestorOrigins: ['http://localhost:5173'] },
        addEventListener: (ev: string, fn: Function) => { (winListeners[ev] ||= []).push(fn); },
        removeEventListener: () => {},
        getComputedStyle: () => ({ position: 'static', transform: 'none' }),
        getSelection: () => null,
      },
      document: {
        head: { appendChild: (node: any) => { styleNode = node; } }, referrer: 'http://localhost:5173/',
        createElement: () => ({ id: '', textContent: '', appendChild: () => {}, sheet }),
        getElementById: (id: string) => (styleNode && styleNode.id === id ? styleNode : null),
        addEventListener: () => {},
        readyState: 'complete',
        body: { tagName: 'BODY', children: [el], querySelectorAll: () => [el] },
        documentElement: { tagName: 'HTML', setAttribute: () => {}, removeAttribute: () => {} },
        querySelectorAll: () => [el], querySelector: () => el,
      },
      URL, Set, Map, setTimeout: (fn: Function) => timers.push(fn), clearTimeout: () => {}, setInterval: () => 1, clearInterval: () => {},
      requestAnimationFrame: () => 1, cancelAnimationFrame: () => {}, Math, String, Number, Boolean, Array, Object, parseInt, isFinite, console,
    };
    el.parentNode = sandbox.document.body;
    sandbox.window.window = sandbox.window;
    sandbox.window.document = sandbox.document;
    new vm.Script(scriptCode).runInContext(vm.createContext(sandbox));
    timers.length = 0;
    const send = (data: any) => (winListeners.message || []).forEach(fn => fn({ source: parentWindow, origin: 'http://localhost:5173', data }));

    // The preview is a stylesheet rule; the element's own style is left to the page.
    send({ type: 'glide:optimistic-style', id: 'src/App.tsx:1:1', styles: { paddingTop: '12px' } });
    expect(el.style).toEqual({ color: '' });
    const id = attrs.get('data-glide-optimistic');
    expect(rules).toHaveLength(1);
    expect(rules[0].text).toBe('[data-glide-optimistic="' + id + '"]{}');
    expect(rules[0].decls).toEqual({ 'padding-top': '12px !important' });

    // A refused save drops the preview at once.
    send({ type: 'glide:clear-optimistic', settle: false });
    expect(attrs.has('data-glide-optimistic')).toBe(false);
    expect(rules).toHaveLength(0);

    // A saved text preview ends after the page re-renders, and puts back the page's own text nodes.
    send({ type: 'glide:optimistic-text', source: 'src/App.tsx:1:1', value: 'Edited' });
    expect(el.textContent).toBe('Edited');
    send({ type: 'glide:clear-optimistic', settle: true });
    expect(el.textContent).toBe('Edited');
    timers.forEach(fn => fn());
    expect(nodes).toEqual(pageNodes);
    expect(nodes[1]).toBe(pageNodes[1]);

    // Text the page already re-rendered over the preview stays.
    send({ type: 'glide:optimistic-text', source: 'src/App.tsx:1:1', value: 'Draft' });
    el.textContent = 'Saved by the page';
    send({ type: 'glide:clear-optimistic', settle: false });
    expect(el.textContent).toBe('Saved by the page');

    // A lone text node: React writes the saved text into the preview's node in place, and it must stay.
    send({ type: 'glide:optimistic-text', source: 'src/App.tsx:1:1', value: 'New title' });
    nodes[0].nodeValue = 'New title';
    timers.length = 0;
    send({ type: 'glide:clear-optimistic', settle: true });
    timers.forEach(fn => fn());
    expect(el.textContent).toBe('New title');

    // A refused edit of a lone text node puts the page's node back.
    const pageNode = nodes[0];
    send({ type: 'glide:optimistic-text', source: 'src/App.tsx:1:1', value: 'Refused' });
    send({ type: 'glide:clear-optimistic', settle: false });
    expect(nodes[0]).toBe(pageNode);
    expect(el.textContent).toBe('New title');

    // Text the page writes into the preview's own node survives a refused save.
    send({ type: 'glide:optimistic-text', source: 'src/App.tsx:1:1', value: 'Draft' });
    nodes[0].nodeValue = 'Current';
    send({ type: 'glide:clear-optimistic', settle: false });
    expect(el.textContent).toBe('Current');

    // A scoped clear drops only the target element's optimistic style without touching pending optimistic text.
    send({ type: 'glide:optimistic-style', id: 'src/App.tsx:1:1', styles: { width: '180px' } });
    send({ type: 'glide:optimistic-text', source: 'src/App.tsx:1:1', value: 'Pending text' });
    expect(attrs.has('data-glide-optimistic')).toBe(true);
    expect(rules).toHaveLength(1);
    send({ type: 'glide:clear-optimistic', settle: false, sourceId: 'src/App.tsx:1:1' });
    expect(attrs.has('data-glide-optimistic')).toBe(false);
    expect(rules).toHaveLength(0);
    expect(el.textContent).toBe('Pending text');
  });

  test('property-scoped clear keeps sibling styles and other elements, and input text previews roll back on reject', () => {
    const scriptCode = buildBridgeScript('data-gl-source', 'data-glide-hover', 'data-glide-selected', 5);
    const winListeners: Record<string, Function[]> = {};
    const makeEl = (tagName: string, source: string, extra: Record<string, unknown> = {}) => {
      const attrs = new Map<string, string>([['data-gl-source', source]]);
      const item: any = {
        tagName,
        children: [],
        childNodes: [],
        style: {},
        getAttribute: (a: string) => attrs.get(a) ?? null,
        hasAttribute: (a: string) => attrs.has(a),
        setAttribute: (a: string, v: string) => attrs.set(a, v),
        removeAttribute: (a: string) => attrs.delete(a),
        closest: () => item,
        getBoundingClientRect: () => ({ left: 0, top: 0, right: 10, bottom: 10, width: 10, height: 10 }),
        ...extra,
      };
      return { item, attrs };
    };
    const first = makeEl('DIV', 'src/App.tsx:1:1');
    const second = makeEl('DIV', 'src/Other.tsx:1:1');
    const input = makeEl('INPUT', 'src/Form.tsx:1:1', { value: 'Original' });
    const all = [first.item, second.item, input.item];
    const rules: any[] = [];
    const sheet = {
      cssRules: rules,
      insertRule(text: string, index: number) {
        const decls: Record<string, string> = {};
        rules.splice(index, 0, { text, decls, style: { setProperty: (n: string, v: string, p: string) => { decls[n] = v + ' !' + p; } } });
        return index;
      },
      deleteRule(index: number) { rules.splice(index, 1); },
    };
    let styleNode: any = null;
    const timers: Function[] = [];
    const parentWindow = { postMessage: () => {} };
    const sandbox: any = {
      window: {
        __glide_initialized__: false, get top() { return {}; }, parent: parentWindow,
        location: { href: 'http://localhost:5173/', ancestorOrigins: ['http://localhost:5173'] },
        addEventListener: (ev: string, fn: Function) => { (winListeners[ev] ||= []).push(fn); },
        removeEventListener: () => {},
        getComputedStyle: () => ({ position: 'static', transform: 'none' }),
        getSelection: () => null,
      },
      document: {
        head: { appendChild: (node: any) => { styleNode = node; } }, referrer: 'http://localhost:5173/',
        createElement: () => ({ id: '', textContent: '', appendChild: () => {}, sheet }),
        getElementById: (id: string) => (styleNode && styleNode.id === id ? styleNode : null),
        addEventListener: () => {},
        readyState: 'complete',
        body: { tagName: 'BODY', children: all, querySelectorAll: () => all },
        documentElement: { tagName: 'HTML', setAttribute: () => {}, removeAttribute: () => {} },
        querySelectorAll: () => all,
        querySelector: (selector: string) => all.find(node => selector.includes(node.getAttribute('data-gl-source'))) ?? null,
      },
      URL, Set, Map, setTimeout: (fn: Function) => timers.push(fn), clearTimeout: () => {}, setInterval: () => 1, clearInterval: () => {},
      requestAnimationFrame: () => 1, cancelAnimationFrame: () => {}, Math, String, Number, Boolean, Array, Object, parseInt, isFinite, console,
    };
    sandbox.window.window = sandbox.window;
    sandbox.window.document = sandbox.document;
    new vm.Script(scriptCode).runInContext(vm.createContext(sandbox));
    timers.length = 0;
    const send = (data: any) => (winListeners.message || []).forEach(fn => fn({ source: parentWindow, origin: 'http://localhost:5173', data }));

    // Style two distinct elements; first also gets a resize width alongside a pending color edit.
    send({ type: 'glide:optimistic-style', id: 'src/App.tsx:1:1', styles: { color: 'blue', width: '180px' } });
    send({ type: 'glide:optimistic-style', id: 'src/Other.tsx:1:1', styles: { backgroundColor: 'red' } });
    expect(rules).toHaveLength(2);

    // Property-scoped clear drops only width on first, preserving color on first AND backgroundColor on second.
    send({ type: 'glide:clear-optimistic', settle: false, sourceId: 'src/App.tsx:1:1', properties: ['width'] });
    expect(first.attrs.has('data-glide-optimistic')).toBe(true);
    expect(second.attrs.has('data-glide-optimistic')).toBe(true);
    expect(rules).toHaveLength(2);
    expect(rules[0].decls).toEqual({ color: 'blue !important' });
    expect(rules[1].decls).toEqual({ 'background-color': 'red !important' });

    // Full scoped clear drops first while keeping second element's attribute and style rule intact.
    send({ type: 'glide:clear-optimistic', settle: false, sourceId: 'src/App.tsx:1:1' });
    expect(first.attrs.has('data-glide-optimistic')).toBe(false);
    expect(second.attrs.has('data-glide-optimistic')).toBe(true);
    expect(rules).toHaveLength(1);
    expect(rules[0].decls).toEqual({ 'background-color': 'red !important' });

    // Rejected Instant text edit on <input> restores original value; accepted edit keeps new value.
    send({ type: 'glide:optimistic-text', source: 'src/Form.tsx:1:1', value: 'Rejected draft' });
    expect(input.item.value).toBe('Rejected draft');
    send({ type: 'glide:clear-optimistic', settle: false });
    expect(input.item.value).toBe('Original');

    send({ type: 'glide:optimistic-text', source: 'src/Form.tsx:1:1', value: 'Saved value' });
    expect(input.item.value).toBe('Saved value');
    timers.length = 0;
    send({ type: 'glide:clear-optimistic', settle: true });
    // Before the 1s settle timer fires, a later rejected edit B must roll back to saved A, not Original.
    send({ type: 'glide:optimistic-text', source: 'src/Form.tsx:1:1', value: 'Rejected B' });
    expect(input.item.value).toBe('Rejected B');
    send({ type: 'glide:clear-optimistic', settle: false });
    expect(input.item.value).toBe('Saved value');

    // Excluded settlement rolls back earlier rejected text + non-resize styles while preserving active resize width.
    send({ type: 'glide:optimistic-style', id: 'src/App.tsx:1:1', styles: { color: 'green' } });
    send({ type: 'glide:optimistic-style', id: 'src/App.tsx:1:1', styles: { width: '220px' } });
    send({ type: 'glide:optimistic-text', source: 'src/Form.tsx:1:1', value: 'Rejected while resizing' });
    send({ type: 'glide:clear-optimistic', settle: false, excludeSourceId: 'src/App.tsx:1:1', excludeProperties: ['width'] });
    expect(input.item.value).toBe('Saved value');
    expect(first.attrs.has('data-glide-optimistic')).toBe(true);
    expect(rules.find(r => r.decls.width)?.decls).toEqual({ width: '220px !important' });

    // Single-element clearText rolls back refused text without dropping other elements' styles.
    send({ type: 'glide:optimistic-text', source: 'src/Form.tsx:1:1', value: 'Dropped text' });
    send({ type: 'glide:clear-optimistic', settle: false, sourceId: 'src/Form.tsx:1:1', clearText: true });
    expect(input.item.value).toBe('Saved value');
    expect(first.attrs.has('data-glide-optimistic')).toBe(true);

    // An unrelated save (upToVersion: 10) must NOT rebase or clear an unsent input draft (version: 11).
    send({ type: 'glide:optimistic-style', id: 'src/Other.tsx:1:1', styles: { opacity: '0.5' }, version: 10 });
    send({ type: 'glide:optimistic-text', source: 'src/Form.tsx:1:1', value: 'Unsent draft', version: 11 });
    timers.length = 0;
    send({ type: 'glide:clear-optimistic', settle: true, upToVersion: 10 });
    timers.forEach(fn => fn());
    // Now draft 11 rejects -> must restore 'Saved value', NOT 'Unsent draft'!
    send({ type: 'glide:clear-optimistic', settle: false, upToVersion: 11 });
    expect(input.item.value).toBe('Saved value');

    // Stale rollback (onlyVersion: 20) must NOT clear a newer style preview (version: 21) on the same property.
    send({ type: 'glide:optimistic-style', id: 'src/App.tsx:1:1', styles: { width: '150px' }, version: 20 });
    send({ type: 'glide:optimistic-style', id: 'src/App.tsx:1:1', styles: { width: '260px' }, version: 21 });
    send({ type: 'glide:clear-optimistic', settle: false, sourceId: 'src/App.tsx:1:1', properties: ['width'], onlyVersion: 20 });
    expect(rules.find(r => r.decls.width)?.decls).toEqual({ width: '260px !important' });
    send({ type: 'glide:clear-optimistic', settle: false, sourceId: 'src/App.tsx:1:1', properties: ['width'], onlyVersion: 21 });

    // Staged preview-text discard preserves an intervening page update to <input>.value.
    send({ type: 'glide:preview-text', source: 'src/Form.tsx:1:1', value: 'Staged draft' });
    expect(input.item.value).toBe('Staged draft');
    input.item.value = 'Page owned update';
    send({ type: 'glide:clear-preview', sourceId: 'src/Form.tsx:1:1' });
    expect(input.item.value).toBe('Page owned update');

    // Exact version-set settlement clears only acknowledged versions and preserves an earlier debounced draft.
    send({ type: 'glide:optimistic-style', id: 'src/App.tsx:1:1', styles: { color: 'purple' }, version: 30 });
    send({ type: 'glide:optimistic-style', id: 'src/Other.tsx:1:1', styles: { opacity: '0.4' }, version: 31 });
    timers.length = 0;
    send({ type: 'glide:clear-optimistic', settle: true, versions: [31] });
    timers.forEach(fn => fn());
    expect(rules.find(r => r.decls.opacity)).toBeUndefined();
    expect(rules.find(r => r.decls.color)?.decls).toEqual({ color: 'purple !important' });
    send({ type: 'glide:clear-optimistic', settle: false, versions: [30] });
    expect(rules.find(r => r.decls.color)).toBeUndefined();

    // Rolling back cancelled queued versions restores cancelled <input> without disturbing a saved version's settle timer.
    input.item.value = 'Before cancel';
    send({ type: 'glide:optimistic-style', id: 'src/App.tsx:1:1', styles: { paddingTop: '10px' }, version: 40 });
    send({ type: 'glide:optimistic-text', source: 'src/Form.tsx:1:1', value: 'Cancelled text', version: 41 });
    timers.length = 0;
    send({ type: 'glide:clear-optimistic', settle: true, versions: [40] });
    expect(timers).toHaveLength(1);
    send({ type: 'glide:clear-optimistic', settle: false, versions: [41] });
    expect(input.item.value).toBe('Before cancel');
    // Saved version 40 is still active until its settle timer (or HMR) completes.
    expect(rules.find(r => r.decls['padding-top'])?.decls).toEqual({ 'padding-top': '10px !important' });
    timers.forEach(fn => fn());
    expect(rules.find(r => r.decls['padding-top'])).toBeUndefined();

    // Staged preview-style discard preserves a newer app-owned inline style while restoring untouched properties and !important.
    const cssProps = new Map<string, { value: string; priority: string }>([
      ['color', { value: 'blue', priority: 'important' }],
      ['background-color', { value: 'white', priority: '' }],
    ]);
    first.item.style = {
      getPropertyValue: (p: string) => cssProps.get(p)?.value ?? '',
      getPropertyPriority: (p: string) => cssProps.get(p)?.priority ?? '',
      setProperty: (p: string, v: string, prio = '') => { cssProps.set(p, { value: v, priority: prio }); },
      removeProperty: (p: string) => { cssProps.delete(p); },
    };
    send({ type: 'glide:preview-style', sourceId: 'src/App.tsx:1:1', styles: { color: 'red', backgroundColor: 'black' } });
    expect(cssProps.get('color')).toEqual({ value: 'red', priority: '' });
    expect(cssProps.get('background-color')).toEqual({ value: 'black', priority: '' });
    // App updates background-color in live state before Discard/Before.
    first.item.style.setProperty('background-color', 'green');
    send({ type: 'glide:clear-preview', sourceId: 'src/App.tsx:1:1' });
    expect(cssProps.get('background-color')).toEqual({ value: 'green', priority: '' });
    expect(cssProps.get('color')).toEqual({ value: 'blue', priority: 'important' });

    // Overlapping Instant text edits on the same <input>:
    // (a) v50 saves and settles while v51 is still pending, then v51 fails -> rolls back to v50's saved value (NOT pre-edit value).
    input.item.value = 'Initial';
    send({ type: 'glide:optimistic-text', source: 'src/Form.tsx:1:1', value: 'Saved A', version: 50 });
    send({ type: 'glide:optimistic-text', source: 'src/Form.tsx:1:1', value: 'Failed B', version: 51 });
    timers.length = 0;
    send({ type: 'glide:clear-optimistic', settle: true, versions: [50] });
    timers.forEach(fn => fn());
    expect(input.item.value).toBe('Failed B');
    send({ type: 'glide:clear-optimistic', settle: false, versions: [51] });
    expect(input.item.value).toBe('Saved A');

    // (b) v61 is refused locally before v60 finishes -> restores v60's pending preview instead of dropping v60.
    input.item.value = 'Base';
    send({ type: 'glide:optimistic-text', source: 'src/Form.tsx:1:1', value: 'Pending A', version: 60 });
    send({ type: 'glide:optimistic-text', source: 'src/Form.tsx:1:1', value: 'Refused B', version: 61 });
    send({ type: 'glide:clear-optimistic', settle: false, sourceId: 'src/Form.tsx:1:1', clearText: true, onlyVersion: 61 });
    expect(input.item.value).toBe('Pending A');
    // If v60 then fails, it still rolls back cleanly to 'Base'.
    send({ type: 'glide:clear-optimistic', settle: false, versions: [60] });
    expect(input.item.value).toBe('Base');
  });

  test('an artboard takes a colour scheme inside its own document and gives it back', () => {
    const scriptCode = buildBridgeScript('data-gl-source', 'data-glide-hover', 'data-glide-selected', 5);
    const winListeners: Record<string, Function[]> = {};
    const classes = new Set<string>(['light', 'app']);
    const styles = new Map<string, string>();
    const root: any = {
      tagName: 'HTML', setAttribute: () => {}, removeAttribute: () => {},
      classList: { add: (n: string) => classes.add(n), remove: (n: string) => classes.delete(n), contains: (n: string) => classes.has(n) },
      style: { setProperty: (n: string, v: string) => styles.set(n, v), removeProperty: (n: string) => styles.delete(n) },
    };
    const parentWindow = { postMessage: () => {} };
    const sandbox: any = {
      window: {
        __glide_initialized__: false, get top() { return {}; }, parent: parentWindow,
        location: { href: 'http://localhost:5173/', ancestorOrigins: ['http://localhost:5173'] },
        addEventListener: (ev: string, fn: Function) => { (winListeners[ev] ||= []).push(fn); },
        removeEventListener: () => {}, getComputedStyle: () => ({ position: 'static', transform: 'none' }), getSelection: () => null,
      },
      document: {
        head: { appendChild: () => {} }, referrer: 'http://localhost:5173/', createElement: () => ({ id: '', textContent: '', appendChild: () => {}, sheet: { cssRules: [], insertRule() { return 0; } } }),
        getElementById: () => null, addEventListener: () => {}, readyState: 'complete',
        body: { tagName: 'BODY', children: [], querySelectorAll: () => [] }, documentElement: root,
        querySelectorAll: () => [], querySelector: () => null,
      },
      URL, Set, Map, setTimeout: () => 1, clearTimeout: () => {}, setInterval: () => 1, clearInterval: () => {},
      requestAnimationFrame: () => 1, cancelAnimationFrame: () => {}, Math, String, Number, Boolean, Array, Object, parseInt, isFinite, console,
    };
    sandbox.window.window = sandbox.window;
    sandbox.window.document = sandbox.document;
    new vm.Script(scriptCode).runInContext(vm.createContext(sandbox));
    const send = (data: any, source: any = parentWindow) => (winListeners.message || []).forEach(fn => fn({ source, origin: 'http://localhost:5173', data }));

    send({ type: 'glide:set-color-scheme', scheme: 'dark' });
    expect(styles.get('color-scheme')).toBe('dark');
    expect([...classes].sort()).toEqual(['app', 'dark']);
    // Auto puts back what the page had, and nothing else.
    send({ type: 'glide:set-color-scheme', scheme: 'auto' });
    expect(styles.has('color-scheme')).toBe(false);
    expect([...classes].sort()).toEqual(['app', 'light']);
    // Anything but light, dark or auto, and anything from a window that is not the parent, changes nothing.
    send({ type: 'glide:set-color-scheme', scheme: 'red; background: url(x)' });
    send({ type: 'glide:set-color-scheme', scheme: 'dark' }, {});
    expect(styles.size).toBe(0);
    expect([...classes].sort()).toEqual(['app', 'light']);
  });

  test('marks only empty transparent containers with data-glide-empty-frame in Design Mode', () => {
    const scriptCode = buildBridgeScript('data-gl-source', 'data-glide-hover', 'data-glide-selected', 5);
    expect(scriptCode).toContain('applyEmptyFrameGuides');
    expect(scriptCode).toContain('data-glide-empty-frame');

    const winListeners: Record<string, Function[]> = {};
    const htmlAttrs = new Map<string, string>();
    const makeDiv = (source: string, bg: string) => {
      const attrs = new Map<string, string>([['data-gl-source', source]]);
      return {
        nodeType: 1,
        tagName: 'DIV',
        localName: 'div',
        children: [],
        childNodes: [],
        textContent: '',
        parentElement: null as any,
        parentNode: null as any,
        hasAttribute: (k: string) => attrs.has(k),
        getAttribute: (k: string) => attrs.get(k) ?? null,
        setAttribute: (k: string, v: string) => { attrs.set(k, v); },
        removeAttribute: (k: string) => { attrs.delete(k); },
        getBoundingClientRect: () => ({ left: 10, top: 10, right: 250, bottom: 150, width: 240, height: 140 }),
        _bg: bg,
        _attrs: attrs,
      };
    };
    const emptyFrame = makeDiv('src/App.tsx:20:5', 'rgba(0, 0, 0, 0)');
    const filledBox = makeDiv('src/App.tsx:21:5', 'rgb(56, 189, 248)');
    const allNodes = [emptyFrame, filledBox];
    const parentWindow = { postMessage: () => {} };
    const sandbox: any = {
      window: {
        __glide_initialized__: false,
        get top() { return {}; },
        parent: parentWindow,
        location: { href: 'http://localhost:5173/', ancestorOrigins: ['http://localhost:5173'] },
        addEventListener: (ev: string, fn: Function) => { (winListeners[ev] ||= []).push(fn); },
        removeEventListener: () => {},
        getComputedStyle: (el: any) => ({
          backgroundColor: el?._bg || 'rgba(0, 0, 0, 0)',
          backgroundImage: 'none',
          borderTopWidth: '0px',
          borderRightWidth: '0px',
          borderBottomWidth: '0px',
          borderLeftWidth: '0px',
          position: 'static',
          transform: 'none',
        }),
        getSelection: () => null,
      },
      document: {
        head: { appendChild: () => {} },
        referrer: 'http://localhost:5173/',
        createElement: () => ({ id: '', textContent: '', appendChild: () => {}, sheet: { cssRules: [], insertRule() { return 0; } } }),
        getElementById: () => null,
        addEventListener: () => {},
        readyState: 'complete',
        body: { tagName: 'BODY', children: allNodes, querySelectorAll: () => allNodes },
        documentElement: {
          tagName: 'HTML',
          hasAttribute: (k: string) => htmlAttrs.has(k),
          getAttribute: (k: string) => htmlAttrs.get(k) ?? null,
          setAttribute: (k: string, v: string) => { htmlAttrs.set(k, v); },
          removeAttribute: (k: string) => { htmlAttrs.delete(k); },
        },
        querySelectorAll: (sel: string) => {
          if (sel === '[data-glide-empty-frame]') return allNodes.filter(n => n._attrs.has('data-glide-empty-frame'));
          if (sel === '[data-gl-source]') return allNodes;
          return [];
        },
        querySelector: () => null,
      },
      URL, Set, Map,
      setTimeout: () => 1, clearTimeout: () => {},
      setInterval: () => 1, clearInterval: () => {},
      requestAnimationFrame: () => 1, cancelAnimationFrame: () => {},
      Math, String, Number, Boolean, Array, Object, parseInt, parseFloat, isFinite, console,
    };
    sandbox.window.window = sandbox.window;
    sandbox.window.document = sandbox.document;
    new vm.Script(scriptCode).runInContext(vm.createContext(sandbox));

    expect(emptyFrame._attrs.get('data-glide-empty-frame')).toBe('1');
    expect(filledBox._attrs.has('data-glide-empty-frame')).toBe(false);

    // Exiting Design Mode strips empty-frame outlines cleanly.
    (winListeners.message || []).forEach(fn => fn({
      source: parentWindow,
      origin: 'http://localhost:5173',
      data: { type: 'glide:set-interaction-mode', enabled: true },
    }));
    expect(emptyFrame._attrs.has('data-glide-empty-frame')).toBe(false);
  });

  test('bridge keydown forwards Escape only and never forwards undo or redo shortcuts to the editor', () => {
    const scriptCode = buildBridgeScript('data-gl-source', 'data-glide-hover', 'data-glide-selected', 5);
    interface BridgeMessage { type: string; action?: string }
    type KeyListener = (event: Record<string, unknown>) => void;
    const messages: BridgeMessage[] = [];
    const winListeners: Record<string, KeyListener[]> = {};
    const parentWindow = { postMessage: (d: BridgeMessage) => messages.push(d) };
    const win: Record<string, unknown> = {
      __glide_initialized__: false, get top() { return {}; }, parent: parentWindow,
      location: { href: 'http://localhost:5173/', ancestorOrigins: ['http://localhost:5173'] },
      addEventListener: (ev: string, fn: KeyListener) => { (winListeners[ev] ||= []).push(fn); },
      removeEventListener: () => {},
      getComputedStyle: () => ({ position: 'static', transform: 'none' }),
    };
    const doc: Record<string, unknown> = {
      head: { appendChild: () => {} }, referrer: 'http://localhost:5173/',
      createElement: () => ({ id: '', textContent: '', appendChild: () => {} }),
      addEventListener: () => {},
      readyState: 'complete',
      body: { tagName: 'BODY', children: [], querySelectorAll: () => [] },
      documentElement: { tagName: 'HTML', setAttribute: () => {}, removeAttribute: () => {} },
      querySelectorAll: () => [], querySelector: () => null,
    };
    win.window = win;
    win.document = doc;
    const sandbox = {
      window: win,
      document: doc,
      URL, Set, Map,
      setTimeout: () => 1, clearTimeout: () => {},
      setInterval: () => 1, clearInterval: () => {},
      requestAnimationFrame: () => 1, cancelAnimationFrame: () => {},
      Math, String, Number, Boolean, Array, Object, parseInt, parseFloat, isFinite, console,
    };
    new vm.Script(scriptCode).runInContext(vm.createContext(sandbox));
    messages.length = 0;

    const press = (ev: Record<string, unknown>) => {
      (winListeners.keydown || []).forEach(fn => fn({ target: null, preventDefault() {}, ...ev }));
    };
    press({ key: 'z', ctrlKey: true, shiftKey: false });
    press({ key: 'z', metaKey: true, shiftKey: true });
    press({ key: 'y', ctrlKey: true, shiftKey: false });
    press({ key: 'Escape', ctrlKey: false, metaKey: false });

    expect(messages.filter(m => m.type === 'glide:shortcut')).toEqual([
      { type: 'glide:shortcut', action: 'escape' },
    ]);
  });

  test('bridge MutationObserver ignores data-glide-highlight attribute changes', () => {
    const scriptCode = buildBridgeScript('data-gl-source', 'data-glide-hover', 'data-glide-selected', 5);
    interface MockMutationRecord { type: string; attributeName?: string; target: { nodeType: number; id?: string } }
    type ObserverCallback = (records: MockMutationRecord[]) => void;
    let observerCallback: ObserverCallback | null = null;
    class MockMutationObserver {
      constructor(cb: ObserverCallback) { observerCallback = cb; }
      observe() {}
      disconnect() {}
    }
    let rafScheduled = 0;
    const parentWindow = { postMessage: () => {} };
    const win: Record<string, unknown> = {
      __glide_initialized__: false, get top() { return {}; }, parent: parentWindow,
      location: { href: 'http://localhost:5173/', ancestorOrigins: ['http://localhost:5173'] },
      addEventListener: () => {}, removeEventListener: () => {},
      getComputedStyle: () => ({ position: 'static', transform: 'none' }),
    };
    const doc: Record<string, unknown> = {
      head: { appendChild: () => {} }, referrer: 'http://localhost:5173/',
      createElement: () => ({ id: '', textContent: '', appendChild: () => {} }),
      addEventListener: () => {},
      readyState: 'complete',
      body: { tagName: 'BODY', children: [], querySelectorAll: () => [] },
      documentElement: { tagName: 'HTML', setAttribute: () => {}, removeAttribute: () => {} },
      querySelectorAll: () => [], querySelector: () => null,
    };
    win.window = win;
    win.document = doc;
    const sandbox = {
      window: win,
      document: doc,
      MutationObserver: MockMutationObserver,
      URL, Set, Map,
      setTimeout: () => 1, clearTimeout: () => {},
      setInterval: () => 1, clearInterval: () => {},
      requestAnimationFrame: () => { rafScheduled += 1; return rafScheduled; },
      cancelAnimationFrame: () => {},
      Math, String, Number, Boolean, Array, Object, parseInt, parseFloat, isFinite, console,
    };
    new vm.Script(scriptCode).runInContext(vm.createContext(sandbox));
    expect(observerCallback).not.toBeNull();
    rafScheduled = 0;

    observerCallback!([{ type: 'attributes', attributeName: 'data-glide-highlight', target: { nodeType: 1, id: 'btn' } }]);
    expect(rafScheduled).toBe(0);

    observerCallback!([{ type: 'attributes', attributeName: 'class', target: { nodeType: 1, id: 'btn' } }]);
    expect(rafScheduled).toBe(1);
  });

  test('buildBridgeScript and buildGlideBridgeInlineScript forward configured gap and distance limits', () => {
    const direct = buildBridgeScript('data-gl-source', 'data-glide-hover', 'data-glide-selected', 5, 250, 80);
    expect(() => new vm.Script(direct)).not.toThrow();
    expect(direct).toMatch(/,\s*250,\s*80\);\s*$/);

    const inline = buildGlideBridgeInlineScript({
      ...DEFAULT_CONFIG,
      maxGapDetection: 333,
      maxDistanceIndicator: 77,
    });
    const cleaned = inline.replace(/^<script[^>]*>/, '').replace(/<\/script>$/, '');
    expect(() => new vm.Script(cleaned)).not.toThrow();
    expect(cleaned).toMatch(/,\s*333,\s*77\);\s*$/);
  });

  test('Layers-panel selection via sendMsg includes borderRadius and isUnstamped on overlay messages', () => {
    const scriptCode = buildBridgeScript('data-gl-source', 'data-glide-hover', 'data-glide-selected', 5);
    const messages: any[] = [];
    const windowListeners: Record<string, Function[]> = {};
    const attrs = new Map<string, string>([['data-gl-source', 'src/App.tsx:4:3']]);
    const el: any = {
      nodeType: 1,
      tagName: 'DIV',
      className: 'rounded-lg',
      isConnected: true,
      childNodes: [{ nodeType: 3, textContent: 'Card' }],
      children: [],
      parentNode: null,
      contentEditable: 'inherit',
      getAttribute: (attr: string) => (attrs.has(attr) ? attrs.get(attr)! : null),
      hasAttribute: (attr: string) => attrs.has(attr),
      setAttribute: (attr: string, val: string) => attrs.set(attr, val),
      removeAttribute: (attr: string) => attrs.delete(attr),
      closest: () => el,
      getBoundingClientRect: () => ({ left: 10, top: 10, right: 110, bottom: 50, width: 100, height: 40 }),
    };
    const parentWindow = { postMessage: (data: any) => messages.push(data) };
    const doc: any = {
      head: { appendChild: () => {} },
      referrer: 'http://localhost:5173/',
      createElement: () => ({ id: '', textContent: '', appendChild: () => {} }),
      addEventListener: () => {},
      readyState: 'complete',
      body: { tagName: 'BODY', children: [el], querySelectorAll: () => [el] },
      documentElement: { tagName: 'HTML', setAttribute: () => {}, removeAttribute: () => {} },
      querySelectorAll: (sel: string) => (sel === '[data-gl-source]' ? [el] : []),
      querySelector: (sel: string) => (sel.includes('src/App.tsx:4:3') ? el : null),
    };
    el.parentNode = doc.body;
    const win: any = {
      __glide_initialized__: false,
      get top() { return {}; },
      parent: parentWindow,
      location: { href: 'http://localhost:5173/', ancestorOrigins: ['http://localhost:5173'] },
      addEventListener: (ev: string, fn: Function) => { (windowListeners[ev] ||= []).push(fn); },
      removeEventListener: () => {},
      getComputedStyle: () => ({
        position: 'static',
        borderRadius: '12px',
        marginLeft: '0px',
        marginTop: '0px',
        left: 'auto',
        top: 'auto',
      }),
    };
    win.window = win;
    win.document = doc;
    const sandbox = {
      window: win, document: doc, URL, Set, Map,
      setTimeout: () => 1, clearTimeout: () => {},
      setInterval: () => 1, clearInterval: () => {},
      requestAnimationFrame: () => 1, cancelAnimationFrame: () => {},
      Math, String, Number, Boolean, Array, Object, parseInt, parseFloat, isFinite, console,
    };
    new vm.Script(scriptCode).runInContext(vm.createContext(sandbox));
    messages.length = 0;

    windowListeners.message.forEach(fn => fn({
      source: parentWindow,
      origin: 'http://localhost:5173',
      data: { type: 'glide:select-element-by-id', id: 'src/App.tsx:4:3', isShift: false },
    }));

    const selectedMsg = messages.find(m => m.type === 'glide:element-selected');
    const overlayMsg = messages.find(m => m.type === 'glide:overlay');
    expect(selectedMsg?.isUnstamped).toBe(false);
    expect(overlayMsg?.isUnstamped).toBe(false);
    expect(overlayMsg?.computedStyles?.borderRadius).toBe('12px');
    expect(overlayMsg?.refresh).toBeFalsy();

    // The editor names its selection again after a save. The answer is not a click: that would take focus from the panel.
    messages.length = 0;
    windowListeners.message.forEach(fn => fn({
      source: parentWindow,
      origin: 'http://localhost:5173',
      data: { type: 'glide:select-element-by-id', id: 'src/App.tsx:4:3', refresh: true },
    }));
    expect(messages.find(m => m.type === 'glide:overlay')).toMatchObject({ source: 'src/App.tsx:4:3', refresh: true });
  });

  test('workspace hide and lock flags match relative stamps from absolute home-artboard keys on path boundaries only', () => {
    const scriptCode = buildBridgeScript('data-gl-source', 'data-glide-hover', 'data-glide-selected', 5);
    const windowListeners: Record<string, Function[]> = {};
    const makeNode = (source: string) => {
      const attrs = new Map<string, string>([['data-gl-source', source]]);
      return {
        nodeType: 1,
        tagName: 'DIV',
        className: '',
        style: {},
        isConnected: true,
        childNodes: [],
        children: [],
        parentNode: null,
        getAttribute: (attr: string) => (attrs.has(attr) ? attrs.get(attr)! : null),
        hasAttribute: (attr: string) => attrs.has(attr),
        setAttribute: (attr: string, val: string) => attrs.set(attr, String(val)),
        removeAttribute: (attr: string) => attrs.delete(attr),
        getBoundingClientRect: () => ({ left: 0, top: 0, right: 100, bottom: 20, width: 100, height: 20 }),
      };
    };

    const elApp = makeNode('src/App.tsx:29:9');
    const elOther = makeNode('other/src/App.tsx:29:9');
    const elPrefix = makeNode('my-src/App.tsx:29:9');
    const elSibling = makeNode('src/App.tsx:10:5');
    const all = [elApp, elOther, elPrefix, elSibling];

    const parentWindow = { postMessage: () => {} };
    // doc and win are minimal fakes of Document and Window for the vm sandbox, so they are typed any.
    const doc: any = {
      head: { appendChild: () => {} },
      referrer: 'http://localhost:5173/',
      createElement: () => ({ id: '', textContent: '', appendChild: () => {} }),
      addEventListener: () => {},
      readyState: 'complete',
      body: { tagName: 'BODY', children: all },
      documentElement: { tagName: 'HTML', setAttribute: () => {}, removeAttribute: () => {}, hasAttribute: () => true },
      querySelectorAll: (sel: string) => {
        if (sel === '[data-gl-source]') return all;
        if (sel === '[data-glide-locked="1"]') return all.filter(n => n.getAttribute('data-glide-locked') === '1');
        if (sel === '[data-glide-hidden="1"]') return all.filter(n => n.getAttribute('data-glide-hidden') === '1');
        return [];
      },
      querySelector: () => null,
    };
    const win: any = {
      __glide_initialized__: false,
      get top() { return {}; },
      parent: parentWindow,
      location: { href: 'http://localhost:5173/', ancestorOrigins: ['http://localhost:5173'] },
      addEventListener: (ev: string, fn: Function) => { (windowListeners[ev] ||= []).push(fn); },
      removeEventListener: () => {},
      getComputedStyle: () => ({ position: 'static', transform: 'none' }),
    };
    win.window = win;
    win.document = doc;
    const sandbox = {
      window: win, document: doc, URL, Set, Map,
      setTimeout: () => 1, clearTimeout: () => {},
      setInterval: () => 1, clearInterval: () => {},
      requestAnimationFrame: () => 1, cancelAnimationFrame: () => {},
      Math, String, Number, Boolean, Array, Object, parseInt, parseFloat, isFinite, console,
    };
    new vm.Script(scriptCode).runInContext(vm.createContext(sandbox));

    const postFlags = (locked: string[], hidden: string[]) => {
      (windowListeners.message || []).forEach(fn => fn({
        source: parentWindow,
        origin: 'http://localhost:5173',
        data: { type: 'glide:set-layer-flags', locked, hidden },
      }));
    };

    // Absolute stored key matches relative src/App.tsx:29:9, never other/src/App.tsx:29:9 or my-src/App.tsx:29:9.
    postFlags([], ['C:/Users/dev/react-app/src/App.tsx:29:9']);
    expect(elApp.getAttribute('data-glide-hidden')).toBe('1');
    expect(elOther.getAttribute('data-glide-hidden')).toBeNull();
    expect(elPrefix.getAttribute('data-glide-hidden')).toBeNull();
    expect(elSibling.getAttribute('data-glide-hidden')).toBeNull();

    // Windows backslashes + trailing hash also lock elApp only.
    postFlags(['C:\\Users\\dev\\react-app\\src\\App.tsx:29:9:abcd1234'], []);
    expect(elApp.getAttribute('data-glide-locked')).toBe('1');
    expect(elApp.getAttribute('data-glide-hidden')).toBeNull();
    expect(elOther.getAttribute('data-glide-locked')).toBeNull();
    expect(elPrefix.getAttribute('data-glide-locked')).toBeNull();
    expect(elSibling.getAttribute('data-glide-locked')).toBeNull();

    // Relative key matches exact src/App.tsx:29:9 without matching other/src/App.tsx:29:9.
    postFlags([], ['src/App.tsx:29:9']);
    expect(elApp.getAttribute('data-glide-hidden')).toBe('1');
    expect(elOther.getAttribute('data-glide-hidden')).toBeNull();
    expect(elPrefix.getAttribute('data-glide-hidden')).toBeNull();

    // Absolute key for other/src/App.tsx:29:9 matches elOther (longest match), leaving elApp visible.
    postFlags([], ['C:/Users/dev/react-app/other/src/App.tsx:29:9']);
    expect(elOther.getAttribute('data-glide-hidden')).toBe('1');
    expect(elApp.getAttribute('data-glide-hidden')).toBeNull();

    // When the longer match unmounts, the resent flag stays on it instead of moving to src/App.tsx:29:9.
    all.splice(all.indexOf(elOther), 1);
    postFlags([], ['C:/Users/dev/react-app/other/src/App.tsx:29:9']);
    expect(elApp.getAttribute('data-glide-hidden')).toBeNull();
    all.push(elOther);
    postFlags([], ['C:/Users/dev/react-app/other/src/App.tsx:29:9']);
    expect(elOther.getAttribute('data-glide-hidden')).toBe('1');
    expect(elApp.getAttribute('data-glide-hidden')).toBeNull();

    // A flag first resolved while only src/App.tsx:29:9 was mounted moves to other/src/App.tsx:29:9 once it mounts.
    postFlags([], []);
    all.splice(all.indexOf(elOther), 1);
    postFlags([], ['C:/Users/dev/react-app/other/src/App.tsx:29:9']);
    expect(elApp.getAttribute('data-glide-hidden')).toBe('1');
    all.push(elOther);
    postFlags([], ['C:/Users/dev/react-app/other/src/App.tsx:29:9']);
    expect(elOther.getAttribute('data-glide-hidden')).toBe('1');
    expect(elApp.getAttribute('data-glide-hidden')).toBeNull();

    // Absolute key for my-src/App.tsx:29:9 matches elPrefix (path boundary), leaving elApp visible.
    postFlags([], ['/Users/dev/react-app/my-src/App.tsx:29:9']);
    expect(elPrefix.getAttribute('data-glide-hidden')).toBe('1');
    expect(elApp.getAttribute('data-glide-hidden')).toBeNull();
  });
});
