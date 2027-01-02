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
export { checkHostArgument, type HostCall } from './check-host-argument.js';
export { isEqualValue } from './is-equal-value.js';
export { provideInspector } from './provide-inspector.js';
export { provideNuxtUi } from './provide-nuxt-ui.js';
export { updateNotification } from './update-notification.js';
export { useInspector } from './use-inspector.js';
export type { FormLimits } from './form/check-draft.js';
export { isLongForm } from './form/is-long-form.js';
export { SchemaForm, type SchemaFormProps } from './form/schema-form.js';
export { ValueControl, type ValueControlProps } from './form/value-control.js';
export { ActionButton, type ActionButtonProps } from './kit/action-button.js';
export type { ButtonCondition, DisabledReason } from './kit/button-state.js';
export { CodeBlock, type CodeBlockProps } from './kit/code-block.js';
export type { Gate } from './kit/gate-look.js';
export { GatingMarker, type GatingMarkerProps } from './kit/gating-marker.js';
export { ItemList, type ItemListProps, type ListItem } from './kit/item-list.js';
export { KeyValue, type KeyValueItem, type KeyValueProps } from './kit/key-value.js';
export { ListDetail, type ListDetailProps } from './kit/list-detail.js';
export { LiveDot, type LiveDotProps } from './kit/live-dot.js';
export type { Liveness } from './kit/liveness-look.js';
export { PageBlock } from './kit/page-block.js';
export type { ReadValue } from './kit/shown-value.js';
export {
  closePanel,
  openPanel,
  type OpenedPanel,
  type SlideoverPanel,
  type SlideoverPanels,
} from './kit/slideover-panels.js';
export { SlideoverStack, type SlideoverStackProps } from './kit/slideover-stack.js';
export { StatusBadge, type StatusBadgeProps } from './kit/status-badge.js';
export { statusTone, type StatusWord } from './kit/status-tone.js';
export { ValueCell, type ValueCellProps } from './kit/value-cell.js';
