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

# Next.js + Tailwind v4 starter guide

Run **Glide** (`@srivarsank/glide`) on a local Next.js dev server with **zero config file edits**. You do not install a Vite plugin and you do not change `next.config.*`. Glide attaches over a local proxy, finds your App Router and Pages Router routes automatically, and writes visual changes straight back into your `.tsx` and CSS files.

<p align="center">
  <img src="../../.github/assets/docs/divider.svg" alt="" width="100%">
</p>

## Before you start

- **Node.js `22.22.0` or newer.** Check with `node -v`.
- **A Next.js project** running locally (`npm run dev`, default port `3000`).

Need a fresh test app? Create one:

```bash
npx create-next-app@latest glide-next-test --ts --tailwind --app --eslint
cd glide-next-test
```

<p align="center">
  <img src="../../.github/assets/docs/divider.svg" alt="" width="100%">
</p>

## Setup

### 1. Run automatic setup (optional, takes 2 seconds)

```bash
npx @srivarsank/glide setup
```

For Next.js, `glide setup` confirms no `next.config.*` edit is needed and adds `glide-components.json` to `.gitignore` for you. If you skip `glide setup`, add `glide-components.json` to `.gitignore` manually so Glide's generated component index stays out of Git.

### 2. Add sample styles and a card (optional for existing apps)

> [!NOTE]
> If your project uses `src/app/`, edit `src/app/globals.css` and `src/app/page.tsx` instead of creating a root `app/` folder.

In `app/globals.css`, define Tailwind v4 `@theme` tokens:

```css
/* app/globals.css */
@import "tailwindcss";

@theme {
  --color-brand: #4f46e5;
  --color-surface: #f8fafc;
  --font-display: "Inter", sans-serif;
}
```

In `app/page.tsx`, render a static card and button:

```tsx
// app/page.tsx
export default function HomePage() {
  return (
    <main className="min-h-screen bg-surface p-10">
      <section className="mx-auto max-w-xl rounded-xl border border-slate-200 bg-white p-8">
        <h1 className="font-display text-2xl font-semibold text-slate-900">
          Glide + Next.js Quick Test
        </h1>
        <p className="mt-2 text-sm text-slate-600">
          Select this card or the button below in Glide to write Tailwind edits directly back to source.
        </p>
        <button
          type="button"
          className="mt-6 rounded-lg bg-brand px-5 py-2.5 text-sm font-medium text-white"
        >
          Get Started
        </button>
      </section>
    </main>
  );
}
```

### 3. Start Next.js and attach Glide (two terminals)

In **Terminal 1**, start Next.js:

```bash
npm run dev
```

In **Terminal 2** (inside the same project folder), attach Glide to port `3000`:

```bash
npx @srivarsank/glide 3000
```

Open `http://localhost:7777` in your browser. Glide redirects the editor tab to `http://127.0.0.1:7777/` while loading your app on `localhost` so app scripts stay isolated from the editor.

<p align="center">
  <img src="../../.github/assets/docs/divider.svg" alt="" width="100%">
</p>

## Your first visual edit

### 1. Edit spacing on the button

1. Check the topbar writeback toggle and select **Staged** mode so you can review edits before saving (Glide remembers the last mode you chose; if you previously switched to **Instant**, edits save immediately before clicking **Apply Changes**).
2. Click the **Get Started** button on the canvas.
3. In the right **Design** panel, go to **Spacing -> Margin** and change **Margin Top** from `24` (`mt-6`) to `32`.
4. Click **Apply Changes** in the bottom bar to write the staged edit to disk (switch the topbar toggle to **Instant** whenever you want edits to save on every change).
5. Look at the **WATCH AST** drawer at the bottom (press `D` or click **AST DIFF** if closed):

```diff
-          className="mt-6 rounded-lg bg-brand px-5 py-2.5 text-sm font-medium text-white"
+          className="rounded-lg bg-brand px-5 py-2.5 text-sm font-medium text-white mt-8"
```

Only `mt-6` changed to `mt-8`. Every other class and line stayed untouched.

### 2. Edit a Tailwind v4 `@theme` color token

1. Open the **Tokens** tab on the right panel.
2. Change `--color-brand` (`brand`) from `#4f46e5` to `#0ea5e9` and press **Enter** (or click outside the box).
3. Glide saves that single line straight into `app/globals.css` right away, without waiting for **Apply Changes**.

<p align="center">
  <img src="../../.github/assets/docs/divider.svg" alt="" width="100%">
</p>

## What Glide can and cannot edit

On Next.js, Glide resolves clicked elements using React's development source maps. That creates two clear rules:

1. **Dev mode only.** Always run `npm run dev` (`next dev`). Production builds (`next build && next start`) strip source maps and are not editable.
2. **Edit HTML elements, not component wrappers.** If a page renders `<Card />`, clicking `<Card />` selects it, but saving directly on the call site returns `UNMAPPED_SOURCE`. Click an inner HTML tag (`<button>`, `<h1>`, `<div>`) inside `<Card />`, or edit `components/Card.tsx` directly.

Static `className` strings, static strings inside `cn`/`clsx`/`twMerge`, template literal text, and `cva` variants are editable. Computed expressions (`className={computed}`) and spreads placed after `className` stay read-only (`UNSUPPORTED_OPERATION`).

> [!TIP]
> **Automatic route discovery:** Glide finds App Router (`app/` or `src/app/`) and Pages Router (`pages/` or `src/pages/`) routes automatically, skipping private `_` folders and `api/`.

<p align="center">
  <img src="../../.github/assets/docs/divider.svg" alt="" width="100%">
</p>

## Troubleshooting

| What you see | How to fix it |
| --- | --- |
| `UNMAPPED_SOURCE` when saving | You clicked a component call site (like `<Card />`) or the source map is stale. Click an inner HTML tag, or edit the component's own file. |
| Elements highlight, but the right panel is disabled | Make sure Next.js is running `npm run dev` (not a production build) and Glide is attached to its port (`npx @srivarsank/glide 3000`). |
| Canvas changed, but `page.tsx` did not | Click **Apply Changes** in the bottom bar (Glide defaults to **Staged** mode). |
| `Could not reach dev server` on port `7777` | Check what port Next.js started on and pass it (`npx @srivarsank/glide <port>`), or change it in the topbar **Dev Target** popover. |
| `CONFLICT`, `STALE_NODE` or `STALE_DIGEST` | You changed the element outside Glide after selecting it. Click the element again and retry. |
| Port `7777` is already in use | Run `npx @srivarsank/glide -p 8888 3000` or set `"port"` in `glide.config.json`. |
| Warnings during `npm install` | See [Install warnings and conflicts](../INSTALL.md#install-warnings-and-conflicts). |
