# w1-hdrv — traits and coder findings: 22, 24, 25, 26, 27, 28

Cluster: docs 22 Almanac, 24 ISM8i, 25 MIM-B19N, 26 Central heating, 27 Rainwater, 28 AirGENIO (23 skipped, M5).
Cross-checked against 09 §3, 06 §3–4, 07 §4–5, 10, 11 §4–7, 12 §5/§11, 19 §5.2, 21 §1, 21-10 .. 21-13, design/libs/01.
Tags: [V] stated in a doc, [I] inferred, [GAP] docs silent.

## Traits

### 22 Almanac

T-22-001 | 22 §1 | drv,home | config,home | One master almanac per site; only the master calls providers and reads local sensors | `role: 'master'`, `MasterConfig`
T-22-002 | 22 §1, §6 | drv | config,lifecycle | A replica takes the master's config, computes calendar, clock and sun itself, relays the rest | `ReplicaConfig`, `status.config`
T-22-003 | 22 §1, §6 | drv,home | values,home | Master down is shown as `source` and `stale` on values at a replica, never as `unreachable` | `source`, `stale`
T-22-004 | 22 §1 | drv | config | Driver must not depend on api, `main` or another driver; home templates live in `@kapsle/driver-almanac/home` | `@kapsle/driver-almanac/home`
T-22-005 | 22 §1, §7 | drv | persist,res | Only the latest forecast run and 72 h of actual values are kept; no history | `run`, `ring`
T-22-006 | 22 §2 | drv | config | `AlmanacConfig = MasterConfig | ReplicaConfig`, discriminated by `role`; a replica has no `local` | `role`, `local`
T-22-007 | 22 §2 | drv | config,res | Defaults: forecast `everyS` 900, air 10800, warnings 600, `lostAfterS` 600, `sunnyPct` 60 | `everyS`, `lostAfterS`, `sunnyPct`
T-22-008 | 22 §2 | drv | lifecycle | Fatal at `configure()`: unknown `timeZone`, unknown `country`/`region`, `lat`/`lon` out of range | `configure()`, `timeZone`
T-22-009 | 22 §2, §5 | drv | sec | Coordinates are sent to providers rounded to 4 decimals; User-Agent is `kapsle/<version>` | `lat`, `lon`
T-22-010 | 22 §2 | drv | config | Local sensor sources: temperature `unipi.temp`\|`unipi.ai`, humidity `unipi.humidity`, rain `unipi.di` (optional `invert`), ghi `unipi.ai`\|`unipi.lux` | `AlmanacLocal`, `Linear`, `luxPerWm2`
T-22-011 | 22 §3 | drv | naming | Fixed tails: `status calendar clock sun outdoor forecast warnings air provider.forecast provider.air provider.warnings` | `almanac.*` kinds
T-22-012 | 22 §3 | drv | lifecycle,naming | `air`/`warnings` bound only if the master configures them; a replica binds what the master's `status.parts` lists | `status.parts`
T-22-013 | 22 §3 | drv,home | values | `Sourced<T>` = `{ value?, source: 'local'|'model'|'forecast', at, stale }` for `outdoor` temperature, humidity, wind, rain | `Sourced`, `Source`
T-22-014 | 22 §3, 21-13 §3.6 | drv,home | naming,home | `status.parts {air, warnings}` is what bundle `almanac` reads to resolve; other tails are fixed | `parts`
T-22-015 | 22 §3 | drv | time,values | `clock.now` emits every full minute in local wall time of `timeZone`; `clock.hour` every full hour | `almanac.clock`
T-22-016 | 22 §3 | drv | values | `sun.position.azimuth` is compass degrees, 0 = north, clockwise; suncalc's south-based radians converted | `azimuth`
T-22-017 | 22 §3 | drv | values | A missing `SunTimes` member means the event does not happen that day (polar) | `SunTimes`
T-22-018 | 22 §3 | drv,api | values,res | `calendar.days` / `sun.days`: `count` 1–400; `calendar.days` errorKind `outOfRange` | `days`, `outOfRange`
T-22-019 | 22 §3 | drv,home | values,res | `forecast.series { from, hours 1–312, fields? }` returns `Row[]` (15 or 60 min rows), now−72 h … horizon | `series`, `Row.minutes`, `Row.past`
T-22-020 | 22 §3 | drv,api | access | `provider.<name>.fetch` is `mutates`, errorKind `tooSoon`, at least 60 s since the last fetch | `fetch`, `tooSoon`
T-22-021 | 22 §4.1 | drv | time | Minute tick is rescheduled from the clock each time, never by adding 60 s; spring: no ticks in the missing hour; autumn: the hour ticks twice | `07 §5.2`
T-22-022 | 22 §4.1 | drv | time | System clocks are assumed in sync on every PLC; a clock jump is followed at the next tick, no ticks invented | 
T-22-023 | 22 §4.2 | drv | values | Day `kind` precedence: `publicHoliday` > `weekend` > `workday`; holiday type `school` dropped | `date-holidays`
T-22-024 | 22 §4.3 | drv | values | `phase` from elevation: −0.833° / −6° / −12° / −18°; dawn or dusk by solar noon | `Phase`
T-22-025 | 22 §4.4 | drv | values | `light.percent` absent below 5° elevation; `ghiClear` Haurwitz; `percent` clamped to 100 | `ghiClear`, `percent`
T-22-026 | 22 §4.5 | drv | values | Each `outdoor` field takes first source with a value: local, model, forecast, else absent; `stale` true from forecast or from model with fetch older than `everyS` | `source`, `stale`
T-22-027 | 22 §4.5 | drv | values,time | Local sensor is lost when unreachable, value stale, or no change of `at` for `lostAfterS`; model lost when last fetch older than 2 × `everyS` | `lostAfterS`
T-22-028 | 22 §4.5 | drv | values | A switch of source emits the field once; the value may jump | 
T-22-029 | 22 §4.6 | drv | persist,res | 5-minute ring buffer, 72 h; `t3h`,`t24h`,`rainPast` absent below ⅔ coverage; restored from KV; gaps filled from `past_days` | `ring`, `averages`, `rainPast`
T-22-030 | 22 §5 | drv | time,res | Open-Meteo 96 calls/day, air 8, CAP 144 at defaults; 429 doubles the interval up to 1 h, halves on success | `status.callsToday`
T-22-031 | 22 §5 | drv | values | `status.credits` carries CC BY credit text; UIs must show it | `credits`
T-22-032 | 22 §5 | drv | values | A warning leaves `active` at its `expires` or when the feed stops listing it | `warnings.active`
T-22-033 | 22 §6 | drv | lifecycle,config | Replica reads master `status.config` over a `RemoteLink` at each link-up and when it emits; stores it in KV `masterConfig` | `RemoteLink`, `masterConfig`
T-22-034 | 22 §6 | drv | lifecycle | Before first sync a replica has no location: calendar, sun, clock not reachable, `status.config` absent; once synced it runs from KV with master down | 
T-22-035 | 22 §6 | drv,home | home | Master's home devices are not `exposed`; each flat creates its own from its replica | `exposed`
T-22-036 | 22 §6 | drv | values | Replica recomputes `sun.light.ghi`, forecast summaries and `forecast.light` from the master's run, read by `series` at each new `issuedAt`; master down: cached run | `issuedAt`
T-22-037 | 22 §7 | drv | persist,res | KV keys: `run` ~50 KB per new run, `ring` ~50 KB hourly and on stop, `warnings`, `air`, `masterConfig` | `run`, `ring`
T-22-038 | 22 §8 | drv | lifecycle | KV unreachable at start: start empty, error logged, ring filled from `past_days` | 

