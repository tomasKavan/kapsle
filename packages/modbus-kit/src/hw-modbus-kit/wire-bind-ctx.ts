import type { ModbusTransport } from '../modbus-transport.js';
import type { ScanCache } from './scan-cache.js';

/** What the handlers of one unit talk to (12 §13). */
export interface WireBindCtx {
  readonly tx: ModbusTransport;
  readonly unitId: number;
  readonly cache: ScanCache;
}
