# 16 — 1-Wire driver

## 1. Scope

The 1-Wire bus as a driver like any other. Reached through `owserver` only — the daemon owns the wire protocol and hands back already-decoded, named values; this driver never talks to a DS2482 or a kernel `w1` device directly, and `/sys/bus/w1` is not a supported backend. The `owserver` client is the driver's own: it has `dir` and `read` only (§10.1), and needs no npm package.

The xG18 extension is out of scope entirely. It answers over Modbus RTU like any other extension; that its firmware happens to use 1-Wire internally between itself and its own sensors is the board's own business, invisible on the wire we speak to it. `driver-modbus-io` owns it exactly like any other unit.

**Must not depend on:** any api, `main`, another driver.

Every other driver in this catalogue has a device set that's a fact declared once, at config or at handshake. This one's isn't: 1-Wire sensors arrive and leave the bus at runtime, so the endpoint set is never derived from config. §5 is how that's handled — discovery and adoption, not declaration.

## 2. Configuration

```ts
const Transport = Values.struct({
  kind:      Values.string({ enumValues: ['owserver'], default: 'owserver' }),
  host:      Values.string({ label: 'Host' }),
  port:      Values.uint16({ label: 'Port', min: 1, default: 4304 }),
  timeoutMs: Values.optional(Values.uint32({ label: 'Timeout', unit: 'ms', min: 1 })),
}, { label: 'owserver' });

const Interval = (label: string) =>
  Values.optional(Values.struct({ intervalMs: Values.uint32({ label, unit: 'ms', min: 1, default: 60000 }) }));

const OnewireConfig = Values.union('source', {
  autogen: Values.struct({ discovery: Interval('Discovery'), scan: Interval('Scan') }, { label: 'This box, from autogen-onewire.yaml' }),
  manual:  Values.struct({ transport: Transport, discovery: Interval('Discovery'), scan: Interval('Scan') }, { label: 'Manual' }),
});   // scan is auto-throttled upward — §7
type OnewireConfig = Infer<typeof OnewireConfig>;
```

```yaml
drivers:
  OW1:
    type: onewire
    source: autogen               # this driver reads <config dir>/autogen-onewire.yaml at configure() — §3

  OW2:
    type: onewire
    source: manual
    transport: { kind: owserver, host: 127.0.0.1, port: 4304 }
    discovery: { intervalMs: 60000 }
    scan: { intervalMs: 60000 }
```

There is no `devices:` key on this driver, on purpose — see §1.

Rules, checked at config-parse time, same class as 14 §2's:

- **`source: autogen` has no `transport:`.** The file (§3) supplies it instead; a `transport:` next to it is an `unknown-field` issue (06 §5).
- **`source: manual` requires `transport:`.**
- **A second physical adapter needs its own `owserver` process and its own driver instance**, never a second bus named inside one instance. `owserver` already merges every adapter it's given into one flat namespace of ROM addresses, and those addresses are globally unique, so nothing here needs to disambiguate by bus — one instance is one `owserver` connection, full stop.
- **Two `onewire` instances both `source: autogen`** both resolve the same file and the same endpoint. Not caught — the same acknowledged gap 14 §7 already states for two `source: autogen` onboard instances, left as an operational note rather than tooling.

## 3. `autogen-onewire.yaml`

```yaml
# /etc/kapsle/autogen-onewire.yaml — written only by autogen (14 §4), alongside autogen-onboard.yaml
schema: 1
generatedAt: 2026-09-24T10:03:00Z
generatedBy: run.d
transport:
  kind: owserver
  host: 127.0.0.1
  port: 4304
```

The same `autogen` (14 §4) writes it in the same run, always with this `transport`. The one fact behind it is that `/usr/bin/owserver` exists, the program of the Debian package `owserver`:

| `owserver` | `autogen` |
|---|---|
| installed | writes the file, on every controller 14 §4 accepts |
| not installed | does not write it, which is no error; an older file stays |

- After installing `owserver` later, the administrator runs `autogen` again (14 §4): no hardware changed, so `run.d` does not.
- An `owserver` on another port or host needs `source: manual`.
- `kapsle-unipi` sets up `owserver` itself (basics/01 §3.3.2).

**This driver only reads the file**, from `ctx.configDir` (05 §10). It never runs `autogen`:

- It is built into `kapsle` and knows no Unipi package, while `autogen` is in `kapsle-unipi`. The daemon could not write the file either (basics/01 §3.5).
- After a hardware change `run.d` writes a new file and restarts the daemon (basics/01 §3.3.2).
- A file that is missing or does not have the form above rejects `configure()`, naming its path and `kapsle-unipi`, which writes it. That is a configuration problem, not a bus that does not answer (§8).

