# 18 — DALI driver

## 1. Scope

Package: `packages/driver-dali` (`@kapsle/driver-dali`). Config `type: dali`.

Everything DALI-bus-specific goes here: pluggable controller backends, raw frame construction, the stored gear/group model, discovery. It depends on `driver-kit` (09), `kvClient` (10 §4) for persisted gears/groups (09 §3.9), `line-kit` (13) for serial/TCP byte transport, and optionally `modbus-kit`'s `ModbusTransport` (11 §4/§7) for a Modbus-backed controller.

Out of scope for v1, stated once here rather than per-section: DALI2 control-device frames (24-bit, IEC 62386-103/2xx), scenes, colour control (device type 8), memory-bank access. §13 lists these; nothing below silently half-supports them.

## 2. Configuration

```ts
interface DaliConfig {
  ctrl: PluginRef;                      // Values.plugin('dali-controller') — { use, config }, §3, 04 §8
  transport: DaliTransportConfig;       // §4
}

type DaliTransportConfig =
  | { kind: 'line'; line: LineTransportConfig }       // 13 — serial or TCP, line-kit's own two variants
  | { kind: 'modbus'; modbus: ModbusTransportConfig }; // 11 §4 — direct or relay, all three of its own kinds; no built-in controller uses this yet, §4.2
```

```yaml
drivers:
  DALI1:
    type: dali
    ctrl: { use: dali-foxtron-ASCII }        # no config — dali-foxtron-ASCII needs nothing extra, its own schema says so
    transport: { kind: line, line: { kind: serial, path: /dev/ttyUSB0, baudRate: 19200, dataBits: 8, stopBits: 1, parity: even } }
```

`main` checks `ctrl` like a body, one level down (04 §8): an unknown `use` or a `config` that fails the controller's own `config` is an issue before apply, at `['ctrl', 'config', …]`. This driver's `configure()` then resolves `ctrl.use` (§3) and decodes `ctrl.config` with it. A `transport.kind` the controller doesn't declare (§3's `acceptsTransport`) is fatal at `configure()`.

How many DALI buses live behind one `transport` — one, or several multiplexed over it — is entirely the resolved controller's own business, declared inside `ctrl.config`, never a key this file defines generically. §7 covers what that means for addressing.

## 3. Pluggable controllers — the `dali-controller` plugin kind

A `dali-controller` plugin (04 §5.2), nestable — the driver's `ctrl` names one:

```json
// @acme/kapsle-dali-acme — package.json
"kapsle": {
  "manifest": 2,
  "namespaces": ["acme"],
  "contributes": [{ "kind": "dali-controller", "id": "acme.dali-x1", "path": "./dist/index.js", "export": "acmeX1Controller" }]
}
```

```ts
// @kapsle/driver-dali
interface DaliBusHealth {
  state: 'unknown' | 'probing' | 'online' | 'degraded' | 'offline';
  detail?: 'short-circuit' | 'mains-voltage' | 'unsuitable-power-supply' | 'buffer-full' | 'checksum-error' | 'invalid-command';
  lastGoodAt: Date | null;   // §5's Clock rule — never Date.now()
}

interface DaliController {
  open(): Promise<void>;
  close(): Promise<void>;
  send(frame: DaliFrame, opts?: DaliSendOptions): Promise<CallOutcome<DaliBusTransaction, DaliBusExceptionKind>>;   // puts a `sendTwice` frame on the bus twice, back to back
  readonly queue?: { readonly depth: number; readonly priorities?: boolean };   // a controller with its own frame queue states it; absent ⇒ one frame in flight, no priorities
  onTraffic(cb: (t: DaliBusTransaction) => void): void;   // every transaction observed, ours or not — §8
  health(): DaliBusHealth;                                // pull — seeds this bus's health field, answerable on demand
  onHealth(cb: (h: DaliBusHealth) => void): void;         // push — a controller with no spontaneous fault reporting just never calls this
}

interface DaliSendOptions {
  readonly deadline?: Deadline;
  readonly priority?: DaliPriority;   // only matters when `queue.priorities` is true
  readonly more?: boolean;            // the next `send` belongs to this frame: nothing from any master goes in between
}

interface DaliControllerFactory<Config> extends Configurable<Config> {   // meta, config, rules — 04 §5.1
  readonly ctrlKind: string;            // the plugin's id
  readonly acceptsTransport: readonly ('line'|'modbus')[];
  create(transport: LineTransport | ModbusTransport, config: Config, deps: { clock: Clock; log: Logger }): ReadonlyMap<number, DaliController>;
}
```

`create()` returns one `DaliController` per DALI bus the resolved config actually exposes over this one transport, keyed by `busIndex` — the controller's own numbering, never inferred, validated for contiguity, or renumbered by this driver; it's used only as an opaque map key and tail segment (§7). `dali-foxtron-ASCII` (§6) always returns a one-entry map at `busIndex: 0` — not a special case this driver branches on, just the common size of that map. An empty map is fatal at `configure()`, same tier as an unresolvable `ctrl.use`.

### 3.1. One queue per bus

Every sender on a bus — a client `SET`, the `status` poll, an `up`/`down` loop, start-up configuration, commissioning, raw `send` — goes through this driver's queue for that bus; nothing calls `DaliController.send` directly.

```ts
type DaliPriority = 'commissioning' | 'set' | 'poll';   // served in this order; FIFO inside a priority

// 64 frames waiting at most per bus; one more answers `buffer-full` (§3's DaliBusExceptionKind)
// frames in flight = controller.queue?.depth ?? 1
// a `sendTwice` frame is one `send`: the controller repeats it (§3)

queue.run([DaliFrames.setDtr(v), DaliFrames.storeDtrAsFadeTime(t)], 'set');   // one queue entry
```

Frames that belong together are one entry: `setDtr` with the frame that reads it, `enableDapcSequence` with its `dapc`. Nothing goes between them, not even a higher priority. They are sent with `more: true` on all but the last. A failed frame ends the entry: the rest is not sent.

Example: a ramp (`up`) is running and a client sets another gear: the `SET` waits for the frame in flight, then goes before the next ramp frame; a status poll never delays either.

A controller that queues or prioritises on its own (`queue` in §3) is used as it declares: the driver keeps at most `depth` frames in flight, passes `priority` on when `priorities` is true, and still orders its own backlog first. A controller's `buffer-full` is answered to the caller; nothing is retried behind its back.

