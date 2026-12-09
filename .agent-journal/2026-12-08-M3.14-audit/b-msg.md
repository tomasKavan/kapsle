# b-msg — wave 2, topic `msg` (collisions)

Scope: 05, 06 (bytes only), 09 §3, 29, 30 §8.2/§9, 32 §3, 33 against the docs that use them (01, 03, 10, 14, 17, 21, 24, 27, 28, 34). Every finding re-read in the working tree. Format: id | severity | docs § | finding | evidence | resolution | decision?
Wave-1 trait lines were the index only. `$`-addresses of the api (`$links`, `$upload`) and close codes were checked as well.

## A. Error shapes: who may answer what

b-msg-001 | blocker | 09 §3.1 + §3.6 vs 24 §5.1, 27 §7, 28 §3/§5.2 | A channel `SET` cannot answer `domain-error`, but three driver docs make it do so. [V]
Evidence: 09 §3.1 `errorKinds` "Not offered on `reading`/`channel`"; 09 §3.6 "These two are the only thrown types the dispatcher recognizes" (`RejectedPayload`, `SourceUnreachable`); `onSet` returns `TSet`, not `CallOutcome`; 05 §8 `domain-error` = "a `method`-shaped endpoint's own business logic". Against it: 24 §5.1 "within `writeMinIntervalMs`… `domain-error` `rateLimited`" (a SET table); 28 §5.2 "while `state.manual` is false, a SET answers `domain-error` `notManual`" and §3 echo mismatch `notTaken`; 27 §7 "`SET` on a valve's `@`… refused, `domain-error` `notManual` / `interlock`".
Resolution (pick one): (a) 09 adds a third thrown type, `DomainRejection(kind, detail)`, plus `errorKinds` on `channel`; or (b) 24/27/28 use `bad-payload` with a stable `detail`/`info.code`; or (c) the refusing fields become methods. Example for (a): `throw new DomainRejection('notManual', 'level needs manual mode')` and `channel(codec, { errorKinds: ['notManual'] })`.
Decision: Y

