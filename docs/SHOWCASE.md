# Glide Edit Showcase

Real before-and-after diffs showing how Glide splices visual edits directly back into source files without reformatting unrelated code, dropping responsive variants, or touching `<script>` and `<style>` blocks.

---

## 1. Surgical Tailwind Class Swap (Preserving Variants & Comments)

Updating the background color and padding on a card leaves `hover:`, `md:`, and surrounding JSX comments intact:

```diff
 {/* Hero summary card */}
-<div className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm hover:bg-slate-50 md:p-6">
+<div className="rounded-xl border border-slate-200 shadow-sm hover:bg-slate-50 md:p-6 bg-slate-900 p-6">
   <h2 className="text-lg font-semibold">Quarterly Overview</h2>
 </div>
```

---

## 2. Scoped `cn()` / `cva()` Button Edit

Inside helper expressions like `cn(...)`, Glide updates only the targeted class token inside the static string argument:

```diff
 <button
   className={cn(
-    "inline-flex items-center rounded-md bg-indigo-600 px-3 py-2 text-sm font-medium text-white",
+    "inline-flex items-center rounded-[10px] bg-emerald-600 px-5 py-2 text-sm font-medium text-white",
     disabled && "opacity-50 pointer-events-none"
   )}
 >
   Deploy
 </button>
```

---

## 3. Tailwind v4 `@theme` Token Update

Editing a design token in the **Tokens** tab updates the `@theme` declaration in CSS without disturbing adjacent variables or rules:

```diff
 @import "tailwindcss";

 @theme {
-  --color-brand: #4f46e5;
+  --color-brand: #0ea5e9;
   --radius-card: 0.75rem;
 }
```

---

## 4. Vue SFC Template Edit (Script & Style Untouched)

In Vue, Svelte, and Astro components, Glide edits only the selected template element while preserving `<script setup>` and `<style>` blocks byte-for-byte:

```diff
 <script setup lang="ts">
 const props = defineProps<{ title: string }>();
 </script>

 <template>
-  <section class="flex flex-col gap-3 p-4">
+  <section class="flex flex-col gap-6 p-4">
     <h3>{{ props.title }}</h3>
   </section>
 </template>

 <style scoped>
 h3 { letter-spacing: -0.01em; }
 </style>
```

---

## Submit your edit

Made a clean diff with Glide? Share it in [Discussion #77 — Show what you edited with Glide](https://github.com/SrivarsanK/Glide/discussions/77) to be featured in the community showcase on [glidesrc.com](https://www.glidesrc.com).

Include:
- [ ] **Stack:** framework and styling setup (e.g. Next.js 15 + Tailwind v4, Vite + React, Vue 3, Svelte 5, or Astro)
- [ ] **What changed:** brief summary of the visual edit
- [ ] **Before / after visual:** screenshot or short GIF
- [ ] **Git diff:** the exact `git diff` produced by Glide
- [ ] **Repo link (optional):** link to the project or commit if public
