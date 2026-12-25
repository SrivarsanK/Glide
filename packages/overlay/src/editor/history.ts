import type { ClientMessage, HistoryEntry, HistoryStepName } from '@srivarsank/core';

interface HistoryOptions {
  dom: { panel: HTMLElement; list: HTMLElement; toggle: HTMLElement; back: HTMLElement };
  send(message: ClientMessage<'GET_HISTORY' | 'JUMP_TO_HISTORY'>): void;
  /** The panel opened or closed. */
  toggled(open: boolean): void;
  /** The steps or the position changed. `added` is the current step when this editor had not seen it before. */
  listed(added: HistoryEntry | null): void;
}

function historyAge(timestamp: number): string {
  const minutes = Math.floor((Date.now() - timestamp) / 60000);
  if (minutes < 1) return 'just now';
  return minutes < 60 ? minutes + 'm ago' : Math.floor(minutes / 60) + 'h ago';
}

function historyText(value: string, style: string): HTMLElement {
  const span = document.createElement('span');
  span.style.cssText = style;
  span.textContent = value;
  return span;
}

/** The project's saved changes, oldest first, and which of them its files are at now. A click on one goes there. */
export function createHistory(options: HistoryOptions) {
  const { panel, list } = options.dom;
  let stack: HistoryEntry[] = [];
  /** The current step in `stack`, or -1 before the first one. */
  let currentIndex = -1;
  let open = false;

  function display(next: boolean): void {
    open = next;
    panel.style.display = open ? 'flex' : 'none';
    options.dom.toggle.classList.toggle('active', open);
  }

  function toggle(next = !open): void {
    display(next);
    options.dom.toggle.setAttribute('aria-pressed', String(open));
    options.toggled(open);
    if (open) options.send({ type: 'GET_HISTORY' });
  }

  function row(index: number, layout: string, ...parts: HTMLElement[]): HTMLElement {
    const current = index === currentIndex;
    const element = document.createElement('div');
    element.className = 'history-row' + (current ? ' current' : '');
    element.style.cssText = 'padding: 8px 14px; cursor: pointer; display: flex; align-items: center; ' + layout
      + '; border-left: 2px solid ' + (current ? '#0d99ff' : 'transparent')
      + '; background: ' + (current ? 'rgba(13, 153, 255, 0.1)' : 'transparent')
      + '; color: ' + (current ? 'var(--text-primary)' : 'var(--text-secondary)') + ';';
    element.append(...parts);
    element.addEventListener('click', () => { options.send({ type: 'JUMP_TO_HISTORY', index }); });
    return element;
  }

  function entryRow(entry: HistoryEntry, index: number): HTMLElement {
    const undone = index > currentIndex;
    const label = document.createElement('div');
    label.style.cssText = 'display: flex; align-items: center; gap: 8px;';
    label.append(
      historyText(undone ? '○' : '●', 'color: ' + (index === currentIndex ? '#0d99ff' : '#888')),
      historyText(entry.description, 'font-size: 11px; font-style: ' + (undone ? 'italic' : 'normal')),
    );
    return row(index, 'justify-content: space-between; opacity: ' + (undone ? '0.4' : '1'), label, historyText(historyAge(entry.timestamp), 'font-size: 10px; color: #666'));
  }

  function show(nextStack: HistoryEntry[], nextIndex: number): void {
    const current = nextStack[nextIndex];
    const added = current && !stack.some(entry => entry.id === current.id) ? current : null;
    stack = nextStack;
    currentIndex = nextIndex;
    if (!stack.length) {
      list.innerHTML = '<div style="padding:20px;text-align:center;color:var(--text-secondary);font-size:12px;line-height:1.5;">No edits yet.<br>Make a change on the canvas to start building history.</div>';
      return;
    }
    list.replaceChildren(
      row(-1, 'gap: 8px', historyText('●', 'color: #0d99ff'), historyText('[initial state]', 'font-size: 11px;')),
      ...stack.map(entryRow),
    );
    options.listed(added);
  }

  /** What an undo takes back: the current step as the list shows it. No step has the empty name, so the server refuses that. */
  function last(): HistoryStepName {
    const { id, timestamp } = stack[currentIndex] ?? { id: '', timestamp: 0 };
    return { id, timestamp };
  }

  options.dom.toggle.addEventListener('click', () => toggle());
  options.dom.back.addEventListener('click', () => toggle());

  return {
    toggle, show, last,
    /** Another panel takes the place of this one. */
    hide: () => display(false),
    /** `step` is the current one by a reply. A list without it missed an update, so ask for a new one. */
    moveTo(index: number, step?: HistoryStepName): void {
      if (index !== currentIndex) show(stack, index);
      const listed = last();
      if (step && (listed.id !== step.id || listed.timestamp !== step.timestamp)) options.send({ type: 'GET_HISTORY' });
    },
    position: () => ({ stack, currentIndex }),
  };
}
