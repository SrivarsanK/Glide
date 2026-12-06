# C4: Vue, Svelte and Astro parity

Status: **done**: PR #72 (attributes, retag, insert, delete and move; group, duplicate, paste and the pasteboard stay JSX-only) · Size: L · Depends on: A2, A3 · Branch: `feat/c3-c4`

## Goal

Attributes, retag, insert, delete and move work in Vue, Svelte and Astro files the way they do in
JSX, so the Interactions panel works in those projects too.

## Current state (verified 2026-11-21)

- **`template-mutations.ts`** (`transformTemplateBatch`) handles `class`, `multi-class`, `style`,
  `layout` and `text` only.
- **Adapters** (`packages/adapters/*/src`):
  - Vue: `updateVueSFCClass`, `updateVueSFCStyle`, `updateVueSFCText`, `readVueClass`, `listVueElements`
  - Svelte: `listSvelteElements`, `readSvelteClassAt`, `setSvelteClassAt`, `setSvelteStyleAt`,
    `setSvelteTextAt`
  - Astro: `listAstroElements`, `readAstroClassAt`, `setAstroClassAt`, `setAstroStyleAt`,
    `setAstroTextAt`
- **The README table** says structural edits are JSX-only.

## Steps (one framework per branch: Vue, then Svelte, then Astro, then plain HTML)

1. [x] **Attributes** with A2's rules. Use lowercase names (`popovertarget`, `class`). Refuse bound
   attributes: Vue's `:href`/`v-bind`, Svelte's `{expr}` and spreads, Astro expressions.
2. [x] **Retag** with A3's rules.
3. [x] **Insert, delete and move.** One structural edit per transaction. The writer splices the element's own source. A binding keeps its text. A move into or out of a loop or slot is refused.
4. [x] **Interactions panel:** it emits the same change types, so check that it works and fix any
   framework-specific spellings.

## As built (2026-11-21)

- One branch for all four, not one per framework: the rules are shared, so each adapter only adds a read, a
  write and a rename (`read*AttributeAt`, `set*AttributeAt`, `read*TagAt`, `rename*TagAt`; Vue takes an id).
- The rules live once: `checkAttributeValue` and `templateAttributeName` in `props.ts`, `checkRetag` and
  `RETAG_TARGETS` in `structure.ts`. JSX uses them too. `transformTemplateBatch` applies them.
- Template names are lowercase (`popovertarget`); the editor's React names are mapped.
- A duplicate id is found by a text match over the file (refuses a false match rather than miss one).
- Checked in the Vue test app: Interactions panel "Open URL" turned a `<section>` into `<a href>` with both
  tags renamed, and undo restored the file exactly.
- Not done in that pass: the attribute rows of the props inspector (JSX-only `inspect-props`), and insert, delete and move.

## As built (2026-12-05)

Insert, delete and move (reorder and reparent) work in Vue, Svelte, Astro and HTML. A void or self-closing tag cannot take a child. A Vue or Svelte component can be deleted or moved, and cannot take a child. An Astro component with a closing tag can. Detached pasteboard inserts are refused (`pasteboard is JSX-only`). Group, ungroup, arrange, duplicate and paste stay refused. The props inspector's attribute rows are still JSX-only. An unclosed tag and an element inside an Astro expression are refused. A `textarea` or `title` cannot take a child. A move into or out of a loop, slot or snippet is refused, even one that reads none of its names. Delete, draw and a Layers move were clicked through in the HTML, Vue, Svelte and Astro test apps; that found and fixed a Layers parent lookup that skipped every other tree level.

## Tests

A test file per adapter in `src/__tests__/`, mirroring the JSX cases from A2 and A3.

## Done when

In a Vue project, a drawn frame can become a link and open an overlay, with the same safety as JSX.
