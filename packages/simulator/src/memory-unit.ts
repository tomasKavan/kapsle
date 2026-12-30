import { z } from 'zod';

import { modbusAddress, type ModbusAddress } from './modbus-address.js';
import type { SimMemory } from './sim-memory.js';
import type { Unit } from './unit.js';
import type { UnitSpace } from './unit-map.js';

/** The first values of one space. Throws for an address out of range. */
const values = <T extends z.ZodType>(value: T) =>
  z
    .record(z.string(), value)
    .transform(
      (record) =>
        new Map(
          Object.entries(record).map(([at, first]) => [modbusAddress(Number(at)), first] as const),
        ),
    )
    .optional();

const bit = z.boolean().transform(Number);
const word = z.int().min(0).max(0xffff);

const schema = z.object({
  coils: values(bit),
  discreteInputs: values(bit),
  holdingRegisters: values(word),
  inputRegisters: values(word),
});

/** A unit without a map, so without names (simulator/01 §1.1). Throws for a memory out of range. */
export function createMemoryUnit(memory: SimMemory): Unit {
  // Parsing copies: the caller's memory is never changed.
  const parsed = schema.parse(memory);
  const spaces: Record<UnitSpace, Map<ModbusAddress, number> | undefined> = {
    coil: parsed.coils,
    discrete: parsed.discreteInputs,
    holding: parsed.holdingRegisters,
    input: parsed.inputRegisters,
  };

  const noName = (name: string): never => {
    throw new Error(`no such name: ${name}`);
  };

  const writeAll: Unit['writeAll'] = (space, address, written) => {
    written.forEach((value, offset) => {
      const at = modbusAddress(address + offset);
      const cells = spaces[space];
      if (!cells?.has(at)) throw new Error(`not in the memory: ${space} ${String(at)}`);
      cells.set(at, value);
    });
  };

  return {
    has: (space) => spaces[space] !== undefined,
    writable: (space, address) =>
      (space === 'coil' || space === 'holding') && spaces[space]?.has(address) === true,
    read: (space, address) => spaces[space]?.get(address),
    write(space, address, value) {
      writeAll(space, address, [value]);
    },
    writeAll,
    set: noName,
    get: noName,
    // Never calls back: a callback gets a name.
    onWrite: () => undefined,
  };
}