### 24 ISM8i

T-24-001 | 24 §1 | drv | lifecycle,naming | Driver owns the TCP server (port 12004 default); the ISM8i is a TCP client | `Ism8Server`, `port`
T-24-002 | 24 §1, §4 | drv | lifecycle | Firmware 1.9+ assumed; keepalive DP 767 is the liveness check | `keepalive`, `noKeepalive`
T-24-003 | 24 §1 | drv | access | Driver writes only per-circuit program, setpoint correction, economy factor, DHW program and setpoint; boiler output and setpoint demand read-only | `circuit.*` channels
T-24-004 | 24 §1 | drv | home | Driver keeps no desired state; targets are 26's | 
T-24-005 | 24 §2 | drv | config | Config: `port`, `host`, `allow`, `ismHost`, `boilers` 1–4, `directCircuit`, `mixerCircuits`, `mixerModules`, `writeMinIntervalMs` 60 000, `maxWritesPerDay` 48 | `Ism8iConfig`
T-24-006 | 24 §2 | drv | lifecycle | Devices come from config, never from what arrives; fatal: duplicate in list, `maxWritesPerDay` < 1, `writeMinIntervalMs` < 1000 | 
T-24-007 | 24 §2, §5.2 | drv | persist,res | Write counts are the driver's only state: KV, every 10 min and on stop | `link.writes24h`
T-24-008 | 24 §3 | drv | naming | Tails: `link system boiler.<n> circuit.direct circuit.<n> mixer.<n>`; table fixed at `attach()` | `ism8i.*`
T-24-009 | 24 §3 | drv | values | Absent field = not reported since driver start; absent never means 0 | `T()`
T-24-010 | 24 §3 | drv | naming | Field ↔ datapoint by `wolf-ism8` key (`mixerCircuit2.setpointCorrection` ↔ `circuit.2.setpointCorrection`); driver adds no IDs | `byKey`
T-24-011 | 24 §3 | drv | values | Writable ranges: `setpointCorrection` −4…4 K, `economyFactor` 0…10 K, `dhwSetpoint` 25…65 °C, `program` enum, `dhwProgram` enum, `timeProgram` 1–3 | `Program`, `DhwProgram`
T-24-012 | 24 §4 | drv | lifecycle,time | No session: every device but `link` not reachable, values keep last; keepalive absent 120 s: library closes session; ISM reconnects | 
T-24-013 | 24 §4 | drv | values,time | A temperature jump over 20 K is held once until confirmed or 10 min; one warning per hold | 
T-24-014 | 24 §4 | drv | lifecycle | A new connection replaces the old session; values stay and are refreshed | 
T-24-015 | 24 §5.1 | drv | msg,access | SET answers: outside range `bad-payload`; equal to last reported `ok` nothing sent; no session `unreachable`; rate or budget `domain-error rateLimited` | `rateLimited`, `RejectedPayload`
T-24-016 | 24 §5.1 | drv | values | A field keeps showing what the ISM reported until the ISM reports the new value; SET answers the value set | 
T-24-017 | 24 §5.2 | drv | access,res | Write budget: library ≥ `writeMinIntervalMs` per datapoint; driver ≤ `maxWritesPerDay` rolling 24 h per datapoint (48 → 5.7 years to 100 000); 26 ≤ 1 write / 30 min / circuit | `maxWritesPerDay`
T-24-018 | 24 §5.2 | drv,home | persist | Persistence of written values is 26's: it compares desired with reported and rewrites after reconnect or read-all | 
T-24-019 | 24 §6 | drv,home | home | Template `temperature-from-ism8i-outdoor`: `TemperatureSensor` from `system.outdoorTemperature`, role `system`; not reachable while value absent | `temperature-from-ism8i-outdoor`
T-24-020 | 24 §8 | drv | lifecycle,time | `listen` failure is an error at start, retried every 30 s; connection from IP outside `allow` refused with warning | `allow`

### 25 MIM-B19N

T-25-001 | 25 §1 | drv | lifecycle | Driver embeds the Modbus engine; never binds `MODBUS_RAW`; line reached through a Raw Relay Driver (`modbus-relay`/`modbus-remote`) | `ModbusTransport`
T-25-002 | 25 §1 | drv | lifecycle | Every flat's instance polls only its own MIMs on the shared line; arbitration is the Raw Relay Driver's, the inter-request gap is this driver's | `gapMs`
T-25-003 | 25 §2 | drv | config | Config: `transport`, `gapMs` 50 (min 10), `statusMs` 10 000, `extrasMs` 30 000, `outdoorMs` 30 000, `nasaWrites` false, `modules[].unit`, `indoorUnits[].iu/model` | `MimB19nConfig`
T-25-004 | 25 §2 | drv | lifecycle | Fatal at `configure()`: duplicate `unit`, duplicate `iu` in a module, `iu` outside 0–47, model not in table, `gapMs` < 10 | 
T-25-005 | 25 §2 | drv | config | What a unit supports is a shipped model table (`IndoorModel`): modes, fan, swing, `windFree`, `altModes`, setpoint ranges and step | `IndoorModel`
T-25-006 | 25 §2 | drv | persist | Nothing in KV; room device restores and writes its own state after restart | 
T-25-007 | 25 §3 | drv | naming | Tails `<unit>.module`, `<unit>.outdoor`, `<unit>.iu.<iu>`; table fixed at `attach()` | `mimb19n.module`, `.outdoor`, `.indoorUnit`
T-25-008 | 25 §3 | drv | lifecycle,naming | Extra-register fields are `optional()`, bound while `extras` is `registered`; `swingLeftRight`/`altMode` only when the model has them | `extras`, `optional()`
T-25-009 | 25 §3 | drv | values | A mode value outside the enum: warning, last value kept | 
T-25-010 | 25 §3 | drv | values | Every indoor unit carries a copy `outdoor` of its MIM's outdoor state so the template needs one role | `OutdoorState`
T-25-011 | 25 §3.1 | drv | msg,access | SET answers: unsupported value / `windFree` while heating / extras write without `nasaWrites` `bad-payload`; same as read `ok` nothing sent; unit not ready or MIM silent `unreachable` | `RejectedPayload`
T-25-012 | 25 §3.1 | drv | values,time | A channel always shows the last value read; the unit is re-read 1 s after a SET | 
T-25-013 | 25 §3.2 | drv,home | values,home | `localChange {at, fields}` when a read differs from the last written value and is not within 10 s of that write; first read never a local change | `localChange`
T-25-014 | 25 §4 | drv | time,res | One request in flight per MIM, `gapMs` after each response; writes first; periods per block `statusMs` / `extrasMs` / `outdoorMs` | `gapMs`
T-25-015 | 25 §4 | drv | values,time | A field not refreshed in three of its periods marks its device stale | 
T-25-016 | 25 §4 | drv | res | Line budget [I per doc]: one indoor unit 0.09 s block + 0.03 s extras plus gaps; six units ≈ 1 s per 10 s; house of ~18 units 3–4 s per round | 
T-25-017 | 25 §5.1 | drv | lifecycle,time | Start: read PDU 0; while `tracking` retry every 10 s up to 10 min; unit ready only with bits 0–2 = 7; warning after 10 min | `tracking`, `comm`
T-25-018 | 25 §5.1 | drv | lifecycle | Extras (FC16 PDU 7000 / 6000) re-registered on daemon start, MIM answering again, `tracking` clears, `reregister`; all-zero extras taken as lost list | `reregister`
T-25-019 | 25 §5.2 | drv | config,access | `nasaWrites` default false; with it off `altMode` and `swingLeftRight` answer `bad-payload` | `nasaWrites`
T-25-020 | 25 §6.1 | drv,home | home | `room-ac-from-mimb19n` maps unit fields to `RoomAirConditioner`; `available.ac` not ok on `defrost` or `modeConflict` | `room-ac-from-mimb19n`
T-25-021 | 25 §6.1 | drv,home | home | `boost` = `altMode: 'fast'` with `nasaWrites`, else fan `high` and setpoint at its limit | `altMode`
T-25-022 | 25 §6.2 | drv,home | home | `temperature-from-mimb19n-outdoor`: `TemperatureSensor` from `outdoor.temperature`, role `outdoor` | 
T-25-023 | 25 §9 | drv | lifecycle | One `MimClient` per MIM over an adapter from `ModbusTransport`; pacing and one-in-flight are the driver's, not the library's | `mimTransport`

