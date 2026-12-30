import {
  address,
  covers,
  deadlineFrom,
  driverId,
  extendTail,
  followIntrospection,
  getMany,
  isDeviceRef,
  isDriverKitChange,
  isDriverKitIntrospection,
  isFieldEntry,
  matchesDeviceType,
  millis,
  parseAddress,
  remaining,
  reservedTails,
  scheduleRepeating,
  signalFor,
  tail,
  watchDevice,
  type InstanceContext,
} from '@kapsle/module-sdk';

import { createDriverKit } from './create-driver-kit.js';
import { DomainRefusal } from './domain-refusal.js';
import type { DriverKit } from './driver-kit.js';
import { getReturnFields } from './get-return-fields.js';
import { RejectedPayload } from './rejected-payload.js';
import { SourceTimeout } from './source-timeout.js';
import { SourceUnreachable } from './source-unreachable.js';

/** The `driverKit` namespace of the driver kit: all a plugin calls or throws (09 §2). */
export interface DriverKitLib {
  create(ctx: InstanceContext): DriverKit;

  // errors a handler throws (09 §3.6)
  readonly RejectedPayload: typeof RejectedPayload;
  readonly SourceUnreachable: typeof SourceUnreachable;
  readonly SourceTimeout: typeof SourceTimeout;
  readonly DomainRefusal: typeof DomainRefusal;

  readonly getReturnFields: typeof getReturnFields;

  // another driver's introspection (09 §5, §6)
  readonly isDriverKitIntrospection: typeof isDriverKitIntrospection;
  readonly isDriverKitChange: typeof isDriverKitChange;
  readonly isDeviceRef: typeof isDeviceRef;
  readonly isFieldEntry: typeof isFieldEntry;
  readonly matchesDeviceType: typeof matchesDeviceType;
  readonly followIntrospection: typeof followIntrospection;
  readonly watchDevice: typeof watchDevice;

  // addresses (05 §2, §7)
  readonly driverId: typeof driverId;
  readonly tail: typeof tail;
  readonly extendTail: typeof extendTail;
  readonly address: typeof address;
  readonly parseAddress: typeof parseAddress;
  readonly covers: typeof covers;
  readonly reservedTails: typeof reservedTails;

  // time (07) and messaging (05)
  readonly millis: typeof millis;
  readonly deadlineFrom: typeof deadlineFrom;
  readonly remaining: typeof remaining;
  readonly signalFor: typeof signalFor;
  readonly scheduleRepeating: typeof scheduleRepeating;
  readonly getMany: typeof getMany;
}

export const driverKit: DriverKitLib = Object.freeze({
  create: createDriverKit,
  RejectedPayload,
  SourceUnreachable,
  SourceTimeout,
  DomainRefusal,
  getReturnFields,
  isDriverKitIntrospection,
  isDriverKitChange,
  isDeviceRef,
  isFieldEntry,
  matchesDeviceType,
  followIntrospection,
  watchDevice,
  driverId,
  tail,
  extendTail,
  address,
  parseAddress,
  covers,
  reservedTails,
  millis,
  deadlineFrom,
  remaining,
  signalFor,
  scheduleRepeating,
  getMany,
});
