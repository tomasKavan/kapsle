import { millis, type ApplyResult, type Entry, type ReloadProgress } from '@kapsle/module-sdk';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  APPLIED,
  asked,
  body,
  bootConfig,
  candidate,
  issuesOf,
  reading,
  refused,
  tempStateDir,
  view,
  type StateDir,
} from './testing/config-fixtures.js';
import type { ValidateResult } from './testing/fake-main-control.js';
import { call, callWithDeadline, failure, member, settle } from './testing/main-fixtures.js';

const THING: Entry = { type: 'acme.thing' };
const WS: Entry = { type: 'ws', drivers: ['*'] };

const CONFIG = reading({
  drivers: {
    PLC: view(THING, 'static'),
    EXT: view({ type: 'acme.thing', host: 'a', password: { $secret: 'r1' } }),
  },
  apis: { ws: view(WS), sws: view(WS, 'static') },
});

const CHANGE = { baseRevision: 41, drivers: { set: { new: THING } } };

const progress = (phase: ReloadProgress['phase']): ReloadProgress => ({
  revision: 41,
  phase,
  results: {},
});

/** An apply of `main` that runs until `finish`. */
function running() {
  let done: (result: ApplyResult) => void = () => undefined;
  const result = new Promise<ApplyResult>((resolve) => {
    done = resolve;
  });
  return {
    reply: () => result,
    finish: (value: ApplyResult) => {
      done(value);
    },
  };
}

