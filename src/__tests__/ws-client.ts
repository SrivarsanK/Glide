import WebSocket, { type ClientOptions } from 'ws';

/** With the `ticket` of an earlier connection, this one goes on as the same tab. */
export async function connectLocal(port: number, ticket?: string, options?: ClientOptions): Promise<WebSocket & { ticket: string }> {
  const origin = `http://127.0.0.1:${port}`;
  // Tests restart servers on the same port. Do not reuse a socket from the
  // previous server instance through fetch's global keep-alive pool.
  const html = await (await fetch(origin, { headers: { Connection: 'close' } })).text();
  const bootRaw = html.match(/<script id="__glide_boot__" type="application\/json">([\s\S]*?)<\/script>/)?.[1];
  const token = bootRaw ? (JSON.parse(bootRaw).sessionToken as string | undefined) : undefined;
  if (!token) throw new Error('The editor shell has no session token.');
  const ws = new WebSocket(`ws://127.0.0.1:${port}`, { origin, ...options });
  await new Promise<void>((resolve, reject) => { ws.once('open', resolve); ws.once('error', reject); });
  const reply = new Promise<string>((resolve, reject) => ws.once('message', data => {
    const message = JSON.parse(String(data));
    if (message.type === 'authenticated') resolve(message.ticket);
    else reject(new Error('Session authentication failed.'));
  }));
  ws.send(JSON.stringify({ type: 'hello', token, ticket }));
  return Object.assign(ws, { ticket: await reply });
}
