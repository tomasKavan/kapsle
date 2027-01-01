import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

import { loadMap, type MapRef } from './load-map.js';
import { modbusAddress } from './modbus-address.js';
import type { MapItem, Space, UnitMap } from './unit-map.js';
import { createUnit, type Unit } from './unit.js';

/** A small handwritten map, laid out as the vendor tree: addresses and bits are easy to tell apart. */
const FIXTURES = new URL('../tests/fixtures/maps/', import.meta.url);
/** Simulator validation (basics/03 §1.2.6.2): the vendor maps are the evidence. */
const VENDOR = new URL('../../../docs/dev/modbus-reg-map/', import.meta.url);

/** Every map and section of the supported models. */
const SUPPORTED: readonly (readonly [map: string, section: number])[] = (
  [
    ['patron/Patron_L207', 3],
    ['patron/Patron_L527', 3],
    ['patron/Patron_M207', 2],
    ['patron/Patron_M267', 2],
    ['patron/Patron_M527', 2],
    ['patron/Patron_M567', 2],
    ['patron/Patron_S107', 1],
    ['patron/Patron_S117', 1],
    ['patron/Patron_S167', 1],
    ['patron/Patron_S207', 1],
    ['neuron/Neuron_S103', 1],
    ['neuron/Neuron_M203', 2],
    ['neuron/Neuron_M523', 2],
    ['neuron/Neuron_L203', 3],
    ['neuron/Neuron_L523', 3],
    ['neuron/Neuron_L533', 3],
    ['extensions/Extension_xS11', 1],
    ['extensions/Extension_xS51', 1],
    ['extensions/Extension_xG18', 1],
    ['accessories/Accessory_IAQ', 1],
  ] as const
).flatMap(([map, sections]) =>
  Array.from({ length: sections }, (_, index) => [map, index + 1] as const),
);

const SPACES: readonly Space[] = ['coil', 'holding', 'input'];

/** The CSV files of one section, coils first (simulator/03 §1). */
function filesOf(map: string, section: number): readonly (readonly [Space, string])[] {
  const [family, model = ''] = map.split('/');
  const file = (kind: string, suffix: string): string => `${map}/${model}-${kind}${suffix}.csv`;
  if (family === 'accessories') {
    return [
      ['input', file('InputRegisters', '')],
      ['holding', file('Registers', '')],
    ];
  }
  const part = family === 'extensions' ? 'group' : 'section';
  const suffix = `-${part}-${String(section)}`;
  return [
    ['coil', file('Coils', suffix)],
    ['holding', file('Registers', suffix)],
  ];
}

/** The items the CSV rows of one section stand for, read here independently of the loader. */
function vendorItems(map: string, section: number): MapItem[] {
  return filesOf(map, section).flatMap(([space, path]) => {
    const text = readFileSync(new URL(path, VENDOR), 'utf8').replace(/^\uFEFF/, '');
    const [header = '', ...lines] = text.split(/\r?\n/).filter((line) => line !== '');
    const columns = header.split(',');

    return lines.map((line): MapItem => {
      const cells = line.split(',');
      const cell = (column: string): string => cells[columns.indexOf(column)] ?? '';
      // The second column is `Via Unit 1`, `2`, `3` or `N`; `Via Unit 0` is the first.
      const address = modbusAddress(Number(cells[1]));
      const name = cell('Content');
      const writable = cell('R/W').includes('W');

      if (name === 'Reserved - Do Not Use') {
        const count = space === 'coil' ? 1 : Number(cell('Register Count'));
        return { kind: 'reserved', space, address, count };
      }
      if (space === 'coil') return { kind: 'coil', name, address, writable };
      if (cell('Start Bit Nr.') !== '') {
        const bit = Number(cell('Start Bit Nr.'));
        return { kind: 'bit', name, space, address, bit, writable };
      }
      const type = cell('Data Type');
      const kind = type === 'DWord' ? 'dword' : type === 'Real' ? 'real' : 'word';
      return { kind, name, space, address, writable };
    });
  });
}

/** How many coils or registers an item takes. */
function width(item: MapItem): number {
  if (item.kind === 'reserved') return item.count;
  return item.kind === 'dword' || item.kind === 'real' ? 2 : 1;
}

