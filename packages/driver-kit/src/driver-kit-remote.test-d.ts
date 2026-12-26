import {
  createKit,
  type Address,
  type RemoteDevice,
  type RemoteEndpoint,
} from '@kapsle/module-sdk';
import { describe, expectTypeOf, it } from 'vitest';

import type { DriverKit } from './index.js';

const { device, reading, channel, Values } = createKit('device');
const boiler = device('boiler', {
  '@': reading(Values.bool()),
  since: channel(Values.timestamp(), { set: Values.uint64() }),
});

// Typecheck only: nothing here runs.
declare const kit: DriverKit;
declare const at: Address;

describe('kit.remote, kit.remoteDevice: types', () => {
  it('[09 §3.11] the results are RemoteEndpoint<E> and RemoteDevice<F>', () => {
    const since = () => kit.remote(at, boiler.fields.since);
    const far = () => kit.remoteDevice(at, boiler);

    expectTypeOf(since).returns.toEqualTypeOf<RemoteEndpoint<typeof boiler.fields.since>>();
    expectTypeOf(far).returns.toEqualTypeOf<RemoteDevice<typeof boiler.fields>>();
  });
});
