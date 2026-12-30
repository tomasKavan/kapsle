import type { ModbusHealth } from '../modbus-health.js';

/** One definition bound for one unit (12 §13). */
export interface BoundDefinition {
  readonly unitId: number;
  /** The transport's health of the unit (11 §4). */
  health(): ModbusHealth;
  /** The handshake succeeded: starts the scan loop; handlers answer from the cache. */
  markReady(): void;
  /** Tears down every device the call bound and stops its scan loop. */
  unbind(): void;
}
