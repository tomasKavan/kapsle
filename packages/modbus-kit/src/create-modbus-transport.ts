import { createLineTransport } from '@kapsle/line-kit';
import type { LineTransport } from '@kapsle/line-kit';
import { driverId } from '@kapsle/module-sdk';
import type { InstanceContext } from '@kapsle/module-sdk';

import type { ModbusTransportConfig } from './modbus-transport-config.js';
import type { ModbusTransport } from './modbus-transport.js';
import { RelayTransport } from './relay-transport.js';
import { WireTransport, type WireConfig } from './wire-transport.js';

function lineOf(config: WireConfig, ctx: InstanceContext): LineTransport {
  if (config.kind === 'modbus-tcp') {
    const { host, port } = config;
    return createLineTransport({ kind: 'tcp', host, port }, ctx);
  }
  const { path, baudRate, dataBits, stopBits, parity } = config;
  return createLineTransport(
    {
      kind: 'serial',
      path,
      baudRate,
      ...(dataBits !== undefined && { dataBits }),
      ...(stopBits !== undefined && { stopBits }),
      ...(parity !== undefined && { parity }),
    },
    ctx,
  );
}

/**
 * The engine of 11 §4. Nothing is opened before `open()`.
 *
 * @param deps `line` replaces the line `config` would build: the seam of the engine's tests
 * @throws on a malformed `path`, `host` or `port`, and for a kind that is not built yet
 */
export function createModbusTransport(
  config: ModbusTransportConfig,
  ctx: InstanceContext,
  deps?: { readonly line?: LineTransport },
): ModbusTransport {
  switch (config.kind) {
    case 'modbus-tcp':
    case 'modbus-rtu':
      return new WireTransport(config, ctx, deps?.line ?? lineOf(config, ctx));
    case 'modbus-relay':
      return new RelayTransport(driverId(config.driverId), ctx);
    case 'modbus-remote':
      // TODO(#48): the facade of 11 §4.1.
      throw new Error('NotImplemented: modbus-remote');
  }
}
