// What the tests of the config methods (03 §2.4, §3) start from: plugins an entry can name,
// readings, revision copies in a temp state directory and the answers of `main`.
import { mkdir, mkdtemp, rm, utimes, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import {
  Values,
  type ApplyResult,
  type ConfigReading,
  type Entry,
  type EntryView,
  type Response,
  type ValueType,
} from '@kapsle/module-sdk';
import type { FakePluginRegistry } from '@kapsle/module-sdk/testing';

import type { MainControlCall } from './fake-main-control.js';
import { boot, deviceRegistry, failure, member, type Booted } from './main-fixtures.js';

const META = { label: { en: 'Thing' } };

function add(
  plugins: FakePluginRegistry,
  kind: string,
  id: string,
  config: ValueType<unknown>,
): void {
  plugins.add(
    kind,
    id,
    { meta: META, config },
    { forms: { config: config.schema }, package: '@acme/thing', version: '1.0.0', root: '/none' },
  );
}

/**
 * The `device` plugins of the driver and these: drivers `acme.thing` (may nest a `part`),
 * `acme.only-driver` and `acme.broken` (throws on import), apis `ws` and `acme.only-api`, parts
 * `acme.part` (may nest a `part`) and `acme.bad-part` (throws on import).
 */
export async function configRegistry(): Promise<FakePluginRegistry> {
  const plugins = await deviceRegistry();
  const part = Values.optional(Values.plugin('part'));
  add(plugins, 'driver', 'acme.thing', Values.struct({ part }));
  add(plugins, 'driver', 'acme.only-driver', Values.struct({}));
  add(plugins, 'api', 'ws', Values.struct({}));
  add(plugins, 'api', 'acme.only-api', Values.struct({}));
  add(plugins, 'part', 'acme.part', Values.struct({ inner: part }));
  plugins.addFailing('driver', 'acme.broken', new Error('thrown on import'));
  plugins.addFailing('part', 'acme.bad-part', new Error('thrown on import'));
  return plugins;
}

export function view(
  entry: Entry,
  source: EntryView['source'] = 'dynamic',
  state: EntryView['state'] = 'active',
): EntryView {
  return { source, state, entry };
}

/** A reading of revision 41 in dynamic mode. */
export function reading(patch: Partial<ConfigReading> = {}): ConfigReading {
  return { mode: 'dynamic', revision: 41, drivers: {}, apis: {}, issues: [], ...patch };
}

export const APPLIED: ApplyResult = {
  outcome: 'applied',
  revision: 42,
  plan: { 'drivers.EXT': 'change' },
};

/** `invalid` with the one issue by which `main` says `busy` or `conflict` (03 §3.1). */
export function refused(rule: 'busy' | 'conflict'): ApplyResult {
  return {
    outcome: 'invalid',
    issues: [{ path: [], code: 'rule', rule, message: { en: rule } }],
  };
}

/** The driver over `config`, with `main` answering `APPLIED` and no issues. */
export async function bootConfig(
  config: ConfigReading = reading(),
  options: {
    readonly plugins?: FakePluginRegistry;
    readonly stateDir?: string;
    readonly unmoved?: readonly number[];
  } = {},
): Promise<Booted> {
  const plugins = options.plugins ?? (await configRegistry());
  const { unmoved } = options;
  const snapshot = { config, ...(unmoved !== undefined && { unmoved }) };
  const booted = await boot(snapshot, plugins, options.stateDir);
  booted.control.onApply(APPLIED);
  booted.control.onValidate({ issues: [], plan: {} });
  return booted;
}

/** The body of a response that has to be a success. */
export function body(res: Response): unknown {
  if (!res.ok) throw new Error(`the call failed: ${failure(res)}`);
  return res.body;
}

/** The arguments of each call of `method` that `main` got. */
export function asked(
  { control }: Booted,
  method: 'validate' | 'apply',
): MainControlCall['args'][] {
  return control.calls.filter((c) => c.method === method).map((c) => c.args);
}

/** The entries of the candidate of the one call of `method`. */
export function candidate(
  booted: Booted,
  method: 'validate' | 'apply' = 'apply',
): { readonly drivers: unknown; readonly apis: unknown } {
  const calls = asked(booted, method);
  if (calls.length !== 1) throw new Error(`${String(calls.length)} calls of ${method}, not one`);
  const sent = calls[0]?.[0];
  return { drivers: member(sent, 'drivers'), apis: member(sent, 'apis') };
}

/** Each issue of a result as its code, rule and the entry its path starts at. */
export function issuesOf(result: unknown): unknown[] {
  const issues = member(result, 'issues');
  if (!Array.isArray(issues)) throw new Error('the result has no issues');
  return issues.map((issue: unknown) => {
    const path = member(issue, 'path');
    return {
      code: member(issue, 'code'),
      rule: member(issue, 'rule'),
      at: Array.isArray(path) ? path.slice(0, 2) : path,
    };
  });
}

/** A `DynamicFile` as a hand may write it: an entry need not be a valid `Entry`. */
export interface WrittenFile {
  readonly revision: number;
  readonly drivers: Readonly<Record<string, unknown>>;
  readonly apis: Readonly<Record<string, unknown>>;
}

export interface StateDir {
  readonly path: string;
  /** Writes `config/revisions/<n>.yaml` (03 §5.1); JSON is YAML. */
  revision(file: WrittenFile, modified?: Date): Promise<void>;
  /** Writes `config.dynamic.yaml`. */
  dynamic(file: WrittenFile): Promise<void>;
  remove(): Promise<void>;
}

export async function tempStateDir(): Promise<StateDir> {
  const path = await mkdtemp(join(tmpdir(), 'kapsle-main-'));
  return {
    path,
    async revision(file, modified) {
      const dir = join(path, 'config', 'revisions');
      await mkdir(dir, { recursive: true });
      const copy = join(dir, `${String(file.revision).padStart(6, '0')}.yaml`);
      await writeFile(copy, JSON.stringify(file));
      if (modified !== undefined) await utimes(copy, modified, modified);
    },
    dynamic: (file) => writeFile(join(path, 'config.dynamic.yaml'), JSON.stringify(file)),
    remove: () => rm(path, { recursive: true, force: true }),
  };
}
