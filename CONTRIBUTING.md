<p align="center">
  <img src=".github/assets/docs/contributing.svg" alt="Contributing to Glide: build it with us. Set up, find your way around, open a pull request." width="100%">
</p>

<p align="center">
  <a href="https://github.com/SrivarsanK/Glide/actions/workflows/ci.yml"><img alt="CI status" src="https://img.shields.io/github/actions/workflow/status/SrivarsanK/Glide/ci.yml?branch=main&style=for-the-badge&label=ci&logo=githubactions&logoColor=F5F6F8&labelColor=0E0F12&color=272930"></a>
  <img alt="Node.js 22.22 or later" src="https://img.shields.io/badge/node-%E2%89%A5%2022.22-272930?style=for-the-badge&logo=nodedotjs&logoColor=F5F6F8&labelColor=0E0F12">
  <a href="docs/README.md"><img alt="Documentation index" src="https://img.shields.io/badge/docs-index-16181F?style=for-the-badge&labelColor=0E0F12"></a>
  <a href="SECURITY.md"><img alt="Security policy" src="https://img.shields.io/badge/security-policy-16181F?style=for-the-badge&labelColor=0E0F12"></a>
  <a href="LICENSE"><img alt="Apache 2.0 license" src="https://img.shields.io/badge/license-Apache%202.0-272930?style=for-the-badge&labelColor=0E0F12"></a>
</p>

<p align="center">
  <a href="README.md"><b>README</b></a>
  &nbsp;·&nbsp;
  <a href="#set-up-a-checkout"><b>Set up</b></a>
  &nbsp;·&nbsp;
  <a href="#find-your-way-around"><b>Package map</b></a>
  &nbsp;·&nbsp;
  <a href="#develop-and-check"><b>Checks</b></a>
  &nbsp;·&nbsp;
  <a href="#before-opening-a-pull-request"><b>Claiming</b></a>
  &nbsp;·&nbsp;
  <a href="#open-a-pull-request"><b>Pull requests</b></a>
  &nbsp;·&nbsp;
  <a href="#releases-maintainers"><b>Releases</b></a>
</p>

<p align="center">
  <img src=".github/assets/docs/divider.svg" alt="" width="100%">
</p>

