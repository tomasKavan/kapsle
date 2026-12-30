import type { ModbusHealth } from './modbus-health.js';

/** The state of a whole line from the states of the units asked so far (11 §4, Health). */
export function lineState(units: readonly ModbusHealth['state'][]): ModbusHealth['state'] {
  if (units.length === 0) return 'unknown';
  if (units.every((state) => state === 'online')) return 'online';
  if (units.every((state) => state === 'offline' || state === 'probing')) return 'offline';
  return 'degraded';
}
