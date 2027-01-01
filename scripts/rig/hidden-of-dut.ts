import type { DutName } from '@kapsle/rig';

import {
  HOST_NAME_COMMAND,
  IP_ADDRESSES_COMMAND,
  MAC_ADDRESSES_COMMAND,
  SERIAL_NUMBER_COMMAND,
} from './dut-commands.ts';
import type { DutShell } from './dut-shell.ts';
import type { Hidden } from './rig-results.ts';

/** The MAC address of `lo`. */
const NO_MAC = '00:00:00:00:00:00';

/**
 * What to hide of a DUT (test-rig/03 §6).
 *
 * @param shell `undefined` when the DUT was not in use: then everything is unread
 */
export async function readHiddenOfDut(dut: DutName, shell: DutShell | undefined): Promise<Hidden> {
  const unread: string[] = [];
  const read = async (what: string, command: string): Promise<string[]> => {
    const result = await shell?.(command);
    const values =
      result?.ok === true ? result.stdout.split(/\s+/).filter((one) => one !== '') : [];
    if (values.length === 0) unread.push(`${what} of ${dut}`);
    return values;
  };
  const ips = await read('IP addresses', IP_ADDRESSES_COMMAND);
  const macs = await read('MAC addresses', MAC_ADDRESSES_COMMAND);
  const hostNames = await read('host name', HOST_NAME_COMMAND);
  const serialNumbers = await read('serial number', SERIAL_NUMBER_COMMAND);
  return {
    addresses: [...ips, ...macs.filter((mac) => mac !== NO_MAC)],
    hostNames,
    serialNumbers,
    unread,
  };
}
