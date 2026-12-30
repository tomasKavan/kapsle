import { describe, expect, it } from 'vitest';

import { loadMap } from './load-map.js';
import { modbusAddress } from './modbus-address.js';
import type { Space } from './unit-map.js';
import { createUnit, type Unit } from './unit.js';

/** A small handwritten map, laid out as the vendor tree (see `maps.test.ts`). */
const FIXTURES = new URL('../tests/fixtures/maps/', import.meta.url);

function unitOf(map: string, section = 1): Unit {
  return createUnit(loadMap({ map, section }));
}

const s107 = (): Unit => unitOf('patron/Patron_S107');
const fixture = (): Unit => createUnit(loadMap({ map: 'patron/Patron_T1' }, FIXTURES));

function read(unit: Unit, space: Space, address: number): number | undefined {
  return unit.read(space, modbusAddress(address));
}

function words(unit: Unit, address: number): (number | undefined)[] {
  return [read(unit, 'holding', address), read(unit, 'holding', address + 1)];
}

describe('two-register values', () => {
  it('[03 §4] `DWord` is two registers, low word first', () => {
    const unit = fixture();

    unit.set('Total', 0x12345678);
    expect(words(unit, 23)).toEqual([0x5678, 0x1234]);
    expect(unit.get('Total')).toBe(0x12345678);

    unit.write('holding', modbusAddress(23), 0x0002);
    unit.write('holding', modbusAddress(24), 0x0001);
    expect(unit.get('Total')).toBe(0x00010002);
  });

  it('[03 §4] `Real` is float32 in two registers, low word first', () => {
    const unit = fixture();

    // float32 of 3.14 is 0x4048F5C3.
    unit.set('Measured', 3.14);
    expect(words(unit, 25)).toEqual([0xf5c3, 0x4048]);
    expect(unit.get('Measured')).toBe(Math.fround(3.14));

    // float32 of -2.25 is 0xC0100000.
    unit.set('Measured', -2.25);
    expect(words(unit, 25)).toEqual([0x0000, 0xc010]);
    expect(unit.get('Measured')).toBe(-2.25);
  });
});

describe('names and values', () => {
  it('[03 §2] a coil and a `Start Bit Nr.` name are boolean', () => {
    const unit = s107();

    expect(unit.get('MWD reset indication')).toBe(false); // a coil only
    expect(unit.get('Synchronised DO/RO 1.1')).toBe(false); // a register bit only

    unit.set('MWD reset indication', true);
    unit.set('Synchronised DO/RO 1.1', true);
    expect(unit.get('MWD reset indication')).toBe(true);
    expect(unit.get('Synchronised DO/RO 1.1')).toBe(true);
    expect(read(unit, 'coil', 1000)).toBe(1);
    expect(read(unit, 'holding', 21)).toBe(0b0001);
  });

  it('[03 §2] the bits of one word are independent', () => {
    const unit = s107();

    unit.set('Synchronised DO/RO 1.1', true);
    unit.set('Synchronised DO/RO 1.3', true);
    expect(read(unit, 'holding', 21)).toBe(0b0101);

    unit.set('Synchronised DO/RO 1.1', false);
    expect(read(unit, 'holding', 21)).toBe(0b0100);
    expect(unit.get('Synchronised DO/RO 1.3')).toBe(true);

    unit.write('holding', modbusAddress(21), 0b1010);
    const bits = [1, 2, 3, 4].map((n) => unit.get(`Synchronised DO/RO 1.${String(n)}`));
    expect(bits).toEqual([false, true, false, true]);
  });

  it.each([
    ['Word', 'patron/Patron_S107', 'PWM Duty Cycle of DO 1.1', 16],
    ['MixedBits without a bit', 'extensions/Extension_xS51', 'RS485 Configuration', 1023],
  ])('[03 §2] %s: set takes −32768…65535, get returns 0…65535', (_, map, name, address) => {
    const unit = unitOf(map);

    for (const [set, got] of [
      [65535, 65535],
      [-1, 65535],
      [-32768, 32768],
      [0, 0],
      [1234, 1234],
    ] as const) {
      unit.set(name, set);
      expect(unit.get(name), `set ${String(set)}`).toBe(got);
      expect(read(unit, 'holding', address), `set ${String(set)}`).toBe(got);
    }
  });

  it('[03 §2] `Reserved - Do Not Use` reads 0 and ignores writes', () => {
    const unit = s107();

    // 505 is one reserved register, 2000–2219 one reserved block.
    for (const address of [505, 2000, 2219]) {
      expect(read(unit, 'holding', address)).toBe(0);
      unit.write('holding', modbusAddress(address), 0xffff);
      expect(read(unit, 'holding', address)).toBe(0);
    }
  });

  it('[03 §2] values are raw, not scaled', () => {
    const unit = unitOf('extensions/Extension_xG18');

    unit.set('Temperature CH1', 2150);
    expect(unit.get('Temperature CH1')).toBe(2150);
    expect(read(unit, 'holding', 1)).toBe(2150);
  });

  it('[03 §2] a coil and a register bit of the same name are one bit', () => {
    const unit = s107();
    // `Digital Output 1.2`: coil 1, and bit 1 of register 1.
    const both = (): unknown[] => [read(unit, 'coil', 1), read(unit, 'holding', 1)];

    unit.set('Digital Output 1.2', true);
    expect(both()).toEqual([1, 0b0010]);

    unit.write('coil', modbusAddress(1), 0);
    expect(both()).toEqual([0, 0]);
    expect(unit.get('Digital Output 1.2')).toBe(false);

    unit.write('holding', modbusAddress(1), 0b0010);
    expect(both()).toEqual([1, 0b0010]);
    expect(unit.get('Digital Output 1.2')).toBe(true);
  });

  it('[03 §2] `User Programmable LED x.y` and `User LED x.y` are one bit', () => {
    const unit = s107();

    // Coil 10, and bit 2 of register 20.
    unit.set('User Programmable LED 1.3', true);
    expect(unit.get('User LED 1.3')).toBe(true);
    expect(read(unit, 'holding', 20)).toBe(0b0100);

    unit.set('User LED 1.3', false);
    expect(unit.get('User Programmable LED 1.3')).toBe(false);
    expect(read(unit, 'coil', 10)).toBe(0);

    unit.write('holding', modbusAddress(20), 0b0100);
    expect(read(unit, 'coil', 10)).toBe(1);
    unit.write('coil', modbusAddress(10), 0);
    expect(read(unit, 'holding', 20)).toBe(0);
  });
});