> Doc version: Glide 3.2.1 · Checked 2026-12-23 · [Out of date? Report it](https://github.com/SrivarsanK/Glide/issues/new?template=doc_update.yml)

Glide is an npm workspace that publishes one package, `@srivarsank/glide`. The packages under `packages/` are private modules that the build bundles into it.

## Set up a checkout

You need Node.js 22 (`>= 22.22.0`, matching `.nvmrc` and `package.json`), npm and Git. Local development needs no API key and no `.env` file.

```sh
git clone https://github.com/YOUR-USERNAME/Glide.git
cd Glide
npm ci
npm run build
npm run typecheck
npm test
npm run test:artifact
```

> [!NOTE]
> **Build before you typecheck:** internal workspace imports resolve through the generated declarations in `packages/*/dist/`. Tests resolve workspace imports straight to source through `vitest.config.ts`.

Use npm for this repository, and commit `package-lock.json` with any dependency change. There is no second task runner or lockfile.

<p align="center">
  <img src=".github/assets/docs/divider.svg" alt="" width="100%">
</p>

## Find your way around

<p align="center">
  <img src=".github/assets/docs/packages.svg" alt="Package map. The cli and vite-plugin entry points import the server. The server imports ast-writer, the Vue, Svelte and Astro adapters, and the overlay editor page. vite-plugin also imports babel-plugin. Every package except babel-plugin imports core." width="100%">
  <br>
  <sub>Package dependency graph — every workspace package except <code>babel-plugin</code> shares <code>core</code>.</sub>
</p>

| Location | Responsibility |
| --- | --- |
| `packages/core/src/` | Shared types, config, source discovery, tree, routes, Tailwind/theme tokens, CSS animations, shapes, clipboard, MCP tool schemas, page bridge and static freeze |
| `packages/ast-writer/src/` | JSX/TSX source edits, class expressions, edit scopes and formatting preservation |
| `packages/adapters/{vue,svelte,astro}/src/` | Template edits; the Astro adapter also edits HTML files |
| `packages/overlay/src/` | Hybrid Studio editor page (`40px` topbar with `55`-preset Figma frame picker and `-`/`+` zoom, `42px` 8-bit icon rail with `24×24` pixel-stepped SVGs, `Design`/`Code`/`Tokens` tabs, Light/Dark themes, `WATCH AST` diff drawer, footer `Changelog`/npm `Updater`), artboards, Live Preview panel, Layers, Assets board, selection and snapping |
| `packages/server/src/` | HTTP and WebSocket endpoints, transactions, multi-file history, asset serving/upload, Git branch publish, React source-map resolution and MCP endpoint |
| `packages/vite-plugin/src/` | Source stamping, bridge injection and the hosted editor at `/__glide/` |
| `packages/babel-plugin/src/` | JSX source-location stamping |
| `packages/cli/src/` | The `glide` command, automatic project setup (`setup`), skill installer (`install-skills`), and stdio MCP bridge (`mcp`) |
| `src/index.ts` | Public library exports |
| `src/__tests__/` | All Vitest suites and their helpers |
| `scripts/` | Build, typecheck and packaged-product acceptance checks |
| `skills/` | Agent skills shipped with the npm package |

React editing goes through the AST writer. `packages/overlay/src/editor-html.ts` generates the editor page; its history UI does not use React or Jotai. See the [documentation index](docs/README.md) for the installation guide, bundled skills, and test suite docs.

<p align="center">
  <img src=".github/assets/docs/divider.svg" alt="" width="100%">
</p>

## Develop and check

<p align="center">
  <img src=".github/assets/docs/test-architecture.svg" alt="Glide verification and release pipeline. Centralized Vitest suites across six package domains feed into npm run verify:release: build, typecheck, unit tests, artifact check, and Chromium consumer, hosted, and freeze checks." width="100%">
  <br>
  <sub>Verification pipeline — centralized Vitest suites in <code>src/__tests__/</code> plus Chromium acceptance checks. See <a href="src/__tests__/README.md">src/__tests__/README.md</a>.</sub>
</p>

| Command | What it does |
| --- | --- |
| `npm run build` | Compile the internal modules and bundle JavaScript, declarations and skills |
| `npm run typecheck` | Check every workspace and the root, including unused locals and parameters |
| `npm test` | Run all Vitest suites |
| `npm run test:watch` | Watch the source tests while you edit |
| `npm test -- src/__tests__/writer.test.ts` | Run one suite |
| `npm run test:artifact` | Check the built editor script and mutation transport |
| `npm run test:consumer` | Install the packed tarball in isolation and exercise the CLI and editor in Chromium |
| `npm run test:hosted` | Exercise the editor hosted by Vite, and cross-origin isolation, in Chromium |
| `npm run test:freeze` | Check that Design mode holds a settled page still, with entrance content visible, in Chromium |
| `npm run knip` | Check for unused files, exports, and dependencies (run after a build in CI and `verify:release`) |
| `npm run docs:check` | Check maintained docs and Doc version lines (`npm run docs:check -- --strict` exits 1 when behind, missing, or unreadable) |
| `npm run verify:release` | Build, then run `knip`, typecheck, `npm test`, `test:artifact`, all four Chromium acceptance checks (`consumer`, `hosted`, `freeze`, `parity`), and `docs:check -- --strict` |

Before the browser checks, install Chromium with `npx playwright install chromium` (Linux CI adds `--with-deps`). The consumer check needs access to npm to install the packed tarball's dependencies.

Rebuild after a change when you test the bundled editor or CLI. A build clears the compiled output of the internal packages, so a deleted source module cannot leave a stale file behind. It also copies the three bundled skills into the ignored `.agents/skills/` folder.

<p align="center">
  <img src=".github/assets/docs/divider.svg" alt="" width="100%">
</p>

## Before opening a pull request

To avoid duplicate effort across human contributors and automated agents:

1. **Check existing PRs and issues:** Search open PRs and issues before starting work.
2. **Claim an issue first:** For anything beyond a minor typo or doc fix, comment on the issue (for example, *"I'd like to work on this"* with a brief plan) and wait for a maintainer to assign it to you.
3. **Stay active (7-day timeout):** Assigned issues without a linked open PR (draft or ready) or a status update receive a check-in reminder at **5 days** and are automatically unassigned at **7 days** so others can pick them up. Maintainers add the `keep-assigned` label to exempt large, multi-week features.
4. **One issue, one PR:** Do not open a PR for an issue already assigned to someone else or already addressed by an open PR unless you coordinated with the assignee in the comments.
5. **Automated agents and bot PRs:** The same claim and collision rules apply to AI-assisted submissions and bot accounts (repo-configured maintenance bots such as Dependabot are exempt). Every PR is checked automatically for duplicate linked issues, closed issues, assigned-to-other conflicts, and meaningful source-file overlaps (shared boilerplate such as `package-lock.json` and `CHANGELOG.md` is ignored). Unsolicited bot PRs without an assigned issue are labeled `needs-triage`, stalled bot assignments time out after **2 days**, and confirmed duplicate bot PRs may be closed automatically.

## Open a pull request

For setup questions or feedback on an idea, join [Glide Discord](https://discord.gg/xZeCUKAk8X) or see the [community guide](docs/COMMUNITY.md) for the right place to ask.

Keep collaboration respectful. For a substantial change in behavior, open an issue first to agree on it, and keep each pull request to one concern.

1. Preserve source formatting, and edit only the selected authored node.
2. Keep public exports compatible unless a breaking change is agreed.
3. Add regression tests under `src/__tests__/` for behavior changes. Vitest does not discover tests anywhere else.
4. Run the setup checks above. For browser, CLI or packaging changes, also run `npm run verify:release`.
5. In the pull request, describe the problem, the new behavior and how you checked it. Add a screenshot when you change what the editor shows. After CI passes, a workflow also attaches one of the default editor to the **Artifacts** tab, which you see once you enable **Pull Request Artifacts** under **Feature preview** in your GitHub profile menu.

Write atomic commits as `type(scope): imperative summary`, for example `fix(ast-writer): preserve comments during class edits`. Keep formatting changes apart from behavior changes. Do not commit generated `dist/`, `node_modules/`, local agent output, credentials or unrelated files.

If CodeRabbit rate-limits your pull request, a scheduled workflow automatically re-requests `@coderabbitai review` once your review allowance refills. Posting `@coderabbitai review` early only re-triggers the rate limit and counts toward the retry cap for that commit.

> [!IMPORTANT]
> Report security problems privately as [SECURITY.md](SECURITY.md) describes — never in a public issue.

### Images in the docs

The figures in the README, this guide, and the repository docs live in [`.github/assets/docs/`](.github/assets/docs/) alongside shared brand marks, 8-bit monochrome pixel tiles, and speech bubbles synced from `glidesrc.com` in [`.github/assets/brand/`](.github/assets/brand/). They follow one style, adapted from [diagram-design](https://github.com/cathrynlavery/diagram-design). Keep to it when you add or change one:

- **Color.** Carbon Obsidian paper `#0e0f12` (surfaces `#16171c` / `#22242b`), chrome ink `#f5f6f8`, muted `#8c909c`, rule `#2f323b`, and brushed-chrome accent `#e4e6ec` on at most two focal elements per figure (restrained semantic green `#4ade80` / red `#f87171` only for diff/gate outcomes).
- **Type.** Pixelify Sans for titles, Silkscreen for eyebrows and stamps, Geist for node names and body copy, Geist Mono for code, paths, and connector labels.
- **Shape.** 1 px borders, 4 px corners on nodes (`8px` on frame and zones), rounded right-angle connectors (`r=8`), 4 px layout grid, no shadows or glows.
- **Fonts travel with the file.** Each diagram SVG embeds a Latin-1 subset of its fonts, so you can edit text in a text editor and GitHub renders exact brand typography. Section dividers (`divider.svg`) stay transparent so they adapt to GitHub light and dark themes.
- **Screenshots** come from the real editor, 1920 px wide, with the same rounded corners as the figures.

### Doc versions

A maintained doc has one line near the top saying which Glide release it was last checked against:

```markdown
> Doc version: Glide X.Y.Z · Checked YYYY-MM-DD · [Out of date? Report it](https://github.com/SrivarsanK/Glide/issues/new?template=doc_update.yml)
```

- **Reading.** If the line names an older release than the one you use, the doc may be behind. Open a
  [doc update issue](https://github.com/SrivarsanK/Glide/issues/new?template=doc_update.yml) so it gets a follow-up.
- **Writing.** After you check a doc against the current code, set its line to the version in
  `package.json` and today's date. Don't move the line forward without checking the doc.
- **Checking.** `npm run docs:check` lists versioned docs that are behind the current major or minor
  version, and maintained docs that have no line yet. The maintained list is in
  `scripts/check-doc-versions.mjs`. `npm run verify:release` runs `npm run docs:check -- --strict`
  last and fails the release check on stale or missing documentation stamps.

<p align="center">
  <img src=".github/assets/docs/divider.svg" alt="" width="100%">
</p>

## Releases (maintainers)

`.github/workflows/publish.yml` runs when a GitHub Release is published or when the workflow is started by hand. A tag push alone does not start it. The workflow gates both registry publish jobs on `npm run verify:release`.

`publish-npm` uses `NPM_TOKEN` and publishes with provenance. `publish-github` uses the repository `GITHUB_TOKEN`; the repository `.npmrc` pins the `@srivarsank` scope to npmjs, so it passes `--@srivarsank:registry` rather than `--registry`. To finish a release whose GitHub Packages job failed, start the workflow by hand: the npm job skips a version npm already has. CI on every pull request builds, checks unused code (`npm run knip`), typechecks all workspaces, runs the Vitest suite, verifies the bundled editor artifact, and runs the consumer, hosted and freeze Chromium checks.

The manual publishing scripts (`publish:npm`, `publish:gpr`, `publish:all` and `release`) publish the existing build output and do not check it. Run `npm run verify:release` first.
