import { describe, expect, it } from 'vitest';

import { loadMap } from './load-map.js';
import { decodeMbap, encodeMbap } from './mbap.js';
import { modbusAddress } from './modbus-address.js';
import { decodeRtu, encodeRtu } from './rtu.js';
import type { SimMemory } from './sim-memory.js';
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

  it('[simulator/01 §3] FC 2 on a vendor map unit is `illegal-function`', () => {
    const { ask } = setup(loadMap({ map: 'patron/Patron_S107' }));

    expect(ask('02 00 00 00 01')).toEqual(pdu('82 01'));
  });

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

describe.each(['Extension_xS11', 'Extension_xS51'])('reset coil of %s', (model) => {
  /** A slave over the vendor map, which marks coil 1002 `Reset group MCU` as `R`. */
  function extension() {
    const map = loadMap({ map: `extensions/${model}` });
    return { ...setup(map), map };
  }

  it('[simulator/03 §3] FC 5 on coil 1002 is accepted and listed in `requests`', () => {
    const { slave, ask } = extension();

    expect(ask('05 03 EA FF 00')).toEqual(pdu('05 03 EA FF 00'));
    expect(slave.requests).toEqual([{ unit: 1, fn: 5, address: 1002, count: 1 }]);
  });

  it('[simulator/03 §3] FC 15 over coils 1002–1003 is accepted and listed in `requests`', () => {
    const { slave, ask } = extension();

    expect(ask('0F 03 EA 00 02 01 03')).toEqual(pdu('0F 03 EA 00 02'));
    expect(slave.requests).toEqual([{ unit: 1, fn: 15, address: 1002, count: 2 }]);
  });

  it('[simulator/03 §3] a reset write leaves the other values as they were', () => {
    const { unit, map, ask } = extension();
    unit.set('Relay Output 1.1', true);
    unit.set('Digital Input 1.1', true);
    unit.set('MWD reset indication', true);
    // Every name of the map but the reset coil.
    const names = map.items.flatMap((item) =>
      item.kind === 'reserved' || item.name === 'Reset group MCU' ? [] : [item.name],
    );
    const values = () => names.map((name) => [name, unit.get(name)]);
    const before = values();

    expect(ask('05 03 EA FF 00')).toEqual(pdu('05 03 EA FF 00'));
    expect(values()).toEqual(before);
    expect(unit.get('Firmware Version')).toBe(0x0600);
  });

  it('[simulator/01 §3] a write to a read-only DI coil is still `illegal-data-address`', () => {
    const { unit, writes, map, ask } = extension();
    const input = map.items.find(
      (item) => item.kind === 'coil' && item.name === 'Digital Input 1.1',
    );
    expect(input).toMatchObject({ writable: false });
    const low = (input?.kind === 'coil' ? input.address : 0).toString(16).padStart(2, '0');

    expect(ask(`05 00 ${low} FF 00`)).toEqual(pdu('85 02'));
    expect(unit.get('Digital Input 1.1')).toBe(false);
    expect(writes).toEqual([]);
  });
});

/** A slave without units; `add` serves one from a memory (simulator/01 §1.1). */
function bare(framing: Framing = 'rtu') {
  const sent: Uint8Array[] = [];
  const slave = createSlave({
    framing,
    units: new Map(),
    wire: { send: (frame) => sent.push(frame), drop: () => undefined },
  });
  const receive = (request: string, id = 1): void => {
    slave.receive(
      framing === 'rtu'
        ? encodeRtu({ unit: id, pdu: bytes(request) })
        : encodeMbap({ transaction: 7, unit: id, pdu: bytes(request) }),
    );
  };
  /** Sends a request and returns the PDU of the one reply, as numbers. */
  const ask = (request: string, id = 1): number[] => {
    const before = sent.length;
    receive(request, id);
    expect(sent).toHaveLength(before + 1);
    const frame = sent[before] ?? new Uint8Array();
    const reply = framing === 'rtu' ? decodeRtu(frame) : decodeMbap(frame);
    expect(reply?.unit).toBe(id);
    return [...(reply?.pdu ?? [])];
  };
  const add = (memory: SimMemory, id = 1): void => {
    slave.addUnit(id, memory);
  };

  return { slave, sent, receive, ask, add };
}

