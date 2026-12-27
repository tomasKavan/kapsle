import {
  createKit,
  type DevicePlugin,
  type DeviceType,
  type ReadingType,
} from '@kapsle/module-sdk';

/** `modbus-kit.typeInfo` (12 §11.4): which definition the config names for a unit. */
export type TypeInfoDevice = DeviceType<{
  readonly '@': ReadingType<{
    readonly definition: string;
    readonly vendor: string;
    readonly device: string;
    readonly name: string;
  }>;
}>;

const { device, reading, Values } = createKit('device');

// One object per kind: `driver-kit` refuses a second one, and `bindTypeInfo` cannot wait for the plugin.
export const typeInfoType: TypeInfoDevice = device('modbus-kit.typeInfo', {
  '@': reading(
    Values.struct({
      definition: Values.string(),
      vendor: Values.string(),
      device: Values.string(),
      name: Values.string(),
    }),
  ),
});

export const typeInfoDevice: DevicePlugin<TypeInfoDevice['fields']> = () => typeInfoType;
