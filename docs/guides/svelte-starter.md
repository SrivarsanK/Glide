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
  <a href="#sveltekit-route-discovery"><b>Routes</b></a>
  &nbsp;·&nbsp;
  <a href="#your-first-edit"><b>First edit</b></a>
  &nbsp;·&nbsp;
  <a href="#what-glide-can-and-cannot-edit"><b>Limits</b></a>
  &nbsp;·&nbsp;
  <a href="#troubleshooting"><b>Troubleshooting</b></a>
</p>

<p align="center">
  <img src="../../.github/assets/docs/divider.svg" alt="" width="100%">
</p>

# Svelte 5 and SvelteKit starter guide

Set up **Glide** (`@srivarsank/glide`) in a Svelte 5 or SvelteKit app and save your first visual edit straight into a `.svelte` file. Glide edits only the markup you changed and leaves your `<script>` and `<style>` blocks exactly as written.

<p align="center">
  <img src="../../.github/assets/docs/divider.svg" alt="" width="100%">
</p>

## Before you start

- **Node.js `22.22.0` or newer.** Check with `node -v`.
- **Vite 5 or newer.**
- **Svelte 5** (either plain Vite + Svelte 5 or SvelteKit). Glide loads `svelte/compiler` from your project automatically. Svelte 4 projects can install Glide with no dependency conflicts, but `.svelte` write-back requires Svelte 5.
- **Sass** (`npm install -D sass`) only if you use `<style lang="scss">`.

<p align="center">
  <img src="../../.github/assets/docs/divider.svg" alt="" width="100%">
</p>

## Setup

### 1. Run automatic setup

Run one command inside your project folder:

```bash
npx @srivarsank/glide setup
```

This installs `@srivarsank/glide`, adds `glideSourceStamping()` after `svelte()` or `sveltekit()` in `vite.config.ts` without reformatting it, and adds `glide-components.json` to `.gitignore`.

<details>
<summary><strong>Prefer to edit your Vite config by hand?</strong></summary>

<br>

1. Install Glide:
   ```bash
   npm install -D @srivarsank/glide
   ```
2. Add `glideSourceStamping()` to `vite.config.ts` (keep your existing Svelte plugin in place):

   **Plain Vite + Svelte:**
   ```ts
   // vite.config.ts
   import { defineConfig } from 'vite';
   import { svelte } from '@sveltejs/vite-plugin-svelte';
   import { glideSourceStamping } from '@srivarsank/glide/vite-plugin';

   export default defineConfig({
     plugins: [svelte(), glideSourceStamping()],
   });
   ```

   **SvelteKit:**
   ```ts
   // vite.config.ts
   import { defineConfig } from 'vite';
   import { sveltekit } from '@sveltejs/kit/vite';
   import { glideSourceStamping } from '@srivarsank/glide/vite-plugin';

   export default defineConfig({
     plugins: [sveltekit(), glideSourceStamping()],
   });
   ```
3. Add `glide-components.json` to `.gitignore`.

</details>

### 2. Start your dev server and open Glide

```bash
npm run dev
```

Vite prints the Glide URL right under `Local:` (usually `http://localhost:5173/__glide/`). Open it in your browser, or press `g` then `Enter` in Vite's terminal.

> [!NOTE]
> Want Glide on its own port (`7777`) instead of `/__glide/`? Keep `glideSourceStamping()` in `vite.config.ts` and run `npx @srivarsank/glide 5173` in a second terminal.

<p align="center">
  <img src="../../.github/assets/docs/divider.svg" alt="" width="100%">
</p>

## SvelteKit route discovery

In SvelteKit apps, Glide finds every `+page.svelte` under `src/routes` automatically and shows them in the route switcher and Pages panel:

| File | Route |
| --- | --- |
| `src/routes/+page.svelte` | `/` |
| `src/routes/about/+page.svelte` | `/about` |
| `src/routes/(app)/dashboard/+page.svelte` | `/dashboard` |
| `src/routes/blog/[slug]/+page.svelte` | `/blog/[slug]` (dynamic) |

- Layouts (`+layout.svelte`), loaders, and error pages are skipped.
- Route groups like `(app)` do not appear in the URL.
- Dynamic routes like `[slug]` can be opened as an artboard with the **+** button in the Pages panel, which prompts you for a sample value.

<p align="center">
  <img src="../../.github/assets/docs/divider.svg" alt="" width="100%">
</p>

## Your first edit