/** The same value at each address. */
const filled = <T>(addresses: readonly number[], value: T): Record<number, T> =>
  Object.fromEntries(addresses.map((address) => [address, value]));

/** All four spaces, each with the addresses given. */
const allSpaces = (addresses: readonly number[]) => ({
  coils: filled(addresses, false),
  discreteInputs: filled(addresses, false),
  holdingRegisters: filled(addresses, 0),
  inputRegisters: filled(addresses, 0),
});

describe('a unit from a memory', () => {
  it('[simulator/01 §1.1] coils: read with FC 1; written with FC 5 and 15, then read back', () => {
    const { ask, add } = bare();
    add({ coils: { 19: true, 20: false, 21: true } });

    expect(ask('01 00 13 00 03')).toEqual(pdu('01 01 05'));
    expect(ask('05 00 14 FF 00')).toEqual(pdu('05 00 14 FF 00'));
    expect(ask('01 00 13 00 03')).toEqual(pdu('01 01 07'));
    expect(ask('0F 00 13 00 03 01 02')).toEqual(pdu('0F 00 13 00 03'));
    expect(ask('01 00 13 00 03')).toEqual(pdu('01 01 02'));
  });

  it('[simulator/01 §1.1] discrete inputs: FC 2 reads the first values', () => {
    const { ask, add } = bare();
    // The FC 2 example of the Modbus application protocol: 22 inputs from 196.
    const states = bytes('AC DB 35');
    add({
      discreteInputs: Object.fromEntries(
        Array.from({ length: 22 }, (_, index) => [
          196 + index,
          (((states[index >> 3] ?? 0) >> (index & 7)) & 1) === 1,
        ]),
      ),
    });

    expect(ask('02 00 C4 00 16')).toEqual(pdu('02 03 AC DB 35'));
  });

  it('[simulator/01 §1.1] holding registers: FC 3; written with FC 6 and 16, then read back', () => {
    const { ask, add } = bare();
    add({ holdingRegisters: { 107: 0x022b, 108: 0, 109: 0x0064 } });

    expect(ask('03 00 6B 00 03')).toEqual(pdu('03 06 02 2B 00 00 00 64'));
    expect(ask('06 00 6C 00 03')).toEqual(pdu('06 00 6C 00 03'));
    expect(ask('03 00 6C 00 01')).toEqual(pdu('03 02 00 03'));
    expect(ask('10 00 6B 00 02 04 00 0A 01 02')).toEqual(pdu('10 00 6B 00 02'));
    expect(ask('03 00 6B 00 03')).toEqual(pdu('03 06 00 0A 01 02 00 64'));
  });

  it('[simulator/01 §1.1] input registers: FC 4', () => {
    const { ask, add } = bare();
    add({ inputRegisters: { 8: 0x000a } });

    expect(ask('04 00 08 00 01')).toEqual(pdu('04 02 00 0A'));
  });

  it('[simulator/01 §1.1] addresses 0 and 65535 in each of the four spaces', () => {
    const { ask, add } = bare();
    add({
      coils: { 0: true, 65535: false },
      discreteInputs: { 0: false, 65535: true },
      holdingRegisters: { 0: 10, 65535: 11 },
      inputRegisters: { 0: 12, 65535: 13 },
    });

    expect(ask('01 00 00 00 01')).toEqual(pdu('01 01 01'));
    expect(ask('01 FF FF 00 01')).toEqual(pdu('01 01 00'));
    expect(ask('02 00 00 00 01')).toEqual(pdu('02 01 00'));
    expect(ask('02 FF FF 00 01')).toEqual(pdu('02 01 01'));
    expect(ask('03 00 00 00 01')).toEqual(pdu('03 02 00 0A'));
    expect(ask('03 FF FF 00 01')).toEqual(pdu('03 02 00 0B'));
    expect(ask('04 00 00 00 01')).toEqual(pdu('04 02 00 0C'));
    expect(ask('04 FF FF 00 01')).toEqual(pdu('04 02 00 0D'));

    expect(ask('05 00 00 00 00')).toEqual(pdu('05 00 00 00 00'));
    expect(ask('05 FF FF FF 00')).toEqual(pdu('05 FF FF FF 00'));
    expect(ask('06 00 00 00 14')).toEqual(pdu('06 00 00 00 14'));
    expect(ask('06 FF FF 00 15')).toEqual(pdu('06 FF FF 00 15'));
    expect(ask('01 00 00 00 01')).toEqual(pdu('01 01 00'));
    expect(ask('01 FF FF 00 01')).toEqual(pdu('01 01 01'));
    expect(ask('03 00 00 00 01')).toEqual(pdu('03 02 00 14'));
    expect(ask('03 FF FF 00 01')).toEqual(pdu('03 02 00 15'));
  });

  it('[simulator/01 §1.1] values 0 and 65535 in holding and input registers', () => {
    const { ask, add } = bare();
    add({ holdingRegisters: { 0: 0, 1: 65535 }, inputRegisters: { 0: 0, 1: 65535 } });

    expect(ask('03 00 00 00 02')).toEqual(pdu('03 04 00 00 FF FF'));
    expect(ask('04 00 00 00 02')).toEqual(pdu('04 04 00 00 FF FF'));
    expect(ask('10 00 00 00 02 04 FF FF 00 00')).toEqual(pdu('10 00 00 00 02'));
    expect(ask('03 00 00 00 02')).toEqual(pdu('03 04 FF FF 00 00'));
  });

  it.each([
    [1, '81 02'],
    [2, '82 02'],
    [3, '83 02'],
    [4, '84 02'],
  ])('[simulator/01 §3] FC %i of a missing address is `illegal-data-address`', (fn, refusal) => {
    const { ask, add } = bare();
    add(allSpaces([0, 1, 3, 65535]));

    // A gap, a block across the gap, past a block, and a block past 65535.
    for (const range of ['00 02 00 01', '00 00 00 04', '00 04 00 01', 'FF FF 00 02']) {
      expect(ask(`0${String(fn)} ${range}`)).toEqual(pdu(refusal));
    }
  });

  it.each([
    ['05 00 02 FF 00', '85 02'],
    ['06 00 02 00 01', '86 02'],
    ['0F 00 00 00 04 01 0F', '8F 02'],
    ['0F FF FF 00 02 01 03', '8F 02'],
    ['10 00 00 00 04 08 00 01 00 01 00 01 00 01', '90 02'],
    ['10 FF FF 00 02 04 00 01 00 01', '90 02'],
  ])('[simulator/01 §3] a refused write changes nothing: %s', (request, reply) => {
    const { ask, add } = bare();
    add(allSpaces([0, 1, 3, 65535]));

    expect(ask(request)).toEqual(pdu(reply));

    expect(ask('01 00 00 00 02')).toEqual(pdu('01 01 00'));
    expect(ask('01 00 03 00 01')).toEqual(pdu('01 01 00'));
    expect(ask('01 FF FF 00 01')).toEqual(pdu('01 01 00'));
    expect(ask('03 00 00 00 02')).toEqual(pdu('03 04 00 00 00 00'));
    expect(ask('03 00 03 00 01')).toEqual(pdu('03 02 00 00'));
    expect(ask('03 FF FF 00 01')).toEqual(pdu('03 02 00 00'));
  });

  it.each([
    ['coils', ['01 00 00 00 01', '05 00 00 FF 00', '0F 00 00 00 01 01 01']],
    ['discreteInputs', ['02 00 00 00 01']],
    ['holdingRegisters', ['03 00 00 00 01', '06 00 00 00 01', '10 00 00 00 01 02 00 01']],
    ['inputRegisters', ['04 00 00 00 01']],
  ] as const)(
    '[simulator/01 §1.1] without %s its requests are `illegal-function`',
    (space, all) => {
      const { ask, add } = bare();
      const others = Object.entries(allSpaces([0])).filter(([name]) => name !== space);
      add(Object.fromEntries(others));

      for (const request of all) {
        const fn = bytes(request)[0] ?? 0;
        expect(ask(request)).toEqual([fn | 0x80, 1]);
      }
    },
  );

  it('[simulator/01 §1.1] it is served from the next request on, and listed in `requests`', () => {
    const { slave, sent, receive, ask, add } = bare();

    receive('02 00 00 00 01');
    expect(sent).toEqual([]);

    add({ discreteInputs: { 0: true } });

    expect(ask('02 00 00 00 01')).toEqual(pdu('02 01 01'));
    expect(slave.requests).toEqual([{ unit: 1, fn: 2, address: 0, count: 1 }]);
  });

  it('[simulator/01 §1.1] it has no names: `set` and `get` throw', () => {
    const { slave, add } = bare();
    add(allSpaces([0]));
    const unit = slave.unit(1);

    expect(() => {
      unit.set('Digital Output 1.1', true);
    }).toThrow();
    expect(() => unit.get('Digital Output 1.1')).toThrow();
  });

  it('[simulator/01 §1.1] `onWrite` never calls back, also after a write of a master', () => {
    const { slave, ask, add } = bare();
    add(allSpaces([0]));
    const writes: unknown[] = [];
    slave.unit(1).onWrite((name, value) => writes.push([name, value]));

    expect(ask('05 00 00 FF 00')).toEqual(pdu('05 00 00 FF 00'));
    expect(ask('06 00 00 00 01')).toEqual(pdu('06 00 00 00 01'));
    expect(ask('0F 00 00 00 01 01 00')).toEqual(pdu('0F 00 00 00 01'));
    expect(ask('10 00 00 00 01 02 00 02')).toEqual(pdu('10 00 00 00 01'));

    expect(writes).toEqual([]);
  });
});

