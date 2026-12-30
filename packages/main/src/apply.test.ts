import { writeFile } from 'node:fs/promises';
import type { ApplyResult, InstanceKey, ReloadProgress } from '@kapsle/module-sdk';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { ApplyHarness, ok, secretEntry } from './testing/apply-fixtures.js';
import type { Changes, Entries } from './testing/apply-fixtures.js';
import { revisionName } from './testing/revision-fixtures.js';

let h: ApplyHarness;

beforeEach(async () => {
  h = await ApplyHarness.create();
});

afterEach(async () => {
  await h.dispose();
});

const DYNAMIC: Entries = { A: ok('a'), B: ok('b') };
/** `A` changed, `B` removed, `C` added. */
const CHANGES: Changes = {
  drivers: { set: { A: ok('a', { marker: 'm' }), C: ok('c') }, remove: ['B'] },
};
const PLAN = {
  'drivers.A': 'change',
  'drivers.B': 'stop',
  'drivers.C': 'start',
  'apis.ws': 'links',
};

async function started(): Promise<void> {
  await h.writeStatic({ apis: { ws: ok('ws', { drivers: ['*'] }) } });
  await h.writeDynamic({ revision: 1, drivers: DYNAMIC });
  await h.start();
}

const refusedWith = (rule: string): unknown => ({
  outcome: 'invalid',
  issues: [expect.objectContaining({ path: [], code: 'rule', rule })],
});

