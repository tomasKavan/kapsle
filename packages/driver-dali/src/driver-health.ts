import type { HealthState } from '@kapsle/driver-kit';

import type { DaliBusHealth } from './dali-bus-health.js';

/** 18 §7.2: what each state of a bus means for the driver. */
const OF_BUS: Record<DaliBusHealth['state'], HealthState> = {
  online: 'ok',
  unknown: 'degraded',
  probing: 'degraded',
  degraded: 'degraded',
  offline: 'offline',
};

/** The state of the driver: the worst of its buses. */
export function driverState(buses: readonly DaliBusHealth[]): HealthState {
  const states = new Set(buses.map((bus) => OF_BUS[bus.state]));
  if (states.has('offline')) return 'offline';
  return states.has('degraded') ? 'degraded' : 'ok';
}