### 26 Central heating

T-26-001 | 26 §1 | drv | lifecycle | Runs on the boiler-room PLC; answers zone requests from room devices (21-10 §3.3), drives relays, trims circuits 1–3 through 24 | `heating.*`
T-26-002 | 26 §1, §5.4 | drv | access | This driver is the only writer of its relays (other drivers' `unipi.ro`), reached as `RemoteDevice`; a write from elsewhere is set back, counted, warned | `RemoteDevice`
T-26-003 | 26 §1 | drv | home | A zone knows no room temperature; it turns a `level` into valve time | 
T-26-004 | 26 §2 | drv | config | Plant config: `circuits[] {id mk1…mk5, name, reference, ism8i?}`, `zones[] {id, name, circuit, groups[]}`, `Group {emitter, stage, normallyOpen, relays[]}` | `CentralHeatingConfig`
T-26-005 | 26 §2 | drv | lifecycle | Fatal at `configure()`: duplicate id, unknown circuit, no or foreign reference zone, not exactly one base group, more than one boost group, relay in two groups | 
T-26-006 | 26 §2 | drv | lifecycle | Relay source of wrong kind is not fatal: group not reachable until it matches | 
T-26-007 | 26 §3 | drv | persist,config | Settings in KV via one SET of `control.settings`, persisted before the answer; defaults when nothing stored | `Settings`
T-26-008 | 26 §3 | drv | config,res | Defaults: periods 30 / 60 min, `minPulseMin` 6, saturation 10/90 %, `levelStepPct` 10, `maxSwitchesPerDay` 40, `wearWarning` 80 000, exercise 7 d / 5 min, `requestTimeoutMin` 15, boost 45 min / 70 % | `Settings`
T-26-009 | 26 §3 | drv | msg | Invalid settings answer `domain-error invalidSettings`, nothing saved (four order checks) | `invalidSettings`
T-26-010 | 26 §3, §7 | drv | persist | KV holds settings, per-circuit `season`, `available`, `desired` correction, relay counts (counts every 10 min) | 
T-26-011 | 26 §4 | drv | naming | Tails `control`, `circuit.<id>`, `zone.<id>`, `relay.<zone>.<n>`; zone ids may contain dots | `heating.control`, `heating.zone`, `heating.relay`
T-26-012 | 26 §4 | drv,home | access,home | `zone.request {mode: off|heat|baseline, level}` is a channel set by the room device; SET answers its own value, applies at next period | `request`
T-26-013 | 26 §4, 21-10 §3.3 | drv,home | home,msg | `zone.available {heat, reason: summer|fault|circuitOff}`, `running` are the contract the room side matches | `available`, `running`
T-26-014 | 26 §4 | drv | access | `season` and `available` are user decisions set in the Inspector; nothing else changes them | 
T-26-015 | 26 §5.1 | drv | lifecycle,time | Mode table: heat = duty cycle; off = closed; baseline (asked, or no request for `requestTimeoutMin`) = open; summer/unavailable closed; reference zone always open | `baseline`, `fallback`
T-26-016 | 26 §5.1 | drv | values | Valve open by type: NO ⇒ relay off, NC ⇒ relay on | `normallyOpen`
T-26-017 | 26 §5.2 | drv | time,res | R1–R6 duty rules: period radiator 30 / floor 60 min, saturation, min pulse 6 min, level step 10 %, mirrored periods (≤ 1 switch/period), budget stretch at 80 % of 40/day | `periodRadiatorMin`, `minPulseMin`
T-26-018 | 26 §5.2 | drv | time,res | Period starts staggered per relay: offset = period × index / count (spread switch-on current) | 
T-26-019 | 26 §5.2 | drv | res | Wear table: radiator 15–25 sw/day, worst 40; floor worst 24; limit "100 000" lifetime; [I] arithmetic in doc | `switchesToday`
T-26-020 | 26 §5.3 | drv | home | Boost group on/off only: on after base ≥ 90 % for 45 min, off below 70 % or mode not heat; `baseline` opens it | `boostAfterMin`
T-26-021 | 26 §5.4 | drv | time | Exercise: valve unmoved 7 d moved 5 min, one relay at a time, never the reference zone | `exerciseDays`
T-26-022 | 26 §6 | drv | home | Reference zone per circuit is never closed (flow path); its request drives correction: ≥ 90 % for 120 min ⇒ +0.5 K, ≤ 20 % ⇒ −0.5 K, limits ±4, one change per 30 min | `correction`
T-26-023 | 26 §6 | drv | persist,access | `desired` correction is kept in KV and written to `ism8i.circuit.setpointCorrection` whenever it differs from what 24 reports; first start adopts 24's value | `desired`, `reported`
T-26-024 | 26 §7 | drv | lifecycle | At daemon start every zone is `baseline` until its first request; relays found in another state are set (counted); starts staggered afresh | 
T-26-025 | 26 §7 | drv | lifecycle | PLC down: relays drop out via the extension section watchdog; NO zones open, NC close; Wolf heats on its curve | `sectionWatchdog`
T-26-026 | 26 §8 | drv | lifecycle | KV unreachable at start: defaults, `season: heating`, `available: true`, `desired` from 24, counts 0; settings SET answers `unreachable` | 
T-26-027 | 26 §4 | drv | values | `control.alarms {relayWear, relayUnreachable, ism8iUnreachable}` list tails | `alarms`

### 27 Rainwater

T-27-001 | 27 §1 | drv | lifecycle | Driver owns no transport; sources are other drivers' devices as `RemoteDevice`, the bypass over a `RemoteLink` | `RemoteDevice`, `RemoteLink`
T-27-002 | 27 §1, §5.2 | drv | access | Pump and valves are driven only by this driver (writer rule); mode, settings, mains lock in its KV namespace | 
T-27-003 | 27 §2 | drv | config | Config: `pump`, `lower` (required, floats optional), `upper?` (+`fill`,`drain`), `retention?`, `mains?`, `bypass?`, `forecast?`; levels from `dyp.ds1603da` or linear `unipi.ai` mA→mm | `RainwaterConfig`, `LevelSource`, `Float`
T-27-004 | 27 §2 | drv | lifecycle | Fatal: `bypass` without `mains`; `fullMm` > 2000 with `dyp.ds1603da`; wrong source kind not fatal (part not reachable) | 
T-27-005 | 27 §3 | drv | persist,config | `control.settings` SET persists to KV before answering; invalid order `domain-error invalidSettings`; undecodable stored value ⇒ defaults + warning | `Settings`, `invalidSettings`
T-27-006 | 27 §3 | drv | config,res | Defaults: low 10 %, high 90 %, refill +33 %, transfer −50 %, cutoff 5 %, resume 10 %, `mainsMaxS` 1200, bypass lead 30 s / lag 5 s, settle 10 s, smoothing 30 s, deadband 10 mm | `mainsMaxS`, `bypassLeadS`
T-27-007 | 27 §3 | drv | config | New setting applies at once; a running process keeps the target computed at its start | 
T-27-008 | 27 §4 | drv | naming | Tails `control lower upper retention pump valve.fill|drain|mains|bypass supply alarm.retentionHigh|refillFailed|cutoff|sensor|bypass`; unconfigured parts not bound | `rainwater.*`
T-27-009 | 27 §4, 21-11 §3.4 | drv,home | naming,home | `control.parts` gives this driver's own tails for the home bundle; consumers never parse a tail | `parts`
T-27-010 | 27 §4 | drv,api | access,msg | `control` calls: `refill`, `fillUpper` (errorKinds `notAuto`, `notPossible`), `stop`, `ack`; no-op calls answer `ok` | `refill`, `fillUpper`, `stop`, `ack`
T-27-011 | 27 §4 | drv | values | Level struct `{mm?, percent?, litres?, held}`; absent = no valid value; `held` only meaningful for `upper` | `Level`
T-27-012 | 27 §4, 21-11 §3.2 | drv,home | home | `supply.demand` channel is set by the home supply valve; `supply.available` = pump powered, no cutoff, mode not off, pump reachable | `supply`
T-27-013 | 27 §5.1 | drv | lifecycle | One process at a time (`refillFromUpper`, `refillFromMains`, `fillUpper`); starts when condition holds, checked on every input change; `stop` blocks restart until condition false once | `process`
T-27-014 | 27 §5.1 | drv | values | Targets are relative to the level at process start (+`refillPct` / −`transferPct`); reported in `target` | `target`
T-27-015 | 27 §5.1 | drv,home | home | Early transfer: `forecast.rainNext.h6` ≥ `earlyTransferMm` and lower ≥ `earlyTransferPct`; once per forecast crossing | `earlyTransferMm`
T-27-016 | 27 §5.2 | drv | access | Pump powered in `auto` except at cutoff (≤ `cutoffPct`, back above `resumePct`); pump has its own dry-run protection | `cutoffPct`, `resumePct`
T-27-017 | 27 §5.2 | drv,home | home | A demand pauses `fillUpper` (fill closed, target kept) and changes nothing else | `demand`
T-27-018 | 27 §5.3 | drv | access,time | Mains opens only after bypass on for `bypassLeadS`; bypass off `bypassLagS` after mains closes for any reason; bypass unreachable ⇒ no mains refill | `bypassLeadS`
T-27-019 | 27 §5.3 | drv | persist,access | Mains open longer than `mainsMaxS` ⇒ closed, `alarm.refillFailed`, lock until `ack`; the lock is saved in KV | `refillLock`
T-27-020 | 27 §5.5 | drv | access | Interlocks in `auto` and `manual`: fill and drain never together; mains needs bypass lead; pump never at cutoff; mains closes after `mainsMaxS` | 
T-27-021 | 27 §6.1 | drv | values | Conversion: `dyp` mm as read, under 40 mm ⇒ 0; `unipi.ai` linear, outside 3.6–21.0 mA ⇒ no value; `percent = mm/fullMm`, `litres` linear (boxes) | 
T-27-022 | 27 §6.2 | drv | values,time | `@` level is the median over `smoothingS`, emits on ≥ `deadbandMm` change; `raw` emits every value | `raw`
T-27-023 | 27 §6.3 | drv | values,time | Upper level is read only after the drain has been closed `settleS`; otherwise last value with `held: true`; estimated during `refillFromUpper` | `held`
T-27-024 | 27 §6.4 | drv | values | Source followed with `watchDevice`; stale `polled` counts as not reachable; level absent + `alarm.sensor`; float down: last value kept + level stands in | `watchDevice`
T-27-025 | 27 §7 | drv | access,msg | Modes `auto` / `manual` / `off`; valve and pump `@` SET only in `manual` (`notManual`, `interlock`); output changed elsewhere is set back in `auto`/`off`, taken as SET in `manual` | `mode`, `notManual`
T-27-026 | 27 §8 | drv | lifecycle,persist | KV holds `{mode, settings, refillLock}`, each persisted before it answers; at start every valve closed, `process` idle, no process saved | 
T-27-027 | 27 §5.4 | drv,home | home | `alarm.retentionHigh` = retention level ≥ `retentionAlarmPct` or `retention.high`; nothing else happens | 

### 28 AirGENIO

T-28-001 | 28 §1 | drv | lifecycle | One instance per 2VV unit over Modbus RTU through a Raw Relay Driver; engine embedded; never binds `MODBUS_RAW` | `ModbusTransport`
T-28-002 | 28 §2 | drv | config | Config: `transport`, `unitId` 1–247, `addressBase` 0|1 (default 1: PDU = listed − 1), `pollMs` 5000, `gapMs` 50, `keepUnitTimer` false, `syncClock` true | `AirgenioConfig`
T-28-003 | 28 §2 | drv | lifecycle | Fatal: `unitId` outside 1–247; `modbus-relay` `driverId` not a Raw Relay Driver | 
T-28-004 | 28 §3 | drv | time,res | Blocks: status FC04 15000–15049 and control FC03 21000–21016 every `pollMs` (control also after a write); service every 60 s; hardware/info at start and on return; clock hourly | `status`, `control`, `service`
T-28-005 | 28 §3 | drv | time | One request at a time, `gapMs` between two | 
T-28-006 | 28 §3 | drv | msg | Writes are FC06, one register each; echo must equal the value sent, else `domain-error notTaken` | `notTaken`
T-28-007 | 28 §3, 12 §5/§9 | drv | values | Readings use `polled()`; `stale` = last read of the block failed or none succeeded | `polled`, `stale`
T-28-008 | 28 §4 | drv | naming | Tails `unit`, `service`, `info`; table fixed at `attach()`; a missing sensor/heater is an absent struct member, never another table | `airgenio.unit`
T-28-009 | 28 §4 | drv | values | Channels on `unit`: `power`, `level` ‰ 0–1000, `boost`, `nobody`, `freeCooling`, `setpoint`; method `resetFilter` | `Permille`
T-28-010 | 28 §4 | drv,home | values,home | Readings `state`, `fans`, `temps`, `heaters`, `filter`, `faults`, `energy`, `limits`, `externalChange` — the set 21-12 §3.4 maps | 
T-28-011 | 28 §4 | drv | values | `temps`/`heaters`/`energy` members present only when `info.fitted` has them and the unit reports a value; sensor fault makes the member absent | `info.fitted`
T-28-012 | 28 §4 | drv | values | `level` and `setpoint` keep last value while stale | 
T-28-013 | 28 §5.1 | drv | lifecycle | Start order: read `hardware`,`info`; `attach()`; set timer and clock; poll; nothing written to `power`, `level`, `boost` (unit keeps state across kapsle restart) | 
T-28-014 | 28 §5.2 | drv,home | msg,values | `level` SET clamped to `limits.min..max`, rounded to `limits.step`, answer is the value written; outside manual mode `domain-error notManual` | `notManual`
T-28-015 | 28 §5.3 | drv | values | `faults.active` = names of set bits (table 15002–15004); only `supplyFan`/`extractFan` stop the unit | `Fault`
T-28-016 | 28 §5.4 | drv | access,time | Without `keepUnitTimer`, `TimeSwGlobalEnable` 21004 written 0 at start and whenever a poll finds 1 | `keepUnitTimer`
T-28-017 | 28 §5.4 | drv | time | With `syncClock`, local PLC time written to 17000–17006 + `SetFlag` 17007 (one FC16) at start and when `driftS` > 60 s | `syncClock`, `driftS`
T-28-018 | 28 §5.5 | drv,home | values,home | `externalChange {at, fields}` when a read differs from last read and is not this driver's SET in the last two `pollMs` | `externalChange`
T-28-019 | 28 §5.6 | drv | msg,access | `settings` SET writes only changed members in order, stops at first failure and answers its error; written ones stay | `settings`
T-28-020 | 28 §5.6 | drv | lifecycle,access | A changed `*` register sets `pendingReset`; the driver never resets the unit on its own; `softwareReset()` writes 10003 | `pendingReset`, `softwareReset`
T-28-021 | 28 §6 | drv | lifecycle | Unit not answering: every reading `stale`, a SET answers `unreachable`, home device not reachable | 
T-28-022 | 28 §7 | drv | lifecycle | Placement "in-process, as every Modbus driver (11 §8)"; one instance per unit | 
T-28-023 | 28 §8 | drv | config | Commissioning decides `addressBase`, boost end behaviour, `ventilationMode` manual, unit `boostMin` 60 | 

## Coder findings

### Cross-cutting (several docs share the root)

C-hdrv-001 | blocker | 24 §5.1; 26 §3; 27 §3, §7; 28 §5.2, §5.6 | undefined-error | SET on a `channel` is answered with `domain-error` kinds (`rateLimited`, `invalidSettings`, `notManual`, `interlock`, `notTaken`). 09 §3.1 allows `errorKinds` on a `method` only ("Not offered on `reading`/`channel`"), and 09 §3.6 lets an `onSet` throw only `RejectedPayload` (→ `bad-payload`) or `SourceUnreachable` (→ `unreachable`) | The coder cannot build these answers as written. He must pick: turn the writes into methods, map them to `bad-payload` with a detail string, or extend 09 with channel `errorKinds`. Callers (26 → 24 `rateLimited`, 21-12 → 28 `notManual`, 21-11 → 27) match on the kinds | Decide once in 09: channel SET may declare `errorKinds` (same closed-vocabulary rule as methods), or these docs use `bad-payload` + a stable `detail` code. Example: `setpointCorrection: channel(..., { errorKinds: ['rateLimited'] })`

C-hdrv-002 | major | 24 §4; 25 §4; 26 §8 | hidden-dependency | 24 §4 says "`stale` from the library ⇒ every device but `link` stale (09 §6) ⇒ not reachable for its consumers (19 §5.2)"; 25 §4 says a stale field "marks its device stale (09 §6)". 09 §6 is introspection following, not staleness. 24/25 fields carry no `stale`/`polled` member (28 and 22 do). 21 §1.2 says source staleness folds into `reachable` via `markStale` (19 §5.2), which needs a signal from the source. 09 §3.6 gives a GET handler no way to answer `unreachable` | How does a consumer (template `temperature-from-ism8i-outdoor`, 26's `ism8iUnreachable`, room template of 25) learn that 24/25 are silent? Without it the home device shows the last value as live after the ISM or MIM goes quiet | Give 24 and 25 devices an explicit signal: e.g. a `polled`-style `{ readAt, stale }` member on each reading, or a `link.connected`/`comm` field the template watches. State it in 24 §4 and 25 §4 and fix the 09 §6 reference

C-hdrv-003 | blocker | 22 §4.1; 28 §5.4; 24 §3 (`since`); 26 §4 (`since`); 25 §3.2 (`at`) | hidden-dependency | 22 needs wall-clock local time (minute tick, `timeZone`, DST, calendar dates, `Values.timestamp()`). 07 §4.1 `Clock` is monotonic only ("never wall-clock"); 02 §4.2 bans `Date.now()` outside logging; 07 §5.2 `scheduleRepeating` takes a fixed `intervalMs`. 22 §4.1 cites "rescheduled from the clock each time (07 §5.2)" — that primitive cannot align to a wall minute | There is no service that gives wall time, converts it to a time zone, or schedules "next full minute". The coder must invent one (and break 02 §4.2) or leave 22, 28 §5.4 (`syncClock`) and every `timestamp` field without a source | Add to 07 a `WallClock` (`nowDate(): Date`) and a `scheduleAtWall(next: (d: Date) => Date)` primitive, or name an allowed exception in 02 §4.2 for the almanac and timestamps

C-hdrv-004 | major | 24 §2, §5.2; 26 §3, §5.2, §7 | not-testable | Rolling 24 h limits (`maxWritesPerDay`, `maxSwitchesPerDay`, `switchesToday`) are said to be saved in KV as "counts" (`link.writes24h {key, count}`; "relay counts… every 10 min"). A count cannot rebuild a rolling window; the monotonic clock (07 §4.1) means nothing after restart | After a restart the window is empty or unknowable. A restart loop can then exceed the budget whose whole purpose is EEPROM and relay wear. Tests cannot check "rolling 24 h … restored" (26 §11) | State what is saved: a list of write timestamps (needs C-hdrv-003), or "window restarts at daemon start" and accept it. Example: `{ key, writes: [epochMs, …] }`

C-hdrv-005 | major | 22 §2; 27 §2 | undefined-type | Config uses untagged unions: `Address | Linear`, `Address | { address, invert: true }`, `Float`, `LevelSource`. 02 §3 decodes config through the module's `ValueType`; 06 §3 offers only tagged `union(tag, variants)` | Cannot be written with `Values`, cannot render in the Inspector config form (06 §4). The coder must guess the tagged YAML shape (`{ kind: 'linear', … }`?) and the examples in the doc then fail | Pick one shape per union, e.g. `temperature: { address }` or `{ address, in, out }` as one struct with optional `in`/`out`; `rain: { address, invert?: bool }`. Keep the plain-string shorthand only if 06 gets a normaliser

C-hdrv-006 | major | 26 §3; 27 §3 | undefined-default | `Settings` members all carry `default` (06 §4: "a struct member with `default` may be omitted and decodes to it"). `control.settings` is a `channel(Settings)` | A SET that sends only the changed member resets every omitted member to its default. Clients (Inspector form, script) may expect a patch | Say it: SET is a whole-struct replace, or the driver merges over the stored value. One line + an example

C-hdrv-007 | minor | 09 §3.1; 28 §5.2; 25 §3.1; 21 §1.3 | inconsistent-inside-doc | 09 says "A channel's SET always returns exactly what it was given"; 28 §5.2 answers the clamped, rounded value (`SET level 450` → `500`), 25 §3.1 rounds `setpoint`, 21 §1.3 says "the value taken — clamped, rounded" | A coder following 09 literally echoes the request | Reword 09 §3.1 to "the value taken" (type `TSet`)

C-hdrv-008 | minor | 22 §3; 25 §3 (`Error`, `Clock`) | ambiguous-term | `export const Clock = device('almanac.clock')` (22) shadows module-sdk's `Clock` interface (07 §4.1) in the same module; 25's `const Error = Values.optional(…)` shadows the global `Error` | Name clash in the driver's own source; `throw new Error` breaks | Rename: `ClockDevice`, `ErrorCode`

C-hdrv-009 | minor | 24 §5.1; 25 §3.1; 28 §6 | inconsistent-inside-doc | 24 answers no-session as `unreachable` for a SET, but `readAll`/`chargeDhw` declare `errorKinds: ['notConnected']` and §5.1 repeats "`notConnected`"; a method can return `unreachable` directly (09 §3.6) | Two kinds for one situation | Use `unreachable` everywhere, drop `notConnected`

### 22 Almanac

C-hdrv-010 | minor | 22 §3; 21-13 §2 | undefined-type | `method('reads', args, result, …)` for `calendar.days`, `sun.days`, `forecast.series`. 09 §3.3: `method(effect: 'none'|'mutates', result, args?, opts?)` — effect `'reads'` does not exist and the result/args order is swapped | Does not compile; the access default depends on the effect (`none` → `view`) | `method('none', Values.array(Day), Values.struct({ from, count }), { errorKinds: ['outOfRange'] })`

C-hdrv-011 | minor | 22 §3, §4.2 | missing-example | `DateStr = Values.string()` for 'YYYY-MM-DD' has no pattern or limit; `sun.days` declares no `errorKinds` although a bad `from` is possible; 06 gives `pattern` | A coder accepts any string and fails inside `date-holidays` | Add `pattern` to `DateStr`; say a malformed `from` is `bad-payload`

C-hdrv-012 | minor | 22 §3 | ambiguous-term | `forecast.series.hours` 1–312. The run is now−72 h … horizon (7 days) = 240 h; rows are 15 min for ~2 days then 60 min, so "hours" is neither rows nor the window | Where 312 comes from and what is returned for `hours` beyond the horizon is a guess | Define `hours` as the window length from `from`; state the cap source and truncation rule

C-hdrv-013 | minor | 22 §4.6 | undefined-default | Ring buffer has 5-minute samples, but the model's precipitation comes in 15-minute slots (`minutely_15`); how a 5-minute sample gets precipitation is not said; `at` of `Sourced` (time of the value or of the fetch) not said | The sums for `rainPast` differ by method | One line: "precipitation per slot is spread evenly over the slot's three samples"; "`at` = the instant of the value"

C-hdrv-014 | minor | 22 §6, §7 | undefined-default | Replica binds `air`/`warnings` per the master's `status.parts`, but KV `masterConfig` holds "the synced config" and no `parts` | A replica restarted while the master is down cannot know which endpoints to bind (only `warnings`/`air` keys hint) | Store `parts` with `masterConfig`

C-hdrv-015 | minor | 22 §6, §3 | undefined-error | "not `reachable`" for calendar/sun/clock before the first sync: the endpoints are bound, 09 gives a GET handler no `unreachable` answer, and the doc does not say what `GET calendar.today` returns | Coder guesses (error, absent value, unbound) | Say: not bound until synced (rebind at sync), or answer a defined error

C-hdrv-016 | minor | 22 §7 | unbounded | `run` ~50 KB is replaced every 15 min and `ring` ~50 KB hourly: ≈ 4.8 MB/day written through 10 §8/§9 (whole JSON in sqlite and mirror). 10 states no value size limit | Wear and mirror cost are decided by whoever implements it | State a value-size ceiling in 10, or store `run` only on change of `issuedAt` (already) and drop `ring` write to every 6 h + stop

### 24 ISM8i

C-hdrv-017 | minor | 24 §3 | undefined-type | `timeProgram` "reads the one of the three flags that is set; a SET writes `1` to that one": none set or several set is not defined; which datapoint IDs (`+5…+7`) map to 1–3 is by reference only | Reading when 0 or 2 flags are set is a guess | "none set ⇒ absent; several ⇒ lowest, warning"

C-hdrv-018 | minor | 24 §3 | missing-example | `boiler.state.label` "as FHEM's for CGB-2": the label table is not in the doc, and design/libs 01 §10 says no FHEM code (no licence) may be used | Coder either copies unlicensed text or invents labels | List the codes and labels in 24 or in the library's enum table

C-hdrv-019 | minor | 24 §4 | ambiguous-term | Jump filter "a temperature that moves by more than 20 K": which fields (all `Celsius` readings, including `boilerSetpoint`, `dhwSetpoint` reading?), first value after start, and what `held` looks like to consumers (stale? last value?) are not said | Filter scope differs between coders | Name the fields (the °C readings of `system`, `boiler`, `circuit`, `mixer`) and the first-value rule

C-hdrv-020 | minor | 24 §4; design/libs 01 §5 | hidden-dependency | Library `Clock` needs `setTimeout`/`clearTimeout`; 07 §4.1 `Clock` has only `now()`. Library also needs `debounceMs: { 53: 10 000 }` and `silenceTimeoutMs` (default 1 h) — 24 passes neither and §4 relies on "the library's silence check" | An adapter and the options are the coder's guess | List the `SessionOptions` the driver passes; define the adapter in 24 §4

C-hdrv-021 | minor | 24 §2, §5.1 | undefined-default | No statement of what `link.writes24h` contains when a datapoint was never written, or of the key format (`circuit.2.setpointCorrection` vs library key `mixerCircuit2.…`) | Key shape guessed | "key = the endpoint field path, e.g. `circuit.2.setpointCorrection`"

### 25 MIM-B19N

C-hdrv-022 | major | 25 §3, §5.1 | inconsistent-inside-doc | §3 says "Bound at `attach()`… the table never changes", then "The `optional` fields … are bound while `extras` is `registered`" and §5.1 re-registers after a MIM returns or `tracking` clears, with `failed` ⇒ "extra fields stay unbound". 09 §3.6: a bound device's namespace is closed; `bindDevice` takes optional fields at bind time; `unbindDevice` drops active subscriptions | Does an `indoorUnit` get unbound and bound again when extras become available, and when a MIM flaps? Subscribers (home template) lose the stream each time. Or are extras bound after `attach()` (when is that allowed)? | Follow 28's rule: bind all extras fields always, absent value until registered. Or state "unbind + bind the device, generation bump, once per `extras` change"

C-hdrv-023 | major | 25 §2, §3, §6.1 | undefined-type | `features: reading(Features)` — `Features` is never defined. 25 §6.1 maps "`behavior.supportedModes`, `special` values, limits, step ← `features`"; `IndoorModel` has `setpoint: { heat: [n,n], cool: [n,n], stepC }` | The coder must design the wire shape of `features` (a copy of `IndoorModel`? flat?) and the template mapping | Define `Features = Values.struct({...})` next to `IndoorModel`, with the table's names

C-hdrv-024 | major | 25 §3.2 | ambiguous-term | `localChange`: "the last value it wrote … A read value that differs from it — not within 10 s of that write — is a change made elsewhere". For a field kapsle never wrote (fan changed on the IR remote), the doc says only that "with nothing written yet, the first read is never a local change" | Whether an IR change to a never-written field is detected, which baseline is used, and what the unit's own changes (`realMode`, auto fan) do — all guesses. 21-10 `onLocalChange` (`pause`/`revert`) depends on it | Baseline = last value seen on a read, updated on every read; a difference not caused by a write in the last 10 s is local

C-hdrv-025 | minor | 25 §6.1; 21-10 §2 | undefined-error | `boost` uses `altMode: 'fast'` and `special` maps `sleep`/`quiet` to the same register `altMode`; `windFree` is a separate register. What happens when boost ends (restore the previous `altMode`?), and when `special: quiet` is set while boost is on or `windFree` is on | Two features write one register | Add the rule: boost saves and restores `altMode`; setting `special` clears the other one

C-hdrv-026 | minor | 25 §6.1 | ambiguous-term | `modeConflict` "while `outdoor.heatCool` is the opposite of what the room asks": `HeatCool` has `coolMain`/`heatMain`, and is absent without extras | Mapping of the four values to "opposite" unclear | Table: room asks `heat` → conflict on `cool`, `coolMain`; ask `cool` → `heat`, `heatMain`; absent → no conflict

C-hdrv-027 | minor | 25 §4 | missing-example | "Writes first. A write waits only for the request in flight": the SET's deadline and the queue depth are not given; 11 §4 gives no priority on the shared line, so "first" is only within this instance | SET timeout if the MIM queue is long is a guess | "A SET takes the next slot of its MIM; deadline = request deadline; at most one pending write per field (a newer SET replaces it)"

C-hdrv-028 | minor | 25 §9 | missing-example | `MimCallError` "the driver maps it back to a `CallOutcome`" — type and mapping to `unreachable`/`timeout`/`domain-error` not shown | Mapping guessed | Show the 5-line mapping

### 26 Central heating

C-hdrv-029 | major | 26 §4; 21-10 §2 | inconsistent-inside-doc | `zone.available.reason` is `'summer'|'fault'|'circuitOff'`; 21-10 `Reason` enum (`summer, lockout, window, fault, unreachable, defrost, modeConflict`) has no `circuitOff`, and 21-10 §3.3 repeats the 26 list | The template (driver-home) cannot map `circuitOff` to a `Reason`; the Thermostat shows the wrong reason or breaks decode | Add `circuitOff` to 21-10 `Reason`, or map it to `fault` in 21-10 §3.3

C-hdrv-030 | major | 26 §6; 24 §5, §8 | unbounded | "A refused write is tried again at the next difference" and 24 §8 "26 sees the difference and tries again within its budget". No retry interval is given. If the BM-2 ignores the write (A26 "Freigabe Smarthome" off, §7.3 of 24), `desired ≠ reported` stays true | 26 may write on every event (every read-all, poll, reconnect) until 24's 48/day budget is spent, and keep the datapoint at its limit all day | "At most one write per `correction.everyMin` per circuit while the difference lasts; after 3 tries in a row without a reported change: alarm and stop until the next change of `desired`"

C-hdrv-031 | major | 26 §7, §9 | undefined-default | §7 relies on "15's section watchdog" to drop relays when the PLC is down. The watchdog is a configurable device (`unipi.sectionWatchdog`, `enabled`, `timeoutMs`); 15/12 do not enable it by default and §9 commissioning does not mention it. A daemon crash with the PLC alive keeps relays as they were. No statement of the fail-safe for that case | Heating relays hold a state for hours or days after a crash; a closed bedroom loop in frost, or an open one all summer | Add to §9: enable the watchdog on every extension holding heating relays (timeout value), and write what a daemon-only crash does

C-hdrv-032 | minor | 26 §3 | undefined-error | `correction.stepK`, `minK`, `maxK` are plain floats; 24 only accepts −4…4 K in 0.5 steps (`bad-payload` otherwise). `invalidSettings` lists four checks, none of these | A step of 0.3 or `maxK` 6 is saved and then every write fails | Add to `invalidSettings`: `stepK` a multiple of 0.5; `minK ≥ −4`, `maxK ≤ 4`

C-hdrv-033 | minor | 26 §2, §4 | ambiguous-term | `relay.<zone>.<n>`: `<n>` (per zone, or per group?) not defined. Zone ids contain dots (`flat1.living`), so `relay.flat1.living.1`. `Circuit.reference` is "the zone's tail" while config `reference: flat1.living` is the id. 09 §3.6 closes a device's namespace: zones `a` and `a.b` would collide fatally; not in the §2 fatal list | Tail grammar and collision rule guessed | "`<n>` counts relays in the zone in group order, from 1"; "`reference` reading = the tail `zone.flat1.living`"; forbid an id that is a dotted prefix of another

C-hdrv-034 | minor | 26 §5.4 | undefined-default | "A write from elsewhere on a relay… set back at once, counted": how the driver tells its own echo from a foreign write (21-01 §3.1 has a rule; 26 has none), and whether "set back" is limited by R6 | A foreign write can start a set-back loop that burns the budget | Reuse 21-01 §3.1's own-echo rule; set-back obeys R6 except towards `baseline`

C-hdrv-035 | minor | 26 §5.2 R6 | undefined-default | "its period doubles until the rolling count falls below it" — the same threshold (32) for entry and exit; no band | Stretch flaps at the threshold | Exit at 60 % of `maxSwitchesPerDay`

C-hdrv-036 | minor | 26 §7 | undefined-default | After daemon start all zones are `baseline` until the first request: every NC relay switches on, and "Relays found in another state are set — counted". The 5-min heartbeat means a restart costs up to one extra switch per relay; the wear table does not include restarts | Counting rule for restarts guessed | State it, or exempt start-up switches from `switchesToday`

### 27 Rainwater

C-hdrv-037 | major | 27 §2, §3, §6.4 | ambiguous-term | `Float` is "`unipi.di`; true = the float is up". `tank.low` is "true = the tank is low" and `tank.high` "true = the tank is high". For a low-level float "up" means water is present, i.e. NOT low; the doc does not say whether `lowFloat` is inverted by default | Wrong polarity of the low float = pump runs dry / refill never starts. Coder decides | Define per float: `lowFloat` default `true = water present` (so `low = !up`) or state "`invert: true` is required for a normally-up low float"; add a commissioning step to check both floats with water in the tank

C-hdrv-038 | major | 27 §5.3, §8, §5.5 | undefined-default | `mainsMaxS`, the interlocks and the closing of every valve are software in this daemon. If the daemon, the thread or the PLC dies with the mains valve open (or the bypass off), nothing closes it; at start valves are closed, but not before. The valve type (NC/NO, power loss state) is not in §2 and the example only names "EV.103.01" | A stuck-open mains valve fills the tank without limit; mains water into the retention/sewer is a flood risk | Commissioning: the mains valve must be NC and on a watchdog-protected relay; state the daemon-down behaviour in §8

C-hdrv-039 | major | 27 §6.1, §2 | undefined-type | `unipi.ai` conversion: config `mA: [4, 20]`, but `unipi.ai` is a union by mode (12 §11.1, `current20`) whose current unit is not stated (the AO example in 09 §3.5 uses `uA`, 4 000–20 000); the field to read from the source (`value` inside the union and `polled`) is not named. Same for `dyp.ds1603da` `@` (12 §11.1 says reading + implied `polled`) | Factor 1000 and the member name guessed | "state the AI current unit (µA?) and the factor to mA"; name the member read from `polled` readings (also for 22 §2 `local.*`)

C-hdrv-040 | minor | 27 §8 | undefined-default | "The pump follows the saved mode, at cutoff once the lower level is known" — before the level is known (first read), the pump is powered in `auto`; §5.2 says "without a lower level, cutoff follows lower low" but nothing for 'not yet known' at start | Pump may run dry for the first poll after each restart | "Pump off until the first valid lower level or a configured float answers"

C-hdrv-041 | minor | 27 §4; 21-11 §3.2 | undefined-default | `supply.demand` is a driver channel; 21-11 resets it only at "daemon start" (home side). When only the rainwater driver restarts (reload), `demand` is false again but the home valve may still be `open`; 21-11 says "re-derived" without a source | Valve shows open with no demand, or demand lost | Say who re-sends: the home template re-writes `demand` when its link comes back (like 26's request heartbeat)

C-hdrv-042 | minor | 27 §3 | undefined-type | `earlyTransferMm: Values.float32({ …, optional: true, … })` uses `optional` as a semantics key, whereas 06 §3/§4 offer `Values.optional(c)` (and warn about `default` + `optional`) | Compile error or different schema | `Values.optional(Values.float32({ min: 0, unit: 'mm', label, hint }))`

### 28 AirGENIO

C-hdrv-043 | major | 28 §5.4 | unbounded | `TimeSwGlobalEnable` (21004) "written 0 at start and set back whenever a poll finds it 1". No limit or back-off if the unit keeps reverting it (panel, app, firmware); 21004 is not an endpoint, so the write is outside §3's "writes are SET" description | Possible write loop every `pollMs` into unit memory | "At most once per 60 s; after 3 tries warn and stop until restart"

C-hdrv-044 | minor | 28 §4 | undefined-default | `temps` register map: "15017–15019 (EXT1–3), 15022, 15023 (INT1, INT2), 15026" → six members (`outdoor, ext2, supply, extract, exhaust, room`) — which register feeds which member is not listed; `filter` comments ("15000 b13 | 15003 b3; 15002 b4–5; b2–3") do not say which bit is `due`, `warning`, `error`; `setpoint` is `Celsius` −40…100 while "range by `service.tempSensor`" is undefined | Register/bit mapping guessed from research/16 | One mapping table for `temps` and `filter`; give the `setpoint` ranges per `tempSensor` and the error for outside

C-hdrv-045 | minor | 28 §5.2, §3 | undefined-default | `level` SET while the unit is in standby (`power` false) or while `state` has never been read (`state.manual` unknown) — `notManual`, write, or `unreachable`? The home template writes `power` then `level` (21-12 §3.4) | Order and answer guessed | "Written regardless of `power`; `state.manual` unknown ⇒ `unreachable`"

C-hdrv-046 | minor | 28 §7 | ambiguous-term | "In-process, as every Modbus driver (11 §8)": 01 §3 has two placements (`worker_thread` default, `child_process`); 11 §8 leaves the choice to config. This driver has no native code of its own | "In-process" could be read as `single_thread` (removed) | "Default `worker_thread`; no native code here, any placement works"

C-hdrv-047 | minor | 28 §5.5 | missing-example | Own-write detection "a SET in the last two `pollMs` that wrote that value" — after a clamped SET (`450` → `500`) the written value is 500; a panel change to the same value within two polls is lost; "right after a write" extra `control` read interacts with the window | Edge case behaviour guessed | One example with timing

C-hdrv-048 | minor | 28 §3; 11 §4 | missing-example | The `clock` write (FC16 17000–17006 + `SetFlag` 17007, one request of 8 registers) needs the wall time (C-hdrv-003) and a time zone; "local PLC time" source not named; DST handling of `driftS` (hourly jump) not stated | `driftS` may oscillate at DST change | Use the 22 replica's `timeZone` or the OS zone; ignore drift for one poll after a zone change
