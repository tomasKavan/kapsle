# w1-api — docs 29, 30, 32, 33

Cluster: 29-APIs, 30-Auth-and-ACL, 32-Localization, 33-WS-API. Reading path done (AGENTS, READMEs, basics/02, kapsle README, 01). Cross-checks opened: 02 §5/§7.1, 05 §7.1/§9, 07 §4.1, 09 §3.2, 19 §9, 34 §5, 03 §6.3.

## Traits

### Doc 29 — APIs
T-29-001 | 29 §1-2 | api,plug | naming | Packages are `api-<name>`; a relay api speaks messaging on the wire, a mapping api translates to a foreign model | `relay api`, `mapping api`
T-29-002 | 29 §1 | api | naming | An api must not depend on `main` or on any driver package, except a driver's published types | `DeviceType`
T-29-003 | 29 §3 | api,core | config,lifecycle | An api's links are `drivers:`, main's field, stripped before the module schema runs; extension private links are added, never relayed | `drivers`
T-29-004 | 29 §3 | api,msg | naming | Nothing addresses an api; only a `DriverId` is addressable, so an api never calls `onRequest` | `onRequest`
T-29-005 | 29 §3 | api | lifecycle | Placement default `worker_thread`; `child_process` only recommended, nothing checks it | `worker_thread`, `child_process`
T-29-006 | 29 §3 | api | lifecycle | `configure` builds projection, no listen; `start` listens; bind error rejects `start` naming the port; no `reload`, stop and start | `EADDRINUSE`
T-29-007 | 29 §3 | api | lifecycle | `drain` takes no new requests; in-flight ones finish within their deadlines; `stop` closes listeners and connections | `drain`, `stop`
T-29-008 | 29 §4 | api | persist | Translation state (sessions, subscriptions, projection, schema cache) is memory only and rebuilt after restart | `translation state`
T-29-009 | 29 §4 | api | persist | Protocol identity state (fabrics, keys, TLS key and cert) lives in KV namespace `api.<id>`; secrets as sensitive keys | `api.<id>`, `kvClient`
T-29-010 | 29 §4 | api | persist,naming | Renaming an api id is a new KV namespace; the Matter bridge is paired again | `api.<id>`
T-29-011 | 29 §4 | api | persist | An api has no user data besides identity state; it does not list `kv` in `drivers:` | `kv`
T-29-012 | 29 §5 | api,drv | access,sec | Every message to a driver has passed an api's authentication and ACL; the driver trusts the call | `gate`
T-29-013 | 29 §5 | api | access | `Origin.client` is for logs; nothing decides on it | `Origin.client`
T-29-014 | 29 §5 | api | access,msg | A gate refusal is the api's own wire error, not an `ErrorKind`; the driver never sees the call | `ErrorKind`
T-29-015 | 29 §5 | api,drv | access,values | `Actor` = `{ realm, id?, name?, level?: 'l1'|'l2', via? }`; `Values.actor()` is an optional struct member annotated `actor: true` | `Actor`, `Values.actor`
T-29-016 | 29 §5 | api,drv | access,sec | The api always overwrites an `actor` member with its own caller, or removes it; a delegating peer's `actor` is kept with `via` | `actor`, `via`
T-29-017 | 29 §5 | api | access,sec | `access.proof` is binding: the api obtains the proof before relaying or refuses; a delegating peer's call counts as proven | `access.proof`
T-29-018 | 29 §5 | api | access,sec | `access.inClients: 'forbidden'` is binding for every api: never relayed, left out of introspection | `inClients`
T-29-019 | 29 §5 | api | access | Privilege marks are input: WS API and Home API use them as written, Matter bridge does not, a plugin chooses | `access`
T-29-020 | 29 §5 | api,home | access | PIN caller reaches the driver as the PIN's user at `l1`; a rule passes no actor; `realm: 'matter'` / `'mqtt'` for those apis | `level`
T-29-021 | 29 §5 | drv | access | A driver forwarding a call passes the `actor` argument as it got it; a user-mapping driver accepts only realms it knows | `by`, `grantaccess`
T-29-022 | 29 §6 | api | lifecycle | The api's drivers are `ctx.messaging.links()`, live across a reload; `kv` is always among them | `links`, `onLink`
T-29-023 | 29 §6 | api | values | The projection is built with `followIntrospection`, one per linked driver; a generic api never switches on `kind` | `followIntrospection`
T-29-024 | 29 §6 | api | lifecycle | A driver the api does not understand is skipped and logged once, not refused | `skipped`
T-29-025 | 29 §6 | api,msg | msg,res | One internal subscription per address, fanned out; the api caches no values | `subscription`
T-29-026 | 29 §6 | api | access | Linked is not exposed: ws-kit never relays `kv`, because a client call would land in the api's own namespace | `kv`
T-29-027 | 29 §7 | api,msg | lifecycle | `onLink(d,true)` fires after the want-list replay; the api then `GET`s each subscribed address | `onLink`
T-29-028 | 29 §7 | api | msg | Client promises: a gap is reported (down then up); a fresh value per subscription after up; a write is never re-sent; nothing served while the driver is gone | `link-down`
T-29-029 | 29 §7 | api | msg | Tails that vanish after a reload end their client subscriptions | `$introspect`
T-29-030 | 29 §8 | api | msg | A relay api sends `ResponseError` as it is; for `internal-error` `detail` and `info` stay in the daemon and a `ref` is sent | `ref`, `internal-error`
T-29-031 | 29 §8 | api | msg | Mapping guidance: `unknown-address` 404, `unsupported-method` 405, `bad-payload` 400, `domain-error` 409, not-ready/unreachable/link-down 503, timeouts 504 | `ErrorKind`
T-29-032 | 29 §9 | api | config | `listen` is optional and overrides only port, host, TLS; two apis cannot share a port; no declaration to `main` | `listen`
T-29-033 | 29 §10 | api,plug | config | Minimum api is a `ModuleDescriptor`; MQTT is an example only, not a shipped package | `ModuleDescriptor`

