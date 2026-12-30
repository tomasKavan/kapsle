import type { ModbusAddress } from './modbus-address.js';
import type { SimUnit } from './sim-unit.js';
import type { RegisterSpace, Space, UnitMap, UnitSpace } from './unit-map.js';

/** A unit seen also by address, as a Modbus master sees it. Faults are the slave's. */
export interface Unit extends Pick<SimUnit, 'set' | 'get' | 'onWrite'> {
  /** Whether the map has anything in this space. */
  has(space: UnitSpace): boolean;
  /**
   * `false` for a read-only item and for an address outside the map. A reserved register takes
   * writes; a word of bits does when one of its bits does.
   */
  writable(space: UnitSpace, address: ModbusAddress): boolean;
  /** A register word, or 0 or 1 for a coil or discrete input. `undefined`: no such address. */
  read(space: UnitSpace, address: ModbusAddress): number | undefined;
  /**
   * A master's write of one coil (0 or 1) or one holding register. It does not count edges of
   * inputs. Throws when the address is not in the map: ask `read` first. It does not refuse a
   * read-only item: ask `writable` first.
   */
  write(space: Exclude<Space, 'input'>, address: ModbusAddress, value: number): void;
  /**
   * `write` of consecutive addresses as one request: `onWrite` then reports each item once, so
   * never half of a `DWord` or `Real`.
   */
  writeAll(space: Exclude<Space, 'input'>, address: ModbusAddress, values: readonly number[]): void;
}

/** What one coil or register holds. Booleans are kept by name, so that rows can share one. */
type Cell =
  | { readonly kind: 'coil'; readonly name: string }
  | { readonly kind: 'bits'; readonly names: Map<number, string> }
  | { readonly kind: 'word'; readonly name: string; value: number }
  | { readonly kind: 'reserved' };

interface NumberItem {
  readonly kind: 'word' | 'dword' | 'real';
  readonly space: RegisterSpace;
  readonly address: number;
}

const key = (space: UnitSpace, address: number): string => `${space} ${String(address)}`;

/** The two names of a user LED are one bit (simulator/03 §2). */
const canonical = (name: string): string => name.replace(/^User Programmable LED /, 'User LED ');

/** The counting and the start values of simulator/03 §3. */
const FIRMWARE_VERSION = 0x0600;
const DIGITAL_INPUT = /^Digital Input (\d+\.\d+)$/;
const DIGITAL_OUTPUT = /^(?:Digital|Relay) Output \d+\.\d+$/;
// `(raw value)` rows are a second view of the same channel and are not counted.
const ANALOG_OUTPUT = /^Analog Output [Vv]alue \d+\.\d+(?: \(.*\))?$/;
const ANALOG_INPUT = /^Analog Input [Vv]alue \d+\.\d+$/;
// Takes writes (simulator/03 §3), though the xS11 and xS51 maps mark it `R`.
const RESET_COIL = 'Reset group MCU';

function float32Words(value: number): readonly [low: number, high: number] {
  const view = new DataView(new ArrayBuffer(4));
  view.setFloat32(0, value);
  return [view.getUint16(2), view.getUint16(0)];
}

function float32(low: number, high: number): number {
  const view = new DataView(new ArrayBuffer(4));
  view.setUint16(0, high);
  view.setUint16(2, low);
  return view.getFloat32(0);
}

function checkInteger(name: string, value: number, min: number, max: number): void {
  if (!Number.isInteger(value) || value < min || value > max) {
    throw new RangeError(`${name} takes ${String(min)}…${String(max)}, not ${String(value)}`);
  }
}

