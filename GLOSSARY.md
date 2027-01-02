<p align="center">
  <img src=".github/assets/docs/glossary-banner.svg" alt="Glide Glossary. Shared vocabulary: one meaning per term across the editor, bridge, transactions, artboards, Live Preview, and MCP server." width="100%">
</p>

<p align="center">
  <a href="README.md"><b>README</b></a>
  &nbsp;·&nbsp;
  <a href="docs/README.md"><b>Docs index</b></a>
  &nbsp;·&nbsp;
  <a href="#core-loop-and-safety"><b>Core &amp; safety</b></a>
  &nbsp;·&nbsp;
  <a href="#canvas-artboards-and-preview"><b>Canvas &amp; preview</b></a>
  &nbsp;·&nbsp;
  <a href="#authoring-styling-and-tools"><b>Authoring &amp; tools</b></a>
  &nbsp;·&nbsp;
  <a href="#ai-agents-skills-and-mcp"><b>Agents &amp; MCP</b></a>
</p>

<p align="center">
  <img src=".github/assets/docs/divider.svg" alt="" width="100%">
</p>

# Glossary

One meaning per term. The code name is in parentheses when people say something else.

## Core loop and safety

| Term | Meaning |
| --- | --- |
| **stamp** | The `data-gl-source` attribute on a rendered element, stamped as `path:line:column` (without a hash). The config field is `sourceAttribute`. |
| **source reference** (`SourceReference`) | A parsed reference: `file`, `line`, `column`, and optional `hash`. `line` and `column` are 1-based. Parsed by `createSourceMapping` in `packages/overlay/src/source-mapping.ts`. |
| **node hash** | A short content hash attached to JSX component-tree IDs, remapped source references, and server owner proofs. When the target element no longer matches, the edit is refused with `STALE_NODE`. |
| **digest** | The SHA-256 of a whole file, from `contentDigest`. An edit names the version of the file it was planned on. When the file changed since, the **revision log** tells where the element is now, or the edit is refused. |
| **source document** (`SourceDocument`) | One version of a source file, from `openDocument(file, code)`: its elements, and what an edit makes of its text. JSX, Vue, Svelte, Astro and HTML all have the same one. It never changes: an edit gives new text. |
| **revision log** | The last 100 saves of each file, kept in the server's memory: which version followed which, who made it (`you`, `agent`, or `external`), and where each element went. An edit made on an older version is moved to the newest one with it. |
| **transaction** | One apply of one or more edits, `MutationService.execute(transactionId, operations)`. It writes every file or none of them, unless the server is stopped in between. The same id returns the same result. |
| **structural change** | An edit whose `change.type` is in `structuralKinds`: `delete`, `duplicate`, `paste`, `insert`, `group`, `ungroup`, `reorder`, `reparent`, `arrange`, `detach`, `attach`, `workspace-position`, `retag`, `extract`, or `insert-markup`. It is the only operation in its transaction. |
| **Instant** | Each edit is written to disk as you make it. |
| **Staged** | Edits stay buffered until Apply, then go out as one transaction. |
| **owner-stack resolution** (`UNMAPPED_SOURCE`) | Plugin-free source lookup used on React dev servers such as Next.js. The bridge reads React's owner stack and `packages/server/src/source-map-resolve.ts` traces it through the dev server's source map, verifying the resolved position is the element's opening `<` before writing. Component call sites (`<Card>`) and stale maps are refused with `UNMAPPED_SOURCE`. |
| **refusal** | `CODE: message`, and the file is left unchanged. The edit was not applied. |

<p align="center">
  <img src=".github/assets/docs/divider.svg" alt="" width="100%">
</p>

## Canvas, artboards and preview

