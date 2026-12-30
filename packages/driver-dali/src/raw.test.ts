import { millis, Values } from '@kapsle/module-sdk';
import { describe, expect, it } from 'vitest';

import { DALI_BUS_EXCEPTION_KINDS } from './dali-bus-exception-kind.js';
import { DaliBusHealthCodec, type DaliBusHealth } from './dali-bus-health.js';
import { DaliBusTransactionCodec, type DaliBusTransaction, type DaliFrame } from './frame-model.js';
import { RigFactory, startedRig, type Rig } from './testing/dali-driver-fixtures.js';
import { FakeDaliController } from './testing/fake-dali-controller.js';

const FRAME: DaliFrame = { addressByte: 0x0b, dataByte: 0x20, sendTwice: true };
const OTHER: DaliFrame = { addressByte: 0x0d, dataByte: 0x05, sendTwice: false };

const transaction = (
  forward: DaliFrame,
  origin: DaliBusTransaction['origin'] = 'self',
): DaliBusTransaction => ({
  forward,
  backward: { garbled: false, value: 254 },
  origin,
  observedAt: new Date('2026-01-02T03:04:05.000Z'),
});

const payload = ({ addressByte, dataByte, sendTwice }: DaliFrame) => ({
  addressByte,
  dataByte,
  sendTwice,
});

const wireOf = (t: DaliBusTransaction) => DaliBusTransactionCodec.codec.encode(t);

async function oneBus() {
  const bus = new FakeDaliController();
  const rig = await startedRig({ factory: new RigFactory({ 0: bus }) });
  return { ...rig, bus };
}

async function twoBuses() {
  const a = new FakeDaliController();
  const b = new FakeDaliController();
  const rig = await startedRig({ factory: new RigFactory({ 0: a, 1: b }) });
  return { ...rig, a, b };
}

/** Lets everything already due run; no time passes. */
const settle = (rig: Rig) => rig.ctx.clock.advance(millis(0));

describe('`bus.<i>.raw` send', () => {
  it('[18 §8] is `mutates`; `traffic` and `health` can be subscribed', async () => {
    const rig = await oneBus();

    const response = await rig.get('$introspect');

    const body: unknown = response.ok ? response.body : undefined;
    const field = ['kinds', 'dali.raw', 'fields'];
    expect(body).toHaveProperty([...field, 'send', 'effect'], 'mutates');
    expect(body).toHaveProperty([...field, 'traffic', 'subscribe'], true);
    expect(body).toHaveProperty([...field, 'health', 'subscribe'], true);
  });

  it('[18 §8] puts the frame on the bus and answers the transaction', async () => {
    const rig = await oneBus();
    rig.bus.reply(FRAME, { ok: true, result: transaction(FRAME) });

    const response = await rig.call('bus.0.raw.send', payload(FRAME));

    expect(response).toMatchObject({ ok: true, body: wireOf(transaction(FRAME)) });
    expect(rig.bus.sent.map((sent) => sent.frame)).toEqual([FRAME]);
  });

  it.each(DALI_BUS_EXCEPTION_KINDS)('[18 §8] answers `%s` as a domain error', async (kind) => {
    const rig = await oneBus();
    rig.bus.reply(FRAME, { ok: false, kind: 'domain-error', domainErrorKind: kind, detail: kind });

    const response = await rig.call('bus.0.raw.send', payload(FRAME));

    expect(response).toMatchObject({
      ok: false,
      error: { kind: 'domain-error', domainErrorKind: kind },
    });
  });

  it.each(['unreachable', 'timeout'] as const)('[18 §8] passes `%s` through', async (kind) => {
    const rig = await oneBus();
    rig.bus.reply(FRAME, { ok: false, kind, detail: 'no answer' });

    const response = await rig.call('bus.0.raw.send', payload(FRAME));

    expect(response).toMatchObject({ ok: false, error: { kind } });
  });

  it.each([
    { name: 'a byte too large', args: { addressByte: 256, dataByte: 0, sendTwice: false } },
    { name: 'no dataByte', args: { addressByte: 1, sendTwice: false } },
    { name: 'no sendTwice', args: { addressByte: 1, dataByte: 0 } },
    { name: 'a string', args: 'off' },
  ])('[18 §8] answers `bad-payload` to $name and sends nothing', async ({ args }) => {
    const rig = await oneBus();

    const response = await rig.call('bus.0.raw.send', args);

    expect(response).toMatchObject({ ok: false, error: { kind: 'bad-payload' } });
    expect(rig.bus.sent).toEqual([]);
  });

  it('[18 §3.1] goes through the queue: a second frame waits for the one in flight', async () => {
    const rig = await oneBus();
    rig.bus.reply(FRAME, { ok: true, result: transaction(FRAME) });
    rig.bus.reply(OTHER, { ok: true, result: transaction(OTHER) });
    const release = rig.bus.hold(FRAME);

    const first = rig.call('bus.0.raw.send', payload(FRAME));
    const second = rig.call('bus.0.raw.send', payload(OTHER));
    await settle(rig);

    expect(rig.bus.sent.map((sent) => sent.frame)).toEqual([FRAME]);

    release();

    expect(await first).toMatchObject({ ok: true });
    expect(await second).toMatchObject({ ok: true });
    expect(rig.bus.sent.map((sent) => sent.frame)).toEqual([FRAME, OTHER]);
  });

  it('[18 §3.1] has a queue per bus: a held bus 0 does not delay bus 1', async () => {
    const rig = await twoBuses();
    rig.a.reply(FRAME, { ok: true, result: transaction(FRAME) });
    rig.b.reply(OTHER, { ok: true, result: transaction(OTHER) });
    const release = rig.a.hold(FRAME);

    const held = rig.call('bus.0.raw.send', payload(FRAME));
    const free = await rig.call('bus.1.raw.send', payload(OTHER));

    expect(free).toMatchObject({ ok: true });
    release();
    expect(await held).toMatchObject({ ok: true });
  });
});