### Doc 30 — Auth and ACL
T-30-001 | 30 §1,3 | auth | naming | One driver `driver-auth` and two WS extensions `auth`, `acl`, for every api on `ws-kit` | `driver-auth`, `auth`, `acl`
T-30-002 | 30 §2 | auth | naming | Principals: `user:<id>`, `node:<nodeId>`, `client:<id>`; a session is a node's own login, never valid on another node | `Principal`, `Session`
T-30-003 | 30 §3.1 | auth | persist | `driver-auth` owns its own SQLite file, mode 0600, not the KV driver; `mode` `local` (is the IdP) or `site` (read-only replica) | `mode`, `file`
T-30-004 | 30 §3.1 | auth,api | access,sec | Extension-only methods and readings are `inClients: 'forbidden'`; management ones are `administer` and relayed | `openSession`, `check`, `changes`, `directory`
T-30-005 | 30 §3.1 | auth | access | In `site` mode `setPin` and `pairPeer` answer `domain-error` `site-managed` | `site-managed`
T-30-006 | 30 §3.2 | auth | config | `AuthConfig`: `nodeId` `^[a-z0-9-]{1,32}$` unique in site; `syncS` default 300; `file` default `/var/lib/kapsle/auth.sqlite` | `nodeId`, `syncS`
T-30-007 | 30 §3.3 | auth,api | lifecycle | Both extensions take `{ idp: <driver-auth id> }` and declare it as a private link; the Home API fixes both, the WS API lists them | `idp`, `declaredLinks`
T-30-008 | 30 §4.1 | auth | access | A role is a group with a grants attribute; RBAC only; replica walks group parents itself | `kapsle.grants`
T-30-009 | 30 §4.1 | auth | access,config | Attribute names: `kapsle.nodeKey`, `kapsle.delegate`, `kapsle.clientKeys`, `kapsle.pin`, `kapsle.pinHash`; grants attribute has `v: 1` | `kapsle.*`
T-30-010 | 30 §4.2 | auth | access,sec | A PIN identifies its user (no name typed), 6 digits or more, unique in site; only an Argon2id hash is synced | `kapsle.pinHash`
T-30-011 | 30 §4.3 | auth | time,res | Sync polls every `syncS`, at start and when the IdP returns; a webhook only triggers a poll; a sync never fails as a whole | `syncS`
T-30-012 | 30 §4.3 | auth | access | Bad grant: skipped with an issue; unknown `v` skips the group's attribute; foreign `node:`/`device:` grants are normal and do not apply | `Issue`
T-30-013 | 30 §4.3 | auth | access | Node-local `disable` wins over sync until an admin clears it; a principal inactive at the IdP loses sessions at next sync | `disable`
T-30-014 | 30 §5.1 | auth,api | access | `view < operate < manage < administer`; 30 never redefines a mark | `Privilege`
T-30-015 | 30 §5.2 | auth | access | Scopes: `site`, `node:<id>`, `zone:<id>`, `device:<node>/<address>`; grants only add up, highest wins, no deny | `Grant`, `Scope`
T-30-016 | 30 §5.2 | auth,home | access | Management is per home driver: a grant reaching `<home>:manage` manages that whole driver | `manage`
T-30-017 | 30 §5.3 | auth,home | access,res | `acl` keeps one copy of each relayed home driver's `listHierarchy`, refreshed on `hierarchyRev`; a session keeps only its grants | `listHierarchy`, `hierarchyRev`
T-30-018 | 30 §5.3 | auth,api | access,msg | Refusal is `{ kind: 'auth', code: 'forbidden' }`; `$links` and `$upload` need only an open session; `$ext.*` need the declared privilege from a `site` or `node:<this>` grant | `forbidden`
T-30-019 | 30 §5.3 | auth | access | `afterIntrospect` drops devices below `view` and fields below `read`; `onPush` drops what a session may no longer see | `afterIntrospect`, `onPush`
T-30-020 | 30 §5.3 | auth | access,lifecycle | Grants change: session grants replaced, subscriptions below `view` end. `driver-auth` lost: sessions keep grants, new connections refused | `changes`
T-30-021 | 30 §6.1 | auth | access,sec | Node access token: EdDSA JWT (`jose`), `sid`, `acr`, `auth_time`, no grants inside; validity decided by the session table | `at+jwt`, `sid`, `acr`
T-30-022 | 30 §6.2 | auth | time,res | Lifetimes: access token 10 min; refresh/cookie 30 d idle and 30 d absolute; one-time local session ≤ 12 h, no refresh | `exp`
T-30-023 | 30 §6.2 | auth | access,sec | Refresh tokens are opaque, rotated on every use; reuse of an old one revokes the session | `refresh`
T-30-024 | 30 §7.1 | auth | access | Shell login: `POST /auth/site { idToken }` + DPoP proof; then `POST /auth/keys { K, B }`; the node never calls the IdP to log a user in | `/auth/site`, `/auth/keys`
T-30-025 | 30 §7.2 | auth,api | access | Browser: `/auth/login` → `/auth/callback`; node keeps nothing from the IdP; cookie HttpOnly, Secure, SameSite=Strict; `Origin` must be `publicUrl` | `/auth/login`, `/auth/callback`
T-30-026 | 30 §7.3-7.4 | auth | access | Local IdP: `/auth/login`, `/auth/password`; IdP down: `POST /auth/local` with K+B (`l2`) or PIN (`l1`), one connection, ≤ 12 h, logged | `/auth/local`
T-30-027 | 30 §7.5 | auth | access | K (session key, DPoP) and B (biometry-only step-up key) registered per node at first online login, never via the IdP | `K`, `B`
T-30-028 | 30 §8.1 | auth,api | access | Levels `l1` (password, refreshed session, PIN) and `l2` (device key + biometry, passkey UV, MFA); freshness kept apart as `auth_time` | `l1`, `l2`
T-30-029 | 30 §8.2 | auth,api | access,msg | Proof is for one call: `error {kind:'auth', code:'proofNeeded', kinds, nonce, exp}` then the retry carries `proof {nonce, kind, keyId, sig}` | `proofNeeded`, `proof`
T-30-030 | 30 §8.2 | auth | access,time | Nonce single use, ~60 s, bound to address, method and arguments; kinds `uv`, `pin`, `ack` (`ack` only within 5 min of `uv`) | `nonce`, `argsHash`
T-30-031 | 30 §8.2 | auth,api | access | A PIN proof makes that one call run as the PIN's user with their grants at `l1`; the session does not change | `pin`
T-30-032 | 30 §8.2 | auth | access,sec | PIN failures counted per source and across the site with growing delays; the count is written before each check | `failures`
T-30-033 | 30 §8.3 | auth,home | access | Rule consent for a `proof` method: api fills `by` incl. `level`; home driver accepts only `level: 'l2'` | `by`, `level`
T-30-034 | 30 §9.1 | auth,api | msg,access | Hello messages `auth_required`, `auth`, `auth_ok`, `auth_invalid`; nothing before `auth_ok`; 10 s to authenticate; no token in a URL | `auth_ok`
T-30-035 | 30 §9.1 | auth,api | msg,time | Renewal in-band by another `auth`; without it the api closes at `exp` + 30 s | `exp`
T-30-036 | 30 §9.1 | auth,api | msg | Auth close codes: 4401 invalid, 4403 revoked/disabled, 4408 no auth in 10 s, 4410 token expired | `4401`, `4403`, `4408`, `4410`
T-30-037 | 30 §9.1 | auth,api | access | `session.state.auth` holds principal, grants, level, `sid`; extensions after `auth` read the user from it | `session.state.auth`
T-30-038 | 30 §9.2 | auth,api | access | `acl` fills every `actor` member from `session.state.auth`, or the PIN's user, or keeps the delegating peer's | `actor`
T-30-039 | 30 §10 | auth | access | Enrolled client `client:<id>`: one-time code 10 min, `POST /auth/enrol`, TLS pinned to the node key fingerprint | `enrolClient`, `/auth/enrol`
T-30-040 | 30 §11.1-2 | auth | access,sec | Node key Ed25519, made at install; both sides prove themselves with nonces, no clock needed: `sign(key, n1 ‖ 'house' ‖ n2)` | `nodeKey`
T-30-041 | 30 §11.2 | auth,core | access | Site IdP: peers only from the IdP, `pairPeer` refused; local IdP: `pairPeer` approved in the Inspector | `pairPeer`
T-30-042 | 30 §11.4 | auth,drv | access,sec | A peer with `kapsle.delegate: true` may pass a user on; `via` set; `proof` counts as met; its own grants still checked; others get `actor` overwritten and `proof` refused | `via`, `delegate`
T-30-043 | 30 §12 | auth,api | naming,sec | One canonical name per node = `publicUrl`; node holds its own certificate; `.local` only for discovery and redirect; passkey RP ID = host or parent domain | `publicUrl`
T-30-044 | 30 §12 | auth,api | naming | mDNS `_evok._tcp` with `nodeId` and key fingerprint in TXT | `_evok._tcp`
T-30-045 | 30 §13 | auth | persist | SQLite holds directory copy, hashed refresh tokens, registered keys, PIN hashes, failure counters, issues; node key and `apiToken` are secrets | `auth.sqlite`
T-30-046 | 30 §13 | auth | time | After a power cut with no NTP and no IdP the saved time is used, behind never ahead; `auth_ok` carries the node's time | `time`
T-30-047 | 30 §16 | auth | access | Open: PIN uniqueness is the admin's for now → M5.1; hardware/IdP facts → M3.15 | `PIN`

