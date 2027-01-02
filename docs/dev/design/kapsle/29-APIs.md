# 29 — APIs

## 1. Scope

What every api must be, whatever it speaks. Each api's own file — 33 WS API, 35 Home API, 37 Matter bridge API — specialises this one and does not restate it. This file is also the guide for writing an api of your own (§10).

```
client (published: wire types, TS client)
   ▲ types
ws-kit ── sessions, hello, relay to messaging, subscription fan-out, WS extensions      designed in 33
   ▲                                   ▲
api-ws ── every driver, serves the inspector     api-home ── home driver only, 19 §8 subset
api-matter-bridge ── on its own, not on ws-kit
api-<plugin> ── e.g. MQTT (§10)
```

**Not for:**

- A wire protocol. That is each api's own file.
- Authentication, users, roles, proof. That is 30; this file only says where it sits (§5).

**Must not depend on:** `main`, any driver package except for a driver's published types (`DeviceType`s an api for one driver knows — 19's for 35 and 37).

## 2. Terms

| Term | Means | Plugin kind (04 §5.2) |
|---|---|---|
| **api** | an instance under `apis:` in config | — |
| **API module** | the package code behind an api's `type` | `api` |
| **API plugin** | an API module we do not ship — same sense as a driver plugin (01 §10) | `api` |
| **WS extension** | a plugin inside a `ws-kit` api, created once at its start, with its own config and links; hooks on connection, request, introspection and outgoing pushes (auth, ACL, localization) — 33 | `ws-extension` |
| **relay api** | speaks our messaging model on the wire: addresses, methods, `ResponseError` (WS API, Home API) | — |
| **mapping api** | translates to a foreign model (Matter, MQTT, a REST plugin) | — |

Packages are named `api-<name>`.

## 3. An API module

An API module is a module like a driver (02 §6): a `ModuleDescriptor`, a `ModuleInstance`, an `api` plugin (04), hosted by the runner. Two differences:

- **Its links are `drivers:`** (05 §9), main's own field, stripped before the module's schema runs. Nothing else in its config says which drivers its clients reach. An api on `ws-kit` also gets its extensions' own links (33, 05 §9), marked `private` and not relayed to clients.
- **Nothing addresses it.** Only a `DriverId` is addressable (05 §3), so an api never calls `onRequest` (05 §4).

```yaml
apis:
  ws:     { type: ws,            drivers: ['*', main], extensions: [{ use: public }] }   # every driver, and the main driver (03)
  home:   { type: home-api,      drivers: [home] }           # kv is linked without naming it — 02 §5
  matter: { type: matter-bridge, drivers: [home] }
  mqtt:   { type: mqtt,          drivers: [ONB], broker: { url: 'mqtt://nas:1883' } }
```

**Placement** (01 §3). `worker_thread` by default. `child_process` is recommended for an api that uses native code or computes for long stretches; it is a recommendation, nothing checks it. There is no "heavy" declaration: every instance already has its own event loop.

**Lifecycle**, an api's side of 02 §8:

| Step | The api |
|---|---|
| `configure` | builds its projection (§6); does not listen yet |
| `start` | listens or connects; a bind error (`EADDRINUSE`) rejects `start` with the port named (§9) |
| `drain` | takes no new clients and no new client requests; resolves when those in flight are answered, after 2 s at the latest. An overrun of its 3 s (02 §8) would skip `stop` |
| `stop` | closes what is still open: listeners and client connections |
| no `reload` | it is stopped and started again (02 §7.1); clients reconnect |

## 4. State

An api holds no device state (01 §2). Everything it holds is one of two kinds:

| Kind | Examples | Where | After a restart |
|---|---|---|---|
| **Translation state** | sessions, client subscriptions, the projection (§6), schema cache, the MQTT topic ↔ address map | memory | rebuilt |
| **Protocol identity state** | Matter fabric table, operational keys, IPK, ACLs, fabric-scoped bindings, the tail → endpoint-number map, message counters (37); a TLS key and certificate | KV, namespace `api.<id>` (10 §2); secrets as sensitive keys (10 §7) | kept |
| ~~Device state~~ | values, last known values | a driver | — |

**The test.** Delete it and restart the api:

