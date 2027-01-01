import type { NotificationSpec } from './notification-spec.js';

/** A notification the module sent (34-02-03 §5). */
export interface NotificationHandle {
  /** Changes the given members, `mode` too: a finished scan becomes a flash. */
  update(patch: Partial<NotificationSpec>): void;
  cancel(): void;
  /** Of a `confirm`: the id of the picked action, `null` when cancelled. */
  readonly result: Promise<string | null>;
}
