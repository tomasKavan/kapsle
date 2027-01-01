import type { Issue, Value } from '@kapsle/module-sdk';

import type { ListedApp } from './plugin-list.js';

/**
 * Checks every instance (34-02-03 §10.1). The `path` of an issue starts at the instance.
 *
 * @param instances by id, as sent or stored, without `issues`
 * @param apps the apps in `plugins` of `plugins.json`, by id
 * @returns the issues by instance id; an instance that passes is not in it
 */
export const checkAppInstances: (
  instances: Readonly<Record<string, Value>>,
  apps: ReadonlyMap<string, ListedApp>,
) => ReadonlyMap<string, readonly Issue[]> = () => {
  throw new Error('NotImplemented: checkAppInstances');
};