describe('validate and apply', () => {
  it('[03 §2.4] validate sends the candidate and answers the issues and plan of main', async () => {
    const booted = await bootConfig(CONFIG);
    const answer: ValidateResult = {
      issues: [{ path: ['drivers', 'new'], code: 'rule', rule: 'cycle', message: { en: 'no' } }],
      plan: { 'drivers.new': 'start', 'apis.ws': 'links' },
    };
    booted.control.onValidate(answer);

    const res = await call(booted, 'validate', CHANGE);

    expect(body(res)).toEqual(answer);
    expect(candidate(booted, 'validate').drivers).toHaveProperty('new', THING);
    expect(asked(booted, 'apply')).toEqual([]);
  });

  it('[03 §2.4] apply sends the candidate with baseRevision and answers applied', async () => {
    const booted = await bootConfig(CONFIG);

    const res = await call(booted, 'apply', CHANGE);

    expect(body(res)).toEqual(APPLIED);
    expect(candidate(booted).drivers).toHaveProperty('new', THING);
    expect(asked(booted, 'apply')[0]?.[1]).toBe(41);
  });

  it('[03 §2.4] invalid of main is passed on with its issues', async () => {
    const booted = await bootConfig(CONFIG);
    const invalid: ApplyResult = {
      outcome: 'invalid',
      issues: [{ path: ['drivers', 'new'], code: 'rule', rule: 'cycle', message: { en: 'no' } }],
    };
    booted.control.onApply(invalid);

    expect(body(await call(booted, 'apply', CHANGE))).toEqual(invalid);
  });

  it('[03 §2.4] set replaces a whole entry, never merges', async () => {
    const booted = await bootConfig(CONFIG);
    const next = { type: 'acme.thing', port: 2 };

    body(await call(booted, 'apply', { baseRevision: 41, drivers: { set: { EXT: next } } }));

    expect(member(candidate(booted).drivers, 'EXT')).toEqual(next);
  });

  it('[03 §2.4] remove drops a dynamic entry, drivers and apis', async () => {
    const booted = await bootConfig(CONFIG);

    body(
      await call(booted, 'apply', {
        baseRevision: 41,
        drivers: { remove: ['EXT'] },
        apis: { remove: ['ws'] },
      }),
    );

    expect(candidate(booted)).toEqual({ drivers: {}, apis: {} });
  });

  it.each([
    ['set', 'drivers', 'PLC', { set: { PLC: THING } }],
    ['set', 'apis', 'sws', { set: { sws: WS } }],
    ['remove', 'drivers', 'PLC', { remove: ['PLC'] }],
    ['remove', 'apis', 'sws', { remove: ['sws'] }],
  ])(
    '[03 §2.4] a static id in %s of %s is the issue static-entry, nothing applied',
    async (_, namespace, id, changes) => {
      const booted = await bootConfig(CONFIG);

      const result = body(await call(booted, 'apply', { baseRevision: 41, [namespace]: changes }));

      expect(result).toMatchObject({ outcome: 'invalid' });
      expect(issuesOf(result)).toEqual([
        { code: 'rule', rule: 'static-entry', at: [namespace, id] },
      ]);
      expect(asked(booted, 'apply')).toEqual([]);
    },
  );

  it('[03 §3.1] apply answers while the reload has not finished', async () => {
    const booted = await bootConfig(CONFIG);
    booted.control.onApply(() => {
      booted.control.set({ config: { ...CONFIG, revision: 42, reload: progress('prepare') } });
      return APPLIED;
    });

    const res = await call(booted, 'apply', CHANGE);

    expect(body(res)).toEqual(APPLIED);
  });

  it('[03 §8] a stale baseRevision is conflict, main not called', async () => {
    const booted = await bootConfig(CONFIG);

    const res = await call(booted, 'apply', { ...CHANGE, baseRevision: 40 });

    expect(failure(res)).toBe('conflict');
    expect(asked(booted, 'apply')).toEqual([]);
  });

  it('[03 §8] a second apply while one runs is busy, main called once', async () => {
    const booted = await bootConfig(CONFIG);
    const first = running();
    booted.control.onApply(first.reply);

    const pending = call(booted, 'apply', CHANGE);
    await settle();
    const second = await call(booted, 'apply', CHANGE);
    first.finish(APPLIED);

    expect(failure(second)).toBe('busy');
    expect(body(await pending)).toEqual(APPLIED);
    expect(asked(booted, 'apply')).toHaveLength(1);
  });

  it.each(['prepare', 'commit'] as const)(
    '[03 §3.1] apply while config.reload is %s is busy',
    async (phase) => {
      const booted = await bootConfig({ ...CONFIG, reload: progress(phase) });

      const res = await call(booted, 'apply', CHANGE);

      expect(failure(res)).toBe('busy');
      expect(asked(booted, 'apply')).toEqual([]);
    },
  );

  it.each(['done', 'rejected'] as const)(
    '[03 §3.1] apply while config.reload is %s is not busy',
    async (phase) => {
      const booted = await bootConfig({ ...CONFIG, reload: progress(phase) });

      expect(body(await call(booted, 'apply', CHANGE))).toEqual(APPLIED);
    },
  );

  it('[03 §3.1] busy comes before conflict when both hold', async () => {
    const booted = await bootConfig({ ...CONFIG, reload: progress('commit') });

    const res = await call(booted, 'apply', { ...CHANGE, baseRevision: 40 });

    expect(failure(res)).toBe('busy');
  });

  it.each([
    ['applied', () => APPLIED],
    ['invalid', (): ApplyResult => ({ outcome: 'invalid', issues: [] })],
    ['failed', () => Promise.reject(new Error('main went away'))],
  ])('[03 §3.1] after an apply ends %s the next one is not busy', async (_, reply) => {
    const booted = await bootConfig(CONFIG);
    booted.control.onApply(reply);
    await call(booted, 'apply', CHANGE);
    booted.control.onApply(APPLIED);

    const res = await call(booted, 'apply', CHANGE);

    expect(body(res)).toEqual(APPLIED);
    expect(asked(booted, 'apply')).toHaveLength(2);
  });

  it.each(['busy', 'conflict'] as const)(
    '[03 §8] invalid of main with the rule %s is that error',
    async (rule) => {
      const booted = await bootConfig(CONFIG);
      booted.control.onApply(refused(rule));

      const res = await call(booted, 'apply', CHANGE);

      expect(failure(res)).toBe(rule);
      expect(asked(booted, 'apply')).toHaveLength(1);
    },
  );
});

describe('the request deadline', () => {
  let state: StateDir;
  beforeEach(async () => {
    state = await tempStateDir();
    await state.revision({ revision: 40, drivers: {}, apis: {} });
  });
  afterEach(() => state.remove());

  const never = <T>() => new Promise<T>(() => undefined);

  it.each([
    ['validate', CHANGE],
    ['apply', CHANGE],
    ['rollback', { revision: 40, baseRevision: 41 }],
  ])('[03 §2.4] %s not done by the request deadline is timeout', async (method, args) => {
    const booted = await bootConfig(CONFIG, { stateDir: state.path });
    const validate = vi.spyOn(booted.control, 'validate').mockImplementation(never);
    const apply = vi.spyOn(booted.control, 'apply').mockImplementation(never);

    const { answer } = await callWithDeadline(booted, method, args, 1000);
    // `rollback` reads the revision copy first
    await vi.waitFor(() => {
      expect(validate.mock.calls.length + apply.mock.calls.length).toBe(1);
    });
    await booted.ctx.clock.advance(millis(999));
    await settle();
    expect(answer()).toBeUndefined();
    await booted.ctx.clock.advance(millis(1));
    await settle();

    expect(answer()).toMatchObject({ ok: false, error: { kind: 'timeout' } });
  });
});
