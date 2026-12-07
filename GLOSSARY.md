# Glossary

One meaning per term. The code name is in parentheses when people say something else.

**stamp**
The `data-gl-source` attribute on a rendered element. Its value is `path:line:column`, and a JSX stamp can add a content hash. The config field is `sourceAttribute`.

**source reference** (`SourceReference`)
A parsed stamp: `file`, `line`, `column`, and `hash`. `line` and `column` are 1-based. Parsed by `createSourceMapping` in `packages/overlay/src/source-mapping.ts`.

**node hash**
The content hash carried on a JSX stamp. When the element no longer matches, the edit is refused with `STALE_NODE`.

**digest**
The SHA-256 of a whole file, from `contentDigest`. When the file changed since the edit was planned, the edit is refused with `STALE_DIGEST`.

**transaction**
One apply of one or more edits, `MutationService.execute(transactionId, operations)`. It writes every file or none of them. The same id returns the same result.

**structural change**
An edit whose `change.type` is in `structuralKinds`: `delete`, `duplicate`, `paste`, `insert`, `group`, `ungroup`, `reorder`, `reparent`, `arrange`, `detach`, `attach`, `workspace-position`, `retag`, `extract`, or `insert-markup`. It is the only operation in its transaction.

**Style format**
Where a style edit is written. Auto omits `authoringRepresentation` and uses Tailwind when `theme.version !== null`, otherwise inline styles. Tailwind is `'tailwind'`. Inline is `'inline'`.

**edit scope** (`MutationScope`)
The `breakpoint`, `pseudoState`, and `authoringRepresentation` attached to an edit. A breakpoint or pseudo-state requires Tailwind.

**Instant**
Each edit is written to disk as you make it.

**Staged**
Edits stay buffered until Apply, then go out as one transaction.

**pasteboard**
An element moved off the page. It stays in the source and does not render in the page. The operations are `detach`, `attach`, and `workspace-position`. JSX only.

**frame**
An element drawn with the Frame tool (`elementType: 'frame'`). In source it is a flex column. The live app is the preview.

**preview**
The app iframe, `#app-iframe`, read through `homePreview()`. It is the page, the first artboard.

**artboard**
A page of the app the editor shows and listens to: the preview, then each breakpoint mirror and each page artboard (a route from `list-routes` the user added, on the page's origin, with its own width, height and colour scheme). `trustedArtboard` trusts each one by its own window and origin, and only on the page's origin. The editor's own frames are the whole set, so no message can add one.

**editing stage** (`activeArtboard`)
The selection, handles, guides, asset drop shield and tools sit on one artboard, the page until a click selects in another. `primaryPreview()` returns it, and `createFrameQueries` asks its iframe. `frame-wrapper` is the id of the element around it that holds the stage. Every tool but Select puts the stage back on the page.

**live preview** (`#live-preview-iframe`)
The separate running-app panel beside the canvas (and its `noopener,noreferrer` pop-out window). Always interactive and unfrozen, follows the active artboard's route, reloads after writes, and replays animations on `glide:replay-animation`. Never included in `artboardFrames()` and never trusted to send edits or selection to the editor.

**workspace state**
Editor-only state stored per project in editor `localStorage` (artboard positions and route settings under `glide_artboards:<hash>`, layer lock/hide flags under `glide_layer_workspace_v1:<hash>`, Live Preview panel width). Never written to source files and never handed to agents as design.

**bridge**
The script injected into the app page, `buildBridgeScript` around `glideBridge`. The Vite plugin and the standalone proxy use the same script for selection, drag, and queries.

**editor**
The page produced by `getEditorHTML` in `packages/overlay/src/editor-html.ts`.

**attached mode** (`hosted`)
The Vite plugin serves the editor at `/__glide/` on the dev server. The socket is `/__glide/ws`. `getEditorHTML` is called with `{ hosted: true }`.

**standalone mode**
`npx @srivarsank/glide`. The editor is at `/` and the app loads through `/__glide_proxy__/`.

**branch mode**
Visual edits go to a git branch Glide creates, then Finalize commits them. The dialog is `#branching-modal`.

**registry**
`glide-components.json` at the project root. Glide indexes components into it so an agent can find one by name.

**skills**
The skills shipped in `skills/`: `glide`, `glide-component-segregator`, and `glide-setup`.

**MCP bridge**
`glide mcp`, the stdio server in `packages/cli/src/mcp.ts`. It forwards each JSON-RPC line to the running Glide server.

**agent badge**
The `#agent-badge` line the editor shows while an agent calls a Glide tool. It names the tool and the element, then hides after 15 seconds. `showAgentActivity` draws it.

**refusal**
`CODE: message`, and the file is left unchanged. The edit was not applied.
