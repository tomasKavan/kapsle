import { address, driverId, tail } from '@kapsle/module-sdk';
import { fakeContext } from '@kapsle/module-sdk/testing';
import { describe, expect, it } from 'vitest';

import type { ModbusIoConfig } from './modbus-io-config.js';
import {
  descriptor,
  line,
  manifestDescriptor,
  RTU,
  type Transport,
} from './testing/modbus-io-fixtures.js';

const RELAY: Transport = { kind: 'modbus-relay', driverId: 'RS1' };
const TCP: Transport = { kind: 'modbus-tcp', host: '10.0.0.5', port: 502 };

const config = line([[1, 'box']]);

describe('what `main` reads from a `ModbusIoConfig`', () => {
  it.each<[string, Transport, readonly string[]]>([
    ['a `modbus-relay` line links the driver it goes through', RELAY, ['RS1']],
    ['a `modbus-rtu` line links no driver', RTU, []],
    ['a `modbus-tcp` line links no driver', TCP, []],
  ])('[05 §9] %s', async (_, transport, drivers) => {
    const driver = await descriptor();

    expect(driver.declaredLinks?.({ ...config, transport })).toEqual({ drivers });
  });

  it.each<[string, Transport, readonly string[]]>([
    ['a `modbus-rtu` line holds its serial port', RTU, ['serial:/dev/ttyNS0']],
    ['a `modbus-tcp` line holds its address', TCP, ['tcp:10.0.0.5:502']],
    ['a `modbus-relay` line holds nothing', RELAY, []],
  ])('[02 §9] %s', async (_, transport, resources) => {
    const driver = await descriptor();

    expect(driver.declaredResources?.({ ...config, transport })).toEqual(resources);
  });

  it('[02 §7] a reload takes an equal config as unchanged', async () => {
    const driver = await descriptor();

    expect(driver.isConfigEqual(config, structuredClone(config))).toBe(true);
  });

  it.each<[string, Partial<ModbusIoConfig>]>([
    ['the transport', { transport: { ...RTU, baudRate: 9600 } }],
    ['`rates:`', { rates: { fast: 100 } }],
    ['the unit of a device', { devices: line([[2, 'box']]).devices }],
    ['the definition of a device', { devices: line([[1, 'other']]).devices }],
  ])('[02 §7] a reload takes a change of %s as a change', async (_, changes) => {
    const driver = await descriptor();

    expect(driver.isConfigEqual(config, { ...config, ...changes })).toBe(false);
  });
});

describe('the `modbus-io` driver of the manifest', () => {
  // A relay line needs no port: the real facade watches its owner from `open()` to `close()`.
  it('[15 §10] opens and closes the `modbus-kit` transport of its config', async () => {
    const ctx = fakeContext();
    const instance = (await manifestDescriptor()).createInstance(ctx);
    const owner = address(driverId('RS1'), tail('$introspect'));
    const other = fakeContext({ id: driverId('RS1') }).messaging;
    ctx.messaging.peer(driverId('RS1'), {
      onRequest: (req) => other.request(req),
      onEmit: other.onEmit,
      expand: other.expand,
    });

    await instance.configure({ transport: RELAY, devices: [] });
    expect(ctx.messaging.listSubscriptions()).toContain(owner);

    await instance.stop();
    expect(ctx.messaging.listSubscriptions()).not.toContain(owner);
  });
});
