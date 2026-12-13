# 12 — Hw-modbus-kit

## 1. Scope

The shared binder 14 and 15 both call: turns a `hw-definitions`-resolved definition into bound `driver-kit` devices, over this same package's own `ModbusTransport`, without either onboard or extension driver touching register arithmetic or `bindDevice` directly. It lives inside `packages/modbus-kit` — the `hw-modbus-kit` subpath of the `modbus-kit` package — not a separate npm package; §10 states what that costs and buys.

For the common case — every per-channel Unipi kind (`unipi.di`, `unipi.do`, `unipi.ro`, `unipi.led`, `unipi.ai`, `unipi.ao`) and every plain sensor kind (`unipi.temp`, `unipi.humidity`, …) — this file needs zero kind-specific code: a single schema-walking algorithm (§6) binds any `reading`/`channel`-shaped `DeviceType` from its own `ValueSchema` plus the YAML's own field addresses. The registry (§8) is for what that walk genuinely cannot do, and it's never about building a new `DeviceType` — every `DeviceType` this file ever binds against already exists and is independently resolvable (09 §3.6); a registered binder only ever supplies *how* to talk to one. A `kind` needs one when the walk has nothing to walk: `unipi.sectionWatchdog`'s `saveConfig`/`reset` are `method`-shaped, and a `CALL` isn't a value with an address, so the real `unipi.sectionWatchdog` `DeviceType` needs its own `bind()` (§8).

## 2. The kind↔`DeviceType` boundary

