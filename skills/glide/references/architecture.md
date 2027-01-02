# Glide Architecture

This document describes how Glide connects the canvas to the source files.

---

## 1. Parts

| Part | Role | Location |
|:---|:---|:---|
| Vite plugin | Stamps elements with `data-gl-source`, injects the bridge, serves the editor at `/__glide/` | `packages/vite-plugin` |
| Bridge | Script in the app page. Freezes settled artboards in Design mode, reports selection, geometry and styles, and resolves React owner stacks when unstamped | `packages/core`, `packages/vite-plugin`, `packages/server` |
| Editor | The canvas UI (artboards, Live Preview panel, Layers, Assets board, Design/Code tabs), served as one HTML page | `packages/overlay/src/editor-html.ts` |
| Server | Authenticated HTTP + WebSocket hub, file watcher, atomic transactions, multi-file undo history, asset preview/upload, and 18-tool MCP server | `packages/server` |
| Writers | Source edits for JSX/TSX, templates (Vue, Svelte, Astro, HTML via `template-mutations.ts` / `template-structure.ts`), both behind `source-document.ts`, theme tokens, and CSS keyframe animations | `packages/ast-writer`, `packages/adapters/*`, `packages/server`, `packages/core` |

Element identity on the DOM is the stamp: `file:line:col` (without a hash). JSX component-tree IDs, remapped source references, and server owner proofs also carry a short content hash (`STALE_NODE`). In Next.js dev servers without the Vite plugin, React owner stacks are mapped through dev source maps and verified against the opening tag before writing (`UNMAPPED_SOURCE`). That refusal is for the element at the place and for an edit that names it as its destination. A paste, duplicate or Arrange next to an element written inside a component's tags is allowed, because the file itself says where that is.

---

## 2. One Edit, End to End

```text
User changes a property on the canvas (or an agent calls an MCP tool)
            │
            ▼
Editor sends `batch-edit` (or direct `theme` / `clipboard-paste` / `insert-asset` / `apply-animation`) with file digest
            │
            ▼
Server checks the session and the path, and finds the element in the newest version (revision log, node hash)
            │
            ▼
Writer changes the source in memory (JSX: AST; templates: exact tag position)
            │
            ▼
Temp file → check file is unchanged → rename → history entry
            │
            ▼
`status` with new element positions → editor keeps selection & reloads Live Preview; `source-saved` tells the other open editors
            │
            ▼
Vite HMR updates every artboard without reloading the editor
```

---

## 3. Code-to-Canvas Synchronization

```text
File saved in the IDE (or by an agent)
            │
            ▼
File watcher in ws-server.ts (Glide's own writes are ignored by digest)
            │
            ▼
Revision log (revisions.ts) finds where each element went: `source-saved` is broadcast with the actor `external`
            │
            ▼
For `.tsx`/`.jsx`/`.js`/`.mjs`/`.cjs`: `scene_update` and `tree` are broadcast with a new generation
For `.vue`/`.svelte`/`.astro`/`.html`: `tree` is broadcast with a new generation
For `.ts`/`.mts`/`.cts`: `file-digest` is broadcast with `file`, `relativeFile`, `digest`, and `generation`
For `.css` / `tailwind.config.*`: `theme` is broadcast with refreshed tokens
            │
            ▼
Editor requests fresh geometry from the active artboard (no full reload)
The selection and staged edits follow their elements; a selection ends when its element cannot be followed, and a staged edit on it keeps the old digest and is refused
```

---

## 4. Transactions (`packages/server/src/mutation-service.ts`)

