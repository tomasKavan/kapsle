import type { ModbusHandshake } from '@kapsle/modbus-kit';
import type { Plugin } from '@kapsle/module-sdk';

/** `unipi.handshake` (12 §10): firmware floor first, then `hardwareId` where known, else `census`. */
export const unipiHandshake: Plugin<ModbusHandshake> = () => ({
  name: 'unipi.handshake',
  run: () => Promise.reject(new Error('NotImplemented: unipi.handshake')),
});
