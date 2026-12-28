import { createKit, type DevicePlugin, type DeviceType, type MethodType } from '@kapsle/module-sdk';

import { DALI_BUS_EXCEPTION_KINDS, type DaliBusExceptionKind } from './dali-bus-exception-kind.js';
import { DiscoverResultCodec, type DiscoverResult } from './discover-result.js';

/** The type of `DALI_COMMISSIONING`. */
export type DaliCommissioning = DeviceType<{
  /** Answers the next device of the bus that has no short address. */
  readonly discoverNextDevice: MethodType<
    DiscoverResult,
    { readonly busIndex: number },
    DaliBusExceptionKind
  >;
  /** Gives the device found last the short address `addr`. */
  readonly setShortAddress: MethodType<
    void,
    { readonly busIndex: number; readonly addr: number },
    DaliBusExceptionKind | 'no-device' | 'verify-failed'
  >;
  /** Takes the short address `addr` away from its device. */
  readonly freeShortAddress: MethodType<
    void,
    { readonly busIndex: number; readonly addr: number },
    DaliBusExceptionKind
  >;
  /** Takes the short address away from every device of the bus. */
  readonly freeAllShortAddresses: MethodType<
    void,
    { readonly busIndex: number },
    DaliBusExceptionKind
  >;
  /** Binds the gear and stores its record; on a saved gear it changes the label (18 §11.1). */
  readonly saveDevice: MethodType<
    void,
    { readonly busIndex: number; readonly shortAddr: number; readonly label: string | undefined }
  >;
  /** Unbinds the gear and deletes its record. */
  readonly removeGear: MethodType<void, { readonly busIndex: number; readonly shortAddr: number }>;
}>;

const { device, method, Values } = createKit('device');

const bus = { busIndex: Values.uint32() };
const gear = { ...bus, shortAddr: Values.uint8({ min: 0, max: 63 }) };
const address = { ...bus, addr: Values.uint8({ min: 0, max: 63 }) };
const errorKinds = DALI_BUS_EXCEPTION_KINDS;

/** `dali.commissioning`: the methods of the `commissioning` tail (18 §11). */
export const DALI_COMMISSIONING: DaliCommissioning = device('dali.commissioning', {
  discoverNextDevice: method('mutates', DiscoverResultCodec, Values.struct(bus), { errorKinds }),
  setShortAddress: method('mutates', Values.void, Values.struct(address), {
    errorKinds: [...errorKinds, 'no-device', 'verify-failed'],
  }),
  freeShortAddress: method('mutates', Values.void, Values.struct(address), { errorKinds }),
  freeAllShortAddresses: method('mutates', Values.void, Values.struct(bus), { errorKinds }),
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
