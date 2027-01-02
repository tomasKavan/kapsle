import type { KapsleClient, LanguageTag } from '@kapsle/client';
import type { AppHost, ExtensionHost } from '@kapsle/ui-sdk';

import type { AppEntry } from './app-entry.js';
import type { Access } from './can.js';
import type { Shell } from './shell.js';

/** A host, and the end of what its module did through it. */
export interface ScopedHost {
  readonly host: AppHost;
  /** Ends its subscriptions and clears its page. */
  end(): void;
}

/** Makes the hosts of app instances (34-02-03 §5). */
export interface AppHosts {
  /** Without a `page`. */
  background(app: AppEntry, instance: AppHost['instance']): ScopedHost;
  /** With a `page`. One for each mounted view. */
  view(app: AppEntry, instance: AppHost['instance']): ScopedHost;
}

export interface AppHostsDeps {
  readonly client: KapsleClient;
  readonly can: Access['can'];
  readonly shell: Shell;
  /** Goes to a path of the router: `/apps/logs`. */
  navigate(path: string): void;
  /** The languages of the browser, the preferred one first. */
  readonly languages: readonly LanguageTag[];
}

export function createAppHosts(deps: AppHostsDeps): AppHosts {
  throw new Error(`NotImplemented: createAppHosts over ${typeof deps}`);
}

/** @param session gives the client, `undefined` before the first server hello */
export function createExtensionHost(
  session: () => KapsleClient | undefined,
  deps: Pick<AppHostsDeps, 'shell' | 'languages'>,
): ExtensionHost {
  throw new Error(`NotImplemented: createExtensionHost over ${typeof session}, ${typeof deps}`);
}
