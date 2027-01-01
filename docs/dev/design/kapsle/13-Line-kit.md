# 13 — Line-kit

## 1. Scope

`packages/line-kit` (`@kapsle/line-kit`). The shared byte-level transport underneath both `modbus-kit`'s RTU transport (11 §3) and `driver-dali`'s serial/TCP controllers (18 §4.1) — a serial port or a TCP socket, wrapped once, with one config shape and one reconnect policy, so neither package (nor a third one, later) reimplements `serialport`/`net.Socket` handling independently. It owns nothing about framing, correlation, or timing — that stays each consumer's own protocol, layered on top (Modbus's t3.5 pacing and per-line mutex stay in `modbus-kit`, §6; Foxtron's SOH/checksum/ETB framing stays in `driver-dali`, 18 §6). 11 §2's "wrap, don't reinvent" reasoning, generalized past Modbus and past serial alone.

## 2. Interface

```ts
// @kapsle/line-kit
type LineTransportConfig =
  | { kind: 'serial'; path: string; baudRate: number; dataBits?: 7|8; stopBits?: 1|2; parity?: 'none'|'even'|'odd' }
  | { kind: 'tcp'; host: string; port: number };

interface LineHealth {
  state: 'unknown' | 'connecting' | 'open' | 'reconnecting' | 'closed';
  consecutiveFailures: number;
  lastOpenAt: Millis | null;   // Clock's own scale (07 §4.1) — never a wall-clock Date; this is duration bookkeeping, not a display timestamp
}

interface LineTransport {
  open(): Promise<void>;
  close(): Promise<void>;
  write(bytes: Uint8Array): Promise<void>;
  flush(): Promise<void>;      // serial: discards what was received and not yet given to `onData`; tcp: does nothing
  onData(cb: (bytes: Uint8Array) => void): void;
  health(): LineHealth;
}

function createLineTransport(config: LineTransportConfig, deps: { clock: Clock; log: Logger }): LineTransport;
```

A driver plugin gets `createLineTransport` from the `line` namespace of the driver kit (04 §5.1a); a built-in imports it. Whoever owns a `LineTransport` calls `open()` in its own `configure()` and `close()` in its own `stop()` — the same lifecycle split `ModbusTransport` already has (11 §4); this package has no lifecycle of its own beyond that.

`open()` resolves when the first attempt is over, also when it failed: a missing port or peer is not fatal (02 §8). `health()` then says `open` or `reconnecting`, and the retries of §5 run until `close()`. While the line is not open, `write` and `flush` reject.

```ts
await line.open()        // the USB converter is not plugged in yet
line.health()            // { state: 'reconnecting', consecutiveFailures: 1, lastOpenAt: null }
```

`write`/`onData` move raw bytes only — no message boundaries, no correlation. A consumer that needs request/response matching (both current ones do) builds it on top, against its own protocol's own framing; this file has no opinion on where one message ends and the next begins.

## 3. Serial

`serialport`, wrapped, never used raw. What this package adds on top: the reconnect supervisor (§5) and one unified config shape, so a caller never touches `SerialPort`'s own constructor options directly. It does **not** add RX-flush-before-every-request, t3.5 pacing, or any other per-transaction behaviour — that stays `modbus-kit`'s own concern (11 §2), not something every consumer gets whether it wants it or not. This package only offers `flush()`; when to call it is the consumer's decision.

DTR is on whenever the port is open, after a reconnect too: a converter may take its power from it (18 §6). It is not an option, and a port without DTR opens the same.

**Never in a `worker_thread`.** The binding of `serialport` polls the port on the event loop of the main thread, whichever thread opened it. For a port opened in a worker, the first received byte runs the callback on the wrong thread, and Node aborts the whole process. So `main` places an instance with a serial line in `child_process` (02 §9). For a driver that did not declare its line, `createLineTransport` throws for `kind: 'serial'` in a worker thread, before anything is opened: that instance fails and the daemon goes on.

## 4. TCP

A plain `net.Socket`. No framing assumptions — `driver-dali`'s Foxtron controller reads the identical ASCII byte stream over this as it does over serial (18 §6); Modbus TCP's own MBAP framing is already unambiguous and length-prefixed, so `modbus-kit` needs nothing extra here either.

## 5. Reconnect and health

