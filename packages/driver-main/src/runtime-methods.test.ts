import { millis, type ConfigReading, type ReloadProgress } from '@kapsle/module-sdk';
import { describe, expect, it } from 'vitest';

import {
  boot,
  call,
  callWithDeadline,
  deviceRegistry,
  failure,
  instanceInfo,
  read,
  settle,
} from './testing/main-fixtures.js';

const INSTANCES = [
  instanceInfo('drivers.main', { type: 'main', source: 'builtin' }),
  instanceInfo('drivers.EXT'),
  instanceInfo('apis.ws'),
];

function config(mode: ConfigReading['mode'], phase?: ReloadProgress['phase']): ConfigReading {
  return {
    mode,
    revision: mode === 'static' ? 0 : 5,
    drivers: {},
    apis: {},
    issues: [],
    ...(phase === undefined ? {} : { reload: { revision: 5, phase, results: {} } }),
  };
}

describe('restart', () => {
  it.each(['drivers.EXT', 'apis.ws'])('[03 §2.4] restart of %s calls restart(key)', async (key) => {
    const booted = await boot({ instances: INSTANCES });

    const res = await call(booted, 'restart', { key });

    expect(failure(res)).toBe('ok');
    expect(booted.control.calls).toEqual([{ method: 'restart', args: [key] }]);
  });

  it('[03 §2.4] restart knows the instances of the latest snapshot', async () => {
    const booted = await boot({ instances: INSTANCES });

    booted.control.set({ instances: [instanceInfo('apis.mqtt')] });
    await settle();

    expect(failure(await call(booted, 'restart', { key: 'drivers.EXT' }))).toBe('unknown-instance');
    expect(failure(await call(booted, 'restart', { key: 'apis.mqtt' }))).toBe('ok');
    expect(booted.control.calls).toEqual([{ method: 'restart', args: ['apis.mqtt'] }]);
  });

  it.each(['drivers.nope', 'apis.EXT', 'EXT'])(
    '[03 §2.4] restart of %s, which is not in instances, is unknown-instance',
    async (key) => {
      const booted = await boot({ instances: INSTANCES });

      const res = await call(booted, 'restart', { key });

      expect(failure(res)).toBe('unknown-instance');
      expect(booted.control.calls).toEqual([]);
    },
  );

  it('[03 §2.4] restart of drivers.main is unknown-instance', async () => {
    const booted = await boot({ instances: INSTANCES });

    const res = await call(booted, 'restart', { key: 'drivers.main' });

    expect(failure(res)).toBe('unknown-instance');
    expect(booted.control.calls).toEqual([]);
  });

  it('[03 §2.4] restart not done by the deadline is timeout', async () => {
    const booted = await boot({ instances: INSTANCES });
    const restarted: string[] = [];
    booted.control.restart = (key) => {
      restarted.push(key);
      return new Promise(() => undefined);
    };

    const { answer } = await callWithDeadline(booted, 'restart', { key: 'drivers.EXT' }, 1000);
    await booted.ctx.clock.advance(millis(999));
    expect(answer()).toBeUndefined();
    await booted.ctx.clock.advance(millis(1));

    expect(answer()).toMatchObject({ ok: false, error: { kind: 'timeout' } });
    expect(restarted).toEqual(['drivers.EXT']);
  });
});

describe('reload', () => {
  it.each([undefined, 'done', 'rejected'] as const)(
    '[03 §2.4] reload calls reload() when the last reload is %s',
    async (phase) => {
      const booted = await boot({ config: config('dynamic', phase) });

      const res = await call(booted, 'reload');

      expect(failure(res)).toBe('ok');
      expect(booted.control.calls).toEqual([{ method: 'reload', args: [] }]);
    },
  );

  it.each(['prepare', 'commit'] as const)(
    '[03 §2.4] reload while config.reload is in %s is busy',
    async (phase) => {
      const booted = await boot({ config: config('dynamic') });

      booted.control.set({ config: config('dynamic', phase) });
      await settle();
      const res = await call(booted, 'reload');

      expect(failure(res)).toBe('busy');
      expect(booted.control.calls).toEqual([]);
    },
  );
});

describe('restartDaemon', () => {
  it('[03 §2.4] restartDaemon calls restartDaemon()', async () => {
    const booted = await boot();

    const res = await call(booted, 'restartDaemon');

    expect(failure(res)).toBe('ok');
    expect(booted.control.calls).toEqual([{ method: 'restartDaemon', args: [] }]);
  });
});

describe('static mode', () => {
  it('[03 §8] static mode: readings, describe, restart, reload and restartDaemon work', async () => {
    const plugins = await deviceRegistry();
    plugins.add(
      'driver',
      'acme.wm3f',
      { meta: { label: { en: 'WM3F' } } },
      { forms: {}, package: '@acme/wm3f', version: '1.0.0', root: '/nonexistent' },
    );
    const booted = await boot({ config: config('static'), instances: INSTANCES }, plugins);

    expect(await read(booted, 'config')).toEqual(config('static'));
    expect(await read(booted, 'instances')).toHaveLength(INSTANCES.length);
    const answers = [
      await call(booted, 'describe', { kind: 'driver', id: 'acme.wm3f' }),
      await call(booted, 'restart', { key: 'drivers.EXT' }),
      await call(booted, 'reload'),
      await call(booted, 'restartDaemon'),
    ];

    expect(answers.map(failure)).toEqual(['ok', 'ok', 'ok', 'ok']);
    expect(booted.control.calls.map(({ method }) => method)).toEqual([
      'restart',
      'reload',
      'restartDaemon',
    ]);
  });
});
