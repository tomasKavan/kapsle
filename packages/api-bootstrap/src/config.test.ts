import { checkValue, type Value } from '@kapsle/module-sdk';
import { describe, expect, it } from 'vitest';

import { bootstrapPlugin } from './index.js';
import { apiKit } from './testing/start-bootstrap-fixtures.js';

async function config() {
  const descriptor = await bootstrapPlugin(apiKit());
  return descriptor.config;
}

/** What `main` says about `main.bootstrap` (02 §7 step 3): limits bind. */
async function issues(wire: Value) {
  const { schema } = await config();
  return checkValue(schema, wire, { limits: 'binding' });
}

describe('the config of the `bootstrap` api', () => {
  it.each(['auto', 'always'])('[03 §6.1] `enabled: %s` is accepted', async (enabled) => {
    expect(await issues({ enabled, listen: {} })).toEqual([]);
  });

  it.each([{ enabled: 'off' }, { enabled: 'yes' }, {}])(
    '[03 §6.1] %j is rejected',
    async (wire) => {
      expect(await issues({ ...wire, listen: {} })).not.toEqual([]);
    },
  );

  it('[03 §6.1] `listen` defaults to 0.0.0.0:8088', async () => {
    const { codec } = await config();

    expect(codec.decode({ enabled: 'auto', listen: {} }).listen).toEqual({
      host: '0.0.0.0',
      port: 8088,
    });
  });

  it('[03 §6.1] `listen` may be left out of the config', async () => {
    const { codec } = await config();
    const wire = { enabled: 'auto' };

    expect(await issues(wire)).toEqual([]);
    expect(codec.decode(wire).listen).toEqual({ host: '0.0.0.0', port: 8088 });
  });

  it('[03 §6.1] port 0 is rejected', async () => {
    expect(await issues({ enabled: 'auto', listen: { port: 0 } })).not.toEqual([]);
    expect(await issues({ enabled: 'auto', listen: { port: 1 } })).toEqual([]);
  });
});
