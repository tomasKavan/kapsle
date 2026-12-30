import { issueMessage } from '@kapsle/module-sdk';
import type { InstanceKey, Issue, PluginRegistry, Value, ValueSchema } from '@kapsle/module-sdk';

import { mapDescribed } from './map-described.js';
import { isMapping, type Mapping } from './mapping.js';
import { isSecretRef } from './secret-ref.js';
import type { Secrets } from './secrets.js';
import { splitKey } from './split-key.js';

/**
 * `body` with the stored value in place of each ref in a `sensitive` member (02 §7 step 4). A ref
 * without a value owned by `key` stays and is `sensitive-missing` (03 §4).
 */
export async function resolveSecrets(
  key: InstanceKey,
  schema: ValueSchema,
  body: Mapping,
  secrets: Secrets,
  registry: PluginRegistry,
): Promise<{ readonly body: Mapping; readonly issues: readonly Issue[] }> {
  const issues: Issue[] = [];
  const resolved = await mapDescribed(schema, body, splitKey(key), registry, {
    secret: (value: Value, path) => {
      if (!isSecretRef(value)) return value;
      const stored = Object.hasOwn(secrets, value.$secret) ? secrets[value.$secret] : undefined;
      if (stored?.owner === key) return stored.value;
      const code = 'sensitive-missing';
      issues.push({ path, code, message: issueMessage({ code }) });
      return value;
    },
    undescribed: (value) => value,
  });
  return { body: isMapping(resolved) ? resolved : body, issues };
}
