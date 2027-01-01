// What the tests of the package methods (03 §2.4, §2.5) share: the calls, the answers as a client
// gets them, and what is on disk in `plugins/`.
import { lstat, readdir, readFile, readlink } from 'node:fs/promises';
import { join, relative } from 'node:path';

import type { Response } from '@kapsle/module-sdk';
import { tryLock } from '@kapsle/plugin-stage';
import { z } from 'zod';

import { body } from './config-fixtures.js';
import { call, failure, member, type Booted } from './main-fixtures.js';
import {
  filesOf,
  type PackageContent,
  type PackagesFixture,
  type Pointer,
} from './packages-fixtures.js';

/** The two methods with a source; what holds for both is tested with each. */
export const METHODS = ['inspectPackage', 'installPackage'] as const;
export type PackageMethod = (typeof METHODS)[number];

/** `npm` of a `PackageSource`. */
export interface NpmSource {
  readonly name: string;
  readonly version?: string;
  readonly integrity?: string;
}
/** A `PackageSource` as it is on the wire: bytes are base64 (06 §2). */
export type WireSource = { readonly npm: NpmSource } | { readonly tarball: string };

export interface ShownChange {
  readonly name: string;
  readonly from?: string | undefined;
  readonly to?: string | undefined;
}

export interface ShownReport {
  readonly name: string;
  readonly version: string;
  readonly publisher?: string | undefined;
  readonly integrity: string;
  readonly requires: Readonly<Record<string, { readonly range: string; readonly met: boolean }>>;
  readonly status: string;
  readonly detail?: string | undefined;
  readonly plugins: readonly {
    readonly kind: string;
    readonly id: string;
    readonly status: string;
    readonly detail?: string | undefined;
  }[];
  readonly changes: readonly ShownChange[];
  readonly usedBy: readonly string[];
}

/** `StagedChanges`. */
export type ShownStagedChanges = Pick<ShownReport, 'changes' | 'usedBy'>;

const changes = z.array(
  z.strictObject({ name: z.string(), from: z.string().optional(), to: z.string().optional() }),
);

/** Strict, so a key the design does not have fails the test. */
const stagedChanges: z.ZodType<ShownStagedChanges> = z.strictObject({
  changes,
  usedBy: z.array(z.string()),
});

/** Strict, as `stagedChanges`. */
const packageReport: z.ZodType<ShownReport> = z.strictObject({
  name: z.string(),
  version: z.string(),
  publisher: z.string().optional(),
  integrity: z.string(),
  requires: z.record(z.string(), z.strictObject({ range: z.string(), met: z.boolean() })),
  status: z.string(),
  detail: z.string().optional(),
  plugins: z.array(
    z.strictObject({
      kind: z.string(),
      id: z.string(),
      status: z.string(),
      detail: z.string().optional(),
    }),
  ),
  changes,
  usedBy: z.array(z.string()),
});

const compare = (a: string, b: string): number => (a < b ? -1 : Number(a > b));

/** The design gives `changes` and `usedBy` no order, so both are sorted. */
const inOrder = <T extends ShownStagedChanges>(shown: T): T => ({
  ...shown,
  changes: [...shown.changes].sort((a, b) => compare(a.name, b.name)),
  usedBy: [...shown.usedBy].sort(compare),
});

const parseReport = (value: unknown): ShownReport => inOrder(packageReport.parse(value));

/** The answer of a removal or a rollback that has to succeed. */
export const changesOf = (res: Response): ShownStagedChanges =>
  inOrder(stagedChanges.parse(body(res)));

/** The source `{ npm }`. */
export const fromNpm = (name: string, version?: string): WireSource => ({
  npm: { name, ...(version !== undefined && { version }) },
});

/** An uploaded `.tgz` of version 3.0.0. */
export const upload = (
  { npm }: PackagesFixture,
  name: string,
  content: PackageContent = {},
): WireSource => {
  const bytes = npm.pack({ name, version: '3.0.0', files: filesOf(name, '3.0.0', content) });
  return { tarball: Buffer.from(bytes).toString('base64') };
};

/** Calls the method. */
export const ask = (booted: Booted, method: PackageMethod, source: WireSource): Promise<Response> =>
  call(booted, method, { source: 'npm' in source ? { npm: { ...source.npm } } : source });

/** The report of an inspect that has to succeed. */
export const inspect = async (booted: Booted, source: WireSource): Promise<ShownReport> =>
  parseReport(body(await ask(booted, 'inspectPackage', source)));

