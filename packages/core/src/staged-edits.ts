/**
 * Staged Edits Buffer types for Glide Design Mode.
 * Enables in-memory style overrides with instant DOM preview,
 * before-and-after visual diffing, and batch disk commits.
 */

export interface StagedPatch {
  sourceId: string;
  property: string;
  value: string;
  previousValue?: string;
  timestamp: number;
}

export interface StagedEditSet {
  patches: Map<string, StagedPatch[]>;
  createdAt: number;
}
