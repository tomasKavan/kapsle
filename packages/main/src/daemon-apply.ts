// `validate` and `apply` of `MainControl` up to the reload (03 §2.4, §3.1).
import { isDeepStrictEqual } from 'node:util';
import type {
  ConfigReading,
  DynamicFile,
  InstanceKey,
  Issue,
  Logger,
  PluginRegistry,
  ReloadPlan,
} from '@kapsle/module-sdk';

import { checkContents, storedSecrets, type CheckedConfig } from './check-contents.js';
import { completeCandidate } from './complete-candidate.js';
import { isTolerated, planOf, type CheckedFiles, type RunningDaemon } from './daemon-reload.js';
import type { Mapping } from './mapping.js';
import { mergeConfig } from './merge-config.js';
import type { ReloadPlan as Buckets } from './reload-plan.js';
import type { Secrets } from './secrets.js';
import { listRevisions } from './state-files.js';
import { writeConfig } from './write-config.js';

export interface ApplyDeps {
  readonly stateDir: string;
  readonly registry: PluginRegistry;
  readonly log: Logger;
}

export type CandidateCheck =
  | {
      readonly ok: true;
      /** Those of entries that stay left out. */
      readonly issues: readonly Issue[];
      readonly plan: ReloadPlan;
      /** What to write. */
      readonly drivers: Mapping;
      readonly apis: Mapping;
      readonly secrets: Secrets;
      readonly keepRevisions: number;
    }
  /** `issues` are all of the check, as for a rejected reload. */
  | { readonly ok: false; readonly issues: readonly Issue[] };

/**
 * Steps 3–5 of 02 §7 on the static file as last read and `candidate`. Nothing is written and no
 * runner is called.
 */
export async function checkCandidate(
  daemon: RunningDaemon,
  reading: ConfigReading,
  candidate: DynamicFile,
  { stateDir, registry, log }: ApplyDeps,
): Promise<CandidateCheck> {
  const { config: before, read } = daemon;
  const { drivers, apis, secrets, issues } = await completeCandidate({
    candidate,
    reading,
    file: read.dynamic,
    registry,
  });
  const contents = {
    staticContent: read.staticContent,
    dynamic: { state: 'read', content: { revision: read.revision, drivers, apis } },
  } as const;
  const merged = mergeConfig(contents);
  const next: CheckedConfig = merged.ok
    ? await checkContents({
        contents,
        merged,
        registry,
        log,
        secrets: { ...(await storedSecrets(stateDir, log)), ...secrets },
      })
    : merged;
  const all = [
    ...issues,
    ...next.issues.filter((issue) => !issues.some((one) => isDeepStrictEqual(one, issue))),
  ];
  if (!next.ok || issues.length > 0 || blocks(next, before)) return { ok: false, issues: all };
  return {
    ok: true,
    issues: all,
    plan: shownPlan(planOf(daemon, next, registry)),
    drivers,
    apis,
    secrets,
    keepRevisions: next.main.keepRevisions,
  };
}

const blocks = (next: CheckedFiles, before: CheckedFiles): boolean =>
  next.issues.some((issue) => !isTolerated(issue, before, next));

/**
 * Writes the files of a checked candidate (03 §5.2), which are then the last read ones, and returns
 * their revision, above that of the file and of every kept copy. Rejects when the secrets file cannot take the new secrets.
 */
export async function writeCandidate(
  daemon: RunningDaemon,
  { drivers, apis, secrets, keepRevisions }: Extract<CandidateCheck, { ok: true }>,
  { stateDir, registry }: ApplyDeps,
): Promise<number> {
  const newest = (await listRevisions(stateDir)).at(-1);
  const revision = Math.max(daemon.read.revision, newest ?? 0) + 1;
  const content = { revision, drivers, apis };
  const written = await writeConfig({
    stateDir,
    keepRevisions,
    content,
    secrets,
    registry,
  });
  if (!written.ok) throw new Error('the secrets file cannot be read: nothing is written');
  daemon.read = { staticContent: daemon.read.staticContent, dynamic: content, revision };
  return revision;
}

/** The buckets of 02 §7.1 as `MainControl` names them; a replaced instance is a `change`. */
function shownPlan({ removed, replaced, changed, linksOnly, added }: Buckets): ReloadPlan {
  const named = (keys: readonly InstanceKey[], what: ReloadPlan[InstanceKey]) =>
    keys.map((key) => [key, what] as const);
  return Object.fromEntries([
    ...named(removed, 'stop'),
    ...named([...replaced, ...changed], 'change'),
    ...named(linksOnly, 'links'),
    ...named(added, 'start'),
  ]);
}
