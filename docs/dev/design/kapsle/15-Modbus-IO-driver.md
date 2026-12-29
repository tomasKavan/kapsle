# 15 — Modbus I/O driver

## 1. Scope

Modbus devices over RS-485 or TCP, described by hardware definitions — Unipi extensions and accessories, and any third-party device sharing the same bus — one driver instance per line, never per device. The line, not the unit, is the thing this driver owns: everything else in this file — addressing, the shared-bus budget, failure isolation — follows from that, because a line is a single serialised resource several units contend for, and only the line's own owner can arbitrate it. The transport itself is `11`'s `ModbusTransportConfig`, so `kind: 'modbus-tcp'` is legal here too (01 §11 calls this driver "the transport driver for one RS-485/TCP extension line") — a gateway exposing extensions over TCP, say — but everything below assumes RTU unless said otherwise, since that's every case the corpus actually documents.

This driver owns transport lifecycle (`open`/`close`) and unit/line topology only. Binding — turning a resolved definition into live `driver-kit` devices — is [`hw-modbus-kit`](12-Hw-modbus-kit.md)'s job, exactly as it is for `14`: this is a `driver-kit` driver, exactly like `14`: it creates the `DriverKit`, hands it to `createHwModbusKit` (12 §13), binds every unit with `bindDefinition()`, calls `kit.attach()` once (09 §3.10), and runs the handshake loop per unit (§9). It never touches a register address directly. Its own DAG entry is `['module-sdk', 'driver-kit', 'modbus-kit', 'hw-definitions']` (12 §12) — `hw-definitions` stays direct only for id/config resolution.

**Must not depend on:** any api, `main`, another driver.

## 2. Configuration

No autogen path exists for this driver at all. A line's units are never discovered, only declared:

```ts
interface ModbusIoConfig {
  transport: ModbusTransportConfig;                 // 11 §4 — modbus-rtu, ordinarily
  rates?: Record<string, number>;                   // named rate -> ms; overrides this driver's own defaults, §10
  devices: { unit: number; definition: string }[];   // never optional, never autogen-supplied — always present, possibly empty
}
```

```yaml
drivers:
  EXT:
    type: modbus-io
    transport: { kind: modbus-rtu, path: /dev/ttyNS0, baudRate: 19200, parity: none }
    rates: { fast: 200, slow: 5000 }
    devices:
      - { unit: 1, definition: modbus/unipi/xs11 }
      - { unit: 7, definition: custom/modbus/acme/wm-3f }
```

Rules, checked at config-parse time, needing no handshake — the same class as `14 §2`'s:

- **`unit` is unique per line.** Two configured units on the same `EXT` instance naming the same `unit` is fatal at config-parse — never a precedence question, never a silent last-write-wins. This is `10 §3`'s duplicate-address lesson (R04-2) applied one level up, before any wire traffic, rather than discovered as a wrong-relay bug on hardware.
- **`devices: []` is legal.** A line with nothing configured on it yet is a normal, not incomplete, configuration — no different from `14 §7`'s "zero onboard sections is legal."
- **Every `definition` must resolve**, the same fatal-at-`configure()` check `14 §6` already states for onboard: a `devices:` entry whose definition doesn't load or check (38 §6) rejects `configure()` outright, before any transport opens.

## 3. Addressing

A unit's address lives on the physical module, set by DIP switches or a software register — this driver never assigns one, only expects one. The precedence is a real trap worth stating plainly rather than assuming an installer already knows it (research/02 §5): the module reads its DIP switches once, at its own startup; if **any** switch is ON, the DIP address wins, at **even** parity; if **all** are OFF, the factory software default applies instead — address **15**, **no** parity. Moving a module between the two silently changes its parity, not just its address. This driver has no way to observe which mode a given module is in — the config's `unit` is a claim about what a client will find there, checked only at handshake (§6), never derived or corrected by this file.

Units are declared, never discovered. There is no bus-scan mode, deliberately: a full 1–254 sweep on top of every already-configured unit's own scan traffic is exactly the kind of bus-time cost `§5` exists to keep visible and bounded, for a capability (auto-discovery) this driver doesn't offer in the first place. Two failure shapes fall out of this, both already covered by existing machinery rather than needing new vocabulary:

