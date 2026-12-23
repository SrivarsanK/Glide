---
name: glide-component-segregator
description: >
  How to read `glide-components.json`, the component index that the Glide visual editor writes, to
  find a component or element by name without searching the file tree. Use this skill whenever a
  project has `glide-components.json` and the user asks to change, find, restyle or inspect a
  component ("make the Card background darker", "where is the Header defined", "which components
  use this button"), and whenever you need the file, line and column of a UI element. Use it also
  when the registry looks wrong, empty or out of date.
---

# Glide component registry

Glide scans the project and writes `glide-components.json` in the project root. Each component is
one entry with its file and the elements it renders. Reading this file is faster and more exact
than a search through the source tree, because each element already has its line and column.

Glide writes the file when the editor server starts (either the dev server with the Glide plugin and `editor` enabled, the default, or the standalone `glide` command; `glideSourceStamping({ editor: false })` alone does not start the server or write the registry) and again within 300 ms of a source change. Treat it as read-only: Glide overwrites manual changes.

## The file

```ts
interface ComponentRegistry {
  projectRoot: string;
  generatedAt: string;                 // ISO time of the last scan
  framework: 'react' | 'vue' | 'svelte' | 'astro' | 'html' | 'unknown'; // plain HTML projects report 'unknown'
  buckets: ComponentBucket[];          // one per component
  incomplete?: {                       // present when the last scan could not read some files
    reason: string;
    skippedFiles: string[];
    preservedFrom?: string;            // the buckets are from this earlier scan, not the last one
  };
}

interface ComponentBucket {
  name: string;                        // "Card", "Header"; "Default" for an unnamed default export (or file basename for anonymous fallback)
  file: string;                        // absolute path
  exportType: 'default' | 'named' | 'anonymous' | 'sfc' | 'html';
  line: number;                        // 1-indexed line where the component is declared
  column: number;                      // 0-indexed column
  elements: RegistryElement[];
  cssFiles: string[];                  // co-located stylesheets (.css, .module.css, .scss, .module.scss, .less)
}

interface RegistryElement {
  id: string;                          // "<absolute file>:line:col" (matches data-gl-source on JSX; Vue/Svelte/Astro/HTML stamps use project-relative paths)
  tagName: string;                     // "div", "button", or a component such as "Card.Header"
  line: number;                        // 1-indexed line
  column: number;                      // 1-indexed column
  isRoot: boolean;                     // outer element returned by the component (false on all nodes when returning a <> Fragment)
  classNames: string[];                // static classes only; empty when the class is computed
  text?: string;                       // the first 25 characters of direct text
}
```

## How to use it

A script in the `glide` skill prints the parts you need, so you do not have to load the whole file:

```bash
node <glide skill folder>/scripts/query-components.mjs --list
node <glide skill folder>/scripts/query-components.mjs --list --json   # same, as JSON
node <glide skill folder>/scripts/query-components.mjs --name Card     # first bucket matching name
node <glide skill folder>/scripts/query-components.mjs --search card    # every bucket whose name contains "card"
node <glide skill folder>/scripts/query-components.mjs --file src/Card.tsx  # every bucket whose file matches or ends with the path
node <glide skill folder>/scripts/query-components.mjs --target <id>   # look up one element id
```

`--search` and `--file` print every match (case-insensitive). Add `--json` to `--list`,
`--search` or `--file` to get a JSON array of buckets instead of the readable lines; `--name` and
`--target` always print JSON. `-h` / `--help` prints the usage. A missing registry, an unknown flag,
a flag without its value, or a corrupt `glide-components.json` exits `1` with a `[Glide]` message.

Or read the JSON directly. Then:

1. **Find the component** by `name`. Go to `bucket.file` at `bucket.line`.
2. **Pick the element.**
   - For background, outer padding or size, use the element with `isRoot: true`.
   - For a part inside, match on `tagName`, `classNames` or `text`.
3. **Edit at `element.line` and `element.column`** in `bucket.file`. That position is the `<` of the
   opening tag.
4. **For a CSS Modules component**, check `bucket.cssFiles` for the `.module.css` / `.module.scss` entry (plain `.css` appears before `.module.css` when both exist next to the file).
5. **For a capitalized `tagName`** (`<Button>`), the element is another component. To change what it
   renders, find the entry with that name. To change only this one use of it, edit here.

After you add or rename a component, wait a moment and read the file again; the scan runs 300 ms
after the change.

## Limits to keep in mind

- **Static classes only.** `classNames` is empty for a computed class (`cn(...)`, `:class`). Empty
  does not mean the element has no classes; read the source.
- **Several components can share a name** in different files (`--name` returns only the first match; use `--search` to see all of them). Read `glide-components.json` directly or check `file` before you edit.
- **Template files** (`.vue`, `.svelte`, `.astro`) have one entry per file, with `exportType: 'sfc'`.
- **Scan root and skipped folders:** Glide scans `src/` when a `src/` directory exists (otherwise `projectRoot`), so files outside `src/` (such as root `index.html`, `app/`, or `pages/`) are not indexed if `src/` is present. Dot-directories (`.git`, `.next`, `.nuxt`, `.svelte-kit`, `.astro`, etc.), `node_modules`, `dist`, `build`, `coverage`, and test folders are skipped.

## When the file is missing or wrong

| Problem | Cause | What to do |
|:---|:---|:---|
| No `glide-components.json` | Glide has not run in this project | Start the dev server (with the Glide plugin) or run `npx @srivarsank/glide`. Until then, read the source files |
| A new component is not listed | The scan runs 300 ms after a change, and only while Glide runs | Read the file again; check `generatedAt` |
| `incomplete` is set (the script warns on stderr) | The project's Vue compiler is missing, too old or broken | Read the source: a component can be missing from the list, and a line can be out of date. Tell the user the `reason` |
| A component has no elements | The file did not parse, or it returns no markup | Open the file and check it for a syntax error |
| The user's canvas edit was refused after your change | You changed a file they had selected | Normal. Tell them to select the element again |
