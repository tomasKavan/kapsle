import type { CoreKit, ValueType } from '@kapsle/module-sdk';

/** The config of the `bootstrap` api: `main.bootstrap` (03 §6.1). */
export interface BootstrapConfig {
  /** `auto` or `always` (03 §6.2); with `off` there is no instance. */
  readonly enabled: string;
  readonly listen: { readonly host: string; readonly port: number };
}

/** The schema of {@link BootstrapConfig}, over the kit's `Values`. */
export function bootstrapConfig(Values: CoreKit['Values']): ValueType<BootstrapConfig> {
  return Values.struct({
    enabled: Values.string({ enumValues: ['auto', 'always'] }),
    listen: Values.struct(
      {
        host: Values.string({ default: '0.0.0.0' }),
        port: Values.uint16({ min: 1, default: 8088 }),
      },
      { label: 'Listen', default: {} },
    ),
  });
}
