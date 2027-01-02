/**
 * Every message between the editor and the server. Types only, so the browser bundle can import it.
 * The server checks what it receives in packages/server/src/ws-messages.ts.
 */
import type { AnimationFormat, AnimationSpec, InspectedAnimation } from './animations.js';
import type { CodeLanguage } from './code-highlight.js';
import type { ClassTarget, CvaTarget, MutationScope } from './mutation-scope.js';
import type { RouteEntry } from './routes.js';
import type { themePanel } from './tailwind-theme.js';
import type { ThemeTokenWrite } from './theme-writer.js';
import type { Actor, ComponentTreeNode, HistoryEntry, HistoryRemap } from './types.js';

// ── Source edits ─────────────────────────────────────────────

export interface VariantOption { group: string; option: string }

export interface StructuralChange {
  type: string;
  source?: string;
  sources?: string[];
  parentId?: string;
  siblingId?: string;
  position?: 'before' | 'after';
  newIndex?: number;
  action?: string;
  elementType?: string;
  width?: number;
  height?: number;
  x?: number;
  y?: number;
  detached?: boolean;
  workspaceId?: string;
  tagName?: string;
  /** Attributes a retag sets (or removes with null) before checking the new tag, in one transaction. */
  attributes?: Record<string, string | true | null>;
  /** False when the user clicked instead of dragging, so the size is only a default. */
  drawn?: boolean;
  /** Line direction. Horizontal and vertical lines are a 1px edge; a diagonal is svg. */
  axis?: string;
  x1?: number;
  y1?: number;
  x2?: number;
  y2?: number;
  sides?: number;
  inner?: number;
  /** Pen points in the viewBox, `x,y` pairs separated by spaces. */
  anchors?: string;
  /** The component name an `extract` change creates. */
  name?: string;
  /** One JSX element (or JSX fragment of elements) an `insert-markup` change adds to the target. */
  markup?: string;
  /** Where `insert-markup` puts the markup relative to the target: inside (default) or after it as siblings. */
  placement?: 'inside' | 'after';
  /** A page link writes the cross-document rule when this is `dissolve`. */
  pageTransition?: 'dissolve' | 'none';
}

/** One change to one element. The writer decides by `type` which fields it needs. */
export interface SourceChange extends StructuralChange, MutationScope {
  property?: string;
  /** `any` because its shape depends on `type`; the writer for that type checks it. */
  value?: any;
  scope?: string;
  layoutPosition?: string;
  /** Explicit edit target discriminating element vs cva base vs cva variant. */
  classTarget?: ClassTarget;
  /** Edit one cva variant option instead of the element's own classes. */
  variant?: VariantOption;
  /** Color token the user picked. It wins over an earlier token with the same value. */
  token?: string;
  tokens?: Record<string, string>;
  /** Keyframes and theme entries the animation class needs. */
  animationEffect?: { spec: AnimationSpec; format: AnimationFormat };
}

/** The authored element an edit is aimed at, and the file version the editor saw. */
interface SourceTarget {
  file: string;
  line: number;
  column: number;
  hash?: string;
  expectedDigest?: string;
}

export interface SourceEdit extends SourceTarget, MutationScope {
  operationId?: string;
  sideEffectDigests?: Record<string, string>;
  /** Refuse the edit when anyone else changed the element since, also in a way that could be kept. */
  ifUnchanged?: boolean;
  change: SourceChange;
}

/** A structural control names its elements by source reference instead of by line and column. */
interface StructuralEdit extends Omit<StructuralChange, 'type'>, MutationScope {
  transactionId?: string;
  operationId?: string;
  file: string;
  expectedDigest?: string;
  sourceId?: string;
  targetId?: string;
  groupId?: string;
  newParentId?: string;
  selectedIds?: string[];
}

/** Where new markup goes, relative to the target. */
interface InsertionPoint {
  transactionId?: string;
  placement?: 'inside' | 'after';
  siblingId?: string;
  position?: 'before' | 'after';
}

// ── Editor to server ─────────────────────────────────────────

/** Repeated in the reply, so the editor can match it to its request. */
export type RequestId = number | string;

interface HistoryStep { transactionId?: string }
/** Names a change as it was at one time. It keeps its id, but gets a later time when typing adds to it or it is undone or redone. */
export type HistoryStepName = Pick<HistoryEntry, 'id' | 'timestamp'>;

/** `entry` is the change to undo or redo. When it is not the same any more, nothing is. Without one it is the user's newest, or the one undone last. */
interface NamedStep extends HistoryStep { entry?: HistoryStepName }

interface NoFields {}

