import type { ApplyResult, ConfigReading, Entry } from '@kapsle/module-sdk';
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
  type WrittenFile,
} from './testing/config-fixtures.js';
import { call, failure } from './testing/main-fixtures.js';

const OLD: Entry = { type: 'acme.thing', host: 'a', password: { $secret: 'r1' } };
const NOW: Entry = { type: 'acme.thing', host: 'b' };
const BROKEN: Entry = { type: 'acme.broken', host: 'a' };
const WS: Entry = { type: 'ws', drivers: ['*'] };

const CONFIG = reading({
  drivers: { EXT: view(NOW), later: view(NOW), PLC: view(NOW, 'static') },
});

const ROLLBACK = { revision: 40, baseRevision: 41 };

describe('rollback', () => {
  let state: StateDir;
  beforeEach(async () => {
    state = await tempStateDir();
  });
  afterEach(() => state.remove());

  /** Keeps revision 40 and starts the driver over `config`. */
  async function boot(kept: Partial<WrittenFile> = {}, config: ConfigReading = CONFIG) {
    await state.revision({ revision: 40, drivers: { EXT: OLD }, apis: { ws: WS }, ...kept });
    return bootConfig(config, { stateDir: state.path });
  }

  it('[03 §3.3] the kept drivers and apis are the whole candidate', async () => {
    const booted = await boot();

    const res = await call(booted, 'rollback', ROLLBACK);

    expect(body(res)).toEqual(APPLIED);
    expect(candidate(booted)).toEqual({ drivers: { EXT: OLD }, apis: { ws: WS } });
    expect(asked(booted, 'apply')[0]?.[1]).toBe(41);
  });

  it('[03 §3.3] an invalid outcome of main is passed on', async () => {
    const booted = await boot();
    const invalid: ApplyResult = {
      outcome: 'invalid',
      issues: [{ path: ['drivers', 'EXT'], code: 'rule', rule: 'cycle', message: { en: 'no' } }],
    };
    booted.control.onApply(invalid);

    expect(body(await call(booted, 'rollback', ROLLBACK))).toEqual(invalid);
  });

  it('[03 §3.3] a pruned revision is unknown-revision, main not called', async () => {
    const booted = await boot();

    const res = await call(booted, 'rollback', { revision: 3, baseRevision: 41 });

    expect(failure(res)).toBe('unknown-revision');
    expect(booted.control.calls).toEqual([]);
  });

  it('[03 §3.3] a stale baseRevision is conflict', async () => {
    const booted = await boot();

    const res = await call(booted, 'rollback', { revision: 40, baseRevision: 39 });

    expect(failure(res)).toBe('conflict');
    expect(asked(booted, 'apply')).toEqual([]);
  });

  it.each(['prepare', 'commit'] as const)(
    '[03 §3.3] rollback while config.reload is %s is busy',
    async (phase) => {
      const booted = await boot({}, { ...CONFIG, reload: { revision: 41, phase, results: {} } });

      const res = await call(booted, 'rollback', ROLLBACK);

      expect(failure(res)).toBe('busy');
      expect(asked(booted, 'apply')).toEqual([]);
    },
  );

  it('[03 §3.3] rollback while an apply runs is busy', async () => {
    const booted = await boot();
    let finish: (result: ApplyResult) => void = () => undefined;
    booted.control.onApply(
      () =>
        new Promise<ApplyResult>((resolve) => {
          finish = resolve;
        }),
    );

    const running = call(booted, 'apply', { baseRevision: 41 });
    await vi.waitFor(() => {
      expect(asked(booted, 'apply')).toHaveLength(1);
    });
    const res = await call(booted, 'rollback', ROLLBACK);
    finish(APPLIED);

    expect(failure(res)).toBe('busy');
    expect(body(await running)).toEqual(APPLIED);
    expect(asked(booted, 'apply')).toHaveLength(1);
  });

  it.each(['busy', 'conflict'] as const)(
    '[03 §3.3] the rule %s of main is that error',
    async (rule) => {
      const booted = await boot();
      booted.control.onApply(refused(rule));

      const res = await call(booted, 'rollback', ROLLBACK);

      expect(failure(res)).toBe(rule);
      expect(asked(booted, 'apply')).toHaveLength(1);
    },
  );

  it('[03 §8] an id the static file has now gets no entry', async () => {
    const booted = await boot({ drivers: { EXT: OLD, PLC: OLD } });

    body(await call(booted, 'rollback', ROLLBACK));

    expect(candidate(booted).drivers).toEqual({ EXT: OLD });
  });

  it('[03 §3.3] an entry that is no valid Entry is left out of the candidate', async () => {
    const drivers = {
      EXT: OLD,
      untyped: { host: 'a' },
      scalar: 7,
      links: { type: 'acme.thing', drivers: 'EXT' },
    };
    const booted = await boot({ drivers, apis: {} });

    const res = await call(booted, 'rollback', ROLLBACK);

    expect(body(res)).toEqual(APPLIED);
    expect(candidate(booted).drivers).toEqual({ EXT: OLD });
  });

  it('[03 §8] probes only what differs from the reading', async () => {
    const config = reading({ drivers: { old: view(BROKEN, 'dynamic', 'left-out') } });
    const booted = await boot({ drivers: { old: BROKEN, EXT: OLD } }, config);

    const res = await call(booted, 'rollback', ROLLBACK);

    expect(body(res)).toEqual(APPLIED);
    expect(booted.ctx.plugins.loads).not.toContainEqual(['driver', 'acme.broken']);
  });

  it('[03 §8] a differing entry that fails the probe is invalid', async () => {
    const booted = await boot({ drivers: { EXT: BROKEN } });

    const result = body(await call(booted, 'rollback', ROLLBACK));

    expect(result).toMatchObject({ outcome: 'invalid' });
    expect(issuesOf(result)).toEqual([
      { code: 'rule', rule: 'load-failed', at: ['drivers', 'EXT'] },
    ]);
    expect(asked(booted, 'apply')).toEqual([]);
  });

  it('[03 §8] an unparsed dynamic file is replaced by a rollback', async () => {
    const unparsed = reading({
      revision: 0,
      issues: [{ path: ['dynamic'], code: 'rule', message: { en: 'does not parse' } }],
    });
    const booted = await boot({}, unparsed);

    const res = await call(booted, 'rollback', { revision: 40, baseRevision: 0 });

    expect(body(res)).toEqual(APPLIED);
    expect(candidate(booted)).toEqual({ drivers: { EXT: OLD }, apis: { ws: WS } });
    expect(asked(booted, 'apply')[0]?.[1]).toBe(0);
  });

  /** Keeps revision 7 and starts the driver while `main` names it as `unmoved` (03 §4). */
  async function bootUnmoved() {
    await state.revision({ revision: 7, drivers: { EXT: OLD }, apis: { ws: WS } });
    return bootConfig(CONFIG, { stateDir: state.path, unmoved: [7] });
  }

  it('[03 §8] with unmoved [7], rollback of 7 is unknown-revision, main not called', async () => {
    const booted = await bootUnmoved();

    const res = await call(booted, 'rollback', { revision: 7, baseRevision: 41 });

    expect(failure(res)).toBe('unknown-revision');
    expect(booted.control.calls).toEqual([]);
  });

  it('[03 §4] once unmoved is gone, rollback of that revision reaches main', async () => {
    const booted = await bootUnmoved();
    const rollback = () => call(booted, 'rollback', { revision: 7, baseRevision: 41 });
    expect(failure(await rollback())).toBe('unknown-revision');

    booted.control.set({ unmoved: [] });
    const res = await rollback();

    expect(body(res)).toEqual(APPLIED);
    expect(candidate(booted)).toEqual({ drivers: { EXT: OLD }, apis: { ws: WS } });
  });
});
