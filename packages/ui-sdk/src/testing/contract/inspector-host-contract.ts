import type { InspectorHost } from '../../inspector-host.js';
import type { NotificationHandle } from '../../notification-handle.js';

/** A host and the user in front of it. */
export interface InspectorHostHarness {
  /** Its module has no data yet. */
  readonly host: InspectorHost;
  /** The user picks an action of an open `confirm` notification of `host`. */
  pick(notification: NotificationHandle, actionId: string): Promise<void>;
  /** The user answers the open `host.confirm`. */
  answerConfirm(agreed: boolean): Promise<void>;
}

/**
 * What every `InspectorHost` promises (34-02-03 §5, §10).
 *
 * @param make a new harness for each case
 */
export function inspectorHostContract(
  make: () => InspectorHostHarness | Promise<InspectorHostHarness>,
): void {
  throw new Error(`NotImplemented: inspectorHostContract(${make.name})`);
}
