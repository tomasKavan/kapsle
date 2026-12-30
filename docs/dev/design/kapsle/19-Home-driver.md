# 19 — Home driver

## 1. Scope

Package: `packages/driver-home` (`@kapsle/driver-home`).

```yaml
drivers:
  home:
    type: home
    local: [onboard, ext1, dali1]   # drivers whose devices templates may use as sources (§2.4, §3)
```

`local` is the whole config. Devices, remotes, rules and the hierarchy are user data, in KV (§5, §7, §9; 20 §6).

This driver assembles home-automation devices and exposes each on its own tail (§5.1), in kapsle's own terms (09 §3): field names, units and value shapes chosen for kapsle consumers, never copied from another protocol's spec. A device has one of three **origins** — where it is composed:

| Origin | Composed from | Example |
|---|---|---|
| `local` | other drivers' devices in the same daemon, or this driver's own, by a template (§3) — or none, for a virtual device such as `TimerRelay` (21-05) | a `unipi.ro` relay → `OnOffLight`, a `dali.gear` → `DimmableLight`, a `unipi.di` → `GenericSwitch` |
| `matter` | an endpoint of a Matter node paired to this driver's own controller (§6) | a Matter contact sensor → `ContactSensor` |
| `remote` | an `exposed` device of another kapsle's home driver (§7) | the garden PLC's `OnOffLight` |

It owns several resources (01 §7): besides reaching other drivers' devices and its KV namespace, it owns two transports of its own — the Matter controller and the peer links — and shares one failure domain with them.

It depends on `driver-kit` (09), on matter.js (§6), and on the KV-store driver (10) for devices, templates, remotes, rules (20), the Matter controller's storage and the hierarchy (§5, §9; 09 §3.9), and on whichever drivers its templates name as sources — reached as `RemoteDevice`s (09 §3.11), sanctioned the same way reaching a shared transport or KV namespace is (01 §7).

Devices are never declared in config. They are created, edited and removed at runtime through this driver's own management endpoints (§8) — never hand-authored by a config file. `local` devices and remotes come from the Inspector UI (34); `matter` devices from pairing, in the Inspector UI or the Home UI (through the Home API, §8); `remote` devices from import (§7), never by hand.

**Rules.** This driver also runs rules: a change on one of its devices controls others. They are designed in 20.

**Matter compatibility.** Not every `DeviceType` has a Matter counterpart — `TimerRelay` (21-05) has none — and the Matter bridge api (37) ignores those that don't. Which `DeviceType` maps to which Matter device type is one table, designed in 37 and implemented once in `@kapsle/driver-home/matter-map`: this driver's controller (§6) and 37 import it, each reading it from its own side. Each one that does is shaped so 37 can project it onto that Matter device type without holding device state of its own (29): every value a Matter attribute or event needs is present as a field, and every value a Matter controller may write has a field to land on. Cluster mapping, Descriptor/Identify/label clusters, semantic tags, Matter-side length limits and bridging are 37's. This driver holds none of the bridge's data — the bridge's bindings, groups, scenes, ACLs, fabric tables and keys live in 37 (29's protocol identity state). What it does hold is its own controller's fabric (§6): there this driver is the client, and that fabric is its user data.

## 2. DeviceType catalogue

### 2.1. Common fields

Every home `DeviceType` spreads one shared set of fields. Reuse is a plain TypeScript constant — no builder of its own, nothing new in 09:

```ts
// @kapsle/driver-home
const Label   = Values.struct({ label: Values.string(), value: Values.string() });
const Tag     = Values.struct({ key: Values.string(), value: Values.string() });   // e.g. { key: 'position', value: 'left' }, { key: 'index', value: '2' }
const Product = Values.struct({ vendor: Values.string(), name: Values.string(), serial: Values.string() });   // '' = not known
const Battery = Values.struct({
  level:   Values.string({ enumValues: ['ok', 'warning', 'critical'] }),
  percent: Values.optional(Values.uint8({ min: 0, max: 100 })),   // absent ⇒ not known
  replace: Values.bool(),                                          // the battery needs replacing
});

export const CommonFields = {
  name:         channel(Values.string(), { subscribe: true }),
  userLabels:   channel(Values.array(Label), { subscribe: true }),
  info:         reading(Values.struct({ fixedLabels: Values.array(Label), tags: Values.array(Tag), product: Product })),
  reachable:    reading(Values.bool(), { subscribe: true }),
  origin:       reading(Values.string({ enumValues: ['local', 'matter', 'remote'] })),
  exposed:      reading(Values.bool(), { subscribe: true }),
  controllable: reading(Values.bool(), { subscribe: true }),
  identify:     optional(method('mutates', Values.void, Values.struct({ seconds: Values.uint16() }))),   // seconds: 0 stops
  battery:      optional(reading(Battery, { subscribe: true })),
};
export type CommonKey = keyof typeof CommonFields;
```

Who binds what:

| Field | Bound by | Backed by |
|---|---|---|
| `name`, `userLabels` | this driver | `DeviceRecord` (§5) — a `SET` persists the record before it answers, then emits. `matter`: filled at commissioning (§6). `remote`: the remote's — a `SET` is forwarded (§7) |
| `info` | this driver | `DeviceRecord.fixedLabels`/`tags`/`product`, authored through `manage` (§8) only. `matter`: filled at commissioning. `remote`: the remote's |
| `reachable` | this driver | computed — §5.2 |
| `origin` | this driver | `DeviceRecord.origin.kind` (§5.1) |
| `exposed`, `controllable` | this driver | `DeviceRecord.exposed`/`controllable`, written through `manage` only. `remote`: the remote's, changed by `overrides` (§7) |
| `identify` | the origin | `local`: when its template's `indicator` role has a source (§3), or the template identifies through the device itself — every light (21-01 §2). `matter`: when the endpoint has the Identify cluster (§6). `remote`: when the remote device has it bound (§7). Otherwise left unbound and listed in the device's `unbound` (09 §4) |
| `battery` | the origin | `matter`: when the node has a Power Source with the battery feature — Matter's `BatChargeLevel`, `BatPercentRemaining / 2`, `BatReplacementNeeded`. A source on the root endpoint with an empty `EndpointList` powers the whole node: every device of the node binds it (research/matter/04 §7.2). `remote`: when the remote device has it bound. `local`: unbound — no built-in source has a battery |
| everything else | the origin | `local`: `assemble()` (§3). `matter`: the mapping table (§6). `remote`: the remote device's own fields (§7) |

Two flags say who else may use a device. Neither hides it from this PLC's rules (20) or from the Inspector UI, which controls every device:

| Flag | `false` means |
|---|---|
| `exposed` | the device never leaves this PLC: 37 ignores it, and no peer imports it (§7) |
| `controllable` | the Home UI lists it and lets a user put it in rules, but offers no control for it |

A hall `TimerRelay` used only by rules: `exposed: false`, `controllable: false`. Both default to `true` (§8).

`product` is the vendor, product name and serial number a Matter bridge reports for the device. A `matter` device's comes from its own Basic Information (§6); a `local` one's from its template, when the template can read one (§3), or from `manage`; empty strings when nobody knows.

