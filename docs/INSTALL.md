<p align="center">
  <img src="../.github/assets/docs/install-modes.svg" alt="Three ways to run Glide: hosted at /__glide/ inside Vite or Astro, standalone CLI proxy on port 7777, or plugin-free Next.js dev server attachment via React owner stacks." width="100%">
</p>

<p align="center">
  <img alt="Node.js 22.22 or later" src="https://img.shields.io/badge/node-%E2%89%A5%2022.22-272930?style=for-the-badge&logo=nodedotjs&logoColor=F5F6F8&labelColor=0E0F12">
  <img alt="Vite 5 or later" src="https://img.shields.io/badge/vite-%E2%89%A5%205-16181F?style=for-the-badge&logo=vite&logoColor=F5F6F8&labelColor=0E0F12">
  <img alt="Next.js Dev Servers" src="https://img.shields.io/badge/Next.js-dev%20server-16181F?style=for-the-badge&logo=nextdotjs&logoColor=F5F6F8&labelColor=0E0F12">
  <img alt="18 MCP Tools" src="https://img.shields.io/badge/MCP-18%20tools-272930?style=for-the-badge&labelColor=0E0F12">
</p>

<p align="center">
  <a href="../README.md"><b>README</b></a>
  &nbsp;·&nbsp;
  <a href="README.md"><b>Docs index</b></a>
  &nbsp;·&nbsp;
  <a href="#automatic-setup-recommended"><b>Auto setup</b></a>
  &nbsp;·&nbsp;
  <a href="#manual-setup"><b>Manual</b></a>
  &nbsp;·&nbsp;
  <a href="#nextjs-no-config-edit-needed"><b>Next.js</b></a>
  &nbsp;·&nbsp;
  <a href="#install-warnings-and-conflicts"><b>Install conflicts</b></a>
  &nbsp;·&nbsp;
  <a href="#troubleshooting"><b>Troubleshooting</b></a>
</p>

# Glide installation and setup guide

