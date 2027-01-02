---
name: glide
description: >
  How to change UI in a project that uses the Glide visual editor (@srivarsank/glide), and how to
  explain what Glide did. Use this skill whenever the project has `glideSourceStamping` in its Vite
  or Astro config, a `glide-components.json` file, or `data-gl-source` attributes; whenever the user
  mentions Glide, the visual editor, the canvas, `/__glide/`, or port 7777; and whenever the user asks
  why a Glide edit was refused (`UNSUPPORTED_OPERATION`, `CONFLICT`, `STALE_DIGEST`, `STALE_NODE`, `UNMAPPED_SOURCE`) or why an
  element cannot be selected or edited. Also use it before you edit JSX, Vue, Svelte, Astro or HTML
  markup in such a project, so that your edits and the user's canvas edits do not conflict.
---

# Glide

> Doc version: Glide 3.2.1 · Checked 2026-12-23 · [Out of date? Report it](https://github.com/SrivarsanK/Glide/issues/new?template=doc_update.yml)

Glide is a visual editor that runs next to the dev server. The user selects an element on a live
preview of the app, changes it, and Glide writes the change into the source file. There is no
second copy of the design: the source file is the only record.

You do not drive the canvas. You edit source files, and Glide watches the project and updates the
canvas. So your job in a Glide project is to (1) find the right element fast, (2) edit it in a way
that Glide and the user can keep working with, and (3) explain Glide's behavior when the user asks.

## Use Glide's tools when you have them

If your tool list includes Glide's MCP tools (`get_selection`, `get_source`, `update_styles`, …), prefer them: `get_selection` shows what the user selected, and edit tools keep edits in the project's style format and list them in the user's History. For anything the tools do not cover, edit source files directly.

- **Setup & discovery:** Run `npx @srivarsank/glide setup` (or `setup --with-ai`) to wire Vite/Astro configs and `.gitignore` automatically; configure MCP via `npx @srivarsank/glide mcp install --agent claude` (or `cursor`, `vscode`, `all`), inspect setup and live reachability with `npx @srivarsank/glide mcp status` (`--json`), or run `npx -y @srivarsank/glide mcp` over stdio. Call `get_guide` once for conventions, and `inspect_element` for an element's tag, classes, box, computed styles, and child count.
- **Visual edits & screenshots:** Build new JSX sections with `insert_markup` (`insert_markup`, `duplicate_element`, and `extract_component` are JSX-only). After any visual edit, call `capture_screenshot` on the element (on `current.source` when the answer has it) and inspect the image before describing it.
- **Design freeze vs. Live Preview:** Design-mode artboards hold still once settled (entrance animations rest at their end state while loops, repeating timers, and media pause); motion, scroll parallax, and interactions run in Live Preview.
- **Workspace UI state:** Controls span the `40px` topbar (`55`-preset Figma frame picker, zoom, Light/Dark toggle), `42px` icon rail (`Layers`, `Pages`, `Assets`, `History`, `MCP Hub`, `Code`), `Design`/`Code`/`Tokens` inspector tabs, `WATCH AST` diff drawer (`D`), and footer updater. Artboard positions, Layers lock/hide flags, Live Preview width, writeback mode, and Carbon Obsidian Dark / Daylight Ash Light theme live only in editor `localStorage`.

When the user says "do my Glide requests", call `get_requests`, make each change, then call `resolve_request` with its id and a one-line note on what you did. A `detached` request's element is gone, or its file changed while the editor was not connected: ask the user before you guess. A `changed` request may have another element in its place now: another program changed it, or its file changed while no editor was open. Its `tag` is what the user pinned it to, and it has no classes. Read the source there, and ask the user unless the text clearly fits it.

## Find the element

Do not guess file paths. If `glide-components.json` is in the project root, it lists every
component with its file and its elements, each with a line and column.

```bash
node <this skill folder>/scripts/query-components.mjs --list                # all components (add --json for JSON)
node <this skill folder>/scripts/query-components.mjs --name Card           # first matching component, as JSON
node <this skill folder>/scripts/query-components.mjs --search card         # components matching name (supports --json)
node <this skill folder>/scripts/query-components.mjs --file src/Card.tsx   # components matching file path (supports --json)
node <this skill folder>/scripts/query-components.mjs --target <id>         # look up one element id, as JSON
node <this skill folder>/scripts/query-components.mjs --help                # show usage (-h / --help)
```

In each component, the element with `isRoot: true` is the outer wrapper: use it for background,
outer padding and size. A capitalized `tagName` (`<UserAvatar>`) is another component; look up its
own entry to change what it renders. For the file format and edge cases, read the
`glide-component-segregator` skill.

If the file is missing, Glide is not running. Read the source files directly; do not create the
file by hand, because Glide overwrites it.

## Edit so that Glide can keep working

The user may have the editor open while you work. Four rules keep your edits and theirs compatible.

**Change one thing, keep the rest.** For a Tailwind change, replace only the class for that
property and keep the others. `md:`, `hover:` and similar classes are separate decisions the user
made; an edit to the base padding must not remove `md:p-8`. Keep arbitrary values such as
`w-[420px]`, and prefer the project's theme tokens over raw values. Details and the prefix table:
[references/tailwind-rewriting.md](references/tailwind-rewriting.md).

**Keep static things static.** Glide can only save an edit when it can point at one literal in the
source. If you turn `class="p-4"` into a computed value, the user can no longer edit that element
on the canvas. Use a dynamic class only where the behavior needs it. The same goes for attributes:
the editor adds and edits allowlisted HTML attributes (`href`, `target`, `rel`, `id`, `type`,
`title`, `alt`, `src`, `name`, `placeholder`, `disabled`, `popover`, `popoverTarget`,
`popoverTargetAction`, `role`, `data-transition`, `data-sides`, `data-inner`, `d`, and `aria-*`)
on HTML elements while they are static string literals or bare boolean attributes (`disabled`,
`popover`). Interactions made in the editor are either plain links (`<a href="/page">`,
`href="https://…"` with `target="_blank"` (which automatically adds `rel="noopener noreferrer"`)
or `href="#id"` to scroll) or native Popover buttons (`<button type="button" popoverTarget="id">` /
`popoverTargetAction="hide"`), and the Interactions panel reads them back from that markup, so keep
them static. A dissolving page link also needs `@view-transition { navigation: auto; }` once in the
main stylesheet. None adds `data-transition="none"` on that link. The skip runs in the editor
preview; a published page still cross-fades the link, because it does not load Glide's bridge. A
matched element uses the same `view-transition-name` on both pages (`[view-transition-name:hero]`,
or an inline style). Each name is unique on its page. A name starts with a letter, then letters,
digits and hyphens. `none`, `default`, `initial`, `inherit`, `unset`, `revert` and `revert-layer`
are not names.

**Leave the pasteboard alone.** A block like
`{false && <div data-gl-workspace-id="..." data-gl-workspace-x="..." ...>}` is an element the user
moved off the page to keep for later. It never renders. Do not delete it as dead code.

**Keep CSS animations readable by the Animation panel.**

- Animations added in the editor write CSS keyframes (Tailwind v4 `@theme` `--animate-*` + `@keyframes`, Tailwind v3 `theme.extend.animation` + `keyframes`, or plain CSS `.glide-anim-*`) with `motion-safe:` / `prefers-reduced-motion: no-preference`, plus `@supports (animation-timeline: view())` for `in-view` triggers.
- Elements animated with JavaScript libraries (Framer Motion, GSAP, AOS, React Spring `animated.*`, Svelte transitions, Vue `v-motion`) are detected and kept read-only in the Animation panel.
- Effects (shadows, blurs, rotation, strokes), inline `<svg>` shapes and pen paths, Asset board new-image inserts (JSX-only; templates update `<img>` `src`), **Tokens** tab theme edits, and system clipboard paste (JSX-only) write source markup and classes through the same atomic writer.
- A pasted SVG over 4 KB is saved as `public/assets/pasted-graphic-<digest>.svg`, and every page with that graphic uses the same file. Never edit, rename or delete one for a single page: save the changed graphic under a new name and point that page at it.

**Expect a conflict only on an element you change yourself, or on shared `cva` styles.** Each canvas edit
carries a digest of the file, and the server remembers the last 100 saves of each file. When you write a
file, the user's selection and staged edits follow elements that only moved. A staged edit on an element
whose own lines you changed or removed is refused (`CONFLICT` or `STALE_NODE`) and stays staged. A staged
edit of a shared `cva` style is refused with `CONFLICT` after any write of yours to the element's file or to
one that the style comes from, also when you only added a comment there. When the file changed and the
version of a staged edit is no longer remembered (more than 100 saves or 200 other files later, or after a
restart), the refusal is `STALE_DIGEST` instead. The transaction writes nothing.
This is the safety working. **Discard** drops every staged edit, not only the refused one, so tell the user
to note the others first, then to discard, select the elements again and redo what they still want.
**Apply Changes** can take several transactions. Each one saves completely or not at all, so those before a
refused one stay saved.

A change you make with the Glide MCP tools stands in the way of a staged edit in fewer cases: if you
deleted the element, or if you both set its text. When you both set the same style or attribute, the last
save wins and both stay in History.

**Undo.** The user's `Ctrl Z` takes back their own last change and leaves yours. They can undo a single
change of yours in the History panel. Saves you make to a file directly show up there as
`Edited outside Glide`, without a way to undo them. When a later save set the same text, attribute,
class or style, or rewrote or deleted the element (also when an equal one was put in its place since),
nothing is undone (`UNDO_CONFLICT`), and the message
says whether an agent or another program saved it. The same happens when the file had so many saves since that
Glide no longer has them all. Only what the file holds now counts: a value that was changed and then put back
can be undone.

**With the MCP tools, pass `expectedDigest` with the references you read.** Glide then finds elements that
the user or another program moved since, and each answer has the digest to pass with those same references
next. When the element you edited is at another place now, the answer also has `current`, with its new
`source` and the `digest` that goes with it. `capture_screenshot` and `inspect_element` take no digest, so use
`current.source` there: another element can be on the old line. For these two tools a reference is right only
until the next save by anyone. Look right after your edit. Before a later look, call `get_tree` and find the
element again. Your edit is refused when:

- another program changed the element, or someone else set the text that you set or delete (`CONFLICT`)
- the element was deleted, or an earlier edit by an agent moved it, you or another one (`STALE_NODE`)
- you duplicate the element, or put something next to it, and it is in another container or fragment now (`STALE_NODE`)
- your version is more than 100 saves old, or Glide restarted or read 200 other files since (`STALE_DIGEST`)
- you already sent the same insert or duplicate with this version (`STALE_DIGEST`). Do not rely on this when a call
  gives no answer. Read the file first: the edit may be in it, or the user undid it. After an undo the file can be at
  your version again, and then the same call adds it again

Call `get_tree` after your own insert, delete or move, because the answer does not say where the other
elements went. Call it after a refusal too, and find your element's new reference before you retry. Do not
read the old one again: another element can be on that line now.

## What Glide can save

| File type | Class, inline style, text, attributes, change tag, drag and resize | Structural & JSX-only edits |
|:---|:---|:---|
| JSX / TSX | Yes | Full suite (insert, delete, move, group/ungroup, arrange, duplicate, paste, pasteboard, `extract_component`, `insert_markup`, `insert-asset`, `clipboard-paste`, prop edits) |
| Vue, Svelte, Astro | Yes | Insert, delete, move only |
| HTML | Yes, in projects with no UI framework | Insert, delete, move only |

Glide refuses an edit that it cannot make exactly, and says why. This is intended: a wrong guess in
source code is worse than a refusal. The common causes:

- The class or style is computed: `:class`, `class={...}`, `class:list`, a `{...spread}`.
- The text has an expression (`{count}`, `{{ count }}`) or child elements.
- A condition, or a `cva` definition that other code also uses, overrides an element-level edit; select a local or imported `cva` variant or the explicit opt-in shared `cva-base` scope (`<definition> base · all users`) in the Edit Scope picker to update that definition for all users in the project (definitions from `node_modules` or outside the project root remain read-only).
- An element with one CSS Modules class (`className={styles.card}`) gets canvas style edits in the rule of `.card` in its `.module.css` file, for every element that has the class. That is the default with the Auto style format, and in a project without Tailwind. When the user picks Tailwind, or Inline in a Tailwind project, edits go to the element instead. Transitions and steps such as `+=1px` always stay on the element. `This element` in the Edit Scope picker writes to the element alone. Glide refuses a rule that it cannot change exactly: a shared selector that sets the property, `!important`, a shorthand that covers it, Sass or Less, a `:hover` or `@media` value that another rule of the class can win over, or a `:hover` or `@media` rule that does not exist. Write such a rule by hand. `update_styles` does not write into stylesheets.
- Targeting a component (`<Card>`) in a template: capitalized component tags are not stamped on canvas in Vue, Svelte, or Astro. Direct API/MCP edits to component attributes or tags are refused (`UNSUPPORTED_OPERATION` in Vue/Astro; `NODE_NOT_FOUND` in Svelte because `listSvelteSpans` marks non-HTML nodes `editable: false`), and Astro also refuses class/style/text edits on components. Deleting or moving a component still works; Vue and Svelte components cannot take an inserted child, while an Astro component with a closing tag can.
- The element has no closing tag, or it sits inside an Astro `{...}` expression. A void or self-closing tag can be deleted. A `textarea` or `title` cannot take a child. A move into or out of a `v-for`, `v-slot`, `slot-scope`, `{#each}`, `{#await}`, `let:`, or snippet is also refused. The text of the binding stays as written.
- The element was added by a script at runtime, so it has no source position.
- `UNMAPPED_SOURCE`: React's owner stack found the element, but the position is not that element's `<`, the resolved source tag does not match the clicked tag, or the tag is a component call site. Edit the component's own file, or select the element again. When the source map has no copy of the file as it is now, the element stays without an editable source, and nothing is written at that place until the file changes or the element is found: reload the page and select it again. If that does not help, edit the source file directly.

When the user reports a refusal, read the message, find the cause in the source, and offer the
source edit that does what they wanted. The limits for each file type are in
[references/framework-adapters.md](references/framework-adapters.md).

## When something does not work

| The user sees | Likely cause | What to do |
|:---|:---|:---|
| Elements select, but the properties panel is inactive | No source stamps | Add `glideSourceStamping()` to the Vite config and restart the dev server (see the `glide-setup` skill). On Next.js, start Glide with `npx @srivarsank/glide <port>`; React can resolve without the plugin |
| `UNMAPPED_SOURCE` | The owner-stack position is not an editable tag, or the page shows another version of the file | Select the element again, or edit the component's own file |
| Selecting an element in Next.js does nothing | Glide was not pointed at the app's port, or the page is a production build | Start the app, then `npx @srivarsank/glide <port>`. Vue, Svelte and Astro still need the plugin |
| "Could not reach dev server" on port 7777 | The `glide` command points at the wrong port | Open the **Dev Target** port popover in the topbar and enter the app's URL, or start with `npx @srivarsank/glide <port>` |
| `CONFLICT`, `STALE_NODE` or `STALE_DIGEST` | The element was changed or removed after selection, or Glide restarted | Select the element again. With the MCP tools, find it again with `get_tree` |
| `UNDO_CONFLICT` | A later save changed the same thing as the change to undo or redo, or Glide no longer has every save since | If the later change is in the History panel with an Undo button, undo that one first. If another program saved it, or saves are missing, edit the value by hand |
| `UNSUPPORTED_OPERATION`, `UNSUPPORTED_SCOPE`, `UNSUPPORTED_LAYOUT` | Dynamic binding, scope conflict, JSX-only op on template, or dragging a sticky element | Edit in source |
| `INVALID_PROP`, `INVALID_TARGET`, `INVALID_OPERATION`, `INVALID_PATH` | Disallowed attribute/URL (e.g. `javascript:` or event handler), invalid target, or path outside project root | Fix arguments or edit in source |
| `NO_EDITOR` or `UNAUTHORIZED` | No live editor tab open for MCP canvas queries, or missing/expired session/bearer token | Open the editor at the printed URL or restart Glide |
| `TRANSACTION_CONFLICT` | Same `transactionId` reused with different operations | Generate a fresh transaction id |
| Editor says "Disconnected" | Opened from a host that is not allowed | Open the `Glide:` (or standalone `Editor:`) URL printed in the terminal |

## Reference files

Read these only when the task needs them.

| File | Read it when |
|:---|:---|
| [references/framework-adapters.md](references/framework-adapters.md) | You need the exact support and refusal rules for one file type |
| [references/tailwind-rewriting.md](references/tailwind-rewriting.md) | You change Tailwind classes, scoped variants, or `cn` / `cva` expressions |
| [references/staged-edits.md](references/staged-edits.md) | The user asks about Instant and Staged mode, or how a drag is saved |
| [references/architecture.md](references/architecture.md) | You debug Glide itself: transactions, the file watcher, the socket messages |
