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
