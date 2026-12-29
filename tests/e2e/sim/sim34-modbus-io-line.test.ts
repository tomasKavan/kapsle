import { fakeContext } from '@kapsle/module-sdk/testing';
import { startSim } from '@kapsle/simulator';
import * as unipi from '@kapsle/unipi';
import { expect, onTestFinished } from 'vitest';

import { e2e, makeConfig } from '../harness/define.js';
import { contribute, startModbusIo } from '../harness/modbus-io.js';

const config = makeConfig({
  id: 'modbus-io-line',
  title: 'the `modbus-io` driver on two simulated units of one RTU line',
  description: 'an Extension xS11 and an IAQ sensor, over the real Modbus engine (15 §11)',
});

/** Starting the line and scanning take real time. */
const TIMEOUT = { timeout: 60_000 };

const UNIPI = new URL('../../../packages/unipi/', import.meta.url);
const DRIVER_KIT = new URL('../../../packages/driver-kit/', import.meta.url);

/** The plugins of `@kapsle/unipi` and the `sensor.*` types. */
async function plugins() {
  const ctx = fakeContext();
  await contribute(ctx, UNIPI, () => Promise.resolve(unipi));
  // `driver-kit` does not export these factories, so its source is loaded.
  await contribute(
    ctx,
    DRIVER_KIT,
    (path) => {
      const source = path.replace(/^\.\/dist\/(.*)\.js$/, 'src/$1.ts');
      return import(new URL(source, DRIVER_KIT).href);
    },
    (id) => id.startsWith('sensor.'),
  );
  return ctx;
}

e2e(config, (test) => {
  test(
    '[15 §11] both units are configured, shake hands and are ready; a channel of each is read and set',
    TIMEOUT,
    async () => {
      const sim = await startSim({
        transport: 'serial',
        units: [
          { id: 1, map: 'extensions/Extension_xS11' },
          { id: 7, map: 'accessories/Accessory_IAQ' },
        ],
      });
      onTestFinished(() => sim.close());
      if (sim.endpoint.kind !== 'serial') throw new Error('a serial line was asked for');
      const xs11 = sim.unit(1);
      const iaq = sim.unit(7);
      // What `unipi.handshake` checks: the firmware and the census of an xS11.
      xs11.set('Firmware Version', 0x0600);
      xs11.set('Number of I/Os', 12 | (13 << 8));
      xs11.set('Number of peripherals', 0);
      xs11.set('Digital Input 1.1', true);
      iaq.set('Temperature (°C)', 21.5);

      const { request, reads } = await startModbusIo(await plugins(), {
        transport: { kind: 'modbus-rtu', path: sim.endpoint.path, baudRate: 115200 },
        devices: [
          { unit: 1, definition: 'modbus/unipi/xs11' },
          { unit: 7, definition: 'modbus/unipi/iaq-th' },
        ],
      });

      await reads('1.unipi.di.01', { value: true });
      expect(await request('SET', '1.unipi.ro.01', true)).toMatchObject({ ok: true });
      expect(xs11.get('Relay Output 1.1')).toBe(true);
      await reads('1.unipi.ro.01', true);

      await reads('7.sensor.temp.01', { value: 21.5 });
      expect(await request('SET', '7.unipi.ledLevel.01', 40)).toMatchObject({ ok: true });
      expect(iaq.get('LED intensity (%) - range 1-100')).toBe(40);
      await reads('7.unipi.ledLevel.01', 40);
    },
  );
});
