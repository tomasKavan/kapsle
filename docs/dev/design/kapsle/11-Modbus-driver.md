# 11 — Modbus driver

## 1. Scope

The shared ancestor of the onboard and Modbus I/O drivers (14, 15): everything Modbus, nothing Unipi-model-specific. Transport, framing, correlation, timing, batching and breakers live here; a hardware definition — what a register means, which model has which sections, how multi-register values group — never does. That split is what stops 14 and 15 from drifting into two independent implementations of the same wire protocol.

Two ways this file gets used. Standalone, configured directly (`type: modbus-kit`), it's the Raw Relay Driver (§6): it owns one transport and exposes it raw, function-code by function-code — the only place this file's own endpoints get bound, and the only kind of instance a `modbus-relay` or `modbus-remote` transport config (§4) can ever name. Embedded, it's not a driver at all — just the engine, constructed and held directly by whatever driver owns or relays a transport, which builds its own typed endpoints on top and never touches a raw endpoint (§7).

This package also hosts `hw-modbus-kit` (12) — the binder that turns a `hw-definitions`-resolved definition into bound `driver-kit` devices, for `driver-onboard` and `driver-modbus-io` alike. It's a distinct concern from everything else in this file, kept in its own `src/hw-modbus-kit/` subpath rather than blended in: this file stays "everything Modbus, nothing hardware-specific," 12 is "everything hardware-specific, on top of this file's own transport."

## 2. Modbus library: wrap, don't reinvent

`modbus-serial`, behind this file's own `ModbusTransport` — never used raw, and never reimplemented from scratch. No current JS library has the one bug that would justify writing a framer from nothing (pymodbus's transaction-id correlation overflow), and Modbus's own framing looks simpler than it is: two of the largest JS industrial consumers (`node-red-contrib-modbus`, an ioBroker adapter) each got burned by the same shared libraries and ended up forking or rewriting rather than patching around it. `modbus-serial` is the still-maintained option with the best post-match validation (unit id, function code, length and CRC, all checked after a match), and it already sits on `serialport`; this package's own serial handling is `line-kit`'s (§3), not a separate decision.

What it doesn't do safely, and what this file's own wrapper supplies:

- A per-line async mutex — one request at a time on a transport, RTU and TCP alike, never one per slave or per caller; the library has no queue of its own, and its internal state is single mutable slots a second overlapping request destroys.
- RX flush before every RTU request: `flush()` of the line (13 §2), then this package's own receive buffer is emptied. Without it, a response that arrives late for a request that already timed out gets silently returned as the *next* request's answer — valid CRC, matching unit id, matching function code, wrong data. On TCP only the receive buffer is emptied, so the rest of a broken reply does not spoil the next one.
- A strict gate on every reply, before any byte is consumed from the buffer: unit id, function code (plain, or marked as an exception), length and CRC; on TCP the transaction id in place of the CRC. A reply that fails it is ignored, and the request waits on until its deadline (§5).
- t3.5 inter-transaction pacing on RTU, derived from baud rate — no maintained library implements this. It is 3.5 characters of 11 bits, `38.5 / baudRate` seconds, and a fixed 1.75 ms above 19200 baud (Modbus over serial line): 4.0 ms at 9600, 2.0 ms at 19200, 1.75 ms at 115200.
- An outer deadline via the same `Deadline`/`AbortSignal` machinery every other call in this codebase uses (07 §6) — the library's own cancellation clears timers without rejecting, which would otherwise leave a promise permanently unsettled.
- Reconnecting: `line-kit` does it (13 §5), never the engine, and the library's own `isOpen()` and `close` event are not used. A line that is open while no unit answers is not reopened; the probes of §4 find the units again.
- No retry behind the caller's back: a failed request is answered as failed (§4), and a write is never sent twice.

TCP needs almost none of this on top: MBAP framing is length-prefixed and unambiguous, and the library's own handling of it is correct.

## 3. Serial ports are not a separate decision

RTU's serial-port handling comes from `line-kit` (`@kapsle/line-kit`, 13) — a small, protocol-agnostic serial/TCP byte transport this package shares with `driver-dali` rather than wrapping `serialport` a second, independent time. This file never opens a serial port itself, and it subclasses nothing of `line-kit`: `modbus-serial` gets a port object built on a `LineTransport`, and the RX flush of §2 is a call of its `flush()`.

## 4. The engine

One class, `ModbusTransport`, constructed by `createModbusTransport` — never subclassed, never a `ModuleInstance` itself. Whatever owns it — the standalone driver in §6, or an embedding driver per §7 — is responsible for calling `open()` in its own `configure()` and `close()` in its own `stop()`; the engine has no lifecycle of its own beyond that. A driver plugin gets `createModbusTransport` and the `createHwModbusKit` of 12 §13 from the `modbus` namespace of the driver kit (04 §5.1a); a built-in driver imports them.

