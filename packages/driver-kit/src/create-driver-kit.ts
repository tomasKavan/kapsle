import type { Value } from '@kapsle/client';
import {
  deadlineFrom,
  defaultRequestTimeout,
  driverId,
  isDeviceType,
  messageId,
  remote,
  remoteDevice,
  reservedTails,
  type Address,
  type BindOptions,
  type BoundDevice,
  type BoundEndpoint,
  type CallOutcome,
  type DeviceType,
  type EndpointType,
  type GroupEntry,
  type GroupId,
  type InstanceContext,
  type RemoteDevice,
  type RemoteEndpoint,
  type Request,
  type Tail,
  type ValueSchema,
} from '@kapsle/module-sdk';

import type { TableChange } from './change-log.js';
import type { DeviceFields } from './device-fields.js';
import type { DeviceHandlers } from './device-handlers.js';
import { DeviceTable, fieldTail, type Field } from './device-table.js';
import { dispatch } from './dispatch.js';
import type { DriverKit } from './driver-kit.js';
import { FieldSlot, type AnyHandlers, type Operation } from './field-slot.js';
import { Groups } from './groups.js';
import type { HealthState } from './health-state.js';
import { Health } from './health.js';
import { Introspection } from './introspect.js';
import type { RefFailure } from './ref-failure.js';
import type { RefType } from './ref-type.js';
import { RefTypes } from './ref-types.js';
import { SourceUnreachable } from './source-unreachable.js';

/** A `DriverKit` with an empty table, for the driver instance of `ctx`. */
export function createDriverKit(ctx: InstanceContext): DriverKit {
  return new TableDriverKit(ctx);
}

// The `address` a handler sees is the bare tail (05 §4), which `address()` cannot build.
function isHandlerAddress(value: string): value is Address {
  return value.length > 0;
}

class TableDriverKit implements DriverKit {
  readonly #ctx: InstanceContext;
  readonly #table = new DeviceTable();
  readonly #groups = new Groups();
  readonly #health = new Health();
  readonly #refs = new RefTypes();
  /** Emits per handle, so that a slower read never follows a newer value. */
  readonly #emits = new WeakMap<BoundEndpoint<unknown>, number>();
  readonly #introspection: Introspection;
  #attached = false;

  constructor(ctx: InstanceContext) {
    this.#ctx = ctx;
    this.#introspection = new Introspection(ctx, this.#table, this.#groups);
  }

  bindDevice<F extends DeviceFields>(
    tail: Tail,
    type: DeviceType<F>,
    handlers: DeviceHandlers<F>,
    opts?: BindOptions,
  ): BoundDevice<F>;
  // The overload types the result without a cast: the handles are built from `type`'s own fields.
  bindDevice(
    tail: Tail,
    type: DeviceType<DeviceFields>,
    handlers: Readonly<Record<string, AnyHandlers | undefined>>,
    opts: BindOptions = {},
  ): BoundDevice {
    isDeviceType(type, type.kind);
    if (!this.#ctx.plugins.has('device', type.kind)) {
      this.#fatal(`tail ${tail}: kind ${type.kind} is no device plugin`);
    }
    const { label, group } = opts;
    if (group !== undefined && !this.#groups.has(group)) {
      this.#fatal(`tail ${tail}: undefined group ${group}`);
    }
    const fields = this.#newFields(tail, type, new Map(Object.entries(handlers)));
    const problem = this.#table.problem(
      tail,
      type,
      fields.map((field) => field.handle.tail),
    );
    if (problem !== undefined) this.#fatal(problem);

    const device: BoundDevice = {
      tail,
      kind: type.kind,
      ...(label === undefined ? {} : { label }),
      ...(group === undefined ? {} : { group }),
      fields: Object.fromEntries(fields.map((field) => [field.key, field.handle])),
    };
    const first = this.#table.add(type, device, fields);
    this.#changed({ tails: [tail], groups: [], kinds: first ? [type.kind] : [] });
    if (this.#attached) for (const field of fields) this.#announce(field);
    return device;
  }

