import { describe, expect, it } from 'vitest';

import { address, tail } from '../address.js';
import { driverId } from '../driver-id.js';
import type { Response } from '../envelope.js';
import { messageId } from '../message-id.js';
import { millis } from '../millis.js';
import { FakeCalendarClock } from './fake-calendar-clock.js';
import { FakeClock } from './fake-clock.js';
import { fakeContext } from './fake-context.js';
import { FakeLogger } from './fake-logger.js';
import { FakeMessaging } from './fake-messaging.js';
import { FakePluginRegistry } from './fake-plugin-registry.js';

const kv = driverId('kv');

describe('fakeContext', () => {
  it('[05 §13] every field is a fake; fatal holds each reportFatal detail', async () => {
    const ctx = fakeContext();

    expect(ctx.log).toBeInstanceOf(FakeLogger);
    expect(ctx.clock).toBeInstanceOf(FakeClock);
    expect(ctx.calendar).toBeInstanceOf(FakeCalendarClock);
    expect(ctx.messaging).toBeInstanceOf(FakeMessaging);
    expect(ctx.plugins).toBeInstanceOf(FakePluginRegistry);
    expect(ctx.fatal).toEqual([]);

    ctx.reportFatal('duplicate endpoint address DI.01');
    ctx.reportFatal('second');

    expect(ctx.fatal).toEqual(['duplicate endpoint address DI.01', 'second']);

    // The deadlines of its messaging run on its own clock.
    ctx.messaging.peer(kv, () => new Promise<Response>(() => undefined));
    let answer: Response | undefined;
    void ctx.messaging.get(address(kv, tail('a'))).then((res) => (answer = res));
    await ctx.clock.advance(millis(5000));

    expect(answer).toMatchObject({ ok: false, error: { kind: 'deadline-exceeded' } });
  });

  it('[05 §13] start sets the calendar; the calendar follows the clock', async () => {
    for (const start of ['2026-03-01T12:00:00.000Z', new Date('2026-03-01T12:00:00.000Z')]) {
      const ctx = fakeContext({ start });
      expect(ctx.calendar.now().toISOString()).toBe('2026-03-01T12:00:00.000Z');

      await ctx.clock.advance(millis(1500));

      expect(ctx.calendar.now().toISOString()).toBe('2026-03-01T12:00:01.500Z');
    }
  });

  it('[05 §13] plugins is the given registry; without, an empty FakePluginRegistry', () => {
    const plugins = new FakePluginRegistry().add('device', 'acme.wm-relay', {});

    expect(fakeContext({ plugins }).plugins).toBe(plugins);

    const empty = fakeContext().plugins;
    expect(empty).toBeInstanceOf(FakePluginRegistry);
    expect(empty.list('device')).toEqual([]);
    expect(empty.loads).toEqual([]);
  });

  it("[05 §13] without id and type, ctx.id is 'self' and ctx.type is 'fake'", () => {
    const ctx = fakeContext();

    expect(ctx.id).toBe('self');
    expect(ctx.type).toBe('fake');
  });

  it('[05 §13] ctx has the given id and type', () => {
    const ctx = fakeContext({ id: driverId('onboard'), type: 'unipi.onboard' });

    expect(ctx.id).toBe('onboard');
    expect(ctx.type).toBe('unipi.onboard');
  });

  it('[05 §13] without daemonLogFile, ctx.daemonLogFile() returns undefined', () => {
    expect(fakeContext().daemonLogFile()).toBeUndefined();
  });

  it('[05 §13] each ctx.daemonLogFile() returns what the option returns then', () => {
    let path: string | undefined = '/var/log/kapsle/a.log';
    const ctx = fakeContext({ daemonLogFile: () => path });
    expect(ctx.daemonLogFile()).toBe('/var/log/kapsle/a.log');

    path = '/var/log/kapsle/b.log';
    expect(ctx.daemonLogFile()).toBe('/var/log/kapsle/b.log');

    path = undefined;
    expect(ctx.daemonLogFile()).toBeUndefined();
  });

  it('[05 §13] without stateDir, ctx.stateDir is /nonexistent', () => {
    expect(fakeContext().stateDir).toBe('/nonexistent');
  });

  it('[05 §13] ctx has the given stateDir', () => {
    expect(fakeContext({ stateDir: '/tmp/state' }).stateDir).toBe('/tmp/state');
  });

  it("[05 §13] id is the module's driver id; without, 'self'", async () => {
    const cases = [
      { ctx: fakeContext(), id: 'self' },
      { ctx: fakeContext({ id: driverId('onboard') }), id: 'onboard' },
    ];

    for (const { ctx, id } of cases) {
      ctx.messaging.peer(kv, (req) =>
        Promise.resolve({ v: 1, id: messageId('r'), re: req.id, ok: true, body: null }),
      );

      ctx.messaging.emit('di1', true);
      await ctx.messaging.get(address(kv, tail('a')));
      await ctx.clock.advance(millis(0));

      expect(ctx.messaging.events).toMatchObject([{ from: id, address: `${id}:di1` }]);
      expect(ctx.messaging.calls.map((req) => req.origin)).toEqual([
        { instanceId: id, instanceType: 'driver' },
      ]);
    }
  });
});