```ts
// @kapsle/modbus-kit

interface ModbusRequestBase {
  unitId: number;         // TCP: MBAP unit id; RTU: slave address
  address: number;        // 0-based, per Modbus PDU addressing
  deadline?: Deadline;    // 07 §6; omitted ⇒ this transport's own default timeout
}

interface ModbusHealth {
  state: 'unknown' | 'probing' | 'online' | 'degraded' | 'offline';
  consecutiveFailures: number;
  lastSuccessAt: Date | null;   // calendar time (07 §4.1.1): health crosses worker, process and node boundaries, where a monotonic value means nothing
}

type ModbusTransportConfig =
  | { kind: 'modbus-tcp'; host: string; port: number; timeoutMs?: number; maxFailures?: number; probeMs?: number }
  | { kind: 'modbus-rtu'; path: string; baudRate: number;
      dataBits?: 7 | 8; stopBits?: 1 | 2; parity?: 'none' | 'even' | 'odd'; timeoutMs?: number; maxFailures?: number; probeMs?: number }
      // t3.5 pacing is derived from baudRate, never a separate config key
      // a relay or a remote has no maxFailures or probeMs: the breaker is the wire owner's
  | { kind: 'modbus-relay'; driverId: string }    // §6 — that instance's own MODBUS_RAW; always at its static `raw` tail, so a driver id alone is enough
  | { kind: 'modbus-remote'; url: string; driverId: string; timeoutMs?: number };
      // §4.1 — the same MODBUS_RAW, on another kapsle; url is that PLC's WS API (api-ws)

interface ModbusTransport {
  open(): Promise<void>;
  close(): Promise<void>;

  readCoils(req: ModbusRequestBase & { count: number }): Promise<CallOutcome<boolean[], ModbusExceptionKind>>;             // FC1
  readDiscreteInputs(req: ModbusRequestBase & { count: number }): Promise<CallOutcome<boolean[], ModbusExceptionKind>>;    // FC2
  readHoldingRegisters(req: ModbusRequestBase & { count: number }): Promise<CallOutcome<number[], ModbusExceptionKind>>;   // FC3
  readInputRegisters(req: ModbusRequestBase & { count: number }): Promise<CallOutcome<number[], ModbusExceptionKind>>;     // FC4

  writeSingleCoil(req: ModbusRequestBase & { value: boolean }): Promise<CallOutcome<boolean, ModbusExceptionKind>>;        // FC5
  writeSingleRegister(req: ModbusRequestBase & { value: number }): Promise<CallOutcome<number, ModbusExceptionKind>>;      // FC6
  writeMultipleCoils(req: ModbusRequestBase & { values: boolean[] }): Promise<CallOutcome<void, ModbusExceptionKind>>;     // FC15
  writeMultipleRegisters(req: ModbusRequestBase & { values: number[] }): Promise<CallOutcome<void, ModbusExceptionKind>>;  // FC16

  updateRegister(req: ModbusRequestBase & { mask: number; value: number }): Promise<CallOutcome<number, ModbusExceptionKind>>;   // FC3 + FC6, one hold of the line lock

  health(unitId?: number): ModbusHealth;   // whole line if omitted, one slave's breaker state if given
}

function createModbusTransport(config: ModbusTransportConfig, ctx: InstanceContext, deps?: { line?: LineTransport }): ModbusTransport;
```

`updateRegister` changes the bits of `mask` and keeps the others: `next = (current & ~mask) | (value & mask)`. It returns the written value. It is a write (§2). No other call of kapsle gets between its read and its write; a change the firmware makes itself in between is lost.

```ts
await t.updateRegister({ unitId: 1, address: 0, mask: 0b01, value: 0b01 })   // watchdog enable: set bit 0 only
```

`deps.line` replaces the `LineTransport` that `config` would build (13 §2). It is the seam of the engine's Tier 1 tests (§9.1) and has no other caller; `modbus-relay` and `modbus-remote` ignore it.

**Defaults** — the first three are config keys of `modbus-tcp` and `modbus-rtu` (`timeoutMs`, `maxFailures`, `probeMs`, each at least 1):

| What | Default |
|---|---|
| request timeout | RTU: 5 × the nominal time of the request + 50 ms; TCP: 500 ms |
| unit goes `offline` | after 2 consecutive failures; its requests then fail at once with `unreachable` |
| probe of an `offline` unit | one request every 5 s; success → `online` |
| retries | none inside the engine; a caller that wants one asks again |

The **nominal time** is the bytes of the request and of its normal reply × the bits of a character / `baudRate`, without t3.5. A character has 1 start bit, `dataBits`, 1 parity bit unless `parity` is `none`, and `stopBits`; the defaults are 8, `none` and 1.

```text
read 10 holding registers, 19200 baud, 8N1
(8 + 25) bytes × 10 bits / 19200 = 17.2 ms   →   timeout 5 × 17.2 + 50 = 136 ms
```

