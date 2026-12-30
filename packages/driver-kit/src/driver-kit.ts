import type { Value } from '@kapsle/client';
import type {
  Address,
  BindOptions,
  BoundDevice,
  BoundEndpoint,
  CallOutcome,
  DeviceType,
  EndpointType,
  GroupEntry,
  GroupId,
  RemoteDevice,
  RemoteEndpoint,
  Request,
  Tail,
  ValueSchema,
} from '@kapsle/module-sdk';

import type { DeviceFields } from './device-fields.js';
import type { DeviceHandlers } from './device-handlers.js';
import type { HealthState } from './health-state.js';
import type { RefFailure } from './ref-failure.js';
import type { RefType } from './ref-type.js';

/** The device table of one driver instance (09 §3.6, §3.8). */
export interface DriverKit {
  /**
   * Binds a device and its fields. A mistake of 09 §3.6 is reported by `reportFatal`.
   *
   * @throws when `type` fails `isDeviceType`
   */
  bindDevice<F extends DeviceFields>(
    tail: Tail,
    type: DeviceType<F>,
    handlers: DeviceHandlers<F>,
    opts?: BindOptions,
  ): BoundDevice<F>;
  /** Removes the device with all its fields. */
  unbindDevice(tail: Tail): void;
  /** The `DeviceType` of the `device` plugin `kind`; rejects when there is none. */
  resolveDeviceKind<T extends DeviceType<DeviceFields> = DeviceType<DeviceFields>>(
    kind: string,
  ): Promise<T>;
  /** One entry per bound device. */
  list(): readonly BoundDevice[];
  /**
   * The device bound at `tail`; a field's own tail answers `undefined`.
   *
   * @throws when the bound device's kind is not `type.kind`
   */
  find<F extends DeviceFields>(tail: Tail, type: DeviceType<F>): BoundDevice<F> | undefined;
  find(tail: Tail): BoundDevice | undefined;
  /** Wires `GET` of a bound field. */
  onGet<T>(ep: BoundEndpoint<T>, fn: (req: Request) => T | Promise<T>): void;
  /** Wires `SET` of a bound `channel`. */
  onSet<T, TSet>(
    ep: BoundEndpoint<T>,
    fn: (value: TSet, req: Request) => TSet | Promise<TSet>,
  ): void;
  /** Wires `CALL` of a bound `method`. */
  // eslint-disable-next-line @typescript-eslint/no-unnecessary-type-parameters -- `A` lets a handler declare its arguments (09 §3.6)
  onCall<R, E extends string, A>(
    ep: BoundEndpoint<R, E>,
    fn: (payload: A, req: Request) => Promise<CallOutcome<R, E>>,
  ): void;
  /**
   * Registers the instance's one `onRequest` and `onSubscribe` (09 §3.10, §7). Called once, after
   * the devices wanted at startup are bound.
   */
  attach(): void;
  /** `remote(ctx, address, field)` with the `ctx` of this driver (09 §3.11). */
  remote<E extends EndpointType<unknown, unknown, string>>(
    address: Address,
    field: E,
  ): RemoteEndpoint<E>;
  /** `remoteDevice(ctx, address, type)` with the `ctx` of this driver (09 §3.11). */
  remoteDevice<F extends DeviceFields>(address: Address, type: DeviceType<F>): RemoteDevice<F>;
  /** Defines or changes a group; a third level or an unknown parent is fatal (09 §3.8). */
  defineGroup(id: GroupId, group: GroupEntry): void;
  /** Its devices and child groups become ungrouped. */
  removeGroup(id: GroupId): void;
  /**
   * Lists the device tails the driver can't reach now, served on `$unreachable` (09 §3.15).
   * A tail that is no bound device is ignored.
   */
  setReachable(tails: readonly Tail[], reachable: boolean): void;
  /**
   * Sets the state of the driver, served on `$health` (09 §3.16). Each call gives the whole value:
   * without `detail` there is none. Until the first call, `$health` is `unknown-address`.
   */
  setHealth(state: HealthState, detail?: string): void;
  /** Adds a ref type, which `CALL $refs` then lists; a duplicate `type` is fatal (09 §3.13). */
  registerRefType(type: string, ref: RefType): void;
  /**
   * Looks up every `ref` that `schema` marks in `value`; empty when all of them resolve
   * (09 §3.13). The shape of `value` is the codec's to check, before this call.
   *
   * @throws (rejects) when `schema` names a ref type that is not registered
   */
  checkRefs(schema: ValueSchema, value: Value): Promise<readonly RefFailure[]>;
}
