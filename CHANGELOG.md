<p align="center">
  <img src=".github/assets/docs/changelog-banner.svg" alt="Glide Changelog. Release history for @srivarsank/glide." width="100%">
</p>

<p align="center">
  <a href="https://www.npmjs.com/package/@srivarsank/glide"><img alt="npm version" src="https://img.shields.io/npm/v/@srivarsank/glide?style=for-the-badge&label=latest&logo=npm&logoColor=F5F6F8&labelColor=0E0F12&color=272930"></a>
  <a href="https://keepachangelog.com/en/1.0.0/"><img alt="Keep a Changelog" src="https://img.shields.io/badge/format-Keep%20a%20Changelog-16181F?style=for-the-badge&labelColor=0E0F12"></a>
  <a href="https://semver.org/spec/v2.0.0.html"><img alt="Semantic Versioning" src="https://img.shields.io/badge/versioning-SemVer-16181F?style=for-the-badge&labelColor=0E0F12"></a>
  <a href="LICENSE"><img alt="Apache 2.0 license" src="https://img.shields.io/badge/license-Apache%202.0-272930?style=for-the-badge&labelColor=0E0F12"></a>
</p>

<p align="center">
  <a href="README.md"><b>README</b></a>
  &nbsp;·&nbsp;
  <a href="docs/README.md"><b>Docs</b></a>
  &nbsp;·&nbsp;
  <a href="#321--2026-12-18"><b>v3.2.1</b></a>
  &nbsp;·&nbsp;
  <a href="#320--2026-12-18"><b>v3.2.0</b></a>
  &nbsp;·&nbsp;
  <a href="#312--2026-12-17"><b>v3.1.2</b></a>
  &nbsp;·&nbsp;
  <a href="#311--2026-12-10"><b>v3.1.1</b></a>
  &nbsp;·&nbsp;
  <a href="#310--2026-12-07"><b>v3.1.0</b></a>
  &nbsp;·&nbsp;
  <a href="#300--2026-11-28"><b>v3.0.0</b></a>
  &nbsp;·&nbsp;
  <a href="CONTRIBUTING.md"><b>Contributing</b></a>
</p>

<p align="center">
  <img src=".github/assets/docs/divider.svg" alt="" width="100%">
</p>

# Changelog

All notable changes to **Glide** (`@srivarsank/glide`) are documented in this file.
The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.0.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [3.2.1] — 2026-12-18

### Fixed
- **Focused inspector inputs during live refreshes**: Preserved active property inputs (`populatePropsFromComputed`), interaction fields (`refreshInteractions` dirty and focus guards), and Animation panel form fields (`handleElementAnimation`) when preview or layout refreshes arrive mid-edit.
- **Cross-file queued edits & transaction remapping**: Updated `createMutationTransport` to remap queued edits targeting externally modified JSX files via `sideEffectDigests` and keep untouched primary edits valid without synthetic remaps; preserved merged `_styleTimers` `sideEffectFiles` and matched `changedFiles[].relativePath` in `applyTransactionMappings`.

## [3.2.0] — 2026-12-18

### Added
- **Cross-file `cva()` editing & explicit shared base scope (`#215`)**: Path-gated `createModuleResolver` with TypeScript prefix-length wildcard alias ranking and depth-aware barrel traversal; `ClassTarget` and `ExternalSymbolResolver`; atomic multi-file `transformJSXTransaction` snapshot engine with external JSX remaps; explicit opt-in shared `cva` base scope (`cva-base`), disabled out-of-root/read-only `cva` scope diagnostics, `sideEffectDigests` transport, and `requireDigest` enforcement.
- **`PropOrigin` Must-Flow prop analysis (`#214`)**: Strict intraprocedural prop origin tracking (`forwardRef`, `memo`, destructuring aliases, rest-spread omission, and mutation guards for `Reflect.*` and destructuring targets) plus unified `callSiteField` analysis refusing edits when a trailing spread may override `className`.
- **`glide mcp status` CLI command (`#199`)**: Inspect configured MCP entries (including VS Code JSONC), validate local run files and LAN bind addresses, and probe live reachability with `--json`; added `glama.json` and Glama MCP listing badge.
- **CSS Color 4 `lab()`/`lch()`/`oklch()`, TOML highlighting & doc-check flags (`#208`, `#209`, `#210`, `#211`)**: Added `lab()` and `lch()` parsing with shared `parseLabSpace` support for `oklch()`, `.toml` syntax highlighting in the Code panel, and `--json`/`--help`/unknown-flag validation in `scripts/check-doc-versions.mjs`.

