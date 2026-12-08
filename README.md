<p align="center">
  <img src=".github/assets/docs/hero.svg" alt="Glide. Design visually. Ship real source code. Select, restyle and drag elements on your running app across React, Next.js, Vue, Svelte, Astro and HTML." width="100%">
</p>


<p align="center">
  <a href="https://www.glidesrc.com"><img alt="Glide website" src="https://img.shields.io/badge/website-glidesrc.com-F5F6F8?style=for-the-badge&labelColor=0E0F12"></a>
  <a href="https://www.npmjs.com/package/@srivarsank/glide"><img alt="npm version" src="https://img.shields.io/npm/v/@srivarsank/glide?style=for-the-badge&label=npm&logo=npm&logoColor=F5F6F8&labelColor=0E0F12&color=272930"></a>
  <a href="https://github.com/SrivarsanK/Glide/stargazers"><img alt="GitHub stars" src="https://img.shields.io/github/stars/SrivarsanK/Glide?style=for-the-badge&label=stars&logo=github&logoColor=F5F6F8&labelColor=0E0F12&color=272930"></a>
  <a href="https://github.com/SrivarsanK/Glide/actions/workflows/ci.yml"><img alt="CI status" src="https://img.shields.io/github/actions/workflow/status/SrivarsanK/Glide/ci.yml?branch=main&style=for-the-badge&label=ci&logo=githubactions&logoColor=F5F6F8&labelColor=0E0F12&color=272930"></a>
  <img alt="Node.js 22.22 or later" src="https://img.shields.io/badge/node-%E2%89%A5%2022.22-272930?style=for-the-badge&logo=nodedotjs&logoColor=F5F6F8&labelColor=0E0F12">
  <a href="LICENSE"><img alt="Apache 2.0 license" src="https://img.shields.io/badge/license-Apache%202.0-272930?style=for-the-badge&labelColor=0E0F12"></a>
  <br>
  <a href="#quick-start"><img alt="Supports React" src="https://img.shields.io/badge/React-16181F?style=for-the-badge&logo=react&logoColor=F5F6F8"></a>
  <a href="#nextjs-and-other-dev-servers"><img alt="Supports Next.js" src="https://img.shields.io/badge/Next.js-16181F?style=for-the-badge&logo=nextdotjs&logoColor=F5F6F8"></a>
  <a href="#quick-start"><img alt="Supports Vue" src="https://img.shields.io/badge/Vue-16181F?style=for-the-badge&logo=vuedotjs&logoColor=F5F6F8"></a>
  <a href="#quick-start"><img alt="Supports Svelte" src="https://img.shields.io/badge/Svelte-16181F?style=for-the-badge&logo=svelte&logoColor=F5F6F8"></a>
  <a href="#quick-start"><img alt="Supports Astro" src="https://img.shields.io/badge/Astro-16181F?style=for-the-badge&logo=astro&logoColor=F5F6F8"></a>
  <a href="#quick-start"><img alt="Supports plain HTML" src="https://img.shields.io/badge/HTML-16181F?style=for-the-badge&logo=html5&logoColor=F5F6F8"></a>
</p>

<p align="center">
  <a href="https://www.glidesrc.com"><b>Website</b></a>
  &nbsp;·&nbsp;
  <a href="docs/README.md"><b>Docs</b></a>
  &nbsp;·&nbsp;
  <a href="docs/INSTALL.md"><b>Install</b></a>
  &nbsp;·&nbsp;
  <a href="#quick-start"><b>Quick start</b></a>
  &nbsp;·&nbsp;
  <a href="#how-it-works"><b>How it works</b></a>
  &nbsp;·&nbsp;
  <a href="#features"><b>Workspace</b></a>
  &nbsp;·&nbsp;
  <a href="#edits-you-can-review"><b>Safe edits</b></a>
  &nbsp;·&nbsp;
  <a href="#mcp-server"><b>MCP &amp; Skills</b></a>
  &nbsp;·&nbsp;
  <a href="CONTRIBUTING.md"><b>Contributing</b></a>
</p>

# Glide: Visual website editor - STOP MAKING MOCKUPS ANYMORE!
<br>

