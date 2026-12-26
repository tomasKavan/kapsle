import type { IncomingMessage } from 'node:http';
import { BlockList, isIP } from 'node:net';

/** A request as the client made it, after `trustedProxies` (33 §8). */
export interface Forwarded {
  readonly ip: string;
  readonly scheme: 'http' | 'https';
  /** As sent, not yet checked. */
  readonly host: string | undefined;
}

/** A dual-stack socket reports an IPv4 peer as `::ffff:a.b.c.d`; a zone id means nothing here. */
function plain(address: string): string {
  const bare = address.replace(/%.*$/, '');
  const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/i.exec(bare)?.[1];
  return mapped ?? bare;
}

function family(address: string): 'ipv4' | 'ipv6' | undefined {
  const version = isIP(address);
  if (version === 0) return undefined;
  return version === 4 ? 'ipv4' : 'ipv6';
}

function blockList(entries: readonly string[]): BlockList {
  const list = new BlockList();
  for (const entry of entries) {
    const [, address = '', prefix] = /^([^/]*)(?:\/(\d{1,3}))?$/.exec(entry) ?? [];
    const type = family(address);
    if (type === undefined) throw new Error(`trustedProxies: '${entry}' is no IP or CIDR`);
    // peers are compared unmapped, so a mapped entry must be too
    const single = plain(address);
    if (prefix === undefined) list.addAddress(single, single === address ? type : 'ipv4');
    else list.addSubnet(address, Number(prefix), type);
  }
  return list;
}

/** The items of a comma-separated header, in order. */
function items(req: IncomingMessage, name: string): string[] {
  return (req.headersDistinct[name] ?? [])
    .flatMap((value) => value.split(','))
    .map((item) => item.trim())
    .filter((item) => item !== '');
}

/**
 * Reads a request's `X-Forwarded-*` headers, believed only from a trusted proxy.
 *
 * @throws Error when an entry of `trustedProxies` is no IP or CIDR
 */
export function createForwarding(
  trustedProxies: readonly string[],
  tls: boolean,
): (req: IncomingMessage) => Forwarded {
  const trusted = blockList(trustedProxies);
  const isTrusted = (address: string): boolean => {
    const type = family(address);
    return type !== undefined && trusted.check(address, type);
  };

  /** The rightmost address of the chain that is no trusted proxy. */
  const client = (peer: string, chain: readonly string[]): string => {
    let ip = peer;
    for (const entry of chain.toReversed()) {
      if (!isTrusted(ip)) break;
      const address = plain(entry);
      // nothing left of an unreadable entry can be believed
      if (family(address) === undefined) break;
      ip = address;
    }
    return ip;
  };

  return (req) => {
    const peer = plain(req.socket.remoteAddress ?? '');
    const own = { ip: peer, scheme: tls ? 'https' : 'http', host: req.headers.host } as const;
    if (!isTrusted(peer)) return own;
    // the rightmost value is the one the nearest proxy wrote
    const proto = items(req, 'x-forwarded-proto').at(-1)?.toLowerCase();
    return {
      ip: client(peer, items(req, 'x-forwarded-for')),
      scheme: proto === 'http' || proto === 'https' ? proto : own.scheme,
      host: items(req, 'x-forwarded-host').at(-1) ?? own.host,
    };
  };
}