A controller is a factory (04 §5.1a) and needs no kit: `create` gets its transport and `deps`. The built-in `dali-foxtron-ASCII` (§6) is a plugin in this package's own manifest; any controller is resolved through `ctx.plugins.resolve('dali-controller', ctrl.use)` (04 §6.2). This package defines the kind; its guard, `isDaliControllerFactory`, checks the shape and `ctrlKind` against the id, the same way as `isModbusKindBinder` (12 §8).

`kapsle` does not export the types of this kind (#615): the author of a controller outside this repository copies them from here.

`DaliBusExceptionKind` is this driver's own closed `domain-error` vocabulary (05 §8) for a transmission the controller itself refuses or can't complete — `'bus-collision-unresolved' | 'buffer-full' | 'controller-error'` — distinct from `'unreachable'`/`'timeout'`, which cover the controller or line simply not answering at all.

## 4. Transport

### 4.1. `line-kit`

The serial/TCP byte transport itself — `LineTransport`/`LineTransportConfig`, its reconnect policy, and its testing — is 13's own doc, not restated here. This driver's `transport.line` (§2, `kind: 'line'`) is a `LineTransportConfig` passed straight through, unwrapped; `dali-foxtron-ASCII` (§6) is what actually frames Foxtron's SOH/checksum/ETB protocol on top of the raw byte stream 13 hands it, identically for either of `LineTransportConfig`'s own serial/TCP variants. `modbus-kit`'s own RTU transport (11 §3) builds on the same package, for the same reason.

### 4.2. Modbus-backed controllers

For a controller whose `acceptsTransport` includes `'modbus'`: this driver calls 11's own `createModbusTransport(transport.modbus, ctx)` (11 §4) and hands the resolved controller factory's `create()` (§3) whatever `ModbusTransport` comes back — direct wire or relay facade, entirely `transport.modbus.kind`'s own answer (11 §4, §6); this driver never branches on it itself. This is also the natural home for a controller kind that maps *several* DALI buses onto one Modbus connection via distinct register blocks (§3's `ReadonlyMap` return exists for exactly this, worked example in §7) — no built-in controller does this yet (§13); it exists so one has somewhere real to build against without this driver reinventing Modbus.

## 5. The frame model

Fixed 16-bit DALI (Part 102) only — no DALI2 24-bit control-device frames yet (§13).

```ts
// @kapsle/driver-dali
type DaliAddress =
  | { readonly kind: 'short'; readonly address: number }    // 0-63
  | { readonly kind: 'group'; readonly group: number }       // 0-15
  | { readonly kind: 'broadcast' };

interface DaliFrame {
  readonly addressByte: number;   // uint8, wire-ready — encodes DaliAddress + the level/command selector bit
  readonly dataByte: number;      // uint8, wire-ready
  readonly sendTwice: boolean;    // set by the constructor that built this frame, per its own opcode — never a send()-time option
}

interface DaliAnswer {
  readonly garbled: boolean;      // an answer arrived but was unreadable (collision) — never "value 0"
  readonly value?: number;        // uint8; absent iff garbled
}

interface DaliBusTransaction {
  readonly forward: DaliFrame;              // what actually went on the bus — ours or another controller's
  readonly backward?: DaliAnswer;           // absent = nothing answered at all; present (garbled or not) = something did
  readonly origin: 'self' | 'other' | 'unknown';   // 'unknown' for a controller kind that can't tell (§6)
  readonly observedAt: Date;                // new Date(clock.now()) — never Date.now() (07 §4.1); same-process relative ordering only, never compared across a link
}
```

