<p align="center">
  <a href="../../README.md"><b>README</b></a>
  &nbsp;·&nbsp;
  <a href="../README.md"><b>Docs index</b></a>
  &nbsp;·&nbsp;
  <a href="../INSTALL.md"><b>Install guide</b></a>
  &nbsp;·&nbsp;
  <a href="#setup"><b>Setup</b></a>
  &nbsp;·&nbsp;
  <a href="#your-first-visual-edit"><b>First edit</b></a>
  &nbsp;·&nbsp;
  <a href="#astro-write-back-boundaries"><b>Boundaries</b></a>
  &nbsp;·&nbsp;
  <a href="#troubleshooting"><b>Troubleshooting</b></a>
</p>

<p align="center">
  <img src="../../.github/assets/docs/divider.svg" alt="" width="100%">
</p>

# Astro + Glide Starter Guide

Run **Glide** (`@srivarsank/glide`) inside an Astro dev server. Astro builds on Vite, so Glide attaches through the same `glideSourceStamping()` plugin and serves its editor at `/__glide/` on the Astro dev port.

Astro templates have their own write-back rules. Static markup is fully editable, while frontmatter, `<script>`, and `<style>` stay untouched and dynamic template syntax is refused. Knowing which is which before your first edit saves you from avoidable `UNSUPPORTED_OPERATION` errors.

<p align="center">
  <img src="../../.github/assets/docs/divider.svg" alt="" width="100%">
</p>

## Prerequisites

- **Node.js `>= 22.22.0`** (check with `node -v`, matching `package.json`).
- **An Astro project** with a working dev server (`npm run dev`). To create one:

```bash
npm create astro@latest glide-astro-test
cd glide-astro-test
```

<p align="center">
  <img src="../../.github/assets/docs/divider.svg" alt="" width="100%">
</p>

## Setup

### 1. Install Glide

```bash
npm install -D @srivarsank/glide
```

### 2. Add the Plugin to `astro.config.mjs`

Astro passes Vite plugins through its `vite` option. The export name is **`glideSourceStamping`**, not `glide`:

```js
// astro.config.mjs
import { defineConfig } from 'astro/config';
import { glideSourceStamping } from '@srivarsank/glide/vite-plugin';

export default defineConfig({
  vite: { plugins: [glideSourceStamping()] },
});
```

Keep any integrations you already use (`integrations: [react()]` and so on) alongside the `vite` option. In production builds, `glideSourceStamping()` is a no-op.

### 3. Ignore `glide-components.json`

While Glide runs, it writes and refreshes `glide-components.json` in the project root as a live component index. Add it to `.gitignore`:

```gitignore
glide-components.json
```

### 4. Start Astro and Open the Editor

```bash
npm run dev
```

