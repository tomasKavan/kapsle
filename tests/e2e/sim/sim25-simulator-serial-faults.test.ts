import type { Endpoint } from '@kapsle/simulator';
import { expect, onTestFinished, vi } from 'vitest';

import { e2e, makeConfig } from '../harness/define.js';
import { encodeRtu, openSerial, type RtuClient, type RtuFrame } from '../harness/modbus-rtu.js';
import { holdingReply, readHolding, writeRegister } from '../harness/modbus-tcp.js';
import { startSimulator } from '../harness/platform-sim.js';

const config = makeConfig({
  id: 'simulator-serial-faults',
  title: 'faults of a simulated line over Modbus RTU',
  description: 'Each fault as a Modbus RTU master sees it (simulator/01 §4, §5)',
});

// Holding registers of the Patron S107, `Via Unit 1` (simulator/03 §1).
const PRESCALER = 1017; // Section PWM prescaler
const CYCLE = 1018; // Section PWM cycle length

/**
 * Two S107 units on one line and a client. `setTimeout` is faked once the line is up: a delay
 * passes only by hand.
 */
async function setup() {
  const sim = await startSimulator({
    transport: 'serial',
    units: [
      { id: 1, map: 'patron/Patron_S107' },
      { id: 2, map: 'patron/Patron_S107' },
    ],
  });
  const client = await openSerial(sim.endpoint);
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  // Registered last, so it runs first: the sim is closed with real timers.
  onTestFinished(() => {
    vi.useRealTimers();
  });
  return { sim, unit: sim.unit(1), client };
}

const frame = (pdu: readonly number[], unit = 1): RtuFrame => ({ unit, pdu });

/** A write of the prescaler: FC 6, whose reply repeats the request. */
const write = frame(writeRegister(PRESCALER, 5));

/** A read of a register no test changes, on unit 2, and its reply: told apart from unit 1's. */
const ping = frame(readHolding(CYCLE), 2);
const pong = frame(holdingReply(0), 2);

/**
 * What the line carries in place of the reply to `request`. A ping follows the request, and its
 * reply ends the capture: replies are sent in the order of the requests (01 §4).
 */
async function insteadOfReply(client: RtuClient, request: RtuFrame): Promise<Buffer> {
  const end = encodeRtu(pong);
  client.send(request);
  client.send(ping);
  const bytes = await client.until(end);
  return bytes.subarray(0, bytes.length - end.length);
}

/** Opens a line that is coming back. `vi.waitFor` also moves the fake timers on. */
function reopen(endpoint: Endpoint): Promise<RtuClient> {
  return vi.waitFor(() => openSerial(endpoint), { interval: 5, timeout: 5000 });
}

