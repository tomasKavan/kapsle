import type { KapsleClient, LocalizedText } from '@kapsle/client';

import type { ConfirmRequest } from './confirm-request.js';
import type { DataScope } from './data-scope.js';
import type { NotificationHandle } from './notification-handle.js';
import type { NotificationSpec } from './notification-spec.js';

/** What a module reaches of the Inspector (34-02-03 §5). */
export interface InspectorHost {
  /** The one session. A view's subscriptions end when it unmounts. */
  readonly client: KapsleClient;
  notify(n: NotificationSpec): NotificationHandle;
  /** @returns whether the user agreed */
  confirm(req: ConfirmRequest): Promise<boolean>;
  /** Whether this session may do it, as far as the introspection tells. The server decides. */
  can(address: string, op: 'read' | 'write' | 'call'): boolean;
  /** The module's own data: of this user, and of everyone (34-02-03 §10). */
  readonly data: { readonly user: DataScope; readonly shared: DataScope };
  /** The text in the language of the user. */
  t(text: LocalizedText): string;
}
