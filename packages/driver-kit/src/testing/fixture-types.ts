import type { LocalizedText } from '@kapsle/client';
import {
  createKit,
  type ChannelType,
  type DeviceType,
  type MethodType,
  type ReadingType,
} from '@kapsle/module-sdk';

const { device, reading, channel, method, Values } = createKit('device');

/** The `DeviceType`s of `driver-kit`'s own fixtures (09 §8.1), each a single `'@'`. */
export interface FixtureTypes {
  /** A boolean `reading`. */
  readonly di: DeviceType<{ readonly '@': ReadingType<boolean> }>;
  /** A boolean `channel`. */
  readonly ro: DeviceType<{ readonly '@': ChannelType<boolean> }>;
  /** A numeric `reading`. */
  readonly temp: DeviceType<{ readonly '@': ReadingType<number> }>;
  /** A `method` from a string to a string; it may refuse with `refused`. */
  readonly cmd: DeviceType<{ readonly '@': MethodType<string, string, 'refused'> }>;
  /** A `reading` of `LocalizedText`. */
  readonly text: DeviceType<{ readonly '@': ReadingType<LocalizedText> }>;
}

/** The fixture types of 09 §8.1. */
export const fixtureTypes: FixtureTypes = {
  di: device('fixture.di', { '@': reading(Values.bool(), { subscribe: true }) }),
  ro: device('fixture.ro', { '@': channel(Values.bool(), { subscribe: true }) }),
  temp: device('fixture.temp', { '@': reading(Values.float32(), { subscribe: true }) }),
  cmd: device('fixture.cmd', {
    '@': method('mutates', Values.string(), Values.string(), { errorKinds: ['refused'] }),
  }),
  text: device('fixture.text', { '@': reading(Values.text(), { subscribe: true }) }),
};