describe('addUnit throws', () => {
  it('[simulator/01 §1.1] for an id an added unit has; the first unit stays', () => {
    const { ask, add } = bare();
    add({ holdingRegisters: { 0: 1 } });

    expect(() => {
      add({ holdingRegisters: { 0: 2 } });
    }).toThrow();

    expect(ask('03 00 00 00 01')).toEqual(pdu('03 02 00 01'));
  });

  it('[simulator/01 §1.1] for an id a map unit has; the first unit stays', () => {
    const { slave, unit, ask } = setup();
    slave.addUnit(2, { holdingRegisters: { 1: 2 } });
    unit.set('H 1', 1);

    expect(() => {
      slave.addUnit(1, { holdingRegisters: { 1: 2 } });
    }).toThrow();

    expect(ask('03 00 01 00 01')).toEqual(pdu('03 02 00 01'));
    expect(unit.get('H 1')).toBe(1);
  });

  it.each([-1, 256])('[simulator/01 §1.1] for the id %i; 0 and 255 are accepted', (id) => {
    const { slave, ask, add } = bare();
    add({ holdingRegisters: { 0: 1 } }, 0);
    add({ holdingRegisters: { 0: 2 } }, 255);

    expect(() => {
      add({ holdingRegisters: { 0: 3 } }, id);
    }).toThrow();

    expect(() => slave.unit(id)).toThrow();
    expect(ask('03 00 00 00 01', 0)).toEqual(pdu('03 02 00 01'));
    expect(ask('03 00 00 00 01', 255)).toEqual(pdu('03 02 00 02'));
  });

  it.each<[string, SimMemory]>(
    [-1, 65536].flatMap((address): [string, SimMemory][] => [
      [`coil at ${String(address)}`, { coils: { 0: true, [address]: true } }],
      [`discrete input at ${String(address)}`, { discreteInputs: { 0: true, [address]: true } }],
      [`holding register at ${String(address)}`, { holdingRegisters: { 0: 1, [address]: 1 } }],
      [`input register at ${String(address)}`, { inputRegisters: { 0: 1, [address]: 1 } }],
    ]),
  )('[simulator/01 §1.1] because of the %s, and adds no unit', (_, memory) => {
    const { slave, ask, add } = bare();

    expect(() => {
      add(memory);
    }).toThrow();
    expect(() => slave.unit(1)).toThrow();

    // The id is still free.
    add({ holdingRegisters: { 0: 1 } });
    expect(ask('03 00 00 00 01')).toEqual(pdu('03 02 00 01'));
  });

  it.each<[string, SimMemory]>(
    [-1, 65536].flatMap((value): [string, SimMemory][] => [
      [`holding register of ${String(value)}`, { holdingRegisters: { 0: 1, 1: value } }],
      [`input register of ${String(value)}`, { inputRegisters: { 0: 1, 1: value } }],
    ]),
  )('[simulator/01 §1.1] because of the %s, and adds no unit', (_, memory) => {
    const { slave, ask, add } = bare();

    expect(() => {
      add(memory);
    }).toThrow();
    expect(() => slave.unit(1)).toThrow();

    add({ holdingRegisters: { 0: 1 } });
    expect(ask('03 00 00 00 01')).toEqual(pdu('03 02 00 01'));
  });
});