describe('`bus.<i>.raw` traffic', () => {
  it('[18 §8] emits every transaction of `onTraffic`; GET is the last one', async () => {
    const rig = await oneBus();
    const first = transaction(FRAME, 'other');
    const last = transaction(OTHER, 'unknown');

    rig.bus.traffic(first);
    rig.bus.traffic(last);
    await settle(rig);

    expect(rig.emitted('bus.0.raw.traffic')).toEqual([wireOf(first), wireOf(last)]);
    expect(await rig.get('bus.0.raw.traffic')).toMatchObject({ ok: true, body: wireOf(last) });
  });

  it('[18 §8] GET before any transaction is `unreachable`', async () => {
    const rig = await oneBus();

    const response = await rig.get('bus.0.raw.traffic');

    expect(response).toMatchObject({ ok: false, error: { kind: 'unreachable' } });
  });
});

describe('`bus.<i>.raw` health', () => {
  const healthOf = (body: unknown) =>
    DaliBusHealthCodec.codec.decode(Values.json().codec.encode(body));

  it.each<DaliBusHealth>([
    { state: 'unknown', lastGoodAt: null },
    { state: 'online', lastGoodAt: new Date('2026-01-02T03:04:05.000Z') },
    { state: 'offline', detail: 'short-circuit', lastGoodAt: null },
  ])("[18 §8] GET is the controller's health from the start: $state", async (health) => {
    const bus = new FakeDaliController();
    bus.health(health);
    const rig = await startedRig({ factory: new RigFactory({ 0: bus }) });

    const response = await rig.get('bus.0.raw.health');

    expect(response.ok && healthOf(response.body)).toEqual(health);
  });

  it('[18 §8] each `onHealth` is an event', async () => {
    const rig = await oneBus();
    const states: DaliBusHealth[] = [
      { state: 'online', lastGoodAt: new Date('2026-01-02T03:04:05.000Z') },
      { state: 'degraded', detail: 'checksum-error', lastGoodAt: null },
    ];

    for (const health of states) rig.bus.health(health);
    await settle(rig);

    expect(rig.emitted('bus.0.raw.health').map(healthOf)).toEqual(states);
  });
});

describe('two buses', () => {
  it('[18 §12] send, traffic and health of one bus never touch the other', async () => {
    const rig = await twoBuses();
    rig.b.reply(FRAME, { ok: true, result: transaction(FRAME) });

    await rig.call('bus.1.raw.send', payload(FRAME));
    rig.b.traffic(transaction(OTHER, 'other'));
    rig.b.health({ state: 'offline', lastGoodAt: null });
    await settle(rig);

    expect(rig.a.sent).toEqual([]);
    expect(rig.b.sent).toHaveLength(1);
    expect(rig.emitted('bus.0.raw.traffic')).toEqual([]);
    expect(rig.emitted('bus.0.raw.health')).toEqual([]);
    expect(rig.emitted('bus.1.raw.traffic')).toHaveLength(1);
    expect(rig.emitted('bus.1.raw.health')).toHaveLength(1);
    expect(await rig.get('bus.0.raw.traffic')).toMatchObject({
      ok: false,
      error: { kind: 'unreachable' },
    });
    expect(await rig.get('bus.0.raw.health')).toMatchObject({
      ok: true,
      body: { state: 'unknown' },
    });
  });
});
