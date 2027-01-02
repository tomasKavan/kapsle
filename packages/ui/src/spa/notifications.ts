import type { NotificationSpec } from '@kapsle/ui-sdk';
import { shallowRef, type ShallowRef } from 'vue';

import { notImplemented } from './not-implemented.js';
import type { NotificationSource } from './notification-source.js';
import type { Moment, PageClocks } from './page-clocks.js';
import type { Shell } from './shell.js';

/** A notification that has not ended. An `update` makes a new object with the same `id`. */
export interface OpenNotification {
  readonly id: number;
  readonly source: NotificationSource;
  /** With every update. `to` is as {@link Shell.notify} got it. */
  readonly spec: NotificationSpec;
  /** An `update` does not change it. */
  readonly raised: Moment;
}

/**
 * The open notifications (34-02-01 §8). One ends by `cancel` of its handle, a `confirm` also by
 * `pick`, a `flash` also by `dismiss` and 5 s after it became one. What comes after the end does
 * nothing.
 */
export interface Notifications {
  /** Every `confirm` and `sticky`, the newest first. */
  readonly center: Readonly<ShallowRef<readonly OpenNotification[]>>;
  /** The newest 3 of the `flash` ones, the newest last. */
  readonly toasts: Readonly<ShallowRef<readonly OpenNotification[]>>;
  /** `result` is `null` when it ends in any way but `pick`. */
  readonly notify: Shell['notify'];
  /** The user picks an action. Does nothing when the notification does not offer it now. */
  pick(id: number, actionId: string): void;
  /** The user clicks a toast. Does nothing to a `confirm` or a `sticky`. */
  dismiss(id: number): void;
}

export function createNotifications(clocks: PageClocks): Notifications {
  return {
    center: shallowRef([]),
    toasts: shallowRef([]),
    notify: (spec, source) => notImplemented('notify', clocks, spec, source),
    pick: (id, actionId) => notImplemented('pick', id, actionId),
    dismiss: (id) => notImplemented('dismiss', id),
  };
}
