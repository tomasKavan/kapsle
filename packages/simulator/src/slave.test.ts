import { describe, expect, it } from 'vitest';

import { loadMap } from './load-map.js';
import { encodeMbap } from './mbap.js';
import { modbusAddress } from './modbus-address.js';
import { decodeRtu, encodeRtu } from './rtu.js';
import { createSlave, type SlaveOptions } from './slave.js';
import type { MapItem, RegisterSpace, UnitMap } from './unit-map.js';
import { createUnit } from './unit.js';

const bytes = (hex: string): Uint8Array =>
  Uint8Array.from(hex.split(' '), (byte) => Number.parseInt(byte, 16));

const coil = (name: string, address: number, writable = true): MapItem => ({
  kind: 'coil',
  name,
  address: modbusAddress(address),
  writable,
});

const word = (space: RegisterSpace, name: string, address: number, writable = true): MapItem => ({
  kind: 'word',
  space,
  name,
  address: modbusAddress(address),
  writable,
});

/** Coils 19–37 and 172, holding 1–2 and 107–109, input 8: the addresses of the spec examples. */
const COILS = Array.from({ length: 19 }, (_, index) => 19 + index);
const MAP: UnitMap = {
  items: [
    ...COILS.map((address) => coil(`Coil ${String(address)}`, address)),
    coil('Coil 172', 172),
    coil('RO coil', 200, false),
    coil('Pair coil', 400),
    coil('Pair RO coil', 401, false),
    ...[1, 2, 107, 108, 109].map((address) => word('holding', `H ${String(address)}`, address)),
    word('holding', 'RO word', 200, false),
    word('holding', 'Pair word', 400),
    word('holding', 'Pair RO word', 401, false),
    word('input', 'I 8', 8, false),
  ],
};

type Framing = SlaveOptions['framing'];

/** One slave with unit 1, its wire and what `onWrite` reported. */
function setup(map: UnitMap = MAP, framing: Framing = 'rtu') {
  const sent: Uint8Array[] = [];
  const slave = createSlave({
    framing,
    units: new Map([[1, createUnit(map)]]),
    wire: { send: (frame) => sent.push(frame), drop: () => undefined },
  });
  const unit = slave.unit(1);
  const writes: [string, number | boolean][] = [];
  unit.onWrite((name, value) => writes.push([name, value]));

  const receive = (pdu: string, id = 1): void => {
    slave.receive(
      framing === 'rtu'
        ? encodeRtu({ unit: id, pdu: bytes(pdu) })
        : encodeMbap({ transaction: 7, unit: id, pdu: bytes(pdu) }),
    );
  };
  /** Sends an RTU request and returns the PDU of the one reply, as numbers. */
  const ask = (pdu: string): number[] => {
    const before = sent.length;
    receive(pdu);
    expect(sent).toHaveLength(before + 1);
    return [...(decodeRtu(sent[before] ?? new Uint8Array())?.pdu ?? [])];
  };

  return { slave, unit, sent, writes, receive, ask };
}

const pdu = (hex: string): number[] => [...bytes(hex)];

describe('function codes', () => {
  // The requests and replies are the examples of the Modbus application protocol.
  it('[01 §3] FC 1 reads coils', () => {
    const { unit, ask } = setup();
    const states = bytes('CD 6B 05');
    COILS.forEach((address, index) => {
      const state = ((states[index >> 3] ?? 0) >> (index & 7)) & 1;
      unit.set(`Coil ${String(address)}`, state === 1);
    });

    expect(ask('01 00 13 00 13')).toEqual(pdu('01 03 CD 6B 05'));
  });

  it('[01 §3] FC 5 writes a single coil', () => {
    const { unit, ask } = setup();

    expect(ask('05 00 AC FF 00')).toEqual(pdu('05 00 AC FF 00'));
    expect(unit.get('Coil 172')).toBe(true);
    expect(ask('05 00 AC 00 00')).toEqual(pdu('05 00 AC 00 00'));
    expect(unit.get('Coil 172')).toBe(false);
  });

  it('[01 §3] FC 15 writes multiple coils', () => {
    const { unit, ask } = setup();
    unit.set('Coil 28', true);
    unit.set('Coil 29', true);

    expect(ask('0F 00 13 00 0A 02 CD 01')).toEqual(pdu('0F 00 13 00 0A'));

    const states = COILS.slice(0, 11).map((address) => unit.get(`Coil ${String(address)}`));
    // Ten coils from 0xCD 0x01; the eleventh is not part of the request.
    expect(states).toEqual([1, 0, 1, 1, 0, 0, 1, 1, 1, 0, 1].map((state) => state === 1));
  });

  it('[01 §3] FC 3 reads holding registers', () => {
    const { unit, ask } = setup();
    unit.set('H 107', 0x022b);
    unit.set('H 109', 0x0064);

    expect(ask('03 00 6B 00 03')).toEqual(pdu('03 06 02 2B 00 00 00 64'));
  });

  it('[01 §3] FC 6 writes a single register', () => {
    const { unit, ask } = setup();

    expect(ask('06 00 01 00 03')).toEqual(pdu('06 00 01 00 03'));
    expect(unit.get('H 1')).toBe(3);
  });

  it('[01 §3] FC 16 writes multiple registers', () => {
    const { unit, ask } = setup();

    expect(ask('10 00 01 00 02 04 00 0A 01 02')).toEqual(pdu('10 00 01 00 02'));
    expect(unit.get('H 1')).toBe(0x000a);
    expect(unit.get('H 2')).toBe(0x0102);
  });

  it('[01 §3] FC 4 reads input registers', () => {
    const { unit, ask } = setup();
    unit.set('I 8', 0x000a);

    expect(ask('04 00 08 00 01')).toEqual(pdu('04 02 00 0A'));
  });
});

