# 33 — WS API

## 1. Scope

The WS API (`api-ws`, config `type: ws`) is kapsle's own api. It relays internal messaging (05) over a WebSocket to the Inspector UI (34), the shell app (31), other PLCs (09 §3.12, 19 §7) and scripts. It is a relay api (29 §2): this file specialises 29 and does not restate it.

`ws-kit` is its base, and the Home API's (35): connection, messages, relay, subscriptions and the extension host. §2–§7 are `ws-kit`; what belongs only to the WS API says so.

**Not here:**

- Who the caller is and what they may do — 30, the `auth` and `acl` extensions. Here only that an api must name who decides it (§7.1).
- Session language and resolving `LocalizedText` — 32, the `l10n` extension.
- The Inspector SPA, its HTTP routes and its data — 34, the `inspector` extension.
- Which package holds which part — basics/01 §1.1.

```yaml
apis:
  ws:
    type: ws                        # listens on 8401; TLS by listen.tls (29 §9)
    drivers: ['*', main]
    publicUrl: https://byt3.t86.cz:8401
    extensions:
      - { use: auth, config: { idp: auth } }
      - { use: acl,  config: { idp: auth } }
      - { use: l10n, config: { defaultLang: cs } }   # after acl — 32 §5
      - { use: inspector }                           # the Inspector — 34 §2
```

## 2. Connection

```
client                                        ws-kit
 ── HTTP upgrade ───────────────────────────▶
 ── { type: 'hello', v: 1, … } ─────────────▶
                                              onConnection of each extension, in list order
 ◀────── an extension's own messages ──────▶   e.g. 30 §9.1: auth_required, auth, auth_ok
 ◀── { type: 'hello', v: 1, apiId, … } ─────   the session is open
 ── requests ───────────────────────────────▶
```

