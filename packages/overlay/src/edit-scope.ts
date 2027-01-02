import type { ClassTarget, ClientMessage, CvaScope, ServerMessage } from '@srivarsank/core';

interface EditScopeSourcePoint {
  file: string;
  line: number;
  column: number;
  cstSelector?: string;
}

interface EditScopeOwner {
  name: string;
  source: string;
  props?: Record<string, unknown>;
  root?: boolean;
}

export interface EditScopeSelection {
  source: string;
  owners?: EditScopeOwner[];
}

export interface EditScopeChange {
  type: string;
  property?: string;
  value?: unknown;
  authoringRepresentation?: string;
  classTarget?: ClassTarget;
  variant?: { group: string; option: string };
}

interface EditScopeDomOption {
  value: string;
  textContent: string;
  disabled: boolean;
  title?: string;
}

interface EditScopeDom {
  row: { style: { display: string } } | null;
  select: {
    value: string;
    onchange: (() => void) | null;
    replaceChildren(...nodes: EditScopeDomOption[]): void;
  } | null;
  mappingError: { hidden: boolean } | null;
  createOption(): EditScopeDomOption;
}

export interface EditScopeEntry {
  element: string;
  source: string;
  classTarget?: ClassTarget;
  variant?: { group: string; option: string };
  sideEffectFiles?: string[];
  label: string;
  reason?: string;
  disabledSuffix?: string;
}

export interface EditScopeOptions {
  dom: EditScopeDom;
  getSelected: () => EditScopeSelection | null;
  parseSource: (source: string) => EditScopeSourcePoint | null;
  send: (message: ClientMessage) => boolean;
  setDigest: (file: string, digest: string) => void;
  registerAlias: (canonical: string, alias: string) => void;
  captureStyleFormat: () => string | undefined;
  /** Without Tailwind the editor starts with the Inline format, so Inline does not say that the user chose it. */
  hasTailwind: () => boolean;
  showToast: (kind: string, message: string) => void;
}

/**
 * Self-contained controller for component edit-scope state and routing.
 * Serialized into the served editor script via Function.prototype.toString().
 */
