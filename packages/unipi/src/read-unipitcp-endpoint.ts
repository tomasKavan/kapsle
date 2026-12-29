import type { AutogenSystem } from './autogen-system.js';

const FILE = '/etc/default/unipitcp';

export type UnipitcpEndpoint =
  | { readonly ok: true; readonly host: string; readonly port: number }
  | { readonly ok: false; readonly reason: string };

/** Step 4 of 14 §4. */
export async function readUnipitcpEndpoint(system: AutogenSystem): Promise<UnipitcpEndpoint> {
  const values = new Map<string, string>();
  for (const line of ((await system.readFile(FILE)) ?? '').split('\n')) {
    const [, key, value] = /^\s*(LISTEN_IP|LISTEN_PORT)=(.*)$/.exec(line) ?? [];
    if (key === undefined || value === undefined) continue;
    const bare = value.trim().replace(/^(["'])(.*)\1$/, '$2');
    if (bare !== '') values.set(key, bare);
  }

  // 502: the Modbus TCP port
  const port = values.get('LISTEN_PORT') ?? '502';
  if (!/^\d+$/.test(port) || Number(port) < 1 || Number(port) > 65535) {
    return { ok: false, reason: `LISTEN_PORT "${port}" in ${FILE} is not a port` };
  }
  const ip = values.get('LISTEN_IP') ?? '127.0.0.1';
  return { ok: true, host: ip === '0.0.0.0' ? '127.0.0.1' : ip, port: Number(port) };
}
