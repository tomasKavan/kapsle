import type { DevicePlugin, DeviceType, MethodType } from '@kapsle/module-sdk';

import type { OnewireCandidate } from './onewire-candidate.js';

/** The device of `CALL <driver>:discover` (16 §5.1). */
export type DiscoverDevice = DeviceType<{
  readonly '@': MethodType<readonly OnewireCandidate[]>;
}>;

export const discoverDevice: DevicePlugin<DiscoverDevice['fields']> = ({
  device,
  method,
  Values,
}) => {
  const Feature = Values.struct({
    attribute: Values.string(),
    kind: Values.string(),
    enabled: Values.bool(),
  });
  const Candidate = Values.struct({
    romId: Values.string(),
    familyCode: Values.string(),
    present: Values.bool(),
    adopted: Values.bool(),
    definition: Values.optional(
      Values.struct({
        id: Values.string(),
        name: Values.string(),
        features: Values.array(Feature),
      }),
    ),
  });
  return device('onewire.discover', { '@': method('mutates', Values.array(Candidate)) });
};
