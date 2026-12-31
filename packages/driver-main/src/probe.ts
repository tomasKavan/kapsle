import { isDeepStrictEqual } from 'node:util';

import {
  deadlineFrom,
  millis,
  schemaMembers,
  type Clock,
  type ConfigReading,
  type Configurable,
  type Issue,
  type PluginRegistry,
  type Value,
  type ValueSchema,
} from '@kapsle/module-sdk';
import { z } from 'zod';

import { SECTIONS, shownEntry, type Candidate } from './candidate.js';
import type { Packages } from './open-packages.js';
import { withinDeadline } from './within-deadline.js';

/** 04 §6.2: the pre-check of a candidate is limited to 3 s per import. */
const IMPORT_LIMIT = millis(3000);

export interface ProbeDeps {
  readonly plugins: PluginRegistry;
  readonly clock: Clock;
  /** Told how each plugin resolved (04 §7). */
  readonly resolved: Packages['resolved'];
}

const isMapping = (value: Value): value is Readonly<Record<string, Value>> =>
  z.core.util.isPlainObject(value);

type Loaded =
  | { readonly ok: true; readonly plugin: Configurable<unknown> }
  | { readonly ok: false; readonly issue: Issue };

async function load(
  { plugins, clock, resolved }: ProbeDeps,
  kind: string,
  id: string,
  path: Issue['path'],
): Promise<Loaded> {
  const failed = (rule: string, en: string): Loaded => ({
    ok: false,
    issue: { path, code: 'rule', rule, message: { en } },
  });
  if (!plugins.has(kind, id)) return failed('unknown-type', `There is no ${kind} plugin \`${id}\``);
  const unusable = `The ${kind} plugin \`${id}\` cannot be used`;
  const loaded = plugins.resolve<Configurable<unknown>>(kind, id).then(
    (plugin): Loaded => {
      resolved(kind, id, { status: 'ok', label: plugin.meta.label });
      return { ok: true, plugin };
    },
    (error: unknown) => {
      const detail = `${unusable}: ${String(error)}`;
      resolved(kind, id, { status: 'load-failed', detail });
      return failed('load-failed', detail);
    },
  );
  const lateDetail = `${unusable}: it does not load in time`;
  const tooLate = failed('load-failed', lateDetail);
  const result = await withinDeadline(clock, deadlineFrom(clock, IMPORT_LIMIT), loaded, tooLate);
  // an import that still ends replaces this
  if (result === tooLate) resolved(kind, id, { status: 'load-failed', detail: lateDetail });
  return result;
}

/** Resolves every plugin nested in `value` (04 §8). */
async function probeNested(
  deps: ProbeDeps,
  schema: ValueSchema,
  value: Value,
  path: Issue['path'],
): Promise<readonly Issue[]> {
  if (schema.type === 'struct' && schema.plugin !== undefined) {
    if (!isMapping(value)) return [];
    const { use, config = {} } = value;
    if (typeof use !== 'string') return [];
    const loaded = await load(deps, schema.plugin.kind, use, [...path, 'use']);
    if (!loaded.ok) return [loaded.issue];
    return probeNested(deps, loaded.plugin.config.schema, config, [...path, 'config']);
  }
  const found = await Promise.all(
    schemaMembers(schema, value).map(([key, member, inner]) =>
      probeNested(deps, member, inner, [...path, key]),
    ),
  );
  return found.flat();
}

async function probeEntry(
  deps: ProbeDeps,
  kind: 'driver' | 'api',
  entry: Value,
  path: Issue['path'],
): Promise<readonly Issue[]> {
  // the shape of an entry is `main`'s to check
  if (!isMapping(entry) || typeof entry['type'] !== 'string') return [];
  const loaded = await load(deps, kind, entry['type'], path);
  if (!loaded.ok) return [loaded.issue];
  return probeNested(deps, loaded.plugin.config.schema, entry, path);
}

/**
 * Resolves the plugins of each entry the candidate adds or changes, in this worker (03 §2.2): one
 * that throws or hangs on import never reaches `main`.
 */
export async function probe(
  deps: ProbeDeps,
  reading: ConfigReading,
  candidate: Candidate,
): Promise<readonly Issue[]> {
  const probes = SECTIONS.flatMap((section) =>
    Object.entries(candidate[section])
      .filter(([id, entry]) => !isDeepStrictEqual(entry, shownEntry(reading, section, id)))
      .map(([id, entry]) =>
        probeEntry(deps, section === 'apis' ? 'api' : 'driver', entry, [section, id]),
      ),
  );
  return (await Promise.all(probes)).flat();
}
