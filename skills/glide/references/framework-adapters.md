# Framework Adapters & Write-Back Guide

Glide saves edits to five file types. JSX/TSX has full support. Template files (Vue, Svelte, Astro, HTML) support class, inline style, text, attributes, retag, and insert, delete and move. `group`, `ungroup`, `arrange`, `duplicate`, `paste`, the pasteboard (`detach`/`attach`), `extract` (`extract_component`), `insert-markup`, `clipboard-paste`, `insert-asset` (new `<img>`), `prop` edits, and edit scopes are JSX-only.

A writer **refuses** an edit that it cannot make exactly (`UNSUPPORTED_OPERATION`). In that case, edit the file in source. Template insert, delete and move also refuse an unclosed tag, an element inside an Astro expression, a `textarea` or `title` as a destination, and a move into or out of a loop or slot.

---

## 1. React / JSX / TSX (`packages/ast-writer`)

- **Engine**: `@babel/parser` (TypeScript and JSX). Changed text is spliced into the original source, so formatting, comments and quotes stay as written. A change that cannot be written that way is refused.
- **Entry point**: `transformJSXBatch(source, operations, { theme })`.
- **Supported**:
  - Class edits on a static `className`, on `cn` / `clsx` / `cx` / `classnames` / `classNames` / `twMerge` / `twJoin` / `cva` / arrays / `clsx` objects / template-literal class expressions, and on individual `cva` variant options.
  - Style edits in the rule of the element's CSS Modules class (`classTarget: { kind: 'css-class', className }`), when its `.module.css` file is a default or namespace import and the element always has exactly one class from it. `writeClassRule` in `packages/core/src/css-rules.ts` changes the one value. The stylesheet is a side file of the edit, so its digest goes into `sideEffectDigests`.
  - Inline `style={{ ... }}` and layout/position edits.
  - Text edits that keep child elements and expressions.
  - Allowlisted HTML attribute edits (`href`, `target`, `rel`, `id`, `type`, `title`, `alt`, `src`, `name`, `placeholder`, `disabled`, `popover`, `popoverTarget`, `popoverTargetAction`, `role`, `data-transition`, `data-sides`, `data-inner`, `d`, `aria-*`) and literal component prop edits.
  - Tag renaming (`retag`), CSS keyframe animations, inline SVG shapes/pen paths, Asset board new `<img>` inserts, and system clipboard paste.
  - Structural edits: `insert`, `insert-markup`, `delete`, `duplicate`, `paste`, `reorder`, `reparent`, `group`, `ungroup`, `arrange`, `extract`, `detach`, `attach`, and `workspace-position`.
- **Refused**: `className` from a spread; a class that a condition or shared `cva` definition would override; copies of dynamic bindings; cross-scope `attach` moves; and cross-scope `reorder`/`reparent` moves when the subtree contains dynamic expressions, spreads, identity attributes (`id`, `key`, `ref`, `data-gl-source`, workspace attrs), or component tags (purely static HTML subtrees can move across lexical scopes).

---

## 2. Vue Single File Components (`packages/adapters/vue`)

- **Engine**: `@vue/compiler-sfc`. The element is found by the exact position of its tag in the template.
- **Supported**: static `class`, static `style`, one literal text segment, static attributes, retag, and insert, delete and move. `<script>` and `<style>` blocks stay untouched. A component can be deleted or moved.
- **Refused**: `:class` / `:style` / `v-bind`; text controlled by `v-text` or `v-html` (`@vue/compiler-sfc` strips `v-pre` during parsing, so a literal text edit on an element with `v-pre` is not refused); duplicate attributes; template preprocessors such as Pug; attribute edits or retag on a component (`node.tagType !== 0`, and capitalized components are not stamped on canvas); insert into a component; moves across `v-for` / `v-slot` / `slot-scope`; and JSX-only structural/clipboard/prop operations.

---

## 3. Svelte Components (`packages/adapters/svelte`)

- **Engine**: `svelte/compiler` (`parse`), masking preprocessed `<style lang="...">` blocks. The result is parsed again after each edit.
- **Supported**: static `class`, static `style`, one literal text segment, static attributes, retag, and insert, delete and move. A component can be deleted or moved.
- **Refused**: `class="a {b}"` and other dynamic values; `class:`, `style:`, and `bind:` directives; duplicate attributes; elements with `{...spread}`; targeting a component such as `<Card>` for class/style/text/attribute/retag (not stamped on canvas; direct calls return `NODE_NOT_FOUND` because `listSvelteElements` excludes components); insert into a component (`UNSUPPORTED_OPERATION`); moves across `{#each}` / `{#await}` / `let:` / snippet boundaries; and JSX-only operations.

---

## 4. Astro Components (`packages/adapters/astro`)

- **Engine**: a tag scanner that reads the opening tag at the exact stamped position. Frontmatter, comments, `<script>`, `<style>`, `<textarea>`, and `<title>` bodies are masked.
- **Supported**: static `class`, static `style`, text of an element that holds only literal text, static attributes, retag, and insert, delete and move. A component with a closing tag can be deleted, moved, or given a child.
- **Refused**: `class:list`, `class={...}`, template-literal attributes (`` class=`...` ``), shorthand `{attr}`, `style={{...}}`, `set:html`, `set:text`, any `<attr>:*` directive, duplicate attributes, `{...spread}`; text with expressions or child elements; class, style, text, attribute, or retag edits on a component; and JSX-only operations.

---

## 5. Static HTML (`.html`)

- **Engine**: the same tag scanner as Astro.
- **Stamping**: HTML entry pages (`transformIndexHtml`) are stamped only in projects with no UI framework (`framework === 'unknown'`). In a React, Vue, Svelte, or Astro project, `index.html` is a mount point and is not editable in Glide. `<html>`, `<head>` and `<body>` are never stamped; only elements inside `<body>` are editable.
- **Supported**: `class`, `style`, text of an element that holds only text, static attributes, retag, and insert, delete and move.
- **Refused**: text of an element with child tags; a void tag such as `<img>` cannot hold text, take a child, or be retagged; inserting into `<textarea>` or `<title>`; deleting or moving unclosed tags; and JSX-only operations.