export interface ClientMessages {
  /** `ticket` is the one from the page's last connection. With it the server knows the page again, and tells the user's tabs apart. */
  hello: { token: string; ticket?: string };
  /** The frames and position come from the page, so the server reads them as unknown. */
  'resolve-source': { requestId?: RequestId; source?: string; tagName?: string;
    frames?: unknown; fileName?: unknown; lineNumber?: unknown; columnNumber?: unknown };
  theme: ThemeTokenWrite & { transactionId?: string; expectedDigest?: string; sideEffectDigests?: Record<string, string> };
  edit: SourceEdit & { transactionId?: string };
  'batch-edit': { batchId?: string; transactionId?: string; edits: SourceEdit[] };
  insert: StructuralEdit;
  reorder: StructuralEdit;
  reparent: StructuralEdit;
  group: StructuralEdit;
  ungroup: StructuralEdit;
  arrange: StructuralEdit;
  'agent-query-result': { id: number; result?: unknown };
  'list-routes': NoFields;
  /** In the background: the editor wants the file's version, and keeps the file it has open. */
  'get-tree': { file?: string; background?: boolean };
  /** `file` is missing until the editor has a file open. */
  'get-element-source': { requestId?: RequestId; file?: string; line: number; column: number; source?: string; includeFile?: boolean };
  'clipboard-paste': SourceTarget & InsertionPoint & { kind: 'svg' | 'html' | 'text' | 'image-url'; content?: string; url?: string; alt?: string };
  'list-assets': { requestId?: RequestId };
  'insert-asset': SourceTarget & InsertionPoint & { webUrl: string; alt?: string; width?: number; height?: number };
  'inspect-animation': { requestId?: RequestId; file: string; line: number; column: number; source?: string };
  /** `animation` is read by `checkedAnimationSpec`; null or the trigger `none` removes it. */
  'apply-animation': SourceTarget & { transactionId?: string; animation?: unknown; authoringRepresentation?: MutationScope['authoringRepresentation'] };
  'inspect-props': { requestId?: RequestId; file: string; line: number; column: number; expectedDigest?: string };
  /** The element first, then the call site of each component around it. */
  'inspect-scopes': { requestId?: RequestId; levels: { file: string; line: number; column: number; name?: string; props?: Record<string, unknown> }[] };
  resolve_component: { file?: string; componentName: string; openInEditor?: boolean };
  open_component: { file?: string; line?: number; column?: number };
  'git-branch-create': { branchName: string; projectDir?: string };
  'git-branch-finalize': { commitMessage: string };
  'git-branch-publish': NoFields;
  /** A bad port still gets a `target-port` reply, because the editor holds the page load until one comes. */
  'set-target-port': { port?: unknown };
  undo: NamedStep;
  UNDO: NamedStep;
  redo: NamedStep;
  REDO: NamedStep;
  /** `stack` is the list that `index` is for. When the list is not the same any more, nothing changes. */
  JUMP_TO_HISTORY: HistoryStep & { index?: number; stack?: HistoryStepName[] };
  GET_HISTORY: NoFields;
  /** Asks the server to look for saves it has not noticed yet. It reports them before it answers `synced`. */
  sync: { requestId?: RequestId };
}

export type ClientMessage<T extends keyof ClientMessages = keyof ClientMessages> = { [K in T]: { type: K } & ClientMessages[K] }[T];

// ── Server to editor ─────────────────────────────────────────

type Outcome<T> = ({ success: true } & T) | { success: false; error: string };

export interface MutationResult {
  transactionId: string;
  success: boolean;
  changedFiles: {
    path: string; relativePath: string; oldDigest: string; newDigest: string; revisionId: string;
    /** Elements that an undo, redo or jump brought back from a version other than the new one: each place, as `line:column`, in that version and now. */
    revived?: { version: string; from: string; to: string }[];
  }[];
  operationResults: { operationId: string; ok: boolean; error?: string }[];
  selectionRemaps: HistoryRemap[];
  error?: string;
  deletedSourceIds?: string[];
  /** Elements the transaction made, named as the editor sent the file. */
  createdSourceIds?: string[];
  /** Elements whose text the transaction set, or that another program changed. */
  rewrittenSourceIds?: string[];
}

export interface JSXElementRecord {
  /** Same value as the data-gl-source attribute the babel-plugin injects. */
  id: string;
  /** Lower-cased JSX tag name (e.g. "div", "Button"). */
  tag: string;
  /** 1-indexed source line. */
  line: number;
  /** 1-indexed source column. */
  col: number;
}

export interface WorkspacePreview {
  tagName: string;
  text: string;
  styles: Record<string, string | number>;
  children: WorkspacePreview[];
}

export interface WorkspaceObject extends WorkspacePreview {
  id: string;
  file: string;
  source: string;
  x: number;
  y: number;
  width: number;
  height: number;
}

export type AssetCategory = 'image' | 'icon' | 'video' | 'audio' | 'font';

export interface ProjectAsset {
  /** Project-relative path using forward slashes (e.g. `public/assets/hero.png`). */
  relPath: string;
  /** Basename of the asset file. */
  name: string;
  /** Lowercase file extension including the dot. */
  ext: string;
  category: AssetCategory;
  sizeBytes: number;
  width?: number;
  height?: number;
  /** Public web URL (e.g. `/assets/hero.png`) for static-dir assets, or project-relative path for `src/assets/`. */
  webUrl: string;
  /** Authenticated/origin-checked editor thumbnail endpoint. */
  previewUrl: string;
  /** Source root bucket (`public`, `static`, or `src/assets`). */
  directory: 'public' | 'static' | 'src/assets';
  /** True when the asset can be placed directly as `<img src="/..." />`. */
  insertable: boolean;
  /** Project-relative source/stylesheet paths that reference this asset. */
  usedIn: string[];
}

