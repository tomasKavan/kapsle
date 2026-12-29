# 05 — Internal messaging

## 1. Scope

This file is the concrete shape of what 01 §5 leaves abstract: the envelope every driver and api actually exchanges, how it is addressed, how a request is answered or a subscription delivered, and how a failure crosses the boundary as a value rather than an exception. It also settles who opens a link and when — `main`, at spawn and at reload, never at message time (01 §2, §8) — and where a message's types and the handle a module calls through `InstanceContext` are published. It assumes 01's two-kind model, 02's manifest/reload machinery and 07's common services; it does not restate them.

## 2. Message shapes

Everything that crosses the boundary is one of three kinds — a **request**, a **response**, or an **event** — matching 01 §5. All three, and everything beneath them, are *typed* in `@kapsle/module-sdk`: there is no separate `messaging` package. `module-sdk` holds types, interfaces, and pure helper functions only — the fan-in helper below, address parsing (§7) — never a running implementation. The actual dispatcher, the socket handling, the subscription bookkeeping: that's `main`'s own code, built once and handed out through a runner (§10), the same split 07 §2 already draws for `Logger` (interface in `module-sdk`, real pino sinks only in `main`). `module-sdk` depends only on `@kapsle/client`, the browser-safe data half (06 §1), and is the one package a plugin author needs both to build a module and to talk about one.

```ts
type DriverId  = Brand<string, 'DriverId'>;
type ApiId     = Brand<string, 'ApiId'>;
type Tail      = Brand<string, 'Tail'>;       // the part after the colon — a driver's own namespace, never valid outside it
type Address   = Brand<string, 'Address'>;    // "PLC:2.unipi.di.01" — driverId:tail, tail opaque past the colon (01 §6)
type Seq       = Brand<number, 'Seq'>;
type MessageId = Brand<string, 'MessageId'>;
type Value     = string | number | boolean | null | readonly Value[] | { readonly [key: string]: Value };   // defined in `@kapsle/client`, re-exported (06 §1)
type InstanceKind = 'driver' | 'api';

function tail(...segments: string[]): Tail;                                  // the one audited join
function extendTail(base: Tail, ...segments: string[]): Tail;                // a sub-tail from an existing one
function address(driverId: DriverId, tail: Tail): Address;                   // the one place ':' gets inserted
function parseAddress(address: Address): { driverId: DriverId; tail: Tail }; // the dispatcher's own inverse — the prefix a handler never sees (§4)

/** Provenance, primarily for logging/attribution — core stamps it (§11), a module never constructs
 * its own. 10 is the one place it's actually load-bearing rather than descriptive: the KV-store
 * driver derives a caller's namespace from `instanceType`/`instanceId` alone. */
interface Origin {
  readonly instanceId: DriverId | ApiId;   // the api or driver that issued the request
  readonly instanceType: InstanceKind;     // which map instanceId came from — drivers: and apis: are
                                            // separate keyed maps (02 §3), so the id alone can't tell you
  readonly client?: string;                // an api's own end-client id, opaque past it — given to `withClient` (§4)
}

type Method = 'GET' | 'SET' | 'CALL' | 'SUBSCRIBE' | 'UNSUBSCRIBE';   // defined in `@kapsle/client`, re-exported (06 §1)

interface Request {
  readonly v: 1;
  readonly id: MessageId;
  readonly address: Address;
  readonly method: Method;
  readonly payload?: Value;
  readonly options?: Readonly<Record<string, Value>>;   // open, layer-defined bag — e.g. 09's returnFields
  readonly deadline: Deadline;   // 07 §6 — absolute, never "ms from now"
  readonly origin: Origin;
}

type ResponseError =   // defined in `@kapsle/client`, re-exported (06 §1)
  | { readonly kind: 'domain-error'; readonly domainErrorKind: string; readonly detail: string; readonly info?: unknown }
  | { readonly kind: Exclude<ErrorKind, 'domain-error'>; readonly detail: string; readonly info?: unknown };   // §8

type Response =
  | { readonly v: 1; readonly id: MessageId; readonly re: MessageId; readonly ok: true; readonly body: Value }
  | { readonly v: 1; readonly id: MessageId; readonly re: MessageId; readonly ok: false; readonly error: ResponseError };

interface Event {
  readonly v: 1;
  readonly from: DriverId;
  readonly address: Address;     // always the concrete address that changed — §7
  readonly seq: Seq;             // monotonic per driver — §7
  readonly value: Value;         // always a full snapshot, never a diff — §7
}

type Envelope = Request | Response | Event;
```

`Tail`/`Address` are never built by a raw template literal outside the four functions above — RPG-DRV-1's "one audited address function" (09 §3.6), generalized past Modbus register arithmetic to addressing itself.

`Request.deadline` is never the sender's raw value once a link is crossed — every link crosses one now (§11) — 07 §6.3 says how it's reconstructed fresh at each hop. The type above is what a module's own code always sees: already locally valid, nothing further to convert.

One shape for every method, not a discriminated union per method — a deliberate, narrow exception to `basics/02-Coding.md` §1.3: GET/SET/CALL/SUBSCRIBE/UNSUBSCRIBE are one thing with a varying payload, the way HTTP verbs share one request line. What each method requires of its payload is declared per-endpoint in introspection (§5) and checked once, generically, before a handler ever runs — not encoded in the type.

`Request.options` is as open as `payload`: a bag of layer-defined keys, meaningless at this layer and never interpreted by the dispatcher itself. Whether a given method accepts any `options` at all, and what a key means, is declared above `module-sdk` — 09 §3.7 defines the first and so far only concrete use, `returnFields` on `GET`/`SET`.

A batched, cross-driver read — an api asking for several qualified addresses in one logical call — is `module-sdk`'s fan-in helper, not a fourth envelope kind. It sends one `get` per address, in parallel, all with the caller's deadline, and returns the `Response`s keyed by address. A driver that is down fails only its own addresses. An address listed twice is asked once.

```ts
// @kapsle/module-sdk
function getMany(messaging: MessagingHandle, addresses: readonly Address[], deadline?: Deadline): Promise<ReadonlyMap<Address, Response>>;

await getMany(ctx.messaging, ['onboard:0.di1', 'dali:1.level']);
// 'onboard:0.di1' → { ok: true,  body: false }
// 'dali:1.level'  → { ok: false, error: { kind: 'link-down' } }
```

## 3. Addressing

`<driverId>:<tail>` (01 §6), case-sensitive. What a tail means is the issuing driver's. This layer fixes two things: `.` separates its segments, and a `*` segment belongs to subscription patterns (§7). Six tails are reserved at the messaging layer, outside any driver's own grammar:

