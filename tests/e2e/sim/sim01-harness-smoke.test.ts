import { afterAll, expect } from 'vitest';

import { e2e, makeConfig } from '../harness/define.js';

const config = makeConfig({
  id: 'harness-smoke',
  title: 'the E2E harness runs a case',
  description: 'Smoke test of the e2e-sim project and the test factory',
});

e2e(config, (test) => {
  const dirs: string[] = [];

  test('[basics/03 §2.1] the e2e-sim project finds a test in sim/ and it passes', () => {
    expect(config).toMatchObject({ id: 'harness-smoke', title: 'the E2E harness runs a case' });
  });

  test.for(['first', 'second'])(
    '[basics/03 §2.1] a test made by the factory gets its own test context (%s)',
    (_, { ctx }) => {
      expect(ctx.dir).toEqual(expect.any(String));
      dirs.push(ctx.dir);
    },
  );

  afterAll(() => {
    // Not `toBe(2)`: a filtered run may hold fewer than two.
    expect(new Set(dirs).size).toBe(dirs.length);
  });
});
