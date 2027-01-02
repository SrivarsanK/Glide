<p align="center">
  <a href="https://www.glidesrc.com">
    <img src=".github/assets/docs/hero.svg" alt="Glide. Edit live pages. Ship real source. Frozen artboards, Live Preview, atomic AST diffs, and 18 MCP tools on top of your running Vite or Next.js app." width="100%">
  </a>
</p>

<p align="center">
  <b>Visual editor for the app you already run — stop making mockups.</b><br>
  Select any element on your running page, edit visually like a design tool, and write surgical AST diffs straight back to JSX, Vue, Svelte, Astro, or HTML.
</p>

<p align="center">
  <a href="https://www.glidesrc.com"><img alt="Glide website" src="https://img.shields.io/badge/website-glidesrc.com-F5F6F8?style=for-the-badge&labelColor=0E0F12"></a>
  <a href="https://www.npmjs.com/package/@srivarsank/glide"><img alt="npm version" src="https://img.shields.io/npm/v/@srivarsank/glide?style=for-the-badge&label=npm&logo=npm&logoColor=F5F6F8&labelColor=0E0F12&color=272930"></a>
  <a href="https://github.com/SrivarsanK/Glide/stargazers"><img alt="GitHub stars" src="https://img.shields.io/github/stars/SrivarsanK/Glide?style=for-the-badge&label=stars&logo=github&logoColor=F5F6F8&labelColor=0E0F12&color=272930"></a>
  <a href="https://discord.gg/xZeCUKAk8X"><img alt="Join Glide Discord" src="https://img.shields.io/badge/discord-join-5865F2?style=for-the-badge&logo=discord&logoColor=F5F6F8&labelColor=0E0F12"></a>
  <a href="https://github.com/SrivarsanK/Glide/actions/workflows/ci.yml"><img alt="CI status" src="https://img.shields.io/github/actions/workflow/status/SrivarsanK/Glide/ci.yml?branch=main&style=for-the-badge&label=ci&logo=githubactions&logoColor=F5F6F8&labelColor=0E0F12&color=272930"></a>
  <img alt="Node.js 22.22 or later" src="https://img.shields.io/badge/node-%E2%89%A5%2022.22-272930?style=for-the-badge&logo=nodedotjs&logoColor=F5F6F8&labelColor=0E0F12">
  <a href="LICENSE"><img alt="Apache 2.0 license" src="https://img.shields.io/badge/license-Apache%202.0-272930?style=for-the-badge&labelColor=0E0F12"></a>
  <a href="https://buymeacoffee.com/srivarsank"><img alt="Buy Me a Coffee" src="https://img.shields.io/badge/support-buy%20me%20a%20coffee-FFDD00?style=for-the-badge&logo=buymeacoffee&logoColor=0E0F12&labelColor=0E0F12"></a>
</p>

<p align="center">
  <a href="#quick-start"><img src=".github/assets/brand/stack/react.svg" width="84" height="58" alt="React"></a><a href="#nextjs-and-other-dev-servers"><img src=".github/assets/brand/stack/nextjs.svg" width="84" height="58" alt="Next.js"></a><a href="#quick-start"><img src=".github/assets/brand/stack/vue.svg" width="84" height="58" alt="Vue"></a><a href="#quick-start"><img src=".github/assets/brand/stack/svelte.svg" width="84" height="58" alt="Svelte"></a><a href="#quick-start"><img src=".github/assets/brand/stack/astro.svg" width="84" height="58" alt="Astro"></a><a href="#quick-start"><img src=".github/assets/brand/stack/html.svg" width="84" height="58" alt="HTML"></a><a href="#edits-you-can-review"><img src=".github/assets/brand/stack/tailwind.svg" width="84" height="58" alt="Tailwind CSS"></a><a href="#quick-start"><img src=".github/assets/brand/stack/vite.svg" width="84" height="58" alt="Vite"></a>
</p>

<p align="center">
  <a href="https://www.glidesrc.com"><b>Website</b></a>
  &nbsp;·&nbsp;
  <a href="docs/README.md"><b>Docs</b></a>
  &nbsp;·&nbsp;
  <a href="#quick-start"><b>Quick start</b></a>
  &nbsp;·&nbsp;
  <a href="#workspace-tour"><b>Workspace tour</b></a>
  &nbsp;·&nbsp;
  <a href="#how-it-works"><b>How it works</b></a>
  &nbsp;·&nbsp;
  <a href="#edits-you-can-review"><b>Safe edits</b></a>
  &nbsp;·&nbsp;
  <a href="#mcp-server"><b>MCP &amp; Skills</b></a>
  &nbsp;·&nbsp;
  <a href="https://github.com/SrivarsanK/Glide/discussions"><b>Discussions</b></a>
  &nbsp;·&nbsp;
  <a href="https://discord.gg/xZeCUKAk8X"><b>Discord</b></a>
  &nbsp;·&nbsp;
  <a href="CONTRIBUTING.md"><b>Contributing</b></a>
  &nbsp;·&nbsp;
  <a href="https://buymeacoffee.com/srivarsank"><b>Support</b></a>
</p>

<br>

