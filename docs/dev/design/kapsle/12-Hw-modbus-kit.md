# 12 — Hw-modbus-kit

## 1. Scope

The shared binder 14 and 15 both call: turns a resolved definition ([38](38-Hardware-definitions.md)) into bound `driver-kit` devices, over this same package's own `ModbusTransport`, without either onboard or extension driver touching register arithmetic or `bindDevice` directly. It lives inside `packages/modbus-kit` — the `hw-modbus-kit` subpath of the `modbus-kit` package — not a separate npm package; §12 states what that costs and buys.

For the common case — every per-channel Unipi kind (`unipi.di`, `unipi.do`, `unipi.ro`, `unipi.led`, `unipi.ai`, `unipi.ao`) and every plain sensor kind (`sensor.temp`, `sensor.humidity`, …) — this file needs zero kind-specific code: a single schema-walking algorithm (§6) binds any `reading`/`channel`-shaped `DeviceType` from its own `ValueSchema` plus the YAML's own field addresses. The registry (§8) is for what that walk genuinely cannot do, and it's never about building a new `DeviceType` — every `DeviceType` this file ever binds against already exists and is independently resolvable (09 §3.6); a registered binder only ever supplies *how* to talk to one. A `kind` needs one when the walk has nothing to walk: `unipi.sectionWatchdog`'s `saveConfig`/`reset` are `method`-shaped, and a `CALL` isn't a value with an address, so the real `unipi.sectionWatchdog` `DeviceType` needs its own `bind()` (§8).

## 2. The kind↔`DeviceType` boundary

`hw-definitions` ([38](38-Hardware-definitions.md)) reads a file, checks it and computes addresses. It never resolves a `kind` string against a real `DeviceType` — it has no `ctx`. The caller hands it the types.

This file is where a `kind` string becomes a bound device. `resolveDefinition()` (§13) resolves every feature's `kind` to a real `DeviceType` via `resolveDeviceKind` (09 §3.6), and its binder when one exists — `ctx.plugins.has('modbus-binder', kind)` (§8, 04 §6.2). `bindDefinition()` then takes the handlers field by field: from the binder's `bind()` when it returns the field, else from the generic walk (§7) over the `ValueSchema` that `DeviceType` carries. A `kind` with no `device` plugin is an `hw.kind` issue of `resolveDefinition()` (38 §6), with or without a binder; it never reaches `bindDefinition()`. A plugin that is there but doesn't load rejects, as for any driver (09 §3.6).

## 3. The YAML↔schema contract

