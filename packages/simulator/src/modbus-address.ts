import type { Brand } from '@kapsle/module-sdk';

/** A coil or register address on the wire, 0–65535. */
export type ModbusAddress = Brand<number, 'ModbusAddress'>;

/** Throws when `value` is not an integer in 0–65535. */
export function modbusAddress(value: number): ModbusAddress {
  throw new Error(`NotImplemented: modbusAddress(${String(value)})`);
}