### Fixed
- **TypeScript parsing, digest matching & edit-scope state (`#213`, `#215`)**: Inferred JSX dialect from file extension for `.ts`/`.mts`/`.cts` generics, unified `sourceKind()` file classification, hardened Windows case-insensitive relative-path digest and alias matching, prevented non-current file drift from wiping Layers or re-stamping staged edits, preserved hashed edit-scope routing across re-renders, and rejected mixed theme+CVA single-file writes and ambiguous multi-definition CVA targets.

## [3.1.2] — 2026-12-17

### Added
- **Official MCP Registry manifest & automated OIDC publish**: Added root `server.json`, `package.json` `mcpName` (`io.github.SrivarsanK/glide`), manifest validation tests, and a Cosign-verified `publish-mcp-registry` GitHub Actions OIDC job in `.github/workflows/publish.yml`.
- **Vite-native terminal UI & CLI options**: Integrated the Vite-native Glide terminal UI (`#190`), added `-p`/`--port` in `resolveCliPorts()` (`#157`), `.cjs`/`.mts`/`.cts` config loading (`#107`), `packageManager` detection (`#104`), and skill verifier/query CLI options (`#109`, `#134`, `#182`).
- **Tailwind CSS, Color 4, Code panel & framework discovery**: Added Tailwind `flexWrap`, `overflow`, `zIndex` (`#185`), `fontFamily` (`#167`), `columnGap`/`marginInline`/`marginBlock` (`#105`), and `fontWeight`/`lineHeight`/`letterSpacing` (`#132`) rules; added CSS Color 4 `oklab()` and angle units (`#135`), HWB/sRGB (`#162`), and `color(display-p3)`/`color(srgb-linear)` (`#184`) parsing; added SvelteKit detection (`#155`), named SvelteKit/Astro HTML routes (`#164`), Nuxt route discovery (`#108`), Code panel JSON/MDX (`#163`) and YAML (`#193`) highlighting, and ICO/AVIF dimension parsing (`#106`).
- **Framework starter & MCP guides**: Added starter and workflow guides for Next.js + Tailwind v4, Vue 3, Svelte 5/SvelteKit, Astro, Tailwind v3, HTML, MCP agents, and community showcases.

### Fixed
- **Security, overlay & CLI fixes**: Hardened standalone origin isolation and blocked preview undo/redo (`#127`), fixed overlay layer flags and compact dock behavior (`#187`), preserved line-height units (`#136`), and validated `--agent` values in `install-skills` (`#180`).

## [3.1.1] — 2026-12-10

### Added
- **Hybrid Studio UI & Carbon Obsidian workbench**: Replaced the two-row header with a compact 40px Hybrid Studio topbar (file/branch, port, route, and canvas guides popovers, viewport controls, writeback mode pill, zoom controls, and Dark/Light switcher), a 42px 8-bit icon rail (Layers, Pages, Assets, History, and MCP Agent Hub), a dedicated `Tokens` tab, artboard chrome header bar, and a collapsible live `WATCH` AST diff drawer with undo.
- **84 pixel-stepped 24×24 SVG icons**: Redesigned all 84 editor toolbar, rail, and inspector icons as crisp 24×24 pixel-stepped vector SVGs with geometry validation tests.
- **55 Figma frame viewport presets**: Surfaced all 8 standard Figma device categories (55 resolution presets) directly in the topbar viewport picker with search filtering, portrait/landscape orientation swap, and custom `W × H` inputs.
- **Bundled SIL OFL brandkit fonts**: Bundled self-hosted `Geist`, `Geist Mono`, `Pixelify Sans`, and `Silkscreen` fonts for the editor UI along with Carbon Obsidian dark defaults and a monochrome logo and favicon.
- **Footer Changelog & multi-release npm Updater**: Added an in-editor footer Changelog viewer and multi-release npm update checker/installer that collects missed releases chronologically from npm and `CHANGELOG.md`.
- **Vite Plugin Registry & community links**: Added the `"vite-plugin"` keyword in `package.json` for Vite Plugin Registry indexing, `.github/FUNDING.yml`, and README links to GitHub Discussions, good first issues, and creator contact.

