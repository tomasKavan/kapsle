import type { ModbusTransportHarness } from '@kapsle/modbus-kit/testing/contract';

/** The real engine over a unit of the simulator (basics/03 §1.2.7). */
export function startSimulatedModbus(kind: 'tcp' | 'serial'): Promise<ModbusTransportHarness> {
  return Promise.reject(new Error('NotImplemented', { cause: kind }));
}
