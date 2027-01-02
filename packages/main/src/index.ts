import type {
  ApiId,
  CalendarClock,
  Clock,
  DriverId,
  Event,
  HostKits,
  InstanceKind,
  Level,
  Logger,
  MessagingHandle,
  Millis,
  ModuleDescriptor,
  PluginRegistry,
  Request,
  Response,
  Value,
} from '@kapsle/module-sdk';

/**
 * This package's own npm name.
 *
 * A placeholder so the package has a real export, a real declaration and a
 * resolvable entrypoint before any implementation lands. Delete it with the
 * first real export.
 */
export const packageName: string = '@kapsle/main';

export {
  assemblePlugins,
  type AssemblePluginsInput,
  type PluginAssembly,
} from './assemble-plugins.js';
export {
  createInstanceLogger,
  type InstanceLoggerOptions,
  type PostLogMessage,
} from './instance-logger.js';
export type { LogMessage } from './log-message.js';
export {
  createLogSinks,
  type LoggingSettings,
  type LogSinks,
  type LogSinksDeps,
  type LogSource,
} from './log-sinks.js';
export type { Placement } from './placement.js';
export { promoteGeneration, type PromoteGenerationInput } from './promote-generation.js';
export { resolveUserRoot } from './resolve-user-root.js';
export { checkSkeleton, type ConfigSource, type Skeleton } from './check-skeleton.js';
export type { ApiEntry, DriverEntry } from './instance-entry.js';
export type { LoggingConfig, MainConfig } from './main-config.js';
export { mergeConfig, type EntrySource, type MergedConfig } from './merge-config.js';
export {
  readConfig,
  type ConfigContents,
  type ConfigFiles,
  type DynamicContent,
  type ReadConfig,
} from './read-config.js';
export { checkConfig, type CheckConfigInput } from './check-config.js';
export {
  checkInstances,
  type CheckedInstance,
  type CheckInstancesInput,
  type InstanceCheck,
} from './check-instances.js';
export { hostKits } from './host-kits.js';
export type { Secret, Secrets } from './secrets.js';
export { linkInstances, type InstanceLinks, type LinkedInstance } from './link-instances.js';
export {
  computeReloadPlan,
  type InstanceKey,
  type LinkDiff,
  type ReloadConfig,
  type ReloadPlan,
} from './reload-plan.js';
export { createDispatcher, type Dispatcher, type DispatcherOptions } from './dispatcher.js';
export { connectLink, type LinkConnector, type LinkConnectorOptions } from './link-connector.js';
export type { LinkEnvelope, WireRequest } from './link-envelope.js';
export type { LinkHello } from './link-hello.js';
export {
  createLinkListener,
  type LinkListener,
  type LinkListenerOptions,
  type LinkPeer,
  type LinkPeerHandlers,
} from './link-listener.js';
export type { LinkFaultKind } from './link-fault-kind.js';
export type {
  LinkConnectResult,
  LinkDeps,
  LinkNet,
  LinkServer,
  LinkSocket,
  LinkSocketHandlers,
} from './link-net.js';
export { linkSocketPath } from './link-socket-path.js';
export type { Runner, RunnerState } from './runner.js';
export {
  createRunnerFactory,
  type RunnerDeps,
  type RunnerFactory,
  type RunnerFactoryOptions,
} from './runner-factory.js';
export type { WorkerHandle } from './worker-handle.js';
export { createWorkerHandle } from './create-worker-handle.js';
export {
  prepareRuntimeDir,
  type PathStat,
  type RuntimeDirDeps,
  type RuntimeDirFs,
  type RuntimeDirOptions,
  type RuntimeDirResult,
  type RuntimeMode,
} from './runtime-dir.js';
export {
  startDaemon,
  type Daemon,
  type DaemonDeps,
  type DaemonOptions,
  type DaemonStart,
} from './daemon.js';
export type { DaemonReload } from './daemon-reload.js';
export type { Environment } from './environment.js';
export { checkNodeVersion, type NodeVersionCheck } from './node-version.js';
export {
  chooseDirectories,
  type Directories,
  type DirectoriesFs,
  type DirectoriesInput,
} from './directories.js';
export {
  takeRunUser,
  type DirectoryOwner,
  type RunUserDeps,
  type RunUserFs,
  type RunUserProcess,
  type RunUserResult,
} from './run-user.js';
export {
  runCommand,
  type RunCommandDeps,
  type RunCommandInput,
  type SignalSource,
} from './run-command.js';