### Fixed
- **Frame tool, selection & studio shell**: Fixed design-mode wireframe guides on empty transparent frames, Frame tool margin fallback, one-shot `selectOnRender` auto-select after insert, toolbar click handling, Frame X/Y inputs, plain `−`/`+` zoom symbols, preserving the target rail panel when closing History or Assets, hiding the update log when `[hidden]` is set, and Breakpoints button styling.
- **Static freeze, bridge & CSP hardening**: Paused static-mode intervals while bounding timer causality and preserving exit animations; served the external bridge script with CSP nonces and scoped proxy HTML rewrites.
- **AST writer, Tailwind & theme tokens**: Unified the TSX parser dialect in core; hardened `SplicePrinter` for attribute removals, retags, and child edits; resolved Tailwind shorthand/longhand class cascade collisions; supported multi-hyphen theme tokens, nested `var()` fallbacks, dark selectors, and HSL alpha safety; parsed static Tailwind v3 configs via AST and isolated dynamic configs in a subprocess.
- **Adapters, stamping & component resolution**: Hardened JSX stamping skip list, parser dialect, and offset splicing; scanned Astro frontmatter fences, JS expressions, and TS generics with a JS-aware tokenizer; scanned Svelte mustache expressions inside quoted attributes; validated template hashes, forwarded color tokens, and hardened closing tags and ID checks; followed barrel re-exports, read `tsconfig` paths, and returned 1-based columns in the component resolver.
- **Server, history & source maps**: Serialized theme edits, remapped aliased queues, and deferred pointer-gesture style flushes; ordered stylesheets via the entry graph, verified side-effect digests, and hardened history drift; composed and emitted `selectionRemaps` on history undo, redo, and jump; matched relative and absolute source aliases in the workspace canvas; parsed `ForwardRef`, `Memo`, Firefox, and Safari stack frames in the source-map resolver.

### Documentation
- **Hybrid Studio docs, screenshots & bundled skills**: Refreshed README, `INSTALL.md`, `CONTRIBUTING.md`, `AGENTS.md`, repository docs, Hybrid Studio screenshots and stories, and bundled `skills/` (`glide`, `glide-component-segregator`, `glide-setup`) to match current behavior, APIs, and schemas.

---

## [3.1.0] — 2026-12-07

### Added
- **Static frozen artboards & canvas layout (E1a–E1d)**: Design mode freezes settled pages (finishing finite CSS/WAAPI entrances and pausing loops, media, scroll-driven animations, and repeating timers/rAF while keeping bridge loops and HMR alive). Add route and breakpoint artboards with per-artboard width, height (fixed or fit-content), and isolated color scheme; drag artboards by title with both-axis snapping and per-project `localStorage` persistence (includes `THIRD_PARTY_NOTICES.md` for Onlook v1 Apache-2.0 snap/placement helpers).
- **Live Preview panel & pop-out (E2)**: Separate always-interactive Live Preview panel (`#live-preview-iframe`) beside the canvas and `noopener,noreferrer` pop-out window so animations, GSAP/scroll parallax, and interactions run freely while artboards remain frozen and editable. Follows the active artboard's route, reloads after writes, and handles `glide:replay-animation`.
- **Layer separation (E3)**: Top-level Layers panel grouped by canvas artboards expanding into each artboard's element tree, with workspace-only Lock (click-through), canvas-only Hide (never writes to source), and `Ctrl/Cmd+click` select-behind cycling.
- **Animation layer (E4)**: Author enter, in-view (`@supports (animation-timeline: view())` with visible fallback), and loop CSS keyframe animations in Tailwind v4 (`@theme`), Tailwind v3 (`tailwind.config`), or plain CSS with mandatory `prefers-reduced-motion` support, atomic multi-file undo, JS-animation detection/refusal, and Play replay in Live Preview.
- **Asset board (E5)**: Browse `public/`, `static/`, and `src/assets/` (`Ctrl+Alt+A`) with zero-dep image dimensions, Used-In scan, sandboxed preview route, multi-file upload, click-to-insert/replace, and multi-artboard drag-and-drop.
- **Read-only Code panel (E6)**: Paper-style Design/Code inspector tabs (`Ctrl+Alt+C`) showing syntax-highlighted source scrolled to the selected element's exact span with Copy and Open in editor.
- **Effects, System clipboard & SVG tools (E7–E9)**: Author drop/inner shadows, layer/background blur, rotation, and inside/outside strokes; copy/paste JSX source, images, sanitized HTML/SVG, and plain text via the system clipboard (JSX-only); draw Line, Arrow, Polygon, Star, and straight Pen (`P`) paths.
- **MCP agent tools, React owner stacks, Theme tokens & Branch publish (D1–D7)**: Added `capture_screenshot`, `inspect_element`, and element-pinned `get_requests`/`resolve_request` MCP tools; plugin-free React owner-stack source resolution (Next.js support); Theme tokens & fonts panel for Tailwind v3/v4 and shadcn CSS variables; Git push & PR publish from branch mode; root `AGENTS.md`, `GLOSSARY.md`, and `knip` dead-code CI check.

