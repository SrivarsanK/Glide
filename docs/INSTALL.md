<p align="center">
  <img src="../.github/assets/docs/install-modes.svg" alt="Three ways to run Glide: hosted at /__glide/ inside Vite or Astro, standalone CLI proxy on port 7777, or plugin-free Next.js dev server attachment via React owner stacks." width="100%">
</p>

<p align="center">
  <img alt="Node.js 22.22 or later" src="https://img.shields.io/badge/node-%E2%89%A5%2022.22-272930?style=for-the-badge&logo=nodedotjs&logoColor=F5F6F8&labelColor=0E0F12">
  <img alt="Vite 6 to 8" src="https://img.shields.io/badge/vite-6%20%7C%207%20%7C%208-16181F?style=for-the-badge&logo=vite&logoColor=F5F6F8&labelColor=0E0F12">
  <img alt="Next.js Dev Servers" src="https://img.shields.io/badge/Next.js-dev%20server-16181F?style=for-the-badge&logo=nextdotjs&logoColor=F5F6F8&labelColor=0E0F12">
  <img alt="18 MCP Tools" src="https://img.shields.io/badge/MCP-18%20tools-272930?style=for-the-badge&labelColor=0E0F12">
</p>

<p align="center">
  <a href="../README.md"><b>README</b></a>
  &nbsp;·&nbsp;
  <a href="README.md"><b>Docs index</b></a>
  &nbsp;·&nbsp;
  <a href="#quick-start-vite--astro"><b>Vite &amp; Astro</b></a>
  &nbsp;·&nbsp;
  <a href="#standalone-mode--nextjs-dev-servers"><b>Next.js &amp; Proxy</b></a>
  &nbsp;·&nbsp;
  <a href="#ai-agent-skills--mcp-server"><b>Skills &amp; MCP</b></a>
  &nbsp;·&nbsp;
  <a href="#configuration-optional"><b>Config</b></a>
  &nbsp;·&nbsp;
  <a href="#troubleshooting"><b>Troubleshooting</b></a>
</p>

# Glide Installation & Integration Guide

