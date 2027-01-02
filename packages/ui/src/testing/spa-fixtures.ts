/** What the tests of the SPA start from: entries of `plugins.json`, and the browser around them. */
import type { LocalizedText } from '@kapsle/client';
import type {
  ConfirmRequest,
  NotificationHandle,
  NotificationSpec,
  PageHost,
} from '@kapsle/ui-sdk';

import type { ListedApp, PluginEntry, PluginList, Target } from '../plugin-list.js';

type AppEntry = Extract<PluginEntry, { readonly kind: 'inspector-app' }>;

const meta = (id: string): PluginEntry['meta'] => ({ label: { en: `The ${id}` } });

/** The URL path of the module of a fixture plugin. */
export const moduleUrl = (id: string): string => `/ui/plugins/@acme/${id}@1.4.0-key/entry.js`;
/** The URL path of its CSS file. */
export const stylesUrl = (id: string): string => `/ui/plugins/@acme/${id}@1.4.0-key/entry.css`;

const listed = (id: string) => ({
  id,
  package: `@acme/${id}`,
  version: '1.4.0',
  meta: meta(id),
  module: moduleUrl(id),
  styles: [stylesUrl(id)],
});

export function appEntry(id: string, instances: ListedApp['instances'] = 'multi'): AppEntry {
  const menu = { icon: 'sun' };
  const app: ListedApp =
    instances === 'fixed'
      ? { instances, menu }
      : { instances, config: { type: 'struct', fields: {} }, menu };
  return { ...listed(id), kind: 'inspector-app', app };
}

/** A plugin of one of the kinds with a target. */
export function pluginFor(id: string, target: Target): PluginEntry {
  return { ...listed(id), ...target };
}

export function pluginList(
  plugins: readonly PluginEntry[],
  conflicts: PluginList['conflicts'] = [],
): PluginList {
  return { build: 'build-1', plugins, conflicts };
}

/** The files of the plugins: what `import()` of each URL gives. */
export class FakeModules {
  /** Every import, in order. */
  readonly imported: string[] = [];
  /** Every CSS file, in order. */
  readonly styles: string[] = [];
  readonly #answers = new Map<string, () => Promise<unknown>>();

  /** The module of the plugin `id` has this default export. */
  exports(id: string, value: unknown): void {
    this.answers(id, () => Promise.resolve({ default: value }));
  }

  /** `import()` of the module of the plugin `id` gives what `answer` gives. */
  answers(id: string, answer: () => Promise<unknown>): void {
    this.#answers.set(moduleUrl(id), answer);
  }

  readonly importModule = (url: string): Promise<unknown> => {
    this.imported.push(url);
    const answer = this.#answers.get(url);
    return answer === undefined ? Promise.reject(new Error(`no module at ${url}`)) : answer();
  };

  readonly loadStyles = (url: string): Promise<void> => {
    this.styles.push(url);
    return Promise.resolve();
  };
}

/** A notification the shell was given, and each patch as it came. */
export interface ShellNotification {
  readonly spec: NotificationSpec;
  readonly updates: Partial<NotificationSpec>[];
}

/** A `PageHost` that keeps every call, in order. */
export class ShellPage implements PageHost {
  readonly titleCalls: Parameters<PageHost['title']>[0][] = [];
  readonly crumbsCalls: Parameters<PageHost['crumbs']>[0][] = [];
  readonly actionsCalls: Parameters<PageHost['actions']>[0][] = [];
  readonly banners: Parameters<PageHost['banner']>[0][] = [];

  title(text: LocalizedText): void {
    this.titleCalls.push(text);
  }

  crumbs(items: Parameters<PageHost['crumbs']>[0]): void {
    this.crumbsCalls.push(items);
  }

  actions(items: Parameters<PageHost['actions']>[0]): void {
    this.actionsCalls.push(items);
  }

  banner(banner: Parameters<PageHost['banner']>[0]): { cancel(): void } {
    this.banners.push(banner);
    return { cancel: () => undefined };
  }
}

/**
 * What the Inspector draws around the modules. It records and checks nothing, unlike the fake hosts
 * of `ui-sdk`: a wrong argument that reaches it was let through by the host under test.
 */
export class FakeShell {
  readonly shown: {
    readonly notifications: ShellNotification[];
    readonly confirms: ConfirmRequest[];
  } = { notifications: [], confirms: [] };
  readonly menuLabels: { readonly namespace: string; readonly text: LocalizedText }[] = [];
  readonly pages: { readonly page: ShellPage; closed: boolean }[] = [];

  readonly notify = (spec: NotificationSpec): NotificationHandle => {
    const shown: ShellNotification = { spec, updates: [] };
    this.shown.notifications.push(shown);
    return {
      update: (patch) => {
        shown.updates.push(patch);
      },
      cancel: () => undefined,
      result: Promise.resolve(null),
    };
  };

  /** The user agrees at once. */
  readonly confirm = (request: ConfirmRequest): Promise<boolean> => {
    this.shown.confirms.push(request);
    return Promise.resolve(true);
  };

  /** The user cancels at once. */
  readonly askProof = (): Promise<null> => Promise.resolve(null);

  setMenuLabel(namespace: string, text: LocalizedText): void {
    this.menuLabels.push({ namespace, text });
  }

  openPage(): { readonly page: ShellPage; close(): void } {
    const opened = { page: new ShellPage(), closed: false };
    this.pages.push(opened);
    return {
      page: opened.page,
      close: () => {
        opened.closed = true;
      },
    };
  }
}

/**
 * Calls a method as a plugin in plain JavaScript does, with an argument its types refuse.
 *
 * @returns what the method returns
 */
export function callUntyped(target: object, method: string, argument: unknown): unknown {
  const found: unknown = Reflect.get(target, method);
  if (typeof found !== 'function') throw new Error(`there is no method "${method}"`);
  return Reflect.apply(found, target, [argument]);
}

/** Lets every pending promise run; no time passes. */
export async function flush(): Promise<void> {
  for (let i = 0; i < 200; i += 1) await Promise.resolve();
}

/** A promise the test settles. */
export interface Deferred<T> {
  readonly promise: Promise<T>;
  resolve(value: T): void;
}

export function deferred<T>(): Deferred<T> {
  let settle: (value: T) => void = () => undefined;
  const promise = new Promise<T>((resolve) => {
    settle = resolve;
  });
  return {
    promise,
    resolve: (value) => {
      settle(value);
    },
  };
}
