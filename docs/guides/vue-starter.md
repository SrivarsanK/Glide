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
  <a href="#your-first-edit"><b>First edit</b></a>
  &nbsp;·&nbsp;
  <a href="#what-glide-can-and-cannot-edit"><b>Limits</b></a>
  &nbsp;·&nbsp;
  <a href="#troubleshooting"><b>Troubleshooting</b></a>
</p>

<p align="center">
  <img src="../../.github/assets/docs/divider.svg" alt="" width="100%">
</p>

# Vue 3.5+ + Vite starter guide

Set up **Glide** (`@srivarsank/glide`) in a Vue 3.5+ + Vite app and save your first visual edit straight into a `.vue` file. Glide edits only the `<template>` element you selected and leaves your `<script setup>` and `<style>` blocks untouched.

<p align="center">
  <img src="../../.github/assets/docs/divider.svg" alt="" width="100%">
</p>

## Before you start

- **Node.js `22.22.0` or newer.** Check with `node -v`.
- **Vite 5 or newer** and **Vue 3.5 or newer** (Vue 3.5+ includes `@vue/compiler-sfc` >= 3.5, which Glide loads automatically from your project when editing `.vue` files; older Vue 3 compilers are refused).

Need a fresh Vue project to test on? Create one:

```bash
npm create vite@latest glide-vue-test -- --template vue-ts
cd glide-vue-test
npm install
```

(Already have a Vue 3 + Vite project? Start at Setup below.)

<p align="center">
  <img src="../../.github/assets/docs/divider.svg" alt="" width="100%">
</p>

## Setup

### 1. Run automatic setup

Run one command inside your project folder:

```bash
npx @srivarsank/glide setup
```

This installs `@srivarsank/glide`, adds `glideSourceStamping()` next to `vue()` in your `vite.config.ts` (or `vite.config.js`), and adds `glide-components.json` to `.gitignore`.

<details>
<summary><strong>Prefer to edit your Vite config by hand?</strong></summary>

<br>

1. Install Glide:
   ```bash
   npm install -D @srivarsank/glide
   ```
2. Update your existing `vite.config.ts` (keep `vue()` in place; if you scaffolded with JavaScript, edit the existing `vite.config.js` instead of creating a second `.ts` file because Vite loads `.js` first):
   ```ts
   // vite.config.ts
   import { defineConfig } from 'vite';
   import vue from '@vitejs/plugin-vue';
   import { glideSourceStamping } from '@srivarsank/glide/vite-plugin';

   export default defineConfig({
     plugins: [vue(), glideSourceStamping()],
   });
   ```
3. Add `glide-components.json` to `.gitignore`.

</details>

### 2. Add a sample component (optional for existing apps)

If you are using the test project, create `src/components/Card.vue`:

```vue
<!-- src/components/Card.vue -->
<script setup lang="ts">
defineProps({
  title: {
    type: String,
    default: 'Glide + Vue Starter',
  },
});
</script>

<template>
  <section class="card">
    <h1 class="title">Glide + Vue Starter</h1>
    <p class="muted">Select this card in Glide to change it visually.</p>
    <button class="cta" type="button">Get Started</button>
  </section>
</template>

<style scoped>
.card {
  padding: 16px;
}
</style>
```

Replace `src/App.vue` so `<Card />` renders on the page:

```vue
<!-- src/App.vue -->
<script setup lang="ts">
import Card from './components/Card.vue';
</script>

<template>
  <main>
    <Card />
  </main>
</template>
```

### 3. Start your dev server and open Glide

```bash
npm run dev
```

Vite prints the Glide URL right under `Local:` (usually `http://localhost:5173/__glide/`). Open it in your browser, or press `g` then `Enter` in Vite's terminal.

<p align="center">
  <img src="../../.github/assets/docs/divider.svg" alt="" width="100%">
</p>

## Your first edit

1. Check the topbar writeback toggle and select **Staged** mode so you can review the edit before saving (Glide remembers the last mode you chose; in **Instant** mode edits save immediately).
2. Click the **Get Started** button on the canvas.
3. In the right **Design** panel, make one change:
   - Change the button text under **Content** from `Get Started` to `Start Building`, **or**
   - Under **Spacing -> Padding**, set **Padding Top** (the top box inside Padding) to `12`.
4. Click **Apply Changes** in the bottom bar to write the edit to disk (switch the topbar toggle to **Instant** whenever you want edits to save right away).
5. Open the **WATCH AST** drawer at the bottom (press `D` or click **AST DIFF**) to see the exact diff in `src/components/Card.vue`:

For a text edit:

```diff
-    <button class="cta" type="button">Get Started</button>
+    <button class="cta" type="button">Start Building</button>
```

For a **Spacing** edit (when Tailwind is not installed, Glide writes an inline `style` attribute):

```diff
-    <button class="cta" type="button">Get Started</button>
+    <button class="cta" type="button" style="padding-top: 12px">Get Started</button>
```

Only that single line in `<template>` changed. `<script setup lang="ts">` and `<style scoped>` stayed untouched.

<p align="center">
  <img src="../../.github/assets/docs/divider.svg" alt="" width="100%">
</p>

## What Glide can and cannot edit

### Supported in `.vue` `<template>`

- Static `class` and static `style` attributes
- Plain text (elements with one literal text segment)
- Static HTML attributes (`href`, `alt`, `title`, `id`, and similar)
- Changing an HTML tag (`retag`)
- Inserting, deleting, and moving elements (components can be deleted or moved)

### Refused (`UNSUPPORTED_OPERATION`) so your code stays safe

- Dynamic bindings: `:class`, `:style`, `v-bind`, `v-text`, `v-html`
- Duplicate attributes or template preprocessors (such as Pug)
- Editing attributes/tags on a component tag (`<Card />`), or inserting children into a component
- Moving elements across `v-for`, `v-slot`, or `slot-scope`
- JSX-only actions: `group`, `duplicate`, `extract_component`, pasteboard detach/attach, and inserting new images from the Assets board

Edit refused bindings directly in your code editor. Vite hot-reloads the change back into Glide right away. For full adapter rules, see [Framework adapters and write-back rules](../../skills/glide/references/framework-adapters.md).

<p align="center">
  <img src="../../.github/assets/docs/divider.svg" alt="" width="100%">
</p>

## Troubleshooting

| What you see | How to fix it |
| --- | --- |
| Clicking an element highlights it, but the right panel is disabled | Restart `npm run dev` after running `npx @srivarsank/glide setup`. |
| Canvas changed, but `.vue` file did not | Click **Apply Changes** in the bottom bar (Glide defaults to **Staged** mode). |
| `UNSUPPORTED_OPERATION` when editing a class or style | The element uses `:class`, `:style`, or `v-bind`. Edit dynamic bindings in code. |
| `Editing .vue files requires @vue/compiler-sfc 3.5 or newer` | Upgrade to Vue 3.5+ (`npm install vue@^3.5`). If your `package.json` also depends directly on `@vue/compiler-sfc`, upgrade `@vue/compiler-sfc@^3.5` too because upgrading `vue` alone can leave the direct compiler dependency on an older version. |
| `<script setup>` or `<style scoped>` did not change | Expected. Glide edits `<template>` markup only. |
| Cannot select `<Card />` | PascalCase component tags are not editable directly. Click an HTML tag inside `Card.vue` instead. |
| Warnings during `npm install` | See [Install warnings and conflicts](../INSTALL.md#install-warnings-and-conflicts). |
