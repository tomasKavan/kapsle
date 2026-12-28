import { createKit, type DevicePlugin, type DeviceType, type MethodType } from '@kapsle/module-sdk';

/** The type of `DALI_COMMISSIONING`. */
export type DaliCommissioning = DeviceType<{
  /** Binds the gear and stores its record; on a saved gear it changes the label (18 §11.1). */
  readonly saveDevice: MethodType<
    void,
    { readonly busIndex: number; readonly shortAddr: number; readonly label: string | undefined }
  >;
  /** Unbinds the gear and deletes its record. */
  readonly removeGear: MethodType<void, { readonly busIndex: number; readonly shortAddr: number }>;
}>;

const { device, method, Values } = createKit('device');

const gear = {
  busIndex: Values.uint32(),
  shortAddr: Values.uint8({ min: 0, max: 63 }),
};

/** `dali.commissioning`: the methods of the `commissioning` tail (18 §11). */
export const DALI_COMMISSIONING: DaliCommissioning = device('dali.commissioning', {
  saveDevice: method(
    'mutates',
    Values.void,
    Values.struct({ ...gear, label: Values.optional(Values.string()) }),
  ),
  removeGear: method('mutates', Values.void, Values.struct(gear)),
});

/** The `device` plugin the manifest names. */
export const daliCommissioningDevice: DevicePlugin<DaliCommissioning['fields']> = () =>
  DALI_COMMISSIONING;
