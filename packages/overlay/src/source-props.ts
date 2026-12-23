import type { ClientMessage, ServerMessage, SourceChange, SourceProps } from '@srivarsank/core';

/** Self-contained typed inspector embedded into the served editor. */
export function createSourceProps(options: {
  container: HTMLElement; send(message: ClientMessage): void; selected(): string | null;
  parse(source: string): { file: string; line: number; column: number } | null; digest(file: string): string | undefined;
  edit(source: string, change: SourceChange, digest: string): void;
}) {
  let requestId = 0;
  let requestedSource: string | null = null;
  function request() {
    const source = options.selected();
    const parsed = source && options.parse(source);
    requestedSource = source;
    options.container.replaceChildren();
    if (!parsed) { options.container.textContent = 'No verified source mapping. Select an authored layer to edit.'; return; }
    options.container.textContent = 'Reading authored props…';
    options.send({ type: 'inspect-props', ...parsed, expectedDigest: options.digest(parsed.file), requestId: ++requestId });
  }
  function accept(message: ServerMessage) {
    if (message.type !== 'source-props' || message.requestId !== requestId || requestedSource !== options.selected()) return;
    const container = options.container;
    container.replaceChildren();
    if (message.success === false) { container.textContent = message.error; return; }
    const caption = document.createElement('p');
    caption.textContent = message.scope === 'call-site'
      ? 'Call-site props · affects every runtime instance of this authored call site.'
      : 'Source element · edits may affect every render of its containing definition.';
    container.append(caption);
    if (message.spread) {
      const note = document.createElement('p'); note.textContent = 'Spread values are read-only.'; container.append(note);
    }
    for (const prop of message.props) {
      const label = document.createElement('label'); label.className = 'props-row';
      const name = document.createElement('span'); name.textContent = prop.name; name.className = 'props-label'; label.append(name);
      const input = document.createElement(prop.kind === 'enum' ? 'select' : 'input') as HTMLInputElement | HTMLSelectElement;
      input.className = 'props-input'; input.setAttribute('aria-label', prop.name);
      if (prop.kind === 'enum') {
        for (const value of prop.choices ?? []) {
          const option = document.createElement('option'); option.value = JSON.stringify(value); option.textContent = String(value); input.append(option);
        }
        input.value = JSON.stringify(prop.value);
      } else {
        const field = input as HTMLInputElement;
        field.type = prop.kind === 'boolean' ? 'checkbox' : prop.kind === 'number' ? 'number' : 'text';
        if (field.type === 'number') field.step = 'any';
        field.checked = prop.value === true; field.value = prop.value === undefined ? '' : String(prop.value);
      }
      input.disabled = !!prop.reason;
      let reason: HTMLElement | null = null;
      if (prop.reason) { input.title = prop.reason; reason = document.createElement('small'); reason.textContent = prop.reason; reason.style.display = 'block'; }
      input.addEventListener('change', () => {
        if (options.selected() !== requestedSource || !requestedSource) return;
        const value = prop.kind === 'enum' ? JSON.parse(input.value) : prop.kind === 'boolean' ? (input as HTMLInputElement).checked
          : prop.kind === 'number' ? Number(input.value) : input.value;
        if (prop.kind === 'number' && (!input.value.trim() || !Number.isFinite(value))) return;
        options.edit(requestedSource, { type: 'prop', property: prop.name, value, scope: message.scope }, message.digest);
      });
      label.append(input);
      if (message.scope === 'source-element' && !prop.reason && editable(prop.name)) {
        const remove = document.createElement('button');
        remove.type = 'button'; remove.className = 'icon-btn'; remove.textContent = '×';
        remove.title = 'Remove ' + prop.name; remove.setAttribute('aria-label', 'Remove ' + prop.name);
        remove.addEventListener('click', event => {
          event.preventDefault();
          if (options.selected() === requestedSource && requestedSource) options.edit(requestedSource, { type: 'attribute', property: prop.name, value: null }, message.digest);
        });
        label.append(remove);
      }
      container.append(label);
      // Below the row: inside it, the hint squeezes into a narrow column between the name and the input.
      if (reason) container.append(reason);
    }
    if (!message.props.length) { const note = document.createElement('p'); note.textContent = 'No literal props are authored here.'; container.append(note); }
    if (message.scope === 'source-element' && !message.spread) container.append(addRow(message));
  }
  // Attributes the editor can add to an HTML element (the writer checks every name and value again).
  const attributes = ['href', 'target', 'rel', 'id', 'type', 'title', 'alt', 'src', 'name', 'placeholder', 'role', 'disabled',
    'popover', 'popoverTarget', 'popoverTargetAction', 'aria-label', 'aria-describedby', 'aria-hidden', 'aria-expanded', 'aria-current'];
  const editable = (name: string) => attributes.includes(name) || /^aria-[a-z]+$/.test(name);
  function addRow(message: SourceProps & { digest: string }) {
    const row = document.createElement('div'); row.className = 'props-row';
    const name = document.createElement('input'); name.className = 'props-input'; name.setAttribute('aria-label', 'Attribute to add');
    name.placeholder = 'attribute';
    const suggestions = document.createElement('datalist'); suggestions.id = 'glide-attribute-names-' + requestId;
    const present = message.props.map(prop => prop.name);
    for (const attribute of attributes.filter(item => !present.includes(item))) suggestions.append(new Option(attribute, attribute));
    name.setAttribute('list', suggestions.id);
    const value = document.createElement('input'); value.className = 'props-input'; value.setAttribute('aria-label', 'Attribute value');
    value.placeholder = 'value';
    const add = document.createElement('button'); add.type = 'button'; add.className = 'icon-btn'; add.textContent = 'Add';
    add.addEventListener('click', () => {
      const key = name.value.trim();
      if (options.selected() !== requestedSource || !requestedSource || !editable(key)) { name.focus(); return; }
      // `disabled` is written without a value; React drops a valueless `popover`, so it gets "auto"; others may be empty (alt="").
      const text = value.value.trim();
      const next = text || (key === 'disabled' ? true : key === 'popover' ? 'auto' : '');
      options.edit(requestedSource, { type: 'attribute', property: key, value: next }, message.digest);
    });
    row.append(name, suggestions, value, add);
    return row;
  }
  return { request, accept };
}
