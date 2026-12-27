import { expect } from 'vitest';

import { e2e, makeConfig } from '../harness/define.js';
import { connectModbus, holdingReply, readCoils, readHolding } from '../harness/modbus-tcp.js';
import { startSimulator } from '../harness/platform-sim.js';

const config = makeConfig({
  id: 'simulator-memory',
  title: 'a simulated unit from a memory',
  description: '`addUnit` on a running sim, seen by a Modbus TCP client (simulator/01 §1.1)',
});

/** Function code 2, one discrete input at address 0. */
const READ_INPUT_0 = [2, 0, 0, 0, 1];

e2e(config, (test) => {
  test('[simulator/01 §1.1] a client reads a unit added to a running sim', async () => {
    const sim = await startSimulator({ transport: 'tcp', units: [] });
    const client = await connectModbus(sim.endpoint);

    sim.addUnit(1, { discreteInputs: { 0: true }, holdingRegisters: { 0: 10, 65535: 11 } });
    sim.addUnit(2, { holdingRegisters: { 0: 20 } });

    expect(await client.request({ transaction: 1, unit: 1, pdu: READ_INPUT_0 })).toEqual({
      transaction: 1,
      unit: 1,
      pdu: [2, 1, 1],
    });
    expect(await client.request({ transaction: 2, unit: 1, pdu: readHolding(1) })).toMatchObject({
      pdu: [0x83, 2],
    });
    expect(await client.request({ transaction: 3, unit: 1, pdu: readCoils(0) })).toMatchObject({
      pdu: [0x81, 1],
    });

    // A unit that is gone answers nothing: the next reply on the line is that of unit 2.
    sim.unit(1).gone();
    client.send({ transaction: 4, unit: 1, pdu: readHolding(0) });
    expect(await client.request({ transaction: 5, unit: 2, pdu: readHolding(0) })).toEqual({
      transaction: 5,
      unit: 2,
      pdu: holdingReply(20),
    });
  });
});
