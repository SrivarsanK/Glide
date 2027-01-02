<p align="center">
  <img src="../../.github/assets/docs/test-architecture.svg" alt="Glide verification and test architecture. Centralized Vitest suites across six package domains feed into npm run verify:release." width="100%">
</p>

<p align="center">
  <a href="../../README.md"><b>README</b></a>
  &nbsp;·&nbsp;
  <a href="../../CONTRIBUTING.md"><b>Contributing</b></a>
  &nbsp;·&nbsp;
  <a href="../../docs/README.md"><b>Docs</b></a>
  &nbsp;·&nbsp;
  <a href="#why-centralized-tests"><b>Why centralized</b></a>
  &nbsp;·&nbsp;
  <a href="#test-suites-by-package-domain"><b>Suites by domain</b></a>
</p>

<p align="center">
  <img src="../../.github/assets/docs/divider.svg" alt="" width="100%">
</p>

# Glide Test Suite Architecture

Glide maintains a centralized test suite under `src/__tests__/` executing across all workspace packages (`@srivarsank/*`) with Vitest, plus four verification scripts under `scripts/` (one Node VM bundle/transport check and three headless Chromium acceptance checks).

## Why Centralized Tests?

1. **Clean Distribution Bundles**: Keeping tests in `src/__tests__/` ensures `tsc` compilation inside `packages/*/src/` outputs only production code and types to `packages/*/dist/`, preventing test utilities or mock files from leaking into published npm artifacts.
2. **End-to-End & Cross-Package Integration**: Glide's visual editing spans the browser runtime (`overlay`), Vite plugin (`vite-plugin`), WebSocket transaction and MCP server (`server`), and source writers (`ast-writer`, `core`, `adapters`). Centralized tests exercise these contracts together without cyclic workspace dependencies.
3. **Workspace Aliasing**: `vitest.config.ts` maps `@srivarsank/<pkg>` directly to active source under `packages/<pkg>/src/index.ts`, so test runs always validate live edits rather than stale `dist/` builds.

<p align="center">
  <img src="../../.github/assets/docs/divider.svg" alt="" width="100%">
</p>

## Test Suites by Package Domain

Run `npm test` for current file and test counts; Vitest includes `src/__tests__/**/*.test.ts`.

### 1. Core (`packages/core`)
- `animation-layer.test.ts`: CSS keyframe animation inspection, Tailwind v3/v4 and plain CSS writing, `prefers-reduced-motion`, JS animation refusal, and atomic multi-file undo.
- `bridge.test.ts`: Injected bridge script parsing, initialization guard, and runtime messaging (`buildBridgeScript`).
- `bridge-snap.test.ts`: Object snapping, alignment guides, equal-gap detection, and distance indicator calculation (`bridge-snap.ts`).
- `clipboard.test.ts`: System clipboard classification, SVG inline thresholds, HTML sanitization, and JSX paste writes.
- `code-panel.test.ts`: Syntax highlighting (`code-highlight.ts`), source span extraction, and read-only Code tab behavior.
- `component-registry.test.ts`: Component discovery, project metadata, and file watching.
- `component-resolve.test.ts`: Component definition and call-site resolution.
- `config-loader.test.ts`: Loading, parsing, and error propagation for project `glide.config.*` files.
- `css-modules.test.ts`: The CSS Modules class of an element, how often the project uses it, saving styles into its rule, and the check after a save.
- `css-rules.test.ts`: Changing one value in the CSS rule of a class, and every case that is refused.
- `frame-queries.test.ts`: Page queries shared by the editor and the bridge.
- `meta.test.ts`: Project metadata detection (`detectProjectMeta`: `framework`, `metaFramework`, and `srcDir` for Next.js/React, Nuxt/Vue, and SvelteKit/Svelte).
- `module-resolve.test.ts`: Path-gated module import resolution (`createModuleResolver`), `tsconfig.json` `paths` alias ranking, ESM `.js` to `.ts` mapping, and `ProjectPaths` containment.
- `mutation-scope.test.ts`: Responsive breakpoint and pseudo-state mutation scopes, plus unmapped selection inspector guarding.
- `routes.test.ts`: File-based route discovery for Next.js (App/Pages), Nuxt (`app/pages`, `pages`), Astro (`src/pages`, including `.html` pages), and SvelteKit (`src/routes`, including named-layout `+page@*.svelte` routes), plus empty results for plain Vite apps.
- `screenshot.test.ts`: Element and viewport PNG capture sizing and 1568 px long-side cap.
- `shapes.test.ts`: Inline SVG polygon, star, line, arrow, and straight Pen path generators and writers.
- `static-freeze.test.ts`: Design-mode animation settling, loop/media/timer pausing, and HMR preservation.
- `tailwind-theme.test.ts`: Tailwind v3/v4 theme token loading, color parsing, and token matching.
- `terminal.test.ts`: Terminal UI formatting, ANSI/OSC sanitization, `NO_COLOR`/`FORCE_COLOR` and `GLIDE_DEBUG` gating, URL port highlighting, and mutation log summaries.
- `theme-writer.test.ts`: Writing updated color and font tokens back to Tailwind v4 `@theme` and CSS variable stylesheets.
- `tree.test.ts`: Component hierarchy and nesting paths.
- `universal-tree.test.ts`: Universal component tree model across frameworks.
- `view-transition.test.ts`: `@view-transition` insertion and `view-transition-name` validation/usage scans.
- `window-messages.test.ts`: Safe window message schemas and origin verification.

