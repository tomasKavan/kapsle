import type { Clock } from '@kapsle/module-sdk';

import { readText } from './read-text.js';
import type { HostAddress, HostResult, SystemHost } from './system-host.js';
import type { SystemNetwork } from './system-network.js';
import { withinReadBound } from './within-read-bound.js';

type Interface = SystemNetwork['interfaces'][number];

const SYS_NET = '/sys/class/net';

/** The interfaces of `network` (17 §5). One whose files cannot be read is left out. */
export async function readNetwork(
  host: SystemHost,
  clock: Clock,
): Promise<HostResult<SystemNetwork>> {
  const names = await withinReadBound(clock, host.readDir(SYS_NET));
  if (!names.ok) return names;
  const addresses = host.networkInterfaces();
  if (!addresses.ok) return addresses;

  const interfaces: Interface[] = [];
  for (const name of names.value) {
    const mac = await readText(host, clock, `${SYS_NET}/${name}/address`);
    if (!mac.ok) continue;
    const operstate = await readText(host, clock, `${SYS_NET}/${name}/operstate`);
    if (!operstate.ok) continue;
    interfaces.push({
      name,
      mac: mac.value.trim(),
      up: ['up', 'unknown'].includes(operstate.value.trim()),
      addresses: withPrefix(addresses.value[name] ?? []),
    });
  }
  return { ok: true, value: { interfaces } };
}

/** Node gives no `cidr` for a netmask it cannot count; such an address has no prefix to report. */
function withPrefix(addresses: readonly HostAddress[]): Interface['addresses'] {
  return addresses.flatMap(({ family, address, cidr }) =>
    cidr === null
      ? []
      : [{ family, address, prefix: Number(cidr.slice(cidr.lastIndexOf('/') + 1)) }],
  );
}