- `$introspect` — `GET` returns the driver's introspection payload (01 §6, §5); also `SUBSCRIBE`-able — §6.
- `$subscriptions` — `GET` returns the caller's own active subscriptions on that driver.
- `$health` — a driver `emit`s here whenever its `state` or `detail` changes (with driver-kit: 09 §3.16); its value is the same shape for every driver: `{ state: 'ok' | 'degraded' | 'offline', since: Date, detail?: string }` (`since` is the calendar time of the last change of `state`, 07 §4.1.1; `detail` is a short human text). It is consumed like any other address, by `subscribe` (§4); the Inspector reads it for every instance. `main` never inspects it — a driver's degradation is a business signal for whoever subscribes, not something `main` supervises (§12 covers what `main` actually reacts to).
- `$unreachable` — `GET` returns the tails of the driver's devices it can't reach now; also `SUBSCRIBE`-able, each event the whole list — 09 §3.15.
- `$refs` — `CALL` lists the objects of one ref type the driver accepts as ids — 09 §3.13.
- `$getCallProgress.<id>` — parameterized by a `CALL` `Request`'s own `MessageId`, not a fixed string; exists only while that call is in flight. Both `GET`-able and `subscribe`-able — §7.2.

`$subscriptions` and `$getCallProgress.<id>` are handled by this layer alone, identically for every driver — no driver's own `onRequest` ever sees a request against either, and no driver code is involved in answering one. `$introspect`'s, `$unreachable`'s, `$refs`' and `$health`'s own *address* is reserved the same way, but their *content* is the driver's: a driver answers `$introspect`, `$unreachable` and `$refs` and emits to `$health` exactly like any other address (§4, §5), by hand or through whatever library it leans on to do it for it — a library such as driver-kit (08) is one example, never a requirement this file imposes. There is no `$ping`: liveness is a property of the transport (§11), never a message a module sees.

## 4. Handling — `onRequest`

Nothing distinguishes a driver from an api at this layer; both get the same `MessagingHandle` through `InstanceContext` (§10). In practice only drivers ever register a handler — only a `DriverId` is addressable (§3), so nothing dials an api.

```ts
// @kapsle/module-sdk
interface CallHandle extends PromiseLike<Response> {
  // awaiting a CallHandle directly resolves with the final Response, exactly like get/set/introspect
  readonly id: MessageId;             // the CALL's own — to subscribe `$getCallProgress.<id>`, §7.2
  getProgress(): Promise<Response>;   // body: { progress: number; description?: string } — §7.2
}

interface MessagingHandle {
  get(address: Address, deadline?: Deadline, options?: Request['options']): Promise<Response>;   // `options` — §2
  set(address: Address, payload: Value, deadline?: Deadline, options?: Request['options']): Promise<Response>;
  call(address: Address, payload?: Value, deadline?: Deadline): CallHandle;
  withClient(client: string): Pick<MessagingHandle, 'get' | 'set' | 'call'>;   // the same three, each request with `origin.client` — for an api's end client
  introspect(driverId: DriverId, since?: Generation): Promise<Response>;   // sugar over GET <driverId>:$introspect, `since` → options.since — §5, §6
  subscribe(address: Address, onEvent: (event: Event) => void): void;   // upsert — subscribing an address already active replaces its handler
  unsubscribe(address: Address): void;
  listSubscriptions(): readonly Address[];   // this instance's own want-list — not the wire-level $subscriptions (§7.1)
  links(): readonly { readonly driver: DriverId; readonly up: boolean; readonly private?: true }[];   // this instance's declared links (§9), live across a reload
  onLink(onChange: (driver: DriverId, up: boolean) => void): () => void;     // unsubscribe
  onRequest(handler: (req: Request) => Promise<Response>): void;
  onSubscribe(expand: (pattern: Tail) => readonly Tail[]): void;   // the literal tails a pattern covers now — §7.1; not registered ⇒ [pattern]
  emit(tail: string, value: Value): void;   // push a fresh snapshot of one base endpoint — §7 handles delivery
  reportProgress(callId: MessageId, progress: number, description?: string): void;   // fire-and-forget, clamped to [0,1] — §7.2
}
```

`links()` is what the runner wired this handle from (§10) — for an api, its `drivers:`, which never reaches its own `Config`, and the links declared in its config (§9). One that is declared but not in `drivers:` has `private: true`: the api does not relay it. Only an api has private links, and `kv` is never one. When a reload changes only `private`, `onLink` fires with the current `up`. `up` is the link's connection (§11). `onLink` fires on every change: on `false` when the connection drops, on `true` after the want-list replay (§7.1) has been sent, so a `GET` issued from the callback sees the subscriptions in place. A link added or removed by a reload fires `true` or `false` too. 29 §7 is what an api does with it.

A handler's own `Response.id` and `re` are never load-bearing — the runtime mints the real `id` and sets `re: req.id` itself before anything reaches the wire, overwriting whatever the handler supplied. Keeping the full `Response` shape as the handler's return type, rather than a narrower success/failure pair, is deliberate: a handler that wants `id`/`re` for its own logging can still have them, even though nothing downstream trusts the values it chose.

`onRequest`'s handler only ever sees `GET`/`SET`/`CALL` against the module's own real, base-address endpoints. `$subscriptions` and `$getCallProgress.<id>` (§7.2) are intercepted before this point — pure bookkeeping this layer owns outright, never reaching a handler. `$introspect` and `$health` are not intercepted: they reach the handler like any other address, because their content is inherently the driver's own (§3, §5). `SUBSCRIBE`/`UNSUBSCRIBE` still exist as wire methods (§2) — the dispatcher needs them to talk to a driver's own live bookkeeping (§7.1) — but a module reaches every method only through its own dedicated `get`/`set`/`call`/`introspect`/`subscribe`/`unsubscribe`, never by constructing a `Request` by hand, so the durable want-list §7.1 describes and the per-call progress state §7.2 describes can't be bypassed. `send` isn't part of this interface at all — `get`/`set`/`call`/`introspect` share one primitive underneath, but that's `main`'s own implementation, the same split 07 §2 draws for `Logger` (§2). The handler never sees its own driver id in `address` either — the dispatcher strips it, since a handler only ever serves its own tail grammar and would just have to discard the prefix.

