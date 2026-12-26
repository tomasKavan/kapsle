import { WebSocket, type RawData } from 'ws';

import type { WireConnection } from './wire-connection.js';

/** RFC 6455 §5.5: a control frame holds 125 bytes, 2 of them the close code. */
const MAX_REASON_BYTES = 123;

function text(data: RawData): string {
  if (Array.isArray(data)) return Buffer.concat(data).toString('utf8');
  return (data instanceof ArrayBuffer ? Buffer.from(data) : data).toString('utf8');
}

/** `ws` throws on a longer close reason. */
function shortened(reason: string): string {
  let short = reason;
  while (Buffer.byteLength(short) > MAX_REASON_BYTES) short = short.slice(0, -1);
  return short;
}

/** A WebSocket as the session protocol sees it; a binary frame closes it with 1003 (33 §2). */
export function socketConnection(socket: WebSocket): WireConnection {
  const drained: (() => void)[] = [];
  /** Runs once a frame has left the process, or could not. */
  const sent = (error?: Error | null): void => {
    if (error || socket.readyState !== WebSocket.OPEN || socket.bufferedAmount > 0) return;
    for (const cb of drained) cb();
  };
  return {
    send(frame) {
      socket.send(frame, sent);
    },
    bufferedBytes: () => socket.bufferedAmount,
    onDrain(cb) {
      drained.push(cb);
    },
    onFrame(cb) {
      socket.on('message', (data, isBinary) => {
        // frames still arrive while the close handshake runs
        if (socket.readyState !== WebSocket.OPEN) return;
        if (isBinary) socket.close(1003);
        else cb(text(data));
      });
    },
    onClose(cb) {
      socket.on('close', (code, reason) => {
        cb(code, reason.toString('utf8'));
      });
    },
    close(code, reason) {
      socket.close(code, reason === undefined ? undefined : shortened(reason));
    },
  };
}
