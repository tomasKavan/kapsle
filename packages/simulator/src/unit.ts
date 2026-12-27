import type { ModbusAddress } from './modbus-address.js';
import type { SimUnit } from './sim-unit.js';
import type { Space, UnitMap } from './unit-map.js';

/** A unit seen also by address, as a Modbus master sees it. */
export interface Unit extends SimUnit {
  /** A register word, or 0 or 1 for a coil. `undefined`: the address is not in the map. */
  read(space: Space, address: ModbusAddress): number | undefined;
  /**
   * A master's write of one coil (0 or 1) or one holding register. It does not count edges of
   * inputs. Throws when the address is not in the map: ask `read` first.
   */
  write(space: Exclude<Space, 'input'>, address: ModbusAddress, value: number): void;
}

/** A unit with the start values of simulator/03 §3. */
export function createUnit(map: UnitMap): Unit {
  throw new Error(`NotImplemented: createUnit(${String(map.items.length)} items)`);
}