- clients only reconnect → translation state;
- clients lose pairing or trust → protocol identity state;
- anything else → device state, so it belongs in a driver.

Rules:

- An api has no user data besides its identity state. Settings are config; which devices to expose is a driver's (19's `exposed`).
- An api keeps its identity state in `kv` (02 §5), through `kvClient` (10 §4). It does not list `kv` in `drivers:`.
- Renaming an api's id is a new namespace (10 §2): a Matter bridge is paired again.
- The opposite case — kapsle as a protocol **client**, e.g. 19's own Matter controller (19 §6) — is a driver, and its fabric is that driver's user data.

```ts
// api-matter-bridge, start()
const kv = kvClient(ctx.messaging)
const fabrics = await kv.get('fabrics')        // namespace api.matter — kv derives it from Origin
if (fabrics === undefined) openCommissioningWindow()
```

## 5. The gate

**Every message to a driver comes from an api, and the api authenticates and applies its ACL when it is set up to.** A WS API has to name what authenticates its clients, and being open is one of the choices: the `public` extension (33 §7.1), which a freshly bootstrapped ws api has until auth is set up (30 §3.4). A driver never checks and trusts the call it gets. There is no user model shared by all apis: each api authenticates in its own way (30 for apis on `ws-kit`, fabrics for Matter, whatever a plugin brings).

- `Origin.client` (05 §2) is for logs and debugging. Nothing decides on it.
- A refusal by the gate is the api's own wire error, not an `ErrorKind` (05 §8): the driver never sees the call.

**A driver that needs the user** — a door lock recording who opened it (21-09 §1.2) — takes it as a method argument, annotated so that no client can choose it:

```ts
// @kapsle/module-sdk
interface Actor {
  readonly realm: string;    // whose user namespace: 'idp' (30's identity provider), 'matter', a plugin's own
  readonly id?: string;      // the user in that namespace; absent = no user known
  readonly name?: string;
  readonly level?: 'l1' | 'l2';   // how sure the api is of the user (30 §8.1); absent when the api has no levels
  readonly via?: string;      // the delegating peer a user's call came through, e.g. 'node:house' (30 §11.4)
}
Values.actor(): ValueType<Actor | undefined>   // an optional struct member, schema annotated `actor: true` (06 §4)

// a method that needs the user and proof — 21-09
unlock: method('mutates', Values.void, Values.struct({ by: Values.actor() }), { errorKinds: ['blocked'], access: { proof: true } }),
```

| Annotation | On | The api |
|---|---|---|
| `actor` | a struct member of a method's arguments | **always overwrites it** with its own caller: realm, user, level; or removes it. What the client sent there is never relayed — except from a delegating peer, whose `actor` is kept with `via` set (30 §11.4). |
| `access.proof` | a channel's SET or a method (09 §3.2) | gets the extra proof its auth asks for (30 §8.2: biometry, a PIN, a password, a confirmation) before relaying; an api that cannot obtain proof refuses the call. A ws api with `public` enforces nothing, proof included (33 §7.1). A delegating peer's call counts as proven (30 §11.4) |
| `access.inClients: 'forbidden'` | any field (09 §3.2) | never relays it and leaves it out of its clients' introspection — binding for every api |
| `access` privileges | any operation (09 §3.2) | uses them if it wishes, as the type wrote them — below |

**Access privileges are input, not a rule.** Each api decides whether it uses them:

| Api | Uses the privilege marks |
|---|---|
| Home API (35) | yes, as written — no override |
| WS API (33) | yes, as written — no override, the same for every client — when its `acl` extension is configured; without it nothing is enforced |
| Matter bridge (37) | no — Matter's own ACL and cluster spec |
| an API plugin | its own choice |

| Caller | `actor` reaches the driver as |
|---|---|
| WS or Home API, logged-in user | `{ realm: 'idp', id: 'u-42', name: 'Tomas', level: 'l2' }` |
| WS or Home API, PIN | the user the PIN resolves to, `level: 'l1'` (30 §8.2) |
| WS API, a delegating peer | the `actor` the peer passed, with `via: 'node:house'` (30 §11.4) |
| Matter bridge | `{ realm: 'matter' }`, plus the user when Matter supplies one |
| MQTT plugin with no users | `{ realm: 'mqtt' }` |
| a rule or another driver | what that caller passes; a rule passes none. A rule calls a `proof` method only with its author's consent, checked when it is created (20 §7) |

