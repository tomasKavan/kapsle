import { inject, onScopeDispose, readonly, shallowRef, type Ref } from 'vue';

import type { InspectorHost } from '../inspector-host.js';
import { INSPECTOR_KEY } from '../inspector-key.js';

/**
 * Whether the connection to the node is open; without it every control is disabled (34 §3). Always
 * `true` in the frame of the Inspector, which is in no module. Call it in `setup`.
 */
export function useIsLive(): Readonly<Ref<boolean>> {
  const client = inject<InspectorHost | undefined>(INSPECTOR_KEY, undefined)?.client;
  const isLive = shallowRef(client === undefined || client.state === 'open');
  if (client !== undefined) {
    onScopeDispose(
      client.onState((state) => {
        isLive.value = state === 'open';
      }),
    );
  }
  return readonly(isLive);
}
