import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { createEditorTransport } from '../../packages/overlay/src/editor/transport.js';
import { createSourceMapping } from '../../packages/overlay/src/source-mapping.js';

/** The server's end of the editor's socket. */
class FakeSocket extends EventTarget {
  static OPEN = 1;
  static CLOSED = 3;
  static all: FakeSocket[] = [];
  readyState = 0;
  sent: any[] = []; // any: each message has its own shape
  constructor(readonly url: string) { super(); FakeSocket.all.push(this); }
  send(data: string) { this.sent.push(JSON.parse(data)); }
  open() { this.readyState = 1; this.dispatchEvent(new Event('open')); }
  drop() { this.readyState = 3; this.dispatchEvent(new Event('close')); }
  receive(data: string | object) {
    this.dispatchEvent(new MessageEvent('message', { data: typeof data === 'string' ? data : JSON.stringify(data) }));
  }
}

const edit = (value: string) =>
  ({ type: 'edit' as const, file: 'App.tsx', line: 1, column: 5, change: { type: 'text', value } });

function connected() {
  const received: string[] = [];
  let id = 0;
  const transport = createEditorTransport({
    url: 'ws://localhost/ws', token: 'secret', mapping: createSourceMapping(), id: () => `tx-${++id}`,
    digest: () => 'before', currentFile: () => 'App.tsx', error: message => { throw new Error(message); },
    prepareEdit: message => ({ ...message, expectedDigest: 'proved' }),
    connecting() {}, opened() {}, closed() {}, failed() {},
    received: message => received.push(message.type),
  });
  transport.connect();
  return { transport, received, socket: FakeSocket.all[0] };
}

beforeEach(() => { vi.useFakeTimers(); vi.stubGlobal('WebSocket', FakeSocket); FakeSocket.all = []; });
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

test('an edit waits for the server to accept the session, and other requests do not', () => {
  const { transport, socket, received } = connected();
  expect(transport.send(edit('early'))).toBe(false);
  socket.open();
  expect(transport.send(edit('new'))).toBe(true);
  expect(transport.send({ type: 'list-routes' })).toBe(true);
  expect(socket.sent).toEqual([{ type: 'hello', token: 'secret', editor: expect.any(String) }, { type: 'list-routes' }]);

  socket.receive({ type: 'authenticated' });
  expect(received).toEqual(['authenticated']);
  expect(socket.sent.slice(2)).toMatchObject([{ type: 'batch-edit', edits: [{ expectedDigest: 'proved', change: { value: 'new' } }] }]);
});

test('an edit in flight when the connection drops is sent again, unchanged, on the next one', () => {
  const { transport, socket } = connected();
  socket.open();
  socket.receive({ type: 'authenticated' });
  transport.send(edit('new'));
  const [hello, inFlight] = socket.sent;

  socket.drop();
  expect(transport.isOpen()).toBe(false);
  expect(transport.send({ type: 'list-routes' })).toBe(false);
  vi.advanceTimersByTime(2000);

  const next = FakeSocket.all[1];
  next.open();
  next.receive({ type: 'authenticated' });
  expect(next.sent).toEqual([hello, inFlight]);
});

test('after a reconnect an edit waits for the session again', () => {
  const { transport, socket } = connected();
  socket.open();
  socket.receive({ type: 'authenticated' });
  socket.drop();
  vi.advanceTimersByTime(2000);
  const next = FakeSocket.all[1];
  next.open();
  transport.send(edit('new'));
  expect(next.sent).toEqual([socket.sent[0]]);
  next.receive({ type: 'authenticated' });
  expect(next.sent[1]).toMatchObject({ type: 'batch-edit', edits: [{ change: { value: 'new' } }] });
});

test('no page can guess the name of another one, which would let it save over that page as if it were its own', () => {
  vi.spyOn(Math, 'random').mockReturnValue(0.5);
  const names = [0, 1].map(index => {
    connected();
    FakeSocket.all[index].open();
    return FakeSocket.all[index].sent[0].editor;
  });
  expect(new Set(names).size).toBe(2);
  // The server gives a longer name up for one of its own, and the page would then be another one after a reconnect.
  for (const name of names) expect(name).toMatch(/^[\da-z-]{20,64}$/);
});

test('a message that is not JSON does not stop the ones after it', () => {
  const logged = vi.spyOn(console, 'error').mockImplementation(() => {});
  const { socket, received } = connected();
  socket.open();
  socket.receive('{');
  socket.receive({ type: 'routes', routes: [] });
  expect(logged).toHaveBeenCalledOnce();
  expect(received).toEqual(['routes']);
});

test('asking to connect again keeps to one connection', () => {
  const { transport, socket } = connected();
  transport.connect();
  socket.open();
  transport.connect();
  socket.readyState = 2; // closing
  transport.connect();
  expect(FakeSocket.all).toHaveLength(1);

  // Asked for during the wait before a reconnect, it connects at once, and the end of the wait changes nothing.
  socket.drop();
  transport.connect();
  expect(FakeSocket.all).toHaveLength(2);
  vi.advanceTimersByTime(2000);
  expect(FakeSocket.all).toHaveLength(2);
});