Three answer states, never conflated (08 §2's "no value yet is not value 0," restated for a bus with no memory of its own): `backward` absent (nothing answered — the standard "No" to a yes/no query), `backward.garbled` (something answered, unreadably — usually a collision), `backward.value` (a clean 8-bit answer).

### 5.1. Constructors — `DaliFrames`

One function per command, `sendTwice` baked in per IEC 62386-102's own classification (opcodes `0x20`–`0x80`, the "configuration commands" block, plus the special commands `INITIALISE` and `RANDOMISE`) — never left to a caller to get right. `PROGRAM SHORT ADDRESS` is sent twice too: the second frame writes the same address again, so it does no harm where one is enough:

```ts
// @kapsle/driver-dali — illustrative subset; every opcode below is a real IEC 62386-102 command
const DaliFrames = {
  dapc(t: DaliAddress, level: number): DaliFrame,                          // 1-254; level 0 is off(), never dapc(t,0) — §9.2
  off(t: DaliAddress, opts?: { fade?: boolean }): DaliFrame,               // fade ⇒ false (default): opcode 0x00, immediate; true: DAPC value 0x00, fades to min then off
  up(t)/down(t)/stepUp(t)/stepDown(t)/recallMaxLevel(t)/recallMinLevel(t): DaliFrame,
  enableDapcSequence(t: DaliAddress): DaliFrame,                          // opcode 0x09 — forces a fixed 200ms fade for the DAPC(s) that follow, self-expiring; sendTwice: false — §9.2
  goToScene(t, scene: number): DaliFrame,                                  // 0-15 — §13
  reset(t): DaliFrame,                                                     // sendTwice: true
  setDtr(value: number): DaliFrame,                                        // special command — no DaliAddress, sendTwice: false
  storeDtrAsFadeTime(t)/AsFadeRate/AsMinLevel/AsMaxLevel/AsPowerOnLevel/AsSystemFailureLevel(t: DaliAddress): DaliFrame,  // sendTwice: true
  addToGroup(t: DaliAddress, group: number)/removeFromGroup(t, group): DaliFrame,   // sendTwice: true
  initialise(scope: 'unaddressed' | 'all' | { shortAddress: number }): DaliFrame,   // sendTwice: true
  randomise(): DaliFrame,                                                  // sendTwice: true
  compare(): DaliFrame, withdraw(): DaliFrame, terminate(): DaliFrame,
  searchAddrH(byte: number)/searchAddrM(byte)/searchAddrL(byte): DaliFrame,
  programShortAddress(addr: number): DaliFrame,                            // sendTwice: true
  verifyShortAddress(addr: number): DaliFrame,
  queryShortAddress(): DaliFrame,
};
```

### 5.2. Paired queries — `DaliQuery<T>`

A query and how to read its own answer travel together, never authored separately — same reasoning `ValueType` already applies to a `Codec`/`ValueSchema` pair (06 §2):

```ts
interface DaliQuery<T> { readonly frame: DaliFrame; decode(a: DaliAnswer | undefined): T; }

function queryActualLevel(t: DaliAddress): DaliQuery<{ level: number } | { unknown: true }>;
function queryStatus(t: DaliAddress): DaliQuery<DaliStatusBits | { unknown: true }>;
function queryGroups0to7(t: DaliAddress): DaliQuery<{ groups: readonly number[] } | { unknown: true }>;    // group numbers, never a bitmask on this side of the boundary
function queryGroups8to15(t: DaliAddress): DaliQuery<{ groups: readonly number[] } | { unknown: true }>;   // the numbers are 8-15, not 0-7
```

No answer and a garbled one both decode to `unknown`. So does 255 (MASK) from `queryActualLevel`: the gear answers that it cannot tell its level, and `intensity` ends at 254 (§9.1).

```ts
const DaliStatusBitsCodec = Values.struct({   // the answer byte of QUERY STATUS, 1 = true
  controlGearFailure:  Values.bool(),         // bit 0
  lampFailure:         Values.bool(),         // bit 1
  lampPowerOn:         Values.bool(),         // bit 2
  limitError:          Values.bool(),         // bit 3 — the last level asked for was outside minLevel–maxLevel
  fadeRunning:         Values.bool(),         // bit 4
  resetState:          Values.bool(),         // bit 5 — every setting has its reset value
  missingShortAddress: Values.bool(),         // bit 6
  powerCycleSeen:      Values.bool(),         // bit 7 — the gear lost power earlier; it has power now, or it would not answer
});
type DaliStatusBits = Infer<typeof DaliStatusBitsCodec>;
```

The bits and their order are recalled from IEC 62386-102, not checked against its text.

A gear's real groups are the two halves together. The driver reads them into the cache at start-up (§10.1) and when a gear is saved (§11), and again before a `SET` that needs them while they are unknown: of the gear's `groups` (§9.1), of a group's `fadeTime` or `fadeRate` (§9.4). One half `unknown` ⇒ the groups are unknown: the cache holds none, no ADD/REMOVE is sent, and a `SET` of `groups` answers `unreachable`. Example: `0b00000101` for 0–7 and `0b00000010` for 8–15 → `[0, 2, 9]`; no answer for 8–15 → unknown, never `[0, 2]`.

## 6. Built-in controller: `dali-foxtron-ASCII`

Foxtron DALI232/DALI232e/DALInet/DALI2net, ASCII protocol (their own "Communication protocol", not their Modbus RTU mode — that would be a `modbus`-backed `ctrlKind`, §4.2, not this one).

Framing: `SOH (0x01) | data (ASCII hex pairs) | checksum (ASCII hex pair) | ETB (0x17)`; checksum is the one's complement of the data bytes' sum mod 256, `0xFF - (sum % 0x100)`: data `01 00 10 FF 10` gives `0xDF`. Message types used: `11`/`13`/`14` (sender-differentiated send/receive) in preference to `1`/`3`/`4` — the only way `DaliBusTransaction.origin` can distinguish `'self'` from `'other'` rather than falling back to `'unknown'`. Type `5` (bus fault/mains/buffer/checksum/invalid-command) ends a waiting `send` (§6.1) and sets the health (§6.2).

The converter itself does the repeating and the grouping, in the parameter byte of message `11`: bit 0 (`2x`) for a `sendTwice` frame, bit 1 (`S`) for a frame sent with `more`. A sequence that stops early is closed with message `10`. The controller declares no `queue` (§3): one frame is in flight, the converter's own message queue is not used. Serial: 19200 baud, 8 data bits, even parity, 1 stop bit, DTR held on by `line-kit` (13 §3) — this converter is DTR-powered when it has no external supply. TCP (`DALInet`/`DALI2net`): identical ASCII messages over a plain socket, port 23 (bus 1) or 24 (bus 2) — no separate framing, confirming `line-kit`'s "one byte pipe, protocol decides framing" split was the right cut.

Every physical bus this family exposes is its own TCP port (or, for `DALI232`/`DALI232e`, its own serial port) — never two buses sharing one connection — so this controller kind always returns a one-entry `ReadonlyMap` at `busIndex: 0` (§3). `DALInet`'s second bus, where the hardware has one, is a second driver instance pointed at port 24 (§7's second worked example), not a second entry here.

### 6.1. Outcome of a `send`

The first of these ends it:

| What happens | Outcome |
|---|---|
| the line is not open or does not take the message | `unreachable`, at once |
| message `13` or `14` with this frame | success |
| message `14` with bit length 0: our frame was unreadable on the bus | `bus-collision-unresolved` |
| message `5`, code 4 | `buffer-full` |
| message `5`, codes 1–3, 5 and 6 | `controller-error` |
| 500 ms have passed since the write, also when the line dropped | `timeout` |

- The 500 ms are fixed, as the default of Modbus TCP (11 §4). A `deadline` can only shorten them. Nothing is sent again.
- A `13` or `14` with another frame does not end the wait. It is a late confirmation: it goes to `onTraffic` as `'self'`, also when no `send` waits, so the cache still learns of it (§10).
- The protocol does not say if a `2x` frame is confirmed once or twice. The first confirmation ends the `send`. After it, another one with the same frame is the second and is dropped, unless a new `send` of that frame waits.
- A message whose DALI frame is not 16 bits long has no `DaliFrame` (§5), so it never goes to `onTraffic`.

```text
write  0B 00 10 FF 20 01     RESET to all gears, 2x
read   0E 10 FF 20           success, and one transaction to onTraffic
read   0E 10 FF 20           dropped
read   04 10 FF 20           another master's RESET: to onTraffic as 'other'
```

### 6.2. Health

| What happens | `state` | `detail` |
|---|---|---|
| nothing yet | `unknown` | |
| a readable `3`, `4`, `13` or `14` (bit length not 0); code 0 | `online` | |
| code 1 | `offline` | `short-circuit` |
| code 2 | `offline` | `mains-voltage` |
| code 3 | `offline` | `unsuitable-power-supply` |
| code 4 | `degraded` | `buffer-full` |
| code 5 | `degraded` | `checksum-error` |
| code 6 | `degraded` | `invalid-command` |
| a `send` ends with `timeout`, or the power status is not answered within 500 ms | `degraded` | |
| the line is not open | `offline` | |

