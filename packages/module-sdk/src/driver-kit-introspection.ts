import type { ValueSchema } from '@kapsle/client';

import type { Tail } from './address.js';
import type { Privilege } from './endpoint-types.js';
import type { GroupEntry, GroupId } from './group.js';
import type { IntrospectionBase, IntrospectionChangeBase } from './introspection.js';

/** The full `$introspect` answer of a driver built on driver-kit (09 §4). */
export interface DriverKitIntrospection extends IntrospectionBase {
  readonly type: 'driver-kit';
  /** One entry per kind with at least one bound device. */
  readonly kinds: Readonly<Record<string, KindEntry>>;
  readonly devices: readonly DeviceRef[];
  /** Absent when the driver defines none. */
  readonly groups?: Readonly<Record<GroupId, GroupEntry>>;
}

/** A change of a driver-kit table (09 §4). */
export interface DriverKitChange extends IntrospectionChangeBase {
  readonly type: 'driver-kit';
  /** `null`: unbound. */
  readonly devices: Readonly<Record<Tail, DeviceRef | null>>;
  /** Only kinds first bound after `from`. */
  readonly kinds?: Readonly<Record<string, KindEntry>>;
  /** Groups defined, changed or, as `null`, removed after `from`. */
  readonly groups?: Readonly<Record<GroupId, GroupEntry | null>>;
}

/** The schema of one kind, written once for all its devices (09 §4). */
export interface KindEntry {
  /** Every field the `DeviceType` declares, `optional()` ones included. */
  readonly fields: Readonly<Record<string, FieldEntry>>;
}

/** One bound tail (09 §4). */
export interface DeviceRef {
  readonly tail: Tail;
  /** Key into `kinds`. */
  readonly kind: string;
  readonly label?: string;
  readonly group?: GroupId;
  /** `optional()` fields this device left unbound. */
  readonly unbound?: readonly string[];
}

/** An `EndpointType` as data: everything but its codecs (09 §4). */
export interface FieldEntry {
  readonly shape: 'reading' | 'channel' | 'method';
  readonly subscribe: boolean;
  /** Method only. */
  readonly effect?: 'none' | 'mutates';
  /** For a method, the schema of its result. */
  readonly schema: ValueSchema;
  /** Channel only. */
  readonly setSchema?: ValueSchema;
  /** Method only. */
  readonly argsSchema?: ValueSchema;
  /** The marks as the type declares them; absent: every default (09 §3.2). */
  readonly access?: {
    readonly read?: Privilege;
    readonly write?: Privilege;
    readonly call?: Privilege;
    readonly proof?: true;
    readonly inClients?: 'allowed' | 'forbidden';
  };
}
