<p align="center">
  <a href="../../README.md"><b>README</b></a>
  &nbsp;·&nbsp;
  <a href="../README.md"><b>Docs index</b></a>
  &nbsp;·&nbsp;
  <a href="../INSTALL.md"><b>Install guide</b></a>
  &nbsp;·&nbsp;
  <a href="#prerequisites"><b>Prerequisites</b></a>
  &nbsp;·&nbsp;
  <a href="#minimal-vite--vue-setup"><b>Minimal Vite + Vue setup</b></a>
  &nbsp;·&nbsp;
  <a href="#your-first-edit"><b>Your first edit</b></a>
  &nbsp;·&nbsp;
  <a href="#vue-write-back-boundaries"><b>Boundaries</b></a>
  &nbsp;·&nbsp;
  <a href="#troubleshooting"><b>Troubleshooting</b></a>
</p>

<p align="center">
  <img src="../../.github/assets/docs/divider.svg" alt="" width="100%">
</p>

# Vue 3 + Vite + Glide Starter Guide

Run **Glide** (`@srivarsank/glide`) in a Vue 3 + Vite project by placing `glideSourceStamping()` next to `vue()` in `vite.config.ts`. Glide parses Vue Single File Components with `@vue/compiler-sfc` and edits only the selected `<template>` element; `<script setup>` and `<style>` blocks stay untouched. See [Framework adapters & write-back rules](../../skills/glide/references/framework-adapters.md) for the exact Vue write-back boundaries.

<p align="center">
  <img src="../../.github/assets/docs/divider.svg" alt="" width="100%">
</p>

## Prerequisites

- **Node.js `>= 22.22.0`** (check with `node -v`, matching `package.json`).
- **Vite 6, 7, or 8** (the Vue plugin must be compatible).
- **Vue 3**.

<p align="center">
  <img src="../../.github/assets/docs/divider.svg" alt="" width="100%">
</p>

## Minimal Vite + Vue Setup

Use an existing Vue 3 + Vite project, or scaffold a minimal one:

```bash
npm create vite@latest glide-vue-test -- --template vue
cd glide-vue-test
```

### 1. Install Glide

```bash
npm install -D @srivarsank/glide
```

(`@vitejs/plugin-vue` is installed by the Vue template; add it with `npm install -D @vitejs/plugin-vue` if your project does not have it.)

### 2. Add the Vite Plugin

Keep the existing framework plugin in place:

```ts
// vite.config.ts
import { defineConfig } from 'vite';
import vue from '@vitejs/plugin-vue';
import { glideSourceStamping } from '@srivarsank/glide/vite-plugin';

export default defineConfig({
  plugins: [vue(), glideSourceStamping()],
});
```

> [!NOTE]
> The export name is **`glideSourceStamping`** — not `glide`. Keep `vue()` next to it.

### 3. Ignore `glide-components.json`

Glide writes a live component index to `glide-components.json` in the project root while it runs. Add it to `.gitignore`:

```gitignore
glide-components.json
```

### 4. Add a sample SFC

Create `src/components/Card.vue` with a small SFC that has a `<script setup>` block, a static `<template>`, and a `<style scoped>` block (see [Your first edit](#your-first-edit) for the full example):

### 5. Start the dev server and open the editor

```bash
npm run dev
```

Open the loopback editor URL printed in your terminal, for example:

```text
[Glide] Editor: http://127.0.0.1:5173/__glide/
```

Open that `http://127.0.0.1:<port>/__glide/` URL. Glide serves the editor on `127.0.0.1` while loading your app on `localhost` so app scripts stay origin-isolated from the editor session.

<p align="center">
  <img src="../../.github/assets/docs/divider.svg" alt="" width="100%">
</p>

## Your First Edit

The example SFC has a static `<template>` only: no directives such as `v-for`, `v-if`, `:class`, or `v-text`, so every template element can be selected and edited.

```vue
<!-- src/components/Card.vue -->
<script setup>
defineProps({
  title: {
    type: String,
    default: 'Glide + Vue Starter'
  }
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

1. Click the **Get Started** `<button>` on the canvas.
2. In the **Design** inspector tab, change the button's **Class** (for example, add `cta--primary`), or change the button's literal text.
3. Click **Apply Changes** in the staged edits bar (a fresh editor defaults to **Staged** mode; you can switch the topbar writeback toggle to **Instant** to write directly).
4. Inspect the **WATCH AST** diff drawer to see the exact SFC diff.

A class edit on the button:

```diff
-    <button class="cta" type="button">Get Started</button>
+    <button class="cta cta--primary" type="button">Get Started</button>
```

A text edit on the paragraph:

```diff
-    <p class="muted">Select this card in Glide to change it visually.</p>
+    <p class="muted">Select this card in Glide to change it visually now.</p>
```

Only the edited template line changes. The `<script setup>` and `<style scoped>` blocks stay untouched.

<p align="center">
  <img src="../../.github/assets/docs/divider.svg" alt="" width="100%">
</p>

## Vue Write-back Boundaries

Vue SFCs are edited through the adapter in `packages/adapters/vue/src/index.ts`, which parses the SFC with `@vue/compiler-sfc`. Edits apply to the selected `<template>` element only; `<script>` and `<style>` blocks stay untouched.

Supported edits:

- static `class`
- static `style`
- one literal text segment
- static attributes
- `retag`
- `insert`, `delete`, and `move` (a component can be deleted or moved)

Refused (`UNSUPPORTED_OPERATION`):

- `:class`, `:style`, or `v-bind`
- `v-text`, `v-html`, or `v-pre`
- duplicate attributes
- template preprocessors (e.g. Pug)
- attribute or `retag` edits on a component tag
- inserting into a component
- moves across `v-for`, `v-slot`, or `slot-scope`
- JSX-only operations: `group`, `duplicate`, `extract_component`, pasteboard (`detach`/`attach`), and `insert-asset`

> [!NOTE]
> For the full rules, see [Framework adapters & write-back rules](../../skills/glide/references/framework-adapters.md).

<p align="center">
  <img src="../../.github/assets/docs/divider.svg" alt="" width="100%">
</p>

## Troubleshooting

| Symptom | Cause & Solution |
| --- | --- |
| Edit does nothing on a Vue element | The dev server was not restarted after adding the plugin, or the element is a bound value such as `:class` or `:style`. Restart the dev server and edit the file in source for bindings. |
| `UNSUPPORTED_OPERATION` when editing a bound class or style | The Vue template uses `:class`, `:style`, or `v-bind`. Edit the file in source. |
| `<script setup>` or `<style scoped>` changed after an edit | Expected: those blocks are never edited. Only `<template>` markup changes. |
| Element not selectable | The element is a component tag (components are not stamped on canvas); select an HTML element inside the component's own template instead. |
