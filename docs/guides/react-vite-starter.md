<p align="center">
  <a href="../../README.md"><b>README</b></a>
  &nbsp;·&nbsp;
  <a href="../README.md"><b>Docs index</b></a>
  &nbsp;·&nbsp;
  <a href="../INSTALL.md"><b>Install guide</b></a>
  &nbsp;·&nbsp;
  <a href="#prerequisites"><b>Prerequisites</b></a>
  &nbsp;·&nbsp;
  <a href="#minimal-react--vite--tailwind-v4-setup"><b>Setup</b></a>
  &nbsp;·&nbsp;
  <a href="#your-first-visual-edit"><b>First edit</b></a>
  &nbsp;·&nbsp;
  <a href="#jsx-write-back-boundaries"><b>Boundaries</b></a>
  &nbsp;·&nbsp;
  <a href="#troubleshooting"><b>Troubleshooting</b></a>
</p>

<p align="center">
  <img src="../../.github/assets/docs/divider.svg" alt="" width="100%">
</p>

# React + Vite + Tailwind v4 Starter Guide

Run **Glide** (`@srivarsank/glide`) alongside the React and Tailwind Vite plugins. This guide edits a static JSX class, a class inside `cn(...)`, and a Tailwind v4 color token.

<p align="center">
  <img src="../../.github/assets/docs/divider.svg" alt="" width="100%">
</p>

## Prerequisites

- **Node.js `>= 22.22.0`** and npm. Check `node -v` and use a Node version supported by your Vite version.
- **Vite 6, 7, or 8**, with a compatible React plugin.
- **Tailwind CSS v4** using `@tailwindcss/vite`.

<p align="center">
  <img src="../../.github/assets/docs/divider.svg" alt="" width="100%">
</p>

## Minimal React + Vite + Tailwind v4 Setup

Use an existing project or scaffold one:

```bash
npm create vite@latest glide-react-test -- --template react-ts
cd glide-react-test
npm install
npm install -D @srivarsank/glide tailwindcss@^4 @tailwindcss/vite@^4
```

### 1. Add the Vite plugins

Keep the scaffold's `react()` plugin and add `tailwindcss()` and `glideSourceStamping()` to `vite.config.ts`:

```ts
// vite.config.ts
import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import { glideSourceStamping } from '@srivarsank/glide/vite-plugin'

export default defineConfig({
  plugins: [react(), tailwindcss(), glideSourceStamping()],
})
```

Glide creates `glide-components.json` in the project root while the dev server runs. Add it to `.gitignore`:

```gitignore
glide-components.json
```

### 2. Add the sample card

Replace `src/index.css` with the Tailwind entry and a custom color token. The scaffold already imports this file in `src/main.tsx`.

```css
/* src/index.css */
@import "tailwindcss";

@theme {
  --color-brand: #4f46e5;
}
```

Create `src/components/Card.tsx`. The local `cn` helper is enough for this example; no extra class-name package is needed.

```tsx
// src/components/Card.tsx
const cn = (...classes: string[]) => classes.join(' ')

export default function Card() {
  return (
    <section className="mt-4 rounded-xl border border-slate-200 bg-white p-6">
      <h1 className="text-xl font-semibold">Glide starter card</h1>
      <button
        type="button"
        className={cn('mt-3 rounded-md bg-brand px-4 py-2 text-sm text-white')}
      >
        Get started
      </button>
    </section>
  )
}
```

Replace `src/App.tsx` so the card is on the canvas. Do not keep the scaffold's `App.css` import in this file.

```tsx
// src/App.tsx
import Card from './components/Card'

export default function App() {
  return (
    <main className="mx-auto max-w-xl px-4">
      <Card />
    </main>
  )
}
```

### 3. Open Glide

Run `npm run dev` and open the `Glide:` URL Vite prints (typically `http://localhost:5173/__glide/`, or press `g + enter` in Vite's terminal). Opening `http://localhost:5173/__glide/` automatically redirects to the isolated loopback IP origin while your app loads on `localhost`. Select actual elements on the Glide canvas rather than editing the `<Card />` call site in `App.tsx`.

<p align="center">
  <img src="../../.github/assets/docs/divider.svg" alt="" width="100%">
</p>

## Your First Visual Edit

### 1. Change a static `className`

Select the white card by clicking its blank padding, not the heading or button. In **Design → Spacing → Margin**, change **Margin Top** from `16` to `32` and press **Enter**. In **Staged** mode, click **Apply Changes**. In **Instant** mode the edit writes directly.

The **WATCH AST** drawer shows this change in `src/components/Card.tsx`. If the drawer is closed, click **AST DIFF**:

```diff
-    <section className="mt-4 rounded-xl border border-slate-200 bg-white p-6">
+    <section className="rounded-xl border border-slate-200 bg-white p-6 mt-8">
```

For a literal `className`, Glide removes the old utility and appends the new one. The untouched classes keep their relative order.

### 2. Edit a utility inside `cn(...)`

Select **Get started**. In the same **Margin Top** number field, change `12` to `24`, press **Enter**, then click **Apply Changes** if you are in **Staged** mode. This time Glide replaces the utility **in place** inside the static string passed to `cn(...)`:

```diff
-        className={cn('mt-3 rounded-md bg-brand px-4 py-2 text-sm text-white')}
+        className={cn('mt-6 rounded-md bg-brand px-4 py-2 text-sm text-white')}
```

### 3. Update a Tailwind `@theme` token

Open **Tokens** and find the color row named `brand`. Change its value from `#4f46e5` to `#0ea5e9`, then click outside the input to save. Token edits write directly and do not need **Apply Changes**. **WATCH AST** now shows the declaration change in `src/index.css`; `bg-brand` stays in the button:

```diff
 @theme {
-  --color-brand: #4f46e5;
+  --color-brand: #0ea5e9;
 }
```

<p align="center">
  <img src="../../.github/assets/docs/divider.svg" alt="" width="100%">
</p>

## JSX Write-back Boundaries

| JSX | What Glide can do |
| --- | --- |
| Literal `className="mt-4 ..."` or a static string inside `cn(...)` | Change the selected property. In class helpers, a dynamic or conditional class that might override the edit can still block it. |
| `<section {...props} className="p-4">` | Edit the explicit class when it follows the spread. A later spread that might override `className` is refused with `UNSUPPORTED_OPERATION`. |
| `className={dynamicClasses}` or a template interpolation that might override the target utility | Refuse edits that cannot be resolved statically. Static portions of a template literal can be edited when they are safe to change. |
| Shared `cva()` definition used by multiple call sites | Refuse a shared-definition change when it would affect other usages. See the [class-expression rules](../../skills/glide/references/tailwind-rewriting.md) for supported variant edits. |

<p align="center">
  <img src="../../.github/assets/docs/divider.svg" alt="" width="100%">
</p>

## Troubleshooting

| Symptom | What to check |
| --- | --- |
| `/__glide/` returns 404 | Use the running Vite dev server and its printed Glide URL. Keep `glideSourceStamping()` in the active Vite config; it does not run in production builds. |
| The card is unstyled or **Tokens** is empty | Check that `tailwindcss()` is in `vite.config.ts`, `src/main.tsx` imports `src/index.css`, and that file imports Tailwind and declares `@theme`. |
| The canvas changes but the TSX file does not | In **Staged** mode, click **Apply Changes**. |
| `STALE_NODE` or `STALE_DIGEST` after editing the file yourself | Select the element again on the canvas before applying another edit. |
