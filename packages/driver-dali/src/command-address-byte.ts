import { checkInteger } from './check-integer.js';
import type { DaliAddress } from './frame-model.js';

/**
 * The address byte in command form (IEC 62386-102): `0AAAAAA1` short, `100GGGG1` group,
 * `11111111` broadcast. DAPC form has the lowest bit 0. Throws on an address out of range.
 */
export function commandAddressByte(t: DaliAddress): number {
  switch (t.kind) {
    case 'short':
      return (checkInteger('short address', t.address, 0, 63) << 1) | 0x01;
    case 'group':
      return 0x81 | (checkInteger('group address', t.group, 0, 15) << 1);
    case 'broadcast':
      return 0xff;
  }
}
