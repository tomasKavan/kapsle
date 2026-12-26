import { Values, type ValueType } from '@kapsle/module-sdk';

/** CPU, RAM and storage usage with the mount layout (17 §4). */
export interface SystemLoad {
  readonly cpu: { readonly load1: number; readonly load5: number; readonly load15: number };
  readonly ram: { readonly totalKb: number; readonly usedKb: number; readonly freeKb: number };
  readonly storage: readonly {
    readonly mount: string;
    readonly device: string;
    readonly fsType: string;
    readonly totalKb: number;
    readonly usedKb: number;
    readonly freeKb: number;
  }[];
}

/** The value type of `load`. */
export const SystemLoad: ValueType<SystemLoad> = Values.struct({
  cpu: Values.struct({
    load1: Values.float32(),
    load5: Values.float32(),
    load15: Values.float32(),
  }),
  ram: Values.struct({
    totalKb: Values.uint32(),
    usedKb: Values.uint32(),
    freeKb: Values.uint32(),
  }),
  storage: Values.array(
    Values.struct({
      mount: Values.string(),
      device: Values.string(),
      fsType: Values.string(),
      totalKb: Values.uint32(),
      usedKb: Values.uint32(),
      freeKb: Values.uint32(),
    }),
  ),
});