### Fixed
- **Artboard & Live Preview origin hardening**: Anchored `trustedArtboard`, `proxyPath`, `routeSrc`, and `resolveLivePreviewUrl` strictly to the home artboard's origin and proxy prefix; hardened `fillRoute` against control characters, dot-segment collapses, and lone surrogates; excluded `#live-preview-iframe` and pop-out windows from editor message trust.
- **Browser & Windows reliability**: Added `npm run test:freeze` to CI and `verify:release`; resolved Windows `editor-git.test.ts` parallel subprocess timeouts; verified all 78 test suites (854 tests) and Chromium acceptance checks (`consumer`, `hosted`, `freeze`).

---

## [3.0.0] — 2026-11-28

### Breaking
- Requires **Node.js >= 22.22.0** (upgraded `chokidar` to `^6.0.0` with native watching and dropped Node 20).

### Added
- **Layout, attributes & tag editing**: Frames lay out children with display/radius rules; edit HTML attributes (`href`, `target`, `rel`, `id`, `aria-*`, `popover*`) and retag elements across JSX, Vue, Svelte, Astro, and HTML.
- **Interactions & Pages panels**: Configure links, anchors, new tabs (`noopener noreferrer`), Popover overlays, hover/focus/pressed states, transitions/animations, and browse app routes in the Pages panel.
- **MCP server & agent workflows**: `glide mcp` stdio bridge + HTTP endpoint (`/__glide/mcp`) with `extract_component`, `insert_markup`, live agent activity indicators, and `glide mcp install` for Claude Code, Cursor, and VS Code.
- **Tooling**: Optional Vite 6–8 peer dependency support and TypeScript 7 (`tsgo`) declaration builds.

### Fixed
- **Security & server hardening** (`#66`, `#69`): Canonicalized Windows 8.3 paths in `ProjectPaths`; isolated app routes from the loopback-IP editor origin; escaped overlay innerHTML against Layers XSS; hardened URL/proxy/watcher lifecycle handling; fixed MCP greedy `parseReference` regex, monorepo + CRLF `finalizeEditorChanges`, history squash contiguity and `JUMP_TO_HISTORY` validation, drift self-write clearing, rollback temp cleanup, and asset upload allowlisting/encoding.
- **Compiler, AST & adapters** (`#67`, `#69`): Replaced regex HTML stamping with a context-aware scanner; skipped Vite virtual script/style/asset queries; fixed Tailwind flex/inset/border/`!important` rewriting and v4 dark-mode `:root` + `0`/`px` spacing; fixed JSX attribute escaping, `retag` `rel` ordering, `clsx` identifier keys, custom-component detach/attach, `extract` scope/type checks, tab-indented `parseJSXElements`, component registry line:column IDs, ESM `.js` -> `.ts`/`.tsx` resolution, Babel `<Fragment>`/production guards, Vite SSR `window` + Astro `<head>` guards, and Astro/Vue/Svelte template parser edge cases.
- **Editor UI & CLI** (`#68`, `#69`): Unified the proxy and Vite bridge scripts; fixed fill mode/gradient crash, right-click phantom drag, inline-edit listener leaks, dual resize handles, Hand/`Space` panning, Preview mode guards, `Escape` sync, numeric unit handling (`150%px`), Lucide button listeners, route-scoped navigation reset, staged-edit remapping, Before/After previews, Windows drive-letter normalization, ESM CLI `__dirname`, MCP HTTPS/stdio serialization, signal cleanup, and port validation.

---

## [2.0.4] — 2026-11-21

### Documentation
- Added a labelled guide to the editor's bars, panels and tools to the README. No code changes.

---

## [2.0.3] — 2026-11-21

### Documentation
- Redesigned the README badges and added badges for GitHub stars and the supported languages (React, Vue, Svelte, Astro and HTML). No code changes.

### Fixed
- Releases publish to GitHub Packages again. The repository `.npmrc` had sent that job to npmjs since v1.1.0.

---

## [2.0.2] — 2026-11-21

### Documentation
- Added the demo video to the README. No code changes.

---

## [2.0.1] — 2026-11-21

### Documentation
- Redesigned the README and the contributing guide, with new figures for the edit loop, the write path and the package map, and a current editor screenshot. No code changes.

---

## [2.0.0] — 2026-11-21

### Removed (breaking)

These exports were not used by the editor, the CLI or the Vite plugin. A program that imports them from `@srivarsank/glide` must change.

