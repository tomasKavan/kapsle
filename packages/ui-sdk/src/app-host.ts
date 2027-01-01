import type { LocalizedText } from '@kapsle/client';

import type { InspectorHost } from './inspector-host.js';
import type { PageHost } from './page-host.js';

/** The host of one app instance (34-02-03 §5). */
export interface AppHost<C = unknown> extends InspectorHost {
  /** `config` was checked against the `app.config` of the descriptor. */
  readonly instance: { readonly id: string; readonly label: LocalizedText; readonly config: C };
  /** The app's own menu item. */
  readonly menu: { setLabel(text: LocalizedText): void };
  /** Inside the app's namespace only. */
  readonly nav: { to(path: string): void };
  /** Present in a mounted view, not in `background`. */
  readonly page?: PageHost;
}
