import type { KapsleClient } from '../../kapsle-client.js';
import type { Value } from '../../value.js';

/** A client and the world behind its api. */
export interface KapsleClientHarness {
  /** Open. */
  readonly client: KapsleClient;
  /** Two settable addresses of one device, both `false` at the start. */
  readonly addresses: readonly [string, string];
  /** The device tail that covers both. */
  readonly device: string;
  /** A pattern that covers both. */
  readonly pattern: string;
  /** An address whose requests fail. */
  readonly failing: string;
  /** The driver changes a value by itself. */
  change(address: string, value: Value): Promise<void>;
  /** The connection is lost; resolves once the client knows. */
  drop(): Promise<void>;
  /** Resolves once the client is `open` again. */
  restore(): Promise<void>;
}

/**
 * What every `KapsleClient` promises (33 §13.1).
 *
 * @param make a new harness for each case
 */
export function kapsleClientContract(
  make: () => KapsleClientHarness | Promise<KapsleClientHarness>,
): void {
  throw new Error(`NotImplemented: kapsleClientContract(${make.name})`);
}