b-msg-002 | major | 09 §3.1 vs 28 §5.2, 10 §3 | "A channel's `SET` always returns exactly what it was given" vs a SET whose answer differs from the payload. [V]
Evidence: 09 §3.1 "returns exactly what it was given — `TSet`"; 28 §5.2 "`level` SET: clamped… the answer is the value written"; 09 line 233 `onSet(...): TSet` lets the handler return another value, the prose forbids it. (10 §3 `set` echoes `value`: consistent.)
Resolution: one rule. Either the answer is "what was written" (28's reading; fix the 09 sentence and the 09 §3.1 comment on `setCodec`) or 28 answers the given value and the clamp shows in the next read.
Decision: Y

b-msg-003 | major | 09 §3.6 vs 14 §6, 24 §5.1, 05 §8 | Nothing says how a `GET` (or a driver's own-device `SET`) answers `unreachable`. [GAP]
Evidence: 05 §8 `unreachable` "thrown as `SourceUnreachable` from a `SET` handler"; 09 §3.6 `SourceUnreachable` only for "an `onSet` that forwards the write to a source it doesn't own"; 14 §6 "any `GET`/`SET` against them answers… `unreachable`"; 24 §5.1 "no session → `unreachable`" on SET of its own datapoint. 09 names no throw for `onGet`; 08 says GET answers from memory.
What a coder guesses: throw `SourceUnreachable` from `onGet`, or flip a kit-level "degraded" flag, or return a stale value.
Resolution: 09 §3.6 one sentence: "`SourceUnreachable` is legal from `onGet` and `onSet`, for any source that cannot answer now, own or foreign". Or a kit call `device.setUnreachable(reason)`.
Decision: Y

b-msg-004 | minor | 29 §8 vs 05 §8 | The api mapping table has 10 of the 11 `ErrorKind`s. [V]
Evidence: 05 §8 lists `not-subscribed`; 29 §8 table rows: `unknown-address`, `unsupported-method`, `bad-payload`, `domain-error`, `not-ready`/`unreachable`/`link-down`, `timeout`/`deadline-exceeded`, `internal-error`. No `not-subscribed`.
Resolution: add `not-subscribed` → 404 or 409 (HTTP) and say what a relay api does (33: nothing stated, see b-msg-014).
Decision: N

b-msg-005 | major | 30 §8.2 vs 33 §3 + §7 | The `proof` exchange is written in a wire shape that 33 does not have. [V]
Evidence: 30 §8.2 `→ { "id": 7, "call": "home:device.local.12.unlock" }`, `← { "re": 7, "ok": true }` (no `body`), error `{ "kind": "auth", "code": "proofNeeded", "kinds": [...], "nonce", "exp" }`, retry `{ "id": 8, "call": …, "proof": {…} }`. 33 §3: `WireRequest` has `id: string`, `address`, `method`, `payload`, `options`, `timeoutMs`; no `call`, no `proof`; `WireResponse` ok needs `body`; a refusal is `{ kind, code, detail? }` (no `kinds`/`nonce`/`exp`); `RequestCtx.refuse({kind, code, detail?})` cannot carry them either. Ids: 30 shows numbers, 33 says string.
Resolution: 33 §3 adds `proof?: { nonce, kind, keyId?, sig? }` to `WireRequest`, and `info?: Value` to the refusal arm of `WireError` / `refuse()`. 30 §8.2 example becomes `{ "id": "7", "address": "home:device.local.12.unlock", "method": "CALL" }`. Also say whether ws-kit strips `proof` before relay (it must; 05 `Request` has no such field).
Decision: Y

b-msg-006 | minor | 33 §3 vs 29 §8, 05 §2 | `WireError` lists `ResponseError` (which already has an `internal-error` arm with `detail`) and a second `internal-error` arm with `ref`. [V]
Evidence: 33 §3 `WireError = ResponseError | { kind: 'internal-error'; ref } | {kind:string; code; …}`; 05 §2 `ResponseError` includes `Exclude<ErrorKind,'domain-error'>` with required `detail`. The "never leaves the daemon" rule (29 §8) is a runtime rule, not visible in the type.
Resolution: `WireError = Exclude<ResponseError, {kind:'internal-error'}> | InternalWire | Refusal`.
Decision: N

## B. Wire vs inside: shapes that differ without a documented conversion

b-msg-007 | minor | 33 §3 vs 05 §2 | 33 says the wire is 05 §2 "with three differences"; there are more. [V]
Evidence: 33 §3 table lists `origin`, `deadline`, `v`. Also different: `Event.from` is not sent; `Response.id` is not sent (only `re`); `seq` and `value` are optional and `error` is added on `WireEvent`; `Response.error` has `ref` (b-msg-006); `id` is a string chosen by the client, internal `MessageId` is minted by the api.
Resolution: extend the table by those rows.
Decision: N

b-msg-008 | major | 33 §6.1 vs 05 §6 + §4 | ws-kit is told to subscribe `$introspect` "with `since` in `options`"; 05 forbids that. [V]
Evidence: 33 §6.1 "`$introspect` (05 §6) is subscribed like any address, `since` in `options`." 05 §6 "`since` is valid only on `GET <driverId>:$introspect`; anywhere else it is `bad-payload`." And `MessagingHandle.subscribe(address, onEvent)` (05 §4) has no `options` parameter.
Resolution: 33 §6.1: "`since` belongs to the `GET` only; a client that sees a gap sends `GET $introspect { options: { since } }`." Delete "since in options" from the subscribe sentence.
Decision: N

b-msg-009 | major | 05 §2/§7.1 vs 33 §6.2 + 34 §3 vs 29 §7 | Three scopes for `seq`, and clients are not told to reset after a driver returns. [V]
Evidence: 05 §2 "monotonic per driver"; 05 §7.1 "higher is newer for the same address" and "the provider's `Seq` for that address starts over" after a replay; 33 §6.2 "higher is newer, for the same address". 29 §7 promise 2 gives a fresh value after "up", but 33 does not say the client must forget its last `seq` for that address (the api's own read has no `seq`).
What a coder guesses: a client that drops events with `seq` ≤ last seen would discard everything after a driver restart.
Resolution: one definition: "`seq` is per (provider, address, subscription); it restarts on every replay". 33 §6.2 adds: "after `$links` up, every address of that driver starts a new `seq` run".
Decision: Y

b-msg-010 | minor | 05 §7.1 vs 21 §1.4 (+ 20 §5.6, 21-03 §2) | One word, two meanings, and 05's coalescing argument does not hold for 21's events. [V]
Evidence: 05 §7.1 "a jump is not a loss… Nothing meaningful is ever dropped… true only because events are snapshots"; 21 §1.4 "`{...payload, seq: uint32 +1, at}`… A gap in `seq` means a subscription coalesced events away". 21 knowingly uses a value that is an event (a press), so coalescing does drop information; 21-03 §2 says identical presses are two values, but two presses can still merge into one delivery.
Resolution: rename the value-level field (`n`) or add a sentence to 21 §1.4 "this `seq` is not the envelope `Seq`"; 05 §7.1 add "event-like values lose occurrences under coalescing; their consumers use `count`/`seq` to notice".
Decision: N

b-msg-011 | minor | 33 §5 (call progress) vs 05 §7.2 | Only one direction of the id rewrite is written. [GAP]
Evidence: 33 §5 "`<driver>:$getCallProgress.<client id>` becomes the internal id". Events and `GET` answers for it carry the internal address (05 §2 `Event.address` "always the concrete address"). 34-04-06 §5 reads it by the client id.
Resolution: 33 §5 adds "events on it go out with the client's id"; and say that a progress subscription ends with the CALL's response.
Decision: N

## C. Reserved tails and the relay

b-msg-012 | major | 05 §3 + 34-04-01/-02 + 34-03-01 vs 09, 11, 14, 16, 17 | The UI depends on a `$health` shape that no doc defines. [GAP]
Evidence: 05 §3 "its value's shape and meaning are that driver's own business"; 34-04-02 §3.2 "`$health` degraded"; 34-04-01 "down, degraded" and "its health detail"; 34-03-01 "badge… from `$links` and the driver's `$health`". Only 18 §7.2 defines values (`online`/`degraded`); 09 and 08 never mention `$health` (08 line 27 only says "is `$health`"); 11, 14, 16, 17 have none. A GET before the first `emit` is undefined (the dispatcher passes it to the handler, 05 §4).
Resolution: one shared type in 09 (or 08): `Health = { state: 'online'|'degraded'|'offline', detail?: LocalizedText }`; driver-kit emits it and answers `GET`. 05 keeps "driver's own" only for non-driver-kit drivers (which 33 §5 ignores anyway).
Decision: Y

b-msg-013 | minor | 33 §5 vs 05 §3, 30 §5.3 | What the relay does with the other reserved tails is not written. [GAP]
Evidence: 33 §5 mentions `$getCallProgress` and `$refs`; `$introspect`, `$health` are used by 34; `$subscriptions` is "the caller's own active subscriptions" (05 §3) — through the relay the caller is the api, so it would show the api's whole fan-out to a client. 30 §5.3 `markOrDefault(element)` has no element for a `$` tail.
Resolution: 33 §5 table row: "`$subscriptions`: `unknown-address`; `$introspect`, `$health`, `$refs`: relayed, access from the driver's introspection root (`view`)".
Decision: N

b-msg-014 | minor | 33 §6.1 vs 05 §7.1, 05 §8 | `SUBSCRIBE` answers `ok` even when the upstream subscription fails; the client learns only from the api's own read. [V]
Evidence: 33 §6.1 "`SUBSCRIBE` answers `ok`, `body: null`, once the session is registered"; 05 §7.1 a failed (re)subscribe "is only logged"; 33 §6.2 failed read = event with `error`. Not written: whether a tail that does not exist ends the subscription, and what `UNSUBSCRIBE` of an unknown address answers (`not-subscribed`, 05 §8, absent in 29 §8).
Resolution: 33 §6.2: "after an `error` event the subscription is dropped" or "is kept until the driver's next event"; one sentence.
Decision: N

## D. Close codes, lifecycle on the connection

b-msg-015 | minor | 33 §2 + §11 vs 30 §9.1 | Code 4408 has two timers. [V]
Evidence: 33 "no hello within 10 s"; 30 "10 s to authenticate" / "4408 no `auth` within 10 s". The doc does not say whether the 10 s start at the upgrade and share one budget (total 10 s) or run one after another (up to 20 s).
Resolution: "one budget: 10 s from the upgrade to the server hello, auth included".
Decision: N

b-msg-016 | minor | 29 §3 vs 33 §2 + §7 | When a draining api closes its sockets. [V]
Evidence: 29 §3 `drain`: "requests in flight finish within their deadlines"; `stop`: "closes… client connections". 33 §2 close table: "1001 the api drains or stops"; 33 §7 "on drain and stop it drops every subscription". Closing at drain would lose the in-flight responses 29 promises.
Resolution: 33 §2: "1001 at `stop`; at `drain` only new requests are answered `not-ready` and subscriptions are dropped".
Decision: N

b-msg-017 | major | 34 §3 line 75 + 34-02-03 §4 (`onClose`) vs 30 §9.1 + 33 §2 | The SPA has a rule for 4401 only; every other close code gets blind backoff. [GAP]
Evidence: 34 §3 "Connection lost: banner, reconnect with backoff 1, 2, 5, 10, 30 s"; only 4401 is mapped (34 §3 line 67, 34-02-03 §4 "auth: 4401 → /auth/login"). Codes defined elsewhere: 4403 revoked, 4410 token expired, 4400/4426 protocol, 4429 stalled, 1011, 1001 (restart).
Examples: 4403 reconnects forever against a revoked principal; 4410 should re-run login; 4426 loops after an upgrade (page stale).
Resolution: a table in 34 §3: code → action (4401/4410 login; 4403 sign-out page; 4426 reload SPA; 4429/1001/1011 reconnect; 4400 report and stop).
Decision: Y

## E. Other docs vs the messaging layer

b-msg-018 | major | 06 §3 (`bytes` = `Uint8Array`) + 33 §9 + 03 §2.5 vs 05 §2 `Value`, 05 §11, 01 §3 | A `bytes` value has no encoding on any hop. [GAP]
Evidence: 05 §2 `Value` = JSON-like (no `Uint8Array`); 05 §11 "length-prefixed JSON"; 01 §3 "no `Buffer`s" cross the boundary; 06 `bytes: ValueType<Uint8Array>`; 33 §9 "`{ "$upload": ref }` … becomes the bytes, a `bytes` value (06)"; 03 `tarball: Uint8Array` (a 4.8 MB tarball in the example, `upload.maxBytes` 50 MiB). `maxMessageBytes` (1 MiB) applies to the client's frames only; 05 states no frame limit on a link.
Resolution: 05 §2 one line: "a `bytes` value travels as `{ "$bytes": "<base64>" }`" (and the same on the wire, 33 §3), plus a link frame limit; or say that `$upload` bytes never use the link and `main` reads the file by ref.
Decision: Y

b-msg-019 | major | 29 §5 + 33 §1 + 30 §9 vs 03 §6.3 + 33 §10 | The first WS API has no `auth` or `acl`, against "every message to a driver has passed an api's authentication and ACL". [V]
Evidence: 29 §5 first line; 03 §6.3 `POST /setup` creates `extensions: [{ use: 'inspector' }]` with `drivers: ['*','main']`; 33 §10 "Bootstrap creates a WS API with `listen`, `publicUrl` and the `inspector` extension". 03 §6.2 calls the bootstrap's window the only one "without auth", but that window continues in the created api (it relays `main:apply`, `installPackage`, `$upload`) until someone adds `auth`/`acl` through the same unauthenticated Inspector. 34 §3 sequence line 67 assumes `auth` is present.
Resolution: decision for Tomas. (a) `/setup` also creates `auth` + `acl` (and `driver-auth`), or (b) the doc says "an api without `auth` refuses non-loopback clients", or (c) accepted, documented as a setup state. Hand over to `access` / `s-edge`.
Decision: Y

b-msg-020 | minor | 05 §4 vs 09 §3.12 + 11 §3 | The default deadline of a `MessagingHandle` call without `deadline` is not defined at the messaging layer. [GAP]
Evidence: 05 §4 `get(address, deadline?)`; 09 §3.12 "`timeoutMs`… for a call sent with no deadline; default 5000"; 11 transport "omitted ⇒ this transport's own default timeout"; 33 §11 `defaultTimeoutMs` 5000. Three defaults by coincidence of value, none owned by 05/07.
Resolution: 07 §6: `defaultCallBudgetMs = 5000` used by `MessagingHandle` when `deadline` is absent.
Decision: N

## F. Names with two meanings, double definitions

b-msg-021 | minor | 05 §2 + 33 §2/§5 + 30 §9.1 | `Origin`/`origin`: HTTP header and messaging provenance. `client`: `ClientHello.client` (a software label "inspector/1.4.0", logs only) vs `Origin.client` (the session id) vs the `client` package. `session`: ws connection id (`ServerHello.session`, `Origin.client`) vs `sid`, the auth session in the token (30 §6, §8.2). [V]
Evidence: 33 §2 "Origin checked… `Origin` header"; 33 §5 `origin` row; 33 §2 `client?: string // for logs only`; 33 §5 `client: <session id>`; 30 §8.2 `sid` in the `uv` signature.
Resolution: glossary line in 33 §2: "connection id" (ws) vs "login session `sid`" (auth); rename `ClientHello.client` to `agent`.
Decision: N

b-msg-022 | minor | 01 §5, 01 §6 vs 05 §2, §3, §5 | Stale delegations in 01. [V]
Evidence: 01 §5 "All three travel in an envelope carrying a correlation id, an origin and a deadline" — 05 §2 `Event` has none of the three. 01 §6 "05 is where a concrete grammar gets specified, per driver class" and "shape… is 05's job" vs 05 §3 "tail grammar owned entirely by the issuing driver" and 05 §5 "never this file's concern" (owned by 09 for driver-kit).
Resolution: 01 §5: "requests carry id, origin, deadline; a response `re`; an event `from` and `seq`"; 01 §6 point to 09 §3/§4 for grammar and shapes.
Decision: N

## Checked and consistent

- `ErrorKind` list 05 §8 = uses in 09 §3.6, 10 §3, 11 §5, 14 §6, 29 §8 (except b-msg-004). `unreachable` vs `link-down`: 05 §8, 29 §7, 09 §3.12 agree.
- `internal-error`: handler throw (05 §4), unknown `domainErrorKind` (09 §3.6), 10 §9 write failure, `detail`/`info` kept in the daemon and `ref` sent (29 §8 = 33 §3).
- Deadline: 05 §2 absolute, 07 §6.3 rebuilt per hop, 33 §3 `timeoutMs` relative, 33 §5 now + `timeoutMs` clamped, 07 §6.2 `min()`; 34-04-06 composer limits = 33 §2.
- Subscriptions: one internal per address (29 §6 = 33 §6.1 = 05 §7.1 upsert); coalescing 05 §7.1 = 33 §6.3; want-list replay 05 §7.1 = 29 §7; `onLink(true)` after replay 05 §4 = 29 §7.
- `$links`: excludes `kv`, private links, non-driver-kit (29 §6, 33 §4, §5, §13); `main` is driver-kit (03 §1) so it is relayed; `'*'` and private links resolved by 33 §5 order.
- Generation/`epoch`: 05 §6 = 09 §3.10 (16 changes, other epoch → `full`) = 29 §7 (`full` with a new epoch).
- `domainErrorKind` closed set, methods only: 03 §2.4 (`static-config`, `conflict`, `busy`…), 10 (`key-not-found`), 17 (`cursor-invalid`) = 34-04-03; `apply` outcomes `applied`/`invalid` are body values (03), 34-04-04 reads them as such.
- l10n order 32 §5 = 33 §7 onion; `lang`/`setLang` owned by one extension (33 §7 `messageTypes`); `lang` before the server hello allowed by 33 §2.
- Upload: `$upload` CALL → ref → POST → `{ "$upload": ref }` swap: 33 §9 = 03 §2.5 (`tarball`) = 34-04-05; limits 50 MiB / 2 refs agree (apart from b-msg-018).
- Close code values: 33 (1001, 1003, 1009, 4400, 4408, 4426, 4429) and 30 (4401, 4403, 4408, 4410) do not overlap except the shared 4408 (b-msg-015).
- `Origin` stamp (33 §5) = what 10 §2 needs for the namespace (`instanceType`, `instanceId`); `actor` overwrite 29 §5 = 30 §9.2.
