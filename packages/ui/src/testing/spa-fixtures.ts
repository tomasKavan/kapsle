/** What the tests of the SPA start from: entries of `plugins.json`, and the browser around them. */
import type { LocalizedText } from '@kapsle/client';
import { FakeInspectorHost, FakePage } from '@kapsle/ui-sdk/testing';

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

/** What the Inspector draws around the modules, with the log of a `FakeInspectorHost`. */
export class FakeShell {
  /** Has the notifications. */
  readonly shown: FakeInspectorHost = new FakeInspectorHost();
  readonly menuLabels: { readonly namespace: string; readonly text: LocalizedText }[] = [];
  readonly pages: { readonly page: FakePage; closed: boolean }[] = [];
  readonly notify: FakeInspectorHost['notify'] = (n) => this.shown.notify(n);
  readonly confirm: FakeInspectorHost['confirm'] = (req) => this.shown.confirm(req);
  readonly askProof: FakeInspectorHost['askProof'] = (req) => this.shown.askProof(req);

  setMenuLabel(namespace: string, text: LocalizedText): void {
    this.menuLabels.push({ namespace, text });
  }

  openPage(): { readonly page: FakePage; close(): void } {
    const opened = { page: new FakePage(), closed: false };
    this.pages.push(opened);
    return {
      page: opened.page,
      close: () => {
        opened.closed = true;
      },
    };
  }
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
