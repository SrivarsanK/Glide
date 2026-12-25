<p align="center">
  <a href="../../README.md"><b>README</b></a>
  &nbsp;·&nbsp;
  <a href="../README.md"><b>Docs index</b></a>
  &nbsp;·&nbsp;
  <a href="../INSTALL.md"><b>Install guide</b></a>
  &nbsp;·&nbsp;
  <a href="#before-you-start"><b>Before you start</b></a>
  &nbsp;·&nbsp;
  <a href="#setup"><b>Setup</b></a>
  &nbsp;·&nbsp;
  <a href="#your-first-visual-edit"><b>First edit</b></a>
  &nbsp;·&nbsp;
  <a href="#what-glide-can-and-cannot-edit"><b>Limits</b></a>
  &nbsp;·&nbsp;
  <a href="#troubleshooting"><b>Troubleshooting</b></a>
</p>

<p align="center">
  <img src="../../.github/assets/docs/divider.svg" alt="" width="100%">
</p>

# Astro starter guide

Set up **Glide** (`@srivarsank/glide`) in an Astro project and save your first visual edit straight into a `.astro` page. Astro runs on Vite, so Glide opens right at `/__glide/` on your Astro dev port (`4321`) and leaves frontmatter, `<script>`, and `<style>` blocks untouched.

<p align="center">
  <img src="../../.github/assets/docs/divider.svg" alt="" width="100%">
</p>

## Before you start

- **Node.js `22.22.0` or newer.** Check with `node -v`.
- **An Astro project** (`npm run dev`). Need a fresh test project?
  ```bash
  npm create astro@latest glide-astro-test
  cd glide-astro-test
  ```

<p align="center">
  <img src="../../.github/assets/docs/divider.svg" alt="" width="100%">
</p>

## Setup

### 1. Run automatic setup

Run one command inside your Astro project folder:

```bash
npx @srivarsank/glide setup
```

This installs `@srivarsank/glide` if needed, wires `vite: { plugins: [glideSourceStamping()] }` into your existing `astro.config.*` without removing your integrations or reformatting your file, and adds `glide-components.json` to `.gitignore`.

<details>
<summary><strong>Prefer to edit <code>astro.config.mjs</code> by hand?</strong></summary>

<br>

1. Install Glide:
   ```bash
   npm install -D @srivarsank/glide
   ```
2. Add `glideSourceStamping()` under `vite.plugins` in `astro.config.mjs` (keep all existing `integrations` and options; the plugin does nothing during `astro build`):
   ```js
   // astro.config.mjs
   import { defineConfig } from 'astro/config';
   import { glideSourceStamping } from '@srivarsank/glide/vite-plugin';

   export default defineConfig({
     vite: {
       plugins: [glideSourceStamping()],
     },
   });
   ```
3. Add `glide-components.json` to `.gitignore`.

</details>

### 2. Start Astro and open Glide

```bash
npm run dev
```

Open `http://localhost:4321/__glide/` (or the `Glide:` URL printed in your terminal). Astro redirects the editor tab to `http://127.0.0.1:4321/__glide/` while your site loads on `localhost`.

> [!TIP]
> Glide discovers routes from `src/pages/**/*.{astro,md,mdx}` automatically (skipping files and folders starting with `_`), so your pages show up in the route switcher with zero extra config.

<p align="center">
  <img src="../../.github/assets/docs/divider.svg" alt="" width="100%">
</p>

## Your first visual edit

### 1. Add a sample page (optional for existing apps)

Create `src/pages/glide-test.astro`:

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

### 2. Edit the heading text

1. Check the topbar writeback toggle and select **Staged** mode so you can review the edit before saving (Glide remembers the last mode you chose; if you previously selected **Instant**, edits save immediately).
2. Pick `/glide-test` in the topbar route switcher and click the `<h1>`.
3. In the right **Design** panel, change its text to `Hello from Glide`.
4. Click **Apply Changes** in the bottom bar to write the edit to disk (switch the topbar toggle to **Instant** whenever you want edits to save on every change).
5. Open the **WATCH AST** drawer (press `D` or click **AST DIFF**) to see the exact diff in `src/pages/glide-test.astro`:

```diff
     <main class="card">
-      <h1 class="heading">Welcome to Astro</h1>
+      <h1 class="heading">Hello from Glide</h1>
       <p class="lede">Edit this page visually with Glide.</p>
     </main>
```

Only the heading text changed. Your frontmatter (`--- ... ---`), `<script>`, and `<style>` blocks stayed byte-identical.

<p align="center">
  <img src="../../.github/assets/docs/divider.svg" alt="" width="100%">
</p>

## What Glide can and cannot edit

### Supported in `.astro` files

- Static `class="..."` and static `style="..."` attributes
- Plain text (elements with no `{expressions}` or child tags inside)
- Static HTML attributes (`href`, `alt`, `id`, and similar)
- Changing an HTML tag (`retag`)
- Inserting, deleting, and moving elements (a component with a closing tag can be deleted, moved, or given a child)

### Refused (`UNSUPPORTED_OPERATION`) so dynamic Astro logic stays safe

- `class:list` or any `<attr>:*` directive
- Dynamic expressions (`class={...}`, ``class=`...` ``, `{attr}`, `style={{...}}`, `{...spread}`)
- `set:html` and `set:text`
- Text containing `{expressions}` or nested child tags
- Style/text/attribute edits directly on a capitalized component tag like `<Card />` (edit elements inside `Card.astro` instead)
- JSX-only operations (`group`, `duplicate`, `extract_component`, pasteboard)

### React / JSX islands inside Astro

Components written as `.tsx` or `.jsx` islands (for example with `client:load`) use Glide's JSX writer and get the full JSX feature set (`group`, `duplicate`, `extract_component`, `cn`/`clsx`/`cva`).

Full rules live in [Framework adapters and write-back rules](../../skills/glide/references/framework-adapters.md#4-astro-components-packagesadaptersastro).

<p align="center">
  <img src="../../.github/assets/docs/divider.svg" alt="" width="100%">
</p>

## Troubleshooting

| What you see | How to fix it |
| --- | --- |
| `/__glide/` returns 404 | Confirm `glideSourceStamping()` is under `vite.plugins` in `astro.config.*` (run `npx @srivarsank/glide setup`) and restart `npm run dev`. |
| Canvas changed, but `.astro` file did not | Click **Apply Changes** in the bottom bar (Glide defaults to **Staged** mode). |
| Edit refused with `UNSUPPORTED_OPERATION` | The element uses dynamic syntax (`class:list`, `class={...}`, `{...spread}`) or is a component tag. Edit dynamic syntax in code. |
| Text edit refused | The element contains an expression (`{title}`) or child tags. Only plain literal text can be edited inline. |
| `CONFLICT`, `STALE_NODE` or `STALE_DIGEST` | The element changed on disk after selection. Click the element again and retry. |
| Warnings during `npm install` (such as `EBADENGINE`, `audit`, or `allow-scripts`) | See [Install warnings and conflicts](../INSTALL.md#install-warnings-and-conflicts). |
