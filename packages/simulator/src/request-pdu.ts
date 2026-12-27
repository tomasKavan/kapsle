import { z } from 'zod';

import type { Space, UnitSpace } from './unit-map.js';

/** What a request PDU asks for. A coil value is 0 or 1. */
export type Request =
  | {
      readonly kind: 'read';
      readonly space: UnitSpace;
      readonly address: number;
      readonly count: number;
    }
  | {
      readonly kind: 'write';
      readonly space: Exclude<Space, 'input'>;
      readonly address: number;
      readonly values: readonly number[];
    };

// Function codes and quantity limits: Modbus application protocol V1.1b3, §6.
const SPACES = new Map<number, UnitSpace>([
  [1, 'coil'],
  [2, 'discrete'],
  [3, 'holding'],
  [4, 'input'],
  [5, 'coil'],
  [6, 'holding'],
  [15, 'coil'],
  [16, 'holding'],
]);

/** `undefined`: a function code the slave does not serve. */
export const spaceOf = (fn: number): UnitSpace | undefined => SPACES.get(fn);

const WRITES: ReadonlySet<number> = new Set([5, 6, 15, 16]);

export const isWrite = (fn: number): boolean => WRITES.has(fn);

// Function code, address, and a quantity or a value.
const HEAD_BYTES = 5;

const address = z.number();
const none = z.instanceof(Uint8Array).refine((rest) => rest.length === 0);
/** The byte count and the data of a multiple write. */
const counted = z.instanceof(Uint8Array);
const fits = (rest: Uint8Array, bytes: number): boolean =>
  rest[0] === bytes && rest.length === bytes + 1;

const schema = z.discriminatedUnion('fn', [
  z.object({ fn: z.literal([1, 2]), address, second: z.number().min(1).max(2000), rest: none }),
  z.object({ fn: z.literal([3, 4]), address, second: z.number().min(1).max(125), rest: none }),
  z.object({ fn: z.literal(5), address, second: z.literal([0x0000, 0xff00]), rest: none }),
  z.object({ fn: z.literal(6), address, second: z.number(), rest: none }),
  z
    .object({ fn: z.literal(15), address, second: z.number().min(1).max(1968), rest: counted })
    .refine(({ second, rest }) => fits(rest, Math.ceil(second / 8))),
  z
    .object({ fn: z.literal(16), address, second: z.number().min(1).max(123), rest: counted })
    .refine(({ second, rest }) => fits(rest, second * 2)),
]);

/** `undefined`: a length, quantity, byte count or value the function code does not allow. */
export function decodeRequest(pdu: Uint8Array): Request | undefined {
  if (pdu.length < HEAD_BYTES) return undefined;
  const view = new DataView(pdu.buffer, pdu.byteOffset, pdu.length);
  const parsed = schema.safeParse({
    fn: view.getUint8(0),
    address: view.getUint16(1),
    second: view.getUint16(3),
    rest: pdu.subarray(HEAD_BYTES),
  });
  if (!parsed.success) return undefined;

  const { data } = parsed;
  switch (data.fn) {
    case 1:
    case 2: {
      const space = data.fn === 1 ? 'coil' : 'discrete';
      return { kind: 'read', space, address: data.address, count: data.second };
    }
    case 3:
    case 4: {
      const space = data.fn === 3 ? 'holding' : 'input';
      return { kind: 'read', space, address: data.address, count: data.second };
    }
    case 5:
      return {
        kind: 'write',
        space: 'coil',
        address: data.address,
        values: [data.second === 0 ? 0 : 1],
      };
    case 6:
      return { kind: 'write', space: 'holding', address: data.address, values: [data.second] };
    case 15: {
      // The first coil is the lowest bit of the first data byte.
      const values = Array.from(
        { length: data.second },
        (_, index) => (view.getUint8(HEAD_BYTES + 1 + (index >> 3)) >> (index & 7)) & 1,
      );
      return { kind: 'write', space: 'coil', address: data.address, values };
    }
    case 16: {
      const values = Array.from({ length: data.second }, (_, index) =>
        view.getUint16(HEAD_BYTES + 1 + index * 2),
      );
      return { kind: 'write', space: 'holding', address: data.address, values };
    }
  }
}