> Doc version: Glide 3.2.1 · Checked 2026-12-20 · [Out of date? Report it](https://github.com/SrivarsanK/Glide/issues/new?template=doc_update.yml)

Add **Glide** (`@srivarsank/glide`), a local code-native visual editor, to Vite projects (React, Vue, Svelte, Astro, or plain HTML) or Next.js dev servers.

> [!TIP]
> **For AI Agents:** See [skills/glide-setup/SKILL.md](../skills/glide-setup/SKILL.md) for autonomous setup, preflight checks, and troubleshooting.

<p align="center">
  <img src="../.github/assets/docs/divider.svg" alt="" width="100%">
</p>

## Requirements

- **Node.js 22.22.0 or later** (`node -v`)
- **Vite 6, 7, or 8** (including Astro and SvelteKit), **or** a **Next.js** dev server (standalone mode, no Vite plugin required)

<p align="center">
  <img src="../.github/assets/docs/divider.svg" alt="" width="100%">
</p>

## Quick Start (Vite & Astro)

### 1. Install

```bash
npm install -D @srivarsank/glide
```

### 2. Add the Vite Plugin

> [!IMPORTANT]
> The export name is **`glideSourceStamping`**, not `glide`. Keep your existing framework plugin in place.

```ts
// vite.config.ts
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { glideSourceStamping } from '@srivarsank/glide/vite-plugin';

export default defineConfig({
  plugins: [react(), glideSourceStamping()],
});
```

For a complete React setup with Tailwind v4 and a first visual edit, see the [React + Vite + Tailwind v4 starter guide](guides/react-vite-starter.md).

For Tailwind v3 projects using a root config file, see the [Tailwind CSS v3 + Glide starter guide](guides/tailwind-v3-starter.md).

<details>
<summary><strong>Vue, Svelte, Astro, and plain HTML examples</strong></summary>

**Vue** (`vite.config.ts`):
```ts
import { defineConfig } from 'vite';
import vue from '@vitejs/plugin-vue';
import { glideSourceStamping } from '@srivarsank/glide/vite-plugin';

export default defineConfig({ plugins: [vue(), glideSourceStamping()] });
```

For a step-by-step walkthrough with a sample Single File Component and Vue write-back boundaries, see the [Vue 3 + Vite + Glide starter guide](guides/vue-starter.md).

**Svelte** (`vite.config.ts`):
```ts
import { defineConfig } from 'vite';
import { svelte } from '@sveltejs/vite-plugin-svelte';
import { glideSourceStamping } from '@srivarsank/glide/vite-plugin';

export default defineConfig({ plugins: [svelte(), glideSourceStamping()] });
```

SvelteKit uses `sveltekit()` from `@sveltejs/kit/vite` instead of `svelte()`. For a step-by-step walkthrough, see the [Svelte 5 & SvelteKit starter guide](guides/svelte-starter.md).

**Astro** (`astro.config.mjs`):
```ts
import { defineConfig } from 'astro/config';
import { glideSourceStamping } from '@srivarsank/glide/vite-plugin';

export default defineConfig({
  vite: { plugins: [glideSourceStamping()] },
});
```

New to Glide with Astro? The [Astro + Glide starter guide](guides/astro-starter.md) walks through a first edit and lists which Astro template syntax Glide can write back.

**Plain HTML** (`vite.config.ts`, no framework plugin needed):
```ts
import { defineConfig } from 'vite';
import { glideSourceStamping } from '@srivarsank/glide/vite-plugin';

export default defineConfig({ plugins: [glideSourceStamping()] });
```

For a step-by-step walkthrough with a first static HTML edit, see the [Plain HTML + Vite starter guide](guides/html-starter.md).

</details>

In production builds, `glideSourceStamping()` is a complete no-op: zero `data-gl-source` attributes, bridge scripts, or editor assets are emitted.

### 3. Ignore the Generated Component Index

Add `glide-components.json` to `.gitignore`:

```gitignore
glide-components.json
```

### 4. Start Your Dev Server & Open `/__glide/`

```bash
npm run dev
```

Vite prints the Glide editor URL directly below `Local:` in your terminal:

```text
  ➜  Local:   http://localhost:5173/
  ➜  Glide:   http://localhost:5173/__glide/  (React · Tailwind v4 · MCP)
```

> [!NOTE]
> Open `http://localhost:5173/__glide/` (or press `g + enter` in Vite's terminal). Glide automatically redirects the editor to an isolated loopback IP origin (`127.0.0.1` or `[::1]`) while loading your app on `localhost`, keeping app scripts origin-isolated from the editor session.

Once loaded, the **Hybrid Studio** workspace gives you a `40px` single-row topbar (branch/file menu, `Dev Target` port/URL popover, route switcher, `55`-preset Figma frame picker, Guides popover, `Instant | Staged`, `Live` preview, `-`/`+`/`Fit` zoom, and **Carbon Obsidian Dark** / **Daylight Ash Light** theme toggle), a `42px` 8-bit icon rail (`24×24` pixel-stepped SVGs for Layers, Pages, Assets, History, MCP Hub, and Code), `Design` / `Code` / `Tokens` inspector tabs, a collapsible `WATCH AST` diff drawer (`D`), and footer `Changelog` + multi-release npm `Updater` controls. See the [17-callout workspace map](../.github/assets/docs/editor-guide.png).

<p align="center">
  <img src="../.github/assets/docs/divider.svg" alt="" width="100%">
</p>

## Standalone Mode & Next.js Dev Servers

### Next.js (No Vite Plugin Needed)

Start your Next.js dev server, then attach Glide to its port in a second terminal:

```bash
npx @srivarsank/glide 3000
```

In development, Glide resolves elements through React's owner stack and your dev server's source maps. Component call sites (such as `<Card>`) stay read-only; edit the element in the component's own file. Production builds are not editable by Glide (both owner stacks and `glideSourceStamping()` are dev-only), and Vue, Svelte, and Astro still require `glideSourceStamping()` in Vite.

For a step-by-step walkthrough with a minimal App Router + Tailwind v4 (`@theme`) setup, see the [Next.js + Tailwind v4 quick-test guide](guides/nextjs-tailwind-v4.md).

### Standalone Proxy Mode for Vite

To run the editor on its own port (`http://localhost:7777`, which redirects to `http://127.0.0.1:7777/` for loopback origin isolation while the proxied app stays on `localhost`) instead of `/__glide/`:

```bash
npx @srivarsank/glide              # auto-detects common dev server ports
npx @srivarsank/glide 5173         # explicit target port
npx @srivarsank/glide -p 7778 5173 # custom editor port (--port also accepted)
```

Keep `glideSourceStamping()` in your Vite config so elements stay stamped. Pass `glideSourceStamping({ editor: false })` if you want to disable `/__glide/` while keeping source stamping active.

<p align="center">
  <img src="../.github/assets/docs/divider.svg" alt="" width="100%">
</p>

## AI Agent Skills & MCP Server

[Connect a coding agent and try three MCP workflows](guides/mcp-workflows.md) with Claude Code, Cursor, Codex CLI or Windsurf.

<p align="center">
  <img src="../.github/assets/docs/mcp-agents.svg" alt="Glide MCP server and agent skills connecting coding agents to Glide's 18-tool local server and shared undo stack." width="100%">
</p>

Install the three bundled coding-agent skills (`glide`, `glide-component-segregator`, `glide-setup`):

```bash
npx @srivarsank/glide install-skills --agent all
npx @srivarsank/glide install-skills --dry-run --json   # preview without writing
```

Register Glide's 18-tool stdio MCP server for Claude Code (`.mcp.json`), Cursor (`.cursor/mcp.json`), and VS Code (`.vscode/mcp.json`), and inspect configured entries and live reachability:

```bash
npx @srivarsank/glide mcp install --agent all
npx @srivarsank/glide mcp status
```

For Codex CLI:

```bash
codex mcp add glide -- npx -y @srivarsank/glide mcp
```

Or run the MCP bridge directly in any stdio-compatible client:

```bash
npx -y @srivarsank/glide mcp
```

Glide is listed in the Official MCP Registry as `io.github.SrivarsanK/glide` (manifest in [`server.json`](../server.json)).

<p align="center">
  <img src="../.github/assets/docs/divider.svg" alt="" width="100%">
</p>

## Configuration (Optional)

Create `glide.config.json` (or `.ts`, `.mts`, `.cts`, `.js`, `.mjs`, `.cjs`) in your project root:

```json
{
  "port": 7777,
  "targetPort": 5173,
  "historyLimit": 100,
  "snapThresholdPx": 4,
  "defaultViewport": {
    "width": 1440,
    "height": 1024
  }
}
```

Additional optional `GlideConfig` keys include `selfWriteDebounceMs`, `maxGapDetection`, `maxDistanceIndicator`, `sourceAttribute`, `hoverAttribute`, `selectedAttribute`, `editorTheme` (default studio palette; the topbar theme toggle switches between Carbon Obsidian Dark and Daylight Ash Light in `localStorage`), and `sidebarWidth`.

To allow connections from a remote dev host (such as a container or LAN address), configure `remoteAccess`:

```json
{
  "remoteAccess": {
    "bindAddress": "0.0.0.0",
    "allowedHosts": ["dev.internal:5173"],
    "allowedOrigins": ["http://dev.internal:5173"]
  }
}
```

> [!WARNING]
> Configuring `remoteAccess` disables the default `127.0.0.1` / `localhost` cross-origin isolation between the editor and the app preview. Only allow hosts and origins you trust.

<p align="center">
  <img src="../.github/assets/docs/divider.svg" alt="" width="100%">
</p>

## Auto-Generated Files

| File | Purpose | Commit to Git? |
|---|---|---|
| `glide-components.json` | Live component registry (refreshes within 300 ms while Glide runs) | No — add to `.gitignore` |

Glide writes drag and resize changes directly into your source files. There is no `glide-positions.json` sidecar file; older projects that still have one can delete it.

<p align="center">
  <img src="../.github/assets/docs/divider.svg" alt="" width="100%">
</p>

## Package Exports

| Import Path | Export | Purpose |
|---|---|---|
| `@srivarsank/glide` | `GlideServer`, adapters, AST writers | Programmatic API |
| `@srivarsank/glide/vite-plugin` | `glideSourceStamping()` | Vite plugin (source stamping, bridge injection, `/__glide/` editor) |
| `@srivarsank/glide/babel-plugin` | default export | Babel plugin for JSX `data-gl-source` stamping |

<p align="center">
  <img src="../.github/assets/docs/divider.svg" alt="" width="100%">
</p>

## Troubleshooting

| Problem | Cause & Solution |
|---|---|
| `{ glide } is not exported` | Import `{ glideSourceStamping }` from `@srivarsank/glide/vite-plugin`. |
| No `Glide:` line on startup | Add `glideSourceStamping()` to the active Vite/Astro config and restart `npm run dev`. |
| Elements select, properties disabled | The dev server was not restarted after adding the plugin, or a Next.js page is running a production build. Restart `npm run dev`. |
| `UNMAPPED_SOURCE` (Next.js) | The owner-stack position is a component call site or the source map is stale. Re-select the element or edit the component file directly. |
| `STALE_DIGEST` / `STALE_NODE` | The file changed on disk after selection. Re-select the element on the canvas. |
| `UNSUPPORTED_OPERATION` | Target uses a dynamic binding (`:class`, `class:list`, `{...spread}`) or an unsupported template operation. Edit directly in source. |
| Editor says `Disconnected` | Open the `Glide:` (or standalone `Editor:`) URL printed in your terminal (or check the **Dev Target** port popover in the topbar), or allow the host via `remoteAccess` in `glide.config.json`. |
| Port conflict on `7777` | Run `npx @srivarsank/glide -p 8888`, set `PORT=8888`, or set `"port"` in `glide.config.json`. |
