/** What the job `rig` runs on a DUT, as root. The tests themselves have commands of their own. */

export function purgeCommand(packages: readonly string[]): string {
  return `apt-get purge -y ${packages.join(' ')}`;
}

/** Cleaning, in this order (test-rig/03 §3). */
export const PURGE_COMMAND: string = purgeCommand(['kapsle', 'kapsle-unipi']);
export const REMOVE_FILES_COMMAND = 'rm -rf /etc/kapsle /var/lib/kapsle /usr/lib/kapsle';

/**
 * One line for each of our packages that dpkg knows: `kapsle installed 0.1.0`. It ends with 1 when it
 * does not know one of them, and still prints the other. `apt-get purge` ends with 100 for a package
 * apt does not know, so this tells whether one is left.
 */
export const PACKAGES_COMMAND =
  "dpkg-query -W -f='${Package} ${db:Status-Status} ${Version}\\n' kapsle kapsle-unipi";

/** Prints the newest entry, then `-- cursor: <cursor>`. */
export const CURSOR_COMMAND = 'journalctl -n 1 --no-pager --show-cursor';
const JOURNAL_COMMAND = 'journalctl -u kapsle --no-pager -o short-iso';

/**
 * The journal of `kapsle`. By cursor, not by time or boot: a DUT has no clock that survives a power
 * cut, and `rig10` restarts it.
 *
 * @param after a cursor; without it, everything
 */
export function journalCommand(after?: string): string {
  return after === undefined ? JOURNAL_COMMAND : `${JOURNAL_COMMAND} --after-cursor='${after}'`;
}

export const CONFIG_CHECK_COMMAND = 'kapsle config check';
export const NODE_VERSION_COMMAND = 'node --version';
export const DEBIAN_VERSION_COMMAND = 'cat /etc/debian_version';

export const HOST_NAME_COMMAND = 'hostname';
/** All IP addresses, on one line. */
export const IP_ADDRESSES_COMMAND = 'hostname -I';
/** One per line, with the 00:00:00:00:00:00 of `lo`. */
export const MAC_ADDRESSES_COMMAND = 'cat /sys/class/net/*/address';
/** docs/dev/research/02-hardware-model.md: the files of `unipiid -d`. */
export const SERIAL_NUMBER_COMMAND = 'cat /run/unipi-plc/unipi-id/product_serial';
