<p align="center">
  <a href="../../README.md"><b>README</b></a>
  &nbsp;·&nbsp;
  <a href="../README.md"><b>Docs index</b></a>
  &nbsp;·&nbsp;
  <a href="../INSTALL.md"><b>Install guide</b></a>
  &nbsp;·&nbsp;
  <a href="#prerequisites"><b>Prerequisites</b></a>
  &nbsp;·&nbsp;
  <a href="#setup"><b>Setup</b></a>
  &nbsp;·&nbsp;
  <a href="#sveltekit-route-discovery"><b>Routes</b></a>
  &nbsp;·&nbsp;
  <a href="#your-first-edit"><b>First edit</b></a>
  &nbsp;·&nbsp;
  <a href="#write-back-boundaries"><b>Boundaries</b></a>
  &nbsp;·&nbsp;
  <a href="#troubleshooting"><b>Troubleshooting</b></a>
</p>

<p align="center">
  <img src="../../.github/assets/docs/divider.svg" alt="" width="100%">
</p>

# Svelte 5 & SvelteKit Starter Guide

Run **Glide** (`@srivarsank/glide`) against a Vite + Svelte 5 app or a SvelteKit app, open the editor at `/__glide/`, and write your first visual edit back into a `.svelte` file. Glide parses Svelte templates with `svelte/compiler`, splices only the edited span, and re-parses the result before saving, so `<script>` and `<style>` blocks stay exactly as you wrote them.

<p align="center">
  <img src="../../.github/assets/docs/divider.svg" alt="" width="100%">
</p>

## Prerequisites

- **Node.js `>= 22.22.0`** (check with `node -v`, matching `package.json`).
- **Vite 6, 7, or 8**.
- **Svelte 5** for a plain Vite + Svelte app, or **SvelteKit** (which runs on Vite).
- A package manager; the examples below use `npm`.
- **Sass** (`sass`) if you use `<style lang="scss">`; Vite requires the preprocessor package to compile it.

<p align="center">
  <img src="../../.github/assets/docs/divider.svg" alt="" width="100%">
</p>

## Setup

Install Glide as a dev dependency in the project you want to edit:

```bash
npm install -D @srivarsank/glide
```

> [!IMPORTANT]
> The export name is **`glideSourceStamping`**, not `glide`. Keep your existing Svelte plugin in place and add `glideSourceStamping()` after it.

### Plain Vite + Svelte

```ts
// vite.config.ts
import { defineConfig } from 'vite';
import { svelte } from '@sveltejs/vite-plugin-svelte';
import { glideSourceStamping } from '@srivarsank/glide/vite-plugin';

export default defineConfig({
  plugins: [svelte(), glideSourceStamping()],
});
```

### SvelteKit

```ts
// vite.config.ts
import { defineConfig } from 'vite';
import { sveltekit } from '@sveltejs/kit/vite';
import { glideSourceStamping } from '@srivarsank/glide/vite-plugin';

export default defineConfig({
  plugins: [sveltekit(), glideSourceStamping()],
});
```

In production builds, `glideSourceStamping()` is a complete no-op: no `data-gl-source` attributes, bridge scripts, or editor assets are emitted.

### Ignore `glide-components.json`

While Glide runs, it generates and refreshes `glide-components.json` in the project root as a live component index. Add it to `.gitignore`:

```gitignore
glide-components.json
```

### Start the dev server and open `/__glide/`

```bash
npm run dev
```

Vite prints the Glide editor URL below `Local:` in your terminal:

```text
  ➜  Local:   http://localhost:5173/
  ➜  Glide:   http://localhost:5173/__glide/  (SvelteKit · Tailwind v4 · MCP)
```

