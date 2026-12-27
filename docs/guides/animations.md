<p align="center">
  <a href="../../README.md"><b>README</b></a>
  &nbsp;·&nbsp;
  <a href="../README.md"><b>Docs index</b></a>
  &nbsp;·&nbsp;
  <a href="../INSTALL.md"><b>Install guide</b></a>
  &nbsp;·&nbsp;
  <a href="#why-author-animations-in-glide"><b>Why Glide</b></a>
  &nbsp;·&nbsp;
  <a href="#pick-an-animation"><b>Pick one</b></a>
  &nbsp;·&nbsp;
  <a href="#your-first-animation"><b>First animation</b></a>
  &nbsp;·&nbsp;
  <a href="#ideas-to-try"><b>Ideas</b></a>
  &nbsp;·&nbsp;
  <a href="#why-is-it-not-moving"><b>Not moving?</b></a>
  &nbsp;·&nbsp;
  <a href="#what-glide-writes"><b>Source output</b></a>
  &nbsp;·&nbsp;
  <a href="#how-glides-animation-pipeline-works"><b>Architecture</b></a>
  &nbsp;·&nbsp;
  <a href="#what-glide-can-and-cannot-animate"><b>Limits</b></a>
  &nbsp;·&nbsp;
  <a href="#common-questions"><b>Questions</b></a>
</p>

<p align="center">
  <img src="../../.github/assets/docs/divider.svg" alt="" width="100%">
</p>

# CSS animations and Live Preview guide

Make a card fade in, a heading slide up, or a badge pulse. Pick a motion from a menu, and Glide writes pure CSS into your own files. You do not need to know any animation terms, install an animation library, or manage a separate design file.

<p align="center">
  <img src="../../.github/assets/docs/animations-hero.svg" alt="Animated overview in three steps. 1: pick a motion from a simple menu. 2: Glide writes the CSS class into Card.tsx. 3: two cards slide up on your page." width="100%">
  <br>
  <sub>No export, no animation library, and nothing to copy and paste.</sub>
</p>