- **Origin.** ws-kit accepts an upgrade with any `Origin`: a web page served from elsewhere is a client like any other. Whether its caller may connect is for the extension with the role `auth` (§7.1), which finds the header in `session.upgrade.headers`.
- **The client hello** is the first message, within 10 s. ws-kit reads `v` and `client`; other keys belong to the extensions that document them (32's `lang`).
- **Extensions in list order.** Each `onConnection` may exchange its own control messages with the client (§7) and may reject. A rejection closes the connection with the extension's code; the following extensions do not run.
- **The server hello** opens the session. Nothing but control messages before it.
- **The seam.** The HTTP server does the upgrade and hands the socket to the session protocol as a `WireConnection`. Everything from the client hello on is in `acceptConnection`; Tier 1 calls it with a fake (§13.1).

```ts
// ws-kit
interface WireConnection {
  send(frame: string): void;
  onFrame(cb: (frame: string) => void): void;
  onClose(cb: (code: number, reason: string) => void): void;
  close(code: number, reason?: string): void;
}
acceptConnection(conn: WireConnection): void;     // the hello timer, extensions in list order, then requests
```

```ts
// @kapsle/client — wire types
// an intersection: as an interface it fails for a user of the package without `exactOptionalPropertyTypes`
type ClientHello = Readonly<Record<string, Value>> & {   // the extensions' keys, e.g. lang (32)
  readonly type: 'hello';
  readonly v: 1;                        // wire protocol version (§12)
  readonly client?: string;             // e.g. 'inspector/1.4.0' — for logs only
};

interface ServerHello {
  readonly type: 'hello';
  readonly v: 1;
  readonly apiId: string;               // the SPA warns before a change reloads this api (03 §7)
  readonly kapsleVersion: string;     // a remote's version, checked by 19 §7
  readonly session: string;             // the session id, sent inside as Origin.client (§5)
  readonly limits: Limits;
}

interface Limits {
  readonly maxMessageBytes: number;     // 1 MiB — a message from the client
  readonly maxSubscriptions: number;    // 10 000 per session
  readonly defaultTimeoutMs: number;    // 5 000
  readonly maxTimeoutMs: number;        // 600 000
}
```

The one list of close codes — an extension uses codes from it and adds none of its own.

| Code | When |
|---|---|
| 1001 | the api drains or stops (§2.1) |
| 1003 | a binary frame |
| 1009 | a message above `maxMessageBytes` |
| 4400 | not JSON; not a message of §3; no hello first; a request before the server hello |
| 4408 | no hello within 10 s (30 uses it for `auth` too) |
| 4426 | `v` not supported (§12) |
| 4401 | not authenticated: no valid token, cookie or signature (30 §9.1) |
| 4403 | the session was revoked or the principal disabled (30 §9.1) |
| 4410 | the access token expired and was not renewed (30 §9.1) |
| 4429 | the client does not read its events (§6.3) |

### 2.1. Drain and stop

What ws-kit does in the two steps of 29 §3:

| | `drain` | `stop` |
|---|---|---|
| listener | closes the port and withdraws mDNS (§8) | — |
| connection before the server hello | closed with 1001 | — |
| open session | stays; its events and control messages go on | closed with 1001 |
| new request on it | `not-ready`; no hook runs, no driver sees it | — |
| new HTTP request on a connection still open | 503 with an empty body | connection closed |
| request in flight, WebSocket or HTTP | waited for, 2 s for all together | dropped: the client sees `connection-lost` (§3.1) |
| extensions | nothing: a request in flight may need them | cleaned up (§7), after the sessions are closed |

```text
drain at 0 s; request 7 in flight, timeoutMs 10 000
0.5 s  → request 8                         ← 8: not-ready
1.2 s  ← 7: ok; nothing in flight          → drain resolves, stop closes with 1001
or 7 is not answered                       → drain resolves at 2 s, stop closes with 1001
```

## 3. Messages

The messages of 05 §2, as JSON text frames, with three differences:

| Field | Inside (05 §2) | On the wire |
|---|---|---|
| `origin` | stamped by `main` | not sent; the api builds it (§5) |
| `deadline` | absolute | `timeoutMs`, relative — the client's clock may differ |
| `v` | on every message | once, in the hello |

```ts
// @kapsle/client — wire types; `Method` and `ResponseError` (05 §2) are defined here too
type ApiAddress = `$${string}`;                                   // §4

interface WireRequest {
  readonly id: string;
  readonly address: string;                                       // a driver's address (05 §3) or an ApiAddress
  readonly method: Method;
  readonly payload?: Value;
  readonly options?: Readonly<Record<string, Value>>;
  readonly timeoutMs?: number;
  readonly proof?: WireProof;                                     // 30 §8.2 — the same request sent again after `proofNeeded`
}

interface WireProof {
  readonly nonce: string;                                         // from the `proofNeeded` error
  readonly kind: 'uv' | 'pin' | 'ack' | 'password';
  readonly keyId?: string; readonly sig?: string;                 // uv
  readonly pin?: string;                                          // pin
  readonly password?: string;                                     // password
}

type WireResponse =
  | { readonly re: string; readonly ok: true;  readonly body: Value }
  | { readonly re: string; readonly ok: false; readonly error: WireError };

interface WireEvent {
  readonly address: string;
  readonly seq?: number;                                          // absent: the api's own read (§6.2)
  readonly value?: Value;
  readonly error?: WireError;                                     // only on the api's own read; and from the client itself, §3.1
}

interface Control { readonly type: string; readonly [key: string]: Value }   // hello, extensions' messages

type WireError =
  | ResponseError                                                 // a driver's, as it is (29 §8)
  | { readonly kind: 'internal-error'; readonly ref: string }     // 29 §8
  | { readonly kind: string; readonly code: string; readonly detail?: string };  // a refusal: 'ws' below, or an extension's ('auth', 30)
```

```jsonc
→ { "id": "7", "address": "ONB:2.unipi.ro.04", "method": "SET", "payload": true, "timeoutMs": 3000 }
← { "re": "7", "ok": true, "body": true }
← { "address": "ONB:2.unipi.ro.04", "seq": 812, "value": true }
```

- **Kinds by their fields,** as inside: `type` → control, `method` → request, `re` → response, else an event.
- **Plain strings and numbers.** A client passes an address as it is written. ws-kit makes the branded `Address` (05 §2) when it parses a frame (basics/02 §3.1); an address that is neither a driver's nor the api's → `unknown-address`.
- **`id`** is the client's, unique among its requests in flight.
- **Order.** Responses in any order. Events for one address in order.
- **`maxMessageBytes`** limits what the client sends. What the api sends is not limited: an introspection can be larger.

| `{ kind: 'ws', code }` | When |
|---|---|
| `duplicate-id` | `id` of a request still in flight |
| `too-many-subscriptions` | above `maxSubscriptions` (§6.1) |
| `connection-lost` | client side only: the connection ended before the response, or was not open (§3.1) |

### 3.1. `KapsleClient`

What `@kapsle/client` gives a script or a browser module. One instance is one session.

```ts
// @kapsle/client
interface KapsleClient {
  readonly state: ClientState;                                      // 'connecting' (until the first server hello) | 'open' | 'reconnecting' | 'closed'
  readonly hello: ServerHello | null;                               // null until the first server hello
  get(address: string, opts?: CallOptions): Promise<Value>;
  set(address: string, payload: Value, opts?: CallOptions): Promise<Value>;
  call(address: string, payload?: Value, opts?: CallOptions): Promise<Value>;
  subscribe(address: string, on: (e: WireEvent) => void): () => void;   // returns the unsubscribe
  send(msg: Control): void;                                         // a control message of an extension, e.g. 32's `setLang`
  onState(fn: (s: ClientState) => void): () => void;
  reconnect(): void;                                                // ends the wait for the next attempt: connects now
  close(): void;
}
interface CallOptions { readonly timeoutMs?: number; readonly options?: Readonly<Record<string, Value>> }

function createClient(cfg: {
  readonly url: string;
  readonly hello?: () => Record<string, Value>;                     // extra hello keys (32's `lang`)
  readonly onControl?: (msg: Control) => void;
  readonly onClose?: (code: number) => void;                        // auth's 4401 → login (30)
  readonly proof?: (need: ProofNeed) => Promise<WireProof>;         // called on `proofNeeded`; the request is sent again
  readonly reconnect?: { readonly minMs: number; readonly maxMs: number };   // default 500 … 10 000, jittered
}): KapsleClient;

interface ProofNeed { readonly address: string; readonly method: Method; readonly kinds: readonly WireProof['kind'][]; readonly nonce: string; readonly exp: number }

function covers(pattern: string, tail: string): boolean;            // 05 §7, on plain strings
```

```ts
const client = createClient({ url: 'wss://byt3.t86.cz:8401/ws' });
client.subscribe('ONB:2.unipi.di', (e) => log(e.address, e.value));   // at once; ONB:2.unipi.di.01 false
client.onState((s) => { if (s === 'open') void readAll(client); });   // a get waits for 'open'
```

- **A failed request rejects with `ClientError`** carrying the `WireError`; a lost connection rejects what is in flight with `{ kind: 'ws', code: 'connection-lost' }`.
- **A request needs `open`.** In any other state `get`, `set` and `call` reject at once with `connection-lost` and are never sent later, as `link-down` inside (05 §8). `subscribe` does not wait: its `SUBSCRIBE` goes out after the server hello.
- **`send` needs `open` too.** In any other state the message is dropped: what the next connection must know belongs in `hello`. An answer, if the extension sends one, comes to `onControl`.
- **Subscriptions survive a reconnect:** the client subscribes again and the api sends the current value first (§6.2), so a handler sees the gap as one event.
- **An event reaches every handler whose address covers it:** the same driver, and `covers` on the tails. An address of the api (§4) covers only itself.
- **A refused `SUBSCRIBE`** calls the handler with `{ address, error }`, the address as subscribed. The subscription stays and is sent again after a reconnect.
- **After close code 4426 the client is `closed`;** after any other it reconnects. `onClose` hears every code, and the app may call `close()`. Example: 4403 → reconnect → 4401 → the login page (34 §3).
- **`reconnect()` acts only while the client waits for its next attempt,** also before the first server hello. When `open`, when `closed` and during an attempt it does nothing. The backoff does not change: when this attempt fails, the next wait is the same as if the wait had run out by itself.
- **`proof` is called once per request.** The request rejects with the `proofNeeded` error when there is no `proof`, when it rejects, or when the api answers `proofNeeded` again.
- **No optimistic state.** `set` resolves with the echo of the driver, as 09 §3.1 says.

## 4. Api addresses

An address that starts with `$` and has no `:` belongs to the api, not to a driver. ws-kit defines the ones below; an extension defines its own under `$ext.<its id>.` (§7). The hooks (§7) run on all of them as on any address.

| Address | Methods | |
|---|---|---|
| `$links` | GET, SUBSCRIBE | `[{ driver, up }]` — the drivers this api relays; not `kv`, not private links, not a driver outside driver-kit (§5) |
| `$upload` | CALL | a ref for one HTTP upload (§9) |

```jsonc
→ { "id": "1", "address": "$links", "method": "SUBSCRIBE" }
← { "re": "1", "ok": true, "body": null }
← { "address": "$links", "value": [{ "driver": "ONB", "up": true }, { "driver": "home", "up": true }] }
← { "address": "$links", "seq": 2, "value": [{ "driver": "ONB", "up": true }, { "driver": "home", "up": false }] }
```

- `$links` changes on `onLink` (29 §6). Its `seq` is the api's own counter.
- **A driver going down in `$links` is the only report of a gap** (29 §7). Up again, every subscription to it gets a fresh value (§6.2).
- **An extension's addresses** (`$ext.inspector.user.menu`, 34 §5) are answered by that extension (§7). Any other `$` address → `unknown-address`.

## 5. Relay

**Before the hooks** ws-kit removes from a `CALL` every member its argument schema marks `actor` (29 §5), so a client's value is never relayed, with or without `acl`. It finds them in the api's copy of the driver's introspection. The hooks get the request as sent in `ctx.sent`; what a hook writes into `ctx.msg` is relayed.

```jsonc
→ { "id": "7", "address": "home:device.local.12.lock", "method": "CALL", "payload": { "by": { "realm": "idp", "id": "u-1" } } }
// ctx.sent.payload           { "by": { "realm": "idp", "id": "u-1" } }
// ctx.msg.payload            {}                                              // relayed like this without `acl`
// ctx.msg.payload after acl  { "by": { "realm": "idp", "id": "u-42", … } }   // the session's user
```

What ws-kit does with a request after the `beforeRequest` hooks (§7):

| Step | |
|---|---|
| driver | must be relayed: in `drivers:` (its link is not `private`, 05 §4), not `kv` (29 §6), built on driver-kit — else `unknown-address` |
| reserved tail (`$…`) | only as listed below — else `unknown-address` |
| field marked `inClients: 'forbidden'` (09 §3.2) | `unknown-address`, as if it did not exist |
| a `CALL` (not `$refs`) whose field was not in the introspection before the hooks | `not-ready` while the api has no introspection of the driver, else `unknown-address` |
| a `CALL` (also `$refs`) with any key in `options` | `bad-payload`: no option is defined for a `CALL` (09 §3.7, §3.10), and `MessagingHandle.call` (05 §4) would lose it silently |
| `{ "$upload": ref }` in the payload | replaced by the uploaded bytes (§9) |
| `origin` | `{ instanceId: <apiId>, instanceType: 'api', client: <session id> }`: a `GET`, `SET` or `CALL` goes through `withClient(<session id>)` (05 §4). A subscription is shared by sessions (§6.1), so it has no `client` |
| `deadline` | now + `timeoutMs` (`defaultTimeoutMs` if absent), clamped to `maxTimeoutMs` |
| `id` | a new internal `MessageId`; the session maps it back to the client's |
| call progress | `<driver>:$getCallProgress.<client id>` becomes the internal id, `CallHandle.id` (05 §4, §7.2) |
| response | `afterRequest` hooks in reverse order; errors as 29 §8 |

The `options` of other methods (09 §3.7's `returnFields`, `since`) are relayed as they are.

The reserved tails (05 §3) a client reaches:

| Tail | Methods | |
|---|---|---|
| `$introspect` | GET, SUBSCRIBE | through the introspect hooks (§7) |
| `$unreachable` | GET, SUBSCRIBE | the list cut by the ACL (30 §5.3) |
| `$health` | GET, SUBSCRIBE | |
| `$refs` | CALL | 09 §3.13 |
| `$getCallProgress.<client id>` | GET, SUBSCRIBE | a call in flight of the same session |

Any other tail or method → `unknown-address`. `$subscriptions` is not listed: the driver would answer with what the api subscribes for all sessions.

- **An extension's private link** (§7) is relayed only when `drivers:` holds that driver too. Its `inClients: 'forbidden'` fields stay hidden either way.

```text
drivers: ['*', main] · auth { idp: auth }   GET auth:directory → relayed · CALL auth:openSession → unknown-address (forbidden)
drivers: [ONB]       · auth { idp: auth }   GET auth:directory → unknown-address, and no `auth` in $links
```

- **The ACL covers everything a client can see or ask for** (30 §5.3): a wildcard address or `returnFields: '*'` yields only the devices and fields the session may read; a response body is filtered by `afterRequest` like an introspection. When a session's grants grow, nothing is pushed: the client reconnects, or subscribes again, to see more.
- **A driver not built on driver-kit** — its introspection `type` is not `driver-kit` (09 §4) — is ignored: not relayed, not in `$links`, logged once when it links. ws-kit reads nothing of its introspection past `type`.

## 6. Subscriptions

### 6.1. Fan-out

- **One internal subscription per address** for the whole api, however many sessions want it. The last session to leave unsubscribes it (29 §6). A pattern or a device tail is one such address; its events reach its sessions by `covers` (05 §7).
- `SUBSCRIBE` answers `ok`, `body: null`, once the session is registered; the current value follows as an event (§6.2).
- A session's subscriptions end with the session, so a client that reconnects subscribes again. At most `maxSubscriptions` per session. A driver that answers `not-ready` when the api subscribes gets the subscription again once it is ready (29 §7).
- **`$introspect`** (05 §6) is subscribed like any address, `since` in `options`. The `afterIntrospect` and `onPush` hooks give each session its own payload (§7).

### 6.2. Events

- A driver's event goes out with its `seq`, after the `onPush` hooks.
- **An event without `seq` is the api's own read** — a `GET` ws-kit sends after a `SUBSCRIBE`, and for every subscription when its driver comes back (29 §7). It is dropped if a driver's event for that address arrived after the `GET` was sent. A failed read goes out as `error` (`unreachable`), never an old value. For a pattern or a device tail it is one `GET` per field covered, taken from the api's copy of the introspection.
- **`seq` only orders:** higher is newer, for the same address. A jump is not a loss — a session sees a subset of the driver's events, and §6.3 drops superseded ones. Loss only comes with a driver going down, and `$links` reports it.

```jsonc
→ { "id": "4", "address": "ONB:2.unipi.di.01", "method": "SUBSCRIBE" }
← { "re": "4", "ok": true, "body": null }
← { "address": "ONB:2.unipi.di.01", "value": false }               // the api's read
← { "address": "ONB:2.unipi.di.01", "seq": 1207, "value": true }   // the driver's event
```

### 6.3. Backpressure

- **Per session, per address, one event waits at most;** a newer one replaces it (as 05 §7.1).
- ws-kit writes to the socket while its buffer is under `highWaterBytes`; above it, events wait as above. Responses are never replaced and count to the buffer.
- A buffer above `highWaterBytes` for `stallMs` closes the connection with 4429 (§11).

## 7. Extension host

A WS extension is a plugin inside a ws-kit api (29 §2, 04 §5.2): created once at the api's start, with its own config and private links. auth, acl (30) and l10n (32) are extensions; ws-kit knows none of them.

An extension is a factory (04 §5.1a). Its kit, the `ws` namespace — also the kit of the `api` kind — is ws-kit's library: `ws.refusal` and what an api built on ws-kit uses (29 §1).

```ts
interface WsKit { readonly ws: { refusal(code: number, reason?: string): WsRefusal /* , the rest of ws-kit's API */ } }
type WsExtensionPlugin<C> = Plugin<WsExtensionDescriptor<C>, WsKit>;

const acl: WsExtensionPlugin<AclConfig> = ({ Values, ws }) => ({
  meta: { label: { en: 'ACL' } },
  config: Values.struct({ idp: Values.string({}) }),
  create: (ctx, cfg) => ({
    onConnection(session) { if (!session.state.auth) throw ws.refusal(4401, 'no auth'); },
  }),
});
```

```ts
// a ws-extension plugin, nestable (04 §5.2); declaredLinks are its private drivers (05 §9)
interface WsExtensionDescriptor<Config> extends Configurable<Config> {  // meta, config, rules, declaredLinks — 04 §5.1
  readonly role?: 'auth';                                             // decides who may connect — §7.1
  readonly needsPublicUrl?: true;                                     // the api's `publicUrl` must be set — §7.1
  create(ctx: ExtensionContext, config: Config): WsExtension;         // once, at the api's configure
}

interface WsExtension {
  configure?(): Promise<void>;                                     // async init `create` can't do; a rejection fails the api's `configure`
  readonly messageTypes?: readonly string[];                       // control types it owns, e.g. ['auth'] (30 §9.1)
  onConnection?(session: Session): Promise<void>;                  // throw `ws.refusal(code)` to close with its code
  onMessage?(session: Session, msg: Control): void | Promise<void>; // its types, once the session is open
  onClose?(session: Session): void;
  beforeRequest?(ctx: RequestCtx): void | Promise<void>;           // may change ctx.msg, or ctx.refuse(…)
  afterRequest?(ctx: ResponseCtx): void;                           // may change ctx.res
  beforeIntrospect?(ctx: IntrospectCtx): void;
  afterIntrospect?(ctx: IntrospectCtx): void;                      // filter or annotate ctx.payload
  onPush?(session: Session, push: WireEvent): WireEvent | null;    // events going out; null drops it
  readonly apiAddresses?: readonly ApiAddressDecl[];               // its own `$ext.<id>.…` addresses (§4)
  onApiRequest?(ctx: ApiRequestCtx): Promise<Value>;              // GET, SET, CALL on them, after every beforeRequest
  httpRoutes?(): readonly HttpRoute[];                             // §8
  mdnsTxt?(): Readonly<Record<string, string>>;                    // §8, e.g. nodeId and key fingerprint (30 §12)
  stop?(): Promise<void>;
}

interface Session {
  readonly id: string;
  readonly hello: ClientHello;
  readonly upgrade: { readonly ip: string; readonly headers: Readonly<Record<string, string>> };  // after trustedProxies (§8)
  readonly state: Record<string, unknown>;          // memory only; one key per extension, e.g. state.auth (30 §9.1)
  send(msg: Control): void;
  receive(type: string, timeoutMs: number): Promise<Control>;   // only inside onConnection
  close(code: number, reason?: string): void;
}

interface WsRefusal extends Error { readonly code: number; readonly reason?: string }   // made by `ws.refusal(code, reason?)` — the `ws` kit

interface RequestCtx {
  readonly session: Session;
  readonly sent: WireRequest;                       // as the client sent it, `actor` members included (§5)
  msg: WireRequest;                                 // what is relayed
  refuse(error: { kind: string; code: string; detail?: string }): void;
}
interface ResponseCtx { readonly session: Session; readonly msg: WireRequest; res: WireResponse }
interface IntrospectCtx { readonly session: Session; readonly driver: DriverId; payload: Value }

interface ApiAddressDecl {
  readonly pattern: string;                         // '$ext.inspector.user.*' — a trailing '*' matches one or more segments
  readonly methods: readonly ('GET' | 'SET' | 'CALL' | 'SUBSCRIBE')[];
  readonly access?: { readonly read?: Privilege; readonly write?: Privilege; readonly call?: Privilege };   // 09 §3.2; absent ⇒ its defaults
  readonly self?: true;                             // serves only the caller's own data: any signed-in principal, no grant (30 §5.3)
}
interface ApiRequestCtx { readonly session: Session; readonly msg: WireRequest; refuse(error: { kind: string; code: string; detail?: string }): never }

interface DriverAccess extends Pick<MessagingHandle, 'get' | 'set' | 'call'> {   // 05 §4: a failure is a Response, nothing rejects
  subscribe(address: Address, cb: (e: WireEvent) => void): Subscription;
  unsubscribe(sub: Subscription): void;
  onLink(cb: (driver: DriverId, up: boolean) => void): void;
}
interface Subscription { readonly address: Address }   // each `subscribe` makes its own; two on one address both get its events

interface ExtensionContext extends DriverAccess {   // its own DriverAccess is the api's view: what clients see, without the hooks
  readonly api: { readonly id: ApiId; readonly publicUrl: string; readonly extensions: readonly string[] };   // the ids in the api's list, in its order
  readonly plugins: PluginRegistry;                 // the api process's own — 04 §6.2; the Inspector's plugins (34 §2)
  introspection(): ReadonlyMap<DriverId, DriverKitIntrospection>;   // every relayed driver whose introspection has come
  onIntrospection(cb: (driver: DriverId, introspection: DriverKitIntrospection | undefined) => void): void;   // new or changed; undefined: not relayed any more
  private(driverId: DriverId): DriverAccess;        // one of its own declaredLinks; any other id throws
  // the api's kv link (02 §5) behind a prefix: keys land as ext.<id>.<key> in api.<apiId> (10 §2)
  readonly kv: KvClient;                            // 10 §4
  publish(address: ApiAddress, value: Value, to?: (s: Session) => boolean): void;   // to sessions subscribed to one of its addresses
  readonly log: Logger;                             // 07
}
```

- **`configure`.** Every api on ws-kit creates all its extensions, then awaits their `configure` one by one in list order, as a part of its own `configure`. So 02 §8 holds: 30 s for all together, and it never waits for a driver. After a rejection the next ones are not configured and no `stop()` is called, so `configure` opens nothing that has to be closed.

```text
extensions: [auth, inspector, l10n]      all three are created
auth has no `configure` · inspector rejects → the api's `configure` rejects with the same error;
                                              l10n is not configured, the api never listens
```

- **Onion order.** `onConnection` and `before*` run in list order; `after*` and `onPush` in reverse. `session.state` is how one extension leaves typed data for the next (auth → acl); each extension exports the type of its key.
- **Control messages.** During `onConnection` the client sends only what the running extension `receive`s; anything else closes with 4400. Once the session is open, a control message goes to `onMessage` of the extension owning its `type` (30's renewal); an unowned type is ignored. Two extensions claiming one type fail the api's `start`.
- **`onClose` is the one place to clean up.** When the connection ends, before or after the server hello, every extension whose place in the list was reached gets it once: also one that refused or threw, and one without `onConnection`. If its `onConnection` still runs, it gets `onClose` after that settles, so nothing is added after the cleanup. Extensions not reached get nothing. Example: `auth` passes, `acl` refuses → `onClose` of `auth` and `acl`, not of `l10n`.
- **Memory only.** An extension keeps sessions and caches in memory. What must outlive a restart lives in `ctx.kv` (the Inspector's data, 34 §5) or in a driver it links privately (`driver-auth`, 30).
- **Own addresses.** Every pattern starts with `$ext.<the extension's id>.`; another prefix, or two extensions' patterns overlapping, fail the api's `start`. A method not declared → `unknown-address`. `SUBSCRIBE` is ws-kit's: it records the session and answers with a read through `onApiRequest` (§6.2); later values come from `publish`.
- **One entry per extension id** in an api's list; a second fails `start`, because both would share `ext.<id>.` in `kv`.
- **The api's view** reaches the drivers in `$links` and the addresses §5 relays; anything else answers `unknown-address`. Its requests carry the api's `Origin`, without `client`, and run no hook, so `acl` does not check them. An `actor` member the extension writes is relayed.
- **Its introspection** is always the full form, with changes merged in and `inClients: 'forbidden'` fields left out. While a driver is down, its last one stays until a new one comes.
- **A subscription of an extension** works like a session's (§6): it shares the one internal subscription, starts with the current value, and gets a fresh one when the driver is back. An event without `seq` is the api's own read; a failed read comes as `error`. In the api's view an address clients do not reach, from the start or later, gives `{ address, error }` with `unknown-address` once, and the subscription ends.

```ts
// acl: follow the hierarchy of a home driver (30 §5.3)
ctx.subscribe(address(home, tail('manage', 'hierarchyRev')), (e) => { if (e.error === undefined) void reload(home); });
const res = await ctx.call(address(home, tail('manage', 'listHierarchy')));   // { ok: true, body } or { ok: false, error }
```

- **Private links** (`declaredLinks`, 04 §8) join the api's links. A driver that is not in `drivers:` too is not relayed (§5) and not in `$links`. `ctx.private(id)` reaches it in both cases, `inClients: 'forbidden'` fields included. It serves that driver's addresses only; another driver's → `unknown-address`.
- **A hook that throws:** in `onConnection` (not a `WsRefusal`) → close 1011; in `beforeRequest`/`afterRequest` → the request answers `internal-error` with a ref (29 §8); in `onPush` → the event is dropped; in a route's `handle` (§8) → 500 with an empty body. Each is logged.
- **Cleanup by ws-kit:** in the api's `stop`, not in `drain` (§2.1), it drops every subscription and callback of an extension, then calls its `stop()`. An api has no reload (29 §3), so an extension has none either.
- **In config:** `extensions: Values.array(Values.plugin('ws-extension'))` — list order is the onion order. `main` checks each one's config and adds its `declaredLinks` to the api's links (04 §8). The WS API takes its list from config (§1); the Home API fixes auth and acl (35).

### 7.1. Who may connect

Exactly one extension of a WS API has `role: 'auth'`. An api is open only when its config says so, never because something is missing.

```yaml
extensions: [{ use: inspector }]                                      # issue: no extension decides who may connect
extensions: [{ use: public }, { use: inspector }]                     # open to everyone
extensions: [{ use: auth, … }, { use: acl, … }, { use: inspector }]   # a login — 30
extensions: [{ use: acme.ldap, … }, { use: inspector }]               # a plugin with `role: 'auth'`
```

```ts
// api-ws — checked with the config (04 §5.1), so also by `kapsle config check` and `validate`
rules: (config, nested) => {
  // not exactly one `role: 'auth'`                  → { path: ['extensions'], code: 'rule' }
  // one with `needsPublicUrl`, and no `publicUrl`   → { path: ['publicUrl'],  code: 'rule' }
}
```

- **The role is the extension's own word.** Nothing lists ids, so a plugin takes the place of `auth` by setting it. `acl`, `l10n` and `inspector` have no role: they do not decide who the caller is.
- **What it leaves.** An extension with the role sets `session.state.auth` with at least a string `principal` (30 §9.1). Only `public` leaves it absent, and that is how others see an open api: `inspector` raises its banner (34 §5), `acl` refuses the connection.
- **`public`** (built in, `api-ws`) has no config and no hooks. Every client may connect, a web page from any site included, and do everything the api relays, `main`'s package and config methods too. What keeps others away is then the network alone. A browser inside it does not count as that: a page from the internet, open in it, reaches the node.
- **WebSocket only.** ws-kit's own HTTP routes (§8) send no CORS headers, so a page from elsewhere cannot use `/upload`. An extension may send them on a route of its own (30 §7.6).

## 8. HTTP

One listener serves the WebSocket and a few HTTP routes. There is no REST copy of the API.

| Path | Method | |
|---|---|---|
| `/ws` | GET + upgrade | the WebSocket (§2) |
| `/upload` | POST | §9 |
| `/health` | GET | `200 { "ok": true }`, no auth |
| `/node-ca.crt` | GET | the node's certificate authority, with a generated certificate (§10.1) |
| an extension's routes | its own | under the path it names (30: `/auth/*`; 34 §2: `/` and `/ui/*`) |

Anything else is 404.

```ts
// ws-kit — `Request` and `Response` are the web ones, Node's globals, not 05 §2's
interface HttpRoute {
  readonly method: 'GET' | 'POST';
  readonly path: string;            // '/auth/login'; a trailing '*' matches the rest, also an empty one: '/ui/*'
  handle(req: Request, from: { readonly ip: string }): Promise<Response>;   // `ip` as in session.upgrade
}

// a test needs no socket
const res = await route.handle(new Request('https://byt3.t86.cz/auth/login?next=/ui/'), { ip: '10.0.0.7' });
```

- **`req.url`** has the scheme and host the client used, after `trustedProxies`: `https:` means TLS to us or to a trusted proxy (30 §3.4).
- **The longest path wins** within one extension: `/ui/plugins.json` before `/ui/*`. The query is not part of the match.
- **The body** is read before `handle` is called; above `maxMessageBytes` (§11) → 413.
- **Two claims on one path** fail the api's `start`: the same method and path twice in one extension, or a path that overlaps ws-kit's or another extension's.
- **`trustedProxies`** (IPs or CIDRs): only a request from one of them has its `X-Forwarded-For`, `-Proto` and `-Host` believed. `session.upgrade.ip` is the client after them.
- **mDNS** (`mdns`, on by default): advertises `_kapsle._tcp` with TXT `apiId`, `v`, `path=/ws`, plus every extension's `mdnsTxt()`. An HTTP GET whose `Host` is a `.local` name gets 308 to the same path on `publicUrl` (30 §12); an upgrade is not redirected. Without `publicUrl` in config there is no redirect: the page is served on the `.local` name.

## 9. Uploads

Bytes larger than a message — a `.tgz` for `installPackage` (03 §2.5, 04 §12) — go over HTTP, on a ref the session asked for over WS. The `$upload` call passes the hooks like any request, so the session is authenticated; the call that uses the bytes is checked as usual.

```
→ $upload CALL { maxBytes: 4813000, sha512?: "sha512-…" }   → { ref: "u-81", exp: 1793376600 }
POST /upload   X-Kapsle-Upload: u-81   (raw body)      → 200 { size: 4812931, sha512: "sha512-…" }
→ main:inspectPackage { source: { tarball: { "$upload": "u-81" } } }   → report, the user confirms its integrity
→ main:installPackage { source: { tarball: { "$upload": "u-81" } } }   → the same bytes
```

- **The ref** is 128 random bits, valid 10 min, and only for the session that asked. It travels in a header, never in a URL (30 §9.1).
- **One stored POST per ref.** `Content-Length` is required and must not exceed `maxBytes`; a given `sha512` is checked. Only a 200 stores bytes, and they do not change after it. After 411, 413 or a cut connection nothing is kept and the ref can be POSTed again. While one POST is arriving, another gets 409.
- **`sha512`** is `sha512-<base64>`, the form of npm's `integrity`, so a client can compare the answer with the `integrity` of the report (03 §2.5). Another form in `$upload` → `bad-payload`.
- **Swap at relay** (§5): `{ "$upload": ref }` anywhere in a payload becomes the bytes, a `bytes` value (06). The driver never sees HTTP. The ref can be used any number of times until it expires, within the next rule.
- **Bytes in flight.** The unanswered requests of a session carry at most `upload.maxBytes` × `upload.maxRefs` uploaded bytes, each occurrence of a ref counted. A request that would pass it → `upload-limit`, before a file is read. An answer frees the bytes of its request, except `deadline-exceeded`: the driver may still hold them, so they count until the ref is removed.
- **Where:** a temporary file in `<state dir>/tmp/uploads/<apiId>/` (`ctx.stateDir`, 05 §10) — flash, not tmpfs, and not `/tmp`, which a service has private (basics/01 §3.5). Removed when the ref expires, the session closes or the api stops; at start an api empties its own directory, never another api's.
- **Inside the daemon** the bytes travel as a `bytes` value, up to `upload.maxBytes`: a message between two workers of one process has no other limit (05).

```text
maxBytes 50 MiB, maxRefs 2 → 100 MiB per session; u-81 holds 40 MiB
a payload with u-81 three times                     → upload-limit (120 MiB)
a payload with u-81 twice                           → relayed, 80 MiB in flight
another with u-81, before the first is answered     → upload-limit
the same after the answer                           → relayed
```

| POST answer | When |
|---|---|
| 200 `{ size, sha512 }` | stored |
| 404 | unknown or expired ref |
| 409 | the ref already has its bytes, or another POST of it is arriving |
| 411 / 413 | no `Content-Length` / above `maxBytes` |
| 422 | `sha512` differs; the ref is removed |

| `{ kind: 'ws', code }` | When |
|---|---|
| `upload-too-large` | `$upload` with `maxBytes` above `upload.maxBytes` |
| `upload-limit` | the session already holds `upload.maxRefs` refs, or a request would pass its limit of bytes in flight |
| `upload-unknown` | `{ "$upload": ref }` not of this session, expired, or without bytes |

## 10. Config

```ts
const WsApiConfig = Values.struct({
  listen: Values.optional(Values.struct({                                    // 29 §9
    host: Values.string({ default: '0.0.0.0' }),
    port: Values.uint16({ default: 8401 }),
    tls:  Values.optional(Values.union('source', {                           // §10.1
      generated: Values.struct({}),
      files:     Values.struct({ certFile: Values.string(), keyFile: Values.string() }),
    })),
  })),
  publicUrl:      Values.optional(Values.string({ label: 'Public URL', hint: 'https://byt3.t86.cz:8401' })),
  trustedProxies: Values.array(Values.string({ label: 'IP or CIDR' }), { default: [] }),
  onlyProxies:    Values.bool({ default: false }),                            // §10.1; with no `trustedProxies` an issue
  mdns:           Values.bool({ default: true }),
  extensions:     Values.array(Values.plugin('ws-extension'), { default: [] }),   // §7
  limits: Values.optional(Values.struct({                                    // §11 — defaults there
    maxSessions, maxMessageBytes, maxSubscriptions, defaultTimeoutMs, maxTimeoutMs, highWaterBytes, stallMs,
  })),
  upload: Values.optional(Values.struct({ maxBytes: Values.uint32({ default: 50 * 2 ** 20 }), maxRefs: Values.uint8({ default: 2 }) })),
});
```

- **`publicUrl`** is the one origin of the session cookie, the OIDC redirect and the passkey RP ID (30 §12); `auth` needs it (§7.1). Absent: the api answers on every address it listens on, and `ctx.api.publicUrl` is `http(s)://<hostname>:<port>`, a name to show and not the only address.
- **`extensions`** has no usable default: an empty list is an issue (§7.1).
- Bootstrap creates a WS API with `listen`, `publicUrl` and the extensions `public` and `inspector` (03 §6.3); the SPA derives its URL from them (03 §7).
- The Home API's config is its own (35); it reuses `listen`, `publicUrl`, `trustedProxies`, `onlyProxies`, `mdns` and `limits` with its own defaults.

### 10.1. TLS

| How the node is reached | `listen.tls` | Also |
|---|---|---|
| by address or local name | `{ source: generated }` | — |
| by the admin's own domain | `{ source: files, certFile, keyFile }` | files of any tool, e.g. certbot |
| through a reverse proxy | absent, or either of the above | `trustedProxies`, `onlyProxies: true` |
| without TLS | absent | `auth` cannot be set up (30 §3.4) |

**Generated.** The node is a small certificate authority for itself. The files are in `<state dir>/tls/`, mode 0600, one set per node for all its apis. Whoever needs them first makes them, with an exclusive create.

```text
node-key.pem               ECDSA P-256, made once — also 30's node key (30 §11.1)
node-ca.pem                CN "kapsle <hostname>", 20 years, signed by node-key
server.pem, server-key.pem signed by node-ca, 397 days, own P-256 key
```

- **Why an authority and not one self-signed certificate.** A browser shows a warning for both. But Safari on a phone is known to refuse `wss://` to a self-signed certificate also after the user accepted the warning, and only an authority can be installed there as trusted. Once it is installed, there is no warning and the server certificate can change without notice.
- **Why P-256.** Browsers do not accept an Ed25519 certificate.
- **Names.** The server certificate holds the hostname, `<hostname>.local`, `localhost`, the host of `publicUrl`, and every address of the machine, as far as the constraints below allow them. It is made again when one is missing, 30 days before its end, and when the clock is outside its dates; checked at start and every hour. Otherwise it is kept over a restart, so a browser that accepted it does not ask again.
- **Limits of the authority.** Whoever installs it trusts a key that lies on this node. So `node-ca.pem` has critical name constraints: the hostname when it was made, `local`, `lan`, `home.arpa`, `internal`, and the private and link-local address ranges. It cannot vouch for a site on the internet. Without `trustedProxies`, a `publicUrl` outside them is an issue at `['publicUrl']`: such a name needs `files`, or a proxy that holds it.
- **`GET /node-ca.crt`** serves `node-ca.pem` as `application/x-x509-ca-cert`, while the source is `generated`. It is public.
- **The fingerprint** is the SHA-256 of the node key's public part (SPKI). It is the one 30 shows and pins (§12 there). At start ws-kit logs it, and the SHA-256 of the server certificate, which is what a browser shows.

**Files that change.** ws-kit reads the modification time of both files every 60 s, through symlinks. After a change it loads the pair and, when certificate and key match, calls `setSecureContext`: open connections stay, new ones get the new certificate. A pair that does not load or match keeps the old one; it is logged once as `warn` and tried again at the next check, because a tool may be halfway through writing. A certificate with less than 14 days left is a `warn` once a day.

**Only the proxy.** With `onlyProxies`, a TCP connection from an address that is not in `trustedProxies` is closed before anything is read, and mDNS is off. A proxy on the same machine is listed as `127.0.0.1`. Plain `http` from the proxy to the node is allowed; across a LAN, passwords and tokens are then readable there, so `generated` is recommended: the proxy trusts `node-ca.pem`.

## 11. Keepalive and limits

- **Ping** every 30 s from ws-kit; no pong within 30 s ends the connection. A client may ping too.

| Limit | Default | Over it |
|---|---|---|
| `maxSessions` | 64 | upgrade answered 503 |
| hello | 10 s | close 4408 |
| `maxMessageBytes` | 1 MiB | close 1009 |
| `maxSubscriptions` | 10 000 per session | `ws/too-many-subscriptions` |
| `defaultTimeoutMs` / `maxTimeoutMs` | 5 000 / 600 000 | clamped |
| `highWaterBytes` | 1 MiB | events wait, coalesced (§6.3) |
| `stallMs` | 30 000 | close 4429 |

`maxMessageBytes`, `maxSubscriptions` and the timeouts are sent in the server hello (§2).

## 12. Versioning

- **The wire `v`** (§2) covers §2–§9: message shapes, api addresses, close codes. Within one `v` only additions — a new optional field, a new control `type`, a new api address. Clients ignore what they do not know.
- **An incompatible change is a new `v`.** ws-kit may speak several; a hello with one it does not speak gets `{ "type": "unsupported", "v": [1] }` and close 4426.
- **`kapsleVersion`** is the daemon's release. It does not version the wire; 19 §7 checks a remote's against the range it supports.
- **Driver schemas are not versioned here.** They are data, read from introspection (05 §5): a new driver adds data, never wire schema, so a driver written after this api is relayed like any other (29 §6).
- The wire types are published in `client` (29 §1).

## 13. Testing

Tier 1 (basics/03), with fixture drivers (09 §8.1), a fixture extension and a `FakeWireClient` (§13.1) — no socket:

- **Wire types** (in `client`, data only): every message of §2 and §3 round-trips through JSON unchanged, optional fields set and absent (property test).
- **`createClient`** (in `client`, §3.1): a request while not `open` rejects and is not sent after the hello; `send` while `open` sends the message as it is, in any other state nothing, also not later; an event of a pattern and of a device tail reaches its handler; a refused `SUBSCRIBE` reaches its handler and is sent again after a reconnect; 4426 → `closed`, 4401 → reconnects; a second `proofNeeded` rejects; `reconnect()` during the wait connects at once and the ended wait makes no second connection; when that attempt fails, the backoff goes on and does not start again from `minMs`; when `open`, when `closed` and during an attempt `reconnect()` makes no connection.
- **Connection:** no hello in 10 s → 4408 (`FakeClock`); wrong `v` → `unsupported`, 4426; a request before the server hello → 4400; extensions run in list order and a `WsRefusal` stops the next ones.
- **Drain** (§2.1, `FakeClock`): a new request → `not-ready`, and neither a hook nor the driver sees it; one in flight is answered, through `afterRequest`, before drain resolves; one never answered → drain resolves at 2 s; a connection before the server hello → 1001; an extension keeps its subscriptions until `stop`, which closes the sessions with 1001 and then calls its `stop()`.
- **`onClose`** (§7): once per extension when an open session ends; after a refusal, only the extensions reached, the refusing one included; a client that drops while an `onConnection` runs → that extension gets it after its `onConnection` settles, the next ones never.
- **Relay:** `timeoutMs` clamped; `kv`, a private link, a driver outside driver-kit (absent from `$links` too) and an `inClients: 'forbidden'` field → `unknown-address`; a private link that `drivers:` holds too is relayed and in `$links`, its forbidden fields are not; a duplicate `id` refused; a `CALL` with a key in `options` → `bad-payload`, and the driver never sees it; `origin.client` is the session id on `GET`, `SET` and `CALL`; call progress by the client's id, and `unknown-address` for a call of another session; each reserved tail of §5 with its methods, `$subscriptions` and another method → `unknown-address`.
- **Actor:** a client's `actor` member never reaches the driver, also with no extension; a hook finds it in `ctx.sent`, and what the hook writes reaches the driver; a `CALL` before the driver's introspection → `not-ready`.
- **Extension `configure`** (§7, with `api-ws`): each is awaited in list order, after all are created and before the api's `configure` resolves; a rejection rejects the api's with the same error, the next ones are not configured and no `stop()` is called.
- **Who may connect** (§7.1, with `api-ws`): no extension with the role, and two of them → an issue at `['extensions']`; `public` alone, `auth` alone and a fixture extension with the role → none; `needsPublicUrl` without `publicUrl` → an issue at `['publicUrl']`.
- **Generated certificate** (§10.1, a temp directory, `FakeClock`): two starts use one key, authority and server certificate; a new address, and 30 days before the end, give a new server certificate under the same authority; two apis that start at once end with one set; the server certificate verifies against `node-ca.pem` for each of its names; a `publicUrl` outside the constraints is an issue, and none with `trustedProxies`.
- **`onlyProxies`** without `trustedProxies` → an issue.
- **Hooks:** onion order; a throwing `beforeRequest` → `internal-error` with a ref; `onPush` returning `null` drops the event.
- **Extension addresses:** an undeclared `$ext.…` address or method → `unknown-address`; a pattern outside the extension's prefix, an overlap or a repeated extension id fails `start`; `SUBSCRIBE` → a read through `onApiRequest`, then `publish` reaches only the sessions it selects; `ctx.kv` keys land under `ext.<id>.`.
- **Extension context:** `api.extensions` has every id of the list in its order, for the first extension too; `introspection()` holds each relayed driver in full form, without forbidden fields, `kv`, a private link or a driver outside driver-kit; `onIntrospection` fires on a change, and with `undefined` when a driver is not relayed any more; a request runs no hook and has no `origin.client`; a forbidden field → `unknown-address` in the api's view, reached through `private()`; `private()` of an undeclared driver throws; an extension and a session on one address → one internal subscription, and each starts with the current value.
- **Routes:** the same route twice in one extension, or a path overlapping ws-kit's or another extension's, fails `start`.

**Tier 2/3 (E2E)** — cases that join modules or touch a transport:

With fixture drivers (09 §8.1), a fixture extension and a real WS client:

- **Connection:** a hello, a request and its response over a real socket; with `public`, the same with `Origin: http://other.example` and without `publicUrl`.
- **TLS** (§10.1): a client that trusts `/node-ca.crt` connects over `wss`; new files are served to a new connection while an open session goes on; a key that does not match keeps the old pair; with `onlyProxies`, a connection from another address is closed.
- **`.local`** (§8): a GET gets 308 to `publicUrl`; without `publicUrl` in config it is answered on that name.
- **Drain** (§2.1): with a request in flight a new connection is refused and mDNS is withdrawn, while the open session gets its answer, then 1001; an HTTP request in flight is answered.
- **Routes:** the longest path wins; a body above `maxMessageBytes` → 413; `X-Forwarded-Proto: https` makes `req.url` `https:` only from a trusted proxy; a throwing `handle` → 500 with an empty body.
- **Subscriptions:** two sessions on one address → one internal subscription, gone after both leave; `SUBSCRIBE` → a read without `seq`; a read older than a driver's event is dropped.
- **Loss and return:** kill the fixture → `$links` down; respawn → `$links` up and a fresh read per subscription (29 §7).
- **Backpressure:** a client that does not read gets only the newest value per address, then 4429 after `stallMs`.
- **Uploads:** a ref of another session → `upload-unknown`; a second POST → 409, also while the first is arriving; a POST after a cut one → 200; a wrong `sha512` → 422, one of another form → `bad-payload`; the file is gone after expiry and after the session closes; the start of one api leaves the files of another.
- **Uploaded bytes in flight** (§9): one payload that repeats a ref above the limit → `upload-limit`, and the driver never sees it; the same for a second request while the first is unanswered, relayed after the answer; after `deadline-exceeded` the bytes count until the ref is removed; another session is not affected.

### 13.1. Fakes

In `client/testing` and `ws-kit/testing` (`basics/03-Testing.md` §1.1.6).

**`FakeKapsleClient`** implements `KapsleClient` (§3.1), for the logic of a script or a browser module that sees only that interface — the Inspector apps (34), the shell. Scripted, with one rule from the real client: a subscription starts with the current value.

```ts
class FakeKapsleClient implements KapsleClient {
  constructor(opts?: { hello?: Partial<ServerHello> })                       // starts 'open'
  answer(address: string, op: 'get' | 'set' | 'call',
         reply: Value | ClientError | ((arg: Value) => Value | ClientError)): void   // what the api says; an introspection is a `get` answer
  push(address: string, value: Value, seq?: number): void                   // an event to the subscribers
  drop(): void                                                               // 'reconnecting'; in flight rejects { kind: 'ws', code: 'connection-lost' }
  restore(): void                                                            // 'open'; each live subscription gets the current value first
  readonly requests: readonly { op: 'get' | 'set' | 'call' | 'subscribe' | 'unsubscribe'; address: string; payload?: Value; opts?: CallOptions }[]
  readonly subscriptions: readonly string[]                                  // live ones
  readonly reconnects: number                                                // calls of `reconnect()`
  readonly sent: readonly Control[]                                          // what `send` sent: nothing while not `open`
}

const client = new FakeKapsleClient()
client.answer('$ext.lang.strings', 'get', { de: { ok: 'OK' } })
client.answer('ONB.2.ro.04', 'call', new ClientError(forbidden))
```

- The current value of an address is the last `get` answer or `push`. A request nobody answered throws in the test, naming the address and the op.
- A subscription to a pattern or a device tail starts with the current value of each address it covers. A `get` answered with a `ClientError` reaches a new subscriber as `error`.
- While not `open`, requests reject as in §3.1.
- `reconnect()` is only counted. The connection is back when the test calls `restore()`.
- `kapsleClientContract` — the rules above and §3.1's (`set` resolves with the echo, a lost connection rejects what is in flight, a reconnect gives the current value first) — runs against the fake and, in Tier 2, against `createClient` + `api-ws` + a `FixtureDriver`.

**`FakeWireClient`** plays a client against ws-kit's session protocol through `acceptConnection` (§2), with no socket. It is a caller, not a stand-in for something the code under test depends on, so it has no contract suite.

```ts
class FakeWireClient {
  constructor(host: { acceptConnection(conn: WireConnection): void })
  hello(extra?: Record<string, Value>): void                                 // sends ClientHello { v: 1, … }
  send(msg: Value): void                                                     // any frame: an extension's control message, a request
  request(address: string, op: Op, payload?: Value): Promise<WireResponse>   // a fresh id; resolves with its response
  readonly received: readonly Value[]                                        // every frame from the server, in order
  readonly closed: { code: number; reason: string } | null
}
```

The hello timer, `stallMs` and the extension hooks run on `ctx.clock`, so a test moves time with `FakeClock.advance()` (07 §8.1). The HTTP upgrade and uploads (§9) are HTTP and stay in Tier 2.

## 14. Open

- **Let's Encrypt** (30 §12) → #46.
- **The generated certificate on real devices** (§10.1): `wss` and the name constraints in Safari on an iPhone, with the authority installed and trusted, and Chrome on Android.
