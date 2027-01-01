import { PACKAGES_COMMAND } from './dut-commands.ts';
import type { DutShell } from './dut-shell.ts';
import type { Reading } from './rig-results.ts';

/** One of our packages as dpkg knows it. */
export interface DutPackage {
  readonly name: string;
  /** `installed`, or a rest of it such as `config-files`. */
  readonly status: string;
  readonly version: string;
}

/** Our packages on a DUT; one that was never there, or is purged, is not in the list. */
export async function readDutPackages(shell: DutShell): Promise<Reading<readonly DutPackage[]>> {
  const result = await shell(PACKAGES_COMMAND);
  // 1: dpkg does not know one of them, and stdout has the other
  if (!result.ok && result.code !== 1) return { ok: false, reason: result.reason };
  const value = result.stdout.split('\n').flatMap((line) => {
    const [name = '', status = '', version = ''] = line.split(' ');
    return name === '' || status === 'not-installed' ? [] : [{ name, status, version }];
  });
  return { ok: true, value };
}
