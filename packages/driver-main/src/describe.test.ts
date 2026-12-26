import { millis, Values } from '@kapsle/module-sdk';
import { describe, expect, it } from 'vitest';

import { boot, call, callWithDeadline, deviceRegistry, failure } from './testing/main-fixtures.js';

const META = { label: { en: 'WM3F' }, description: { en: 'A meter.' } };

const FORMS = {
  config: Values.struct({ host: Values.string() }).schema,
  device: Values.struct({ unit: Values.uint16() }).schema,
};

/** One plugin that resolves and one that throws on import. */
async function registry() {
  const plugins = await deviceRegistry();
  plugins.add(
    'driver',
    'acme.wm3f',
    { meta: META },
    { forms: FORMS, package: '@acme/wm3f', version: '1.0.0', root: '/nonexistent' },
  );
  plugins.addFailing('driver', 'acme.broken', new Error('thrown on import'));
  return plugins;
}

describe('describe', () => {
  it('[03 §2.4] describe answers meta and forms of a plugin', async () => {
    const booted = await boot({}, await registry());

    const res = await call(booted, 'describe', { kind: 'driver', id: 'acme.wm3f' });

    expect(failure(res)).toBe('ok');
    expect(res.ok && res.body).toEqual({
      meta: META,
      forms: Values.record(Values.schema()).codec.encode(FORMS),
    });
  });

  it.each([
    ['driver', 'acme.nope'],
    ['api', 'acme.wm3f'],
  ])(
    '[03 §2.4] describe of %s %s, which the manifest lacks, is unknown-plugin',
    async (kind, id) => {
      const booted = await boot({}, await registry());

      const res = await call(booted, 'describe', { kind, id });

      expect(failure(res)).toBe('unknown-plugin');
    },
  );

  it('[03 §8] a plugin that throws on import is load-failed, and main gets no call', async () => {
    const booted = await boot({}, await registry());

    const res = await call(booted, 'describe', { kind: 'driver', id: 'acme.broken' });

    expect(failure(res)).toBe('load-failed');
    expect(booted.control.calls).toEqual([]);
    expect(booted.ctx.fatal).toEqual([]);
    expect(failure(await call(booted, 'describe', { kind: 'driver', id: 'acme.wm3f' }))).toBe('ok');
  });

  it('[03 §2.4] describe of a plugin still loading at the deadline is timeout', async () => {
    const booted = await boot({}, await registry());
    booted.ctx.plugins.describe = () => new Promise(() => undefined);
    const args = { kind: 'driver', id: 'acme.wm3f' };

    const { answer } = await callWithDeadline(booted, 'describe', args, 1000);
    await booted.ctx.clock.advance(millis(999));
    expect(answer()).toBeUndefined();
    await booted.ctx.clock.advance(millis(1));

    expect(answer()).toMatchObject({ ok: false, error: { kind: 'timeout' } });
  });
});