The timeout, default or `timeoutMs`, starts when the request goes on the wire: waiting for the mutex does not count. A caller's `deadline` can only shorten it: the request ends at whichever comes first (07 §6.2). `updateRegister` has one timeout for both of its requests, and its nominal time is the sum of the two.

Example: a dead unit on a 19200 baud line costs two timeouts, then one at each probe — a healthy unit on the same line is not slowed for more than that.

**Health.** `health(unitId)` is one unit, `health()` the whole line:

| State | Unit | Line |
|---|---|---|
| `unknown` | no request yet | no request yet |
| `online` | the last request was answered | every unit asked so far is `online` |
| `degraded` | the last request failed, fewer than `maxFailures` in a row | anything else |
| `offline` | `maxFailures` in a row failed | every unit asked so far is `offline` or `probing` |
| `probing` | `offline`, and the one request let through after `probeMs` is on the wire | never |

- A Modbus exception is an answer. The two `gateway-…` kinds (§5) are not: the gateway answered, the unit did not. The caller still gets the exception.
- A request that never had its turn on the line counts as neither: outside the limits, refused because the unit is `offline`, or its deadline passed while it waited for the mutex.
- Of the line, `consecutiveFailures` counts failures in a row of any unit, and any answer resets it; `lastSuccessAt` is the latest of its units.

```ts
// unit 3 answers, unit 4 is unplugged
t.health(3).state   // 'online'
t.health(4).state   // 'offline'
t.health().state    // 'degraded'
```

**Limits** are checked first, before the breaker and before a facade forwards anything. A request outside them is a bug of the caller, not an outcome of the wire: the method rejects with `RejectedPayload` (09 §3.6) and nothing is sent.

| What, always an integer | Allowed |
|---|---|
| `unitId` | 0–255 |
| `address` | 0–65535 |
| `count` of a read | 1–125 registers, 1–2000 coils or discrete inputs |
| length of `values` | 1–123 registers, 1–1968 coils |
| `address` + `count` or length | at most 65536 |
| a register's `value`, each of its `values`, `mask` | 0–65535 |

```ts
await t.readHoldingRegisters({ unitId: 1, address: 0, count: 126 })                   // rejects with RejectedPayload
// CALL rs485-1:raw.readHoldingRegisters { unitId: 1, address: 0, count: 126 }        → bad-payload
```

`MODBUS_RAW` answers `bad-payload` (05 §8) for all of them: its codecs refuse what a `uint16` cannot hold, the engine refuses the rest (06 §5.1).

Every register is a `number` — a 16-bit unsigned value, exactly what Modbus itself defines it as — and every coil a `boolean`, never a `Buffer`. What a register's bytes *mean* — signed or not, which two registers form a wider value, word order — is never decided here; that's a hardware definition's job (14, 15), and this file stops exactly at the wire's own unit of transfer.

`createModbusTransport` takes the owning instance's whole `ctx` (05 §10), not just `{clock, log}` — `kind: 'modbus-relay'` needs `ctx.messaging` to forward calls; `reportFatal` still has no legitimate use here. `clock` stays load-bearing for both direct kinds: every default timeout and t3.5's own pacing read it; `lastSuccessAt` reads `ctx.calendar`, and it has to be the same clock the rest of the owning instance uses, so a `FakeClock` swap in a test reaches this file too (07 §4).

For `kind: 'modbus-relay'`, the `ModbusTransport` returned is a facade, not a wire: every request method forwards as a `CALL` to `driverId`'s own `MODBUS_RAW` device (§6) at its static `raw` tail, trivial precisely because that device's bound methods already share the exact same `CallOutcome` shape these methods return — no translation layer, every one a 1:1 forward. The wire's actual lifecycle belongs to the Raw Relay Driver instance `driverId` names, shared across however many facades point at it, and is never itself opened or closed by any one of them.

**Check of the target.** A `driverId` that is not a Raw Relay Driver is not fatal, because `configure()` never waits for another driver (02 §8). `open()` starts a `watchDevice` (09 §6) on `<driverId>:raw`, which must match `MODBUS_RAW` (09 §5), and resolves at once; `close()` ends it, and requests then answer `unreachable`. An owner that starts later, or comes back as another type, is checked then.

| Check | Requests | `health()` |
|---|---|---|
| no result yet | `unreachable`, nothing is sent | the copy, below |
| no match | `unreachable`, nothing is sent; an error is logged once | `offline`, for every unit and the line |
| match | forwarded | the copy, below |

An id that names no driver at all is an issue of the config: the driver that holds the facade declares the link (05 §9).

`health()` of a facade answers at once from its own copy, one per unit, `unknown` before the unit's first request:

- An answered request sets the copy `online`.
- One that the check held back sets it `offline`.
- One that was sent and failed reads the unit's health from the owner (`MODBUS_RAW`'s `health`, §6) before it resolves, so whoever asks next sees `offline` at once (12 §9). It waits for that no longer than its own deadline; a later answer still updates the copy.
- When that read fails, the copy is `offline`: the owner of the wire is not there.
- `health()` without a unit combines the copies as the table of **Health** does. It knows only the units this facade asked.

