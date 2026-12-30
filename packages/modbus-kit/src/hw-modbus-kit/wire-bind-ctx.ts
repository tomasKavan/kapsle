import type { CallOutcome } from '@kapsle/module-sdk';

import type { ModbusExceptionKind } from '../modbus-exception-kind.js';
import type { ModbusTransport } from '../modbus-transport.js';
import type { ScanCache } from './scan-cache.js';

/** What the handlers of one unit talk to (12 §13). */
export interface WireBindCtx {
  readonly tx: ModbusTransport;
  readonly unitId: number;
  readonly cache: ScanCache;
  /**
   * What a `CALL` answers after this write (12 §8): `timeout` and `unreachable` resolve, by the
   * table of 12 §7. A method of several writes answers a later failure itself.
   *
   * @throws RejectedPayload when the device refused the write
   */
  outcomeOf(write: CallOutcome<unknown, ModbusExceptionKind>): CallOutcome<void>;
}
