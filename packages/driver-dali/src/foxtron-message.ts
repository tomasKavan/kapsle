// The messages of the Foxtron ASCII protocol v1.7: SOH, data and checksum in ASCII hex, ETB (18 §6).
import type { DaliAnswer } from './frame-model.js';

const SOH = 0x01;
const ETB = 0x17;
/** 4-26 characters of data and 2 of checksum (protocol v1.7 §1). */
const MAX_CHARACTERS = 28;

/** A received message that the controller acts on. */
export type FoxtronMessage =
  /** Types 3, 4, 13 and 14; `own` is true for 13 and 14. `dali` holds the bytes of the frame. */
  | {
      readonly kind: 'bus';
      readonly own: boolean;
      readonly dali: readonly number[];
      readonly backward?: DaliAnswer;
    }
  /** Types 3, 4, 13 and 14 with bit length 0: the frame on the bus was unreadable. */
  | { readonly kind: 'unreadable'; readonly own: boolean }
  /** Type 5. */
  | { readonly kind: 'event'; readonly code: number }
  /** Type 7, item 3: the state of the bus power. */
  | { readonly kind: 'power'; readonly code: number };

const hex = (byte: number): string => byte.toString(16).toUpperCase().padStart(2, '0');

/** One's complement of the sum of the data bytes, mod 256 (protocol v1.7 §2). */
const checksum = (data: readonly number[]): number =>
  0xff - (data.reduce((sum, byte) => sum + byte, 0) % 0x100);

/** The bytes of one message on the line. */
export function encodeMessage(data: readonly number[]): Uint8Array {
  const text = [...data, checksum(data)].map(hex).join('');
  return Uint8Array.from([SOH, ...new TextEncoder().encode(text), ETB]);
}

function answerOf(rest: readonly number[]): DaliAnswer | undefined {
  const [bits, value] = rest;
  if (bits === 0 && rest.length === 1) return { garbled: true };
  if (bits === 8 && value !== undefined && rest.length === 2) return { garbled: false, value };
  return undefined;
}

function busMessage(type: number, rest: readonly number[]): FoxtronMessage | undefined {
  const own = type === 0x0d || type === 0x0e;
  const [bits, ...bytes] = rest;
  if (bits === undefined) return undefined;
  if (bits === 0) return { kind: 'unreadable', own };
  const length = Math.ceil(bits / 8);
  if (bytes.length < length) return undefined;
  const dali = bytes.slice(0, length);
  const after = bytes.slice(length);
  if (type === 0x04 || type === 0x0e) {
    return after.length === 0 ? { kind: 'bus', own, dali } : undefined;
  }
  const backward = answerOf(after);
  return backward && { kind: 'bus', own, dali, backward };
}

/** Message `5` has codes 0-6 (protocol v1.7 §4.11). */
function eventMessage(rest: readonly number[]): FoxtronMessage | undefined {
  const [code] = rest;
  return rest.length === 1 && code !== undefined && code <= 6 ? { kind: 'event', code } : undefined;
}

/** Message `7` of item 3, the bus power, has values 0-3 (protocol v1.7 §6). */
function powerMessage(rest: readonly number[]): FoxtronMessage | undefined {
  const [item, high, code] = rest;
  return rest.length === 3 && item === 3 && high === 0 && code !== undefined && code <= 3
    ? { kind: 'power', code }
    : undefined;
}

/** The characters between SOH and ETB; `undefined` for a broken or an unused message. */
function decodeMessage(text: string): FoxtronMessage | undefined {
  if (!/^(?:[0-9A-F]{2}){2,}$/.test(text)) return undefined;
  const bytes = (text.match(/../g) ?? []).map((pair) => Number.parseInt(pair, 16));
  const data = bytes.slice(0, -1);
  if (bytes.at(-1) !== checksum(data)) return undefined;
  const [type, ...rest] = data;
  switch (type) {
    case 0x03:
    case 0x04:
    case 0x0d:
    case 0x0e:
      return busMessage(type, rest);
    case 0x05:
      return eventMessage(rest);
    case 0x07:
      return powerMessage(rest);
    case undefined:
    default:
      return undefined;
  }
}

/** Reads the messages out of the chunks of a line; what is broken is dropped. */
export class FoxtronReader {
  /** The characters since the last SOH; absent while outside a message. */
  #text: string | undefined;

  read(chunk: Uint8Array): FoxtronMessage[] {
    const messages: FoxtronMessage[] = [];
    for (const byte of chunk) {
      if (byte === SOH) {
        this.#text = '';
      } else if (byte === ETB) {
        const message = this.#text === undefined ? undefined : decodeMessage(this.#text);
        if (message !== undefined) messages.push(message);
        this.#text = undefined;
      } else if (this.#text !== undefined) {
        this.#text =
          this.#text.length < MAX_CHARACTERS ? this.#text + String.fromCharCode(byte) : undefined;
      }
    }
    return messages;
  }
}
