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

# React + Vite + Tailwind v4 starter guide

Set up **Glide** (`@srivarsank/glide`) in a React + Vite project and make three real edits that save straight into your files: a normal `className`, a class inside `cn(...)`, and a Tailwind v4 color token.

<p align="center">
  <img src="../../.github/assets/docs/divider.svg" alt="" width="100%">
</p>

## Before you start

- **Node.js `22.22.0` or newer.** Check in your terminal with `node -v`.
- **Vite 5 or newer** with React and **Tailwind CSS v4** (`@tailwindcss/vite`).

Need a fresh project to try Glide on? Create one:

```bash
npm create vite@latest glide-react-test -- --template react-ts
cd glide-react-test
npm install
npm install -D tailwindcss@^4 @tailwindcss/vite@^4
```

(Already have a React + Vite project? Skip the scaffold and start at Setup below.)

<p align="center">
  <img src="../../.github/assets/docs/divider.svg" alt="" width="100%">
</p>

## Setup

### 1. Run automatic setup

Run one command inside your project folder:

```bash
npx @srivarsank/glide setup
```

This installs `@srivarsank/glide` if needed, adds `glideSourceStamping()` to `vite.config.ts` without changing your existing formatting, and adds `glide-components.json` to `.gitignore`.

If you created the fresh Tailwind v4 sample above, make sure `tailwindcss()` is also in `vite.config.ts`:

```ts
// vite.config.ts
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { glideSourceStamping } from '@srivarsank/glide/vite-plugin';

export default defineConfig({
  plugins: [react(), tailwindcss(), glideSourceStamping()],
});
```

<details>
<summary><strong>Prefer to edit your files by hand?</strong></summary>

<br>

1. Install Glide:
   ```bash
   npm install -D @srivarsank/glide
   ```
2. Add `import { glideSourceStamping } from '@srivarsank/glide/vite-plugin';` and place `glideSourceStamping()` in the `plugins` array of `vite.config.ts`. Keep `react()` and `tailwindcss()` in place.
3. Add `glide-components.json` to `.gitignore`.

</details>

### 2. Add a sample card (optional for existing apps)

If you are following along on the test project, replace `src/index.css`:

```css
/* src/index.css */
@import "tailwindcss";

@theme {
  --color-brand: #4f46e5;
}
```

Create `src/components/Card.tsx` (the tiny `cn` helper keeps this example self-contained):

```tsx
// src/components/Card.tsx
const cn = (...classes: string[]) => classes.join(' ');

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
  );
}
```

Replace `src/App.tsx` (remove the default `App.css` import so Tailwind styles are clean):

```tsx
// src/App.tsx
import Card from './components/Card';

export default function App() {
  return (
    <main className="mx-auto max-w-xl px-4">
      <Card />
    </main>
  );
}
```

### 3. Start your dev server and open Glide

```bash
npm run dev
```

Vite prints the Glide URL right under `Local:` (usually `http://localhost:5173/__glide/`). Open it in your browser, or press `g` then `Enter` in Vite's terminal.

> [!NOTE]
> Glide redirects `localhost` to `127.0.0.1` for the editor tab while loading your app on `localhost`. This is normal and keeps your app isolated from the editor.

<p align="center">
  <img src="../../.github/assets/docs/divider.svg" alt="" width="100%">
</p>

## Your first visual edit

Before making your first edit, check the topbar writeback toggle and select **Staged** mode so you can review edits before saving them to disk (Glide remembers your last chosen mode, so if you previously switched to **Instant**, edits write immediately without waiting for **Apply Changes**). You can switch to **Instant** anytime to save on every change.

### 1. Edit spacing on a normal `className`

1. Click the blank white padding of the card (not the heading or button).
2. In the right **Design** panel, go to **Spacing -> Margin**, change **Margin Top** from `16` to `32`, and press **Enter**.
3. Click **Apply Changes** in the bottom bar (skipped if you switched to **Instant**).
4. Look at the **WATCH AST** drawer at the bottom (press `D` or click **AST DIFF** if it is closed). It shows the exact diff written to `src/components/Card.tsx`:

```diff
-    <section className="mt-4 rounded-xl border border-slate-200 bg-white p-6">
+    <section className="rounded-xl border border-slate-200 bg-white p-6 mt-8">
```

Only `mt-4` changed to `mt-8`. Every other class and quote stayed untouched.

### 2. Edit a class inside `cn(...)`

1. Click the **Get started** button.
2. Under **Design -> Spacing -> Margin**, change **Margin Top** from `12` to `24` and press **Enter**.
3. Click **Apply Changes** (if in **Staged** mode).

Glide updates the class in place inside `cn(...)`:

```diff
-        className={cn('mt-3 rounded-md bg-brand px-4 py-2 text-sm text-white')}
+        className={cn('mt-6 rounded-md bg-brand px-4 py-2 text-sm text-white')}
```

### 3. Change a Tailwind v4 `@theme` color token

1. Click the **Tokens** tab on the right panel and find `brand`.
2. Change `#4f46e5` to `#0ea5e9` and click outside the box to save (token edits save right away, even in **Staged** mode).
3. Check **WATCH AST**: `src/index.css` updated while the button still uses `bg-brand`:

```diff
 @theme {
-  --color-brand: #4f46e5;
+  --color-brand: #0ea5e9;
 }
```

<p align="center">
  <img src="../../.github/assets/docs/divider.svg" alt="" width="100%">
</p>

## What Glide can and cannot edit

Glide only saves edits it can apply cleanly. If an element relies on runtime logic, Glide refuses the edit with a clear reason and leaves your file unchanged.

| JSX pattern | What happens |
| --- | --- |
| Static `className="mt-4 ..."` or static string inside `cn(...)` / `clsx(...)` | Fully editable. |
| `<section {...props} className="p-4">` | Editable, because `className` comes after the spread. A spread placed *after* `className` is refused (`UNSUPPORTED_OPERATION`). |
| `className={computedValue}` or a conditional that could override your edit | Refused so Glide does not break your runtime logic. Edit it in code. |
| Shared `cva()` styles used by multiple components | Protected by default; use the **Edit Scope** dropdown to target one variant or opt into updating all users. See the [class-expression rules](../../skills/glide/references/tailwind-rewriting.md). |

<p align="center">
  <img src="../../.github/assets/docs/divider.svg" alt="" width="100%">
</p>

## Troubleshooting

| What you see | How to fix it |
| --- | --- |
| `/__glide/` shows 404 | Make sure `npm run dev` is running (not `npm run build` / `preview`) and `glideSourceStamping()` is in `vite.config.ts`. Run `npx @srivarsank/glide setup` to check. |
| The card has no styling or **Tokens** is empty | Confirm `tailwindcss()` is in `vite.config.ts`, `src/main.tsx` imports `src/index.css`, and `src/index.css` has `@import "tailwindcss";` and `@theme`. |
| The canvas changed, but my `.tsx` file did not | Click **Apply Changes** in the bottom bar (Glide defaults to **Staged** mode). |
| `CONFLICT`, `STALE_NODE` or `STALE_DIGEST` after changing the element in your code editor | Click the element again on the canvas to refresh it, then retry. |
| Warnings during `npm install` | See [Install warnings and conflicts](../INSTALL.md#install-warnings-and-conflicts). |
