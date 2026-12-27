<p align="center">
  <img src="../.github/assets/docs/docs-banner.svg" alt="Glide Documentation Index. Everything you need: setup, architecture specs, skills, and governance." width="100%">
</p>

<p align="center">
  <a href="../README.md"><b>README</b></a>
  &nbsp;·&nbsp;
  <a href="INSTALL.md"><b>Install</b></a>
  &nbsp;·&nbsp;
  <a href="#getting-started"><b>Starter guides</b></a>
  &nbsp;·&nbsp;
  <a href="#architecture-and-write-back-references"><b>Architecture</b></a>
  &nbsp;·&nbsp;
  <a href="#bundled-ai-agent-skills"><b>AI Skills</b></a>
  &nbsp;·&nbsp;
  <a href="../CONTRIBUTING.md"><b>Contributing</b></a>
  &nbsp;·&nbsp;
  <a href="../SECURITY.md"><b>Security</b></a>
</p>

<p align="center">
  <img src="../.github/assets/docs/divider.svg" alt="" width="100%">
</p>

New to Glide? Start in this order:

1. Run `npx @srivarsank/glide setup` inside your project folder, or read the [Installation and setup guide](INSTALL.md) (includes automatic setup and [install warnings and conflicts](INSTALL.md#install-warnings-and-conflicts)).
2. Follow the starter guide for your framework below to make your first saved visual edit in under 5 minutes.
3. Want to connect an AI coding agent? Run `npx @srivarsank/glide setup --with-ai` to register MCP for detected clients (detected from files or folders such as `CLAUDE.md`, `.claude`, `.cursorrules`, `.cursor`, or `.vscode`, falling back to Claude Code, Cursor, and VS Code only when no supported client is detected), then try [Use Glide from a coding agent](guides/mcp-workflows.md). If VS Code was not detected, run `npx @srivarsank/glide mcp install --agent vscode` (supports adding `servers.glide` to JSONC `.vscode/mcp.json` with comments and trailing commas). For Codex CLI, `setup --with-ai` installs project skills and you register MCP with the `codex mcp add` command in that guide.

## Getting started

| Guide | What you will do |
| --- | --- |
| [Installation and setup guide](INSTALL.md) | One-command automatic setup (`npx @srivarsank/glide setup`), manual Vite/Astro configs, Next.js setup, install warning fixes, `glide.config.json`, and troubleshooting |
| [Remote access guide](guides/remote-access.md) | `remoteAccess` for Docker and devcontainers, WSL2, LAN devices and local HTTPS: `bindAddress`, `allowedHosts`, `allowedOrigins`, the loopback isolation trade-off, and `403` troubleshooting |
| [React + Vite + Tailwind v4 starter](guides/react-vite-starter.md) | Set up Glide on React + Vite, edit static and `cn()` classes, update a Tailwind v4 color token, and check the code diff |
| [Tailwind CSS v3 + Vite starter](guides/tailwind-v3-starter.md) | Set up Glide with Tailwind v3 and PostCSS, apply a custom swatch, and edit a token in `tailwind.config.ts` |
| [Next.js + Tailwind v4 starter](guides/nextjs-tailwind-v4.md) | Attach Glide to `next dev` with zero config edits (`npx @srivarsank/glide 3000`), make a first edit, and understand Next.js boundaries |
| [Vue 3.5+ + Vite starter](guides/vue-starter.md) | Set up Glide on Vue 3.5+, edit a `<template>` element without touching `<script setup>` or `<style>`, and review Vue limits |
| [Svelte 5 and SvelteKit starter](guides/svelte-starter.md) | Set up Glide on Svelte 5 or SvelteKit, see automatic route discovery, make a first edit, and review Svelte limits |
| [Astro starter](guides/astro-starter.md) | Wire Glide into `astro.config.mjs`, make a first edit on a `.astro` page, and learn which Astro syntax is static vs. read-only |
| [Plain HTML + Vite starter](guides/html-starter.md) | Edit plain `index.html` pages visually with no UI framework |
| [CSS animations and Live Preview](guides/animations.md) | See what each animation looks like, add your first one in five steps, copy ready-made ideas, fix one that is not moving, and check the exact Tailwind v4, Tailwind v3, and plain CSS output |
| [Glide edit showcase](SHOWCASE.md) | Real before-and-after code diffs across JSX, `cn()`, Tailwind v4, and Vue |
| [Workspace tour](../README.md#workspace-tour) | Visual tour of the topbar, left rail, Layers, Design/Code/Tokens tabs, `WATCH AST` diff drawer, and keyboard shortcuts ([annotated 17-callout map](../.github/assets/docs/editor-guide.png)) |
| [Glossary](../GLOSSARY.md) | Plain definitions of Glide terms (stamps, transactions, artboards, Live Preview, MCP) |
| [Changelog](../CHANGELOG.md) | Release history and breaking changes by version |

<p align="center">
  <img src="../.github/assets/docs/divider.svg" alt="" width="100%">
</p>

## Bundled AI agent skills

Run `npx @srivarsank/glide setup --with-ai` to install project skills and register MCP for detected clients (falling back to Claude Code, Cursor, and VS Code only when no supported client is detected; run `npx @srivarsank/glide mcp install --agent vscode` if VS Code was not detected, and use `codex mcp add` for Codex CLI), then try three exercises in [Use Glide from a coding agent](guides/mcp-workflows.md).

| Skill | Purpose |
| --- | --- |
| [`skills/glide/SKILL.md`](../skills/glide/SKILL.md) | Working in a Glide project with MCP tools, `glide-components.json`, static-source rules, and refusal fixes |
| [`skills/glide-component-segregator/SKILL.md`](../skills/glide-component-segregator/SKILL.md) | Reading `glide-components.json` to find components, root elements, and CSS modules fast |
| [`skills/glide-setup/SKILL.md`](../skills/glide-setup/SKILL.md) | Running `glide setup`, configuring Vite/Astro/Next.js, and fixing broken setups |

<p align="center">
  <img src="../.github/assets/docs/divider.svg" alt="" width="100%">
</p>

## Architecture and write-back references

Deep references for contributors and coding agents. You do not need these just to use Glide.

<p align="center">
  <img src="../.github/assets/docs/edit-loop.svg" alt="The edit loop. Vite stamps your source files and serves a live preview to the Glide editor. The editor sends each edit as a transaction to the Glide server, which writes it atomically back to the source file." width="100%">
  <br>
  <sub>End-to-end edit loop. See <a href="../CONTRIBUTING.md#find-your-way-around">the package map</a> and <a href="../SECURITY.md">trust boundaries</a> for workspace internals.</sub>
</p>

| Specification | Covers |
| --- | --- |
| [Architecture and WebSocket protocol](../skills/glide/references/architecture.md) | End-to-end edit loop, code-to-canvas sync, atomic transactions, component resolution, and socket message catalog |
| [Framework adapters and write-back rules](../skills/glide/references/framework-adapters.md) | Exact support and refusal rules for JSX/TSX, Vue, Svelte, Astro, and HTML |
| [Surgical Tailwind rewriting](../skills/glide/references/tailwind-rewriting.md) | Prefix table, responsive and state variants, theme tokens, and JSX class expressions (`cn`, `clsx`, `cva`) |
| [Staged edits and layout gestures](../skills/glide/references/staged-edits.md) | Instant vs. Staged mode and how drag and resize write back to source |

<p align="center">
  <img src="../.github/assets/docs/divider.svg" alt="" width="100%">
</p>

## Development, testing, and governance

| Document | Purpose |
| --- | --- |
| [Contributor guide](../CONTRIBUTING.md) | Local checkout setup, package map, verification commands, PR checklist, and releases |
| [Community guide](COMMUNITY.md) | Where to ask setup questions, share diffs, or report issues on [Glide Discord](https://discord.gg/xZeCUKAk8X) or GitHub |
| [Repository agent guide](../AGENTS.md) | Commands, package layout, ground rules, `knip` rules, and gotchas |
| [Test suite architecture](../src/__tests__/README.md) | Centralized Vitest suites by domain and Chromium acceptance checks |
| [Security policy](../SECURITY.md) | Loopback trust boundaries, scope, and private vulnerability reporting |
| [Third-party notices](../THIRD_PARTY_NOTICES.md) | Attributions for adapted open-source code, icons, and bundled fonts |
