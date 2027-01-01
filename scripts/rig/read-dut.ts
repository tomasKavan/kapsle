import {
  CONFIG_CHECK_COMMAND,
  CURSOR_COMMAND,
  DEBIAN_VERSION_COMMAND,
  journalCommand,
  NODE_VERSION_COMMAND,
} from './dut-commands.ts';
import { readDutPackages } from './dut-packages.ts';
import type { DutShell } from './dut-shell.ts';
import type { DutResult, Reading } from './rig-results.ts';

/** What the archive has of a DUT besides its tests. Here `journal` is the text, not a file. */
export type DutState = Pick<DutResult, 'journal' | 'configCheck' | 'versions'>;

/** The exit code of a shell for a command it does not find, by POSIX. */
const NOT_FOUND = 127;

/** The journal of a soak may be long. Our own choice, not measured. */
const JOURNAL_DEADLINE_MS = 5 * 60_000;

/** Where the journal of a DUT ends now; `undefined` when it is empty. */
export async function readCursor(shell: DutShell): Promise<Reading<string | undefined>> {
  const result = await shell(CURSOR_COMMAND);
  if (!result.ok) return { ok: false, reason: result.reason };
  // no quote: it goes into a command between quotes
  return { ok: true, value: /^-- cursor: ([^\s']+)$/m.exec(result.stdout)?.[1] };
}

/** @param since of `readCursor`, before the tests */
export async function readDut(
  shell: DutShell,
  since: Reading<string | undefined>,
): Promise<DutState> {
  const packages = await readDutPackages(shell);
  const versionOf = (name: string): Reading<string> => {
    if (!packages.ok) return packages;
    const found = packages.value.find((one) => one.name === name && one.status === 'installed');
    if (found === undefined) return { ok: false, reason: `${name} is not installed` };
    return { ok: true, value: found.version };
  };
  return {
    // without the cursor it would hold earlier runs
    journal: since.ok
      ? await readText(shell, journalCommand(since.value), JOURNAL_DEADLINE_MS)
      : since,
    configCheck: await readConfigCheck(shell),
    versions: {
      kapsle: versionOf('kapsle'),
      kapsleUnipi: versionOf('kapsle-unipi'),
      node: await readLine(shell, NODE_VERSION_COMMAND),
      debian: await readLine(shell, DEBIAN_VERSION_COMMAND),
    },
  };
}

/** The state of a DUT that could not be asked. */
export function unreadDut(reason: string): DutState {
  const unread = { ok: false, reason } as const;
  return {
    journal: unread,
    configCheck: unread,
    versions: { kapsle: unread, kapsleUnipi: unread, node: unread, debian: unread },
  };
}

async function readText(
  shell: DutShell,
  command: string,
  deadlineMs?: number,
): Promise<Reading<string>> {
  const result = await shell(command, deadlineMs);
  return result.ok ? { ok: true, value: result.stdout } : { ok: false, reason: result.reason };
}

async function readLine(shell: DutShell, command: string): Promise<Reading<string>> {
  const text = await readText(shell, command);
  return text.ok ? { ok: true, value: text.value.trim() } : text;
}

async function readConfigCheck(shell: DutShell): Promise<DutState['configCheck']> {
  const result = await shell(CONFIG_CHECK_COMMAND);
  if (result.ok) return { ok: true, value: { code: 0, output: result.stdout } };
  const { code, stdout, stderr, reason } = result;
  if (code === NOT_FOUND) return { ok: false, reason: 'kapsle is not installed' };
  if (code === undefined) return { ok: false, reason };
  return { ok: true, value: { code, output: `${stdout}${stderr}` } };
}