### 2. AST & CST Writer (`packages/ast-writer`)
- `animation.test.ts`: Transition, duration, easing, and animation utility rewriting.
- `attribute-edit.test.ts`: Allowlisted HTML attribute edits (`href`, `target`, `rel`, `id`, `popover*`, `aria-*`).
- `class-expressions.test.ts`: Class edits inside `cn`, `clsx`, `cva`, and template literals, plus override refusals.
- `display-radius.test.ts`: Display, layout, and border-radius class/style writing.
- `edit-scope.test.ts` & `edit-scope-flow.test.ts`: Component definition vs. usage vs. `cva` variant edit scopes and `className` forwarding detection.
- `effects.test.ts`: Drop/inner shadows, layer/background blur, rotation, and inside/outside strokes.
- `extract.test.ts`: Extracting a JSX subtree into a new component function (`extract_component`).
- `insert-markup.test.ts`: Static JSX markup insertion and validation (`insert_markup`).
- `layout-source.test.ts`: Persisting drag/resize gestures directly to source without sidecars.
- `minimal-diff.test.ts`: Splicing JSX changes cleanly without reformatting untouched code or comments.
- `parse-jsx-elements.test.ts`: JSX element tokenization and coordinate extraction.
- `props.test.ts`: Typed component prop inspection and literal updates.
- `retag.test.ts`: HTML tag renaming with attribute updates and invalid-HTML refusal.
- `text-safety.test.ts`: Text updates preserving mixed children, markup, and expressions.
- `theme-config.test.ts`: Tailwind v3 `tailwind.config.*` editing (`writeV3Theme`), shadcn v3 `:root`/`.dark` CSS variable writes, and undo rollback.
- `transaction-structures.test.ts`: JSX structural operations (delete, duplicate, paste, arrange, group, ungroup, reorder, reparent).
- `workspace-structures.test.ts`: Pasteboard `detach`, `attach`, and `workspace-position` operations.
- `writer.test.ts` & `writer-safety.test.ts`: Exact node targeting, dynamic expression preservation, and atomic batch mutations.

### 3. Server & Storage (`packages/server`)
- `assets.test.ts`: Asset board scanning, image dimensions, Used-In references, sandboxed previews, and uploads.
- `editor-git.test.ts`: Branch mode isolation, scoped commits, push, and PR publish.
- `history.test.ts`: Single-file `HistoryStore` push/undo/redo, redo clearing, and typing-squash contiguity.
- `selective-undo.test.ts`: Undo, redo and jumps in files that an agent or another program also saved, two changes to one element, and the merge under them.
- `hmr-proxy.test.ts`: Standalone HTTP/WebSocket proxy forwarding and HMR upgrades.
- `hosted-editor.test.ts`: Hosted `/__glide/` loopback isolation, redirects, and origin guards.
- `mcp.test.ts`: HTTP `/__glide/mcp` endpoint auth, all 18 MCP tool handlers, and React owner-stack proof checks.
- `mutation-service.test.ts`: Atomic transaction lifecycle, digest gates, idempotency, multi-file restore, and rollbacks.
- `package-updates.test.ts`: Editor asset MIME/path safety, HTTP update check/install routes, changelog loading, and icon-catalog SVG checks.
- `project-paths.test.ts`: Path canonicalization, Windows 8.3 handling, symlink/hard-link blocking, and allowlists.
- `revisions.test.ts`: The revision log and every row of the conflict table, through the save service and through a running server, and what other open editors are told.
- `server.test.ts`: WebSocket server lifecycles, message validation, and broadcast handlers.
- `server-security.test.ts`: Localhost binding, `Host`/`Origin` checks, session handshake, and escape attempts.
- `source-document.test.ts`: The one contract for reading and editing a file, run on the same page in JSX, Vue, Svelte, Astro and HTML.
- `source-map-resolve.test.ts`: React owner-stack source-map resolution and opening-tag verification (`UNMAPPED_SOURCE`).
- `staged-edits.test.ts`: `StagedPatch` serialization into `batch-edit` (`packages/core/src/staged-edits.ts`) and server rejection of digest-less/empty `batch-edit` requests.
- `stress.test.ts`: Concurrency, burst requests, history jump validation, and revision-checked write stress tests.
- `ws-messages.test.ts`: Field checks on editor requests, refusals that name the field, and unknown message types.
- *Test Helpers*: `server-fixture.ts`, `ws-client.ts`.

