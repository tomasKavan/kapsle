# 09 — Driver-kit

## 1. Scope

`driver-kit` — the package most drivers build on top of the contract 08 states: `bindDevice`/`unbindDevice` and the `$introspect` table they maintain, generic payload validation against a bound endpoint's own `Codec`, wildcard resolution, and `attach()`, the one `onRequest` a driver built on it ever calls. No generic scan-scheduling helper — see §2. It assumes 08's driver contract, 05's envelope/addressing/introspection schema, and 07's common services; it does not restate them.

## 2. Using `driver-kit`, or building bare

What it buys: `bindDevice`/`unbindDevice` and the `$introspect` table they maintain, generic payload validation against a bound endpoint's own `Codec`, wildcard resolution (§7). A driver plugin gets it from the `driver` kit: `driverKit.create(ctx)` in `createInstance` (04 §5.1a). No generic scan-scheduling helper yet — that turned out to be transport-specific enough that `hw-modbus-kit` (design/12) owns its own rather than this file guessing at a shared shape before a second scan-based driver exists to correct it against; revisit once one does. 05 §5 already covers the fallback — a driver not built on `driver-kit` answers `$introspect` itself, by hand, as ordinary `onRequest` logic; nothing about the address is privileged at the protocol level, only the convenience is. That trade is worth taking deliberately rather than by default: a driver with one endpoint and no interest in wildcards gains little from the machinery and can reasonably skip it.

A plugin never imports `driver-kit` or `module-sdk` at runtime (04 §5.1a). Everything it calls or throws from either comes from the same `driverKit` namespace; types come by `import type`. A built-in imports them.

```ts
// @kapsle/driver-kit — the `driverKit` namespace of the driver kit
interface DriverKitLib {
  create(ctx: InstanceContext): DriverKit;                                    // §3.6

  // errors a handler throws (§3.6)
  RejectedPayload: typeof RejectedPayload;
  SourceUnreachable: typeof SourceUnreachable;
  SourceTimeout: typeof SourceTimeout;
  DomainRefusal: typeof DomainRefusal;

  getReturnFields: typeof getReturnFields;                                    // §3.7

  // another driver's introspection (§5, §6)
  isDriverKitIntrospection: typeof isDriverKitIntrospection;
  isDriverKitChange: typeof isDriverKitChange;
  isDeviceRef: typeof isDeviceRef;
  isFieldEntry: typeof isFieldEntry;
  matchesDeviceType: typeof matchesDeviceType;
  followIntrospection: typeof followIntrospection;
  watchDevice: typeof watchDevice;

  // addresses (05 §2, §7)
  driverId: typeof driverId;
  tail: typeof tail;
  extendTail: typeof extendTail;
  address: typeof address;
  parseAddress: typeof parseAddress;
  covers: typeof covers;
  reservedTails: typeof reservedTails;

  // time (07) and messaging (05)
  millis: typeof millis;
  deadlineFrom: typeof deadlineFrom;
  remaining: typeof remaining;
  signalFor: typeof signalFor;
  scheduleRepeating: typeof scheduleRepeating;
  getMany: typeof getMany;
}
```

```ts
const plugin: DriverPlugin<Config> = ({ driverKit }) => ({
  // …
  createInstance: (ctx) => new AoDriver(ctx, driverKit),
});

// in an onSet handler
throw new this.driverKit.RejectedPayload('AO is in voltage mode');
```

## 3. Endpoint types and binding

### 3.1. The three shapes

An endpoint's value is a `ValueType` (06 §2) — a runtime `Codec` paired with its `ValueSchema`, built with `Values` (06 §3). What an endpoint adds is its shape.

Three shapes, discriminated, each with its methods and `effect` fully implied rather than declared:

```ts
// @kapsle/module-sdk
type Privilege = 'view' | 'operate' | 'manage' | 'administer';   // §3.2 — ordered, each includes the ones before

interface ReadingType<T> {
  readonly shape: 'reading';       // GET (+SUBSCRIBE if `subscribe`); effect: 'none', implied
  readonly subscribe: boolean;
  readonly codec: Codec<T>;
  readonly schema: ValueSchema;    // §4 — carried into introspection, not just kept locally
  readonly access?: { readonly read?: Privilege; readonly inClients?: 'allowed' | 'forbidden' };   // §3.2
}

interface ChannelType<T, TSet = T, E extends string = never> {
  readonly shape: 'channel';       // GET+SET (+SUBSCRIBE if `subscribe`); effect: 'mutates', implied
  readonly subscribe: boolean;
  readonly codec: Codec<T>;
  readonly schema: ValueSchema;
  readonly setCodec?: Codec<TSet>;    // only when SET's payload/echo genuinely differs from T
  readonly setSchema?: ValueSchema;   // present iff setCodec is
  readonly access?: { readonly read?: Privilege; readonly write?: Privilege; readonly proof?: true; readonly inClients?: 'allowed' | 'forbidden' };   // §3.2
  readonly errorKinds?: readonly E[];   // the one named refusal a SET may answer — `DomainRefusal(kind)`, §3.6; absent ⇒ none
}

interface MethodType<R, A = void, E extends string = never> {
  readonly shape: 'method';        // CALL only
  readonly effect: 'none' | 'mutates';   // the one shape where this still varies
  readonly resultCodec: Codec<R>;
  readonly resultSchema: ValueSchema;
  readonly argsCodec?: Codec<A>;    // omitted ⇒ no payload
  readonly argsSchema?: ValueSchema;  // present iff argsCodec is
  readonly access?: { readonly call?: Privilege; readonly proof?: true; readonly inClients?: 'allowed' | 'forbidden' };   // §3.2
  readonly errorKinds?: readonly E[];   // the closed, endpoint-owned vocabulary `onCall` (§3.6) may
                                         // resolve as `domainErrorKind` — absent ⇒ `E` is `never`, so
                                         // `CallOutcome`'s domain-error arm isn't constructible at all
                                         // for this endpoint. Not offered on `reading` —
                                         // those answer from held state, which either exists or the
                                         // endpoint doesn't (05 §8's `unknown-address` already covers
                                         // that case); 10's `get` is the first user of this one.
}

type EndpointType<T = unknown, TSet = T, E extends string = never> = ReadingType<T> | ChannelType<T, TSet, E> | MethodType<T, TSet, E>;
```

A `channel`'s `SET` always returns exactly what it was given — `TSet` — never something narrower or nothing at all. A bus that can't confirm a write still trivially has the value it was just asked to set.

### 3.2. Access marks

A type may state what a caller needs for each of its operations. The marks are the type author's requirements, written once for every api. **The driver never checks them** — an api does, if it wishes (29 §5). A mark is only an attribute of the endpoint; it becomes enforcement only through an auth plugin on the api, so an api without one enforces nothing. A driver that exposes raw bus access (11's `MODBUS_RAW`) is a different scope: whoever exposes it on an api builds the grants to match.

| Shape | Mark | Operation | Default |
|---|---|---|---|
| reading | `read` | GET, SUBSCRIBE | `view` |
| channel | `read` | GET, SUBSCRIBE | `view` |
| channel | `write` | SET | `operate` |
| method | `call` | CALL | `view` for `effect: 'none'`, `operate` for `'mutates'` |
| channel, method | `proof` | SET, CALL | absent — no proof |
| any | `inClients` | all | `'allowed'` |

- **`Privilege`** is ordered: `view < operate < manage < administer`. A caller may use an operation when the privilege it holds for the address is at least the mark.
- **`proof`**: before relaying, the api gets a proof from its caller for this one call. Which proof counts is the api's auth (30 §8.2).
- **`inClients`** (`'allowed' | 'forbidden'`): binding, like `proof` — every api follows it, unlike the privileges. `'forbidden'`: an api never relays the field to its clients and leaves it out of their introspection, even with the driver in its `drivers:`. It is reached only by a WS extension's private link (33) and by other drivers — `driver-auth`'s sessions and proofs (30 §3.1).
- Mark only what differs from the default:

```ts
mode:    channel(Mode, { access: { write: 'manage' } }),                       // change it: manage
users:   reading(UserList, { access: { read: 'manage' } }),                    // a sensitive value
unlock:  method('mutates', Values.void, UnlockArgs, { access: { proof: true } }),   // operate + proof
setUser: method('mutates', Values.void, User, { access: { call: 'administer' } }),
check:   method('none', SessionState, CheckArgs, { access: { inClients: 'forbidden' } }),   // extensions and drivers only
```

- Who holds which privilege where — users, roles, scopes, auth levels — is 30's, never the type's.
- On the wire, `FieldEntry.access` (§4) carries the marks as declared; an api fills in the defaults itself.

### 3.3. Building one without repeating the type

`T` is meant to come from the `codec` argument, inferred, so these interfaces are rarely written as raw object literals:

The builders below — with `device` and `optional` (§3.4) — are the `device` kit (04 §5.1a): a `device` plugin's factory receives them and never imports them.

