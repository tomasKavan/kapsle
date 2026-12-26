import { inspect } from 'node:util';

import type { ApplyResult, Entry } from '@kapsle/module-sdk';
import { describe, expect, it } from 'vitest';

import { asked, bootConfig, reading, refused } from './testing/config-fixtures.js';
import { call, failure, settle, type Booted } from './testing/main-fixtures.js';

const SECRET = 'n3w-pa55';
const ENTRY: Entry = { type: 'acme.thing', password: SECRET };

const changeset = (entry: Entry = ENTRY, baseRevision = 41) => ({
  baseRevision,
  drivers: { set: { new: entry } },
});

/** Neither the response nor anything the driver logged or emitted holds the value. */
function expectNoSecret({ ctx }: Booted, response: unknown): void {
  const all = inspect([response, ctx.log.entries, ctx.messaging.events, ctx.fatal], {
    depth: Infinity,
    maxArrayLength: Infinity,
    maxStringLength: Infinity,
  });
  expect(all).not.toContain(SECRET);
}

describe('a plain secret of a changeset is in no response and no log line', () => {
  it.each(['validate', 'apply'])('[03 §8] %s that succeeds', async (method) => {
    const booted = await bootConfig();

    const res = await call(booted, method, changeset());

    expect(failure(res)).toBe('ok');
    expectNoSecret(booted, res);
  });

  it('[03 §8] apply that main finds invalid', async () => {
    const booted = await bootConfig();
    const invalid: ApplyResult = {
      outcome: 'invalid',
      issues: [{ path: ['drivers', 'new'], code: 'rule', rule: 'cycle', message: { en: 'no' } }],
    };
    booted.control.onApply(invalid);

    const res = await call(booted, 'apply', changeset());

    expect(res).toMatchObject({ ok: true, body: { outcome: 'invalid' } });
    expectNoSecret(booted, res);
  });

  it('[03 §8] apply that is busy', async () => {
    const booted = await bootConfig(
      reading({ reload: { revision: 41, phase: 'commit', results: {} } }),
    );

    const res = await call(booted, 'apply', changeset());

    expect(failure(res)).toBe('busy');
    expectNoSecret(booted, res);
  });

  it('[03 §8] apply that conflicts', async () => {
    const booted = await bootConfig();

    const res = await call(booted, 'apply', changeset(ENTRY, 40));

    expect(failure(res)).toBe('conflict');
    expectNoSecret(booted, res);
  });

  it('[03 §8] apply that main refuses', async () => {
    const booted = await bootConfig();
    booted.control.onApply(refused('conflict'));

    const res = await call(booted, 'apply', changeset());

    expect(failure(res)).toBe('conflict');
    expectNoSecret(booted, res);
  });

  it.each(['validate', 'apply'])('[03 §8] %s with a failed probe', async (method) => {
    const booted = await bootConfig();

    const res = await call(booted, method, changeset({ ...ENTRY, type: 'acme.broken' }));

    expect(res).toMatchObject({ ok: true, body: { issues: [{ rule: 'load-failed' }] } });
    expectNoSecret(booted, res);
  });

  it('[03 §8] apply with a main that fails', async () => {
    const booted = await bootConfig();
    booted.control.onApply(() => Promise.reject(new Error('main went away')));

    const res = await call(booted, 'apply', changeset());
    await settle();

    expect(res.ok).toBe(false);
    expect(asked(booted, 'apply')[0]?.[0]).toMatchObject({ drivers: { new: ENTRY } });
    expectNoSecret(booted, res);
  });
});
