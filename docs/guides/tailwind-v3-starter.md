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
  <a href="#tailwind-v3-vs-v4-differences"><b>v3 vs v4</b></a>
  &nbsp;·&nbsp;
  <a href="#troubleshooting"><b>Troubleshooting</b></a>
</p>

<p align="center">
  <img src="../../.github/assets/docs/divider.svg" alt="" width="100%">
</p>

# Tailwind CSS v3 + Vite starter guide

Set up **Glide** (`@srivarsank/glide`) with a Tailwind CSS v3 project. You will apply a custom project swatch to a button (updating the markup) and then edit the color token itself (updating `tailwind.config.ts`).

<p align="center">
  <img src="../../.github/assets/docs/divider.svg" alt="" width="100%">
</p>

## Before you start

- **Node.js `22.22.0` or newer.** Check with `node -v`.
- **Vite 5 or newer.**
- **Tailwind CSS v3** (v3.3+ for TypeScript configs) wired through PostCSS, not the v4 `@tailwindcss/vite` plugin.

Need a small test project? Create one:

```bash
npm create vite@latest glide-tailwind-v3 -- --template vanilla-ts
cd glide-tailwind-v3
npm install
npm install -D tailwindcss@^3 postcss autoprefixer
```

<p align="center">
  <img src="../../.github/assets/docs/divider.svg" alt="" width="100%">
</p>

## Setup

### 1. Run automatic setup

Run one command inside your project folder:

```bash
npx @srivarsank/glide setup
```

This installs `@srivarsank/glide`, creates or updates `vite.config.ts` with `glideSourceStamping()` while keeping any existing framework plugins, and adds `glide-components.json` to `.gitignore`.

<details>
<summary><strong>Prefer to edit <code>vite.config.ts</code> by hand?</strong></summary>

<br>

1. Install Glide:
   ```bash
   npm install -D @srivarsank/glide
   ```
2. Add `glideSourceStamping()` to `vite.config.ts`:
   ```ts
   // vite.config.ts
   import { defineConfig } from 'vite';
   import { glideSourceStamping } from '@srivarsank/glide/vite-plugin';

   export default defineConfig({
     plugins: [glideSourceStamping()],
   });
   ```
3. Add `glide-components.json` to `.gitignore`.

</details>

### 2. Wire PostCSS and your Tailwind v3 config (for fresh test apps)

Create `postcss.config.cjs`:

```js
// postcss.config.cjs
module.exports = {
  plugins: {
    tailwindcss: {},
    autoprefixer: {},
  },
};
```

Create `tailwind.config.ts` in the project root (keep your existing `content` globs in a real app; Glide reads `.js`, `.cjs`, `.mjs`, `.ts`, `.cts`, and `.mts` configs):

```ts
// tailwind.config.ts
import type { Config } from 'tailwindcss';

export default {
  content: ['./index.html', './src/**/*.{js,ts,jsx,tsx}'],
  theme: {
    extend: {
      colors: {
        brand: '#4f46e5',
      },
      fontFamily: {
        display: ['Georgia', 'serif'],
      },
    },
  },
} satisfies Config;
```

Update `src/style.css`, `src/main.ts`, and `index.html`:

```css
/* src/style.css */
@tailwind base;
@tailwind components;
@tailwind utilities;
```

```ts
// src/main.ts
import './style.css';
```

```html
<!doctype html>
<html lang="en">
  <head>
    <meta charset="UTF-8">
    <meta name="viewport" content="width=device-width, initial-scale=1.0">
    <title>Glide Tailwind v3 starter</title>
  </head>
  <body>
    <main class="p-6">
      <button type="button" class="rounded-md bg-slate-600 px-4 py-2 font-display text-white">Get started</button>
    </main>
    <script type="module" src="/src/main.ts"></script>
  </body>
</html>
```

### 3. Start Vite and open Glide

```bash
npm run dev
```

Open the `Glide:` URL printed in your terminal (usually `http://localhost:5173/__glide/`, or press `g` then `Enter`).

<p align="center">
  <img src="../../.github/assets/docs/divider.svg" alt="" width="100%">
</p>

## Your first visual edit

### 1. Apply your custom color to the button

1. Check the topbar writeback toggle and select **Staged** mode so you can review the edit before saving (Glide remembers the last mode you chose; in **Instant** mode edits save immediately).
2. Click **Get started** on the canvas.
3. In **Design -> Fill**, click the color swatch and choose your project swatch named `brand`.
4. Click **Apply Changes** in the bottom bar to write the edit to disk (switch to **Instant** in the topbar whenever you want edits to save immediately).
5. Open **WATCH AST** (press `D` or click **AST DIFF**): Glide swaps `bg-slate-600` for `bg-brand` without disturbing the other classes:

```diff
-      <button type="button" class="rounded-md bg-slate-600 px-4 py-2 font-display text-white">Get started</button>
+      <button type="button" class="rounded-md px-4 py-2 font-display text-white bg-brand">Get started</button>
```

### 2. Edit the color token in `tailwind.config.ts`

1. Switch to the **Tokens** tab on the right panel and find `brand`.
2. Change `#4f46e5` to `#0ea5e9` and click outside the box to save (token edits save immediately).
3. Check **WATCH AST**: `tailwind.config.ts` updated while your button still uses `bg-brand`:

```diff
-        brand: '#4f46e5',
+        brand: '#0ea5e9',
```

If the preview still shows the old color after changing `tailwind.config.ts`, restart `npm run dev` and refresh Glide.

<p align="center">
  <img src="../../.github/assets/docs/divider.svg" alt="" width="100%">
</p>

## Tailwind v3 vs. v4 differences

| What you edit | Tailwind v3 | Tailwind v4 |
| --- | --- | --- |
| Color or font token in **Tokens** | Updates `theme.extend.colors` or `theme.extend.fontFamily` in a static config object. | Updates `--color-*` or `--font-*` inside `@theme` in CSS. |
| Spacing, duration, blur classes | Uses v3 built-in scales (`duration-[350ms]`, `blur-sm`). | Uses v4 scales (`duration-350`, `blur-xs`). |

Dynamic configs (exported through functions, spreads, or computed expressions) can be read for swatches, but editing them in **Tokens** returns `UNSUPPORTED_OPERATION` so Glide never breaks custom config code. Edit dynamic tokens directly in code.

<p align="center">
  <img src="../../.github/assets/docs/divider.svg" alt="" width="100%">
</p>

## Troubleshooting

| What you see | How to fix it |
| --- | --- |
| `/__glide/` returns 404 | Confirm `npm run dev` is running and `glideSourceStamping()` is in `vite.config.ts` (run `npx @srivarsank/glide setup`). |
| Button is unstyled or `brand` is missing | Check that Tailwind v3 and PostCSS are configured, `src/main.ts` imports `src/style.css`, and `content` in `tailwind.config.ts` covers your HTML/source files. |
| Canvas changed, but file did not | Click **Apply Changes** in the bottom bar (Glide defaults to **Staged** mode). |
| `CONFLICT`, `STALE_NODE` or `STALE_DIGEST` | The button was changed in your code editor. Click it again on the canvas. |
| Warnings during `npm install` | See [Install warnings and conflicts](../INSTALL.md#install-warnings-and-conflicts). |
