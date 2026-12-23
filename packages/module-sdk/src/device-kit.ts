import type { device, optional } from './device.js';
import type { channel, method, reading } from './endpoint-types.js';
import type { polled } from './polled.js';

/** The owner kit of the `device` kind: the endpoint builders (09 §3.3, §3.4). */
export interface DeviceKit {
  readonly device: typeof device;
  readonly reading: typeof reading;
  readonly channel: typeof channel;
  readonly method: typeof method;
  readonly optional: typeof optional;
  readonly polled: typeof polled;
}