Open `http://localhost:5173/__glide/` (or press `g + enter` in Vite's terminal). Glide automatically redirects the editor to the isolated loopback IP origin (`127.0.0.1` or `[::1]`) while your app loads on `localhost`, keeping app scripts origin-isolated from the editor session.

> [!NOTE]
> If you prefer the editor on its own port instead of `/__glide/`, run `npx @srivarsank/glide 5173` in a second terminal and keep `glideSourceStamping()` in the Vite config.

<p align="center">
  <img src="../../.github/assets/docs/divider.svg" alt="" width="100%">
</p>

## SvelteKit Route Discovery

Glide detects SvelteKit from the `@sveltejs/kit` dependency and walks `src/routes` for `+page.svelte` files (`packages/core/src/routes.ts`). Every matching page becomes a route in the editor's route switcher and artboards:

| File | Route |
| --- | --- |
| `src/routes/+page.svelte` | `/` |
| `src/routes/about/+page.svelte` | `/about` |
| `src/routes/(app)/dashboard/+page.svelte` | `/dashboard` |
| `src/routes/blog/[slug]/+page.svelte` | `/blog/[slug]` (dynamic) |

- Only `+page.svelte` is discovered. Layouts (`+layout.svelte`), data loaders (`+page.ts`, `+page.server.ts`), and error pages are not routes.
- Route groups such as `(app)` add nothing to the URL, so `src/routes/(app)/dashboard/+page.svelte` is `/dashboard`.
- Dynamic segments are kept as written and flagged as dynamic: `[id]`, `[...rest]`, and optional `[[slug]]` / `[[...rest]]` forms. The route switcher disables them; to open one as an artboard, use the **+** button next to the route in the Pages panel, which asks for the segment values first.

Plain Vite + Svelte apps have no file-based router, so Glide edits whatever component you open or select on the canvas.

<p align="center">
  <img src="../../.github/assets/docs/divider.svg" alt="" width="100%">
</p>

## Your First Edit

Create a small component, for example `src/lib/ProfileCard.svelte` (SvelteKit) or `src/ProfileCard.svelte` (plain Vite), and render it from your page:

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

<style lang="scss">
  .card {
    border-radius: 12px;
    padding: 24px;

    .card-title {
      font-size: 20px;
    }
  }
</style>
```

> [!NOTE]
> The `<style lang="scss">` block above needs Sass installed (`npm install -D sass`) and a Svelte style preprocessor. SvelteKit's default `svelte.config.js` already uses `vitePreprocess()`. For a plain Vite + Svelte app, add it to `svelte.config.js`:
>
> ```js
> // svelte.config.js
> import { vitePreprocess } from '@sveltejs/vite-plugin-svelte';
>
> export default {
>   preprocess: vitePreprocess(),
> };
> ```

1. Click the `<h2>` heading on the canvas.
2. In the **Design** inspector, open the **Content** section and change the text to `Glide + Svelte 5`.
3. Click **Apply Changes** in the staged edits bar (a fresh editor defaults to **Staged**; switch the topbar writeback toggle to **Instant** to write on each change).
4. Inspect the **`WATCH AST`** diff drawer at the bottom of the canvas (toggle it with **`D`**):

```diff
 <script lang="ts">
   let saved = $state(false);
 </script>

 <section class="card">
-  <h2 class="card-title">Glide + Svelte</h2>
+  <h2 class="card-title">Glide + Svelte 5</h2>
   <p class="card-copy">Select this card and change a class.</p>
   <button class="card-action" onclick={() => (saved = !saved)}>
     {saved ? 'Saved' : 'Save'}
   </button>
 </section>

 <style lang="scss">
   .card {
     border-radius: 12px;
     padding: 24px;

     .card-title {
       font-size: 20px;
     }
   }
 </style>
```

Only the literal text span changed. The `<script>` block (including the `$state` rune and the inline event handler) and the preprocessed `<style lang="scss">` block are byte-identical: Glide masks non-CSS style bodies so `svelte/compiler` can parse them, edits only the stamped opening tag or a literal text segment, and re-parses the result before accepting it. If an edit would produce an invalid component, it is refused with `INVALID_OUTPUT` and the file is left unchanged.

<p align="center">
  <img src="../../.github/assets/docs/divider.svg" alt="" width="100%">
</p>

## Write-Back Boundaries

Glide saves class, inline style, text, attribute, retag, insert, delete, and move edits to `.svelte` files. Everything else is refused with a `CODE: message` error and the file is untouched. The full rules are in [Framework adapters & write-back rules](../../skills/glide/references/framework-adapters.md), Section 3.

### Supported

| Operation | Example |
| --- | --- |
| Static `class` | `class="card"` amended with a utility or class name |
| Static `style` | `style="padding: 24px"` merged to `style="padding: 32px"` |
| One literal text segment | `<h2>Glide</h2>` to `<h2>Glide 5</h2>` |
| Static attributes | `href`, `alt`, `title`, `id`, and other allowlisted names |
| `retag` | `<div>` changed to `<section>` |
| `insert`, `delete`, `move` | A component can be deleted or moved |

### Refused (`UNSUPPORTED_OPERATION` unless noted)

| Target | Reason |
| --- | --- |
| `class="a {b}"` and other dynamic attribute values | Not a literal value |
| `class:`, `style:`, `bind:` directives | Dynamic runtime binding |
| Duplicate attributes | Ambiguous which one to edit |
| An element with `{...spread}` | The spread may override the edited attribute |
| Editing a component tag such as `<Card>` (class, style, text, attribute, retag) | Components are not stamped on the canvas; direct calls return `NODE_NOT_FOUND` |
| Inserting into a component | Not supported for templates |
| Moves across `{#each}`, `{#await}`, `let:`, or snippet boundaries | Would change scope |
| JSX-only operations: `group`, `ungroup`, `arrange`, `duplicate`, `paste`, the pasteboard (`detach`/`attach`), `extract_component`, `insert_markup`, clipboard paste, `insert-asset` (new image), prop edits, and edit scopes | Not implemented for template files |

To make a refused change, edit the `.svelte` file directly. Glide's source watcher picks the change up and the canvas updates through HMR.

<p align="center">
  <img src="../../.github/assets/docs/divider.svg" alt="" width="100%">
</p>

## Troubleshooting

| Symptom | Cause & Solution |
| --- | --- |
| `{ glide } is not exported` | Import `{ glideSourceStamping }` from `@srivarsank/glide/vite-plugin`. |
| No `Glide:` line on startup | Add `glideSourceStamping()` to the active Vite config and restart `npm run dev`. |
| Elements select, but properties are disabled | The dev server was not restarted after adding the plugin. Restart it. |
| `NODE_NOT_FOUND` when clicking a component | Components are not directly editable. Open the component's own `.svelte` file and edit the element inside it. |
| `UNSUPPORTED_OPERATION` | The target uses a dynamic binding, a directive, `{...spread}`, or an unsupported template operation. Edit the file in source. |
| `STALE_DIGEST` or `STALE_NODE` | The file changed on disk after you selected the element. Click the element again before saving. |
| A Svelte page fails to compile after adding the plugin | An old Glide version stamped tags it must not. Update `@srivarsank/glide`. |
| Port `7777` is already in use | Run `PORT=8888 npx @srivarsank/glide` or set `"port"` in `glide.config.json`. |

For configuration options (`glide.config.json`), MCP setup, and the full Vite plugin instructions, see the [Installation & integration guide](../INSTALL.md).