describe('apply: flow', () => {
  it('[03 §3.1] answers `applied` with the new revision and the plan of `validate`', async () => {
    await started();
    const { plan } = await h.validate(CHANGES);

    const result: ApplyResult = await h.apply(CHANGES);

    expect(plan).toEqual(PLAN);
    expect(result).toEqual({ outcome: 'applied', revision: 2, plan: PLAN });
    await h.reached('done', 2);
  });

  it('[03 §8] the answer precedes the first prepare', async () => {
    await started();
    const from = h.runners.calls.length;

    const atAnswer = await h.apply(CHANGES).then(() => h.callsFrom(from));

    expect(atAnswer).toEqual([]);
    await h.reached('done', 2);
    expect(h.callsFrom(from)).toContain('prepareReload driver A');
  });

  it('[03 §3.1] the dynamic file and the revision copy are written at the answer', async () => {
    await started();

    await h.apply(CHANGES);
    const [dynamic, copy] = [await h.files.readDynamic(), await h.files.readRevision(2)];

    const drivers = { A: ok('a', { marker: 'm' }), C: ok('c') };
    expect(dynamic).toMatchObject({ revision: 2, drivers });
    expect(dynamic).not.toHaveProperty('drivers.B');
    expect(copy).toMatchObject({ revision: 2, drivers });
    await h.reached('done', 2);
  });

  it('[03 §3.1] the reload after the write makes no further revision', async () => {
    await started();

    await h.applied(CHANGES);

    expect(h.revision).toBe(2);
    expect(await h.files.readDynamic()).toMatchObject({ revision: 2 });
    expect(await h.files.revisionNames()).toEqual([revisionName(1), revisionName(2)]);
  });

  it.each([0, 2])(
    '[03 §8] a `baseRevision` of %i at revision 1 is `conflict`; nothing written',
    async (base) => {
      await started();
      const files = await h.configFiles();

      expect(await h.apply(CHANGES, base)).toEqual(refusedWith('conflict'));

      expect(await h.configFiles()).toEqual(files);
    },
  );

  /** Revision 1 runs; a hand edit changes `A` and adds an invalid `BAD`, so the reload is rejected. */
  async function handEditRejected(): Promise<() => Promise<ApplyResult>> {
    await h.writeStatic();
    await h.writeDynamic({ revision: 1, drivers: DYNAMIC });
    const daemon = await h.start();
    // what a tab read before the edit
    const candidate = h.candidate({ drivers: { set: { C: ok('c') } } });
    await h.files.writeDynamic({
      revision: 1,
      drivers: { ...DYNAMIC, A: ok('a', { marker: 'hand' }), BAD: { type: 'module-ok' } },
    });
    expect((await daemon.reload()).ok).toBe(false);
    // the hand edit got its own revision, although the reload was rejected
    expect(await h.files.readDynamic()).toMatchObject({ revision: 2 });
    return () => h.control.apply(candidate, 1);
  }

  it('[03 §5.1] after a rejected reload of a hand edit, the old `baseRevision` is `conflict`', async () => {
    const applyOld = await handEditRejected();
    const files = await h.configFiles();

    expect(await applyOld()).toEqual(refusedWith('conflict'));

    expect(await h.configFiles()).toEqual(files);
  });

  it('[03 §2.3] after a rejected reload of a hand edit, `revision` is that of the file', async () => {
    await handEditRejected();

    expect(h.revision).toBe(2);
  });

  it('[03 §8] static mode: `apply` is `static-config`; nothing written, no runner called', async () => {
    await h.writeStatic({ drivers: { A: ok('a') } }, { dynamicConfig: false });
    await h.start();
    const files = await h.configFiles();
    const calls = h.runners.calls.length;

    await expect(h.apply({ drivers: { set: { C: ok('c') } } })).rejects.toThrow('static-config');

    expect(await h.configFiles()).toEqual(files);
    expect(h.runners.calls).toHaveLength(calls);
  });

  it('[03 §8] a second apply while one runs is `busy`; nothing written', async () => {
    await started();
    const release = h.hold('A', 'prepareReload');
    await h.apply(CHANGES);
    await h.reached('prepare', 2);
    const files = await h.configFiles();

    expect(await h.apply({ drivers: { set: { D: ok('d') } } })).toEqual(refusedWith('busy'));

    expect(await h.configFiles()).toEqual(files);
    release();
    await h.reached('done', 2);
  });

  it('[03 §8] of two applies made at once, one is `busy`', async () => {
    await started();

    const results = await Promise.all([
      h.apply({ drivers: { set: { C: ok('c') } } }),
      h.apply({ drivers: { set: { D: ok('d') } } }),
    ]);

    expect(results.map(({ outcome }) => outcome).sort()).toEqual(['applied', 'invalid']);
    expect(results).toContainEqual(refusedWith('busy'));
    await h.reached('done', 2);
    expect(await h.files.revisionNames()).toEqual([revisionName(1), revisionName(2)]);
  });

  it('[03 §3.1] apply while a `reload` runs is `busy`', async () => {
    await h.writeStatic();
    await h.writeDynamic({ revision: 1, drivers: DYNAMIC });
    const daemon = await h.start();
    const release = h.hold('A', 'prepareReload');
    await h.writeDynamic({ revision: 2, drivers: { ...DYNAMIC, A: ok('a', { marker: 'r' }) } });
    const reload = daemon.reload();
    await h.reached('prepare', 2);
    const files = await h.configFiles();

    expect(await h.apply({ drivers: { set: { C: ok('c') } } })).toEqual(refusedWith('busy'));

    expect(await h.configFiles()).toEqual(files);
    release();
    await reload;
  });

  it('[03 §3.1] `busy` is checked before `conflict`', async () => {
    await started();
    const release = h.hold('A', 'prepareReload');
    await h.apply(CHANGES);
    await h.reached('prepare', 2);

    expect(await h.apply({}, 1)).toEqual(refusedWith('busy'));

    release();
    await h.reached('done', 2);
  });

  it('[03 §3.1] after an apply ends, applied or `invalid`, the next one is not `busy`', async () => {
    await started();
    await h.applied({ drivers: { set: { C: ok('c') } } });
    await h.refused({ drivers: { set: { D: { type: 'module-ok' } } } });

    expect(await h.apply({ drivers: { set: { D: ok('d') } } })).toMatchObject({
      outcome: 'applied',
      revision: 3,
    });
    await h.reached('done', 3);
  });

  it('[03 §8] `invalid` writes no file, no secret and calls no runner', async () => {
    await started();
    const files = await h.configFiles();
    const calls = h.runners.calls.length;

    await h.refused({
      drivers: {
        set: {
          S: { type: 'module-secret', password: 'typed-pa55' },
          BAD: { type: 'module-ok' },
        },
        remove: ['B'],
      },
    });

    expect(await h.configFiles()).toEqual(files);
    expect(Object.keys(files)).not.toContain('config.secrets.yaml');
    expect(h.runners.calls).toHaveLength(calls);
    expect(h.revision).toBe(1);
  });

  it('[03 §5.2] a secrets file that does not parse: a new secret is not `applied`', async () => {
    await h.writeStatic();
    await h.writeDynamic({ revision: 1 });
    await h.start();
    await writeFile(h.files.secrets, 'r1: {\n');
    const files = await h.configFiles();
    const changes: Changes = { drivers: { set: { S: secretEntry({ password: 'typed-pa55' }) } } };

    // whether it answers `invalid` or rejects is not designed
    const outcome = await h.apply(changes).then(
      (result) => result.outcome,
      () => 'rejected',
    );

    expect(outcome).not.toBe('applied');
    expect(await h.configFiles()).toEqual(files);
    expect(h.stdout).not.toContain('typed-pa55');
    // once the file is repaired the same apply goes through
    await h.files.writeSecrets({});
    await h.applied(changes);
  });
});

