import type { HostKits } from '@kapsle/module-sdk';

/**
 * The library namespaces `main` gives to every registry it builds (04 §5.1a):
 * `driver` is `{ driverKit, modbus, line }`, `api` is `{ ws }`. A library without code is an
 * empty namespace.
 */
export const hostKits: HostKits = Object.freeze({
  // TODO(#230): the namespaces.
  driver: Object.freeze({}),
  api: Object.freeze({}),
});
