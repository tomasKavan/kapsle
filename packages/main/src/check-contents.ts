// Steps 3–5 of 02 §7 on what was read of the files.
import type { Issue, Logger, PluginRegistry } from '@kapsle/module-sdk';

import { checkInstances } from './check-instances.js';
import type { CheckedFiles } from './daemon-reload.js';
import { linkInstances } from './link-instances.js';
import type { MainConfig } from './main-config.js';
import type { MergedConfig } from './merge-config.js';
import type { ConfigContents } from './read-config.js';
import { readSecrets } from './read-secrets.js';
import type { Secrets } from './secrets.js';
import { secretsPath } from './state-files.js';

export type CheckedConfig =
  | ({ readonly ok: true } & CheckedFiles)
  | { readonly ok: false; readonly issues: readonly Issue[] };

export interface CheckContentsInput {
  readonly contents: ConfigContents;
  /** `mergeConfig(contents)`. */
  readonly merged: Extract<MergedConfig, { ok: true }>;
  readonly registry: PluginRegistry;
  readonly log: Logger;
  readonly secrets: Secrets;
  /** Runs after step 4. */
  readonly onChecked?: (main: MainConfig) => Promise<void>;
}

/** `ok: false` holds all issues of the step that failed. Rejects when `onChecked` does. */
export async function checkContents(input: CheckContentsInput): Promise<CheckedConfig> {
  const { contents, merged, registry, log, secrets, onChecked } = input;
  const checked = await checkInstances({ config: merged, registry, log, secrets });
  if (!checked.ok) return { ok: false, issues: checked.issues };
  await onChecked?.(merged.main);

  const linked = linkInstances(checked);
  if (!linked.ok) return { ok: false, issues: linked.issues };
  const { staticContent, dynamic } = contents;
  return {
    ok: true,
    main: merged.main,
    drivers: linked.drivers,
    apis: linked.apis,
    issues: linked.issues,
    revision: merged.revision,
    staticContent,
    dynamic: dynamic.state === 'read' ? dynamic.content : undefined,
  };
}

/** A secrets file that does not parse gives no values: its refs are `sensitive-missing`. */
export async function storedSecrets(stateDir: string, log: Logger): Promise<Secrets> {
  const path = secretsPath(stateDir);
  const read = await readSecrets(path);
  if (read.ok) return read.secrets;
  log.error('the secrets file cannot be read', undefined, { path });
  return {};
}
