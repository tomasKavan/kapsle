import type { DriverKitLib } from '@kapsle/driver-kit';
import type { ModbusLib } from '@kapsle/modbus-kit';

/** What the `onboard` factory takes from the `driver` kit (04 §5.1a). */
export interface OnboardKit {
  readonly driverKit: DriverKitLib;
  readonly modbus: ModbusLib;
}
