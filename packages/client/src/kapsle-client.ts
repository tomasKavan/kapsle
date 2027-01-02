import type { CallOptions } from './call-options.js';
import type { ClientState } from './client-state.js';
import type { Control } from './control.js';
import type { ServerHello } from './server-hello.js';
import type { Value } from './value.js';
import type { WireEvent } from './wire-event.js';

/** One session with a WS API (33 §3.1). A failed request rejects with `ClientError`. */
export interface KapsleClient {
  readonly state: ClientState;
  /** `null` until the first server hello. */
  readonly hello: ServerHello | null;
  get(address: string, opts?: CallOptions): Promise<Value>;
  /** Resolves with the echo of the driver. */
  set(address: string, payload: Value, opts?: CallOptions): Promise<Value>;
  call(address: string, payload?: Value, opts?: CallOptions): Promise<Value>;
  /** @returns the unsubscribe */
  subscribe(address: string, on: (e: WireEvent) => void): () => void;
  /**
   * Sends a control message of an extension. Dropped while not `open`: what the next connection must
   * know belongs in the `hello` of `ClientConfig`.
   */
  send(msg: Control): void;
  /** @returns removes `fn` */
  onState(fn: (s: ClientState) => void): () => void;
  /** Connects now instead of waiting for the next attempt. Does nothing when it does not wait. */
  reconnect(): void;
  close(): void;
}