export function createEditScope(options: EditScopeOptions) {
  let editScope: EditScopeEntry | null = null;
  let editScopeKey = '';
  let editScopeRequest = 0;
  let scopesList: EditScopeEntry[] = [];

  function normalizeSlash(str: string): string {
    return str && typeof str === 'string' ? str.split(String.fromCharCode(92)).join('/') : '';
  }

  function samePoint(a: string, b: string): boolean {
    if (a === b) return true;
    const pa = options.parseSource(a);
    const pb = options.parseSource(b);
    return !!pa && !!pb && !pa.cstSelector && !pb.cstSelector
      && normalizeSlash(pa.file) === normalizeSlash(pb.file)
      && pa.line === pb.line
      && pa.column === pb.column;
  }

  function buildLevels(selected: EditScopeSelection | null): ClientMessage<'inspect-scopes'>['levels'] {
    const owners = selected?.owners || [];
    const levels: ClientMessage<'inspect-scopes'>['levels'] = [];
    for (const source of [selected?.source, ...owners.map(owner => owner.source)]) {
      const parsed = source ? options.parseSource(source) : null;
      if (!parsed || parsed.cstSelector) break;
      const owner = owners[levels.length - 1];
      levels.push({
        file: parsed.file,
        line: parsed.line,
        column: parsed.column,
        ...(owner ? { name: owner.name, props: owner.props } : {}),
      });
    }
    return levels;
  }

  /** Forget the scope and ignore any reply still on its way. */
  function reset(): void {
    editScope = null;
    editScopeKey = '';
    editScopeRequest++;
    scopesList = [];
    if (options.dom.select) options.dom.select.replaceChildren();
    if (options.dom.row) options.dom.row.style.display = 'none';
  }

  function request(): void {
    const levels = buildLevels(options.getSelected());
    const key = levels.length < 1 ? '' : JSON.stringify(levels);
    // The bridge re-reports the selection on scroll and resize; keep the chosen scope while it is the same.
    if (key && key === editScopeKey) return;
    reset();
    if (!key) return;
    editScopeKey = key;
    if (!options.send({ type: 'inspect-scopes', requestId: editScopeRequest, levels })) {
      editScopeKey = '';
    }
  }

  function accept(message: ServerMessage): void {
    const selected = options.getSelected();
    if (message.type !== 'edit-scopes' || message.requestId !== editScopeRequest || !selected || !message.success) return;
    for (const item of message.files || []) {
      const canonical = item.canonicalFile || item.file;
      if (canonical) {
        if (item.file) options.registerAlias(canonical, item.file);
        if (item.relativeFile) options.registerAlias(canonical, item.relativeFile);
        for (const alias of item.aliases || []) {
          if (alias) options.registerAlias(canonical, alias);
        }
      }
      options.setDigest(item.file, item.digest);
    }
    const rawCvaScopes: CvaScope[] = Array.isArray(message.cvaScopes)
      ? message.cvaScopes
      : (message.variants || []).map(variant => ({
          target: {
            kind: 'cva-variant',
            definition: variant.definition,
            group: variant.group,
            option: variant.option,
          },
          definition: variant.definition,
          shared: !!variant.shared,
        }));
    const owners = selected.owners || [];
    const cssClass = message.cssClass;
    if (!owners.length && !rawCvaScopes.length && !cssClass) return;
    // Inside a component, an element that does not take the component's className has no usage to choose.
    if (owners.length && !owners[0].root && !(message.forwards && message.forwards[0]) && !rawCvaScopes.length && !cssClass) return;
    const where = (source: string) => {
      const parsed = options.parseSource(source);
      return parsed ? normalizeSlash(parsed.file).split('/').pop() + ':' + parsed.line : '';
    };
    const element = selected.source;
    const scopes: EditScopeEntry[] = [
      {
        element,
        source: element,
        label: (owners.length ? 'Every <' + owners[0].name + '>' : 'This element') + ' · ' + where(element),
      },
    ];
    const forwards = message.forwards || [];
    const used = owners.length ? forwards.length : 0;
    for (let level = 1; level <= used; level++) {
      const owner = owners[level - 1];
      const blocked = forwards.slice(0, level).findIndex(value => !value);
      scopes.push({
        element,
        source: owner.source,
        label: (level < used ? 'Every <' + owners[level].name + '>' : 'This <' + owner.name + '>') + ' · ' + where(owner.source),
        reason: blocked < 0 ? '' : '<' + owners[blocked].name + '> does not pass className to the element inside it',
        ...(blocked < 0 ? {} : { disabledSuffix: 'not passed down' }),
      });
    }
    for (const cvaScope of rawCvaScopes) {
      if (cvaScope.target.kind === 'cva-base') {
        scopes.push({
          element,
          source: element,
          ...(cvaScope.disabledReason
            ? { label: cvaScope.definition, reason: cvaScope.disabledReason }
            : {
                classTarget: cvaScope.target,
                ...(cvaScope.sideEffectFiles && cvaScope.sideEffectFiles.length ? { sideEffectFiles: cvaScope.sideEffectFiles } : {}),
                label: cvaScope.definition + ' base · all users',
              }),
        });
      } else {
        const variantTarget = cvaScope.target;
        const label = (owners.length
          ? 'Every <' + owners[0].name + ' ' + variantTarget.group + '="' + variantTarget.option + '">'
          : cvaScope.definition + ' ' + variantTarget.group + '="' + variantTarget.option + '"')
          + (cvaScope.shared ? ' · all ' + cvaScope.definition + ' users' : '');
        scopes.push({
          element,
          source: element,
          ...(cvaScope.disabledReason
            ? { label, reason: cvaScope.disabledReason }
            : {
                classTarget: variantTarget,
                variant: { group: variantTarget.group, option: variantTarget.option },
                ...(cvaScope.sideEffectFiles && cvaScope.sideEffectFiles.length ? { sideEffectFiles: cvaScope.sideEffectFiles } : {}),
                label,
              }),
        });
      }
    }
    if (cssClass) {
      scopes.push({
        element,
        source: element,
        ...('disabledReason' in cssClass ? { label: 'CSS class', reason: cssClass.disabledReason } : {
          classTarget: { kind: 'css-class', className: cssClass.className },
          sideEffectFiles: [cssClass.file],
          label: '.' + cssClass.className + ' · ' + normalizeSlash(cssClass.file).split('/').pop() + ' · ' + cssClass.uses + (cssClass.more ? '+ elements' : cssClass.uses === 1 ? ' element' : ' elements'),
        }),
      });
    }
    scopesList = scopes;
    const select = options.dom.select;
    if (select) {
      select.replaceChildren(...scopes.map((scope, index) => {
        const option = options.dom.createOption();
        option.value = String(index);
        option.textContent = scope.reason ? scope.label + ' (' + (scope.disabledSuffix || scope.reason) + ')' : scope.label;
        option.disabled = !!scope.reason;
        if (scope.reason) option.title = scope.reason;
        return option;
      }));
    }
    if (select) select.onchange = () => { editScope = scopesList[Number(select.value)]; };
    chooseDefault();
    if (options.dom.row) options.dom.row.style.display = 'block';
    // The picker states where edits go; a shared-source warning beside it would only repeat that.
    if (options.dom.mappingError) options.dom.mappingError.hidden = true;
  }

  /**
   * With the Auto format, styles go where the element has them: into its CSS Modules class. Otherwise, like a Figma instance,
   * default to the outermost usage that reaches the element. Inline styles cannot reach a usage, and shared cva scopes are strictly opt-in.
   */
  function chooseDefault(): void {
    const format = options.captureStyleFormat();
    let chosen = !format || (format === 'inline' && !options.hasTailwind()) ? scopesList.findIndex(isCssClass) : -1;
    if (chosen < 0) {
      chosen = 0;
      if (format !== 'inline') {
        scopesList.forEach((scope, index) => {
          if (index && !scope.variant && !scope.classTarget && !scope.reason) chosen = index;
        });
      }
    }
    if (options.dom.select) options.dom.select.value = String(chosen);
    editScope = scopesList[chosen];
  }

  const isCssClass = (scope: EditScopeEntry | null) => scope?.classTarget?.kind === 'css-class';

  /** The format decides whether the CSS class is the default. */
  function formatChanged(): void {
    if (scopesList.some(isCssClass)) chooseDefault();
  }

  /** These are read back from the element itself, or are a step from its own value. */
  function staysOnElement(change: EditScopeChange): boolean {
    const styles = change.type === 'class' ? { [change.property || '']: change.value } : change.value;
    return Object.entries(styles || {}).some(([property, value]) => /^(className|transition|viewTransition)/.test(property) || /^[-+]=/.test(String(value)));
  }

  /** Class edits for the selection go to its chosen scope; other edits stay on the element. */
  function route(
    source: string,
    change: EditScopeChange,
  ): { source: string; change: EditScopeChange; sideEffectFiles?: string[] } | null {
    const selected = options.getSelected();
    // A scope belongs to the element it was computed for, even if the selection changed without a new report.
    if (!editScope || !selected || !samePoint(source, selected.source) || !samePoint(editScope.element, source)
      || (samePoint(editScope.source, source) && !editScope.variant && !editScope.classTarget)) return { source, change };
    if (!['class', 'multi-class', 'style'].includes(change.type)) return { source, change };
    if (isCssClass(editScope)) {
      if (staysOnElement(change)) return { source, change };
      return { source, change: { ...change, authoringRepresentation: undefined, classTarget: editScope.classTarget }, sideEffectFiles: editScope.sideEffectFiles };
    }
    // Inline styles land on the definition's element, so they cannot follow a usage, cva base, or variant scope.
    if (change.authoringRepresentation === 'inline') {
      const ownerName = selected.owners?.[0]?.name;
      options.showToast(
        'info',
        'Inline styles cannot target this scope. Choose Tailwind, or ' + (ownerName ? 'edit every <' + ownerName + '>.' : 'edit this element.'),
      );
      return null;
    }
    const routed = change.type === 'style' ? { ...change, authoringRepresentation: 'tailwind' } : change;
    return {
      source: editScope.source,
      change: {
        ...routed,
        ...(editScope.classTarget ? { classTarget: editScope.classTarget } : {}),
        ...(editScope.variant ? { variant: editScope.variant } : {}),
      },
      ...(editScope.sideEffectFiles && editScope.sideEffectFiles.length ? { sideEffectFiles: editScope.sideEffectFiles } : {}),
    };
  }

  function remap(remapFn: (source: string) => string): void {
    for (const scope of scopesList) {
      scope.element = remapFn(scope.element);
      scope.source = remapFn(scope.source);
    }
    if (editScopeKey) {
      const levels = buildLevels(options.getSelected());
      editScopeKey = levels.length < 1 ? '' : JSON.stringify(levels);
    }
  }

  function current(): EditScopeEntry | null {
    return editScope;
  }

  return { request, reset, accept, route, remap, current, formatChanged };
}