Until a module calls `onRequest`, *every* request — `GET`/`SET`/`CALL`, and any `SUBSCRIBE`/`UNSUBSCRIBE` a `subscribe`/`unsubscribe` call generates — answers `not-ready` (§8), never a hang, never a dropped connection. Nothing about subscriptions can be interpreted safely before this point either — resolving one depends on a registered endpoint table that doesn't exist yet. This is a statement about the module's own startup (02 §7's two-phase `configure`/`start`, §10); `unreachable` (§8) is the separate, later signal for the device or bus that module owns.

Nothing here ever throws across the boundary. A handler that throws is a bug, not a business failure (`basics/02-Coding.md` §2.1); the dispatcher catches it, answers `internal-error`, and logs and counts it (§8) — the throw never reaches the caller, and never hangs one.

## 5. Introspection

`$introspect` is a `GET`/`SUBSCRIBE`-able address like any other (§3, §4) — a driver's own `onRequest` answers it, by hand or through a library that does it on the driver's behalf. All this file requires is a small, universal root every payload shares, plus an open discriminant that says which shape the rest of the payload takes:

```ts
// @kapsle/module-sdk
type Generation = { readonly epoch: string; readonly n: number };   // §6

interface IntrospectionBase {
  readonly driverId: DriverId;
  readonly driverTypeName: string;   // the instance's `type` — the driver plugin's id (04 §4) — display/attribution
  readonly type: string;             // open — this file defines only the root; whoever answers a given type owns its own payload shape
  readonly form: 'full';             // the whole table — §6 has the other form, 'change'
  readonly generation: Generation;   // §6
}
```

What a specific `type` value's own payload actually contains is entirely owned by whatever answers it — never this file's concern. A driver may build the rest of the payload by hand, or lean on a library that builds it instead: driver-kit (09 §4 onward) is one such library, registering `type: 'driver-kit'` and a device-table-shaped payload for it — an illustration of what's possible on top of this root, not something this section depends on.

Everything a consumer needs to route and validate a request is plain data on the wire — with driver-kit, each field's `shape`, `subscribe`, `effect` and `schema` (09 §4). `Codec` itself — the actual `decode`/`encode`/`validate` — stays behind: a function cannot cross this boundary. A consumer that has the plugin's package gets the real `Codec` by resolving the device's own `kind` (09 §3.6); one that doesn't works from `schema` alone.

## 6. Introspection change notification

A driver's endpoint table changes on a bind or an unbind — never on a value change, which is what each endpoint's own address is for. Every table change raises the driver's `Generation` (§5):

- `epoch` — a random id the driver makes in memory when its process starts. Never persisted: it must change exactly when the driver loses its change history (09 §3.10 keeps one in memory), so a client can tell a restarted driver from a live one. An in-place reload (02 §7.1) keeps the process, so it keeps the epoch.
- `n` — counts table changes within one epoch.

`$introspect` answers in one of two forms. The rest of each form's payload is owned by `type` (§5):

```ts
// @kapsle/module-sdk
interface IntrospectionChangeBase {
  readonly driverId: DriverId;
  readonly type: string;
  readonly form: 'change';
  readonly from: Generation;   // the generation this change applies on top of
  readonly to: Generation;
}

type IntrospectAnswer = IntrospectionBase | IntrospectionChangeBase;
```

- **`SUBSCRIBE`** — an `IntrospectAnswer` on every table change, normally `form: 'change'`. Same coalescing buffer and reconnect-replay as any other address (§7.1).
- **`GET`** — `form: 'full'`. With `options.since: Generation`, the driver may answer `form: 'change'` from `since` to now instead. `since` is valid only on `GET <driverId>:$introspect`; anywhere else it is `bad-payload`.
- **`full` is always a valid answer**, to either method. A driver that keeps no history — a hand-built one, say — ignores `since` and is still correct.

The client keeps only its last `Generation`:

```ts
on answer a:
  if a.form === 'full'                → take it;  gen = a.generation
  else if sameGeneration(a.from, gen) → apply it; gen = a.to
  else                                → GET $introspect { since: gen }   // gap
```

The coalescing buffer (§7.1) may replace a pending change with a newer one. Nothing is lost: the client sees a gap and asks with `since`, and the driver answers the merged change, or `full`. No merge in the dispatcher, no resync protocol. 09 §6 has this rule as a ready helper, `followIntrospection`.

## 7. Subscriptions and call progress

A subscription names a tail and covers that tail and everything under it. A `*` segment stands for any one segment. One pure function decides it, for the provider and the consumer alike:

```ts
// @kapsle/module-sdk
function covers(pattern: Tail, tail: Tail): boolean;   // `*` never matches a segment starting with `$`

covers('DI.*',  'DI.01');            // true
covers('DI.*',  'DI.01.debounce');   // true
covers('DI.01', 'DI.01.debounce');   // true — a device tail covers its fields
covers('DI.01', 'DI.010');           // false
```

The rule is written once, in `@kapsle/client` on plain strings, because a WS client needs it too (33 §3.1); this one calls it.

### 7.1. Delivery

`subscribe`/`unsubscribe` (§4) are how a module asks for events; underneath, they still travel as ordinary `SUBSCRIBE`/`UNSUBSCRIBE` requests. This layer resolves them on its own — a `SUBSCRIBE` never reaches the driver author's `onRequest` — the same bookkeeping split as `$subscriptions`/`$getCallProgress.<id>` (§3). A driver's code only ever calls `emit(tail, value)` on a literal tail when a value changes. The dispatcher sends it to each link that has a subscription covering it, once, however many cover it. The consumer's handle calls every handler whose address covers the event's.

**A new subscription — first or replayed — starts with the current value** of what it covers, so a subscriber never needs a `GET` to learn the state; after a driver restart the replay re-sends it. The dispatcher asks `expand` (§4) for the literal tails and reads each with a `GET` of its own. If the driver answers `not-ready`, the subscription is replayed once it is ready (§11); any other error sends no event and is logged.

**Every event is a full snapshot, never a diff.** This one choice is what keeps the rest of subscription simple:

- **Gaps are harmless, and there is no resync protocol.** Each driver's events carry a monotonic `Seq`; it only orders them — higher is newer for the same address. A subscriber sees a subset of the driver's events, and coalescing (below) drops superseded ones, so a jump is not a loss. Events are lost only when the link goes down (§12); after it, the replayed subscription is new and a fresh `GET` gives the current value, because the driver's in-memory state is always current. Diffing would need a resync handshake; snapshots don't.
- **Backpressure is a per-address coalescing buffer, not a bounded FIFO.** At most one pending event per address, per subscriber; a fresher snapshot for an address already queued replaces it. Nothing meaningful is ever dropped, because a superseded snapshot was never meaningful once a newer one exists for the same address — true only because events are snapshots, not deltas.

**Two different records of "what's subscribed," on purpose.** The *provider*'s own bookkeeping — who's currently listening, right now, over which live connection — is connection state: it lives entirely in that driver's own dispatcher and is gone the instant the link drops, for any reason (§12), rebuilt only from whatever reconnects. `$subscriptions` (§3) reads this one — "who does the driver currently see," a live, ephemeral view, of no use across a restart.

The *consumer*'s own want-list is different, and it's the one that makes re-subscribing not the module author's problem. Every `subscribe(address, onEvent)` call writes into a small map the consumer's own `MessagingHandle` keeps for the life of the instance — address to handler, upsert semantics, so calling `subscribe` again on an address already present just replaces the handler (§4) — and sends the wire `SUBSCRIBE` immediately if the link happens to be up. `unsubscribe(address)` removes the entry and sends `UNSUBSCRIBE` the same way; `listSubscriptions()` reads this same map back, synchronously, with no round trip. None of this depends on the link being connected at the moment it's called — a module can `subscribe` before its link has finished connecting for the first time, or while it's mid-reconnect after the provider crashed, and nothing is lost.

**Every successful (re)connect replays the whole want-list.** The first time a link comes up, this is a no-op past whatever was already `subscribe`d before that point; after a provider crashes and a fresh instance reconnects (§11, §12), it's what restores every subscription automatically, with no cooperation from either module's own code. A subscription that survives a reconnect this way is treated as new, not resumed — the provider's `Seq` for that address starts over, so the consumer resets whatever it was tracking for gap detection rather than reading the restart as one giant gap. If a replayed (or first-time) `SUBSCRIBE` comes back with an error — `unknown-address`, say, for a typo'd tail — there's still no promise to reject, since `subscribe` returns nothing; the messaging layer logs it (07 §3.6) instead, so it's diagnosable without making the module author handle it.

### 7.2. Call progress

A `CALL` can take longer than a caller wants to wait blind for one final answer, so `call()` (§4) doesn't return a bare `Promise<Response>` — it returns a `CallHandle`, thenable to that same eventual `Response` but also carrying `getProgress()`. Nothing new is needed at the envelope level to support it: a `CALL` in flight gets one more reserved address for exactly its own lifetime, `<driverId>:$getCallProgress.<id>` where `id` is that `CALL` `Request`'s own `MessageId` (§3) — created the instant the dispatcher hands the request to the handler, torn down the instant the matching `Response` is sent. While it exists it's both `GET`-able and `subscribe`-able, exactly like a real endpoint, reusing §7.1's delivery wholesale rather than inventing a second one.

A handler that wants to report progress calls `reportProgress(req.id, progress, description?)` (§4) any number of times while its own promise for that request is still pending — `req.id` is already in scope, since it's the id of the request the handler is currently handling. `progress` is clamped to `[0,1]`; the call is fire-and-forget, the same shape as `emit`, because it *is* `emit` in substance: it updates the dispatcher's own cached "latest progress" for that id — what a `GET` on `$getCallProgress.<id>` reads back, since there's no live handler behind this address to call the way a real endpoint's `GET` would — and pushes an `Event` to anyone currently `subscribe`d to it, the same coalescing buffer and everything else in §7.1 applying unmodified. A handler that never calls it isn't wrong — plenty of `CALL`s resolve too fast to bother reporting anything — a `GET`/subscription against its `$getCallProgress.<id>` just reads back a default `{progress: 0}` until either a real report arrives or the call resolves.

This is why the mechanism needs no new `Envelope` kind, no new `ErrorKind`, and no change to `Request`/`Response`/`Event` (§2): wanting a snapshot is `GET`, wanting a push instead of a poll is `subscribe`, and asking about a call that's already resolved is `unknown-address` — the address genuinely doesn't exist anymore, exactly what that kind already means (§8). The dispatcher tears down `$getCallProgress.<id>` and drops any subscriptions to it the moment the real `Response` goes out, so nothing lingers and nobody needs to remember to unsubscribe — the same "developers shouldn't bother with this" stance §7.1's reconnect-replay already takes.

## 8. Failure

Expected failure is always a `Response` value; nothing on this boundary throws (`basics/02-Coding.md` §2.1, §2.2). `ErrorKind` is a string-literal union (below), grouped by whose problem it is, mirroring HTTP's caller/environment/us split without borrowing its numeric codes — an api translates these to its own wire-level codes at its own boundary (29):

```ts
type ErrorKind =   // defined in `@kapsle/client`, re-exported (06 §1)
  | 'unknown-address' | 'unsupported-method' | 'bad-payload' | 'not-subscribed'
  | 'not-ready' | 'unreachable' | 'timeout' | 'deadline-exceeded' | 'link-down' | 'internal-error'
  | 'domain-error';
```

| Kind | Meaning | Whose problem |
|---|---|---|
| `unknown-address` | tail doesn't exist on this driver, or names a `$getCallProgress` id for a call that's already resolved (§7.2) | caller |
| `unsupported-method` | endpoint doesn't support this method | caller |
| `bad-payload` | failed the endpoint's declared payload check | caller |
| `not-subscribed` | `unsubscribe` on something never subscribed | caller |
| `domain-error` | a `method`-shaped endpoint's (or a `channel`'s SET) own business logic produced a named failure outside this protocol vocabulary; `domainErrorKind` narrows it, drawn from the closed set the endpoint itself declares (09 §3.1/§3.6) — 10's `get` is the first user | depends on `domainErrorKind` |
| `not-ready` | module hasn't called `onRequest` yet | timing |
| `unreachable` | driver is up, its device/bus isn't answering (08's degradation state); also directly returnable from a `CALL` handler for that one call, and thrown as `SourceUnreachable` from a `SET` handler (09 §3.6) | environment |
| `timeout` | driver tried, no answer within its own budget; also directly returnable from a `CALL` handler for that one call, and thrown as `SourceTimeout` from a `SET` handler (09 §3.6) | environment |
| `deadline-exceeded` | caller's own deadline elapsed before any response arrived; manufactured locally, may never have reached the target | nobody, structurally |
| `link-down` | the peer process/thread itself is gone | infrastructure |
| `internal-error` | handler threw | our bug |