### Doc 32 — Localization
T-32-001 | 32 §1 | api | msg,values | Drivers answer in every language; introspection stays one payload; l10n resolves to one language at the edge | `l10n`
T-32-002 | 32 §2 | api | values | Session language is a list of BCP 47 tags: `hello.lang` → `Accept-Language` by q → `defaultLang` → `'en'` | `lang`, `defaultLang`
T-32-003 | 32 §2 | api | values | Resolution per tag: the tag, its primary subtag, then `en`; at most 8 tags; malformed tags dropped | `resolveText`
T-32-004 | 32 §2 | api | values | `lang: "*"` means no resolution, every language as drivers send it; `*` in `Accept-Language` is ignored | `*`
T-32-005 | 32 §3 | api | msg | Server control `lang` in `onConnection` before the server hello and after each `setLang`; client control `setLang` any time after | `lang`, `setLang`
T-32-006 | 32 §3 | api,ui | msg | After a changed `lang` the client re-fetches `GET <driver>:$introspect` without `since` and its values; l10n pushes nothing | `$introspect`
T-32-007 | 32 §4 | api | values | Only schema-marked text is resolved: `label`, `hint`, `helpMd`, `enumLabels`, group `label`; values of format `text`; annotations inside format `schema`; `$refs` `RefChoice.label` | `Values.text()`
T-32-008 | 32 §4 | api | values | `LocalizedText` in a value reaches clients resolved only if its schema member is `Values.text()` | `PluginMeta`
T-32-009 | 32 §4 | api | values | Never resolved: user-typed text, log messages, an error's `detail` | `detail`
T-32-010 | 32 §5 | api | msg | l10n is listed after `acl`; after-hooks run in reverse, so l10n resolves first and `acl` filters the resolved payload | `extensions`
T-32-011 | 32 §5 | api | res | One resolved introspection per `(driver, generation, langs)`, shared by sessions, LRU, at most `cacheEntries` (default 64); values resolved per message, uncached | `cacheEntries`
T-32-012 | 32 §6 | api | config | `L10nConfig`: `defaultLang` default `en`, `cacheEntries` uint16; without l10n the api relays as for `*` | `L10nConfig`
T-32-013 | 32 §1 | api | values | Number, date and unit formatting is the UI's; no translation catalogs; a module ships all its languages inline | `LocalizedText`

