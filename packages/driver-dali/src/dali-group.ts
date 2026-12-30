import {
  createKit,
  type ChannelType,
  type DevicePlugin,
  type DeviceType,
  type MethodType,
  type ReadingType,
} from '@kapsle/module-sdk';

import { controlFields } from './control-fields.js';
import type { DaliBusExceptionKind } from './dali-bus-exception-kind.js';
import type { DaliLevelSet } from './dali-level-set.js';

/** The type of the `DaliGroup` device. */
export type DaliGroup = DeviceType<{
  readonly '@': ChannelType<{ readonly intensity: number }, DaliLevelSet, DaliBusExceptionKind>;
  readonly fadeTime: ChannelType<number, number, DaliBusExceptionKind>;
  readonly fadeRate: ChannelType<number, number, DaliBusExceptionKind>;
  /** The lowest `minLevel` of the current members (18 §9.4). */
  readonly minLevel: ReadingType<number>;
  /** The highest `maxLevel` of the current members (18 §9.4). */
  readonly maxLevel: ReadingType<number>;
  readonly powerOnLevel: ChannelType<number, number, DaliBusExceptionKind>;
  readonly systemFailureLevel: ChannelType<number, number, DaliBusExceptionKind>;
  /** `up`, `down` or `none`: whether a ramp loop runs (18 §9.3). */
  readonly dimming: ReadingType<string>;
  readonly up: MethodType<void>;
  readonly down: MethodType<void>;
  readonly stop: MethodType<void>;
}>;

const { device, reading, Values } = createKit('device');

const level = Values.uint8();

/** `dali.group`: one of the 16 groups of a bus (18 §9.4). */
export const DaliGroup: DaliGroup = device('dali.group', {
  ...controlFields,
  minLevel: reading(level),
  maxLevel: reading(level),
});

/** The `device` plugin the manifest names. */
export const daliGroupDevice: DevicePlugin<DaliGroup['fields']> = () => DaliGroup;
