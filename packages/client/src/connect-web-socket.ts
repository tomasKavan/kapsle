import type { ClientSocket } from './client-socket.js';

// The part of the platform's `WebSocket` used here: the package compiles without DOM and Node types.
declare const WebSocket: new (url: string) => {
  send(data: string): void;
  close(code?: number, reason?: string): void;
  addEventListener(type: 'open', cb: () => void): void;
  addEventListener(type: 'message', cb: (e: { readonly data: unknown }) => void): void;
  addEventListener(type: 'close', cb: (e: { readonly code: number }) => void): void;
};

/** The default `connect`: the global `WebSocket` of a browser or of Node. Not exported. */
export function connectWebSocket(url: string): ClientSocket {
  const socket = new WebSocket(url);
  return {
    send: (frame) => {
      socket.send(frame);
    },
    close: (code, reason) => {
      socket.close(code, reason);
    },
    onOpen: (cb) => {
      socket.addEventListener('open', cb);
    },
    onFrame: (cb) => {
      socket.addEventListener('message', ({ data }) => {
        // The wire is JSON text (33 §3); a binary frame is not a message.
        if (typeof data === 'string') cb(data);
      });
    },
    onClose: (cb) => {
      socket.addEventListener('close', ({ code }) => {
        cb(code);
      });
    },
  };
}