### Doc 33 — WS API
T-33-001 | 33 §1 | api | naming | `api-ws`, `type: ws`, default port 8401; `ws-kit` is the shared base of WS API and Home API (§2-§7) | `ws-kit`, `8401`
T-33-002 | 33 §2 | api | msg,lifecycle | Connection: upgrade (Origin checked) → client hello → `onConnection` of each extension in list order → server hello opens the session | `hello`, `onConnection`
T-33-003 | 33 §2 | api | sec | An upgrade with an `Origin` must match `publicUrl`'s origin, else 403; no `Origin` passes | `Origin`, `publicUrl`
T-33-004 | 33 §2 | api | time | Client hello is the first message within 10 s; ws-kit reads only `v` and `client` | `ClientHello`
T-33-005 | 33 §2 | api | msg | A `WsRefusal` in `onConnection` closes with its code; following extensions do not run | `WsRefusal`
T-33-006 | 33 §2 | api | msg,res | `ServerHello`: `v`, `apiId`, `kapsleVersion`, `session`, `limits` (`maxMessageBytes` 1 MiB, `maxSubscriptions` 10 000, `defaultTimeoutMs` 5000, `maxTimeoutMs` 600000) | `ServerHello`, `Limits`
T-33-007 | 33 §2 | api | msg | ws close codes: 1001 drain/stop, 1003 binary, 1009 too large, 4400 protocol, 4408 hello timeout, 4426 `v`, 4429 non-reading client | `4400`, `4426`, `4429`
T-33-008 | 33 §3 | api | msg,time | Wire = 05 §2 as JSON text; `origin` not sent, `deadline` becomes relative `timeoutMs`, `v` only in hello | `timeoutMs`
T-33-009 | 33 §3 | api | msg | Message kind by fields: `type` control, `method` request, `re` response, else event; `id` is a string unique among in-flight | `WireRequest`, `WireResponse`, `WireEvent`
T-33-010 | 33 §3 | api | msg | Responses in any order; events for one address in order; `maxMessageBytes` limits only what the client sends | `id`
T-33-011 | 33 §3 | api | msg | `WireError` = `ResponseError` | `{internal-error, ref}` | `{kind, code, detail?}` (a refusal); ws codes `duplicate-id`, `too-many-subscriptions` | `WireError`
T-33-012 | 33 §4 | api | naming | An address starting `$` with no `:` is the api's: `$links` (GET, SUBSCRIBE), `$upload` (CALL), extensions' `$ext.<id>.…`; any other → `unknown-address` | `$links`, `$ext`
T-33-013 | 33 §4 | api | msg | `$links` lists relayed drivers only (not `kv`, private links, non driver-kit); `seq` is the api's own counter; down in `$links` is the only gap report | `$links`
T-33-014 | 33 §5 | api | access,msg | Relay requires: driver in `drivers:`, not `kv`, not an extension's private link, built on driver-kit, else `unknown-address` | `driver-kit`
T-33-015 | 33 §5 | api | access | A field marked `inClients: 'forbidden'` answers `unknown-address` as if absent | `inClients`
T-33-016 | 33 §5 | api | msg | Relay stamps `origin {instanceId: apiId, instanceType:'api', client: session id}`; `deadline` = now + `timeoutMs`, clamped; new internal id mapped back | `Origin`, `MessageId`
T-33-017 | 33 §5 | api | msg | Call progress: `<driver>:$getCallProgress.<client id>` is rewritten to the internal id; `options` and `$refs` relayed as is | `$getCallProgress`
T-33-018 | 33 §5 | api | lifecycle | A driver whose introspection `type` is not `driver-kit` is ignored, logged once; ws-kit reads nothing past `type` | `type`
T-33-019 | 33 §6.1 | api | msg,res | One internal subscription per address for the whole api; last session out unsubscribes; `SUBSCRIBE` answers `ok`, `body: null`, then the value follows as an event | `SUBSCRIBE`
T-33-020 | 33 §6.2 | api | msg | An event without `seq` is the api's own read (after SUBSCRIBE or driver return); dropped if a driver event for that address arrived after the GET was sent | `seq`
T-33-021 | 33 §6.2 | api | msg | `seq` only orders; a jump is not a loss; a failed read goes out as `error` `unreachable`, never an old value | `seq`
T-33-022 | 33 §6.3 | api | msg,res | Per session per address one pending event, newer replaces; responses never replaced; buffer above `highWaterBytes` for `stallMs` → close 4429 | `highWaterBytes`, `stallMs`
T-33-023 | 33 §7 | api,plug | lifecycle | WS extension: created once at the api's configure; hooks `onConnection`, `onMessage`, `onClose`, `before/afterRequest`, `before/afterIntrospect`, `onPush`, `onApiRequest`, `httpRoutes`, `mdnsTxt`, `stop` | `WsExtension`
T-33-024 | 33 §7 | api | lifecycle | Onion: `onConnection` and `before*` in list order, `after*` and `onPush` in reverse; `session.state` carries typed data from one extension to the next | `session.state`
T-33-025 | 33 §7 | api | msg | Control types are owned by one extension (`messageTypes`); unowned types ignored; two claimants fail `start` | `messageTypes`
T-33-026 | 33 §7 | api | naming | Extension addresses start `$ext.<id>.`; overlap, foreign prefix, repeated extension id fail `start`; undeclared method → `unknown-address` | `ApiAddressDecl`
T-33-027 | 33 §7 | api | persist | `ctx.kv` keys land as `ext.<id>.<key>` in `api.<apiId>`; everything else of an extension is memory only | `ctx.kv`
T-33-028 | 33 §7 | api | msg | A throwing hook: `onConnection` → 1011; `before/afterRequest` → `internal-error` with ref; `onPush` → event dropped | `1011`
T-33-029 | 33 §7 | api | lifecycle | On drain/stop ws-kit drops an extension's subscriptions and callbacks, then calls `stop()`; extensions have no reload | `stop`
T-33-030 | 33 §8 | api | naming | HTTP: `/ws`, `POST /upload`, `GET /health` (no auth), extension routes; the rest 404; two claims on one path fail `start` | `/health`
T-33-031 | 33 §8 | api | sec | `trustedProxies` decides which `X-Forwarded-*` is believed; mDNS `_evok._tcp` TXT `apiId`, `v`, `path=/ws`, plus `mdnsTxt()`; `.local` Host gets 308 to `publicUrl` | `trustedProxies`, `mdns`
T-33-032 | 33 §9 | api | msg,res | Upload: `$upload` CALL → `{ref, exp}`; `POST /upload` with header `X-Evok-Upload`; ref 128 random bits, 10 min, one session, one POST | `$upload`, `X-Evok-Upload`
T-33-033 | 33 §9 | api,core | msg,res | `{ "$upload": ref }` in a payload becomes the bytes at relay; temp file in runtime dir; `upload.maxBytes` 50 MiB, `maxRefs` 2 | `upload`
T-33-034 | 33 §9 | api | msg | POST answers 200, 404, 409, 411, 413, 422; ws codes `upload-too-large`, `upload-limit`, `upload-unknown` | `409`, `422`
T-33-035 | 33 §10 | api | config | `publicUrl` is the origin for Origin check, cookie, OIDC redirect, passkey RP ID; absent: `http(s)://<hostname>:<port>` | `publicUrl`
T-33-036 | 33 §11 | api | time,res | Ping every 30 s, no pong in 30 s ends it; `maxSessions` 64 → upgrade 503; `highWaterBytes` 1 MiB; `stallMs` 30 000 | `maxSessions`
T-33-037 | 33 §12 | api | msg | Wire `v` covers §2-§9; within a `v` only additions; unknown `v` → `{type:'unsupported', v:[1]}` + 4426; driver schemas are not versioned here | `v`, `unsupported`

