import type { Endpoint } from '@kapsle/simulator';
import { expect, onTestFinished, vi } from 'vitest';

import { e2e, makeConfig } from '../harness/define.js';
import {
  connectModbus,
  encode,
  holdingReply,
  readHolding,
  writeRegister,
  type Frame,
  type ModbusClient,
} from '../harness/modbus-tcp.js';
import { startSimulator } from '../harness/platform-sim.js';

const config = makeConfig({
  id: 'simulator-faults',
  title: 'faults of a simulated line over Modbus TCP',
  description: 'Each fault as a Modbus client sees it (simulator/01 §4, §5)',
});

// Holding registers of the Patron S107, `Via Unit 1` (simulator/03 §1).
const PRESCALER = 1017; // Section PWM prescaler
const CYCLE = 1018; // Section PWM cycle length

/** Two S107 units on one line and a client. `setTimeout` is faked: a delay passes only by hand. */
async function setup() {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  // Registered first, so it runs last: the sim is closed while the timers are still fake.
  onTestFinished(() => {
    vi.useRealTimers();
  });
  const sim = await startSimulator({
    transport: 'tcp',
    units: [
      { id: 1, map: 'patron/Patron_S107' },
      { id: 2, map: 'patron/Patron_S107' },
    ],
  });
  const client = await connectModbus(sim.endpoint);
  return { sim, unit: sim.unit(1), client };
}

const request = (transaction: number, pdu: readonly number[], unit = 1): Frame => ({
  transaction,
  unit,
  pdu,
});

/** A write of the prescaler: FC 6, whose reply repeats the request. */
const write = (transaction: number): Frame => request(transaction, writeRegister(PRESCALER, 5));

/** A read of a register no test changes, and its reply. */
const ping = (transaction: number): Frame => request(transaction, readHolding(CYCLE));
const pong = (transaction: number): Frame => request(transaction, holdingReply(0));

/**
 * What the line carries in place of the reply to `frame`. A ping follows the frame, and its reply
 * ends the capture: replies are sent in the order of the requests (01 §4).
 */
async function insteadOfReply(client: ModbusClient, frame: Frame): Promise<Buffer> {
  const end = encode(pong(1000));
  client.send(frame);
  client.send(ping(1000));
  const bytes = await client.until(end);
  return bytes.subarray(0, bytes.length - end.length);
}

/** Connects to a line that is coming back, one turn of the event loop at a time. */
async function reconnect(endpoint: Endpoint): Promise<ModbusClient> {
  for (let attempt = 1; ; attempt += 1) {
    try {
      return await connectModbus(endpoint);
    } catch (error) {
      if (attempt === 1000) throw error;
      await new Promise((resolve) => setImmediate(resolve));
    }
  }
}

