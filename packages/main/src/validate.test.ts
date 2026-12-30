import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { ApplyHarness, ok, secretEntry } from './testing/apply-fixtures.js';
import { ref } from './testing/secret-fixtures.js';

let h: ApplyHarness;

beforeEach(async () => {
  h = await ApplyHarness.create();
});

afterEach(async () => {
  await h.dispose();
});

const issueAt = (path: readonly (string | number)[], keys: object = {}): unknown =>
  expect.objectContaining({ path, ...keys });

/** A static api on every driver, and the dynamic drivers `A` and `B`. */
async function started(): Promise<void> {
  await h.writeStatic({
    drivers: { PLC: ok('plc') },
    apis: { ws: ok('ws', { drivers: ['*'] }) },
  });
  await h.writeDynamic({ revision: 1, drivers: { A: ok('a'), B: ok('b') } });
  await h.start();
}

describe('validate', () => {
  it('[03 §2.2] answers `issues` and `plan` for static and candidate together', async () => {
    await started();

    // a link to a static driver and one to a driver of the candidate are both known
    const { issues, plan } = await h.validate({
      drivers: { set: { C: ok('c', { peers: ['PLC', 'A'] }) } },
    });

    expect(issues).toEqual([]);
    expect(plan).toEqual({ 'drivers.C': 'start', 'apis.ws': 'links' });
  });

  it('[03 §2.2] touches nothing: no file, no secret, no runner call, the reading unchanged', async () => {
    await started();
    const files = await h.configFiles();
    const reading = h.control.snapshot().config;
    const calls = h.runners.calls.length;
    let changes = 0;
    h.control.onChange(() => (changes += 1));

    const { issues } = await h.validate({
      drivers: { set: { S: secretEntry({ password: 'typed-pa55' }) }, remove: ['B'] },
    });

    expect(issues).toEqual([]);
    expect(await h.configFiles()).toEqual(files);
    expect(Object.keys(files)).not.toContain('config.secrets.yaml');
    expect(h.runners.calls).toHaveLength(calls);
    expect(h.control.snapshot().config).toEqual(reading);
    expect(changes).toBe(0);
    expect(h.stdout).not.toContain('typed-pa55');
  });

  it('[03 §2.4] plan: added `start`, removed `stop`, changed `change`, unchanged absent', async () => {
    await started();

    const { plan } = await h.validate({
      drivers: { set: { A: ok('a', { marker: 'm' }), C: ok('c') }, remove: ['B'] },
    });

    expect(plan).toEqual({
      'drivers.A': 'change',
      'drivers.B': 'stop',
      'drivers.C': 'start',
      'apis.ws': 'links',
    });
  });

  it.each([
    ['run', ok('a', { run: 'child_process' })],
    ['type', secretEntry()],
  ])('[03 §2.4] plan: an instance with another `%s` is `change`', async (_what, entry) => {
    await started();

    const { plan } = await h.validate({ drivers: { set: { A: entry } } });

    expect(plan).toEqual({ 'drivers.A': 'change' });
  });

  it('[03 §2.4] plan: a failed instance is `change`', async () => {
    await started();
    h.runners.runner('driver', 'A').set({ state: 'failed', lastError: 'instance lost (crashed)' });

    const { plan } = await h.validate();

    expect(plan).toEqual({ 'drivers.A': 'change' });
  });

  it.each([
    ['added', { set: { C: ok('c') } }, { 'drivers.C': 'start' }],
    ['removed', { remove: ['B'] }, { 'drivers.B': 'stop' }],
  ])("[03 §2.4] plan: an api with '*' is `links` when a driver is %s", async (_w, drivers, own) => {
    await started();

    const { plan } = await h.validate({ drivers });

    expect(plan).toEqual({ ...own, 'apis.ws': 'links' });
  });

  it('[03 §2.4] an invalid candidate answers its issues', async () => {
    await started();
    const files = await h.configFiles();

    const { issues } = await h.validate({
      drivers: { set: { C: { type: 'module-ok' }, D: { type: 'module-gone' } } },
      apis: { set: { other: ok('other', { drivers: ['NOPE'] }) } },
    });

    expect(issues).toEqual(
      expect.arrayContaining([
        issueAt(['drivers', 'C', 'name']),
        issueAt(['drivers', 'D', 'type'], { rule: 'unknown-type' }),
        issueAt(['apis', 'other'], { rule: 'unknown-link' }),
      ]),
    );
    expect(await h.configFiles()).toEqual(files);
  });

  it('[03 §2.2] an unknown secret ref is an issue of the candidate', async () => {
    await started();

    const { issues } = await h.validate({
      drivers: { set: { C: secretEntry({ password: ref('nope') }) } },
    });

    expect(issues).toContainEqual(
      issueAt(['drivers', 'C', 'password'], { code: 'sensitive-missing' }),
    );
  });
});
