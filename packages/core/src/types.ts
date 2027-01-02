import type { MutationScope } from './mutation-scope.js';

/**
 * Shared types for the Glide visual editor.
 * All packages import types from @srivarsank/core.
 */

// ── Component Tree Types ───────────────────────────────────────────────

export interface ComponentTreeNode {
  id: string;
  /** Of the element's source, in templates. The id of a JSX element ends with it. */
  hash?: string;
  name: string;
  className?: string;
  text?: string;
  alt?: string;
  src?: string;
  imageLabel?: string;
  children: ComponentTreeNode[];
}

// ── Edit Message Types ─────────────────────────────────────────────────

export interface EditChange extends MutationScope {
  type: 'style' | 'class' | 'text' | 'multi-class' | 'position' | 'layout' | 'group' | 'ungroup';
  layoutPosition?: string;
  property?: string;
  value?: any;
  sources?: string[];
  source?: string;
}

export type EditCallback = (
  file: string,
  line: number,
  column: number,
  change: EditChange,
  hash?: string
) => void | Promise<void>;

// ── Framework Types ────────────────────────────────────────────────────

export type FrameworkId = 'react' | 'vue' | 'svelte' | 'astro' | 'html' | 'unknown';
export type MetaFrameworkId = 'next' | 'nuxt' | 'astro' | 'sveltekit' | 'none';

export interface ProjectMeta {
  framework: FrameworkId;
  metaFramework: MetaFrameworkId;
  srcDir: string;
}

// ── Component Definition Resolution Types ──────────────────────────────

export interface ComponentDefinition {
  componentName: string;
  file: string;
  line: number;
  column: number;
  isLocal: boolean;
  exportType?: 'default' | 'named' | 'local' | 'sfc' | 'anonymous' | 'html';
}

// ── History Types ──────────────────────────────────────────────────────

/** Who saved a file: the user in any editor tab, an agent over MCP, or a program outside Glide. */
export type Actor = 'you' | 'agent' | 'external';

export interface FileDiff {
  file: string;
  before: string;
  after: string;
  aliases?: string[];
  /** The names of the versions before and after the save. */
  versions?: [before: string, after: string];
  /** What an agent added in the save, to know the same request when it comes again. */
  added?: string[];
}

export interface HistoryRemap {
  oldSourceId: string;
  oldHash: string;
  newHash: string;
  newDigest: string;
  newCoordinates: { line: number; column: number };
  /** True when the save set this element's text, so that an undo gives the old text back. */
  rewritten?: boolean;
}

export interface HistoryEntry {
  id: string;
  timestamp: number;
  description: string;
  diffs: FileDiff[];
  selectionRemaps?: HistoryRemap[];
  deletedSourceIds?: string[];
  createdSourceIds?: string[];
  /** Whose change it is. Undo without a name takes back the user's own. */
  actor: Actor;
  /** Set while the change is undone. The highest one was undone last, and redo starts with it. */
  undone?: number;
  /** If set, consecutive pushes with same squashKey within squashWindowMs are merged. */
  squashKey?: string;
  squashWindowMs?: number;
}

