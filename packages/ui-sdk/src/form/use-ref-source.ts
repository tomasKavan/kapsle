import type { KapsleClient } from '@kapsle/client';
import type { DriverId } from '@kapsle/module-sdk';
import { computed, inject, type ComputedRef } from 'vue';

import type { InspectorHost } from '../inspector-host.js';
import { INSPECTOR_KEY } from '../inspector-key.js';
import { createRefSource, type RefSource } from './ref-source.js';

/** Stands in where there is no session. It is never called: no driver is asked there. */
const NO_CLIENT: Pick<KapsleClient, 'call'> = {
  call: () => Promise.reject(new Error('no module of the Inspector around the form')),
};

/**
 * The choices of the refs of a form, from the driver it is for. In the frame of the Inspector, which
 * is in no module, each answer fails. Call it in `setup`.
 */
export function useRefSource(driverId: () => DriverId | undefined): ComputedRef<RefSource> {
  const client = inject<InspectorHost | undefined>(INSPECTOR_KEY, undefined)?.client;
  return computed(() =>
    client === undefined
      ? createRefSource(NO_CLIENT, undefined)
      : createRefSource(client, driverId()),
  );
}
