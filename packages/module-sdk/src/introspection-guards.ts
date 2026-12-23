import type { Value } from '@kapsle/client';

import type {
  DeviceRef,
  DriverKitChange,
  DriverKitIntrospection,
  FieldEntry,
} from './driver-kit-introspection.js';

// `Value & …`: an interface alone is not assignable to `Value`, so it can't be the predicate.

/** Shape only; every `DeviceRef.kind` is in `kinds` (09 §5). Never throws. */
export function isDriverKitIntrospection(body: Value): body is Value & DriverKitIntrospection {
  throw new Error('NotImplemented', { cause: body });
}

/** Shape only (09 §5). Never throws. */
export function isDriverKitChange(body: Value): body is Value & DriverKitChange {
  throw new Error('NotImplemented', { cause: body });
}

/** Shape only (09 §5). Never throws. */
export function isDeviceRef(value: Value): value is Value & DeviceRef {
  throw new Error('NotImplemented', { cause: value });
}

/** Shape only (09 §5). Never throws. */
export function isFieldEntry(value: Value): value is Value & FieldEntry {
  throw new Error('NotImplemented', { cause: value });
}
