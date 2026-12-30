import { fakeContext } from '@kapsle/module-sdk/testing';
import { startSim } from '@kapsle/simulator';
import { expect, onTestFinished } from 'vitest';

import { e2e, makeConfig } from '../harness/define.js';
import { contribute, startModbusIo } from '../harness/modbus-io.js';
import * as acme from './plugins/acme-wm3f/index.js';

const config = makeConfig({
  id: 'modbus-io-own-definition',
  title: 'a bring-your-own device on the `modbus-io` driver',
  description: "a vendor package's definition, binder and handshake on a simulated unit (15 §8)",
});

/** Starting the line and scanning take real time. */
const TIMEOUT = { timeout: 60_000 };

const PACKAGE = new URL('./plugins/acme-wm3f/', import.meta.url);

/** A unit whose register 1 is `id`; register 10 is what the definition names, 110 what counts. */
const memory = (id: number) => ({ holdingRegisters: { 1: id, 10: 7, 110: 84 } });

e2e(config, (test) => {
  test(
    '[15 §11] the unit handshakes and binds; `GET` and `SET` reach the handlers of the binder',
    TIMEOUT,
    async () => {
      const sim = await startSim({ transport: 'serial', units: [] });
      onTestFinished(() => sim.close());
      if (sim.endpoint.kind !== 'serial') throw new Error('a serial line was asked for');
      sim.addUnit(5, memory(0x3f));
      sim.addUnit(6, memory(0));
      const ctx = fakeContext();
      await contribute(ctx, PACKAGE, () => Promise.resolve(acme));

      const { request, reads } = await startModbusIo(ctx, {
        transport: { kind: 'modbus-rtu', path: sim.endpoint.path, baudRate: 115200 },
        devices: [
          { unit: 5, definition: 'modbus/acme/wm-3f' },
          { unit: 6, definition: 'modbus/acme/wm-3f' },
        ],
      });

      await reads('5.acme.wm-relay.01', 42);
      expect(await request('SET', '5.acme.wm-relay.01', 100)).toMatchObject({ ok: true });
      expect(sim.requests).toContainEqual({ unit: 5, fn: 6, address: 110, count: 1 });
      expect(sim.requests).not.toContainEqual(expect.objectContaining({ fn: 6, address: 10 }));
      await reads('5.acme.wm-relay.01', 100);

      // The unit the handshake of the package refuses is listed and answers nothing.
      expect(await request('GET', '6.acme.wm-relay.01')).toMatchObject({
        ok: false,
        error: { kind: 'unreachable' },
      });
    },
  );
});
