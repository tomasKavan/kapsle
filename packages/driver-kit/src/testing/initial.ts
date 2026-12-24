import type { Value } from '@kapsle/client';

import type { DeviceFields } from '../device-fields.js';

/** The wire values a fixture device starts with, by field. */
export type Initial<F extends DeviceFields> = { readonly [K in keyof F]?: Value };
