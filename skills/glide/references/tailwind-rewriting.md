# Surgical Tailwind Token Rewriting Guide

Glide rewrites Tailwind classes without touching unrelated classes. The editor's save path uses `updateClassString` and the class planner in `packages/ast-writer/src/tailwind-class-plan.ts`; the same rules apply to JSX, Vue, Svelte, Astro and HTML.

---

## 1. The Surgical Rewriting Principle

When an agent or user changes a single property (e.g. changing background from blue to red), a naive replacement of the whole `className` risks removing responsive utilities, hover states, or layout classes.

Glide's surgical rewriter:
1. Reads the target element's static class list (split on whitespace).
2. Parses each token's variant prefix (`splitClassVariants` in `packages/core/src/mutation-scope.ts`, respecting brackets and parentheses) and checks `matchesProperty` (`packages/ast-writer/src/tailwind-class-plan.ts`) within the active scope.
3. On a static `className`, filters out any existing token matching that property in the active scope and appends the new token at the end (in-place replacement occurs inside JSX class expressions such as `cn(...)`).
4. If the new value is empty, removes the matching token cleanly without leaving double spaces.

---

## 2. Supported Utility Prefixes

| CSS Property | Tailwind Prefix / Forms | Example Old Token | Example Emitted Token |
|:---|:---|:---|:---|
| Background Color | `bg-` | `bg-white` | `bg-slate-900` or `bg-[#0f172a]` |
| Text Color | `text-` | `text-gray-800` | `text-white` or `text-[#f43f5e]` |
| Font Size | `text-` | `text-base` | `text-lg` (when replacing a token) or `text-[20px]` |
| Font Family | Named family tokens and arbitrary families (use a `family-name:` hint for custom properties) | `font-serif`, `font-['Inter']` | `font-display` or `font-[family-name:Open_Sans,sans-serif]` |
| Font Weight | Named weights (excluding colliding `--font-*` families), numeric `font-[…]`, hinted `font-[number:…]` / `font-[weight:…]` / `font-(weight:--…)`, and v4 `font-[var(--…)]` / `font-(--…)` | `font-light`, `font-[550]`, `font-(weight:--w)` | `font-bold` for `700` or `bold`, `font-[575]` for `575` |
| Line Height | `leading-*` | `leading-6`, `leading-tight` | `leading-[1.4]` or `leading-[22px]`. Keeps `text-lg/7` intact. |
| Letter Spacing | `tracking-*` and `-tracking-*` | `tracking-wide`, `-tracking-[0.02em]` | `tracking-[-0.04em]` or `tracking-[1px]` for `1` |
| Text Align | `text-left` / `center` / `right` / `justify` | `text-left` | `text-center` |
| Width / Height | `w-`, `h-` | `w-full`, `h-12` | `w-[360px]`, `h-[auto]` |
| Padding | `p-`, `px-`, `py-`, `pt-`, `pr-`, `pb-`, `pl-` | `p-4`, `px-3` | `p-6`, `px-5` |
| Margin | `m-`, `mt-`, `mr-`, `mb-`, `ml-`, `mx-`, `my-` (and `-m-*`) | `mb-2` | `mb-4` |
| Gap | `gap-*`, `gap-x-*`, `gap-y-*` | `gap-2`, `gap-x-2`, `gap-y-2` | `gap-4`, `gap-x-4`, `gap-y-4` |
| Display & Flex | `block`/`flex`/`grid`/`hidden`, `flex-row`/`col`, `justify-*`, `items-*` | `flex-row` | `flex-col` |
| Flex Wrap | `flex-wrap`, `flex-nowrap`, `flex-wrap-reverse` | `flex-nowrap` | `flex-wrap` |
| Overflow | `overflow-auto`/`hidden`/`clip`/`visible`/`scroll` | `overflow-visible` | `overflow-hidden` |
| Z-Index | `z-auto`, `z-0`..`z-50`, `-z-*`, `z-[...]` | `z-10` | `z-30` or `z-[999]` |
| Position & Inset | `static`/`relative`/`absolute`/`fixed`/`sticky`, `top-`, `right-`, `bottom-`, `left-` | `top-0` | `top-[12px]` |
| Border Radius | `rounded-` (and `rounded-tl-*`, `tr-`, `br-`, `bl-`) | `rounded-md` | `rounded-[12px]` (emits arbitrary values) |
| Inside Stroke (Border) | `border-` (color, width, style) | `border-gray-200` | `border-indigo-500` |
| Outside Stroke (Outline) | `outline-` | `outline-1` | `outline-[2px_solid_#38bdf8]` or `outline-[none]` |
| Drop / Inner Shadow | `shadow-` (also replaces Tailwind v4 `inset-shadow-*`) | `shadow-sm` | `shadow-[0_4px_12px_rgba(0,0,0,0.15)] shadow-black/15` or `shadow-[inset_...]` |
| Layer Blur (`filter`) | `blur-` | `blur-none` | `blur-md` or `blur-[9px]` |
| Backdrop Blur (`backdropFilter`) | `backdrop-blur-` | `backdrop-blur-none` | `backdrop-blur-md` |
| Rotation | `rotate-` | `rotate-0` | `rotate-6` or `rotate-[15deg]` |
| Opacity | `opacity-` | `opacity-75` | `opacity-[1]` (emits arbitrary values) |
| Transitions | `transition-*`, `duration-*`, `ease-*` | `duration-150` | `duration-300` |
| View Transition Name | `[view-transition-name:...]` | — | `[view-transition-name:hero]` |
| CSS Animation | `animate-` (with `motion-safe:` and `@supports` for `in-view`) | — | `motion-safe:animate-glide-fade` |

