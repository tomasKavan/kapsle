import { readFile } from 'node:fs/promises';
import path from 'node:path';

import { z } from 'zod';

import { messageOf } from './message-of.ts';
import { RESULTS_FILE, type RigResults } from './rig-results.ts';

export type ReadResultsResult =
  | { readonly ok: true; readonly results: RigResults }
  /** `results.json` is missing, is no JSON or has another form. */
  | { readonly ok: false; readonly message: string };

const Dut = z.enum(['MC.02', 'MC.03']);
/** Strict, since a Bug has it outside a code block. */
const TestFile = z.string().regex(/^[\w-]+\.test\.ts$/);

const NotRead = z.object({ ok: z.literal(false), reason: z.string() });
const Text = z.union([z.object({ ok: z.literal(true), value: z.string() }), NotRead]);

const Attempt = z.union([
  z.object({ green: z.literal(true) }),
  z.object({
    green: z.literal(false),
    failedTests: z.array(z.object({ title: z.string(), message: z.string() })),
    problem: z.string().exactOptional(),
  }),
]);

const Run = z
  .object({
    dut: Dut,
    files: z.array(
      z.object({
        file: TestFile,
        result: z.enum(['green', 'always', 'sometimes', 'once']),
        attempts: z.array(Attempt).min(1).max(2),
      }),
    ),
    notRun: z.array(TestFile),
    problem: z.string().exactOptional(),
    journal: Text,
    configCheck: z.union([
      z.object({
        ok: z.literal(true),
        value: z.object({ code: z.number(), output: z.string() }),
      }),
      NotRead,
    ]),
    versions: z.object({ kapsle: Text, kapsleUnipi: Text, node: Text, debian: Text }),
  })
  .refine(({ dut, journal }) => !journal.ok || journal.value === `${dut}/journal.log`, {
    error: 'the journal is not the one of its DUT',
  });

const SelfCheckFailure = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('host'), part: z.string(), text: z.string() }),
  z.object({ kind: z.literal('dut'), dut: Dut, text: z.string() }),
  z.object({ kind: z.literal('wire'), from: z.string(), to: z.string(), text: z.string() }),
]);

const Results = z.object({
  commit: z.object({ sha: z.string().regex(/^[0-9a-f]{40}$/), onMain: z.boolean() }),
  checksum: z.string().regex(/^[0-9a-f]{64}$/),
  suite: z.string(),
  duts: z.array(Dut),
  result: z.enum(['green', 'red', 'rig broken']),
  problems: z.array(z.string()),
  selfCheck: z
    .union([
      z.object({ ok: z.literal(true) }),
      z.object({ ok: z.literal(false), failures: z.array(SelfCheckFailure) }),
    ])
    .nullable(),
  runs: z.array(Run),
  hide: z.object({
    addresses: z.array(z.string()),
    hostNames: z.array(z.string()),
    serialNumbers: z.array(z.string()),
    unread: z.array(z.string()),
  }),
});

/**
 * Reads and checks the `results.json` of a run. The path of a journal must be the one of its DUT,
 * `MC.02/journal.log`, so no other file is ever read for it.
 *
 * @param dir the archive of the job `rig`, unpacked
 */
export async function readResults(dir: string): Promise<ReadResultsResult> {
  try {
    const text = await readFile(path.join(dir, RESULTS_FILE), 'utf8');
    return { ok: true, results: Results.parse(JSON.parse(text)) };
  } catch (error) {
    return { ok: false, message: `${RESULTS_FILE} cannot be read: ${messageOf(error)}` };
  }
}