- **One at a time.** Transactions run in sequence.
- **Idempotent.** A repeated transaction ID returns the first successful result, and with different content gives `TRANSACTION_CONFLICT`. The server keeps the 200 most recent results. After that the ID gives `ALREADY_SAVED` until 100,000 newer requests have been saved, so a late retry is not saved twice, and the editor goes on with the edits after it. A failed request is not kept, so its ID runs again. All of this ends after those 100,000, or when the server restarts. The request then runs again, and is saved if its other checks pass. So read the file before sending an old request again, also in the same session. A request without an ID, such as a `clipboard-paste` that names none, runs every time it is sent. MCP calls have no ID: an `insert_markup` or `duplicate_element` that is sent again with the same `expectedDigest` gives `STALE_DIGEST` instead. The exception is when Undo brought the file back to `expectedDigest`: the insertion is gone then, and the same call is saved again. So read the file before sending a call again, also in the same session.
- **Digest gate.** Each operation has `expectedDigest`, the name of a version: the SHA-256 of the file, with `~` and a mark after it when the file came back to an older content and its elements may be other ones. The digest is the one the line number came from, as Glide gave it, never a newer one. An edit of an element that was removed is refused, also when an equal one is in its place and the file has the same text again. A comment pin goes by the version too. When its element was removed, it stays detached at its old place, also when a program puts the same text back. Undo, Redo and a jump in History bring back the version itself, and the pin with it. A pin whose element another program changed has the `changed` mark, and keeps it. So has a pin whose file has its text again after the server started again, because the server no longer knows whether the elements are the same, and a pin whose file is not at the version the note was saved with when an editor opens, because no editor heard what changed. That last mark is not stored: it goes away when the file is at that version again, or when the editor misses another save, which detaches the pin instead. All of this needs Glide to have seen the saves. When an element was removed and put back while the server was stopped, a pin on a version without `~` looks as before. The canvas shows a request with the mark as detached, and `get_requests` gives the tag it was pinned to and no classes. When the file changed since, the revision log moves the operation to the newest version, or refuses it. A duplicate, or anything pasted or inserted after an element, is refused when someone else put that element into another one since. If one operation or side-effect file is refused, the whole transaction is.
- **Revision log** (`packages/server/src/revisions.ts`). The last 100 saves of each of the 200 files read last, in memory only. A save by Glide records where each element went; an outside save is compared line by line. A file that left the log is read again under the name of its newest version while its text is the same, and under a new one otherwise, so an edit on an older version is never taken for one on the text of now. This is about the saves Glide saw. A file that changed and changed back while nobody read it counts as unchanged. The names of 10,000 files that left the log are kept. The oldest one goes first, but not one that a read-only element of its file still depends on, so a newer name can go before it. A file whose name was not kept gets a new one also when its text is the same, and an edit on the old name gives `STALE_DIGEST`. Read the file or select the element again then.

  | What was saved since `expectedDigest` | Result |
  |:---|:---|
  | The element only moved | Saved at its new place. An agent's edit gets `STALE_NODE` when a save by an agent moved it: read the element again after an agent moves, inserts or deletes one |
  | Another property of the element, through Glide | Both are kept, or `CONFLICT` for a staged edit with `ifUnchanged` |
  | The same style, class or attribute, through Glide | The last save wins and History has both, or `CONFLICT` for a staged edit with `ifUnchanged` |
  | The element's text, by an agent or in another tab, and now someone else sets its text or deletes it | `CONFLICT` |
  | Something in the element, outside Glide, also when that save put another element in its place | `CONFLICT` |
  | Anything outside Glide in a file that decides which `cva` definition the edit reaches (the element's file, the definition's file, re-exports between them) | `CONFLICT` |
  | The element was deleted, also when a later save put an equal one in its place | `STALE_NODE`, unless Undo, Redo or a jump in History brought the same element back |
  | Another container or fragment around the element, by anyone but the same editor page, for a duplicate, Arrange, something placed next to it (also when the edit names it as `siblingId` or `sibling`), or restoring a detached object | `STALE_NODE`. A fragment counts as another one when its first line changed |
  | Another element next to it on the side of an Arrange `forward` or `backward`, by anyone but the same editor page | `STALE_NODE` |
  | The file is not at `expectedDigest`, and that version is not in the log any more: the file was last at it more than 100 saves ago, or before the server restarted or read 200 other files | `STALE_DIGEST` |
  | Anything, for a move that gives its position as a number (`newIndex`) | `STALE_DIGEST` |

  After any of these an agent finds the element again with `get_tree`, reads it with `get_source`, and checks that the edit still fits.

- **Element gate (JSX).** An optional hash on the element gives `STALE_NODE` if the element changed.
- **Atomic write.** Each file is written to a temp file, checked again, then renamed. A failure restores the files already written (including multi-file edits such as CSS keyframe animations). A file that another program saved in between is left as it is, so its save is not lost, and `RECOVERY_CONFLICT` names that file. A failed undo or redo is first taken out of that save, and the file is only left as it is when that cannot be done exactly.
- **Path safety.** Files must be in the project, not in `.git` or `node_modules`, and not a symlink escape or a hard link. Each of the 200 files read last is checked again when Glide looks for outside saves: one that a link took out of the project is not read.