`unreachable` and `link-down` are kept apart deliberately: one is a device/bus degradation a driver reports about itself, the other is the driver's own host being gone — different operator response, different signal to `main`'s own supervision (§12). **A write whose answer is `timeout`, `deadline-exceeded` or `link-down` has an unknown outcome**: the device may have applied it. A caller does not retry blindly; a UI shows "not confirmed" and reads the value once. `unreachable` on a write means it was not sent. Every link now crosses a real process/thread boundary (§11), so `link-down` is the *only* outcome of a crash — there is no in-process case left where a dependent could still get an application-level answer instead.

## 9. Links: declared, not discovered

A link is opened once, by `main`, never by a module and never at message time (01 §2, §8, §9). Two mechanisms feed one topology, because they answer to two different owners:

- **An api's links are `main`'s own, generic, parsed field** — `drivers:` on an `apis:` entry (02 §3), sibling to `type`/`run`. 01 §9 frames "an api declares which driver ids it consumes" as a rule for every api, not a per-api convention, so the field is standardized at `main`'s level.
- **A driver's links are its own descriptor's business** — `ModuleDescriptor.declaredLinks(config)` (02 §6), because 01 §7 already frames a shared-transport declaration as living inside the depending driver's own schema, bundled with whatever else that relationship needs (its own address on the shared bus, say). A generic field couldn't carry that extra context without `main` having to understand it, which is exactly what stays opaque.
- **A nested plugin declares its own the same way** — `declaredLinks(config)` of any `Values.plugin` in a module's config (04 §8), a WS extension's (33) the common case. `main` adds them to that module's links; an api relays only `drivers:` to its clients, so `main` tells it which links are private (§4, 02 §8).

