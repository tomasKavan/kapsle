/** A Modbus exception, named (11 §5). `info.code` of the outcome carries the raw code. */
export type ModbusExceptionKind =
  | 'illegal-function'
  | 'illegal-data-address'
  | 'illegal-data-value'
  | 'slave-device-failure'
  | 'acknowledge'
  | 'slave-device-busy'
  | 'negative-acknowledge'
  | 'memory-parity-error'
  | 'gateway-path-unavailable'
  | 'gateway-target-device-failed-to-respond'
  | 'unknown-exception';

/** Every `ModbusExceptionKind`. */
export const MODBUS_EXCEPTION_KINDS: readonly ModbusExceptionKind[] = Object.freeze([
  'illegal-function',
  'illegal-data-address',
  'illegal-data-value',
  'slave-device-failure',
  'acknowledge',
  'slave-device-busy',
  'negative-acknowledge',
  'memory-parity-error',
  'gateway-path-unavailable',
  'gateway-target-device-failed-to-respond',
  'unknown-exception',
]);
