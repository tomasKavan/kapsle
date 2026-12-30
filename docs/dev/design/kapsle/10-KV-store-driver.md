# 10 — KV-store driver

## 1. Scope

`driver-kv-store` — a namespaced key-value store, reachable from other drivers and apis the same way any driver is (01 §5–§7), so no module has to invent its own file handling. It is 01 §7's worked example of a driver-owned resource that needs no arbitration, only separation. Its job is user data (02 §2) — aliases, groups, labels, plugin settings, a driver's own dynamically-bound endpoints (09 §3.9) — never readings, never platform facts, never config; those already have their own place.

One instance, id `kv`, is the authoritative store: always running, linked from every instance, in config only to change its defaults (02 §5). More instances are allowed, each with its own `path`.

## 2. Namespacing

A namespace is `driver.<id>` or `api.<id>`, and it is never something a caller states. Every `Request` carries `origin: { instanceId, instanceType, client? }` (05 §2); this driver reads `origin.instanceType`/`origin.instanceId` itself and builds the namespace from that alone. `instanceType` exists specifically because `drivers:` and `apis:` are separate keyed maps (02 §3) — a driver and an api can legally share an id, so the bare id can't disambiguate on its own.

This is a deliberate narrowing of 01 §7's original framing: there is no override. A caller cannot ask for a different namespace, deliberately shared or otherwise — nothing today needs one, and the moment something does, that's a real requirement to design against rather than a hook to keep warm. Renaming an instance's own id is still deletion plus creation, not a rename (02 §3), and its whole namespace goes with it — that consequence is unchanged.

A **key** is a plain string, entirely the calling module's own business past that. It never appears in an `Address` — see §5 — so it carries no grammar constraints from the messaging layer at all: dots, colons, whatever the caller finds useful.

## 3. Operations

Six methods, all `CALL`-shaped (09 §3.1) — `get`, `has`, `set`, `delete`, `list`, `batch` — because a value has no fixed shape to hang a `reading`/`channel` off of, and `CALL` is exactly the shape for "an addressable thing with an effect and no stable value type of its own." There is nothing richer: no ranges, no query, and no read-modify-write transaction — `batch` applies several writes atomically, but nothing can be read inside it. A caller that needs more than this is asking for a different kind of storage, not a bigger version of this one.

| Method | Effect | Args | Result | Notes |
|---|---|---|---|---|
| `get` | `none` | `{ key: string }` | `json` | `errorKinds: ['key-not-found']` (09 §3.1) — a missing key resolves `{ok:false, kind:'domain-error', domainErrorKind:'key-not-found'}` (05 §8, 09 §3.6), never `internal-error` |
| `has` | `none` | `{ key: string }` | `bool` | never fails — presence is the whole answer, there is no separate error case |
| `set` | `mutates` | `{ key: string, value: json, sensitive?: bool }` | `json` | echoes exactly the `value` it was given; `sensitive` — §7 |
| `delete` | `mutates` | `{ key: string }` | `bool` | idempotent — always resolves `true`, whether or not the key existed |
| `list` | `none` | *(none)* | `json` | the caller's own keys, as a plain string array |
| `batch` | `mutates` | `{ ops: ({ op: 'set', key, value, sensitive? } \| { op: 'delete', key })[] }` | `bool` | all ops or none, applied in order; resolves `true`. 19's Matter controller storage (19 §6) is the first user |

**Limits**, checked by every operation and answered `bad-payload` when exceeded:

| What | Limit |
|---|---|
| one value | 256 KiB |
| keys per owner (namespace) | 10 000 |

A limit on a part of a namespace is the caller's to check, because the store does not read keys (§2). Example: the Inspector's limit per user (34 §5).

Example: `set('layout', <300 KiB>)` answers `bad-payload`; the 10 001st key of one namespace likewise. A `batch` is checked as a whole before anything is written.

