---
name: glide-setup
description: >
  How to install and configure the Glide visual editor (@srivarsank/glide) in a Vite or Astro
  project, and how to fix a setup that does not work. Use this skill whenever the user asks to add,
  install, set up, enable, start or open Glide or "the visual editor"; when they ask how to reach
  the editor (`/__glide/`, port 7777); and when Glide is installed but the editor does not load,
  cannot connect, shows an empty preview, or lets them select elements but not edit them.
---

# Glide setup

For Vite and Astro projects, Glide needs two things: the package and its Vite plugin (`glideSourceStamping()`). In dev mode the plugin stamps each element with its source position and hosts the editor from the dev server; without it, Vite/Vue/Svelte/Astro apps can select elements but cannot edit them. For Next.js (and other React dev servers), skip the Vite plugin and attach Glide directly with `npx @srivarsank/glide 3000`.

## Before you start

- **Node.js 22.22 or later.** Check with `node -v`.
- **A Vite-based project** (Vite 6–8, Astro, SvelteKit) **or a Next.js dev server**:
  - For Vite/Astro, look for `vite` or `astro` in `package.json` and install the `glideSourceStamping()` plugin.
  - For Next.js, skip the Vite plugin: start the dev server and attach Glide with `npx @srivarsank/glide 3000` (React resolves elements via owner stacks and dev source maps; production builds are never editable by Glide, and Vue/Svelte/Astro still require `glideSourceStamping()` in Vite).
  - Plain Webpack projects without React dev owner stacks are not supported.
- **The package manager**: use the one whose lockfile is present (`package-lock.json` → npm,
  `pnpm-lock.yaml` → pnpm, `yarn.lock` → yarn, `bun.lock` / `bun.lockb` → bun).

## Steps

### 1. Install the package

```bash
npm install -D @srivarsank/glide
```

### 2. Add the plugin

The export is `glideSourceStamping`, from `@srivarsank/glide/vite-plugin`. Add it to the existing
plugin list; do not replace the framework plugin.

```ts
// vite.config.ts — React, Vue, Svelte, or plain HTML
import { glideSourceStamping } from '@srivarsank/glide/vite-plugin';

export default defineConfig({
  plugins: [/* the plugins already here, such as react(), vue() or svelte() */ glideSourceStamping()],
});
```

```js
// astro.config.mjs — Astro takes Vite plugins under `vite`
import { glideSourceStamping } from '@srivarsank/glide/vite-plugin';

export default defineConfig({
  vite: { plugins: [glideSourceStamping()] },
});
```

The plugin does nothing in a production build: no stamps and no editor are in the output.

### 3. Ignore the generated file

Glide writes a component index in the project root. Add it to `.gitignore`:

```gitignore
glide-components.json
```

### 4. Start and open the editor

Start the dev server as usual (`npm run dev`). Vite prints the Glide URL directly under `Local:`:

```text
  ➜  Local:   http://localhost:5173/
  ➜  Glide:   http://localhost:5173/__glide/  (React · Tailwind v4 · MCP)
```

Tell the user to open `http://localhost:5173/__glide/` (or press `g + enter` in Vite's terminal). Opening `http://localhost:5173/__glide/` automatically redirects to the isolated loopback IP origin (`127.0.0.1` or `[::1]`) while the app stays on `localhost`, keeping app scripts origin-isolated from the editor.

### 5. Check that it works

Ask the user to click an element in the preview. A working setup shows a selection outline and an
active properties panel, and a change in the panel changes the source file.

## Optional

- **Skills for AI agents.** `npx @srivarsank/glide install-skills` copies the Glide skills into
  `.agents/skills/`, into `.claude/skills/` when the project uses Claude Code, and writes
  `.cursor/rules/glide.mdc` when Cursor is detected (`.cursor` or `.cursorrules`). Add
  `--agent <name>` or `--agent=<name>` (`claude`, `agents`, or `all`) to choose targets,
  `--dry-run` to preview changes without writing files, and `--json` for JSON output (pass
  `--no-skills` to the `glide` CLI to silence the missing-skills tip). Nothing is installed
  unless this command is run.
- **MCP server for AI agents.** `npx @srivarsank/glide mcp install --agent all` (optionally with
  `--project <dir>`) registers the 18-tool `glide` stdio MCP server (`npx -y @srivarsank/glide mcp`)
  for Claude Code, Cursor, and VS Code.
- **The separate command.** `npx @srivarsank/glide` starts the editor on its own port
  (`http://localhost:7777`, which 302-redirects to `http://127.0.0.1:7777/` for loopback origin
  isolation when `remoteAccess` is unset; pass `-p <port>`, `--port <port>`, or `--port=<port>`
  to change the editor port) and shows the app through a proxy. With no target-port argument
  it looks for the dev server on common ports; `npx @srivarsank/glide 3000` names one (use this for
  Next.js or when the editor cannot be served from the dev server). Pass
  `glideSourceStamping({ editor: false })` to turn off `/__glide/` and keep only source stamps.
- **Settings.** `glide.config.json` (or `.ts`, `.mts`, `.cts`, `.js`, `.mjs`, `.cjs`) in the project root can set `port`,
  `targetPort`, `historyLimit`, `snapThresholdPx`, `defaultViewport`, `remoteAccess`,
  `selfWriteDebounceMs`, `maxGapDetection`, `maxDistanceIndicator`, `sourceAttribute`,
  `hoverAttribute`, `selectedAttribute`, `editorTheme`, and `sidebarWidth`.

## What works after setup

| File type | Class, inline style, text, attributes, change tag, drag and resize | Structural & JSX-only edits |
|:---|:---|:---|
| JSX / TSX | Yes | Full suite (insert, delete, move, group/ungroup, arrange, duplicate, paste, pasteboard, `extract_component`, `insert_markup`, `insert-asset`, `clipboard-paste`) |
| Vue, Svelte, Astro | Yes | Insert, delete, move only |
| HTML | Yes, in projects with no UI framework | Insert, delete, move only |

## When it does not work

| The user sees | Cause | Fix |
|:---|:---|:---|
| No `Glide:` line in the terminal | The plugin is not in the config that the dev server uses | Check the import and the plugin list; restart the dev server |
| Elements select, but the properties panel is inactive | No source stamps | Same as above. A dev server that was already running must be restarted |
| "Could not reach dev server" at port 7777 | The separate command points at the wrong port | Type the app's address in the editor's URL field and press Enter, or restart with the port as argument |
| The editor says "Disconnected" | It was opened from a host that is not allowed | Open the printed address. Other hosts need `remoteAccess` in `glide.config.json` |
| A Svelte or Astro page fails to compile after the plugin was added | An old Glide version stamped tags that it must not | Update `@srivarsank/glide` |
| A save gives `UNSUPPORTED_OPERATION` | Glide cannot make that edit exactly | Not a setup problem. See the `glide` skill |

A script checks your Node.js version, Vite/Astro/Next.js setup (`vite.config.{ts,js,cjs,mjs,mts,cts}`, `astro.config.{mjs,js,cjs,ts,mts,cts}`, or plugin-free Next.js), `.gitignore`, and installed skills:

```bash
node <glide skill folder>/scripts/verify-setup.mjs              # check current directory
node <glide skill folder>/scripts/verify-setup.mjs --cwd <dir>  # check another project folder
node <glide skill folder>/scripts/verify-setup.mjs --json       # print one JSON result object
node <glide skill folder>/scripts/verify-setup.mjs --help       # show usage (-h / --help)
```
