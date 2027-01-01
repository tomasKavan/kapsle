import { _api, addIcon } from '@iconify/vue';

import { icons } from './icons.js';

/**
 * Gives {@link icons} to Iconify, which draws the icons of Nuxt UI. After this a name that is not in
 * the set stays empty: Iconify sends no request for it (basics/02 §8).
 */
export function registerIcons(): void {
  // the default module asks the servers of Iconify; this one has nothing to ask for
  _api.setAPIModule('', { prepare: () => [], send: () => undefined });

  for (const [name, drawing] of Object.entries(icons)) {
    addIcon(name, {
      width: 24,
      height: 24,
      body: `<g fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${drawing}</g>`,
    });
  }
}
