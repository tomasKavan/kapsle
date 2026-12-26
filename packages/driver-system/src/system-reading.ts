import { driverKit, type DriverKit } from '@kapsle/driver-kit';
import { tail, type BoundEndpoint, type InstanceContext, type Tail } from '@kapsle/module-sdk';

import type { SystemDevice } from './system-devices.js';
import type { HostResult } from './system-host.js';

/** One bound reading and its latest value. A failed read leaves it unreachable (17 §2). */
export class SystemReading<T> {
  readonly #kit: DriverKit;
  readonly #ctx: InstanceContext;
  readonly #tail: Tail;
  readonly #handle: BoundEndpoint<T>;
  readonly #subscribe: boolean;
  #value: T | undefined;
  #failed = false;

  private constructor(kit: DriverKit, ctx: InstanceContext, at: Tail, type: SystemDevice<T>) {
    this.#kit = kit;
    this.#ctx = ctx;
    this.#tail = at;
    this.#subscribe = type.fields['@'].subscribe;
    const handle = kit.bindDevice(at, type, { '@': {} }).fields['@'];
    if (handle === undefined) throw new Error(`tail ${at}: the field @ is not bound`);
    this.#handle = handle;
    kit.onGet(handle, () => this.#current());
  }

  /** Binds the device of `kind` at the tail of the same name. */
  static async bind<T>(
    kit: DriverKit,
    ctx: InstanceContext,
    kind: string,
  ): Promise<SystemReading<T>> {
    const type = await kit.resolveDeviceKind<SystemDevice<T>>(kind);
    return new SystemReading(kit, ctx, tail(kind), type);
  }

  update(read: HostResult<T>): void {
    if (!read.ok) {
      // Logged once, not at every scan.
      if (!this.#failed) {
        this.#ctx.log.warn('a source cannot be read', { tail: this.#tail, detail: read.detail });
      }
      this.#failed = true;
      this.#value = undefined;
      this.#kit.setReachable([this.#tail], false);
      return;
    }
    this.#failed = false;
    this.#value = read.value;
    this.#kit.setReachable([this.#tail], true);
    if (this.#subscribe) this.#handle.emit(read.value);
  }

  #current(): T {
    if (this.#value === undefined) {
      throw new driverKit.SourceUnreachable(`the sources of ${this.#tail} cannot be read`);
    }
    return this.#value;
  }
}
