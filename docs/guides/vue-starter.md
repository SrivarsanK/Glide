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

Run **Glide** (`@srivarsank/glide`) in a Vue 3 + Vite project by placing `glideSourceStamping()` next to `vue()` in your Vite config (`vite.config.ts` or `vite.config.js`). Glide parses Vue Single File Components with `@vue/compiler-sfc` and edits only the selected `<template>` element; `<script setup>` and `<style>` blocks stay untouched. See [Framework adapters & write-back rules](../../skills/glide/references/framework-adapters.md) for the full Vue write-back boundaries.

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

Use an existing Vue 3 + Vite project, or scaffold a minimal TypeScript project (which creates `vite.config.ts`):

```bash
npm create vite@latest glide-vue-test -- --template vue-ts
cd glide-vue-test
npm install
```

### 1. Install Glide

```bash
npm install -D @srivarsank/glide
```

(`@vitejs/plugin-vue` is installed by the Vue template; add it with `npm install -D @vitejs/plugin-vue` if your project does not have it.)

### 2. Add the Vite Plugin

Update the existing `vite.config.ts` created by the scaffold and keep `vue()` in place:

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
> The export name is **`glideSourceStamping`**, not `glide`. Keep `vue()` next to it. If you scaffolded with `--template vue` (JavaScript), edit the existing `vite.config.js` instead of creating a second `vite.config.ts`, because Vite loads `.js` before `.ts`.

### 3. Ignore `glide-components.json`

Glide writes a live component index to `glide-components.json` in the project root while it runs. Add it to `.gitignore`:

```gitignore
glide-components.json
```

### 4. Add a sample SFC and render it in `App.vue`

Create `src/components/Card.vue` with a `<script setup lang="ts">` block, a static `<template>`, and a `<style scoped>` block:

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

Then replace `src/App.vue` (which renders the scaffold's `HelloWorld` component by default) so `<Card />` renders on the canvas:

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

### 5. Start the dev server and open `/__glide/`

```bash
npm run dev
```

Vite prints the Glide editor URL below `Local:` in your terminal, for example:

```text
  ➜  Local:   http://localhost:5173/
  ➜  Glide:   http://localhost:5173/__glide/  (Vue · Tailwind v4 · MCP)
```

Open `http://localhost:5173/__glide/` (or press `g + enter` in Vite's terminal). Opening `http://localhost:5173/__glide/` automatically redirects to the isolated loopback IP origin (`127.0.0.1` or `[::1]`) while your app loads on `localhost`, keeping app scripts origin-isolated from the editor session.

<p align="center">
  <img src="../../.github/assets/docs/divider.svg" alt="" width="100%">
</p>

## Your First Edit

`src/components/Card.vue` uses a static `<template>` without directives such as `v-for`, `v-if`, `:class`, or `v-text`, so every template element can be selected and edited.

1. Click the **Get Started** `<button>` on the canvas.
2. In the **Design** inspector tab, make one edit: either update the button's literal text in the **Content** section (for example, `Get Started` to `Start Building`), or set Padding Top under **Spacing** (the top input in the Padding box; its tooltip reads "Padding Top") to `12` (Glide appends `px`).
3. Click **Apply Changes** in the staged edits bar (a fresh editor defaults to **Staged** mode; switch the topbar writeback toggle to **Instant** to write directly).
4. Inspect the **`WATCH AST`** diff drawer (toggle with **`D`**) to see the exact SFC diff.

If you made the literal text edit, the diff is:

```diff
-    <button class="cta" type="button">Get Started</button>
+    <button class="cta" type="button">Start Building</button>
```

If you made the **Spacing** edit instead (without Tailwind configured, Glide writes an inline `style` attribute with that single property), the diff is:

```diff
-    <button class="cta" type="button">Get Started</button>
+    <button class="cta" type="button" style="padding-top: 12px">Get Started</button>
```

Only the edited template line changes. The `<script setup lang="ts">` and `<style scoped>` blocks stay untouched.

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
- `v-text` or `v-html`
- duplicate attributes
- template preprocessors (e.g. Pug)
- attribute or `retag` edits on a component tag
- inserting into a component
- moves across `v-for`, `v-slot`, or `slot-scope`
- JSX-only operations: `group`, `duplicate`, `extract_component`, pasteboard (`detach`/`attach`), and `insert-asset`

> [!NOTE]
> `@vue/compiler-sfc` strips `v-pre` during parsing, so literal text edits on elements with `v-pre` are not refused by the Vue adapter. For the full rules, see [Framework adapters & write-back rules](../../skills/glide/references/framework-adapters.md).

<p align="center">
  <img src="../../.github/assets/docs/divider.svg" alt="" width="100%">
</p>

## Troubleshooting

| Symptom | Cause & Solution |
| --- | --- |
| Edit does nothing on a Vue element | The dev server was not restarted after adding the plugin, or the element uses a dynamic binding such as `:class` or `:style`. Restart the dev server and edit dynamic bindings in source. |
| `UNSUPPORTED_OPERATION` when editing a bound class or style | The Vue template uses `:class`, `:style`, or `v-bind`. Edit the file in source. |
| `<script setup>` or `<style scoped>` did not change after an edit | Expected: those blocks are never edited. Only `<template>` markup changes. |
| Element not selectable | The element is a PascalCase component tag such as `<Card />` or `<PlanCard />` (PascalCase component tags are not stamped on canvas; select an HTML element inside the component's own template instead). Note that kebab-case component tags such as `<plan-list>` are stamped and can fall through to the child root, targeting the parent usage. |
