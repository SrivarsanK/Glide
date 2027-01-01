import type { ClientMessage, HistoryEntry, HistoryStepName } from '@srivarsank/core';

interface HistoryOptions {
  dom: { panel: HTMLElement; list: HTMLElement; toggle: HTMLElement; back: HTMLElement };
  send(message: ClientMessage<'GET_HISTORY' | 'JUMP_TO_HISTORY' | 'undo' | 'redo'>): void;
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

/**
 * The project's saved changes, oldest first, and which of them are undone. A click on one goes there, and its button undoes
 * or redoes only that one. A save by another program is listed too, without a button.
 */
export function createHistory(options: HistoryOptions) {
  const { panel, list } = options.dom;
  let stack: HistoryEntry[] = [];
  /** The newest change by Glide in `stack` that is not undone, or -1. */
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
    element.addEventListener('click', () => {
      options.send({ type: 'JUMP_TO_HISTORY', index, stack: stack.map(({ id, timestamp }) => ({ id, timestamp })) });
    });
    return element;
  }

  function entryRow(entry: HistoryEntry, index: number): HTMLElement {
    const undone = Boolean(entry.undone), action = undone ? 'Redo' : 'Undo', outside = entry.actor === 'external';
    const label = document.createElement('div');
    label.style.cssText = 'display: flex; align-items: center; gap: 8px;';
    label.append(
      historyText(outside ? '◇' : undone ? '○' : '●', 'color: ' + (index === currentIndex ? '#0d99ff' : '#888')),
      historyText(entry.description, 'font-size: 11px; font-style: ' + (undone ? 'italic' : 'normal')),
      ...(entry.actor === 'agent' ? [historyText('Agent', 'font-size: 10px; color: #0d99ff')] : []),
    );
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'history-step';
    button.textContent = action;
    button.setAttribute('aria-label', action + ' ' + entry.description);
    button.addEventListener('click', event => {
      event.stopPropagation();
      options.send({ type: undone ? 'redo' : 'undo', entry: { id: entry.id, timestamp: entry.timestamp } });
    });
    const end = document.createElement('div');
    end.style.cssText = label.style.cssText;
    end.append(historyText(historyAge(entry.timestamp), 'font-size: 10px; color: #666; white-space: nowrap'), ...(outside ? [] : [button]));
    return row(index, 'justify-content: space-between; opacity: ' + (undone ? '0.4' : '1'), label, end);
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

  /** The newest change that is not undone, as the list shows it, or the newest of the user's own. No change has the empty name, so the server refuses that. */
  function last(own = false): HistoryStepName {
    const newest = own ? stack.filter(entry => entry.actor === 'you' && !entry.undone).at(-1) : stack[currentIndex];
    const { id, timestamp } = newest ?? { id: '', timestamp: 0 };
    return { id, timestamp };
  }

  options.dom.toggle.addEventListener('click', () => toggle());
  options.dom.back.addEventListener('click', () => toggle());

  return {
    toggle, show, last,
    /** Another panel takes the place of this one. */
    hide: () => display(false),
    /** A reply says what is undone before the list with it arrives. A list with other changes missed an update, so ask for a new one. */
    moveTo(reply: { stack: Pick<HistoryEntry, 'id' | 'timestamp' | 'undone'>[]; currentIndex: number }): void {
      const missed = reply.stack.length !== stack.length || reply.stack.some(({ id, timestamp }, index) => id !== stack[index].id || timestamp !== stack[index].timestamp);
      const known = new Map(reply.stack.map(({ id, undone }) => [id, undone]));
      const next = stack.map(entry => (known.has(entry.id) ? { ...entry, undone: known.get(entry.id) } : entry));
      if (reply.currentIndex !== currentIndex || next.some((entry, index) => entry.undone !== stack[index].undone)) show(next, reply.currentIndex);
      if (missed) options.send({ type: 'GET_HISTORY' });
    },
    position: () => ({ stack, currentIndex }),
  };
}
