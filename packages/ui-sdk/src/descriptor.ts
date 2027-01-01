import type { LocalizedText, Plugin, PluginMeta, ValueType } from '@kapsle/module-sdk';

/** What an `inspector-*` plugin resolves to in the daemon (34-02-03 §3). */
export interface InspectorPluginDescriptor {
  readonly meta: PluginMeta;
  /**
   * The target, by kind: a `driverTypeName` or `*` (every type without a view of its own), a
   * module type, an app id or a ws-extension id.
   * Required on every kind but `inspector-app`, which must not have it.
   */
  readonly for?: string;
  /** The browser ES module, relative to the package root. */
  readonly module: string;
  /** CSS files loaded with the module, relative to the package root. */
  readonly styles?: readonly string[];
}

/** What an `inspector-config` resolves to (34-02-03 §3). */
export interface InspectorConfigDescriptor extends InspectorPluginDescriptor {
  /** The plugin kind `for` is an id of: an id is unique only within its kind (04 §4). */
  readonly forKind: 'driver' | 'api' | 'inspector-app' | 'ws-extension';
}

/** What an `inspector-app` resolves to (34-02-03 §3). */
export interface InspectorAppDescriptor extends InspectorPluginDescriptor {
  readonly app: {
    readonly instances: 'fixed' | 'single' | 'multi';
    /** The config of an instance. Present exactly when `instances` is not `fixed`. */
    readonly config?: ValueType<unknown>;
    readonly menu: {
      /** Left out: `meta.label`. An instance of a `multi` app shows its own. */
      readonly label?: LocalizedText;
      /** A name from the host's icon set (34-02-03 §6.4). */
      readonly icon: string;
    };
  };
}

/** The factory of an `inspector-driver`: the view of one driver type. */
export type InspectorDriverPlugin = Plugin<InspectorPluginDescriptor>;

/** The factory of an `inspector-app`. */
export type InspectorAppPlugin = Plugin<InspectorAppDescriptor>;

/** The factory of an `inspector-config`: the config editor of a module type, app or ws-extension. */
export type InspectorConfigPlugin = Plugin<InspectorConfigDescriptor>;

/** The factory of an `inspector-extension`: the browser half of a ws-extension. */
export type InspectorExtensionPlugin = Plugin<InspectorPluginDescriptor>;
