/** The HTTP upgrade of a session, after `trustedProxies` (33 §8). */
export interface Upgrade {
  readonly ip: string;
  readonly headers: Readonly<Record<string, string>>;
}