> Doc version: Glide 3.2.1 · Checked 2026-12-23 · [Out of date? Report it](https://github.com/SrivarsanK/Glide/issues/new?template=doc_update.yml)

Click any element on your running app, change colors, spacing, layout, or text like a design tool, and save the exact change straight back into your code file. There is no separate design file to sync and no export step. **Your source files are the design.**

<p align="center">
  <a href="https://www.youtube.com/watch?v=itpLGY9rQKU"><img src=".github/assets/docs/demo-video.png" alt="Watch the Glide demo on YouTube (2 minutes 22 seconds). Shows the Hybrid Studio editor with its 40px topbar, 42px 8-bit icon rail, Design, Code, and Tokens tabs, 13-tool bar, and WATCH AST diff drawer beside src/App.tsx with text-brand-500 highlighted as SAVED TO DISK." width="100%"></a>
  <br>
  <sub><a href="https://www.youtube.com/watch?v=itpLGY9rQKU"><img src=".github/assets/brand/tiles/youtube.svg" width="11" height="11" alt="YouTube"></a>&nbsp;&nbsp;<a href="https://www.youtube.com/watch?v=itpLGY9rQKU"><b>Watch the 2-minute walkthrough:</b> install Glide, edit the live page, and watch each diff land in source.</a></sub>
</p>

<p align="center">
  <img src=".github/assets/docs/divider.svg" alt="" width="100%">
</p>

<a id="quick-start"></a>

## <img src=".github/assets/brand/tiles/spark.svg" width="20" height="20" alt=""> Quick start

<p>
  <img src=".github/assets/brand/bubbles/one-click.svg" height="20" alt="1 Click">
  &nbsp;
  Works with <b>Vite 5+</b> (React, Vue 3.5+, Svelte 5, Astro, and plain HTML) and <a href="#nextjs-and-other-dev-servers">Next.js dev servers</a>. Requires <b>Node.js 22.22 or later</b> (check with <code>node -v</code>).
</p>

<p align="center">
  <img src=".github/assets/docs/install-modes.svg" alt="Three ways to run Glide: hosted at /__glide/ inside Vite or Astro, standalone CLI proxy on port 7777, or plugin-free Next.js dev server attachment via React owner stacks." width="100%">
</p>

### Vite and Astro (React, Vue, Svelte, Astro, plain HTML)

**1. Run automatic setup inside your project folder.**

```bash
npx @srivarsank/glide setup
```

This command detects your framework and package manager, installs `@srivarsank/glide` as a dev dependency if missing, adds `glideSourceStamping()` to your `vite.config.*` or `astro.config.*` without reformatting it, and ignores `glide-components.json` in `.gitignore`. Run `npx @srivarsank/glide setup --dry-run` first to preview every change before writing anything.

**2. Start your dev server and open Glide.**

```bash
npm run dev
```

Your terminal prints the Glide link right under `Local:` (for example `http://localhost:5173/__glide/` on Vite, or `http://localhost:4321/__glide/` on Astro). Open that link in your browser, or press `g` then `Enter` in Vite's terminal.

**3. Make your first edit.**

Click any heading, card, or button on the canvas and change a property in the right panel. By default, Glide starts in **Staged** mode so you can review edits in the bottom bar and click **Apply Changes** to save them to disk. Switch the topbar toggle to **Instant** to save each change right away.

> [!TIP]
> Seeing warnings from `npm install` or package conflicts? See [Install warnings and conflicts](docs/INSTALL.md#install-warnings-and-conflicts) for a plain-English checklist. Glide itself ships with zero install scripts and zero runtime vulnerabilities.

<details>
<summary><b>Prefer to edit your Vite or Astro config by hand?</b></summary>

<br>

1. Install Glide:
   ```bash
   npm install -D @srivarsank/glide
   ```
2. Add `glideSourceStamping()` to your existing config file (it is a complete no-op in production builds).
3. Add `glide-components.json` to `.gitignore`.

**React** (`vite.config.ts`)

```ts
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { glideSourceStamping } from '@srivarsank/glide/vite-plugin';

export default defineConfig({
  plugins: [react(), glideSourceStamping()],
});
```

**Vue 3.5+** (`vite.config.ts`)

```ts
import { defineConfig } from 'vite';
import vue from '@vitejs/plugin-vue';
import { glideSourceStamping } from '@srivarsank/glide/vite-plugin';

export default defineConfig({
  plugins: [vue(), glideSourceStamping()],
});
```

**Svelte 5 / SvelteKit** (`vite.config.ts`)

```ts
import { defineConfig } from 'vite';
import { svelte } from '@sveltejs/vite-plugin-svelte'; // use sveltekit() from '@sveltejs/kit/vite' in SvelteKit
import { glideSourceStamping } from '@srivarsank/glide/vite-plugin';

export default defineConfig({
  plugins: [svelte(), glideSourceStamping()],
});
```

**Astro** (`astro.config.mjs`)

```js
import { defineConfig } from 'astro/config';
import { glideSourceStamping } from '@srivarsank/glide/vite-plugin';

export default defineConfig({
  vite: {
    plugins: [glideSourceStamping()],
  },
});
```

**Plain HTML** (`vite.config.ts`, no framework plugin needed)

```ts
import { defineConfig } from 'vite';
import { glideSourceStamping } from '@srivarsank/glide/vite-plugin';

export default defineConfig({
  plugins: [glideSourceStamping()],
});
```

</details>

<details>
<summary><b>Run the editor as a separate command instead (port 7777)</b></summary>

<br>

Start your app in Terminal 1, then start Glide in Terminal 2 and open `http://localhost:7777`. Without a port number, Glide looks for your running dev server automatically.

```bash
npx @srivarsank/glide              # auto-detects common dev server ports
npx @srivarsank/glide 5173         # explicit target port
npx @srivarsank/glide -p 7778 5173 # custom editor port and target port
```

Keep `glideSourceStamping()` in your Vite config so elements stay editable. Pass `glideSourceStamping({ editor: false })` if you want to disable `/__glide/` and only use port `7777`. Other settings live in `glide.config.json`; see the [installation guide](docs/INSTALL.md).

</details>

<details>
<summary><b>Install from GitHub Packages</b></summary>

<br>

1. Map the scope in your `.npmrc`:
   ```ini
   @srivarsank:registry=https://npm.pkg.github.com
   ```
2. Sign in with a personal access token:
   ```bash
   npm login --registry=https://npm.pkg.github.com
   ```
3. Run `npm install -D @srivarsank/glide` and `npx @srivarsank/glide setup`.

</details>

> [!NOTE]
> When you open `http://localhost:5173/__glide/`, Glide redirects the browser tab to `http://127.0.0.1:5173/__glide/` while your app loads on `localhost`. This keeps scripts inside your app isolated from the editor for security.

### Next.js and other dev servers

Next.js needs no plugin and no changes to `next.config.*`. Run your app in Terminal 1, then attach Glide in Terminal 2:

```bash
# Terminal 1
npm run dev

# Terminal 2 (same project folder)
npx @srivarsank/glide 3000
```

Open `http://localhost:7777` in your browser. Optional: run `npx @srivarsank/glide setup` once to add `glide-components.json` to `.gitignore`.

In Next.js, Glide reads React's dev-mode source maps, so it works only with `next dev` (not production builds). Click concrete HTML tags inside your components rather than component tags like `<Card />`, which stay read-only. Vue, Svelte, and Astro still require `glideSourceStamping()` in their Vite or Astro config.

<p align="center">
  <img src=".github/assets/docs/divider.svg" alt="" width="100%">
</p>

<a id="workspace-tour"></a>

## <img src=".github/assets/brand/tiles/target.svg" width="20" height="20" alt=""> Workspace tour

<p>
  <img src=".github/assets/brand/bubbles/live.svg" height="20" alt="Live">
  &nbsp;
  Four real editor workflows captured straight from the running v3.1 Hybrid Studio (click any card for full resolution):
</p>

<table>
  <tr>
    <td width="50%" valign="top">
      <a href=".github/assets/docs/story-01-live-preview.png"><img src=".github/assets/docs/story-01-live-preview.png" alt="Frozen Hero.tsx artboard beside the unfrozen Live Preview side panel in Glide Hybrid Studio, with the 40px topbar, 42px 8-bit icon rail, and Design, Code, and Tokens inspector." width="100%"></a>
      <br>
      <b>01 · Frozen Artboards &amp; Live Preview</b><br>
      <sub>Design mode holds settled pages still for deterministic selection; the separate Live Preview panel (Reload or Pop out) runs real hover, scroll, and animations side by side.</sub>
    </td>
    <td width="50%" valign="top">
      <a href=".github/assets/docs/story-02-breakpoints.png"><img src=".github/assets/docs/story-02-breakpoints.png" alt="Desktop 1440px Hero.tsx artboard synced beside base, sm, and md breakpoint mirrors in Glide Hybrid Studio, with artboard-grouped Layers and Design, Code, and Tokens inspector." width="100%"></a>
      <br>
      <b>02 · Synced Responsive Breakpoints</b><br>
      <sub>Inspect Desktop 1440px alongside <code>base</code>, <code>sm</code>, and <code>md</code> mirrors; write exact responsive Tailwind prefixes without breaking desktop.</sub>
    </td>
  </tr>
  <tr>
    <td width="50%" valign="top">
      <a href=".github/assets/docs/story-03-code-assets.png"><img src=".github/assets/docs/story-03-code-assets.png" alt="Assets Board showing a live Used in 1 badge on fernway-mark.svg alongside the read-only Code inspector tab highlighting src/Hero.tsx lines 32 to 34 in Glide Hybrid Studio." width="100%"></a>
      <br>
      <b>03 · Assets Board &amp; Live AST Code Tab</b><br>
      <sub>Browse project media with live <code>Used in</code> counts, drag SVGs straight to canvas, and jump directly to the selected source span in the Code tab.</sub>
    </td>
    <td width="50%" valign="top">
      <a href=".github/assets/docs/story-04-stage-ship.png"><img src=".github/assets/docs/story-04-stage-ship.png" alt="Staged edits bar, Tokens inspector tab for Tailwind @theme and CSS variables, 13-tool bar with AST DIFF toggle, and live WATCH AST diff drawer in Glide Hybrid Studio." width="100%"></a>
      <br>
      <b>04 · Stage, Tokens Tab &amp; WATCH AST Diff</b><br>
      <sub>Edit Tailwind/CSS theme tokens in the Tokens tab, batch edits in Staged mode with Before/After preview, inspect live diffs in the WATCH AST drawer, and commit or open a PR from Git Branch mode.</sub>
    </td>
  </tr>
</table>

<p align="center">
  <img src=".github/assets/docs/editor-guide.png" alt="A labelled 17-callout map of the Glide Hybrid Studio v3.1 editor. Top bar (40px): Brand and Git branch popover (01), Dev Target port, URL, and reload popover (02), Route switcher, 55-preset Figma frame picker, and Breakpoints toggle (03), Canvas Guides popover for 8px grid, rulers, snap, and Git branch mode (04), Instant or Staged writeback pill and Live Preview toggle (05), and -/+ / Fit zoom, Move to canvas detach, and Carbon Obsidian Dark or Daylight Ash Light theme toggle (06). Left: 42px 8-bit icon rail with 24x24 pixel-stepped SVGs for Layers, Pages, Assets, History, MCP Hub, and Code (07), Search filter and Boards (08), and artboard-grouped Layer Tree with 1px guides and Lock/Hide (09). Right: Design, Code, and Tokens inspector tabs (10), Edit Target breakpoint, state, format, and scope selectors (11), Authored props, Align, and Layout Size (12), and Type, Fill, Stroke, Effects, CSS Animations, and SVG/PNG/PDF Export (13). Bottom: live canvas selection on frozen artboard (14), floating 13-tool bar with SVG shapes, Pen, and AST DIFF dock toggle (15), collapsible WATCH AST live disk diff drawer with Undo and Copy (16), and footer status bar with Release Changelog modal and multi-release npm Updater (17)." width="100%">
  <br>
  <sub>Full annotated map of the Glide Hybrid Studio v3.1 workspace — open full size for all 17 callouts. Keyboard shortcuts are below under <a href="#features">Features</a>.</sub>
</p>

<p align="center">
  <img src=".github/assets/docs/divider.svg" alt="" width="100%">
</p>

<a id="how-it-works"></a>

## <img src=".github/assets/brand/tiles/glide.svg" width="20" height="20" alt=""> How it works

<p align="center">
  <img src=".github/assets/docs/edit-loop.svg" alt="The edit loop. Vite stamps your source files and serves a live preview to the Glide editor. The editor sends each edit as a transaction to the Glide server, which writes it atomically back to the source file." width="100%">
  <br>
  <sub>FIG. 1 — Source files stay the single source of truth; code edits and canvas edits share the same loop.</sub>
</p>

1. **Map.** In development, the Vite plugin tags each element with its file, line, and column. Nothing is added to production builds.
2. **Edit.** You select elements on your running app inside Glide and adjust spacing, colors, text, or layout.
3. **Save.** Glide checks that the file has not changed out from under you, updates only the exact text you edited, and lets your dev server hot-reload the page.

Edits you make in VS Code or another editor update Glide automatically too, so code and canvas stay in sync.

### What Glide can save

| File type | Class, inline style, text, attributes (links, popovers), retag, drag &amp; resize | Structural edits (insert, delete, move, group) |
| --- | :---: | :---: |
| **JSX / TSX** | Yes | Yes (full suite) |
| **Vue, Svelte, Astro** | Yes | Insert, delete, move |
| **HTML** | Yes, in projects with no UI framework | Insert, delete, move |

Glide refuses any edit it cannot make safely (such as a dynamic `:class` binding or `{...spread}`), returns a clear reason, and leaves the file untouched. In Vue, Svelte, Astro and HTML, `group`, `ungroup`, `arrange`, `duplicate`, `paste`, `extract_component`, `insert_markup`, the pasteboard (`detach`/`attach`), Asset board new-image insertion, and system clipboard paste stay JSX-only, and moves into or out of a loop or slot are refused.

<p align="center">
  <img src=".github/assets/docs/divider.svg" alt="" width="100%">
</p>

<a id="edits-you-can-review"></a>

## <img src=".github/assets/brand/tiles/shield.svg" width="20" height="20" alt=""> Edits you can review

<p>
  <img src=".github/assets/brand/bubbles/zero-reformats.svg" height="20" alt="0 Reformats">
  &nbsp;
  <img src=".github/assets/brand/bubbles/atomic-rename.svg" height="20" alt="Atomic Rename">
</p>

<p align="center">
  <img src=".github/assets/docs/one-diff.svg" alt="Setting a button's fill to #38BDF8 in the properties panel changes only bg-slate-800 to bg-sky-400 in Button.tsx. The padding classes, the hover variant and the comment stay as written." width="100%">
  <br>
  <sub>FIG. 2 — Surgical source splicing replaces only the changed token, preserving comments, quotes, and Tailwind variants.</sub>
</p>

Glide changes the text of the edit and nothing else. Formatting, comments and quotes stay as you wrote them. With Tailwind, it replaces only the classes for the property you changed, preserves responsive and state variants (`md:`, `hover:`), and writes values that match your theme as theme tokens.

<p align="center">
  <img src=".github/assets/docs/write-path.svg" alt="The write path. A transaction must come from a trusted request, find its element unchanged, and be an edit Glide can make exactly. If any check fails, the edit is refused with a code such as STALE_DIGEST and the file is left as it was. If all pass, Glide writes every file through a temp file and a rename." width="100%">
  <br>
  <sub>FIG. 3 — Every write passes origin/token trust, SHA-256 digest, and exact-edit checks before atomic temp-and-rename commit.</sub>
</p>

- **Exact targeting.** Elements resolve by file, line and column. JSX elements also carry a content hash so stale targets are refused (`STALE_NODE`). In Next.js dev servers, React owner stacks are traced through dev source maps and verified against the opening `<` before writing (`UNMAPPED_SOURCE`).
- **Works alongside your code editor and agents.** Every transaction carries a SHA-256 digest of each file it touches. When a file changed since, Glide finds where the element went and saves there, so moving or changing other code does not cost you a selection or staged edits. If the element itself was changed or removed, the edit is refused and nothing is written (`CONFLICT`, `STALE_NODE`, or `STALE_DIGEST` when the version is more than 100 saves old).
- **All or nothing.** Multi-file transactions (such as writing CSS `@keyframes` alongside a component class) write through temp files and renames and undo together.
- **Class expressions &amp; edit scopes.** In JSX, Glide edits classes inside `cn(...)`, `clsx(...)`, `cva(...)` and template literals, lets you choose a component definition, single usage, local or cross-file `cva` variant, or explicit opt-in shared `cva` base scope (updating all project users while keeping `node_modules` and out-of-root definitions read-only), and refuses edits that a condition would override.
- **Instant or staged.** Write immediately or batch edits in Staged mode, preview Before/After, and apply in one transaction.
- **Layout-safe drag and resize.** Drag/resize changes write layout styles cleanly (normal-flow elements receive `position: relative` so flex and grid layouts stay intact).
- **Local only.** The server listens on `127.0.0.1`, verifies `Host`, `Origin`, and session-token handshakes, anchors artboards to the page origin, and never trusts Live Preview frames. See [SECURITY.md](SECURITY.md).

<p align="center">
  <img src=".github/assets/docs/divider.svg" alt="" width="100%">
</p>

<a id="features"></a>

## <img src=".github/assets/brand/tiles/splice.svg" width="20" height="20" alt=""> Features

- **Hybrid Studio shell, Themes &amp; WATCH AST.** A `40px` single-row topbar (file &amp; Git branch popover, `Dev Target` port/URL/reload popover, route switcher, `55`-preset Figma frame picker, Guides popover, `Instant | Staged`, `Live`, `- / + / Fit` zoom, and **Carbon Obsidian Dark** / **Daylight Ash Light** theme toggle) pairs with a `42px` 8-bit icon rail (`24×24` pixel-stepped SVGs for Layers, Pages, Assets, History, MCP Hub, and Code) and a collapsible **WATCH AST** live disk diff drawer (`D`) with `Undo` and `Copy`.
- **Frozen artboards, separate Live Preview.** In Design mode, settled artboards finish finite entrance animations visible (`opacity: 1`) while loops, scroll-driven effects, media and repeating timers pause and Vite HMR stays live. Open **Live Preview** (side panel or pop-out) anytime to test real motion, parallax, and clicks.
- **Multi-artboard routes and breakpoints.** Arrange route artboards and breakpoint mirrors side by side with per-artboard width, height (fixed or fit-content) and color scheme; canvas layout, editor theme, and Layers lock/hide flags live strictly in per-project or per-origin editor `localStorage` and never write to source.
- **Design / Code / Tokens, Assets &amp; Animations.** Inspect selected source spans (`Ctrl Alt C`), browse/upload/drop project media (`Ctrl Alt A`), author `enter`, `in-view` (`@supports (animation-timeline: view())`) and `loop` CSS animations with `prefers-reduced-motion` (JS animations stay read-only), tweak shadows/blurs/strokes, edit Tailwind v3/v4 and CSS-variable theme tokens in the **Tokens** tab, draw inline SVG shapes or Pen paths, copy/paste via system clipboard (JSX), and commit, push, or open a PR from Branch mode.

<table>
<tr>
<th align="left" width="33%"><img src=".github/assets/brand/tiles/target.svg" width="14" height="14" alt=""> &nbsp;On the canvas</th>
<th align="left" width="33%"><img src=".github/assets/brand/tiles/splice.svg" width="14" height="14" alt=""> &nbsp;In your source</th>
<th align="left" width="33%"><img src=".github/assets/brand/tiles/spark.svg" width="14" height="14" alt=""> &nbsp;Around your workflow</th>
</tr>
<tr>
<td valign="top">

- `40px` Hybrid Studio topbar with `55` Figma frame presets, `-`/`+`/`Fit` zoom, Guides popover, and Light/Dark theme toggle
- `42px` 8-bit icon rail (`24×24` pixel-stepped SVGs) for Layers, Pages, Assets, History, MCP Hub, Code, and Shortcuts
- Static frozen artboards for routes and breakpoints with snapping, sizing, and per-artboard color scheme
- Separate Live Preview panel and pop-out window where animations, parallax, scrolling and clicks run live
- Artboard-grouped Layers panel (`1px` guides) with workspace-only Lock, canvas-only Hide and `Ctrl/Cmd+click` select-behind
- Properties for size, layout, spacing, type, fill, borders, effects (shadows, blurs, rotation, inside/outside strokes) and CSS animations (Play replay)
- Color picker with 16 presets, hex input and eyedropper
- Frame, rectangle, ellipse, line, arrow, polygon, star, pen and text tools plus `AST DIFF` dock toggle
- Collapsible `WATCH AST` live diff drawer (`D`) with `Undo` and `Copy`
- Asset board (`Ctrl Alt A`) to browse, upload, insert and drop project media
- `Design`, read-only `Code` (`Ctrl Alt C`, with TSX, Vue, Svelte, Astro, HTML, CSS, JSON/JSONC, YAML, TOML, and MDX highlighting), and `Tokens` inspector tabs
- Pasteboard: drag an element off-page to keep it in JSX source without rendering

</td>
<td valign="top">

- Class, inline style, text and layout edits across five file types
- Surgical Tailwind rewriting per property, with breakpoint (`sm`–`2xl`) and state (`hover`, `focus`, etc.) targets
- Style format: Auto, Tailwind or Inline
- CSS Modules in JSX: a style edit changes the rule of `styles.card` in its `.module.css` file, and the picker says how many elements have the class
- `cn`, `clsx`, `cva` and template-literal classes
- Edit scopes for components, local or imported `cva` variants, and explicit opt-in shared `cva` bases (updating all project users)
- Insert, delete, move, group and reparent in JSX
- System clipboard copy/paste for JSX, images, SVG, sanitized HTML and plain text (JSX only)
- CSS keyframe animations in Tailwind v4 (`@theme`), Tailwind v3 (`tailwind.config`) and plain CSS with `prefers-reduced-motion`
- Theme tokens &amp; fonts editor for Tailwind v3/v4 (including `oklch`, `oklab`, `lab`, `lch`, `hwb`, and `color(srgb | srgb-linear | display-p3)`) and CSS variables in the `Tokens` tab
- Jump from component usage to its definition

</td>
<td valign="top">

- Instant writes or Staged batches with Before/After preview
- Undo and redo take back your own changes and keep what an agent or another program saved since
- Saves by other programs are listed in History as `Edited outside Glide`
- History panel that undoes or redoes any single change, or goes back to an earlier point
- Code-to-canvas HMR sync without page reload
- Branch mode for editing, committing, pushing and opening GitHub PRs
- Live `MCP Agent Hub` activity drawer in the left icon rail
- Footer `Release Changelog` modal (`All`/`Added`/`Fixed`/`Breaking`) and multi-release npm `Updater`
- Comments, element-pinned agent requests, reactions, and PNG, JPG, SVG, or PDF export
- Component registry (`glide-components.json`), 3 bundled skills, and an 18-tool MCP server for AI agents

</td>
</tr>
</table>

> [!TIP]
> On some Chromium builds the native eyedropper does not dismiss cleanly—type a hex value or pick one of the 16 presets instead.

<details>
<summary><b>Keyboard shortcuts</b></summary>

<br>

`Ctrl` is `⌘` on macOS.

| Tools | | Editing | | View | |
|---|---|---|---|---|---|
| `V` | Select | `Ctrl Z` | Undo | `Ctrl 0` / `Shift 1` / `2` | Fit frame / selection |
| `H` | Hand | `Ctrl Shift Z` or `Ctrl Y` | Redo | `Ctrl 1` | Zoom to 100% |
| `F` or `A` | Frame | `Ctrl C` / `Ctrl V` | Copy / paste | `Ctrl + scroll` | Zoom at pointer |
| `R` | Rectangle | `Ctrl D` | Duplicate | `Space + drag` | Pan canvas |
| `O` | Ellipse | `Delete` or `Backspace` | Delete | `[` / `]` | Toggle left / right panel |
| `T` | Text | `Ctrl G` / `Ctrl Shift G` | Group / ungroup | `\` | Toggle both panels |
| `L` / `Shift L` | Line / Arrow | `]` / `[` | Bring to front / send to back | `D` | Toggle WATCH AST diff drawer |
| `P` (`Enter` finishes) | Pen (straight path) | `Ctrl ]` / `Ctrl [` | Forward / backward | `Shift G` / `Ctrl ;` | Toggle grid / rulers |
| `C` | Comment | Arrow keys | Nudge 1 px (`Shift`: 10 px) | `Ctrl Alt H` / `A` / `C` | History / Assets / Code |
| `E` | Reactions (`1` to `8`) | `Ctrl+click` | Select behind stacked layers | `Ctrl E` / `?` / `Esc` | Export / Shortcuts / Cancel |

With an element selected, `[` and `]` arrange it; with nothing selected, they toggle panels.

</details>

<p align="center">
  <img src=".github/assets/docs/divider.svg" alt="" width="100%">
</p>

<a id="ai-agent-skills"></a>

## <img src=".github/assets/brand/tiles/mcp.svg" width="20" height="20" alt=""> AI agent skills

<p>
  <img src=".github/assets/brand/bubbles/mcp-ready.svg" height="20" alt="MCP Ready">
  &nbsp;
  Bundled coding-agent skills, live component index, and an 18-tool stdio MCP server whose edits show up in History, where you can undo each one.
</p>

<p align="center">
  <img src=".github/assets/docs/mcp-agents.svg" alt="Glide MCP server and agent skills. Claude Code, Cursor, VS Code, and Codex connect via glide mcp over stdio and read the three bundled skills and glide-components.json registry, sharing Glide's 18-tool local server, atomic transactions, and canvas undo stack." width="100%">
  <br>
  <sub>FIG. 4 — Bundled skills, live component index, and 18 MCP tools write through the same atomic server and undo history.</sub>
</p>

Glide ships three skills that teach AI coding agents to work cleanly alongside the visual canvas, plus an 18-tool local MCP server. Wire both in one step during setup:

```bash
npx @srivarsank/glide setup --with-ai
```

Or install only the skills from your project root:

```bash
npx @srivarsank/glide install-skills
```

This copies the skills into `.agents/skills/` (and `.claude/skills/` if `.claude` or `CLAUDE.md` is present; Cursor also gets `.cursor/rules/glide.mdc`). Pass `--agent claude`, `--agent agents`, or `--agent all` to choose explicitly, and add `--dry-run` or `--json` to preview or script installs.

| Skill | Teaches the agent to |
| --- | --- |
| `glide` | Find elements, edit source so the canvas keeps working, and diagnose refused edits |
| `glide-component-segregator` | Locate components, root nodes, and CSS modules via `glide-components.json` |
| `glide-setup` | Install, configure, and troubleshoot Glide in Vite, Astro, and Next.js apps |

### MCP server

Glide includes a local stdio MCP server (`npx -y @srivarsank/glide mcp`) with **18 tools** so coding agents can read the active canvas selection, capture resting-state screenshots, inspect computed layout, resolve element-pinned requests, and apply edits through the same transaction server and undo stack.

Register it for Claude Code (`.mcp.json`), Cursor (`.cursor/mcp.json`), and VS Code (`.vscode/mcp.json`) from your project root:

```bash
npx @srivarsank/glide mcp install --agent all
```

For Codex CLI:

```bash
codex mcp add glide -- npx -y @srivarsank/glide mcp
```

While Glide is not running, the stdio bridge still answers `initialize` and `tools/list` so agents boot cleanly. Run `npx @srivarsank/glide mcp status` (or `--json`) from your project root to inspect agent configs and live server reachability without writing files.

Glide is listed in the Official MCP Registry as `io.github.SrivarsanK/glide` (manifest in [`server.json`](server.json)).

[![Glide MCP server](https://glama.ai/mcp/servers/SrivarsanK/Glide/badges/score.svg)](https://glama.ai/mcp/servers/SrivarsanK/Glide)

Browse all 18 tools, check the quality score, or test Glide online with [MCP Inspector](https://glama.ai/mcp/inspector) on the [Glama MCP server listing](https://glama.ai/mcp/servers/SrivarsanK/Glide).

<details>
<summary><b>All 18 MCP tools</b></summary>

<br>

| Tool | Purpose |
| --- | --- |
| `get_project_info` | Framework, Tailwind version, entry file and discovered routes |
| `get_guide` | Conventions that keep source editable from the Glide canvas |
| `get_selection` | Currently selected canvas elements with source references and computed styles |
| `capture_screenshot` | PNG of one element or the visible viewport (long side capped at 1568 px) |
| `inspect_element` | Tag, classes, page box, computed styles and child count of one element |
| `get_requests` | Open user requests pinned to canvas elements (including `detached` and `changed` flags) |
| `resolve_request` | Mark a pinned request done with a one-line note shown on its pin |
| `get_tree` | Element tree of one source file with source references |
| `get_source` | Exact source (JSX, Vue, Svelte, Astro, HTML) and SHA-256 file digest |
| `update_styles` | Write Tailwind classes or inline styles for camelCase CSS properties, with optional `breakpoint` and `state` |
| `set_text` | Replace the literal text of an element |
| `set_attribute` | Add, change or remove an allowlisted HTML attribute (`href`, `target`, `rel`, `id`, `popover*`, `aria-*`, etc.) |
| `retag` | Change an HTML tag name and optionally set attributes in the same edit |
| `insert_markup` | Insert static JSX markup inside an element, before/after a sibling or last |
| `duplicate_element` | Duplicate an element right after itself |
| `move_element` | Move an element into a parent in the same file, before/after a sibling or last |
| `extract_component` | Extract an element into a new PascalCase component function in the same file |
| `delete_element` | Delete an element and its children from source |

</details>

<details>
<summary><b>The component registry, <code>glide-components.json</code></b></summary>

<br>

When Glide starts, it indexes every component in your project into `glide-components.json` and updates it within 300 ms when components change, so agents find targets directly without crawling the file tree.

```json
{
  "projectRoot": "/path/to/your-app",
  "generatedAt": "2026-12-08T12:00:00.000Z",
  "framework": "react",
  "buckets": [
    {
      "name": "Card",
      "file": "/path/to/your-app/src/components/Card.tsx",
      "exportType": "named",
      "line": 12,
      "column": 0,
      "elements": [
        { "id": "/path/to/your-app/src/components/Card.tsx:13:4", "tagName": "div", "line": 13, "column": 4, "isRoot": true, "classNames": ["card"] },
        { "id": "/path/to/your-app/src/components/Card.tsx:14:6", "tagName": "h2", "line": 14, "column": 6, "isRoot": false, "classNames": [] }
      ],
      "cssFiles": ["/path/to/your-app/src/components/Card.module.css"]
    }
  ]
}
```

Add `glide-components.json` to your `.gitignore`:

```gitignore
glide-components.json
```

</details>

<p align="center">
  <img src=".github/assets/docs/divider.svg" alt="" width="100%">
</p>

<a id="contributing"></a>

## <img src=".github/assets/brand/tiles/braces.svg" width="20" height="20" alt=""> Contributing &amp; Documentation

Contributions are welcome. Start with [CONTRIBUTING.md](CONTRIBUTING.md) for checkout setup, the package dependency graph, verification checks, and PR rules.

- **[Glide Discord](https://discord.gg/xZeCUKAk8X).** Ask setup questions, share diffs, get quick PR reviews, and pick up contributor roles automatically.
- **[GitHub Discussions](https://github.com/SrivarsanK/Glide/discussions).** Post before/after edits in *Show what you edited*, or upvote and propose integrations in *Request a framework/feature*.
- **[Good first issues](https://github.com/SrivarsanK/Glide/issues?q=is%3Aissue+is%3Aopen+label%3A%22good+first+issue%22).** Self-contained tasks in starter guides, CLI, core, server, and the AST writer.
- **[Creator setup, support &amp; sponsorship](https://www.glidesrc.com/contact).** Reach the maintainer directly for hands-on setup, team support, or sponsoring Glide.
- **[Buy Me a Coffee](https://buymeacoffee.com/srivarsank).** Glide is free and open source under Apache 2.0. Donate directly to support ongoing development and maintenance.

| Document | Covers |
| --- | --- |
| [CONTRIBUTING.md](CONTRIBUTING.md) | Checkout setup, workspace package map, verification commands, PR checklist, and releases |
| [docs/COMMUNITY.md](docs/COMMUNITY.md) | Glide Discord channels, contributor roles, GitHub Discussions, and community guidelines |
| [docs/README.md](docs/README.md) | Master documentation index linking setup, architecture specs, skills, and governance |
| [docs/SHOWCASE.md](docs/SHOWCASE.md) | Real before-and-after edits in JSX, `cn()`, Tailwind v4, and Vue |
| [Framework starter guides](docs/README.md#getting-started) | Setup for React, Next.js, Vue, Svelte, Astro, plain HTML, and MCP workflows |
| [docs/INSTALL.md](docs/INSTALL.md) | Vite, Astro, Next.js, standalone proxy mode, `glide.config.json`, remote access, and troubleshooting |
| [AGENTS.md](AGENTS.md) | Repository commands, package boundaries, ground rules, `knip` rules, and gotchas |
| [GLOSSARY.md](GLOSSARY.md) | One definition per term across stamps, transactions, artboards, Live Preview, and MCP |
| [src/\_\_tests\_\_/README.md](src/__tests__/README.md) | Centralized Vitest suites by domain and Chromium acceptance checks |
| [skills/glide/references/](skills/glide/references/) | WebSocket protocol, Tailwind token rewriting, staged edits, and framework adapter rules |
| [SECURITY.md](SECURITY.md) | Loopback trust boundaries and private vulnerability reporting |
| [CHANGELOG.md](CHANGELOG.md) | Release history and breaking changes by version |

### Community Showcase

See real before-and-after edits in the [Community Showcase](docs/SHOWCASE.md). Made something with Glide? Share your framework and a small `git diff` in [Show what you edited](https://github.com/SrivarsanK/Glide/discussions/77).

## License

[Apache License 2.0](LICENSE). Adapted third-party code is listed in [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).

<p align="center">
  <img src=".github/assets/docs/divider.svg" alt="" width="100%">
</p>

<a id="contributors"></a>

## <img src=".github/assets/brand/tiles/github.svg" width="20" height="20" alt=""> Contributors

Huge thank you to everyone who has contributed code, docs, agent skills, security reports, and improvements to Glide. This project grows because of you, and every credited contributor is featured on [glidesrc.com/contributors](https://www.glidesrc.com/contributors).

<!-- CONTRIBUTORS:START -->
<table>
  <tbody>
    <tr>
      <td align="center" valign="top" width="140">
        <a href="https://github.com/SrivarsanK">
          <img src="https://avatars.githubusercontent.com/u/199361054?v=4&amp;s=96" width="64" height="64" alt="@SrivarsanK"><br>
          <sub><b>@SrivarsanK</b></sub>
        </a>
      </td>
      <td align="center" valign="top" width="140">
        <a href="https://github.com/luckey8031">
          <img src="https://avatars.githubusercontent.com/u/362657962?v=4&amp;s=96" width="64" height="64" alt="@luckey8031"><br>
          <sub><b>@luckey8031</b></sub>
        </a>
      </td>
      <td align="center" valign="top" width="140">
        <a href="https://github.com/flaviomartil">
          <img src="https://avatars.githubusercontent.com/u/60192455?v=4&amp;s=96" width="64" height="64" alt="@flaviomartil"><br>
          <sub><b>@flaviomartil</b></sub>
        </a>
      </td>
      <td align="center" valign="top" width="140">
        <a href="https://github.com/atom2558">
          <img src="https://avatars.githubusercontent.com/u/172835377?v=4&amp;s=96" width="64" height="64" alt="@atom2558"><br>
          <sub><b>@atom2558</b></sub>
        </a>
      </td>
      <td align="center" valign="top" width="140">
        <a href="https://github.com/anhnt256">
          <img src="https://avatars.githubusercontent.com/u/19179293?v=4&amp;s=96" width="64" height="64" alt="@anhnt256"><br>
          <sub><b>@anhnt256</b></sub>
        </a>
      </td>
      <td align="center" valign="top" width="140">
        <a href="https://github.com/jay23606">
          <img src="https://avatars.githubusercontent.com/u/4602056?v=4&amp;s=96" width="64" height="64" alt="@jay23606"><br>
          <sub><b>@jay23606</b></sub>
        </a>
      </td>
    </tr>
    <tr>
      <td align="center" valign="top" width="140">
        <a href="https://github.com/kaaviyavarshini">
          <img src="https://avatars.githubusercontent.com/u/224845132?v=4&amp;s=96" width="64" height="64" alt="@kaaviyavarshini"><br>
          <sub><b>@kaaviyavarshini</b></sub>
        </a>
      </td>
      <td align="center" valign="top" width="140">
        <a href="https://github.com/kumarayush08740-rgb">
          <img src="https://avatars.githubusercontent.com/u/338123823?v=4&amp;s=96" width="64" height="64" alt="@kumarayush08740-rgb"><br>
          <sub><b>@kumarayush08740-rgb</b></sub>
        </a>
      </td>
      <td align="center" valign="top" width="140">
        <a href="https://github.com/mikeejazmines">
          <img src="https://avatars.githubusercontent.com/u/12680278?v=4&amp;s=96" width="64" height="64" alt="@mikeejazmines"><br>
          <sub><b>@mikeejazmines</b></sub>
        </a>
      </td>
      <td align="center" valign="top" width="140">
        <a href="https://github.com/vashisht-k">
          <img src="https://avatars.githubusercontent.com/u/92300431?v=4&amp;s=96" width="64" height="64" alt="@vashisht-k"><br>
          <sub><b>@vashisht-k</b></sub>
        </a>
      </td>
      <td align="center" valign="top" width="140">
        <a href="https://github.com/Divyanshgupta2580">
          <img src="https://avatars.githubusercontent.com/u/223312605?v=4&amp;s=96" width="64" height="64" alt="@Divyanshgupta2580"><br>
          <sub><b>@Divyanshgupta2580</b></sub>
        </a>
      </td>
      <td align="center" valign="top" width="140">
        <a href="https://github.com/HeyImBG">
          <img src="https://avatars.githubusercontent.com/u/52474798?v=4&amp;s=96" width="64" height="64" alt="@HeyImBG"><br>
          <sub><b>@HeyImBG</b></sub>
        </a>
      </td>
    </tr>
    <tr>
      <td align="center" valign="top" width="140">
        <a href="https://github.com/Javeriaf19">
          <img src="https://avatars.githubusercontent.com/u/194580362?v=4&amp;s=96" width="64" height="64" alt="@Javeriaf19"><br>
          <sub><b>@Javeriaf19</b></sub>
        </a>
      </td>
      <td align="center" valign="top" width="140">
        <a href="https://github.com/kapilrc">
          <img src="https://avatars.githubusercontent.com/u/9781393?v=4&amp;s=96" width="64" height="64" alt="@kapilrc"><br>
          <sub><b>@kapilrc</b></sub>
        </a>
      </td>
      <td align="center" valign="top" width="140">
        <a href="https://github.com/m-levi">
          <img src="https://avatars.githubusercontent.com/u/6935732?v=4&amp;s=96" width="64" height="64" alt="@m-levi"><br>
          <sub><b>@m-levi</b></sub>
        </a>
      </td>
      <td align="center" valign="top" width="140">
        <a href="https://github.com/ppcvote">
          <img src="https://avatars.githubusercontent.com/u/198151518?v=4&amp;s=96" width="64" height="64" alt="@ppcvote"><br>
          <sub><b>@ppcvote</b></sub>
        </a>
      </td>
      <td align="center" valign="top" width="140">
        <a href="https://github.com/xuerui-cheng">
          <img src="https://avatars.githubusercontent.com/u/212592023?v=4&amp;s=96" width="64" height="64" alt="@xuerui-cheng"><br>
          <sub><b>@xuerui-cheng</b></sub>
        </a>
      </td>
      <td align="center" valign="top" width="140">
        <a href="https://github.com/Yuren0312">
          <img src="https://avatars.githubusercontent.com/u/168316868?v=4&amp;s=96" width="64" height="64" alt="@Yuren0312"><br>
          <sub><b>@Yuren0312</b></sub>
        </a>
      </td>
    </tr>
    <tr>
      <td align="center" valign="top" width="140">
        <a href="https://github.com/Yuzu482">
          <img src="https://avatars.githubusercontent.com/u/45513324?v=4&amp;s=96" width="64" height="64" alt="@Yuzu482"><br>
          <sub><b>@Yuzu482</b></sub>
        </a>
      </td>
      <td align="center" valign="top" width="140">
        <a href="https://github.com/A3GlS">
          <img src="https://avatars.githubusercontent.com/u/140848878?v=4&amp;s=96" width="64" height="64" alt="@A3GlS"><br>
          <sub><b>@A3GlS</b></sub>
        </a>
      </td>
      <td align="center" valign="top" width="140">
        <a href="https://github.com/Cat441">
          <img src="https://avatars.githubusercontent.com/u/173510439?v=4&amp;s=96" width="64" height="64" alt="@Cat441"><br>
          <sub><b>@Cat441</b></sub>
        </a>
      </td>
      <td align="center" valign="top" width="140">
        <a href="https://github.com/Om-Murugan-o7">
          <img src="https://avatars.githubusercontent.com/u/222051853?v=4&amp;s=96" width="64" height="64" alt="@Om-Murugan-o7"><br>
          <sub><b>@Om-Murugan-o7</b></sub>
        </a>
      </td>
      <td align="center" valign="top" width="140">
        <a href="https://github.com/ts-76">
          <img src="https://avatars.githubusercontent.com/u/108617014?v=4&amp;s=96" width="64" height="64" alt="@ts-76"><br>
          <sub><b>@ts-76</b></sub>
        </a>
      </td>
    </tr>
  </tbody>
</table>
<!-- CONTRIBUTORS:END -->

<sub>Updated automatically whenever a new contributor lands on <code>main</code>. Want to see your name here? Check out <a href="CONTRIBUTING.md">CONTRIBUTING.md</a> or pick up a <a href="https://github.com/SrivarsanK/Glide/issues?q=is%3Aissue+is%3Aopen+label%3A%22good+first+issue%22">good first issue</a>.</sub>

<p align="center">
  <img src=".github/assets/docs/divider.svg" alt="" width="100%">
</p>

<a id="star-history"></a>

## <img src=".github/assets/brand/tiles/star.svg" width="20" height="20" alt=""> Star history

<a href="https://www.star-history.com/?repos=srivarsank%2Fglide&type=date&legend=bottom-right">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="https://api.star-history.com/chart?repos=srivarsank/glide&type=date&theme=dark&legend=bottom-right" />
    <source media="(prefers-color-scheme: light)" srcset="https://api.star-history.com/chart?repos=srivarsank/glide&type=date&legend=bottom-right" />
    <img alt="Star history chart for SrivarsanK/Glide" src="https://api.star-history.com/chart?repos=srivarsank/glide&type=date&legend=bottom-right" />
  </picture>
</a>

<br>

<p align="center">
  <a href="https://www.glidesrc.com">
    <img src=".github/assets/docs/footer-banner.svg" alt="Glide — Your source files are the design. Open source Apache 2.0 by Srivarsan Kannan. Visit glidesrc.com." width="100%">
  </a>
</p>

<p align="center">
  <a href="https://www.glidesrc.com"><img src=".github/assets/brand/tiles/globe.svg" width="14" height="14" alt="Website"></a>&nbsp;<a href="https://www.glidesrc.com"><b>glidesrc.com</b></a>
  &nbsp;&nbsp;·&nbsp;&nbsp;
  <a href="https://www.npmjs.com/package/@srivarsank/glide"><img src=".github/assets/brand/tiles/npm.svg" width="14" height="14" alt="npm"></a>&nbsp;<a href="https://www.npmjs.com/package/@srivarsank/glide"><b>@srivarsank/glide</b></a>
  &nbsp;&nbsp;·&nbsp;&nbsp;
  <a href="https://github.com/SrivarsanK/Glide"><img src=".github/assets/brand/tiles/github.svg" width="14" height="14" alt="GitHub"></a>&nbsp;<a href="https://github.com/SrivarsanK/Glide"><b>GitHub</b></a>
  &nbsp;&nbsp;·&nbsp;&nbsp;
  <a href="https://github.com/SrivarsanK/Glide/discussions"><img src=".github/assets/brand/tiles/github.svg" width="14" height="14" alt="GitHub Discussions"></a>&nbsp;<a href="https://github.com/SrivarsanK/Glide/discussions"><b>Discussions</b></a>
  &nbsp;&nbsp;·&nbsp;&nbsp;
  <a href="https://discord.gg/xZeCUKAk8X"><img src=".github/assets/brand/tiles/discord.svg" width="14" height="14" alt="Discord"></a>&nbsp;<a href="https://discord.gg/xZeCUKAk8X"><b>Discord</b></a>
  &nbsp;&nbsp;·&nbsp;&nbsp;
  <a href="https://www.youtube.com/watch?v=itpLGY9rQKU"><img src=".github/assets/brand/tiles/youtube.svg" width="14" height="14" alt="YouTube"></a>&nbsp;<a href="https://www.youtube.com/watch?v=itpLGY9rQKU"><b>Demo</b></a>
  &nbsp;&nbsp;·&nbsp;&nbsp;
  <a href="https://buymeacoffee.com/srivarsank"><img src=".github/assets/brand/tiles/coffee.svg" width="14" height="14" alt="Buy Me a Coffee"></a>&nbsp;<a href="https://buymeacoffee.com/srivarsank"><b>Support</b></a>
</p>
