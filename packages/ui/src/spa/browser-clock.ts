import type { Clock } from '@kapsle/module-sdk';

import { notImplemented } from './not-implemented.js';

/** The `Clock` of a browser: `SystemClock` needs Node. */
export const browserClock: Clock = {
  now: () => notImplemented('browserClock.now'),
  sleep: (ms, signal) => notImplemented('browserClock.sleep', ms, signal),
};
