import { lineResources } from '@kapsle/line-kit';

import type { ModbusTransportConfig } from './modbus-transport-config.js';

/** What a transport holds on the box (02 §9); a relay or a remote takes nothing. */
export function modbusResources(transport: ModbusTransportConfig): readonly string[] {
  switch (transport.kind) {
    case 'modbus-tcp':
      return lineResources({ kind: 'tcp', host: transport.host, port: transport.port });
    case 'modbus-rtu':
      return lineResources({ kind: 'serial', path: transport.path, baudRate: transport.baudRate });
    case 'modbus-relay':
    case 'modbus-remote':
      return [];
  }
}