- **A collision** — two configured units claiming the same `unit` — is `§2`'s config-parse check; it never reaches a handshake attempt.
- **A silent unit** — a configured `unit` nothing answers, or something else entirely answers at census/hardware-ID level — is a handshake failure (§6), and `§9` states what this driver does about it: never fatal, never mistaken for a healthy unit reading zero.

## 4. Tails and the unit's type

Every tail a unit binds starts with its `unit` number, so two units on one line never collide — two IAQ sensors both have a `sensor.temp.01`. The grammar is 12 §4's:

```
EXT:1.unipi.di.01      EXT:1.unipi.ro.01     …   # unit 1, an xS11
EXT:7.sensor.temp.01   EXT:7.sensor.co2.01   …   # unit 7, an IAQ
EXT:7.typeInfo                                   # unit 7's type info
```

Each configured unit also has one `modbus-kit.typeInfo` device at `<unit>.typeInfo` (12 §11.4): which definition the config names for it. It is bound at `configure()` from config alone, so it answers while the unit is down or before its handshake (§9) — a consumer can tell what a unit is without it answering. It is never stale.

```json
GET EXT:7.typeInfo → { "definition": "modbus/unipi/iaq-thc", "vendor": "unipi", "device": "iaq-thc", "name": "Unipi IAQ RW-THC" }
```

A consumer finds a unit's devices by the prefix and their kind — under `EXT:7.`, of kind `sensor.co2` — never by parsing the tail. A home template bundle does exactly that (19 §4).

Each unit is a level-1 group (12 §4, 09 §3.8) labelled `Unit <unit> · <definition name>` — "Unit 7 · Unipi IAQ RW-THC"; its definition's groups sit inside it.

## 5. Serial timing and the shared-bus budget

Wire time dominates here in a way it never does for `14`'s Modbus-TCP-to-loopback case, and that difference is this driver's own to manage, not `11`'s or `12`'s. Per research/08: a 10-register block at the Unipi default of 19200 baud, 8N1 costs ~17 ms of wire time plus t3.5's own ~2 ms of mandatory inter-frame silence — already handled by `11`'s `ModbusTransport`, never reimplemented here. What `11`'s per-line mutex does *not* do is add up what the units of one line cost together. This driver does, because it sees every unit configured on its line.

At `configure()`, once every `definition` has resolved (§2) and before any handshake, it computes two figures and logs them:

```text
cost(block) = nominal time of its read (11 §4) + t3.5 (11 §2)
cycle time  = Σ cost(block)                          every block of every configured unit, once
bus load    = Σ cost(block) ÷ period of its rate     the share of time the line is busy with scans
```

```text
one unit, one 10-register block at fast (200 ms), one at slow (5000 ms), 19200 baud, 8N1
cost       = 17.2 + 2.0              = 19.2 ms
cycle time = 2 × 19.2                = 38.4 ms
bus load   = 19.2/200 + 19.2/5000    = 10 %
```

It logs a warning, and never refuses to start, when:

- **the cycle time is over 625 ms** and a unit of the line binds `unipi.sectionWatchdog` (12 §11.2). That is 25 % (research/08 §6) of 2500 ms, the factory default of the master watchdog timeout (research/06 §2.8). A line saturated by scans can starve the refresh of a healthy unit's watchdog until it fires (issue #123 of EVOK).
- **the bus load is over 50 %.**

Rules:

- Both figures are computed once and count every configured unit: they describe the line with all units up. A unit whose handshake fails later (§9) does not change them.
- Only `modbus-rtu` has them. The other transports give no baud rate, so nothing is computed and nothing warns.
- 2500 ms is a constant of this driver; a definition has no key for it. A timeout changed on the unit, for example through `unipi.sectionWatchdog.timeoutMs`, is not seen.
- The master watchdog stays off: nothing in 12/14/15 refreshes it, so enabling it is a site decision outside this driver.

Raising the baud rate past 19200 is the single biggest lever available (research/08 §3: up to 4.2× at 115200) but is a site decision, never something this driver negotiates or auto-tunes — `transport.baudRate` is a plain config value, and the KB's own advice (lowest baud adequate for the EMC environment) is the installer's call, not this file's to second-guess.