describe('refused requests', () => {
  it.each([
    ['02 00 13 00 01', '82 01'],
    ['17 00 01 00 01 00 01 00 01 02 00 01', '97 01'],
    ['2B 0E 01 00', 'AB 01'],
  ])('[01 §3] another function code (%s) is `illegal-function`', (request, reply) => {
    expect(setup().ask(request)).toEqual(pdu(reply));
  });

  const noCoils: UnitMap = { items: [word('holding', 'H', 0), word('input', 'I', 0, false)] };
  const noHolding: UnitMap = { items: [coil('C', 0), word('input', 'I', 0, false)] };
  const noInput: UnitMap = { items: [coil('C', 0), word('holding', 'H', 0)] };

  it.each([
    [1, 'coils', noCoils, '01 00 00 00 01', '81 01'],
    [5, 'coils', noCoils, '05 00 00 FF 00', '85 01'],
    [15, 'coils', noCoils, '0F 00 00 00 01 01 01', '8F 01'],
    [3, 'holding registers', noHolding, '03 00 00 00 01', '83 01'],
    [6, 'holding registers', noHolding, '06 00 00 00 01', '86 01'],
    [16, 'holding registers', noHolding, '10 00 00 00 01 02 00 01', '90 01'],
    [4, 'input registers', noInput, '04 00 00 00 01', '84 01'],
  ])('[01 §3] FC %i on a map without %s is `illegal-function`', (_, __, map, request, reply) => {
    expect(setup(map).ask(request)).toEqual(pdu(reply));
  });

  it.each([
    ['FC 1 outside the map', '01 00 00 00 01', '81 02'],
    ['FC 1 running past the last coil', '01 00 13 00 14', '81 02'],
    ['FC 3 outside the map', '03 00 03 00 01', '83 02'],
    ['FC 3 running past the last register', '03 00 6B 00 04', '83 02'],
    ['FC 3 across a gap', '03 00 01 00 03', '83 02'],
    ['FC 4 outside the map', '04 00 09 00 01', '84 02'],
    ['FC 4 running past the last register', '04 00 08 00 02', '84 02'],
    ['FC 5 outside the map', '05 01 00 FF 00', '85 02'],
    ['FC 6 outside the map', '06 00 03 00 01', '86 02'],
    ['FC 15 running past the last coil', '0F 00 25 00 02 01 03', '8F 02'],
    ['FC 16 running past the last register', '10 00 02 00 02 04 00 01 00 01', '90 02'],
  ])('[01 §3] %s is `illegal-data-address`', (_, request, reply) => {
    expect(setup().ask(request)).toEqual(pdu(reply));
  });

  it.each([
    ['FC 5', '05 00 C8 FF 00', '85 02'],
    ['FC 6', '06 00 C8 00 01', '86 02'],
    ['FC 15', '0F 00 C8 00 01 01 01', '8F 02'],
    ['FC 16', '10 00 C8 00 01 02 00 01', '90 02'],
  ])('[01 §3] %s to a read-only item is `illegal-data-address`', (_, request, reply) => {
    const { unit, writes, ask } = setup();

    expect(ask(request)).toEqual(pdu(reply));
    expect(unit.get('RO coil')).toBe(false);
    expect(unit.get('RO word')).toBe(0);
    expect(writes).toEqual([]);
  });

  it.each([
    ['FC 15 into a read-only coil', '0F 01 90 00 02 01 03', '8F 02'],
    ['FC 16 into a read-only register', '10 01 90 00 02 04 00 01 00 01', '90 02'],
    ['FC 15 past the map', '0F 00 25 00 02 01 03', '8F 02'],
    ['FC 16 past the map', '10 00 02 00 02 04 00 01 00 01', '90 02'],
  ])('[01 §3] a refused multiple write changes nothing: %s', (_, request, reply) => {
    const { unit, writes, ask } = setup();

    expect(ask(request)).toEqual(pdu(reply));
    expect(unit.get('Pair coil')).toBe(false);
    expect(unit.get('Pair word')).toBe(0);
    expect(unit.get('Coil 37')).toBe(false);
    expect(unit.get('H 2')).toBe(0);
    expect(writes).toEqual([]);
  });

  it.each(['rtu', 'mbap'] as const)(
    '[01 §3] %s: a unit id the sim does not serve gets nothing',
    (framing) => {
      const { unit, sent, receive } = setup(MAP, framing);

      receive('03 00 01 00 01', 2);
      receive('06 00 01 00 03', 2);

      expect(sent).toEqual([]);
      expect(unit.get('H 1')).toBe(0);
    },
  );

  it.each(['rtu', 'mbap'] as const)(
    '[01 §3] %s: a write to unit 0 is ignored: no reply, nothing changes',
    (framing) => {
      const { unit, sent, writes, receive } = setup(MAP, framing);

      receive('05 00 AC FF 00', 0);
      receive('06 00 01 00 03', 0);
      receive('0F 00 13 00 01 01 01', 0);
      receive('10 00 02 00 01 02 00 05', 0);

      expect(sent).toEqual([]);
      expect(writes).toEqual([]);
      expect(unit.get('Coil 172')).toBe(false);
      expect(unit.get('Coil 19')).toBe(false);
      expect(unit.get('H 1')).toBe(0);
      expect(unit.get('H 2')).toBe(0);
    },
  );

  it('[01 §1] `unit` throws for an id the slave does not serve', () => {
    const { slave } = setup();

    expect(() => slave.unit(2)).toThrow();
  });
});

