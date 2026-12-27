import { lineTransportContract } from '@kapsle/line-kit/testing/contract';
import { describe } from 'vitest';

import { startSimulatedLine } from '../../harness/line-kit.js';

describe.each(['tcp', 'serial'] as const)('[13 §7] the real line transport over %s', (kind) => {
  lineTransportContract(() => startSimulatedLine(kind));
});