```ts
// @kapsle/module-sdk
declaredLinks?(config: Config): { readonly drivers: readonly DriverId[] };   // absent ⇒ none
```

Pure and synchronous, callable by `main` on a parsed `Config` before any instance exists — same shape as `isConfigEqual`, for the same reason: `main` needs this before it can spawn anything, and spawning is exactly what it must not do until every config is validated (02 §7).

An api's `drivers:` may hold `'*'`: every driver in the merged config (02 §4) except `main`, which an api links only by name — `drivers: ['*', main]`. A driver's `declaredLinks` never holds `'*'`. `main` expands it before the graph below is assembled, so the graph holds concrete ids only. Because `'*'` follows the set of drivers, adding or removing one changes the links of every `'*'` api without changing its config — 02 §7.1's links-only bucket.

**`kv` is linked implicitly** (02 §5): `main` adds a link to `kv` from every instance but `kv` itself before the graph is checked. `kv` links nothing, so it closes no cycle. `'*'` includes `kv`, like any other driver.

`main` assembles the full `instanceId → DriverId[]` graph while resolving cross-instance concerns (02 §7, §9): every referenced id must exist in `drivers:` or be `main` (03), and a cycle is fatal at parse — a genuine mutual dependency between two drivers' own transports is a configuration mistake, not something the runtime should have to survive. Link existence is consumer-declared. Listening is not: every driver binds its socket, with or without dependents (§11), so a link added later finds it.

## 10. `InstanceContext` and the runner

```ts
// @kapsle/module-sdk
interface InstanceContext {
  readonly id: DriverId | ApiId;        // the instance's own id — its key under `drivers:` or `apis:`
  readonly type: string;                // its `type`; a driver's `driverTypeName` (§5)
  readonly log: Logger;                 // 07 §3
  readonly clock: Clock;                // 07 §4
  readonly calendar: CalendarClock;     // 07 §4.1.1 — wall-clock dates, never durations
  readonly messaging: MessagingHandle;  // §4
  readonly plugins: PluginRegistry;     // 04 §6.2 — this placement's own; built once from the plugin manifest, at spawn
  readonly stateDir: string;            // the daemon's state directory (basics/01 §3.2); the same for every instance, fixed while the daemon runs
  readonly configDir: string;           // the daemon's config directory (basics/01 §3.2), fixed like `stateDir`; an instance only reads there, e.g. custom definitions (38 §2)
  daemonLogFile(): string | undefined;  // `main.logging.file` as it is now (07 §3.3); undefined when not set
  readonly mainControl?: MainControl;   // the control channel to `main` (03 §2.2): the `main` driver only, absent for every other instance
  reportFatal(detail: string): void;    // fire-and-forget — never awaited, never throws — §12
}
```

`ctx.daemonLogFile()` can change while the instance runs, with no `reload` of it: `main` sends the path with `runner.setDaemonLogFile` (02 §8), after the spawn and again when a reload changes `main.logging.file` (02 §7.1). A module asks each time and never keeps the answer. 17 §7.1 is its user.

`ctx.messaging` is the same object, same shape, for the life of the instance — never replaced, only mutated underneath by the runner as links come and go. This follows straight from 02 §6: `createInstance(ctx)` receives `ctx` exactly once, synchronously, and no later call receives it again, so whatever `ctx.messaging` is has to survive every reload without changing identity. `ctx.plugins` is the same object for the same reason, though for a different one underneath: it isn't mutated across a reload at all — the plugin manifest it was built from (04 §6.1, 02 §8) is assembled once, at startup, and never changes, so there is nothing for a reload to update. A driver rarely calls it directly; a driver built on `driver-kit` or `hw-modbus-kit` uses that kit's own encapsulation instead (`resolveDeviceKind`, `resolveBinder`, `resolveHandshake` — 09 §3.6, 12 §8/§10), each a thin wrapper over `ctx.plugins.resolve(kind, id)`.

**Startup** is two barriers, reusing the shape reload already has rather than inventing a second one (02 §7, §8; pseudocode in §12):

1. For every instance: `runner.configure(config)` — spawn the hosting environment, wire `ctx` (a driver binds its socket, §11), `createInstance(ctx)`, then `instance.configure(config)`. Every instance's `configure` completes before any instance's `start` begins. `kv` goes first: its `configure` resolves before any other's begins (02 §5).
2. For every instance: `runner.start()` — `instance.start()`.

Binding a listening socket happens at step 1, as plumbing, independent of how slow that instance's own `configure`/`start` is — a dependent can connect immediately. What it can't yet get is a real answer, which is `not-ready` (§4, §8), bounded by the caller's own deadline like everything else. The barrier reduces how often that happens; it isn't what makes it safe — `not-ready` and deadline-bounded retry are.

**Reload** slots into 02 §7.1's existing prepare/commit barrier without adding a new one:

- **Prepare**: the runner closes whatever the new `declaredLinks`/`drivers:` no longer needs — exactly `prepareReload`'s already-stated job, "releases what nextConfig won't need," applied to links the same way it applies to anything else a module's own `prepareReload` releases.
- **Commit**: the runner opens whatever links are newly declared, then calls `instance.reload(config)` (or spawns fresh, if prepare stopped it). `ctx.messaging` is the same object throughout — only its open links changed.

