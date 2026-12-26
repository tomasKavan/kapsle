// A `ControlSnapshot` as it crosses to the `main` driver: plain data, `since` as text (02 §8).
import { driverId, type ControlSnapshot, type Value } from '@kapsle/module-sdk';
import { z } from 'zod';

import { entrySchema } from './entry-schema.js';
import { instanceKey } from './instance-key-schema.js';
import { value } from './value-schema.js';

const issue = z.object({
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

const entries = z.record(
  z.string(),
  z.object({
    source: z.enum(['static', 'dynamic']),
    state: z.enum(['active', 'left-out']),
    entry: entrySchema,
  }),
);

const reload = z.object({
  revision: z.number(),
  phase: z.enum(['prepare', 'commit', 'done', 'rejected']),
  results: z.record(instanceKey, z.enum(['ok', 'failed'])),
});

const instance = z.object({
  key: instanceKey,
  id: z.string(),
  kind: z.enum(['driver', 'api']),
  type: z.string(),
  source: z.enum(['static', 'dynamic', 'builtin']),
  placement: z.enum(['worker_thread', 'child_process']),
  state: z.enum(['not-started', 'running', 'stopping', 'stopped', 'failed']),
  pid: z.number().exactOptional(),
  threadId: z.number().exactOptional(),
  since: z.coerce.date(),
  lastError: z.string().exactOptional(),
  links: z.array(z.string().transform((name) => driverId(name))).readonly(),
});

export const controlSnapshot: z.ZodType<ControlSnapshot> = z.object({
  config: z.object({
    mode: z.enum(['static', 'dynamic']),
    revision: z.number(),
    drivers: entries,
    apis: entries,
    issues: z.array(issue).readonly(),
    reload: reload.exactOptional(),
  }),
  instances: z.array(instance).readonly(),
  plugins: z.object({
    registry: z.string(),
    locked: z.boolean(),
    packages: z.record(z.string(), z.string()).readonly().exactOptional(),
    roots: z.object({ builtin: z.string(), system: z.string().exactOptional() }),
  }),
});

/** `snapshot` as it is posted; `controlSnapshot` reads it back. */
export function encodeSnapshot(snapshot: ControlSnapshot): Value {
  return value.parse(JSON.parse(JSON.stringify(snapshot)));
}
