import { driverKit } from '@kapsle/driver-kit';
import { loadDefinition } from '@kapsle/hw-definitions';
import { createHwModbusKit, createModbusTransport } from '@kapsle/modbus-kit';
import { checkValue, createKit, type Value } from '@kapsle/module-sdk';
import { FakePluginRegistry } from '@kapsle/module-sdk/testing';
import { describe, expect, it } from 'vitest';

import type { OnboardKit } from './onboard-kit.js';
import { onboardPlugin } from './onboard-plugin.js';

async function schema() {
  const kit = createKit<OnboardKit>('driver', {
    hostKits: {
      driver: {
        driverKit,
        modbus: { createModbusTransport, createHwModbusKit, loadDefinition },
        line: {},
      },
      api: { ws: {} },
    },
    plugins: new FakePluginRegistry(),
  });
  return (await onboardPlugin(kit)).config;
}

/** Path and code of each issue, sorted. */
async function issues(wire: Value): Promise<readonly string[]> {
  const found = checkValue((await schema()).schema, wire, { limits: 'binding' });
  return found.map(({ path, code }) => `${path.join('.')} ${code}`).sort();
}

const TRANSPORT = { host: '127.0.0.1' };

describe('OnboardConfig', () => {
  it('[14 §10] `source: autogen` with `transport` or `devices` is `unknown-field`', async () => {
    expect(await issues({ source: 'autogen' })).toEqual([]);
    expect(await issues({ source: 'autogen', transport: TRANSPORT })).toEqual([
      'transport unknown-field',
    ]);
    expect(await issues({ source: 'autogen', devices: [] })).toEqual(['devices unknown-field']);
  });

  it('[14 §10] `source: manual` without `transport` or `devices` is `required`', async () => {
    expect(await issues({ source: 'manual', devices: [] })).toEqual(['transport required']);
    expect(await issues({ source: 'manual', transport: TRANSPORT })).toEqual(['devices required']);
  });

  it('[14 §10] `devices: []` under `source: manual` is accepted', async () => {
    expect(await issues({ source: 'manual', transport: TRANSPORT, devices: [] })).toEqual([]);
  });

  it('[14 §2] `rates` is accepted with either `source`', async () => {
    const rates = { fast: 100, medium: 500 };

    expect(await issues({ source: 'autogen', rates })).toEqual([]);
    expect(await issues({ source: 'manual', transport: TRANSPORT, devices: [], rates })).toEqual(
      [],
    );
  });

  it('[14 §2] `kind` is `modbus-tcp` and `port` 502 by default', async () => {
    const { codec } = await schema();

    const config = codec.decode({ source: 'manual', transport: TRANSPORT, devices: [] });

    expect(config).toMatchObject({ transport: { kind: 'modbus-tcp', port: 502 } });
  });
});