| I want to... | Go to |
| --- | --- |
| See why Glide CSS animations stand out | [Why author animations in Glide?](#why-author-animations-in-glide) |
| See what each animation looks like | [Pick an animation](#pick-an-animation) |
| Add one now, in five steps | [Your first animation](#your-first-animation) |
| Copy ready-made recipes and code snippets | [Ideas to try](#ideas-to-try) |
| Fix one that will not move | [Why is it not moving?](#why-is-it-not-moving) |
| Check exact Tailwind v4, v3, plain CSS, and template code | [What Glide writes](#what-glide-writes) |
| Trace the architecture and UML sequence flow | [How Glide's animation pipeline works](#how-glides-animation-pipeline-works) |

It works with React, Next.js, Vue, Svelte, Astro, and plain HTML. You need a project that runs with Glide and has a `.css` file. No project yet? Start with the [React + Vite + Tailwind v4 starter](react-vite-starter.md).

<p align="center">
  <img src="../../.github/assets/docs/divider.svg" alt="" width="100%">
</p>

## Why author animations in Glide?

Most teams either ship a JavaScript animation runtime for simple reveals or prototype motion in a separate design tool and rebuild it by hand. Glide edits your real source code directly with plain CSS.

| Capability | Glide CSS animations | JS animation libraries | Design-tool handoff |
| --- | --- | --- | --- |
| **Added runtime JS** | `0 KB` (pure CSS classes and `@keyframes`) | Extra client bundle and hydration work | None until rebuilt by hand |
| **Source of truth** | Your component, stylesheet, and Tailwind config | Wrapper components and JS props | Separate design file that drifts from code |
| **Reduced-motion safety** | Built in (`motion-safe:` or `prefers-reduced-motion`) | Manual per component unless configured | Spec note only |
| **Scroll-reveal fallback** | Built in (`@supports (animation-timeline: view())`) | JS scroll observers | Not enforced |
| **Coexistence with JS motion** | Locks detected Framer Motion, GSAP, Vue, and Svelte hooks read-only | Competes if mixed carelessly | Unaware of runtime code |

<p align="center">
  <img src="../../.github/assets/docs/divider.svg" alt="" width="100%">
</p>

## Pick an animation

Choose **what** the element does (the preset) and **when** it does it (the trigger).

### What it does

<p align="center">
  <img src="../../.github/assets/docs/animations-presets.svg" alt="Animated examples of the seven presets. Fade appears softly. Slide up rises into place. Slide down drops into place. Slide left comes in from the right. Slide right comes in from the left. Scale grows to full size. Blur goes from fuzzy to sharp. An eighth example shows Fade on a loop, dimming and coming back." width="100%">
  <br>
  <sub>The seven presets, plus one shown on a loop. Not sure? Start with <b>Fade</b>.</sub>
</p>

In code, these are `fade`, `slide-up`, `slide-down`, `slide-left`, `slide-right`, `scale`, and `blur`. They all bring an element **in**. No preset fades an element out and hides it.

### When it plays

<p align="center">
  <img src="../../.github/assets/docs/animations-triggers.svg" alt="Three animated examples. Enter: a card rises into place as the page opens. In view: a card appears as the page scrolls to it and rewinds when scrolling back. Loop: a badge keeps gently growing and shrinking." width="100%">
  <br>
  <sub>The three triggers: <code>enter</code>, <code>in-view</code>, and <code>loop</code>.</sub>
</p>

On a **Loop**, the element starts as normal, changes a little, and returns to normal.

### How it feels

Glide fills in good settings for you. Change them only if you want to:

| Setting | In plain words | Allowed values |
| --- | --- | --- |
| **Dur** (duration) | How long it takes. `500ms` is half a second. | Panel minimum `10ms` (defaults to `500ms`); server accepts `1ms` to `60000ms`. |
| **Delay** | How long it waits before starting. | `0ms` to `60000ms` (defaults to `0ms`). |
| Easing | How the speed changes. **Ease out** starts fast and stops gently. | Panel: **Ease out**, **Ease in-out**, **Ease in**, **Linear**, **Spring**, and **Snappy**. Server also accepts `ease` and any valid `cubic-bezier(...)`. |
| Repeat | How many times it plays. | Panel: `1x`, `2x`, `3x`, `5x`, and **Infinite** (not for **In view**). Server accepts `1` to `99` or `infinite`. |

Trigger defaults: **Enter** and **In view** start at `500ms`, `ease-out`, once. **Loop** starts at `1500ms`, `ease-in-out`, forever. Glide refuses any value outside the server limits with `INVALID_OPERATION` and changes nothing.

<p align="center">
  <img src="../../.github/assets/docs/divider.svg" alt="" width="100%">
</p>

## Your first animation

<p align="center">
  <img src="../../.github/assets/docs/animations-steps.png" alt="Screenshot of the Glide editor with five numbered steps. 1: click the card. 2: set Trigger to Enter. 3: set Preset to Slide up. 4: click Apply animation. 5: click Play." width="100%">
  <br>
  <sub>Scroll down the <b>Design</b> tab to find <b>Animation</b>. It is separate from the <b>Animate</b> menu under <b>Interactions</b>.</sub>
</p>

**Apply animation** saves to your files right away, even in **Staged** mode. Then click **Play**:

<p align="center">
  <img src="../../.github/assets/docs/animations-play.gif" alt="Recording of the Glide editor after clicking Play. The card on the canvas stays still. The same card in Live Preview fades in and slides up." width="100%">
  <br>
  <sub>The same card in both places, slowed down. If you miss it, click <b>Play</b> again.</sub>
</p>

- **Change it:** select the element, pick new settings, and click **Apply animation**.
- **Remove it:** click **Clear**. The keyframes stay in your stylesheet or config, because other elements may use them.
- **Undo it:** one **Undo** reverts the animation change across the files it edited.

### Why the canvas stays still

A moving element is hard to click, so Design mode freezes the page once it settles. **Enter** animations rest at their end. **Loop** animations rest at their normal visible state. **In view** animations pause at their current scroll position.

**Live Preview** runs your real app with nothing frozen. Open it with **Play**, or with **Live** in the top bar. For **In view**, scroll inside the preview.

```mermaid
stateDiagram-v2
  [*] --> DesignMode: Open app in Glide editor
  state DesignMode {
    [*] --> Settled
    Settled --> EnterResting: enter (finished at final visible frame)
    Settled --> LoopResting: loop (paused at 0% visible frame)
    Settled --> InViewResting: in-view (paused at current scroll)
  }
  DesignMode --> LivePreview: Click Play or Live
  state LivePreview {
    [*] --> Playing
    Playing --> Playing: Click Play again to replay
    Playing --> ScrollScrub: Scroll inside preview for in-view
  }
  LivePreview --> DesignMode: Return to canvas edits
```

<p align="center">
  <img src="../../.github/assets/docs/divider.svg" alt="" width="100%">
</p>

## Ideas to try

Copy these settings, then change them to suit your page.

| For | Trigger | Preset | Dur | Delay |
| --- | --- | --- | --- | --- |
| A calm welcome heading | **Enter** | **Fade** | `800` | `0` |
| Three cards that arrive one by one | **Enter** | **Slide up** | `500` | `0`, `100`, then `200` |
| A section further down the page | **In view** | **Slide up** | `500` | `0` |
| A large photo that comes into focus | **Enter** | **Blur** | `900` | `0` |
| A small "New" badge | **Loop** | **Scale** | `1500` | `0` |

### Recipe snippet: staggered three-card grid (Tailwind v4)

Selecting each card with **Enter** + **Slide up** and delays of `0ms`, `100ms`, and `200ms` produces three distinct timing tokens while reusing one shared `@keyframes glide-slide-up` block:

```tsx
// src/components/FeatureGrid.tsx
export function FeatureGrid() {
  return (
    <div className="grid gap-4 md:grid-cols-3">
      <article className="rounded-xl p-6 motion-safe:animate-glide-slide-up">Fast setup</article>
      <article className="rounded-xl p-6 motion-safe:animate-glide-slide-up-d100ms">Pure CSS</article>
      <article className="rounded-xl p-6 motion-safe:animate-glide-slide-up-d200ms">Safe fallback</article>
    </div>
  );
}
```

```css
/* src/index.css */
@theme {
  --animate-glide-slide-up: glide-slide-up 500ms ease-out both;
  --animate-glide-slide-up-d100ms: glide-slide-up 500ms ease-out 100ms both;
  --animate-glide-slide-up-d200ms: glide-slide-up 500ms ease-out 200ms both;
}
```

> [!TIP]
> Less is more. Animate one or two things on a screen, and keep loops small. If everything moves, nothing stands out.

<p align="center">
  <img src="../../.github/assets/docs/divider.svg" alt="" width="100%">
</p>

## Why is it not moving?

Try these in order, and stop when it moves:

1. **Look in Live Preview**, not on the canvas. Click **Play**.
2. **Check that it saved.** If **Play** and **Clear** are missing, click **Apply animation** again.
3. **Check what you selected.** The blue label should name the card, not the text inside it.
4. **Check your computer's motion setting.** Glide's animations are off when your system asks for less motion. Look for **Animation effects** on Windows or **Reduce motion** on a Mac.
5. **Try Enter and Fade with a duration of `2000`.** If that works, the cause is in the settings you had before.

Still stuck? It may be one of these:

<p align="center">
  <img src="../../.github/assets/docs/animations-surprises.svg" alt="Three common surprises. It fades but does not slide: it sits inside a sentence, so animate the box around it. In view does nothing: it is already on screen, so use Enter. The last item stays faint: the page ends too soon, so use Enter or add space below." width="100%">
  <br>
  <sub>Each picture shows what you see, why it happens, and how to fix it.</sub>
</p>

| Message or problem | How to fix it |
| --- | --- |
| The controls are greyed out | JavaScript animates this element. [Change it in your code](#what-glide-can-and-cannot-animate). |
| `Add a stylesheet before adding an animation.` | Add a CSS file to your project and import it. |
| `UNSUPPORTED_OPERATION` with Tailwind v3 | Make `tailwind.config.*` a plain object, with no spreads (`...`) or computed keys. |
| `UNSUPPORTED_OPERATION` on an element with a computed class | Glide edits written-out class names only. Edit `className={value}`, or a `{...props}` placed after `className`, in your code. |
| `STALE_DIGEST`, `STALE_NODE` or `CONFLICT` | The element or its file changed since you selected it. Click the element again, then retry. |

<p align="center">
  <img src="../../.github/assets/docs/divider.svg" alt="" width="100%">
</p>

## What Glide writes

You can skip this part. It shows the exact code, for when you review a change. Each React example starts from `<section className="rounded-xl p-6">`.

### Tailwind v4

**Enter** with **Slide up** adds one class to your component:

```diff
-  return <section className="rounded-xl p-6">Card</section>;
+  return <section className="rounded-xl p-6 motion-safe:animate-glide-slide-up">Card</section>;
```

It also adds a token and keyframes to your stylesheet:

```diff
 @theme {
   --color-brand: #4f46e5;
+  --animate-glide-slide-up: glide-slide-up 500ms ease-out both;
 }
+
+@keyframes glide-slide-up {
+  from {
+    opacity: 0;
+    transform: translateY(20px);
+  }
+  to {
+    opacity: 1;
+    transform: translateY(0);
+  }
+}
```

Custom timing and easing become part of the deterministic token name so elements with different settings do not clash. For example, **Enter** + **Scale** at `600ms` with **Spring** (`cubic-bezier(0.34,1.56,0.64,1)`) writes:

```tsx
<section className="rounded-xl p-6 motion-safe:animate-glide-scale-600ms-cb-2daf9e">Card</section>
```

```css
@theme {
  --animate-glide-scale-600ms-cb-2daf9e: glide-scale-in 600ms cubic-bezier(0.34,1.56,0.64,1) both;
}
```

### Tailwind v3

**Loop** with **Scale** adds `motion-safe:animate-glide-scale-loop` to your component and updates `tailwind.config.*`:

```diff
   theme: {
-    extend: {},
+    extend: { animation: { 'glide-scale-loop': 'glide-scale-loop 1500ms ease-in-out infinite' }, keyframes: { 'glide-scale-loop': { '0%, 100%': { transform: 'scale(1)' }, '50%': { transform: 'scale(1.04)' } } } },
   },
```

### Plain CSS

**Enter** with **Fade** adds the class `glide-anim-fade` and this CSS. Glide uses this format when your project has no Tailwind, or when **Style format** is **Inline**.

```css
@keyframes glide-fade-in {
  from {
    opacity: 0;
  }
  to {
    opacity: 1;
  }
}

@media (prefers-reduced-motion: no-preference) {
  .glide-anim-fade {
    animation: glide-fade-in 500ms ease-out both;
  }
}
```

### Vue, Svelte, Astro, and plain HTML templates

Template files use the exact same classes in `class="..."`, written by Glide's template adapter without changing your framework syntax:

```html
<!-- Vue, Svelte, Astro, or plain HTML (Tailwind project) -->
<section class="rounded-xl p-6 motion-safe:animate-glide-slide-up">Card</section>

<!-- Plain CSS project (no Tailwind) -->
<section class="card glide-anim-fade">Card</section>
```

### Visitors who prefer less motion

Every animation is off for visitors who ask their system for less motion. Tailwind uses `motion-safe:`, and plain CSS uses `@media (prefers-reduced-motion: no-preference)`. The element simply shows as normal.

### Browsers without scroll animations

**In view** needs a browser that supports `animation-timeline: view()`. In other browsers the element stays visible and does not animate, because Glide checks for support first. In Tailwind, the check is in the class:

```tsx
<section className="rounded-xl p-6 motion-safe:supports-[animation-timeline:view()]:animate-glide-slide-up-view glide-view-timeline">
```

The `glide-view-timeline` rule goes into your stylesheet once:

```css
@media (prefers-reduced-motion: no-preference) {
  @supports (animation-timeline: view()) {
    .glide-view-timeline {
      animation-timeline: view();
      animation-range: entry 0% cover 35%;
    }
  }
}
```

Plain CSS puts the whole animation inside the same checks:

```css
@media (prefers-reduced-motion: no-preference) {
  @supports (animation-timeline: view()) {
    .glide-anim-fade-view {
      animation: glide-fade-in 500ms ease-out both;
      animation-timeline: view();
      animation-range: entry 0% cover 35%;
    }
  }
}
```

### One undo for every file

An animation can change your component, your stylesheet, and your Tailwind config. Glide saves them together. If one file cannot be saved, Glide attempts to restore the files already written, though rollback can fail (for example after an external edit) and leave partial changes; inspect the affected files if recovery fails. One **Undo** reverts the change across those files, and one **Redo** reapplies it.

<p align="center">
  <img src="../../.github/assets/docs/divider.svg" alt="" width="100%">
</p>

## How Glide's animation pipeline works

### Format routing architecture

Glide inspects your project's Tailwind version and **Style format** setting, generates deterministic token names in `packages/core/src/animations.ts`, and writes the component class and CSS/config definitions in one coordinated transaction.

```mermaid
flowchart LR
  Panel["Animation Panel (Trigger, Preset, Dur, Delay, Easing, Repeat)"]
  Validate["checkedAnimationSpec() (validates ranges and in-view rules)"]
  Tokens["animationTokens() (builds keyframe, token, and class names)"]
  Router{"Project style format?"}
  V4["Tailwind v4: @theme token + @keyframes in CSS"]
  V3["Tailwind v3: animation + keyframes in tailwind.config.*"]
  Plain["Plain CSS: .glide-anim-* inside prefers-reduced-motion"]
  Tx["MutationService (stages temp files, checks digests, renames)"]
  Files["Updated component + stylesheet or config"]

  Panel --> Validate --> Tokens --> Router
  Router -->|"Tailwind v4"| V4 --> Tx
  Router -->|"Tailwind v3"| V3 --> Tx
  Router -->|"No Tailwind or Inline"| Plain --> Tx
  Tx --> Files
```

### End-to-end save and preview sequence (UML)

```mermaid
sequenceDiagram
  actor User
  participant Panel as Editor Panel
  participant WS as Server (handleApplyAnimation)
  participant MS as MutationService
  participant Disk as Source Files
  participant Preview as Live Preview

  User->>Panel: Pick Trigger + Preset, click Apply animation
  Panel->>WS: apply-animation (file, line, col, digest, spec)
  WS->>WS: inspectAnimationAt() checks JS-motion hooks
  alt Detected JS animation (Framer Motion, GSAP, etc.)
    WS-->>Panel: UNSUPPORTED_OPERATION (panel stays read-only)
  else Static CSS target
    WS->>WS: checkedAnimationSpec() + animationTokens()
    WS->>MS: handleSourceMutation(class + animationEffect)
    MS->>Disk: Write .glide-*.tmp files & verify digests
    MS->>Disk: Rename temp files into component + CSS/config
    alt A later rename fails
      MS->>Disk: Attempt reverse rollback to prior contents
      MS-->>Panel: Failure result (inspect files if recovery fails)
    else All files saved
      MS-->>Panel: Success + updated digests + history entry
      Disk-->>Preview: Dev server HMR updates app
      User->>Panel: Click Play
      Panel->>Preview: Reload or replay live CSS animation
    end
  end
```

<p align="center">
  <img src="../../.github/assets/docs/divider.svg" alt="" width="100%">
</p>

## What Glide can and cannot animate

Glide edits CSS animations only. When it detects JavaScript animation hooks, it locks the controls and tells you why, so that it does not break your code.

| Animation | What Glide does |
| --- | --- |
| Framer Motion: `<motion.div>`, `<m.div>`, or props such as `animate` and `whileInView` | Read-only |
| GSAP: `data-gsap`, or a direct same-file `gsap.to`/`from`/`fromTo` call (and `gsap.set` in JSX) targeting the element's `id` or `ref` | Read-only |
| React Spring `<animated.div>`, AOS `data-aos`, Vue `v-motion`, and Svelte `transition:`, `in:`, `out:`, and `animate:` | Read-only |
| Your own class, such as `animate-spin` | Shown to you. A Glide preset replaces it. |
| Classes such as `md:animate-pulse` or `hover:animate-bounce` | Left alone |

> [!NOTE]
> Glide cannot detect GSAP code in another file or chained timeline calls such as `gsap.timeline().to(boxRef.current, ...)`. If you animate an element that way, do not add a Glide animation to it too.

<p align="center">
  <img src="../../.github/assets/docs/divider.svg" alt="" width="100%">
</p>

## Common questions

**What is the difference between Enter and In view?**
**Enter** plays when the element appears, even if nobody has scrolled to it yet. **In view** plays as the visitor scrolls to it.

**Why can In view not repeat forever?**
It follows your scrolling, not a clock. It starts as the element comes on screen and finishes 35% of the way through (`entry 0% cover 35%`). Scrolling past something has an end, so an endless animation does not fit. Use **Loop** instead.

**Can I make something fade out?**
Not as an exit. **Loop** with **Fade** dims an element and brings it back.

**Can I use two presets on one element?**
No, a new one replaces the old one. You can animate a box and the element inside it separately.

**Does Glide add anything to my live site?**
Only the CSS and class names in your files. There is no animation library.
