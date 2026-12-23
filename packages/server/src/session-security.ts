import type { IncomingMessage } from 'node:http';

export interface RemoteAccess {
  bindAddress?: string;
  allowedHosts?: string[];
  allowedOrigins?: string[];
}

export function trustedRequest(req: IncomingMessage, port: number, remote?: RemoteAccess): boolean {
  const host = req.headers.host;
  const hosts = remote?.allowedHosts ?? [`localhost:${port}`, `127.0.0.1:${port}`, `[::1]:${port}`];
  if (!host || !hosts.includes(host.toLowerCase())) return false;
  const origin = req.headers.origin;
  if (origin === undefined) return true;
  // A dev server running over TLS (Vite `server.https`) reports an https origin.
  const scheme = (req.socket as { encrypted?: boolean } | undefined)?.encrypted ? 'https' : 'http';
  return (remote?.allowedOrigins ?? [`${scheme}://${host}`]).includes(origin);
}
