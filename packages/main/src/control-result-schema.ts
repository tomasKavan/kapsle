// What `validate` and `apply` answer, as the `main` driver reads it back (03 §2.2).
import type { MainControl } from '@kapsle/module-sdk';
import { z } from 'zod';

import { instanceKey } from './instance-key-schema.js';
import { issue } from './issue-schema.js';

const plan = z.record(instanceKey, z.enum(['start', 'stop', 'change', 'links']));

/** The answer of `MainControl.validate`. */
export const validateResult: z.ZodType<Awaited<ReturnType<MainControl['validate']>>> = z.object({
  issues: z.array(issue),
  plan,
});

/** The answer of `MainControl.apply`. */
export const applyResult: z.ZodType<Awaited<ReturnType<MainControl['apply']>>> =
  z.discriminatedUnion('outcome', [
    z.object({ outcome: z.literal('applied'), revision: z.number(), plan }),
    z.object({ outcome: z.literal('invalid'), issues: z.array(issue).readonly() }),
  ]);
