import {
  covers,
  extendTail,
  type BoundDevice,
  type BoundEndpoint,
  type DeviceType,
  type EndpointType,
  type GroupId,
  type Tail,
} from '@kapsle/module-sdk';

import type { DeviceFields } from './device-fields.js';
import type { FieldSlot } from './field-slot.js';

/** A bound field with what types and answers it. */
export interface Field {
  readonly key: string;
  /** The tail of its device. */
  readonly device: Tail;
  readonly type: EndpointType<unknown, unknown, string>;
  readonly handle: BoundEndpoint<unknown>;
  readonly slot: FieldSlot;
}

interface Entry {
  readonly type: DeviceType<DeviceFields>;
  /** The bound fields by their key. */
  readonly fields: ReadonlyMap<string, Field>;
  device: BoundDevice;
}

/** `'@'` is the device's own tail (09 §3.4). */
export function fieldTail(device: Tail, key: string): Tail {
  return key === '@' ? device : extendTail(device, key);
}

/** The bound devices and fields of one driver instance (09 §3.6). */
export class DeviceTable {
  readonly #entries = new Map<Tail, Entry>();
  readonly #fields = new Map<Tail, Field>();
  /** The tails of the devices the driver can't reach (09 §3.15). */
  readonly #unreachable = new Set<Tail>();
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
    const taken = new Set<Tail>([...this.#entries.keys(), ...this.#fields.keys()]);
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

  /** Whether this is the first device of its kind ever bound. */
  add(type: DeviceType<DeviceFields>, device: BoundDevice, fields: readonly Field[]): boolean {
    const first = !this.#kinds.has(type.kind);
    this.#kinds.set(type.kind, type);
    const byKey = new Map(fields.map((field) => [field.key, field]));
    this.#entries.set(device.tail, { type, device, fields: byKey });
    for (const field of fields) this.#fields.set(field.handle.tail, field);
    return first;
  }

  /** Whether the list of unreachable devices changed with it. */
  remove(at: Tail): boolean {
    const entry = this.#entries.get(at);
    if (entry === undefined) return false;
    for (const { handle } of entry.fields.values()) this.#fields.delete(handle.tail);
    this.#entries.delete(at);
    return this.#unreachable.delete(at);
  }

  /** The devices of `tails` that changed; a tail that is no bound device is ignored. */
  setReachable(tails: readonly Tail[], reachable: boolean): readonly Tail[] {
    return tails.filter((at) => {
      if (!this.#entries.has(at) || this.#unreachable.has(at) !== reachable) return false;
      if (reachable) this.#unreachable.delete(at);
      else this.#unreachable.add(at);
      return true;
    });
  }

  unreachable(): readonly Tail[] {
    return [...this.#unreachable];
  }

  /** A channel of an unreachable device has no current value to give (09 §3.15). */
  silenced({ type, device }: Field): boolean {
    return type.shape === 'channel' && this.#unreachable.has(device);
  }

  get(at: Tail): BoundDevice | undefined {
    return this.#entries.get(at)?.device;
  }

  list(): readonly BoundDevice[] {
    return [...this.#entries.values()].map((entry) => entry.device);
  }

  /** The `DeviceType` of a kind that was ever bound. */
  kind(name: string): DeviceType<DeviceFields> | undefined {
    return this.#kinds.get(name);
  }

  /** The bound fields of the device at `at`, by their key. */
  fieldsOf(at: Tail): ReadonlyMap<string, Field> | undefined {
    return this.#entries.get(at)?.fields;
  }

  field(at: Tail): Field | undefined {
    return this.#fields.get(at);
  }

  /** `undefined` once the handle's device is unbound, also when the tail is bound again. */
  fieldOf(handle: BoundEndpoint<unknown, string>): Field | undefined {
    const field = this.#fields.get(handle.tail);
    return field?.handle === handle ? field : undefined;
  }

  /** The subscribeable tails `pattern` covers; a literal that covers none is itself (09 §7). */
  expand(pattern: Tail): readonly Tail[] {
    const found = [...this.#fields.values()]
      .filter(({ type }) => type.shape !== 'method' && type.subscribe)
      .map(({ handle }) => handle.tail)
      .filter((each) => covers(pattern, each));
    if (found.length > 0 || pattern.split('.').includes('*')) return found;
    return [pattern];
  }

  /** @returns the tails of the devices that were in `group` */
  ungroup(group: GroupId): readonly Tail[] {
    const tails: Tail[] = [];
    for (const entry of this.#entries.values()) {
      if (entry.device.group !== group) continue;
      const ungrouped: { -readonly [K in keyof BoundDevice]: BoundDevice[K] } = { ...entry.device };
      delete ungrouped.group;
      entry.device = ungrouped;
      tails.push(ungrouped.tail);
    }
    return tails;
  }
}
