# 14 — Onboard driver

## 1. Scope

The controller's own I/O — sections 1..3 — reached over Modbus TCP to `unipitcp`. `unipitcp` already owns the SPI/I2C access to those boards and exposes it over Modbus TCP; a second, independent SPI client would contend with `unipitcp` itself for the same bus. So this driver talks Modbus TCP like everything else that touches this hardware, never SPI directly — the same reason EVOK never speaks SPI either.

Named `onboard` rather than `plc`, because the whole box is the PLC and extensions attach to it — "the PLC driver" would read as covering everything, including 09.

This driver owns transport lifecycle (`open`/`close`) and unit topology only. Binding — turning a resolved definition into live `driver-kit` devices — is [`hw-modbus-kit`](12-Hw-modbus-kit.md)'s job. This is a `driver-kit` driver: it creates the `DriverKit`, hands it to `createHwModbusKit` (12 §13), binds every configured unit with `bindDefinition()`, then calls `kit.attach()` once (09 §3.10). It runs the handshake (12 §10) per unit and never touches a register address directly.

**Must not depend on:** any api, `main`, another driver.

## 2. Configuration

```ts
const Transport = Values.struct({
  kind:      Values.string({ enumValues: ['modbus-tcp'], default: 'modbus-tcp' }),
  host:      Values.string({ label: 'Host' }),
  port:      Values.uint16({ label: 'Port', min: 1, default: 502 }),
  timeoutMs: Values.optional(Values.uint32({ label: 'Timeout', unit: 'ms', min: 1 })),
  maxFailures: Values.optional(Values.uint8({ label: 'Failures until offline', min: 1 })),
  probeMs:   Values.optional(Values.uint32({ label: 'Probe period of an offline unit', unit: 'ms', min: 1 })),
}, { label: 'Transport' });

const Devices = Values.array(Values.struct({
  unit:       Values.uint8({ label: 'Unit' }),
  definition: Values.string({ label: 'Definition' }),
}), { label: 'Devices' });

const Rates = Values.record(Values.uint32({ unit: 'ms', min: 1 }),
  { label: 'Scan rates', hint: 'rate name → period' });   // overrides this driver's own defaults — §8

const OnboardConfig = Values.union('source', {
  autogen: Values.struct({ rates: Values.optional(Rates) }, { label: 'This box, from autogen-onboard.yaml' }),
  manual:  Values.struct({ transport: Transport, devices: Devices, rates: Values.optional(Rates) }, { label: 'Manual' }),
});
type OnboardConfig = Infer<typeof OnboardConfig>;
```

```yaml
drivers:
  PLC:
    type: onboard
    source: autogen               # this driver reads <config dir>/autogen-onboard.yaml at configure() — §3

  PLC2:
    type: onboard
    source: manual
    transport: { kind: modbus-tcp, host: 127.0.0.1, port: 502 }
    rates: { fast: 100, medium: 500 }
    devices:
      - { unit: 1, definition: modbus/unipi/brain-s107 }
      - { unit: 2, definition: modbus/unipi/e4ai4ao4di5ro }
```

Rules, checked at config-parse time, needing no handshake — the same class as research/13 §Validation. The union states the first two by itself:

- **`source: autogen` has no `transport:` and no `devices:`.** Both come from `autogen-onboard.yaml` instead (§3); either one next to `source: autogen` is an `unknown-field` issue (06 §5), not a precedence rule.
- **`source: manual` requires `transport:` and `devices:`.** `devices: []` is legal — a controller with no onboard sections (the Gate) is a normal, not incomplete, configuration; §7 says what that means to a client.
- **`transport.host` is never assumed to be local.** Manual mode is exactly how an operator points this driver at a `unipitcp` reachable over the network rather than the box's own loopback — deliberate, not an oversight. `source: autogen` always resolves to a local endpoint (§4), because it's describing this box's own hardware; reaching a remote one is what manual mode is for.
- **`rates` is independent of `source`.** It's operator policy (12 §3's "performance contract"), never a hardware fact, so it stays a plain optional key regardless of which mode supplies the transport and devices. Unspecified names fall back to this driver's own built-in defaults (§8); a name a bound definition's `blocks[].rate` needs, that has neither an override here nor a built-in default, is fatal at `configure()`, naming the missing rate.

## 3. `autogen-onboard.yaml`

