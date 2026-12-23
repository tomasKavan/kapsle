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

/** One frame: the length of the body in bytes (uint32, big-endian), then the body as UTF-8 JSON. */
export function encodeFrame(message: LinkHello | LinkEnvelope): Uint8Array {
  throw new Error('NotImplemented', { cause: message });
}

/** A decoder for one connection. */
export function createFrameDecoder(): FrameDecoder {
  throw new Error('NotImplemented');
}
