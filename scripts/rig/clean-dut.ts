import { PURGE_COMMAND, purgeCommand, REMOVE_FILES_COMMAND } from './dut-commands.ts';
import { readDutPackages } from './dut-packages.ts';
import type { DutShell } from './dut-shell.ts';

// Our own choice, not measured: generous upper bounds.
const PURGE_DEADLINE_MS = 5 * 60_000;
const REMOVE_DEADLINE_MS = 60_000;

/**
 * Removes `kapsle` and its files from a DUT (test-rig/03 §3).
 *
 * @returns why it is not clean; `undefined` when it is
 */
export async function cleanDut(shell: DutShell): Promise<string | undefined> {
  const problem = await purge(shell);
  if (problem !== undefined) return problem;
  const removed = await shell(REMOVE_FILES_COMMAND, REMOVE_DEADLINE_MS);
  return removed.ok ? undefined : removed.reason;
}

/** apt refuses the whole purge when it does not know one of the packages. */
async function purge(shell: DutShell): Promise<string | undefined> {
  const both = await shell(PURGE_COMMAND, PURGE_DEADLINE_MS);
  if (both.ok) return undefined;
  const left = await readDutPackages(shell);
  if (!left.ok) return both.reason;
  if (left.value.length === 0) return undefined;
  const command = purgeCommand(left.value.map(({ name }) => name));
  if (command === PURGE_COMMAND) return both.reason;
  const rest = await shell(command, PURGE_DEADLINE_MS);
  return rest.ok ? undefined : rest.reason;
}