/** The report of an install that has to succeed. */
export const install = async (booted: Booted, source: WireSource): Promise<ShownReport> =>
  parseReport(body(await ask(booted, 'installPackage', source)));

/** Calls `removePackage`, `enablePackage` or `disablePackage`. */
export const change = (
  booted: Booted,
  what: 'remove' | 'enable' | 'disable',
  name: string,
): Promise<Response> => call(booted, `${what}Package`, { name });

/** The report in the `info` of an error (03 §2.5). */
export function reportInInfo(res: Response): ShownReport {
  if (res.ok) throw new Error('the call succeeded');
  return parseReport(member(res.error, 'info'));
}

/** The `detail` of an error. */
export function detailOf(res: Response): string {
  if (res.ok) throw new Error('the call succeeded');
  return String(member(res.error, 'detail'));
}

/** The lock, the journal SQLite keeps next to it, and the cache of npm: no part of what is staged. */
const NOT_LISTED = ['.lock', '.lock-journal', '.cache'];

/** Empty for a directory that is not there. */
async function namesIn(dir: string): Promise<readonly string[]> {
  try {
    return (await readdir(dir)).sort();
  } catch (error) {
    if (error instanceof Error && 'code' in error && error.code === 'ENOENT') return [];
    throw error;
  }
}

async function linesOf(path: string, base: string): Promise<readonly string[]> {
  const stats = await lstat(path);
  const line = (what: string): string => `${relative(base, path)} ${what} ${String(stats.mtimeMs)}`;
  if (stats.isSymbolicLink()) return [line(`-> ${await readlink(path)}`)];
  if (!stats.isDirectory()) return [line(await readFile(path, 'utf8'))];
  const lines = [line('/')];
  for (const name of await namesIn(path)) lines.push(...(await linesOf(join(path, name), base)));
  return lines;
}

/** Each path in `plugins/`, or in one entry of it, with its content or link and its write time. */
export async function disk(
  { pluginsDir }: PackagesFixture,
  entry?: string,
): Promise<readonly string[]> {
  const names = entry === undefined ? await namesIn(pluginsDir) : [entry];
  const lines: string[] = [];
  for (const name of names.filter((each) => !NOT_LISTED.includes(each))) {
    lines.push(...(await linesOf(join(pluginsDir, name), pluginsDir)));
  }
  return lines;
}

/** The outcome of a call that has to leave `plugins/` as it is; throws when it did not. */
export async function refusal(
  fx: PackagesFixture,
  request: () => Promise<Response>,
): Promise<string> {
  const before = await disk(fx);
  const outcome = failure(await request());
  const after = await disk(fx);
  const changed = [
    ...before.filter((line) => !after.includes(line)),
    ...after.filter((line) => !before.includes(line)),
  ];
  if (changed.length > 0) throw new Error(`${outcome}, and it changed:\n${changed.join('\n')}`);
  return outcome;
}

const pluginsJson = z.strictObject({ disabled: z.array(z.string()) });

/** The names in `plugins.json`, sorted. */
export async function disabledNames({ pluginsDir }: PackagesFixture): Promise<readonly string[]> {
  const text = await readFile(join(pluginsDir, 'plugins.json'), 'utf8');
  return pluginsJson.parse(JSON.parse(text)).disabled.sort(compare);
}

/** The generation each link points at; no key for a link that is not there. */
export async function pointers({
  pluginsDir,
}: PackagesFixture): Promise<Partial<Record<Pointer, string>>> {
  const names = await namesIn(pluginsDir);
  const found: Partial<Record<Pointer, string>> = {};
  for (const pointer of ['current', 'next', 'previous'] as const) {
    if (names.includes(pointer)) found[pointer] = await readlink(join(pluginsDir, pointer));
  }
  return found;
}

const stagedJson = z.object({
  packages: z.array(z.object({ name: z.string(), version: z.string() })),
});

/** `name@version` of each package in the staged generation, sorted; `undefined` without one. */
export async function staged(fx: PackagesFixture): Promise<readonly string[] | undefined> {
  const { next } = await pointers(fx);
  if (next === undefined) return undefined;
  const text = await readFile(join(fx.pluginsDir, next, 'staged.json'), 'utf8');
  const { packages } = stagedJson.parse(JSON.parse(text));
  return packages.map(({ name, version }) => `${name}@${version}`).sort(compare);
}

/** Whether nobody holds the lock of `plugins/`. */
export function isLockFree({ pluginsDir }: PackagesFixture): boolean {
  const lock = tryLock(pluginsDir);
  lock?.release();
  return lock !== undefined;
}