## Coder findings

Tags: [V] stated in a doc, [I] inferred, [GAP] docs silent.

C-api-001 | blocker | 30 §8.2 vs 33 §3 | inconsistent-inside-doc | [V] The proof example sends `{ "id": 7, "call": "home:device.local.12.unlock" }`, numeric `id`/`re`, a `proof` field and an error `{kind:'auth', code:'proofNeeded', kinds, nonce, exp}`. 33 §3 has `WireRequest {id: string, address, method, …}` with no `call` or `proof`, kinds are told by field (`method` → request), and the refusal variant of `WireError` is `{kind, code, detail?}` only. | Whether `proof` is a field of `WireRequest`, whether `call` exists, how a request with `call` is classified, where `kinds`/`nonce`/`exp` live in the error. | Add `proof?: Proof` to `WireRequest` and `ProofNeeded` to `WireError`; rewrite the 30 example as `{ "id": "7", "address": "home:device.local.12.unlock", "method": "CALL" }`, string ids.

C-api-002 | blocker | 33 §5 vs 30 §3.1, §15 | inconsistent-inside-doc | [V] 33 §5: a driver is relayed only if "not an extension's private link". 30 §3.1: "An api that lists `auth` in `drivers:` relays only what is not marked `inClients: 'forbidden'` — the management below"; 30 §15 tests this "even with `auth` in `drivers:`". [V] `'*'` expands to every driver (05 §9) and `auth` is also the extensions' private link (30 §3.3). | If `auth` is both in `drivers:` (via `'*'`) and a private link, is it relayed? If 33 §5 wins, the Inspector never sees `directory`, `revoke`, `enrolClient`. If 30 wins, the 33 §5/§4 rule has an unstated exception. | One rule: "a driver in `drivers:` is relayed even when an extension also links it privately; `$links` lists it". Or: management goes through `$ext.*`. Choose and state in 33 §5.

C-api-003 | blocker | 30 §3.1 | undefined-type | [V] `Session`, `OpenArgs`, `RefreshArgs`, `SessionState`, `Challenge`, `ChallengeArgs`, `ProofResult`, `ProofArgs`, `GrantList`, `DirectoryRev`, `DirectoryView`, `IssueList`, `SyncState`, `SessionList`, `Enrolment`, `ClientArgs`, `PeerArgs`, `PinArgs` are used and never defined; nor is the shape of `session.state.auth` (30 §9.1: "principal, grants, level, sid"). | Every field of the internal protocol between the extensions and `driver-auth`, the proof payload (where the PIN goes), field names of `state.auth` (34 §5 and 33 §7 depend on it). | Add one table per type, or one `ts` block, in 30 §3.1; export `AuthState` as 33 §7 demands ("each extension exports the type of its key").

