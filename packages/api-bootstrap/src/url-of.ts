/** What of a `ws` api's entry says its URL, its schema's defaults filled in (03 §7). */
export interface WsEntry {
  readonly publicUrl?: string | undefined;
  readonly listen: {
    readonly host: string;
    readonly port: number;
    readonly tls?: object | undefined;
  };
}

/** Listening on every address: no name a browser could open. */
const WILDCARD_HOSTS: ReadonlySet<string> = new Set(['0.0.0.0', '::']);

/**
 * The URL of a `ws` api (03 §7).
 *
 * @param browserHostname the hostname the browser asked for; stands in for a wildcard host
 */
export function urlOf(entry: WsEntry, browserHostname: string): string {
  if (entry.publicUrl !== undefined) return entry.publicUrl;
  const { host, port, tls } = entry.listen;
  const name = WILDCARD_HOSTS.has(host) ? browserHostname : host;
  // An IPv6 address is bracketed in a URL; the browser's hostname already is.
  const authority = name.includes(':') && !name.startsWith('[') ? `[${name}]` : name;
  return `${tls === undefined ? 'http' : 'https'}://${authority}:${String(port)}/`;
}
