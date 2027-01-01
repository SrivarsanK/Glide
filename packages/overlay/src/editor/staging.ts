import type { ServerMessage, SourceChange, SourceEdit } from '@srivarsank/core';
import type { createMutationScope } from '../mutation-scope.js';
import { breakpointMinWidth } from '../previews.js';
import type { SourceReference } from '../source-mapping.js';
import { getFileDigest, sameSourceFile } from './file-versions.js';
import type { createEditorTransport } from './transport.js';

type StatusMessage = ServerMessage<'status'>;
/** This tab's own save, or one it heard of. */
type Save = StatusMessage & Partial<Pick<ServerMessage<'source-saved'>, 'actor'>>;

interface StagedEdit {
  change: SourceChange;
  /** Where the edit is written, and the version of the file it was made on. */
  parsed: SourceReference & { expectedDigest: string };
  /** The element that shows the edit. A shared component's edit is written somewhere else. */
  previewTarget: string;
  sideEffectDigests?: Record<string, string>;
  /** Set when nothing says whether a newer value is for the same element. Then this one must not replace that value. */
  ifUnchanged?: boolean;
}

interface Batch {
  batchId: string;
  edits: SourceEdit[];
  items: StagedEdit[];
  /** More staged edits wait for a transaction of their own. */
  continueAfter: boolean;
}

type PreviewMessage =
  | { type: 'glide:preview-style'; sourceId: string; styles: Record<string, unknown> }
  | { type: 'glide:preview-text'; source: string; value: string }
  | { type: 'glide:clear-preview' };

interface StagingOptions {
  dom: { bar: HTMLElement; count: HTMLElement; previewLabel: HTMLElement };
  scope: ReturnType<typeof createMutationScope>;
  transport: Pick<ReturnType<typeof createEditorTransport>, 'isOpen' | 'send'>;
  parse(source: string): SourceReference | null;
  /** Reaches every artboard wide enough for the breakpoint, or only the given one. */
  post(message: PreviewMessage, breakpoint?: string, onlyFrame?: HTMLIFrameElement): void;
  breakpoints(): [name: string, minWidth: string][] | null;
  /** False in Instant mode. */
  stagedMode(): boolean;
  toast(kind: 'success' | 'info' | 'error', message: string): void;
  counted(count: number): void;
}

const STRUCTURAL_TYPES = new Set([
  'delete', 'duplicate', 'paste', 'insert', 'group', 'ungroup',
  'reorder', 'reparent', 'arrange', 'detach', 'attach',
  'workspace-position', 'retag', 'extract', 'insert-markup',
]);

function isOld(file: string, digest: string): boolean {
  return (getFileDigest(file) || digest) !== digest;
}

/** The edit was not followed through a later save, so its line may hold another element now. */
function isStale({ parsed }: StagedEdit): boolean {
  return isOld(parsed.file, parsed.expectedDigest);
}

/** The server can refuse the edit, and would refuse every other edit of its batch with it. */
function isAtRisk(item: StagedEdit): boolean {
  return isStale(item) || Object.entries(item.sideEffectDigests ?? {}).some(([file, digest]) => isOld(file, digest));
}