C-api-004 | major | 30 §9.1 vs 33 §2 | ordering | [V] 30: `auth_required` is sent "first, after the upgrade". 33: the client hello is first, within 10 s, then `onConnection` runs; l10n reads `hello.lang` (32 §2). 30 §11.2 shows `house → auth_required` for a peer with no hello. | Does the server send `auth_required` before the client hello or after? Does `auth` read `session.hello`? What does a peer (`RemoteLink`) send as hello? | State: client hello → `onConnection(auth)` sends `auth_required`; show the peer sequence with its hello.

C-api-005 | major | 30 §9.1, §7.2, §6.2 | undefined-default | [V] "Renewal in-band: another `auth` with a fresh token"; a browser has only an HttpOnly cookie and keeps no token; "Without one, the api closes at `exp` + 30 s". [V] No `/auth/refresh` route exists in 30 (routes: `/auth/site`, `/keys`, `/password`, `/local`, `/login`, `/callback`, `/enrol`), though `refresh` exists on the driver. | How a browser socket lives past 10 min (cookie session: what is `exp` in `auth_ok`?). How the shell turns its refresh token (DPoP-bound) into a new access token: HTTP or WS? | Add `POST /auth/refresh` (DPoP) for the shell; for cookie sessions say `auth_ok.exp` = session end or that the server renews by itself without a message.

C-api-006 | major | 30 §6.2, §7.4 vs §9.1 | inconsistent-inside-doc | [V] One-time local session: "single connection, ≤ 12 h, no refresh". Access token 10 min; socket closed at `exp` + 30 s unless renewed in-band. | A local session dies after 10 min, or its token lives 12 h? | "A one-time local session's token has `exp` = 12 h (or session end); no renewal."

C-api-007 | major | 30 §7, §10 | hidden-dependency | [GAP] Routes the flows need and 30 does not list: logout, passkey registration for a browser ("a passkey registered on this node"), passkey assertion verification (route or in the proof message), K/B removal/rotation, session list for the user. | Which HTTP routes and bodies exist beyond the seven named. | Add a table "`/auth/*` routes: method, body, answer, who may call".

C-api-008 | major | 30 §8.2 | undefined-type | [V] `uv`: "B signs `{ nonce, exp, node, sid, address, method, argsHash }`". [GAP] Signature algorithm of K/B (hardware keys are usually P-256, not Ed25519), encoding of `sig`, canonical form of `argsHash` (which JSON canonicalisation, which hash, hash of `{"$upload": ref}` or of the bytes), format of a passkey assertion proof. | Cannot be interoperable with the shell (31) without guessing. | Pin: ES256 over canonical JSON (RFC 8785), SHA-256, base64url; define `Proof` as a zod/`Values` struct.

C-api-009 | major | 30 §4.2, §8.2 | not-testable | [V] "A PIN identifies its user"; PIN hash is Argon2id, synced, "unique in the site". [GAP] Argon2id parameters; how a PIN finds its user. A salted hash per user means one Argon2 run per user per attempt. | Whether to hash against all users (cost grows with users), or use an unsalted/keyed lookup hash (weaker). On Patron-class CPU one Argon2id run is tens to hundreds of ms [I]. | State the lookup: e.g. a keyed index `HMAC(siteKey, pin)` beside the Argon2 hash, and the Argon2 parameters.

C-api-010 | major | 30 §8.2 | undefined-default | [V] "PIN failures are counted per source and across the site, with growing delays; the count is written before each check." [GAP] Delay schedule, threshold, lockout, what a "source" is (IP? session? client principal?), reset rule. "Across the site" needs a counter shared by nodes; 30 §3.1 says a replica is read-only. | Numbers, and how nodes share a site-wide counter (or that it is per node). | "Per node; 1 s doubling to 5 min after 3 misses; reset after 15 min without a miss"; drop "across the site" or define sync.

C-api-011 | major | 30 §5.3 vs §8.2 | inconsistent-inside-doc | [V] §5.3: `allowed = privilege(session, address) >= mark && proof ok`. §8.2: a PIN proof "makes that one call run as them: their grants are checked". | For a kiosk call: is the kiosk's session grant checked first (it may lack `operate` on the door), or only the PIN user's, or both? | "With `pin` proof the privilege is `privilege(pinUser, address)`; the session's own grants are not consulted for that call" (or the intersection). Put it in the §5.3 formula.

C-api-012 | major | 30 §8.1-8.3, 29 §5 | ambiguous-term | [V] `actor.level` is "how sure the api is of the user"; session `acr` is `l1` for a password login; a `uv` proof is biometry (`l2` by §8.1); §14 "unlock runs with actor Petr, l2". 8.3 needs `l2` for rule consent. | Is `actor.level` the session's level, or raised to `l2` for one call by a `uv` proof? And for `ack` or `pin`? | "`actor.level` = highest level proven for this call: `uv` → l2, `pin` → l1, `ack` → the `uv` it relies on."

