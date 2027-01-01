import type { KindDefinition } from '@kapsle/module-sdk';
import type { InspectorAppDescriptor, InspectorPluginDescriptor } from '@kapsle/ui-sdk/descriptor';

/** The `inspector-driver` kind. Its guard throws on a descriptor 34-02-03 §3 refuses. */
export const inspectorDriverKind: KindDefinition<InspectorPluginDescriptor> = {
  kind: 'inspector-driver',
  meta: { label: { en: 'Inspector driver view' } },
  guard: notImplemented,
};

/**
 * The `inspector-app` kind. Its guard throws on a descriptor 34-02-03 §3 refuses. `describe` gives
 * the form `config` of an app that is not `fixed`.
 */
export const inspectorAppKind: KindDefinition<InspectorAppDescriptor> = {
  kind: 'inspector-app',
  meta: { label: { en: 'Inspector app' } },
  guard: notImplemented,
  forms: notImplemented,
};

/** The `inspector-config` kind. Its guard throws on a descriptor 34-02-03 §3 refuses. */
export const inspectorConfigKind: KindDefinition<InspectorPluginDescriptor> = {
  kind: 'inspector-config',
  meta: { label: { en: 'Inspector config editor' } },
  guard: notImplemented,
};

/** The `inspector-extension` kind. Its guard throws on a descriptor 34-02-03 §3 refuses. */
export const inspectorExtensionKind: KindDefinition<InspectorPluginDescriptor> = {
  kind: 'inspector-extension',
  meta: { label: { en: 'Inspector extension' } },
  guard: notImplemented,
};

function notImplemented(): never {
  throw new Error('NotImplemented');
}
