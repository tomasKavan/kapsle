import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, onTestFinished, vi } from 'vitest';

import { e2e, makeConfig } from '../harness/define.js';
import { encodeRtu, openSerial, type RtuFrame } from '../harness/modbus-rtu.js';
import {
  holdingReply,
  readCoils,
  readHolding,
  writeCoil,
  writeRegister,
} from '../harness/modbus-tcp.js';
import { startSimulator } from '../harness/platform-sim.js';

const config = makeConfig({
  id: 'simulator-serial',
  title: 'simulated units over Modbus RTU',
  description: 'startSim on `serial`, seen by a Modbus RTU master (simulator/01 §1, §2)',
});

// Addresses of `Via Unit 1` in the vendor maps of the Patron S107 (simulator/03 §1).
const S107 = 'patron/Patron_S107';
const DO_1_1 = 0; // coil
const DI_1_3 = 6; // coil
const PWM_PRESCALER = 1017; // holding register

const s107 = () => startSimulator({ transport: 'serial', units: [{ id: 1, map: S107 }] });

const frame = (pdu: readonly number[], unit = 1): RtuFrame => ({ unit, pdu });

e2e(config, (test) => {
  test('[01 §2] the endpoint is a path, and a client opens it', async () => {
    const sim = await s107();

    expect(sim.endpoint.kind).toBe('serial');
    expect(sim.endpoint.kind === 'serial' && sim.endpoint.path.length).toBeGreaterThan(0);
    await openSerial(sim.endpoint);
  });

  test('[01 §1] a client reads what `set` changed, and `get` sees what it wrote', async () => {
    const sim = await s107();
    const client = await openSerial(sim.endpoint);
    const unit = sim.unit(1);

    unit.set('Digital Input 1.3', true);
    unit.set('Section PWM prescaler', 1234);

    expect(await client.request(frame(readCoils(DI_1_3)))).toEqual(frame([1, 1, 1]));
    expect(await client.request(frame(readHolding(PWM_PRESCALER)))).toEqual(
      frame(holdingReply(1234)),
    );

    expect(unit.get('Digital Output 1.1')).toBe(false);
    await client.request(frame(writeCoil(DO_1_1, true)));
    await client.request(frame(writeRegister(PWM_PRESCALER, 99)));

    expect(unit.get('Digital Output 1.1')).toBe(true);
    expect(unit.get('Section PWM prescaler')).toBe(99);
  });

  test('[01 §1] several units on one line each answer for their own id', async () => {
    const sim = await startSimulator({
      transport: 'serial',
      units: [
        { id: 1, map: S107 },
        { id: 7, map: S107 },
      ],
    });
    const client = await openSerial(sim.endpoint);
    sim.unit(1).set('Section PWM prescaler', 11);
    sim.unit(7).set('Section PWM prescaler', 77);
    const pdu = readHolding(PWM_PRESCALER);

    expect(await client.request(frame(pdu, 7))).toEqual(frame(holdingReply(77), 7));
    expect(await client.request(frame(pdu, 1))).toEqual(frame(holdingReply(11), 1));
  });

  test('[01 §1] two sims are two lines: own path, own state', async () => {
    const first = await s107();
    const second = await s107();
    expect(second.endpoint).not.toEqual(first.endpoint);
    const client = await openSerial(first.endpoint);

    await client.request(frame(writeCoil(DO_1_1, true)));

    expect(first.unit(1).get('Digital Output 1.1')).toBe(true);
    expect(second.unit(1).get('Digital Output 1.1')).toBe(false);
    expect(second.requests).toEqual([]);
  });

  test('[01 §1] `close()` resolves and the path can no longer be opened', async () => {
    const sim = await s107();
    const client = await openSerial(sim.endpoint);
    await client.request(frame(readCoils(DO_1_1)));

    await sim.close();

    await client.closed;
    await expect(openSerial(sim.endpoint)).rejects.toThrow();
  });

  test('[01 §2] without `socat`, `startSim` fails with an error that names it', async () => {
    const empty = await mkdtemp(join(tmpdir(), 'kapsle-no-socat-'));
    onTestFinished(async () => {
      vi.unstubAllEnvs();
      await rm(empty, { recursive: true, force: true });
    });
    vi.stubEnv('PATH', empty);

    await expect(s107()).rejects.toThrow(/socat/);
  });

  test('[01 §2] a request written in pieces is answered', async () => {
    const sim = await s107();
    const client = await openSerial(sim.endpoint);
    sim.unit(1).set('Section PWM prescaler', 42);
    const request = encodeRtu(frame(readHolding(PWM_PRESCALER)));
    const reply = frame(holdingReply(42));

    // Each reply shows that the part sent along with its request has arrived, so the rest
    // comes in a later piece.
    client.write(Buffer.concat([request, request.subarray(0, 1)]));
    expect(await client.next()).toEqual(reply);
    client.write(Buffer.concat([request.subarray(1), request.subarray(0, 7)]));
    expect(await client.next()).toEqual(reply);
    client.write(request.subarray(7));
    expect(await client.next()).toEqual(reply);
  });

  test('[01 §2] two requests in one write are each answered', async () => {
    const sim = await s107();
    const client = await openSerial(sim.endpoint);
    sim.unit(1).set('Section PWM prescaler', 42);

    client.write(
      Buffer.concat([
        encodeRtu(frame(readHolding(PWM_PRESCALER))),
        encodeRtu(frame(readCoils(DO_1_1))),
      ]),
    );

    expect(await client.next()).toEqual(frame(holdingReply(42)));
    expect(await client.next()).toEqual(frame([1, 1, 0]));
  });

  test('[01 §2] a client that closes the port and opens it again is answered', async () => {
    const sim = await s107();
    const first = await openSerial(sim.endpoint);
    await first.request(frame(writeRegister(PWM_PRESCALER, 7)));
    await first.close();

    const second = await openSerial(sim.endpoint);

    expect(await second.request(frame(readHolding(PWM_PRESCALER)))).toEqual(frame(holdingReply(7)));
  });

  test('[01 §3] another function code is `illegal-function`, the next request is answered', async () => {
    const sim = await s107();
    const client = await openSerial(sim.endpoint);
    const ping = frame(readCoils(DO_1_1));

    // Read discrete inputs, shaped like a read; read exception status, a function code alone.
    expect(await client.request(frame([2, 0, 0, 0, 1]))).toEqual(frame([0x82, 1]));
    expect(await client.request(ping)).toEqual(frame([1, 1, 0]));
    expect(await client.request(frame([7]))).toEqual(frame([0x87, 1]));
    expect(await client.request(ping)).toEqual(frame([1, 1, 0]));
  });

  test('[01 §3] a write of several coils and of several registers is applied and answered', async () => {
    const sim = await s107();
    const client = await openSerial(sim.endpoint);
    const unit = sim.unit(1);

    // FC 15: four coils from DO 1.1, one data byte, the first coil in its lowest bit.
    expect(await client.request(frame([15, 0, DO_1_1, 0, 4, 1, 0b0101]))).toEqual(
      frame([15, 0, DO_1_1, 0, 4]),
    );
    expect([1, 2, 3, 4].map((n) => unit.get(`Digital Output 1.${String(n)}`))).toEqual([
      true,
      false,
      true,
      false,
    ]);

    // FC 16: the PWM prescaler and the cycle length after it, four data bytes.
    const [high, low] = [PWM_PRESCALER >> 8, PWM_PRESCALER & 0xff];
    expect(await client.request(frame([16, high, low, 0, 2, 4, 0, 11, 0, 22]))).toEqual(
      frame([16, high, low, 0, 2]),
    );
    expect(unit.get('Section PWM prescaler')).toBe(11);
    expect(unit.get('Section PWM cycle length')).toBe(22);
  });

  test('[01 §4] after a request with a wrong CRC, the right one that follows is answered', async () => {
    const sim = await s107();
    const client = await openSerial(sim.endpoint);
    sim.unit(1).set('Section PWM prescaler', 42);
    const request = encodeRtu(frame(readHolding(PWM_PRESCALER)));
    const spoiled = Buffer.from(request);
    spoiled.writeUInt8(spoiled.readUInt8(spoiled.length - 1) ^ 0xff, spoiled.length - 1);
    const reply = encodeRtu(frame(holdingReply(42)));

    client.write(spoiled);
    client.write(request);

    // Only that the reply comes: 01 does not say how soon the line is in step again.
    expect((await client.until(reply)).subarray(-reply.length)).toEqual(reply);
  });
});