```yaml
# /etc/kapsle/autogen-onboard.yaml — written only by autogen (§4), never by hand, never by main or this driver
schema: 1
generatedAt: 2026-09-24T10:03:00Z
generatedBy: run.d                  # run.d | manual — diagnostic only
fingerprint: "sha256:3a1c..."       # SHA-256 of "<platform_id> <product_model>" (§4), here "0407 M527" — diagnostic only, nothing compares it
transport:
  kind: modbus-tcp
  host: 127.0.0.1
  port: 502
devices:
  - unit: 1
    definition: modbus/unipi/brain-s107
    boardCode: "00"                 # diagnostic — which board (§4) matched
  - unit: 2
    definition: modbus/unipi/board-4di5ro4ai4ao
    boardCode: "13"
```

`autogen` (§4) always runs as root, outside the daemon:

| started by | when |
|---|---|
| `run.d` script | `os-configurator` detects a hardware change, early boot |
| `run.d` script, through `postinst` | install and upgrade, also with unchanged hardware: `dpkg-trigger os-configurator-force` — never `os-configurator -f` directly, which may reboot the machine (ADR-0006) |
| the administrator | the system has no hook directory (§4) |

**This driver only reads the file**, from `ctx.configDir` (05 §10), as the 1-Wire driver does (16 §3). It never runs `autogen` and does not check `fingerprint`:

- The daemon and its child processes cannot write `/etc/kapsle/` (basics/01 §3.5).
- After a hardware change `autogen` writes a new file and restarts the daemon (basics/01 §3.3.2). With an old file the handshake (§5) refuses only a unit whose firmware, hardware id or channel counts do not fit its definition. A different board with the same counts passes when the definition has no hardware id, and an added board stays unseen. So `autogen` must run after every hardware change.
- A file that is missing or does not have the form above rejects `configure()`, before any transport opens. The error names its path and `autogen` of `kapsle-unipi`, which writes it.

## 4. `autogen`

A TypeScript program in `packages/unipi`, shipped by the `kapsle-unipi` package alongside the YAML catalog it reads from (basics/01 §3.3.2) — one package, so the program and the catalog it maps into can never drift out of sync with each other. Its `run.d` script, which runs it with Node, is installed to `/opt/unipi/os-configurator/run.d/61-kapsle-autogen.sh` or the Debian-12-observed `/usr/lib/unipi/run.d`, whichever exists. The script passes `--generated-by run.d`; without the argument `generatedBy` is `manual`.

If neither directory exists, `postinst` installs no script. The administrator then runs `autogen` after the installation and after every hardware change:

```sh
sudo node /usr/lib/kapsle/plugins/node_modules/@kapsle/unipi/dist/autogen.js
```

What it does, each run:

