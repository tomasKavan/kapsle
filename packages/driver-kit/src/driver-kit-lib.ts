import type {
  address,
  covers,
  deadlineFrom,
  driverId,
  extendTail,
  followIntrospection,
  getMany,
  InstanceContext,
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
} from '@kapsle/module-sdk';

import type { DomainRefusal } from './domain-refusal.js';
import type { DriverKit } from './driver-kit.js';
import type { getReturnFields } from './get-return-fields.js';
import type { RejectedPayload } from './rejected-payload.js';
import type { SourceUnreachable } from './source-unreachable.js';

/** The `driverKit` namespace of the driver kit: all a plugin calls or throws (09 §2). */
export interface DriverKitLib {
  create(ctx: InstanceContext): DriverKit;

  // errors a handler throws (09 §3.6)
  readonly RejectedPayload: typeof RejectedPayload;
  readonly SourceUnreachable: typeof SourceUnreachable;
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

function notImplemented(member: keyof DriverKitLib): never {
  throw new Error(`NotImplemented: driverKit.${member}`);
}

export const driverKit: DriverKitLib = Object.freeze({
  get create() {
    return notImplemented('create');
  },
  get RejectedPayload() {
    return notImplemented('RejectedPayload');
  },
  get SourceUnreachable() {
    return notImplemented('SourceUnreachable');
  },
  get DomainRefusal() {
    return notImplemented('DomainRefusal');
  },
  get getReturnFields() {
    return notImplemented('getReturnFields');
  },
  get isDriverKitIntrospection() {
    return notImplemented('isDriverKitIntrospection');
  },
  get isDriverKitChange() {
    return notImplemented('isDriverKitChange');
  },
  get isDeviceRef() {
    return notImplemented('isDeviceRef');
  },
  get isFieldEntry() {
    return notImplemented('isFieldEntry');
  },
  get matchesDeviceType() {
    return notImplemented('matchesDeviceType');
  },
  get followIntrospection() {
    return notImplemented('followIntrospection');
  },
  get watchDevice() {
    return notImplemented('watchDevice');
  },
  get driverId() {
    return notImplemented('driverId');
  },
  get tail() {
    return notImplemented('tail');
  },
  get extendTail() {
    return notImplemented('extendTail');
  },
  get address() {
    return notImplemented('address');
  },
  get parseAddress() {
    return notImplemented('parseAddress');
  },
  get covers() {
    return notImplemented('covers');
  },
  get reservedTails() {
    return notImplemented('reservedTails');
  },
  get millis() {
    return notImplemented('millis');
  },
  get deadlineFrom() {
    return notImplemented('deadlineFrom');
  },
  get remaining() {
    return notImplemented('remaining');
  },
  get signalFor() {
    return notImplemented('signalFor');
  },
  get scheduleRepeating() {
    return notImplemented('scheduleRepeating');
  },
  get getMany() {
    return notImplemented('getMany');
  },
});