`writeSingleCoil`/`writeSingleRegister` return the value the slave actually echoed — FC5/FC6's own response carries it. `writeMultipleCoils`/`writeMultipleRegisters` return nothing on success — FC15/FC16's response is only an address-and-count echo of what the caller already sent, so there's genuinely nothing new to hand back; `CallOutcome<void, ...>` says that honestly rather than repeating the caller's own input.

### 4.1. `modbus-remote`: a line on another PLC

> Not in the first coding batch (M4): designed here, built in #48.

The same facade as `modbus-relay`, but the `MODBUS_RAW` it forwards to is a Raw Relay Driver (§6) on another kapsle. Every method is one `CALL` on `<driverId>:raw.<method>` over a `RemoteLink` (09 §3.12) to that PLC's WS API (`api-ws`); the result comes back unchanged. `url` and `timeoutMs` are the link's config; deadlines, a link that is down and writes in flight follow the link's rules.

```yaml
# PLC1 — owns the wire
drivers:
  rs485-1:
    type: modbus-kit
    transport: { kind: modbus-rtu, path: /dev/ttyNS0, baudRate: 19200 }
apis:
  ws:
    type: ws
    drivers: [rs485-1]
    extensions: [{ use: public }]     # or `auth` — 33 §7.1

# PLC2 — uses it
drivers:
  ac:
    type: <any driver embedding the engine>
    transport: { kind: modbus-remote, url: wss://plc1/api, driverId: rs485-1 }
```

| Situation | Result |
| --- | --- |
| Deadlines, link down, write in flight | As `RemoteLink` (09 §3.12); a write is never re-sent (§2) |
| Link down, or not yet up | `health()` is `offline` |
| Link comes up | The link's checks, with `MODBUS_RAW` as the type `<driverId>:raw` must match (09 §5) |
| Check fails | `health()` is `offline` |
| Link up | `health()` is a copy, kept as for `modbus-relay` (§4) |

As for `modbus-relay`, a `driverId` that is not a Raw Relay Driver is not fatal at `configure()`. Neither is one that names no driver: PLC1 may be off when PLC2 starts. The check runs every time the link comes up.

What this adds to the line: PLC1 still serializes every transaction behind its own per-line mutex and t3.5 pacing, so arbitration doesn't change. Every transaction costs one more network round trip — PLC2's scan rates must budget for it.

The link authenticates with PLC2's node key (30 §11.2). The write methods are `mutates` (§6), so PLC1's api ACL decides who may write: PLC2 needs `operate` on them in PLC1's directory.


## 5. Domain errors: Modbus exceptions

A slave exception response — the device answered, and refused — is the one Modbus failure that doesn't fit `05 §8`'s generic `ErrorKind`s: it's neither `unreachable` (the device answered fine) nor `bad-payload` (the shape was valid; this is the device's own semantic rejection). It's exactly what `domain-error` (05 §8) exists for, and every method here declares the same closed set:

```ts
type ModbusExceptionKind =
  | 'illegal-function' | 'illegal-data-address' | 'illegal-data-value'
  | 'slave-device-failure' | 'acknowledge' | 'slave-device-busy'
  | 'negative-acknowledge' | 'memory-parity-error'
  | 'gateway-path-unavailable' | 'gateway-target-device-failed-to-respond'
  | 'unknown-exception';   // a non-standard code some slave returns — info.code still carries it

const MODBUS_EXCEPTION_KINDS: readonly ModbusExceptionKind[] = [
  'illegal-function', 'illegal-data-address', 'illegal-data-value', 'slave-device-failure',
  'acknowledge', 'slave-device-busy', 'negative-acknowledge', 'memory-parity-error',
  'gateway-path-unavailable', 'gateway-target-device-failed-to-respond', 'unknown-exception',
];
```

These are the standard Modbus exception codes (1–8, 10, 11), named rather than left as bare numbers, with `unknown-exception` as the fallback for a vendor-specific code outside that set — `info: { code: number }` on the `CallOutcome` carries the raw value either way, so nothing is lost even in the fallback case.

Every other failure is one of the two generic kinds, both directly returnable from a handler per `09 §3.6`. For the engine that owns the wire (`modbus-tcp`, `modbus-rtu`):

| What happened | Kind |
|---|---|
| the line is not open or did not take the request; the unit is `offline` | `unreachable`, at once |
| no reply, a late one, or one that fails the gate of §2 (cut short, wrong CRC, another unit, garbage) | `timeout`, at the deadline |
| the line drops while the request waits for its reply | `timeout`, at the deadline |

Here a request that went out is never `unreachable`: on a write that kind means "not sent" (05 §8), and after a bad reply or a dropped line the unit may have applied it.

A facade hands on the owner's answer unchanged. What it answers itself is in §4 (`modbus-relay`) and §4.1 (`modbus-remote`, where a link that drops follows 09 §3.12).

