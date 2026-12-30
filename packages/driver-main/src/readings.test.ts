import { Values, type ConfigReading, type InstanceInfo } from '@kapsle/module-sdk';
import { describe, expect, it } from 'vitest';

import { boot, emitted, instanceInfo, member, read, settle } from './testing/main-fixtures.js';

const FIRST: ConfigReading = {
  mode: 'dynamic',
  revision: 41,
  drivers: {
    EXT: {
      source: 'static',
      state: 'active',
      entry: { type: 'modbus-io', password: { $secret: 'static' } },
    },
  },
  apis: {
    mqtt: {
      source: 'dynamic',
      state: 'active',
      entry: { type: 'mqtt', drivers: ['*'], password: { $secret: 'k7f3q2mxa9' } },
    },
  },
  issues: [],
};

const SECOND: ConfigReading = {
  ...FIRST,
  revision: 42,
  apis: {},
  reload: { revision: 42, phase: 'commit', results: { 'apis.mqtt': 'ok' } },
};

/** `InstanceInfo` as it goes over the wire. */
const wire = (info: InstanceInfo) => ({
  ...info,
  since: Values.timestamp().codec.encode(info.since),
});

describe('readings', () => {
  it('[03 §8] config and instances show snapshot() on start', async () => {
    const info = instanceInfo('drivers.EXT', { source: 'static' });

    const booted = await boot({ config: FIRST, instances: [info] });

    expect(await read(booted, 'config')).toEqual(FIRST);
    expect(await read(booted, 'instances')).toEqual([wire(info)]);
    expect(booted.ctx.fatal).toEqual([]);
  });

  it('[03 §8] config and instances follow onChange', async () => {
    const booted = await boot({ config: FIRST, instances: [instanceInfo('apis.mqtt')] });
    const failed = instanceInfo('apis.mqtt', { state: 'failed', lastError: 'start: nope' });

    booted.control.set({ config: SECOND, instances: [failed] });
    await settle();

    expect(emitted(booted, 'config').at(-1)).toEqual(SECOND);
    expect(emitted(booted, 'instances').at(-1)).toEqual([wire(failed)]);
    expect(await read(booted, 'config')).toEqual(SECOND);
    expect(await read(booted, 'instances')).toEqual([wire(failed)]);
  });

  it('[03 §8] a left-out entry shows state left-out with its issues', async () => {
    const config: ConfigReading = {
      mode: 'dynamic',
      revision: 3,
      drivers: {
        wm: { source: 'dynamic', state: 'left-out', entry: { type: 'acme.wm3f' } },
      },
      apis: {},
      issues: [
        {
          path: ['drivers', 'wm'],
          code: 'rule',
          rule: 'unknown-type',
          message: { en: 'unknown type acme.wm3f' },
        },
      ],
    };

    const booted = await boot({ config });

    expect(await read(booted, 'config')).toEqual(config);
  });

  it('[03 §2.3] config shows the reload progress, and refs and hidden as given', async () => {
    const config: ConfigReading = {
      mode: 'dynamic',
      revision: 7,
      drivers: {
        wm: {
          source: 'dynamic',
          state: 'left-out',
          entry: { type: 'acme.wm3f', host: { $secret: 'hidden' }, password: { $secret: 'r1' } },
        },
      },
      apis: {},
      issues: [],
      reload: { revision: 7, phase: 'done', results: { 'drivers.wm': 'ok', 'apis.ws': 'failed' } },
    };

    const booted = await boot({ config });

    expect(await read(booted, 'config')).toEqual(config);
  });

  it('[03 §2.3] instances shows every InstanceInfo member, since as a date', async () => {
    const full = instanceInfo('drivers.EXT', {
      placement: 'child_process',
      state: 'failed',
      pid: 4321,
      threadId: 2,
      lastError: 'start: EADDRINUSE 0.0.0.0:443',
      since: new Date('2026-03-04T05:06:07.089Z'),
    });
    const builtin = instanceInfo('drivers.main', { type: 'main', source: 'builtin' });

    const booted = await boot({ instances: [full, builtin] });

    expect(await read(booted, 'instances')).toEqual([wire(full), wire(builtin)]);
  });

  it.each(['config', 'instances'])('[03 §2.3] %s is subscribable', async (at) => {
    const booted = await boot();

    const kinds = member(await read(booted, '$introspect'), 'kinds');
    const field = member(member(member(kinds, `main.${at}`), 'fields'), '@');

    expect(field).toMatchObject({ shape: 'reading', subscribe: true });
  });
});
