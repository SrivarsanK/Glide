# Staged Edits & Saved Drag Results

This document covers Glide's two write modes and how drag and resize results are saved.

---

## 1. Write Modes

| Mode | Behavior |
|:---|:---|
| Staged (default) | Edits are previewed and held in the editor until the user clicks **Apply Changes** |
| Instant | Inspector edits are previewed and written to source automatically (0 ms for multi-class / layer-tree text edits, 80 ms debounce for `sendEdit`, 150 ms debounce for `sendStylePropsChange`). Page-originated gestures (canvas drag, inline text edit, off-viewport detach) are still staged as a security guard against forged iframe messages. |

The user selects the mode in the editor (`localStorage` key `glide_writeback_mode`: `'staged'` or `'live'`). Switching from **Staged** to **Instant** applies the staged edits. When the bar warns that some may be refused, the editor stays in Staged mode until the user applies or discards them.

### Staged Mode Workflow
1. **Preview**: an edit is applied to the page in the iframe. No file is written.
2. **Buffer**: edits are collected in the editor, by element and property.
3. **Staging bar**: shows the count (e.g. `3 changes staged`) and a Before / After preview toggle.
4. **Apply Changes**: sends the edits as one or more `batch-edit` transactions, one after the other. First come the edits on the newest version the editor knows: all ordinary ones together, then each structural one (delete, insert, drag-out and similar) in its own transaction. Then come the edits that the editor could not follow through a save by someone else, in the same order and with the version they were made on, so the server decides.
5. **Discard**: clears the buffer and removes the preview styles.

Each transaction writes all its files or none. If one fails (for example `CONFLICT`, when someone else changed the element), it changes no file, and its edits and the ones after it stay staged. The transactions before it stay saved.

---

## 2. Drag and Resize

- During the gesture, the page shows a live preview. No file is written.
- **Canvas drag (`fromPage = true`):** Because drags originate from the app iframe, releasing a drag **always stages** the `layout` edit (even in Instant mode) so the user explicitly confirms via **Apply Changes**. Dragging an element off the viewport stages a JSX-only `detach` pasteboard edit instead.
- **Outside-frame objects:** once an element is on the pasteboard, moving, resizing, renaming, restoring, or deleting it writes immediately in both modes, whether from the canvas, its Layers row, or the Inspector. Staged previews only reach the page, and these objects are drawn from source, so there is nothing to preview or discard.
- **Handle resize:** In **Staged** mode, releasing a resize buffers a `layout` edit; in **Instant** mode, it writes on release.
- A `layout` edit writes:
  - `left` / `top` / `width` / `height` in pixels.
  - An element in normal flow gets `position: relative`, so its place in flex or grid layout is kept.
  - Sticky elements cannot be dragged or resized from their top/left edges (`UNSUPPORTED_LAYOUT` whenever `left` or `top` is written on `sticky`; bottom/right-only resizes are allowed).
- **Tailwind vs inline styles:** `layout` edits only write Tailwind classes when the Style format is explicitly set to **Tailwind** (`authoringRepresentation === 'tailwind'`). In **Auto** mode, drag and resize `layout` edits write inline styles even in a Tailwind project.

There is no `glide-positions.json` sidecar file. A project that still has one can delete it.