1. **Reads the product** from `/run/unipi-plc/unipi-id/`. A file that is not there is asked from `unipiid <name>`, on `PATH` or in `/opt/unipi/tools/`. `unipiid` exits 0 also when it finds nothing, so an empty answer is a missing fact.

   | File | Example | Form |
   |---|---|---|
   | `platform_id` | `0407` | four hex digits; the low byte is the family |
   | `product_model` | `M527` | text, with a line end |

   `os-configurator` makes its `run.d` variables (`UNIPI_PRODUCT_ID`, `CARDS`, …) from the same files ([source](https://github.com/UnipiTechnology/os-configurator/blob/5d4bce20030954642c1ac92989c4cade9c7177fe/src/os-configurator.py)). `autogen` does not read them: a run by the administrator has none.
2. **Resolves the boards** by family:

   | Family | Boards |
   |---|---|
   | 7, Patron | the board codes of the product id, from the Patron rows of research/21 |
   | 3, Neuron | the board codes of the product id, from the Neuron rows of research/21 |
   | 2, Gate | none, for every product id: `devices: []` |
   | any other | refused |

   - A Patron with an old EEPROM has a product id that is in no table. Then the row is found by `product_model`, ignoring case, as `os-configurator` does: `ff07` with `S167` is `0a07`.
   - The boards `00`, `08` and `13` are the same on a Patron and on a Neuron: the vendor maps agree in every register that the definitions use. So one definition serves both families, and its name does not say "Patron". Example: an L203 is `00`, `08`, `08`.
   - Board `01` of a Neuron M103 is refused: it has no registers 4000 and 4001, which the definition of the Patron board `01` reads. The handshake (§5) would not notice, since the channel counts are equal. Every other Neuron board has no definition and is refused by step 3.
   - Any other family is accepted when definitions for it ship.
   - Card slots are not read: no Patron, Neuron or Gate has them.
3. **Emits one `devices:` entry per board**, in the order of the table, from unit 1. The definition is the one whose `identifies.boardCodes` (38 §3.1) has the code. A code that no definition has is refused, like `30` of an M537.
4. **Resolves the transport endpoint**: `LISTEN_IP` and `LISTEN_PORT` of `/etc/default/unipitcp`, each where present, else `127.0.0.1` and `502`. `0.0.0.0` means all interfaces, so it becomes `127.0.0.1`.
5. **Looks for `owserver`**, for the 1-Wire file (16 §3).
6. **Writes the files**, after every step before has passed. Each is written atomically — temp file plus rename, never a partial write visible to a reader. Owner `root:kapsle`, mode `0640` (basics/01 §3.5), so the daemon can read it.

Refused, or a missing fact, means: a message that names the product and the reason, a non-zero exit, and neither file written. The previous files stay. evok's script prints "Device not recognized!" and exits 0 instead; a silently wrong file is the wrong-relay failure class of research/13 §2.1, one step earlier.

## 5. Model identification and handshake

Fully specified by [12 §10](12-Hw-modbus-kit.md#10-handshake); this section only narrates it from this driver's own vantage point, never re-derives it. Every board answers the same identification block at holding 1000–1009. Per configured unit, once per attempt (retries: §6):

- `identifies.hardwareId` (register 1004) is the authoritative check where known.
- `census` (registers 1001/1002) is the fallback everywhere else — most of the supported set, since Unipi publishes no hardware-ID table. A definition with a null `hardwareId` is normal, not incomplete.
- Firmware is read first: a board older than `identifies.minFirmware` fails the handshake.

What §6 covers is what this driver does with a non-`ok` `HandshakeResult` — 12 states the check, not the consequence to a running instance.

## 6. Failure modes

Two distinct classes, deliberately not one:

**Startup-fatal: a `definition` that doesn't load or check (38 §6).** Since the catalog and `autogen` ship in one package, this only happens on a broken install — a manually deleted YAML file, most likely. Resolution is attempted for every configured or autogen-supplied `definition` at `configure()`, before any transport opens; a failure there rejects `configure()` outright; this driver instance never starts — no partial bind, no degraded unit, the same "never run on hardware it doesn't fully describe" stance research/13 §6 already takes for the corpus as a whole. If this is the only driver configured, the practical effect is that `kapsle` does nothing useful, even though `main` itself keeps running per 02's per-instance failure handling — worth stating plainly rather than implying the whole process exits, since nothing else in `main`'s design (02 §7, §7.1) makes that claim.

**Runtime-degraded, never fatal: a handshake that fails against live hardware.** A census/hardwareId mismatch, or the board being genuinely unreachable — either way the unit's device(s) stay registered, introspection lists them, and any `GET`/`SET` against them answers the existing generic `unreachable` kind (05 §8). No bespoke state machine: this is the same vocabulary every other driver already uses for "the wire didn't answer." This driver retries the handshake every 5 s, forever, as one loop per unit; the kit makes a single attempt (12 §10). Once it succeeds, `markReady()` starts the unit's scan loop and the unit answers for real.

The dividing line: a definition failing to *resolve* is a configuration problem, caught before any wire traffic; a definition resolving fine but the live board disagreeing or not answering is a *reachability* problem, and reachability is never grounds to stop the daemon.

## 7. Sections and cardinality

**At most one onboard driver instance.** This file states the rule, but does not enforce it in code. `unipitcp` is a fact about the box, not something this driver can see two of; running two onboard instances against it is a configuration mistake, and it's the administrator's responsibility not to make it, the same stance `main` already takes on resource collisions generally (02 §9). One gap worth naming honestly: `main`'s own collision warning compares literal `transport:` keys in config.yaml, so it does not catch two `source: autogen` onboard instances — both would resolve the same host:port only once each reads `autogen-onboard.yaml` at `configure()`, after that static check has already run. Not closed by tooling; left as an operational note.

Zero onboard sections (the Gate) is legal — `devices: []`.

## 8. Binding and rates

Delegated entirely to [`hw-modbus-kit`](12-Hw-modbus-kit.md): this driver opens one `ModbusTransport` per instance, loads each definition with `loadDefinition` of its kit's `modbus` namespace (12 §13), calls `resolveDefinition(def)` and `bindDefinition(unit, resolved, rates, unitLabel)` once per unit (§2), runs the handshake loop (§5, §6) and calls `markReady()` on success, and holds whatever `BoundDefinition` comes back until `stop()`. A section is a level-1 group (12 §4) labelled `Section <unit> · <definition name>` — "Section 2 · Patron M527 board".

The unit is the section, so it is the first tail segment — `PLC:1.unipi.di.01`, `PLC:2.unipi.ro.01` (12 §4). Each configured unit also gets `<unit>.typeInfo` (12 §11.4), bound by `bindTypeInfo()` at `configure()` from config alone, so it answers before the unit's handshake succeeds.

This driver's own built-in `RateTable` defaults — the names the shipped catalog's `blocks[].rate` actually uses — are `{ fast: 100, medium: 500, slow: 5000 }`. Config's `rates:` (§2) only overrides names it names; everything else keeps the built-in value.

## 9. Unipi OS interaction and packaging

Install paths, the two-package split (`kapsle` / `kapsle-unipi`), and the `run.d`/`postinst` mechanics are [01-Package.md §3](../basics/01-Package.md#3-packaging-and-installation)'s to state and are not repeated here — §3 and §4 above narrate this driver's own use of that mechanism, not the packaging design itself.

One thing genuinely unverified and left that way rather than guessed at: whether `unipitcp` accepts more than one concurrent Modbus TCP client. §7's collision note is the only comment this file makes on that subject.

## 10. Testing

Tier 1 (`design/basics/03-Testing.md`), against a `FakeModbusTransport` — no simulator, no hardware:

- Config parse: `source: autogen` with `transport` or `devices` is rejected (`unknown-field`); `source: manual` missing either is rejected (`required`); `devices: []` under `source: manual` is accepted.
- Autogen file (§3), in a temp `configDir` (05 §13): its `transport` and `devices` are used; a missing file and one without `transport` reject `configure()`, naming the path, before any `ModbusTransport.open()` call.
- `autogen` itself (in `@kapsle/unipi`), with the id files, `unipiid`, `/etc/default/unipitcp` and `owserver` as fakes:
  - the facts of an M527 give the two files; `generatedBy` is `run.d` with the argument of §4 and `manual` without it;
  - without the id files the answers of `unipiid` give the same files; an empty answer is refused;
  - `ff07` with `S167` gives the boards of an S167; `ff07` with an unknown model is refused;
  - a Gate with any product id gives `devices: []`;
  - the facts of a Neuron L203 (`0603`) give three units with the boards `00`, `08`, `08`;
  - a Neuron M103, a Neuron L303, a Unipi 1.1 and an M537 are refused;
  - `LISTEN_IP` and `LISTEN_PORT` are used, one without the other too; `0.0.0.0` gives `127.0.0.1`;
  - without `owserver` only the onboard file is written, and an older 1-Wire file stays as it was;
  - refused: the exit is non-zero and both older files stay as they were.
- Definition-resolution fatal: a `devices:` entry naming an id with no matching file anywhere (shipped or custom) rejects `configure()`, naming the id — asserted before any `ModbusTransport.open()` call.
- Reachability, not fatal: a fixture unit whose handshake fails (census mismatch) is still listed in introspection; a `GET` against it answers `unreachable`; a later change in the `FakeModbusTransport` that lets the handshake succeed brings it to a normal bound state without a restart.
- Rate resolution: a fixture definition naming a `rate` this driver has no built-in default for and no config override for is fatal at `configure()`, naming the rate.
- Tails: two units whose definitions share a kind bind without a duplicate-tail fatal, each under its own `<unit>.` prefix; `<unit>.typeInfo` answers while that unit's handshake is still failing.

**Tier 2/3 (E2E)** — cases that join modules or touch a transport:

- One full run against a simulated board `00` end to end: `configure()` → `handshake()` → `markReady()` → a `GET`/`SET` round-trip against at least one `unipi.di` and one `unipi.do` channel.
