import { describe, expect, it } from 'vitest';

import { address, extendTail, parseAddress, tail, type Address } from './address.js';
import { driverId } from './driver-id.js';

function isAddress(value: string): value is Address {
  return value.includes(':');
}

/** An address as it arrives from outside, not built by `address()`. */
function received(value: string): Address {
  if (!isAddress(value)) throw new Error(`not an address: ${value}`);
  return value;
}

describe('[05 §13] address parsing', () => {
  it('[05 §13] splits driverId:tail', () => {
    expect(parseAddress(received('PLC:2.unipi.di.01'))).toEqual({
      driverId: 'PLC',
      tail: '2.unipi.di.01',
    });
  });

  it('[05 §13] splits at the first colon only, the tail is opaque', () => {
    expect(parseAddress(received('bus:a:b::c'))).toEqual({ driverId: 'bus', tail: 'a:b::c' });
  });

  it.each(['$introspect', '$subscriptions', '$health', '$refs', '$getCallProgress.c-1'])(
    '[05 §13] the reserved tail %s splits like any other',
    (reserved) => {
      expect(parseAddress(received(`PLC:${reserved}`))).toEqual({
        driverId: 'PLC',
        tail: reserved,
      });
    },
  );

  it.each([['DI'], ['DI', '01', 'debounce'], ['a:b', 'c'], ['$health']])(
    '[05 §13] parseAddress inverts address (tail %s…)',
    (...segments) => {
      const id = driverId('PLC');
      const rest = tail(...segments);

      expect(parseAddress(address(id, rest))).toEqual({ driverId: id, tail: rest });
    },
  );
});

describe('[05 §2] building tails and addresses', () => {
  it('[05 §2] tail() joins segments with a dot', () => {
    expect(tail('2', 'unipi', 'di', '01')).toBe('2.unipi.di.01');
    expect(tail('DI')).toBe('DI');
  });

  it('[05 §2] extendTail() appends segments to a base tail', () => {
    expect(extendTail(tail('DI', '01'), 'debounce')).toBe('DI.01.debounce');
    expect(extendTail(tail('DI'), '01', 'debounce')).toBe('DI.01.debounce');
  });

  it('[05 §2] address() inserts the colon', () => {
    expect(address(driverId('PLC'), tail('2', 'unipi', 'di', '01'))).toBe('PLC:2.unipi.di.01');
  });
});

describe('[05 §3] case', () => {
  it('[05 §3] driverId and tail keep their case', () => {
    expect(address(driverId('Plc'), tail('Di', 'aB'))).toBe('Plc:Di.aB');
    expect(parseAddress(received('Plc:Di.aB'))).toEqual({ driverId: 'Plc', tail: 'Di.aB' });
  });

  it('[05 §3] addresses that differ only in case are different', () => {
    expect(address(driverId('PLC'), tail('DI'))).not.toBe(address(driverId('plc'), tail('DI')));
    expect(address(driverId('PLC'), tail('DI'))).not.toBe(address(driverId('PLC'), tail('di')));
  });
});
