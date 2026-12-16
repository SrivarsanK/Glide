# Workspace Rules: Glide

## External Knowledge Vault & Companion Folders

Internal planning, research, design briefs, session notes, video demos, and local scratch artifacts are kept outside this repository so `main` stays limited to the `@srivarsank/glide` package, public docs, and `.github/assets/`.

- **Obsidian Vault (`Projects/Glide/` via Knowledge OS / `ctx status`)** — maintained source of truth for internal docs and context (not pushed to `main`):
  - `INDEX.md`, `STATE.md`, `DECISIONS.md` — master navigation, live handoff, and architecture decision records
  - `01-Architecture/` — system architecture, package map, write pipeline, security model, and product design
  - `02-Track-Record/` — release history, PR ledger, branch tracker, and historical audits
  - `03-Roadmap/` — feature specs and status board (`A1`–`D8`, `E-figma-canvas.md`, `F0`)
  - `04-Research/` — technical research and deep research reports
  - `05-Sessions/` — automatic and manual session logs
  - `06-Operations/` — release runbook, companion folders, and CLI/auth operations
  - `07-Archive/` — historical early specs and retired references
  - Use `knowledge-os-vault` MCP tools (`vault_get_project_context`, `vault_read_note`, `vault_write_note`, `vault_search`, `vault_log_decision`) or `ctx status` to locate the active vault folder.
- `../glide-videos/` — launch and demo videos, intro generators, thumbnails, and exported `marketing/videos` source scripts (`glide-demo/`, `glide-intro/`, `glide-thumbs/`, `glide-watch-the-code/`, `brag-output/`, `marketing-videos-branch/`)
- `../glide-local-archive/` — archived local scratch scripts, test site, and tool artifacts (`scratch/`, `test-site/`, `ui/`, `logo/`, `fix/`, `graphify-out/`, `.playwright-mcp/`, `.firecrawl/`, `.planning/`)

**Rule**: Do not copy or commit files from the Obsidian Vault, `../glide-videos/`, or `../glide-local-archive/` back into `main`. Keep `main` restricted to package source (`packages/`, `src/`), `scripts/`, bundled `skills/`, root config/lockfiles (including `knip.json`), `.github/` (including `.github/assets/`), public docs (`README.md`, `CONTRIBUTING.md`, `CHANGELOG.md`, `LICENSE`, `SECURITY.md`, `THIRD_PARTY_NOTICES.md`, `docs/README.md`, `docs/INSTALL.md`, `docs/SHOWCASE.md`, `docs/guides/*.md`, `AGENTS.md`, `CLAUDE.md`, `GLOSSARY.md`, `src/__tests__/README.md`), and `.agents/AGENTS.md`.

---

## Atomic Commits & Version Control Discipline

You must produce atomic commits where each commit represents exactly one logical change, is independently deployable, and leaves the codebase in a working state.

### Core Principles
- **Atomicity**: One commit = one logical unit of work.
- **Independence**: Every commit must compile, pass tests, and be revertable without breaking unrelated functionality.
- **Intentionality**: The commit message describes *why*, not *what*.

### Commit Message Format
```
<type>(<scope>): <imperative summary under 72 chars>

<body — required if change needs context, wrapped at 72 chars>
Explain WHY this change is necessary. What problem does it solve?
What was the previous behavior and why was it wrong or insufficient?

<footer — optional>
Refs: #123
BREAKING CHANGE: <description>
```
- **Types**: feat | fix | refactor | perf | test | docs | style | build | ci | chore
- **Scope**: the module, component, or domain affected (e.g., auth, parser, api/users)
- **Summary**: imperative mood ("add", "fix", "remove" — not "added", "fixes", "removing")

### Decomposition Rules
Before writing any code, decompose the work. When given a task, you MUST:
1. **Identify all logical units** — list every distinct concern the task touches.
2. **Order them by dependency** — foundational changes first.
3. **Assign one commit per unit** — if a commit touches unrelated files, it is not atomic.
4. **Declare the plan** — output the proposed commit sequence before writing code.

