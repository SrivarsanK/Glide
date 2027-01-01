import type { ClientMessage, ServerMessage } from '@srivarsank/core';
import { createMutationTransport, type LocalFields, type TransportOptions } from '../mutation-transport.js';

interface EditorTransportOptions extends Omit<TransportOptions, 'send'> {
  url: string;
  token: string;
  /** Adds what a single edit takes from the inspector and the selection at the moment it is sent. */
  prepareEdit(edit: ClientMessage<'edit'>): ClientMessage<'edit'>;
  connecting(): void;
  opened(): void;
  closed(): void;
  failed(): void;
  received(message: ServerMessage): void;
}

/** The editor's connection to the Glide server. Source edits wait their turn in a queue; everything else goes straight out. */
export function createEditorTransport(options: EditorTransportOptions) {
  let socket: WebSocket | null = null;
  // The server gives a new one with every connection. With it, edits after a reconnect still count as made by this page.
  let ticket: string | undefined;
  const queue = createMutationTransport({ ...options, send: data => socket?.send(data) });
  const isOpen = () => socket?.readyState === WebSocket.OPEN;

  /** Returns false when the message was not sent: there is no connection, or the edit was refused before it left. */
  function send(message: ClientMessage & LocalFields): boolean {
    if (!isOpen()) return false;
    return queue.send(JSON.stringify(message.type === 'edit' ? options.prepareEdit(message) : message));
  }

  /** Does nothing while there is a connection. During the wait before a reconnect, it reconnects at once. */
  function connect(): void {
    if (socket && socket.readyState !== WebSocket.CLOSED) return;
    options.connecting();
    socket = new WebSocket(options.url);
    socket.addEventListener('open', () => {
      send({ type: 'hello', token: options.token, ticket });
      options.opened();
    });
    socket.addEventListener('close', () => {
      queue.disconnected();
      options.closed();
      setTimeout(connect, 2000);
    });
    socket.addEventListener('error', () => options.failed());
    socket.addEventListener('message', event => {
      try {
        const message: ServerMessage = JSON.parse(event.data);
        if (message.type === 'authenticated') {
          ({ ticket } = message);
          queue.connected();
        }
        options.received(message);
      } catch (error) {
        console.error('[Glide] WS parse error:', error);
      }
    });
  }

  return { connect, send, isOpen, accept: queue.accept, pending: queue.pending };
}
