import type { LinkEnvelope } from './link-envelope.js';
import type { LinkHello } from './link-hello.js';

/** The frames completed by one chunk. Not `ok`: a body after `values` is not JSON. */
export interface DecodedFrames {
  readonly ok: boolean;
  /** Parsed JSON, in order. Not yet checked to be a hello or an envelope. */
  readonly values: readonly unknown[];
}

/** Puts the byte stream of one connection back into frames. */
export interface FrameDecoder {
  push(chunk: Uint8Array): DecodedFrames;
}

// The length prefix of a frame is a uint32 (05 §11).
const PREFIX_BYTES = 4;

/** One frame: the length of the body in bytes (uint32, big-endian), then the body as UTF-8 JSON. */
export function encodeFrame(message: LinkHello | LinkEnvelope): Uint8Array {
  const body = Buffer.from(JSON.stringify(message), 'utf8');
  const frame = Buffer.allocUnsafe(PREFIX_BYTES + body.length);
  frame.writeUInt32BE(body.length, 0);
  body.copy(frame, PREFIX_BYTES);
  return frame;
}

/** A decoder for one connection. */
export function createFrameDecoder(): FrameDecoder {
  // Chunks are joined only once a whole prefix or body is there.
  const chunks: Uint8Array[] = [];
  let buffered = 0;
  let bodyLength: number | undefined;

  /** The next `length` bytes; the caller has checked that they are buffered. */
  const take = (length: number): Buffer => {
    const out = Buffer.allocUnsafe(length);
    let filled = 0;
    while (filled < length) {
      const chunk = chunks.shift();
      if (chunk === undefined) throw new Error('fewer bytes buffered than counted');
      const used = Math.min(chunk.length, length - filled);
      out.set(chunk.subarray(0, used), filled);
      if (used < chunk.length) chunks.unshift(chunk.subarray(used));
      filled += used;
    }
    buffered -= length;
    return out;
  };

  return {
    push(chunk) {
      chunks.push(chunk);
      buffered += chunk.length;
      const values: unknown[] = [];
      for (;;) {
        if (bodyLength === undefined) {
          if (buffered < PREFIX_BYTES) break;
          bodyLength = take(PREFIX_BYTES).readUInt32BE(0);
        }
        if (buffered < bodyLength) break;
        const body = take(bodyLength).toString('utf8');
        bodyLength = undefined;
        try {
          const value: unknown = JSON.parse(body);
          values.push(value);
        } catch {
          // Reported in the result: the owner of the connection drops it.
          return { ok: false, values };
        }
      }
      return { ok: true, values };
    },
  };
}

/**
 * The receiving end of one connection: hands each frame to `accept`, and calls `drop` at the first
 * one that `accept` refuses or that is not JSON.
 */
export function createFrameReceiver(
  accept: (value: unknown) => boolean,
  drop: (badJson: boolean) => void,
): (chunk: Uint8Array) => void {
  const decoder = createFrameDecoder();
  return (chunk) => {
    const { ok, values } = decoder.push(chunk);
    // `every` stops at the first refusal.
    const accepted = values.every(accept);
    // `badJson`: every value was taken, and the body after them is not JSON.
    if (!accepted || !ok) drop(accepted);
  };
}