Error codes thrown across `packages/`:
- **Conflict / state:** `CONFLICT`, `STALE_DIGEST`, `STALE_NODE`, `UNMAPPED_SOURCE`, `NODE_NOT_FOUND`, `TRANSACTION_CONFLICT`, `ALREADY_SAVED`, `HISTORY_CONFLICT`, `RECOVERY_CONFLICT`, `NOTHING_TO_UNDO`, `NOTHING_TO_REDO`, `GIT_NOT_FOUND`, `GIT_CONFLICT`.
- **Validation / scope:** `INVALID_TARGET`, `INVALID_OPERATION`, `INVALID_TRANSACTION`, `INVALID_PROP`, `INVALID_LAYOUT`, `INVALID_SCOPE`, `INVALID_OUTPUT`, `INVALID_ASSET`, `INVALID_MESSAGE`, `INVALID_HISTORY`, `INVALID_PATH`, `UNSUPPORTED_OPERATION`, `UNSUPPORTED_LAYOUT`, `UNSUPPORTED_SCOPE`, `UNSUPPORTED_ADAPTER`.
- **Auth / session:** `UNAUTHORIZED`, `NO_EDITOR`.

---

## 5. Component Definition Resolution (`packages/core/src/resolve.ts`)

For an element that is a component instance (e.g. `<HeroCard />`), `resolveComponentDefinition`:
1. Checks local top-level definitions in the caller file first.
2. Checks imports in the caller file (resolving relative paths, `@/` and `~/` aliases, `src/`, and ESM `.js`/`.jsx` → `.ts`/`.tsx` extensions) and locates the declaration in the target file.
3. Falls back to looking up the component in `glide-components.json`.

The editor can then open that file in VS Code or Cursor.

---

## 6. HTTP Endpoints (`packages/server/src/http-routes.ts`)

| Endpoint | Role |
|:---|:---|
| `/` & `/index.html` (standalone) or `/__glide`, `/__glide/`, `/__glide/index.html` (hosted) | Serves the editor shell; 302-redirects `localhost` → `127.0.0.1`/`[::1]` when loopback origin isolation is active |
| `/__glide/ws` (hosted) or `/` (standalone) | WebSocket upgrade endpoint |
| `POST /__glide/mcp` | Bearer-authenticated JSON-RPC MCP endpoint (rejects any `Origin` header with `403`); token written to `node_modules/.cache/glide/mcp.json` (blocked from Vite static serving) |
| `POST /__glide/upload-asset` | `x-glide-token`-authenticated media upload into `public/assets/` |
| `GET`/`HEAD /__glide/project-asset?path=...` | Project asset preview with sandbox CSP for SVGs |
| `GET /__glide/changelog` | Returns the installed Glide version and bundled `CHANGELOG.md` release entries |
| `GET /__glide/update-check` | Session-token-authenticated check against npm for newer `@srivarsank/glide` releases |
| `POST /__glide/update-install` | Session-token-authenticated package update runner (`409` if an update is already in flight) |
| `/__glide_assets__/*` | Vendored `lucide.js`, Inter `.woff2` fonts, and 8 bundled brandkit `.woff2` fonts (`pixelify-sans-*`, `silkscreen-*`, `geist-wght.woff2`, `geist-mono-wght.woff2`) (`packages/server/src/editor-assets.ts`) |
| `GET`/`HEAD /__glide_bridge.js` & `/__glide_proxy__/__glide_bridge.js` | Serves the generated standalone bridge script (`buildBridgeScript`) on the app origin |
| `/__glide_proxy__/*` | Standalone reverse proxy with bridge injection and HMR WebSocket upgrade forwarding |

---

## 7. WebSocket Protocol Reference

The first message must be `hello` with the session token from the editor page. Other connections are closed.