- A state stays until another row applies, but `degraded` never replaces `offline`. Example: without bus power every `send` times out, and the health still says `short-circuit`.
- `probing` is not used. `lastGoodAt` is the time of the last `online` row. `onHealth` is called when `state` or `detail` changes.
- Message `5` reports events, not the present state. So the controller asks for the power status (message `6`, item 3) in `open()` and each time the line has opened again. The value in the answer, message `7`, counts as the code of a message `5`: `06 03` → `07 03 00 01` is code 1. `open()` does not wait for the answer.
- `line-kit` does not push its state (13 §5): until `close()`, the controller looks at `line.health()` every 5 s, as often as Modbus probes a unit (11 §4). A new `lastOpenAt` means that the line has opened again.

## 7. Addressing and multi-bus

One driver instance owns exactly the set of DALI buses reachable through the one transport it was configured with (§2, §4) — usually one, occasionally more when a controller kind multiplexes several logical buses over one shared transport (§4.2). How many, and how each is reached, is entirely the resolved `DaliControllerFactory`'s own business (§3); this driver just binds whatever `busIndex → DaliController` map it gets back.

Bus index is always part of the tail for anything bus-scoped, even when there's only one bus (`bus.0`) — a uniform grammar, never conditional on how many buses a given instance happens to have, the same "don't special-case the common size" reasoning 09 §3.4 already applies to a single-field `Device`. Commissioning is the one deliberate exception:

| Tail | Device / methods | Scope |
|---|---|---|
| `bus.<i>.raw` | `DALI_RAW` (`send`, `traffic`, `health`) | one bound per bus — §8 |
| `bus.<i>.gear.<0-63>` | `DaliGear` | one per gear, per bus — §9.1 |
| `bus.<i>.group.<0-15>` | `DaliGroup`, all 16 always bound | one set per bus — §9.4 |
| `commissioning` | `discoverNextDevice`/`setShortAddress`/`freeShortAddress`/`freeAllShortAddresses`/`saveDevice`/`removeGear` | **not** bus-indexed by tail — every method takes `busIndex` as its own first argument instead — §11 |

**Groups** (09 §3.8), for a UI without an Inspector view for `dali` (34 §4.1), or in that view's generic tab:

| Group | Label | Holds |
|---|---|---|
| `bus.<i>` | Bus <i> | `bus.<i>.raw` |
| `bus.<i>/gear` | Gear | `bus.<i>.gear.*`, parent `bus.<i>` |
| `bus.<i>/group` | Groups | `bus.<i>.group.*`, parent `bus.<i>` |
| `driver` | Driver | `commissioning` |

Its session state (§11) is naturally keyed by `busIndex` internally (`Map<busIndex, CommissioningSession>`), and every one of its methods already names a specific address as an argument — adding `busIndex` alongside it is simpler than multiplying six methods across N tails for no addressing benefit, since nothing subscribes to a commissioning method the way it subscribes to a reading. The data-plane devices get the opposite treatment because that's exactly what driver-kit's own `$introspect`/wildcard machinery (09 §4/§7) already expects an address, not a parameter, to iterate over: `bus.0.gear.*` is an ordinary wildcard subscribe (09 §7); nothing here invents a bus-spanning one (`bus.*.gear.5`) — a client wanting "every gear on every bus" subscribes once per bus it already knows about from `$introspect`.

### 7.1. Worked examples

**One controller, two buses sharing one transport** — a Modbus gateway mapping two DALI buses onto two register blocks of the same connection; `ctrl`'s own shape is this controller kind's business, never this driver's:

```yaml
drivers:
  DALI1:
    type: dali
    ctrl:
      use: acme.dali-modbus-2bus
      config:
        unitId: 1
        buses:
          - { index: 0, registerBase: 0 }
          - { index: 1, registerBase: 1000 }
    transport: { kind: modbus, modbus: { kind: modbus-tcp, host: 10.0.0.5, port: 502 } }
```

`acmeDaliModbus2BusController.create(transport, ctrlConfig, deps)` opens the one `ModbusTransport` and returns `Map { 0 => DaliController, 1 => DaliController }` — two controllers, one connection. Resulting addresses, all under the one driver id:

```
DALI1:bus.0.raw            DALI1:bus.0.gear.5            DALI1:bus.0.group.2
DALI1:bus.1.raw            DALI1:bus.1.gear.5            DALI1:bus.1.group.2   # a different physical gear/group from bus 0's, despite the same number
DALI1:commissioning        # one tail for both buses — discoverNextDevice({busIndex:1}) runs a session scoped to bus 1 only
DALI1:$health              # aggregate — degraded if either bus is (§7.2)
```

**Two independent physical connections** — `DALI2net`'s two TCP ports, for contrast: not one instance with two buses, just two ordinary single-bus instances, same as any other independent line:

```yaml
drivers:
  DALI_BUS1: { type: dali, ctrl: { use: dali-foxtron-ASCII }, transport: { kind: line, line: { kind: tcp, host: 10.0.0.9, port: 23 } } }
  DALI_BUS2: { type: dali, ctrl: { use: dali-foxtron-ASCII }, transport: { kind: line, line: { kind: tcp, host: 10.0.0.9, port: 24 } } }
```

```
DALI_BUS1:bus.0.gear.5     DALI_BUS2:bus.0.gear.5   # the driver id already disambiguates — bus.0 in both, by construction
```

The tail grammar is identical either way; what differs is only whether one controller hands back a multi-entry bus map from one transport, or several driver instances each get their own one-entry map.

### 7.2. Health

`$health` (05 §3) is driver-scoped and singular, so it never carries a specific bus's own detail. `bus.<i>.raw`'s `health` field (§8) is that one bus's current `DaliBusHealth`, fed directly from its own `DaliController.health()`/`onHealth()` (§3). `$health` itself (05 §3: `{ state, since, detail? }`) is this driver's own aggregate across every bound bus — the worst state present, `online` → `ok`, `unknown`/`probing`/`degraded` → `degraded`, `offline` → `offline` — for a client that only wants "is this instance healthy at all" without enumerating buses first.

## 8. Raw bus access

