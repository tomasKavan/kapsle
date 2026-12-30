import { Values, type ValueType } from '@kapsle/module-sdk';

const instanceInfo = Values.struct({
  key: Values.string(),
  id: Values.string(),
  kind: Values.string({ enumValues: ['driver', 'api'] }),
  type: Values.string(),
  source: Values.string({ enumValues: ['static', 'dynamic', 'builtin'] }),
  placement: Values.string({ enumValues: ['worker_thread', 'child_process'] }),
  state: Values.string({
    enumValues: ['not-started', 'running', 'stopping', 'stopped', 'failed'],
  }),
  pid: Values.optional(Values.uint32()),
  threadId: Values.optional(Values.uint32()),
  since: Values.timestamp(),
  lastError: Values.optional(Values.string()),
  links: Values.array(Values.string()),
});

/** The `instances` reading as it is declared (03 §2.3). */
export const instancesValue: ValueType<unknown> = Values.array(instanceInfo);
