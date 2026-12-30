import type { ChipDefinition } from '@kapsle/hw-definitions';

import type { AdoptedOnewireDevice } from './adopted-onewire-device.js';

/** As `store` left it, else the default of the feature (16 §4, §5). */
export function isFeatureEnabled(
  record: AdoptedOnewireDevice | undefined,
  { attribute, disabled }: ChipDefinition['features'][number],
): boolean {
  return record?.endpoints?.[attribute]?.enabled ?? !disabled;
}
