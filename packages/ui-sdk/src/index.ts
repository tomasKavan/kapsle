/**
 * This package's own npm name.
 *
 * A placeholder so the package has a real export, a real declaration and a
 * resolvable entrypoint before any implementation lands. Delete it with the
 * first real export.
 */
export const packageName: string = '@kapsle/ui-sdk';

export { checkValue } from '@kapsle/client';
export type {
  Control,
  Issue,
  KapsleClient,
  LocalizedText,
  Value,
  ValueSchema,
} from '@kapsle/client';
export type { AppHost } from './app-host.js';
export type { AppRoute } from './app-route.js';
export type { ConfirmRequest } from './confirm-request.js';
export type { DataScope } from './data-scope.js';
export type { DriverHost } from './driver-host.js';
export type { ExtensionHost } from './extension-host.js';
export type { InspectorAppModule } from './inspector-app-module.js';
export type { InspectorConfigModule } from './inspector-config-module.js';
export type { InspectorDriverModule } from './inspector-driver-module.js';
export type { InspectorExtensionModule } from './inspector-extension-module.js';
export type { InspectorHost } from './inspector-host.js';
export type { NotificationHandle } from './notification-handle.js';
export type { NotificationSpec } from './notification-spec.js';
export type { PageAction } from './page-action.js';
export type { PageHost } from './page-host.js';
export type { Proof, ProofRequest } from './proof.js';
export type { ProofEntry } from './proof-entry.js';
export type { SettingItem } from './setting-item.js';
export type { Tone } from './tone.js';
export type { VueComponent } from './vue-component.js';
export { provideInspector } from './provide-inspector.js';
export { useInspector } from './use-inspector.js';