```ts
export const DALI_RAW = device('dali.raw', {
  send:    method('mutates', DaliBusTransactionCodec, DaliFrameCodec, { errorKinds: DALI_BUS_EXCEPTION_KINDS }),
  traffic: reading(DaliBusTransactionCodec, { subscribe: true }),   // GET = last observed transaction (memory, legal per 08 §2); subscribe = every one since
  health:  reading(DaliBusHealthCodec, { subscribe: true }),     // this bus's own — §7.2
});
```

Bound once per bus, at `bus.<i>.raw` (§7) — never a single shared instance, even though one physical transport may underlie several.

## 9. Stored gears and groups

### 9.1. `DaliGear` — `bus.<i>.gear.<0-63>`

`@`'s own schema can't be primitive once siblings exist (09 §3.4) — so intensity lives inside a one-field struct, not bare:

```ts
const DaliGear = device('dali.gear', {
  '@':            channel(Values.struct({ intensity: Values.uint8({ min: 0, max: 254 }) }), { subscribe: true, set: DaliLevelSetCodec }),
  fadeTime:       channel(Values.uint8({ min: 0, max: 15 })),
  fadeRate:       channel(Values.uint8({ min: 0, max: 15 })),
  minLevel:       channel(Values.uint8()),
  maxLevel:       channel(Values.uint8()),
  powerOnLevel:       channel(Values.uint8()),
  systemFailureLevel: channel(Values.uint8()),
  groups:         channel(Values.array(Values.uint8({ min: 0, max: 15 }))),   // array of group numbers, never a bitmask — SET diffs old vs new into ADD/REMOVE-GROUP; always this gear's own bus (§7) — group numbers don't cross buses
  status:         reading(DaliStatusBitsCodec, { subscribe: true }),           // lamp/ballast failure — the one field the sparse poll exists for, §10
  dimming:        reading(Values.string({ enumValues: ['up', 'down', 'none'] }), { subscribe: true }),
});
// same tail, method fields:
//   up()/down(): starts a repeating command — §9.3
//   stop(): cancels it
```

`DaliLevelSetCodec = Values.struct({ intensity: Values.uint8({min:0,max:254}), instant: Values.bool({ default: false }) })`.

### 9.2. `intensity` — 0 is categorically off, never "a low level"

`intensity: 0` and `minLevel` are different things (a ballast's configured floor is never `0` in practice, and `1..254` is "on" regardless of where it sits relative to `minLevel`). `SET({intensity: 0, instant})` maps to `off(t, {fade: !instant})` — immediate `OFF` (opcode `0x00`) when `instant`, DAPC-fade-to-min-then-off otherwise. `SET({intensity: n > 0, instant})` maps to `dapc(t, n)` directly when `!instant`; when `instant`, it's `enableDapcSequence(t)` → `dapc(t, n)` — the gear uses a fixed 200ms fade for this DAPC regardless of its configured `fadeTime`, and the override expires on its own 200ms later, so there's nothing to restore and no failure mode where a botched write leaves `fadeTime` wrong. `fadeTime`'s own configured value (§9.1's `fadeTime` channel) is never touched by an `instant` write. This is 200ms, not a true 0ms snap — the only way to get an actual instant transition is `fadeTime=0` itself, which is what the DALI standard's own fade-time scale calls "no fade"; that's a real fallback (`setDtr(0)` → `storeDtrAsFadeTime(t)` → `dapc` → restore, the DTR-save/restore dance) but not the default, since `ENABLE DAPC SEQUENCE` covers the practical "instant-ish" case at a sixth of the cost and none of the restore risk (§13).

A successful `SET`'s own requested value is written straight into the cache — §10 says why a read-back isn't needed. `status`'s own `lampPowerOn` bit is the one thing that can disagree with a `SET` that reported success (the ballast refused for a reason the bus transaction itself can't see, e.g. a burnt-out lamp) — that disagreement surfaces through `status`, never by second-guessing `@`.

### 9.3. `up`/`down`/`stop`/`dimming`

`UP`/`DOWN` are each a single ~200ms ramp-and-stop, not a continuous action (per the standard's own timing) — continuous dimming is this driver re-issuing the same command back-to-back. `up()`/`down()` starts a `scheduleRepeating(clock, 200ms, 'skip', ...)` loop (each send is a `'set'`-priority queue entry) that keeps sending the same command until one of these ends it:

- `stop()` is called, or a 10 s deadline passes;
- a `SET` of `@`, of the gear or of a group it is a current member of (21-01 §3.1, §9.4);
- the gear's own cached intensity is at `maxLevel` or above (`up`), at `minLevel` or below (`down` — `DOWN` never crosses into off, matching §9.2's off/minLevel split). This is checked before every frame, the first one too. While the intensity or the limit is unknown, it does not end the loop.

`dimming` reflects `'up'|'down'|'none'` for exactly as long as the loop runs, emitted on every transition.

**The level during a loop is not known.** `UP`/`DOWN` have no backward frame, and the driver neither asks nor estimates: mid-loop only the traffic tap changes the cached intensity. So a loop usually ends by `stop()` or after 10 s; a gear that reaches its limit earlier stays there, and further frames do nothing.

One `queryActualLevel` updates the cache 200 ms after the last frame, when its ramp is over. It is not sent when a `SET` of `@`, the gear's or such a group's, has succeeded since that frame — its value is the cache (§10), and the gear may still be fading — or when a new loop has started, which ends with its own.

```text
cache 100, maxLevel 254   up()      → dimming 'up'; UP every 200 ms; intensity stays 100
                          stop()    → dimming 'none'; 200 ms after the last UP: queryActualLevel → 187, emitted
```

### 9.4. `DaliGroup` — `bus.<i>.group.<0-15>`, all 16 always bound

Mirrors `DaliGear`'s `@`/`fadeTime`/`fadeRate`/`powerOnLevel`/`systemFailureLevel`/`up`/`down`/`stop`/`dimming` exactly, on the same bus as its members (a group number is local to one bus — bus 0's group 3 and bus 1's group 3 are unrelated). Differs in three ways. The level after `up`/`down` is read from the members (below). `minLevel`/`maxLevel` are `reading`-only here (never `channel`) — computed live as the lowest `minLevel`/highest `maxLevel` over the group's own current members, unknown with no current member or while one member's limit is unknown, never written through this field directly (a group-addressed `STORE DTR AS MIN/MAX LEVEL` is still reachable via `DALI_RAW.send` if genuinely needed — this convenience field just isn't how). And a group's own `@`/`fadeTime`/`fadeRate`/`powerOnLevel`/`systemFailureLevel` cache is **sticky**: set only by a direct write to the group or after its own `up`/`down`, never by a broadcast, never re-derived from a member's own later, individually-addressed change — but the reverse direction does propagate: a successful group `SET` writes the same value into every current member gear's own cache too (from `groups`, §9.1) and emits for each, so a client watching one gear stays in sync without polling. No `groups`/`status` fields — a group has no failure state of its own to report.