| Removed | Use instead |
|---|---|
| `reorderJSXElement`, `insertJSXElement`, `groupJSXElements`, `ungroupJSXElement`, `arrangeJSXElement` | `transformJSXBatch` with a structural change (`reorder`, `insert`, `group`, `ungroup`, `arrange`) |
| `parseTailwindClasses`, `updateTailwindClasses` | `updateClassString`, or `transformJSXBatch` with a `class` change |
| `updateCSSModuleRule` | No replacement. It edited declarations in CSS module text, which `updateClassString` and `transformJSXBatch` do not edit. |
| `updateSvelteClass`, `updateSvelteStyle`, `updateSvelteText` | `setSvelteClassAt`, `setSvelteStyleAt`, `setSvelteTextAt` (find the element by line and column) |
| `updateAstroClass`, `updateAstroStyle`, `updateAstroText` | `setAstroClassAt`, `setAstroStyleAt`, `setAstroTextAt` |
| `updateHTMLClass`, `updateHTMLStyle`, `updateHTMLText`, `getElementClass` | `setAstroClassAt`, `setAstroStyleAt`, `setAstroTextAt` (the same scanner handles HTML) |
| `parseHTMLToReact` | No replacement. Use `html-react-parser` directly. |
| `GlideBridge`, `GlideOverlay`, `snapToGrid`, `measureTextLayout`, `resolveActiveBreakpoint` | No replacement. The editor page (`getEditorHTML`) has its own implementation. |
| `generateVSCodeConfig` | No replacement. |

Also removed, with no public export:
- The property-level LWW delta queue and its `GET_PENDING_OPS` and `ACK_OP` socket messages. File digests have handled conflicts since 1.1.2.
- The CSS and Tailwind value scanner (`scanProject`, `scanFile`), the `FrameworkAdapter` interface, and the second copy of the template stamper.
- The dependencies `@chenglou/pretext` and `html-react-parser`.

### Fixed
Found with real React, Vue, Svelte, Astro and HTML test apps:
- **Svelte apps did not load.** The stamper put an attribute on `<title>` inside `<svelte:head>`, which the Svelte compiler rejects. Document metadata and the content of `<svelte:head>` get no stamp now.
- **Astro elements could not be edited.** Astro's own plugin compiled the file before Glide stamped it, so each stamp held a position in compiled JavaScript. The stamp now runs first.
- **Astro pages had no bridge**, so nothing could be selected. Astro does not call `transformIndexHtml`; the bridge now goes into the page or layout that has the `<head>`.
- **Vue component roots pointed at the usage.** A stamp on a component tag (`<PlanCard>`) fell through to the component's root element and replaced its own stamp. Component tags in templates get no stamp now.
- **The `glide` command could not reach a dev server on another port.** With no port argument it proxied port 5173 even when the app ran elsewhere (Astro uses 4321), and an address typed in the editor's URL field changed nothing. The command now looks for the dev server, and the URL field moves the preview to the port in the address.
- **The top of the page was out of view at first load.** The editor now starts with the whole preview in view.
- `<html>`, `<head>` and `<body>` get no stamp in any template file, not only in HTML pages.
- **Size, spacing and radius edits had no effect in a project without Tailwind.** The Style format menu started on Auto, which writes Tailwind classes. The editor now starts on Inline when the project has no Tailwind package and no Tailwind v4 stylesheet.
- **Drawing into a file that was never selected saved nothing** ("Source mapping is not ready"). The editor now loads that file's digest before it sends the insert.
- **The Authored props panel showed `STALE_DIGEST` on the first selection in a file.** The editor asks for the props again when the file's digest arrives.
- **The context menu opened away from the pointer when the canvas was zoomed**, and outside the window near the bottom edge. It now follows the zoom and stays in the window.
- **PNG and JPG export failed** with "Tainted canvases may not be exported", and an export that contained `<input>` or `<img>` did not render. The image now loads from a data URL, and the markup is serialized as XML.
- **The iPhone 15 device presets used physical pixels** (1290 px wide). They now use the CSS viewport sizes: 430 × 932 and 393 × 852.
- **Edit scopes were offered only for the root element of a component.** An inner element that takes the component's `className`, such as the `<input>` inside a `<label>`, now gets the scope picker too. With a development build of React, the editor finds the component that holds an element from React's own record of which component created it.
- **With Inline styles, the scope picker started on a usage, which Inline styles cannot reach, so every style edit on a component was refused.** Without Tailwind, Inline is the default format, so this hit every such project. With Inline the picker now starts on every instance. The shared-source warning no longer appears beside the picker, which already says where edits go.