A link whose declaration didn't change is untouched by either endpoint's own in-place reload — same socket path, same process, nothing to close and reopen. It only moves when the declaration itself changes, or when an endpoint is torn down and respawned rather than reloaded — in which case the surviving side's connection simply drops and reconnects (§11), the same mechanism that handles a cold-start ordering race and a crash (§12).

This needs one addition to 02 §10.5's `computeReloadPlan`: for an id in the "changed" bucket, a second, finer diff — old `declaredLinks`/`drivers:` against new — decides which links move. `isConfigEqual` true already guarantees that diff is empty, since both are pure functions of `Config`.

## 11. Transport

One mechanism, unconditionally, now that every instance runs in its own `worker_thread` or `child_process` (01 §3) — there is no in-process case left to special-case. Every link is a Unix domain socket. Every driver has one listening socket, at `<runtime dir>/links/<driverId>.sock` (basics/01 §3.2), bound and accepted by its own bootstrap, inside its worker or child (02 §8); every dependent opens its own client connection to it. No link traffic goes through `main`. One accepted connection *is* one link — there is no envelope-level demultiplexing to design, the OS connection boundary already does that job. Framing is length-prefixed JSON; research/08 already showed software overhead is nowhere near the bottleneck, so there's no case yet for a binary codec. A `Request`'s `deadline` never travels as the sender's raw value — 07 §6.3 says how it's reconstructed at each end.

**Who is calling is decided by core.** `main` creates every link from the config — `drivers:` and `apis:` entries and their declared links (§9) — and tells each instance what to connect to. The connecting side's dispatcher names its instance in the first frame of every connection, also after a reconnect:

```json
{ "v": 1, "instanceId": "ws", "instanceType": "api" }
```

The listening side stamps `origin.instanceId` and `origin.instanceType` of every request on that connection from this frame, whatever the request says; `origin.client` stays the request's own. A connection whose first frame is anything else is closed. Both ends are core code, so no module names itself. This is not a security boundary: module code in the same process could open a socket itself (04 §10). A driver never opens a link to anything the config does not name; what the admin writes there is the admin's responsibility.

The rule for who listens and who connects is the same as §9's declaration rule: **the depended-on driver listens, whoever declared the link connects.** A connection that drops — cold-start ordering, a peer torn down and respawned, or a crash (§12) — is retried with backoff by the connecting side, bounded by the same `Clock`/`Deadline` machinery as everything else (07 §6), never a bespoke retry loop. One reconnect mechanism covers all three; the caller doesn't need to know which one it is, only that the socket isn't there yet.

## 12. Lifecycle: start, stop, reload, fatal, and a crash

`readyToStop` needs no separate signal: it is `drain()`'s own promise resolving, and `main` already awaits it (02 §6, §8). `health` is ordinary event traffic on the reserved `$health` address (§3) — a business signal for whoever subscribes, not something `main` consumes. Only genuine escalation to `main` needed a new primitive: `ctx.reportFatal(detail)` (§10), fire-and-forget, for the case 07 §3.6 already names — "the instance cannot continue" — discovered after `start()` has already resolved, with no other call in flight to reject.

A module that never calls `reportFatal` isn't unsafe, just uncovered by its own choice. If something throws uncaught, the `worker_thread`/`child_process` hosting it (01 §3) simply dies, and `main`'s runner finds out the same way it finds out about anything else it didn't ask for: the `'error'`/`'exit'` listener it attached at spawn (02 §8). A crash and an explicit `reportFatal` end at the same cleanup, `onInstanceLost` below — `reportFatal` just gets one extra, best-effort step first, since the code calling it is, by definition, still alive enough to be asked nicely. Neither path is retried automatically; same stance 02 §7 already takes for a `start()` that rejected during commit. A `configure()` or `start()` that rejects or overruns its 30 s (02 §8) ends the same way: that instance `failed`, its links closed and no longer listened on, every other one goes on. Unlike after a crash, its thread or process stays (02 §8).

Pseudocode below, not a literal API — it exists to make the ordering unambiguous. `Runner`, `ModuleDescriptor`, `ModuleInstance`, `DriverId` and `computeReloadPlan` are 02's/03's own defined types; the rest (`Instance`, `ConfigById`, `runners`, `registry`, `wireContext`, `closeLinks`/`openLinks`, `env`, `onInstanceLost`, and so on) are this sketch's own scratch names, not new surface.

