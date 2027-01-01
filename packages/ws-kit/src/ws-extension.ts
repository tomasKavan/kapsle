import type { Control, Value, WireEvent } from '@kapsle/client';

import type { ApiAddressDecl } from './api-address-decl.js';
import type { ApiRequestCtx } from './api-request-ctx.js';
import type { HttpRoute } from './http-route.js';
import type { IntrospectCtx } from './introspect-ctx.js';
import type { RequestCtx } from './request-ctx.js';
import type { ResponseCtx } from './response-ctx.js';
import type { Session } from './session.js';

/** A WS extension as created at the api's start (33 §7). */
export interface WsExtension {
  /**
   * Async init that `create` can't do (33 §7). The api awaits it in list order, within its own
   * `configure`; a rejection fails that one. No `stop` follows a rejection, so open nothing here
   * that has to be closed.
   */
  configure?(): Promise<void>;
  /** Control types it owns. */
  readonly messageTypes?: readonly string[];
  /** Throw `ws.refusal(code)` to close the connection with that code. */
  onConnection?(session: Session): Promise<void>;
  /** Gets the control messages of its types, once the session is open. */
  onMessage?(session: Session, msg: Control): void | Promise<void>;
  /**
   * The one place to clean up (33 §7). When the connection ends, before or after the server hello,
   * every extension whose place in the list was reached gets it once, also one that refused, threw
   * or has no `onConnection`. A running `onConnection` settles first.
   */
  onClose?(session: Session): void;
  /** Runs in list order before a request is relayed; may change `ctx.msg` or refuse (33 §7). */
  beforeRequest?(ctx: RequestCtx): void | Promise<void>;
  /** Runs in reverse list order before the response goes out; may change `ctx.res`. */
  afterRequest?(ctx: ResponseCtx): void;
  /** Runs in list order before an `$introspect` answer goes to a session (33 §7). */
  beforeIntrospect?(ctx: IntrospectCtx): void;
  /** Runs in reverse list order; may change `ctx.payload`. */
  afterIntrospect?(ctx: IntrospectCtx): void;
  /** Runs in reverse list order on each event going out; `null` drops it for this session. */
  onPush?(session: Session, push: WireEvent): WireEvent | null;
  /** Its HTTP routes (33 §8). */
  httpRoutes?(): readonly HttpRoute[];
  /** Its keys of the mDNS TXT record (33 §8). */
  mdnsTxt?(): Readonly<Record<string, string>>;
  /** Its own `$ext.<id>.…` addresses (33 §4). */
  readonly apiAddresses?: readonly ApiAddressDecl[];
  /** Answers `GET`, `SET` and `CALL` on them, after every `beforeRequest`. */
  onApiRequest?(ctx: ApiRequestCtx): Promise<Value>;
  /**
   * On the api's `stop`, not on `drain`: a request in flight may need the extension (33 §2.1). Runs
   * after the sessions are closed and ws-kit dropped its subscriptions and callbacks (33 §7).
   * The api has 3 s for its whole `stop` (02 §8): ws-kit waits a part of it for all extensions
   * together, then logs a `warn` and goes on.
   */
  stop?(): Promise<void>;
}