### 4. Overlay & Browser Runtime (`packages/overlay`)
- `artboard-layout.test.ts`: Multi-artboard non-overlapping placement, both-axis drag snapping, and `localStorage` layout read/validation.
- `artboard-routes.test.ts`: Route URL normalization, `fillRoute` encoding/hardening, and the `routeSrc`/`proxyPath` origin guards.
- `artboards.test.ts`: `onPageMessage` trust/routing and the stage lock.
- `canvas-selection-regressions.test.ts`: Editor UI regressions (inline text commit, hover focus, multi-select, workspace detach staging, Space panning, resize clamp, staged Before/After live DOM preview, Windows path casing).
- `canvas-viewport.test.ts`: Canvas zoom, pan, fit-to-screen, and coordinate conversions.
- `comments.test.ts`: Canvas comments, element-pinned agent requests, and detached-pin tracking.
- `editor-artboards.test.ts`: `createArtboards`: moving the editing stage, breakpoint and page artboards, settings, dragging, the saved layout, and which artboards a message reaches.
- `editor-history.test.ts`: `createHistory`: the panel, its steps and the current one, jumps, the button that undoes one step, and which step is new.
- `editor-layers.test.ts`: `createLayers`: the element tree of each artboard, search, selecting and following the selection, text edits in a row, reordering, lock and hide, and which trees are asked for.
- `editor-navigation.test.ts`: Editor keyboard shortcuts (`Ctrl+G`, `Ctrl/Cmd+Shift+Z`, `Shift+G`, `Shift+1`/`Shift+2`, `?` help dialog), input/popover shortcut suppression, and `Space` panning.
- `editor-preview.test.ts`: `createLivePreview`: opening, following the page, reload after a save, animation replay, pop-out, and resizing.
- `editor-properties.test.ts`: `createProperties` and `createEffects`: what the Design tab shows for an element, a component, a drawn object and no selection, and what each control writes.
- `editor-staging.test.ts`: `createStaging`: the staged buffer, the Apply bar, Before/After, and batch replies.
- `interactions.test.ts`: Link, anchor, new-tab, popover, and view-transition UI logic.
- `layer-separation.test.ts`: Workspace-only Lock/Hide flags, and `Ctrl/Cmd+click` select-behind.
- `live-preview.test.ts`: Live Preview URL anchoring, the bridge's replay and reload, and untrusted-frame isolation.
- `editor-transport.test.ts`: The editor's connection: handshake order, refusal while disconnected, and resending after a reconnect.
- `mutation-transport.test.ts`: Serialized mutation queue and transaction tracking; queued edits keep the version they were made on.
- `other-saves.test.ts`: What the editor does with a save by another tab, an agent, or another program, using the messages a real server sends.
- `overlay.test.ts`: Served editor HTML/CSS generation, chrome controls, and inline script syntax.
- `overlay-controllers.test.ts`: Extracted SVG overlay, color popup, and viewport preset controller units (`overlay-svg.ts`, `color-popup.ts`, `viewport-presets.ts`).
- `previews.test.ts`: Breakpoint preview mirrors and viewport widths.
- `source-mapping.test.ts`: `data-gl-source` parsing and coordinate remapping after writes.
- `source-text-assertions.test.ts`: Per-file counts of assertions that search served editor or bridge text. They only go down.
- *Test Helpers*: `editor-script.ts` runs real functions and listeners from the served editor script (`declarations`, `listener`, `run`), and parses produced markup (`parsedMarkup`). `fake-dom.ts` is a small DOM for editor modules that build elements.

