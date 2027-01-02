import type { KapsleClient, LanguageTag } from '@kapsle/client';
import { resolveText } from '@kapsle/module-sdk';
import type { AppHost, ExtensionHost, PageHost } from '@kapsle/ui-sdk';

import type { AppEntry } from './app-entry.js';
import type { Access } from './can.js';
import { createDataScope, type DataOwner } from './data-scope.js';
import { notifyInside, pageInside } from './links-inside.js';
import { namespaceOf, pathInside } from './routes.js';
import { scopeClient } from './scoped-client.js';
import type { Shell } from './shell.js';
import type { SpaLog } from './spa-log.js';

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
  /** Gets what a callback of a module threw. */
  readonly log: SpaLog;
  /** Goes to a path of the router: `/apps/logs`. */
  navigate(path: string): void;
  /** The languages of the browser, the preferred one first. */
  readonly languages: readonly LanguageTag[];
}

export function createAppHosts(deps: AppHostsDeps): AppHosts {
  const { shell, languages } = deps;

  const hostOf = (app: AppEntry, instance: AppHost['instance'], page?: PageHost): ScopedHost => {
    const namespace = namespaceOf(app, instance.id);
    const scoped = scopeClient({ session: deps.client, log: deps.log });
    const { client } = scoped;
    const owner: DataOwner = {
      kind: 'app',
      appId: app.id,
      ...(app.app.instances === 'multi' ? { instance: instance.id } : {}),
    };
    return {
      host: {
        client,
        instance,
        notify: notifyInside(namespace, (spec) => shell.notify(spec)),
        confirm: (req) => shell.confirm(req),
        can: deps.can,
        data: {
          user: createDataScope(client, 'user', owner),
          shared: createDataScope(client, 'shared', owner),
        },
        t: (text) => resolveText(text, languages),
        menu: {
          setLabel: (text) => {
            shell.setMenuLabel(namespace, text);
          },
        },
        nav: {
          to: (path) => {
            deps.navigate(pathInside(namespace, path));
          },
        },
        ...(page === undefined ? {} : { page: pageInside(namespace, page) }),
      },
      end: () => {
        scoped.end();
      },
    };
  };

  return {
    background: (app, instance) => hostOf(app, instance),
    view: (app, instance) => {
      const opened = shell.openPage();
      const scoped = hostOf(app, instance, opened.page);
      return {
        host: scoped.host,
        end: () => {
          scoped.end();
          opened.close();
        },
      };
    },
  };
}

/** @param session gives the client, `undefined` before the first server hello */
export function createExtensionHost(
  session: () => KapsleClient | undefined,
  deps: Pick<AppHostsDeps, 'shell' | 'languages' | 'log'>,
): ExtensionHost {
  const host: ExtensionHost = {
    notify: (spec) => deps.shell.notify(spec),
    t: (text) => resolveText(text, deps.languages),
    askProof: (req) => deps.shell.askProof(req),
  };
  // the type of `client` has no `undefined`, so a getter in the literal does not fit it
  return Object.defineProperty(host, 'client', { get: session, enumerable: true });
}
