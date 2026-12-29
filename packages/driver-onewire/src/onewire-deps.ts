import type { OwserverClient } from './owserver-client.js';

/** What a test replaces in the `onewire` driver (basics/03 §1.1.6); absent means the real one. */
export interface OnewireDeps {
  readonly owserver?: (t: { readonly host: string; readonly port: number }) => OwserverClient;
}
