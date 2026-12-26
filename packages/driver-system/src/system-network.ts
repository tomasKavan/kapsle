import { Values, type ValueType } from '@kapsle/module-sdk';

/** Interfaces and their addresses (17 §5). */
export interface SystemNetwork {
  readonly interfaces: readonly {
    readonly name: string;
    readonly mac: string;
    readonly up: boolean;
    readonly addresses: readonly {
      readonly family: string;
      readonly address: string;
      readonly prefix: number;
    }[];
  }[];
}

/** The value type of `network`. */
export const SystemNetwork: ValueType<SystemNetwork> = Values.struct({
  interfaces: Values.array(
    Values.struct({
      name: Values.string(),
      mac: Values.string(),
      up: Values.bool(),
      addresses: Values.array(
        Values.struct({
          family: Values.string(),
          address: Values.string(),
          prefix: Values.uint8(),
        }),
      ),
    }),
  ),
});