**Current members** are the saved gears on this bus that have the group in their real groups (§5.2) or, while those are unknown, in their record (§11.1). A group `SET` of `fadeTime` or `fadeRate` first reads the groups of every saved gear where they are unknown, because these two fields are also written to the members' records. Other group `SET`s use what is known and read nothing.

A gear whose groups stay unknown, and that has none in its record, is not a member: its cache and record stay, and the group `SET` goes on. A silent gear most likely did not hear the group's frames either, so its record still matches it.

**The level after a group's `up`/`down`.** All members answer a group-addressed query at once, which is garbled when they differ (§5). So the group itself is never queried:

- Each `UP`/`DOWN` sent to the group makes the group's cached `intensity` unknown: `GET` answers `unreachable`, no event is sent, and the loop goes on (§9.3).
- 200 ms after the last frame, each current member gets one `queryActualLevel`, one at a time, which updates its own cache. The rules of §9.3 for not sending it apply to the group's `@` and loop, and to each member's own.
- When every current member has answered the same level, it is the group's `intensity` too. Otherwise that stays unknown until a `SET` or a tapped level.

```text
maxLevel 254; group.2 SET 254, down(), stop()   → gears 5 and 7 are queried
          both answer 180         → gears and group: 180, emitted
          180 and 176             → gear 5: 180, gear 7: 176, group unknown
group.2 up()                      → UP is sent in both cases
```

**A group `SET` of `@` during a loop** ends the loop of the group and of every current member, as the gear's own `SET` does. A `SET` of one member's `@` does not end the group's loop, which also drives the others.

A group `SET` of `powerOnLevel` or `systemFailureLevel` sends the same commands as the gear's own (§9.1), group-addressed. A gear that is also written through its short address, or through another group, keeps whichever was written last — the administrator's to avoid.

## 10. Cache model

A DALI bus is slow (~1200 bps) and shared with other masters (DALI is explicitly multi-master, §6) — scanning every gear the way `hw-modbus-kit`'s `ScanCache` scans registers (12 §9) would congest it, not just waste cycles. So the update strategy inverts hw-modbus-kit's own default:

- **A successful `SET`'s own requested value is the cache update.** No read-back `QUERY ACTUAL LEVEL` round trip after a plain write — the bus transaction's own success is the confirmation, per the design note that started this section.
- **The raw traffic tap (§8) freshens the cache reactively, best-effort.** A `DaliBusTransaction` this driver recognizes as addressed to a known gear/group on that same bus (any origin) updates that field's cache the same way a `SET` would, for a group also its current members' (§9.4) — this is how another controller's or a wall switch's change is ever seen at all, short of polling. A transaction never crosses buses: it only ever updates the cache of the bus it was actually observed on.
- **The one genuine background poll is sparse and narrow: `status` only**, per bus — lamp/ballast failure is the one thing neither a `SET`'s own success nor the traffic tap can ever surface, since nothing generates bus traffic for a lamp quietly failing on its own. A round runs at start and then every 5 minutes (`scheduleRepeating`, `'skip'`); the interval is fixed, with no config key. It sends one `queryStatus` per saved gear, each when the one before is done: 64 at once would fill the queue (§3.1), and a client's `SET` would get `buffer-full`.
- **Staleness** (`08 §2`'s "no value yet ≠ value 0", carried over from `hw-modbus-kit`'s `polled` convention) means "never yet confirmed by any of the above," not "older than N seconds" — the same definition 12 §9 already settled on, just fed by different sources here.

### 10.1. Startup