## 6. The Raw Relay Driver

`type: modbus-kit`, configured standalone. Bound only here — an embedding driver (§7) calls the engine's own typed methods directly and never touches these. This is also the one and only kind of instance a `modbus-relay` transport config (§4) can name: when a line needs to be shared across driver instances, it's owned outright by one of these, never by whichever driver happens to need it first, and everyone else — including a driver that could just as easily have owned the line itself — points `transport: { kind: 'modbus-relay', driverId: ... }` at it instead.

```ts
interface ModbusReadArgs { unitId: number; address: number; count: number }
interface ModbusWriteSingleCoilArgs { unitId: number; address: number; value: boolean }
interface ModbusWriteSingleRegisterArgs { unitId: number; address: number; value: number }
interface ModbusWriteMultipleCoilsArgs { unitId: number; address: number; values: boolean[] }
interface ModbusWriteMultipleRegistersArgs { unitId: number; address: number; values: number[] }
interface ModbusUpdateRegisterArgs { unitId: number; address: number; mask: number; value: number }
// no `deadline` field on any of these — already on the envelope (05 §2), read via `req.deadline`

const ModbusReadArgsCodec              = Values.struct({ unitId: Values.uint16(), address: Values.uint16(), count: Values.uint16() });
const ModbusSingleCoilArgsCodec        = Values.struct({ unitId: Values.uint16(), address: Values.uint16(), value: Values.bool() });
const ModbusSingleRegisterArgsCodec    = Values.struct({ unitId: Values.uint16(), address: Values.uint16(), value: Values.uint16() });
const ModbusMultipleCoilsArgsCodec     = Values.struct({ unitId: Values.uint16(), address: Values.uint16(), values: Values.array(Values.bool()) });
const ModbusMultipleRegistersArgsCodec = Values.struct({ unitId: Values.uint16(), address: Values.uint16(), values: Values.array(Values.uint16()) });
const ModbusUpdateRegisterArgsCodec    = Values.struct({ unitId: Values.uint16(), address: Values.uint16(), mask: Values.uint16(), value: Values.uint16() });

export const READ_COILS             = method('none', Values.array(Values.bool()), ModbusReadArgsCodec, { errorKinds: MODBUS_EXCEPTION_KINDS });
export const READ_DISCRETE_INPUTS   = method('none', Values.array(Values.bool()), ModbusReadArgsCodec, { errorKinds: MODBUS_EXCEPTION_KINDS });
export const READ_HOLDING_REGISTERS = method('none', Values.array(Values.uint16()), ModbusReadArgsCodec, { errorKinds: MODBUS_EXCEPTION_KINDS });
export const READ_INPUT_REGISTERS   = method('none', Values.array(Values.uint16()), ModbusReadArgsCodec, { errorKinds: MODBUS_EXCEPTION_KINDS });

export const WRITE_SINGLE_COIL        = method('mutates', Values.bool(), ModbusSingleCoilArgsCodec, { errorKinds: MODBUS_EXCEPTION_KINDS });
export const WRITE_SINGLE_REGISTER    = method('mutates', Values.uint16(), ModbusSingleRegisterArgsCodec, { errorKinds: MODBUS_EXCEPTION_KINDS });
export const WRITE_MULTIPLE_COILS     = method('mutates', Values.void, ModbusMultipleCoilsArgsCodec, { errorKinds: MODBUS_EXCEPTION_KINDS });
export const WRITE_MULTIPLE_REGISTERS = method('mutates', Values.void, ModbusMultipleRegistersArgsCodec, { errorKinds: MODBUS_EXCEPTION_KINDS });
export const UPDATE_REGISTER          = method('mutates', Values.uint16(), ModbusUpdateRegisterArgsCodec, { errorKinds: MODBUS_EXCEPTION_KINDS });

const ModbusHealthArgsCodec = Values.struct({ unitId: Values.optional(Values.uint16()) });   // absent ⇒ whole-line health, same as ModbusTransport.health() itself
const ModbusHealthCodec = Values.struct({ state: Values.string(), consecutiveFailures: Values.uint32(), lastSuccessAt: Values.optional(Values.timestamp()) })   // state: one of ModbusHealth.state; absent lastSuccessAt = null;
export const HEALTH = method('none', ModbusHealthCodec, ModbusHealthArgsCodec);   // not a function code — see below

// One Device, ten sibling fields, no '@' — there's no single "primary" operation to root the tail on,
// and binding is mandatory through a Device regardless (09 §3.4), even for a bundle with no root field.
export const MODBUS_RAW = device('modbus-kit.raw', {
  readCoils: READ_COILS, readDiscreteInputs: READ_DISCRETE_INPUTS,
  readHoldingRegisters: READ_HOLDING_REGISTERS, readInputRegisters: READ_INPUT_REGISTERS,
  writeSingleCoil: WRITE_SINGLE_COIL, writeSingleRegister: WRITE_SINGLE_REGISTER,
  writeMultipleCoils: WRITE_MULTIPLE_COILS, writeMultipleRegisters: WRITE_MULTIPLE_REGISTERS,
  updateRegister: UPDATE_REGISTER,
  health: HEALTH,
});
```