One reconnect-with-backoff policy, for both transport kinds, driven by consecutive-failure counts — never the underlying library's own `isOpen()`/`close` event, the same reasoning 11 §2 already gives for why `modbus-kit` doesn't trust `modbus-serial`'s own reconnection signal. `health()` is a synchronous, always-answerable pull; there's no push callback here — a consumer wanting to react to a state change reads it from its own scan/health loop (12's `ScanCache`, or `DaliController.onHealth`, 18 §3) rather than this package inventing a second notification mechanism for what's already a cheap synchronous read.

The first attempt, made by `open()`, counts like every other one. An attempt that has not succeeded after 5 s has failed, so a TCP host that never answers does not use up the 30 s of `configure()` (02 §8). The first failure in a row is logged as `warn`, with the path or `host:port`; the repeated ones are not.

## 6. Consumers

- **`modbus-kit`** (11 §3): RTU's serial port comes from here now, with a `flush()` before every request and t3.5 pacing layered on top; Modbus TCP was already framing-agnostic and gains nothing new by moving onto this package's TCP implementation, but does so anyway for one config shape across both transports.
- **`driver-dali`** (18 §4.1): `dali-foxtron-ASCII`'s own SOH/checksum/ETB framing (18 §6) is built directly on this package's byte stream, identically for `serial` and `tcp`.

## 7. Testing

Tier 1 — no simulator, no real hardware, no real port:

- Config validation: a malformed `path`/`host`/`port` is rejected at `createLineTransport`'s own construction, before `open()` is ever called.

**Tier 2/3 (E2E)** — cases that join modules or touch a transport:

Against the simulator's serial and TCP endpoints (`design/simulator`):

- `write`/`onData` round-trip arbitrary byte sequences unchanged, for both transport kinds.
- Reconnect: a dropped connection (fixture close, or a simulated serial unplug) is retried with backoff; `health()` reports `reconnecting` throughout and `open` once it succeeds — never left at `unknown`.
- First attempt: with the line down, `open()` resolves and `health()` is `reconnecting`; it goes `open` once the line is back. `close()` ends the retries.
- `flush()`, serial: bytes that arrived before it never reach `onData` after it resolved; bytes that arrive later do.
- In a real `Worker` (§3): `createLineTransport` throws for `serial` and the process goes on; for `tcp` it works.
- `health().consecutiveFailures` resets to 0 on a successful reconnect, and climbs on repeated failures — asserted against a fixture that fails N times before succeeding.
- No framing behaviour leaks in: a consumer's own multi-write sequence arrives at the fixture's other end as the same bytes, unsegmented by this package into anything message-shaped.

DTR has neither a simulator nor a rig case: a virtual serial pair has no control lines, and the RS232 port of the M527 has no DTR. The rig shows that such a port opens the same.

### 7.1. Fakes

`FakeLineTransport`, in `line-kit/testing` (`basics/03-Testing.md` §1.1.6). It replaces the line under a consumer: the Modbus engine (11 §9.1) and the DALI controllers (18).

```ts
class FakeLineTransport implements LineTransport {
  constructor(opts: { clock: Clock })
  // the far end: the test plays the device
  feed(bytes: Uint8Array): void                     // bytes arrive; `onData` gets them as given, split or glued as the test says
  respond(when: (written: Uint8Array) => boolean, reply: Uint8Array | readonly Uint8Array[], afterMs = 0): void   // answers one matching write, on the clock
  drop(): void                                      // the line goes: `reconnecting`, writes reject
  restore(): void                                   // it comes back: `open`
  failOpen(times: number): void                     // the next `times` attempts fail: `open()`, then each `restore()`; the line stays `reconnecting`
  readonly written: readonly { bytes: Uint8Array; at: Millis }[]   // every write; `at` is the clock, for pacing asserts
  readonly flushed: readonly Millis[]               // every `flush()`, on the clock; there is nothing to discard, `feed` delivers at once
}

const line = new FakeLineTransport({ clock })
line.respond((w) => w[1] === 0x03, replyFrame, 20)    // a read request is answered 20 ms later
await engine.readHoldingRegisters({ unitId: 1, address: 0, count: 1 })
await clock.advance(20)
```

Scripted, except `health()`, which follows §5: `consecutiveFailures` counts failed opens and drops and resets on `open`, and `lastOpenAt` is the clock's. It moves bytes and nothing else: no framing, no correlation, and never an answer the test did not give (§2).

**Contract.** `lineTransportContract(make)` is the Tier 2 list above as one suite over a far end the harness controls: written bytes arrive unchanged, fed bytes reach `onData` unchanged and unsegmented, a drop gives `reconnecting` and a restore gives `open` with the failures reset, a failed first open resolves and gives `reconnecting`, failed opens climb `consecutiveFailures`, and a flushed byte never arrives (serial). It runs against `FakeLineTransport` (Tier 1) and against the real transport over the simulator's serial and TCP endpoints (Tier 2, `basics/03-Testing.md` §1.2.7).
