import {
  createKit,
  type ChannelType,
  type DevicePlugin,
  type DeviceType,
  type MethodType,
  type ReadingType,
} from '@kapsle/module-sdk';

import { controlFields } from './control-fields.js';
import { DALI_BUS_EXCEPTION_KINDS, type DaliBusExceptionKind } from './dali-bus-exception-kind.js';
import type { DaliLevelSet } from './dali-level-set.js';
import { DaliStatusBitsCodec, type DaliStatusBits } from './queries.js';

/** The type of the `DaliGear` device. */
export type DaliGear = DeviceType<{
  readonly '@': ChannelType<{ readonly intensity: number }, DaliLevelSet, DaliBusExceptionKind>;
  readonly fadeTime: ChannelType<number, number, DaliBusExceptionKind>;
  readonly fadeRate: ChannelType<number, number, DaliBusExceptionKind>;
  readonly minLevel: ChannelType<number, number, DaliBusExceptionKind>;
  readonly maxLevel: ChannelType<number, number, DaliBusExceptionKind>;
  readonly powerOnLevel: ChannelType<number, number, DaliBusExceptionKind>;
  readonly systemFailureLevel: ChannelType<number, number, DaliBusExceptionKind>;
  /** The group numbers of the gear on its own bus, never a bitmask (18 §9.1). */
  readonly groups: ChannelType<readonly number[], readonly number[], DaliBusExceptionKind>;
  readonly status: ReadingType<DaliStatusBits>;
  /** `up`, `down` or `none`: whether a ramp loop runs (18 §9.3). */
  readonly dimming: ReadingType<string>;
  readonly up: MethodType<void>;
  readonly down: MethodType<void>;
  readonly stop: MethodType<void>;
}>;

const { device, channel, reading, Values } = createKit('device');

// `channel()` takes no `errorKinds` (09 §3.1).
const refusable = { errorKinds: DALI_BUS_EXCEPTION_KINDS };
const level = Values.uint8();
const groupNumber = Values.uint8({ min: 0, max: 15 });

/** `dali.gear`: one control gear of a bus (18 §9.1). */
export const DaliGear: DaliGear = device('dali.gear', {
  ...controlFields,
  minLevel: { ...channel(level), ...refusable },
  maxLevel: { ...channel(level), ...refusable },
  groups: { ...channel(Values.array(groupNumber)), ...refusable },
  status: reading(DaliStatusBitsCodec, { subscribe: true }),
});

/** The `device` plugin the manifest names. */
export const daliGearDevice: DevicePlugin<DaliGear['fields']> = () => DaliGear;
