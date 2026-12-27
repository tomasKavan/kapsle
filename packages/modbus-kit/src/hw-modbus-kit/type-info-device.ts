import type { DevicePlugin, DeviceType, ReadingType } from '@kapsle/module-sdk';

/** `modbus-kit.typeInfo` (12 §11.4): which definition the config names for a unit. */
export type TypeInfoDevice = DeviceType<{
  readonly '@': ReadingType<{
    readonly definition: string;
    readonly vendor: string;
    readonly device: string;
    readonly name: string;
  }>;
}>;

export const typeInfoDevice: DevicePlugin<TypeInfoDevice['fields']> = () => {
  throw new Error('NotImplemented: modbus-kit.typeInfo');
};