```ts
// @kapsle/module-sdk
function reading<T>(codec: ValueType<T>, opts?: { subscribe?: boolean; access?: ReadingType<T>['access'] }): ReadingType<T>;
function channel<T, TSet = T>(codec: ValueType<T>, opts?: { subscribe?: boolean; set?: ValueType<TSet>; access?: ChannelType<T, TSet>['access'] }): ChannelType<T, TSet>;
function method<R, A = void, E extends string = never>(effect: 'none' | 'mutates', result: ValueType<R>, args?: ValueType<A>, opts?: { errorKinds?: readonly E[]; access?: MethodType<R, A, E>['access'] }): MethodType<R, A, E>;

/** A `reading` of a polled source: the fields, and when they were read (12 §5). */
function polled<F extends Record<string, ValueType<unknown>>>(fields: F, opts?: { subscribe?: boolean }):
  ReadingType<{ [K in keyof F]: Infer<F[K]> } & { polled: { readAt: Date; stale: boolean } }>;
```

`channel(Values.bool())` infers `ChannelType<boolean, boolean>` entirely from its argument, `schema` included; nobody writes `<boolean>` or a schema literal anywhere.

### 3.4. `DeviceType<Fields>` — one tail, several fields, one registered kind

Some device concepts need more than one address to be themselves — a digital input reading paired with a separately-writable debounce `channel` is the recurring example, and a `reading` has no `SET` at all (§3.1), so debounce can't just be a field of the reading. A `Device` groups them under one tail as a single registered kind — reusable across drivers and transports (§3.6). Most kinds don't need this; it exists only for the composite ones:

```ts
// @kapsle/module-sdk
interface DeviceType<Fields extends Record<string, EndpointType | OptionalEndpointType>> {
  readonly kind: string;    // the id of its `device` plugin (04 §5.2) — fatal at bindDevice() if no such plugin, or if the plugin's own kind disagrees (§3.6)
  readonly fields: Fields;  // '@' is the reserved root key, answering GET/SET/CALL on the device's own tail with no suffix; every other key is a sibling field, addressed at `<tail>.<key>`
  readonly meta?: PluginMeta;   // 04 §5.1 — absent ⇒ the kind itself is the label
}

function device<F extends Record<string, EndpointType | OptionalEndpointType>>(kind: string, fields: F, meta?: PluginMeta): DeviceType<F>;
function optional<T extends EndpointType>(type: T): OptionalEndpointType<T>;   // marks a field a driver may leave unbound — §3.6
```

```ts
// di-device.ts — a `device` plugin, reusable by any driver that has this hardware shape
const DIDevice = (({ device, reading, channel, optional, Values }) => device('DI', {
  '@':          reading(Values.struct({ value: Values.bool(), counter: Values.uint32(), readAt: Values.timestamp(), stale: Values.bool() }), { subscribe: true }),
  debounce:     channel(Values.uint16({ unit: 'ms' })),
  directSwitch: optional(channel(Values.bool())),   // not every DI channel supports a forced override
})) satisfies DevicePlugin<any>;
export default DIDevice;
export type DI = Awaited<ReturnType<typeof DIDevice>>;   // drivers and templates take this type only
```

One rule a `device()` builder checks when the `DeviceType` itself is built, not only once some driver binds it — a `DeviceType` failing it is a packaging mistake, same tier as a `Codec`/`ValueSchema` mismatch (06 §2):

- `@`'s own `schema` is `primitive`/`array`-shaped ⇒ the device may declare no sibling fields at all. A bare scalar/array `@` has nothing to group; a device wanting siblings needs a `struct` `@` — or no `@` at all, since a `DeviceType` isn't required to declare one.

`DI.01.debounce` addresses a sibling exactly like any other bound endpoint's tail — nothing new there; what's new is that it can no longer be bound loose, outside a `DeviceType`'s own declared fields, once something has claimed `DI.01` as a device (§3.6's fatal check).

A `Device` is mandatory, not an opt-in convenience: there is no separate way to bind a single, sibling-less endpoint. `device('AO', { '@': AO })` — one field, no fatal checks even relevant since there's nothing for `@` to collide with — is the normal shape for that case, not a special case kept around for the ergonomics of skipping this section. A `DeviceType` also isn't required to declare `'@'` at all: a device that's purely a bundle of siblings, with no single field answering the bare tail, is equally legal (11's raw Modbus function codes are the example — eight sibling fields, no root).

### 3.5. One endpoint, several mutually exclusive shapes — `union`

Some devices genuinely change datatype depending on runtime state — an analog output wired for voltage or current but never both, a digital output that's either a plain bit or a PWM duty. The tail stays fixed either way — `ao1`, `do1` — because the physical channel is one thing regardless of mode; what varies is which arm of a `Values.union` is populated. Introspection (§4) is unaffected by a mode change: it always describes the *whole* union, every variant it could ever take, because that is a static property of the `DeviceType`'s own field — never a per-instance, per-moment thing that would need re-announcing every time the mode flips. What a mode change actually changes is the *value* — plain `GET`/`subscribe` data, exactly the mechanism 05 §7.1 already has for anything else that changes.

```ts
// AO — one channel, three mutually exclusive value shapes
const AOValue = Values.union('mode', {
  voltage10:  Values.struct({ value: Values.float32({ unit: 'V',  min: 0, max: 10 }) }),
  voltage2_5: Values.struct({ value: Values.float32({ unit: 'V',  min: 0, max: 2.5 }) }),
  current20:  Values.struct({ value: Values.float32({ unit: 'mA', min: 0, max: 20 }) }),
});
const AO = channel(AOValue, { subscribe: true });

// DO — bool, or a PWM duty; prescaler and cycle are shared by the section, so they are a kind of their own (12 §3)
const DOValue = Values.union('mode', {
  bool: Values.struct({ value: Values.bool() }),
  pwm:  Values.struct({ value: Values.uint16() }),
});
const DO = channel(DOValue, { subscribe: true });
```

Binding is one `bindDevice()` call, same as any other `channel` wrapped as a single-field device (§3.4) — no `unbind`/rebind dance when the mode changes, because it never stopped being the same endpoint:

```ts
const AODevice = device('AO', { '@': AO });
kit.bindDevice(tail, AODevice, {
  '@': {
    onGet: () => this.readCurrentModeAndValue(),                 // { mode: 'voltage10', value: 3.2 }
    onSet: (v) => {
      if (v.mode !== this.hwMode) throw new RejectedPayload(`AO is in ${this.hwMode} mode`);   // §3.6
      this.writeHw(v.value);
      return v;
    },
  },
});
```

`$introspect` carries `AOValue`'s schema verbatim (§4) — a generic consumer renders a mode-tagged control (a mode selector plus a bounded numeric field, unit and range read straight off the active variant) without knowing anything about this hardware:

```json
{
  "tail": "ao1", "kind": "AO",
  "fields": {
    "@": {
      "shape": "channel", "subscribe": true,
      "schema": {
        "type": "union", "tag": "mode",
        "variants": {
          "voltage10":  { "type": "struct", "fields": { "value": { "type": "primitive", "format": "float32", "unit": "V",  "min": 0, "max": 10 } } },
          "voltage2_5": { "type": "struct", "fields": { "value": { "type": "primitive", "format": "float32", "unit": "V",  "min": 0, "max": 2.5 } } },
          "current20":  { "type": "struct", "fields": { "value": { "type": "primitive", "format": "float32", "unit": "mA", "min": 0, "max": 20 } } }
        }
      }
    }
  }
}
```

A live `GET`/`subscribe` value tells a client which arm is populated right now — reading `mode` off the decoded value is the only way to check it, since there's no field-level address (§4); a consumer that only cares which mode is active still gets the whole value back and reads `mode` out of it itself. Mode itself is never settable independently of a value in this shape — SET always names both `mode` and the fields that mode needs, atomically, the same discipline §3.1's `channel` SET always had (return exactly `TSet`, never something narrower). A device whose mode change needs its own action distinct from writing a value — one with real switching latency, say — exposes that as a `method` instead (§3.1), never by making `mode` independently settable. A `reading` has no `SET`, so there is no value to pair with the mode: its mode is a sibling `channel` whose variants have no fields, as `inputMode` of `unipi.ai` (12 §11.1).

### 3.6. `bindDevice`, `unbindDevice`, and the fatal duplicate

```ts
// @kapsle/module-sdk
interface BoundEndpoint<T, E extends string = never> {
  readonly tail: Tail;
  emit(value: T): void;
}

interface BoundDevice<F extends Record<string, EndpointType | OptionalEndpointType> = Record<string, EndpointType>> {
  readonly tail: Tail;
  readonly kind: string;                                              // DeviceType.kind
  readonly label?: string;                                            // BindOptions.label, as bound
  readonly group?: GroupId;                                           // BindOptions.group, as bound — §3.8
  readonly fields: { readonly [K in keyof F]?: BoundEndpoint<...> };  // only fields actually bound — an unbound optional() field is absent
}

/** What `onCall` (only) resolves with — never the raw `Response` (05 §2), never a bare `T` either,
 * since a bare value has no room to say "this failed, but not as a bug." One arm per expected
 * outcome; `internal-error` is never constructed here — it's what driver-kit answers if the handler
 * throws instead of resolving (§2, and the paragraph below). Lives in `module-sdk`, not `driver-kit`,
 * because `RemoteMethod` (§3.11) resolves with it too, on the consumer side of a link this package
 * never runs on. */
type CallOutcome<R, E extends string = never> =
  | { readonly ok: true; readonly result: R }
  | { readonly ok: false; readonly kind: 'domain-error'; readonly domainErrorKind: E; readonly detail: string; readonly info?: unknown }
  | { readonly ok: false; readonly kind: 'unreachable' | 'timeout'; readonly detail: string; readonly info?: unknown };

interface BindHandlers<T, TSet, E extends string = never> {
  onGet?(req: Request): T | Promise<T>;
  onSet?(value: TSet, req: Request): TSet | Promise<TSet>;
  onCall?(payload: TSet, req: Request): Promise<CallOutcome<T, E>>;
}

interface BindOptions {
  readonly label?: string;   // name printed on the hardware, e.g. "RO2.1" — introspection only (§4)
  readonly group?: GroupId;  // a group defined before — §3.8; an undefined one is fatal, like a duplicate tail
}

```

