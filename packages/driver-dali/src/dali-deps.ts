import type { createLineTransport } from '@kapsle/line-kit';
import type { createModbusTransport } from '@kapsle/modbus-kit';

/** What a test replaces in the `dali` driver (basics/03 §1.1.6); absent means the real one. */
export interface DaliDeps {
  readonly createLineTransport?: typeof createLineTransport;
  readonly createModbusTransport?: typeof createModbusTransport;
}