describe('FC 2 quantity', () => {
  const inputs = filled(
    Array.from({ length: 2001 }, (_, index) => index),
    true,
  );

  // Exception 03 for a quantity out of range: Modbus application protocol V1.1b3, §6.2.
  it.each(['00 00', '07 D1'])('[simulator/01 §3] a quantity of %s is refused', (quantity) => {
    const { ask, add } = bare();
    add({ discreteInputs: inputs });

    expect(ask(`02 00 00 ${quantity}`)).toEqual(pdu('82 03'));
  });

  it('[simulator/01 §3] 2000 discrete inputs are read', () => {
    const { ask, add } = bare();
    add({ discreteInputs: inputs });

    expect(ask('02 00 00 07 D0')).toEqual([2, 250, ...new Array<number>(250).fill(0xff)]);
  });
});

/** One write with each write function code, all inside the items of `MAP`. */
const WRITES = [
  '05 00 AC FF 00',
  '06 00 01 00 03',
  '0F 00 13 00 01 01 01',
  '10 00 02 00 01 02 00 05',
];

describe('unit 0', () => {
  it.each(['rtu', 'mbap'] as const)(
    '[simulator/01 §3] %s: a write to a served unit 0 is ignored: a map unit',
    (framing) => {
      const sent: Uint8Array[] = [];
      const slave = createSlave({
        framing,
        units: new Map([[0, createUnit(MAP)]]),
        wire: { send: (frame) => sent.push(frame), drop: () => undefined },
      });
      const unit = slave.unit(0);
      const writes: unknown[] = [];
      unit.onWrite((name, value) => writes.push([name, value]));

      for (const request of WRITES) {
        slave.receive(
          framing === 'rtu'
            ? encodeRtu({ unit: 0, pdu: bytes(request) })
            : encodeMbap({ transaction: 7, unit: 0, pdu: bytes(request) }),
        );
      }

      expect(sent).toEqual([]);
      expect(writes).toEqual([]);
      expect(unit.get('Coil 172')).toBe(false);
      expect(unit.get('Coil 19')).toBe(false);
      expect(unit.get('H 1')).toBe(0);
      expect(unit.get('H 2')).toBe(0);
    },
  );

  it.each(['rtu', 'mbap'] as const)(
    '[simulator/01 §3] %s: a write to a served unit 0 is ignored: a memory unit',
    (framing) => {
      const { sent, receive, ask, add } = bare(framing);
      add({ coils: { 19: false, 172: false }, holdingRegisters: { 1: 0, 2: 0 } }, 0);

      for (const request of WRITES) receive(request, 0);

      expect(sent).toEqual([]);
      expect(ask('01 00 13 00 01', 0)).toEqual(pdu('01 01 00'));
      expect(ask('01 00 AC 00 01', 0)).toEqual(pdu('01 01 00'));
      expect(ask('03 00 01 00 02', 0)).toEqual(pdu('03 04 00 00 00 00'));
    },
  );

  it.each(['rtu', 'mbap'] as const)(
    '[simulator/01 §3] %s: a read of a served unit 0 is answered',
    (framing) => {
      const { ask, add } = bare(framing);
      add(allSpaces([0]), 0);

      expect(ask('01 00 00 00 01', 0)).toEqual(pdu('01 01 00'));
      expect(ask('02 00 00 00 01', 0)).toEqual(pdu('02 01 00'));
      expect(ask('03 00 00 00 01', 0)).toEqual(pdu('03 02 00 00'));
      expect(ask('04 00 00 00 01', 0)).toEqual(pdu('04 02 00 00'));
    },
  );
});