| Term | Meaning |
| --- | --- |
| **editor** | The page produced by `getEditorHTML` in `packages/overlay/src/editor-html.ts`. |
| **bridge** | The script injected into the app page, `buildBridgeScript` around `glideBridge`. The Vite plugin and the standalone proxy use the same script for selection, drag, and queries. |
| **attached mode** (`hosted`) | The Vite plugin serves the editor at `/__glide/` on the dev server. The socket is `/__glide/ws`. `getEditorHTML` is called with `{ hosted: true }`. |
| **standalone mode** | `npx @srivarsank/glide`. The editor is at `/` and the app loads through `/__glide_proxy__/`. |
| **preview** | The app iframe, `#app-iframe`, read through `homePreview()`. It is the page, the first artboard. |
| **artboard** | A page of the app the editor shows and listens to: the preview, then each breakpoint mirror and each page artboard (a route from `list-routes` the user added, on the page's origin, with its own width, height and colour scheme). `trustedArtboard` trusts each one by its own window and origin, and only on the page's origin. The editor's own frames are the whole set, so no message can add one. |
| **editing stage** (`artboards.active()`) | The selection, handles, guides, asset drop shield and tools sit on one artboard, the page until a click selects in another. `primaryPreview()` returns it, and `createFrameQueries` asks its iframe. `frame-wrapper` is the id of the element around it that holds the stage. Every tool but Select puts the stage back on the page. |
| **live preview** (`#live-preview-iframe`) | The separate running-app panel beside the canvas (and its `noopener,noreferrer` pop-out window). Always interactive and unfrozen, follows the active artboard's route, reloads after writes, and replays animations on `glide:replay-animation`. Never included in `artboards.frames()` and never trusted to send edits or selection to the editor. |
| **workspace state** | Editor-only UI state stored in editor `localStorage`—per project for artboard positions/route settings (`glide_artboards:<hash>`) and layer lock/hide flags (`glide_layer_workspace_v1:<hash>`), and per editor origin for Live Preview panel width (`glide_live_preview_width_v1`), writeback mode (`glide_writeback_mode`), and Carbon Obsidian Dark / Daylight Ash Light theme (`glide_editor_theme`). Never written to source files and never handed to agents as design. |
| **pasteboard** | An element moved off the page. It stays in the source and does not render in the page. The operations are `detach`, `attach`, and `workspace-position`. JSX only. |
| **frame** | An element drawn with the Frame tool (`elementType: 'frame'`). In source it is a flex column. The live app is the preview. |

<p align="center">
  <img src=".github/assets/docs/divider.svg" alt="" width="100%">
</p>

## Authoring, styling and tools

| Term | Meaning |
| --- | --- |
| **Style format** | Where a style edit is written. Auto omits `authoringRepresentation` and uses Tailwind when `theme.version !== null`, otherwise inline styles. In a JSX project an element with one CSS Modules class is the exception: Auto writes into the rule of that class. Tailwind is `'tailwind'`. Inline is `'inline'`. |
| **style context** (`MutationScope`) | The `breakpoint`, `pseudoState`, and `authoringRepresentation` attached to an edit. A breakpoint or pseudo-state requires Tailwind. |
| **edit scope** (`ClassTarget`, `#edit-scope`) | The write target chosen for a selected element: this element (`Every <Component>` / `This element`), an enclosing usage (`This <Component>`), a shared variant (`cva-variant`), an explicit opt-in shared base (`cva-base`), or the rule of the element's CSS Modules class (`css-class`). |
| **prop scope** | Where a component prop edit applies in the Props panel: `call-site` (the JSX usage) or `source-element` (the element inside the component). |
| **class forwarding** | Static verification (`forwardsClassName`) that an inner JSX element actually applies the `className` passed to its enclosing component, enabling safe usage-site edits. |
| **must-flow / may-flow** | Dataflow guarantee in `prop-flow.ts`: static prop origins must trace through immutable `const`/parameter bindings (refusing dynamic wrappers, mutations, or partial templates) and spreads are checked before assuming forwarding. |
| **cva definition** | A `cva(...)` call (local or imported from an in-project `.ts`/`.tsx` module via `createModuleResolver`) whose base string and variant map can be targeted through `ClassTarget`. |
| **shared cva base** (`cva-base`) | An explicit opt-in edit scope for editing the base class string of a `cva` definition when multiple call sites or files share it (`usedElsewhere === true`). Excluded from default auto-selection. |
| **CSS class scope** (`css-class`) | The edit scope that writes into the element's rule in a `.module.css` file, shown as `.card · Card.module.css · 3 elements`. It is the default with the Auto format and in a project without Tailwind. `writeClassRule` changes one value of one rule and refuses what is not exact. |
| **animation layer** | CSS keyframe animations authored from the Animation panel (`enter`, `in-view` via `@supports (animation-timeline: view())`, and `loop`) into Tailwind v4 `@theme`, Tailwind v3 `tailwind.config`, or plain CSS, always gated by `prefers-reduced-motion` and written/undone atomically across the stylesheet and component file. Elements driven by JS libraries (Framer Motion, GSAP, AOS, Svelte transitions, Vue `v-motion`) are kept read-only. |
| **asset board** | The project media browser (`Ctrl Alt A`) scanning `public/`, `static/` and `src/assets/` for images, icons, video, audio and fonts, with Used-In tracking, sandboxed previews, uploads and click/drag insertion into artboards. |
| **code panel** | The read-only **Code** inspector tab (`Ctrl Alt C`) among **Design**, **Code**, and **Tokens**, displaying syntax-highlighted source scrolled to the selected element's exact line span with Copy and Open in editor. |
| **theme tokens** | Project color, font size, font family, spacing and breakpoint definitions read from Tailwind v4 `@theme`, Tailwind v3 config, or CSS custom property stylesheets (`packages/core/src/tailwind-theme.ts`) and edited in the **Tokens** inspector tab (`#glide-tokens-panel`); color and font family tokens write back via `packages/core/src/theme-writer.ts` (v4/CSS vars) and `packages/ast-writer/src/theme-config.ts` (v3 config). |
| **WATCH AST drawer** | The collapsible live disk diff drawer (`#ast-diff-drawer`, toggled via the `AST DIFF` dock button or `D`) showing line-by-line additions and deletions with `Undo` and `Copy`. |
| **MCP Hub** | The left `42px` 8-bit icon rail drawer (`#glide-mcp-panel`) showing WebSocket bridge status and live MCP/AST tool activity. |
| **Changelog &amp; npm Updater** | Footer status-bar controls (`packages/overlay/src/update-ui.ts`) opening the `Release Changelog` modal (`/__glide/changelog`) and the multi-release npm `Update Glide` installer (`/__glide/update-check`, `/__glide/update-install`). |
| **branch mode** | Visual edits go to a git branch Glide creates, then Finalize commits them. The dialog is `#branching-modal`. |
| **branch publish** (`git-branch-publish`) | Pushing the active branch-mode branch and optionally opening a GitHub pull request (`gh pr create`) from `#branching-modal`. |

<p align="center">
  <img src=".github/assets/docs/divider.svg" alt="" width="100%">
</p>

## AI agents, skills and MCP

| Term | Meaning |
| --- | --- |
| **agent request** | A user note pinned to a canvas element for an AI coding agent to pick up via `get_requests` and close via `resolve_request` with a one-line status note. If the element is deleted before resolution, the request is flagged `detached`. |
| **registry** | `glide-components.json` at the project root. Glide indexes components into it so an agent can find one by name. |
| **skills** | The skills shipped in `skills/`: `glide`, `glide-component-segregator`, and `glide-setup`. |
| **MCP bridge** | `glide mcp`, the stdio server in `packages/cli/src/mcp.ts`. It forwards each JSON-RPC line to the running Glide server. |
| **agent badge** | The `#agent-badge` line the editor shows while an agent calls a Glide tool. It names the tool and the element, then hides after 15 seconds. `showAgentActivity` draws it. |
