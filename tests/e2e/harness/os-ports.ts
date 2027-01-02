import { execFile } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import { promisify } from 'node:util';

import type { PortRange } from './free-port.js';

const LINUX_FILE = '/proc/sys/net/ipv4/ip_local_port_range';
const MACOS_NAMES = ['net.inet.ip.portrange.first', 'net.inet.ip.portrange.last'];

async function readRange(): Promise<string> {
  if (process.platform === 'linux') return readFile(LINUX_FILE, 'utf8');
  return (await promisify(execFile)('sysctl', ['-n', ...MACOS_NAMES])).stdout;
}

/** The ports this OS gives to outgoing connections and to a listener on port 0. */
async function osPortRange(): Promise<PortRange> {
  const text = await readRange();
  const [from = NaN, to = NaN] = text.trim().split(/\s+/).map(Number);
  if (!(from > 0 && to >= from)) throw new Error(`not a port range: ${text}`);
  return { from, to };
}

/** Those of `ports` that the OS may give to somebody else. */
export async function givenByOs(ports: readonly number[]): Promise<readonly number[]> {
  const { from, to } = await osPortRange();
  return ports.filter((port) => port >= from && port <= to);
}
