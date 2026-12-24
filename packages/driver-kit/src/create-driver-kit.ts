import {
  isDeviceType,
  type BindOptions,
  type BoundDevice,
  type BoundEndpoint,
  type CallOutcome,
  type DeviceType,
  type GroupEntry,
  type GroupId,
  type InstanceContext,
  type Request,
  type Tail,
} from '@kapsle/module-sdk';

import type { DeviceFields } from './device-fields.js';
import type { DeviceHandlers } from './device-handlers.js';
import { DeviceTable, fieldTail, type NewField } from './device-table.js';
import type { DriverKit } from './driver-kit.js';
import { FieldSlot, type AnyHandlers, type Operation } from './field-slot.js';
import { Groups } from './groups.js';

/** A `DriverKit` with an empty table, for the driver instance of `ctx`. */
export function createDriverKit(ctx: InstanceContext): DriverKit {
  return new TableDriverKit(ctx);
}

class TableDriverKit implements DriverKit {
  readonly #ctx: InstanceContext;
  readonly #table = new DeviceTable();
  readonly #groups = new Groups();

  constructor(ctx: InstanceContext) {
    this.#ctx = ctx;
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
    this.#table.add(type, device, fields);
    return device;
  }

  unbindDevice(tail: Tail): void {
    this.#table.remove(tail);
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
    throw new Error('NotImplemented: DriverKit.attach');
  }

  defineGroup(id: GroupId, group: GroupEntry): void {
    const problem = this.#groups.problem(id, group);
    if (problem !== undefined) this.#fatal(problem);
    this.#groups.define(id, group);
  }

  removeGroup(id: GroupId): void {
    this.#groups.remove(id);
    this.#table.ungroup(id);
  }

  #newFields(
    device: Tail,
    type: DeviceType<DeviceFields>,
    handlers: ReadonlyMap<string, AnyHandlers | undefined>,
  ): readonly NewField[] {
    return Object.entries(type.fields).flatMap(([key, field]) => {
      const tail = fieldTail(device, key);
      const given = handlers.get(key);
      if (given === undefined) {
        if ('optional' in field) return [];
        this.#fatal(`tail ${tail}: kind ${type.kind} needs a handler for ${key}`);
      }
      const slot = new FieldSlot(('optional' in field ? field.type : field).shape, given);
      if (!slot.fits()) this.#fatal(`tail ${tail}: a handler does not fit a ${slot.shape}`);
      // TODO(#211): deliver to subscribers; none can subscribe before attach() exists.
      const emit = (): void => undefined;
      return [{ key, handle: { tail, emit }, slot }];
    });
  }

  #slot(ep: BoundEndpoint<unknown, string>, operation: Operation): FieldSlot {
    const slot = this.#table.slot(ep);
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