`hw-definitions` (11's sibling package) parses, structurally validates, and resolves addresses; it never resolves a `kind` string against a real `DeviceType` — it has no `ctx`, and no legitimate reason to want one. Everything it hands this file is data: a `ResolvedDefinition` whose `features[].kind` is still just a string.

This file is where that string becomes a bound device. `bindDefinition()` (§13) first asks whether a binder exists for `kind` — `ctx.plugins.has('modbus-binder', kind)` (§8, 04 §6.2) — and resolves it through `resolveBinder(kind)` if so. Either way, `kind` itself is resolved to a real `DeviceType` via `resolveDeviceKind` (09 §3.6). With a binder, its `bind()` supplies the handlers; without one, the device is built generically (§7) from whatever `ValueSchema` that `DeviceType` carries. A `kind` this file can't resolve fails exactly where an ordinary driver-authoring mistake already fails (09 §3.6), not somewhere new.

## 3. The YAML↔schema contract

Four rules this file assumes hold on every `hw-definitions` feature it's handed, none of them new: they're existing 09 mechanics plus this file's own scan cache, reused rather than reinvented on the YAML side of the boundary.

**A feature's field keys mirror the `DeviceType` field's own schema path.** YAML `fields` nest exactly as that field's `schema` does — `pwm: { value }` because `DOValue`'s `pwm` variant is `struct({ value: uint16 })`. A mismatch here — YAML nesting that doesn't line up with the schema — is exactly what `validateAgainstManifest` (`hw-definitions`, checked before this file ever runs) exists to catch.

**A union's discriminant option names its own `variant`.** Never positional, never code-ordered:

```yaml
mode:
  holdingReg: { addr: 10, encoding: uint16 }
  options:
    - { code: 0, variant: voltage10,  unit: V,  range: [0, 10] }
    - { code: 1, variant: voltage2_5, unit: V,  range: [0, 2.5] }
    - { code: 2, variant: current20,  unit: mA, range: [4, 20], channels: [3, 4] }
```
`schema.tag` (`'mode'`, known from the field's own `schema`) plus `options[].variant` (known from the YAML) is what lets §6 go `code ↔ variant` for any union, with no per-kind lookup table.

**An address names its own register space explicitly.** `holdingReg` / `inputReg` / `coil` / `discreteInput` — never a generic `reg`/`coil` pair. Modbus has four independent address spaces, and the space alone decides writability: there is no function code that writes an input register or a discrete input. So a `channel`'s value may declare `holdingReg` and/or `coil` only; `inputReg`/`discreteInput` on a writable field is a load-time structural error (`validateAgainstManifest`), not something discovered on the first `SET`. Every Unipi map in the corpus turns out to use only `holdingReg` and `coil` — DI's coil mirror is read-only by the `kind` itself (08 §2), not by wire space — but a third-party, bring-your-own definition (15) is free to use the other two.

When a value declares both `holdingReg` and `coil` (§6 has the worked resolution): `SET` always writes through `coil`, unconditionally — `writeSingleCoil` (FC5) is atomic per bit, where a bit-packed register write is read-modify-write and two concurrent single-channel writes clobber each other, exactly the bug class research/13 documents. `GET` follows whichever block (§7) actually has fresh cached data for that value — in practice almost always the register form, since AI/AO/counter values force a holding-register block to exist anyway and slicing one more bit out of an already-scanned word costs nothing.

**A struct member named `polled` is never in the YAML.** It's a single reserved field, synthesized as a whole `{readAt: Date, stale: boolean}` unit by the scan cache (§7), for any register-backed `reading`-shaped endpoint bound through this file — every one of them, not a kind-by-kind choice, since every such reading is scan-cache-backed by construction. It is never legal on a `channel`'s `schema` or `setSchema`: `SET` always echoes exactly `TSet` (09 §3.1), and `readAt`/`stale` mean nothing on a value the caller just supplied. A `polled` member on a channel is a `bindDevice()`-time fatal, same tier as a duplicate tail (09 §3.6). §5 has the helper that makes this the default rather than something each kind re-derives by hand.

One consequence worth stating on its own: **there is no `perSection` attribute.** A register shared across every channel of a feature — a section-wide PWM prescaler/cycle, say — is never a sibling field of that per-channel feature. It's its own `kind`, bound with `count: 1` instead of `count: 4`. `unipi.pwmOpt` (§11) is the concrete, already-settled example:

```yaml
- kind: unipi.do
  count: 4
  value:  { coil: { addr: 1 }, holdingReg: { addr: 1, encoding: bool, bitOffset: 0 } }
  mode:   { holdingReg: { addr: 2, encoding: uint16 }, options: [{ code: 0, variant: bool }, { code: 1, variant: pwm }] }
  pwm:
    value: { holdingReg: { addr: 30, encoding: uint16 } }        # duty only — per-channel, stays on unipi.do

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
EXT:7.unipi.temp.01                        # IAQ, count: 1
EXT:7.typeInfo
```

- `<unit>` — the unit id `bindDefinition()` is called with (§13): the section on onboard (14), the Modbus address on a Modbus I/O line (15). Two units never collide.
- `<kind>` — the feature's YAML `kind`, verbatim, dots included. Every kind in a definition contains a dot (`<vendor>.<name>`), checked at load by `hw-definitions`. A segment after `<unit>.` without a dot is reserved for driver-level devices — today only `typeInfo` — so it never clashes with a kind.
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

```ts
// @kapsle/modbus-kit — hw-modbus-kit
function polled<F extends Record<string, ValueType<unknown>>>(
  fields: F, opts?: { subscribe?: boolean }
): ReadingType<{ [K in keyof F]: Infer<F[K]> } & { polled: { readAt: Date; stale: boolean } }> {
  return reading(Values.struct({ ...fields, polled: Values.struct({ readAt: Values.timestamp(), stale: Values.bool() }) }), opts);
}
```

Every register-backed `reading`-shaped kind in the catalogue (§11) is built with this, never a bare `reading()` call — that's what makes §3's `polled` rule a fact about this file rather than a convention someone has to remember per field. `unipi.di`'s `@` field: `polled({ value: Values.bool(), counter: Values.uint32() }, { subscribe: true })`, decoding to `{ value: true, counter: 42, polled: { readAt: ..., stale: false } }`.

A driver not built on this file's scan cache — an event-native one, per 08 §4 — has no reason to use `polled()`; it stays module-sdk's plain `reading()`, and 08 §2's "the driver's own discretion" framing is exactly for that case. Inside `hw-modbus-kit`, there is no discretion: every register-backed reading is scan-cache-backed, so it uses `polled()`. The one reading with no register, `modbus-kit.typeInfo` (§11.4), is a plain `reading()`.

## 6. Wire value → Device value: four stages

Same pipeline on the way in (`GET`) and the way out (`SET`), and it's what every leaf of §7's `decodeValue`/`encodeValue` actually does, spelled out once here rather than hand-waved as "decodeWord + scale":

```
Modbus wire (number[] | bool[] | bool | number)
  → YAML `encoding`   (word order, bit position, signedness, width)      → number | bigint | bool
  → YAML `scale`      (composes with the schema's own Semantics.scaler, never replaces it)
  → Device `Codec<T>` (validate() + its own declared Semantics.scaler)   → T
```

**Stage 1 → 2, `encoding`.** Owned by `hw-definitions`. Decides how many registers/bits a value spans and how to turn raw wire content into one typed primitive — `uint16`/`int16`/`uint32` (word-swapped, CDAB)/`float32` (word-swapped)/`bool`+`bitOffset`. **`encoding.format` must equal the resolved schema leaf's own `ValueSchema.format`, identically** — not merely "produces a same-shaped JS value." A `uint16` YAML encoding against a schema leaf declared `format: 'timestamp'` is nonsense even though both happen to be numbers; `validateAgainstManifest` rejects it before this file ever runs.

**Stage 2 → 3, `scale`.** Also `hw-definitions`, applied right after decoding, still before anything reaches a `Codec`. `scale` and the schema's own `Semantics.scaler` (06 §2) are not alternatives — they compose. The YAML author sets `scale` accounting for whatever `scaler` the field's own `schema` already declares, so the total conversion factor is deliberate, not an accidental double-scale. There's no mechanical check for "the right total factor" — only review, same as `provenance` review elsewhere (research/13 §5.1).

**Stage 3 → 4, the Device `Codec<T>`.** Whatever `hw-definitions` produced is what the registered `Codec<T>` treats as its own wire value — `validate()`, then its own `decode()`, including its own `scaler` if one is declared.

## 7. The generic bind algorithm

Everything below is Modbus-aware only where it touches `Encoding`/`decodeWord` (`hw-definitions`, §6's stages 1–2) or issues a wire call; the struct/union walk itself operates purely on `ValueSchema` and would be identical for a future transport that isn't Modbus at all.

```ts
// @kapsle/modbus-kit — hw-modbus-kit
function decodeValue(schema: ValueSchema, node: YamlFieldNode, ctx: WireBindCtx): unknown {
  switch (schema.type) {
    case 'primitive':
      return ctx.cache.get(node as ResolvedAddress);          // §6's stages 1–3, then the Codec (stage 4) is applied by the caller
    case 'struct':
      return Object.fromEntries(Object.entries(schema.fields).map(([k, sub]) =>
        k === 'polled'
          ? [k, ctx.cache.polledStatus((node.value ?? node).blockId)]   // one call, {readAt, stale} together — §5
          : [k, decodeValue(sub, node[k], ctx)]));
    case 'union': {
      const code = ctx.cache.get(node.mode.holdingReg ?? node.mode.coil!);
      const opt = node.mode.options.find((o: ModeOption) => o.code === code)!;
      return { [schema.tag]: opt.variant, ...decodeValue(schema.variants[opt.variant], node.variants?.[opt.variant] ?? node, ctx) };
    }
    case 'array': throw new Error('array-shaped features are not part of the built-in catalog yet');
  }
}

function encodeValue(schema: ValueSchema, node: YamlFieldNode, value: unknown, ctx: WireBindCtx): Promise<void> {
  // mirrors decodeValue, collecting { address, value } writes bottom-up rather than reading them, then:
  //  - a bool leaf writes through `coil` when the node has one, `holdingReg` otherwise — never the reverse,
  //    even when both exist (§3's write-preference rule; FC5's atomicity is why);
  //  - a struct's leaf writes, if every one is register-backed and contiguous (asserted by hw-definitions'
  //    own validate() via `stride`, never re-checked here), batch into one writeMultipleRegisters —
  //    contiguous writes are computed together without either side knowing what they encode;
  //  - writes are ordered value first, then mode: a failure after the first leaves the channel in its old mode with a new value that is not yet used;
  //    on any failed write `onSet` returns the error (`unreachable` / `timeout`) and the cache is not patched;
  //  - addresses and counts are checked against the Modbus limits (unit 0–255, ≤ 125 registers, ≤ 2000 coils per read; ≤ 123 / 1968 per write) before the wire;
  //  - a mismatched mode write (schema.tag's value naming a variant this feature's options exclude for
  //    this channel) throws RejectedPayload (09 §3.6) before any write reaches the wire.
}
```

`ResolvedAddress` (`hw-definitions`) carries its own `blockId`, resolved once at load time from the declared `blocks:` ranges — that's what makes the `polled` case above a direct lookup rather than something threaded through `ctx`. `blockId` is never a property of `WireBindCtx` itself (§10); it travels on the resolved address.

A worked trace against §3's `unipi.do` feature, `onSet({ mode: 'pwm', value: 4000 })`: `decodeValue`/`encodeValue` walk `DOValue`'s `union` arm, resolve `variant: pwm` to `code: 1`, write register 30+`channelIndex` (`pwm.value`, one register) first, then holding register 2 (`mode`). Against `unipi.ao`'s feature from the same board, `onSet({ mode: 'current20', value: 8000 })` on channel 0 (AO1): `decodeValue` finds `opt.channels = [3, 4]`, doesn't include `1` (1-based, matching the YAML), and `encodeValue` throws `RejectedPayload` before either register write.

## 8. The escape hatch — `ModbusKindBinder`

```ts
// @kapsle/modbus-kit — hw-modbus-kit
interface ModbusKindBinder<F extends Record<string, EndpointType | OptionalEndpointType> = any> {
  readonly kind: string;          // matches ResolvedFeature.kind — and the plugin's id (04 §5.1)
  readonly meta?: PluginMeta;     // absent ⇒ the kind is the label
  bind(ctx: WireBindCtx, feature: ResolvedFeature, deviceType: DeviceType<F>): { [K in keyof F]?: BindHandlers<any, any, any> };
}
```

A binder never builds a `DeviceType` — the type `kind` names already exists, is independently resolvable (09 §3.6), and is resolved before `bind()` runs; a binder only supplies *how* to talk to it over the wire. It is for a kind the generic walk can't handle. `unipi.sectionWatchdog` is the built-in example: its `saveConfig`/`reset` fields are `method`-shaped, and a `CALL` isn't a value with an address, so there's nothing for §7's schema-walker to walk.

```ts
// @kapsle/modbus-kit — hw-modbus-kit
async function forceCoil(ctx: WireBindCtx, address: number): Promise<CallOutcome<void>> {
  const r = await ctx.tx.writeSingleCoil({ unitId: ctx.unitId, address, value: true });
  return r.ok ? { ok: true, result: undefined } : r;
}

const sectionWatchdogBinder: Plugin<ModbusKindBinder<SectionWatchdogFields>> = () => ({
  kind: 'unipi.sectionWatchdog',
  bind: (ctx, feature, deviceType) => ({
    saveConfig: { onCall: () => forceCoil(ctx, feature.coils.saveConfig) },
    reset:      { onCall: () => forceCoil(ctx, feature.coils.reset) },
  }),
});
export default sectionWatchdogBinder;
```

`SectionWatchdogDevice` is a `device` plugin like any other; `hw-modbus-kit` gets it by kind (09 §3.6). A binder is a factory (04 §5.1a) and needs no kit.

A binder is a `modbus-binder` plugin (04 §5.2), its id the device kind it binds. The built-in `unipi.sectionWatchdog` is in `modbus-kit`'s own manifest; a third party's is in its own package:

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

`device` and `modbus-binder` are separate kinds, so the two `acme.wm-relay` entries never collide: one is the type, the other how to talk to it. `bindDefinition()` uses a binder when one exists under the feature's `kind`, the generic walk (§7) otherwise; a binder is resolved once per process and memoized (04 §6.2).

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
  polledStatus(blockId: string): { readAt: Date; stale: boolean };  // §5's `polled` field, one call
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
  rates: RateTable, clock: Clock, onChange: (block: ResolvedBlock) => void,   // onChange: the owning driver `emit`s the block's devices
): () => void {
  const tasks = blocks.map((b, i) => scheduleRepeating(clock, rates[b.rate], 'skip', async () => {   // 'skip': a slow line never piles scans up in the line mutex (13)
    const raw = await readBlock(tx, unitId, b);       // by b.type: coil → readCoils, discreteInput → readDiscreteInputs, holdingReg → readHoldingRegisters, inputReg → readInputRegisters
    const changed = raw.ok ? cache.updateFromScan(b, raw.result) : cache.markScanFailed(b.id);
    if (changed) onChange(b);                         // a change of value, or fresh→stale, is an event; an unchanged scan is silent
    // the prior snapshot is never discarded on failure — only marked stale. Nothing is ever thrown out of
    // the scheduler itself, matching 05 §8's "never fails silently into a wrong value" extended to a
    // background loop that has no caller to answer directly.
  }));
  return () => tasks.forEach(t => t.stop());
}
```

A scan decides "changed" by comparing values, never read times — a scan that returns the same words emits nothing. `onChange` is the one place a scan becomes an event (05 §4); 14 and 15 pass a callback that `emit`s the devices bound on that block.

Block `i` of `n` starts `i × (shortest rate ÷ n)` after the loop starts, so the blocks of a unit do not all hit the line in one burst.

**Before the first scan** a `get` has no value: `ScanCache.get` returns `undefined` and the endpoint answers `unreachable` (09 §3.4), never a made-up `0`. After a successful `SET` the cache is patched, so a read right after a write shows the new state without waiting for the next scan.

`stale` is deliberately **not** "older than N seconds" — it's "the most recent scan attempt for this block failed, or none has ever succeeded." A block that scans successfully once and is then never touched again (a driver bug, say) reports `stale: false` forever; that's a gap to know about, not one this file closes.

## 10. Handshake

```ts
// @kapsle/modbus-kit — hw-modbus-kit
interface HandshakeResult {
  ok: boolean;
  reason?: 'unreachable' | 'timeout' | 'hardware-id-mismatch' | 'census-mismatch' | 'firmware-below-floor';
  detail?: string;
  variant?: string;   // which firmware-variant file was selected (research/13 §2.2) — diagnostic only
}

type HandshakeFn = (tx: ModbusTransport, unitId: number, def: UnresolvedDefinition) => Promise<HandshakeResult>;

interface ModbusHandshake {        // a modbus-handshake plugin — 04 §5.2
  readonly name: string;           // the plugin's id, as a definition's `handshake:` names it
  readonly meta?: PluginMeta;      // absent ⇒ the name is the label
  readonly run: HandshakeFn;
}
```

`handshake(unitId, def)` (§13) looks up `def.handshake` — a name, defaulting to `'unipi.handshake'` when the YAML key is absent, which is every definition in the shipped catalog today; no existing definition needs editing — and dispatches to the `modbus-handshake` plugin of that name. The caller-facing contract, `handshake(unitId, def): Promise<HandshakeResult>`, doesn't change regardless of which handshake actually runs: `14`/`15` call it once per attempt, per unit. A non-`ok` result is "refusal to run, not a warning" (research/13 §2.1) — never downgraded to a log line — and the unit keeps its devices registered, answering `unreachable`. The owning driver retries every 5 s until the handshake succeeds, then calls `markReady()`; the kit makes one attempt and owns no retry loop. `bindDefinition()` runs before the handshake, so introspection lists the unit's devices at once.

**`'unipi.handshake'`** is the built-in, a plugin in `modbus-kit`'s own manifest — the algorithm this section always described: runs the identity check (research/13 §2.1 — `hardwareId` where known, `census` otherwise) and firmware-variant selection (§2.2) against a live unit, reading the identification block (holding 1000–1009) directly, through raw transport calls, before anything is bound. Once `bindDefinition()` runs, `unipi.info` (§11) exposes the same registers to ordinary clients through the generic scan-cache path — two different read paths over the same physical registers, never in conflict, since a handshake never runs again after bind.

**`handshake: none`** short-circuits to `{ok: true}` before any wire call at all — no identity check, no firmware-variant selection, neither partially. For a bring-your-own definition with no known identity block (15 §8), this is the honest choice over pretending census-checking degrades gracefully; a definition that wants partial checking names its own handshake plugin instead, which does exactly as much as it chooses to.

**A third-party handshake** is a `modbus-handshake` plugin in its own package, `id` its name — `acme.wm-handshake`, say — resolved through `resolveHandshake(name)` (§13). Like a binder, it is a factory and needs no kit (04 §5.1a). A name that is no plugin is fatal before any wire traffic, the same tier as an unresolvable `kind` (§2). `modbus-kit` defines the kind; its guard checks `name` equals the id and `run` is a function, and `metaOf` falls back to `{ label: name }` (04 §5.1).

## 11. The built-in kind catalogue

All `unipi.`-prefixed, except §11.5's third-party kinds. Every `reading`-shaped field below except §11.4's is built with `polled()` (§5) even where the table just says "reading" for brevity — the `polled` member is implied, never re-listed per field. A device with no `@` is a sibling-only bundle (09 §3.4 permits this — 11's own `MODBUS_RAW` is the existing example) — there is no single primary signal to root the tail on.

### 11.1 Per-channel I/O

| Kind | Fields | Notes |
|---|---|---|
| `unipi.di` | `@`: reading `{value: bool, counter: uint32}`, subscribe · `debounce`: channel\<uint16, ms\> · `directSwitch`: optional channel `{enable: bool, polarity: bool, toggle: bool}` | |
| `unipi.do` | `@`: channel, union `mode ∈ {bool: {value: bool}, pwm: {value: uint16}}`, subscribe | duty only; `prescaler`/`cycle` live on `unipi.pwmOpt` |
| `unipi.ro` | `@`: channel\<bool\>, subscribe | |
| `unipi.led` | `@`: channel\<bool\>, subscribe | covers ULED, including Edge's unit-0 instance |
| `unipi.ai` | `@`: reading `{value: union('mode', {off, voltage10, voltage2_5, current20, resistance3w, resistance2w})}`, subscribe | per-option `channels` restriction (Edge); `conversionTime` hint on a resistance option |
| `unipi.ao` | `@`: channel, union `mode ∈ {voltage10, voltage2_5, current20, resistance}` | section-1 AOR (resistance-measure) is just the `resistance` option — no separate kind |

### 11.2 Section-wide, `count: 1`

| Kind | Fields | Registers |
|---|---|---|
| `unipi.sectionWatchdog` | `enabled`: channel\<bool\> · `rebootDetected`: reading\<bool\>, subscribe · `timeoutMs`: channel\<uint16\> · `saveConfig`: method (mutates, void, via §8) · `reset`: method (mutates, void, via §8) | holding 0 bit0/bit1, holding 1008, coil 1003, coil 1002 |
| `unipi.pwmOpt` | `prescaler`: channel\<uint16\> · `cycle`: channel\<uint16\> | holding 1017/1018 |
| `unipi.info` | `firmwareVersion`/`firmwareId`/`hardwareId`: reading\<uint16\> · `serial`: reading\<uint32\> · `vref`: reading\<uint16\> | holding 1000/1003/1004/1005-6/1009 — diagnostic; never re-checked after `handshake()` (§10) |
| `unipi.storage` | `eraseCyclesPct`/`goodBlocksPct`: reading\<uint16\> · `powerCycles`: optional reading\<uint16\> · `vendor1`/`vendor2`/`vendor3`: optional reading\<uint16\> | holding 4000–4005, unit-0 only, whole controller not per section; absent on Unipi 1.1 |
| `unipi.lteConn` | `mode`/`networkType`: reading\<uint16\>, raw — enum undocumented anywhere in the corpus, including the LTE-capable Edge model · `rssiDbm`: reading\<int16\> · `signalQuality`: reading\<uint16\> | holding 4200–4203, Edge unit-0 only |

### 11.3 Sensor / accessory — single-`@`, no siblings unless noted

| Kind | Fields | Used by |
|---|---|---|
| `unipi.temp` | `@`: reading\<float32, °C\>, subscribe · `valid`: optional reading\<bool\> · `intervalS`: optional channel\<uint16\> | IAQ (bare) and xG18 (`valid` + `intervalS` bound, 8 instances) — one shared kind; the `int16×0.01` vs `float32` wire difference is a §6 `encoding`/`scale` concern, not a schema concern |
| `unipi.humidity` / `unipi.dewPoint` / `unipi.absHumidity` / `unipi.co2` / `unipi.vocIndex` / `unipi.vocAccuracy` / `unipi.vocCo2Eq` / `unipi.lux` / `unipi.pressure` / `unipi.uptime` | `@`: reading\<float32\>, subscribe | IAQ only. `co2` bound only on the `THC` variants; every other one, VOC included, on all four (research/matter/04 §8a.2) |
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

`driver-onboard` (14) and `driver-modbus-io` (15) own transport lifecycle (`open`/`close`) and unit/line topology; each calls `handshake()` then `bindDefinition()` once per unit and never calls `bindDevice` or touches a register address directly. Their DAG entry is `['module-sdk', 'driver-kit', 'modbus-kit', 'hw-definitions']`: `driver-kit` for the `DriverKit` they hand to the binder (§13), `hw-definitions` for id/config resolution (naming which definition a `unit:` config key points at), even though every actual binding call goes through `modbus-kit`.

## 13. The complete interface

```ts
// @kapsle/modbus-kit — hw-modbus-kit
type Millis = number;
type RateTable = Readonly<Record<string, Millis>>;   // named rates resolved by the owning driver's own config

interface WireBindCtx {
  readonly tx: ModbusTransport;
  readonly unitId: number;
  readonly cache: ScanCache;
}

interface BoundDefinition {
  readonly unitId: number;
  health(): ModbusHealth;      // re-exported verbatim from this same package's transport engine (11 §4) — no second breaker concept
  markReady(): void;            // the handshake succeeded: starts the scan loop; handlers answer from the cache
  unbind(): void;               // tears down every device this call bound, stops its scan loop
}

interface HwModbusKit {
  resolveBinder(kind: string): Promise<ModbusKindBinder>;                         // §8 — ctx.plugins.resolve('modbus-binder', kind)
  resolveHandshake(name: string): Promise<ModbusHandshake>;                       // §10 — ctx.plugins.resolve('modbus-handshake', name)
  handshake(unitId: number, def: UnresolvedDefinition): Promise<HandshakeResult>;  // §10 — one attempt; the owning driver retries
  bindDefinition(unitId: number, def: ResolvedDefinition, rates: RateTable, unitLabel: LocalizedText, onChange: (block: ResolvedBlock) => void): BoundDefinition;   // §4/§7/§8/§9 combined — the one call 14 and 15 share; binds every device at once, handlers answer `unreachable` until `markReady()`; every tail starts with `<unitId>.`; the unit is group `<unitId>` labelled `unitLabel`
  bindTypeInfo(unitId: number, def: UnresolvedDefinition, unitLabel: LocalizedText): void;     // §11.4 — `<unitId>.typeInfo`, config facts only, no wire call; defines group `<unitId>` (§4)
}

function createHwModbusKit(
  kit: DriverKit,
  tx: ModbusTransport,                       // one per owning driver instance — embedded, 11 §7
  deps: { clock: Clock; calendar: CalendarClock; log: Logger; plugins: PluginRegistry },   // `plugins` is `ctx.plugins` (05 §10) — what resolveBinder/resolveHandshake reach through
): HwModbusKit;
```

`kit` is the owning driver's `DriverKit` (09): 14 and 15 are driver-kit drivers like any other, and use `hw-modbus-kit` for the Modbus side. A driver plugin gets `createHwModbusKit` from the `modbus` namespace of the driver kit (04 §5.1a); a built-in imports it. The driver creates `createHwModbusKit(kit, tx, deps)` once, binds every unit, then calls `kit.attach()` once (09 §3.10).

## 14. Testing

Tier 1, against a fixture `ResolvedDefinition` and a `FakeModbusTransport` (11 §9.1; the "fixture transport's own call log" below is its `calls`) — no simulator, no hardware:

- Schema-walk roundtrip: a struct with a nested struct field, and a union whose active variant is picked from a live `mode` register, both decode and encode correctly; a union field path that doesn't match the current variant is never fabricated.
- `polled` synthesis: a `reading`-shaped fixture kind built with `polled()` never sees `polled` as a YAML key; a fixture `channel` (or `setSchema`) declaring a `polled` member is fatal at `bindDevice()` time, before `attach()`.
- Stale-after-failure: a block's first scan succeeds, then a later scan attempt fails — the next `onGet`'s `polled.stale` is `true`, while `polled.readAt` still reports the last *successful* snapshot's time, never the failed attempt's. This is the case §9's `stale = lastScanAt === null` design would have missed.
- Register-space validation: a fixture `channel` feature declaring `inputReg` or `discreteInput` is rejected at load time, naming the field.
- Encoding/schema match: a fixture feature whose `encoding.format` disagrees with its resolved schema leaf's `ValueSchema.format` is rejected at load time.
- Write-prefers-coil: a fixture value declaring both `holdingReg` and `coil` writes only through the coil on `SET`, asserted against the fixture transport's own call log — the register is never touched.
- Channel restriction: a mode `onSet` naming a variant excluded by that channel's own `options[].channels` answers `bad-payload` via `RejectedPayload`, never reaches the transport.
- Handshake dispatch: `handshake: none` never issues a wire call, asserted against the fixture transport's own call log, and skips firmware-variant selection along with identity; a `handshake` name that is no plugin is fatal before any wire traffic; a fixture `modbus-handshake` plugin resolves and runs, and the built-in `unipi.handshake` is resolved the same way.
- Binder resolution: a fixture `modbus-binder` plugin resolves and binds; a kind with no binder plugin takes the generic walk.
- Contiguous-struct batching: a struct value backed by contiguous registers writes as exactly one `writeMultipleRegisters` call — never split into per-field writes.
- `unipi.pwmOpt` binds exactly once regardless of how many `unipi.do` channels the fixture definition declares.
- Handshake refusal: a `census` mismatch, a `hardwareId` mismatch, and a board below every variant's `minFirmware` floor each answer a non-`ok` `HandshakeResult` naming the right `reason`, and `bindDefinition()` is never reached in any of the three.
- Tails (§4): two features of one kind in one fixture definition number `.01…` on across both, in YAML order; a `count: 1` feature still binds `.01`; a definition `kind` without a dot is rejected at load time.
- Labels (§4): a `label` template renders `{unit}`/`{n}` per channel into `DeviceRef.label`; `labels` whose length differs from `count`, or `label` and `labels` on one feature, is rejected at load time.
- Groups (§4): two units binding one definition get groups `1`, `1/ro`, `2`, `2/ro` and never share one; a feature without `group` lands in its unit's group; `typeInfo` is first in its unit; a feature naming an undeclared group is rejected at load time.
- The registry (§8): a fixture `kind` with no binder and no `device` plugin fails at `bindDefinition()`, naming the kind; `unipi.sectionWatchdog`'s binder plugin is used in preference to the generic walk for its `saveConfig`/`reset` fields, which the generic walk never attempts.

## 15. Open

None.
