import { readFileSync } from 'node:fs';
import { driverKit } from '@kapsle/driver-kit';
import {
  checkValue,
  createKit,
  driverId,
  Values,
  type Plugin,
  type Value,
} from '@kapsle/module-sdk';
import { FakePluginRegistry } from '@kapsle/module-sdk/testing';
import { describe, expect, it } from 'vitest';

import type { DaliConfig } from './dali-config.js';
import { daliDescriptor, LINE, MODBUS, SERIAL } from './testing/dali-driver-fixtures.js';

const CTRL = { use: 'dali-foxtron-ASCII' };
const TCP = { kind: 'tcp', host: '10.0.0.9', port: 23 } as const;
const RTU = { kind: 'modbus-rtu', path: '/dev/ttyNS0', baudRate: 19_200 } as const;
const RELAY = { kind: 'modbus-relay', driverId: driverId('rs485-1') } as const;
const REMOTE = {
  kind: 'modbus-remote',
  url: 'wss://plc1/api',
  driverId: driverId('rs485-1'),
} as const;

const wire = (value: unknown): Value => Values.json().codec.encode(value);

describe('the config of the `dali` driver', () => {
  it.each([
    { name: 'a serial line', transport: LINE },
    { name: 'a tcp line', transport: { kind: 'line', line: TCP } },
    { name: 'modbus', transport: MODBUS },
    {
      name: 'the example of 18 §2',
      transport: {
        kind: 'line',
        line: { ...SERIAL, dataBits: 8, stopBits: 1, parity: 'even' },
      },
    },
  ])('[18 §2] decodes a valid config: $name', async ({ transport }) => {
    const { config } = await daliDescriptor();
    const value = wire({ ctrl: CTRL, transport });

    expect(checkValue(config.schema, value, { limits: 'binding' })).toEqual([]);
    expect(config.codec.decode(value)).toEqual({ ctrl: { ...CTRL, config: {} }, transport });
  });

  it.each([
    { name: 'no ctrl', value: { transport: LINE } },
    { name: 'no transport', value: { ctrl: CTRL } },
    { name: 'ctrl without use', value: { ctrl: {}, transport: LINE } },
    { name: 'an unknown transport.kind', value: { ctrl: CTRL, transport: { kind: 'udp' } } },
    {
      name: 'a serial line without baudRate',
      value: { ctrl: CTRL, transport: { kind: 'line', line: { kind: 'serial', path: '/dev/x' } } },
    },
    {
      name: 'a tcp line without port',
      value: { ctrl: CTRL, transport: { kind: 'line', line: { kind: 'tcp', host: 'h' } } },
    },
    {
      name: 'dataBits 9',
      value: { ctrl: CTRL, transport: { kind: 'line', line: { ...SERIAL, dataBits: 9 } } },
    },
    {
      name: 'modbus-tcp without host',
      value: {
        ctrl: CTRL,
        transport: { kind: 'modbus', modbus: { kind: 'modbus-tcp', port: 502 } },
      },
    },
  ])('[18 §2] refuses $name', async ({ value }) => {
    const { config } = await daliDescriptor();

    expect(checkValue(config.schema, wire(value), { limits: 'binding' })).not.toEqual([]);
  });

  it.each<{ name: string; transport: DaliConfig['transport']; resources: string[] }>([
    { name: 'a serial line', transport: LINE, resources: ['serial:/dev/ttyUSB0'] },
    { name: 'a tcp line', transport: { kind: 'line', line: TCP }, resources: ['tcp:10.0.0.9:23'] },
    { name: 'modbus-tcp', transport: MODBUS, resources: ['tcp:10.0.0.5:502'] },
    {
      name: 'modbus-rtu',
      transport: { kind: 'modbus', modbus: RTU },
      resources: ['serial:/dev/ttyNS0'],
    },
    { name: 'modbus-relay', transport: { kind: 'modbus', modbus: RELAY }, resources: [] },
    { name: 'modbus-remote', transport: { kind: 'modbus', modbus: REMOTE }, resources: [] },
  ])('[18 §2] declares the resources of $name (02 §9)', async ({ transport, resources }) => {
    const made = await daliDescriptor();

    expect(made.declaredResources?.({ ctrl: { ...CTRL, config: {} }, transport }) ?? []).toEqual(
      resources,
    );
  });

  it.each<{ name: string; transport: DaliConfig['transport']; links: string[] }>([
    { name: 'modbus-relay', transport: { kind: 'modbus', modbus: RELAY }, links: ['rs485-1'] },
    { name: 'modbus-remote', transport: { kind: 'modbus', modbus: REMOTE }, links: [] },
    { name: 'modbus-tcp', transport: MODBUS, links: [] },
    { name: 'a line', transport: LINE, links: [] },
  ])('[18 §4.2] declares the links of $name (05 §9)', async ({ transport, links }) => {
    const made = await daliDescriptor();

    expect(
      made.declaredLinks?.({ ctrl: { ...CTRL, config: {} }, transport }).drivers ?? [],
    ).toEqual(links);
  });
});

interface Contribution {
  readonly kind: string;
  readonly id: string;
  readonly path: string;
  readonly export: string;
}

function isManifest(x: unknown): x is { kapsle: { contributes: readonly Contribution[] } } {
  return typeof x === 'object' && x !== null && 'kapsle' in x;
}

function isFactory(x: unknown): x is Plugin<object> {
  return typeof x === 'function';
}

describe('the package manifest', () => {
  it.each([
    { kind: 'driver', id: 'dali', member: 'createInstance' },
    { kind: 'device', id: 'dali.raw', member: 'kind' },
  ] as const)('[18 §2] contributes the $kind `$id`', async ({ kind, id, member }) => {
    const root = new URL('../', import.meta.url);
    const manifest: unknown = JSON.parse(readFileSync(new URL('package.json', root), 'utf8'));
    if (!isManifest(manifest)) throw new Error('package.json has no kapsle block');

    const entry = manifest.kapsle.contributes.find((c) => c.kind === kind && c.id === id);

    if (entry === undefined) throw new Error(`no ${kind} ${id} in the manifest`);
    const source = entry.path.replace('./dist/', 'src/').replace(/\.js$/, '.ts');
    const loaded: unknown = await import(new URL(source, root).pathname);
    if (typeof loaded !== 'object' || loaded === null) throw new Error(`${source}: no module`);
    const factory: unknown = Reflect.get(loaded, entry.export);
    if (!isFactory(factory)) throw new Error(`${source} exports no ${entry.export}`);
    const made = await factory(
      createKit<{ readonly driverKit: typeof driverKit }>(kind, {
        hostKits: { driver: { driverKit, modbus: {}, line: {} }, api: { ws: {} } },
        plugins: new FakePluginRegistry(),
      }),
    );
    expect(made).toHaveProperty(member);
  });
});
