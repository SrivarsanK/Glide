<p align="center">
  <img src=".github/assets/docs/agents-banner.svg" alt="AGENTS.md. Build rules and map: commands, workspace layout, ground rules, and gotchas." width="100%">
</p>

<p align="center">
  <a href="README.md"><b>README</b></a>
  &nbsp;·&nbsp;
  <a href="#commands"><b>Commands</b></a>
  &nbsp;·&nbsp;
  <a href="#package-layout"><b>Packages</b></a>
  &nbsp;·&nbsp;
  <a href="#ground-rules"><b>Ground rules</b></a>
  &nbsp;·&nbsp;
  <a href="#unused-code"><b>Unused code</b></a>
  &nbsp;·&nbsp;
  <a href="#gotchas"><b>Gotchas</b></a>
</p>

<p align="center">
  <img src=".github/assets/docs/divider.svg" alt="" width="100%">
</p>

# Glide

Glide is a visual editor for the app you already run. You select an element on the live page and change it the way you would in a design tool, and Glide writes that change into the JSX, Vue, Svelte, Astro, or HTML that rendered it.

There is no design file and no export step. The source files are the design.

Commit discipline and the rule that internal planning stays out of this package are in [.agents/AGENTS.md](.agents/AGENTS.md). Setup, the package map, and pull requests are in [CONTRIBUTING.md](CONTRIBUTING.md). Vocabulary is in [GLOSSARY.md](GLOSSARY.md).

## Commands

Run these from the repository root. Build before `npm run typecheck`: workspace imports resolve through `packages/*/dist`. Tests resolve source through `vitest.config.ts`.

| Command | When |
| --- | --- |
| `npm test` | Every change. Vitest only loads `src/__tests__/**/*.test.ts`. |
| `npm run typecheck` | Every change, after a build. |
| `npm run build && npm run test:artifact` | After a change to `packages/overlay/src/editor/main.ts`, `editor-bundle.ts`, `editor-html.ts`, `editor-base-styles.ts`, `editor-markup.ts`, `overlay-svg.ts`, `color-popup.ts`, or `viewport-presets.ts` (checks the built `getEditorHTML()` script, JSON boot payload, and VM transport). Bridge script changes (`packages/core/src/bridge-script.ts`, `bridge-snap.ts`, `bridge-dom.ts`, `bridge-preview.ts`, `frame-queries.ts`, `static-freeze.ts`, `window-messages.ts`) are verified by `npm test` (`bridge.test.ts`, `bridge-snap.test.ts`, `window-messages.test.ts`). |
| `npm run test:consumer` | Packaged CLI and editor, in Chromium. |
| `npm run test:hosted` | Editor hosted by Vite, in Chromium. |
| `npm run test:freeze` | Design mode holds a settled page still, in Chromium. |
| `npm run verify:release` | Before a release. Build, knip, typecheck, tests, artifact, consumer, hosted, freeze, and strict docs check. |
| `npm run knip` | Unused files, exports, and dependencies. CI runs this after the build. |

A hand check uses a local app that is not part of this repository. Rebuild Glide first. An installed `glide-test-apps` package can be an older build. The commands above are the checks that live here.

<p align="center">
  <img src=".github/assets/docs/divider.svg" alt="" width="100%">
</p>

## Package layout

<p align="center">
  <img src=".github/assets/docs/packages.svg" alt="Package map. The cli and vite-plugin entry points import the server. The server imports ast-writer, the Vue, Svelte and Astro adapters, and the overlay editor page. vite-plugin also imports babel-plugin. Every package except babel-plugin imports core." width="100%">
</p>

| Location | Responsibility |
| --- | --- |
| `packages/core` | Shared types, config, discovery, tree, routes, theme/tokens, CSS animations, shapes, clipboard, MCP tool schemas, page bridge and static freeze |
| `packages/ast-writer` | JSX and TSX edits, class expressions, and edit scopes |
| `packages/adapters/{vue,svelte,astro}` | Template edits. The Astro adapter also edits HTML |
| `packages/overlay` | The editor page: artboards, Live Preview, Layers, Assets board, Design/Code tabs |
| `packages/server` | HTTP, WebSocket, transactions, multi-file history, assets, Git publish, source-map resolution, MCP |
| `packages/vite-plugin` | Stamping, bridge injection, and the hosted editor at `/__glide/` |
| `packages/babel-plugin` | JSX source-location stamping |
| `packages/cli` | The `glide` command, `install-skills`, and `mcp` stdio bridge |
| `src/index.ts` | Public exports |
| `src/__tests__/` | Every Vitest suite |
| `scripts/` | Build, typecheck, and acceptance checks |
| `skills/` | Bundled skills: `glide`, `glide-component-segregator`, `glide-setup` |

<p align="center">
  <img src=".github/assets/docs/divider.svg" alt="" width="100%">