// What a plugin author takes from `kapsle` (basics/01 §3.1, 04 §5.1a).
export type { ApiPluginKit } from './api-plugin-kit.js';
export type { ApiPlugin } from './api-plugin.js';
export type { DriverPluginKit } from './driver-plugin-kit.js';
export type { DriverPlugin } from './driver-plugin.js';
export { createKit, isModuleDescriptor } from '@kapsle/module-sdk';
// `createKit` needs the definition of a kind that module-sdk does not own.
export { hwDefinitionKind } from '@kapsle/hw-definitions';
export { binderKind, handshakeKind } from '@kapsle/modbus-kit';
export { wsExtensionKind } from '@kapsle/ws-kit';
// Not `export type … from`: api-extractor would drop `type` from imports the frozen report has.
export type {
  ApiId,
  CalendarClock,
  Clock,
  DriverId,
  Event,
  HostKits,
  InstanceKind,
  Level,
  Logger,
  MessagingHandle,
  Millis,
  ModuleDescriptor,
  PluginRegistry,
  Request,
  Response,
  Value,
};
export type {
  Actor,
  Address,
  Annotations,
  ArraySchema,
  BindHandlers,
  BindOptions,
  BoundDevice,
  BoundEndpoint,
  BoundField,
  Brand,
  CallHandle,
  CallOutcome,
  ChannelType,
  Codec,
  Configurable,
  CoreKit,
  CreateKitOptions,
  Deadline,
  DeviceKit,
  DevicePlugin,
  DeviceRef,
  DeviceType,
  DriverKitChange,
  DriverKitIntrospection,
  EndpointType,
  ErrorKind,
  FieldEntry,
  Generation,
  GetResult,
  GettableKey,
  GroupEntry,
  GroupId,
  Infer,
  InstanceContext,
  IntrospectAnswer,
  IntrospectionBase,
  IntrospectionChangeBase,
  IntrospectionSource,
  Issue,
  IssueCode,
  KindDefinition,
  KindEntry,
  KvClient,
  KvOp,
  LanguageTag,
  LocalizedText,
  MessageId,
  Method,
  MethodType,
  ModuleInstance,
  NestedPlugin,
  OptionalEndpointType,
  Origin,
  OverrunPolicy,
  Plugin,
  PluginDescription,
  PluginMeta,
  PluginRef,
  PrimitiveFormat,
  PrimitiveSchema,
  Privilege,
  ReadingType,
  RecordSchema,
  RemoteChannel,
  RemoteDevice,
  RemoteEndpoint,
  RemoteMethod,
  RemoteReading,
  RepeatingTask,
  ResponseError,
  Semantics,
  Seq,
  StructSchema,
  Tail,
  UnionOf,
  UnionSchema,
  Unwrap,
  ValueSchema,
  ValuesApi,
  ValueType,
  VoidSchema,
} from '@kapsle/module-sdk';
export type {
  DeviceFields,
  DeviceHandlers,
  DomainRefusal,
  DriverKit,
  DriverKitLib,
  FieldHandlers,
  HealthState,
  RefChoice,
  RefFailure,
  RefType,
  RejectedPayload,
  ReturnFields,
  SensorReading,
  SensorScalar,
  SensorTemp,
  SourceTimeout,
  SourceUnreachable,
} from '@kapsle/driver-kit';
export type {
  Census,
  HwDefinition,
  HwDefinitionPlugin,
  Identifies,
  Loaded,
  LoaderDeps,
  ResolvedAddress,
  ResolvedBlock,
  ResolvedChannel,
  ResolvedDefinition,
  ResolvedFeature,
  ResolvedNode,
  ResolvedOption,
  ResolvedValueNode,
  UnresolvedDefinition,
} from '@kapsle/hw-definitions';
export type { LineHealth, LineTransport, LineTransportConfig } from '@kapsle/line-kit';
export type {
  BoundDefinition,
  HandshakeFn,
  HandshakeResult,
  HwModbusKit,
  ModbusExceptionKind,
  ModbusHandshake,
  ModbusHealth,
  ModbusKindBinder,
  ModbusLib,
  ModbusRequestBase,
  ModbusTransport,
  ModbusTransportConfig,
  RateTable,
  ScanCache,
  WireBindCtx,
} from '@kapsle/modbus-kit';
export type {
  ApiAddressDecl,
  ApiRequestCtx,
  DriverAccess,
  ExtensionContext,
  ExtensionContexts,
  ExtensionContextsOptions,
  HostedExtension,
  HttpRoute,
  IntrospectCtx,
  ListenOptions,
  MdnsAdvertiser,
  RequestCtx,
  ResponseCtx,
  Session,
  SessionHost,
  SessionHostOptions,
  Subscription,
  TlsFiles,
  Upgrade,
  UploadOptions,
  WireConnection,
  WsExtension,
  WsExtensionDescriptor,
  WsExtensionPlugin,
  WsKit,
  WsListener,
  WsListenerDeps,
  WsListenerOptions,
  WsRefusal,
} from '@kapsle/ws-kit';
