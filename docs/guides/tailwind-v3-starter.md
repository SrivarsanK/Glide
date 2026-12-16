<p align="center">
  <a href="../../README.md"><b>README</b></a>
  &nbsp;·&nbsp;
  <a href="../README.md"><b>Docs index</b></a>
  &nbsp;·&nbsp;
  <a href="../INSTALL.md"><b>Install guide</b></a>
  &nbsp;·&nbsp;
  <a href="#prerequisites"><b>Prerequisites</b></a>
  &nbsp;·&nbsp;
  <a href="#minimal-vite--tailwind-v3-setup"><b>Setup</b></a>
  &nbsp;·&nbsp;
  <a href="#your-first-visual-edit"><b>First edit</b></a>
  &nbsp;·&nbsp;
  <a href="#tailwind-v3-and-v4-write-back-boundaries"><b>Boundaries</b></a>
  &nbsp;·&nbsp;
  <a href="#troubleshooting"><b>Troubleshooting</b></a>
</p>

<p align="center">
  <img src="../../.github/assets/docs/divider.svg" alt="" width="100%">
</p>

# Tailwind CSS v3 + Glide Starter Guide

Give an element a custom Tailwind v3 color in **Glide** (`@srivarsank/glide`), then edit the token itself. The first edit updates an HTML class. The second updates `tailwind.config.ts`.

<p align="center">
  <img src="../../.github/assets/docs/divider.svg" alt="" width="100%">
</p>

## Prerequisites

- **Node.js `>= 22.22.0`** and npm. Check `node -v` and use a Node version supported by your Vite version.
- **Vite 6, 7, or 8**.
- **Tailwind CSS v3** using PostCSS, not the v4 `@tailwindcss/vite` plugin. Use Tailwind 3.3 or newer for the TypeScript config below.

<p align="center">
  <img src="../../.github/assets/docs/divider.svg" alt="" width="100%">
</p>

## Minimal Vite + Tailwind v3 Setup

Use your existing Vite project or scaffold a small one:

```bash
npm create vite@latest glide-tailwind-v3 -- --template vanilla-ts
cd glide-tailwind-v3
npm install
npm install -D @srivarsank/glide tailwindcss@^3 postcss autoprefixer
```

### 1. Wire Glide and PostCSS

Add `glideSourceStamping()` to `vite.config.ts`. Keep any framework plugins if you are using an existing app.

```ts
// vite.config.ts
import { defineConfig } from 'vite'
import { glideSourceStamping } from '@srivarsank/glide/vite-plugin'

export default defineConfig({
  plugins: [glideSourceStamping()],
})
```

```js
// postcss.config.cjs
module.exports = {
  plugins: {
    tailwindcss: {},
    autoprefixer: {},
  },
}
```

Add `glide-components.json` to `.gitignore`. Glide regenerates it when the dev server runs.

### 2. Declare the color and font

Put the config in the project root. Keep your existing content globs in a real app so Tailwind can still find its classes.

```ts
// tailwind.config.ts
import type { Config } from 'tailwindcss'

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
} satisfies Config
```

If your project uses ESM `tailwind.config.js`, omit the type import and `satisfies Config`. For CommonJS, put the same object after `module.exports =` instead. Keep one root config. Glide recognizes `tailwind.config.js`, `.cjs`, `.mjs`, `.ts`, `.cts`, and `.mts`.

Replace `src/style.css` with the v3 directives and make sure `src/main.ts` imports it. For this sample, the import is the whole entry file.

```css
/* src/style.css */
@tailwind base;
@tailwind components;
@tailwind utilities;
```

```ts
// src/main.ts
import './style.css'
```

Replace the scaffold's `index.html` with the sample. The button starts with a built-in color so you can see the `brand` utility appear.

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

### 3. Open Glide

Run `npm run dev` and open the Glide URL printed by Vite, typically `http://127.0.0.1:5173/__glide/`.

<p align="center">
  <img src="../../.github/assets/docs/divider.svg" alt="" width="100%">
</p>

## Your First Visual Edit

### 1. Apply the custom color to the button

Select **Get started** on the canvas. Under **Design → Fill**, click the color swatch and choose the project swatch named `brand`. In **Staged** mode, click **Apply Changes**. In **Instant** mode, the edit saves directly.

Open **WATCH AST** with **AST DIFF** if the drawer is closed. In `index.html`, Glide replaces the old base background utility and appends `bg-brand`, leaving the other classes in order:

```diff
-      <button type="button" class="rounded-md bg-slate-600 px-4 py-2 font-display text-white">Get started</button>
+      <button type="button" class="rounded-md px-4 py-2 font-display text-white bg-brand">Get started</button>
```

Choosing a project swatch writes the named utility rather than an arbitrary color such as `bg-[#4f46e5]`. A color you enter that does not match a project or palette token can be written as an arbitrary value.

### 2. Edit the token definition

Open **Tokens** and find the color row named `brand`. Change `#4f46e5` to `#0ea5e9`, then click outside the input to save. This writes directly, even in **Staged** mode. **WATCH AST** shows the change in `tailwind.config.ts`; the button still uses `bg-brand`:

```diff
-        brand: '#4f46e5',
+        brand: '#0ea5e9',
```

If the canvas still shows the old color after saving the config, restart the Vite dev server and reopen Glide.

<p align="center">
  <img src="../../.github/assets/docs/divider.svg" alt="" width="100%">
</p>

## Tailwind v3 and v4 Write-back Boundaries

| What you edit | Tailwind v3 | Tailwind v4 |
| --- | --- | --- |
| A color or font-family token in **Tokens** | Writes to `theme.extend.colors` or `theme.extend.fontFamily` in a static config object. | Writes to CSS declarations such as `--color-brand` or `--font-display` in `@theme`. |
| A property using a class | Uses project tokens and built-in v3 scales where supported. For example, `350ms` writes `duration-[350ms]`, and `4px` of blur maps to `blur-sm`. | The same values can write `duration-350` and `blur-xs` in v4. |

Glide can read a static v3 config without executing it. For dynamic configs it can fall back to Tailwind's resolver in a separate process. A token that appears in the picker is not necessarily writable in **Tokens**: if its config is exported through a function or relies on spreads or computed values in the object Glide needs to edit, the config write can return `UNSUPPORTED_OPERATION`. Edit that token where it is defined in source instead. A CSS-variable-backed color can be written to its stylesheet when Glide can locate the declaration; if the declaration is missing, or a dark edit has no dark value, Glide refuses it.

A base class edit does not change `hover:` or responsive utilities. For additional class and JSX expression boundaries, see the [Tailwind rewriting reference](../../skills/glide/references/tailwind-rewriting.md).

<p align="center">
  <img src="../../.github/assets/docs/divider.svg" alt="" width="100%">
</p>

## Troubleshooting

| Symptom | What to check |
| --- | --- |
| `/__glide/` returns 404 | Use the running dev server's printed Glide URL. Confirm the active Vite config includes `glideSourceStamping()`. It does not run in production builds. |
| The button is unstyled or `brand` is missing | Check that the project has Tailwind v3, PostCSS is configured, the entry imports `src/style.css`, and the root config's `content` includes the file with the button. |
| Selecting the swatch does not change source | In **Staged** mode, click **Apply Changes**. After a manual edit that causes `STALE_NODE` or `STALE_DIGEST`, select the button again. |