export type PropValue = string | number | boolean;

export interface SourceProp { name: string; kind: string; value?: PropValue; choices?: PropValue[]; reason?: string }

export interface SourceProps {
  scope: 'call-site' | 'source-element';
  tag: string;
  spread: boolean;
  props: SourceProp[];
}

export interface CvaScope {
  target: CvaTarget;
  definition: string;
  shared: boolean;
  externalFile?: string;
  sideEffectFiles?: string[];
  disabledReason?: string;
}

/** The CSS Modules class of an element, or why its rule cannot be edited. */
export type CssClassScope = { disabledReason: string } | {
  className: string;
  file: string;
  /** Elements in the source with this class. With `more`, other uses cannot be read, so there can be more. */
  uses: number;
  more?: boolean;
};

/** A file an edit scope reads, under every name the editor may know it by. */
export interface ScopeFile {
  file: string;
  canonicalFile: string;
  relativeFile: string;
  digest: string;
  aliases?: string[];
}

interface HistoryOutcome {
  action?: string | number;
  /**
   * Where a save or a history step landed. The editor cannot count on the matching HISTORY_UPDATE having arrived.
   * A request sent again gets its first result, but the position the history is at now.
   */
  history?: { stack: Pick<HistoryEntry, 'id' | 'timestamp' | 'undone'>[]; currentIndex: number };
}

export interface ServerMessages {
  authenticated: { success: true; ticket: string; tailwind: boolean; breakpoints: [name: string, minWidth: string][]; theme: ReturnType<typeof themePanel> };
  /** The outcome of an edit or a history step, or the refusal of any message. */
  status: Partial<MutationResult> & {
    success: boolean; requestId?: RequestId; count?: number;
  } & HistoryOutcome;
  'source-resolved': { requestId?: RequestId } & ({ success: false } | { success: true; source: string; stamp: string; digest?: string; hash?: string });
  tree: { file: string | null; requestedFile?: string; background?: boolean } & (
    | { relativeFile: string; tree: ComponentTreeNode[]; workspaceObjects: WorkspaceObject[]; digest: string; generation: number;
      /** The first version read of a file that was saved a moment ago, so the page may still show the one before it. */
      justSaved?: boolean }
    | { relativeFile?: string; tree: null; error: string });
  'element-source': { requestId?: RequestId } & Outcome<{
    source: string; file?: string; relFile: string; line: number; column: number; language: CodeLanguage;
    span: { start: number; end: number; startLine: number; startColumn: number; endLine: number; endColumn: number };
    totalLines: number; code: string; digest: string; fullCode?: string; truncated?: boolean;
  }>;
  'element-animation': { requestId?: RequestId } & Outcome<InspectedAnimation & { source: string; projectFormat: AnimationFormat }>;
  'source-props': { requestId?: RequestId } & Outcome<SourceProps & { file: string; line: number; column: number; digest: string }>;
  'edit-scopes': { requestId?: RequestId } & Outcome<{
    /** Per component around the element: whether it passes `className` on to it. */
    forwards: boolean[]; variants: (VariantOption & { definition: string; shared: boolean })[]; cvaScopes: CvaScope[]; cssClass?: CssClassScope; files: ScopeFile[];
  }>;
  resolved_component: { componentName: string } & Outcome<{
    file: string; line: number; column: number; isLocal: boolean; exportType?: string; opened: boolean;
  }>;
  open_component_status: Outcome<{ file: string; line: number; column: number; opened: boolean }>;
  routes: { routes: RouteEntry[] };
  assets: { requestId?: RequestId; assets: ProjectAsset[]; error?: string };
  theme: ReturnType<typeof themePanel>;
  'git-status': { action: 'create' | 'finalize' | 'publish' } & Outcome<{ branch?: string; url?: string; warning?: string }>;
  'target-port': { success: boolean; port: number; error?: string };
  HISTORY_UPDATE: { stack: HistoryEntry[]; currentIndex: number };
  'agent-activity': { tool: string; source: string | null };
  /** A save made anywhere but in this tab, so its references can move with the source. They arrive in the order of the saves. */
  'source-saved': MutationResult & { actor: Actor } & HistoryOutcome;
  synced: { requestId?: RequestId };
  'agent-query': { id: number; query: string; payload?: unknown };
  'file-digest': { file: string; relativeFile: string; digest: string; generation: number };
  scene_update: { file: string; relativeFile: string; elements: JSXElementRecord[]; generation: number };
}

export type ServerMessage<T extends keyof ServerMessages = keyof ServerMessages> = { [K in T]: { type: K } & ServerMessages[K] }[T];
