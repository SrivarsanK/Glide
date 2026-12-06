# C3: Page transitions (View Transitions)

Status: **done**: PR #72 · Size: M · Depends on: B1, B5 · Branch: `feat/c3-c4`

## Why deferred (2026-11-21)

Picked up on 2026-12-05. The notes below are why the first pass stopped. The as-built section says which limits remain.

- It only helps multi-page sites; the React, Next.js and SvelteKit apps Glide mostly sees need framework code.
- The "none" option needs an injected `pageswap` handler, and Glide's ground rule is plain HTML and CSS.
- It needs a CSS-file writer, and undo only tracks the files the editor changes per element.
- Meanwhile an agent can add `@view-transition { navigation: auto; }` itself; the MCP tools (C1, C5)
  can then set `view-transition-name` as a style.
- Pick it up again when someone asks for it on a multi-page site.

## Goal

Figma's Smart Animate and slide transitions between pages, using the browser's View Transitions API.

## Design

- **Multi-page sites** (Astro without a client router, plain multi-page Vite) get a global CSS rule,
  `@view-transition { navigation: auto; }`. A small writer appends it once. It finds the main stylesheet
  the way `loadTailwindTheme` finds the Tailwind CSS entry.
- **Shared elements** (Smart Animate) give the matching element on both pages the same
  `view-transition-name`, as a Tailwind arbitrary property `[view-transition-name:hero]` or an inline
  `viewTransitionName`. Each name must be unique on its page.
- **Single-page frameworks** each need their own code: React Router's `viewTransition` on `Link`,
  Next.js's experimental flag, SvelteKit's `onNavigate` with `document.startViewTransition`, Astro's
  client router. Do these one framework at a time, or hand them to the agent through C1.
- **Browser support varies.** Browsers without it simply navigate with no animation, which is
  acceptable. Check current support before building.

## Steps

- [x] The CSS-rule writer, with tests: appends once and leaves the rest of the file unchanged
- [x] A "Transition" option on "Go to page" (B1): None (preview only), or dissolve via the default cross-fade.
  The global rule makes every same-origin navigation animate. None marks the link with `data-transition="none"`
  and skips the transition in the editor preview. A published page does not load that skip, so the link still
  cross-fades there.
- [x] "Match this element across pages", which writes `view-transition-name`

## As built (2026-12-05)

- Dissolve appends the rule in the same transaction as the link. Undo restores the stylesheet and the element. No stylesheet throws `UNSUPPORTED_OPERATION`.
- None (preview only) writes `data-transition="none"` and does not write the rule. The pageswap skip is inside `glideBridge`, after the top-window return, so it runs in the editor iframe. A click in design mode does not arm that skip. A published page does not load the bridge, so that link still cross-fades there.
- The match field writes `view-transition-name`: a Tailwind arbitrary class when that format is selected, otherwise an inline style. Empty clears both forms. The name starts with a letter, then letters, digits and hyphens. It cannot be a CSS-wide keyword (`none`, `default`, `initial`, `inherit`, `unset`, `revert`, `revert-layer`) and must be unique on the page.
- Single-page framework transitions (React Router, Next.js, SvelteKit, Astro's client router) are not implemented.
- Checked by unit tests, typecheck, build and the editor artifact check. Clicked through in headless Chrome on the HTML and Astro test apps (2026-12-05): a built Astro site cross-fades; a dev server may not, depending on when its CSS arrives.

## Done when

In a multi-page site, going to another page cross-fades, and a matched hero element animates
between the two pages in a supporting browser.
