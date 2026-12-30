// An `Issue` as it crosses the control channel.
import type { Issue } from '@kapsle/module-sdk';
import { z } from 'zod';

/** Parses one `Issue` of a control message. */
export const issue: z.ZodType<Issue> = z.object({
  path: z.array(z.union([z.string(), z.number()])).readonly(),
  code: z.enum([
    'required',
    'type',
    'union-tag',
    'unknown-field',
    'min',
    'max',
    'max-length',
    'pattern',
    'enum',
    'sensitive-missing',
    'rule',
  ]),
  message: z.union([z.string(), z.record(z.string(), z.string()).readonly()]),
  rule: z.string().exactOptional(),
});
