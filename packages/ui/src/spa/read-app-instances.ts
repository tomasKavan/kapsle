import type { Value } from '@kapsle/client';
import { z } from 'zod';

import type { AppInstance, AppInstances } from '../app-instance.js';
import { isMembers } from '../is-members.js';
import { checkedAs } from './checked-as.js';
import type { SpaLog } from './spa-log.js';
import { localizedText } from './value-formats.js';

const appInstance = checkedAs<AppInstance>(
  z.object({
    app: z.string(),
    label: localizedText,
    config: z.custom<Value>((value) => value !== undefined, 'missing'),
    issues: z.array(z.object({ message: localizedText })).optional(),
  }),
);

/**
 * The value of `$ext.inspector.shared.apps` (34-02-03 §10.1); `null` is no instances. A malformed
 * instance is logged and left out, so it does not take the others with it.
 *
 * @returns `undefined` when the whole value is malformed, which is logged too
 */
export function readAppInstances(value: Value, log: SpaLog): AppInstances | undefined {
  if (value === null) return {};
  if (!isMembers(value)) {
    log.warn('the app instances are not an object');
    return undefined;
  }
  const instances = new Map<string, AppInstance>();
  for (const [id, instance] of Object.entries(value)) {
    const parsed = appInstance.safeParse(instance);
    if (parsed.success) instances.set(id, parsed.data);
    else log.warn('a malformed app instance', { id, error: z.prettifyError(parsed.error) });
  }
  return Object.fromEntries(instances);
}