> Doc version: Glide 3.2.1 · Checked 2027-01-02 · [Out of date? Report it](https://github.com/SrivarsanK/Glide/issues/new?template=doc_update.yml)

Add **Glide** (`@srivarsank/glide`) to your web project in under a minute. Glide lets you click any element on your running app, edit styles or text visually, and save the exact change straight into your code file.

> [!TIP]
> **Using an AI coding agent?** See [skills/glide-setup/SKILL.md](../skills/glide-setup/SKILL.md) for autonomous setup and diagnostics.

<p align="center">
  <img src="../.github/assets/docs/divider.svg" alt="" width="100%">
</p>

## Before you start

Check two things in your terminal before installing:

1. **Node.js 22.22.0 or newer.** Run `node -v` to check. If your version is older than `v22.22.0`, install Node 22 LTS or newer from [nodejs.org](https://nodejs.org/) (or via `nvm` / `fnm` / `volta`).
2. **A supported framework:**

| Your project | How Glide connects | Extra compiler needed? |
| --- | --- | --- |
| **React + Vite** (Vite 5+) | Vite plugin (`glideSourceStamping()`) | None |
| **Vue 3.5+ + Vite** (Vite 5+) | Vite plugin (`glideSourceStamping()`) | Included with `vue` (`@vue/compiler-sfc` 3.5+) |
| **Svelte 5 / SvelteKit** (Vite 5+) | Vite plugin (`glideSourceStamping()`) | Included with `svelte` v5 (Svelte 4 is read-only) |
| **Astro** | Vite plugin inside `astro.config.*` | None |
| **Plain HTML + Vite** | Vite plugin (`glideSourceStamping()`) | None |
| **Next.js** | Standalone CLI (`npx @srivarsank/glide 3000`) | None (no config edit needed) |

<p align="center">
  <img src="../.github/assets/docs/divider.svg" alt="" width="100%">
</p>

## Automatic setup (recommended)

Open a terminal inside your project folder (the folder with `package.json`) and run one command:

```bash
npx @srivarsank/glide setup
```

### What `glide setup` does for you

- Detects your framework (React, Vue, Svelte, Astro, plain HTML, or Next.js) and your package manager (`npm`, `pnpm`, `yarn`, or `bun`).
- Installs `@srivarsank/glide` as a dev dependency if it is not installed yet (for Vite and Astro projects).
- Adds `glideSourceStamping()` to your existing `vite.config.*` or `astro.config.*`, or to the one your `dev` script selects with `--config` or a root folder, without reformatting your file or removing existing plugins. If your config is too dynamic to patch safely, or Glide cannot tell which one the script loads, it leaves them untouched and prints the exact two lines to paste.
- Adds `glide-components.json` to `.gitignore` so temporary component metadata stays out of Git.

Want to check what it will change before touching any file? Run a preview first:

```bash
npx @srivarsank/glide setup --dry-run
```

Want to wire AI agent skills and Glide's MCP server at the same time?

```bash
npx @srivarsank/glide setup --with-ai
```

> [!NOTE]
> **Why doesn't `npm install` edit your config automatically?**
> Modern package managers (`npm` 11+, `pnpm` 10+, and `bun`) block package install scripts by default for supply-chain security, and editing config files during `npm install` breaks CI builds. Keeping zero install scripts avoids `allow-scripts` warnings, and running `npx @srivarsank/glide setup` puts you in control.

### Start your app and open Glide

**Vite and Astro:**

1. Start your normal dev server:
   ```bash
   npm run dev
   ```
2. Look for the `Glide:` link printed below `Local:` in your terminal:
   ```text
     ➜  Local:   http://localhost:5173/
     ➜  Glide:   http://localhost:5173/__glide/  (React · Tailwind v4 · MCP)
   ```
   (Astro uses port `4321` by default: `http://localhost:4321/__glide/`.)
3. Open that URL in your browser (on Vite you can also press `g` then `Enter` in the terminal).

**Next.js (no Vite plugin is added):**

1. In **Terminal 1**, start Next.js with `npm run dev` (it will not print a `Glide:` link) and note the port it prints (usually `3000`, or `3001` if `3000` is busy).
2. In **Terminal 2** (inside the same project folder), attach Glide to that port: `npx @srivarsank/glide <port>` (for example `npx @srivarsank/glide 3000`, substituting the actual port printed by Next.js).
3. Open `http://localhost:7777` in your browser.

> [!NOTE]
> When you open `http://localhost:5173/__glide/`, Glide redirects the browser tab to `http://127.0.0.1:5173/__glide/` while your app preview runs on `localhost`. This is normal and keeps scripts in your app isolated from the editor.

### Your first visual edit (60 seconds)

1. Check the topbar writeback toggle and select **Staged** mode so you can review edits before saving (Glide remembers the last mode you chose, so if you previously switched to **Instant**, edits save immediately).
2. Click any text, button, or card on the canvas. A blue outline appears around the element.
3. In the right **Design** panel, change a value (such as background color, padding, or text content).
4. Look at the bottom bar and click **Apply Changes** to write the staged edit to disk. Switch the topbar toggle to **Instant** whenever you want edits to save right away.
5. Click **AST DIFF** at the bottom (or press `D`) to see the exact lines changed in your source file.

<p align="center">
  <img src="../.github/assets/docs/divider.svg" alt="" width="100%">
</p>

## Manual setup

If you prefer to wire Glide by hand instead of running `npx @srivarsank/glide setup`, follow these three steps.

### 1. Install Glide as a dev dependency

```bash
npm install -D @srivarsank/glide
```

### 2. Add `glideSourceStamping()` to your config

> [!IMPORTANT]
> The import name is **`glideSourceStamping`**, not `glide`. Keep your existing framework plugins (such as `react()`, `vue()`, or `svelte()`) in place. In production builds (`npm run build`), `glideSourceStamping()` does nothing at all.

**React** (`vite.config.ts`):

```ts
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { glideSourceStamping } from '@srivarsank/glide/vite-plugin';

export default defineConfig({
  plugins: [react(), glideSourceStamping()],
});
```

<details>
<summary><strong>Vue 3, Svelte 5 / SvelteKit, Astro, and plain HTML configs</strong></summary>

<br>

**Vue 3** (`vite.config.ts`):

```ts
import { defineConfig } from 'vite';
import vue from '@vitejs/plugin-vue';
import { glideSourceStamping } from '@srivarsank/glide/vite-plugin';

export default defineConfig({
  plugins: [vue(), glideSourceStamping()],
});
```

**Svelte 5** (`vite.config.ts`):

```ts
import { defineConfig } from 'vite';
import { svelte } from '@sveltejs/vite-plugin-svelte';
import { glideSourceStamping } from '@srivarsank/glide/vite-plugin';

export default defineConfig({
  plugins: [svelte(), glideSourceStamping()],
});
```

For **SvelteKit**, keep `sveltekit()` from `@sveltejs/kit/vite` instead of `svelte()`.

**Astro** (`astro.config.mjs`):

```js
import { defineConfig } from 'astro/config';
import { glideSourceStamping } from '@srivarsank/glide/vite-plugin';

export default defineConfig({
  vite: {
    plugins: [glideSourceStamping()],
  },
});
```

**Plain HTML** (`vite.config.ts`, no framework plugin needed):

```ts
import { defineConfig } from 'vite';
import { glideSourceStamping } from '@srivarsank/glide/vite-plugin';

export default defineConfig({
  plugins: [glideSourceStamping()],
});
```

</details>

### 3. Ignore `glide-components.json` in `.gitignore`

While Glide runs, it creates `glide-components.json` in your project root to index components. Add one line to `.gitignore`:

```gitignore
glide-components.json
```

### Framework walkthroughs

Pick a full step-by-step guide with a sample edit for your stack:

- [React + Vite + Tailwind v4](guides/react-vite-starter.md)
- [Tailwind CSS v3 + Vite](guides/tailwind-v3-starter.md)
- [Vue 3 + Vite](guides/vue-starter.md)
- [Svelte 5 and SvelteKit](guides/svelte-starter.md)
- [Astro](guides/astro-starter.md)
- [Plain HTML + Vite](guides/html-starter.md)
- [Next.js + Tailwind v4](guides/nextjs-tailwind-v4.md)

<p align="center">
  <img src="../.github/assets/docs/divider.svg" alt="" width="100%">
</p>

## Next.js (no config edit needed)

Next.js does not use Vite, so you do not need to install a plugin or edit `next.config.*`.

1. Optional: run `npx @srivarsank/glide setup` once to add `glide-components.json` to `.gitignore`.
2. In **Terminal 1**, start Next.js in dev mode and note the port it prints (usually `3000`, or `3001` if `3000` is busy):
   ```bash
   npm run dev
   ```
3. In **Terminal 2** (inside the same project folder), attach Glide using the port printed by Next.js (replace `3000` if Next.js started on another port):
   ```bash
   npx @srivarsank/glide 3000
   ```
4. Open `http://localhost:7777` in your browser.

Two things to know on Next.js:

- Glide works only against `next dev` (production builds strip React dev source maps).
- Click concrete HTML elements (`<button>`, `<h1>`, `<div>`) inside components. Clicking a component tag like `<Card />` selects it, but editing it stays read-only (`UNMAPPED_SOURCE`) until you edit inside `Card.tsx`.

See the [Next.js + Tailwind v4 walkthrough](guides/nextjs-tailwind-v4.md) for a full example.

<p align="center">
  <img src="../.github/assets/docs/divider.svg" alt="" width="100%">
</p>

## Standalone proxy mode (port 7777)

For Vite projects, `/__glide/` on your dev server port is the easiest option because everything runs in one terminal. If you prefer running Glide in a second terminal on port `7777`:

```bash
npx @srivarsank/glide              # auto-detects your running dev server port
npx @srivarsank/glide 5173         # point at an explicit port
npx @srivarsank/glide -p 7778 5173 # use port 7778 for Glide, targeting 5173
```

Keep `glideSourceStamping()` in your Vite or Astro config so elements remain editable. Pass `glideSourceStamping({ editor: false })` if you want to turn off `/__glide/` while keeping source stamping active.

<p align="center">
  <img src="../.github/assets/docs/divider.svg" alt="" width="100%">
</p>

## AI agent skills and MCP server

Glide includes three skills for coding agents (`glide`, `glide-component-segregator`, `glide-setup`) and an 18-tool local MCP server whose edits show up in the History panel, where you can undo each one.

Wire both skills and MCP in one command:

```bash
npx @srivarsank/glide setup --with-ai
```

Or run each installer separately:

```bash
# Install agent skills into .agents/skills (and .claude/skills / .cursor/rules when present)
npx @srivarsank/glide install-skills --agent all

# Register the 18-tool MCP server for Claude Code, Cursor, and VS Code
npx @srivarsank/glide mcp install --agent all

# Check configured clients and live server reachability (read-only)
npx @srivarsank/glide mcp status
```

For Codex CLI:

```bash
codex mcp add glide -- npx -y @srivarsank/glide mcp
```

See [Use Glide from a coding agent](guides/mcp-workflows.md) for three hands-on workflows.

<p align="center">
  <img src="../.github/assets/docs/divider.svg" alt="" width="100%">
</p>

## Install warnings and conflicts

When you run `npm install -D @srivarsank/glide`, npm audits your entire project at the same time and prints warnings from every package in your `package.json`, not just Glide. Here is how to read and fix each common warning:

### `npm warn EBADENGINE Unsupported engine`

Look at the `package:` line inside the warning:

```text
npm warn EBADENGINE   package: 'your-app@0.0.1',
npm warn EBADENGINE   required: { node: '>=22.23.4 <25' },
npm warn EBADENGINE   current: { node: 'v26.12.1', npm: '11.16.0' }
```

- **If `package:` is your own project or another library** (for example `your-app@0.0.1`): your project's `package.json` `"engines"` field disagrees with your installed Node version. Either switch Node versions to match your project (for example with `nvm use 22`) or widen `"engines.node"` in your project's `package.json`.
- **If `package:` is `@srivarsank/glide`:** your Node version is older than `22.22.0`. Upgrade to Node 22.22+ (Glide has no upper Node version cap).

### `npm warn allow-scripts`

```text
npm warn allow-scripts 1 package has install scripts not yet covered by allowScripts:
npm warn allow-scripts   workerd@1.20261127.1 (install: (install scripts present))
```

Glide has **zero install scripts** across all of its runtime dependencies, so it never triggers `allow-scripts`. Any package listed under `allow-scripts` (such as `workerd`, `esbuild`, or `sharp`) comes from another dependency in your project. Review it with `npm approve-scripts --allow-scripts-pending` only if you trust that package.

### `N vulnerabilities (moderate, high)`

`npm install` prints the audit total for your whole `node_modules` tree. Run `npm audit` to see which dependency actually owns each alert. Glide's own runtime dependencies ship with zero vulnerabilities. Avoid blindly running `npm audit fix --force`, because `--force` can downgrade major framework versions (for example downgrading Astro or Vite).

### `ERESOLVE unable to resolve dependency tree`

Glide avoids peer dependency clashes in three ways:

- `vite` is an optional peer dependency matching `>=5.0.0`.
- Vue (`@vue/compiler-sfc`) and Svelte (`svelte`) compilers are **not** bundled as hard dependencies. Glide loads them from your project: Vue's when it indexes or edits `.vue` files, and Svelte's when it edits `.svelte` files or an agent asks for one element of one, so React, Next.js, Astro, and HTML projects never pull in Vue or Svelte packages.
- Editor icons (`lucide.js`) and Inter fonts are bundled inside Glide's `dist/assets/` instead of adding thousands of files to your `node_modules`.

If you still see `ERESOLVE` from two other packages already in your project, inspect which two packages conflict in the npm error lines first. As a last resort on npm, you can pass `--legacy-peer-deps` to `npm install -D @srivarsank/glide --legacy-peer-deps`.

### Missing Vue or Svelte compiler when editing

- **Vue:** Glide requires `@vue/compiler-sfc` 3.5 or newer, which is installed automatically by `vue@^3.5`. If you see `Editing .vue files requires @vue/compiler-sfc 3.5 or newer`, upgrade or install `vue@^3.5`; if your project also lists `@vue/compiler-sfc` directly in `package.json`, upgrade `@vue/compiler-sfc@^3.5` as well (upgrading `vue` alone can leave a direct `@vue/compiler-sfc` pin on an older version, which Glide resolves first).
- **Svelte:** Glide requires **Svelte 5** (`svelte/compiler`). Svelte 4 projects can install Glide without any `npm install` conflict, but editing `.svelte` files requires upgrading to `svelte@^5`.

<p align="center">
  <img src="../.github/assets/docs/divider.svg" alt="" width="100%">
</p>

## Configuration (optional)

Most projects need no Glide config file at all. If you want to customize ports, default artboard size, or remote access, create `glide.config.json` (or `.ts`, `.mts`, `.cts`, `.js`, `.mjs`, `.cjs`) in your project root:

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

Every `GlideConfig` key, its default, and what it changes:

| Key | Default | What it changes |
| --- | --- | --- |
| `port` | `7777` | Port Glide's own editor and proxy server listens on in standalone mode (`npx @srivarsank/glide`). |
| `targetPort` | `5173` | Port your app's dev server runs on, which the editor previews and the standalone proxy forwards to. |
| `remoteAccess` | unset | Lets a browser on another host reach the editor; see [the remote access guide](https://github.com/SrivarsanK/Glide/blob/main/docs/guides/remote-access.md). |
| `historyLimit` | `100` | How many edits you can undo; the server keeps it in the range `1`–`1000`. |
| `selfWriteDebounceMs` | `3000` | Nothing yet: no code under `packages/` reads this key. |
| `snapThresholdPx` | `4` | How near, in pixels, a dragged element's edges must come to another edge or guide before they snap together. |
| `maxGapDetection` | `500` | How wide, in pixels, the gap between two neighbouring elements may be and still act as a snap target. |
| `maxDistanceIndicator` | `120` | How far away, in pixels, a neighbouring element may be and still get a measurement line while you drag. |
| `sourceAttribute` | `data-gl-source` | Attribute Glide stamps on elements to record the source file, line, and column they came from. |
| `hoverAttribute` | `data-glide-hover` | Attribute the page bridge marks the element under the pointer with. |
| `selectedAttribute` | `data-glide-selected` | Attribute the page bridge marks the selected element with. |
| `editorTheme` | `{ accentColor: '#38BDF8', bgCanvas: '#0E0F12', bgPanel: '#16171C', borderColor: '#2F323B', fontFamily: "'Geist Variable', 'Inter', system-ui, sans-serif" }` | Colours of the editor UI: the nested `accentColor` for highlights, `bgCanvas` and `bgPanel` for the canvas and panels, and `borderColor` for borders; the nested `fontFamily` key has no effect yet. |
| `defaultViewport` | `{ width: 1440, height: 1024 }` | Size in pixels of the artboard the editor opens with, from the nested `width` and `height` keys. |
| `sidebarWidth` | `260` | Width in pixels of the editor's sidebar. |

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

## Auto-generated files

| File | Purpose | Commit to Git? |
| --- | --- | --- |
| `glide-components.json` | Live component index (refreshes within 300 ms while Glide runs) | No. Add to `.gitignore` (`glide setup` does this for you). |

Glide writes every visual edit directly into your source files. There is no `glide-positions.json` sidecar file; older projects that still have one can delete it.

<p align="center">
  <img src="../.github/assets/docs/divider.svg" alt="" width="100%">
</p>

## Package exports

| Import path | Export | Purpose |
| --- | --- | --- |
| `@srivarsank/glide` | `GlideServer`, adapters, AST writers | Programmatic API |
| `@srivarsank/glide/vite-plugin` | `glideSourceStamping()` | Vite plugin (source stamping, bridge injection, `/__glide/` editor) |
| `@srivarsank/glide/babel-plugin` | default export | Babel plugin for JSX `data-gl-source` stamping |

<p align="center">
  <img src="../.github/assets/docs/divider.svg" alt="" width="100%">
</p>

## Troubleshooting

| What you see | Why it happened | How to fix it |
| --- | --- | --- |
| Canvas changed, but my code file did not | Glide defaults to **Staged** mode so edits wait for confirmation | Click **Apply Changes** in the bottom bar, or switch the topbar toggle to **Instant**. |
| `{ glide } is not exported` | Wrong import name in config | Import `{ glideSourceStamping }` from `@srivarsank/glide/vite-plugin` (or run `npx @srivarsank/glide setup`). |
| No `Glide:` line when starting dev server | Plugin is missing from the active Vite or Astro config | Run `npx @srivarsank/glide setup` and restart `npm run dev`. |
| Elements highlight, but right panel is disabled | Dev server was not restarted after setup, or Next.js is running a production build | Stop and restart `npm run dev`. |
| `UNMAPPED_SOURCE` (Next.js) | You clicked a component wrapper like `<Card />` or the source map is stale | Click an inner HTML tag (`<button>`, `<h1>`), or edit the component file directly. |
| `CONFLICT`, `STALE_NODE` or `STALE_DIGEST` | The element was changed or removed by someone else after you selected it, or Glide restarted since | Click the element again on the canvas to refresh it, then retry. |
| `UNSUPPORTED_OPERATION` | The element uses a dynamic class/style (like `:class`, `class:list`, `{...spread}`) or a missing/older Vue/Svelte compiler | Edit dynamic bindings in code; for Vue/Svelte check that `vue@^3.5` or `svelte@^5` is installed. |
| Editor says `Disconnected` | Opened from a host that is not allowed | Open the exact `Glide:` URL printed in your terminal, or configure `remoteAccess` in `glide.config.json`. |
| Port `7777` is already in use | Another process is using port `7777` | Run `npx @srivarsank/glide -p 8888`, set `PORT=8888`, or set `"port"` in `glide.config.json`. |
