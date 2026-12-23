# Third-party notices

Glide includes code adapted from the projects below. Each is used under its license; the files named
say what was changed.

## Onlook

- Source: https://github.com/onlook-dev/onlook, branch `v1`, commit `423e2e924366419e418ee049093872d535eea41a`
- License: Apache License, Version 2.0 (https://www.apache.org/licenses/LICENSE-2.0)
- Copyright Onlook contributors
- Adapted files:
  - `apps/web/client/src/components/store/editor/snap/index.ts` (artboard snapping)
  - `packages/utility/src/frame.ts` (`calculateNonOverlappingPosition`, where a new artboard lands)
- In Glide: `packages/overlay/src/artboard-layout.ts`. Its header lists the changes.

## Bundled Editor Fonts & Icons

All editor web fonts bundled under `packages/server/assets/fonts/` and `dist/assets/fonts/` are licensed under the SIL Open Font License 1.1:

- **Pixelify Sans** (`pixelify-sans-{400,500,600,700}.woff2`) — Copyright 2022 The Pixelify Sans Project Authors (https://github.com/eifetx/Pixelify-Sans)
- **Silkscreen** (`silkscreen-{400,700}.woff2`) — Copyright 2022 The Silkscreen Project Authors (https://github.com/googlefonts/silkscreen)
- **Geist & Geist Mono** (`geist-wght.woff2`, `geist-mono-wght.woff2`) — Copyright 2023 Vercel, Inc. (https://github.com/vercel/geist-font)
- **Inter** (`inter-{300,400,500,600,700}.woff2`, copied from `@fontsource/inter` at build time; full license text shipped in `dist/assets/fonts/LICENSE-inter.txt`): Copyright 2020 The Inter Project Authors (https://github.com/rsms/inter)

Editor icons bundled as `dist/assets/lucide.js` (copied from `lucide/dist/umd/lucide.min.js` at build time; full license text shipped in `dist/assets/LICENSE-lucide.txt`):

- **Lucide**: ISC License, Copyright (c) for portions of Lucide are held by Cole Bemis 2013-2026 as part of Feather (MIT). All other copyright (c) for Lucide are held by Lucide Contributors 2026 (https://github.com/lucide-icons/lucide)