A driver forwarding the call passes the argument on as it got it — 21-09's `lock-from-2n` hands `by` to the 2N driver's `grantaccess`, whose argument is annotated `actor` too. A driver that maps users accepts only realms it knows (23 maps `idp`).

For a relay api, ws-kit removes what a client sent in an `actor` member (33 §5). Filling it, and `proof`, are handled by WS extensions (33): the auth extension knows the session's user, the ACL extension reacts to `access`.

## 6. Consuming drivers

```ts
// 05 §4
ctx.messaging.links()                  // [{ driver: 'ONB', up: true }, { driver: 'home', up: false }, { driver: 'kv', up: true }]
ctx.messaging.onLink((driver, up) => …)
```

- **The api's drivers are `links()`** without the `private` ones (05 §4), live across a reload, `kv` always among them (02 §5). `reload(config)` never carries `drivers:`, so an api learns about an added or removed driver only here.
- **The projection is built from introspection** with `followIntrospection` (09 §6), one per linked driver. It is translation state (§4).
- **A generic api acts on the value-type vocabulary only** and never switches on `kind` (01 §6). An api for one driver — Home API, Matter bridge — may know that driver's kinds.
- **A driver the api does not understand is skipped**, not refused (01 §9). A Matter bridge linked to `ONB` exposes nothing from it and logs it once.
- **One internal subscription per address**, fanned out to every client that wants it; the api does not cache its values.
- Cross-driver reads go through `module-sdk`'s fan-in helper (05 §2); typed access through `remote`/`remoteDevice` (09 §3.11).
- **Linked is not exposed.** An api relays only what its clients should see; hiding the rest is the api's job. ws-kit never relays `kv`: a client's call carries the api's `Origin`, so it would land in the api's own namespace (10 §2). Another `kv-store` an api links is relayed like any driver.

**Clients' own data.** A client served by its own WS extension keeps it in the api's `kv` namespace through that extension (`ctx.kv`, `$ext.<id>.…` — 33 §7); the Inspector does (34 §5).

**Open:** storage for other WS clients' own data — scripts, the shell app → #39.

## 7. Driver loss and return

What 05 already does underneath, and what the api adds:

| Internally | Already done (05) | The api |
|---|---|---|
| driver crashes | calls in flight answer `link-down` (§8); subscriptions stay in the want-list (§7.1) | `onLink(d, false)` → tells its clients `d` is down |
| driver back | want-list replayed, `Seq` restarts (§7.1); `followIntrospection` gets `full` with a new `epoch` (§6) | `onLink(d, true)` → `GET` each subscribed address, sends the values |
| reload with a new endpoint table | `$introspect` change (§6) | updates its projection; tails that vanished end their client subscriptions |
| device `unreachable` | the driver lists it in `$unreachable`; a `GET` of its channel answers `unreachable` (09 §3.15) | relays both; never an old value of a channel |
| the api itself restarts | client connections drop | clients reconnect and subscribe again (`client` does it) |

`onLink(d, true)` fires after the want-list replay is sent, so the `GET`s see the subscriptions in place.

**What a client is promised:**

1. A gap is always reported — down, then up.
2. After up, a fresh value for every subscription.
3. A write is never re-sent.
4. Nothing is served while the driver is gone: the api holds no values.

## 8. Errors

| Api | Sends |
|---|---|
| relay | `ResponseError` (05 §2) as it is: `kind`, `domainErrorKind`, `detail`, `info` |
| mapping | its own codes, mapped from `kind` — guidance below; each api's file has its table |

**One rule for both:** for `internal-error`, `detail` and `info` do not leave the daemon. The api logs them with a reference and sends the reference.

```json
{ "ok": false, "error": { "kind": "domain-error", "domainErrorKind": "blocked", "detail": "switch locked out" } }
{ "ok": false, "error": { "kind": "internal-error", "ref": "a81f3c" } }
```

Mapping guidance:

| `ErrorKind` | Category | HTTP |
|---|---|---|
| `unknown-address` | not found | 404 |
| `unsupported-method` | not allowed | 405 |
| `bad-payload` | invalid | 400 |
| `domain-error` | rejected, with `domainErrorKind` | 409 |
| `not-ready`, `unreachable`, `link-down` | unavailable | 503 |
| `timeout`, `deadline-exceeded` | timeout | 504 |
| `internal-error` | internal | 500 |

## 9. Listening

- **Defaults, not config.** Transport and port are each api's own (33, 35, 37); `listen` in config is optional and only overrides the port, host or TLS. Certificates of an api on ws-kit: 33 §10.1.
- **No declaration to `main`.** A port clash reports itself: `bind` fails, `start` rejects naming the port, `main` logs it. A driver declares its serial lines for 02 §9's parse-time warning, since they do not refuse a second opener.
- Two apis cannot share one port.

## 10. Writing an api

The minimum is a `ModuleDescriptor` (02 §6). Worked example, MQTT — publish state, accept commands, topics from introspection:

```ts
const MqttConfig = Values.struct({
  broker: Values.struct({
    url:      Values.string({ label: 'Broker', hint: 'mqtt://host:1883' }),
    username: Values.optional(Values.string({ label: 'User' })),
    password: Values.optional(Values.string({ label: 'Password', sensitive: true })),   // read back as a ref — 03 §4
  }),
})
type MqttConfig = Infer<typeof MqttConfig>

export default {
  meta: { label: 'MQTT', description: 'Publishes state and takes commands over an MQTT broker.' },
  config: MqttConfig,
  isConfigEqual: deepEqual,
  createInstance(ctx) {
    const offs: (() => void)[] = []
    let cfg: MqttConfig
    return {
      async configure(c) { cfg = c },
      async start() {
        const broker = mqtt.connect(cfg.broker.url)
        const follow = (d: DriverId) =>
          offs.push(followIntrospection(sourceOf(ctx, d), a => project(d, a)))   // tail ↔ kapsle/<driver>/<tail>
        ctx.messaging.links().forEach(l => follow(l.driver))
        offs.push(ctx.messaging.onLink((d, up) => {
          broker.publish(`kapsle/${d}/$up`, String(up), { retain: true })
          if (up) refresh(d)                                                     // GET every subscribed address — §7
        }))
        broker.on('message', (topic, msg) => write(topic, msg))                  // kapsle/<driver>/<tail>/set → SET, CALL
      },
      async drain() { offs.forEach(off => off()) },
      async stop()  { /* close the broker connection */ },
    }
  },
} satisfies ModuleDescriptor<MqttConfig>

// IntrospectionSource (09 §6) over ctx.messaging — a few lines
const sourceOf = (ctx, d) => ({
  get: since => ctx.messaging.introspect(d, since).then(bodyOrThrow),
  watch: on => (ctx.messaging.subscribe(address(d, tail('$introspect')), e => on(e.value)),
               () => ctx.messaging.unsubscribe(address(d, tail('$introspect')))),
  watchUnreachable: on => …,   // the same on $unreachable
})
```

| Do | Don't |
|---|---|
| Build the projection from introspection (§6) | switch on `kind` in a generic api |
| One internal subscription per address, fan out | cache values for clients |
| Overwrite `actor`, honour `access.proof` (§5) | relay what a client put in an `actor` member |
| Map errors; keep `internal-error` inside (§8) | send tails or stacks in errors |
| Log with 07's logger | retry writes |
| Reach drivers only through `ctx.messaging` | open a driver's resource yourself (01 §7) |

MQTT is an example here, not a shipped package.

## 11. Testing

Tier 1 (basics/03), with fixture drivers (09 §8.1):

- **Gate:** a client value in an `actor` member never reaches the fixture; an operation marked `proof` without proof never reaches it; an api that uses the privilege marks refuses a call below the mark.
- **Errors:** `internal-error` leaves with a reference only; the log holds the detail under it.
- **Unknown driver:** a linked driver of an unknown introspection `type` is skipped, the api starts.

**Tier 2/3 (E2E)** — cases that join modules or touch a transport:

- **Loss and return:** kill the fixture worker — clients see down; respawn — clients see up and a fresh value per subscription; a write in flight is not re-sent.
