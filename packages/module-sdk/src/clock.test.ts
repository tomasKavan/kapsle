import { describe } from 'vitest';

import { SystemClock } from './system-clock.js';
import { clockContract } from './testing/contract/clock-contract.js';
import { FakeClock } from './testing/fake-clock.js';

describe('[07 §8.1] FakeClock', () => {
  clockContract(() => {
    const clock = new FakeClock();
    return { clock, elapse: (ms) => clock.advance(ms) };
  });
});

// Really waits a few milliseconds: the one test allowed to (07 §8.1).
describe('[07 §8.1] SystemClock', () => {
  clockContract(() => ({ clock: new SystemClock(), elapse: () => Promise.resolve() }));
});
