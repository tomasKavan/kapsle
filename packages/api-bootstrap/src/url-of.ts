/** What of a `ws` api's entry says its URL, its schema's defaults filled in (03 §7). */
export interface WsEntry {
  readonly publicUrl?: string | undefined;
  readonly listen: {
    readonly host: string;
    readonly port: number;
    readonly tls?: object | undefined;
  };
}

/**
 * The URL of a `ws` api (03 §7).
 *
 * @param browserHostname the hostname the browser asked for; stands in for a wildcard host
 */
export function urlOf(entry: WsEntry, browserHostname: string): string {
  throw new Error(`NotImplemented: urlOf ${String(entry.listen.port)} at ${browserHostname}`);
}