`value`'s codec is `json` — the closed vocabulary's own escape hatch for "no stable shape to declare" (05 §5) — because this driver stores exactly what it's given and never interprets it. Array data rides through this the same as anything else: `set('group-1', ['DI.01', 'DI.02'])` needs nothing special. `list`'s result is `json` too for the same reason: the closed `returns` vocabulary has no array-of-scalar member today, only scalars, `enum`, `struct` and `json` itself — widening it is a separate, general question for 08, not something to settle here for one method's sake.

`get`'s `key-not-found` domain error and `has`'s plain boolean look like they're solving the same problem twice, and they are, on purpose: `has` exists for a caller that only wants the question answered, without paying to move a value across the process boundary it doesn't want.

## 4. Client

`kvClient` in `module-sdk` — the six methods over `ctx.messaging`, the same for drivers and apis:

```ts
function kvClient(messaging: MessagingHandle, driver: DriverId = 'kv'): KvClient;

interface KvClient {
  get(key: string): Promise<Json | undefined>;    // key-not-found ⇒ undefined
  has(key: string): Promise<boolean>;
  set(key: string, value: Json, options?: { readonly sensitive?: boolean }): Promise<void>;   // §7
  delete(key: string): Promise<void>;
  list(): Promise<readonly string[]>;
  batch(ops: readonly KvOp[]): Promise<void>;
}

type KvOp =
  | { readonly op: 'set'; readonly key: string; readonly value: Json; readonly sensitive?: boolean }
  | { readonly op: 'delete'; readonly key: string };

const kv = kvClient(ctx.messaging)                 // the authoritative store
const archive = kvClient(ctx.messaging, 'archive') // another kv-store this instance links

await kv.set('tls.key', pem, { sensitive: true })  // every time: without it the key moves to the main file (§7)
```

Any other `ResponseError` rejects with it.

## 5. Dispatch

Built on `driver-kit` exactly as any other driver would be — `bindDevice()` each of these six as its own single-`'@'`-field device (09 §3.4 — binding is mandatory through a `Device`, even for a lone endpoint) at `attach()` (09 §3.10), once, and never again. There is no dynamic binding here: the endpoint table is these six methods, forever, so `$introspect`'s `generation` never bumps after startup and a client watching it sees a driver that simply never changes shape. This only works because `onGet`/`onSet`/`onCall` now receive the full `Request` as their last argument (09 §3.6) — this driver is the reason that exists: `get`/`has`/`set`/`delete`/`batch` all read `req.origin` to resolve §2's namespace, something the payload-only handler shape from before couldn't do.

Generic payload validation against each method's `argsCodec` happens before a handler ever runs, same as any `driver-kit`-bound endpoint (05 §5) — this driver's own handlers never re-check that `key` is a string.

## 6. Backing store

`node:sqlite` — built into Node 24 (release-candidate stability, no flag needed), not a native addon, so it carries none of the native-crash risk 01 §8 warns about for a compiled binding like `better-sqlite3`. One file per driver instance, not one per namespace: 01 §2 already says user data's transport is *a* database file, singular, and a namespace is just a column value, not a filesystem boundary — nothing about isolation needs a separate file per caller.

```sql
CREATE TABLE IF NOT EXISTS kv (
  namespace TEXT NOT NULL,
  key       TEXT NOT NULL,
  value     TEXT NOT NULL,   -- JSON.stringify(value)
  PRIMARY KEY (namespace, key)
);
```

The composite primary key already is the index — `namespace` and `key` together, nothing more is needed, no separate `CREATE INDEX`.

```yaml
drivers:
  kv:
    type: kv-store
    path: kv/kv.db   # optional for kv, and this is its default; required for any other id (02 §5)
```

**A relative `path` is taken from `ctx.stateDir`** (05 §10), by the driver, when it opens the file; an absolute one is used as it is. So the default follows the mode and the directory variables (basics/01 §3.2):

