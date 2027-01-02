import type { ClientMessage, ServerMessage, SourceEdit } from '@srivarsank/core';

type StructuralType = 'insert' | 'reorder' | 'reparent' | 'group' | 'ungroup' | 'arrange';
type HistoryType = 'undo' | 'UNDO' | 'redo' | 'REDO' | 'JUMP_TO_HISTORY';
type QueuedMessage = ClientMessage<'batch-edit' | 'theme' | HistoryType>;
type MutationMessage = QueuedMessage | ClientMessage<'edit' | StructuralType>;
/** What a control adds for the transport, which takes it off before sending. */
export interface LocalFields { previewVersion?: number; previewVersions?: number[]; sideEffectFiles?: string[] }

interface Mapping {
  parse(source: unknown, currentFile?: string | null): { file: string; line: number; column: number; hash: string | null } | null;
}
export interface TransportOptions {
  send(data: string): void;
  digest(file: string): string | undefined;
  currentFile(): string | null;
  id(): string;
  error(message: string): void;
  rejected?(transactionId: string): void;
  /** Files whose digest the server no longer matches: they changed outside this editor. */
  stale?(files: string[]): void;
  mapping: Mapping;
}

/**
 * Self-contained browser migration boundary for every served mutation control. A queued edit keeps the version it was
 * made on: the server follows it through the saves before it.
 */
