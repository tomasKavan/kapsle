import { readFile } from 'node:fs/promises';
import { hostname, networkInterfaces } from 'node:os';

import type { Hidden } from './rig-results.ts';

/** The serial number of a Raspberry Pi; it ends with a NUL. */
const SERIAL_FILE = '/proc/device-tree/serial-number';

/** What to hide of the machine this runs on. Its loopback addresses say nothing and are left out. */
export async function readHost(): Promise<Hidden> {
  const ports = Object.values(networkInterfaces()).flatMap((addresses) => addresses ?? []);
  const own = ports.filter(({ internal }) => !internal);
  const serial = await readFile(SERIAL_FILE, 'utf8').then(
    (text) => text.replaceAll('\0', '').trim(),
    () => '',
  );
  return {
    addresses: [...new Set(own.flatMap(({ address, mac }) => [address, mac]))],
    hostNames: [hostname()],
    serialNumbers: serial === '' ? [] : [serial],
    unread: serial === '' ? ['serial number of the host'] : [],
  };
}
