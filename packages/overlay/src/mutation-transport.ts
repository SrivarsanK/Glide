interface Mapping {
  parse(source: unknown, currentFile?: string | null): { file: string; line: number; column: number; hash: string | null } | null;
  remap(source: string, remaps: any[], currentFile?: string | null): string;
}
interface TransportOptions {
  send(data: string): void;
  digest(file: string): string | undefined;
  currentFile(): string | null;
  id(): string;
  error(message: string): void;
  rejected?(transactionId: string): void;
  /** Files whose digest the server no longer matches: they changed outside this editor. */
  stale?(files: string[]): void;
  sameFile?(a: string, b: string): boolean;
  mapping: Mapping;
}

/** Self-contained browser migration boundary for every served mutation control. */
export function createMutationTransport(options: TransportOptions) {
  type Request = { id: string; message: any; history: boolean; previewVersion?: number };
  let active: Request | null = null;
  const queue: Request[] = [];
  let ready = false;
  let maxSettledPreviewVersion = 0;
  const structural = ['insert', 'reorder', 'reparent', 'group', 'ungroup', 'arrange'];
  const history = ['undo', 'UNDO', 'redo', 'REDO', 'JUMP_TO_HISTORY'];
  const matchFile = options.sameFile || ((a: string, b: string) => a === b);
  function cancelQueue(): number {
    let maxCancelled = 0;
    for (const request of queue.splice(0)) {
      if (typeof request.previewVersion === 'number' && request.previewVersion > maxCancelled) {
        maxCancelled = request.previewVersion;
      }
      options.rejected?.(request.id);
    }
    return maxCancelled;
  }
  function transmit() {
    if (!ready) return;
    if (!active) active = queue.shift() || null;
    if (active) options.send(JSON.stringify(active.message));
  }
  function send(payload: string): boolean {
    const message = JSON.parse(payload);
    if (!['edit', 'batch-edit', 'theme', ...structural, ...history].includes(message.type)) {
      options.send(payload);
      return true;
    }
    try {
      if (history.includes(message.type)) {
        if (active || queue.length) throw new Error('Wait for source changes before changing history.');
        const id = message.transactionId || options.id();
        queue.push({ id, history: true, message: { ...message, transactionId: id } });
      } else if (message.type === 'theme') {
        if (active?.history) throw new Error('Wait for history restoration before editing.');
        const id = message.transactionId || options.id();
        if (active?.id === id) { transmit(); return true; }
        if (queue.some(item => item.id === id)) return true;
        queue.push({ id, history: false, message: { ...message, transactionId: id } });
      } else {
        if (active?.history) throw new Error('Wait for history restoration before editing.');
        let edits = message.type === 'batch-edit' ? message.edits : [message];
        if (structural.includes(message.type)) {
          const source = message.type === 'insert' ? message.parentId : message.type === 'group' ? message.selectedIds?.[0]
            : message.sourceId || message.targetId || message.groupId;
          const parsed = options.mapping.parse(source, message.file || options.currentFile());
          if (!parsed) throw new Error('Select an authored source target before changing structure.');
          edits = [{ ...parsed, change: { ...message, parentId: message.newParentId || message.parentId, sources: message.selectedIds } }];
        }
        if (!Array.isArray(edits) || !edits.length) throw new Error('No source changes to apply.');
        const id = message.batchId || message.transactionId || options.id();
        if (active?.id === id) { transmit(); return true; }
        if (queue.some(item => item.id === id)) return true;
        let previewVersion = typeof message.previewVersion === 'number' ? message.previewVersion : 0;
        const captured = edits.map((edit: any, index: number) => {
          const file = edit.file || options.currentFile();
          const digest = edit.expectedDigest || (file && options.digest(file));
          if (!digest) throw new Error('Source mapping is not ready. Select the element again.');
          if (typeof edit.previewVersion === 'number' && edit.previewVersion > previewVersion) {
            previewVersion = edit.previewVersion;
          }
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
          const next: any = { ...edit, file, expectedDigest: digest, operationId: edit.operationId || `${id}:${index}` };
          delete next.sideEffectFiles;
          delete next.previewVersion;
          if (Object.keys(sideEffectDigests).length) next.sideEffectDigests = sideEffectDigests;
          return next;
        });
        queue.push({ id, history: false, message: { type: 'batch-edit', batchId: id, edits: captured }, previewVersion });
      }
      if (!active) transmit();
      return true;
    } catch (error) {
      const id = message.batchId || message.transactionId;
      if (id) options.rejected?.(id);
      options.error(error instanceof Error ? error.message : String(error));
      return false;
    }
  }
  function accept(message: any): { accepted: true; previewVersion: number } | undefined {
    if (message.type !== 'status' || !active || message.transactionId !== active.id) return undefined;
    const completed = active;
    active = null;
    if (typeof completed.previewVersion === 'number' && completed.previewVersion > maxSettledPreviewVersion) {
      maxSettledPreviewVersion = completed.previewVersion;
    }
    if (!message.success) {
      const files = [...new Set<string>((completed.message.edits || []).flatMap((edit: any) => [
        edit.file,
        ...(edit.sideEffectDigests && typeof edit.sideEffectDigests === 'object' ? Object.keys(edit.sideEffectDigests) : []),
      ]).filter(Boolean))];
      if (String(message.error || '').startsWith('STALE_DIGEST') && files.length) options.stale?.(files);
      if (queue.length) options.error('Queued live changes were cancelled after a source conflict. Select the element again.');
      const maxCancelled = cancelQueue();
      if (maxCancelled > maxSettledPreviewVersion) maxSettledPreviewVersion = maxCancelled;
      return { accepted: true, previewVersion: maxSettledPreviewVersion };
    }
    const changedFiles = Array.isArray(message.changedFiles) ? message.changedFiles : [];
    const fileChanged = (file: string) =>
      changedFiles.length === 0
      || changedFiles.some((cf: any) => cf && (
        (cf.path && matchFile(cf.path, file))
        || (cf.relativePath && matchFile(cf.relativePath, file))
      ));
    const priorDigestFor = (file: string): string | undefined => {
      for (const item of completed.message.edits || []) {
        if (matchFile(item.file, file)) return item.expectedDigest;
        if (item.sideEffectDigests && typeof item.sideEffectDigests === 'object') {
          for (const [seFile, seDigest] of Object.entries(item.sideEffectDigests)) {
            if (typeof seDigest === 'string' && matchFile(seFile, file)) return seDigest;
          }
        }
      }
      return undefined;
    };
    const remaps = message.selectionRemaps || [];
    const deleted = new Set(message.deletedSourceIds || []);
    const parsedDeleted = [...deleted]
      .map(entry => options.mapping.parse(entry))
      .filter((entry): entry is NonNullable<ReturnType<Mapping['parse']>> => !!entry);
    const isDeleted = (parsed: NonNullable<ReturnType<Mapping['parse']>>) =>
      deleted.has(`${parsed.file}:${parsed.line}:${parsed.column}`)
      || parsedDeleted.some(item => matchFile(item.file, parsed.file) && item.line === parsed.line && item.column === parsed.column);
    try {
      for (const request of queue) for (const edit of request.message.edits || []) {
        if (changedFiles.length && edit.sideEffectDigests && typeof edit.sideEffectDigests === 'object') {
          for (const key of Object.keys(edit.sideEffectDigests)) {
            const changed = changedFiles.find((cf: any) => cf && (
              (cf.path && matchFile(cf.path, key))
              || (cf.relativePath && matchFile(cf.relativePath, key))
            ));
            if (changed?.newDigest) edit.sideEffectDigests[key] = changed.newDigest;
          }
        }
        const priorDigest = priorDigestFor(edit.file);
        if (!priorDigest || edit.expectedDigest !== priorDigest || !fileChanged(edit.file)) continue;
        const mapReference = (source: string) => {
          const parsed = options.mapping.parse(source, edit.file);
          if (!parsed) throw new Error('The queued target could not be remapped safely.');
          if (isDeleted(parsed)) throw new Error('The queued target was deleted. Select another element.');
          const id = `${parsed.file}:${parsed.line}:${parsed.column}`;
          const remap = remaps.find((item: any) => item.oldSourceId === id
            && (!parsed.hash || parsed.hash === item.oldHash))
            || remaps.find((item: any) => {
              const rp = options.mapping.parse(item.oldSourceId);
              return !!rp && matchFile(rp.file, parsed.file) && rp.line === parsed.line && rp.column === parsed.column
                && (!parsed.hash || parsed.hash === item.oldHash);
            });
          if (!remap) throw new Error('The queued target could not be remapped safely.');
          return {
            source: `${parsed.file}:${remap.newCoordinates.line}:${remap.newCoordinates.column}:${remap.newHash}`,
            remap,
          };
        };
        const source = `${edit.file}:${edit.line}:${edit.column}${edit.hash ? ':' + edit.hash : ''}`;
        const { source: updatedSource, remap } = mapReference(source);
        const mapped = options.mapping.parse(updatedSource)!;
        edit.line = mapped.line; edit.column = mapped.column; edit.hash = mapped.hash;
        edit.expectedDigest = remap.newDigest;
        for (const key of ['source', 'parentId', 'siblingId']) {
          if (edit.change[key]) edit.change[key] = mapReference(edit.change[key]).source;
        }
        if (edit.change.sources) edit.change.sources = edit.change.sources.map((ref: string) => mapReference(ref).source);
      }
    } catch (error) {
      const maxCancelled = cancelQueue();
      if (maxCancelled > maxSettledPreviewVersion) maxSettledPreviewVersion = maxCancelled;
      options.error(error instanceof Error ? error.message : String(error));
    }
    transmit();
    return { accepted: true, previewVersion: maxSettledPreviewVersion };
  }
  return { send, accept, connected() { ready = true; transmit(); }, disconnected() { ready = false; },
    pending() { return (active ? 1 : 0) + queue.length; } };
}