function spaceOf(item: MapItem): Space {
  return item.kind === 'coil' ? 'coil' : item.space;
}

function booleanNames(map: UnitMap): string[] {
  const names = map.items.flatMap((item) =>
    item.kind === 'coil' || item.kind === 'bit' ? [item.name] : [],
  );
  return [...new Set(names)];
}

/** The other name of the same user LED (simulator/03 §2). */
function ledTwin(name: string): string | undefined {
  const match = /^User (Programmable )?LED (\d+\.\d+)$/.exec(name);
  if (!match) return undefined;
  const led = String(match[2]);
  return match[1] ? `User LED ${led}` : `User Programmable LED ${led}`;
}

/** Every address of a space that the unit answers. */
function answered(unit: Unit, space: Space): number[] {
  const found: number[] = [];
  for (let address = 0; address <= 0xffff; address++) {
    if (unit.read(space, modbusAddress(address)) !== undefined) found.push(address);
  }
  return found;
}

const T1: MapRef = { map: 'patron/Patron_T1' };

describe('loader, handwritten CSV', () => {
  it('[03 §4] coil and register addresses come from the unit column', () => {
    const { items } = loadMap(T1, FIXTURES);

    expect(items.map((item) => [spaceOf(item), item.address])).toEqual([
      ['coil', 3],
      ['coil', 4],
      ['holding', 20],
      ['holding', 21],
      ['holding', 22],
      ['holding', 23],
      ['holding', 25],
      ['holding', 30],
    ]);
  });

  it('[03 §4] an address is an integer in 0–65535', () => {
    expect(modbusAddress(0)).toBe(0);
    expect(modbusAddress(65535)).toBe(65535);
    for (const bad of [-1, 65536, 1.5, Number.NaN]) {
      expect(() => modbusAddress(bad)).toThrow();
    }
  });

  it('[03 §4] a register row with `Start Bit Nr.` is one bit of the register', () => {
    const map = loadMap(T1, FIXTURES);
    const unit = createUnit(map);

    expect(map.items.filter((item) => item.kind === 'bit')).toMatchObject([
      { name: 'Digital Input 1.1', space: 'holding', address: 20, bit: 3, writable: false },
      { name: 'Digital Output 1.1', space: 'holding', address: 21, bit: 9, writable: true },
    ]);

    unit.set('Digital Input 1.1', true);
    unit.set('Digital Output 1.1', true);
    expect(unit.read('holding', modbusAddress(20))).toBe(1 << 3);
    expect(unit.read('holding', modbusAddress(21))).toBe(1 << 9);
  });

  it('[03 §4] the `Content` column is the name', () => {
    const { items } = loadMap(T1, FIXTURES);

    expect(items.map((item) => (item.kind === 'reserved' ? null : item.name))).toEqual([
      'Digital Output 1.1',
      'Digital Input 1.1',
      'Digital Input 1.1',
      'Digital Output 1.1',
      'Setting',
      'Total',
      'Measured',
      null,
    ]);
  });

  it('[03 §4] the default section is 1', () => {
    expect(loadMap(T1, FIXTURES)).toEqual(loadMap({ ...T1, section: 1 }, FIXTURES));
  });

  it('[03 §4] section 2 has its own names and addresses', () => {
    const { items } = loadMap({ ...T1, section: 2 }, FIXTURES);

    expect(items).toEqual([
      { kind: 'coil', name: 'Digital Output 2.1', address: 0, writable: true },
      {
        kind: 'bit',
        name: 'Digital Output 2.1',
        space: 'holding',
        address: 0,
        bit: 0,
        writable: true,
      },
    ]);
  });

  it('[03 §4] a map or a section that does not exist throws', () => {
    // The first load must work, or the two below would pass for any error.
    expect(loadMap(T1, FIXTURES).items).not.toHaveLength(0);
    expect(() => loadMap({ map: 'patron/Patron_T2' }, FIXTURES)).toThrow();
    expect(() => loadMap({ ...T1, section: 3 }, FIXTURES)).toThrow();
  });

  it('[03 §1] `Via Unit 0` is not used, and a row with it empty is still loaded', () => {
    const unit = createUnit(loadMap(T1, FIXTURES));

    // `Via Unit 0` of these rows says 10, 100 and 101.
    expect(unit.read('coil', modbusAddress(10))).toBeUndefined();
    expect(unit.read('holding', modbusAddress(100))).toBeUndefined();
    expect(unit.read('holding', modbusAddress(101))).toBeUndefined();
    // `Via Unit 0` of these rows is empty.
    expect(unit.read('coil', modbusAddress(4))).toBe(0);
    for (const address of [30, 31, 32]) {
      expect(unit.read('holding', modbusAddress(address))).toBe(0);
    }
    expect(unit.read('holding', modbusAddress(33))).toBeUndefined();
  });
});

