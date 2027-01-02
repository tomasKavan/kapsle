import type { LocalizedText } from '@kapsle/client';
import { resolveText } from '@kapsle/module-sdk';
import { inject } from 'vue';

import type { InspectorHost } from '../inspector-host.js';
import { INSPECTOR_KEY } from '../inspector-key.js';

/**
 * How a component of the kit shows its own words: in the language of the host, in `en` in the frame
 * of the Inspector, which is in no module. Call it in `setup`.
 */
export function useText(): (text: LocalizedText) => string {
  const host = inject<InspectorHost | undefined>(INSPECTOR_KEY, undefined);
  return (text) => host?.t(text) ?? resolveText(text, []);
}
