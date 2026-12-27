<p align="center">
  <a href="../../README.md"><b>README</b></a>
  &nbsp;·&nbsp;
  <a href="../README.md"><b>Docs index</b></a>
  &nbsp;·&nbsp;
  <a href="../INSTALL.md"><b>Install guide</b></a>
  &nbsp;·&nbsp;
  <a href="#how-access-is-checked"><b>How access is checked</b></a>
  &nbsp;·&nbsp;
  <a href="#docker-and-devcontainers"><b>Docker</b></a>
  &nbsp;·&nbsp;
  <a href="#wsl2-and-lan"><b>WSL2 and LAN</b></a>
  &nbsp;·&nbsp;
  <a href="#local-https"><b>Local HTTPS</b></a>
  &nbsp;·&nbsp;
  <a href="#troubleshooting"><b>Troubleshooting</b></a>
</p>

<p align="center">
  <img src="../../.github/assets/docs/divider.svg" alt="" width="100%">
</p>

Glide runs next to your dev server. By default it accepts requests only from the same machine, using `localhost`, `127.0.0.1` and `[::1]`. When your app runs in a container, inside WSL2, or on another device on your network, the browser reaches Glide through an address that default check does not allow. This guide shows how to allow that address safely.

## How access is checked

Every request to the Glide editor and its server must pass two checks:

1. **Host header.** The `Host` header must be in `allowedHosts`. The default list is `localhost:<port>`, `127.0.0.1:<port>` and `[::1]:<port>`.
2. **Origin header.** If the browser sends an `Origin` header, it must be in `allowedOrigins`. The default is the request's own scheme and host, so `http://` or `https://` plus the `Host` value.

A request is refused with `403 Request origin or host is not allowed.` if either check fails. Passing one check does not make up for failing the other.

The MCP endpoint `/__glide/mcp` is the exception. It does not use these checks: it rejects any request with an `Origin` header and requires the MCP bearer token instead. `allowedHosts` does not restrict it.

By default, the editor is served on `127.0.0.1` (or `[::1]`) and your app preview on `localhost`. Those two origins are different, so app scripts cannot run inside the editor's origin and read its session token. This is the loopback origin isolation.

> [!WARNING]
> Configuring `remoteAccess` disables the default `127.0.0.1` / `localhost` cross-origin isolation between the editor and the app preview. Only allow hosts and origins you trust. See the [security policy](../../SECURITY.md) for the trust boundary.

Keep the list as small as possible. List only the exact host and port your browser types, and the matching origin.

## Config keys

All three keys sit under `remoteAccess` in `glide.config.json` (or `glide.config.ts` and the other supported extensions):

| Key | Default | What it controls |
| --- | --- | --- |
| `bindAddress` | `127.0.0.1` | The address Glide's own server listens on in standalone mode (`npx @srivarsank/glide`, port `7777` by default). |
| `allowedHosts` | `localhost:<port>`, `127.0.0.1:<port>`, `[::1]:<port>` | Exact `Host` header values that are accepted. Replaces the default list when set. |
| `allowedOrigins` | `<scheme>://<host>` of the request | Exact `Origin` header values that are accepted. Replaces the default when set. |

`bindAddress` only affects standalone mode. When Glide runs inside your Vite dev server through the Vite plugin, the dev server decides where it listens. Set `server.host` in `vite.config.*` for that case.

Values are matched exactly, including the port. `dev.internal:5173` does not allow `dev.internal`.

## Docker and devcontainers

Your dev server must listen on all interfaces inside the container, and the port must be published to the host.

`vite.config.ts`:

```ts
export default defineConfig({
  server: {
    host: '0.0.0.0',
    port: 5173,
  },
  plugins: [/* your Glide plugin setup */],
});
```

You do not need a `remoteAccess` block for this. `localhost:5173` and `127.0.0.1:5173` are allowed by default, and adding `remoteAccess` turns off the loopback origin isolation described above.

Publish the port to the host's loopback address only, so it stays on your own machine: `docker run -p 127.0.0.1:5173:5173 ...`. In a devcontainer, add `"forwardPorts": [5173]` to `devcontainer.json`. Then open the printed `Glide:` URL in your host browser.

