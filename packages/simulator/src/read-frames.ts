import type { Accept, Connection } from './line.js';

/** Takes one whole request frame; `send` answers where the frame came from. */
export type Receive = (frame: Uint8Array, send: Connection['send']) => void;

/**
 * Cuts each client's bytes into frames. `lengthOf` gives the length of the frame at the start,
 * `none` when no frame starts there, or `undefined` when more bytes are needed to tell.
 */
export function readFrames(
  lengthOf: (unread: Buffer) => number | 'none' | undefined,
  receive: Receive,
): Accept {
  return (connection) => {
    const send: Connection['send'] = (bytes) => {
      connection.send(bytes);
    };
    let unread = Buffer.alloc(0);
    return (chunk) => {
      unread = Buffer.concat([unread, chunk]);
      // A frame may drop the line: nothing after it is read.
      while (!connection.gone) {
        const length = lengthOf(unread);
        if (length === 'none') {
          unread = unread.subarray(1);
          continue;
        }
        if (length === undefined || unread.length < length) break;
        const frame = unread.subarray(0, length);
        unread = unread.subarray(length);
        receive(frame, send);
      }
    };
  };
}