| Started as | The default file |
|---|---|
| service | `/var/lib/kapsle/kv/kv.db` |
| user mode, Linux | `~/.local/share/kapsle/kv/kv.db` |
| `KAPSLE_HOME=/srv/k` | `/srv/k/state/kv/kv.db` |

`path` is this driver's only config key. Talked to through a small interface of this driver's own (`open`/`all`/`upsert`/`remove`), never raw `node:sqlite` calls scattered through the handlers — `basics/02-Coding.md` §6.1's "behind an interface thin enough to swap it out," so a future engine change is one file, not a rewrite.

## 7. Sensitive values

Some callers have to persist material whose leak is worse than a wrong label: 37's Matter operational private keys, IPK and group keys, and setup passcode — an api's protocol identity state (29); and the same kind of keys for 19's own Matter controller fabric — a driver's user data (19 §6). Rules:

- `set`, and `batch`'s `set` op, gain an optional `sensitive: true`. A sensitive key lives in a second sqlite file beside the first (`path` with `.db` → `.secrets.db`), created with mode `0600`. `get`/`has`/`delete`/`list` work across both files unchanged, so a caller never has to remember where a key went; re-setting a key with the other flag moves it.
- A sensitive value is never logged, never part of an export or backup by default, and never shown by the Inspector UI (34) — only its key is.
- No encryption at rest. Without a secure element the encryption key would sit on the same disk, protecting nothing the file mode doesn't — stated here so nobody assumes otherwise.
- The main file is created `0600` too: user data isn't public either.

## 8. In-memory mirror

`Map<Namespace, Map<Key, Value>>`, hydrated once at `configure()` from `SELECT * FROM kv`, kept in sync on every `set`/`delete`. `get`/`has`/`list` answer from this and never touch disk — 01 §8's "never a synchronous disk read" applies here exactly as it does to any other driver's `GET`. No library: this is a plain nested `Map`, not a cache — there is no eviction, because everything stays resident. That's safe specifically because this driver's job is metadata (aliases, labels, settings), never readings or timeseries — both are non-goals stated elsewhere (root README, 08 §2) — so unbounded growth was never the shape of this data to begin with; the limits of §3 keep a chatty plugin from filling RAM and flash.

## 9. Writes: order and durability

`set`/`delete` write to sqlite first, then update the mirror, then respond. This ordering is the whole durability story: the mirror is never ahead of disk, so a crash between the two loses nothing that was ever acknowledged, and a write that throws — disk full, say — never touches the mirror at all, surfacing as an ordinary `internal-error` (05 §4) with no special-casing needed.

`batch` follows the same order as one unit: one sqlite transaction, then the mirror, then the response. A failure on any op rolls back all of them, and the mirror is never touched.

This does briefly block the driver's own event loop, which sounds like it collides with 01 §8's "nothing on the boundary may block" — it doesn't, and it's worth saying why: that rule is about a slow *remote* answer masquerading as a fast one, so a caller can trust that a timeout means the driver is wedged, not that a bus was slow. A local write of a few bytes to sqlite is neither slow nor remote; treating it under the same rule as a live Modbus read would be a category error, not a stricter reading of the same principle.

## 10. Concurrency across reload

This driver's own `isConfigEqual` is just `path` equality — its only config key — so 02 §7.1's "present in both, `isConfigEqual` true ⇒ untouched" already covers every reload that doesn't touch storage location: this driver isn't part of them at all. Only an actual `path` change reaches `prepareReload`/`reload`. For `kv`, removing its entry from config is a change back to the default `path` (02 §5). Links to it stay open across either.

When it does: `prepareReload` closes the current db handle; `reload` reopens at the new path and rehydrates the mirror fully before returning. `onRequest` is registered once at startup (09 §3.10) and is never re-registered on reload, so requests keep arriving through the same handler during that gap — this driver gates them itself with an internal readiness promise, replaced (pending) by `prepareReload` and resolved by `reload` once the new mirror is live. Same shape 05 §10 already uses for `not-ready` before the first `onRequest` call, just re-armed for a swap instead of only used once at cold start — no new framework machinery, this driver's own bookkeeping.