## WSL2 and LAN

Use the address your browser types. For the same machine under WSL2, that is usually `localhost`. For another device on your network, use the machine's LAN address (for example `192.168.1.20`) and the dev server port. Glide is served under `/__glide/`, so open `http://192.168.1.20:5173/__glide/` in the other device's browser. The address `http://192.168.1.20:5173` opens your app, not Glide. The printed local URL uses `localhost`, which refers to the remote device when opened there, so replace it with the LAN address.

> [!CAUTION]
> Only open a LAN address on a network you trust. The host and origin lists check the address a request uses, but they do not identify who is connecting. Use network-level access controls, such as a firewall or a private network, for any LAN example in this guide.

`vite.config.ts`:

```ts
export default defineConfig({
  server: { host: '0.0.0.0', port: 5173 },
});
```

`glide.config.json` for a LAN device that opens `http://192.168.1.20:5173`:

```json
{
  "remoteAccess": {
    "allowedHosts": ["192.168.1.20:5173"],
    "allowedOrigins": ["http://192.168.1.20:5173"]
  }
}
```

If you use standalone mode, set `bindAddress` as well so Glide's own server listens on the LAN interface. In standalone mode the editor is served at the root path, so open `http://192.168.1.20:7777/` rather than `/__glide/`:

```json
{
  "remoteAccess": {
    "bindAddress": "0.0.0.0",
    "allowedHosts": ["192.168.1.20:7777"],
    "allowedOrigins": ["http://192.168.1.20:7777"]
  }
}
```

WSL2 note: Windows can reach ports bound inside WSL2 through `localhost` in most setups. If it does not, use the WSL2 IP address (`hostname -I`) in the `allowedHosts` and `allowedOrigins` values, and check that your Windows firewall allows the port.

## Local HTTPS

If your dev server uses HTTPS (Vite `server.https`), the browser sends an `https://` origin. Add that origin to `allowedOrigins`:

```json
{
  "remoteAccess": {
    "allowedHosts": ["dev.internal:5173"],
    "allowedOrigins": ["https://dev.internal:5173"]
  }
}
```

For `glide mcp`, Node must trust your local development certificate authority. Set `NODE_EXTRA_CA_CERTS` to the CA file's path before the agent starts, then restart the client so its child process inherits the setting. `glide mcp` connects by IP address (usually `127.0.0.1`), so the certificate must also cover that address in its subject alternative names, as well as `dev.internal`. Trusting the CA alone is not enough. See [MCP workflows](mcp-workflows.md) for the MCP setup steps.

## Troubleshooting

| Symptom | Likely cause | Fix |
| --- | --- | --- |
| `403 Request origin or host is not allowed.` | The `Host` header is not in `allowedHosts`, or the browser's `Origin` is not in `allowedOrigins`. | Add the exact host and port from the address bar to `allowedHosts`, and the exact origin (scheme, host, port) to `allowedOrigins`. Restart Glide after editing the config. |
| Editor shows `Disconnected` | The editor opened on an address that is not allowed, or the server is not reachable from the browser. If `allowedHosts` lists only a LAN address (as in the LAN example), the printed `localhost` URL returns `403` on the host machine too, not only on remote devices. | Open an address listed in `allowedHosts`, on this machine or on another device. The `Glide:` URL printed in the terminal uses `localhost`, which is not valid on another device, so open the LAN address instead (for example `http://192.168.1.20:5173/__glide/`). Check that the port is published or forwarded, and that `server.host` is `0.0.0.0`. |
| MCP request fails with `403` | A request carrying an `Origin` header reached `POST /__glide/mcp`. MCP clients must not send `Origin`. | Use the MCP client from `glide mcp` (not a browser), and keep the agent connected to the loopback address in the run file. |
| MCP request fails with `HTTP 401` | The bearer token is stale, or the client sends no token. | If the token is stale, restart Glide, then the agent. If the client sends no token, use `glide mcp` or check the client's authorization configuration. See [MCP workflows](mcp-workflows.md). |

<p align="center">
  <img src="../../.github/assets/docs/divider.svg" alt="" width="100%">
</p>