Create a small component (`src/lib/ProfileCard.svelte` in SvelteKit or `src/ProfileCard.svelte` in plain Vite) and render it on your page:

```svelte
<script lang="ts">
  let saved = $state(false);
</script>

<section class="card">
  <h2 class="card-title">Glide + Svelte</h2>
  <p class="card-copy">Select this card and change a class.</p>
  <button class="card-action" onclick={() => (saved = !saved)}>
    {saved ? 'Saved' : 'Save'}
  </button>
</section>

<style>
  .card {
    border-radius: 12px;
    padding: 24px;
  }
  .card-title {
    font-size: 20px;
  }
</style>
```

(If you use `<style lang="scss">`, install `sass` and enable `vitePreprocess()` in `svelte.config.js`. Glide keeps preprocessed `<style>` blocks untouched.)

1. Check the topbar writeback toggle and select **Staged** mode so you can review the edit before saving (Glide remembers the last mode you chose; in **Instant** mode edits save immediately).
2. Click the `<h2>` heading on the canvas.
3. In the right **Design** panel, open **Content** and change the text to `Glide + Svelte 5`.
4. Click **Apply Changes** in the bottom bar to write the edit to disk (switch the topbar toggle to **Instant** whenever you want edits to save right away).
5. Open the **WATCH AST** drawer at the bottom (press `D` or click **AST DIFF**) to see the exact diff:

```diff
  <section class="card">
-  <h2 class="card-title">Glide + Svelte</h2>
+  <h2 class="card-title">Glide + Svelte 5</h2>
   <p class="card-copy">Select this card and change a class.</p>
```

Only the heading text changed. Your `$state` rune, event handler, and `<style>` block stayed byte-identical.

<p align="center">
  <img src="../../.github/assets/docs/divider.svg" alt="" width="100%">
</p>

## What Glide can and cannot edit

### Supported in `.svelte` files

| Action | Example |
| --- | --- |
| Static `class` | `class="card"` updated with a new class or Tailwind utility |
| Static `style` | `style="padding: 24px"` updated to `style="padding: 32px"` |
| Plain literal text | `<h2>Glide</h2>` changed to `<h2>Glide 5</h2>` |
| Static HTML attributes | `href`, `alt`, `title`, `id`, and other allowlisted attributes |
| Changing a tag (`retag`) | `<div>` changed to `<section>` |
| Insert, delete, and move | Components can be deleted or moved |

### Refused (`UNSUPPORTED_OPERATION` unless noted)

| Target | Why |
| --- | --- |
| `class="a {b}"`, `class:`, `style:`, `bind:` | Dynamic Svelte binding |
| `{...spread}` or duplicate attributes | Ambiguous which attribute wins |
| Editing a component tag like `<Card>` | Click an HTML element inside `Card.svelte` instead (`NODE_NOT_FOUND` on direct calls) |
| Moving across `{#each}`, `{#await}`, `let:`, or snippets | Would change template scope |
| JSX-only features (`group`, `duplicate`, `extract_component`, pasteboard, new-image insert) | Available for JSX/TSX only |

Edit refused syntax directly in your code editor and Glide picks up the change through HMR. Full rules live in [Framework adapters and write-back rules](../../skills/glide/references/framework-adapters.md).

<p align="center">
  <img src="../../.github/assets/docs/divider.svg" alt="" width="100%">
</p>

## Troubleshooting

| What you see | How to fix it |
| --- | --- |
| `{ glide } is not exported` | Import `{ glideSourceStamping }` from `@srivarsank/glide/vite-plugin` (or run `npx @srivarsank/glide setup`). |
| No `Glide:` line on startup | Run `npx @srivarsank/glide setup` and restart `npm run dev`. |
| Elements highlight, but the right panel is disabled | Restart `npm run dev` so Vite loads the plugin. |
| Canvas changed, but `.svelte` file did not | Click **Apply Changes** in the bottom bar (Glide defaults to **Staged** mode). |
| `Editing .svelte files requires Svelte 5` | Upgrade the project to `svelte@^5` (Svelte 4 is read-only). |
| `NODE_NOT_FOUND` when clicking a component | Open the component's `.svelte` file and edit an HTML element inside it. |
| `CONFLICT`, `STALE_NODE` or `STALE_DIGEST` | The element changed on disk after selection. Click the element again and retry. |
| Warnings during `npm install` | See [Install warnings and conflicts](../INSTALL.md#install-warnings-and-conflicts). |
