import type { Loaded, ResolvedDefinition, UnresolvedDefinition } from '@kapsle/hw-definitions';
import type { LocalizedText } from '@kapsle/module-sdk';

import type { BoundDefinition } from './bound-definition.js';
import type { HandshakeResult } from './handshake-result.js';
import type { ModbusHandshake } from './modbus-handshake.js';
import type { ModbusKindBinder } from './modbus-kind-binder.js';
import type { RateTable } from './rate-table.js';

/** Binds hardware definitions over one transport (12 §13). */
export interface HwModbusKit {
  /** Finds the `DeviceType` and binder of every kind, then resolves the addresses (38 §5). */
  resolveDefinition(def: UnresolvedDefinition): Promise<Loaded<ResolvedDefinition>>;
  /** The `modbus-binder` plugin of a kind (12 §8). */
  resolveBinder(kind: string): Promise<ModbusKindBinder>;
  /** The `modbus-handshake` plugin of a name (12 §10). */
  resolveHandshake(name: string): Promise<ModbusHandshake>;
  /** One attempt; the owning driver retries (12 §10). */
  handshake(unitId: number, def: UnresolvedDefinition): Promise<HandshakeResult>;
  /**
   * Binds every device of the unit at once, in group `<unitId>` labelled `unitLabel`; every tail
   * starts with `<unitId>.`. They are `unreachable` until `markReady()`, and the kit emits their
   * values itself (12 §9). `def` must come from `resolveDefinition()`.
   */
  bindDefinition(
    unitId: number,
    def: ResolvedDefinition,
    rates: RateTable,
    unitLabel: LocalizedText,
  ): BoundDefinition;
  /** Binds `<unitId>.typeInfo` from config alone and defines group `<unitId>` (12 §4, §11.4). */
  bindTypeInfo(unitId: number, def: UnresolvedDefinition, unitLabel: LocalizedText): void;
}
