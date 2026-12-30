import { join } from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import { FakeOwserver } from './testing/fake-owserver.js';
import { autogenFile, boot, cleanUp, create, type Built } from './testing/onewire-fixtures.js';

afterEach(cleanUp);

const AUTOGEN = { source: 'autogen' } as const;

/** `configure()` rejects, naming the file and its writer; the factory is not called. */
async function expectRefused(built: Built): Promise<void> {
  const error: unknown = await built.instance.configure(AUTOGEN).then(
    () => undefined,
    (reason: unknown) => reason,
  );

  expect(error).toBeInstanceOf(Error);
  const message = error instanceof Error ? error.message : '';
  expect(message).toContain(join(built.configDir, 'autogen-onewire.yaml'));
  expect(message).toContain('kapsle-unipi');
  expect(built.endpoints).toEqual([]);
}

describe('autogen-onewire.yaml', () => {
  it('[16 §10] `host` and `port` of the file reach the `owserver` factory', async () => {
    const transport = { kind: 'owserver', host: '10.1.2.3', port: 4310 };

    const built = await boot({ autogen: autogenFile({ transport }) }, AUTOGEN);

    expect(built.endpoints).toEqual([{ host: '10.1.2.3', port: 4310 }]);
  });

  it('[16 §3] a missing file rejects `configure()`', async () => {
    await expectRefused(await create());
  });

  it('[16 §10] a file without `transport` rejects `configure()`', async () => {
    await expectRefused(await create({ autogen: autogenFile({ transport: undefined }) }));
  });

  it.each([
    ['not YAML', 'schema: 1\ntransport: [unclosed\n'],
    ['another `schema`', autogenFile({ schema: 2 })],
    ['another `kind`', autogenFile({ transport: { kind: 'w1', host: 'h', port: 4304 } })],
  ])('[16 §3] a file that is %s rejects `configure()`', async (_what, autogen) => {
    await expectRefused(await create({ autogen }));
  });

  it('[16 §3] an `owserver` that does not answer is no file problem', async () => {
    const bus = new FakeOwserver();
    bus.down();
    const built = await create({ autogen: autogenFile(), bus });

    await expect(built.instance.configure(AUTOGEN)).resolves.toBeUndefined();
  });
});