describe('behaviour', () => {
  it.each([
    ['patron/Patron_S107', 1],
    ['patron/Patron_M527', 2],
    ['extensions/Extension_xS11', 1],
    ['extensions/Extension_xS51', 1],
    ['extensions/Extension_xG18', 1],
  ])('[03 §3] %s section %i: `Firmware Version` is 0x0600', (map, section) => {
    const unit = unitOf(map, section);

    expect(unit.get('Firmware Version')).toBe(0x0600);
    expect(read(unit, 'holding', 1000)).toBe(0x0600);
  });

  it.each([
    // 4 DI, 4 DO; no RS485 line counted, 1 AO, 1 AI.
    ['patron/Patron_S107', 0x0404, 0x0110],
    // 4 DI, 5 relays; 4 AO, 4 AI.
    ['extensions/Extension_xS51', 0x0504, 0x0440],
  ])('[03 §4] %s: `Number of I/Os` and `Number of peripherals`', (map, ios, peripherals) => {
    const unit = unitOf(map);

    expect(unit.get('Number of I/Os')).toBe(ios);
    expect(unit.get('Number of peripherals')).toBe(peripherals);
    expect(read(unit, 'holding', 1001)).toBe(ios);
    expect(read(unit, 'holding', 1002)).toBe(peripherals);
  });

  it.each([
    ['patron/Patron_S107', 1],
    ['patron/Patron_M527', 2],
    ['extensions/Extension_xS51', 1],
    ['extensions/Extension_xG18', 1],
    ['accessories/Accessory_IAQ', 1],
  ])(
    '[03 §3] %s section %i: `Hardware ID`, `PCB Serial Number` and all others start at 0',
    (map, section) => {
      const loaded = loadMap({ map, section });
      const unit = createUnit(loaded);
      const counted = ['Firmware Version', 'Number of I/Os', 'Number of peripherals'];

      const nonZero = loaded.items.flatMap((item) => {
        if (item.kind === 'reserved' || counted.includes(item.name)) return [];
        const value = unit.get(item.name);
        return value === 0 || value === false ? [] : [`${item.name} = ${String(value)}`];
      });

      expect(nonZero).toEqual([]);
    },
  );

  it('[03 §3] `Counter of Digital Input x.y` counts only a change from false to true', () => {
    const unit = s107();
    const counter = (): unknown => unit.get('Counter of Digital Input 1.2');

    unit.set('Digital Input 1.2', false);
    expect(counter()).toBe(0);
    unit.set('Digital Input 1.2', true);
    expect(counter()).toBe(1);
    unit.set('Digital Input 1.2', true);
    expect(counter()).toBe(1);
    unit.set('Digital Input 1.2', false);
    expect(counter()).toBe(1);
    unit.set('Digital Input 1.2', true);
    expect(counter()).toBe(2);

    expect(words(unit, 10)).toEqual([2, 0]);
    expect(unit.get('Counter of Digital Input 1.1')).toBe(0);
    expect(unit.get('Counter of Digital Input 1.3')).toBe(0);
  });

  it('[03 §3] a test can `set` the start values and counters', () => {
    const unit = s107();

    for (const [name, value] of [
      ['Firmware Version', 0x0513],
      ['Number of I/Os', 0x0808],
      ['Number of peripherals', 0x0221],
      ['Hardware ID', 7],
      ['PCB Serial Number', 0x00012345],
      ['Counter of Digital Input 1.1', 0x0000ffff],
    ] as const) {
      unit.set(name, value);
      expect(unit.get(name), name).toBe(value);
    }
    expect(words(unit, 1005)).toEqual([0x2345, 0x0001]);

    // A counter goes on from the value it was given, into the high word.
    unit.set('Digital Input 1.1', true);
    expect(unit.get('Counter of Digital Input 1.1')).toBe(0x00010000);
    expect(words(unit, 8)).toEqual([0, 1]);
  });
});

describe('SimUnit', () => {
  it.each([
    ['patron/Patron_S107'],
    ['extensions/Extension_xS51'],
    ['extensions/Extension_xG18'],
    ['accessories/Accessory_IAQ'],
  ])('[01 §1] %s: `get` returns what `set` wrote, for every name', (map) => {
    const loaded = loadMap({ map });
    const unit = createUnit(loaded);
    const written = new Map<string, number | boolean>();
    const set = (name: string, value: number | boolean): void => {
      unit.set(name, value);
      written.set(name, value);
    };

    // Booleans first: setting an input moves its counter, which is set afterwards.
    for (const item of loaded.items) {
      if (item.kind === 'coil' || item.kind === 'bit') set(item.name, true);
    }
    loaded.items.forEach((item, index) => {
      if (item.kind === 'word' || item.kind === 'dword') set(item.name, index + 1);
      if (item.kind === 'real') set(item.name, index + 0.5);
    });

    expect(new Map([...written.keys()].map((name) => [name, unit.get(name)]))).toEqual(written);
  });
});
