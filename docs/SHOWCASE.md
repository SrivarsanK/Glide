# Glide Edit Showcase

Real before-and-after diffs showing how Glide writes visual edits directly back into source files while preserving surrounding formatting, responsive variants, and `<script>`/`<style>` blocks.

## 1. Surgical Tailwind class swap

Updating the background color and padding on a card removes the replaced base utilities, appends the new ones, and leaves `hover:`, `md:`, and surrounding JSX comments intact:

```diff
 {/* Hero summary card */}
-<div className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm hover:bg-slate-50 md:p-6">
+<div className="rounded-xl border border-slate-200 shadow-sm hover:bg-slate-50 md:p-6 bg-slate-900 p-6">
   <h2 className="text-lg font-semibold">Quarterly Overview</h2>
 </div>
```

## 2. Scoped `cn()` button edit

Inside class expressions such as `cn(...)` or `cva(...)`, Glide replaces only the targeted class tokens in place inside the static string argument:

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

## 3. Tailwind v4 `@theme` token update

Editing a literal color token in the **Tokens** tab updates that `@theme` declaration in CSS without touching adjacent variables or rules (when a token points to `var(--brand)`, Glide updates the underlying `--brand` declaration instead):

```diff
 @import "tailwindcss";

 @theme {
-  --color-brand: #4f46e5;
+  --color-brand: #0ea5e9;
   --radius-card: 0.75rem;
 }
```

## 4. Vue SFC template edit

In Vue, Svelte, and Astro components, Glide edits only the selected template element (appending updated utility classes via `updateClassString()`) and leaves `<script setup>` and `<style>` blocks untouched:

```diff
 <script setup lang="ts">
 const props = defineProps<{ title: string }>();
 </script>

 <template>
-  <section class="flex flex-col gap-3 p-4">
+  <section class="flex flex-col p-4 gap-6">
     <h3>{{ props.title }}</h3>
   </section>
 </template>

 <style scoped>
 h3 { letter-spacing: -0.01em; }
 </style>
```

## Submit your edit

Made a clean diff with Glide? Share it in [Discussion #77: Show what you edited with Glide](https://github.com/SrivarsanK/Glide/discussions/77) to be featured in the community showcase on [glidesrc.com](https://www.glidesrc.com).

Include:
- [ ] **Stack:** framework and styling setup (e.g. Next.js 15 + Tailwind v4, Vite + React, Vue 3, Svelte 5, or Astro)
- [ ] **What changed:** brief summary of the visual edit
- [ ] **Before / after visual:** screenshot or short GIF
- [ ] **Git diff:** the exact `git diff` produced by Glide
- [ ] **Repo link (optional):** link to the project or commit if public