```ts
// @kapsle/driver-kit
interface DriverKit {
  bindDevice<F extends Record<string, EndpointType | OptionalEndpointType>>(
    tail: Tail,
    type: DeviceType<F>,
    handlers: { readonly [K in keyof F]?: BindHandlers<...> },  // one entry per field actually being bound; omit an optional() field entirely to leave it unbound
    opts?: BindOptions
  ): BoundDevice<F>;
  unbindDevice(tail: Tail): void;
  resolveDeviceKind<T extends DeviceType = DeviceType>(kind: string): Promise<T>;    // the only way to get a DeviceType — `T` is the type its package exports — see below
  list(): readonly BoundDevice[];                // one entry per bound device
  find<F extends Record<string, EndpointType | OptionalEndpointType>>(tail: Tail, type: DeviceType<F>): BoundDevice<F> | undefined;   // kind-checked, typed — see below
  find(tail: Tail): BoundDevice | undefined;    // untyped
  onGet<T>(ep: BoundEndpoint<T>, fn: (req: Request) => T | Promise<T>): void;
  onSet<T, TSet>(ep: BoundEndpoint<T>, fn: (value: TSet, req: Request) => TSet | Promise<TSet>): void;
  onCall<R, E extends string, A>(ep: BoundEndpoint<R, E>, fn: (payload: A, req: Request) => Promise<CallOutcome<R, E>>): void;
  attach(): void;                              // §3.10
  remote<E extends EndpointType>(address: Address, field: E): RemoteEndpoint<E>;                                                       // sugar over module-sdk's own remote(ctx, ...) — §3.11
  remoteDevice<F extends Record<string, EndpointType | OptionalEndpointType>>(address: Address, type: DeviceType<F>): RemoteDevice<F>;  // sugar over remoteDevice(ctx, ...) — §3.11
  defineGroup(id: GroupId, group: GroupEntry): void;                                          // §3.8 — a parent's parent, or an unknown parent, is fatal
  removeGroup(id: GroupId): void;                                                             // §3.8 — its devices and child groups become ungrouped
  registerRefType(type: string, ref: RefType): void;                                          // §3.13 — a duplicate type is fatal
  checkRefs(schema: ValueSchema, value: Value): Promise<readonly RefFailure[]>;               // §3.13 — empty ⇒ every ref resolves
  setReachable(tails: readonly Tail[], reachable: boolean): void;                             // §3.15
  setHealth(state: HealthState, detail?: string): void;                                       // §3.16
}

type HealthState = 'ok' | 'degraded' | 'offline';   // 05 §3
```

`bindDevice` itself stays synchronous, and takes an already-resolved `DeviceType` — resolving one from a `kind` is always a separate, earlier step, never something `bindDevice` does on a caller's behalf. A driver resolves its types in `configure()` — `const DI = await kit.resolveDeviceKind<DI>('DI')`, with `DI` the type the device's package exports by `import type` — and binds afterwards. `12`'s generic walk, resolving a YAML feature's `kind`, is the same call without a type. `resolveDeviceKind` is a thin wrapper over `ctx.plugins.resolve('device', kind)` (04 §6.2, 05 §10). `isDeviceType` is the guard of the `device` kind, which `module-sdk` defines (04 §5.2):

```ts
// @kapsle/module-sdk — duck-typed, 04 §5.1
function isDeviceType(mod: unknown, id: string): DeviceType {
  if (typeof mod !== 'object' || mod === null
      || typeof (mod as DeviceType).kind !== 'string'
      || typeof (mod as DeviceType).fields !== 'object' || (mod as DeviceType).fields === null) {
    throw new Error(`type "${id}": not a valid DeviceType`);
  }
  if ((mod as DeviceType).kind !== id) {
    throw new Error(`type "${id}": exported DeviceType.kind is "${(mod as DeviceType).kind}"`);
  }
  return mod as DeviceType;
}
const deviceKindDefinition: KindDefinition<DeviceType> = {
  kind: 'device', meta: { label: 'Device type' },
  guard: isDeviceType,
  metaOf: t => t.meta ?? { label: t.kind },
};
```

Every `DeviceType` — a built-in one too — is a `device` plugin in its own package's manifest, and is reached only through the registry (04 §5.1a). A driver never calls a device's factory itself: a second object of one kind is fatal (below).

`bindDevice` is the only way to bind anything — there is no separate `bind()` for a lone endpoint (§3.4: a single-`'@'`-field `DeviceType` is that case, not a special one). It's fatal in any of the following, all the same tier — a packaging or driver-author mistake, never a business-logic case worth degrading gracefully for:

- `type.kind` is not a `device` plugin — `ctx.plugins.has('device', type.kind)`, a lookup in the manifest every process gets at spawn (04 §6.1) — or the object `bindDevice` was actually handed fails the same `isDeviceType` check above. This is `bindDevice`'s own, independent re-check — it runs unconditionally, on whatever object the driver hands in, so an object that never went through the registry is caught too. It's the same `isDeviceType` function above, called directly rather than through `PluginRegistry` — `bindDevice` already has the object in hand, so there's nothing to `import()`, only the guard's own shape/`kind`-agreement check left to run:

  ```ts
  isDeviceType(type, type.kind);   // throws synchronously on shape mismatch — bindDevice lets it propagate, unchanged
  ```

  This is the only registration check at this tier — a field's own `EndpointType` needs no separate declaration; it arrives already resolved as part of the `DeviceType` that owns it.
- A field declared without `optional()` (§3.4) is missing from `handlers`.
- The device's own `tail`, or any field's derived tail, duplicates one already bound — checked against the driver's own table only, never a global view, because addresses are driver-qualified and uniqueness is local by construction. This is the direct mitigation for the wrong-relay bug class research/04 documents: no purchasable Unipi device has enough channels of one type to reproduce the bank-stride half of that bug on hardware, so this assertion is the only thing that can still catch a wrong address table before it drives the wrong output. A driver assembling its own tails in a loop is exactly where this matters most — 11 has the concrete mitigation for Modbus's own register arithmetic.
- A second `bindDevice()` call whose tail falls inside an already-bound device's own tail — `DI.01.<anything>` once `DI.01` is a device — but isn't one of that device's declared field keys. A device's namespace is closed once bound; nothing else may graft onto it.
- A `DeviceType` whose `kind` is already bound in this driver under a different `DeviceType` object. One kind is one schema for the life of the process: `$introspect` writes each kind's schema once (§4), so two objects claiming the same kind could disagree. A 12 alias binder is unaffected — it binds the real `DeviceType` and reports the real kind.

A `DeviceType` gaining a new required field in a later package version is, by the second rule above, a breaking change for anything still calling `bindDevice` without it — there's no separate versioning mechanism; the same fatal check just starts firing for drivers that haven't caught up. Wrapping a newly-added field in `optional()` instead keeps old callers working unchanged.

`unbindDevice` tears down whatever the dispatcher was holding for the device's own tail — every field, active subscriptions included, the same discipline `$getCallProgress.<id>` already applies to itself the moment its own call resolves (05 §7.2) — and bumps the introspection generation (§3.10) the same way `bindDevice` does.

`opts.label` is the device's human name — what is printed on the hardware (`RO2.1`), not its tail. It is a description, not a value: no endpoint answers it, it travels on `DeviceRef` (§4) only, and it is fixed for the binding — a new label is an unbind plus a bind.

Every handler's final argument is the `Request` it's answering — `origin`, `deadline`, `id`, the lot — for a handler that genuinely needs more than its own payload; 10's `get`/`has`/`set`/`delete` are the first to use it, reading `origin` to resolve a caller's namespace. A handler that doesn't need it just doesn't declare the parameter; nothing about the type requires touching it.

`handlers` on `bindDevice()` is sugar for the three `on*` calls below it, per field, nothing more — wiring at bind time is convenient when nothing else is going on, but `onGet`/`onSet`/`onCall` still exist on their own for wiring a field after the fact, or from a driver's own `configure()` rather than at the `bindDevice()` call site itself. A handler that doesn't match its field's own shape — `onSet` against a `reading` field, say — is a driver bug driver-kit rejects at `bindDevice()` time, the same `reportFatal` path as a duplicate `tail`, not a silent no-op.

One narrow exception to `onGet`/`onSet` never throwing (§2): a handler may throw `RejectedPayload(detail)` (from `driver-kit`; a plugin takes it and the three below from its kit, §2) specifically to answer `bad-payload` for a structurally valid write its own business state can't accept right now. A `union`-shaped channel's SET naming a mode the device isn't currently in (§3.5) is the motivating case — `Codec.validate` is stateless and can check the payload is *some* known variant but never which one this particular binding currently allows, so that check can only happen inside the handler. Driver-kit's dispatcher answers it `bad-payload`, never `internal-error`. An `onCall` may throw it too, for arguments its codec accepts and the method can't: a read of 126 registers (11 §4), a value over the store's limit (10 §3); or when the device refuses the call (12 §8).

