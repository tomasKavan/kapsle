import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { ApplyHarness, ok } from './testing/apply-fixtures.js';
import { revisionName } from './testing/revision-fixtures.js';
import { at, HIDDEN } from './testing/secret-fixtures.js';

let h: ApplyHarness;

beforeEach(async () => {
  h = await ApplyHarness.create();
});

afterEach(async () => {
  await h.dispose();
});

const ADD = { drivers: { set: { NEW: ok('new') } } };

/** The ids of one section of the dynamic file. */
const idsIn = async (section: 'drivers' | 'apis'): Promise<string[]> =>
  Object.keys(at(await h.files.readDynamic(), section) ?? {}).sort();

describe('apply: candidate and files', () => {
  it('[03 §8] a dynamic entry whose id the static file has stays in the file', async () => {
    await h.writeStatic({ drivers: { PLC: ok('plc') } });
    await h.writeDynamic({ revision: 1, drivers: { PLC: ok('dynamic'), EXT: ok('ext') } });
    await h.start();

    await h.applied({ apis: { set: { ws: ok('ws', { drivers: ['*'] }) } } });
    await h.applied(ADD);

    expect(await idsIn('drivers')).toEqual(['EXT', 'NEW', 'PLC']);
    expect(await idsIn('apis')).toEqual(['ws']);
    expect(at(await h.files.readDynamic(), 'drivers', 'PLC')).toEqual(ok('dynamic'));
  });

  it('[03 §8] a dynamic entry with no `type` stays in the file', async () => {
    const untyped = { name: 'untyped' };
    await h.writeStatic();
    await h.writeDynamic({ revision: 1, drivers: { UNTYPED: untyped } });
    await h.start();

    await h.applied(ADD);

    expect(at(await h.files.readDynamic(), 'drivers', 'UNTYPED')).toEqual(untyped);
    expect(await idsIn('drivers')).toEqual(['NEW', 'UNTYPED']);
  });

  it('[03 §3.1] an entry equal to the reading is written as the file has it', async () => {
    const gone = { type: 'module-gone', host: '10.0.0.7', pin: 1234 };
    const shown = { type: 'module-gone', host: HIDDEN, pin: HIDDEN };
    await h.writeStatic();
    await h.writeDynamic(
      { revision: 1, drivers: { GONE: gone, A: ok('a') } },
      { revision: 1, drivers: { GONE: shown, A: ok('a') } },
    );
    await h.start();

    await h.applied(ADD);

    const content = await h.files.readDynamic();
    expect(at(content, 'drivers', 'GONE')).toEqual(gone);
    // no filled-in default (03 §5.1)
    expect(at(content, 'drivers', 'A')).toEqual(ok('a'));
  });

  it('[03 §2.4] an entry absent from the candidate is removed from the file', async () => {
    await h.writeStatic();
    await h.writeDynamic({
      revision: 1,
      drivers: { A: ok('a'), B: ok('b'), BAD: { type: 'module-ok' } },
      apis: { ws: ok('ws', { drivers: ['A'] }) },
    });
    await h.start();

    await h.applied({ drivers: { remove: ['B', 'BAD'] }, apis: { remove: ['ws'] } });

    expect(await idsIn('drivers')).toEqual(['A']);
    expect(await idsIn('apis')).toEqual([]);
  });

  it('[03 §8] a file that does not parse is replaced, above the newest copy', async () => {
    await h.writeStatic();
    for (const revision of [3, 4]) await h.files.writeRevision(revision, { revision });
    await writeFile(join(h.stateDir, 'config.dynamic.yaml'), 'drivers: { A: {\n');
    await h.start();
    expect(h.revision).toBe(0);

    const result = await h.apply(ADD);

    expect(result).toMatchObject({ outcome: 'applied', revision: 5 });
    await h.reached('done', 5);
    expect(await h.files.readDynamic()).toMatchObject({ revision: 5, drivers: { NEW: ok('new') } });
    expect(await idsIn('drivers')).toEqual(['NEW']);
    expect(await h.files.revisionNames()).toEqual([3, 4, 5].map(revisionName));
  });

  it('[03 §3.1] static entries are never written to the dynamic file', async () => {
    await h.writeStatic({
      drivers: { PLC: ok('plc') },
      apis: { fixed: ok('fixed', { drivers: ['*'] }) },
    });
    await h.writeDynamic({ revision: 1 });
    await h.start();

    await h.applied(ADD);

    expect(await idsIn('drivers')).toEqual(['NEW']);
    expect(await idsIn('apis')).toEqual([]);
    expect(at(await h.files.readRevision(2), 'drivers', 'PLC')).toBeUndefined();
  });
});
