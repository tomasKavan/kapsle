import { Values, type ValueType } from '@kapsle/module-sdk';

/** Host and hardware identity, OS and package versions (17 §3). */
export interface SystemInfo {
  readonly hostname: string;
  readonly machineId: string;
  readonly kapsleVersion: string;
  readonly osVersion: string;
  readonly packages: readonly { readonly name: string; readonly version: string }[];
  /** Absent while unresolved (17 §3.1). */
  readonly hardware?:
    { readonly model: string; readonly family: string; readonly serialNumber: string } | undefined;
  readonly bootTime: Date;
}

/** The value type of `info`. */
export const SystemInfo: ValueType<SystemInfo> = Values.struct({
  hostname: Values.string(),
  machineId: Values.string(),
  kapsleVersion: Values.string(),
  osVersion: Values.string(),
  packages: Values.array(Values.struct({ name: Values.string(), version: Values.string() })),
  hardware: Values.optional(
    Values.struct({
      model: Values.string(),
      family: Values.string(),
      serialNumber: Values.string(),
    }),
  ),
  bootTime: Values.timestamp(),
});
