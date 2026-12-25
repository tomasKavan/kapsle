/* eslint-disable @typescript-eslint/no-unused-vars -- stubs of the interface stage */
import type { Value } from '@kapsle/client';
import type { InstanceContext, Request } from '@kapsle/module-sdk';

import type { TableChange } from './change-log.js';
import type { DeviceTable } from './device-table.js';
import type { Groups } from './groups.js';

/** `$introspect` of one driver instance (09 §3.10, §4). */
export class Introspection {
  constructor(
    readonly ctx: InstanceContext,
    readonly table: DeviceTable,
    readonly groups: Groups,
  ) {}

  /** Logs a change of the table and emits it as a `DriverKitChange`. */
  changed(_change: TableChange): void {
    throw new Error('NotImplemented: Introspection.changed');
  }

  /**
   * A `DriverKitChange` when the log covers `options.since`, else a `DriverKitIntrospection`.
   *
   * @throws RejectedPayload when `options.since` is no `Generation`
   */
  answer(_req: Request): Value {
    throw new Error('NotImplemented: Introspection.answer');
  }
}