describe('apply: progress', () => {
  it('[03 §3.2] `config.reload` goes `prepare`, `commit`, `done`; `onChange` fires', async () => {
    await started();
    const prepare = h.hold('A', 'prepareReload');
    const commit = h.hold('A', 'commitReload');
    const seen: ReloadProgress[] = [];
    h.control.onChange(({ config }) => {
      if (config.reload !== undefined) seen.push(config.reload);
    });

    await h.apply(CHANGES);
    await h.reached('prepare', 2);
    prepare();
    await h.reached('commit', 2);
    commit();
    await h.reached('done', 2);

    expect([...new Set(seen.map(({ phase }) => phase))]).toEqual(['prepare', 'commit', 'done']);
    expect(new Set(seen.map(({ revision }) => revision))).toEqual(new Set([2]));
    const { drivers } = h.control.snapshot().config;
    expect(Object.keys(drivers).sort()).toEqual(['A', 'C']);
  });

  it('[03 §3.2] `results` has `ok` or `failed` per instance of the plan', async () => {
    await started();
    h.runners.runner('driver', 'A').failAt('commitReload');

    await h.applied(CHANGES);

    const results: Record<InstanceKey, string> = {
      'drivers.A': 'failed',
      'drivers.B': 'ok',
      'drivers.C': 'ok',
      'apis.ws': 'ok',
    };
    expect(h.control.snapshot().config.reload?.results).toEqual(results);
  });

  it('[02 §7.1] a `start()` that fails: the revision stays current, the instance is `failed`', async () => {
    await started();
    // the runner of the added instance is spawned only in commit
    const spawn = h.runners.spawn.bind(h.runners);
    h.runners.spawn = (descriptor, kind, id, type, placement, links) => {
      const runner = spawn(descriptor, kind, id, type, placement, links);
      if (id === 'C')
        h.runners.runner(kind, id).failAt('start', new Error('ECONNREFUSED nas:1883'));
      return runner;
    };

    await h.applied({ drivers: { set: { C: ok('c') } } });

    const { config, instances } = h.control.snapshot();
    expect(config.revision).toBe(2);
    expect(config.reload?.results['drivers.C']).toBe('failed');
    expect(instances.find(({ key }) => key === 'drivers.C')).toMatchObject({
      state: 'failed',
      lastError: 'start: ECONNREFUSED nas:1883',
    });
    expect(await h.files.readDynamic()).toMatchObject({ revision: 2 });
  });
});
