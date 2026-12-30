import type { ValuesApi, ValueType } from '@kapsle/module-sdk';

import type { OnboardConfig } from './onboard-config.js';

/** The config of 14 §2, over the `Values` of the factory's kit. */
export function onboardConfigSchema(Values: ValuesApi): ValueType<OnboardConfig> {
  const Transport = Values.struct(
    {
      kind: Values.string({ enumValues: ['modbus-tcp'], default: 'modbus-tcp' }),
      host: Values.string({ label: 'Host' }),
      port: Values.uint16({ label: 'Port', min: 1, default: 502 }),
      timeoutMs: Values.optional(Values.uint32({ label: 'Timeout', unit: 'ms', min: 1 })),
      maxFailures: Values.optional(Values.uint8({ label: 'Failures until offline', min: 1 })),
      probeMs: Values.optional(
        Values.uint32({ label: 'Probe period of an offline unit', unit: 'ms', min: 1 }),
      ),
    },
    { label: 'Transport' },
  );
  const Devices = Values.array(
    Values.struct({
      unit: Values.uint8({ label: 'Unit' }),
      definition: Values.string({ label: 'Definition' }),
    }),
    { label: 'Devices' },
  );
  const Rates = Values.record(Values.uint32({ unit: 'ms', min: 1 }), {
    label: 'Scan rates',
    hint: 'rate name → period',
  });
  return Values.union('source', {
    autogen: Values.struct(
      { rates: Values.optional(Rates) },
      { label: 'This box, from autogen-onboard.yaml' },
    ),
    manual: Values.struct(
      { transport: Transport, devices: Devices, rates: Values.optional(Rates) },
      { label: 'Manual' },
    ),
  });
}