export function createMutationTransport(options: TransportOptions) {
  type Request = { id: string; message: QueuedMessage; history: boolean; previewVersions: number[] };
  let active: Request | null = null;
  const queue: Request[] = [];
  let ready = false;
  const structural = ['insert', 'reorder', 'reparent', 'group', 'ungroup', 'arrange'];
  const history = ['undo', 'UNDO', 'redo', 'REDO', 'JUMP_TO_HISTORY'];
  const isMutation = (message: ClientMessage): message is MutationMessage =>
    ['edit', 'batch-edit', 'theme', ...structural, ...history].includes(message.type);
  const isStructural = (message: ClientMessage): message is ClientMessage<StructuralType> => structural.includes(message.type);
  const isHistory = (message: ClientMessage): message is ClientMessage<HistoryType> => history.includes(message.type);
  const editsOf = (request: Request): SourceEdit[] => request.message.type === 'batch-edit' ? request.message.edits : [];
  function collectPreviewVersions(source: LocalFields, into: number[]) {
    if (typeof source.previewVersion === 'number' && into.indexOf(source.previewVersion) === -1) {
      into.push(source.previewVersion);
    }
    if (Array.isArray(source.previewVersions)) {
      for (const version of source.previewVersions) {
        if (typeof version === 'number' && into.indexOf(version) === -1) into.push(version);
      }
    }
  }
  function cancelQueue(): number[] {
    const cancelled: number[] = [];
    for (const request of queue.splice(0)) {
      for (const version of request.previewVersions) {
        if (cancelled.indexOf(version) === -1) cancelled.push(version);
      }
      options.rejected?.(request.id);
    }
    return cancelled;
  }
  function transmit() {
    if (!ready) return;
    if (!active) active = queue.shift() || null;
    if (active) options.send(JSON.stringify(active.message));
  }
  function send(payload: string): boolean {
    const message: ClientMessage & LocalFields = JSON.parse(payload);
    if (!isMutation(message)) {
      options.send(payload);
      return true;
    }
    try {
      if (isHistory(message)) {
        if (active || queue.length) throw new Error('Wait for source changes before changing history.');
        const id = message.transactionId || options.id();
        queue.push({ id, history: true, message: { ...message, transactionId: id }, previewVersions: [] });
      } else if (message.type === 'theme') {
        if (active?.history) throw new Error('Wait for history restoration before editing.');
        const id = message.transactionId || options.id();
        if (active?.id === id) { transmit(); return true; }
        if (queue.some(item => item.id === id)) return true;
        queue.push({ id, history: false, message: { ...message, transactionId: id }, previewVersions: [] });
      } else {
        if (active?.history) throw new Error('Wait for history restoration before editing.');
        let edits: (SourceEdit & LocalFields)[];
        if (isStructural(message)) {
          const source = message.type === 'insert' ? message.parentId : message.type === 'group' ? message.selectedIds?.[0]
            : message.sourceId || message.targetId || message.groupId;
          const parsed = options.mapping.parse(source, message.file || options.currentFile());
          if (!parsed) throw new Error('Select an authored source target before changing structure.');
          edits = [{ ...parsed, hash: parsed.hash ?? undefined, change: { ...message, parentId: message.newParentId || message.parentId, sources: message.selectedIds } }];
        } else {
          edits = message.type === 'batch-edit' ? message.edits : [message];
        }
        if (!Array.isArray(edits) || !edits.length) throw new Error('No source changes to apply.');
        const id = (message.type === 'batch-edit' && message.batchId) || message.transactionId || options.id();
        if (active?.id === id) { transmit(); return true; }
        if (queue.some(item => item.id === id)) return true;
        const previewVersions: number[] = [];
        collectPreviewVersions(message, previewVersions);
        const captured = edits.map((edit, index) => {
          const file = edit.file || options.currentFile();
          const digest = edit.expectedDigest || (file && options.digest(file));
          if (!file || !digest) throw new Error('Source mapping is not ready. Select the element again.');
          collectPreviewVersions(edit, previewVersions);
          const sideEffectDigests: Record<string, string> =
            edit.sideEffectDigests && typeof edit.sideEffectDigests === 'object' && !Array.isArray(edit.sideEffectDigests)
              ? { ...edit.sideEffectDigests }
              : {};
          if (Array.isArray(edit.sideEffectFiles)) {
            for (const seFile of edit.sideEffectFiles) {
              if (typeof seFile !== 'string' || !seFile || seFile in sideEffectDigests) continue;
              const seDigest = options.digest(seFile);
              if (!seDigest) throw new Error('Source mapping is not ready. Select the element again.');
              sideEffectDigests[seFile] = seDigest;
            }
          }
          const next = { ...edit, file, expectedDigest: digest, operationId: edit.operationId || `${id}:${index}` };
          delete next.sideEffectFiles;
          delete next.previewVersion;
          delete next.previewVersions;
          if (Object.keys(sideEffectDigests).length) next.sideEffectDigests = sideEffectDigests;
          return next;
        });
        queue.push({ id, history: false, message: { type: 'batch-edit', batchId: id, edits: captured }, previewVersions });
      }
      if (!active) transmit();
      return true;
    } catch (error) {
      const id = (message.type === 'batch-edit' && message.batchId) || message.transactionId;
      if (id) options.rejected?.(id);
      options.error(error instanceof Error ? error.message : String(error));
      return false;
    }
  }
  function accept(message: ServerMessage): { accepted: true; savedVersions: number[]; rolledBackVersions: number[]; savedEdits?: SourceEdit[] } | undefined {
    if (message.type !== 'status' || !active || message.transactionId !== active.id) return undefined;
    const completed = active;
    active = null;
    // What was saved before, without an answer that arrived, is no conflict: the edits after it can still go out.
    if (!message.success && !message.error?.startsWith('ALREADY_SAVED')) {
      const files = [...new Set<string>(editsOf(completed).flatMap(edit => [
        edit.file,
        ...(edit.sideEffectDigests && typeof edit.sideEffectDigests === 'object' ? Object.keys(edit.sideEffectDigests) : []),
      ]).filter(Boolean))];
      if (String(message.error || '').startsWith('STALE_DIGEST') && files.length) options.stale?.(files);
      if (queue.length) options.error('Queued live changes were cancelled after a source conflict. Select the element again.');
      const cancelled = cancelQueue();
      const rolledBackVersions = completed.previewVersions.slice();
      for (const version of cancelled) {
        if (rolledBackVersions.indexOf(version) === -1) rolledBackVersions.push(version);
      }
      return { accepted: true, savedVersions: [], rolledBackVersions };
    }
    transmit();
    return { accepted: true, savedVersions: completed.previewVersions.slice(), rolledBackVersions: [], savedEdits: editsOf(completed) };
  }
  return { send, accept, connected() { ready = true; transmit(); }, disconnected() { ready = false; },
    pending() { return (active ? 1 : 0) + queue.length; } };
}
