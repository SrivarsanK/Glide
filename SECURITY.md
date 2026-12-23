<p align="center">
  <img src=".github/assets/docs/security-model.svg" alt="Glide security and trust boundaries. Loopback isolation on 127.0.0.1 separates the editor and local server from untrusted app artboards on localhost and Live Preview iframes." width="100%">
</p>

<p align="center">
  <a href="README.md"><b>README</b></a>
  &nbsp;·&nbsp;
  <a href="#supported-versions"><b>Supported versions</b></a>
  &nbsp;·&nbsp;
  <a href="#report-a-vulnerability"><b>Report a vulnerability</b></a>
  &nbsp;·&nbsp;
  <a href="#scope"><b>Scope</b></a>
  &nbsp;·&nbsp;
  <a href="CONTRIBUTING.md"><b>Contributing</b></a>
</p>

<p align="center">
  <img src=".github/assets/docs/divider.svg" alt="" width="100%">
</p>

# Security Policy

## Supported versions

Security fixes go into the latest released version of `@srivarsank/glide`.

## Report a vulnerability

> [!CAUTION]
> **Do not open a public issue for a security problem.**
> Use GitHub's private report form: open the repository's **Security** tab and select **Report a vulnerability**.

Include:

- the Glide version and how you run it (the `glide` command, or the Vite plugin at `/__glide/`);
- the steps to reproduce the problem;
- what an attacker can read or change.

<p align="center">
  <img src=".github/assets/docs/divider.svg" alt="" width="100%">
</p>

## Scope

Glide is a local development tool that writes to your source files. Trust boundaries are enforced around loopback origin isolation, request authentication, and project-root path canonicalization.

| Category | Examples |
| --- | --- |
| **In scope** | A web page or script that can send edits to the Glide server without your action |
| **In scope** | A request that reads or writes a file outside the project folder |
| **In scope** | A way to get the editor session token from another origin |
| **Out of scope** | A problem that requires a person to run a command on your machine |
| **Out of scope** | Code in your project's own dependencies. Glide runs the project's Vue or Svelte compiler to read those files, as your dev server does, so open only projects whose dependencies you trust |

> [!NOTE]
> Local MCP clients authenticate against `POST /__glide/mcp` with a per-session bearer token written to `node_modules/.cache/glide/mcp.json` (blocked from Vite static serving; requests carrying an `Origin` header are rejected with `403`). Enabling `remoteAccess` in `glide.config.*` intentionally disables `127.0.0.1`/`localhost` cross-origin isolation and should only allow trusted hosts and origins.
