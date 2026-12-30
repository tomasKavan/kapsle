import type { AdoptedOnewireDevice } from './adopted-onewire-device.js';

/** What a `store` of `given` leaves of the record `old` (16 §5): merged, never replaced. */
export function mergeAdoptedDevice(
  old: AdoptedOnewireDevice | undefined,
  given: AdoptedOnewireDevice,
): AdoptedOnewireDevice {
  const label = given.label ?? old?.label;
  const endpoints = { ...old?.endpoints };
  for (const [attribute, changes] of Object.entries(given.endpoints ?? {})) {
    endpoints[attribute] = { ...endpoints[attribute], ...changes };
  }
  return {
    ...(label === undefined ? {} : { label }),
    ...(Object.keys(endpoints).length === 0 ? {} : { endpoints }),
  };
}
