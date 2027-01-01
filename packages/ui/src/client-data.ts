import type { ExtensionContext, WsExtension } from '@kapsle/ws-kit';

import { clientDataAddresses } from './client-data-addresses.js';
import type { ListedApp } from './plugin-list.js';

/** What the client data needs of the extension. */
export interface ClientDataDeps {
  readonly kv: ExtensionContext['kv'];
  readonly publish: ExtensionContext['publish'];
  /** The apps in `plugins` of `plugins.json`, by id. They are known after `configure`. */
  readonly apps: () => ReadonlyMap<string, ListedApp>;
}

/** The data of each user and the shared data of the Inspector, kept in `kv` (34 §5). */
export const createClientData: (
  deps: ClientDataDeps,
) => Required<Pick<WsExtension, 'apiAddresses' | 'onApiRequest'>> = () => ({
  apiAddresses: clientDataAddresses,
  onApiRequest: () => Promise.reject(new Error('NotImplemented: client data')),
});