e2e(config, (test) => {
  test('[01 §4] a delayed reply does not hold the next request', async () => {
    const { unit, client } = await setup();
    unit.set('Section PWM prescaler', 1);
    unit.fault('late-response', { ms: 800 });

    client.send(frame(readHolding(PRESCALER)));

    // No time passes, so the delayed reply cannot be out yet.
    expect(await client.request(ping)).toEqual(pong);
    expect(await client.request(frame(readHolding(CYCLE)))).toEqual(frame(holdingReply(0)));
    await vi.advanceTimersByTimeAsync(800);
    expect(await client.next()).toEqual(frame(holdingReply(1)));
  });

  test('[01 §5] exception: an exception reply with `code`, the write not applied', async () => {
    const { unit, client } = await setup();
    unit.fault('exception', { code: 6 });

    expect(await client.request(write)).toEqual(frame([0x86, 6]));
    expect(unit.get('Section PWM prescaler')).toBe(0);

    expect(await client.request(write)).toEqual(write);
    expect(unit.get('Section PWM prescaler')).toBe(5);
  });

  test('[01 §5] timeout: no reply, the write applied', async () => {
    const { unit, client } = await setup();
    unit.fault('timeout');

    client.send(write);

    expect(await client.request(ping)).toEqual(pong);
    expect(unit.get('Section PWM prescaler')).toBe(5);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(await client.request(ping)).toEqual(pong);
  });

  test('[01 §5] late-response: the reply `ms` later, with the old values', async () => {
    const { unit, client } = await setup();
    unit.set('Section PWM prescaler', 1);
    unit.fault('late-response', { ms: 800 });

    client.send(frame(readHolding(PRESCALER)));
    expect(await client.request(ping)).toEqual(pong);
    unit.set('Section PWM prescaler', 2);
    await vi.advanceTimersByTimeAsync(799);
    expect(await client.request(ping)).toEqual(pong);
    await vi.advanceTimersByTimeAsync(1);

    expect(await client.next()).toEqual(frame(holdingReply(1)));
  });

  test('[01 §5] late-response: the write is applied before the reply', async () => {
    const { unit, client } = await setup();
    unit.fault('late-response', { ms: 800 });

    client.send(write);
    expect(await client.request(ping)).toEqual(pong);
    expect(unit.get('Section PWM prescaler')).toBe(5);
    await vi.advanceTimersByTimeAsync(800);

    expect(await client.next()).toEqual(write);
  });

  test('[01 §5] truncated: only the first bytes of the reply, the write applied', async () => {
    const { unit, client } = await setup();
    unit.fault('truncated');
    const reply = encodeRtu(write);

    const sent = await insteadOfReply(client, write);

    expect(sent.length).toBeGreaterThan(0);
    expect(sent.length).toBeLessThan(reply.length);
    expect(sent).toEqual(reply.subarray(0, sent.length));
    expect(unit.get('Section PWM prescaler')).toBe(5);
  });

  test('[01 §5] bad-crc: a reply with a wrong CRC, the next one right, the write applied', async () => {
    const { unit, client } = await setup();
    unit.fault('bad-crc');
    const reply = encodeRtu(write);

    const sent = await insteadOfReply(client, write);

    expect(sent.length).toBe(reply.length);
    expect(sent.subarray(0, -2)).toEqual(reply.subarray(0, -2));
    expect(sent.subarray(-2)).not.toEqual(reply.subarray(-2));
    expect(unit.get('Section PWM prescaler')).toBe(5);
    expect(await client.request(write)).toEqual(write);
  });

  test('[01 §5] wrong-unit: a reply with another unit id, the write applied', async () => {
    const { unit, client } = await setup();
    unit.fault('wrong-unit');

    // `request` checks the CRC: it is the right one for the other id.
    const reply = await client.request(write);

    expect(reply.pdu).toEqual(write.pdu);
    expect(reply.unit).not.toBe(1);
    expect(unit.get('Section PWM prescaler')).toBe(5);
  });

  test('[01 §5] garbage: other bytes instead of the reply, the write applied', async () => {
    const { unit, client } = await setup();
    unit.fault('garbage');

    const sent = await insteadOfReply(client, write);

    expect(sent.length).toBeGreaterThan(0);
    expect(sent).not.toEqual(encodeRtu(write));
    expect(unit.get('Section PWM prescaler')).toBe(5);
  });

  test('[01 §5] disconnect: the line drops, is down for `ms`, then the path works', async () => {
    const { sim, unit, client } = await setup();
    const { endpoint } = sim;
    unit.fault('disconnect', { ms: 2000 });

    client.send(write);
    await client.closed;

    expect(client.unread).toHaveLength(0);
    expect(unit.get('Section PWM prescaler')).toBe(5);
    await expect(openSerial(endpoint)).rejects.toThrow();
    await vi.advanceTimersByTimeAsync(1999);
    await expect(openSerial(endpoint)).rejects.toThrow();
    await vi.advanceTimersByTimeAsync(1);

    const again = await reopen(endpoint);
    expect(await again.request(ping)).toEqual(pong);
    expect(sim.endpoint).toEqual(endpoint);
  });

  test('[01 §1] `close()` with a disconnect pending resolves, the line stays down', async () => {
    const { sim, unit, client } = await setup();
    unit.fault('disconnect', { ms: 60_000 });
    client.send(write);
    await client.closed;

    await sim.close();
    await vi.advanceTimersByTimeAsync(60_000);
    vi.useRealTimers();
    // A line that wrongly came back would be up by the time another one is.
    await startSimulator({
      transport: 'serial',
      units: [{ id: 1, map: 'patron/Patron_S107' }],
    });

    await expect(openSerial(sim.endpoint)).rejects.toThrow();
  });
});
