import { SourceTimeout } from '@kapsle/driver-kit';
import type { ResolvedNode } from '@kapsle/hw-definitions';
import type { Deadline, Value, ValueSchema } from '@kapsle/module-sdk';

import { blocksOf } from './blocks-of.js';
import type { WireBindCtx } from './wire-bind-ctx.js';
import { writeValue } from './write-value.js';

/**
 * The `SET`s of one endpoint (12 §7). They run one at a time, in the order they came: the line
 * mutex holds a single request only. After a `timeout` the mode is not known until a scan of its
 * block, or a `SET`, succeeds.
 */
export function endpointWriter(
  schema: ValueSchema,
  node: ResolvedNode,
  ctx: WireBindCtx,
): (value: Value, deadline: Deadline) => Promise<void> {
  let previous: Promise<unknown> = Promise.resolve();
  /** Of each block, the `readAt` at the time of the `timeout`: a good scan makes a new one. */
  let doubt = new Map<string, Date>();
  const inDoubt = (blockId: string): boolean =>
    doubt.get(blockId) === ctx.cache.polledStatus(blockId).readAt;

  const write = async (value: Value, deadline: Deadline): Promise<void> => {
    try {
      await writeValue(schema, node, value, ctx, deadline, inDoubt);
      doubt = new Map();
    } catch (error) {
      if (error instanceof SourceTimeout) {
        doubt = new Map(blocksOf(node).map((id) => [id, ctx.cache.polledStatus(id).readAt]));
      }
      throw error;
    }
  };

  return (value, deadline) => {
    // Each `SET` before this one ends by its own deadline, so the wait is bounded.
    const run = previous.then(() => write(value, deadline));
    // The caller of `run` gets its failure; the next `SET` only waits for the end.
    previous = run.catch(() => undefined);
    return run;
  };
}