The file has the endpoint only:

- **No device list.** Classic EVOK's autogen never described a 1-Wire sensor either (research/03 §2).
- **No power control.** The bus is switched by coil 1001 of section 1, which belongs to the onboard driver (14 §1), not to `owserver`.

## 4. The chip catalog

A 1-Wire chip definition is the same header as a Modbus definition ([38 §3.1](38-Hardware-definitions.md#31-header)), with `transport: onewire` and `identifies.familyCode` — the fixed one-byte code every ROM address starts with — in place of `boardCodes`. `features:` is the same flat list a Modbus definition already has: each entry becomes its own independently-addressed device, never a single struct with many fields.

```yaml
# packages/hw-definitions/definitions/onewire/dallas/ds18b20.yaml
schema: 1
id: onewire/dallas/ds18b20
transport: onewire
vendor: dallas
device: ds18b20
name: "Dallas DS18B20 digital thermometer"

identifies:
  familyCode: "28"

features:
  - kind: sensor.temp
    attribute: temperature
```

```yaml
# packages/hw-definitions/definitions/onewire/maxim/ds2438.yaml
schema: 1
id: onewire/maxim/ds2438
transport: onewire
vendor: maxim
device: ds2438
name: "Maxim DS2438 multi-value sensor"

identifies:
  familyCode: "26"

features:
  - kind: sensor.temp
    attribute: temperature
  - kind: sensor.voltage
    attribute: VDD
  - kind: sensor.voltage
    attribute: VAD
  - kind: sensor.voltage
    attribute: vis
  - kind: sensor.humidity
    attribute: HIH4000/humidity
    disabled: true
  - kind: sensor.humidity
    attribute: HIH5030/humidity
    disabled: true
  - kind: sensor.humidity
    attribute: HTM1735/humidity
    disabled: true
  - kind: sensor.humidity
    attribute: DATANAB/humidity
    disabled: true
  - kind: sensor.humidity
    attribute: humidity
    disabled: true
```

`kind` names an existing `DeviceType` — the generic `sensor.temp`, `sensor.humidity`, `sensor.voltage` (09 §3.14) — resolved as a `device` plugin like every other driver's (04 §5.2, 09 §3.6). Reusing them is deliberate: a 1-Wire temperature reading is not a different *kind* of thing from an IAQ temperature reading, only a different way of reaching one. They are `driver-kit`'s, so a 1-Wire chip works without the Unipi package.

`attribute` names exactly the property `owserver` exposes for that ROM id — `temperature`, `VDD`, `HIH4000/humidity`. It is not an address in the Modbus sense: `owserver` has already done whatever scratchpad or paged-memory read the chip's own protocol requires and handed back a decoded value under that name before this driver ever sees it. There is nothing more raw available without bypassing `owserver` entirely, which this driver does not do (§1).

**`disabled: true`** flips a feature's default off. Everything else defaults on. This exists because some `owserver` properties are synthetic and depend on wiring the chip's own family code can't tell us about — DS2438 is a generic ADC; which humidity sensor (if any) is wired to it is not a fact `familyCode 26` carries. Shipping all five humidity variants disabled-by-default, rather than guessing one, lets a specific adopted device (§5) turn on the one that's actually real for it.

**Directory and packaging**, as in 15 §8, transport segment swapped:

```
packages/hw-definitions/definitions/onewire/dallas/ds18b20.yaml   # this repo; a plugin of `kapsle`, id onewire/dallas/ds18b20
<config dir>/hw_definitions/custom/onewire/acme/...                # operator's own, never touched by us
```

The chips ship in `kapsle`, the same `custom/` escape hatch applies — nothing new. A vendor's package may also ship a chip as a `hw-definition` plugin, id `onewire/<vendor>/<chip>` (04 §5.2, 15 §8).

**The familyCode index is this driver's own responsibility, not a new `hw-definitions` capability.** Every other resolution path in this catalogue is a point lookup: config names an exact id, one file loads. `driver-onewire` has no id to look up — only a family code read off a live ROM address — so at `configure()` it loads every chip and builds a `familyCode → definition` index in memory. `hw-definitions` parses and checks one file (`loadChipDefinition`, 38 §5); it never gains a "resolve by field" API of its own. The chips are:

- every `hw-definition` plugin whose id starts with `onewire/` (`ctx.plugins.list`, 04 §6.2);
- every file `hw_definitions/custom/onewire/<vendor>/<device>.yaml` in `ctx.configDir` (05 §10), with the id `custom/onewire/<vendor>/<device>`. The driver lists the directory itself. No directory means no custom chip; a file whose path gives no valid id (38 §2) is skipped with a warning.

| Definitions with one family code | Used |
|---|---|
| one custom chip, any number of plugins | the custom chip; the log names what it replaces |
| no custom chip, one plugin | the plugin |
| two custom chips, or two plugins and no custom chip | none: `configure()` fails, naming both |

So a shipped chip is changed like any shipped definition, by a copy (38 §2). Example: every DS2438 of a site has an HIH4000 humidity sensor. Copy `ds2438.yaml` to `custom/onewire/acme/ds2438-hih4000.yaml`, set its `id`, `vendor` and `device`, and remove `disabled` from `HIH4000/humidity`.

A chip with a load issue fails `configure()` too (38 §6), whether a device uses it or not.

## 5. Discovery and adoption

**A ROM id** is 14 upper-case hex digits, the family code and the serial number, without the CRC byte: `2867C6697351FF`. It is `owserver`'s `28.67C6697351FF` without the dot, because a dot separates the segments of a tail (05 §3). Tails, groups, methods, refs and KV keys all use this form; only `OwserverClient` (§10.1) uses `owserver`'s.

Three actions, all `method`-shaped with `effect: 'mutates'`:

| Method | Effect | Does |
|---|---|---|
| `discover` | mutates | Scans the bus now (also runs on `discovery.intervalMs`, default 60 s). Refreshes the candidate list and answers it (§5.1). |
| `store` | mutates | `{ romId, label?, endpoints? }` — adopts or updates a device. Binds one device per feature the current `endpoints` config leaves enabled; persists the record to `driver-kv-store`'s namespace for this instance (09 §3.9, 10). |
| `remove` | mutates | `{ romId }` — unbinds every tail bound for it and deletes its KV record. The only way a device leaves for good. |

Nothing is bound, and nothing is addressable, until `store` is called. `discover` only ever reports — it never binds anything itself. This is deliberate: `label` and per-endpoint `enabled`/`scanFactor` have nowhere to live before a device has actually been looked at, so adoption is the one moment that config is set, not a side effect of a chip merely being present on the bus.

The KV record `store` writes, one per adopted ROM id, under the key `adopted.<ROM id>`:

```ts
interface AdoptedOnewireDevice {
  label?: string;
  endpoints?: Record<string /* attribute */, { enabled?: boolean; scanFactor?: number }>;
}
```

An attribute absent from `endpoints` takes its feature's own default — enabled unless the definition says `disabled: true` (§4), `scanFactor: 1`. `store` on an already-adopted `romId` merges into the existing record and re-binds accordingly — an endpoint newly disabled is unbound, one newly enabled is bound, `label` alone can be changed without touching `endpoints` at all.

A `romId` discovered whose family code matches no catalog entry appears in the candidate list as unresolved — visible, but not `store`-able until a definition exists for it (the `custom/` root, §4, is exactly how a third-party chip gets one).

An adopted device whose family code has no definition any more, because its custom file was deleted, is not bound after the restart. Its record stays, it is listed as unresolved, and `remove` works.

### 5.1. Arguments and answers

```ts
const Candidate = Values.struct({
  romId:      Values.string(),
  familyCode: Values.string(),
  present:    Values.bool(),                    // the last scan saw it; false only for an adopted device
  adopted:    Values.bool(),
  definition: Values.optional(Values.struct({   // absent: unresolved
    id:       Values.string(),
    name:     Values.string(),
    features: Values.array(Values.struct({ attribute: Values.string(), kind: Values.string(), enabled: Values.bool() })),
  })),                                          // enabled: as `store` left it, else the feature's default (§4)
});
const romId = (filter: { resolved?: true; adopted?: true }) =>
  Values.string({ label: 'Sensor', ref: { type: 'onewire.candidate', filter } });

discover: method('mutates', Values.array(Candidate)),
store:    method('mutates', Values.void, Values.struct({
  romId:     romId({ resolved: true }),
  label:     Values.optional(Values.string({ label: 'Label' })),
  endpoints: Values.optional(Values.record(Values.struct({
    enabled:    Values.optional(Values.bool()),
    scanFactor: Values.optional(Values.uint16({ min: 1 })),
  }))),
})),
remove:   method('mutates', Values.void, Values.struct({ romId: romId({ adopted: true }) })),
```

```
CALL OW1:discover → [
  { romId: '2867C6697351FF', familyCode: '28', present: true, adopted: false,
    definition: { id: 'onewire/dallas/ds18b20', name: 'Dallas DS18B20 digital thermometer',
                  features: [ { attribute: 'temperature', kind: 'sensor.temp', enabled: true } ] } },
  { romId: '3A1122334455FF', familyCode: '3A', present: true, adopted: false } ]      # unresolved
```

- **The candidate list** holds every device the last scan saw and every adopted one, so a device that left the bus can still be changed and removed.
- **To read it without a scan**, a client calls `$refs { type: 'onewire.candidate', filter? }` (09 §3.13). `resolved: true` leaves out the unresolved ones, `adopted: true` those not adopted.
- `store` and `remove` use the list and the record only, so they work while `owserver` is down.

| Call | Answer |
|---|---|
| `store` with a `romId` that is not in the list or is unresolved | `bad-payload`, from `checkRefs` (09 §3.13) |
| `remove` with a `romId` that is not adopted | the same |
| `store` with an attribute in `endpoints` that the chip does not have | `bad-payload` |
| `discover` while `owserver` does not answer | `unreachable`; the list stays as it was |

## 6. Binding

Per adopted device, per enabled feature: resolve `feature.kind` as a `device` plugin (04 §5.2, 09 §3.6) to a real `DeviceType`, then `bindDevice()` it under a tail derived from the ROM id and the feature's own `attribute` — `2649A3F1000000.VDD` alongside `2649A3F1000000.VAD`, `.vis`, and so on; a chip with one feature binds a bare `2867C6697351FF`. `unbindDevice()` on `remove` tears all of a device's tails down together.

**Groups** (09 §3.8): each adopted chip is a level-1 group, id its ROM id, labelled by its record's `label`, else `<chip family> · <ROM id>` — "Boiler room", "DS2438 · 2649A3F1000000". There is no level 2. `discover`, `store` and `remove` are in the `driver` group. A chip with one feature is a group of one device; the UI shows it as a plain row (34-03-01).

Because `owserver` already decoded the value, there is no per-chip driver code and no register-block walk to write, the way 12 §7 needs for Modbus. One generic handler covers every feature of every chip: `onGet` is `ctx.tx.readAttribute(romId, feature.attribute)`, full stop. An escape hatch mirroring 12 §8's `ModbusKindBinder` stays reserved for a chip that genuinely needs more than "read one named attribute" — neither shipped chip family does, since `owserver` already does the hard part for both.

## 7. Scan loop and caching

`scheduleRepeating` (07 §5.2), `overrunPolicy: 'skip'` — a stale reading next cycle is harmless, which is exactly the case that policy is for. Default interval 60 s, from `scan.intervalMs`.

**Auto-throttle.** The configured interval is a floor, not a guarantee: if the number of currently enabled endpoints across every adopted device would not fit inside it, the effective interval is lengthened to whatever it actually takes. This is logged once — a rate-limited warning naming the requested and effective interval, not one line per cycle — because a silently-slower scan than what an operator configured is exactly the kind of thing research/04's "name the failing dependency" lesson already asks for. No shared rate-limiter exists yet in 07 for this; the cooldown is this driver's own small piece of bookkeeping, not a reused mechanism.

**`scanFactor`** (§5) divides the cycle per endpoint, the same idea as a Modbus block's `frequency` divisor (research/03 §2): `scanFactor: 10` means that endpoint is actually read on every tenth tick, not every one — a way to deprioritize a rarely-changing or low-value reading without a second timer.

**The cache is the only thing a `GET` ever reads.** The scan loop is the only writer. Every reading carries `readAt`/`stale` the same way 12's scan cache already produces them; an event fires only when a value actually changes, never on a tick that reread the same number. This is the direct fix for the #101/#30 bug class: one adopted device going quiet updates only its own cache entries to `stale` and eventually `unreachable` — it never blocks, slows, or freezes anything else's read.

## 8. Failure modes

**`owserver` unreachable**, at `configure()` or discovered later: the driver reports `degraded`, with a one-line diagnostic naming the endpoint it couldn't reach — never a startup crash, and never a silent retry with nothing surfaced. Discovery and the scan loop both keep retrying in the background.

**An adopted device that stops answering** stays bound, and the driver marks it unreachable (09 §3.15). Every one of its enabled endpoints answers `unreachable`/`stale` (05 §8) — the same vocabulary every other driver already uses for "the wire didn't answer" — and it is re-probed on the normal schedule. Nothing about a quiet bus ever unbinds a device; only `remove` does that (§5). This is what makes "exposed by default" and "what a disappeared sensor reads as" — both open in the original memo — into ordinary, already-existing behavior rather than something bespoke.

## 9. Packaging

Covered by basics/01 §3.3: the chip definitions ship in `kapsle`; `autogen`, in `kapsle-unipi`, writes the second `autogen-*.yaml` file with the same `run.d`/`postinst` mechanics as 14 §9 already narrates for onboard. `kapsle-unipi` also ships the configuration of `owserver` (basics/01 §3.3.2).

## 10. Testing

Tier 1 (`design/basics/03-Testing.md`), against a `FakeOwserver` (§10.1) — no simulator, no hardware:

- Config parse: `source: autogen` with `transport:` is rejected (`unknown-field`); `source: manual` without `transport:` is rejected (`required`).
- Autogen file (§3), in a temp `configDir` (05 §13): its `host` and `port` reach the `owserver` factory; a missing file and one without `transport` reject `configure()`, naming the path, before the factory is called.
- Catalog index (§4): fixture plugins and a custom file build a correct `familyCode → id` index at `configure()`; a custom chip replaces one plugin, and two, with its family code; two plugins alone, and two custom chips, reject `configure()`, naming both; a missing `custom/onewire/` directory is no error; a file with an invalid name is skipped with a warning; a chip with a load issue rejects.
- Discovery: `discover()` against a fixture bus reports a known-family ROM id with its definition and features and an unresolved one without; a ROM id already adopted is reported as such, not as new, and with `present: false` after it left the bus. With `owserver` down it answers `unreachable` and `$refs` still lists the same devices.
- ROM ids (§5): `28.67C6697351FF` on the bus is `2867C6697351FF` in the answer, the tail, the group and the KV key, and `28.67C6697351FF` in `FakeOwserver.reads`.
- Refusals (§5.1): each `bad-payload` row of the table, with nothing bound and nothing stored; `store` and `remove` of an adopted device succeed with `owserver` down; `$refs` honours both filters.
- Adoption: `store` binds exactly the features left enabled by its `endpoints` (defaults from `disabled`, §4, when omitted); a later `store` on the same `romId` merges rather than replaces; `remove` unbinds every tail and deletes the KV record — a subsequent `discover` reports it as unadopted again, not as gone. An adopted device whose definition is gone after a restart is not bound, keeps its record and can be removed.
- Reachability, never fatal: a fixture ROM id whose `FakeOwserver` read fails answers `unreachable` on every enabled endpoint, stays listed, and recovers without a restart once the fixture read succeeds again — the #101 case, asserted with at least two adopted devices so the failing one is shown not to affect the other.
- Scan throttling: enough fixture-adopted endpoints to exceed the configured interval triggers the effective-interval warning exactly once per change of value, never once per tick.
- `scanFactor`: an endpoint with `scanFactor: 10` is read on the tenth tick and not before.
- One full round trip: `store` a fixture DS18B20-shaped ROM id → scan loop populates its cache → `GET` answers with `readAt`/`stale` → `remove` → the tail answers `unknown-address`.

### 10.1. Fakes

In `driver-onewire/testing` (`basics/03-Testing.md` §1.1.6). The driver reaches `owserver` through one small interface, so Tier 1 needs no socket; it takes it as `deps?: { owserver?: (t: { host: string; port: number }) => OwserverClient }`.

```ts
interface OwserverClient {
  dir(): Promise<readonly string[]>                                  // every ROM id on the bus: '28.67C6697351FF'
  read(romId: string, attribute: string): Promise<number | string>   // '28.67C6697351FF', 'temperature' — already decoded (§1)
  close(): void
}

class FakeOwserver implements OwserverClient {
  device(romId: string, attrs: Record<string, number | string>): this   // on the bus
  set(romId: string, attribute: string, value: number | string): void   // the world changes
  remove(romId: string): void                                           // off the bus; reads of it fail
  fail(romId: string, on = true): void                                  // reads of that device fail — the #101 case; the others answer
  down(on = true): void                                                 // `owserver` itself unreachable: `dir` and `read` reject
  readonly reads: readonly { romId: string; attribute: string }[]
}
```

It keeps what the test put on the bus and answers from it; a read of an attribute nobody set throws in the test. There is no simulator for 1-Wire, so it meets the real `owserver` in Tier 3 only, on a rig bus with known devices.
