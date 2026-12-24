import type { HostKits } from '@kapsle/module-sdk';

/**
 * The library namespaces `main` gives to every registry it builds (04 §5.1a):
 * `driver` is `{ driverKit, modbus, line }`, `api` is `{ ws }`. A library without code is an
 * empty namespace.
 */
export const hostKits: HostKits = Object.freeze({
  driver: Object.freeze({
    // TODO(#88): put in the `driverKit` object of 09 §2, which #216 builds.
    driverKit: Object.freeze({}),
    modbus: Object.freeze({}),
    line: Object.freeze({}),
  }),
  api: Object.freeze({ ws: Object.freeze({}) }),
});