Built-in `RateTable` defaults here are `{ fast: 200, slow: 5000 }` — two tiers, not `14`'s three, because research/08 §5's own split is exactly this: a fast bitmap/state block, and a slow block for counters and configuration, where "fast" already has to budget for one wire transaction's real cost rather than TCP-loopback's near-zero one. `rates:` (§2) overrides by name; an unresolved rate name at bind time is fatal, same as `14 §2`.

## 6. Model identification and handshake

Unchanged in mechanism from `14 §5`, applied per unit on a shared bus instead of per PLC section: `resolveDefinition()` and `bindDefinition()` at `configure()`, then `handshake()` until it succeeds, then `markReady()` (12 §10, §13), once per configured unit. What's new to this driver, not to the mechanism, is `12 §10`'s own pluggability: a unit's `definition` names its own `handshake` — `unipi.handshake`, the firmware, identity and census check of Unipi's boards, or `none` for a device with no identity block: the IAQ sensor, or a bring-your-own device (§8). Nothing here re-derives that dispatch; this section only narrates it from a line's own vantage point.

## 7. Extensions versus accessories

One driver, one config shape, one handshake/bind path for both — the model never forks in code. The only real difference is which built-in kind a definition declares: an extension's channels bind through `12 §11.1`/`§11.2`'s per-channel and section-wide kinds (`unipi.di`, `unipi.do`, `unipi.sectionWatchdog`, …), an accessory's through `§11.3`'s single-`@` sensor kinds (`sensor.temp`, `sensor.humidity`, …) — and an accessory never binds `unipi.sectionWatchdog` at all, since nothing in the corpus gives one a master watchdog.

`xG18` is the case worth naming rather than leaving implicit: physically it's an extension — its own RS-485 unit id, its register map filed alongside the other extensions (`docs/modbus-reg-map/extensions/`) — but it binds purely accessory-shaped kinds, eight `sensor.temp` instances and nothing else (`12 §11.3`). Nothing about this driver treats it specially; it's an ordinary configured unit whose definition happens to declare sensor kinds instead of I/O kinds. `EMO-R8`'s eight relays are the opposite gap: a real extension, still blocked on binding anything at all, because no register map exists yet anywhere (`12 §11.3`, §11) — not a limitation of this driver, a gap in the corpus.

## 8. Bring-your-own definition

The practical path for a device this driver's own authors never heard of, and its limits. Its definition comes from one of two places:

- **A file the operator writes**, `custom/modbus/<vendor>/<device>.yaml` under `hw_definitions/` in the config directory (basics/01 §3.2) — `acme`'s `wm-3f` sharing a line with ordinary Unipi units (§2's example).
- **A `hw-definition` plugin** (04 §5.2) in the vendor's package, id `modbus/<vendor>/<device>`, shipped together with the kinds, binder and handshake below.

A `custom/…` id is read from the operator's file, any other id from the `hw-definition` plugin of that id — ours, Unipi's or a vendor's (38 §2). Plugins never overlap: our own use reserved namespaces, and a plugin may use only its own (04 §4). Past the definition itself, three things a custom device may need, each already covered by `12`'s own mechanism rather than anything specific to this driver:

- **An unknown `kind`.** Resolved the same way as any other — `resolveDeviceKind` (09 §3.6) — to a real `DeviceType` a third-party package ships, `<vendor>.<name>`-shaped like every kind (12 §4). The type itself must already exist and be resolvable — a binder never fabricates one.
- **A register layout the generic walk can't express.** A `modbus-binder` plugin (`12 §8`), resolved the first time this line's `configure()` needs it.
- **An identity check that isn't Unipi's.** A `modbus-handshake` plugin (`12 §10`), or `none` when the device has no identity block to check at all.

**A third-party device we ship.** Its definition is ours, under `modbus/<vendor>/<device>`, and its kind is in 12 §11.5 — `modbus/dyp/ds1603da-3r`, the rainwater driver's level sensor (27). It speaks only 9600 baud and has no register to change that (research/15 §1.4), so it gets a line of its own:

