import type { LanguageTag } from '@kapsle/client';
import type { NotificationSpec, Tone } from '@kapsle/ui-sdk';

import type { MenuGroup } from './menu.js';
import { notImplemented } from './not-implemented.js';
import type { OpenNotification } from './notifications.js';
import type { Moment } from './page-clocks.js';

/** An entry of the center or a toast, its texts in the language of the user (34-02-01 §8). */
export interface ShownNotification {
  readonly id: number;
  readonly mode: NotificationSpec['mode'];
  readonly tone: Tone;
  readonly title: string;
  readonly body?: string;
  /** `Drivers · dali1`. Left out when the host raised it and gave no `origin`. */
  readonly origin?: string;
  readonly time: string;
  /** Where a click leads, a path of the router. Only of an app that gave a `to`. */
  readonly to?: string;
  /** Empty for anything but a `confirm`. */
  readonly actions: readonly {
    readonly id: string;
    readonly label: string;
    readonly primary?: true;
  }[];
  readonly progress?: number | 'spinner';
}

export interface NotificationViewSources {
  /** Has the label of each app instance, as `menu.setLabel` left it. */
  readonly menu: readonly MenuGroup[];
  readonly now: Moment;
  /** The preferred one first. */
  readonly languages: readonly LanguageTag[];
}

export function notificationView(
  notification: OpenNotification,
  sources: NotificationViewSources,
): ShownNotification {
  return notImplemented('notificationView', notification, sources);
}
