import type { LocalizedText } from '@kapsle/client';
import type { ChannelType, DeviceType, MethodType, ReadingType } from '@kapsle/module-sdk';

import { notImplemented } from './not-implemented.js';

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

export const fixtureTypes: FixtureTypes = {
  get di() {
    return notImplemented();
  },
  get ro() {
    return notImplemented();
  },
  get temp() {
    return notImplemented();
  },
  get cmd() {
    return notImplemented();
  },
  get text() {
    return notImplemented();
  },
};