Tags are kapsle vocabulary — `position` (`left`/`right`/`top`/`bottom`/`middle`), `index` (1-based) — plus anything else a user finds useful. No length limits here; 37 maps the keys it knows to Matter semantic tags, ignores the rest, and truncates labels to whatever Matter allows.

### 2.2. Device types

No home `DeviceType` declares `'@'` — every field is named. The whole device is still one round trip: `GET` with `returnFields: '*'` (09 §3.7, `RemoteDevice.getAll`, 09 §3.11) for a snapshot, `SUBSCRIBE` on the device's own tail (09 §7) for every field's changes.

| DeviceType | Matter counterpart (37) | Defined in |
|---|---|---|
| `GenericSwitch` | Generic Switch | 21-03 §2 |
| `OnOffLight` | On/Off Light | 21-01 §2 |
| `DimmableLight` | Dimmable Light | 21-01 §2 |
| `ColorTemperatureLight` | Color Temperature Light | 21-01 §2 |
| `ExtendedColorLight` | Extended Color Light | 21-01 §2 |
| `OnOffPlugInUnit` | On/Off Plug-in Unit | 21-02 §2 |
| `WindowCovering` | Window Covering | 21-06 §2 |
| `Closure` | Closure | 21-07 §2 |
| `AccessClosure` | Closure — not exposed for now | 21-07 §2 |
| `WaterValve` | Water Valve | 21-08 §2 |
| `IrrigationSystem` | Irrigation System | 21-08 §2 |
| `WaterLeakDetector` | Water Leak Detector | 21-08 §2 |
| `DoorLock` | Door Lock | 21-09 §2 |
| `ContactSensor` | Contact Sensor | 21-04 §2 |
| `AirQualitySensor` | Air Quality Sensor | 21-04 §2 |
| `TemperatureSensor` | Temperature Sensor | 21-04 §2 |
| `HumiditySensor` | Humidity Sensor | 21-04 §2 |
| `OccupancySensor` | Occupancy Sensor | 21-04 §2 |
| `LightSensor` | Light Sensor | 21-04 §2 |
| `Thermostat` | Thermostat | 21-10 §2 |
| `RoomAirConditioner` | Room Air Conditioner | 21-10 §2 |
| `TimerRelay` | — (37 ignores it) | 21-05 §2 |
| `RainwaterTank` | — (37 ignores it) | 21-11 §2 |
| `Fan` | Fan | 21-12 §2 |
| `VentilationUnit` | Fan | 21-12 §2 |
| `Calendar` | — (37 ignores it) | 21-13 §2 |
| `Clock` | — (37 ignores it) | 21-13 §2 |
| `Sun` | — (37 ignores it) | 21-13 §2 |
| `WindSensor` | — (37 ignores it) | 21-13 §2 |
| `RainSensor` | Rain Sensor | 21-13 §2 |
| `Weather` | — (37 ignores it) | 21-13 §2 |

Every reading and channel above is `subscribe: true`. A source's own staleness never appears per field — it folds into `reachable` (§5.2). Each type in full — fields, templates, Matter, moving — is its file in 21; the conventions they share are 21 §1.

A function a device type has no kapsle equivalent for yet is simply not a field — never a stub that answers nothing.

### 2.3. Settings live in management, not on the device

