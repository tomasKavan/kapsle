import { join } from 'node:path';
import type { Issue } from '@kapsle/module-sdk';
import { builtFromPackages } from '@kapsle/plugin-stage';

import type { MainConfig } from './main-config.js';
import { ruleIssue } from './rule-issue.js';

/**
 * The issue `plugins-drift` when `current` is not built from the declared `packages`, else
 * `undefined`, also when none are declared (04 §9.5). For the start, after promotion.
 *
 * Its path is `['main', 'plugins', 'packages']`; its message names the packages that differ.
 */
export async function pluginsDrift(
  stateDir: string,
  { packages }: MainConfig['plugins'],
): Promise<Issue | undefined> {
  if (packages === undefined) return undefined;
  const found = await builtFromPackages(join(stateDir, 'plugins', 'current'), packages);
  if (found.built) return undefined;
  const names = found.names.length === 0 ? '' : `: ${found.names.join(', ')}`;
  const reason = found.kind === 'unreadable' ? ` (${found.reason})` : '';
  const message = `The installed packages differ from \`packages\`${names}${reason}`;
  return ruleIssue(['main', 'plugins', 'packages'], 'plugins-drift', message);
}
