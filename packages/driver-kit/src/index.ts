/**
 * This package's own npm name.
 *
 * A placeholder so the package has a real export, a real declaration and a
 * resolvable entrypoint before any implementation lands. Delete it with the
 * first real export.
 */
export const packageName: string = '@kapsle/driver-kit';

export { createDriverKit } from './create-driver-kit.js';
export type { DeviceFields } from './device-fields.js';
export type { DeviceHandlers, FieldHandlers } from './device-handlers.js';
export { DomainRefusal } from './domain-refusal.js';
export type { DriverKit } from './driver-kit.js';
export { getReturnFields } from './get-return-fields.js';
export { RejectedPayload } from './rejected-payload.js';
export type { ReturnFields } from './return-fields.js';
export type { SensorReading, SensorScalar, SensorTemp } from './sensor-types.js';
export { SourceUnreachable } from './source-unreachable.js';