---

## 3. Parsing, Arbitrary Values & Scopes

Glide classifies tokens with a structural variant splitter (`splitClassVariants`) and theme-aware property matchers (`matchesProperty`, `isColorValue`, `isFontSizeValue`, `isFontFamilyValue`) rather than a single prefix regex. It recognizes standard utilities, bracketed arbitrary values (`bg-[#0f172a]`, `w-[calc(100%-2rem)]`, `top-[12px]`), and Tailwind v4 CSS variable syntax (`bg-(--brand)`).

### State & Responsive Variants
Tokens with prefixes like `hover:bg-blue-600` or `md:w-1/2` are separate variant classes. An edit replaces only tokens in its own scope: an unscoped edit changes base classes, and an edit with a breakpoint or pseudo-state changes only classes with exactly those variants.

Supported pseudo-states: `hover`, `focus`, `focus-visible`, `active`, `disabled`. Breakpoints come from the project theme.

### Theme Tokens
Glide reads the project theme (Tailwind v3 config or v4 `@theme` CSS). A value that matches a theme token is written as that token (`p-4`, `bg-brand-500`); other values are written as arbitrary values (`p-[18px]`). Note that `fontSize` only writes a named theme token (`text-lg`) when the element already used a font-size token. The Theme panel lets you edit or add **color** (including `:root`/`.dark` CSS custom properties) and **font family** tokens directly.

For Font Family, a matching font in the current scope wins first, then a project token, then a default token. Unhinted `font-[var(--…)]` and `font-(--…)` are not replaced: Tailwind can interpret them as font weight. A Tailwind v3 token that sets both family and weight is refused rather than removed.

### Class Expressions (JSX)
In `cn(...)`, `clsx(...)`, `cx(...)`, `classnames(...)`, `classNames(...)`, `twMerge(...)`, `twJoin(...)`, `cva(...)`, array literals, `clsx` objects, and template literals, Glide edits base classes that always apply—and can also edit individual `cva` variant options (e.g. `size: "lg"`) when selected in Edit scope. An edit is refused when a condition, a runtime-built class, or a shared definition would override it.