How a device *behaves or is assembled* — a `GenericSwitch` template's long-press threshold and multi-press window, a DALI-sourced light's fade time (the template writes it to the gear's own `fadeTime`, 18 §9.1) — is a **setting**: declared by the template as an annotated value type (§3, 06 §4), stored in `DeviceRecord.settings` (§5), edited only through `manage` (§8), never a device field. A device field is only what a consumer needs to read or control at runtime. A setting a consumer still needs to *see* — a switch's `multiPressMax`, which 37 must report — is additionally exposed in a plain `reading` (`features`, 21-03 §2) whose value comes from `settings`; it is never writable through the device.

### 2.4. Forms

What a human fills in to create a device or a rule is one **form** per kind: a `ValueSchema` with the annotations of 06 §4, built by this driver when the template (§3) or rule kind (20 §2) is resolved. A UI renders the form and sends its value back; it knows nothing about the kind behind it.

```ts
// @kapsle/driver-home
interface Selection {                          // a template's role (§3), a rule's slot (20 §3)
  readonly types: readonly DeviceType[];       // allowed DeviceTypes; on the wire, their `kind` strings
  readonly min: number;
  readonly max: number;
  readonly label: LocalizedText;               // 07 §7
  readonly hint?: LocalizedText;
}

// template form
Values.struct({
  sources:  Values.struct(mapValues(template.roles, selectionToRefs('home.source'))),
  settings: template.settings ?? Values.struct({}),
})
// rule form — 20 §3
Values.struct({
  triggers: Values.struct(mapValues(kind.triggers, selectionToRefs('home.device'))),
  actions:  Values.struct(mapValues(kind.actions,  selectionToRefs('home.device'))),
  options:  kind.options ?? Values.struct({}),
})
// selectionToRefs(type)(s): an array of
//   Values.string({ ref: { type, filter: { kinds: s.types.map(t => t.kind) } } }), with min/max/label/hint from s;
//   wrapped in Values.optional when s.min is 0
```

This driver registers two ref types (09 §3.13):

| Ref type | Lists | `has` |
|---|---|---|
| `home.device` | this driver's devices whose kind is in `filter.kinds`; `label` is the device's `name`, `path` its place in the hierarchy (§9) | a record with that tail and kind |
| `home.source` | devices of the drivers in `config.local` whose kind is in `filter.kinds`, from their introspection — and this driver's own devices when a `home.*` kind is in it (§3) | its driver is in `config.local` or is this driver, its tail is bound, and `matchesDeviceType` passes (09 §5). A source on another PLC (§3) is not listed; it has when its link is up and its handle's check passes (09 §3.12) |

A ref type exists only where a generic form must pick an object that has no listing method of its own. The hierarchy has `listHierarchy` (§8), so it has none.

A form is the dynamic part of a call. The static part is the method's own `argsSchema` in introspection (09 §4), where the form's members are `json`:

```
Name             [ Hall switch      ]          ← manage.createDevice argsSchema
Exposed          [x]   Controllable [x]
— Switch from digital input —                  ← listTemplates(...).form
Input            [ EXT:1.unipi.di.01 ▾ ]              ← CALL home:$refs { type: 'home.source', filter: { kinds: ['unipi.di'] } }
Indicator LED    [ — ▾ ]           (optional)
Long press after [  800 ] ms
```

```json
CALL home:manage.createDevice { "deviceType": "home.GenericSwitch", "templateKind": "switch-from-di",
  "name": "Hall switch", "sources": { "input": ["EXT:1.unipi.di.01"] }, "settings": { "longPressMs": 800 } }
```

The driver decodes the form (defaults filled), runs `checkRefs`, and answers `invalid-sources`, `invalid-settings` (§8), `invalid-slots` or `invalid-options` (20 §9) before anything is persisted.

## 3. Templates

A **template** is a named recipe for assembling one `DeviceType` from other drivers' devices. The same `DeviceType` can have several — `DimmableLight` is assembled differently from a `dali.gear` than from a PWM `unipi.ao` — and a template declares only the *roles* it needs, never a concrete address; the concrete source for each role is chosen per device, at creation time (§5).

```ts
// @kapsle/driver-home
interface Role extends Selection {    // §2.4 — `types` are the source drivers' own DeviceTypes, got from `home.deviceType`, never redeclared; a role is 1–1 unless it says otherwise
  readonly reachable?: false;          // its sources don't count toward `reachable` (§5.2); the template follows them with `watchReachable`
}

type SourceOf<R extends Role> = RemoteDevice<FieldsOf<R['types'][number]>>;   // a union when `types` has several — narrowed by kind
type Sources<R extends Record<string, Role>> = {
  readonly [K in keyof R]:
    R[K]['max'] extends 1 ? (R[K]['min'] extends 0 ? SourceOf<R[K]> | undefined : SourceOf<R[K]>)   // 1–1 or 0–1: one source
                          : readonly SourceOf<R[K]>[];                                            // otherwise an array
};

interface AssemblyContext<R extends Record<string, Role>, S, St = never> {
  readonly sources: Sources<R>;
  readonly settings: S;
  readonly state: TemplateState<St>;   // below
  markStale(stale: boolean): void;   // §5.2 — for a source that is present and well-shaped but reports its own data stale
  watchReachable(role: keyof R, onChange: (reachable: boolean) => void): void;   // roles with `reachable: false` only — the same check as §5.2
  peer<F>(member: string, type: DeviceType<F>): RemoteDevice<F> | undefined;     // §4 — another member of this device's bundle
}

interface TemplateState<St> {
  readonly value: St | undefined;    // the last saved value; undefined when none, or when it no longer decodes
  save(value: St): void;             // debounced: written at most every 5 s, flushed on stop/drain (01 §4)
}

interface AssemblyTemplate<F extends Record<string, EndpointType | OptionalEndpointType>, R extends Record<string, Role>, S, St = never> {
  readonly kind: string;               // 'dimmable-from-dali', 'dimmable-from-ao', 'switch-from-di', 'timer', ... — the plugin's id (04 §5.1)
  readonly deviceType: DeviceType<F>;   // the exported home DeviceType object (09 §3.6: one kind, one object)
  readonly meta: PluginMeta;          // 04 §5.1 — label, description, helpMd
  readonly roles: R;                 // e.g. { gear: { types: [DaliGear], min: 1, max: 1, label: 'Gear' } }, { relays: { types: [UnipiRo, UnipiDo], min: 1, max: 4, label: 'Relays' } }
  readonly settings?: ValueType<S>; // annotated, defaults included (06 §4); absent ⇒ no settings
  readonly state?: ValueType<St>;   // what the template persists — below; absent ⇒ nothing
  product?(ctx: AssemblyContext<R, S, St>): Promise<Infer<typeof Product> | undefined>;   // §2.1 — read once, when the device is created
  assemble(ctx: AssemblyContext<R, S, St>):
    { readonly [K in Exclude<keyof F, CommonKey>]?: BindHandlers<…> } & { readonly identify?: BindHandlers<…> };
}
```

A template is a factory (04 §5.1a) with the **home kit**, shared by `home-template`, `home-bundle` and `home-rule`: `home.deviceType(kind)` is `plugins.resolve('device', kind)`. The `DeviceType`s of its own device and of its roles come from there, never from an import; their types come by `import type` from the packages that define them.

```ts
// @kapsle/driver-home
interface HomeKit { readonly home: { deviceType<T extends DeviceType = DeviceType>(kind: string): Promise<T> } }
type HomeTemplatePlugin<F, R, S, St = never> = Plugin<AssemblyTemplate<F, R, S, St>, HomeKit>;
type HomeBundlePlugin<S = unknown>           = Plugin<TemplateBundle<S>, HomeKit>;     // §4
type HomeRulePlugin<T, A, O>                 = Plugin<RuleKind<T, A, O>, HomeKit>;     // 20 §2
```

```ts
import type { DimmableLight } from '@kapsle/driver-home';   // the types the device plugins' packages export
import type { DaliGear } from '@kapsle/driver-dali';

const dimmableFromDali: HomeTemplatePlugin<…> = async ({ home }) => ({
  kind: 'dimmable-from-dali',
  meta: { label: { en: 'Dimmable light on a DALI gear' } },
  deviceType: await home.deviceType<DimmableLight>('home.DimmableLight'),
  roles: { gear: { types: [await home.deviceType<DaliGear>('dali.gear')], min: 1, max: 1, label: { en: 'Gear' } } },
  assemble(ctx) { /* … */ },
});
export default dimmableFromDali;
```

A role's `types` may include home `DeviceType`s: its source is then another device of this driver, of any origin — an `IrrigationSystem`'s zones are `WaterValve`s (21-08 §3.3). Nothing checks for cycles; a device that is its own source, directly or through others, is the admin's mistake.

**A source on another PLC** is `{ url, address }` instead of an address: `url` is that PLC's WS API, `address` as it names it there (05 §3) — a room's heating zone on the boiler-room PLC (21-10 §3.3). It is reached over a `RemoteLink` (09 §3.12), one per `url` per driver instance, shared by every source on it. It counts for `reachable` (§5.2) while its link is up and its handle's check passes. `createDevice` answers `invalid-sources` while the link is down: a device is never created against a source nobody has seen (§8). This is not a `remote` device (§7): the device is this PLC's, only its source is elsewhere.

A role names a source by its `DeviceType` alone, never a driver kind: a kind already names its own family (`dali.gear`), and which driver serves it is the source's address (§5). `assemble()` returns handlers for the device type's own fields, plus `identify` when its `indicator` role has a source, and never for any other `CommonKey` — a template that does is a packaging mistake, rejected when the template is resolved.

A role with `max` above 1 takes several sources that together make **one** physical device — a chandelier on two relays, one temperature averaged from three probes. Separate lights stay separate devices, tied together by a rule (20). With several sources:

- `reachable` needs every one (§5.2).
- A `SET` goes to each. When all fail in the same way, that is the answer (below); when only some fail, or they fail in different ways, it is `timeout`, because a part may have been applied. Nothing is rolled back — the same as rules (20 §5.3).
- How the sources combine into one value — on only when both relays are, an average — is the template's, and it states it.

A template may declare no roles: its device is virtual, assembled from nothing — the built-in `timer` template for `TimerRelay` (21-05 §3) — and is always `reachable` (§5.2).

**After a restart, a template restores its device's state.** How is the template's: an `OnOffLight` on relays saves `{ onOff }` and applies its `startUp` setting from it; one on a DALI gear reads the gear, which kept its own. A template persists only through `ctx.state` — never the KV driver directly:

- The value is opaque to this driver, checked by the template's `state` codec. One that no longer decodes — after a plugin upgrade, say — is `undefined`.
- `save` is debounced, so a light dimmed by `move` doesn't write KV on every step.
- `updateDevice` keeps it; `removeDevice` removes it (§5.1).

Handlers answer from memory, the way every driver does (01): `assemble()` subscribes to the source fields it needs and emits on its own bound fields as they change, so `onGet` reads the last known value, never a round trip. A `switch-from-di` template turns `input`'s edges into `switch` values using its own settings (21-03 §3); a `dimmable-from-dali` template's `level` reads `gear`'s own `intensity` (18 §9.1) and its `onSet` forwards a write to it (21-01 §3.4).

A forwarded `SET` that fails throws one of the errors of 09 §3.6. It is never queued and replayed later.

| The source | The handler throws | `SET` answers |
|---|---|---|
| is not up, or answers `unreachable` | `SourceUnreachable` | `unreachable`: the write was not sent |
| answers `timeout`, does not answer before the deadline, or its link drops while the write waits | `SourceTimeout` | `timeout`: it may have been applied |
| answers `bad-payload` | `RejectedPayload` | `bad-payload`: the source refused it |

Each built-in `DeviceType` (§2) ships with the templates its own built-in source drivers warrant — listed per type in the 21 index — and a template is itself a `home-template` plugin (04 §5.2; `{ "kind": "home-template", "id": "dimmable-from-dali", … }`), so a driver plugin for hardware this driver doesn't know about yet can ship its own template for an existing `DeviceType` without touching this package — the rainwater driver ships `valve-from-rainwater-supply` for `WaterValve` (21-11 §3). It gets that `DeviceType` from `home.deviceType`; it never rebuilds one under the same kind (09 §3.6).

## 4. Template bundles

A **template bundle** creates several devices in one step, from one source the user picks — the **anchor**. Its code finds every other source from the anchor and hands each member template its own. A Unipi IAQ sensor is one unit on an extension line and four home devices (21-04 §3.9):

```
anchor  EXT:7.typeInfo    modbus-kit.typeInfo { definition: 'modbus/unipi/iaq-thc' }  (15 §4)
  → temperature   temperature-from-sensor   { probes: ['EXT:7.sensor.temp.01'] }
  → humidity      humidity-from-sensor      { input:  ['EXT:7.sensor.humidity.01'] }
  → light         light-from-sensor         { input:  ['EXT:7.sensor.lux.01'] }
  → airQuality    air-quality-from-iaq      { co2: ['EXT:7.sensor.co2.01'], voc: ['EXT:7.sensor.vocIndex.01'], vocAccuracy: ['EXT:7.sensor.vocAccuracy.01'] }
```

```ts
// @kapsle/driver-home
interface BundleContext<S> {
  readonly anchor: Address;
  readonly anchorDevice: RemoteDevice<FieldsOf<…>>;           // the anchor, typed by `anchor.types`
  readonly settings: S;
  find(args: { prefix: Address; kind: string }): readonly Address[];   // devices of `config.local` drivers under `prefix`, from introspection
}

interface TemplateBundle<S = unknown> {
  readonly kind: string;                          // 'iaq-unipi' — the plugin's id (04 §5.1)
  readonly meta: PluginMeta;                      // 04 §5.1
  readonly anchor: Selection;                     // §2.4, always 1–1 — e.g. { types: [UnipiUnitType], min: 1, max: 1, label: 'Sensor' }
  readonly members: Readonly<Record<string, { readonly templateKind: string; readonly label: LocalizedText }>>;
  readonly settings?: ValueType<S>;              // annotated, defaults included; absent ⇒ none
  resolve(ctx: BundleContext<S>): Promise<
    | { readonly ok: true; readonly members: Readonly<Record<string, { sources: Value; settings?: Value } | null>> }   // null ⇒ this member is not created
    | { readonly ok: false; readonly reason: LocalizedText }>;                                                      // the anchor isn't one this bundle takes
}
```

- **The user picks only the anchor**, from `$refs` (`home.source`, filtered by `anchor.types`), plus a name and the bundle's settings. Members' sources are never in the form — except in a bundle whose sources can't be found from one anchor (two products on one VELUX KLF 150, 21-07 §3.2): its settings carry the other sources as `home.source` refs, and `resolve` hands them on.
- **Each member is validated as `createDevice` validates it** (§8): its template's form, `home.source`'s `has`. A bundle is created whole or not at all — one failing member fails the call, nothing is persisted.
- **After creation each member is an ordinary `local` device**, with `bundle` set (§5.1): edited and removed on its own, its template's settings changed through `updateDevice`. Only the bundle's name and membership are the bundle's.
- **Members see each other.** `ctx.peer(member, type)` (§3) is a `RemoteDevice` (09 §3.11) on another member's tail: its last values and its methods — how two members keep an interlock (21-07 §3.2). `undefined` when the device is in no bundle, the member was not created or was removed, or its kind isn't `type`. A peer is never a source: it doesn't count toward `reachable`, and the template answers for it not being there.
- **A `matter` node needs no bundle**: its devices are already one product, linked by `origin.nodeId` (§5.1). 37 uses either link the same way (37).
- A bundle is a `home-bundle` plugin, like a template (§3, 04 §5.2): `{ "kind": "home-bundle", "id": "iaq-unipi", … }`. It is a factory with the home kit (§3); its `anchor.types` come from `home.deviceType`.

## 5. Device storage and lifecycle

### 5.1. Device record

A **device record** is this driver's own user data (01 §2), stored in its KV namespace (10) alongside templates, remotes and the hierarchy (§7, §9):

```ts
type DeviceOrigin =
  | { readonly kind: 'local';                               // §3
      readonly templateKind: string;
      readonly sources: Readonly<Record<string, readonly (Address | { readonly url: string; readonly address: Address })[]>>;   // per role, its driver-qualified addresses (05 §3), or one on another PLC (§3); a role with no source is absent
      readonly settings: Value; }                           // the template's `settings`, defaults filled
  | { readonly kind: 'matter';                              // §6
      readonly nodeId: string;                              // decimal Matter NodeId — json has no bigint
      readonly uniqueId?: string;                           // BridgedDeviceBasicInformation.uniqueId, when the endpoint has one
      readonly endpoint: number;
      readonly optionalBound: readonly string[]; }          // optional() fields the endpoint supports — see below
  | { readonly kind: 'remote';                              // §7
      readonly remoteId: string;
      readonly driverId: string;                            // the remote's home driver
      readonly tail: string;                                // the remote device's own tail, verbatim
      readonly optionalBound: readonly string[];            // optional() fields the remote device has bound
      readonly overrides: RemoteOverrides; };               // §7

interface DeviceRecord {
  readonly tail: string;               // this driver's own tail — see below
  readonly deviceType?: string;        // DeviceType.kind; absent only for a `matter` endpoint of unknown type (§6)
  readonly origin: DeviceOrigin;
  readonly exposed: boolean;           // backs CommonFields.exposed
  readonly controllable: boolean;      // backs CommonFields.controllable
  readonly name: string;               // backs CommonFields.name
  readonly userLabels: readonly { label: string; value: string }[];   // backs CommonFields.userLabels
  readonly fixedLabels: readonly { label: string; value: string }[];  // backs CommonFields.info
  readonly tags: readonly { key: string; value: string }[];           // backs CommonFields.info
  readonly product: { vendor: string; name: string; serial: string };  // backs CommonFields.info
  readonly groupId?: string;           // §9
  readonly bundle?: { readonly id: string; readonly key: string };   // §4 — `local` only: the bundle and this device's member key
}

interface BundleRecord {               // §4
  readonly id: string;                 // from its own counter, never reused
  readonly bundleKind: string;
  readonly name: string;
  readonly anchor: Address;
  readonly settings: Value;            // the bundle's `settings`, defaults filled
  readonly members: Readonly<Record<string, string>>;   // member key → device tail; a member not created or removed is absent
}
```

On a `remote` device, `name`, labels, tags, `product`, `exposed` and `controllable` hold the last values the link delivered, so the device answers before the link is up.

A `local` device's template state (§3) is stored beside its record, under the same tail, and removed with it.

A bundle and its members are written in one KV `batch` (10). Removing a member removes it from `members`; removing the last one removes the bundle. A bundle is never re-resolved: after creation, its members' sources are theirs (§4).

Tails are `device.<origin>.<origin-specific>`:

| Origin | Origin-specific part | Example |
|---|---|---|
| `local`, `matter` | a number from one counter per driver instance, kept in KV, never reused | `device.local.17`, `device.matter.18` |
| `remote` | `<remoteId>.<driverId>.<tail>` — the remote's tail carried, never parsed (01 §6) | `device.remote.garden.home.device.local.5` |

A tail never changes: not on `updateDevice`, not when a Matter bridge renumbers its endpoints (§6). A removed device's number is never reused, so a rule (20) or 37's tail → endpoint map that still names it never reaches a new device. A `remote` origin is another kapsle (§7); 09's `RemoteDevice` is only the handle a `local` device uses to reach a source in this daemon.

`configure()` replays every stored `DeviceRecord`. A `local` one the same way 18-DALI-driver's own stored gears are replayed (18 §10.1, 09 §3.9): resolve `templateKind` → `AssemblyTemplate`, build one `remoteDevice(ctx, address, type)` (09 §3.11) per source address — `link.remoteDevice(address, type)` for one on another PLC (09 §3.12) —, `type` being the one of `role.types` its kind matches, call `assemble()`, and `bindDevice()` the result under its tail. A `matter` or `remote` one is bound the same way, ahead of its node or peer link, so which `optional()` fields it binds comes from `optionalBound`, recorded at commissioning or import. When the node's or the remote's own description changes it, the device is re-bound under the same tail. A device is bound whether or not its sources are up yet, so start order never matters; until they are, the device is simply not `reachable`. A record without `deviceType` is never bound.

Who writes a record depends on its origin: a `local` one through `createDevice`/`updateDevice`/`removeDevice` (§8), a `matter` one through pairing (§6), a `remote` one through import (§7) and its `overrides` through `updateDevice`. Every write persists the record first, then binds, re-binds or unbinds the device live — the same persist-before-apply order 10 §9 states for any driver's own dynamic binding. A change to a `local` device's `sources` or `settings` re-binds it (unbind, `assemble()`, bind) under the same tail and kind; a change to `name`, labels, tags, `product`, `exposed`, `controllable` or `overrides` only emits on the affected common field.

### 5.2. `reachable`

Computed per origin; it emits only when the result flips:

```
local:   every bound source of a role without `reachable: false` passes its watchDevice check (one on another PLC: its link is up and its handle's check passes)  &&  the template hasn't called markStale(true)
matter:  node.subscriptionActive  &&  endpoint in the node's PartsList  &&  (BridgedDeviceBasicInformation.reachable ?? true)  &&  no mapped value reported null
remote:  peer link up  &&  the remote device's own `reachable`
```

For `local`, each bound device runs one `watchDevice` (09 §6) per bound source, with `check = (ref, kind) => ref !== null && kind !== undefined && role.types.some(t => matchesDeviceType(ref, kind, t))` (09 §5). This also covers a source driver reloaded with a table that no longer matches — a source that disappears or changes shape makes the device unreachable rather than broken, and it recovers on its own when a matching table returns.

`watchDevice` is also `false` while the source is in its driver's `$unreachable` (09 §3.15). A home device reports this in `reachable`; the home driver lists nothing in `$unreachable`.

A `local` device with no roles has no source to check: it is always `reachable`.

A role with `reachable: false` is one the device must keep working without — a `WindowCovering`'s wind source (21-06 §3.4): losing it is the template's to handle, never a reason to stop answering.

For `matter`, a sleepy device (ICD) is reachable while its subscription is alive — it is never expected to answer at once.

Last known values stay readable meanwhile; `reachable` is what tells a consumer not to trust them.

### 5.3. `status`

Management (§8) reports one `status` per device — for a human, beside the `reachable` field consumers read:

| `status` | Meaning |
|---|---|
| `ok` | `reachable` |
| `unreachable` | not `reachable`; its source still exists |
| `missing` | its source is gone — a `matter` endpoint left the node's PartsList, a `remote` device left the remote's introspection or is no longer `exposed` there — or its template is: no `home-template` plugin resolves its `templateKind` (04 §7) |

A `missing` device keeps its record and its tail; it is never removed automatically. A rule using it is `errored` (20 §8). It returns to `ok` on its own when its source comes back — a `matter` endpoint matched by `uniqueId` first (§6) — or the user removes it (§8).

## 6. Matter controller

This driver runs one Matter controller, on its own fabric, built on matter.js. It owns that transport (01 §7).

- **No BLE.** `@matter/nodejs-ble` is never a dependency — it is the only part of matter.js with native bindings (01 §8). Pairing is on-network only: a phone app commissions the device first, then opens a pairing window (Matter multi-admin) whose pairing code `commission` (§8) takes.
- **Storage** is a matter.js `StorageDriver` backed by this driver's KV namespace (10) — never matter.js's own file storage, which would make this driver a second owner of the filesystem (01 §7). Multi-key writes go through `batch`; keys are sensitive (10 §7). matter.js process-level defaults are switched off: signal handlers, argv/env mapping, config-file loading, default storage path.
- **One node, several devices.** A device maps to an endpoint, by its Descriptor's device type list — never to a node. Root and aggregator endpoints are not devices. The node's PartsList is followed: a new endpoint becomes a device, a vanished one becomes `missing` (§5.3).
- **Identity** is `BridgedDeviceBasicInformation.uniqueId` when the endpoint has one — a Matter bridge may renumber its endpoints — and the endpoint number otherwise.
- **Unknown device type** — no home `DeviceType` matches: stored and listed, never bound, never exposed (37). It can only be unpaired.
- **Unpairing** calls `decommission()`, which removes this fabric from the device. If the device can't be reached, `delete()` drops it locally only, and the answer says so — the device may need a factory reset.

**Binding.** Which home `DeviceType` an endpoint becomes, and which cluster attribute, command or event each field maps to, is the mapping table (§1). Details per device type: §5 of the type's file in 21. For every type:

- Values come from the node's matter.js subscription; `onGet` answers the last value reported.
- A `SET` or call sends the mapped command and answers once the device acks it. A `SET` stores and emits the requested value at once — the target, not the values on the way there, the same as a DALI gear (18 §10). Only a field that moves on its own (`move` on a light) changes step by step.
- No session → `SourceUnreachable` (`unreachable`). No ack before the deadline → `SourceTimeout` (`timeout`): the device may have applied it. A Matter status error → `RejectedPayload` (`bad-payload`), the status in `detail`.
- A value reported `null` — a sensor with no measurement yet — makes the device not `reachable` (§5.2); the field keeps its last value.
- `identify` is bound when the endpoint has the Identify cluster.
- At commissioning, `name` is copied from `NodeLabel` (else `ProductName`), `fixedLabels` from FixedLabel, `product` from (Bridged)BasicInformation. From then on they are this driver's — never written back to the device, never refreshed from it.

## 7. Remote PLCs

> Not in the first coding batch (M4): designed here, built in #48.

A **remote** is another kapsle with a home driver. This driver imports that driver's `exposed` devices (§2.1), so one PLC can use another's devices in its own rules, Home UI and Matter bridge.

```ts
interface RemoteRecord {
  readonly id: string;         // local handle, e.g. 'garden' — appears in tails (§5.1)
  readonly url: string;        // the remote's WS API (33)
  readonly driverId: string;   // the remote's home driver instance
}                              // no credentials here: the link authenticates with the node key (30 §11.2)

interface RemoteOverrides {        // this PLC's own, written through updateDevice (§8)
  readonly exposed?: boolean;      // absent ⇒ the remote's
  readonly controllable?: false;   // can only disable — never enables what the remote disabled
  readonly groupId?: string;       // §9; absent ⇒ ungrouped here — the remote's groupId is ignored
}
```

- Added and removed at runtime (§8), stored in KV — never in config.
- This driver is a client of the remote's WS API and owns that connection (01 §7).
- **Version.** The WS API's hello carries the remote's `kapsleVersion` (33, 17 §3). This driver supports one range of it, `{ min, max }`, fixed in code. Out of range, the link stays down and `listRemotes` reports `incompatible`; nothing is imported. In range, a device whose kind is unknown here, or fails `matchesDeviceType` (09 §5), is not imported.
- **Import.** It follows the remote driver's introspection (09 §6) and imports every device that is `exposed` there, of any origin — automatically, no picking. Loops and duplicates are the admin's to avoid, with `exposed`: two PLCs importing each other's imports, or one device bridged to Matter by two PLCs.
- **Binding.** An imported device binds the `DeviceType` the remote reports. Values come from one `SUBSCRIBE` on the remote device's tail, plus one `getAll` each time the link comes up (§2.2); `onGet` answers the last value the link delivered. A `SET` or call — `name` and `userLabels` included — is forwarded and the remote's answer passed through; one that can't reach the remote answers `unreachable`, one whose link drops before the answer `timeout` (§3). `identify` is bound when the remote device has it.
- **Mirrored, except overrides.** Values, `name`, `userLabels` and `info` are the remote's. `exposed` and `controllable` are the remote's, changed by `overrides`:

  ```
  exposed      = overrides.exposed ?? remote.exposed
  controllable = remote.controllable && overrides.controllable !== false
  ```

- Rules on the remote stay the remote's.
- A device the remote drops, or stops exposing, becomes `missing` (§5.3).

## 8. Management endpoints

Listing an assembled device's own fields is `$introspect`/`kit.list()` (09 §3.6), same as any other driver — never duplicated here. What needs its own surface is managing records, Matter nodes, remotes and the hierarchy: one device, `manage` (kind `home.Manage`, no `'@'`), whose fields are the methods below — `home:manage.createDevice`. Each takes one args struct (none when it has no arguments) and is shaped for the WS API (33) and its Inspector UI plugin (34), never Matter-shaped:

```ts
type DeviceStatus = 'ok' | 'unreachable' | 'missing';   // §5.3

// devices
listDeviceTypes(): readonly { kind: string; templates: readonly string[] }[];
listTemplates(args: { deviceType: string }): readonly {
  kind: string; meta: PluginMeta;      // 04 §5.1
  form: ValueSchema;                   // §2.4 — format `schema` on the wire
}[];
createDevice(args: {                   // always a `local` device
  deviceType: string; templateKind: string;
  name: string;
  sources: Value;                      // the form's `sources`: role → addresses (format `json`)
  settings?: Value;                    // the form's `settings`; omitted ⇒ every default
  exposed?: boolean;                   // omitted ⇒ true
  controllable?: boolean;              // omitted ⇒ true
  fixedLabels?: readonly { label: string; value: string }[];
  tags?: readonly { key: string; value: string }[];
  product?: { vendor: string; name: string; serial: string };   // omitted ⇒ the template's (§3), else empty
}): DeviceRecord;
updateDevice(args: { tail: string; patch: {
  name?: string; exposed?: boolean; controllable?: boolean; groupId?: string;   // not `remote`
  fixedLabels?: readonly { label: string; value: string }[];
  tags?: readonly { key: string; value: string }[];
  product?: { vendor: string; name: string; serial: string };
  sources?: Value; settings?: Value;                     // `local` only — merged with the stored values, checked against the form
  overrides?: RemoteOverrides;                           // `remote` only — §7
} }): DeviceRecord;
removeDevice(args: { tail: string }): void;
listDevices(): readonly (DeviceRecord & { status: DeviceStatus })[];

// bundles (§4)
listBundleKinds(): readonly {
  kind: string; meta: PluginMeta;      // 04 §5.1
  form: ValueSchema;                   // { anchor: ref (home.source, filtered by anchor.types), settings }
  members: Readonly<Record<string, { templateKind: string; label: LocalizedText }>>;
}[];
createBundle(args: {
  bundleKind: string;
  name: string;                        // members are named "<name> – <member label>"
  anchor: Address;
  settings?: Value;                    // omitted ⇒ every default
  exposed?: boolean;                   // every member; omitted ⇒ true
  controllable?: boolean;              // every member; omitted ⇒ true
}): { bundle: BundleRecord; devices: readonly DeviceRecord[] };
updateBundle(args: { id: string; patch: { name?: string } }): BundleRecord;   // members keep their own names
removeBundle(args: { id: string; devices: 'remove' | 'keep' }): void;         // keep ⇒ members stay, `bundle` cleared
listBundles(): readonly BundleRecord[];

// Matter (§6)
commission(args: { pairingCode: string }): { nodeId: string; devices: readonly DeviceRecord[] };   // unknown types included
unpair(args: { nodeId: string }): { decommissioned: boolean };   // false ⇒ removed locally only; the device may need a factory reset
listNodes(): readonly { nodeId: string; devices: readonly string[] }[];   // record tails

// remotes (§7)
addRemote(r: RemoteRecord): RemoteRecord;
removeRemote(args: { id: string }): void;        // removes its imported devices too
listRemotes(): readonly (RemoteRecord & { link: 'up' | 'down' | 'incompatible' })[];   // incompatible: kapsleVersion out of range (§7)

// hierarchy (§9)
listHierarchy(): {
  zones: readonly Zone[]; levels: readonly Level[]; rooms: readonly Room[]; groups: readonly Group[];
  members: Readonly<Record<string, readonly string[]>>;   // group id → device tails
  warnings: readonly HierarchyWarning[];                  // §9
};
createZone(args: { id: string; name: string; parentId?: string }): Zone;   // id chosen by the admin, site-wide (§9)
createLevel(args: { name: string; story: number }): Level;
createRoom(args: { name: string; zoneId?: string; levelId?: string }): Room;
createGroup(args: { name: string; roomId: string }): Group;
updateZone(args: { id: string; patch: { name?: string; parentId?: string | null } }): Zone;               // null ⇒ a top zone
updateLevel(args: { id: string; patch: { name?: string; story?: number } }): Level;
updateRoom(args: { id: string; patch: { name?: string; zoneId?: string | null; levelId?: string | null } }): Room;   // null ⇒ none
updateGroup(args: { id: string; patch: { name?: string; roomId?: string } }): Group;
removeZone(args: { id: string }): void;
removeLevel(args: { id: string }): void;
removeRoom(args: { id: string }): void;
removeGroup(args: { id: string }): void;
attachRemote(args: { remoteId: string; node: 'zone' | 'room' | 'group'; id: string; under?: string }): Zone | Room | Group;   // id: the node's id on the remote; under: the local zone (for a zone or a room) or room (for a group)
detachRemote(args: { id: string }): void;        // the local id of an attached node
```

`userLabels` are not here: they are written through the device's own `userLabels` field, by a human or by an api.

`removeDevice` removes a `local` device, or any device that is `missing`. A present `matter` device leaves with its node (`unpair`), a present `remote` one with its remote (`removeRemote`). Rules never block a removal: a rule using the device becomes `device-removed` (20 §8).

Every method validates before anything is persisted or bound, and answers `domain-error` (09 §3.6) — never a throw — since a human in the Inspector UI or the Home UI is exactly the caller this is for. `errorKinds`:

- `unknown-device-type`, `unknown-template`, `unknown-device`, `unknown-node`, `unknown-remote`, `duplicate-remote`, `unknown-zone`, `unknown-level`, `unknown-room`, `unknown-group`, `unknown-bundle-kind`, `unknown-bundle`.
- `invalid-anchor` — `createBundle`'s anchor fails `home.source`'s `has`, or `resolve` answers `ok: false`; `detail` carries its `reason`.
- `invalid-sources` — the form's `sources` fail its codec (a role missing or unknown, a count outside `min`–`max`), or a source fails `home.source`'s `has` (§2.4): its driver is neither in `config.local` nor this driver, or its current introspection fails `matchesDeviceType` against every one of the role's `types` (09 §5). A device is never created against a source nobody has seen; once created, a missing source only makes it unreachable (§5.2). For a bundle, `detail` names the failing member.
- `invalid-settings` — `settings` fail the form's `settings`.
- `read-only` — `updateDevice` on a `remote` device with anything but `overrides`; `overrides` on a non-`remote` one; `sources`/`settings` on a non-`local` one; `removeDevice` on a present `matter`/`remote` one; any change to an attached node (§9) or to what's in it.
- `in-use` — removing a zone, level, room or group something still references.
- `duplicate-zone` — `createZone` or `attachRemote` with a zone id this driver already has.
- `zone-cycle` — a `parentId` that would make a zone its own ancestor.
- `pairing-failed` — `commission` couldn't pair: bad or expired code, device not found on the network.

Every method is reachable through the WS API (33) and its Inspector UI. The Home API relays a subset, for the Home UI:

| Methods | Home API |
|---|---|
| `listDeviceTypes`, `listTemplates`, `createDevice`, `removeDevice`, `listDevices` | — the Home UI lists devices from introspection (09 §4) and `listHierarchy` |
| `updateDevice` | yes, except `sources` and `settings` |
| `commission`, `unpair`, `listNodes` | yes |
| `listBundleKinds`, `createBundle`, `removeBundle` | — as `createDevice` |
| `updateBundle`, `listBundles` | yes |
| `addRemote`, `removeRemote`, `listRemotes` | — |
| hierarchy, `hierarchyRev` | yes |
| rules (20 §9) | yes |
| `$refs` (§2.4) | yes |

**Access marks** (09 §3.2). The list methods and `hierarchyRev` keep the default `view`. The zone methods and the remote methods (`addRemote`, `removeRemote`, `attachRemote`, `detachRemote`) are marked `call: 'administer'` — a zone is an access boundary (30). Every other method is marked `call: 'manage'`. A call is checked against this driver's `manage` address itself — a `site`, `node:` or `device:` grant reaches it — so management is per home driver: a flat gets its own manager by having its own home driver, the others importing its devices (§7; 30).

The Home API itself is designed in #39 (35).

## 9. Grouping hierarchy — zone, room, group

Zones form a tree, rooms sit in zones, groups in rooms; levels label rooms. This driver's own user data (10), authored in the Inspector UI and the Home UI through §8's hierarchy methods:

```ts
interface Mirror { readonly remoteId: string; readonly id: string; }   // the node's id on the remote
interface Zone   { readonly id: string; readonly name: string; readonly parentId?: string; readonly mirror?: Mirror; }
interface Level  { readonly id: string; readonly name: string; readonly story: number; readonly mirror?: Mirror; }   // story: integer, order
interface Room   { readonly id: string; readonly name: string; readonly zoneId?: string; readonly levelId?: string; readonly mirror?: Mirror; }
interface Group  { readonly id: string; readonly name: string; readonly roomId: string; readonly mirror?: Mirror; }
interface HierarchyWarning {
  readonly kind: 'zone-parent-differs';
  readonly nodeId: string;             // the local id of the attached zone or room
  readonly localParentId?: string;     // its zone here
  readonly remoteParentId?: string;    // its zone on the remote
}
```

```
zone "common"
  zone "main-corridor"
    Room "231"  (level "2nd floor") ─ Group "Ceiling" ∋ device.local.7
zone "flat3"
  Room "Kitchen"  (level "2nd floor")
  Room "Cellar 3" (level "Basement")
Room "Boiler room"  (no zone)
```

- **A zone** has an `id` the admin chooses. It is site-wide: grants name it (`zone:<id>`, 30), so the same id on two nodes is the same zone. Its `parentId` is this node's own — the same id may have another parent elsewhere; that is the admin's to keep consistent. A cycle is refused (`zone-cycle`).
- **A room** is in at most one zone, and so are its groups and their devices — in that zone and every zone above it. A room with no zone is in none.
- **A level** only labels rooms for the UIs — "2nd floor", "Basement". Its `story` orders levels: lower first, negative below ground; levels with the same `story` are the same story, in no particular order ("2nd floor" and "2nd floor — courtyard wing", both 2). It plays no part in the tree or in access.

A `DeviceRecord` (§5) belongs to at most one `Group` via its own `groupId` — an imported one via `overrides.groupId` (§7); a device with no group is simply ungrouped, never an error. Nothing about this hierarchy is Matter's own Groups/Scenes cluster — a name lives once, on its record, never per-device. It organises devices for a human in the Home UI and the Inspector UI, and the zones draw access boundaries (30); it plays no part in how a device's own fields are assembled or addressed.

**`hierarchyRev`** — a `reading` on `manage` (`uint32`, subscribed): +1 on every change to what `listHierarchy` answers — a node, a member, a warning, an attached node following its remote. A client re-reads `listHierarchy` when it changes.

**A remote's structure** can be attached into this one. `attachRemote` mirrors a remote's zone, room or group with everything inside it — a zone at the top or under a local zone, a room under a local zone or in none, a group under a local room — read from the remote's own `listHierarchy` over the link:

```
garden PLC:  zone "garden" ─ Room "Terrace" ─ Group "Lights" ∋ device.local.5
house PLC:   attachRemote({ remoteId: 'garden', node: 'room', id: <Terrace>, under: <local zone "outside"> })
             zone "outside" (local) ─ Room "Terrace" (mirror) ─ Group "Lights" (mirror) ∋ device.remote.garden.home.device.local.5
```

- An attached node, and everything in it, is read-only here and follows the remote's structure as it changes.
- An attached zone keeps the remote's id; a local zone with that id refuses the attach (`duplicate-zone`). An attached room's level comes along as a mirrored `Level`.
- An attached zone or room whose zone on the remote has another id than its local parent is allowed and listed in `warnings` (`zone-parent-differs`) — the Inspector shows it.
- An imported device whose remote group sits in an attached node belongs to that group. Its `overrides.groupId` applies only when it doesn't.
- A node the remote removes disappears here too; its devices fall back to their `overrides.groupId`.

## 10. Testing

Tier 1, against fixture drivers (no hardware) that each expose a handful of `bindDevice`'d devices the same way a real `unipi`/`dali` driver would:

- A template's `assemble()` wires its returned handlers to the fixture source devices it was handed — a `channel` written through the assembled device reaches the fixture source's own `onSet`, never a copy; a `GET` answers the last value the source emitted without a round trip.
- Every assembled device binds every `CommonFields` member except `identify`; `identify` is bound exactly when the template's `indicator` role has a source, and otherwise appears in the device's `unbound` (09 §4).
- A template returning handlers for a `CommonKey` other than `identify` is rejected when the template is resolved.
- `SET` on `name`/`userLabels` persists the `DeviceRecord` before the reply; after a restart, `GET` returns the written value.
- `GET` with `returnFields: '*'` on an assembled device returns every readable field in one response, with no `'@'` key.
- `GenericSwitch` from a fixture `unipi.di` on a `FakeClock` (21-03 §1.1, §3): two identical short presses produce two `switch` values with consecutive `seq`; a long press produces `initialPress` → `longPress` → `longRelease`; with multi-press on, a double press produces `multiPressOngoing(2)` and ends with `multiPressComplete(2)`, one press over `multiPressMax` ends with `multiPressComplete(0)`; a counter step with no edge seen replays a short press; `features` reflects the device's `settings`.
- `reachable`: false while a source's driver isn't up, true once it binds a matching device, false again when that driver re-binds the tail under a different kind or drops it, and false while the template has `markStale(true)`; emits only on a flip.
- `createDevice` with a required role missing, an unknown role, a source of the wrong kind, a source no driver currently has, or a source whose driver isn't in `config.local`, answers `invalid-sources` before any `DeviceRecord` is written or anything is bound; bad `settings` answer `invalid-settings`.
- A `DeviceRecord` restored from a KV fixture at `configure()` binds whether or not its sources' drivers are up yet — exercised the same way 18 §12 exercises stored-gear replay.
- `updateDevice` changing `sources` or `settings` re-binds under the same tail and kind; changing only `name`/labels/tags never re-binds.
- `removeDevice` unbinds the device and deletes its `DeviceRecord`; a later `configure()` never re-creates it.
- Hierarchy: `listDevices()` reports a device's own `groupId` unchanged by anything except `updateDevice`; removing a `Group` a device still references is rejected, never silently orphaning the reference.
- `SET` on a `local` device whose source is down answers `unreachable`, never `internal-error`; once the source returns, the write is not replayed. A source that answers `timeout` or `bad-payload` gives the same answer; one that does not answer before the deadline gives `timeout`.
- `origin`, `exposed` and `controllable` reflect the record; `updateDevice` changing either flag persists before it emits.
- Hierarchy: `createZone` with a known id answers `duplicate-zone`; a `parentId` making a cycle answers `zone-cycle`; removing a zone a room or zone still points to answers `in-use`; `hierarchyRev` grows on every node change, on a device's `groupId` change and on an attached node following its remote; an attached room under a local zone other than its remote zone is listed in `warnings`.
- Tails: a removed device's number is never reused; tails are unchanged after a restart and after `updateDevice`.
- `DimmableLight` from a fixture source: `move` up raises `level` until `stop`, and stops on its own at 254.
- `TimerRelay` on a `FakeClock`: every call in every state does what 21-05 §1.1 lists; `toggle` and `cancel` never emit `elapsed`; `ms` over `maxMs` is clamped; `warning` turns true at `warnBeforeMs` and false on `idle`; not `persistent`: `idle` after a restart; `persistent`: `paused` and `elapsing` are restored with the saved `remainingMs`, and the restored countdown starts after the rule engine's baselines, so its `elapsed` triggers a rule.
- A template with no roles binds a device that is `reachable` at once.
- Forms: `listTemplates` answers a `form` whose `sources` hold one ref array per role, kinds taken from `types`, and whose `settings` carry the template's defaults; `createDevice` without `settings` stores every default; a 0–1 role may be omitted.
- Bundles: `createBundle` on a fixture `iaq-unipi` anchor creates one device per non-null member, each with `bundle` set, in one KV `batch`; a member failing its form creates nothing; an anchor the bundle refuses answers `invalid-anchor`; removing the last member removes the bundle; `removeBundle` with `keep` clears `bundle` on every member.
- `$refs`: `home.device` lists only devices of the filtered kinds, with `name` and hierarchy path; `home.source` lists only devices of `config.local` drivers, plus this driver's own for a `home.*` kind.
- Several sources: a 1–4 role accepts 1–4 addresses and answers `invalid-sources` for 0 or 5; `reachable` is false while any source is down; a `SET` with one source unreachable answers `timeout`, and the other source keeps the write; with every source unreachable it answers `unreachable`.
- `manage` is one bound device of kind `home.Manage`; each method answers at `home:manage.<method>` and takes one args struct.

**Tier 2/3 (E2E)** — cases that join modules or touch a transport:

`matter` and `remote` cases, against an in-process matter.js test node and a fixture WS API server:

- Matter: commissioning a node with N mapped endpoints creates N bound devices, plus an unbound record per unknown endpoint; an endpoint leaving the PartsList becomes `missing` and keeps its record; a bridged endpoint returning under a new number with the same `uniqueId` returns to `ok` on its old tail; `unpair` of an unreachable node answers `decommissioned: false` and removes its records.
- Matter, restart: the controller's storage restores from KV and the paired nodes reconnect without pairing again.
- Matter binding: a `SET` answers after the ack with the requested value and emits it at once; with no session it answers `unreachable`, with no ack before the deadline `timeout`; a Matter status error answers `bad-payload`; a `null` report makes the device not `reachable`; `identify` is bound exactly when the endpoint has Identify; a `name` set here is never written to the device.
- Remote: only `exposed` devices are imported, of any origin; a device the remote drops or stops exposing becomes `missing`; `updateDevice` on an imported device answers `read-only` for anything but `overrides`; `overrides.exposed` replaces the remote's value, `overrides.controllable: false` disables control and `true` answers `bad-payload`; `SET name` reaches the remote; with the link down, `reachable` is false and `SET` answers `unreachable`.
- Remote, version: a remote whose `kapsleVersion` is out of range is `incompatible` and nothing is imported; a device whose kind fails `matchesDeviceType` is skipped.
- Remote, hierarchy: an attached room and its groups answer `read-only` to any change; an imported device in an attached group is listed there, otherwise under its `overrides.groupId`.
- `battery`: bound on every device of a fixture Matter node whose root endpoint has a battery Power Source with an empty `EndpointList`; `percent` is `BatPercentRemaining / 2`; unbound on every `local` device.