A second exception, just as narrow: an `onSet` that forwards the write to a source it doesn't own — another driver's device (§3.11), a networked device — throws `SourceUnreachable(detail)` (from `driver-kit`) when that source can't take the write now. The dispatcher answers `unreachable` (05 §8), never `internal-error`. The write is never queued for later: replaying it once the source returns could act on a state someone has changed meanwhile. A third, for a `channel` that declares `errorKinds` (§3.1): an `onSet` may throw `DomainRefusal(kind)` to refuse a write for a named, business reason — a lock that is already locked, a mode that forbids it. The dispatcher answers `domain-error` with `domainErrorKind: kind`; a `kind` outside the channel's `errorKinds` is a driver bug and answers `internal-error`.

A fourth, from an `onSet` only: `SourceTimeout(detail)` (from `driver-kit`), when the write was sent and nobody can say whether it was applied. The dispatcher answers `timeout` (05 §8). `SourceUnreachable` says that the write was not sent:

```ts
onSet: async (value) => {
  const r = await tx.writeSingleCoil({ unitId, address, value });
  if (r.ok) return value;
  if (r.kind === 'timeout') throw new SourceTimeout(r.detail);          // SET → timeout
  if (r.kind === 'unreachable') throw new SourceUnreachable(r.detail);  // SET → unreachable
  throw new RejectedPayload(r.detail);                                  // the device refused — SET → bad-payload
}
```

A read of a device whose source is down answers `unreachable` (05 §8).

These four are the only thrown types the dispatcher recognizes, and from `onCall` only `RejectedPayload`; anything else thrown is still a bug, unchanged from §2.

Besides `RejectedPayload`, `onCall`'s three `CallOutcome` shapes are the entire expected-failure channel for a `method` endpoint (§2's "never throws," restated at this layer): resolving `{ok:true, result}` answers a success `Response`; resolving `{ok:false, kind:'domain-error', domainErrorKind, ...}` answers `Response.ok:false, kind:'domain-error'` with that same `domainErrorKind` — driver-kit checks it against the endpoint's own declared `errorKinds` (§3.1) first, and a value outside that set is treated exactly like a handler-shape mismatch above: a driver bug, reported as `internal-error` rather than trusted, since it's data-dependent and can't be caught at `bindDevice()` time the way a shape mismatch can; resolving `{ok:false, kind:'unreachable'|'timeout', ...}` answers that `Response` kind directly, with no `domainErrorKind` — the one place a handler picks a built-in, non-`domain-error` kind itself, because whether the device answered *this* call is exactly the handler's own, synchronous knowledge (05 §8). A handler that throws anything else is unchanged from §2: driver-kit's dispatcher catches it, answers `internal-error`, and logs and counts it — nothing above is something the handler opts into, it's the only way any of these three outcomes reach the wire.

