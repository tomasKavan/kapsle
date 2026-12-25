import { randomUUID } from 'node:crypto';

import type { Value } from '@kapsle/client';
import {
  reservedTails,
  Values,
  type EndpointType,
  type Generation,
  type GroupEntry,
  type InstanceContext,
  type Request,
  type Tail,
} from '@kapsle/module-sdk';

import { ChangeLog, type TableChange } from './change-log.js';
import type { DeviceTable } from './device-table.js';
import type { Groups } from './groups.js';
import { RejectedPayload } from './rejected-payload.js';

const generation = Values.struct({ epoch: Values.string(), n: Values.uint32() });
// A schema and a text are wire values already; their codecs type them as such.
const schema = Values.schema().codec;
const text = Values.text().codec;

/** `$introspect` of one driver instance (09 §3.10, §4). */
export class Introspection {
  readonly #log = new ChangeLog(randomUUID());

  constructor(
    readonly ctx: InstanceContext,
    readonly table: DeviceTable,
    readonly groups: Groups,
  ) {}

  /** Logs a change of the table and, when `emit`, emits it as a `DriverKitChange`. */
  changed(change: TableChange, emit: boolean): void {
    const from = this.#log.generation;
    this.#log.record(change);
    if (emit) this.ctx.messaging.emit(reservedTails.introspect, this.#change(from, change));
  }

  /**
   * A `DriverKitChange` when the log covers `options.since`, else a `DriverKitIntrospection`.
   *
   * @throws RejectedPayload when `options.since` is no `Generation`
   */
  answer(req: Request): Value {
    const given = req.options?.['since'];
    if (given === undefined) return this.#full();
    if (!generation.codec.validate(given)) {
      throw new RejectedPayload('options.since is no Generation');
    }
    const since = generation.codec.decode(given);
    const change = this.#log.since(since);
    return change === undefined ? this.#full() : this.#change(since, change);
  }

  #full(): Value {
    const devices = this.table.list();
    const groups = this.groups.all();
    return {
      driverId: this.ctx.id,
      driverTypeName: this.ctx.type,
      type: 'driver-kit',
      form: 'full',
      generation: { ...this.#log.generation },
      kinds: this.#kinds(devices.map((device) => device.kind)),
      devices: devices.map((device) => this.#deviceRef(device.tail)),
      ...(groups.length === 0
        ? {}
        : { groups: Object.fromEntries(groups.map(([id, group]) => [id, groupEntry(group)])) }),
    };
  }

  /** What `change` touched, as it is now. */
  #change(from: Generation, { tails, groups, kinds }: TableChange): Value {
    const entries = groups.map((id) => {
      const group = this.groups.get(id);
      return [id, group === undefined ? null : groupEntry(group)] as const;
    });
    return {
      driverId: this.ctx.id,
      type: 'driver-kit',
      form: 'change',
      from: { ...from },
      to: { ...this.#log.generation },
      devices: Object.fromEntries(tails.map((at) => [at, this.#deviceRef(at)])),
      ...(kinds.length === 0 ? {} : { kinds: this.#kinds(kinds) }),
      ...(entries.length === 0 ? {} : { groups: Object.fromEntries(entries) }),
    };
  }

  /** The `KindEntry` of each of `names`. */
  #kinds(names: readonly string[]): Value {
    return Object.fromEntries(
      [...new Set(names)].map((name) => {
        const fields = Object.entries(this.table.kind(name)?.fields ?? {}).map(
          ([key, field]) => [key, fieldEntry('optional' in field ? field.type : field)] as const,
        );
        return [name, { fields: Object.fromEntries(fields) }];
      }),
    );
  }

  /** The `DeviceRef` of the device at `at`; `null` when none is bound there. */
  #deviceRef(at: Tail): Value {
    const device = this.table.get(at);
    if (device === undefined) return null;
    const { tail, kind, label, group } = device;
    const bound = this.table.fieldsOf(at);
    const declared = Object.keys(this.table.kind(kind)?.fields ?? {});
    const unbound = declared.filter((key) => bound?.has(key) !== true);
    return {
      tail,
      kind,
      ...(label === undefined ? {} : { label }),
      ...(group === undefined ? {} : { group }),
      ...(unbound.length === 0 ? {} : { unbound }),
    };
  }
}

function groupEntry({ label, parent, order }: GroupEntry): Value {
  return {
    label: text.encode(label),
    ...(parent === undefined ? {} : { parent }),
    ...(order === undefined ? {} : { order }),
  };
}

/** An `EndpointType` as data: everything but its codecs (09 §4). */
function fieldEntry(type: EndpointType<unknown, unknown, string>): Value {
  const { shape, access } = type;
  // A method has no value to follow.
  const subscribe = type.shape !== 'method' && type.subscribe;
  const common = { shape, subscribe, ...(access === undefined ? {} : { access: { ...access } }) };
  switch (type.shape) {
    case 'reading':
      return { ...common, schema: schema.encode(type.schema) };
    case 'channel':
      return {
        ...common,
        schema: schema.encode(type.schema),
        ...(type.setSchema === undefined ? {} : { setSchema: schema.encode(type.setSchema) }),
      };
    case 'method':
      return {
        ...common,
        effect: type.effect,
        schema: schema.encode(type.resultSchema),
        ...(type.argsSchema === undefined ? {} : { argsSchema: schema.encode(type.argsSchema) }),
      };
  }
}
