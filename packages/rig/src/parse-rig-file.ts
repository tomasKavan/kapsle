import { parse } from 'yaml';
import type { z } from 'zod';

import { deepFreeze } from './deep-freeze.js';
import { rigFileSchema } from './rig-file-schema.js';
import type { RigFile } from './rig-file.js';
import { wiringProblems } from './wiring-problems.js';

/** A checked file, or everything that is wrong with it. */
export type ParsedRigFile =
  | { readonly ok: true; readonly value: RigFile }
  | {
      readonly ok: false;
      /** One line per problem; each names the entry, e.g. `wires[3]: …`, and the bad name. */
      readonly problems: readonly string[];
    };

/**
 * Parses and checks `rig.yaml` (test-rig/02 §1).
 *
 * @param text the content of the file
 */
export function parseRigFile(text: string): ParsedRigFile {
  let document: unknown;
  try {
    // `error`: throw on errors, print no warnings.
    document = parse(text, { logLevel: 'error' });
  } catch (error) {
    return { ok: false, problems: [`not a YAML file: ${String(error)}`] };
  }
  const shape = rigFileSchema.safeParse(document);
  if (!shape.success) return { ok: false, problems: shape.error.issues.map(problem) };
  const problems = wiringProblems(shape.data);
  return problems.length > 0
    ? { ok: false, problems }
    : deepFreeze({ ok: true, value: shape.data });
}

function problem(issue: z.core.$ZodIssue): string {
  const entry = issue.path
    .map((step) => (typeof step === 'number' ? `[${String(step)}]` : `.${String(step)}`))
    .join('')
    .slice(1);
  const messages = issue.code === 'invalid_key' ? issue.issues.map((i) => i.message) : [];
  return `${entry || 'file'}: ${messages.join(', ') || issue.message}`;
}