Eight of the methods are one per function code, deliberately not collapsed into a query/command pair discriminated by an `op` field. Four are forced apart — coils, discrete inputs, holding and input registers are different address spaces with different access rights on the slave, not a style choice. The other four could have collapsed (`writeSingleCoil` into `writeMultipleCoils` with `count: 1`, and the register equivalent), but a raw driver's whole purpose is letting the caller pick the exact wire operation rather than have the transport guess — concretely relevant here, since it's still unverified whether Unipi's own atomic write semantics (`research/05` §7.4) are tied to the multi-register function code specifically, even for what looks like a single value.

`updateRegister` is here so that a relayed or remote line can use it: the lock it needs is at the owner of the wire.

`health` is not a function code at all — it's the one way a `kind: 'modbus-relay'` facade (§4) learns the owning line's breaker state without a local `ModbusTransport` object of its own to call `health()` on directly. `onCall` for it is a pure forward to `t.health(a.unitId)`, always `{ok: true, ...}`, since a local, synchronous state read never fails the way a wire call can.

```text
CALL rs485-1:raw.health { unitId: 3 }   → unit 3
CALL rs485-1:raw.health {}              → the whole line
CALL rs485-1:raw.health                 → bad-payload: the arguments are a struct, never left out
```

```ts
interface ModbusDriverConfig {
  transport: ModbusTransportConfig;
}

class ModbusDriver implements ModuleInstance<ModbusDriverConfig> {
  private transport?: ModbusTransport;

  constructor(private ctx: InstanceContext, private kit: DriverKit, private modbus: ModbusLib) {}   // imported — below

  async configure(config: ModbusDriverConfig): Promise<void> {
    this.transport = this.modbus.createModbusTransport(config.transport, this.ctx);
    await this.transport.open();
  }

  async start(): Promise<void> {
    const t = this.transport!;
    this.kit.bindDevice('raw', MODBUS_RAW, {
      readCoils:              { onCall: (a, req) => t.readCoils({ ...a, deadline: req.deadline }) },
      readDiscreteInputs:     { onCall: (a, req) => t.readDiscreteInputs({ ...a, deadline: req.deadline }) },
      readHoldingRegisters:   { onCall: (a, req) => t.readHoldingRegisters({ ...a, deadline: req.deadline }) },
      readInputRegisters:     { onCall: (a, req) => t.readInputRegisters({ ...a, deadline: req.deadline }) },
      writeSingleCoil:        { onCall: (a, req) => t.writeSingleCoil({ ...a, deadline: req.deadline }) },
      writeSingleRegister:    { onCall: (a, req) => t.writeSingleRegister({ ...a, deadline: req.deadline }) },
      writeMultipleCoils:     { onCall: (a, req) => t.writeMultipleCoils({ ...a, deadline: req.deadline }) },
      writeMultipleRegisters: { onCall: (a, req) => t.writeMultipleRegisters({ ...a, deadline: req.deadline }) },
      updateRegister:         { onCall: (a, req) => t.updateRegister({ ...a, deadline: req.deadline }) },
      health:                 { onCall: (a) => ({ ok: true, result: t.health(a.unitId) }) },
    });
    this.kit.attach();
  }

  async drain(): Promise<void> {}   // no scan loop of its own — nothing to drain
  async stop(): Promise<void> { await this.transport?.close(); }
}

// built-in: imports its libraries (04 §5.1a); createModbusTransport and createHwModbusKit are its own package's
import * as driverKit from '@kapsle/driver-kit';
import { loadDefinition } from '@kapsle/hw-definitions';
const modbus: ModbusLib = { createModbusTransport, createHwModbusKit, loadDefinition };   // 12 §13

const modbusDriver: Plugin<ModuleDescriptor<ModbusDriverConfig>> = ({ Values }) => ({
  meta: { label: { en: 'Modbus' } },
  config: Values.struct({ /* transport: §3 */ }),
  declaredResources: ({ transport }) => resourcesOf(transport),   // 02 §9: ['serial:/dev/ttyNS0'] or ['tcp:10.0.0.5:502'], none for a relay or a remote; decides the placement (§8)
  isConfigEqual: (a, b) => deepEqual(a.transport, b.transport),
  createInstance: (ctx) => new ModbusDriver(ctx, driverKit.create(ctx), modbus),
});
export default modbusDriver;
```

Every `onCall` is a pure forward, nothing translated in between — the engine and the endpoint speak the same `CallOutcome` shape (09 §3.6), so there is no separate mapping layer for this file to get wrong.

This driver's own `transport` may itself be `kind: 'modbus-remote'` (§4.1). That's how several drivers on PLC2 share one WS connection to PLC1's line: one local `modbus-kit` on `modbus-remote`, and every local driver on `modbus-relay` to it.

