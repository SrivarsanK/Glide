import type { ServerMessage, SourceChange, SourceEdit } from '@srivarsank/core';
import type { createMutationScope } from '../mutation-scope.js';
import { breakpointMinWidth } from '../previews.js';
import type { SourceReference } from '../source-mapping.js';
import { getFileDigest, sameSourceFile } from './file-versions.js';
import type { createEditorTransport } from './transport.js';

type StatusMessage = ServerMessage<'status'>;
type ChangedFile = NonNullable<StatusMessage['changedFiles']>[number];

interface StagedEdit {
  change: SourceChange;
  /** Where the edit is written, and the version of the file it was made on. */
  parsed: SourceReference & { expectedDigest: string };
  /** The element that shows the edit. A shared component's edit is written somewhere else. */
  previewTarget: string;
  sideEffectDigests?: Record<string, string>;
}

interface Batch {
  batchId: string;
  edits: SourceEdit[];
  items: { source: string; key: string; item: StagedEdit }[];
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

/** A file this edit writes to has changed since, so its line may hold another element now. */
function isStale(item: StagedEdit): boolean {
  const changed = (file: string, digest: string) => (getFileDigest(file) || digest) !== digest;
  return changed(item.parsed.file, item.parsed.expectedDigest)
    || Object.entries(item.sideEffectDigests ?? {}).some(([file, digest]) => changed(file, digest));
}

/** Edits that wait for Apply: the buffer, the batch being saved, the previews on the artboards, and the Apply bar. */
export function createStaging(options: StagingOptions) {
  const { transport, post, toast } = options;
  /** By source, then by what the edit changes, so a newer value replaces the older one. */
  const staged = new Map<string, Map<string, StagedEdit>>();
  let pendingBatch: Batch | null = null;
  let appliedCount = 0;
  let previewState: 'after' | 'before' = 'after';
  let previewedPseudoState = '';

  function count(): number {
    let total = 0;
    staged.forEach(byKey => { total += byKey.size; });
    return total;
  }

  function updateBar(): void {
    const { bar, count: label, previewLabel } = options.dom;
    const total = count();
    options.counted(total);
    // Edits made on the page are staged in Instant mode too, so the bar shows whenever any wait.
    bar.style.display = total ? 'inline-flex' : 'none';
    if (!total) return;
    label.textContent = `${total} change${total > 1 ? 's' : ''} staged`;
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
      if ((target && previewTarget !== target) || isStale(item)) return;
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
    const byKey = staged.get(source) ?? new Map<string, StagedEdit>();
    staged.set(source, byKey);
    options.scope.entries(change).forEach(entry => byKey.set(entry.key, {
      change: entry.change as SourceChange, // Each entry is the change it was given, cut to one property.
      parsed: { ...parsed, expectedDigest },
      previewTarget: target,
      ...(digests.length ? { sideEffectDigests: Object.fromEntries(digests) as Record<string, string> } : {}),
    }));

    const wasBefore = previewState === 'before';
    previewState = 'after';
    preview(wasBefore ? null : target);
    updateBar();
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
    const all = [...staged].flatMap(([source, byKey]) => [...byKey].map(([key, item]) => ({ source, key, item })));
    // The server refuses a stale edit, but only once its own transaction comes. By then the ones before it are saved.
    if (all.some(({ item }) => isStale(item))) { toastStale(); return; }

    // Structural actions (such as a staged drag-out detach) must each run in their own transaction.
    // Run non-structural edits first, then each structural edit one at a time after remapping.
    const regular = all.filter(({ item }) => !STRUCTURAL_TYPES.has(item.change.type));
    const items = regular.length ? regular : all.slice(0, 1);
    if (!items.length) return;
    pendingBatch = {
      batchId: 'batch:' + crypto.randomUUID(),
      edits: items.map(({ item: { parsed, sideEffectDigests, change } }) =>
        ({ ...parsed, hash: parsed.hash ?? undefined, ...(sideEffectDigests ? { sideEffectDigests } : {}), change })),
      items,
      continueAfter: items.length < all.length,
    };
    transport.send({ type: 'batch-edit', batchId: pendingBatch.batchId, edits: pendingBatch.edits });
    if (!continuing) toast('info', 'Waiting for source persistence');
  }

  /** Takes the server's reply to a batch. When it returns true, follow the save's moves with `remap`, then `applyRest`. */
  function settle(message: StatusMessage): boolean {
    if (message.action !== 'batch-edit' || !pendingBatch || message.transactionId !== pendingBatch.batchId) return false;
    const { items, continueAfter } = pendingBatch;
    pendingBatch = null;
    let more = false;
    if (message.success) {
      items.forEach(({ source, key, item }) => {
        const byKey = staged.get(source);
        if (byKey?.get(key) === item) byKey.delete(key);
        if (byKey?.size === 0) staged.delete(source);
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

  /** Follows a save, so each staged edit keeps naming its own element in the new version of the file. */
  function remap(changedFiles: ChangedFile[], move: (source: string) => string, isDeleted: (source: string) => boolean): void {
    if (!staged.size) return;
    const changeTo = (path: string) =>
      changedFiles.find(file => sameSourceFile(file.path, path) || sameSourceFile(file.relativePath, path));
    const before = [...staged];
    staged.clear();
    const keep = (source: string, key: string, item: StagedEdit) => {
      const byKey = staged.get(source) ?? new Map<string, StagedEdit>();
      staged.set(source, byKey.set(key, item));
    };
    before.forEach(([source, byKey]) => {
      const nextSource = move(source);
      byKey.forEach((item, key) => {
        const changed = changeTo(item.parsed.file);
        // Made before an outside change: this save's moves say nothing about its line.
        if (changed && item.parsed.expectedDigest !== changed.oldDigest) { keep(source, key, item); return; }
        if (isDeleted(source)) return;
        item.parsed = {
          ...item.parsed, ...options.parse(nextSource), expectedDigest: changed ? changed.newDigest : item.parsed.expectedDigest,
        };
        if (item.sideEffectDigests) {
          item.sideEffectDigests = Object.fromEntries(Object.entries(item.sideEffectDigests).map(([file, digest]) => {
            const sideEffect = changeTo(file);
            return [file, sideEffect?.newDigest && digest === sideEffect.oldDigest ? sideEffect.newDigest : digest];
          }));
        }
        item.previewTarget = move(item.previewTarget);
        // The same object: a batch on its way finds the items it applied by identity.
        keep(nextSource, key, item);
      });
    });
    updateBar();
  }

  return {
    stage, count, replay, reconcile, togglePreview, discard, apply: () => send(false), applyRest,
    settle, rejected, reportStale, remap,
  };
}