### Output Format for Code Tasks
When producing code changes, always structure your output as:
---
**Commit 1 of N** — `type(scope): summary`
*Rationale*: [one sentence on why this change is isolated here]
[file changes]
---
**Commit 2 of N** — `type(scope): summary`
...
Never output all changes in one block and leave sequencing to the user.

### Hard Rules
- Never mix refactoring with feature work in one commit. Refactor first, then build.
- Never commit commented-out code, debug statements, or temporary scaffolding.
- Never bundle a bug fix with a feature.
- Never let formatting/whitespace changes share a commit with logic changes.
- Test commits are siblings, not children.
- Never use "WIP", "misc", "cleanup", "various fixes", or "updates" as commit messages.

---

## CST & Visual Editing Guardrails (Figma-style changes)

### 1. Never assume — always verify against the actual codebase
- Before writing or modifying any function, open and read the actual file first. Do not recall or guess its contents from earlier in the conversation if it's been more than a few turns — re-read it.
- Before claiming a library function, method, or API exists (Babel, recast, tree-sitter, @vue/compiler-sfc, svelte-eslint-parser, etc.), state which package and version you're assuming, and flag if you haven't confirmed it against that package's actual docs/types in this session.
- If you did not read a file or doc in this conversation, say "I haven't verified this against the source" rather than presenting it as fact.
- Never invent a node type, AST/CST field name, or parser method name. If unsure whether e.g. a JSXOpeningElement has an `attributes` array vs `attrs`, say so explicitly and ask to check the actual parser's type definitions.

### 2. Ground every claim in a specific, checkable location
- When describing how existing code behaves, cite the exact file path and function/line. "The resize handler probably does X" is not acceptable — either confirm it by reading the file, or say you don't know.
- When proposing a new function, state exactly which existing function/module it will be called from, and confirm that call site exists.

### 3. Feature-specific guardrails

#### Resizing (instant + fluid)
- Do not assume the current data model for element dimensions (px vs %, flex vs absolute) — confirm it from the actual CST/node structure before writing resize logic.
- "Instant" resize (drag-commit) and "fluid" resize (live drag) are different code paths with different perf constraints. Don't conflate them — fluid resize must not trigger full CST reparse/write on every frame; confirm what throttling/debouncing mechanism (if any) already exists before adding one.
- Never claim a resize edit "preserves formatting" unless you've traced the exact CST mutation path and confirmed only the target token changes.

#### Layer rearrangement (merge, push on top, push behind)
- "Merge" is ambiguous — confirm with me what it means in Glide's data model (combining two elements into one? grouping into a wrapper?) before writing code. Do not silently assume a definition.
- z-order changes ("push on top"/"push behind") may map to sibling reordering in the CST *or* a z-index/style property, depending on layout mode. State which one you're implementing and why, don't default to one silently.
- Confirm how layer order is currently represented (DOM order vs explicit z-index vs a separate layer list) before writing reorder logic.

#### Colour changing (instant)
- Confirm whether colors are stored as inline style, CSS var, Tailwind class, or theme token before writing the mutation — these require different CST patch strategies. Do not assume inline style is the only case.
- "Instant" implies no debounce before disk write — confirm this doesn't conflict with existing throttling for rapid color-picker drag events.

#### Text — font change, resize
- Confirm whether font-family/size are set via inline style, className, or a design-token reference before implementing. Don't assume one uniformly across React/Vue/Svelte adapters — check each.
- Text resize may interact with autolayout/flex sizing — confirm current behavior before assuming a fixed-size text box model.

### 4. When uncertain
- If a requirement is ambiguous (e.g., "merge" layers), ask a clarifying question rather than picking an interpretation and proceeding.
- If you can't verify something (file not shown, package not inspected), say so plainly: "I haven't seen X, so I'm assuming Y — please confirm."
- Prefer "I don't know, let's check" over a plausible-sounding guess.

### 5. Before presenting code as done
- State which files you actually read this session to write this code.
- State any assumption you made that wasn't verified.
- If proposing a CST mutation, state exactly which node type/field you're targeting and how you confirmed that's the correct target.