/** Edits that wait for Apply: the buffer, the batch being saved, the previews on the artboards, and the Apply bar. */
export function createStaging(options: StagingOptions) {
  const { transport, post, toast } = options;
  /** By place, then by what the edit changes, so a newer value replaces the older one. */
  const staged = new Map<string, Map<string, StagedEdit>>();
  /** Without the hash, which a save adds to a source and the page does not know. */
  const placeOf = ({ file, line, column }: SourceReference) => `${file}:${line}:${column}`;
  /** For an edit whose place another element may have now, so that both stay. */
  const apart = (place: string, digest: string) => `${place}@${digest}`;
  let pendingBatch: Batch | null = null;
  let appliedCount = 0;
  let previewState: 'after' | 'before' = 'after';
  let previewedPseudoState = '';

  function count(): number {
    let total = 0;
    staged.forEach(byKey => { total += byKey.size; });
    return total;
  }

  /** What to add when the server may refuse some of the edits. */
  function warning(): string {
    const total = count();
    let safe = 0;
    staged.forEach(byKey => byKey.forEach(item => { if (!isAtRisk(item)) safe++; }));
    return safe < total ? `. Apply may save ${safe ? `only ${safe}` : 'none'}` : '';
  }

  function updateBar(): void {
    const { bar, count: label, previewLabel } = options.dom;
    const total = count();
    options.counted(total);
    // Edits made on the page are staged in Instant mode too, so the bar shows whenever any wait.
    bar.style.display = total ? 'inline-flex' : 'none';
    if (!total) return;
    label.textContent = `${total} change${total > 1 ? 's' : ''} staged${warning()}`;
    previewLabel.textContent = previewState === 'after' ? 'Before' : 'After';
  }

  function clearPreviews(): void {
    post({ type: 'glide:clear-preview' });
    previewedPseudoState = '';
  }

  /** Shows the staged edits: all of them or one element's, on every artboard or on one. */
  function preview(target?: string | null, onlyFrame?: HTMLIFrameElement): void {
    const selectedState = options.scope.capture<Pick<SourceChange, 'type' | 'pseudoState'>>({ type: 'style' }).pseudoState || '';
    if (!onlyFrame) {
      if (previewedPseudoState && previewedPseudoState !== selectedState) {
        clearPreviews();
        target = null;
      }
      previewedPseudoState = selectedState;
    }

    const styles = new Map<string, { sourceId: string; pseudoState: string; breakpoint: string; styles: Record<string, unknown> }>();
    const texts = new Map<string, string>();
    staged.forEach(byKey => byKey.forEach(item => {
      const { change, previewTarget } = item;
      if (!previewTarget || (target && previewTarget !== target) || isStale(item)) return;
      if (change.type === 'text') { texts.set(previewTarget, change.value); return; }
      const { pseudoState = '', breakpoint = '' } = change;
      if (pseudoState && pseudoState !== selectedState) return;
      const values = ['style', 'layout'].includes(change.type) && change.value && typeof change.value === 'object' ? change.value
        : change.property ? { [change.property]: change.value } : null;
      if (!values) return;
      const key = JSON.stringify([previewTarget, pseudoState, breakpoint]);
      const group = styles.get(key) ?? { sourceId: previewTarget, pseudoState, breakpoint, styles: {} };
      Object.assign(group.styles, values);
      styles.set(key, group);
    }));

    // The page lets a later preview win, so they go in cascade order: base styles, then each state, narrowest first.
    const minWidth = (breakpoint: string) => breakpointMinWidth(breakpoint, options.breakpoints()) ?? 0;
    [...styles.values()]
      .sort((a, b) => Number(!!a.pseudoState) - Number(!!b.pseudoState) || minWidth(a.breakpoint) - minWidth(b.breakpoint))
      .forEach(group => post({ type: 'glide:preview-style', sourceId: group.sourceId, styles: group.styles }, group.breakpoint || undefined, onlyFrame));
    texts.forEach((value, source) => post({ type: 'glide:preview-text', source, value }, undefined, onlyFrame));
  }

  /**
   * Returns whether the edit was staged. `fromPage` means the page reported it: its scripts can post that message
   * without the user doing anything, so it waits for Apply, a click in the editor, even in Instant mode.
   */
  function stage(source: string, change: SourceChange, previewTarget?: string | null, fromPage?: boolean, sideEffectFiles?: string[]): boolean {
    const refuse = (kind: 'info' | 'error', message: string) => { toast(kind, message); return false; };
    if (pendingBatch) return refuse('info', 'Wait for the current source changes to finish.');
    const parsed = options.parse(source);
    if (!parsed) return refuse('error', 'This element has no editable source mapping.');
    const expectedDigest = getFileDigest(parsed.file);
    const digests = (sideEffectFiles ?? []).map(file => [file, getFileDigest(file)] as const);
    if (!expectedDigest || digests.some(([, digest]) => !digest)) {
      return refuse('error', 'Source mapping is not ready. Select the element again.');
    }

    const target = previewTarget || source;
    const place = placeOf(parsed), byKey = staged.get(place) ?? new Map<string, StagedEdit>();
    staged.set(place, byKey);
    // The file can be back at the version of an edit that was set apart. Then that one is for the same element.
    const same = staged.get(apart(place, expectedDigest));
    let replacedOld = false;
    options.scope.entries(change).forEach(entry => {
      const old = byKey.get(entry.key);
      if (old && old.parsed.expectedDigest !== expectedDigest) {
        // Next to an edit that was set apart, the old one is likely for another element, so both stay, and the server saves it
        // only if nobody changed its element. Otherwise it is most likely for this one, and Apply would save it after the newer value.
        const oldPlace = apart(place, old.parsed.expectedDigest);
        if (same?.has(entry.key)) staged.set(oldPlace, new Map(staged.get(oldPlace)).set(entry.key, { ...old, ifUnchanged: true }));
        else replacedOld = true;
      }
      same?.delete(entry.key);
      byKey.set(entry.key, {
        change: entry.change as SourceChange, // Each entry is the change it was given, cut to one property.
        parsed: { ...parsed, expectedDigest },
        previewTarget: target,
        ...(digests.length ? { sideEffectDigests: Object.fromEntries(digests) as Record<string, string> } : {}),
      });
    });

    const wasBefore = previewState === 'before';
    previewState = 'after';
    preview(wasBefore ? null : target);
    updateBar();
    if (replacedOld) toast('info', `Replaced a staged change that was made on an older version of ${parsed.file}.`);
    if (fromPage && !options.stagedMode()) toast('info', 'Edits made on the page are staged. Click Apply to save them.');
    return true;
  }

  /** For an artboard whose page just loaded. */
  function replay(frame: HTMLIFrameElement | null): void {
    if (frame && previewState === 'after') preview(null, frame);
  }

  /** For when an artboard's width or the edited state changed, so other edits may apply. */
  function reconcile(): void {
    if (!staged.size || previewState !== 'after') return;
    clearPreviews();
    preview();
  }

  function togglePreview(): void {
    previewState = previewState === 'after' ? 'before' : 'after';
    if (previewState === 'after') preview();
    else clearPreviews();
    updateBar();
  }

  function discard(): void {
    if (pendingBatch) return;
    clearPreviews();
    staged.clear();
    updateBar();
    toast('info', 'Discarded all staged changes');
  }

  function toastStale(): void {
    toast('info', `A file changed after you staged these edits, so ${appliedCount ? 'the rest were not' : 'none were'
    } saved. Discard them and make them again.`);
  }

  function send(continuing: boolean): void {
    if (!transport.isOpen()) { toast('error', 'WebSocket not connected'); return; }
    if (pendingBatch) {
      transport.send({ type: 'batch-edit', batchId: pendingBatch.batchId, edits: pendingBatch.edits });
      return;
    }
    if (!continuing) appliedCount = 0;
    const all = [...staged.values()].flatMap(byKey => [...byKey.values()]);
    const safe = all.filter(item => !isAtRisk(item)), next = safe.length ? safe : all;

    // Structural actions (such as a staged drag-out detach) must each run in their own transaction.
    // Run non-structural edits first, then each structural edit one at a time after remapping.
    const regular = next.filter(item => !STRUCTURAL_TYPES.has(item.change.type));
    const items = regular.length ? regular : next.slice(0, 1);
    if (!items.length) return;
    pendingBatch = {
      batchId: 'batch:' + crypto.randomUUID(),
      edits: items.map(({ parsed, sideEffectDigests, ifUnchanged, change }) =>
        ({ ...parsed, hash: parsed.hash ?? undefined, ...(sideEffectDigests ? { sideEffectDigests } : {}), ...(ifUnchanged ? { ifUnchanged } : {}), change })),
      items,
      continueAfter: items.length < all.length,
    };
    transport.send({ type: 'batch-edit', batchId: pendingBatch.batchId, edits: pendingBatch.edits });
    if (!continuing) toast('info', `Waiting for source persistence${warning()}`);
  }

  /** Takes the server's reply to a batch. When it returns true, follow the save's moves with `remap`, then `applyRest`. */
  function settle(message: StatusMessage): boolean {
    if (message.action !== 'batch-edit' || !pendingBatch || message.transactionId !== pendingBatch.batchId) return false;
    const { items, continueAfter } = pendingBatch;
    pendingBatch = null;
    let more = false;
    // What was saved before its answer was lost is in the file too. The server follows the rest from their own version.
    if (message.success || message.error?.startsWith('ALREADY_SAVED')) {
      // Another save can have moved them to other sources since.
      staged.forEach((byKey, source) => {
        byKey.forEach((item, key) => { if (items.includes(item)) byKey.delete(key); });
        if (!byKey.size) staged.delete(source);
      });
      appliedCount += message.count ?? items.length;
      more = continueAfter && count() > 0;
      if (!more) {
        clearPreviews();
        toast('success', `Applied ${appliedCount} source changes`);
      }
    }
    if (!more) appliedCount = 0;
    updateBar();
    return more;
  }

  function applyRest(): void {
    if (count()) send(true);
  }

  /** The transport gave up on a transaction. */
  function rejected(transactionId: string): void {
    if (pendingBatch?.batchId !== transactionId) return;
    pendingBatch = null;
    updateBar();
  }

  /** The server found an edit stale. Returns whether it was in a staged batch, which this then reports. */
  function reportStale(): boolean {
    if (!pendingBatch) return false;
    toastStale();
    return true;
  }

  /**
   * Follows a save, so each staged edit keeps naming its own element in the new version of the file. An edit that cannot be
   * followed keeps the version it was made on, and Apply lets the server decide.
   */
  function remap(save: Save, move: (source: string) => string): void {
    if (!staged.size) return;
    const kept = new Set(save.selectionRemaps?.map(item => item.oldSourceId));
    const changeTo = (path: string) =>
      save.changedFiles?.find(file => sameSourceFile(file.path, path) || sameSourceFile(file.relativePath, path));
    const follows = (source: string) => { const at = options.parse(source); return !at || !changeTo(at.file) || kept.has(placeOf(at)); };
    const before = [...staged];
    staged.clear();
    const keep = (key: string, item: StagedEdit, place = placeOf(item.parsed)) => {
      staged.set(place, (staged.get(place) ?? new Map<string, StagedEdit>()).set(key, item));
    };
    const left: [source: string, key: string, item: StagedEdit][] = [];
    // The file is at the version of these edits again, so their places are right. A newer edit of the same element takes its key below.
    const isBack = ({ parsed }: StagedEdit) => changeTo(parsed.file)?.newDigest === parsed.expectedDigest;
    before.forEach(([, byKey]) => byKey.forEach((item, key) => { if (isBack(item)) keep(key, item); }));
    before.forEach(([source, byKey]) => {
      const nextSource = move(source);
      byKey.forEach((item, key) => {
        if (isBack(item)) return;
        const { change, parsed } = item, changed = changeTo(parsed.file);
        if (source !== placeOf(parsed)) { keep(key, item, source); return; }
        const current = !changed || parsed.expectedDigest === changed.oldDigest;
        if (current && !save.actor && save.deletedSourceIds?.includes(source)) return;
        // An agent or another tab wrote this text after the user did, or another program changed the element. Saving would lose that.
        const rewritten = (save.actor === 'external' || (save.actor && change.type === 'text')) && save.rewrittenSourceIds?.includes(source);
        // A cva definition is not part of the element, so nothing here says whether the other program changed it.
        const elsewhere = save.actor === 'external' && (change.variant || (change.classTarget && change.classTarget.kind !== 'element'));
        if (!current || !follows(source) || (changed && (rewritten || elsewhere))) {
          left.push([source, key, item]);
          return;
        }
        item.parsed = { ...parsed, ...options.parse(nextSource), expectedDigest: changed ? changed.newDigest : parsed.expectedDigest };
        // The server compares another program's changes to these files with what the edit writes.
        if (item.sideEffectDigests && save.actor !== 'external') {
          item.sideEffectDigests = Object.fromEntries(Object.entries(item.sideEffectDigests).map(([file, digest]) => {
            const sideEffect = changeTo(file);
            return [file, sideEffect?.newDigest && digest === sideEffect.oldDigest ? sideEffect.newDigest : digest];
          }));
        }
        item.previewTarget = follows(item.previewTarget) ? move(item.previewTarget) : '';
        // The same object: a batch on its way finds the items it applied by identity.
        keep(key, item);
      });
    });
    // A newer value for the element at a place replaces the edit there. Once another element has the place, or can have it
    // because another program changed what is there, the old edit is set apart until the server has seen it.
    left.forEach(([source, key, item]) => {
      const at = follows(source) && options.parse(move(source));
      const replaced = save.actor === 'external' && save.rewrittenSourceIds?.includes(source);
      const stays = at && placeOf(at) === source && !replaced && !staged.get(source)?.has(key);
      keep(key, item, stays ? source : apart(source, item.parsed.expectedDigest));
    });
    updateBar();
  }

  return {
    stage, count, mayRefuse: () => !!warning(), refresh: updateBar, replay, reconcile, togglePreview, discard, apply: () => send(false), applyRest,
    settle, rejected, reportStale, remap,
  };
}