```yaml
# PLC2
drivers:
  rs485-1-remote:
    type: modbus-kit
    transport: { kind: modbus-remote, url: wss://plc1/api, driverId: rs485-1 }
  ac:
    type: <driver A>
    transport: { kind: modbus-relay, driverId: rs485-1-remote }
  iaq:
    type: <driver B>
    transport: { kind: modbus-relay, driverId: rs485-1-remote }
```

On PLC1, nothing extra is needed: a Raw Relay Driver is reachable from another PLC once it's listed in an api instance's `drivers` (02 §3). `kind: 'modbus-relay'` pointed at another `modbus-relay` is never useful, so nothing special-cases or forbids it.

## 7. Embedding the engine

A driver that owns or relays a Modbus transport never subclasses anything from this file — it embeds the engine. It calls `createModbusTransport` once, from its own `configure()`, holds the result, calls the typed methods directly to implement whatever endpoints its own hardware definition calls for, and calls `close()` from its own `stop()`. Direct, relay or remote is entirely `transport.kind`'s own answer (§4); the embedding driver's code is identical either way, and it never touches `ModbusDriver` or the endpoint constants above (§6) — those are bound only by the Raw Relay Driver itself. Its own callers never see a raw Modbus address at all, only whatever typed endpoints it chose to expose.

A line that several driver instances need is never shared by one of them exposing its own `MODBUS_RAW` on the side — only the Raw Relay Driver ever binds that device (§6), so neither `14` nor `15` can be a relay target themselves. It's owned by a dedicated Raw Relay Driver instance from the start, and every consumer reaches it the same way: `transport: { kind: 'modbus-relay', driverId: ... }` on the same PLC, `kind: 'modbus-remote'` (§4.1) from another one.

## 8. Placement: native code and process isolation

A driver with a `modbus-rtu` transport always runs in `child_process`: the serial binding under `line-kit` aborts the whole process when it is used in a `worker_thread` (13 §3). `main` places it there because the driver declares a `serial:` resource (02 §9), so the config needs no `run`:

```yaml
LINE1: { type: modbus-kit, transport: { kind: modbus-rtu, path: /dev/ttyNS0, baudRate: 19200 } }   # child_process
GW1:   { type: modbus-kit, transport: { kind: modbus-tcp, host: 10.0.0.5, port: 502 } }            # worker_thread
```

The cost is one process per serial line, not per driver: drivers that share the line through `modbus-relay` stay in a `worker_thread`. A crash in the native code takes down only the instance that owns the line (01 §8). The other transports use no native code.

## 9. Testing

Tier 1, `packages/modbus-kit`, against a `FakeLineTransport` scripted with frames and a `FakeClock` — no simulator, no hardware, no real serial port:

- Stale-frame flush: a response arriving after its own request already timed out must never be returned as the next request's answer. On RTU the line is flushed before every request.
- t3.5 pacing: consecutive RTU transactions are never closer together than the baud-derived minimum gap, 1.75 ms above 19200 baud.
- Default timeout (§4): on RTU it follows the frame lengths and the character format, on TCP it is 500 ms; the wait for the mutex does not count; a caller's shorter `deadline` ends the request earlier, a longer one does not extend it; `updateRegister` has one for both requests.
- Bad reply (§5), on RTU and TCP: each way to fail the gate gives `timeout` at the deadline, not before; a right reply that follows one of another unit in time is still the answer; the next request succeeds.
- Dropped line (§5): the waiting request gives `timeout`; one made while the line is down gives `unreachable`, with nothing on the wire.
- The per-line mutex, on RTU and on TCP: two overlapping calls against the same transport are never in flight on the wire at once, regardless of call order.
- Deadline behaviour: a call whose deadline elapses resolves `{ok:false, kind:'timeout', ...}`, never hangs, never leaves a promise unsettled.
- No retry: a read or a write that fails, `updateRegister` included, is on the wire once, also when the line comes back.
- `updateRegister` keeps the bits outside `mask`, and no other call of the line runs between its read and its write.
- Exception mapping: each of the standard exception codes surfaces as its matching `ModbusExceptionKind`, and an unrecognised code surfaces as `unknown-exception` with `info.code` carrying the raw value, never `internal-error`.
- Per-unit breaker isolation: one unit answering nothing must not affect calls addressed to a different unit on the same line.
- Health (§4): a unit goes through every state, `probing` while the probe is on the wire; the line for each mix of units; an exception is an answer, a `gateway-…` one is not; a request that never had its turn changes nothing.
- `maxFailures` and `probeMs` of the config replace the defaults.
- Limits (§4): a request at each bound is sent; one step outside rejects with `RejectedPayload`, also for an `offline` unit, with nothing on the wire and `health()` unchanged. A `modbus-relay` facade rejects the same way and sends no `CALL`; a `CALL` on `MODBUS_RAW` answers `bad-payload`.
- Target check of a `modbus-relay` facade, over `FakeMessaging`: `open()` resolves with the owner not started; until `raw` matches, a request answers `unreachable` and no `CALL` is sent; no match gives `offline` and one logged error; a matching table later lets requests through.
- Health of a `modbus-relay` facade, over `FakeMessaging`: `unknown` at first; `offline` is there when the failed request resolves; an answered one sets `online`; a failed health read gives `offline`; a health read that does not answer holds the request no longer than its deadline.

