import { driverId, type DriverId } from '@kapsle/module-sdk';

import type { ModbusTransportConfig } from './modbus-transport-config.js';

/** The drivers a transport links to: the one a relay goes through (05 §9). */
export function modbusLinks(transport: ModbusTransportConfig): readonly DriverId[] {
  return transport.kind === 'modbus-relay' ? [driverId(transport.driverId)] : [];
}