```ts
// main, cold start (02 §7 step 6) — two barriers, kv configured ahead of the first
async function startAll(instances: Instance[]): Promise<void> {
  const runners = instances.map(i => runnerFactory.spawn(i.descriptor, i.kind, i.id, i.run, i.links));
  const kv = instances.findIndex(i => i.id === 'kv');                            // always present — 02 §5
  await settle(runners[kv].configure(instances[kv].config), runners[kv]);
  await Promise.all(runners.map((r, i) => i === kv ? undefined : settle(r.configure(instances[i].config), r)));   // barrier 1
  await Promise.all(runners.map(r => settle(r.start(), r)));                   // barrier 2
}
// settle: a reject, or no answer within 30 s (02 §8), marks that runner `failed` and logs it; the others go on.
// A failed instance's links stay down (§11), as for a crash.

// RunnerFactory.spawn — starts the hosting environment and, up front, the one thing
// that lets main learn about a crash it didn't ask for (02 §8).
function spawn(descriptor, kind, id, placement, links): Runner {
  const env = placement === 'worker_thread' ? new Worker(bootstrapPath) : fork(bootstrapPath);
  const runner = new Runner(kind, id, placement, env, links);
  env.on('error', () => onInstanceLost(runner, 'crashed'));
  env.on('exit', (code) => { if (code !== 0) onInstanceLost(runner, 'crashed'); });
  return runner;
}

// Runner.configure — runs inside the worker_thread/child_process bootstrap, over
// postMessage/IPC; only the underlying transport differs between the two placements.
async function configure(this: Runner, config: Config): Promise<void> {
  this.ctx = wireContext(this.links);            // bind sockets §11, build the MessagingHandle
  this.instance = this.descriptor.createInstance(this.ctx);
  await this.instance.configure(config);         // may call onRequest; never waits for a peer — that is `start()` (02 §8)
}

// Runner.stop — the graceful path, main-initiated, nothing wrong with the instance
async function stop(this: Runner): Promise<void> {
  if (this.state === 'stopped' || this.state === 'stopping') return;   // idempotent
  this.state = 'stopping';
  const graceful = async () => {
    await this.instance.drain();  // "ready to stop" IS this resolving
    await this.instance.stop();
  };
  // drain and stop have 3 s each (02 §8); an overrun abandons the rest, so a hung drain skips stop
  if (await overran(graceful)) { await this.env.terminate(); log.warn('stop overran', { instanceId: this.id }); }
  closeLinks(this.links);
  this.state = 'stopped';
}

// main, reload (02 §7.1) — one barrier, link diff folded into prepare/commit
async function reload(newConfig: ConfigById): Promise<void> {
  const plan = computeReloadPlan(oldConfig, newConfig, registry, failedIds(runners));   // + link diff, §10

  await Promise.all([
    ...plan.removed.map(id => runners[id].stop()),
    ...plan.replaced.map(id => runners[id].stop()),   // `run` or `type` changed, or `failed`
    ...plan.changed.map(id => runners[id].prepareReload(newConfig[id], plan.links[id])),   // closes stale links
    ...plan.linksOnly.map(id => runners[id].relink(plan.links[id], 'prepare')),   // '*' changed, config did not — 02 §7.1
  ]);   // barrier: every prepare/stop above resolves before any commit below starts

  await Promise.all([
    ...[...plan.added, ...plan.replaced].map(async id => {
      const r = runnerFactory.spawn(descriptorOf(id), kindOf(id), id, runOf(id), plan.links[id]);
      await r.configure(newConfig[id]);
      await r.start();
      runners[id] = r;
    }),
    ...plan.changed.map(id => runners[id].commitReload(newConfig[id], plan.links[id])),    // opens new links, then reload
    ...plan.linksOnly.map(id => runners[id].relink(plan.links[id], 'commit')),    // opens new links; onLink, no reload
  ]);
}

// Runner.prepareReload
async function prepareReload(this: Runner, nextConfig: Config, nextLinks: DriverId[]): Promise<void> {
  closeLinks(diff(this.links, nextLinks).removed);
  if (this.instance.prepareReload) await this.instance.prepareReload(nextConfig);
  else if (!this.instance.reload) { await this.stop(); this.survivedPrepare = false; }
}

// Runner.commitReload
async function commitReload(this: Runner, nextConfig: Config, nextLinks: DriverId[]): Promise<void> {
  openLinks(diff(this.links, nextLinks).added);
  this.links = nextLinks;
  if (this.survivedPrepare === false) {
    this.ctx = wireContext(this.links);
    this.instance = this.descriptor.createInstance(this.ctx);
    await this.instance.configure(nextConfig);
    await this.instance.start();
  } else {
    await this.instance.reload!(nextConfig);
  }
}

// Shared tail for a dead instance, whichever way it died. Never retried automatically.
async function onInstanceLost(runner: Runner, reason: 'crashed' | 'reported-fatal'): Promise<void> {
  closeLinks(runner.links);       // every dependent's connection drops — link_down, then reconnect-with-backoff (§11)
  if (runner.kind === 'driver') unlinkStaleSocket(runner.id);   // only drivers listen; frees the path for a respawn
  runner.state = 'failed';        // distinct from a clean 'stopped' — 02 §8's existing state set
  log.fatal(`instance lost (${reason})`, { instanceId: runner.id });
}

// Attached once, at spawn (above) — this is how a crash reaches main at all; nothing
// negotiated, nothing to call on an instance that's already gone.
// (see spawn's env.on('error'/'exit', ...) above)

// Instance → runner, any time after construction — never awaited by the instance itself
ctx.reportFatal('duplicate endpoint address DI.01');
// runner's own reaction — the one thing that distinguishes this from a crash: a bounded,
// best-effort attempt at a clean shutdown before the exact same tail runs.
async function onReportFatal(runner: Runner, detail: string): Promise<void> {
  await raceWithDeadline(runner.instance.stop(), deadlineFrom(runner.clock, 2000 as Millis));
  await runner.env.terminate();   // worker.terminate() / child.kill()
  await onInstanceLost(runner, 'reported-fatal');
}
```

## 13. Testing

Tier 1 (unit; `basics/03-Testing.md`), split by where the code actually lives.

**`module-sdk`** — pure functions and data only, no runner, no socket:

- Every `Envelope` variant round-trips through JSON unchanged (property test) — the discipline the old standalone `messaging` package's README asked for, now this package's own.
- Address parsing: `driverId:tail` split — the one context-free string operation this package owns.
- `covers` (§7): its four examples, and `*` never matching a `$` segment.
- The fan-in helper: partial results merge correctly, keyed by address, when one driver doesn't answer by the deadline and another does; an address listed twice is asked once.

**`main`** — the dispatcher, extending 02 §10's runner/reload fixtures rather than duplicating them:

- `not-ready` before `onRequest`, for `GET`/`SET`/`CALL` and for any `subscribe`/`unsubscribe` call made before it.
- `internal-error` on a handler that throws — logged and counted (`basics/02-Coding.md` §2.3), never propagated, never hanging the caller past its deadline.
- `$subscriptions`/`$getCallProgress` answered without reaching the fixture handler; `$introspect`/`$health` reach it like any other address, exercised through the fixture handler like any other `GET`/`SUBSCRIBE`.
- Subscription bookkeeping (§7.1): the per-address coalescing buffer under backpressure — deliver-latest-only, never a superseded snapshot; `subscribe` on an already-active address replaces the handler rather than adding a second one; `listSubscriptions()` reflects the consumer's own want-list exactly, distinct from a provider's `$subscriptions`.
- `get`/`set`/`call`/`introspect` (§4): each delegates to the same underlying request path as the others and to `subscribe`/`unsubscribe`/`onRequest` where relevant — no behavior difference from what the old single `send` produced for the same method, `introspect(driverId)` produces exactly the `Request` a hand-built `GET <driverId>:$introspect` would, and `introspect(driverId, since)` the same with `options.since` set.
- `withClient` (§4): its `get`, `set` and `call` reach the handler with that `origin.client`; the same calls without it have none.
- `CallHandle.id` (§4) is the `id` the handler sees.
- Private links (§4): a link only a nested plugin declares has `private: true`; one that `drivers:` holds too, and `kv`, do not. A change of `private` alone fires `onLink` with the current `up`.
- Patterns (§7.1): each tail of `expand` sends its current value; one `emit` under two overlapping subscriptions crosses the link once and calls both handlers.
- Call progress (§7.2): `getProgress()` reads back the default `{progress: 0}` before a fixture handler ever calls `reportProgress`; a `reportProgress` call updates both a subsequent `getProgress()` poll and fires an `Event` to an existing `subscribe`r on `$getCallProgress.<id>`, through the same coalescing buffer as §7.1; `getProgress()` (poll or subscribe) answers `unknown-address` once the matching `Response` has been sent; no subscription to `$getCallProgress.<id>` survives past that point — assert it's actually gone from the provider's bookkeeping, not just silent.
- The two-phase startup barrier (§10): no instance's `start()` fires before every instance's `configure()` has resolved.
- Reload's link diff (§10): closes exactly what changed and nothing else.
- `stateDir` and `configDir` (§10): an instance reads the directories the daemon was started with, also a fresh one that `commitReload` starts.
- `daemonLogFile()` (§10): `undefined` without `main.logging.file`; after a reload that changes only that key, a running instance reads the new path and its `reload` is not called.
- `mainControl` (§10): set for the `main` driver; absent for every other driver and api.
- `reportFatal` (above): a fixture instance calling it gets a bounded attempt at `instance.stop()` first (assert the mock's `stop` was actually invoked, within the deadline), then ends its runner in `failed` — same outcome as a crash, one extra step first.

**Fakes** (`module-sdk/testing`, `basics/03-Testing.md` §1.1.6). Every module test starts from one call:

```ts
const ctx = fakeContext()                         // an InstanceContext, every field a fake
ctx.messaging.peer('kv', new FakeKv())            // a driver this module links to
const instance = createInstance(ctx)
await instance.configure(config)

const res = await ctx.messaging.request({ method: 'GET', address: 'onboard:0.di1' })   // the test plays the consumer
expect(res).toMatchObject({ ok: true, body: false })
```

```ts
interface FakeContext extends InstanceContext {
  readonly log: FakeLogger                        // 07 §8.1
  readonly clock: FakeClock                       // 07 §8.1
  readonly calendar: FakeCalendarClock            // 07 §4.1.1; follows `clock`
  readonly messaging: FakeMessaging
  readonly plugins: FakePluginRegistry            // 04 §11
  readonly fatal: readonly string[]               // every `reportFatal(detail)`
}
function fakeContext(opts?: { start?: Date | string; plugins?: FakePluginRegistry; id?: DriverId; type?: string; stateDir?: string; configDir?: string; daemonLogFile?: () => string | undefined; mainControl?: MainControl }): FakeContext
// no `plugins` ⇒ empty; `id` is 'self' and `type` is 'fake' unless given; no `daemonLogFile` ⇒ it returns undefined; no `mainControl` ⇒ absent
// `stateDir` and `configDir` are '/nonexistent' unless given: a test that uses files there gives a temp directory

type PeerHandler = (req: Request) => Promise<Response>;
type Listen = (listener: (tail: Tail, value: Value) => void) => () => void;   // returns: stop listening
type Expand = (pattern: Tail) => readonly Tail[];
type Peer = PeerHandler | { readonly onRequest: PeerHandler; readonly onEmit?: Listen; readonly expand?: Expand };

class FakeMessaging implements MessagingHandle {
  // the drivers this module calls
  peer(id: DriverId, peer: Peer): this            // a function, a `FakeKv`, `FixtureDriver.peer`
  linkDown(id: DriverId): void                    // fires `onLink(id, false)`; calls to it answer `link-down`
  linkUp(id: DriverId): void
  privateLinks(...ids: DriverId[]): void          // the whole list of private peers (§4); fires `onLink` for each that changes

  // the module as a driver: the test plays the consumer
  request(req: { address: Address; method: Method; payload?: Value; options?: Request['options'] }): Promise<Response>   // goes through the handler given to `onRequest`
  readonly events: readonly Event[]               // what the module `emit`ted, as a subscriber sees it
  readonly onEmit: Listen                         // the same, live — another fake's peer is built on it
  readonly expand: Expand                         // what the module gave to `onSubscribe`; `[pattern]` without
  readonly calls: readonly Request[]              // every request the module made, in order
}
```

Behavioural. It promises exactly this, and the contract suite checks exactly this:
- Before the module calls `onRequest`, `request()` answers `not-ready` (§4).
- A handler that throws answers `internal-error`; nothing rejects (§4).
- `subscribe` on an active address replaces the handler; the first events are the current values, one `GET` on the peer per tail of its `expand`; `listSubscriptions()` reads back the want-list (§7.1).
- What a peer reports through `onEmit` reaches every subscription that covers it. `linkUp` replays the want-list.
- A peer that has not answered by the request's deadline answers `deadline-exceeded`, driven by `ctx.clock` (§8).
- `linkDown`, `linkUp` and `privateLinks` fire `onLink` and change `links()` (§4).
- A request through `withClient` reaches the peer with that `origin.client`; a `CallHandle` has the `id` of its request (§4).

A call to a driver that is not a peer throws in the test, naming the id: a fake never invents an answer for something nobody set up. `emit`, `reportProgress` and the call-progress addresses follow §7; the fake does not coalesce, so a test that asserts on coalescing uses the real dispatcher.

**Contract.** `messagingContract(make)` runs against `FakeMessaging` and against `main`'s real dispatcher, driven without a socket as the `main` cases above are. Both Tier 1.

**Tier 2/3 (E2E)** — cases that join modules or touch a transport:

- Reconnect and resubscribe (§7.1, below): sever a link mid-test (kill the fixture worker), assert dependents see `link-down`, then bring a fresh instance up at the same socket path and assert every previously-`subscribe`d address is replayed automatically, events resume with no fixture code calling `subscribe` again, and `Seq` for each address restarts rather than being read as a gap.
- Transport (§11): every link round-trips a `Request`/`Response`/`Event` over a real Unix socket — bind path, listen/connect roles, reconnect-with-backoff after the listener restarts mid-test.
- Listening (§11): a driver with no dependent has its socket; a link added by a reload connects without the driver being touched.
- Origin (§11): two dependents of one driver are each stamped with their own `instanceId` and `instanceType`, also after a reconnect and when a request claims another; a connection whose first frame is not the caller's name is closed.
- Deadline reconstruction (07 §6.3): a `Request` sent with a near-expired deadline from one process still carries a sane, independently-clamped `Deadline` on arrival at the other — assert it's derived from the *receiver's* clock, not a raw copy of the sender's.
- Crash detection (above): kill a fixture worker/child directly, not via `reportFatal`; assert `main`'s `'error'`/`'exit'` listener fires, that runner ends in `failed`, its links are closed and its socket path is freed for a respawn, and the daemon process itself is unaffected.
- Reload's link diff (§10): a link whose declaration didn't change survives an in-place `reload()` untouched — assert the same connection object, never closed and reopened.