**Tier 2/3 (E2E)** — cases that join modules or touch a transport:

- Placement (§8): in a daemon, a `modbus-rtu` line with no `run`, over the simulator, answers a `CALL` on `MODBUS_RAW`, and its instance runs in `child_process`.
- `modbus-remote` (§4.1), against a fixture WS API serving a Raw Relay Driver:
  - Every method forwards 1:1; a slave exception arrives as the same `ModbusExceptionKind`.
  - Link down → every call answers `unreachable`, `health()` is `offline`.
  - The deadline arrives as a remaining duration, rebuilt on the receiver's clock.
  - A write in flight when the link drops is never re-sent after the reconnect.
  - A remote `driverId` that isn't a Raw Relay Driver, or an out-of-range `kapsleVersion`, keeps the link down.

### 9.1. Fakes

In `modbus-kit/testing` (`basics/03-Testing.md` §1.1.6): one fake for the engine, one for the line under it.

**`FakeModbusTransport`** replaces the engine for everything above it: `driver-onboard`, `driver-modbus-io`, `hw-modbus-kit`, the MIM and AirGENIO drivers.

```ts
class FakeModbusTransport implements ModbusTransport {
  constructor(opts: { clock: Clock; calendar?: CalendarClock; maxFailures?: number; probeMs?: number })
  unit(id: number, memory?: Partial<Memory>): FakeUnit   // creates the unit, or returns it
  readonly calls: readonly ModbusCall[]                  // every request in order: { method, unitId, address, count | value | values, mask?, at }
  readonly maxInFlight: number                           // most requests pending at once
}

interface FakeUnit {
  readonly coils, discreteInputs, holdingRegisters, inputRegisters: Map<number, boolean | number>   // the unit's memory; a test reads and sets it directly
  fail(kind: 'timeout' | 'unreachable' | ModbusExceptionKind, opts?: { times?: number; address?: number }): void
  gone(): void                                           // stops answering: every call times out
  back(): void
  delay(ms: number): void                                // answers `ms` later on the clock; a deadline before that gives `timeout`
}
```

```ts
const t = new FakeModbusTransport({ clock })
t.unit(3, { holdingRegisters: { 0x10: 0x0123 } })
await t.readHoldingRegisters({ unitId: 3, address: 0x10, count: 1 })   // { ok: true, result: [0x0123] }
await t.readHoldingRegisters({ unitId: 3, address: 0x20, count: 1 })   // domain-error, 'illegal-data-address'
await t.writeSingleRegister({ unitId: 3, address: 0x10, value: 7 })    // { ok: true, result: 7 }; the register now holds 7
expect(t.calls).toHaveLength(3)
```

Behavioural. It follows §4:
- An address the unit was not given answers `illegal-data-address`. The four spaces are separate, and a write is visible to the next read.
- `updateRegister` is one call: it changes the bits of `mask` in the unit's memory.
- `writeSingleCoil` and `writeSingleRegister` echo the value; the multiple writes return nothing. Limits are checked before the wire, answered as §4 says.
- A unit that fails `maxFailures` times in a row (default 2) answers `unreachable` at once, without touching its memory, until `probeMs` (default 5000) has passed on the clock. Then one call goes through, and a success brings the unit back. Other units are unaffected, and `health()` follows.
- `fail` answers the next `times` calls (default 1): a Modbus exception kind as `domain-error`, or `timeout` or `unreachable`. `address` limits it to calls that touch that address.
- It never waits. A `timeout` arrives at once; `delay` is the one way to make a call take time.

Not mirrored, because the engine's own tests cover them: framing, t3.5 pacing, transaction ids, and the `modbus-relay` and `modbus-remote` facades.

**`FakeLineTransport`** (13 §7.1) is the line under the engine in the engine's own tests: `createModbusTransport(config, ctx, { line })`.

**Contract.** `modbusTransportContract(make)`: reading back a write, `updateRegister` keeping the other bits, the four separate spaces, an address the unit lacks, the echoed values, the limits, each exception kind, a silent unit settling with `timeout` and never hanging, and the breaker (`unreachable` at once after `maxFailures`, other units untouched, recovery after `probeMs`, `health()` of the unit and the line at each step). It runs against `FakeModbusTransport` (Tier 1) and against the real engine over a simulated unit (Tier 2, `tests/e2e/sim/contract/`, `basics/03-Testing.md` §1.2.7), with `timeoutMs`, `maxFailures` and `probeMs` set small.