### Changed (breaking)
- Node.js 20 or later is necessary.
- **The `glide` command no longer installs skills by itself.** Before, it asked at start and installed after 6 seconds with no answer, and installed without asking in a non-interactive shell. Now it prints a tip; `glide install-skills` installs. The `--yes` flag is removed.
- **Skills install where agents read them:** `.agents/skills/`, and `.claude/skills/` for Claude Code (`--agent claude|agents|all`). A repeated install replaces the skill folders with the current version. Test cases (`evals/`) are no longer copied into the project.
- The skill scripts are `query-components.mjs` and `verify-setup.mjs` (were `.js`), so they run in a project without `"type": "module"`. The build already targeted Node 20; `engines` now states it.

### Added
- The three agent skills are rewritten: each description says when to use the skill, the instructions give the reasons, and each skill has test cases in `evals/`.
- `transformJSXBatch` and the position-based template writers are exported from the package root.
- `.gitattributes` (LF line endings on all platforms), `.editorconfig`, `.nvmrc`, `SECURITY.md` and `CODEOWNERS`.

### Added
- **Editor inside the Vite dev server**: with `glideSourceStamping()`, the editor opens at `/__glide/` on the dev server. The app loads from its own origin with no proxy, and Vite HMR works as usual. Use `glideSourceStamping({ editor: false })` to keep the separate `glide` command.
- **Write-back for Vue, Svelte, Astro and HTML**: class, inline style, text, and drag/resize edits now save to `.vue`, `.svelte`, `.astro` and `.html` files, with the same digest checks, atomic writes, rollback and undo as JSX.
  - Vue uses `@vue/compiler-sfc`; Svelte uses `svelte/compiler`. Both find the element by exact tag position and parse the result again.
  - Astro and HTML use a tag scanner that respects quotes and `{}` expressions.
  - Structural edits (insert, delete, move, group) stay JSX/TSX only.
  - Dynamic values (`:class`, `class={...}`, `class:list`, `{...spread}`) are refused with a reason.
- **HTML page stamping**: in projects with no UI framework, the Vite plugin stamps the elements inside `<body>` of HTML pages, so plain HTML sites can be edited. `<html>`, `<head>` and `<body>` are not stamped.
- **Component registry from the dev server**: the editor at `/__glide/` now writes and updates `glide-components.json`, as the `glide` command does.
- **Class expressions (JSX)**: class edits work in `cn`, `clsx`, `cx`, `classnames`, `twMerge`, `cva` and template literals. Glide refuses an edit that a condition, a runtime-built class or a shared `cva` definition would override.
- **Edit scopes**: for an element inside a component, choose where a class edit goes: the component definition, one usage, or one `cva` variant option.
- **Project Tailwind theme**: class edits use the project's own tokens (Tailwind v3 config or v4 `@theme`).
- **Editor chrome**: Figma-style toolbar, zoom menu and keyboard shortcuts.

### Security
- **Hosted editor isolation**: the editor at `/__glide/` now answers only on the loopback IP (`127.0.0.1` or `[::1]`), and the preview loads the app from `localhost`. The browser treats these as different origins, so scripts in the app cannot read the editor page, get the session token, or open the editor socket. A request by name redirects to the IP address. Projects with `remoteAccess` keep one origin.
- The editor asks the app page for containers, rendered sources and export data through the bridge when it cannot read the preview document.
- New release check `test:hosted`: a real-browser test of the hosted editor, including the attack attempts.

### Changed
- JSX edits are spliced into the original source, so return statements are no longer reprinted with new semicolons or indentation.
- The package is about 10 times smaller (33 MB to 3.3 MB of JavaScript). The TypeScript compiler is no longer bundled into each entry point; edited JSX is checked with the Babel parser.
- The Vite plugin no longer sets `cors: true` on the dev server. Vite's default policy already admits the editor on localhost.
- The error for an unsupported file type is now "Glide cannot save edits to this file type yet."
- The skills shipped to AI agents (`skills/`) are rewritten to match the code. They no longer describe the LWW queue or `glide-positions.json`.
- Unit tests now run only from `src/__tests__`, so nested git worktrees are not picked up.
- **Undo steps back one typed word**, not one keystroke.
- With the **Auto** style format, color edits write Tailwind classes, unless the element already sets that color inline.
- Undo or redo with nothing left says "Nothing to undo/redo" instead of an `INVALID_HISTORY` error (error code `NOTHING_TO_UNDO`/`NOTHING_TO_REDO`).
- The build is about 6 times faster (62s to 11s): packages compile in parallel and typings are bundled with `rollup-plugin-dts`. `npm run typecheck` now also compiles the published typings. The page bridge is a real source file (`bridge.ts`) instead of a template string.

