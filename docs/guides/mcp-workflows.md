# Use Glide from a coding agent

Select a button in your running app, ask your coding agent to adjust its spacing, then undo the edit in Glide. The editor and the agent share an undo history. Try this on a clean branch because the tools can write to your source files.

[![Glide with a heading selected in the canvas, Layers on the left and the inspector on the right.](../../.github/assets/docs/editor.png)](../../.github/assets/docs/editor.png)

*The blue selection label identifies the element and its source. The bottom toolbar contains Comment and AST DIFF. Click any screenshot to enlarge it.*

## Connect the project

### Fast way (one command)

If you have not set up Glide yet, run one command from your project folder to wire Glide, install missing bundled AI skills, and register the 18-tool MCP server for detected clients (detected via files or folders like `CLAUDE.md`, `.claude`, `.cursorrules`, `.cursor`, or `.vscode`, falling back to Claude Code, Cursor, and VS Code only when no supported client is detected). Existing skill directories and existing `glide` MCP entries are preserved (use `npx @srivarsank/glide install-skills` or `npx @srivarsank/glide mcp install --agent <client>` when you want to overwrite them):

```bash
npx @srivarsank/glide setup --with-ai
```

Then start Glide and reload your AI agent window:

- **Vite and Astro:** run `npm run dev` and open the printed `Glide:` URL (for example `http://localhost:5173/__glide/` or `http://localhost:4321/__glide/`).
- **Next.js:** run `npm run dev` in Terminal 1, run `npx @srivarsank/glide 3000` in Terminal 2 inside the same project folder (replace `3000` with the actual port Next.js prints if `3000` is busy), and open `http://localhost:7777`.

### Or connect one client manually

1. Follow the [installation guide](../INSTALL.md) for your framework. Start the development server with Glide enabled and keep the printed editor URL open.
2. Run the setup command for **one** client below from the application root. Check the resulting entry if you already have a server named `glide`. The installer replaces that entry in strict JSON files (for commented JSONC `.vscode/mcp.json` files, edit an existing `glide` entry manually so comments stay intact).
3. Reopen the project in the agent and review the configuration when prompted. Ask it to call `get_project_info` and report the framework and entry file **without editing anything**. Confirm that the result belongs to your app. A list of 18 tools can appear even when Glide is stopped.

To check the setup without changing anything, run `npx @srivarsank/glide mcp status` (add `--json` for machine-readable output, `--project <dir>` for another app root). It reports which agent configs (`.mcp.json`, `.cursor/mcp.json`, `.vscode/mcp.json`) contain a `glide` entry and whether a running Glide server answers, distinguishing `running`, `stale` (a leftover run file whose server does not respond) and `stopped`.

Use the [numbered editor map](../../.github/assets/docs/editor-guide.png) to find MCP Hub on the left rail (07), the inspector tabs (10) and the bottom toolbar (15).

### Claude Code

```sh
npx @srivarsank/glide mcp install --agent claude
```

Glide writes `mcpServers.glide` to `.mcp.json`. Run `claude mcp get glide` in the project. If you see **Pending approval**, Claude Code found the entry. Review the command in Claude Code and approve it only if you trust the project. Check `/mcp`, then try `get_project_info`.

### Cursor

```sh
npx @srivarsank/glide mcp install --agent cursor
```

Open the folder that contains `.cursor/mcp.json`. Look for `glide` in the editor's MCP tools, then select a canvas element and ask the agent to call `get_selection`.

### VS Code

```sh
npx @srivarsank/glide mcp install --agent vscode
```

Glide inserts `servers.glide` into `.vscode/mcp.json` (VS Code uses `servers` rather than `mcpServers`) and supports JSONC files with comments or trailing commas when adding a missing `glide` entry. If `.vscode/mcp.json` uses JSONC comments and already contains a `glide` entry, edit that entry manually so your comments stay intact. Reload the project in VS Code, confirm `glide` appears in the MCP server list, and call `get_project_info`.

### Codex CLI

```sh
codex mcp add glide -- npx -y @srivarsank/glide mcp
codex mcp list
```

On native Windows, use `codex mcp add glide -- cmd /c npx -y @srivarsank/glide mcp` for the first command. Look for `glide` with status `enabled` in the list. This confirms registration. Check `/mcp` in Codex and verify the project before making edits.

### Windsurf and other stdio clients

Open your client's MCP configuration and merge the `glide` entry into its existing `mcpServers` object. This example assumes the client starts the process in the app root.

```json
{
  "mcpServers": {
    "glide": {
      "command": "npx",
      "args": ["-y", "@srivarsank/glide", "mcp"]
    }
  }
}
```

On native Windows, use this value for `mcpServers.glide`. This is also how Glide's installer invokes npx on Windows.

```json
{
  "command": "cmd",
  "args": ["/c", "npx", "-y", "@srivarsank/glide", "mcp"]
}
```

Reload the server in Windsurf. Confirm the tool list includes `get_project_info` and call it to check the connection.

### Check the working directory and skills

User-level configurations in **Codex CLI and Windsurf** can start outside your project. Use `glide mcp --project <dir>` to specify the app root. In the Codex command, append `--project "/path/to/my app"` after `mcp`. In the JSON example, append `"--project", "/path/to/my app"` to `args` as two separate arguments. Replace the example path, reload the server and repeat `get_project_info`.

Glide has two separate installers. Choose the one that matches the task.

| Task | Command and targets |
| --- | --- |
| Register the MCP server | `npx @srivarsank/glide mcp install --agent all` supports `claude`, `cursor`, `vscode` or `all`. VS Code uses `.vscode/mcp.json` with a `servers` key. Configure Codex CLI and Windsurf manually as shown above. |
| Copy the bundled skills | `npx @srivarsank/glide install-skills --agent all` accepts `agents`, `claude` or `all`. With `all`, it writes to `.agents/skills` and `.claude/skills`. If `.cursor` exists, it also creates `.cursor/rules/glide.mdc` when missing. |

