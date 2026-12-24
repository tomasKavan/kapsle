import { join } from 'node:path';

import type { DriverId } from '@kapsle/module-sdk';

/** `<runtimeDir>/links/<driverId>.sock`, the one socket a driver listens on (05 §11). */
export function linkSocketPath(runtimeDir: string, driverId: DriverId): string {
  return join(runtimeDir, 'links', `${driverId}.sock`);
}
