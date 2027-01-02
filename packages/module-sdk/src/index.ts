/**
 * This package's own npm name.
 *
 * A placeholder so the package has a real export, a real declaration and a
 * resolvable entrypoint before any implementation lands. Delete it with the
 * first real export.
 */
export const packageName: string = '@kapsle/module-sdk';

export {
  checkValue,
  issueMessage,
  type Annotations,
  type ArraySchema,
  type Issue,
  type IssueCode,
  type IssueMessageRequest,
  type LanguageTag,
  type LocalizedText,
  type PrimitiveFormat,
  type PrimitiveSchema,
  type RecordSchema,
  type Semantics,
  type StructSchema,
  type UnionSchema,
  type Value,
  type ValueSchema,
  type VoidSchema,
} from '@kapsle/client';
export type { Actor } from './actor.js';
export { address, extendTail, parseAddress, tail, type Address, type Tail } from './address.js';
export { apiId, type ApiId } from './api-id.js';
export { covers } from './covers.js';
export { defaultRequestTimeout } from './default-request-timeout.js';
export { device, optional, type DeviceType, type OptionalEndpointType } from './device.js';
export { driverId, type DriverId } from './driver-id.js';
export {
  channel,
  method,
  reading,
  type ChannelType,
  type EndpointType,
  type MethodType,
  type Privilege,
  type ReadingType,
} from './endpoint-types.js';
export type {
  Envelope,
  Event,
  InstanceKind,
  Method,
  Origin,
  Request,
  Response,
  ResponseError,
} from './envelope.js';
export type { ErrorKind } from './error-kind.js';
export { getMany } from './fan-in.js';
export type { InstanceContext } from './instance-context.js';
export { schemaMembers, type SchemaMember } from './schema-members.js';
export type { MainControl } from './main-control.js';
export type { ControlSnapshot } from './control-snapshot.js';
export type { PluginSettings } from './plugin-settings.js';
export type { DynamicFile } from './dynamic-file.js';
export type { Entry } from './entry.js';
export type { Placement } from './placement.js';
export type { InstanceKey } from './instance-key.js';
export type { ReloadPlan } from './reload-plan.js';
export type { ApplyResult } from './apply-result.js';
export type { ConfigReading } from './config-reading.js';
export type { EntryView } from './entry-view.js';
export type { InstanceInfo } from './instance-info.js';
export type { ReloadProgress } from './reload-progress.js';
export type {
  Generation,
  IntrospectAnswer,
  IntrospectionBase,
  IntrospectionChangeBase,
} from './introspection.js';
export { messageId, type MessageId } from './message-id.js';
export type { CallHandle, MessagingHandle } from './messaging-handle.js';
export type { PluginMeta } from './plugin-meta.js';
export type { PluginRef } from './plugin-ref.js';
export type { PluginDescription, PluginRegistry } from './plugin-registry.js';
export { createPluginRegistry } from './create-plugin-registry.js';
export type { HostKits } from './host-kits.js';
export { isInstanceId } from './instance-id.js';
export type { KindDefinition } from './kind-definition.js';
export { reservedTails } from './reserved-tails.js';
export { seq, type Seq } from './seq.js';
export type { Brand } from './brand.js';
export type { CalendarClock } from './calendar-clock.js';
export type { Clock } from './clock.js';
export type { Codec } from './codec.js';
export { deadlineFrom, remaining, signalFor, type Deadline } from './deadline.js';
export type { Level } from './level.js';
export type { Logger } from './logger.js';
export { millis, type Millis } from './millis.js';
export { kvClient, type KvClient } from './kv-client.js';
export type { KvOp } from './kv-op.js';
export { resolveText } from './resolve-text.js';
export { scheduleRepeating, type OverrunPolicy, type RepeatingTask } from './scheduling.js';
export { SystemClock } from './system-clock.js';
export { systemCalendar } from './system-calendar.js';
export type { UnionOf } from './union-of.js';
export type { Infer, ValueType } from './value-type.js';
export { Values } from './values.js';
export type { Configurable, NestedPlugin } from './configurable.js';
export type { CoreKit } from './core-kit.js';
export { isModuleDescriptor, type ModuleDescriptor } from './module-descriptor.js';
export type { ModuleInstance } from './module-instance.js';
export type { Plugin } from './plugin.js';
export type { ValuesApi } from './values-api.js';
export {
  assembleManifest,
  type AssembledPackage,
  type Assembly,
  type AssemblyInput,
  type PluginRoot,
  type PluginSource,
  type UnknownKindPlugin,
} from './assemble-manifest.js';
export { unmetRequirement } from './unmet-requirement.js';
export type { Manifest, ManifestEntry } from './manifest.js';
export type { PackageStatus } from './package-status.js';
export type { PluginStatus } from './plugin-status.js';
export { createKit, type CreateKitOptions } from './create-kit.js';
export { deviceKindDefinition, isDeviceType } from './device-kind-definition.js';
export type { DeviceKit } from './device-kit.js';
export type { DevicePlugin } from './device-plugin.js';
export { apiKind, driverKind } from './module-kinds.js';
export { polled } from './polled.js';
export type { BindHandlers } from './bind-handlers.js';
export type { BindOptions } from './bind-options.js';
export type { BoundDevice, BoundField } from './bound-device.js';
export type { BoundEndpoint } from './bound-endpoint.js';
export type { CallOutcome } from './call-outcome.js';
export type {
  DeviceRef,
  DriverKitChange,
  DriverKitIntrospection,
  FieldEntry,
  KindEntry,
} from './driver-kit-introspection.js';
export { groupId, type GroupEntry, type GroupId } from './group.js';
export {
  isDeviceRef,
  isDriverKitChange,
  isDriverKitIntrospection,
  isFieldEntry,
} from './introspection-guards.js';
export { matchesDeviceType } from './matches-device-type.js';
export { followIntrospection } from './follow-introspection.js';
export type { IntrospectionSource } from './introspection-source.js';
export { remote, remoteDevice } from './remote.js';
export type { GetResult, GettableKey, RemoteDevice, Unwrap } from './remote-device.js';
export type {
  RemoteChannel,
  RemoteEndpoint,
  RemoteMethod,
  RemoteReading,
} from './remote-endpoint.js';
export { watchDevice } from './watch-device.js';
