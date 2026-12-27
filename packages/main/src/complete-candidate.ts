// The dynamic file a candidate asks for (03 §3.1, §4).
import { isDeepStrictEqual } from 'node:util';
import type {
  ConfigReading,
  DynamicFile,
  Entry,
  InstanceKey,
  Issue,
  PluginRegistry,
  Value,
} from '@kapsle/module-sdk';

import { isMapping, type Mapping } from './mapping.js';
import { restoreHidden } from './restore-hidden.js';
import type { Secret, Secrets } from './secrets.js';
import { storeSecrets } from './store-secrets.js';

export interface CompleteCandidateInput {
  readonly candidate: DynamicFile;
  /** The reading the candidate started from. */
  readonly reading: ConfigReading;
  /** The dynamic file as last read; `undefined` when it does not parse. */
  readonly file: Value | undefined;
  readonly registry: PluginRegistry;
}

export interface CompletedCandidate {
  /** `drivers:` and `apis:` of the file, with refs for the new secrets. */
  readonly drivers: Mapping;
  readonly apis: Mapping;
  /** The new ones only. */
  readonly secrets: Secrets;
  /** `sensitive-missing` for each `hidden` with no value. */
  readonly issues: readonly Issue[];
}

/**
 * An entry the candidate leaves as the reading shows it, and one the reading does not show as
 * dynamic, stay as the file has them: one a hand edit removed stays removed. A dynamic entry of the
 * reading that is absent is removed.
 */
export async function completeCandidate(
  input: CompleteCandidateInput,
): Promise<CompletedCandidate> {
  const { candidate, reading, file, registry } = input;
  const secrets: Record<string, Secret> = {};
  const issues: Issue[] = [];

  const complete = async (section: 'drivers' | 'apis'): Promise<Mapping> => {
    const held = file !== undefined && isMapping(file) ? file[section] : undefined;
    const written: Mapping = held !== undefined && isMapping(held) ? held : {};
    const sent: Readonly<Record<string, Entry>> = candidate[section];
    const shown = new Map(
      Object.entries(reading[section]).filter(([, view]) => view.source === 'dynamic'),
    );
    const entries = new Map<string, Value>(
      Object.entries(written).filter(([id]) => !shown.has(id) && !Object.hasOwn(sent, id)),
    );
    for (const [id, entry] of Object.entries(sent)) {
      const current = Object.hasOwn(written, id) ? written[id] : undefined;
      const view = shown.get(id);
      if (view !== undefined && file !== undefined && isDeepStrictEqual(entry, view.entry)) {
        // none: a hand edit removed it, and its reload was rejected, so the reading still shows it
        if (current !== undefined) entries.set(id, current);
        continue;
      }
      const key: InstanceKey = `${section}.${id}`;
      const restored = await restoreHidden({
        key,
        entry,
        ...(current !== undefined && isMapping(current) ? { current } : {}),
        registry,
      });
      issues.push(...restored.issues);
      const stored = await storeSecrets({ key, entry: restored.entry, registry });
      Object.assign(secrets, stored.secrets);
      entries.set(id, stored.entry);
    }
    return Object.fromEntries(entries);
  };

  const drivers = await complete('drivers');
  const apis = await complete('apis');
  return { drivers, apis, secrets, issues };
}
