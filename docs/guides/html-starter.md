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
</p>

<p align="center">
  <img src="../../.github/assets/docs/divider.svg" alt="" width="100%">
</p>

# Plain HTML + Vite starter guide

Edit a plain HTML page visually in **Glide** (`@srivarsank/glide`) without React, Vue, Svelte, Astro, or Tailwind. Changes write straight back to your `.html` file.

<p align="center">
  <img src="../../.github/assets/docs/divider.svg" alt="" width="100%">
</p>

## Before you start

- **Node.js `22.22.0` or newer.** Check with `node -v`.
- **Vite 5 or newer** with an `index.html` file and no UI framework in `package.json`.

<p align="center">
  <img src="../../.github/assets/docs/divider.svg" alt="" width="100%">
</p>

## Setup

### 1. Create a tiny project (or use your existing HTML + Vite folder)

```bash
mkdir glide-html-test
cd glide-html-test
npm init -y
npm pkg set type=module scripts.dev=vite
npm install -D vite
```

### 2. Run automatic setup

```bash
npx @srivarsank/glide setup
```

Because this project has no `vite.config.*` yet, `glide setup` installs `@srivarsank/glide`, creates a minimal `vite.config.js` (or `vite.config.ts`) with `glideSourceStamping()`, and adds `glide-components.json` to `.gitignore`.

<details>
<summary><strong>Prefer to create <code>vite.config.js</code> by hand?</strong></summary>

<br>

1. Install Glide:
   ```bash
   npm install -D @srivarsank/glide
   ```
2. Create `vite.config.js`:
   ```js
   import { defineConfig } from 'vite';
   import { glideSourceStamping } from '@srivarsank/glide/vite-plugin';

   export default defineConfig({
     plugins: [glideSourceStamping()],
   });
   ```
3. Add `glide-components.json` to `.gitignore`.

</details>

### 3. Add a page (if you created a fresh folder)

Create `index.html` in the project root:

```html
<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8">
    <title>Glide HTML starter</title>
  </head>
  <body>
    <main>
      <h1>Welcome to Vite</h1>
      <p>Edit this page in Glide.</p>
    </main>
  </body>
</html>
```

<p align="center">
  <img src="../../.github/assets/docs/divider.svg" alt="" width="100%">
</p>

## Your first visual edit

1. Start Vite:
   ```bash
   npm run dev
   ```
2. Open the `Glide:` URL printed in your terminal (usually `http://localhost:5173/__glide/`, or press `g` then `Enter`).
3. Check the topbar writeback toggle and select **Staged** mode so you can review the edit before saving (Glide remembers the last mode you chose; in **Instant** mode edits save immediately).
4. Click the **Welcome to Vite** heading on the canvas.
5. In the right **Design** panel, change the text to `Hello from Glide`.
6. Click **Apply Changes** in the bottom bar to write the edit to disk (switch the topbar toggle to **Instant** whenever you want edits to save immediately).
7. Open **WATCH AST** (press `D` or click **AST DIFF**) and check the exact diff in `index.html`:

```diff
     <main>
-      <h1>Welcome to Vite</h1>
+      <h1>Hello from Glide</h1>
       <p>Edit this page in Glide.</p>
     </main>
```

<p align="center">
  <img src="../../.github/assets/docs/divider.svg" alt="" width="100%">
</p>

## What Glide can and cannot edit

| Editable inside `<body>` | Refused (`UNSUPPORTED_OPERATION`) or not selectable |
| --- | --- |
| Static `class`, inline `style`, and allowlisted HTML attributes | `<html>`, `<head>`, and `<body>` stay unmapped and cannot be edited. |
| Plain text with no nested child tags | Text edits on elements with child tags, or inserting children into void elements like `<img>` and `<input>`. |
| Changing tags (`retag`), inserting, deleting, and moving elements | Retagging void elements, inserting children into `<textarea>` or `<title>`, and deleting or moving unclosed tags. |
| | JSX-only operations (`group`, `ungroup`, `duplicate`, clipboard paste, pasteboard). |

Glide edits `index.html` only when no UI framework (React, Vue, Svelte, or Astro) is in `package.json`. If a framework is present, edit that framework's components instead. See [Install warnings and conflicts](../INSTALL.md#install-warnings-and-conflicts) if `npm install` prints warnings.