Test an editor-script change by running it, not by searching `getEditorHTML()` for the code you wrote: that kind of test stays green when the feature breaks. Pick the function or listener with `editor-script.ts`, give it stub globals, and assert what it sends, renders, or cancels. Layout (sticky, overlap, scrolling) needs a browser, so it goes in `scripts/consumer-acceptance.mjs`.

### 5. Framework Adapters (`packages/adapters/*`)
- `astro-transactions.test.ts`: End-to-end Astro template class, style, text, attribute, and delete transactions.
- `html-transactions.test.ts`: End-to-end plain HTML class, style, text, and delete transactions.
- `svelte-transactions.test.ts`: End-to-end Svelte SFC parsing, class/style/text/attribute edits, and delete transactions.
- `template-attributes.test.ts`: Static attribute editing, retagging, and dynamic-binding refusals across Vue, Svelte, Astro, and HTML.
- `template-structure.test.ts`: Template insert, delete, and move rules, plus loop/slot/component refusals across adapters.
- `vue.test.ts`: Vue SFC `@vue/compiler-sfc` writer unit tests and dynamic directive refusals.
- `vue-starter-guide.test.ts`: Vue starter card template scanning and style/text edits matching the integration guide.
- `vue-transactions.test.ts`: End-to-end Vue SFC transactions, rollback, and undo/redo.

### 6. Integration, CLI & Acceptance
- `cli.test.ts`: CLI entry helpers, `parseMcpArgs`, `forwardMcp`, `installMcpConfig`, `serveMcpStdio`, skill installation routing, and port resolution/validation.
- `coderabbit-queue.test.ts`: CodeRabbit rate-limit wait parsing, review status classification, and queue retry planning (`scripts/coderabbit-queue.mjs`).
- `doc-versions.test.ts`: Documentation version stamp parsing, non-ASCII tracked paths, and strict `--strict` doc checks.
- `index.test.ts`: Root package exports, versions, and public library contract.
- `installer.test.ts`: Bundled AI agent skill installation (`--agent`, Cursor rule generation, idempotent updates).
- `mcp-registry-manifest.test.ts`: Official MCP Registry manifest validation aligning `server.json` with `package.json` (`io.github.SrivarsanK/glide`).
- `notify-discord-release.test.ts`: Release changelog extraction, Discord embed truncation, and strict webhook URL validation (`scripts/notify-discord-release.mjs`).
- `plugin.test.ts`: Vite plugin source stamping, bridge injection, Astro/Svelte/HTML guards, and Babel plugin Fragment/production guards.
- `pr-collision-guard.test.ts`: PR collision detection, actor classification, file-overlap filtering, and idempotent guard workflow (`scripts/pr-collision-guard.mjs`).
- `query-components.test.ts`: Skill helper CLI `query-components.mjs` lookup flags, JSON formatting, and error exit codes.
- `stale-assignments.test.ts`: Stale issue assignment reminders, draft-PR protection, bot timeouts, and cleanup workflow (`scripts/stale-assignments.mjs`).
- `test-app-regressions.test.ts`: Cross-framework regression cases reproduced from real React, Vue, Svelte, Astro, and HTML apps.
- `update-contributors.test.ts`: Contributor block generation and markdown synchronization script (`scripts/update-contributors.mjs`).
- `update-discord-stats.test.ts`: Discord member-count badge synchronization script (`scripts/update-discord-stats.mjs`).
- `verify-setup.test.ts`: Bundled skill verifier `verify-setup.mjs` Node version, Vite/Astro/Next.js plugin detection (including `.cjs`/`.js`/`.cts` configs), `.gitignore` matching, and `--json`/`--cwd`/`--help` CLI options.
- `scripts/check-editor-artifact.mjs` (`npm run test:artifact`): Built `getEditorHTML()` inline script parsing and Node VM transport check.
- `scripts/consumer-acceptance.mjs` (`npm run test:consumer`): Headless Chromium end-to-end test installing the packed npm tarball in isolation (including `--help`/`--version` CLI checks).
- `scripts/hosted-acceptance.mjs` (`npm run test:hosted`): Headless Chromium check of `/__glide/` hosted mode and cross-origin isolation attacks.
- `scripts/freeze-acceptance.mjs` (`npm run test:freeze`): Headless Chromium check that Design mode settles entrance animations visible and holds loops/timers still while Live Preview runs freely.