C-api-013 | major | 30 §5.2-5.3 | hidden-dependency | [V] `zone:` check walks "tail → group → room → zone", from `listHierarchy.members` (group → device tails, 19 §9: `device.local.7`). Address in the example is `home:device.local.12.unlock`. 01 §6: tails are opaque outside the driver. `device:` scope "covers that one address". | `acl` must cut `device.local.12` from `device.local.12.unlock` (parse home's tail grammar). Does a `device:` grant on `…12` cover `….12.unlock`? What about a device in no group, a `remote` device tail with nested dots (`device.remote.garden.home.device.local.5`)? | Say: "a grant on a device tail covers every address under it (prefix on dot-segments)", and that `acl` is allowed to know home's `device.` prefix; or `listHierarchy` lists every endpoint tail.

C-api-014 | major | 30 §6, §8.2, §13 vs basics/02 §4.2, 07 §4.1 | hidden-dependency | [V] `Clock.now()` is monotonic and `Date.now()` is banned outside logging. 30 needs wall time for `iat`/`exp`/`auth_time`, nonce `exp`, sessions of 30 d across restarts, enrolment codes, "saved time … behind, never ahead". | Which wall-clock source an auth driver may read, how "saved time" is persisted, how it is injected in tests. | Add a `WallClock` service (07) or state that `driver-auth` is the one allowed `Date.now()` user, with an injectable `wall()`.

C-api-015 | major | 30 §5.3, 29 §7 vs 33 §3-§6 | undefined-error | [V] "subscriptions now below `view` end"; "tails that vanished end their client subscriptions"; a device moved out of a zone "ends its subscription" (30 §15). [GAP] 33 has no message that says a subscription ended. | A script or the shell shows a frozen value; client cannot tell ended from quiet. | Add to 33 §6: an event `{ address, error: { kind:'ws', code:'subscription-ended' } }`, or say the client learns from the `$introspect` change.

C-api-016 | major | 33 §4, §6.3 vs 29 §7 | ordering | [V] "A driver going down in `$links` is the only report of a gap"; coalescing keeps "one event per address, a newer one replaces". `$links` is an address. | A slow client sees `[up]` replace `[down]` and never learns about the gap. 29 §7 promise 1 breaks for it. | "`$links` events are never coalesced across a down" or clients treat the next `up` + fresh values as the gap marker.

C-api-017 | major | 33 §6.2 vs 05 §7.1 | ambiguous-term | [V] 33: "`seq` only orders: higher is newer, for the same address." 05 §7.1 test: `Seq` for each address restarts after a driver returns. | A client that drops events with `seq` below the last seen drops the whole restarted driver. | "A `$links` down resets the client's seq memory for that driver's addresses; an event without `seq` after up is the new baseline."

C-api-018 | major | 32 §5 vs 33 §7 | hidden-dependency | [V] l10n caches one resolved introspection per `(driver, generation, langs)` and shares it among sessions. `IntrospectCtx.payload` is mutable: "filter or annotate `ctx.payload`" and `acl` filters in `afterIntrospect`. | If `acl` filters the shared cached object in place, other sessions lose or gain devices. The coder must guess to clone. | State: "`ctx.payload` is a frozen cached value; a hook that changes it returns a copy" (basics/02 §1.4); say who pays for the copy.

C-api-019 | major | 29 §7, 33 §6.2 | undefined-error | [V] "device `unreachable` → the driver answers `unreachable`; relays it; never an old value". 05 `Event` carries only `value`; 33 `WireEvent.error` is "only on the api's own read". | A subscribed client of a device that goes `unreachable` after the first value gets no event, keeps the old value. | State how a subscriber learns (an event value that is "unknown"? a `$health` subscription the client must read?), or add `error` to pushed events.

C-api-020 | major | 33 §9, §10, §11 | unbounded | [V] `upload.maxBytes` 50 MiB, `maxRefs` 2 per session, `maxSessions` 64, temp files in the runtime directory. [GAP] No global cap; filesystem of the runtime dir (tmpfs = RAM?) not named; no read timeout for a slow POST body; swapped bytes are one message to `main` — no max message size in 05; 06 `bytes` is `Uint8Array`, and 01 §3 says no `Buffer`s cross. | Worst case 2 × 50 MiB × 64 sessions on a small PLC. How 50 MiB crosses a `child_process` channel. | Add `upload.totalBytes`, a body inactivity timeout, name the directory, and give the messaging limit for a `bytes` value.

C-api-021 | major | 30 §4.3 vs §4.1, §9.1 | inconsistent-inside-doc | [V] "Synced: … `evok.*` attributes" vs every attribute named `kapsle.*` (§4.1, §4.2, §10). Also `_evok._tcp` (33 §8, 30 §12), `X-Evok-Upload` (33 §9). | Which attribute prefix the sync reads. | One prefix (`kapsle.`); decide `evok` names are kept or renamed.

C-api-022 | minor | 33 §10, 03 §6.3 | ambiguous-term | [V] `publicUrl` absent: `http(s)://<hostname>:<port>`. 03's `urlOf` uses `location.hostname` for a wildcard host. | "hostname" = machine hostname, or the request `Host`? A browser opening `http://192.168.1.5:8401` has an `Origin` that does not match → 403. One origin only. | State the default and whether more than one origin may be allowed.

C-api-023 | minor | 30 §3.3 vs 33 §7 | inconsistent-inside-doc | [V] 30 lists `auth` hooks as `onConnection`, `httpRoutes`, `onClose`; but it also needs `messageTypes: ['auth']`, `onMessage` (renewal, 33 §7), `mdnsTxt` (30 §12). `acl` lists no `apiAddresses` check although 30 §5.3 enforces them. | Whether those hooks are intended. | Complete the hook table.

C-api-024 | minor | 30 §6.2 | inconsistent-inside-doc | [V] Refresh/cookie "30 d idle, 30 d absolute". | Idle and absolute equal means no idle rule. | Give different values or drop one.

C-api-025 | minor | 30 §9.1 | undefined-error | [V] `auth_invalid { code: 'expired' }` "then close"; close table has 4401 (invalid) and 4410 (expired, not renewed). | Which code closes after `auth_invalid`; the list of `auth_invalid.code` values. | Table `code → close code`.

C-api-026 | minor | 33 §10, §11 | undefined-type | [V] `limits: Values.struct({ maxSessions, maxMessageBytes, … })` with bare names, no types, no units; `timeoutMs` of 0, negative or non-integer; `highWaterBytes` "per session". Does a socket in the 10 s hello phase count in `maxSessions`? | Types and ranges; whether pre-auth sockets can fill the 64 slots. | Write the struct with `Values.uint32({unit})` and say "counted from the upgrade".

C-api-027 | minor | 33 §3, §6.1 | missing-example | [GAP] `UNSUBSCRIBE` is a method (05 §2) but 33 has no example or rule: answer, events in flight after it, a second `SUBSCRIBE` to the same address (replace, count twice?), a `SUBSCRIBE` to an unknown address (error or `ok` + error event?). Wildcards not addressed. | Behaviour of each. | Three lines in 33 §6.1.

C-api-028 | minor | 33 §4 | inconsistent-inside-doc | [V] The `$links` example: first value has no `seq`, next has `seq: 2`; "Its `seq` is the api's own counter". | Does the counter start at 1 with the first push unsent? Is the first value a read (no `seq`) or `seq: 1`? | Show `seq` from 1 or say the api's read has none.

C-api-029 | minor | 30 §5.3 | undefined-default | [GAP] Privilege for the reserved driver addresses `$introspect`, `$health`, `$refs`, `$subscriptions`, `$getCallProgress.<id>` (no introspection element, so no `markOrDefault`). `$links` is open to any session and lists drivers a user may not see. | What `acl` decides for them. | "`$introspect`, `$health`: `view` on the driver (any grant covering it); `$refs`: the privilege of the field that uses it; `$getCallProgress`: allowed to the session that made the call".

C-api-030 | minor | 29 §4 vs 33 §10, 30 §12 | inconsistent-inside-doc | [V] 29: "a TLS key and certificate" are protocol identity state in KV `api.<id>`. 33 §10: `tls: { certFile, keyFile }` are files. 30 §12: the node holds its own certificate. | Where the key lives for the WS API. (Non-file TLS is deferred to M3.15; the files case is in scope.) | Remove TLS from the 29 §4 list, or say it applies to apis that manage their own cert.

C-api-031 | minor | 29 §3 vs §6 | ambiguous-term | [V] 29 §3: "no `reload` — it is stopped and started again". 29 §6: "live across a reload … `reload(config)` never carries `drivers:`". 02 §7.1: links-only change fires `onLink` with no `reload`. | Is there a `reload` for an api or not? (33 §7 repeats "no reload".) | Replace "reload" in §6 by "a links-only change (02 §7.1)".

C-api-032 | minor | 30 §8.2 | undefined-default | [V] `access.proof` is a boolean (29 §5), yet the error offers `kinds: ["uv","pin"]`, and `ack` is "allowed when the session proved `uv` within 5 min". [GAP] Who builds `kinds`; where the 5-min `uv` time is kept (session table? `auth_time` of the token is login time). | Whether a method can demand `uv` only; `ack` may satisfy a door unlock. | Say `kinds` = all kinds allowed by session state; store `lastUv` in `driver-auth` per `sid`.

C-api-033 | minor | 30 §7.1 | undefined-default | [GAP] DPoP check details: `htm`, `iat` skew, `jti` replay cache, key thumbprint stored; whether the node access token carries `cnf` (the §6.1 example has none), so a stolen token works from any device until `exp`. | Which of these the node enforces. | One line per check in 30 §7.1; add `cnf` or state it is deliberately absent.

C-api-034 | minor | 34 §5 vs 30 §9.1 | ambiguous-term | [V] 34 stores user data under `<realm>:<id>`; 30's principal is `user:<id>` (no realm) and `state.auth` has "principal". For `client:` and `node:` principals the key is undefined. | Key for a kiosk or peer session. | Use the principal string as is: `ext.inspector.user.user:u-42.menu`.

C-api-035 | minor | 33 §3, 29 §8 | undefined-type | [GAP] Format and uniqueness of `ref` in `internal-error` (`a81f3c` in the example), how the log line carries it, and a 29 §8 mapping for refusals (`auth`, `ws`) for mapping apis. | Length, source (random or counter), log field name. | "6 hex random; logged as `ref`".

C-api-036 | minor | 29 §5 | missing-example | [V] `actor` annotation is "a struct member of a method's arguments". [GAP] Nested structs, arrays, a `SET` payload, a record value. `acl` must walk the argument schema to find them. | Depth of the walk and what it does when the member is missing from the payload (add it?). | "Top-level member of a method's args struct only; added when absent".

C-api-037 | minor | 32 §2-§3 | undefined-error | [GAP] `setLang` while `$introspect` subscriptions are open (delta events would be in the new language on an old baseline); a list that is empty after drops; `["*","cs"]`; case of tags; `defaultLang` not validated. | Client resubscribe step; fallback on empty. | "`setLang` ⇒ client resubscribes `$introspect` without `since`"; empty list → `defaultLang`; `*` only alone.

C-api-038 | minor | 30 §11.3 | undefined-type | [V] "A new key is published beside the old one"; `kapsle.nodeKey` is one attribute; local mode has `pairPeer` records. | List or single value; how a peer on a local IdP learns the new key. | Make `kapsle.nodeKey` a list; `pairPeer` re-run to add a key.

C-api-039 | minor | 33 §9 | unbounded | [V] `POST /upload` is authenticated only by the ref header (the session is checked later at relay, `upload-unknown`); no `Origin`/size-so-far timeout rule. | Whether the POST route checks anything beyond the ref. | One line: "the ref is the only credential of the POST".

Counts: blocker 3, major 18 (004–021 less 3 blockers: 004–021), minor 18 (022–039).