</p>

## Ground rules

- The source file is the only record. Store no design or interaction data anywhere else. A feature reads itself back from the source. Workspace-only editor UI state stays strictly in editor `localStorage` and never writes to source (artboard positions/settings and Layers lock/hide flags are keyed per project; Live Preview width, writeback mode, and canvas comment prefs are global per editor origin).
- One writer. JSX goes through `transformJSXBatch` in `packages/ast-writer` (`mutateClass`, `mutateStyle`, or `mutateStructure`). Vue, Svelte, Astro, and HTML go through `transformTemplateBatch`. The server calls both through `openDocument` and `applyDocuments` in `packages/server/src/source-document.ts`, so a new file format goes there, with a page in `source-document.test.ts`. Inserts and edits of one kind produce the same code.
- Refuse what cannot be done exactly. Throw `CODE: message` (`UNSUPPORTED_OPERATION`, `INVALID_OPERATION`, `STALE_NODE`, and the rest) and leave the file unchanged.
- Static source only. Dynamic expressions and spreads are refused.
- A structural change runs in its own transaction.
- Follow the Style format. Auto means Tailwind when `theme.version !== null`, and inline styles otherwise. An element with one CSS Modules class has its rule as the default edit scope in Auto. CSS rules go through `writeClassRule` in `packages/core/src/css-rules.ts`, which changes one value and never adds a selector or an at-rule.
- Validate at trust boundaries. Allowlist attribute names, never write `javascript:` URLs, and never write event handlers from the editor. Declare a new editor message or field in `packages/core/src/protocol.ts` and parse it in `packages/server/src/ws-messages.ts`.
- Every new rule, parser, or branch gets a test in `src/__tests__/` that fails when the behavior breaks. For the editor's inline script, run the real code through `src/__tests__/editor-script.ts`; check layout in `scripts/consumer-acceptance.mjs`. Never assert on the text of `getEditorHTML()` or the bridge script: such a test passes while the feature is broken. `source-text-assertions.test.ts` holds the remaining ones, and its counts only go down.
- When behavior that agents rely on changes, update `skills/glide/SKILL.md` and the README feature table.

## Unused code

`npm run knip` is the check. The root workspace ignores these dependencies, and a new unused export still fails the run.

- `@babel/generator`, `@babel/traverse`, and `html-dom-parser` are dependencies of the published package. The private workspace that imports each one declares it too, and `scripts/build-single-package.js` leaves them external.
- `@vue/compiler-sfc` and `svelte` are devDependencies in this repository (for tests and local development) and are lazily resolved from the user's own project `node_modules` at runtime only when editing `.vue` or `.svelte` files.
- `lucide` and `@fontsource/inter` are devDependencies whose 6 static browser assets (`lucide.min.js` and 5 Inter `.woff2` files) are copied into `dist/assets/` at build time by `scripts/build-single-package.js` and served by `packages/server/src/editor-assets.ts` (with a dev-mode `node_modules` fallback).
- The `@srivarsank/*` imports in `src/index.ts` are private workspaces. The build bundles them into `dist/`, so they are not dependencies of the published package.

## Gotchas

- The editor's browser script lives in `packages/overlay/src/editor/main.ts` (standard ES imports; `npm run typecheck` checks the modules beside it under `strict`; `main.ts` is not strict yet, so its known type errors are counted and may only go down) and is bundled into an inline classic `<script>` by `packages/overlay/src/editor-bundle.ts` (`getEditorHTML()` passes per-request values and the session token through `<script id="__glide_boot__" type="application/json">`). Browser-only imports from core must come from `@srivarsank/core/browser`, and `packages/overlay/src/editor/**` stays excluded from `packages/overlay/tsconfig.json` so browser internals never enter published `dist/types/`.
- `packages/core/src/bridge-script.ts`, `packages/core/src/bridge-snap.ts`, `packages/core/src/bridge-dom.ts`, `packages/core/src/bridge-preview.ts`, `packages/core/src/frame-queries.ts`, `packages/core/src/static-freeze.ts`, and `packages/core/src/window-messages.ts` are injected as source text by `buildBridgeScript` (`packages/core/src/bridge.ts`). Each function serialized this way must stay self-contained: no imports and no references to outer module declarations.
- Write files with LF line endings.
- `defaultTailwindTheme()` has `version: null`, and its palette shade values are empty strings. Auto then writes inline styles. A test that expects Tailwind passes a versioned theme (see the "project format" test in `src/__tests__/transaction-structures.test.ts`).
- A new element gets its style object across several lines, and its attributes too when they are long. Assert with a regex or by element order, not an exact string.
- `test:consumer`, `test:hosted`, and `test:freeze` fail at browser launch until `npx playwright install chromium` fetches the build the pinned Playwright expects. Run it after every Playwright bump; CI does it on each run.