describe('vendor maps', () => {
  it.each(SUPPORTED)('[03 §4] %s section %i loads', (map, section) => {
    expect(loadMap({ map, section }).items).not.toHaveLength(0);
  });

  it.each(SUPPORTED)('[03 §1] %s section %i: rows match the CSVs', (map, section) => {
    expect(loadMap({ map, section }).items).toEqual(vendorItems(map, section));
  });

  it.each(SUPPORTED)(
    '[03 §1] %s section %i: the unit has the addresses of the CSVs and no other',
    (map, section) => {
      const unit = createUnit(loadMap({ map, section }));
      const items = vendorItems(map, section);

      for (const space of SPACES) {
        const expected = items
          .filter((item) => spaceOf(item) === space)
          .flatMap((item) => Array.from({ length: width(item) }, (_, i) => item.address + i));
        expect(answered(unit, space), space).toEqual([...new Set(expected)].sort((a, b) => a - b));
      }
    },
  );

  it.each(SUPPORTED)('[03 §4] %s section %i: no two names share a bit', (map, section) => {
    const loaded = loadMap({ map, section });

    // Within a space: no two rows claim the same coil or register bit.
    const claimed = new Map<string, string>();
    const clashes: string[] = [];
    for (const item of loaded.items) {
      const name = item.kind === 'reserved' ? 'reserved' : item.name;
      const bits =
        item.kind === 'bit'
          ? [item.bit]
          : spaceOf(item) === 'coil'
            ? [0]
            : Array.from({ length: 16 }, (_, i) => i);
      for (let offset = 0; offset < width(item); offset++) {
        for (const bit of bits) {
          const key = `${spaceOf(item)} ${String(item.address + offset)}.${String(bit)}`;
          const other = claimed.get(key);
          if (other !== undefined) clashes.push(`${key}: ${other} and ${name}`);
          claimed.set(key, name);
        }
      }
    }
    expect(clashes).toEqual([]);

    // Across spaces: setting one name changes no other one, except the pairs of §2.
    const unit = createUnit(loaded);
    const names = booleanNames(loaded);
    for (const name of names) {
      unit.set(name, true);
      const on = names.filter((other) => unit.get(other) === true);
      const twin = ledTwin(name);
      const expected = twin !== undefined && names.includes(twin) ? [name, twin] : [name];
      expect(on.sort(), name).toEqual(expected.sort());
      unit.set(name, false);
    }
  });

  it('[03 §4] a section that a Neuron does not have throws', () => {
    const map = 'neuron/Neuron_S103';

    // The first load must work, or the one below would pass for any error.
    expect(loadMap({ map, section: 1 }).items).not.toHaveLength(0);
    expect(() => loadMap({ map, section: 2 })).toThrow();
  });

  it('[03 §1] IAQ:`InputRegisters` are input registers, `Registers` holding registers', () => {
    const unit = createUnit(loadMap({ map: 'accessories/Accessory_IAQ' }));

    expect(unit.read('input', modbusAddress(0))).toBe(0);
    expect(unit.read('holding', modbusAddress(0))).toBeUndefined();
    expect(unit.read('holding', modbusAddress(5000))).toBe(0);
    expect(unit.read('input', modbusAddress(5000))).toBeUndefined();
    for (let address = 1000; address <= 1009; address++) {
      expect(unit.read('input', modbusAddress(address))).toBeUndefined();
      expect(unit.read('holding', modbusAddress(address))).toBeUndefined();
    }
    expect(() => {
      unit.write('holding', modbusAddress(1000), 1);
    }).toThrow();
  });
});
