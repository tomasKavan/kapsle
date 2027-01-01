import type { DutName } from './dut-name.js';
import type { DutSsh } from './dut-ssh.js';
import { SHUTDOWN_COMMAND } from './shutdown-command.js';

/** The longest wait for a shutdown (test-rig/02 §2). */
const SHUTDOWN_DEADLINE_MS = 60_000;

/**
 * SSH stops before the other services do. `kapsle.service` may take this long to stop
 * (`TimeoutStopSec`, basics/01 §3.2.2), so the disks are in use until then.
 */
const STILL_WRITING_MS = 30_000;

/** Between two questions. Not a protocol value: it only limits the number of logins. */
const POLL_MS = 1_000;

/** For one login and one short command; a DUT on the same switch needs far less. */
const SSH_DEADLINE_MS = 10_000;

/**
 * Shuts a DUT down. Resolves when it is down, or after 60 s in any case: then its power is cut
 * anyway, so the result of the command does not matter.
 */
export async function shutDown(ssh: DutSsh, dut: DutName): Promise<void> {
  const deadline = performance.now() + SHUTDOWN_DEADLINE_MS;
  await ssh.run(dut, SHUTDOWN_COMMAND, SSH_DEADLINE_MS);
  let silentSince: number | undefined;
  await poll(deadline, async (left) => {
    const answer = await ssh.run(dut, 'true', Math.min(left, SSH_DEADLINE_MS));
    const silent = !answer.ok && answer.kind === 'unreachable';
    silentSince = silent ? (silentSince ?? performance.now()) : undefined;
    return silentSince !== undefined && performance.now() - silentSince >= STILL_WRITING_MS;
  });
}

/** Waits until a DUT answers over SSH; `false` when it did not before the deadline. */
export function answers(ssh: DutSsh, dut: DutName, deadlineMs: number): Promise<boolean> {
  return poll(performance.now() + deadlineMs, async (left) => {
    const answer = await ssh.run(dut, 'true', Math.min(left, SSH_DEADLINE_MS));
    return answer.ok;
  });
}

/** Asks until the answer is yes; `false` at the deadline. */
async function poll(deadline: number, ask: (left: number) => Promise<boolean>): Promise<boolean> {
  for (;;) {
    const left = deadline - performance.now();
    if (left <= 0) return false;
    if (await ask(left)) return true;
    const pause = Math.min(POLL_MS, Math.max(0, deadline - performance.now()));
    await new Promise((resolve) => setTimeout(resolve, pause));
  }
}