### Fixed
- The editor socket was refused when the dev server ran over HTTPS (`server.https`).
- "Find component", "Open in editor" and Git branch actions used the process folder instead of the project root.
- Server memory grew for the whole session: completed transaction results are now capped.
- Every server error was reported as "Malformed JSON".
- Stamping broke `<svelte:head>`, `<svelte:window>` and other namespaced tags.
- The bridge script was not injected when `<head>` had attributes.
- Proxy bridge injection expanded `$&` and `$'` patterns in the injected script.
- A class put in front of the list could be overridden by a base class; Glide now refuses that edit.
- Workspace (pasteboard) mutations did not send the file digest.
- Quick edits on several elements kept only the last one; quick edits before the page re-rendered a save went to old positions.
- Shift-click multi-select collapsed back to one element, so Group usually did nothing.
- A typed trailing space stuck to the text of every later edit.
- In Vue and Svelte, every edit failed after the file was saved outside Glide, or after undo/redo, until the page was reloaded.
- Svelte lost the selection when a save remounted the component.
- On Windows, a save could fail with `EPERM` while another process had the file open; the replace is now retried briefly.
- Regular expressions in the editor and bridge lost their backslashes: the color popup opened at black, rotation showed 0, gradients were not read back, a port-only URL was not expanded, and layer names lost the letter "s".
- The authored-props hint was squeezed between the property name and its input.
- An unclosed `.modal-input` CSS rule stopped later editor styles from applying.

### Removed
- `glide-positions.json` is no longer read or written. Drag results are saved to source. A project that still has this file can delete it.

---

## [1.1.2] - 2026-10-17

### Added
- **Transactional writes**: each edit, staged batch, structural action and undo/redo runs as one transaction. The editor sends a SHA-256 digest of each file; a changed file gives `STALE_DIGEST` and nothing is written. Files are written to a temp file, checked again and renamed. A failure rolls back all files in the transaction.
- **Selection remapping**: after a write, the server sends the new position of every element, so the selection and queued edits stay on the correct element.
- **Responsive and pseudo-state scopes**: class edits can target a breakpoint (`md:`) or a state (`hover:`, `focus:`, `focus-visible:`, `active:`, `disabled:`).
- **Layout gestures to source**: drag and resize results are written as `left`/`top`/`width`/`height` styles. Elements in normal flow get `position: relative`, so flex and grid layout is kept.
- **Literal prop editing**: edit literal values of JSX props at an explicit authored scope.
- **Offline editor assets**: Lucide icons and the Inter font are served by Glide. The editor makes no remote requests.
- **Side-effect-free CLI flags**: `--help` and `--version` print and exit without writing files.
- **Release gate**: `verify:release` builds, typechecks, tests, checks the bundled editor, and runs a headless Chromium test against the packed tarball. Publishing runs only after it passes.

### Security
- The server listens on `127.0.0.1` by default and checks the `Host` and `Origin` of each HTTP and WebSocket request. Set `remoteAccess` in the config for other hosts.
- An editor socket must send the session token from the editor page within 5 seconds; other sockets are closed.
- Messages are validated for size, depth and reserved keys (`__proto__`, `constructor`, `prototype`).
- All file paths are resolved to canonical paths inside the project. `.git`, `node_modules`, alternate path forms, dangling symlinks and hard links are refused.
- Browser messages between the editor and the app are accepted only from the expected window and origin, and only with a `glide:` type.
- Git finalize commits only editor-owned changes to files that were clean before (`git commit --only`).

### Fixed
- Class edits stay on the selected element.
- Edits that would remove dynamic attributes are refused.
- Text edits keep mixed children and expressions.
- Batch targets are resolved before source positions change.
- History restores that would overwrite external edits are refused.
- Vue edits keep bindings, and an edit to a missing node leaves the file unchanged.
- Uninstrumented runtime nodes are guarded; the properties panel is inactive for them.
- Cross-platform path traversal is blocked in `isSafeFilePath`.
- Bridge scripts: syntax errors, the drag threshold, text editing across text types, and layer tree icons and selection sync.

---

## [1.1.1] - 2026-09-24

### 🤖 AI Agent Skills Integration & CLI Installer

