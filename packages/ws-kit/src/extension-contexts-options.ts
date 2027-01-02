import type { ApiId, Clock, Logger, MessagingHandle, PluginRegistry } from '@kapsle/module-sdk';

/** What the contexts of an api's extensions are built from. */
export interface ExtensionContextsOptions {
  readonly apiId: ApiId;
  readonly publicUrl: string;
  /** The id of every extension in the api's list, in its order: known before the first `create`. */
  readonly extensions: readonly string[];
  /** The api's, the one its session host relays through. */
  readonly messaging: MessagingHandle;
  readonly plugins: PluginRegistry;
  readonly clock: Clock;
  readonly log: Logger;
}
