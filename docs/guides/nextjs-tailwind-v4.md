<p align="center">
  <a href="../../README.md"><b>README</b></a>
  &nbsp;·&nbsp;
  <a href="../README.md"><b>Docs index</b></a>
  &nbsp;·&nbsp;
  <a href="../INSTALL.md"><b>Install guide</b></a>
  &nbsp;·&nbsp;
  <a href="#prerequisites"><b>Prerequisites</b></a>
  &nbsp;·&nbsp;
  <a href="#minimal-app-router--tailwind-v4-setup"><b>Quick-test setup</b></a>
  &nbsp;·&nbsp;
  <a href="#your-first-visual-edit"><b>First edit</b></a>
  &nbsp;·&nbsp;
  <a href="#nextjs-boundaries"><b>Boundaries</b></a>
  &nbsp;·&nbsp;
  <a href="#troubleshooting"><b>Troubleshooting</b></a>
</p>

<p align="center">
  <img src="../../.github/assets/docs/divider.svg" alt="" width="100%">
</p>

# Next.js + Tailwind v4 Quick-Test Guide

Run **Glide** (`@srivarsank/glide`) against a local Next.js dev server without installing `glideSourceStamping()` or modifying `next.config.*`. In development, Glide attaches over a local proxy, resolves clicked elements through React's owner stacks and Next.js dev source maps, and discovers both App Router (`app/`, `src/app/`) and Pages Router (`pages/`, `src/pages/`) routes automatically.

<p align="center">
  <img src="../../.github/assets/docs/divider.svg" alt="" width="100%">
</p>

## Prerequisites

- **Node.js `>= 22.22.0`** (check with `node -v`, matching `package.json`).
- **A local Next.js dev server** (`npm run dev`, default port `3000`). No Vite plugin or Babel config is required.

<p align="center">
  <img src="../../.github/assets/docs/divider.svg" alt="" width="100%">
</p>

## Minimal App Router + Tailwind v4 Setup

Use an existing Next.js + Tailwind v4 app, or create a minimal test app in under a minute:

```bash
npx create-next-app@latest glide-next-test --ts --tailwind --app --eslint
cd glide-next-test
```

> [!NOTE]
> If your existing project uses `src/app/`, edit `src/app/globals.css` and `src/app/page.tsx` in the steps below instead of creating a root `app/` folder (Next.js ignores `src/app/` when a root `app/` directory exists).

### 1. Define Tailwind v4 `@theme` Tokens in `app/globals.css`

Ensure your main stylesheet (`app/globals.css`) imports Tailwind v4 and declares a `@theme` block with color or font-family tokens:

```css
/* app/globals.css */
@import "tailwindcss";

@theme {
  --color-brand: #4f46e5;
  --color-surface: #f8fafc;
  --font-display: "Inter", sans-serif;
}
```

### 2. Add a Static Page Element in `app/page.tsx`

Keep the elements you want to edit visually as static JSX with literal `className` strings:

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

### 3. Ignore `glide-components.json`

While Glide runs, it generates and refreshes `glide-components.json` in the project root as a live component index. Add it to `.gitignore` so it is not committed:

```gitignore
glide-components.json
```

### 4. Start Next.js and Attach Glide

In **Terminal 1**, start the Next.js dev server:

```bash
npm run dev
```

In **Terminal 2** (inside the same project directory), attach Glide to port `3000`:

```bash
npx @srivarsank/glide 3000
```

Open the editor URL printed in your terminal (`http://localhost:7777`), which redirects automatically to `http://127.0.0.1:7777/`.

> [!NOTE]
> Glide serves the editor on `127.0.0.1` while proxying your Next.js app on `localhost` so app scripts stay origin-isolated from the editor session.

<p align="center">
  <img src="../../.github/assets/docs/divider.svg" alt="" width="100%">
</p>

## Your First Visual Edit

### 1. Edit a Tailwind Utility Class and Inspect `WATCH AST`

1. Click the **Get Started** `<button>` on the canvas.
2. In the **Design** inspector tab, under **Spacing → Margin**, change the top field (**Margin Top**) from `24` (`mt-6`) to `32`.
3. Click **Apply Changes** in the staged edits bar to write the buffered edit to `app/page.tsx` (a fresh editor defaults to **Staged** mode; you can also switch the topbar writeback toggle to **Instant** before editing to write directly on each change).
4. Inspect the **`WATCH AST`** diff drawer at the bottom of the canvas (it starts open; click **`AST DIFF`** or press **`D`** to toggle it) to see the exact atomic JSX diff written to `app/page.tsx`:

```diff
-          className="mt-6 rounded-lg bg-brand px-5 py-2.5 text-sm font-medium text-white"
+          className="rounded-lg bg-brand px-5 py-2.5 text-sm font-medium text-white mt-8"
```

Only the edited utility class changes (Glide removes `mt-6` and appends `mt-8` at the end of a static `className`); untouched classes (`rounded-lg`, `bg-brand`, `px-5`, `py-2.5`, `text-sm`, `font-medium`, `text-white`) and surrounding source formatting remain intact.

### 2. Edit `@theme` Tokens in the **Tokens** Tab

Switch to the **Tokens** tab in the inspector to view and edit Tailwind v4 color (`--color-*`) and font-family (`--font-*`) tokens detected from `app/globals.css`. When you update a token such as `--color-brand` and press **Enter** (or blur the input), Glide writes directly to disk using PostCSS — updating only that declaration in your `@theme` block (or its supported referenced `:root` / `.dark` CSS variable; fallback forms like `var(--brand, #4f46e5)` are replaced with a literal so later edits to `--brand` will not update the token) without waiting for **Apply Changes** and without reformatting the rest of the file.

<p align="center">
  <img src="../../.github/assets/docs/divider.svg" alt="" width="100%">
</p>

## Next.js Boundaries

Plugin-free Next.js editing works through React dev owner stacks and dev source maps, which creates two important boundaries:

### 1. Dev Server Only (Production Builds Are Not Editable)

Both React owner stacks and dev source maps are stripped from production builds (`next build && next start`). Always attach Glide to a running `next dev` server. (Vue, Svelte, and Astro projects still require `glideSourceStamping()` in Vite.)

### 2. Component Call Sites Stay Read-Only (`UNMAPPED_SOURCE`)

If a page renders a child component call site such as `<Card />`, clicking still selects it, but attempting to edit or save the call site in the caller file returns `UNMAPPED_SOURCE` — Glide only rewrites concrete HTML/JSX elements at their defining source location.

- **What works:** Select an HTML element rendered *inside* the component, or open and edit the component's own source file (for example, `components/Card.tsx`). Static string arguments inside `cn`/`clsx`/`twMerge` (when no conditional class conflicts with the edit), template literal text, and same-file `cva` variants are also editable.
- **What stays read-only:** Component call sites (`<Card />`), opaque dynamic class or style expressions (`className={computed}`), and a `{...spread}` that may override the edited attribute (an explicit `className` placed *after* `{...props}` stays editable) — these return `UNSUPPORTED_OPERATION`.

> [!TIP]
> **Automatic route discovery:** Glide detects App Router pages (`app/` or `src/app/` matching `page.{tsx,jsx,ts,js,mdx}`, skipping private `_` folders) and Pages Router files (`pages/` or `src/pages/`, skipping `api/`, `_app`, `_document`, and `_error`). If both root and `src/` folders exist, root `app/` and `pages/` take precedence, matching Next.js.

<p align="center">
  <img src="../../.github/assets/docs/divider.svg" alt="" width="100%">
</p>

## Troubleshooting

| Symptom | Cause & Solution |
| --- | --- |
| `UNMAPPED_SOURCE` when editing or saving | The resolved owner-stack position is a component call site (such as `<Card>`) or the dev source map is stale. Re-select the inner HTML element or edit the component's own file directly. |
| Elements select, but properties are disabled | Next.js is serving a production build, or Glide was not pointed at the running dev server port. Start `npm run dev` and re-attach with `npx @srivarsank/glide 3000`. |
| `Could not reach dev server` on port `7777` | Next.js is running on a different port. Pass that port explicitly (`npx @srivarsank/glide <port>`) or update the URL in the topbar **Dev Target** popover. |
| `STALE_DIGEST` or `STALE_NODE` | The file was edited on disk after you selected the element. Click the element again on the canvas before saving. |
| Port `7777` is already in use | Start Glide on another port with `PORT=8888 npx @srivarsank/glide 3000` or set `"port"` in `glide.config.json`. |

For configuration options (`glide.config.json`), MCP setup, and Vite/Astro plugin instructions, see the [Installation & integration guide](../INSTALL.md).
