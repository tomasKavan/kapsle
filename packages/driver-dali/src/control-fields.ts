import { createKit, type ChannelType, type MethodType, type ReadingType } from '@kapsle/module-sdk';

import { DALI_BUS_EXCEPTION_KINDS, type DaliBusExceptionKind } from './dali-bus-exception-kind.js';
import { DaliLevelSetCodec, type DaliLevelSet } from './dali-level-set.js';

type Setting = ChannelType<number, number, DaliBusExceptionKind>;

/** The fields `dali.gear` and `dali.group` have alike (18 §9.1, §9.4). */
export interface ControlFields {
  readonly '@': ChannelType<{ readonly intensity: number }, DaliLevelSet, DaliBusExceptionKind>;
  readonly fadeTime: Setting;
  readonly fadeRate: Setting;
  readonly powerOnLevel: Setting;
  readonly systemFailureLevel: Setting;
  readonly dimming: ReadingType<string>;
  readonly up: MethodType<void>;
  readonly down: MethodType<void>;
  readonly stop: MethodType<void>;
}

const { channel, method, reading, Values } = createKit('device');

// `channel()` takes no `errorKinds` (09 §3.1).
const refusable = { errorKinds: DALI_BUS_EXCEPTION_KINDS };
const fade = Values.uint8({ min: 0, max: 15 });
const level = Values.uint8();

export const controlFields: ControlFields = {
  '@': {
    ...channel(Values.struct({ intensity: Values.uint8({ min: 0, max: 254 }) }), {
      subscribe: true,
      set: DaliLevelSetCodec,
    }),
    ...refusable,
  },
  fadeTime: { ...channel(fade), ...refusable },
  fadeRate: { ...channel(fade), ...refusable },
  powerOnLevel: { ...channel(level), ...refusable },
  systemFailureLevel: { ...channel(level), ...refusable },
  dimming: reading(Values.string({ enumValues: ['up', 'down', 'none'] }), { subscribe: true }),
  up: method('mutates', Values.void),
  down: method('mutates', Values.void),
  stop: method('mutates', Values.void),
};
