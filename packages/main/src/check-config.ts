import { join } from 'node:path';
import { createPluginRegistry } from '@kapsle/module-sdk';
import type { Issue, Logger } from '@kapsle/module-sdk';

import { assembleGeneration, type AssemblePluginsInput } from './assemble-plugins.js';
import { checkBuiltins } from './check-builtins.js';
import { checkGeneration } from './check-generation.js';
import { checkInstances } from './check-instances.js';
import { hostKits } from './host-kits.js';
import { linkInstances } from './link-instances.js';
import { mergeConfig } from './merge-config.js';
import { readConfig, type ConfigFiles } from './read-config.js';
import { readSecrets } from './read-secrets.js';
import { secretsPath } from './state-files.js';

/** What `config check` works on. */
export interface CheckConfigInput extends AssemblePluginsInput {
  readonly files: ConfigFiles;
  /** Gets the resource warnings (02 §9). */
  readonly log: Logger;
}

/**
 * Runs 02 §7 steps 1–5 read-only and returns their issues, of both files; empty when the config
 * passes. Plugins come from `next` when it is staged and would be accepted, else from `current`
 * (basics/01 §3.4). Nothing is promoted, written or spawned.
 *
 * Rejects when a built-in package has a problem (04 §7).
 */
export async function checkConfig(input: CheckConfigInput): Promise<readonly Issue[]> {
  const { files, log, stateDir } = input;
  // without a `next` that startup would accept, it starts with `current` (04 §9.2)
  const next = await checkGeneration(join(stateDir, 'plugins', 'next'));
  const assembly = await assembleGeneration(input, next.ok ? 'next' : 'current');
  const withAssembly = (issues: readonly Issue[]) => Object.freeze([...assembly.issues, ...issues]);

  const read = await readConfig(files);
  if (!read.ok) return withAssembly(read.issues);
  const config = mergeConfig(read.contents);
  if (!config.ok) return withAssembly(config.issues);
  const registry = createPluginRegistry(assembly.manifest, hostKits);
  // one that does not parse gives no values: its refs are `sensitive-missing`
  const stored =
    read.contents.dynamic.state === 'off' ? undefined : await readSecrets(secretsPath(stateDir));
  const secrets = stored?.ok === true ? stored.secrets : {};
  const checked = await checkInstances({ config, registry, log, secrets });
  if (!checked.ok) return withAssembly(checked.issues);
  const { issues } = linkInstances(checked);
  // the `main` driver has no config, so only `bootstrap` can add an issue
  const { bootstrap } = config.main;
  if (bootstrap === undefined || bootstrap.enabled === 'off') return withAssembly(issues);
  const builtins = await checkBuiltins(config.main, registry);
  return withAssembly(builtins.ok ? issues : [...issues, ...builtins.issues]);
}