Glide is a visual editor for the app you already run. Open it on your dev server, select an element on the live page, and change it the way you would in a design tool. Glide writes each change into the JSX, Vue, Svelte, Astro or HTML that renders the element, so every edit ends up as an ordinary diff that you review and commit.

There is no design file to keep in sync and no export step. Your source files are the design.

<p align="center">
  <a href="https://www.youtube.com/watch?v=itpLGY9rQKU"><img src=".github/assets/docs/demo-video.png" alt="Watch the Glide demo on YouTube (2 minutes 22 seconds). A still from the video shows the editor beside App.tsx, with the new text-brand-500 class highlighted in the source." width="100%"></a>
  <br>
  <sub>Two minutes: install Glide, edit the page, and watch each change land in the source.</sub>
</p>

<p align="center">
  <img src=".github/assets/docs/divider.svg" alt="" width="100%">
</p>

## Quick start

Glide works with Vite projects (React, Vue, Svelte, Astro and plain HTML) and [Next.js dev servers](#nextjs-and-other-dev-servers). It needs Node.js 22.22 or later.

**1. Install it as a dev dependency.**

```bash
npm install -D @srivarsank/glide
```

**2. Add the plugin to your Vite config.** In development it marks each element with the file, line and column that rendered it.

```ts
// vite.config.ts
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { glideSourceStamping } from '@srivarsank/glide/vite-plugin';

export default defineConfig({
  plugins: [react(), glideSourceStamping()],
});
```

<details>
<summary><b>Vue, Svelte, Astro and plain HTML</b></summary>

<br>

**Vue** (`vite.config.ts`)

```ts
import { defineConfig } from 'vite';
import vue from '@vitejs/plugin-vue';
import { glideSourceStamping } from '@srivarsank/glide/vite-plugin';

export default defineConfig({
  plugins: [vue(), glideSourceStamping()],
});
```

**Svelte** (`vite.config.ts`)

```ts
import { defineConfig } from 'vite';
import { svelte } from '@sveltejs/vite-plugin-svelte';
import { glideSourceStamping } from '@srivarsank/glide/vite-plugin';

export default defineConfig({
  plugins: [svelte(), glideSourceStamping()],
});
```

**Astro** (`astro.config.mjs`)

```ts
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

**3. Run your dev server as usual and open the editor** at the address it prints, such as `http://127.0.0.1:5173/__glide/`.

```bash
npm run dev
```

Vite serves the editor itself, so the preview loads your app directly and hot module replacement works as it does without Glide.

<details>
<summary><b>Run the editor as a separate command instead</b></summary>

<br>

Start your app, then start Glide in a second terminal and open `http://localhost:7777`. With no port, Glide looks for your dev server.

```bash
npx @srivarsank/glide          # or: npx @srivarsank/glide 5173
```

To keep it with your other scripts, add `"glide": "glide"` to the `scripts` in `package.json`. In this mode Glide shows your app through a proxy. Keep the plugin in your Vite config so elements can be selected; to turn off the editor at `/__glide/`, pass `glideSourceStamping({ editor: false })`. Set `PORT` to change the editor port. Other settings are read from `glide.config.json`; see the [installation guide](docs/INSTALL.md).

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
3. Install as above: `npm install -D @srivarsank/glide`.

</details>

> [!NOTE]
> The editor page uses the loopback address (`127.0.0.1`) and the preview loads your app from `localhost`. The browser treats these as different origins, so scripts in your app cannot read the editor page or send edits. If you open `http://localhost:5173/__glide/`, Glide sends you to the IP address.

## Next.js and other dev servers

Next.js does not use the Vite plugin. Start the app, then start Glide on its port:

```bash
npx @srivarsank/glide 3000
```

In development, Glide reads React's owner stack and traces it through the dev server's source map. Selecting an element shows its file and line. An edit is written when that position is the element's opening `<` and the file still matches the copy from when you selected it. A component call site, such as `<Card>`, stays read-only. If the file changes after you select, select the element again.

Vue, Svelte and Astro still need `glideSourceStamping()` in the Vite config. A production build does not include the owner stack, so it needs the plugin too.

<p align="center">
  <img src=".github/assets/docs/divider.svg" alt="" width="100%">
</p>

## How it works

<p align="center">
  <img src=".github/assets/docs/edit-loop.svg" alt="The edit loop. Vite stamps your source files and serves a live preview to the Glide editor. The editor sends each edit as a transaction to the Glide server, which writes it atomically back to the source file." width="100%">
  <br>
  <sub>FIG. 1 — Source files stay the single source of truth; code edits and canvas edits share the same loop.</sub>
</p>

1. **Stamp.** The Vite plugin marks each element with its source location while your app compiles.
2. **Edit.** The editor shows your running app. Each change you make is sent as one transaction to a local server, with a digest of every file it touches.
3. **Write.** The server checks the transaction, edits only the affected text, and writes the file. Vite's hot reload updates the canvas without reloading the page.

Edits you make in your code editor go around the same loop, from your files through Vite to the canvas, so the two stay in sync.

### What Glide can save

| File type | Class, inline style, text, attributes (links, popovers), change tag, drag and resize | Structural edits (insert, delete, move, group) |
|---|:---:|:---:|
| JSX / TSX | Yes | Yes |
| Vue, Svelte, Astro | Yes | Insert, delete, move |
| HTML | Yes, in projects with no UI framework | Insert, delete, move |

Glide refuses an edit that it cannot make exactly, such as one inside a dynamic `:class` binding or a `{...spread}`. The message gives the reason, and the file stays unchanged. In Vue, Svelte, Astro and HTML, group, duplicate, paste and the pasteboard stay JSX-only. A move into or out of a loop or slot is refused too.

<p align="center">
  <img src=".github/assets/docs/divider.svg" alt="" width="100%">
</p>

## Edits you can review

<p align="center">
  <img src=".github/assets/docs/one-diff.svg" alt="Setting a button's fill to #38BDF8 in the properties panel changes only bg-slate-800 to bg-sky-400 in Button.tsx. The padding classes, the hover variant and the comment stay as written." width="100%">
  <br>
  <sub>FIG. 2 — Surgical source splicing replaces only the changed token, preserving comments, quotes, and Tailwind variants.</sub>
</p>

Glide changes the text of the edit and nothing else. Formatting, comments and quotes stay as you wrote them. With Tailwind, it replaces only the classes for the property you changed, keeps responsive and state variants such as `md:` and `hover:`, and writes values that match your theme as theme tokens.

<p align="center">
  <img src=".github/assets/docs/write-path.svg" alt="The write path. A transaction must come from a trusted request, find its source unchanged, and be an edit Glide can make exactly. If any check fails, the edit is refused with a code such as STALE_DIGEST and the file is left as it was. If all pass, Glide writes every file through a temp file and a rename." width="100%">
  <br>
  <sub>FIG. 3 — Every write passes origin/token trust, SHA-256 digest, and exact-edit checks before atomic temp-and-rename commit.</sub>
</p>

- **Exact targeting.** Each element is found by its file, line and column. JSX elements also carry a content hash, so an edit to an element that changed since you selected it is refused (`STALE_NODE`). In Next.js dev servers without the Vite plugin, React owner-stack locations are traced through dev source maps and verified against the opening tag before writing (`UNMAPPED_SOURCE`).
- **Stale-file checks.** Each transaction carries a SHA-256 digest of every file it touches. If a file changed since you selected the element, the edit is refused (`STALE_DIGEST`).
- **All or nothing.** A transaction writes all of its files or none of them, each through a temp file and a rename. Multi-file edits—such as writing a CSS `@keyframes` rule alongside a component class—are committed and undone together.
- **Class expressions.** In JSX, Glide edits classes inside `cn(...)`, `clsx(...)`, `cva(...)` and template literals. It refuses an edit that a condition or a shared definition would override.
- **Edit scopes.** For an element inside a component, you choose where a class goes: the component definition, one usage, or one `cva` variant.
- **Instant or staged.** Write each edit as you make it, or stage many edits, preview them, and apply them in one transaction.
- **Layout-safe drag and resize.** Results are written as layout styles. Elements in normal flow get `position: relative`, so flex and grid layout keeps working.
- **Local only.** The server listens on `127.0.0.1`, checks the `Host` and `Origin` of each request, and accepts a socket only after a session token handshake. Artboards stay anchored to the page's origin, and Live Preview never sends edits or selection to the editor.

<p align="center">
  <img src=".github/assets/docs/divider.svg" alt="" width="100%">
</p>

## Features

<p align="center">
  <img src=".github/assets/docs/editor-guide.png" alt="A labelled map of the Glide v3.1 editor. Top bar: panel, history, code and asset toggles, Live Preview, Breakpoints and Move to canvas, Instant or Staged writes, canvas toggles for snapping, grid, rulers and branch mode, device presets and size, and zoom. Left: URL and connection status, Pages and Artboards, and artboard-grouped Layers. Right: Design and Code tabs, where edits go (breakpoint, state, format, scope), Authored props and Theme tokens, position, layout and flex, and interactions, animations, effects and export. Bottom: selection on the canvas, 13-tool bar including SVG shapes and Pen, and the status bar." width="100%">
  <br>
  <sub>Open the image for full size. The keyboard shortcuts are listed below the feature table.</sub>
</p>

### How the workspace works

- **Frozen artboards, separate Live Preview.** In Design mode, every artboard settles to its resting look: finite entrance animations finish visible (`opacity: 1`) while loops, scroll-driven effects, media and repeating timers pause, and Vite HMR stays live. When you want to test real motion, parallax or click flows, open the **Live Preview** side panel or pop-out window—it runs your app unfrozen, follows the active artboard's route, reloads after writes, and replays animations on demand.
- **Multi-artboard routes and breakpoints.** Add route artboards or responsive breakpoint mirrors side by side, each with its own width, height (fixed or fit-content) and color scheme. Drag artboards by their title bar with both-axis snapping; canvas layout and Layers lock/hide flags live only in per-project editor `localStorage` and never touch your source.
- **Design and Code, Assets, Animations and Theme tokens.** Switch between the **Design** and read-only **Code** inspector tabs (`Ctrl Alt C`) to view the exact source span of the selected element. Browse, upload and drag project media from the **Asset board** (`Ctrl Alt A`). Author enter, in-view (`@supports (animation-timeline: view())`) and loop CSS keyframe animations with `prefers-reduced-motion` support (JS-driven animations are detected and kept read-only), tweak shadows/blurs/strokes, edit Tailwind v3/v4 and CSS-variable theme tokens, draw inline SVG shapes or Pen paths, copy/paste through the system clipboard (JSX), and commit, push or open a pull request from Branch mode.

<table>
<tr>
<th align="left" width="33%">On the canvas</th>
<th align="left" width="33%">In your source</th>
<th align="left" width="33%">Around your workflow</th>
</tr>
<tr>
<td valign="top">

- Static frozen artboards for routes and breakpoints: drag to arrange and snap, with per-artboard size and color scheme
- Separate Live Preview panel and pop-out window where animations, parallax, scrolling and interactions run
- Artboard-grouped Layers panel with workspace-only lock, canvas-only hide and `Ctrl/Cmd+click` select-behind
- Properties for size, layout, spacing, type, fill, borders, effects (shadows, blurs, rotation, inside/outside strokes) and CSS animations (enter, in-view, loop with Play replay)
- Color picker with presets, hex input and the eyedropper
- Frame, rectangle, ellipse, line, arrow, polygon, star, pen and text tools
- Asset board (`Ctrl Alt A`) to browse, upload, insert and drop project images, icons, video and fonts
- Read-only Code panel (`Ctrl Alt C`) scrolled to the selected element's exact source span
- A pasteboard: move an element off the page and it stays in source without rendering

</td>
<td valign="top">

- Class, inline style, text and layout edits in five file types
- Tailwind edits per property, with breakpoint (`sm` to `2xl`) and state (`hover`, `focus` and others) targets
- Style format: Auto, Tailwind or Inline
- `cn`, `clsx`, `cva` and template-literal classes
- Edit scopes for components and `cva` variants
- Insert, delete, move, group and reparent in JSX
- System clipboard copy and paste for JSX, images, SVG, sanitized HTML and plain text (JSX only)
- CSS keyframe animations in Tailwind v4 (`@theme`), Tailwind v3 (`tailwind.config`) and plain CSS with `prefers-reduced-motion`
- Theme tokens & fonts editor for Tailwind v3/v4 and CSS variables
- Jump from a component usage to its definition

</td>
<td valign="top">

- Instant writes or staged edits
- Undo and redo for the whole session, with a history panel
- Canvas updates when you edit code, without a reload
- Branch mode for editing, committing and opening a pull request on a Git branch
- Comments, element-pinned agent requests, reactions, and PNG or JPG export
- Component registry, 3 bundled skills, and an 18-tool MCP server for AI coding agents

</td>
</tr>
</table>

The color picker has 16 presets, hex input and the eyedropper. On some Chromium builds the browser's eyedropper does not close; type a hex value or choose a preset instead.

<details>
<summary><b>Keyboard shortcuts</b></summary>

<br>

`Ctrl` is `⌘` on macOS.

| Tools | | Editing | | View | |
|---|---|---|---|---|---|
| `V` | Select | `Ctrl Z` | Undo | `Ctrl 0` | Fit to screen |
| `H` | Hand | `Ctrl Shift Z` or `Ctrl Y` | Redo | `Ctrl 1` | Zoom to 100% |
| `F` or `A` | Frame | `Ctrl C` / `Ctrl V` | Copy / paste | `[` / `]` | Toggle left / right panel |
| `R` | Rectangle | `Ctrl D` | Duplicate | `\` | Toggle both panels |
| `O` | Ellipse | `Delete` or `Backspace` | Delete | `Ctrl Alt H` | History panel |
| `T` | Text | `Ctrl G` / `Ctrl Shift G` | Group / ungroup | `Ctrl Alt A` | Asset board |
| `L` / `Shift L` | Line / Arrow | `]` / `[` | Bring to front / send to back | `Ctrl Alt C` | Code panel |
| `P` | Pen (straight path) | `Ctrl ]` / `Ctrl [` | Forward / backward | `Ctrl E` | Export |
| `C` | Comment | Arrow keys | Nudge 1 px (`Shift`: 10 px) | `Esc` | Cancel or deselect |
| `E` | Reactions (`1` to `8` sends one) | `Ctrl+click` | Select behind stacked layers | | |

With an element selected, `[` and `]` arrange it; with nothing selected, they toggle the panels.

</details>

<p align="center">
  <img src=".github/assets/docs/divider.svg" alt="" width="100%">
</p>

## AI agent skills

<p align="center">
  <img src=".github/assets/docs/mcp-agents.svg" alt="Glide MCP server and agent skills. Claude Code, Cursor, VS Code, and Codex connect via glide mcp over stdio and read the three bundled skills and glide-components.json registry, sharing Glide's 18-tool local server, atomic transactions, and canvas undo stack." width="100%">
  <br>
  <sub>FIG. 4 — Bundled skills, live component index, and 18 MCP tools write through the same atomic server and undo history.</sub>
</p>

Glide ships three skills that teach AI coding agents to work in a project that uses Glide. Install them from your project root:

```bash
npx @srivarsank/glide install-skills
```

This copies the skills into `.agents/skills/`. If the project uses Claude Code (it has a `.claude` folder or a `CLAUDE.md`), it also copies them into `.claude/skills/`. Add `--agent claude`, `--agent agents` or `--agent all` to choose the place yourself. With Cursor, the installer also creates `.cursor/rules/glide.mdc`.

| Skill | Teaches the agent to |
|---|---|
| `glide` | find an element, edit source so the canvas keeps working, and explain a refused edit |
| `glide-component-segregator` | find a component by name through `glide-components.json` |
| `glide-setup` | install and configure Glide, and fix a setup that does not work |

Glide never installs skills by itself. When they are missing, the `glide` command prints a one-line tip.

### MCP server

Glide includes a local stdio MCP server (`npx -y @srivarsank/glide mcp`) with 18 tools so coding agents can read the active canvas selection, take resting-state screenshots, inspect computed layout, resolve element-pinned user requests, and apply edits through the same transaction server and undo stack.

Register it for Claude Code (`.mcp.json`), Cursor (`.cursor/mcp.json`), and VS Code (`.vscode/mcp.json`) from your project root:

```bash
npx @srivarsank/glide mcp install --agent all
```

For Codex CLI:

```bash
codex mcp add glide -- npx -y @srivarsank/glide mcp
```

Other MCP clients can run `npx -y @srivarsank/glide mcp` directly as a stdio server. While Glide is not running, the bridge still answers `initialize` and `tools/list` so agents can start up cleanly.

<details>
<summary><b>All 18 MCP tools</b></summary>

<br>

| Tool | Purpose |
|---|---|
| `get_project_info` | Framework, Tailwind version, entry file and discovered routes |
| `get_guide` | Conventions that keep source editable from the Glide canvas |
| `get_selection` | Currently selected canvas elements with source references and computed styles |
| `capture_screenshot` | PNG of one element or the visible viewport (long side capped at 1568 px) |
| `inspect_element` | Tag, classes, page box, computed styles and child count of one element |
| `get_requests` | Open user requests pinned to canvas elements (including `detached` flags) |
| `resolve_request` | Mark a pinned request done with a one-line note shown on its pin |
| `get_tree` | Element tree of one source file with source references |
| `get_source` | Exact source (or up to 20-line template excerpt) and SHA-256 file digest |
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

When Glide starts, it indexes every component in your project into `glide-components.json`, so agents can find a component by name instead of searching the file tree. Both the `glide` command and the editor at `/__glide/` write this file, and it updates within 300 ms when you create, rename or delete a component.

```json
{
  "buckets": [
    {
      "name": "Card",
      "file": "/src/components/Card.tsx",
      "exportType": "named",
      "line": 12,
      "elements": [
        { "id": "src/Card.tsx:13:4", "tagName": "div", "isRoot": true, "classNames": ["card"] },
        { "id": "src/Card.tsx:14:6", "tagName": "h2", "isRoot": false }
      ],
      "cssFiles": ["/src/components/Card.module.css"]
    }
  ]
}
```

An agent that changes a component visually:

1. reads `glide-components.json`;
2. finds the bucket for the component, such as `Card`;
3. picks the target `data-gl-source` id by tag name, root element or classes;
4. opens the file in `cssFiles` for a CSS module change;
5. makes the edit and checks it on the canvas.

Add the registry to your `.gitignore`:

```gitignore
glide-components.json
```

</details>

<p align="center">
  <img src=".github/assets/docs/divider.svg" alt="" width="100%">
</p>

## Contributing & Documentation

Contributions are welcome. [CONTRIBUTING.md](CONTRIBUTING.md) covers setting up a checkout, the package map, the checks to run and how to open a pull request.

| Document | Covers |
| --- | --- |
| [CONTRIBUTING.md](CONTRIBUTING.md) | Checkout setup, workspace package map, verification commands, PR checklist, and releases |
| [docs/README.md](docs/README.md) | Master documentation index linking setup, architecture specs, skills, and governance |
| [docs/INSTALL.md](docs/INSTALL.md) | Vite, Astro, Next.js, standalone proxy mode, `glide.config.json`, remote access, and troubleshooting |
| [AGENTS.md](AGENTS.md) | Repository commands, package boundaries, ground rules, `knip` rules, and gotchas |
| [GLOSSARY.md](GLOSSARY.md) | One definition per term across stamps, transactions, artboards, Live Preview, and MCP |
| [src/\_\_tests\_\_/README.md](src/__tests__/README.md) | Centralized Vitest suites by domain and Chromium acceptance checks |
| [skills/glide/references/](skills/glide/references/) | WebSocket protocol, Tailwind token rewriting, staged edits, and framework adapter rules |
| [SECURITY.md](SECURITY.md) | Loopback trust boundaries and private vulnerability reporting |
| [CHANGELOG.md](CHANGELOG.md) | Release history and breaking changes by version |

## License

[Apache License 2.0](LICENSE). Adapted third-party code is listed in [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).

<p align="center">
  <img src=".github/assets/docs/divider.svg" alt="" width="100%">
</p>

## Star history

<a href="https://www.star-history.com/?repos=srivarsank%2Fglide&type=date&legend=bottom-right">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="https://api.star-history.com/chart?repos=srivarsank/glide&type=date&theme=dark&legend=bottom-right" />
    <source media="(prefers-color-scheme: light)" srcset="https://api.star-history.com/chart?repos=srivarsank/glide&type=date&legend=bottom-right" />
    <img alt="Star history chart for SrivarsanK/Glide" src="https://api.star-history.com/chart?repos=srivarsank/glide&type=date&legend=bottom-right" />
  </picture>
</a>
