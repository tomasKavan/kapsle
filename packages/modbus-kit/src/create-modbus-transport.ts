import type { LineTransport } from '@kapsle/line-kit';
import type { InstanceContext } from '@kapsle/module-sdk';

import type { ModbusTransportConfig } from './modbus-transport-config.js';
import type { ModbusTransport } from './modbus-transport.js';

/**
 * The engine of 11 §4. Nothing is opened before `open()`.
 *
 * @param deps `line` replaces the line `config` would build: the seam of the engine's tests
 */
export function createModbusTransport(
  config: ModbusTransportConfig,
  ctx: InstanceContext,
  deps?: { readonly line?: LineTransport },
): ModbusTransport {
  throw new Error('NotImplemented', { cause: { config, ctx, deps } });
}
