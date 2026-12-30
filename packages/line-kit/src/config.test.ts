import { FakeClock, FakeLogger } from '@kapsle/module-sdk/testing';
import { describe, expect, it } from 'vitest';

import { createLineTransport } from './create-line-transport.js';
import type { LineTransportConfig } from './line-transport-config.js';

const create = (config: LineTransportConfig) =>
  createLineTransport(config, { clock: new FakeClock(), log: new FakeLogger() });

const serial = { kind: 'serial', path: '/dev/ttyUSB0', baudRate: 9600 } as const;
const tcp = { kind: 'tcp', host: '192.0.2.1', port: 502 } as const;

describe('createLineTransport config', () => {
  it.each<LineTransportConfig>([
    serial,
    { ...serial, dataBits: 7, stopBits: 2, parity: 'even' },
    tcp,
    { ...tcp, port: 1 },
    { ...tcp, port: 65535 },
  ])('[13 §2] a valid config is accepted: %o', (config) => {
    expect(create(config).health().state).toBe('unknown');
  });

  it('[13 §7] an empty `path` is rejected at construction', () => {
    // The valid one first, so a factory that throws for everything does not pass.
    expect(() => create(serial)).not.toThrow();
    expect(() => create({ ...serial, path: '' })).toThrow();
  });

  it('[13 §7] an empty `host` is rejected at construction', () => {
    expect(() => create(tcp)).not.toThrow();
    expect(() => create({ ...tcp, host: '' })).toThrow();
  });

  it.each([0, 65536, 1.5, Number.NaN])('[13 §7] `port` %s is rejected at construction', (port) => {
    expect(() => create(tcp)).not.toThrow();
    expect(() => create({ ...tcp, port })).toThrow();
  });
});
