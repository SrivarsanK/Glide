<p align="center">
  <a href="../../README.md"><b>README</b></a>
  &nbsp;·&nbsp;
  <a href="../README.md"><b>Docs index</b></a>
  &nbsp;·&nbsp;
  <a href="../INSTALL.md"><b>Install guide</b></a>
  &nbsp;·&nbsp;
  <a href="#setup"><b>Setup</b></a>
  &nbsp;·&nbsp;
  <a href="#your-first-visual-edit"><b>First edit</b></a>
  &nbsp;·&nbsp;
  <a href="#what-is-editable-vs-refused"><b>Boundaries</b></a>
</p>

<p align="center">
  <img src="../../.github/assets/docs/divider.svg" alt="" width="100%">
</p>

# Plain HTML + Vite Starter Guide

Glide can edit a plain HTML page served by Vite. You don't need React, Vue, Svelte, Astro, or Tailwind. Changes are written back to the HTML file.

## Prerequisites

- Node.js `>= 22.22.0`.
- Vite 6, 7, or 8 and a framework-free project with an `index.html` entry. The example below uses Vite 8.

<p align="center">
  <img src="../../.github/assets/docs/divider.svg" alt="" width="100%">
</p>

## Setup

### 1. Create the project

For a new project:

```bash
mkdir glide-html-test
cd glide-html-test
npm init -y
npm pkg set type=module scripts.dev=vite
npm install -D vite@8 @srivarsank/glide
```

In an existing framework-free Vite project, install only `@srivarsank/glide` as a dev dependency and keep your existing Vite version.

### 2. Add the Vite plugin

Create `vite.config.ts`, or add the plugin to your existing config:

```ts
import { defineConfig } from 'vite';
import { glideSourceStamping } from '@srivarsank/glide/vite-plugin';

export default defineConfig({
  plugins: [glideSourceStamping()],
});
```

### 3. Add a page and ignore the component index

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

Add the generated component index to `.gitignore`:

```gitignore
glide-components.json
```

<p align="center">
  <img src="../../.github/assets/docs/divider.svg" alt="" width="100%">
</p>

## Your First Visual Edit

1. Run `npm run dev`. Open the exact `http://127.0.0.1:<port>/__glide/` address printed in your terminal (usually `http://127.0.0.1:5173/__glide/`).
2. Open the `/` preview and select the heading. Set the topbar writeback toggle to **Staged** so the whole replacement is saved in one change.
3. In **Design**, replace the heading text with `Hello from Glide`, then click **Apply Changes**.
4. Open the **WATCH AST** drawer (shortcut **D**) and confirm that the staged edit changed only the heading text in `index.html`:

```diff
     <main>
-      <h1>Welcome to Vite</h1>
+      <h1>Hello from Glide</h1>
       <p>Edit this page in Glide.</p>
     </main>
```

## What is editable vs. refused

| Editable inside `<body>` | Refused (`UNSUPPORTED_OPERATION`) or not selectable |
| --- | --- |
| Static `class`, inline `style`, and supported static attributes | `<html>`, `<head>`, and `<body>` are not stamped and can't be selected for write-back. |
| Literal text with no child elements | Text edits on elements with child tags, and text or child inserts inside void elements such as `<img>` and `<input>`. |
| Retagging supported elements; inserting, deleting, and moving elements inside `<body>` | Retagging void elements, inserting children into `<textarea>` or `<title>`, and deleting or moving unclosed tags. |
| | JSX-only operations such as group, ungroup, duplicate, clipboard paste, and pasteboard detach/attach. |

Glide stamps HTML entry pages only when it detects no framework. If React, Vue, Svelte, or Astro is present in `package.json`, edit the framework's source files instead of its `index.html` mount point. See [Static HTML write-back rules](../../skills/glide/references/framework-adapters.md#5-static-html-html) and the [installation guide](../INSTALL.md) for details.
