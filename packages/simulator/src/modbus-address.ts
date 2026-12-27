import type { Brand } from '@kapsle/module-sdk';

/** A coil or register address on the wire, 0–65535. */
export type ModbusAddress = Brand<number, 'ModbusAddress'>;

function isModbusAddress(value: number): value is ModbusAddress {
  return Number.isInteger(value) && value >= 0 && value <= 0xffff;
}

/** Throws when `value` is not an integer in 0–65535. */
export function modbusAddress(value: number): ModbusAddress {
  if (!isModbusAddress(value)) throw new RangeError(`not a Modbus address: ${String(value)}`);
  return value;
}