Open the loopback editor URL printed in your terminal, such as `http://127.0.0.1:4321/__glide/` (Astro's default port is `4321`). Opening the `localhost` form redirects to `127.0.0.1` automatically.

> [!TIP]
> Glide discovers Astro routes automatically from `src/pages/**/*.{astro,md,mdx}`, skipping files and folders whose names start with `_`. They appear in the editor's route list without any configuration.

<p align="center">
  <img src="../../.github/assets/docs/divider.svg" alt="" width="100%">
</p>

## Your First Visual Edit

### 1. Add a Static Page

Create `src/pages/glide-test.astro` with frontmatter, static markup, and a scoped `<style>` block:

```astro
---
// src/pages/glide-test.astro
const title = 'Glide + Astro';
---
<html lang="en">
  <head>
    <title>{title}</title>
  </head>
  <body>
    <main class="card">
      <h1 class="heading">Welcome to Astro</h1>
      <p class="lede">Edit this page visually with Glide.</p>
    </main>
  </body>
</html>

<style>
  .card { max-width: 36rem; margin: 4rem auto; }
  .heading { font-size: 2rem; }
</style>
```

### 2. Edit the Heading Text

1. Open the `/glide-test` route in the editor and click the `<h1>`.
2. Change its text to `Hello from Glide`.
3. Click **Apply Changes** in the staged edits bar (a fresh editor defaults to **Staged** mode; switch the topbar writeback toggle to **Instant** to write on each change).

The **`WATCH AST`** drawer (toggle with **`D`**) shows the exact change written to `src/pages/glide-test.astro`:

```diff
 ---
 // src/pages/glide-test.astro
 const title = 'Glide + Astro';
 ---
 <html lang="en">
   <head>
     <title>{title}</title>
   </head>
   <body>
     <main class="card">
-      <h1 class="heading">Welcome to Astro</h1>
+      <h1 class="heading">Hello from Glide</h1>
       <p class="lede">Edit this page visually with Glide.</p>
     </main>
   </body>
 </html>

 <style>
   .card { max-width: 36rem; margin: 4rem auto; }
   .heading { font-size: 2rem; }
 </style>
```

Only the edited text node changes. The frontmatter, the `<style>` block, and the rest of the file are written back byte for byte. Glide masks frontmatter, comments, `<script>`, `<style>`, `<textarea>`, and `<title>` bodies, so an edit never lands inside them.

<p align="center">
  <img src="../../.github/assets/docs/divider.svg" alt="" width="100%">
</p>

## Astro Write-Back Boundaries

The full rules are in [Framework adapters & write-back rules](../../skills/glide/references/framework-adapters.md#4-astro-components-packagesadaptersastro). In short:

### Supported

- Static `class` and static `style` attributes
- The text of an element that holds only literal text
- Other static attributes
- `retag` (changing an element's tag name)
- `insert`, `delete`, and `move`. A component with a closing tag can be deleted, moved, or given a child.

### Refused with `UNSUPPORTED_OPERATION`

- `class:list` and any other `<attr>:*` directive
- Expression attributes such as `class={...}`, template literals (`` class=`...` ``), and shorthand `{attr}`
- `style={{...}}`
- `set:html` and `set:text`
- `{...spread}` attributes and duplicate attributes
- Text that contains expressions or child elements
- Class, style, text, attribute, or retag edits on a capitalized component tag such as `<Card />`. Select an element inside the component, or open the component's own `.astro` file.
- JSX-only operations: `group`, `duplicate`, `extract_component`, and the pasteboard

When an edit is refused, make it in source. Keeping the parts you want to edit visually as static markup (`class="..."` rather than `class:list={...}`) keeps them editable.

### Framework Islands

Components written as `.tsx` or `.jsx` islands (for example React components hydrated with `client:load`) are edited by Glide's JSX writer, so they get full JSX support, including `group`, `duplicate`, `extract_component`, and `cn`/`clsx` class expressions. Open or select elements inside the island's own file to use them.

<p align="center">
  <img src="../../.github/assets/docs/divider.svg" alt="" width="100%">
</p>

## Troubleshooting

| Symptom | Cause & Solution |
| --- | --- |
| `/__glide/` returns 404 | `glideSourceStamping()` is not in `vite.plugins` of `astro.config.mjs`, or it was passed `{ editor: false }`. Add it and restart `npm run dev`. |
| Elements select, but edits are refused | The element uses dynamic syntax (`class:list`, `class={...}`, `{...spread}`) or is a component tag. See [the boundaries above](#astro-write-back-boundaries). |
| Text edit refused | The element contains an expression (`{title}`) or child elements. Only elements holding literal text are editable as text. |
| A page is missing from the route list | Files and folders under `src/pages/` whose names start with `_` are skipped, matching Astro's routing. |
| `STALE_DIGEST` or `STALE_NODE` | The file changed on disk after you selected the element. Click the element again before saving. |

For `glide.config.json`, MCP setup, and other frameworks, see the [Installation & integration guide](../INSTALL.md).
