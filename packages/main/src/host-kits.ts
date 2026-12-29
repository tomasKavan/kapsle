import { driverKit } from '@kapsle/driver-kit';
import { loadDefinition } from '@kapsle/hw-definitions';
import { createLineTransport } from '@kapsle/line-kit';
import { createHwModbusKit, createModbusTransport } from '@kapsle/modbus-kit';
import type { HostKits } from '@kapsle/module-sdk';
import { ws } from '@kapsle/ws-kit';

/**
 * The library namespaces `main` gives to every registry it builds (04 §5.1a):
 * `driver` is `{ driverKit, modbus, line }`, `api` is `{ ws }`.
 */
export const hostKits: HostKits = Object.freeze({
  driver: Object.freeze({
    driverKit,
    modbus: Object.freeze({ createModbusTransport, createHwModbusKit, loadDefinition }),
    line: Object.freeze({ createLineTransport }),
  }),
  api: Object.freeze({ ws }),
});
