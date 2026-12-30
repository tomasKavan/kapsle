import { describe, expect, it } from 'vitest';

import { checkNodeVersion } from './node-version.js';

describe('the Node check of `kapsle run`', () => {
  it.each(['22.11.0', '23.9.0', '18.20.4', '9.11.2'])(
    '[basics/01 §3.1] Node %s is refused with a message that names it',
    (version) => {
      const result = checkNodeVersion(version);

      expect(result.ok).toBe(false);
      if (result.ok) return;
      expect(result.message).toContain(version);
    },
  );

  it.each(['24.0.0', '24.24.0', '25.1.0', '100.0.0'])(
    '[basics/01 §3.1] Node %s passes',
    (version) => {
      expect(checkNodeVersion(version)).toEqual({ ok: true });
    },
  );
});