| Message | Direction | Description |
|:---|:---|:---|
| `hello` `{ token, ticket? }` | Client → Server | Session handshake; reply is `authenticated` (includes initial `theme` and a `ticket`). A page that reconnects sends the ticket of its last connection, which works until the page has the next one, so the server can tell tabs apart. It ends the page's earlier connection. The server keeps the 1,000 newest tickets, and none after a restart. A page whose ticket is gone counts as a new tab |
| `batch-edit` `{ batchId, edits[] }` | Client → Server | One transaction. Each edit: `{ file, line, column, hash?, expectedDigest, change }` |
| `edit`, `insert`, `reorder`, `reparent`, `group`, `ungroup`, `arrange` | Client → Server | Single operations; handled as a transaction |
| `status` | Server → Client | Result: `success`, `error`, `transactionId`, `action`, `changedFiles`, `selectionRemaps`, `deletedSourceIds`, `createdSourceIds`, `operationResults`, `count`, and on a save or undo/redo/jump `history` (each entry's `id` and `timestamp`, and `currentIndex`). A request sent again gets its first result with the current `history`. A file in `changedFiles` has `revived` when an undo, redo or jump brought elements back from a version other than `newDigest`: each has its `version`, its `line:column` there (`from`) and now (`to`) |
| `get-tree` `{ file }` | Client → Server | Reply `tree` with the layer tree, `digest` and `generation` |
| `scene_update` `{ file, relativeFile, elements, generation }` | Server → Client | A JSX-capable source file (`.tsx`, `.jsx`, `.js`, `.mjs`, `.cjs`) changed outside the editor |
| `file-digest` `{ file, relativeFile, digest, generation }` | Server → Client | A non-JSX TypeScript file (`.ts`, `.mts`, `.cts`) changed outside the editor |
| `list-routes` / `routes` | Both | Discover app routes for Pages & route artboards |
| `resolve-source` / `source-resolved` | Both | Resolve and verify a React owner-stack position via dev source maps |
| `get-element-source` / `element-source` | Both | Read raw source span (`code`, optional `fullCode`, `language`, `span`) for the read-only Code panel (syntax-highlighted client-side) |
| `theme` | Both | Client → Server updates/creates a color or font token (`kind`, `name`, `value`, `mode?`); Server → Client broadcasts refreshed theme tokens |
| `list-assets` / `assets` & `insert-asset` | Both | Scan project assets (`public/`, `static/`, `src/assets/`) and insert a new `<img />` in JSX (replacing `src` on an existing `<img>` uses an `attribute` edit) |
| `inspect-animation` / `element-animation` & `apply-animation` | Both | Inspect or write enter/in-view/loop CSS keyframe animations (atomic multi-file) |
| `clipboard-paste` | Client → Server | Paste `svg`, `html`, `text`, or `image-url` (after `/__glide/upload-asset`) into JSX source; internal JSX copy/paste uses `edit` with `change.type = 'paste'` |
| `inspect-props` / `source-props` | Both | Literal props of a JSX element |
| `inspect-scopes` / `edit-scopes` | Both | Whether `className` is forwarded; active `cva` variants; the element's CSS Modules class, its stylesheet and how many elements have it (`cssClass`) |
| `resolve_component` / `resolved_component` | Both | Find a component definition |
| `open_component` / `open_component_status` | Both | Open a file in the code editor |
| `agent-query` / `agent-query-result` | Both | Server → Client live MCP canvas queries (`get_selection`, `capture_screenshot`, `inspect_element`, `get_requests`, `resolve_request`) and Client → Server replies |
| `agent-activity` | Server → Client | Live MCP tool-call presence broadcast shown in `#agent-badge` |
| `source-saved` `{ actor, ... }` | Server → Client | A save this editor did not make, by `you` (another tab, undo and redo included), the `agent` (MCP) or an `external` program: `changedFiles`, `selectionRemaps`, `deletedSourceIds`, `createdSourceIds` and `rewrittenSourceIds`, sent after `HISTORY_UPDATE` and before the new `tree` so the selection and staged edits follow |
| `sync` / `synced` `{ requestId }` | Both | The server reads the files in its revision log again and answers after the `source-saved` of every save it finds. A file that is empty, missing or locked is read again after 100 ms; a missing one then counts as empty. One that cannot be read leaves the request unanswered the first time. While it stays like that, later requests are answered without its saves, and they are reported once it can be read again. The editor waits 2 s at most. It asks when the page has rendered, before it trusts the page's stamps |
| `undo`, `redo` (also `UNDO`, `REDO`), `JUMP_TO_HISTORY`, `GET_HISTORY` | Client → Server | History; replies with `HISTORY_UPDATE` (and `status` on undo/redo). `undo` and `redo` can name one change in `entry` (`id` and `timestamp`), and are refused with `NOTHING_TO_UNDO` or `NOTHING_TO_REDO` when it is not the same any more. A change gets a later `timestamp` when typing adds to it or it is undone or redone. Without `entry`, `undo` takes the newest change made in the editor, and `redo` the one undone last. `JUMP_TO_HISTORY` can give the list its `index` is for in `stack`, and is refused with `HISTORY_CONFLICT` when that list is not the current one |
| `git-branch-create`, `git-branch-finalize`, `git-branch-publish` | Client → Server | Git sandbox, commit, push, and PR publish; reply `git-status` |
| `set-target-port` / `target-port` | Both | Point standalone proxy server at a different local dev server port |
