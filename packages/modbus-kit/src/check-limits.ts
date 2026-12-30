import { RejectedPayload } from '@kapsle/driver-kit';

import type { ModbusTransport } from './modbus-transport.js';

type Method = Exclude<keyof ModbusTransport, 'open' | 'close' | 'health'>;

/** The arguments of one request method, with its name. */
export type ModbusRequest = {
  [M in Method]: { readonly method: M } & Parameters<ModbusTransport[M]>[0];
}[Method];

/** The highest unit id and register address or value. */
const MAX_UNIT_ID = 255;
const MAX_UINT16 = 65535;

function check(what: string, value: number, min: number, max: number): void {
  if (Number.isInteger(value) && value >= min && value <= max) return;
  throw new RejectedPayload(
    `${what} must be an integer from ${String(min)} to ${String(max)}, not ${String(value)}`,
  );
}

/** How many addresses the request covers, after its count or values are checked (11 §4). */
function checkLength(request: ModbusRequest): number {
  switch (request.method) {
    case 'readCoils':
    case 'readDiscreteInputs':
      check('count', request.count, 1, 2000);
      return request.count;
    case 'readHoldingRegisters':
    case 'readInputRegisters':
      check('count', request.count, 1, 125);
      return request.count;
    case 'writeMultipleCoils':
      check('the number of values', request.values.length, 1, 1968);
      return request.values.length;
    case 'writeMultipleRegisters':
      check('the number of values', request.values.length, 1, 123);
      for (const value of request.values) check('each of values', value, 0, MAX_UINT16);
      return request.values.length;
    case 'writeSingleRegister':
      check('value', request.value, 0, MAX_UINT16);
      return 1;
    case 'updateRegister':
      check('mask', request.mask, 0, MAX_UINT16);
      check('value', request.value, 0, MAX_UINT16);
      return 1;
    case 'writeSingleCoil':
      return 1;
  }
}

/**
 * The limits of 11 §4.
 *
 * @throws RejectedPayload when the request is outside them
 */
export function checkLimits(request: ModbusRequest): void {
  check('unitId', request.unitId, 0, MAX_UNIT_ID);
  check('address', request.address, 0, MAX_UINT16);
  const length = checkLength(request);
  check('address + length', request.address + length, 1, MAX_UINT16 + 1);
}
