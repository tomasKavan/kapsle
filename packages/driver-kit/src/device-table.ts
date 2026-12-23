import {
  extendTail,
  type BoundDevice,
  type BoundEndpoint,
  type DeviceType,
  type GroupId,
  type Tail,
} from '@kapsle/module-sdk';

import type { DeviceFields } from './device-fields.js';
import type { FieldSlot } from './field-slot.js';

/** A field about to be bound. */
export interface NewField {
  readonly key: string;
  readonly handle: BoundEndpoint<unknown>;
  readonly slot: FieldSlot;
}

interface Entry {
  readonly type: DeviceType<DeviceFields>;
  device: BoundDevice;
}

/** `'@'` is the device's own tail (09 §3.4). */
export function fieldTail(device: Tail, key: string): Tail {
  return key === '@' ? device : extendTail(device, key);
}

/** The bound devices and fields of one driver instance (09 §3.6). */
export class DeviceTable {
  readonly #entries = new Map<Tail, Entry>();
  readonly #slots = new Map<BoundEndpoint<unknown, string>, FieldSlot>();
  // Kept over unbind: one kind is one object for the life of the process.
  readonly #kinds = new Map<string, DeviceType<DeviceFields>>();

  /** Why a device of `type` may not be bound at these tails. */
  problem(
    at: Tail,
    type: DeviceType<DeviceFields>,
    fieldTails: readonly Tail[],
  ): string | undefined {
    const tails = [at, ...fieldTails];
    const wild = tails.find((each) => each.split('.').includes('*'));
    if (wild !== undefined) return `tail ${wild}: a \`*\` segment`;
    const taken = new Set<Tail>(this.#entries.keys());
    for (const handle of this.#slots.keys()) taken.add(handle.tail);
    const duplicate = tails.find((each) => taken.has(each));
    if (duplicate !== undefined) return `tail ${duplicate}: already bound`;
    const owner = [...this.#entries].find(
      ([device, entry]) =>
        at.startsWith(`${device}.`) &&
        !Object.keys(entry.type.fields).some((key) => fieldTail(device, key) === at),
    );
    if (owner !== undefined) return `tail ${at}: inside device ${owner[0]}, not a field of it`;
    const known = this.#kinds.get(type.kind);
    if (known !== undefined && known !== type) {
      return `tail ${at}: kind ${type.kind} is bound with another DeviceType object`;
    }
    return undefined;
  }

  add(type: DeviceType<DeviceFields>, device: BoundDevice, fields: readonly NewField[]): void {
    this.#kinds.set(type.kind, type);
    this.#entries.set(device.tail, { type, device });
    for (const { handle, slot } of fields) this.#slots.set(handle, slot);
  }

  remove(at: Tail): void {
    const entry = this.#entries.get(at);
    if (entry === undefined) return;
    for (const handle of Object.values(entry.device.fields)) {
      if (handle !== undefined) this.#slots.delete(handle);
    }
    this.#entries.delete(at);
  }

  get(at: Tail): BoundDevice | undefined {
    return this.#entries.get(at)?.device;
  }

  list(): readonly BoundDevice[] {
    return [...this.#entries.values()].map((entry) => entry.device);
  }

  slot(handle: BoundEndpoint<unknown, string>): FieldSlot | undefined {
    return this.#slots.get(handle);
  }

  ungroup(group: GroupId): void {
    for (const entry of this.#entries.values()) {
      if (entry.device.group !== group) continue;
      const ungrouped: { -readonly [K in keyof BoundDevice]: BoundDevice[K] } = { ...entry.device };
      delete ungrouped.group;
      entry.device = ungrouped;
    }
  }
}