#### Added
- **Bundled AI Agent Skills (`dist/skills/`)**:
  - `skills/glide/SKILL.md`: Comprehensive master AI agent skill detailing the full Figma/v0 bidirectional architecture, In-Memory SceneGraph, surgical Tailwind token rewriter, cross-parent reparenting, and property-level LWW delta queue.
  - `skills/glide-component-segregator/SKILL.md`: Updated guide for AI agents to query `glide-components.json`, target elements, and coordinate with SceneGraph and LWW delta queue.
  - `skills/glide-setup/SKILL.md`: Zero-error setup and configuration guide for React, Vue, Svelte, Astro, and HTML.
- **Interactive CLI Skill Installer (`packages/cli/src/installer.ts`)**:
  - Detects AI environments: Antigravity IDE, Claude Code, Cursor, Windsurf, GitHub Copilot.
  - CLI flags: `--install-skills`, `install-skills`, `init`, `--yes`, `--no-skills`.
  - Prompts user in interactive TTY and automatically installs skills to `.agents/skills/` in unattended / AI agent runs.
  - Automatically generates `.cursor/rules/glide.mdc` when Cursor is detected.
- **Build Pipeline Skill Packaging (`scripts/build-single-package.js`)**:
  - Automatically bundles `skills/` into `dist/skills/` and synchronizes to `.agents/skills/` on every build.
  - Added `"skills"` to `package.json` `"files"` so npm tarball includes all skills.

---

## [1.1.0] - 2026-09-24

### 🚀 Major Architectural Milestone (Figma/v0 Architecture Engine)

This release implements a production-grade bidirectional AST and canvas architecture inspired by the Figma spatial rendering model and Vercel v0 generative engine frameworks.

#### Added
- **In-Memory SceneGraph Engine (`packages/overlay/src/scene-graph.ts`)**:
  - Replaces DOM-fragile `document.elementFromPoint` with a cached spatial bounding rect hierarchy.
  - O(log n) zoom-aware and transform-aware hit testing across overlapping, deep, or transformed elements.
  - Selective invalidation and tree patching on resize, scroll, or file modification.
- **Bidirectional Code-to-Canvas Synchronization (`packages/server/src/ws-server.ts`)**:
  - Chokidar watcher triggers AST re-parse on external source code modifications.
  - Extracts `{ id, line, col }` element coordinate maps without triggering full iframe refreshes.
  - Emits `scene_update` WebSocket events directly patching the overlay's active SceneGraph.
- **Surgical Tailwind CSS Token Rewriting (`packages/ast-writer/src/css.ts`)**:
  - `rewriteTailwindToken` and `rewriteClassNameToken` functions for precise token replacement in `className` props.
  - Intelligently manages utility prefixes (`bg-`, `text-`, `w-`, `h-`, `p-`, `m-`, `rounded-`, `border-`) including arbitrary values (e.g. `bg-[#123456]`).
  - Preserves surrounding utility classes without clobbering or formatting degradation.
- **Canvas Cross-Parent Reparenting (`packages/ast-writer/src/reorder.ts`, `packages/server/src/ws-server.ts`)**:
  - Drag-and-drop elements across different containers visually on canvas.
  - `reparent` WebSocket handler invokes `reorderJSXElement` with new target parent and index, rewriting AST child hierarchies.
- **Component Definition Resolution & Jump Navigation (`packages/core/src/resolve.ts`, `packages/overlay/src/editor-html.ts`)**:
  - `resolveComponentDefinition` traces JSX component instantiations through `import` declarations to their origin files.
  - Added jump buttons in the Properties panel and Layers tree to immediately open component definitions in IDE / editor.
  - WebSocket protocol handlers `resolve_component` and `open_component`.
- **Property-Level Delta Queue & LWW Conflict Resolution (`packages/server/src/delta-queue.ts`)**:
  - Property-level Last-Writer-Wins (LWW) conflict engine keyed by `(nodeId, propKey)`.
  - Independent clocks for distinct properties of the same element prevent clobbering during simultaneous edits.
  - Rejects stale writes (`STALE_PROPERTY_WRITE`) and manages optimistic pending ops queue with timeout expiration and `ACK_OP` receipts.

#### Testing & Quality
- Added 39 new unit and integration tests across SceneGraph, AST JSX parsing, Tailwind rewriting, component resolution, and property-level delta queue.
- Total test coverage: 29 test suites, 219 tests passing.

---

## [1.0.47] - 2026-09-12

### Fixed
- Fixed color picker eyedropper tool state restoration and Chromium freeze guarding.
- Fixed element resizing generation synchronization.

---

## [1.0.46] - 2026-07-25

### Added
- Multi-framework template write-back support for Vue SFC, Svelte, Astro, and HTML.
- Component Registry auto-indexing (`glide-components.json`).