For every gear and group with a record in the KV-store (§11.1) on `configure()` (09 §3.9's replay), this driver **re-pushes its configuration** — `fadeTime`, `fadeRate`, `groups`, each only when it is stored — to its own bus, as `'poll'`-priority queue entries. Groups go first, then gears: a gear's record holds what was written to it last (§11.1). What to send is taken from the record when the entry's turn comes, not when start-up begins: a client's `SET` goes before the waiting re-push (§3.1), which must not undo it. `groups` is sent as the difference (§9.1) from the gear's real groups (§5.2).

The real groups of every saved gear are read, same priority, also when its record has no `groups`: a group must know its members (§9.4).

It **never pushes `intensity`**: a restart of kapsle does not change a light. The level of every saved gear is read back (`queryActualLevel`, same priority) instead. A group's is not (§9.4): it is unknown until a `SET`, a tapped level or its own `up`/`down`. Example: kapsle restarts at 03:00 while a gear is off — the gear stays off, and the cache learns level 0 from the read-back.

## 11. Device management and commissioning

Listing is `$introspect`/`kit.list()` (09 §3.6) — never a bespoke method; the device table already says which buses exist and what each one has bound, so a second listing call would only duplicate it. Binding is dynamic, user-data-backed (09 §3.9, KV-store per 10): `saveDevice(busIndex, shortAddr, label?)` binds `bus.<busIndex>.gear.<shortAddr>`; `removeGear(busIndex, shortAddr)` unbinds it. Both persist immediately (§11.1), replayed at the next `configure()`. For a newly bound gear `saveDevice` also queues a read of its real groups (§5.2) as `'poll'`, and answers without waiting for it: a gear without power can be saved.

Addressing workflow, `method`s on a single, non-bus-indexed `commissioning` tail (§7):

```ts
interface CommissioningSession { readonly initialisedAt: Date; /* + resumable search-address bounds, the device found last */ }
// one per busIndex, held internally by this driver — never exposed as its own tail

const DiscoverResult = Values.union('outcome', {
  found: Values.struct({ randomAddress: Values.uint32() }),   // 24 bits; tells two found devices apart
  none:  Values.struct({}),                                   // no device is left to find
});
```

`discoverNextDevice` answers `DiscoverResult`, every other method `Values.void`. The methods that send frames declare `DALI_BUS_EXCEPTION_KINDS` (§8) as `errorKinds`; `setShortAddress` adds `'no-device'` and `'verify-failed'`.

Every method below takes `busIndex` as its first argument; an argument naming a bus this instance's own controller map (§3) doesn't have is `bad-payload`, before any transport call.

`discoverNextDevice(busIndex)` runs `initialise('unaddressed')` + `randomise()` on that bus only if no session is active for it or the active one's `initialisedAt` is older than the standard's own 15-minute `INITIALISE` validity (checked against this driver's own `Clock`, never a raw `Date.now()` comparison) — every other call resumes that bus's own `COMPARE`/`WITHDRAW` binary search on the random search address from where the previous call left it, answering `found` with the next lowest-address device (or `none`, ending that bus's session with `terminate()` rather than waiting out the 15 minutes). A device found before that got no short address is withdrawn first, so one session never answers the same device twice. It's a `method`, and a real candidate for `reportProgress` (05 §7.2) — a full narrowing pass is many bus round trips.

`setShortAddress(busIndex, addr)` runs `programShortAddress(addr)` then `verifyShortAddress(addr)` against the device that bus's active session found last, then `withdraw()`s it to move on.

- `no-device`: there is no such device — no session, one older than the 15 minutes, or the last device found already has its address. Nothing is sent.
- `verify-failed`: nothing answered `verifyShortAddress`. The device is not withdrawn, so the call can be repeated.

If `bus.<busIndex>.gear.<addr>` is already `saveDevice`'d (a re-commissioned replacement reusing a known address), this immediately re-runs §10.1's startup reconciliation push for it — the newly-addressed hardware is not assumed to already match what the old one had.

`freeShortAddress(busIndex, addr)` — `setDtr(0xFF)` then, addressed to `addr` on that bus, `storeDtrAsShortAddress`. `freeAllShortAddresses(busIndex)` — the same pair, broadcast on that bus.

### 11.1. What the KV-store holds

One record per saved gear, and one per group whose `fadeTime` or `fadeRate` was set. The key is the device's tail: `bus.0.gear.5`, `bus.0.group.2`.

```ts
interface GearRecord  { label?: string; fadeTime?: number; fadeRate?: number; groups?: readonly number[] }
interface GroupRecord { fadeTime?: number; fadeRate?: number }
```

- `saveDevice` creates the record with `label` only; on a saved gear it changes the label and keeps the rest. `removeGear` deletes it.
- A successful `SET` of one of these fields writes the record before it answers. The traffic tap (§10) and the re-push (§10.1) write none.
- A group `SET` of `fadeTime` or `fadeRate` writes the group's record and those of its current members (§9.4) in one `batch` (10 §3), as it does their caches.
- No level is stored: not `intensity`, `minLevel`, `maxLevel`, `powerOnLevel` or `systemFailureLevel`.

Example: gear 5 is in group 2. `gear.5.fadeTime` SET 2, then `group.2.fadeTime` SET 5 → both records hold 5. Then `gear.5.fadeTime` SET 3 → the gear's holds 3, the group's still 5. A restart sends 5 to the group, then 3 to the gear. It is the same when another tool put gear 5 in the group and its record has no `groups`: the driver has read them.

## 12. Testing

Tier 1, against a `FakeLineTransport` (13 §7.1) and a `FakeDaliController` (§12.1) (no hardware, no real serial port):

- Frame constructors: each constructor in §5.1 sets `sendTwice` as §5.1 says; a `sendTwice` frame is one `send`.
- Sequences: `setDtr` and the frame that reads it are sent with `more` on the first; a `'commissioning'` frame queued in between goes after both; a failed first frame sends nothing more.
- `off(t, {fade:false})` issues opcode `0x00` in command form, never a DAPC value-`0x00` frame; `off(t, {fade:true})` is the reverse.
- Instant nonzero `SET`: asserts exactly `enableDapcSequence → dapc` on the fixture transport's own call log — never the DTR dance — and that `fadeTime`'s own cached value is untouched by it.
- `DaliBusTransaction.observedAt` comes from a `FakeClock`, never real wall time — advancing the fake clock changes it deterministically.
- Answer classification: no `backward` at all, `backward.garbled`, and `backward.value` are three distinct, correctly-decoded fixture cases — never conflated (08 §2's rule, exercised here).
- Cache: a `SET`'s own success updates `@` with no fixture "read-back" call ever issued; a fixture traffic-tap transaction addressed to a known gear updates its cache the same way; `status`'s poll is the only recurring fixture-transport traffic in an otherwise idle test: one `queryStatus` per saved gear at start and again after 5 minutes, never two of them waiting.
- Group propagation: a group `SET` updates every current member's own cache and emits per-member events; a later individual gear `SET` never retroactively changes the group's own sticky cache.
- Tap and groups: a tapped level to a group address updates the group and its current members; a tapped broadcast updates the gears and no group.
- Group aggregate `minLevel`/`maxLevel`: recomputed correctly as membership changes, unknown with no member or one unknown limit, rejected as a `SET` target (read-only).
- Group `up()`/`down()`/`stop()` (§9.4): after the first frame the group's `intensity` is `unreachable`; 200 ms after the last one each current member is queried once, never two waiting, and no query goes to the group address. Equal answers set the group's level; different ones, or a silent member, leave it unknown and the next `up()` sends a frame. A successful group `SET` ends the loop with no query. A member whose own `@` was `SET` after the last frame is not queried.
- A group `SET` of `@` ends a member's running loop: with no query when it succeeds, with one when it fails. A member's own `SET` leaves the group's loop running.
- `up()`/`down()`/`stop()`: `dimming` transitions `'none'→'up'→'none'` correctly; a fixture gear already at `maxLevel` never issues a first `up()` frame at all; `stop()` mid-sequence issues exactly one `queryActualLevel` to reconcile, 200 ms after the last frame. The loop's own frames cause no `queryActualLevel` and no `intensity` event; a tapped level at the limit ends the loop; with an unknown limit it ends after 10 s; a successful `SET` of `@` ends it with no query, a failed one with one.
- **Multi-bus:** a fixture `DaliControllerFactory` returning a 2-entry map binds `bus.0.raw`/`bus.1.raw` and each one's own `gear`/`group` tails independently; a fixture transaction observed on bus 0 never updates bus 1's cache, even addressed to the same short address.
- **`$health` aggregation:** bus 0 `degraded` + bus 1 `online` ⇒ this driver's own `$health` reports `degraded`; both `online` ⇒ `online`; `bus.<i>.raw.health` always reflects only its own bus's `DaliController`, never the aggregate.
- Commissioning: two sessions (one per `busIndex`) are tracked independently — a `discoverNextDevice(0)` mid-session never affects `discoverNextDevice(1)`'s own state; a `busIndex` not in the fixture's own bus map is rejected as `bad-payload` before any transport call, for every commissioning method; a second `discoverNextDevice(busIndex)` inside that bus's own 15-minute window issues no `initialise`/`randomise` frames, one issued after the fixture clock advances past it does; `setShortAddress` against an address already `saveDevice`'d triggers §10.1's reconciliation push, asserted via the fixture transport's call log.
- Commissioning answers (§11): `found` carries the random address; two calls in a row answer two devices; with none left the answer is `none`; `setShortAddress` with no found device answers `no-device` and sends nothing; no answer to `verifyShortAddress` is `verify-failed`, and the repeated call works.
- Status and level queries (§5.2): each status bit alone sets its own field and no other; a level of 0 and of 254 is a level, 255 is unknown.
- Groups query (§5.2): both halves give one array; one half silent or garbled is unknown, and a `SET` of `groups` that needs it answers `unreachable` with no ADD/REMOVE frame sent.
- Group members (§9.4), for a saved gear whose record has a `fadeTime` but no `groups`, and which is in group 2 on the bus: its groups are read at `configure()`, those of a new gear after `saveDevice`; `group.2.fadeTime` SET 5 writes its record too, and after a restart the last `fadeTime` sent to it is 5. The same when it is silent at start-up and answers at the group `SET`. When it stays silent, the `SET` succeeds and its cache and record are unchanged; with group 2 in its record it counts as a member. A group `SET` of `@` sends no groups query.
- Startup reconciliation: a fixture gear restored from a KV fixture is re-pushed to its own bus's transport at `configure()`, not merely re-cached; only stored values are pushed, groups before gears, never a level; the levels of the gears are read, a group's is `unreachable`; a `SET` of `fadeTime` while the re-push waits is not undone by it, on a gear and on a group.
- Records (§11.1): a successful `SET` of `fadeTime`, `fadeRate` or `groups` is in `FakeKv` before the answer, a failed one is not; a `SET` of a level and a tapped transaction store nothing; a group `SET` writes its own and its members' records in one `batch`; `saveDevice` on a saved gear keeps its `fadeTime`; `removeGear` deletes the record.
- `dali-foxtron-ASCII`: checksum computed and verified against the datasheet's own worked example (11's own precedent for citing a vendor example verbatim); type-11/13/14 correctly resolve `origin: 'self'`; `sendTwice` and `more` set the `2x` and `S` bits of message `11`; a sequence cut short sends message `10`; type-5 sub-codes map onto the right `DaliBusHealth.detail`; `create()` always returns a one-entry map at `busIndex: 0`.
- `dali-foxtron-ASCII`, outcomes (§6.1): each row of the table; a shorter `deadline` ends the `send` earlier, a longer one does not extend it; after a `timeout` the frame was written once; a confirmation of another frame, and a late one, go to `onTraffic` and end no wait; a `2x` frame gives one transaction with one confirmation and with two, and the same frame sent again succeeds in both cases; a 24-bit frame does not reach `onTraffic`.
- `dali-foxtron-ASCII`, health (§6.2): each row of the table; a `timeout` after code 1 leaves `offline` with `short-circuit`; the power status is asked once in `open()` and once after the line dropped and came back; with the line down at `open()`, once after it came up; `onHealth` is not called when nothing changed.

### 12.1. Fakes

In `driver-dali/testing` (`basics/03-Testing.md` §1.1.6). `FakeDaliController` implements `DaliController` (§3) and is scripted: the driver's queue, cache and sequences are what is under test, so a test says what the bus answers.

```ts
class FakeDaliController implements DaliController {
  constructor(opts?: { queue?: { depth: number; priorities?: boolean } })   // absent ⇒ one frame in flight, as the interface says
  reply(match: Partial<DaliFrame> | ((f: DaliFrame) => boolean),
        outcome: CallOutcome<DaliBusTransaction, DaliBusExceptionKind>): void   // first match wins; a frame nobody matches throws in the test
  traffic(t: DaliBusTransaction): void          // `onTraffic`: a transaction on the bus that is not ours
  health(h: DaliBusHealth): void                // sets `health()` and calls `onHealth`
  hold(match: Partial<DaliFrame> | ((f: DaliFrame) => boolean)): () => void   // `send` stays pending until the returned function runs
  readonly sent: readonly ({ frame: DaliFrame } & DaliSendOptions)[]   // in order
  readonly state: 'new' | 'open' | 'closed'
}

class FakeDaliControllerFactory implements DaliControllerFactory<unknown> {
  constructor(buses: Record<number, FakeDaliController>)                    // `busIndex` → controller
  readonly created: readonly { transport: unknown; config: unknown }[]
}
```

No contract suite: `DaliController` has several real implementations, and each is tested against the interface's rules on its own transport (§6 for `dali-foxtron-ASCII`, on a `FakeLineTransport`).


- **DALI2** — 24-bit control-device forward frames (Part 103 and the 2xx device-type parts), memory-bank access, `ENABLE DEVICE TYPE x`.
- **Scenes** — `GO TO SCENE`/`STORE DTR AS SCENE`/`REMOVE FROM SCENE` are in `DaliFrames` (§5.1) but nothing binds them to a device field yet.
- **Colour (device type 8)** — Foxtron's own Modbus register map already models RGBWAF and Tc for a Modbus-mode gateway; a `dali-foxtron-modbus` controller kind would be the natural first consumer, not built here.
- **A Modbus-backed controller kind** — §4.2 states the transport seam and §3's `ReadonlyMap` return already accounts for one exposing several buses (§7.1's first worked example); no built-in controller exercises either yet.
- **A true 0ms snap** — `ENABLE DAPC SEQUENCE` (§9.2) gets a nonzero instant `SET` to a fixed 200ms fade, not an actual `fadeTime=0` transition; nothing in this document exposes the DTR-save/restore route to get a genuine 0ms snap, since no real use case has needed one yet over 200ms.