## 11. Placement

`worker_thread` (default) is the right choice for this driver in the overwhelming case. `node:sqlite` being Node core rather than a native addon means `child_process` buys nothing here that `worker_thread` doesn't already give — 01 §8's native-crash-isolation argument for choosing it doesn't apply to this driver the way it might to one wrapping a native serial-port binding. "Heavy" for this driver (01 §8's forward reference) means large values or scan-rate write frequency — a caller doing either is asking this driver to be something it isn't; §1 already says what it's for.

## 12. Testing

Tier 1 (unit; `basics/03-Testing.md`), scoped to `packages/driver-kv-store`, against a temp sqlite file — no simulator, no hardware:

- `path` (§6): left out, the file is `<ctx.stateDir>/kv/kv.db`, with its secrets file beside it (§7); a relative one is under `ctx.stateDir`, at `configure()` and at `reload`; an absolute one is used as it is.
- Mirror hydration at `configure()` matches whatever the file already held, across a restart.
- `get`/`has`/`set`/`delete`/`list`, including: `get` on a missing key answers `domain-error`/`key-not-found`, never `internal-error`; `has` never errors; `delete` on a never-set key still resolves `true`; `set` echoes exactly what it was given, including array-shaped `value`.
- Namespace isolation: two fixture origins (one `driver`, one `api`, same bare id) land in `driver.<id>` and `api.<id>` respectively, never collide, and neither can see the other's keys through any payload field — because there isn't one.
- Write ordering: a forced write failure (a locked or unwritable file) leaves the mirror exactly as it was, and answers `internal-error`.
- `batch`: a forced failure on its last op leaves none of its ops applied, on disk or in the mirror; ops apply in order (`set` then `delete` of one key leaves it absent).
- `kvClient`: `get` of a missing key resolves `undefined`; any other error rejects with its `ResponseError`; the default target is `kv`; `sensitive` of `set` and of a `batch` op is in the request.
- Reload: a `path` change closes the old handle, rehydrates from the new file, and a request arriving mid-swap resolves only after the swap completes rather than racing it; a config change that leaves `path` untouched never calls `prepareReload`/`reload` at all.

### 12.1. Fakes

`FakeKv`, in `module-sdk/testing` next to `kvClient`: drivers and apis import `kvClient` from `module-sdk` and never `driver-kv-store`.

```ts
class FakeKv {                                      // a peer for FakeMessaging (05 §13): `messaging.peer('kv', kv)`
  constructor(initial?: Record<string, Json>)
  onRequest(req: Request): Promise<Response>        // the six methods of §3
  readonly data: ReadonlyMap<string, Json>          // what is stored
  readonly calls: readonly { method: KvMethod; args: unknown }[]
  fail(method: KvMethod, error: ResponseError, times = 1): void   // the next `times` calls of `method` answer `error`
}

const kv = new FakeKv({ 'adopted.2867C6697351FF': { label: 'Boiler room' } })
ctx.messaging.peer('kv', kv)
await driver.remove('2867C6697351FF')
expect(kv.data.has('adopted.2867C6697351FF')).toBe(false)
```

Behavioural, one namespace: the caller's. The origin namespacing of §4 is not modelled. It answers as §3 says: `get` of a missing key is `domain-error`/`key-not-found`, `has` never errors, `delete` of a missing key resolves, `set` echoes, `batch` applies in order and all or nothing, a non-string key is `bad-payload`.

**Contract.** `kvContract(make)`: the cases of the list above that the interface promises (missing key, `has`, `delete`, `set` echo including array-shaped values, `list`, `batch` order and all-or-nothing against an invalid last op, `kvClient`'s default target). It runs against `FakeKv` and, in `driver-kv-store`, against this driver on a temp sqlite file wired as the peer. Both Tier 1.