e2e(config, (test) => {
  test('[01 §4] a delayed reply does not hold the next request', async () => {
    const { unit, client } = await setup();
    unit.fault('late-response', { ms: 800 });

    client.send(ping(1));

    // No time passes, so the delayed reply cannot be out yet.
    expect(await client.request(ping(2))).toEqual(pong(2));
    expect(await client.request(request(3, readHolding(CYCLE), 2))).toEqual(
      request(3, holdingReply(0), 2),
    );
    await vi.advanceTimersByTimeAsync(800);
    expect(await client.next()).toEqual(pong(1));
  });

  test('[01 §5] exception: an exception reply with `code`, the write not applied', async () => {
    const { unit, client } = await setup();
    unit.fault('exception', { code: 6 });

    expect(await client.request(write(1))).toEqual(request(1, [0x86, 6]));
    expect(unit.get('Section PWM prescaler')).toBe(0);

    expect(await client.request(write(2))).toEqual(write(2));
    expect(unit.get('Section PWM prescaler')).toBe(5);
  });

  test('[01 §5] timeout: no reply, the write applied', async () => {
    const { unit, client } = await setup();
    unit.fault('timeout');

    client.send(write(1));

    expect(await client.request(ping(2))).toEqual(pong(2));
    expect(unit.get('Section PWM prescaler')).toBe(5);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(await client.request(ping(3))).toEqual(pong(3));
  });

  test('[01 §5] late-response: the reply `ms` later, old values, own transaction id', async () => {
    const { unit, client } = await setup();
    unit.set('Section PWM prescaler', 1);
    unit.fault('late-response', { ms: 800 });

    client.send(request(1, readHolding(PRESCALER)));
    expect(await client.request(ping(2))).toEqual(pong(2));
    unit.set('Section PWM prescaler', 2);
    await vi.advanceTimersByTimeAsync(799);
    expect(await client.request(ping(3))).toEqual(pong(3));
    await vi.advanceTimersByTimeAsync(1);

    expect(await client.next()).toEqual(request(1, holdingReply(1)));
  });

  test('[01 §5] late-response: the write is applied before the reply', async () => {
    const { unit, client } = await setup();
    unit.fault('late-response', { ms: 800 });

    client.send(write(1));
    expect(await client.request(ping(2))).toEqual(pong(2));
    expect(unit.get('Section PWM prescaler')).toBe(5);
    await vi.advanceTimersByTimeAsync(800);

    expect(await client.next()).toEqual(write(1));
  });

  test('[01 §5] truncated: only the first bytes of the reply, the write applied', async () => {
    const { unit, client } = await setup();
    unit.fault('truncated');
    const reply = encode(write(1));

    const sent = await insteadOfReply(client, write(1));

    expect(sent.length).toBeGreaterThan(0);
    expect(sent.length).toBeLessThan(reply.length);
    expect(sent).toEqual(reply.subarray(0, sent.length));
    expect(unit.get('Section PWM prescaler')).toBe(5);
  });

  test('[01 §5] bad-crc: `fault` throws on TCP and spoils nothing', async () => {
    const { unit, client } = await setup();

    expect(() => {
      unit.fault('bad-crc');
    }).toThrow();

    expect(await client.request(ping(1))).toEqual(pong(1));
  });

  test('[01 §5] wrong-unit: a reply with another unit id, the write applied', async () => {
    const { unit, client } = await setup();
    unit.fault('wrong-unit');

    const reply = await client.request(write(1));

    expect(reply).toMatchObject({ transaction: 1, pdu: write(1).pdu });
    expect(reply.unit).not.toBe(1);
    expect(unit.get('Section PWM prescaler')).toBe(5);
  });

  test('[01 §5] garbage: other bytes instead of the reply, the write applied', async () => {
    const { unit, client } = await setup();
    unit.fault('garbage');

    const sent = await insteadOfReply(client, write(1));

    expect(sent.length).toBeGreaterThan(0);
    expect(sent).not.toEqual(encode(write(1)));
    expect(unit.get('Section PWM prescaler')).toBe(5);
  });

  test('[01 §5] disconnect: the line drops, is down for `ms`, then comes back', async () => {
    const { sim, unit, client } = await setup();
    const { endpoint } = sim;
    unit.fault('disconnect', { ms: 2000 });

    client.send(write(1));
    await client.closed;

    expect(client.unread).toHaveLength(0);
    expect(unit.get('Section PWM prescaler')).toBe(5);
    await expect(connectModbus(endpoint)).rejects.toThrow('ECONNREFUSED');
    await vi.advanceTimersByTimeAsync(1999);
    await expect(connectModbus(endpoint)).rejects.toThrow('ECONNREFUSED');
    await vi.advanceTimersByTimeAsync(1);

    const again = await reconnect(endpoint);
    expect(await again.request(ping(2))).toEqual(pong(2));
    expect(sim.endpoint).toEqual(endpoint);
  });

  test('[01 §1] after `gone()` a unit answers nothing until `back()`', async () => {
    const { unit, client } = await setup();
    const other = request(2, readHolding(CYCLE), 2);
    unit.gone();

    client.send(ping(1));

    // The first frame back is the other unit's: unit 1 sent none.
    expect(await client.request(other)).toEqual(request(2, holdingReply(0), 2));
    unit.back();
    expect(await client.request(ping(3))).toEqual(pong(3));
  });

  test('[01 §1] `close()` with a late reply pending resolves, the reply is not sent', async () => {
    const { sim, unit, client } = await setup();
    unit.fault('late-response', { ms: 60_000 });
    client.send(ping(1));
    expect(await client.request(ping(2))).toEqual(pong(2));

    await sim.close();
    await client.closed;
    await vi.advanceTimersByTimeAsync(60_000);

    expect(client.unread).toHaveLength(0);
  });

  test('[01 §1] `close()` with a disconnect pending resolves, the line stays down', async () => {
    const { sim, unit, client } = await setup();
    unit.fault('disconnect', { ms: 60_000 });
    client.send(ping(1));
    await client.closed;

    await sim.close();
    await vi.advanceTimersByTimeAsync(60_000);
    // A line that wrongly came back would be listening after one turn of the event loop.
    await new Promise((resolve) => setImmediate(resolve));

    await expect(connectModbus(sim.endpoint)).rejects.toThrow('ECONNREFUSED');
  });
});
