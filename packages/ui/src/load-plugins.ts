import type { Logger, PluginMeta, PluginRegistry } from '@kapsle/module-sdk';
import type {
  InspectorAppDescriptor,
  InspectorConfigDescriptor,
  InspectorPluginDescriptor,
} from '@kapsle/ui-sdk/descriptor';

import type { ListedApp, PluginEntry, Target } from './plugin-list.js';

const KINDS: readonly PluginEntry['kind'][] = [
  'inspector-driver',
  'inspector-app',
  'inspector-config',
  'inspector-extension',
];

/** An `inspector-*` plugin that resolves, and its package. */
export interface LoadedPlugin {
  readonly id: string;
  readonly package: string;
  readonly version: string;
  /** The directory of the package. */
  readonly root: string;
  readonly meta: PluginMeta;
  /** Relative to `root`, as in the descriptor. */
  readonly module: string;
  readonly styles: readonly string[] | undefined;
  /** What it is for: its target, or the app it is. */
  readonly subject: Target | { readonly kind: 'inspector-app'; readonly app: ListedApp };
}

function listedApp({ instances, config, menu }: InspectorAppDescriptor['app']): ListedApp {
  if (instances === 'fixed') return { instances, menu };
  if (config === undefined) throw new Error('an app that is not `fixed` has no `config`');
  return { instances, config: config.schema, menu };
}

/** The guard refuses a descriptor without `for`, but its type cannot say so. */
function targetOf(descriptor: InspectorPluginDescriptor): string {
  if (descriptor.for === undefined) throw new Error('the descriptor has no `for`');
  return descriptor.for;
}

async function load(
  plugins: PluginRegistry,
  kind: PluginEntry['kind'],
  id: string,
): Promise<LoadedPlugin> {
  const loaded = (
    { meta, module, styles }: InspectorPluginDescriptor,
    subject: LoadedPlugin['subject'],
  ): LoadedPlugin => ({ id, ...plugins.locate(kind, id), meta, module, styles, subject });

  switch (kind) {
    case 'inspector-app': {
      const descriptor = await plugins.resolve<InspectorAppDescriptor>(kind, id);
      return loaded(descriptor, { kind, app: listedApp(descriptor.app) });
    }
    case 'inspector-config': {
      const descriptor = await plugins.resolve<InspectorConfigDescriptor>(kind, id);
      const { forKind } = descriptor;
      return loaded(descriptor, { kind, for: targetOf(descriptor), forKind });
    }
    case 'inspector-driver':
    case 'inspector-extension': {
      const descriptor = await plugins.resolve<InspectorPluginDescriptor>(kind, id);
      return loaded(descriptor, { kind, for: targetOf(descriptor) });
    }
  }
}

/** Every `inspector-*` plugin that resolves, by kind and id. One that does not is logged. */
export async function loadPlugins(
  plugins: PluginRegistry,
  log: Logger,
): Promise<readonly LoadedPlugin[]> {
  const loaded: LoadedPlugin[] = [];
  for (const kind of KINDS) {
    // sorted: the registry may have them in the order of the file system, which `build` must not show
    for (const id of [...plugins.list(kind)].sort()) {
      try {
        loaded.push(await load(plugins, kind, id));
      } catch (error) {
        log.error('an Inspector plugin does not load and is left out', error, { kind, id });
      }
    }
  }
  return loaded;
}