`list`/`find` work per device, never per field — a field handle is reached through its device, `kit.find(tail, DIDevice)?.fields.debounce?.emit(50)`; a field's own tail is `` key === '@' ? tail : `${tail}.${key}` ``. `find` on a field tail answers `undefined`. The typed `find(tail, type)` checks the bound device's `kind` against `type.kind`; a mismatch is a driver bug and throws, never a silent cast. `list`/`find` are driver-kit's own registry, already necessary internally for `$introspect` and for `unbindDevice`'s teardown — exposed so a driver doesn't keep a second, parallel map of what it's already told `bindDevice` about. What `list`/`find` can't replace is a driver's own business data attached to a tail (a DALI ballast's label, say) that was never part of the endpoint table to begin with.

### 3.7. Multi-field GET/SET: `options.returnFields`

A device's own tail answers `GET`/`SET` for `'@'` alone (§3.4); `returnFields` is how a caller folds one or more sibling fields' current values into that same round trip instead of issuing one request per field:

```ts
// @kapsle/driver-kit
type ReturnFields = readonly string[] | '*';   // 05 §2's Request.options, narrowed to this one key
function getReturnFields(req: Request): ReturnFields | undefined;   // throws RejectedPayload(detail) on a malformed options.returnFields (§3.6) — never silently ignored
```

Semantics, enforced by `attach()`'s dispatcher (§3.10) identically for every `driver-kit`-built driver:

- `GET`/`SET` only — `options.returnFields` on `CALL`/`SUBSCRIBE`/`UNSUBSCRIBE` is `bad-payload`, since nothing there interprets it.
- An explicit array is strict: every named key must exist on the bound device and must support the method being answered — naming a field that doesn't exist, or a `CALL`-only field, is `bad-payload`, never a silently dropped entry.
- `'*'` resolves dynamically against the device's *current* table to every GET-able field, never failing the whole request over an unrelated `CALL`-only sibling the way an explicit array naming it would.
- On `SET`, a named sibling must support `GET` (a `reading` one too) and is read-only in the response: driver-kit echoes its current value, it never routes any part of the `SET` payload to it. `'@'` remains the only field actually written.
- If reading a sibling fails after the write of `'@'` succeeded, the `SET` answers `timeout`: the outcome is unknown to the caller, who reads the value once (05 §8). Never `unreachable`, which says the write was not sent.
- Response shape: with no `returnFields`, `Response.body` is exactly today's bare `'@'` value, unchanged. With `returnFields` present (array or `'*'`), `Response.body` becomes `Readonly<Record<string, Value>>` — one key per returned field, `'@'` included when the device has one, each already decoded to that field's own `schema` shape.
- A device with no `'@'` (§3.4 permits one): its bare tail answers `GET` only with `returnFields`, and the body holds the named fields alone. A `GET` without `returnFields`, or any `SET`, on that tail is `unknown-address` — nothing lives there. `RemoteDevice.getFields`/`getAll` (§3.11) depend on this; 19's device types, which never declare `'@'`, are the first users.

### 3.8. Groups — how a UI arranges a driver's devices

A driver may sort its devices into groups for a UI — the Inspector's generic view (34-03-01) and any client reading introspection. Groups change no address and no behaviour: a tail stays a tail, and nothing may depend on a group to find a device (that is the tail's and the kind's job, 12 §4).

```ts
// @kapsle/module-sdk
type GroupId = Brand<string, 'GroupId'>;   // a driver's own, e.g. '2', '2/ro', 'bus.0/gear'
interface GroupEntry {
  readonly label: LocalizedText;           // 07 §7 — resolved by l10n (32 §4)
  readonly parent?: GroupId;               // at most two levels: a parent has no parent
  readonly order?: number;                 // lower first; then by label
}
```

```ts
kit.defineGroup('2' as GroupId, { label: { en: 'Unit 2 · xS51' } });
kit.defineGroup('2/ro' as GroupId, { label: { en: 'Relay outputs', cs: 'Reléové výstupy' }, parent: '2' as GroupId });
kit.bindDevice('2.unipi.ro.01', RO, handlers, { label: 'RO2.1', group: '2/ro' as GroupId });
```

- **Two levels at most.** A UI on a phone has room for a section and a group row, not a tree.
- **A device belongs to one group, or none.** An ungrouped device is shown after the groups.
- **`driver`** is the conventional group of a driver's own management methods — `rescan`, `discover`, `commissioning` — labelled "Driver" with the highest `order`, shown last.
- **Defining or removing a group** raises the generation like a bind (§3.10) and travels in the change (§4).
- How each driver fills its groups is in its own doc: 12 §4 (onboard, Modbus I/O), 16 §6, 17 §2, 18 §7.

### 3.9. Dynamic binding is user data, not config

Binding or unbinding an endpoint at runtime — in response to a `CALL`, say, rather than at `configure` — means whatever drove that decision has to survive a restart on its own; the endpoint table itself is never persisted, it's rebuilt by replaying whatever caused it. That "whatever" is user data (01 §2), the same category as an alias or a group, and belongs in the KV-store driver's own namespace for this driver (10) — reloaded at `configure`, written back on every change. 10 has the mechanism; this is only the reminder that a driver doing this has somewhere to put it.

### 3.10. `attach()` — the one `onRequest`

```ts
attach(): void;
```

No arguments — `driverKit.create(ctx)` (§2) already closed over `ctx` at construction. This is the one moment `ctx.messaging.onRequest(...)` is actually called, once, after every `bindDevice()` a driver wants at startup. `attach()` also registers `ctx.messaging.onSubscribe` (§7), so wildcard resolution is never reimplemented per driver. It also owns the driver's introspection `Generation` (05 §6): `epoch` made once, in memory, by `driverKit.create(ctx)`; `n` raised by one on every `bindDevice`/`unbindDevice`, and each change emitted on `$introspect` as a `DriverKitChange` (§4) — so a client watching for new endpoints never has to poll.

**Change log.** driver-kit keeps the last 16 table changes in memory, one entry per `bindDevice`/`unbindDevice`, and answers `GET $introspect` with `options.since` (05 §6) from it:

```ts
since.epoch !== epoch  → full
n - since.n > 16       → full     // older than the log
since.n > n            → full     // can't happen within one epoch; full is the safe answer
otherwise              → change from since to now: entries since.n+1 … n merged per tail, last one wins
```

16 is a constant, not config. A gap longer than that is a bulk change — a commissioning run, a reload — where `full` costs about the same as a merged change. `options.since` on any other address or method, or not a well-formed `Generation`, is `bad-payload`, enforced the same way as `returnFields` (§3.7).

### 3.11. Reaching another driver: `RemoteEndpoint`/`RemoteDevice`

`bindDevice`/`BoundDevice` (§3.6) is the producer side of a link — a real `emit()` closing over this driver's own handler. The other end of 05 §11's socket never gets to hold one of those; something reading or calling across to another driver's endpoint needs a handle that only ever talks over `ctx.messaging` (05 §10), never a local function reference. `RemoteEndpoint`/`RemoteDevice` are that handle, typed off the exact same `EndpointType`/`DeviceType` the producer bound against — the consumer-side mirror of §3.1's and §3.4's shapes, not a new vocabulary:

```ts
// @kapsle/module-sdk
interface RemoteReading<T> {
  readonly address: Address;
  get(deadline?: Deadline): Promise<T>;
  subscribe(onChange: (value: T) => void): () => void;   // unsubscribe
}

interface RemoteChannel<T, TSet = T> extends RemoteReading<T> {
  set(value: TSet, deadline?: Deadline): Promise<TSet>;
}

interface RemoteMethod<R, A = void, E extends string = never> {
  readonly address: Address;
  call(args: A, deadline?: Deadline): Promise<CallOutcome<R, E>>;
}

type RemoteEndpoint<E extends EndpointType> =
  E extends ReadingType<infer T> ? RemoteReading<T> :
  E extends ChannelType<infer T, infer TSet> ? RemoteChannel<T, TSet> :
  E extends MethodType<infer R, infer A, infer Err> ? RemoteMethod<R, A, Err> :
  never;

function remote<E extends EndpointType>(ctx: InstanceContext, address: Address, field: E): RemoteEndpoint<E>;
```

`RemoteEndpoint<E>` is conditional on `E`'s own shape, not one flat interface with a `set()` that throws at runtime for a `reading` — the same reasoning as `BindHandlers` rejecting a shape mismatch at `bindDevice()` time (§3.6), just caught on the other side of the link: a `reading`'s consumer handle has no `set` to call at all, a compile error, never a runtime one. `field` is always the same `EndpointType` value the producing driver bound against — imported directly or reached through its `DeviceType`, never redeclared by the consumer, so there's nowhere for the two sides to disagree about its shape.

`get`/`set`/`call` sit above `ctx.messaging.get`/`set`/`call` (05 §4), decoding `Response.body` through `field`'s own `codec` (§3.1) and surfacing a failed response as the matching `CallOutcome` arm or a rejected promise — never a blind `as`. `subscribe` is sugar over `ctx.messaging.subscribe`, decoding each `Event.value` the same way. It passes on only events of its own address: a device tail also covers its sibling fields (05 §7). None of this depends on `driver-kit`, `ctx.plugins`, or anything else specific to a driver process — `remote` takes a bare `InstanceContext`, so an api reaches another driver's endpoint exactly the way a driver does (01 §9).

A whole device, typed against its `DeviceType` rather than field by field:

```ts
// @kapsle/module-sdk
type Unwrap<T> = T extends OptionalEndpointType<infer U> ? U : T extends EndpointType ? T : never;
type GetResult<E extends EndpointType> = E extends ReadingType<infer T> | ChannelType<infer T, any> ? T : never;   // never for a method field — nothing to GET

interface RemoteDevice<F extends Record<string, EndpointType | OptionalEndpointType>> {
  readonly address: Address;
  readonly fields: { readonly [K in keyof F]: RemoteEndpoint<Unwrap<F[K]>> };
  get(deadline?: Deadline): Promise<GetResult<Unwrap<F['@']>>>;                                                                    // shortcut for fields['@'].get() — a compile error when F has no '@', never a runtime one
  getFields<K extends keyof F>(keys: readonly K[], deadline?: Deadline): Promise<{ readonly [P in K]: GetResult<Unwrap<F[P]>> }>;  // one round trip, via §3.7's returnFields — naming a method-shaped key is a compile error, not bad-payload
  getAll(deadline?: Deadline): Promise<{ readonly [K in keyof F as GetResult<Unwrap<F[K]>> extends never ? never : K]: GetResult<Unwrap<F[K]>> }>;   // every GET-able field, via returnFields: '*' — a method-only field is absent from the result type, not present as never
}

function remoteDevice<F extends Record<string, EndpointType | OptionalEndpointType>>(ctx: InstanceContext, address: Address, type: DeviceType<F>): RemoteDevice<F>;
```

`get()` on a `RemoteDevice<F>` whose `F` has no `'@'` key doesn't compile — `F` is the exact literal type `device()` inferred (§3.4), never widened to a bare `Record`, so `F['@']` is already the error, before `GetResult` runs at all. `getFields`/`getAll` are both one round trip over `ctx.messaging.get` with `options.returnFields` (§3.7), never one request per field. There is no `setFields`: once §3.7's SET-side rule holds (a named sibling is echoed, never written), a multi-field write has nothing analogous to batch, so setting more than one field is still one `set()` call per field.

`DriverKit.remote`/`.remoteDevice` (§3.6) are forwarding sugar only — `kit.remote(address, field)` is exactly `remote(ctx, address, field)` with the `ctx` a driver already has in scope closed over, the same convenience `attach()` already is over a bare `ctx.messaging.onRequest` call.

### 3.12. Reaching another PLC: `RemoteLink`

> Not in the first coding batch (M4): designed here, built in #48.

§3.11's handles reach a driver in the same daemon. A `RemoteLink` gives the same handles for an endpoint on another kapsle, over that PLC's WS API (33) — a relay output on the house PLC that the garden PLC's rainwater driver switches (27 §5.3).

```ts
// @kapsle/driver-kit
interface RemoteLinkConfig {
  readonly url: string;          // the other PLC's WS API (33)
  readonly timeoutMs?: number;   // for a call sent with no deadline; default 5000
}

interface RemoteLink {
  readonly url: string;
  readonly up: boolean;
  onUp(onChange: (up: boolean) => void): () => void;                                        // unsubscribe
  remote<E extends EndpointType>(address: Address, field: E): RemoteEndpoint<E>;             // §3.11
  remoteDevice<F extends Record<string, EndpointType | OptionalEndpointType>>(address: Address, type: DeviceType<F>): RemoteDevice<F>;
}

// DriverKit
remoteLink(config: RemoteLinkConfig): RemoteLink;
```

```yaml
drivers:
  rain:
    type: rainwater
    bypass: { url: wss://house-plc/api, address: ONB:2.unipi.ro.04 }   # an address as the other PLC names it (05 §3)
```

| Situation | Result |
|---|---|
| Caller sends a deadline | Sent as the remaining duration, rebuilt on the other PLC (07 §6.3) |
| Caller sends no deadline | `timeoutMs` |
| Link down, or not yet up | Every `get`/`set`/`call` answers `unreachable` — `SourceUnreachable` (§3.6), as a local driver that is down; `up` is `false` |
| Link comes up | Checks the other PLC's `kapsleVersion` against a supported range, as 19 §7 does. Then, per handle, `matchesDeviceType` (§5) on its address's introspection; subscriptions are made again and each subscribed field is read once |
| Version check fails | The link stays down, an error is logged |
| A handle's check fails | That handle answers `unreachable`, an error is logged; other handles work |
| Introspection there changes | Followed over the link (§6); each handle is checked again |
| Write in flight when the link drops | Answers `timeout` — `SourceTimeout` (§3.6): the other PLC may have applied it; never re-sent after a reconnect |

- **The instance owns the connection** (01 §7): one link per `url` per instance, shared by all its handles. Two instances on one PLC have two links.
- **Not fatal at `configure()`.** The other PLC may be off when this one starts; the link retries in the background, forever.
- **What is reachable** is what the other PLC's api instance lists in its `drivers` (02 §3) — nothing to set up there beyond that.
- A handle is a §3.11 handle: a consumer can't tell a link endpoint from a local one, except by `unreachable` lasting longer.
- 11 §4.1's `modbus-remote` is built on this link. 19 §7's peer link imports home devices and is not this.
- **Credentials:** the link authenticates with the node key in the other PLC's hello (30 §11.2); the other PLC's directory decides what this node may reach.

### 3.13. Refs — picking an object by id

A `ref` (06 §2) marks a value as the id of an object of one type — a home device, a 1-Wire candidate. On the wire it stays a plain `string` or number, never an enum: the objects change at runtime, while a kind's schema is written once (§4). Several are an `array` of it, with `min`/`max`.

A ref type is registered by the driver that consumes the selection — the one that later acts on the stored id — and is named in its own namespace, like a kind:

```ts
// @kapsle/driver-kit
interface RefChoice { readonly id: string | number; readonly label: LocalizedText; readonly path?: string }   // path, e.g. 'Ground / Hall'
interface RefType {
  list(filter: Value | undefined): Promise<readonly RefChoice[]>;
  has?(id: string | number, filter: Value | undefined): boolean;   // omitted ⇒ id is in list(filter)
}
interface RefFailure { readonly path: Issue['path']; readonly detail: string }   // path as in `Issue` (06 §5)

kit.registerRefType('onewire.candidate', {
  list: async () => candidates.map(c => ({ id: c.romId, label: `${c.family} · ${c.adopted ? 'adopted' : 'new'}` })),
});
```

- **Listing.** driver-kit answers `CALL <driverId>:$refs { type, filter? } → RefChoice[]` (05 §3) from `list`. An unknown `type` is `bad-payload`.
- **Validation** is two steps. The codec checks shape only — `validate` is stateless. Then `await kit.checkRefs(schema, value)` walks the schema and calls `has` for every `ref` it meets — without `has` it calls `list`, once per type and filter. It returns the failures; the handler answers them — `bad-payload`, or its own domain error (19 §8's `invalid-sources`).
- **A failure's `path`** is the member names and array indexes down to the ref; a union member's sit at the union's own path, as in `checkValue` (06 §5).

```ts
await kit.checkRefs(schema, { sources: { button: ['ext1:DI.01', 'ext1:DI.99'] } })
// → [ { path: ['sources', 'button', 1], detail: "unknown home.source 'ext1:DI.99'" } ]
```

- A stored id whose object later disappears is the consumer's business (20 §8's `device-removed`), never the schema's.

```
UI   → CALL ow1:$refs { type: 'onewire.candidate' }   → [ { id: '2867C6697351FF', label: 'DS18B20 · new' } ]
UI   → CALL ow1:store { romId: '2867C6697351FF' }
ow1  → codec ✓ → checkRefs → has ✓ → adopt
UI   → CALL ow1:store { romId: '28FFFF' }              → bad-payload "romId: unknown onewire.candidate '28FFFF'"
```

A filter that depends on another field of the same form — a DALI gear on the bus picked above it — is not designed: nothing needs it yet.

### 3.14. Generic sensor types

`driver-kit` declares these `device` plugins, so any driver and any definition can use them without a plugin package.

| Kind | Fields |
|---|---|
| `sensor.temp` | `@`: `{ value: float32, °C }` · `valid`: optional `{ value: bool }` · `intervalS`: optional channel\<uint16, s\> |
| `sensor.humidity` · `sensor.dewPoint` · `sensor.absHumidity` · `sensor.co2` · `sensor.vocIndex` · `sensor.vocAccuracy` · `sensor.vocCo2Eq` · `sensor.lux` · `sensor.pressure` · `sensor.voltage` | `@`: `{ value: float32 }` |

Every field but `intervalS` is a `polled` reading with `subscribe`:

```ts
const SensorHumidity = (({ device, polled, Values }) => device('sensor.humidity', {
  '@': polled({ value: Values.float32() }, { subscribe: true }),
})) satisfies DevicePlugin<any>;
```

### 3.15. Reachability — devices that don't answer

A driver tells driver-kit which of its devices it can't reach now. Driver-kit serves them on `$unreachable` (05 §3), always as the whole list.

```ts
kit.setReachable(['2.ro.01', '2.ai.01'], false);   // the unit stopped answering
// GET ext1:$unreachable  → ['2.ro.01', '2.ai.01']
// GET ext1:2.ro.01       → unreachable                                      (channel)
// GET ext1:2.ai.01       → { value: 3.2, polled: { …, stale: true } }       (reading)
kit.setReachable(['2.ro.01', '2.ai.01'], true);    // the list is [], current values are emitted again
```

- Tails are device tails. A bound device starts reachable; `unbindDevice` takes it off the list; a tail that is no bound device is ignored.
- A call that changes nothing emits nothing.
- While a device is listed, a `GET` of its `channel` field answers `unreachable` without calling `onGet`, and `emit` on that field sends nothing. A `reading` answers as the driver answers it. `SET` and `CALL` reach the handler as always.
- On `setReachable(…, true)` the current value of each subscribeable field is emitted, as for a new binding (§7).
- Following the list is optional. A consumer that doesn't keeps a channel's last value.

### 3.16. Health — the driver as a whole

A driver tells driver-kit its state. Driver-kit serves it on `$health` (05 §3) and keeps `since`.

```ts
kit.setHealth('ok');                                        // in configure() or start(), before attach()
// GET OW:$health  → { state: 'ok', since: … }
kit.setHealth('degraded', 'owserver does not answer');      // emits { state: 'degraded', since: <now>, detail: 'owserver does not answer' }
kit.setHealth('degraded', 'owserver refuses the connection');   // emits the new detail, `since` stays
kit.setHealth('ok');                                        // emits { state: 'ok', since: <now> }
```

- Each call gives the whole value: without `detail` there is none.
- A call that changes neither `state` nor `detail` emits nothing.
- Until the first call, a `GET` of `$health` answers `unknown-address`: driver-kit never says `ok` for a driver that did not.
- What each state means, and combining several sources into one, is the driver's. Example: 18 §7.2.

## 4. Introspection payload

`driver-kit` is what fills in the rest of both forms — `IntrospectionBase` (05 §5) and `IntrospectionChangeBase` (05 §6) — once `type: 'driver-kit'` is on them. `driverId` and `driverTypeName` are `ctx.id` and `ctx.type` (05 §10):

```ts
// @kapsle/module-sdk
interface DriverKitIntrospection extends IntrospectionBase {   // form: 'full'
  readonly type: 'driver-kit';
  readonly kinds: Readonly<Record<string, KindEntry>>;   // one entry per kind with at least one bound device
  readonly devices: readonly DeviceRef[];               // every bound tail — a lone endpoint is a single-'@' device (§3.4), not a special wire case
  readonly groups?: Readonly<Record<GroupId, GroupEntry>>;   // §3.8 — absent when the driver defines none
}

interface DriverKitChange extends IntrospectionChangeBase {   // form: 'change' — 05 §6
  readonly type: 'driver-kit';
  readonly devices: Readonly<Record<Tail, DeviceRef | null>>;   // null = unbound; a DeviceRef = bound, new or re-bound
  readonly kinds?: Readonly<Record<string, KindEntry>>;          // only kinds first bound after `from`
  readonly groups?: Readonly<Record<GroupId, GroupEntry | null>>; // groups defined, changed (entry) or removed (null) after `from` — §3.8
}

interface KindEntry {
  readonly fields: Readonly<Record<string, FieldEntry>>;   // every field the DeviceType declares, optional() ones included; '@' present whenever the tail itself answers GET/SET/CALL with no suffix; a sibling field is addressed at `<tail>.<key>`
}

interface DeviceRef {
  readonly tail: Tail;
  readonly kind: string;                  // the DeviceType's own kind (§3.4) — key into `kinds`
  readonly label?: string;                // BindOptions.label (§3.6), absent when none was given
  readonly group?: GroupId;               // BindOptions.group (§3.8), absent when none was given
  readonly unbound?: readonly string[];   // optional() fields this device left unbound
  readonly privilege?: Privilege;         // what the session holds on this device; added by an api's ACL (30 §5.3), never by the driver
}

interface FieldEntry {
  readonly shape: 'reading' | 'channel' | 'method';
  readonly subscribe: boolean;
  readonly effect?: 'none' | 'mutates';   // method only
  readonly schema: ValueSchema;         // duplicated from the field's own EndpointType (§3.1) — see below for why
  readonly setSchema?: ValueSchema;     // channel only, present iff the field's type has one
  readonly argsSchema?: ValueSchema;    // method only, present iff the field's type has one
  readonly access?: {                   // the field's marks as its type declared them (§3.2); absent ⇒ every default
    readonly read?: Privilege;          // reading, channel
    readonly write?: Privilege;         // channel only
    readonly call?: Privilege;          // method only
    readonly proof?: true;              // channel, method
    readonly inClients?: 'allowed' | 'forbidden';   // any
  };
}
```

Each kind's schema is written once per payload, never once per device: one kind is one `DeviceType` (§3.6), so every device of that kind shares it. A driver with hundreds of devices of a few kinds stays small.

```json
{
  "driverId": "ext1", "driverTypeName": "modbus-io", "type": "driver-kit",
  "form": "full", "generation": { "epoch": "k3f9q2", "n": 42 },
  "kinds": {
    "DI": {
      "fields": {
        "@": {
          "shape": "reading", "subscribe": true,
          "schema": {
            "type": "struct",
            "fields": {
              "value":   { "type": "primitive", "format": "bool" },
              "counter": { "type": "primitive", "format": "uint32" },
              "readAt":  { "type": "primitive", "format": "timestamp" },
              "stale":   { "type": "primitive", "format": "bool" }
            }
          }
        },
        "debounce":     { "shape": "channel", "subscribe": false, "schema": { "type": "primitive", "format": "uint16", "unit": "ms" } },
        "directSwitch": { "shape": "channel", "subscribe": false, "schema": { "type": "primitive", "format": "bool" } }
      }
    }
  },
  "devices": [
    { "tail": "DI.01", "kind": "DI", "label": "DI1", "unbound": ["directSwitch"] },
    { "tail": "DI.02", "kind": "DI" }
  ]
}
```

A later change — `DI.03` bound, `DI.02` unbound:

```json
{
  "driverId": "ext1", "type": "driver-kit", "form": "change",
  "from": { "epoch": "k3f9q2", "n": 42 }, "to": { "epoch": "k3f9q2", "n": 44 },
  "devices": { "DI.03": { "tail": "DI.03", "kind": "DI" }, "DI.02": null }
}
```

`DI.01` lists `directSwitch` in `unbound`: an `optional()` field (§3.4) this binding didn't supply. The kind still describes it; this device just doesn't have it — 08 §2's "no value yet" rule extended to a field that may never exist for this device at all. A change never removes a kind; a kind no `DeviceRef` points to is harmless. A device with a single `'@'` field — 10's `get`, say — is the same shape, with one key in its kind's `fields`.

`shape`, `subscribe`, `effect` and `access` travel on the wire alongside `schema`, not just its declarative data — enough of an `EndpointType`'s own contract to route a request correctly from the wire alone: a browser UI or third-party API client that never imported this plugin's package has no other way to get it. `Codec` itself — the actual `decode`/`encode`/`validate` — stays behind: a function genuinely cannot cross this boundary; only its declarative twin, `schema`, does (06 §2).

This isn't a wire-only normalization — `bindDevice()` (§3.6) is the only way to bind anything at all, so `$introspect`'s single `devices[]` list follows directly from what's actually bound, rather than needing to reconcile two binding primitives into one shape.

A struct/array/union-shaped endpoint's `GET` and `subscribe` always deliver the whole decoded value — `DI.01`'s reading answers `{value, counter, readAt, stale}` in one payload, never `value` alone. There's no field-level address on the wire; a consumer that wants just one field reads it out of the full snapshot itself.

## 5. Validating another driver's introspection

A `remote`/`remoteDevice` caller (§3.11) that doesn't fully trust its own assumptions about the far side — the address might not even be a `driver-kit`-built driver, or might be one running an older, incompatible table — checks before decoding, the same tier of guard §3.6's `isDeviceType` already is for a locally-imported `DeviceType`, now applied to a `$introspect` response instead:

```ts
// @kapsle/module-sdk
function isDriverKitIntrospection(body: Value): body is DriverKitIntrospection;   // shape only — type 'driver-kit', form 'full', kinds/devices well-formed, every DeviceRef.kind present in kinds; never checks a specific kind
function isDriverKitChange(body: Value): body is DriverKitChange;
function isDeviceRef(value: Value): value is DeviceRef;
function isFieldEntry(value: Value): value is FieldEntry;
function matchesDeviceType<F extends Record<string, EndpointType | OptionalEndpointType>>(ref: DeviceRef, kind: KindEntry, type: DeviceType<F>): boolean;   // ref.kind === type.kind, and every field of type is compatible (below)
```

Each guard is duck-typed, the same reasoning as `isDeviceType`/`isModuleDescriptor` (§3.6, 02 §6): a `$introspect` response crossed a wire, so an `as DriverKitIntrospection` would have nothing behind it to enforce. `matchesDeviceType` is the structural check a `remoteDevice()` caller wants before trusting its own `DeviceType` against a driver it doesn't control the version of — it never replaces `remote`/`remoteDevice`'s own runtime decode against `field`'s `codec` (§3.11), it's the earlier question: is this address even shaped the way `type` claims, before a single `get`/`set`/`call` is attempted.

A field of `type` is checked against the field of the same name in `kind`:

| The other side | Result |
|---|---|
| a required field missing, or in `ref.unbound` | no match |
| an `optional()` field missing, or in `ref.unbound` | match |
| a field it has, required or `optional()`, that is not shape-compatible | no match |
| fields that `type` does not ask for | match |

**Shape-compatible** means the same data:

- `shape` is equal.
- `schema`, `setSchema` and `argsSchema` are equal once the texts for people are dropped at every level: `label`, `hint`, `helpMd`, `enumLabels` (06 §2). Only these annotations are dropped, not a struct member of such a name.
- When our field has `subscribe`, the other one has it too. The reverse does not matter.
- `effect` and `access` are not compared (an api enforces `access`, §3.2).

```ts
// ours:  channel(Values.uint16({ unit: 'ms', label: { en: 'Debounce' } }))
// far:   the same, plus label.cs     → match
// far:   uint16 with unit 's'        → no match
// far:   a reading                   → no match
```

## 6. Following introspection for change

`$introspect` is `SUBSCRIBE`-able (05 §6) so a consumer can follow a driver's table continuously rather than check it once at startup — the driver behind a `RemoteDevice` can be reloaded with a new, incompatible table while something still holds that handle. Two helpers, both built only on `IntrospectionSource` — never on `ctx`/`InstanceContext` directly — so the same logic works for a driver, an api, or a browser script talking to `api-ws` (33):

```ts
// @kapsle/module-sdk
interface IntrospectionSource {
  get(since?: Generation): Promise<IntrospectAnswer>;           // GET $introspect, options.since
  watch(onAnswer: (a: IntrospectAnswer) => void): () => void;   // SUBSCRIBE $introspect; returns unsubscribe
  watchUnreachable(onList: (tails: readonly Tail[]) => void): () => void;   // SUBSCRIBE $unreachable; a driver without it ⇒ [] once
}

function followIntrospection(
  source: IntrospectionSource,
  onAnswer: (a: IntrospectAnswer) => void,   // a 'full' first, then each 'change' — 'full' again after a restart or a gap the log can't cover
): () => void;                               // unsubscribe from source

function watchDevice(
  source: IntrospectionSource,
  tail: Tail,
  check: (ref: DeviceRef | null, kind: KindEntry | undefined) => boolean,   // e.g. (r, k) => r !== null && k !== undefined && matchesDeviceType(r, k, type) — §5
  onResult: (ok: boolean) => void,   // once immediately, then only when the result flips
): () => void;
```

`followIntrospection` is 05 §6's client rule, written once. It calls `watch` before `get()`, so no change can fall between the two; it keeps the last `Generation`, and on a gap calls `get(since)`. That generation is the only state it holds.

`watchDevice` is built on `followIntrospection` and keeps only its own tail's `DeviceRef` and that ref's `KindEntry`. It re-runs `check` only for an answer that touches `tail` — a `full`, or a `change` naming it — never for every change. A `change` that re-binds `tail` to a kind it doesn't hold and doesn't carry makes it call `get()` for a `full`.

`watchDevice` also follows `watchUnreachable` (§3.15): while `tail` is listed the result is `false`, whatever `check` says. `onResult` is first called when both have answered.

A driver's own `IntrospectionSource` is a handful of lines over `ctx.messaging.introspect`/`subscribe` of `$introspect` and `$unreachable` (05 §4); nothing here constructs that adapter — there's no reason to name it as its own type.

## 7. Wildcards — one family of endpoints, one subscription

`covers` (05 §7) matches a subscription to tails. What driver-kit adds is the list of endpoints behind it: `attach()` registers `ctx.messaging.onSubscribe`, which answers every bound, subscribeable tail that the pattern covers. A literal pattern that covers none answers itself, so a typo ends as `unknown-address`.

- `DI.*` picks up `DI.01`, `DI.02`, … with their `debounce`-style siblings; a device tail picks up every subscribeable field of that device. Each event carries its own literal tail, never the pattern.
- A new endpoint joins by itself: after `attach()`, `bindDevice` emits the current value of each subscribeable field whose `onGet` answers. A removed one just stops.
- `bindDevice` rejects a tail with a `*` segment.
- `unsubscribe`/`listSubscriptions`/`$subscriptions` work on the pattern the caller used.

## 8. Testing

Tier 1 (unit; `basics/03-Testing.md`), against `driver-kit`'s own fixtures — a minimal fixture driver with a handful of fixture `DeviceType`s, no real transport:

- `expand` (§7): `DI.*` lists every covered subscribeable tail; an endpoint bound after subscribing emits its value and reaches the subscriber, an unbound one stops; a literal that covers nothing answers itself; a tail with a `*` segment is rejected by `bindDevice`.
- `bindDevice()`'s checks (§3.6): a fixture `DeviceType` whose own `kind` is no `device` plugin is fatal at `bindDevice()`, before `attach()`; independently, a fixture `DeviceType` whose exported `kind` disagrees with its manifest entry's `id` is fatal; a duplicate `tail` is fatal independently of either; binding a second, different `DeviceType` object under a `kind` already bound in this driver is fatal.
- `resolveDeviceKind()` (§3.6): resolves a fixture `device` id to the same `DeviceType` a direct import of that fixture would give, and the result binds identically either way; a second call for the same id returns the memoized value, asserted by the fixture's own load-side-effect counter staying at 1; an id that is no `device` plugin rejects, naming it, before `bindDevice()` ever runs.
- Introspection payload (§4): `$introspect` on a fixture driver returns `{driverId, driverTypeName, type: 'driver-kit', form: 'full', generation, kinds, devices}`; each kind appears once in `kinds` however many devices use it; each `KindEntry` lists every declared field, `optional()` ones included; each `FieldEntry` is exactly `shape`/`subscribe`/`effect?`/`schema`/`setSchema?`/`argsSchema?`/`access?`; a device that leaves an `optional()` field unbound lists it in `unbound`; a fixture device with a single `'@'` field still appears as an ordinary `DeviceRef` — assert `codec`/`setCodec`/`argsCodec`/`resultCodec` themselves never leak onto the wire, only their serializable counterparts do.
- Access marks (§3.2): a field whose type declares no `access` has no `access` in its `FieldEntry`; one that declares marks carries exactly those keys, defaults never filled in — `inClients` included; a fixture driver answers the same call the same way with and without marks.
- Change log (§3.10): each `bindDevice`/`unbindDevice` raises `n` by one and emits a `DriverKitChange` whose `from` is the previous generation; `GET` with `since` inside the last 16 changes answers one merged `change` (bind then unbind of one tail → `null`); `since` 17 changes back, or with another epoch, answers `full`; a `change` carries a `KindEntry` only for a kind first bound after `from`; `options.since` on another address or method, or malformed, is `bad-payload`.
- `RejectedPayload` (§3.6): a fixture `onSet` or `onCall` throwing it answers `bad-payload`, never `internal-error`; a fixture `onSet` throwing `SourceUnreachable` answers `unreachable`, one throwing `SourceTimeout` answers `timeout`; `SourceTimeout` from `onGet` or `onCall` answers `internal-error`; any other thrown error from `onGet`/`onSet` still answers `internal-error`, unchanged.
- `DeviceType`/`bindDevice` (§3.4/§3.6): a `primitive`/`array`-shaped `@` declared alongside any sibling field is rejected when the `DeviceType` is built, before any driver binds it; a required field missing from `bindDevice`'s `handlers` is fatal, while the same `DeviceType` binds successfully with only some `optional()` fields supplied; a second `bindDevice()` whose tail falls inside an already-bound device's namespace, outside its declared fields, is fatal; every field handle in one `bindDevice()` call's `BoundDevice` is independently addressable, and `unbindDevice`ing the device's own tail doesn't silently leave a sibling field bound.
- `list`/`find` (§3.6): `list()` returns one `BoundDevice` per bound device, with only bound fields in `fields`; `find()` on a field tail returns `undefined`; typed `find(tail, type)` with a `type` whose `kind` differs from the bound device's throws.
- Label (§3.6, §4): a `label` given to `bindDevice` appears on that device's `DeviceRef` in both `full` and `change`; a device bound without one has no `label` key.
- Groups (§3.8): a defined group and a device's `group` appear in `full` and in the next `change`; a removed group is `null` in the `change` and its devices lose `group`; binding with an undefined group, a group whose parent has a parent, and a group naming an unknown parent are each fatal; a driver that defines none has no `groups` key.
- Wildcard over a device (§7): a `DI.*` subscription against a fixture device with `@` plus one subscribeable sibling field delivers events for both, each carrying its own concrete tail, never the device's bare tail or the pattern.
- `returnFields` (§3.7): a strict array naming an unknown field, or a `CALL`-only field, is `bad-payload`; `'*'` on a device with a mixed `GET`/`CALL` sibling set returns every GET-able field and silently skips the `CALL`-only one; `options.returnFields` on `CALL`/`SUBSCRIBE`/`UNSUBSCRIBE` is `bad-payload`; a `SET` naming a sibling echoes its current value in the response without the sibling's own handler ever firing; a sibling read that fails after the write answers `timeout`. On a fixture device with no `'@'`: `GET` with `returnFields` returns only the named fields; `GET` without it, and any `SET`, answer `unknown-address`.
- `RemoteEndpoint`/`RemoteDevice` (§3.11): `remote`/`remoteDevice` against a fixture driver's own bound device round-trips `get`/`set`/`call` through `field`'s `codec`, never a cast; a `RemoteMethod`'s `call` surfaces a fixture `onCall`'s `domain-error`/`unreachable`/`timeout` arms unchanged; `getFields`/`getAll` issue exactly one request each, via `returnFields`, never one per field, and `getAll`'s result omits a method-shaped field entirely rather than typing it `never`. Compile-time only, never run: a `RemoteDevice<F>` fixture whose `F` has no `'@'` key fails to typecheck on `.get()`, asserted the same way `basics/03-Testing.md` asserts any other type-level contract.
- `isDriverKitIntrospection`/`isDriverKitChange`/`isDeviceRef`/`isFieldEntry`/`matchesDeviceType` (§5): each guard rejects a malformed or foreign-shaped body without throwing; `isDriverKitIntrospection` rejects a `DeviceRef` whose `kind` is missing from `kinds`; `matchesDeviceType` flags a ref whose `kind` matches but whose kind's field `schema` doesn't, one whose `kind` disagrees outright, and one listing a field the type requires in `unbound`; it matches a schema that differs only in the texts for people and rejects another `unit`, a struct member named `label` included in the comparison; an `optional()` field that is missing or `unbound` matches, one with another schema does not; our `subscribe` without the other side's does not match, the reverse does.
- The `driverKit` namespace (§2): a fixture plugin that imports no `@kapsle/*` at runtime throws each of the four errors from its kit, and the dispatcher answers as for a built-in.
- `followIntrospection` (§6): delivers a `full` first, then each `change` in order; against a fixture source that drops a change, it calls `get(since)` and delivers the merged `change`; after a fixture restart (new epoch), it delivers a `full`.
- `watchDevice` (§6): calls `onResult` once, immediately; again exactly once when a later answer flips `check`'s result; never re-runs `check` for a `change` that doesn't name its tail; `false` while its tail is in `$unreachable`.
- Reachability (§3.15): `$unreachable` answers and emits the whole list; a repeated call emits nothing; `unbindDevice` removes the tail; a listed device's channel `GET` answers `unreachable` without calling `onGet`, its reading still answers, a `SET` reaches the handler; back to reachable emits the current values.
- Health (§3.16): `GET $health` is `unknown-address` before the first `setHealth`, then answers the last value, one set before `attach()` too; a new `state` emits with a new `since`; a new `detail` alone emits with the old `since`; a repeated call emits nothing; a call without `detail` removes it.
- Refs (§3.13): `$refs` answers `list(filter)`; an unknown type is `bad-payload`; `checkRefs` reports every unresolved ref inside nested structs and arrays, each with its `path`, and nothing for a valid value; with `has` omitted it falls back to `list`, called once per type and filter; registering one type twice is fatal.

### 8.1. Fakes

In `driver-kit/testing` (`basics/03-Testing.md` §1.1.6). A fake here is built on the real `driver-kit`, which does no I/O, so a test drives a real dispatcher, real introspection and a real `bindDevice` check against fake data.

**`FixtureDriver`** is a driver of a test's own making. Three uses: the driver under test in §8's cases, the source device another driver reads or switches (a relay `unipi.ro`, a valve), and the driver an api or the WS API serves in 29, 30, 32, 33.

```ts
class FixtureDriver {
  constructor(ctx: FakeContext, opts?: { id?: DriverId })        // a real driver-kit driver on `ctx`
  bind<F>(tail: Tail, type: DeviceType<F>, initial?: Initial<F>, opts?: BindOptions): FixtureDevice<F>   // real `bindDevice`; handlers backed by memory
  unbind(tail: Tail): void
  attach(): void                                                 // real `attach()`
  readonly peer: Peer                                            // `other.messaging.peer('ONB', drv.peer)`
  readonly kit: DriverKit                                        // the real one, for the tests of driver-kit itself
}

interface FixtureDevice<F> {
  value<K extends keyof F>(field: K): Value
  set<K extends keyof F>(field: K, value: Value): void           // the world changes: stored, and emitted to subscribers
  readonly sets: readonly { field: string; value: Value }[]      // every SET a consumer sent
  readonly calls: readonly { field: string; payload: Value }[]   // every CALL
  callResult(field: string, outcome: CallOutcome<Value, string>): void   // what the next CALL of that method answers
  unreachable(on = true): void                                   // listed in `$unreachable`; GET, SET and CALL answer `unreachable`
}

const ctx = fakeContext()
const onb = new FixtureDriver(ctx, { id: 'ONB' })
const valve = onb.bind('2.ro.04', fixtureTypes.ro, { '@': false })
onb.attach()

const other = fakeContext()                                      // the consumer under test
other.messaging.peer('ONB', onb.peer)
const relay = remoteDevice(other, 'ONB:2.ro.04', fixtureTypes.ro)
await relay.fields['@'].set(true)
expect(valve.sets).toEqual([{ field: '@', value: true }])
```

`fixtureTypes` is a handful of `DeviceType`s: `di` (a boolean `reading`), `ro` (a boolean `channel`), `temp` (a numeric `reading`), `cmd` (a `method`), `text` (a `reading` of `LocalizedText`, for 32). `bind` takes any real `DeviceType` too, so a source device wears the type its real driver's device wears.

`FixtureDriver` is real code on fake data, so it has no contract suite. A source device is a stand-in for a real driver's device, and that is checked: `sourceDeviceContract(type, make)`, per `DeviceType` that other drivers consume. A GET answers the current value; a SET answers the written value and emits it; an unreachable device is listed in `$unreachable` and a GET of its channel answers `unreachable`; an optional field left unbound is absent. It runs against a `FixtureDevice` and, in the owning driver's package, against its real device. Example: `driver-onboard`'s `unipi.ro` on a `FakeModbusTransport`. Both Tier 1.

**`FakeRemoteLink`** implements `RemoteLink` (§3.12) over an in-memory second PLC.

```ts
class FakeRemoteLink implements RemoteLink {
  constructor(opts?: { url?: string; up?: boolean })
  driver(id: DriverId): FixtureDriver                            // the other PLC's driver; created on first use
  drop(): void                                                   // `up` is false, `onUp` fires; every call answers `unreachable`; a write in flight answers `timeout` and is not sent again
  restore(): void                                                // back up: subscriptions are made again, each subscribed field is read once
  rejectHandle(address: Address): void                           // that handle's check fails: it answers `unreachable`, the others work
}
```

Behavioural, following the table of §3.12. Not mirrored: the version check and the real `matchesDeviceType` of each handle, which `rejectHandle` stands in for. Not in the first coding batch, like the real link (#48).

**Contract.** `remoteLinkContract(make)`: the rows of the §3.12 table: link down, a write in flight, coming back up, a failed handle, the deadline sent as a duration. It runs against `FakeRemoteLink` (Tier 1) and against the real `remoteLink` over `api-ws` serving a `FixtureDriver` (Tier 2).
