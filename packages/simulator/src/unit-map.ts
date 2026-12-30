import type { ModbusAddress } from './modbus-address.js';

/** The Modbus spaces a vendor map fills: `Coils`, `Registers` (holding), `InputRegisters`. */
export type Space = 'coil' | 'holding' | 'input';

/** What a master can ask for: only a unit from a memory has discrete inputs. */
export type UnitSpace = Space | 'discrete';

/** The spaces made of 16-bit registers. */
export type RegisterSpace = Exclude<Space, 'coil'>;

/** One row of a vendor map (simulator/03 §2). `writable`: its `R/W` column holds a `W`. */
export type MapItem =
  | {
      readonly kind: 'coil';
      readonly name: string;
      readonly address: ModbusAddress;
      readonly writable: boolean;
    }
  | {
      /** A register row with `Start Bit Nr.`. */
      readonly kind: 'bit';
      readonly name: string;
      readonly space: RegisterSpace;
      readonly address: ModbusAddress;
      readonly bit: number;
      readonly writable: boolean;
    }
  | {
      /** `word`: `Word`, or `MixedBits` without a start bit. `dword` and `real` take two registers. */
      readonly kind: 'word' | 'dword' | 'real';
      readonly name: string;
      readonly space: RegisterSpace;
      /** The first register: the low word. */
      readonly address: ModbusAddress;
      readonly writable: boolean;
    }
  | {
      /** `Reserved - Do Not Use`: no name, reads 0, writes are ignored. */
      readonly kind: 'reserved';
      readonly space: Space;
      readonly address: ModbusAddress;
      /** Registers or coils taken. */
      readonly count: number;
    };

/** The rows of one section of a map, in file order: coils first, then registers. */
export interface UnitMap {
  readonly items: readonly MapItem[];
}
