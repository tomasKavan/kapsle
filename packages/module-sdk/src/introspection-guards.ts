import { checkValue, type PrimitiveFormat, type Value } from '@kapsle/client';
import { z } from 'zod';

import type {
  DeviceRef,
  DriverKitChange,
  DriverKitIntrospection,
  FieldEntry,
} from './driver-kit-introspection.js';

const ofFormat = (format: PrimitiveFormat) =>
  z
    .custom<Value>()
    .refine((value) => checkValue({ type: 'primitive', format }, value).length === 0);

// Not `z.record`: it skips a `__proto__` key, which would then go unchecked.
const recordOf = (entry: z.ZodType) =>
  z
    .custom<Value>()
    .refine(
      (value) =>
        typeof value === 'object' &&
        value !== null &&
        !Array.isArray(value) &&
        Object.values(value).every((member) => entry.safeParse(member).success),
    );

const privilege = z.enum(['view', 'operate', 'manage', 'administer']);

const fieldEntry = z.object({
  shape: z.enum(['reading', 'channel', 'method']),
  subscribe: z.boolean(),
  effect: z.enum(['none', 'mutates']).optional(),
  schema: ofFormat('schema'),
  setSchema: ofFormat('schema').optional(),
  argsSchema: ofFormat('schema').optional(),
  access: z
    .object({
      read: privilege.optional(),
      write: privilege.optional(),
      call: privilege.optional(),
      proof: z.literal(true).optional(),
      inClients: z.enum(['allowed', 'forbidden']).optional(),
    })
    .optional(),
});

const kinds = recordOf(z.object({ fields: recordOf(fieldEntry) }));

const deviceRef = z.object({
  tail: z.string(),
  kind: z.string(),
  label: z.string().optional(),
  group: z.string().optional(),
  unbound: z.array(z.string()).optional(),
});

const groupEntry = z.object({
  label: ofFormat('text'),
  parent: z.string().optional(),
  order: z.number().optional(),
});

const generation = z.object({ epoch: z.string(), n: z.number() });

const introspection = z.object({
  driverId: z.string(),
  driverTypeName: z.string(),
  type: z.literal('driver-kit'),
  form: z.literal('full'),
  generation,
  kinds,
  devices: z.array(deviceRef),
  groups: recordOf(groupEntry).optional(),
});

const change = z.object({
  driverId: z.string(),
  type: z.literal('driver-kit'),
  form: z.literal('change'),
  from: generation,
  to: generation,
  devices: recordOf(deviceRef.nullable()),
  kinds: kinds.optional(),
  groups: recordOf(groupEntry.nullable()).optional(),
});

// `Value & …`: an interface alone is not assignable to `Value`, so it can't be the predicate.

/** Shape only; every `DeviceRef.kind` is in `kinds` (09 §5). Never throws. */
export function isDriverKitIntrospection(body: Value): body is Value & DriverKitIntrospection {
  const parsed = introspection.safeParse(body);
  if (!parsed.success) return false;
  const known = parsed.data.kinds;
  return (
    typeof known === 'object' &&
    known !== null &&
    parsed.data.devices.every((ref) => Object.hasOwn(known, ref.kind))
  );
}

/** Shape only (09 §5). Never throws. */
export function isDriverKitChange(body: Value): body is Value & DriverKitChange {
  return change.safeParse(body).success;
}

/** Shape only (09 §5). Never throws. */
export function isDeviceRef(value: Value): value is Value & DeviceRef {
  return deviceRef.safeParse(value).success;
}

/** Shape only (09 §5). Never throws. */
export function isFieldEntry(value: Value): value is Value & FieldEntry {
  return fieldEntry.safeParse(value).success;
}