```yaml
drivers:
  RS2:
    type: modbus-io
    transport: { kind: modbus-rtu, path: /dev/ttyNS1, baudRate: 9600, parity: none }
    rates: { slow: 2000 }
    devices:
      - { unit: 2, definition: modbus/dyp/ds1603da-3r }   # lower tank → RS2:2.dyp.ds1603da.01
      - { unit: 3, definition: modbus/dyp/ds1603da-3r }   # retention tank
```

The limit worth being honest about: none of this is a YAML-only extension point. A genuinely new kind or handshake is code — a plugin package (04) — never something expressible purely inside the definition file itself. What the definition file *does* fully control is which already-registered kind, binder, and handshake name a given unit uses.

## 9. Failure modes

Same two-class split `14 §6` already establishes, restated at the level a shared bus adds one real consequence to:

**Startup-fatal: a `definition`, `handshake`, or custom `kind`/binder that doesn't resolve.** Checked at `configure()`, before any transport opens — a broken install, a typo'd id, or a plugin package genuinely missing. This instance never starts; no partial bind, no degraded unit.

**Runtime-degraded, never fatal: a handshake that fails against live hardware.** A census/hardware-ID mismatch, or the unit simply not answering — either way the unit's device(s) stay registered and answer the generic `unreachable` kind (05 §8), and this driver retries the handshake every 5 s, forever, exactly as `14 §6` states for onboard. The consequence specific to a shared line: the unit's scan loop does not start until `markReady()`, so a degraded unit costs the line no scans while it's down; the figures of §5 still count it. This falls out of the existing mechanism for free; it isn't a separate quarantine this file has to implement.

## 10. Binding and rates

Delegated entirely to `hw-modbus-kit`, identically to `14 §8`: this driver opens one `ModbusTransport` per instance, calls `resolveDefinition(def)` and `bindDefinition(unit, resolved, rates, unitLabel)` once per unit, runs the handshake loop (§9), calls `markReady()` on success, and holds whatever `BoundDefinition` comes back until `stop()`. The built-in `RateTable` defaults are §5's `{ fast: 200, slow: 5000 }`; config's `rates:` (§2) overrides only the names it names.

## 11. Testing

Tier 1 (`design/basics/03-Testing.md`), against a `FakeModbusTransport` — no simulator, no hardware:

- Config parse: two `devices:` entries sharing one `unit` on the same line is rejected, naming both; `devices: []` is accepted; an `autogen` key anywhere on a `type: modbus-io` instance is rejected as a parse error, not silently ignored.
- Definition-resolution fatal: an unresolvable `definition`, `handshake` name, or custom `kind`/binder is rejected at `configure()`, before any transport call, naming which one.
- Bus budget (§5): a fixture line of several units, with register and bit blocks at two rates, logs the expected cycle time and bus load at `configure()`, before any handshake runs. A cycle time over 625 ms warns when a unit binds `unipi.sectionWatchdog` and does not when none does; a bus load over 50 % warns in both cases; neither refuses. A `modbus-tcp` and a `modbus-relay` line log no figure and no warning.
- Runtime-degraded isolation: one fixture unit whose handshake fails never starts a scan loop, while a sibling unit on the same line handshakes and binds normally, unaffected.
- Extensions vs accessories: a fixture accessory-shaped definition (sensor kinds only) binds with no `unipi.sectionWatchdog` present; a fixture `xG18`-shaped definition (extension unit, accessory kinds) binds identically to any other accessory.
- Tails: two units of the same fixture definition on one line bind without a duplicate-tail fatal, each under its own `<unit>.` prefix; `<unit>.typeInfo` answers the configured definition while its unit's handshake is still failing.

**Tier 2/3 (E2E)** — cases that join modules or touch a transport:

- Bring-your-own, end to end: a fixture custom unit of its own fixture kind, using a fixture package's `hw-definition`, `modbus-binder` and `modbus-handshake` plugins, handshakes and binds correctly, and a `GET`/`SET` round-trip reaches the binder's own handlers.
- One full run against two simulated units on one line, of different kinds, end to end: `configure()` → per-unit `handshake()` → `markReady()` → a `GET`/`SET` round-trip against at least one channel on each.
