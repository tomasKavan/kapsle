import type { ModuleDescriptor, Plugin } from '@kapsle/module-sdk';

import type { OnboardConfig } from './onboard-config.js';
import type { OnboardDeps } from './onboard-deps.js';
import type { OnboardKit } from './onboard-kit.js';

/** The `onboard` driver (14) over the given transport. */
export function createOnboardPlugin(
  deps: OnboardDeps = {},
): Plugin<ModuleDescriptor<OnboardConfig>, OnboardKit> {
  return () => {
    throw new Error(`NotImplemented: createOnboardPlugin(${Object.keys(deps).join()})`);
  };
}

/** The plugin of the manifest: the transport of the kit. */
export const onboardPlugin: Plugin<
  ModuleDescriptor<OnboardConfig>,
  OnboardKit
> = createOnboardPlugin();