describe('onWrite and the request log', () => {
  it('[01 §1] `onWrite` reports the name and value a master wrote', () => {
    const { writes, ask } = setup();

    ask('05 00 AC FF 00');
    ask('05 00 AC 00 00');
    ask('06 00 01 00 03');

    expect(writes).toEqual([
      ['Coil 172', true],
      ['Coil 172', false],
      ['H 1', 3],
    ]);
  });

  it('[01 §1] `onWrite` reports each item of a multiple write', () => {
    const { writes, ask } = setup();

    ask('10 00 01 00 02 04 00 0A 01 02');
    ask('0F 00 13 00 02 01 01');

    expect(writes).toHaveLength(4);
    expect(writes).toEqual(
      expect.arrayContaining([
        ['H 1', 0x000a],
        ['H 2', 0x0102],
        ['Coil 19', true],
        ['Coil 20', false],
      ]),
    );
  });

  it('[01 §1] `onWrite` is not called for `set` or a read', () => {
    const { unit, writes, ask } = setup();

    unit.set('H 1', 5);
    unit.set('Coil 19', true);
    ask('03 00 01 00 01');

    expect(writes).toEqual([]);
  });

  it('[01 §1] `requests` lists unit, function code, address and count', () => {
    const { slave, ask } = setup();

    ask('03 00 6B 00 03');
    ask('06 00 01 00 03');
    ask('10 00 01 00 02 04 00 0A 01 02');

    expect(slave.requests).toEqual([
      { unit: 1, fn: 3, address: 0x6b, count: 3 },
      { unit: 1, fn: 6, address: 1, count: 1 },
      { unit: 1, fn: 16, address: 1, count: 2 },
    ]);
  });

  it('[03 §3] save and reset coils are accepted and listed in the request log', () => {
    const { slave, unit, ask } = setup(loadMap({ map: 'patron/Patron_S107' }));
    unit.set('Digital Output 1.1', true);

    // 1002: `Reset section MCU`. 1003: `Save current configuration and use on startup`.
    expect(ask('05 03 EA FF 00')).toEqual(pdu('05 03 EA FF 00'));
    expect(ask('05 03 EB FF 00')).toEqual(pdu('05 03 EB FF 00'));

    expect(slave.requests).toEqual([
      { unit: 1, fn: 5, address: 1002, count: 1 },
      { unit: 1, fn: 5, address: 1003, count: 1 },
    ]);
    expect(unit.get('Digital Output 1.1')).toBe(true);
    expect(unit.get('Firmware Version')).toBe(0x0600);
  });
});
