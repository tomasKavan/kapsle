import type { InstanceKey } from '@kapsle/module-sdk';
import { z } from 'zod';

/** An `InstanceKey` (03 §2.2). */
export const instanceKey: z.ZodType<InstanceKey, InstanceKey> = z.templateLiteral([
  z.enum(['drivers', 'apis']),
  '.',
  z.string(),
]);
