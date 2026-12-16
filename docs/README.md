<p align="center">
  <img src="../.github/assets/docs/docs-banner.svg" alt="Glide Documentation Index. Everything you need: setup, architecture specs, skills, and governance." width="100%">
</p>

<p align="center">
  <a href="../README.md"><b>README</b></a>
  &nbsp;·&nbsp;
  <a href="INSTALL.md"><b>Install</b></a>
  &nbsp;·&nbsp;
  <a href="#architecture-and-write-back-references"><b>Architecture</b></a>
  &nbsp;·&nbsp;
  <a href="#bundled-ai-agent-skills"><b>AI Skills</b></a>
  &nbsp;·&nbsp;
  <a href="../CONTRIBUTING.md"><b>Contributing</b></a>
  &nbsp;·&nbsp;
  <a href="../SECURITY.md"><b>Security</b></a>
  &nbsp;·&nbsp;
  <a href="../CHANGELOG.md"><b>Changelog</b></a>
</p>

<p align="center">
  <img src="../.github/assets/docs/divider.svg" alt="" width="100%">
</p>

Start with [README.md](../README.md) for the product overview, quick start, features, keyboard shortcuts and MCP setup, or [CONTRIBUTING.md](../CONTRIBUTING.md) for checkout setup, the package map, validation checks and releases.

## Getting started

| Guide | Covers |
| --- | --- |
| [Installation & integration guide](INSTALL.md) | Vite (React, Vue, Svelte, Astro, HTML), Next.js dev servers, standalone proxy mode, `glide.config.json`, remote access, MCP installation, and troubleshooting |
| [React + Vite + Tailwind v4 starter guide](guides/react-vite-starter.md) | Vite plugin setup, first static and `cn()` JSX edits, **Tokens** tab editing, and JSX write-back boundaries |
| [Tailwind CSS v3 + Glide starter guide](guides/tailwind-v3-starter.md) | Vite and PostCSS setup, custom config tokens, a first `WATCH AST` diff, and v3 versus v4 write-back boundaries |
| [Next.js + Tailwind v4 quick-test guide](guides/nextjs-tailwind-v4.md) | Plugin-free attachment (`npx @srivarsank/glide 3000`), minimal App Router + `@theme` setup, first `WATCH AST` diff, **Tokens** tab editing, and `UNMAPPED_SOURCE` boundaries |
| [Vue 3 + Vite + Glide starter guide](guides/vue-starter.md) | `glideSourceStamping()` alongside `vue()` in `vite.config.ts`, a first verified SFC edit with its `WATCH AST` diff, and Vue `<template>` write-back boundaries |
| [Svelte 5 & SvelteKit starter guide](guides/svelte-starter.md) | Vite + Svelte and SvelteKit setup with `glideSourceStamping()`, automatic `src/routes/**/+page.svelte` discovery, a first verified diff, and Svelte write-back boundaries |
| [Astro + Glide starter guide](guides/astro-starter.md) | `glideSourceStamping()` under `vite.plugins` in `astro.config.mjs`, a first text edit with its `WATCH AST` diff, and which Astro template syntax is editable or refused (`UNSUPPORTED_OPERATION`) |
| [Plain HTML + Vite starter guide](guides/html-starter.md) | Framework-free Vite setup, a first HTML text edit with its `WATCH AST` diff, and static HTML write-back boundaries |
| [Glide Edit Showcase](SHOWCASE.md) | Real before-and-after source diffs across JSX, `cn()`, Tailwind v4 `@theme`, and Vue SFCs, plus how to submit your edit to Discussion #77 |
| [Workspace tour & Hybrid Studio UI](../README.md#workspace-tour) | 40px topbar (55-preset Figma frame picker, `-`/`+`/`Fit` zoom, Dark/Light themes), 42px 8-bit icon rail (24×24 pixel-stepped SVGs), `Design`/`Code`/`Tokens` tabs, `WATCH AST` diff drawer, and footer `Changelog` + npm multi-release `Updater` ([full 17-callout map](../.github/assets/docs/editor-guide.png)) |
| [Changelog](../CHANGELOG.md) | Release history and breaking changes by version |
| [Glossary](../GLOSSARY.md) | One definition per term across the editor, bridge, transactions, artboards, Live Preview, and MCP server |

<p align="center">
  <img src="../.github/assets/docs/divider.svg" alt="" width="100%">
</p>

## Architecture and write-back references

<p align="center">
  <img src="../.github/assets/docs/edit-loop.svg" alt="The edit loop. Vite stamps your source files and serves a live preview to the Glide editor. The editor sends each edit as a transaction to the Glide server, which writes it atomically back to the source file." width="100%">
  <br>
  <sub>End-to-end edit loop — see <a href="../CONTRIBUTING.md#find-your-way-around">the package map</a> and <a href="../SECURITY.md">trust boundaries</a> for workspace internals.</sub>
</p>

| Specification | Covers |
| --- | --- |
| [Architecture & WebSocket protocol](../skills/glide/references/architecture.md) | End-to-end edit loop, code-to-canvas sync, atomic transactions, component resolution, and socket message catalog |
| [Framework adapters & write-back rules](../skills/glide/references/framework-adapters.md) | Exact support and refusal rules for JSX/TSX, Vue, Svelte, Astro, and HTML |
| [Surgical Tailwind rewriting](../skills/glide/references/tailwind-rewriting.md) | Prefix table, responsive and state variants, theme tokens, and JSX class expressions (`cn`, `clsx`, `cva`) |
| [Staged edits & layout gestures](../skills/glide/references/staged-edits.md) | Instant vs. Staged mode and how drag/resize writes back to source |

<p align="center">
  <img src="../.github/assets/docs/divider.svg" alt="" width="100%">
</p>

## Bundled AI agent skills

[Connect a coding agent and try three MCP workflows](guides/mcp-workflows.md) using the canvas and its shared undo history.

| Skill | Purpose |
| --- | --- |
| [`skills/glide/SKILL.md`](../skills/glide/SKILL.md) | Working in a Glide project with MCP tools, `glide-components.json`, static-source conventions, and refusal diagnostics |
| [`skills/glide-component-segregator/SKILL.md`](../skills/glide-component-segregator/SKILL.md) | Reading `glide-components.json` to locate components, root elements, and CSS modules |
| [`skills/glide-setup/SKILL.md`](../skills/glide-setup/SKILL.md) | Installing, configuring, and troubleshooting Glide in Vite, Astro, and Next.js projects |

<p align="center">
  <img src="../.github/assets/docs/divider.svg" alt="" width="100%">
</p>

## Development, testing and governance

| Document | Purpose |
| --- | --- |
| [Contributor guide](../CONTRIBUTING.md) | Local setup, package map, docs image style, PR checklist, and release workflow |
| [Community guide](COMMUNITY.md) | Where to get help, share edits, or report an issue on [Glide Discord](https://discord.gg/xZeCUKAk8X) or GitHub |
| [Repository agent guide](../AGENTS.md) | Commands, package layout, ground rules, `knip` rules, and implementation gotchas |
| [Test suite architecture](../src/__tests__/README.md) | Centralized Vitest suites by domain and Chromium acceptance checks |
| [Security policy](../SECURITY.md) | Loopback trust boundaries, scope, and private vulnerability reporting |
| [Third-party notices](../THIRD_PARTY_NOTICES.md) | Attributions for adapted open-source code |
