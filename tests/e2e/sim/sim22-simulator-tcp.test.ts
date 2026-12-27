import type { Endpoint } from '@kapsle/simulator';
import { expect, onTestFinished } from 'vitest';

import { e2e, makeConfig } from '../harness/define.js';
import {
  connectModbus,
  encode,
  holdingReply,
  readCoils,
  readHolding,
  writeCoil,
  writeRegister,
} from '../harness/modbus-tcp.js';
import { startSimulator } from '../harness/platform-sim.js';

const config = makeConfig({
  id: 'simulator-tcp',
  title: 'simulated units over Modbus TCP',
  description: 'startSim on `tcp`, seen by a Modbus client (simulator/01 §1, §2)',
});

// Addresses of `Via Unit 1` in the vendor maps of the Patron S107 (simulator/03 §1).
const S107 = 'patron/Patron_S107';
const DO_1_1 = 0; // coil
const DI_1_3 = 6; // coil
const PWM_PRESCALER = 1017; // holding register

const M527 = 'patron/Patron_M527';

const s107 = () => startSimulator({ transport: 'tcp', units: [{ id: 1, map: S107 }] });

e2e(config, (test) => {
  test('[01 §2] the endpoint is on 127.0.0.1, on a free port, and takes a client', async () => {
    const sim = await s107();

    expect(sim.endpoint).toMatchObject({ kind: 'tcp', host: '127.0.0.1' });
    expect(sim.endpoint.kind === 'tcp' && sim.endpoint.port).toBeGreaterThan(0);
    await connectModbus(sim.endpoint);
  });

  test('[01 §1] a client reads what `set` changed, and `get` sees what it wrote', async () => {
    const sim = await s107();
    const client = await connectModbus(sim.endpoint);
    const unit = sim.unit(1);

    unit.set('Digital Input 1.3', true);
    unit.set('Section PWM prescaler', 1234);

    expect(await client.request({ transaction: 1, unit: 1, pdu: readCoils(DI_1_3) })).toEqual({
      transaction: 1,
      unit: 1,
      pdu: [1, 1, 1],
    });
    expect(
      await client.request({ transaction: 2, unit: 1, pdu: readHolding(PWM_PRESCALER) }),
    ).toEqual({ transaction: 2, unit: 1, pdu: holdingReply(1234) });

    expect(unit.get('Digital Output 1.1')).toBe(false);
    await client.request({ transaction: 3, unit: 1, pdu: writeCoil(DO_1_1, true) });
    await client.request({ transaction: 4, unit: 1, pdu: writeRegister(PWM_PRESCALER, 99) });

    expect(unit.get('Digital Output 1.1')).toBe(true);
    expect(unit.get('Section PWM prescaler')).toBe(99);
  });

  test('[01 §1] `onWrite` reports a write of the client, not a `set`', async () => {
    const sim = await s107();
    const client = await connectModbus(sim.endpoint);
    const writes: [string, number | boolean][] = [];
    sim.unit(1).onWrite((name, value) => writes.push([name, value]));

    sim.unit(1).set('Digital Input 1.3', true);
    await client.request({ transaction: 1, unit: 1, pdu: writeCoil(DO_1_1, true) });

    expect(writes).toEqual([['Digital Output 1.1', true]]);
  });

  test('[01 §1] several units on one line each answer for their own id', async () => {
    const sim = await startSimulator({
      transport: 'tcp',
      units: [
        { id: 1, map: S107 },
        { id: 7, map: S107 },
      ],
    });
    const client = await connectModbus(sim.endpoint);
    sim.unit(1).set('Section PWM prescaler', 11);
    sim.unit(7).set('Section PWM prescaler', 77);
    const pdu = readHolding(PWM_PRESCALER);

    expect(await client.request({ transaction: 1, unit: 7, pdu })).toEqual({
      transaction: 1,
      unit: 7,
      pdu: holdingReply(77),
    });
    expect(await client.request({ transaction: 2, unit: 1, pdu })).toEqual({
      transaction: 2,
      unit: 1,
      pdu: holdingReply(11),
    });
    expect(() => sim.unit(2)).toThrow();
  });

  test('[01 §1] a unit without `section` is section 1, `section: 2` serves section 2', async () => {
    const sim = await startSimulator({
      transport: 'tcp',
      units: [
        { id: 1, map: M527 },
        { id: 2, map: M527, section: 2 },
      ],
    });
    const client = await connectModbus(sim.endpoint);

    // Coil 0 is the first output of its section.
    await client.request({ transaction: 1, unit: 1, pdu: writeCoil(0, true) });
    await client.request({ transaction: 2, unit: 2, pdu: writeCoil(0, true) });

    expect(sim.unit(1).get('Digital Output 1.1')).toBe(true);
    expect(sim.unit(2).get('Relay Output 2.1')).toBe(true);
  });

  test('[01 §1] `requests` lists unit, function code, address and count', async () => {
    const sim = await s107();
    const client = await connectModbus(sim.endpoint);

    await client.request({ transaction: 1, unit: 1, pdu: readCoils(4, 4) });
    await client.request({ transaction: 2, unit: 1, pdu: writeRegister(PWM_PRESCALER, 5) });

    expect(sim.requests).toEqual([
      { unit: 1, fn: 1, address: 4, count: 4 },
      { unit: 1, fn: 6, address: PWM_PRESCALER, count: 1 },
    ]);
  });

  test('[01 §1] two sims are two lines: own endpoint, own state', async () => {
    const first = await s107();
    const second = await s107();
    expect(second.endpoint).not.toEqual(first.endpoint);
    const client = await connectModbus(first.endpoint);

    await client.request({ transaction: 1, unit: 1, pdu: writeCoil(DO_1_1, true) });

    expect(first.unit(1).get('Digital Output 1.1')).toBe(true);
    expect(second.unit(1).get('Digital Output 1.1')).toBe(false);
    expect(second.requests).toEqual([]);
  });

  test('[01 §1] `close()` ends a connected client and refuses a new one', async () => {
    const sim = await s107();
    const client = await connectModbus(sim.endpoint);
    await client.request({ transaction: 1, unit: 1, pdu: readCoils(DO_1_1) });

    await sim.close();

    await client.closed;
    await expect(connectModbus(sim.endpoint)).rejects.toThrow('ECONNREFUSED');
  });

  test('[01 §2] a request split over TCP packets is answered', async () => {
    const sim = await s107();
    const client = await connectModbus(sim.endpoint);
    sim.unit(1).set('Section PWM prescaler', 42);
    const pdu = readHolding(PWM_PRESCALER);
    const second = encode({ transaction: 2, unit: 1, pdu });
    const third = encode({ transaction: 3, unit: 1, pdu });

    // Each reply shows that the part sent along with its request has arrived, so the rest
    // comes in a later packet. The first cut is inside the header, the second after it.
    client.write(Buffer.concat([encode({ transaction: 1, unit: 1, pdu }), second.subarray(0, 3)]));
    expect(await client.next()).toMatchObject({ transaction: 1 });
    client.write(Buffer.concat([second.subarray(3), third.subarray(0, 9)]));
    expect(await client.next()).toEqual({ transaction: 2, unit: 1, pdu: holdingReply(42) });
    client.write(third.subarray(9));
    expect(await client.next()).toEqual({ transaction: 3, unit: 1, pdu: holdingReply(42) });
  });

  test('[01 §2] two requests in one TCP packet are each answered', async () => {
    const sim = await s107();
    const client = await connectModbus(sim.endpoint);
    const pdu = readHolding(PWM_PRESCALER);

    client.write(
      Buffer.concat([
        encode({ transaction: 1, unit: 1, pdu }),
        encode({ transaction: 2, unit: 1, pdu }),
      ]),
    );

    expect(await client.next()).toMatchObject({ transaction: 1 });
    expect(await client.next()).toMatchObject({ transaction: 2 });
  });

  test('[basics/03 §2.1] the simulator of a test is closed after it', async () => {
    const started: { endpoint?: Endpoint } = {};
    // Registered before the start, so it runs after the harness closed the sim.
    onTestFinished(async () => {
      const { endpoint } = started;
      if (endpoint) await expect(connectModbus(endpoint)).rejects.toThrow('ECONNREFUSED');
    });

    started.endpoint = (await s107()).endpoint;

    await connectModbus(started.endpoint);
  });
});