## Design Context (from Obsidian Vault `Projects/Glide/PRODUCT.md`)

- **Register**: `product` (visual editor UI).
- **Users**: Frontend developers and UI designers editing React/Vue/Svelte apps visually and writing directly to source code.
- **Brand Personality**: Editorial, confident, playful yet precise (Figma-like monochrome frame + bold pastel blocks).
- **Design Principles**:
  1. *Source Code Integrity First*: AST transformations must be clean, minimal, and preserve developer formatting.
  2. *Predictable Precision*: Snapping, resizing, and dragging must behave exactly as predicted, using Kd-Trees and smart guides.
  3. *Clean Chrome, Rich Canvas*: The editor interface is a clear, high-contrast frame so the user's application stands out.
  4. *Unified Component Tree*: Locally resolve custom component definitions in parsed ASTs to render nested sub-components under their instantiation node, preventing duplicate floating root nodes in the layers panel.
- **Anti-references**: SaaS cliches (heavy shadows, gradient card borders, low-contrast gray text on tinted white surfaces).
- **Accessibility & Inclusion**: WCAG AA contrast (>= 4.5:1) for controls, distinct focus states, and support for reduced motion.

---

## Release Workflow Automation

Whenever requested to publish or release a new version (`X.Y.Z`):
1. **Auto-Bump Version**: Increment the patch version in `package.json` and `package-lock.json` via `npm version <patch|minor|major> --no-git-tag-version` (default `patch`, or `minor`/`major` if specified). `README.md` uses a dynamic shields.io npm badge, so only update static version references if present.
2. **Verify Release**: Execute `npm run verify:release` (`build`, `knip`, `typecheck`, `test`, `test:artifact`, `test:consumer`, `test:hosted`, `test:freeze`, `docs:check -- --strict`) and confirm all checks pass.
3. **Commit, Tag & Push**: Commit the version bump with `chore: bump version to X.Y.Z`, create git tag (`git tag vX.Y.Z`), and push `main` & tags to GitHub (`git push origin main --tags`).
4. **Create GitHub Release & Auto-Publish (npm + GitHub Packages)**:
   - Create the GitHub Release via `gh release create vX.Y.Z` (bypass invalid `GITHUB_TOKEN` env var on Windows using `$env:GITHUB_TOKEN=""` so keyring auth is used).
   - Publishing the GitHub Release automatically triggers `.github/workflows/publish.yml` to publish `@srivarsank/glide@X.Y.Z` to **npm** (`--provenance --access public`) and **GitHub Packages**. Wait for the workflow to pass and verify `npm view @srivarsank/glide version` returns `X.Y.Z`. Only run manual `npm run publish:all` if CI publish fails.
5. **Auto-Update Local Antigravity Plugin (`~/.gemini/config/plugins/glide/`)**:
   - Bump `"version"` in `~/.gemini/config/plugins/glide/plugin.json` to `X.Y.Z`.
   - Sync bundled skills (`glide`, `glide-component-segregator`, `glide-setup`, excluding `evals/`) from repo `skills/` into `~/.gemini/config/plugins/glide/skills/`.
   - Verify live plugin reload via `GetAllPlugins` RPC (`dir: "glide"`, `version: "X.Y.Z"`, `disabled: false`).
6. **Auto-Update MCP Server (`~/.gemini/config/plugins/glide/mcp_config.json`)**:
   - Update the pinned package version in `~/.gemini/config/plugins/glide/mcp_config.json` to `@srivarsank/glide@X.Y.Z` (and update the version note in `~/.gemini/config/plugins/glide/README.md`) so `npx` switches off any stale `_npx` cache immediately without slow cold `@latest` lookups at MCP boot.
   - Pre-warm and smoke-test `cmd /c npx -y @srivarsank/glide@X.Y.Z mcp` with an MCP `initialize` request over stdio and confirm `serverInfo.version` equals `X.Y.Z`.
   - Remind the user to refresh any per-project MCP configs (`.mcp.json` / `.cursor/mcp.json` / `.vscode/mcp.json`) if pinned to an older version.
