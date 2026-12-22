import type { DriverId } from './driver-id.js';

/** A version of a driver's endpoint table (05 §6). */
export type Generation = {
  /** Random, made when the driver's process starts. */
  readonly epoch: string;
  /** Counts table changes within one epoch. */
  readonly n: number;
};

/** The root of every full `$introspect` answer. `type` owns the rest of the payload. */
export interface IntrospectionBase {
  readonly driverId: DriverId;
  /** The instance's `type`: the driver plugin's id. */
  readonly driverTypeName: string;
  readonly type: string;
  readonly form: 'full';
  readonly generation: Generation;
}

/** The root of every `$introspect` answer that holds a change only. */
export interface IntrospectionChangeBase {
  readonly driverId: DriverId;
  readonly type: string;
  readonly form: 'change';
  /** The generation this change applies on top of. */
  readonly from: Generation;
  readonly to: Generation;
}

/** What `$introspect` answers. */
export type IntrospectAnswer = IntrospectionBase | IntrospectionChangeBase;
