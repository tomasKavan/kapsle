import { issueMessage, type IssueMessageRequest } from '@kapsle/module-sdk';

import { deepFreeze } from './deep-freeze.js';
import { ENCODING_SIZE } from './encoding-size.js';
import type { Encoding } from './encoding.js';
import type { Loaded } from './loaded.js';
import type { ResolvedAddress } from './resolved-address.js';

/** The lowest and highest wire value of each number encoding (38 §3.4). */
const RANGES: Readonly<Record<Exclude<Encoding, 'bool'>, readonly [number, number]>> = {
  uint8: [0, 0xff],
  uint16: [0, 0xffff],
  int16: [-0x8000, 0x7fff],
  uint32: [0, 0xffff_ffff],
  // The largest finite IEEE 754 single.
  float32: [-3.4028234663852886e38, 3.4028234663852886e38],
};

/**
 * The words to write `value` to `address` (38 §3.4, §3.5).
 * A `bool` in a register needs `current`, the register as it is: the other bits are kept.
 */
export function encode(
  address: ResolvedAddress,
  value: number | boolean,
  current?: number,
): Loaded<readonly number[]> {
  const { encoding, scale, bitOffset } = address;

  if (encoding === 'bool') {
    if (typeof value !== 'boolean') return failed({ code: 'type' });
    // A coil: only a bool in a register has a bit.
    if (bitOffset === undefined) return written([Number(value)]);
    if (current === undefined) return failed({ code: 'required' });
    const mask = 1 << bitOffset;
    return written([value ? current | mask : current & ~mask]);
  }

  if (typeof value !== 'number') return failed({ code: 'type' });
  const scaled = value / scale;
  const wire = encoding === 'float32' ? scaled : Math.round(scaled);
  if (Number.isNaN(wire)) return failed({ code: 'type' });
  const [min, max] = RANGES[encoding];
  if (wire < min) return failed({ code: 'min', limit: min * scale });
  if (wire > max) return failed({ code: 'max', limit: max * scale });

  // Little-endian, so that the first register holds the low 16 bits (38 §3.4).
  const view = new DataView(new ArrayBuffer(4));
  // A negative int16 wraps to two's complement in the low word.
  if (encoding === 'float32') view.setFloat32(0, wire, true);
  else view.setUint32(0, wire, true);
  return written(
    Array.from({ length: ENCODING_SIZE[encoding] }, (_, i) => view.getUint16(i * 2, true)),
  );
}

function written(words: readonly number[]): Loaded<readonly number[]> {
  return deepFreeze({ ok: true, value: words });
}

function failed(request: IssueMessageRequest): Loaded<readonly number[]> {
  return deepFreeze({
    ok: false,
    issues: [{ path: [], code: request.code, message: issueMessage(request) }],
  });
}