/** A unit with the start values of simulator/03 §3. */
export function createUnit(map: UnitMap): Unit {
  const cells = new Map<string, Cell>();
  const flags = new Map<string, boolean>();
  const numbers = new Map<string, NumberItem>();
  const spaces = new Set<UnitSpace>();
  const writableCells = new Set<string>();
  const listeners: ((name: string, value: number | boolean) => void)[] = [];

  for (const item of map.items) {
    const space = item.kind === 'coil' ? 'coil' : item.space;
    spaces.add(space);
    const reset = item.kind === 'coil' && item.name === RESET_COIL;
    if (item.kind === 'reserved' || item.writable || reset) {
      const long = item.kind === 'dword' || item.kind === 'real' ? 2 : 1;
      const size = item.kind === 'reserved' ? item.count : long;
      for (let offset = 0; offset < size; offset++) {
        writableCells.add(key(space, item.address + offset));
      }
    }
    switch (item.kind) {
      case 'coil':
        cells.set(key('coil', item.address), { kind: 'coil', name: canonical(item.name) });
        flags.set(canonical(item.name), false);
        break;
      case 'bit': {
        const at = key(item.space, item.address);
        const found = cells.get(at);
        const names = found?.kind === 'bits' ? found.names : new Map<number, string>();
        names.set(item.bit, canonical(item.name));
        cells.set(at, { kind: 'bits', names });
        flags.set(canonical(item.name), false);
        break;
      }
      case 'reserved':
        for (let offset = 0; offset < item.count; offset++) {
          cells.set(key(item.space, item.address + offset), { kind: 'reserved' });
        }
        break;
      case 'word':
      case 'dword':
      case 'real':
        numbers.set(item.name, item);
        cells.set(key(item.space, item.address), { kind: 'word', name: item.name, value: 0 });
        if (item.kind !== 'word') {
          cells.set(key(item.space, item.address + 1), {
            kind: 'word',
            name: item.name,
            value: 0,
          });
        }
        break;
    }
  }

  function read(space: UnitSpace, address: number): number | undefined {
    const cell = cells.get(key(space, address));
    switch (cell?.kind) {
      case undefined:
        return undefined;
      case 'coil':
        return flags.get(cell.name) === true ? 1 : 0;
      case 'bits':
        return [...cell.names].reduce(
          (word, [bit, name]) => (flags.get(name) === true ? word | (1 << bit) : word),
          0,
        );
      case 'word':
        return cell.value;
      case 'reserved':
        return 0;
    }
  }

  function store(space: Space, address: number, value: number): void {
    const cell = cells.get(key(space, address));
    switch (cell?.kind) {
      case undefined:
        throw new Error(`not in the map: ${key(space, address)}`);
      case 'coil':
        flags.set(cell.name, value !== 0);
        break;
      case 'bits':
        for (const [bit, name] of cell.names) flags.set(name, (value & (1 << bit)) !== 0);
        break;
      case 'word':
        cell.value = value & 0xffff;
        break;
      case 'reserved':
        break;
    }
  }

  function setNumber(name: string, item: NumberItem, value: number): void {
    const { kind, space, address } = item;
    switch (kind) {
      case 'word':
        checkInteger(name, value, -0x8000, 0xffff);
        store(space, address, value);
        break;
      case 'dword':
        checkInteger(name, value, 0, 0xffff_ffff);
        store(space, address, value);
        store(space, address + 1, value >>> 16);
        break;
      case 'real': {
        const [low, high] = float32Words(value);
        store(space, address, low);
        store(space, address + 1, high);
        break;
      }
    }
  }

  function getNumber({ kind, space, address }: NumberItem): number {
    const low = read(space, address) ?? 0;
    if (kind === 'word') return low;
    const high = read(space, address + 1) ?? 0;
    return kind === 'dword' ? high * 0x10000 + low : float32(low, high);
  }

  function countInput(name: string): void {
    const input = DIGITAL_INPUT.exec(name)?.[1];
    if (input === undefined) return;
    const counter = `Counter of Digital Input ${input}`;
    const item = numbers.get(counter);
    // A 32-bit counter wraps.
    if (item) setNumber(counter, item, (getNumber(item) + 1) >>> 0);
  }

  function get(name: string): number | boolean {
    const item = numbers.get(name);
    if (item) return getNumber(item);
    const value = flags.get(canonical(name));
    if (value === undefined) throw new Error(`no such name: ${name}`);
    return value;
  }

  /** The names a write to this address changes. */
  function namesAt(space: Space, address: number): Iterable<string> {
    const cell = cells.get(key(space, address));
    switch (cell?.kind) {
      case 'coil':
      case 'word':
        return [cell.name];
      case 'bits':
        return cell.names.values();
      case 'reserved':
      case undefined:
        return [];
    }
  }

  function writeAll(space: Space, address: number, values: readonly number[]): void {
    const written = new Set<string>();
    values.forEach((value, offset) => {
      store(space, address + offset, value);
      for (const name of namesAt(space, address + offset)) written.add(name);
    });
    // After all of them, so that a callback sees the whole request applied.
    for (const name of written) {
      const value = get(name);
      for (const listener of listeners) listener(name, value);
    }
  }

  const names = [...flags.keys(), ...numbers.keys()];
  const counted = (pattern: RegExp): number => names.filter((name) => pattern.test(name)).length;
  const startAt = (name: string, value: number): void => {
    const item = numbers.get(name);
    if (item) setNumber(name, item, value);
  };

  startAt('Firmware Version', FIRMWARE_VERSION);
  startAt('Number of I/Os', (counted(DIGITAL_OUTPUT) << 8) | counted(DIGITAL_INPUT));
  // Bits 0–3, the RS485 lines, stay 0.
  startAt('Number of peripherals', (counted(ANALOG_INPUT) << 8) | (counted(ANALOG_OUTPUT) << 4));

  return {
    has: (space) => spaces.has(space),
    writable: (space, address) => writableCells.has(key(space, address)),
    onWrite(cb) {
      listeners.push(cb);
    },
    read,
    write(space, address, value) {
      writeAll(space, address, [value]);
    },
    writeAll,
    set(name, value) {
      const item = numbers.get(name);
      if (item) {
        if (typeof value !== 'number') throw new TypeError(`${name} takes a number`);
        setNumber(name, item, value);
        return;
      }
      const flag = canonical(name);
      const before = flags.get(flag);
      if (before === undefined) throw new Error(`no such name: ${name}`);
      if (typeof value !== 'boolean') throw new TypeError(`${name} takes a boolean`);
      flags.set(flag, value);
      if (value && !before) countInput(flag);
    },
    get,
  };
}
