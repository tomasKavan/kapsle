import type { DevicePlugin, DeviceType, MethodType } from '@kapsle/module-sdk';

// The `device` plugins of the six methods (10 §3): the manifest names each by its export.

/** One method on the device's own tail. */
type KvMethodDevice<R, A = void, E extends string = never> = DeviceType<{
  readonly '@': MethodType<R, A, E>;
}>;

interface KeyArgs {
  readonly key: string;
}

interface SetArgs extends KeyArgs {
  readonly value: unknown;
  readonly sensitive: boolean | undefined;
}

type BatchOp = ({ readonly op: 'set' } & SetArgs) | ({ readonly op: 'delete' } & KeyArgs);

export type KvGet = KvMethodDevice<unknown, KeyArgs, 'key-not-found'>;
export type KvHas = KvMethodDevice<boolean, KeyArgs>;
export type KvSet = KvMethodDevice<unknown, SetArgs>;
export type KvDelete = KvMethodDevice<boolean, KeyArgs>;
export type KvList = KvMethodDevice<unknown>;
export type KvBatch = KvMethodDevice<boolean, { readonly ops: readonly BatchOp[] }>;

export const kvGet: DevicePlugin<KvGet['fields']> = ({ device, method, Values }) =>
  device('kv.get', {
    '@': method('none', Values.json(), Values.struct({ key: Values.string() }), {
      errorKinds: ['key-not-found'],
    }),
  });

export const kvHas: DevicePlugin<KvHas['fields']> = ({ device, method, Values }) =>
  device('kv.has', {
    '@': method('none', Values.bool(), Values.struct({ key: Values.string() })),
  });

export const kvSet: DevicePlugin<KvSet['fields']> = ({ device, method, Values }) =>
  device('kv.set', {
    '@': method(
      'mutates',
      Values.json(),
      Values.struct({
        key: Values.string(),
        value: Values.json(),
        sensitive: Values.optional(Values.bool()),
      }),
    ),
  });

export const kvDelete: DevicePlugin<KvDelete['fields']> = ({ device, method, Values }) =>
  device('kv.delete', {
    '@': method('mutates', Values.bool(), Values.struct({ key: Values.string() })),
  });

export const kvList: DevicePlugin<KvList['fields']> = ({ device, method, Values }) =>
  device('kv.list', { '@': method('none', Values.json()) });

export const kvBatch: DevicePlugin<KvBatch['fields']> = ({ device, method, Values }) =>
  device('kv.batch', {
    '@': method(
      'mutates',
      Values.bool(),
      Values.struct({
        ops: Values.array(
          Values.union('op', {
            set: Values.struct({
              key: Values.string(),
              value: Values.json(),
              sensitive: Values.optional(Values.bool()),
            }),
            delete: Values.struct({ key: Values.string() }),
          }),
        ),
      }),
    ),
  });
