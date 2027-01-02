import type {
  ExtensionHost,
  InspectorHost,
  LocalizedText,
  NotificationHandle,
  NotificationSpec,
  PageHost,
} from '@kapsle/ui-sdk';

import type { NotificationSource } from './notification-source.js';

/** What the Inspector draws around the modules, as their hosts reach it (34-02-03 §5). */
export interface Shell {
  /** @param spec of an app: its `to` is a path of the router already */
  readonly notify: (spec: NotificationSpec, source: NotificationSource) => NotificationHandle;
  readonly confirm: InspectorHost['confirm'];
  readonly askProof: ExtensionHost['askProof'];
  /** @param namespace of the app instance the menu item belongs to */
  setMenuLabel(namespace: string, text: LocalizedText): void;
  /** The page of one mounted view. `close` takes away what the view put on it. */
  openPage(): { readonly page: PageHost; close(): void };
}
