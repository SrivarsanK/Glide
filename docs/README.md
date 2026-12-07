# Documentation index

Start with [README](../README.md) for product overview, quick start, features, keyboard shortcuts and MCP setup, or [CONTRIBUTING](../CONTRIBUTING.md) for checkout setup, the package map, validation checks and releases.

## Getting started

- [Installation and integration guide](INSTALL.md): Vite (React, Vue, Svelte, Astro, HTML), Next.js dev servers, standalone proxy mode, `glide.config.json`, remote access, MCP installation and troubleshooting.
- [Changelog](../CHANGELOG.md): release history and breaking changes by version.
- [Glossary](../GLOSSARY.md): one definition per term across the editor, bridge, transactions, artboards, Live Preview and MCP server.

## Architecture and write-back references

- [Architecture & WebSocket protocol](../skills/glide/references/architecture.md): end-to-end edit loop, code-to-canvas sync, atomic transactions, component resolution and socket message catalog.
- [Framework adapters & write-back rules](../skills/glide/references/framework-adapters.md): exact support and refusal rules for JSX/TSX, Vue, Svelte, Astro and HTML.
- [Surgical Tailwind rewriting](../skills/glide/references/tailwind-rewriting.md): prefix table, responsive and state variants, theme tokens and JSX class expressions (`cn`, `clsx`, `cva`).
- [Staged edits & layout gestures](../skills/glide/references/staged-edits.md): Instant vs. Staged mode and how drag/resize writes back to source.

## Bundled AI agent skills

- [`skills/glide/SKILL.md`](../skills/glide/SKILL.md): working in a Glide project with MCP tools, `glide-components.json`, static-source conventions and refusal diagnostics.
- [`skills/glide-component-segregator/SKILL.md`](../skills/glide-component-segregator/SKILL.md): reading `glide-components.json` to locate components, root elements and CSS modules.
- [`skills/glide-setup/SKILL.md`](../skills/glide-setup/SKILL.md): installing, configuring and troubleshooting Glide in Vite, Astro and Next.js projects.

## Development, testing and governance

- [Contributor guide](../CONTRIBUTING.md): local setup, package map, docs image style, PR checklist and release workflow.
- [Repository agent guide](../AGENTS.md): commands, package layout, ground rules, `knip` rules and implementation gotchas.
- [Test suite architecture](../src/__tests__/README.md): centralized Vitest suites by domain and Chromium acceptance checks.
- [Security policy](../SECURITY.md): scope and private vulnerability reporting.
- [Third-party notices](../THIRD_PARTY_NOTICES.md): attributions for adapted open-source code.
