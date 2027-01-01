import type { LocalizedText, PluginMeta, ValueSchema } from '@kapsle/module-sdk';
import type { InspectorConfigDescriptor } from '@kapsle/ui-sdk/descriptor';

interface ListedPlugin {
  readonly id: string;
  /** The npm name of its package. */
  readonly package: string;
}

/** What plugins of one kind compete for: two with the same target are a conflict (34-02-03 §7). */
export type Target =
  | { readonly kind: 'inspector-driver' | 'inspector-extension'; readonly for: string }
  | {
      readonly kind: 'inspector-config';
      readonly for: string;
      readonly forKind: InspectorConfigDescriptor['forKind'];
    };

interface AppMenu {
  /** Left out: `meta.label`. */
  readonly label?: LocalizedText;
  readonly icon: string;
}

/** The `app` of a descriptor, its config as a schema: a browser gets no codec (34-02-03 §6.5). */
export type ListedApp =
  | { readonly instances: 'fixed'; readonly menu: AppMenu }
  | {
      readonly instances: 'single' | 'multi';
      readonly config: ValueSchema;
      readonly menu: AppMenu;
    };

/** A plugin the SPA may load. */
export type PluginEntry = ListedPlugin & {
  readonly version: string;
  /** In every language: it is read before there is a session. */
  readonly meta: PluginMeta;
  /** The URL path of the browser module. */
  readonly module: string;
  /** The URL paths of its CSS files. */
  readonly styles?: readonly string[];
} & (Target | { readonly kind: 'inspector-app'; readonly app: ListedApp });

/** A plugin that is not used, because another one has the same target. */
export type PluginConflict = ListedPlugin & Target;

/** The body of `/ui/plugins.json` (34-02-03 §7). */
export interface PluginList {
  /** A hash of `plugins` and `conflicts`. */
  readonly build: string;
  readonly plugins: readonly PluginEntry[];
  readonly conflicts: readonly PluginConflict[];
}
