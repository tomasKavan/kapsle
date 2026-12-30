import { modbusTransportContract } from '@kapsle/modbus-kit/testing/contract';
import { describe } from 'vitest';

import { startSimulatedModbus } from '../../harness/modbus-kit.js';

describe.each(['tcp', 'serial'] as const)('[11 §9.1] the real engine over %s', (kind) => {
  modbusTransportContract(() => startSimulatedModbus(kind));
});
