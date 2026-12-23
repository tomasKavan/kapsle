import type { DriverId } from '@kapsle/module-sdk';

/** `<runtimeDir>/links/<driverId>.sock`, the one socket a driver listens on (05 §11). */
export function linkSocketPath(runtimeDir: string, driverId: DriverId): string {
  throw new Error('NotImplemented', { cause: [runtimeDir, driverId] });
}