  unbindDevice(tail: Tail): void {
    if (this.#table.get(tail) === undefined) return;
    if (this.#table.remove(tail)) this.#emitUnreachable();
    this.#changed({ tails: [tail], groups: [], kinds: [] });
  }

  setReachable(tails: readonly Tail[], reachable: boolean): void {
    const changed = this.#table.setReachable(tails, reachable);
    if (changed.length === 0) return;
    this.#emitUnreachable();
    if (!reachable || !this.#attached) return;
    for (const tail of changed) {
      for (const field of this.#table.fieldsOf(tail)?.values() ?? []) this.#announce(field);
    }
  }

  setHealth(state: HealthState, detail?: string): void {
    const value = this.#health.set(state, detail, this.#ctx.calendar.now());
    if (value !== undefined) this.#ctx.messaging.emit(reservedTails.health, value);
  }

  resolveDeviceKind<T extends DeviceType<DeviceFields> = DeviceType<DeviceFields>>(
    kind: string,
  ): Promise<T> {
    return this.#ctx.plugins.resolve<T>('device', kind);
  }

  list(): readonly BoundDevice[] {
    return this.#table.list();
  }

  find<F extends DeviceFields>(tail: Tail, type: DeviceType<F>): BoundDevice<F> | undefined;
  find(tail: Tail): BoundDevice | undefined;
  find(tail: Tail, type?: DeviceType<DeviceFields>): BoundDevice | undefined {
    const device = this.#table.get(tail);
    if (device !== undefined && type !== undefined && device.kind !== type.kind) {
      throw new Error(`tail ${tail}: bound kind is ${device.kind}, not ${type.kind}`);
    }
    return device;
  }

  onGet<T>(ep: BoundEndpoint<T>, fn: (req: Request) => T | Promise<T>): void {
    this.#slot(ep, 'onGet').onGet = fn;
  }

  onSet<T, TSet>(
    ep: BoundEndpoint<T>,
    fn: (value: TSet, req: Request) => TSet | Promise<TSet>,
  ): void {
    this.#slot(ep, 'onSet').onSet = fn;
  }

  // eslint-disable-next-line @typescript-eslint/no-unnecessary-type-parameters -- `A` lets a handler declare its arguments (09 §3.6)
  onCall<R, E extends string, A>(
    ep: BoundEndpoint<R, E>,
    fn: (payload: A, req: Request) => Promise<CallOutcome<R, E>>,
  ): void {
    this.#slot(ep, 'onCall').onCall = fn;
  }

  attach(): void {
    this.#ctx.messaging.onRequest((req) =>
      dispatch(this.#ctx, this.#table, this.#refs, this.#introspection, this.#health, req),
    );
    this.#ctx.messaging.onSubscribe((pattern) => this.#table.expand(pattern));
    this.#attached = true;
  }

  remote<E extends EndpointType<unknown, unknown, string>>(
    address: Address,
    field: E,
  ): RemoteEndpoint<E> {
    return remote(this.#ctx, address, field);
  }

  remoteDevice<F extends DeviceFields>(address: Address, type: DeviceType<F>): RemoteDevice<F> {
    return remoteDevice(this.#ctx, address, type);
  }

  defineGroup(id: GroupId, group: GroupEntry): void {
    const problem = this.#groups.problem(id, group);
    if (problem !== undefined) this.#fatal(problem);
    this.#groups.define(id, group);
    this.#changed({ tails: [], groups: [id], kinds: [] });
  }

  removeGroup(id: GroupId): void {
    const groups = this.#groups.remove(id);
    if (groups.length === 0) return;
    this.#changed({ tails: this.#table.ungroup(id), groups, kinds: [] });
  }

  registerRefType(type: string, ref: RefType): void {
    const problem = this.#refs.problem(type);
    if (problem !== undefined) this.#fatal(problem);
    this.#refs.register(type, ref);
  }

  checkRefs(schema: ValueSchema, value: Value): Promise<readonly RefFailure[]> {
    return this.#refs.check(schema, value);
  }

  #newFields(
    device: Tail,
    type: DeviceType<DeviceFields>,
    handlers: ReadonlyMap<string, AnyHandlers | undefined>,
  ): readonly Field[] {
    return Object.entries(type.fields).flatMap(([key, field]) => {
      const tail = fieldTail(device, key);
      const given = handlers.get(key);
      if (given === undefined) {
        if ('optional' in field) return [];
        this.#fatal(`tail ${tail}: kind ${type.kind} needs a handler for ${key}`);
      }
      const endpoint = 'optional' in field ? field.type : field;
      const slot = new FieldSlot(endpoint.shape, given);
      if (!slot.fits()) this.#fatal(`tail ${tail}: a handler does not fit a ${slot.shape}`);
      return [{ key, device, type: endpoint, handle: this.#handle(tail, endpoint), slot }];
    });
  }

  #handle(tail: Tail, type: EndpointType<unknown, unknown, string>): BoundEndpoint<unknown> {
    const handle: BoundEndpoint<unknown> = {
      tail,
      emit: (value) => {
        // A method has no value to push; the handle of an unbound device is silent.
        const field = this.#table.fieldOf(handle);
        if (type.shape === 'method' || field === undefined || this.#table.silenced(field)) return;
        this.#countEmit(handle);
        this.#ctx.messaging.emit(tail, type.codec.encode(value));
      },
    };
    return handle;
  }

  #countEmit(handle: BoundEndpoint<unknown>): number {
    const count = (this.#emits.get(handle) ?? 0) + 1;
    this.#emits.set(handle, count);
    return count;
  }

  /** Nobody can follow the table before `attach()`; the generation counts from the start. */
  #changed(change: TableChange): void {
    this.#introspection.changed(change, this.#attached);
  }

  #emitUnreachable(): void {
    this.#ctx.messaging.emit(reservedTails.unreachable, this.#table.unreachable());
  }

  /** Emits the current value of a field newly bound or reachable again (09 §3.15, §7). */
  #announce(field: Field): void {
    const { type, handle, slot } = field;
    if (type.shape === 'method' || !type.subscribe) return;
    // Counted as an emit, so that a read still in flight from before is dropped.
    const before = this.#countEmit(handle);
    const current = async (): Promise<void> => {
      if (slot.onGet === undefined || this.#table.fieldOf(handle) === undefined) return;
      if (this.#table.silenced(field)) return;
      const value = await slot.onGet(this.#ownGet(handle.tail));
      if (this.#emits.get(handle) === before) handle.emit(value);
    };
    // Deferred, so that `bindDevice` has returned and `onGet(handle, …)` may still wire it.
    queueMicrotask(() => {
      current().catch((error: unknown) => {
        // A source that is down has no current value.
        if (error instanceof SourceUnreachable) return;
        this.#ctx.log.error('no current value of a bound field', error, { tail: handle.tail });
      });
    });
  }

  /** The `GET` driver-kit makes of a handler itself. A driver is not told its own id. */
  #ownGet(tail: Tail): Request {
    const address: string = tail;
    if (!isHandlerAddress(address)) throw new RangeError('an empty tail');
    return {
      v: 1,
      id: messageId(`bind:${tail}`),
      address,
      method: 'GET',
      deadline: deadlineFrom(this.#ctx.clock, defaultRequestTimeout),
      origin: { instanceId: driverId('driver-kit'), instanceType: 'driver' },
    };
  }

  #slot(ep: BoundEndpoint<unknown, string>, operation: Operation): FieldSlot {
    const slot = this.#table.fieldOf(ep)?.slot;
    if (slot === undefined) this.#fatal(`tail ${ep.tail}: ${operation} on a field not bound`);
    if (!slot.takes(operation)) {
      this.#fatal(`tail ${ep.tail}: ${operation} does not fit a ${slot.shape}`);
    }
    return slot;
  }

  #fatal(detail: string): never {
    this.#ctx.reportFatal(detail);
    throw new Error(detail);
  }
}
