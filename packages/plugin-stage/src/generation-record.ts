import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { z } from 'zod';

const stagedJson = z.object({
  packages: z.array(
    z.object({
      name: z.string(),
      version: z.string(),
      integrity: z.string(),
      spec: z.string().optional(),
    }),
  ),
});

const lockJson = z.object({
  packages: z
    .object({
      // npm leaves the root entry out when no user package is left
      '': z.object({ dependencies: z.record(z.string(), z.string()).optional() }).optional(),
    })
    // every other key is a `node_modules/…` path
    .catchall(z.object({ version: z.string().optional(), integrity: z.string().optional() })),
});

/** A package as `staged.json` has it. */
export interface StagedPackage {
  readonly name: string;
  readonly version: string;
  readonly integrity: string;
  /** As declared; only `sync` writes it (04 §9.5). */
  readonly spec?: string | undefined;
}

/** `packages` of the lock, as far as the check of 04 §9.2 reads it. */
export interface LockRecord {
  readonly ''?:
    { readonly dependencies?: Readonly<Record<string, string>> | undefined } | undefined;
  readonly [path: `node_modules/${string}`]:
    { readonly version?: string | undefined; readonly integrity?: string | undefined } | undefined;
}

/** What a generation says of its own content: its `staged.json` and its lock (04 §9.2). */
export interface GenerationRecord {
  readonly staged: readonly StagedPackage[];
  readonly lock: LockRecord;
}

/** `reason` names the file that is missing or unreadable. */
export type GenerationRecordRead =
  | { readonly ok: true; readonly record: GenerationRecord }
  | { readonly ok: false; readonly reason: string };

/** Reads both files of the generation in `dir`. */
export async function readGenerationRecord(dir: string): Promise<GenerationRecordRead> {
  const staged = await readJson(dir, 'staged.json', stagedJson);
  if (!staged.ok) return staged;
  const lock = await readJson(dir, 'package-lock.json', lockJson);
  if (!lock.ok) return lock;
  return { ok: true, record: { staged: staged.value.packages, lock: lock.value.packages } };
}

async function readJson<T>(
  dir: string,
  file: string,
  schema: z.ZodType<T>,
): Promise<{ readonly ok: true; readonly value: T } | { readonly ok: false; reason: string }> {
  try {
    const value = schema.parse(JSON.parse(await readFile(join(dir, file), 'utf8')));
    return { ok: true, value };
  } catch (error) {
    return { ok: false, reason: `${file} cannot be read: ${String(error)}` };
  }
}

/**
 * The packages, sorted, that `staged.json` and the lock do not record alike. With none, the
 * generation passes the check of 04 §9.2.
 */
export function unlikeLock({ staged, lock }: GenerationRecord): readonly string[] {
  const direct = new Set(Object.keys(lock['']?.dependencies ?? {}));
  const names = new Set([...direct, ...staged.map(({ name }) => name)]);
  return [...names].sort().filter((name) => {
    const [entry, ...twice] = staged.filter((pkg) => pkg.name === name);
    const locked = lock[`node_modules/${name}`];
    return (
      entry === undefined ||
      twice.length > 0 ||
      !direct.has(name) ||
      locked?.version !== entry.version ||
      locked.integrity !== entry.integrity
    );
  });
}
