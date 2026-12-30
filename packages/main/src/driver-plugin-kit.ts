import type { DriverKitLib } from '@kapsle/driver-kit';
import type { createLineTransport } from '@kapsle/line-kit';
import type { ModbusLib } from '@kapsle/modbus-kit';

/** The owner kit of the `driver` kind: one namespace per library a driver builds on (04 §5.1a). */
export interface DriverPluginKit {
  readonly driverKit: DriverKitLib;
  readonly modbus: ModbusLib;
  readonly line: { readonly createLineTransport: typeof createLineTransport };
}
