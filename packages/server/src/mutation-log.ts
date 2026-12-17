import * as path from 'node:path';
import type { MutationOperation } from './mutation-service.js';

export function formatRelativeProjectPath(projectRoot: string, filePath: string): string {
  if (!filePath) return 'source';
  const rel = path.relative(projectRoot, filePath).replace(/\\/g, '/');
  return !rel || rel.startsWith('..') ? path.basename(filePath) || 'source' : rel;
}

function describeChange(change: MutationOperation['change'] | undefined): string {
  if (!change || typeof change !== 'object') return '';
  if ('kind' in change) return `${change.kind} ${change.name}`;
  if ((change.type === 'class' || change.type === 'prop' || change.type === 'attribute') && change.property) {
    if (change.property === 'className' && typeof change.value === 'string' && change.value.trim()) {
      return change.value.trim();
    }
    if (change.value !== undefined && change.value !== '') {
      return `${change.property}: ${String(change.value)}`;
    }
    return change.property;
  }
  if (
    (change.type === 'style' || change.type === 'multi-class' || change.type === 'position')
    && change.value
    && typeof change.value === 'object'
    && !Array.isArray(change.value)
  ) {
    const entries = Object.entries(change.value as Record<string, unknown>);
    if (entries.length === 1) return `${entries[0][0]}: ${String(entries[0][1] ?? '')}`;
    if (entries.length > 1) return entries.map(([key]) => key).join(' ');
  }
  return change.type;
}

function summarizeChangeDetail(operations: MutationOperation[]): string {
  const labels: string[] = [];
  for (const op of operations) {
    const label = describeChange(op.change).trim();
    if (label && !labels.includes(label)) labels.push(label);
  }
  const joined = labels.length <= 3 ? labels.join(' · ') : `${operations.length} edits`;
  return joined.length > 48 ? `${joined.slice(0, 45)}...` : joined;
}

export function summarizeMutationForLog(
  operations: MutationOperation[],
  changedFiles: { path: string }[],
  projectRoot: string,
): { target: string; detail: string } {
  const firstOp = operations[0];
  const rawFile = firstOp?.filePath || changedFiles[0]?.path || '';
  const displayFile = formatRelativeProjectPath(projectRoot, rawFile);
  const lineSuffix = firstOp && Number.isInteger(firstOp.line) && firstOp.line > 0 ? `:${firstOp.line}` : '';
  const extraCount = changedFiles.length - 1;
  const extraSuffix = extraCount > 0 ? ` (+${extraCount} ${extraCount === 1 ? 'file' : 'files'})` : '';
  return {
    target: `${displayFile}${lineSuffix}${extraSuffix}`,
    detail: summarizeChangeDetail(operations),
  };
}