## Try a small edit

Start each session with `get_guide`. Before an edit, read the element with `get_source` and pass the returned file digest as `expectedDigest`. Glide finds elements that the user or another program moved since. If you see `CONFLICT`, `STALE_NODE` or `STALE_DIGEST`, the element itself changed or is gone, an agent moved it, or the digest is too old: find it with `get_tree` and check what changed before retrying.

### 1. Adjust the selected button

Choose **Select** (the arrow, or press **V**) and click one button. Check the blue label under the selection. Open **Code** on the right to confirm the file and line before asking for a change.

[![The read-only Code tab on the right highlights lines 32 to 34 of Hero.tsx for a selected heading.](../../.github/assets/docs/story-03-code-assets.png)](../../.github/assets/docs/story-03-code-assets.png)

*Look at Code on the right. This example highlights a heading in Hero.tsx. For the button exercise, make sure your selection points to a button.*

Note the bottom value in **Design → Spacing → Padding**. An increase of 4px takes 8px to 12px, or 10px to 14px.

> Call `get_selection`. Stop unless exactly one button is selected. Read it with `get_source` and check its computed padding with `inspect_element`. If the bottom value is unclear, stop without editing. Otherwise use `update_styles` with the current digest to increase only `paddingBottom` by 4px. Call `capture_screenshot` on the updated button and show me the result with the old and new values.

**If nothing changed, skip Undo.** It could revert an earlier edit.

If the edit succeeded, open **AST DIFF** on the bottom toolbar. In the inline example, `8px` becomes `12px`. With the default Tailwind scale, you might see `pb-2` become `pb-3`. Check that the top padding stayed the same.

[![The bottom toolbar includes the Comment bubble and AST DIFF. The WATCH AST drawer has Undo beside Copy.](../../.github/assets/docs/story-04-stage-ship.png)](../../.github/assets/docs/story-04-stage-ship.png)

*Find AST DIFF on the enlarged toolbar and Undo beside Copy in the drawer. The screenshot shows a different edit. You can leave your current write mode unchanged.*

Only click **Undo** in the drawer if the button edit is still the latest change. Reselect the button and check that the bottom padding and source match their original values.

### 2. Finish a pinned request

Choose **Comment** (the speech bubble immediately left of the smiley on the bottom toolbar, or press **C**). Click the heading itself.

Type “Change this heading to Spring collection.” Check **For the agent** and confirm the tag beside it matches the heading, then click **Post Note**. If the checkbox is missing, cancel and click directly on the element.

> Call `get_requests` and find my heading request. Stop if it is detached, changed or ambiguous. Read the target with `get_source`. If the text is a literal, use `set_text` to change it to “Spring collection”. Check the result with `capture_screenshot`. If the text is cut off, capture its parent section or omit `source` for the visible part of the page. Only call `resolve_request` with the original ID and a short note once you can see that the heading fits.

Open the green check mark on the pin to read the agent’s note. Call `get_requests` again to confirm the original request has left the open list.

### 3. Find and refactor a JSX component

Use the [component locator skill](../../skills/glide-component-segregator/SKILL.md) with `glide-components.json` to find a JSX component visible in the current preview. Choose a root that accepts children. Both `insert_markup` and `extract_component` are JSX-only.

Replace `Pricing`, `section` and `PricingBadge` in the prompt with your component, its root tag and an unused component name. For example, a `ProductCard` rooted at `article` could use `ProductCardBadge`.

> Find Pricing in `glide-components.json`. Confirm its section root with `get_tree` and `get_source`. Check the same root with `inspect_element`. Stop if the sources disagree or the root is missing from the preview. Use `insert_markup` to add a static “New arrival” badge. Read the updated tree and source. If the badge is self-contained, use `extract_component` to move it into PricingBadge. Wait for the preview to refresh, then call `get_tree` again and use the root’s current source reference with `capture_screenshot`.

Extraction can move the root to a new line. If you get `INVALID_TARGET`, check the refreshed tree and the live page before retrying the screenshot.

## When the tools appear but a call fails

- **Glide stopped.** The stdio bridge answers `initialize`, `ping` and `tools/list` with all 18 tools available for discovery. Every `tools/call` asks you to start the dev server. Start it and retry `get_project_info` in the same project.
- **Glide running, editor closed.** `get_project_info`, `get_guide`, `get_tree`, `get_source` and edit tools work. An edit can still change your files.
- **Editor open.** Only `get_selection`, `capture_screenshot`, `inspect_element`, `get_requests` and `resolve_request` require an open editor. Without one they return `NO_EDITOR`.

| Symptom | What to check |
| --- | --- |
| `NO_EDITOR` | Open the printed editor URL for this project. Select an element again before retrying a canvas tool. |
| `Glide refused the request (HTTP 401). Restart Glide, then the agent.` | The MCP request used the wrong session token. Restart Glide first, then the agent. Keep tokens out of prompts and reports. |
| `UNAUTHORIZED` in the editor | The WebSocket handshake failed. Reopen the current editor URL printed by Glide. |
| Glide appears offline after a crash | Check the project path and restart the dev server. The bridge reads `node_modules/.cache/glide/mcp.json` under that root. A stale run file can leave it in standby. |
| Node does not trust your local HTTPS certificate | Set `NODE_EXTRA_CA_CERTS` to the path of the trusted development CA certificate before launching the agent. Restart the client so its child process inherits the setting. |
