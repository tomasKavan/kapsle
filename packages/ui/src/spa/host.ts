import type { KapsleClient, LanguageTag, LocalizedText } from '@kapsle/client';
import { resolveText } from '@kapsle/module-sdk';
import { checkHostArgument, type AppHost, type ExtensionHost, type PageHost } from '@kapsle/ui-sdk';

import type { AppEntry } from './app-entry.js';
import type { Access } from './can.js';
import { checkedConfirm, checkedNotify, checkedPage } from './checked-calls.js';
import { createDataScope, type DataOwner } from './data-scope.js';
import { notifyInside, pageInside } from './links-inside.js';
import { loggedClient } from './logged-client.js';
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
        notify: checkedNotify(
          notifyInside(namespace, (spec) => shell.notify(spec, { kind: 'app', namespace })),
        ),
        confirm: checkedConfirm((req) => shell.confirm(req)),
        can: deps.can,
        data: {
          user: createDataScope(client, 'user', owner),
          shared: createDataScope(client, 'shared', owner),
        },
        t: (text) => resolveText(text, languages),
        menu: {
          setLabel: (text) => {
            checkHostArgument('menu.setLabel', text);
            shell.setMenuLabel(namespace, text);
          },
        },
        nav: {
          to: (path) => {
            deps.navigate(pathInside(namespace, path));
          },
        },
        ...(page === undefined ? {} : { page: checkedPage(pageInside(namespace, page), deps.log) }),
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

export interface ExtensionHostDeps extends Pick<AppHostsDeps, 'shell' | 'languages' | 'log'> {
  /** The `meta.label` of the extension, for the origin of its notifications. */
  readonly label: LocalizedText;
}

/** @param session gives the client, `undefined` before the first server hello */
export function createExtensionHost(
  session: () => KapsleClient | undefined,
  deps: ExtensionHostDeps,
): ExtensionHost {
  const host: ExtensionHost = {
    notify: checkedNotify((spec) =>
      deps.shell.notify(spec, { kind: 'extension', label: deps.label }),
    ),
    t: (text) => resolveText(text, deps.languages),
    askProof: (req) => deps.shell.askProof(req),
  };
  let logged: { readonly of: KapsleClient; readonly client: KapsleClient } | undefined;
  /** The same one as long as the session is the same. */
  const client = (): KapsleClient | undefined => {
    const of = session();
    if (of === undefined) return undefined;
    if (logged?.of !== of) logged = { of, client: loggedClient(of, deps.log) };
    return logged.client;
  };
  // the type of `client` has no `undefined`, so a getter in the literal does not fit it
  return Object.defineProperty(host, 'client', { get: client, enumerable: true });
}