The file format, the keys of a feature and the choice of read and write address are [38 §3–§4](38-Hardware-definitions.md#3-the-file). Two rules belong to this file.

**A struct member named `polled` is never in the YAML.** It's a single reserved field, synthesized as a whole `{readAt: Date, stale: boolean}` unit by the scan cache (§7), for any register-backed `reading`-shaped endpoint bound through this file — every one of them, not a kind-by-kind choice, since every such reading is scan-cache-backed by construction. It is never legal on a `channel`'s `schema` or `setSchema`: `SET` always echoes exactly `TSet` (09 §3.1), and `readAt`/`stale` mean nothing on a value the caller just supplied. A `polled` member on a channel is a `bindDevice()`-time fatal, same tier as a duplicate tail (09 §3.6). §5 has the helper that makes this the default rather than something each kind re-derives by hand.

One consequence worth stating on its own: **there is no `perSection` attribute.** A register shared across every channel of a feature — a section-wide PWM prescaler/cycle, say — is never a sibling field of that per-channel feature. It's its own `kind`, bound with `count: 1` instead of `count: 4`. `unipi.pwmOpt` (§11) is the concrete, already-settled example:

```yaml
- kind: unipi.do
  count: 4
  mode:   { zero: bool, nonZero: pwm }                            # no mode register: the duty tells it (38 §4)
  value:  { coil: { addr: 0 }, holdingReg: { addr: 1, encoding: bool, bitOffset: 0 } }
  pwm:
    value: { holdingReg: { addr: 16, encoding: uint16 } }        # duty only — per-channel, stays on unipi.do

- kind: unipi.pwmOpt
  count: 1                                                        # one per section — an ordinary count, not a new attribute
  prescaler: { holdingReg: { addr: 1017, encoding: uint16 } }
  cycle:     { holdingReg: { addr: 1018, encoding: uint16 } }
```
`DOValue`'s `pwm` variant is correspondingly just `struct({ value: Values.uint16() })` — no `prescaler`/`cycle` inside it at all.

## 4. Tails and labels

Every device a definition binds gets one tail:

```
<unit>.<kind>.<nn>      one per channel, every kind — <nn> even when count: 1
<unit>.typeInfo         one per unit, from config (§11.4)
```

```
PLC:2.unipi.ro.01        label "RO2.1"     # Patron M527, section 2
PLC:2.unipi.pwmOpt.01                      # unit-level kind, still indexed
EXT:7.sensor.temp.01                       # IAQ, count: 1
EXT:7.typeInfo
```

- `<unit>` — the unit id `bindDefinition()` is called with (§13): the section on onboard (14), the Modbus address on a Modbus I/O line (15). Two units never collide.
- `<kind>` — the feature's YAML `kind`, verbatim, dots included. Every kind in a definition contains a dot (`<namespace>.<name>`), checked at load by `hw-definitions`. A segment after `<unit>.` without a dot is reserved for driver-level devices — today only `typeInfo` — so it never clashes with a kind.
- `<nn>` — 1-based, at least two digits. Counted per kind across all features of that kind in one definition, in YAML order. Address strides and `options[].channels` still count within their own feature.

  ```yaml
  - kind: unipi.di      # → 2.unipi.di.01 … 2.unipi.di.04
    count: 4
  - kind: unipi.di      # → 2.unipi.di.05, 2.unipi.di.06
    count: 2
  ```

A feature may give its channels a **label** — the name printed on the hardware — as a template or a list, never both:

```yaml
- kind: unipi.ro
  count: 5
  label: "RO{unit}.{n}"          # {unit}; {n} = <nn> without padding
- kind: unipi.ai
  count: 2
  labels: ["AI2.1", "AI2.2"]     # length must equal count
```

`bindDefinition()` renders it per channel into `BindOptions.label` (09 §3.6). Consumers see it in introspection only (09 §4), never as an endpoint. A feature without one binds without a label. `{unit}` is what keeps one section-local board file valid in any slot (research/13 §2.3).

Consumers find a unit's devices by the `<unit>.` prefix and the `kind` from introspection, never by parsing the tail (15 §4).

**Groups** (09 §3.8). `bindDefinition()` makes the unit a level-1 group, labelled by the driver (14 §8, 15 §4), and a definition's own groups level-2 groups inside it:

```yaml
groups:                                   # top level of a definition — optional
  - { id: di, label: { en: Digital inputs, cs: Digitální vstupy } }
  - { id: ro, label: { en: Relay outputs,  cs: Reléové výstupy } }
features:
  - { kind: unipi.di, count: 4, group: di, label: "DI{unit}.{n}" }
  - { kind: unipi.ro, count: 5, group: ro, label: "RO{unit}.{n}" }
  - { kind: unipi.pwmOpt, count: 1 }      # no group → directly in the unit
```

```
group '2'      Unit 2 · xS51                 ← the driver's unit label
group '2/ro'   Relay outputs   parent '2'    ← <unit>/<id>, so two units never share a group
2.unipi.ro.01  group '2/ro'
2.typeInfo     group '2', order first
```

- A definition's group ids are its own; `bindDefinition()` prefixes them with the unit. The groups keep the definition's order.
- A feature's `group` must name a group the definition declares — checked at load by `hw-definitions`, like a kind without a dot.
- A definition without `groups:` binds every device directly in its unit.
- The unit's group is defined by `bindTypeInfo()`, so it exists before the handshake; `BoundDefinition.unbind()` removes the definition's level-2 groups and leaves the unit's, where `typeInfo` stays.

## 5. `polled()` — the reading helper

`polled()` is a `device` builder of `module-sdk` (09 §3.3), so a device type of any package can use it.

Every register-backed `reading`-shaped kind in the catalogue (§11) is built with this, never a bare `reading()` call — that's what makes §3's `polled` rule a fact about this file rather than a convention someone has to remember per field. `unipi.di`'s `@` field: `polled({ value: Values.bool(), counter: Values.uint32() }, { subscribe: true })`, decoding to `{ value: true, counter: 42, polled: { readAt: ..., stale: false } }`.

A driver not built on this file's scan cache — an event-native one, per 08 §4 — has no reason to use `polled()`; its types use a plain `reading()`, and 08 §2's "the driver's own discretion" framing is exactly for that case. Inside `hw-modbus-kit`, there is no discretion: every register-backed reading is scan-cache-backed, so it uses `polled()`. The one reading with no register, `modbus-kit.typeInfo` (§11.4), is a plain `reading()`.

## 6. Wire value → Device value: four stages

Same pipeline on the way in (`GET`) and the way out (`SET`), and it's what every leaf of §7's `decodeValue`/`encodeValue` actually does, spelled out once here rather than hand-waved as "decodeWord + scale":

```
Modbus wire (number[] | bool[] | bool | number)
  → YAML `encoding`   (word order, bit position, signedness, width)      → number | bigint | bool
  → YAML `scale`      (composes with the schema's own Semantics.scaler, never replaces it)
  → Device `Codec<T>` (validate() + its own declared Semantics.scaler)   → T
```

**Stages 1 → 3, `encoding` and `scale`.** Owned by `hw-definitions`: `decode` and `encode` ([38 §5](38-Hardware-definitions.md#5-loader)), with the encodings, the scale rules and the match against the schema type in 38 §3.4–§3.5.

`scale` and the schema's own `Semantics.scaler` (06 §2) are not alternatives — they compose. The YAML author sets `scale` accounting for whatever `scaler` the field's own `schema` already declares, so the total conversion factor is deliberate, not an accidental double-scale. There is no mechanical check for "the right total factor" — only review.

**Stage 3 → 4, the Device `Codec<T>`.** Whatever `hw-definitions` produced is what the registered `Codec<T>` treats as its own wire value — `validate()`, then its own `decode()`, including its own `scaler` if one is declared.

## 7. The generic bind algorithm

The walk follows the resolved tree (38 §5) beside the schema. All address arithmetic is already done.

```ts
// @kapsle/modbus-kit — hw-modbus-kit
function decodeValue(schema: ValueSchema, node: ResolvedNode, ctx: WireBindCtx): unknown {
  switch (node.type) {
    case 'value':
      return ctx.cache.get(node.read);                        // §6's stages 1–3, then the Codec (stage 4) is applied by the caller
    case 'struct':
      return Object.fromEntries(Object.entries(schema.fields).map(([k, sub]) =>
        k === 'polled'
          ? [k, polledOf(node, ctx)]                          // from the blocks the struct reads — "`polled` of a reading" below
          : [k, decodeValue(sub, node.members[k], ctx)]));
    case 'union': {
      const code = ctx.cache.get(node.tag.read);
      const opt = node.options.find((o) => o.code === code);
      if (opt === undefined) throw new SourceUnreachable(`no option for mode code ${code}`);   // no value yet, or a code without an option — §9
      const members = { type: 'struct', members: node.variants[opt.variant] } as const;
      return { [schema.tag]: opt.variant, ...decodeValue(schema.variants[opt.variant], members, ctx) };
    }
    case 'fixed': {                                           // a union without a mode register (38 §4)
      const members = { type: 'struct', members: node.members } as const;
      return { [schema.tag]: node.variant, ...decodeValue(schema.variants[node.variant], members, ctx) };
    }
    case 'derived': {                                         // a union whose mode follows a value (38 §4)
      const [source] = Object.values(node.variants[node.nonZero]);
      const number = ctx.cache.get(source.read);
      if (number === undefined) throw new SourceUnreachable('not read yet');
      const variant = number === 0 ? node.zero : node.nonZero;
      const members = { type: 'struct', members: node.variants[variant] } as const;
      return { [schema.tag]: variant, ...decodeValue(schema.variants[variant], members, ctx) };
    }
    case 'method': throw new Error('a method has no value');  // bound by a binder only (§8)
  }
}

function encodeValue(schema: ValueSchema, node: ResolvedNode, value: unknown, ctx: WireBindCtx): Promise<void> {
  // mirrors decodeValue, collecting { address, value } writes bottom-up rather than reading them, then:
  //  - every leaf writes through its `write` address — a coil when the definition has one (38 §4);
  //    `writeSingleCoil` (FC5) is atomic per bit; a bool in a register without a coil writes with
  //    `updateRegister` (11 §4), mask `1 << bitOffset`;
  //  - registers of one struct that are next to each other batch into one writeMultipleRegisters;
  //  - writes are ordered value first, then mode; a register that two modes share goes through 0; a derived mode has its own order — "Order of the writes" below;
  //    on a failed write no further write is sent, the cache is not patched and `onSet` throws — the table below;
  //  - addresses and counts are checked against the Modbus limits (unit 0–255, ≤ 125 registers, ≤ 2000 coils per read; ≤ 123 / 1968 per write) before the wire;
  //  - a mismatched mode write (schema.tag's value naming a variant this channel's options
  //    exclude, or one a `fixed` or `derived` node does not have) throws RejectedPayload (09 §3.6) before
  //    any write reaches the wire.
}
```

**Order of the writes.** The value goes first, then the mode: a failure in between leaves the channel in its old mode, with a new value that is not used yet. That does not hold when the mode changes and the old mode uses the same register: the old mode would drive the output with the new number. Such a register is set to 0 first, and gets its value after the mode:

```text
unipi.ao of section 1: 3000 is V or mA, as the mode register 1019 says; the output is at 2 V

SET { mode: 'current20', value: 8 }    3000 = 0  → 1019 = 1 → 3000 = 8      never 8 V on the terminal
SET { mode: 'current20', value: 9 }    3000 = 9  → 1019 = 1                 same mode
```

- The `SET`s of one endpoint run one at a time, in the order they came: the first write of the next one waits until the one before has ended. The line mutex (11 §2) holds a single request, so without this the writes of two `SET`s could mix.
- The old mode is the one in the cache when the `SET` starts to write. When it is not known, the register goes through 0 if any other option of the channel uses it. Not known is: not read yet, a code without an option, or a `SET` of this endpoint answered `timeout` and neither a scan of the mode's block nor a `SET` has succeeded since. A `GET` still answers from the cache.
- When the mode write after the 0 fails, the output stays at 0.
- A mode that something else changed after the last scan is not noticed.

```text
the output is in current20
SET { mode: 'voltage10', value: 5 }    3000 = 0 → 1019 = 0 → 3000 = 5 fails     timeout; the cache still says current20
SET { mode: 'current20', value: 8 }    3000 = 0 → 1019 = 1 → 3000 = 8           not known, so through 0
```

**A derived mode** (38 §4) has no register to write. Each variant drives the output through a register of its own, so the old way is switched off (`false` or 0) before the new one is set, in two requests:

```text
unipi.do.01: coil 0, and the duty in 16

bool → pwm 2400      coil 0 = 0 → 16 = 2400
pwm → bool true      16 = 0 → coil 0 = 1
same mode            only its own register
mode not known       as a change of the mode
```

- When the mode changes and the second write fails, the output is off, or already in its new state when that write timed out. When the mode was not known, it can also go on as before.
- The mode is not known in the same cases as above; its block is the one of the number that decides it. It is also not known while the cache does not have the register of the other variant as off:

  ```text
  another master left coil 0 on and 16 at 2400       GET: { mode: 'pwm', value: 2400 }
  SET { mode: 'pwm', value: 0 }                      coil 0 = 0 → 16 = 0      with 16 = 0 alone, coil 0 would stay on
  ```

- A successful `SET` patches every register it wrote.
- `SET { mode: 'pwm', value: 0 }` reads back as `{ mode: 'bool', value: false }`: the output is off in both.

**A failed write** (11 §5) ends the `SET` with one of the errors of 09 §3.6. The first row that fits:

| The write | `onSet` throws | `SET` answers |
|---|---|---|
| fails in any way after an earlier write of the same `SET` succeeded | `SourceTimeout` | `timeout`: a part was applied |
| `timeout`, or the exception `gateway-target-device-failed-to-respond` or `acknowledge` | `SourceTimeout` | `timeout`: it may have been applied |
| `unreachable`, or the exception `gateway-path-unavailable` | `SourceUnreachable` | `unreachable`: it was not sent |
| any other Modbus exception | `RejectedPayload` | `bad-payload`: the device refused it |

`detail` names the exception. It is never a `domain-error`: a `DeviceType` does not know which bus it is bound on, so it cannot declare Modbus kinds.

```ts
// SET PLC:2.unipi.ro.01 true
// writeSingleCoil → timeout                             → timeout
// writeSingleCoil → domain-error, 'slave-device-busy'   → bad-payload, detail 'slave-device-busy'
```

**`polled` of a reading.** The registers of one reading can be in several blocks. `polledOf` takes the `blockId` of every address the value is read from now: of a union, the mode and the members of the current variant only.

- `stale` is true when any of these blocks is stale (§9).
- `readAt` is the one of the first address, in the order of the schema. A union gives its members before its mode, so `readAt` is the mode's only when the variant has no value.

```text
unipi.ai, M527 section 2: value at 6, mode at 1019, two blocks
the block of the value fails           → stale: true,  readAt stays at the last good read of the value
the block of the mode fails            → stale: true,  readAt goes on with the value
mode 'off', the block of 6 fails       → stale: false, readAt of the mode: 6 is not read

unipi.di: value in a fast block, counter in a slow one
the input changes                      → readAt of `value`; 21-03 §3 times a press by it
the block of the counter fails         → stale: true,  readAt goes on with `value`
```

A worked trace against §3's `unipi.do` feature, `onSet({ mode: 'pwm', value: 4000 })`: the output is in `bool`, so `encodeValue` writes `false` to coil 0+`channelIndex` first, then 4000 to register 16+`channelIndex` (`pwm.value`). Against `unipi.ao`'s feature from the same board, `onSet({ mode: 'current20', value: 8 })` on AO1: the `current20` option lists `channels: [3, 4]`, so it is not among channel 1's options, and `encodeValue` throws `RejectedPayload` before either register write.

## 8. The escape hatch — `ModbusKindBinder`

```ts
// @kapsle/modbus-kit — hw-modbus-kit
interface ModbusKindBinder<F extends Record<string, EndpointType | OptionalEndpointType> = any> {
  readonly kind: string;          // matches ResolvedFeature.kind — and the plugin's id (04 §5.1)
  readonly meta?: PluginMeta;     // absent ⇒ the kind is the label
  bind(ctx: WireBindCtx, feature: ResolvedFeature, deviceType: DeviceType<F>): { [K in keyof F]?: BindHandlers<any, any, any> };
}
```

A binder never builds a `DeviceType` — the type `kind` names already exists, is independently resolvable (09 §3.6), and is resolved before `bind()` runs; a binder only supplies *how* to talk to it over the wire. It is for a kind the generic walk can't handle. `unipi.sectionWatchdog` is the example: its `saveConfig`/`reset` fields are `method`-shaped, and a `CALL` isn't a value with an address, so there's nothing for §7's schema-walker to walk.

```ts
// @kapsle/unipi — modbus-kit is a type-only import (`import type`)
async function forceCoil(ctx: WireBindCtx, address: number, { deadline }: Request): Promise<CallOutcome<void>> {
  return ctx.outcomeOf(await ctx.tx.writeSingleCoil({ unitId: ctx.unitId, address, value: true, deadline }));
}

const sectionWatchdogBinder: Plugin<ModbusKindBinder<SectionWatchdogFields>> = () => ({
  kind: 'unipi.sectionWatchdog',
  bind: (ctx, feature, deviceType) => ({
    saveConfig: { onCall: (_args, req) => forceCoil(ctx, feature.channels[0].fields.saveConfig.write.addr, req) },
    reset:      { onCall: (_args, req) => forceCoil(ctx, feature.channels[0].fields.reset.write.addr, req) },
  }),
});
export default sectionWatchdogBinder;
```

`bind()` returns only the fields the walk can't serve. `bindDefinition()` adds the generic handlers (§7) for every other `reading` and `channel` the feature gives an address, so these read the cache and fail a `SET` like those of any kind:

```text
unipi.sectionWatchdog
saveConfig, reset                     → the binder
enabled, rebootDetected, timeoutMs    → the generic walk
```

- A field is never shared: when the binder returns it, all its handlers are the binder's.
- A `method` the binder does not return has no handler. `bindDevice()` refuses the device, unless the field is `optional()` (09 §3.6).

**A failed `CALL`** answers like a failed `SET`, by the table of §7. `ctx.outcomeOf()` turns the outcome of a write into the answer of the method:

```ts
// CALL PLC:2.unipi.sectionWatchdog.01.saveConfig
// writeSingleCoil → timeout                                   → timeout
// writeSingleCoil → domain-error, 'gateway-path-unavailable'  → unreachable
// writeSingleCoil → domain-error, 'slave-device-busy'         → bad-payload, detail 'slave-device-busy'
```

- It resolves `timeout` and `unreachable`, and throws `RejectedPayload` when the device refused. A binder has no kit to take that class from.
- It sees one write. A method of several writes resolves `timeout` itself when one fails after an earlier one succeeded.

`SectionWatchdogDevice` is a `device` plugin like any other; `hw-modbus-kit` gets it by kind (09 §3.6). A binder is a factory (04 §5.1a) and needs no kit.

A binder is a `modbus-binder` plugin (04 §5.2), its id the device kind it binds. `unipi.sectionWatchdog`'s binder is in `@kapsle/unipi`'s manifest; a third party's is in its own package:

```json
// @acme/kapsle-wm3f — package.json
"kapsle": {
  "manifest": 2,
  "namespaces": ["acme"],
  "contributes": [
    { "kind": "device",        "id": "acme.wm-relay", "path": "./dist/index.js", "export": "WmRelay" },
    { "kind": "modbus-binder", "id": "acme.wm-relay", "path": "./dist/index.js", "export": "wmRelayBinder" }
  ]
}
```

`device` and `modbus-binder` are separate kinds, so the two `acme.wm-relay` entries never collide: one is the type, the other how to talk to it. `bindDefinition()` uses a binder when one exists under the feature's `kind`; `resolveDefinition()` resolves it, once per process (04 §6.2).

`modbus-kit` defines the kind:

```ts
// @kapsle/modbus-kit — hw-modbus-kit; duck-typed, 04 §5.1
function isModbusKindBinder(mod: unknown, id: string): ModbusKindBinder {
  if (typeof mod !== 'object' || mod === null
      || typeof (mod as ModbusKindBinder).kind !== 'string'
      || typeof (mod as ModbusKindBinder).bind !== 'function') {
    throw new Error(`modbus-binder "${id}": not a valid ModbusKindBinder`);
  }
  if ((mod as ModbusKindBinder).kind !== id) {
    throw new Error(`modbus-binder "${id}": exported .kind is "${(mod as ModbusKindBinder).kind}"`);
  }
  return mod as ModbusKindBinder;
}
const binderKind: KindDefinition<ModbusKindBinder> = {
  kind: 'modbus-binder', meta: { label: 'Modbus binder' },
  guard: isModbusKindBinder,
  metaOf: b => b.meta ?? { label: b.kind },
};
```

Every other built-in kind (§11) resolves through the generic walk alone, no binder at all.

## 9. Scan cache and block-scan loop

Owned entirely by this file. `driver-kit` does not provide a generic scan/staleness primitive — see the note on `packages/driver-kit/README.md` and 09 §2, both amended alongside this file — so nothing here is layered on a lower-level helper; it's plain scheduling against this package's own `ModbusTransport`.

```ts
// @kapsle/modbus-kit — hw-modbus-kit
interface ScanCache {
  get(addr: ResolvedAddress): number | boolean | undefined;        // §6's stages 1–3 applied; undefined until the block's first successful scan — the caller answers `unreachable`
  polledStatus(blockId: string): { readAt: Date; stale: boolean };  // of one block; §7 makes the `polled` of a reading from it
  patch(addr: ResolvedAddress, value: number | boolean): void;     // a successful SET updates the cache at once; the next scan confirms it
}

class DefaultScanCache implements ScanCache {
  private blocks = new Map<string, { words: readonly number[] | readonly boolean[]; readAt: Date; failed: boolean }>();
  constructor(private defBlocks: readonly ResolvedBlock[], private calendar: CalendarClock) {}   // 07 §4.1.1 — `readAt` is a calendar time; staleness never reads a clock

  /** Stores the snapshot; returns true when any word differs from the previous one. */
  updateFromScan(block: ResolvedBlock, raw: readonly number[] | readonly boolean[]): boolean {
    const prev = this.blocks.get(block.id);
    this.blocks.set(block.id, { words: raw, readAt: this.calendar.now(), failed: false });
    return !prev || prev.failed || !sameWords(prev.words, raw);
  }
  markScanFailed(blockId: string): boolean {            // true when this flips the block from fresh to stale
    const b = this.blocks.get(blockId);
    if (!b) return false;
    const was = b.failed; b.failed = true;              // prior snapshot and its readAt stay exactly as they were
    return !was;
  }
  get(addr: ResolvedAddress): number | boolean | undefined { /* locate the owning block; undefined when none has succeeded — §6's stages 1–3 */ }
  patch(addr: ResolvedAddress, value: number | boolean): void { /* overwrite the word in the owning block's snapshot */ }
  polledStatus(blockId: string): { readAt: Date; stale: boolean } {
    const b = this.blocks.get(blockId);
    return { readAt: b ? b.readAt : new Date(0), stale: !b || b.failed };
  }
}

function startScanLoop(
  tx: ModbusTransport, unitId: number, blocks: readonly ResolvedBlock[], cache: DefaultScanCache,
  rates: RateTable, clock: Clock, onChange: (block: ResolvedBlock) => void,   // onChange: internal — the kit emits what changed on the block, see Events below
): () => void {
  const tasks = blocks.map((b, i) => scheduleRepeating(clock, rates[b.rate], 'skip', async () => {   // 'skip': a slow line never piles scans up in the line mutex (13)
    const raw = await readBlock(tx, unitId, b);       // by b.type: coil → readCoils, discreteInput → readDiscreteInputs, holdingReg → readHoldingRegisters, inputReg → readInputRegisters
    const changed = raw.ok ? cache.updateFromScan(b, raw.result) : cache.markScanFailed(b.id);
    if (changed) onChange(b);                         // a changed word, or fresh↔stale; an unchanged scan is silent
    // the prior snapshot is never discarded on failure — only marked stale. Nothing is ever thrown out of
    // the scheduler itself, matching 05 §8's "never fails silently into a wrong value" extended to a
    // background loop that has no caller to answer directly.
  }));
  return () => tasks.forEach(t => t.stop());
}
```

**Events.** The kit emits the values; the owning driver has no part in it. After a scan, a failed scan or a `SET` changed a block in the cache, the kit `emit`s (09 §3.6) each subscribeable field that reads from this block and whose value is not the same as before:

```text
2.unipi.ro.01 … 04 (channels) on one block, 2.unipi.di.01 … 04 (readings) on another
a scan changes the bit of ro.01        → event of ro.01 only
a scan returns the same words          → no event
SET 2.unipi.ro.01                      → event of ro.01 at once; the next scan reads the same, no event
a scan of the di block fails           → events of di.01 … 04: `polled.stale` is now true; none when the next scan fails too
a scan of the ro block fails           → no event: a channel has no `polled`
```

- The value is what a `GET` of the field answers, also when a binder's `onGet` (§8) gives it. A field without a value sends no event; its first value is a change.
- A new `polled.readAt` alone is not a change; otherwise every scan would send every reading.
- A `SET` of several writes emits after the last one, never a half-written value. A failed `SET` does not patch the cache, so it emits nothing.
- A device that becomes reachable again also sends its current values (09 §3.15).

Block `i` of `n` starts `i × (shortest rate ÷ n)` after the loop starts, so the blocks of a unit do not all hit the line in one burst.

**Before the first scan** a `get` has no value: `ScanCache.get` returns `undefined` and the endpoint answers `unreachable` (09 §3.4), never a made-up `0`. After a successful `SET` the cache is patched, so a read right after a write shows the new state without waiting for the next scan.

**Reachability** (09 §3.15). `bindDefinition()` marks every device it binds unreachable; the unit's first successful read after `markReady()` marks them reachable. After each block the scan loop reads `tx.health(unitId)` (11): `offline` ⇒ the unit's devices are unreachable, until the next successful read. Each change goes out before the events of that block. `typeInfo` is never listed.

**A mode code without an option.** A mode register can hold a code that is not among the options of its channel, for example after another Modbus master wrote it. The device then has no value, and is unreachable like one with a malformed source (17 §2), also while its unit answers:

```text
options of 1.unipi.ao.01: 0 → voltage10, 1 → current20
a scan reads 7                        → GET: unreachable · $unreachable: ['1.unipi.ao.01'] · no event of its value · one warning
SET { mode: 'voltage10', value: 5 }   → written as §7 says · $unreachable: []
```

It is reachable again once the register holds the code of an option, from a scan or a `SET`. The warning is logged when the device enters this state, not at every scan.

`stale` of a block is deliberately **not** "older than N seconds" — it's "the most recent scan attempt for this block failed, or none has ever succeeded." A block that scans successfully once and is then never touched again (a driver bug, say) reports `stale: false` forever; that's a gap to know about, not one this file closes.

## 10. Handshake

```ts
// @kapsle/modbus-kit — hw-modbus-kit
interface HandshakeResult {
  ok: boolean;
  reason?: 'unreachable' | 'timeout' | 'hardware-id-mismatch' | 'census-mismatch' | 'firmware-below-floor';
  detail?: string;
}

type HandshakeFn = (tx: ModbusTransport, unitId: number, def: UnresolvedDefinition) => Promise<HandshakeResult>;

interface ModbusHandshake {        // a modbus-handshake plugin — 04 §5.2
  readonly name: string;           // the plugin's id, as a definition's `handshake:` names it
  readonly meta?: PluginMeta;      // absent ⇒ the name is the label
  readonly run: HandshakeFn;
}
```

`handshake(unitId, def)` (§13) looks up `def.handshake` — a name or `none`, required in every Modbus definition (38 §3.1) — and dispatches to the `modbus-handshake` plugin of that name. The caller-facing contract, `handshake(unitId, def): Promise<HandshakeResult>`, doesn't change regardless of which handshake actually runs: `14`/`15` call it once per attempt, per unit. A non-`ok` result is "refusal to run, not a warning" — never downgraded to a log line — and the unit keeps its devices registered, answering `unreachable`. The owning driver retries every 5 s until the handshake succeeds, then calls `markReady()`; the kit makes one attempt and owns no retry loop. `bindDefinition()` runs before the handshake, so introspection lists the unit's devices at once.

**`unipi.handshake`** is a plugin in `@kapsle/unipi`'s manifest. It checks firmware against `identifies.minFirmware`, then identity — `hardwareId` where known, `census` otherwise — against a live unit, reading the identification block (holding 1000–1009) directly, through raw transport calls, before the unit's scan loop starts. Once `bindDefinition()` runs, `unipi.info` (§11) exposes the same registers to ordinary clients through the generic scan-cache path — two different read paths over the same physical registers, never in conflict, since a handshake never runs again once it has succeeded.

**`handshake: none`** short-circuits to `{ok: true}` before any wire call at all — no firmware check, no identity check, neither partially. For a device with no identity block — the IAQ sensor, or a bring-your-own device (15 §8) — this is the honest choice over pretending census-checking degrades gracefully; a definition that wants partial checking names its own handshake plugin instead, which does exactly as much as it chooses to.

**A third-party handshake** is a `modbus-handshake` plugin in its own package, `id` its name — `acme.wm-handshake`, say — resolved through `resolveHandshake(name)` (§13). Like a binder, it is a factory and needs no kit (04 §5.1a). A name that is no plugin is fatal before any wire traffic, the same tier as an unresolvable `kind` (§2). `modbus-kit` defines the kind; its guard checks `name` equals the id and `run` is a function, and `metaOf` falls back to `{ label: name }` (04 §5.1).

## 11. The built-in kind catalogue

All `unipi.`-prefixed, except §11.3's `sensor.*` (09 §3.14) and §11.5's third-party kinds. Every `reading`-shaped field below except §11.4's is built with `polled()` (§5) even where the table just says "reading" for brevity — the `polled` member is implied, never re-listed per field. A device with no `@` is a sibling-only bundle (09 §3.4 permits this — 11's own `MODBUS_RAW` is the existing example) — there is no single primary signal to root the tail on.

### 11.1 Per-channel I/O

| Kind | Fields | Notes |
|---|---|---|
| `unipi.di` | `@`: reading `{value: bool, counter: uint32}`, subscribe · `debounce`: channel\<uint16, ms\> · `directSwitch`: optional channel `{enable: bool, polarity: bool, toggle: bool}` | |
| `unipi.do` | `@`: channel, union `mode ∈ {bool: {value: bool}, pwm: {value: uint16}}`, subscribe | duty only; `prescaler`/`cycle` live on `unipi.pwmOpt`; the mode follows the duty (38 §4) and is written as §7 says |
| `unipi.ro` | `@`: channel\<bool\>, subscribe | |
| `unipi.led` | `@`: channel\<bool\>, subscribe | covers ULED, including Edge's unit-0 instance |
| `unipi.ai` | `@`: reading `{value: union('mode', {off, voltage10, voltage2_5, current20, resistance3w, resistance2w})}`, subscribe · `inputMode`: channel, union `mode` of the same names without values | per-option `channels` restriction (Edge); `conversionTime` hint on a resistance option |
| `unipi.ao` | `@`: channel, union `mode ∈ {voltage10, voltage2_5, current20, resistance}`, subscribe | section-1 AOR (resistance-measure) is just the `resistance` option — no separate kind; an AO without a mode register has a `fixed` mode (38 §4) |

Analog values are `float32` in V, mA and Ω, whatever the register holds; `scale` converts a raw count (38 §3.5). The limits are advisory (06 §5.1).

```ts
const volts = (max: number) => Values.struct({ value: Values.float32({ unit: 'V', min: 0, max }) });
const milliamps = Values.struct({ value: Values.float32({ unit: 'mA', min: 0, max: 20 }) });
const ohms = (max: number) => Values.struct({ value: Values.float32({ unit: 'Ω', min: 0, max }) });
const none = Values.struct({});

// unipi.ai
'@': polled({
  value: Values.union('mode', {
    off: none,
    voltage10: volts(10), voltage2_5: volts(2.5), current20: milliamps,
    resistance3w: ohms(2_000), resistance2w: ohms(100_000),
  }),
}, { subscribe: true }),
inputMode: channel(Values.union('mode', {
  off: none,
  voltage10: none, voltage2_5: none, current20: none,
  resistance3w: none, resistance2w: none,
}))

// unipi.ao
const driven = { voltage10: volts(10), voltage2_5: volts(2.5), current20: milliamps };
'@': channel(Values.union('mode', { ...driven, resistance: ohms(2_000) }), {
  subscribe: true,
  set: Values.union('mode', { ...driven, resistance: none }),
})
```

```text
GET PLC:2.unipi.ai.01                                → { value: { mode: 'voltage10', value: 3.2 }, polled: { … } }
GET PLC:2.unipi.ai.02                                → { value: { mode: 'off' }, polled: { … } }
SET PLC:2.unipi.ai.02.inputMode { mode: 'resistance2w' }
SET PLC:1.unipi.ao.01 { mode: 'current20', value: 8 }
SET PLC:1.unipi.ao.01 { mode: 'resistance' }         only switches the mode: a measured value cannot be set
GET PLC:1.unipi.ao.01                                → { mode: 'resistance', value: 1098.4 }
```

After a switch of the mode, a measured value is the number of the last scan until the next scan reads it again: an input at 3.2 V set to `resistance2w` first answers 3.2 Ω.

**`inputMode`** sets the mode of an input, because `@` is a `reading` and has no `SET`. It is a setting beside the reading, like `debounce` of `unipi.di`. Both fields use one mode register, so a definition writes it twice:

```yaml
- kind: unipi.ai                      # Patron M527, section 2
  count: 4
  value:
    mode: &mode
      holdingReg: { addr: 1019, encoding: uint16 }
      options: [{ code: 0, variant: off }, { code: 1, variant: voltage10 }]     # and the other modes
    value: { holdingReg: { addr: 6, encoding: float32 } }
  inputMode: { mode: *mode }
```

- The generic walk serves it (§7). A `SET` writes the mode register only, and `@` sends its event at once (§9).
- It has no `subscribe`: `@` carries the mode.
- An input without a mode register has the same `fixed` mode in both fields (38 §4).

### 11.2 Section-wide, `count: 1`

| Kind | Fields | Registers |
|---|---|---|
| `unipi.sectionWatchdog` | `enabled`: channel\<bool\> · `rebootDetected`: reading\<bool\>, subscribe · `timeoutMs`: channel\<uint16\> · `saveConfig`: method (mutates, void, via §8) · `reset`: method (mutates, void, via §8) | holding 0 bit0/bit1, holding 1008, coil 1003, coil 1002 |
| `unipi.pwmOpt` | `prescaler`: channel\<uint16\> · `cycle`: channel\<uint16\> | holding 1017/1018 |
| `unipi.info` | `firmwareVersion`/`firmwareId`/`hardwareId`: reading\<uint16\> · `serial`: reading\<uint32\> · `vref`: reading\<uint16\> | holding 1000/1003/1004/1005-6/1009 — diagnostic; never re-checked after `handshake()` (§10) |
| `unipi.storage` | `eraseCyclesPct`/`goodBlocksPct`: reading\<uint16\> · `powerCycles`: optional reading\<uint16\> · `vendor1`/`vendor2`/`vendor3`: optional reading\<uint16\> | holding 4000–4005 of section 1, one per controller; absent on Unipi 1.1 |
| `unipi.lteConn` | `mode`/`networkType`: reading\<uint16\>, raw — enum undocumented anywhere in the corpus, including the LTE-capable Edge model · `rssiDbm`: reading\<int16\> · `signalQuality`: reading\<uint16\> | holding 4200–4203, Edge unit-0 only |

**`unipi.storage`** belongs to the definition of a section-1 board, when the vendor map lists the registers. `unipitcp` serves them at unit 1 as at unit 0, so no unit-0 definition is needed.

```yaml
# a section-1 board of a Patron: its map lists 4000 and 4001 only
blocks:
  - { id: storage, type: holdingReg, start: 4000, count: 2, rate: slow }
features:
  - kind: unipi.storage
    count: 1
    eraseCyclesPct: { value: { holdingReg: { addr: 4000, encoding: uint16 } } }
    goodBlocksPct:  { value: { holdingReg: { addr: 4001, encoding: uint16 } } }
```

An optional field whose register is not in the map is left out, and the block does not cover that register: one unknown address fails the read of the whole block.

### 11.3 Sensor / accessory — single-`@`, no siblings unless noted

| Kind | Fields | Used by |
|---|---|---|
| `sensor.temp` | 09 §3.14 | IAQ (bare) and xG18 (`valid` + `intervalS` bound, 8 instances) — one shared kind; the `int16×0.01` vs `float32` wire difference is a §6 `encoding`/`scale` concern, not a schema concern |
| `sensor.humidity` / `sensor.dewPoint` / `sensor.absHumidity` / `sensor.co2` / `sensor.vocIndex` / `sensor.vocAccuracy` / `sensor.vocCo2Eq` / `sensor.lux` / `sensor.pressure` | 09 §3.14 | IAQ only. `co2` bound only on the `THC` variants; every other one, VOC included, on all four (research/matter/04 §8a.2) |
| `unipi.uptime` | `@`: reading\<float32\>, subscribe | IAQ only |
| `unipi.ledLevel` | `@`: channel\<uint16, 1–100%\> | IAQ's own status LED — distinct from `unipi.led` because the value type differs (level, not bool) |

IAQ's digital output reuses `unipi.ro` as-is — a plain bool channel, no new kind.

### 11.4 Type info — one per unit, from config

| Kind | Fields | Bound by |
|---|---|---|
| `modbus-kit.typeInfo` | `@`: reading `{definition: string, vendor: string, device: string, name: string}` — the configured definition's id and header | `bindTypeInfo` (§13), at `configure()`, before any handshake; no register behind it, never stale, no `polled` |

14 and 15 both bind one per configured unit at `<unit>.typeInfo` (§4).

`unipi.ro` (EMO-R8's 8 relays) stays blocked: no register map exists yet anywhere (§12).

### 11.5 Third-party kinds

A device that isn't Unipi's, whose definition we ship in `hw-definitions` under `modbus/<vendor>/<device>` — never under `custom/` (15 §8). Its kind is prefixed with the maker.

| Kind | Fields | Registers | Definition |
|---|---|---|---|
| `dyp.ds1603da` | `@`: reading\<uint16, mm\>, subscribe — the level above the tank bottom, the sensor's process value · `realtime`: reading\<uint16, mm\> — one detection · `periodS`: channel\<uint8, 1–60 s\> | holding 0x00, 0x01, 0x06 | `modbus/dyp/ds1603da-3r` — handshake `none`, rate `slow` |

- DYP DS1603DA-3R V2.0, an ultrasonic level sensor mounted under a tank (research/15 §1). Used by the rainwater driver (27).
- Not bound: the address (0x04) is set once at commissioning (27 §9); the medium (0x05) stays water, its default.
- The kind reports what the sensor sends. What a value under the 40 mm blind zone means is the consumer's (27 §6.1) — the sensor's own behaviour there is not documented (research/15 §1.5).
- The sensor measures once per `periodS` (default 2 s); its line polls it at a `slow` rate of 2000 ms (15 §8).

## 12. Placement: native code and process isolation

This file's home is `packages/modbus-kit` — the same package as `ModbusTransport` and `MODBUS_RAW` (11) — not a package of its own. That's a deliberate widening of what was, until this file, a strictly wire-protocol-only boundary: `modbus-kit` now depends on `driver-kit` and `hw-definitions`, where it previously depended on neither, and its own `README.md` is amended accordingly. The split stays visible in the source tree (`packages/modbus-kit/src/hw-modbus-kit/`) even though the DAG can no longer enforce it as a package edge — `packages/modbus-kit`'s own internal organization is what carries the boundary now, not `.dependency-cruiser.cjs`.

`driver-onboard` (14) and `driver-modbus-io` (15) own transport lifecycle (`open`/`close`) and unit/line topology; for each unit they call `resolveDefinition()` and `bindDefinition()` at `configure()`, then `handshake()` until it succeeds, then `markReady()`. They never call `bindDevice` or touch a register address directly. Their DAG entry is `['module-sdk', 'driver-kit', 'modbus-kit', 'hw-definitions']`: `driver-kit` for the `DriverKit` they hand to the binder (§13), `hw-definitions` for loading the definition a `unit:` config key points at, even though every actual binding call goes through `modbus-kit`. `driver-onboard` is in a plugin package: it takes only types from these packages and loads through its kit (§13).

## 13. The complete interface

```ts
// @kapsle/modbus-kit — hw-modbus-kit
type Millis = number;
type RateTable = Readonly<Record<string, Millis>>;   // named rates resolved by the owning driver's own config

interface WireBindCtx {
  readonly tx: ModbusTransport;
  readonly unitId: number;
  readonly cache: ScanCache;
  outcomeOf(write: CallOutcome<unknown, ModbusExceptionKind>): CallOutcome<void>;   // §8 — what a `CALL` answers after this write; throws RejectedPayload when the device refused it
}

interface BoundDefinition {
  readonly unitId: number;
  health(): ModbusHealth;      // re-exported verbatim from this same package's transport engine (11 §4) — no second breaker concept
  markReady(): void;            // the handshake succeeded: starts the scan loop; handlers answer from the cache
  unbind(): void;               // tears down every device this call bound, stops its scan loop
}

interface HwModbusKit {
  resolveDefinition(def: UnresolvedDefinition): Promise<Loaded<ResolvedDefinition>>;   // the types (09 §3.6) and binders of every kind, then 38 §5; before bindDefinition
  resolveBinder(kind: string): Promise<ModbusKindBinder>;                         // §8 — ctx.plugins.resolve('modbus-binder', kind)
  resolveHandshake(name: string): Promise<ModbusHandshake>;                       // §10 — ctx.plugins.resolve('modbus-handshake', name)
  handshake(unitId: number, def: UnresolvedDefinition): Promise<HandshakeResult>;  // §10 — one attempt; the owning driver retries
  bindDefinition(unitId: number, def: ResolvedDefinition, rates: RateTable, unitLabel: LocalizedText): BoundDefinition;   // §4/§7/§8/§9 combined — the one call 14 and 15 share; binds every device at once, handlers answer `unreachable` until `markReady()`; emits their values itself (§9); every tail starts with `<unitId>.`; the unit is group `<unitId>` labelled `unitLabel`
  bindTypeInfo(unitId: number, def: UnresolvedDefinition, unitLabel: LocalizedText): void;     // §11.4 — `<unitId>.typeInfo`, config facts only, no wire call; defines group `<unitId>` (§4)
}

function createHwModbusKit(
  kit: DriverKit,
  tx: ModbusTransport,                       // one per owning driver instance — embedded, 11 §7
  deps: { clock: Clock; calendar: CalendarClock; log: Logger; plugins: PluginRegistry },   // `plugins` is `ctx.plugins` (05 §10) — what resolveBinder/resolveHandshake reach through
): HwModbusKit;

/** The `modbus` namespace of the driver kit (04 §5.1a). */
interface ModbusLib {
  readonly createModbusTransport: typeof createModbusTransport;   // 11 §4
  readonly createHwModbusKit: typeof createHwModbusKit;
  readonly loadDefinition: typeof loadDefinition;                 // the function of `hw-definitions`, unchanged — 38 §5
}
```

`kit` is the owning driver's `DriverKit` (09): 14 and 15 are driver-kit drivers like any other, and use `hw-modbus-kit` for the Modbus side. A driver plugin gets `createHwModbusKit` and `loadDefinition` from the `modbus` namespace of the driver kit; a built-in imports them. The driver creates `createHwModbusKit(kit, tx, deps)` once, binds every unit, then calls `kit.attach()` once (09 §3.10).

## 14. Testing

Tier 1, against a fixture `ResolvedDefinition` and a `FakeModbusTransport` (11 §9.1; the "fixture transport's own call log" below is its `calls`) — no simulator, no hardware:

- Schema-walk roundtrip: a struct with a nested struct field, and a union whose active variant is picked from a live `mode` register, both decode and encode correctly; a union field path that doesn't match the current variant is never fabricated.
- `polled` synthesis: a `reading`-shaped fixture kind built with `polled()` never sees `polled` as a YAML key; a fixture `channel` (or `setSchema`) declaring a `polled` member is fatal at `bindDevice()` time, before `attach()`.
- Stale-after-failure: a block's first scan succeeds, then a later scan attempt fails — the next `onGet`'s `polled.stale` is `true`, while `polled.readAt` still reports the last *successful* snapshot's time, never the failed attempt's. This is the case §9's `stale = lastScanAt === null` design would have missed.
- A reading on two blocks (§7): with a union, a failed scan of the value's block or of the mode's block makes it `stale`, and `readAt` is the value's in both cases; a failed block that only another variant reads does not, and a variant without a value has the `readAt` of the mode. With two values, `readAt` is the first one's, also while the block of the second is the slower one or fails; that failure makes the reading `stale`.
- Events (§9): a scan that changes one channel of a block emits that one only, the first scan every subscribeable field that got a value, the same words nothing; the first failed scan emits the block's readings with `stale: true` and none of its channels, the next failed one nothing; a `SET` emits the new value once and the scan after it nothing; a failed `SET` emits nothing; a field on two blocks is emitted when either changes its value.
- Reachability (§9): bound devices are unreachable until the first successful read; a unit going `offline` lists all its devices but `typeInfo`, one failed block of an online unit lists none; a successful read clears the list.
- A mode code without an option (§9): `GET` answers `unreachable`, a scan emits no value, only that device of the unit is listed, and two scans log one warning; a scan that reads a known code, or a `SET`, makes it reachable again.
- A failed write (§7): each row of the table gives its answer, with the exception in `detail`; the cache keeps the old value; when the first write fails, the second is not sent.
- Write-prefers-coil: a fixture value declaring both `holdingReg` and `coil` writes only through the coil on `SET`, asserted against the fixture transport's own call log — the register is never touched.
- Channel restriction: a mode `onSet` naming a variant excluded by that channel's own `options[].channels` answers `bad-payload` via `RejectedPayload`, never reaches the transport.
- A `fixed` mode (§7): `GET` answers its variant and no mode register is read; a `SET` writes the value only; a `SET` of another mode answers `bad-payload` and sends nothing.
- A derived mode (§7), read: `GET` answers `zero` for 0, `nonZero` for any other number, and `unreachable` until the number is read.
- A derived mode (§7), written, asserted against the call log: a change of the mode switches the old register off, then sets the new one, in both directions; the same mode writes its own register only; both are written while the mode is not known, also when the cache has both registers on. When the second write fails, the `SET` answers `timeout`. After a `SET` that succeeded, `GET` and the event have the new mode before the next scan; a `SET` of `nonZero` with 0 reads back as `zero`, off.
- Order of the writes (§7), asserted against the call log: the same mode, and a new mode with a register of its own, write value then mode; a new mode on the register of the old one writes 0, mode, value; so does a `SET` while the mode is not known. When the second or third of these writes fails, the `SET` answers `timeout` and nothing more is sent.
- The old mode after a failed `SET` (§7): after a `timeout`, of the first write or a later one, a `SET` of the mode in the cache writes 0, mode, value; after a scan of the mode, or a `SET` that succeeded, it writes value then mode again. After a first write that was refused or not sent, the old mode is still known.
- Two `SET`s of one endpoint at once (§7): all writes of the first are in the call log before any of the second, also when the first fails; the second goes by the mode the first left. `SET`s of two channels do not wait for each other.
- A set type that has no value for a variant (§11.1): the `SET` writes the mode only, and `GET` answers the variant with its measured value.
- A `channel` on the mode register of a `reading` (§11.1): a `SET` writes this register only, both fields answer the new mode, and the reading emits it once, before the next scan. A mode the channel excludes answers `bad-payload` and sends nothing. While the register holds a code without an option, a `SET` still works and makes the device reachable again.
- Handshake dispatch: `handshake: none` never issues a wire call, asserted against the fixture transport's own call log, and skips the firmware check along with identity; a `handshake` name that is no plugin is fatal before any wire traffic; a fixture `modbus-handshake` plugin resolves and runs.
- The `modbus` namespace (§13), tested in `main`: the factory of a driver plugin gets every member of `ModbusLib`, and `loadDefinition` is the function `hw-definitions` exports.
- Binder resolution: a fixture `modbus-binder` plugin resolves and binds; a kind with no binder plugin takes the generic walk.
- Binder and walk in one device (§8): a fixture kind with a `channel`, a subscribed `reading` and a `method`, whose binder returns the `method` only, binds; `GET`, `SET` and the event of the value fields work as without a binder, a refused `SET` answers as §7 says, and the `CALL` reaches the binder. A value field the binder returns never reaches the walk. A required `method` it does not return is fatal at `bindDevice()`.
- A failed `CALL` (§8): a fixture binder's method that writes one coil through `outcomeOf` gives the answer of each row of the table of §7 but the first, with the exception in `detail`. Before `markReady()` the `CALL` answers `unreachable` and sends nothing (§13).
- Contiguous-struct batching: a struct value backed by contiguous registers writes as exactly one `writeMultipleRegisters` call — never split into per-field writes.
- `unipi.pwmOpt` binds exactly once regardless of how many `unipi.do` channels the fixture definition declares.
- A bool in a register without a coil is set with `updateRegister`; the other bits keep their value.
- Handshake refusal (`unipi.handshake`, tested in `@kapsle/unipi`): a `census` mismatch, a `hardwareId` mismatch, and a board below `minFirmware` each answer a non-`ok` `HandshakeResult` naming the right `reason`.
- Tails (§4): two features of one kind in one fixture definition number `.01…` on across both, in YAML order; a `count: 1` feature still binds `.01`.
- Labels (§4): a `label` template renders `{unit}`/`{n}` per channel into `DeviceRef.label`.
- Groups (§4): two units binding one definition get groups `1`, `1/ro`, `2`, `2/ro` and never share one; a feature without `group` lands in its unit's group; `typeInfo` is first in its unit.
- The registry (§8): a fixture `kind` with no `device` plugin is an `hw.kind` issue of `resolveDefinition()`, naming the kind (§2); a fixture binder plugin is used in preference to the generic walk for `method` fields, which the generic walk never attempts.

## 15. Open

What a digital output does while its coil is on and its duty is not 0, to measure on the rig. kapsle alone never brings an output into this state (§7), and nothing waits for it.

`resistance` on the section-1 AO, to measure on the rig. Until then a definition leaves this option out; nothing else waits for it.

| | EVOK | Other source |
|---|---|---|
| register of the measured value | 3004 | the vendor map calls 3004 "(Internal) Analog Output measured voltage value" |
| mode code | 3 | 2 (research/02 §4.5) |
