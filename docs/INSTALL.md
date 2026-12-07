# Glide Installation & Integration Guide

Add **Glide** (`@srivarsank/glide`) — a local code-native visual editor — to Vite projects (React, Vue, Svelte, Astro, or plain HTML) or Next.js dev servers.

> **For AI Agents**: See [skills/glide-setup/SKILL.md](../skills/glide-setup/SKILL.md) for autonomous setup, preflight checks, and troubleshooting.

---

## Requirements

- **Node.js 22.22.0 or later** (`node -v`)
- **Vite 6, 7, or 8** (including Astro and SvelteKit), **or** a **Next.js** dev server (standalone mode, no Vite plugin required)

---

## Quick Start (Vite & Astro)

### 1. Install

```bash
npm install -D @srivarsank/glide
```

### 2. Add the Vite Plugin

> The export name is **`glideSourceStamping`** — not `glide`. Keep your existing framework plugin in place.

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
<summary><strong>Vue, Svelte, Astro, and plain HTML examples</strong></summary>

**Vue** (`vite.config.ts`):
```ts
import { defineConfig } from 'vite';
import vue from '@vitejs/plugin-vue';
import { glideSourceStamping } from '@srivarsank/glide/vite-plugin';

export default defineConfig({ plugins: [vue(), glideSourceStamping()] });
```

**Svelte** (`vite.config.ts`):
```ts
import { defineConfig } from 'vite';
import { svelte } from '@sveltejs/vite-plugin-svelte';
import { glideSourceStamping } from '@srivarsank/glide/vite-plugin';

export default defineConfig({ plugins: [svelte(), glideSourceStamping()] });
```

**Astro** (`astro.config.mjs`):
```ts
import { defineConfig } from 'astro/config';
import { glideSourceStamping } from '@srivarsank/glide/vite-plugin';

export default defineConfig({
  vite: { plugins: [glideSourceStamping()] },
});
```

**Plain HTML** (`vite.config.ts`, no framework plugin needed):
```ts
import { defineConfig } from 'vite';
import { glideSourceStamping } from '@srivarsank/glide/vite-plugin';

export default defineConfig({ plugins: [glideSourceStamping()] });
```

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

Vite prints the loopback editor URL in your terminal:

```text
[Glide] Editor: http://127.0.0.1:5173/__glide/
```

Open that `127.0.0.1` URL. Glide serves the editor on `127.0.0.1` while loading your app on `localhost` so app scripts stay origin-isolated from the editor session. Opening `http://localhost:5173/__glide/` redirects automatically.

---

## Standalone Mode & Next.js Dev Servers

### Next.js (No Vite Plugin Needed)

Start your Next.js dev server, then attach Glide to its port in a second terminal:

```bash
npx @srivarsank/glide 3000
```

In development, Glide resolves elements through React's owner stack and your dev server's source maps. Component call sites (such as `<Card>`) stay read-only; edit the element in the component's own file. Production builds do not carry owner stacks, and Vue, Svelte, and Astro still require `glideSourceStamping()` in Vite.

### Standalone Proxy Mode for Vite

To run the editor on its own port (`http://localhost:7777`) instead of `/__glide/`:

```bash
npx @srivarsank/glide        # auto-detects common dev server ports
npx @srivarsank/glide 5173   # explicit target port
```

Keep `glideSourceStamping()` in your Vite config so elements stay stamped. Pass `glideSourceStamping({ editor: false })` if you want to disable `/__glide/` while keeping source stamping active.

---

## AI Agent Skills & MCP Server

Install the three bundled coding-agent skills (`glide`, `glide-component-segregator`, `glide-setup`):

```bash
npx @srivarsank/glide install-skills --agent all
```

Register Glide's 18-tool stdio MCP server for Claude Code (`.mcp.json`), Cursor (`.cursor/mcp.json`), and VS Code (`.vscode/mcp.json`):

```bash
npx @srivarsank/glide mcp install --agent all
```

For Codex CLI:

```bash
codex mcp add glide -- npx -y @srivarsank/glide mcp
```

Or run the MCP bridge directly in any stdio-compatible client:

```bash
npx -y @srivarsank/glide mcp
```

---

## Configuration (Optional)

Create `glide.config.json` (or `.ts`, `.js`, `.mjs`) in your project root:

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

---

## Auto-Generated Files

| File | Purpose | Commit to Git? |
|---|---|---|
| `glide-components.json` | Live component registry (refreshes within 300 ms while Glide runs) | No — add to `.gitignore` |

Glide writes drag and resize changes directly into your source files. There is no `glide-positions.json` sidecar file; older projects that still have one can delete it.

---

## Package Exports

| Import Path | Export | Purpose |
|---|---|---|
| `@srivarsank/glide` | `GlideServer`, adapters, AST writers | Programmatic API |
| `@srivarsank/glide/vite-plugin` | `glideSourceStamping()` | Vite plugin (source stamping, bridge injection, `/__glide/` editor) |
| `@srivarsank/glide/babel-plugin` | default export | Babel plugin for JSX `data-gl-source` stamping |

---

## Troubleshooting

| Problem | Cause & Solution |
|---|---|
| `{ glide } is not exported` | Import `{ glideSourceStamping }` from `@srivarsank/glide/vite-plugin`. |
| No `[Glide] Editor:` line on startup | Add `glideSourceStamping()` to the active Vite/Astro config and restart `npm run dev`. |
| Elements select, properties disabled | The dev server was not restarted after adding the plugin, or a Next.js page is running a production build. Restart `npm run dev`. |
| `UNMAPPED_SOURCE` (Next.js) | The owner-stack position is a component call site or the source map is stale. Re-select the element or edit the component file directly. |
| `STALE_DIGEST` / `STALE_NODE` | The file changed on disk after selection. Re-select the element on the canvas. |
| `UNSUPPORTED_OPERATION` | Target uses a dynamic binding (`:class`, `class:list`, `{...spread}`) or an unsupported template operation. Edit directly in source. |
| Editor says `Disconnected` | Open the exact `http://127.0.0.1:<port>/__glide/` URL printed in your terminal, or allow the host via `remoteAccess` in `glide.config.json`. |
| Port conflict on `7777` | Run `PORT=8888 npx @srivarsank/glide` or set `"port"` in `glide.config.json`. |
