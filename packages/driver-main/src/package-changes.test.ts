import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { z } from 'zod';

import { call } from './testing/main-fixtures.js';
import { changesOf, type ShownChange } from './testing/package-methods-fixtures.js';
import {
  bootPackages,
  createPackagesFixture,
  pluginBlock,
  type PackagesFixture,
} from './testing/packages-fixtures.js';

const A = '@a/kapsle-a';
const B = '@b/kapsle-b';

const lockJson = z.looseObject({ packages: z.record(z.string(), z.unknown()) });

let fx: PackagesFixture;
beforeEach(async () => {
  fx = await createPackagesFixture();
  fx.publish('crc', '4.3.2');
  fx.publish(A, '1.0.0', { kapsle: pluginBlock('a'), dependencies: { crc: '^4' } });
  fx.publish(B, '1.0.0', { kapsle: pluginBlock('b') });
  await fx.generation('previous', [`${A}@1.0.0`]);
  await fx.generation('current', [`${A}@1.0.0`, `${B}@1.0.0`]);
});
afterEach(() => fx.dispose());

/** Adds to the lock of `current` what `FakeNpm` never writes. */
async function lock(path: string, entry: object): Promise<void> {
  const file = join(fx.pluginsDir, 'current', 'package-lock.json');
  const json = lockJson.parse(JSON.parse(await readFile(file, 'utf8')));
  const packages = { ...json.packages, [path]: entry };
  await writeFile(file, JSON.stringify({ ...json, packages }));
}

/** `changes` of a rollback: it runs no npm, which would write the lock again. */
const changes = async (): Promise<readonly ShownChange[]> =>
  changesOf(await call(await bootPackages(fx), 'rollbackPackages')).changes;

describe('`changes` and the lock', () => {
  it('[04 §9.3] an optional package that npm left out is in the lock, not on disk: not in `changes`', async () => {
    await lock('node_modules/only-arm', { version: '1.0.0', optional: true, cpu: ['arm'] });

    expect(await changes()).toEqual([{ name: B, from: '1.0.0' }]);
  });

  it('[03 §2.5] one name in two versions, one of them goes: one item with its `from`', async () => {
    const nested = `node_modules/${B}/node_modules/crc`;
    await mkdir(join(fx.pluginsDir, 'current', nested), { recursive: true });
    await lock(nested, { version: '3.0.0' });

    expect(await changes()).toEqual([
      { name: B, from: '1.0.0' },
      { name: 'crc', from: '3.0.0' },
    ]);
  });
});
