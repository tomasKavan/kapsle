import {
  createKit,
  type ChannelType,
  type DevicePlugin,
  type DeviceType,
  type MethodType,
  type ReadingType,
} from '@kapsle/module-sdk';

import { DALI_BUS_EXCEPTION_KINDS, type DaliBusExceptionKind } from './dali-bus-exception-kind.js';
import { DaliLevelSetCodec, type DaliLevelSet } from './dali-level-set.js';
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

const { device, channel, method, reading, Values } = createKit('device');

// `channel()` takes no `errorKinds` (09 §3.1).
const refusable = { errorKinds: DALI_BUS_EXCEPTION_KINDS };
const fade = Values.uint8({ min: 0, max: 15 });
const level = Values.uint8();
const groupNumber = Values.uint8({ min: 0, max: 15 });

/** `dali.gear`: one control gear of a bus (18 §9.1). */
export const DaliGear: DaliGear = device('dali.gear', {
  '@': {
    ...channel(Values.struct({ intensity: Values.uint8({ min: 0, max: 254 }) }), {
      subscribe: true,
      set: DaliLevelSetCodec,
    }),
    ...refusable,
  },
  fadeTime: { ...channel(fade), ...refusable },
  fadeRate: { ...channel(fade), ...refusable },
  minLevel: { ...channel(level), ...refusable },
  maxLevel: { ...channel(level), ...refusable },
  powerOnLevel: { ...channel(level), ...refusable },
  systemFailureLevel: { ...channel(level), ...refusable },
  groups: { ...channel(Values.array(groupNumber)), ...refusable },
  status: reading(DaliStatusBitsCodec, { subscribe: true }),
  dimming: reading(Values.string({ enumValues: ['up', 'down', 'none'] }), { subscribe: true }),
  up: method('mutates', Values.void),
  down: method('mutates', Values.void),
  stop: method('mutates', Values.void),
});

/** The `device` plugin the manifest names. */
export const daliGearDevice: DevicePlugin<DaliGear['fields']> = () => DaliGear;
