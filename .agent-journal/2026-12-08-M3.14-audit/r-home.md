# r-home — resources: rules, almanac, heating loops, template/bundle instances, 120 devices x 40 rules

Wave 3, agent `r-home`. Inputs: `b-home`, `w1-home`, `w1-dev`, `w1-hdrv`, `f-read`, `f-home`, `b-time`, `b-values`, and the docs 05, 07, 09, 10, 12, 14, 15, 19, 20, 21-xx, 22, 26, 27, 28. Every cited doc line was re-read.
Counts: blocker 0 | major 5 | minor 8 (ids R-home-001 ... R-home-013).
Tags: [V] doc, [I] my estimate, [GAP] unknown. No code was run. Nothing outside this file was changed.

## 0. Assumptions

**Hardware.** Patron: `i.MX 8M Mini, 1 GB / 8 GB eMMC` [V research/02-hardware-model.md l.32]. Core count, clock, eMMC endurance, Node heap limit: [GAP] — no research file gives them. So CPU is reported as **events per second** and **core-ms per second at an assumed per-event cost**. The cost per event is [I] and unmeasured (baseline measurement is research/11 item 13). I use 80 us per event for "send + clone + receive + decode + handler" and show a 5x worse case.

**Reference mix (120 home devices, my choice, sums to 120):**

| Group | Devices | Sources (bindings) | Notes |
|---|---|---|---|
| lights | 30 (20 DALI, 6 relay on/off, 4 AO dimmed) | 33 | |
| switches (`switch-from-di`) | 24 | 24 | 8 DI onboard (`fast` 100 ms), 16 DI on extensions (`fast` 200 ms) |
| window coverings | 10 | 20 | 2 relays each, 21-06 |
| plug-in units | 10 | 10 | |
| sensors | 22 | 22 | 10 x 1-Wire (60 s scan, 16 §), 12 on extensions (`slow`) |
| thermostats | 12 | 24 | hydronic PI, sensor + zone each; no Wolf (no `ism8i`) |
| ventilation | 1 | 1 | 28, `pollMs` 5000 |
| rainwater tank, valve, alarm | 3 | 3 | 27 |
| almanac bundle | 8 | 14 | 21-13 §3.6 |
| **Total** | **120** | **~150** | 150 `watchDevice` calls (19 §5.2) |

Rules: 40 (30 `toggle-on-press`/`dimmer-on-longpress`/`one-button-window-cover`, 6 `on-and-set-delay-off` + `delay-off` pairs, 4 others), average 4 devices per rule, 5 TimerRelays among the 120.
Relays: 48 (8 onboard, 40 on extensions), 14 of them heating. DI: 24. AI: 6 on onboard (`medium` 500 ms). Rainwater: 3 level sensors, `slow` 2000 ms [V 12 l.394].
Clients: `api-ws` 3 (Overview, a script that subscribes `home:*`, Console). Quiet house: 100 presses/day, 12 rooms, nothing running except the almanac.

**Where it runs [V]:** the home driver is one `worker_thread` (01 §3) with its own event loop. Devices, templates, rules and the Matter controller share it (19 §1, 20 §1). KV is another thread (10). One slow rule or save therefore slows all 120 devices.

## 1. Steady-state events per second (quiet house)

"Clean" = a driver emits only on a change of the value. "Naive" = one event per scan, because `polled.readAt` differs every scan [V 12 l.37, 129; f-read fread-001; f-home F-home-003]. The docs do not say which one 12/14/15 build [GAP].

| Source into the home driver | Count | Rate | Clean | Naive |
|---|---|---|---|---|
| DI edges (`switch-from-di`, `fast`) | 24 | 8 x 10/s + 16 x 5/s = 160/s | 0.01/s (300 events/day) | **160/s** |
| Relay read-back (`fast` state block [V 15 l.77]) | 48 | 8 x 10 + 40 x 5 = 280/s | 0.01/s | **280/s** |
| AI, onboard `medium` 500 ms | 6 | 6 x 2 = 12/s | 0 to 12/s [I: ADC noise defeats change detection] | 12/s |
| Sensors on extensions, `slow` | 12 | ~1.2/s (5 s) | 0.3/s | 1.2/s |
| 1-Wire, 60 s [V 16 §] | 10 | 0.17/s | 0.17/s | 0.17/s |
| Ventilation, `pollMs` 5000, two blocks [V 28 l.62-63] | 1 | 0.4/s | 0.02/s | 0.4/s |
| Almanac (22 §3-4): `clock.now`, `sun.position`, `sun.light` once a minute; local temp | 1 | 3/min + ~3/min | 0.1/s | 0.1/s |
| Heating: 12 thermostat requests every 5 min [V 21-10 l.27] + zone status | 12 | 0.04/s | 0.05/s | 0.05/s |
| Rainwater: 3 sensors x 0.5/s into the rainwater thread (not home) | 3 | 1.5/s | 1.5/s | 1.5/s |
| Running countdowns (1 Hz each [V 21 §1.5]), 0 to 5 | 0-5 | 0-5/s | same | same |
| **Into the home thread** | | | **~1 to 13/s** | **~455/s** |

Arithmetic, naive: 160 + 280 + 12 + 1.2 + 0.17 + 0.4 + 0.1 + 0.05 = 454/s.
CPU, naive: 455 x 80 us = 36 ms/s = **3.6 % of one core**; at 5x: 18 %. CPU, clean at 13/s: 1 ms/s (0.1 %). The ratio is ~35x to 450x. It is not fatal, but it is the largest single multiplier and costs nothing to avoid (R-home-002).

Out of the home thread (home emits) [I]: each inbound event becomes 0 to 5 home emits. Templates emit only on a change of their own field [V 19 §3 "emits on its own bound fields as they change"], so naive input is absorbed at the template, not passed on. Clean total ~1.5 emits/s, plus countdowns.
To the 3 `api-ws` clients: only subscribed addresses. The script client on `home:*` receives the ~1.5/s plus countdowns; Overview and Console receive none from home [I]. 1.5/s x ~300 B = 0.5 kB/s per client.

**Rules (20).** Triggers per run: idle 40 rules x 2 runs/min = 1.3 runs/s [I]. Cost per run: snapshots are references, never copies [V 20 §4]; ~100 us for 4 devices [I]. Idle load 0.01 % of a core. Ceiling by limit: 40 rules x `{runs: 10, perMs: 1000}` [V 20 §5.4] = 400 runs/s; at 100 us = 4 %; at the 100 ms deadline [V 20 §5.2] it would be 40 core-seconds per second (so the deadline is the only brake; see R-home-008).
Queue: 16 triggers per RuleSet [V 20 §5.1]; one queue per RuleSet, so a RuleSet is one serial lane: 16 x ~250 B = 4 kB max.

**Almanac (22).** Per minute: `suncalc` position + `ghiClear` + phase ~0.3 ms [I]. Per 15 min: parse ~100 KB, Haurwitz per row (about 600 rows x 30 us = 18 ms [I]), summaries, KV `set` ~50 KB, `Weather.days` pulls `series` (~600 rows x 12 fields, ~120 KB clone) [V 21-13 §3.4, 22 §3]. ~40 ms per run x 96 = 3.8 s/day; plus 0.4 s/day for the minute ticks. **~0.005 % of a core.** `chmi-cap` poll every 600 s: XML parse of an unknown feed size [GAP, 22 §9 Open]; 144/day. Wall-clock minute tick has no primitive (b-values V-01); that is a correctness blocker, not a cost.
Staleness (b-home H-002): only a semantic collision; no resource cost either way.

**Heating (26, 21-10).** 12 requests/5 min = 0.04/s; relay timers: 14 relays x 2 phases / 1800 s = 0.016/s; counters every 10 min. PI loop is evaluated when? [GAP: 21-10 gives Xp/Tn but no sample cadence, only the 5-min heartbeat]. Bounded by sensor events (12 x 1/min = 0.2/s) [I]. CPU negligible.
**Rainwater median (27 §6.2).** 3 sensors x 0.5/s, window 30 s = 15 samples; sort 15 values ~1 us. Negligible (R-home-007 covers the unbounded case).

## 2. RAM per instance (heap, [I] from object counts; unmeasured)

| Instance | Parts | Per instance | Reference total |
|---|---|---|---|
| Device (local, 1 source) | `DeviceRecord` copy ~1 KB; bound endpoints 12 fields x ~350 B = 4 KB; `RemoteDevice` handle + field proxies per source ~3 KB; `watchDevice` copy of `DeviceRef` + `KindEntry` per source 3-8 KB [V 09 §6 "keeps only its own tail's DeviceRef and that ref's KindEntry"]; want-list + coalescing slot 0.5 KB; last values 1 KB; closures 1 KB | **12-25 KB** | 120 x 20 KB = 2.4 MB (1.4-3 MB) |
| Source binding | handle + watcher + subscription | 7-12 KB | included above (150 x ~10 KB = 1.5 MB) |
| Template kind (code) | parsed JS | 30-80 KB per kind in use | ~18 kinds = 0.5-1.4 MB |
| Rule | `RuleRecord` ~1 KB, state 0.1-1 KB, queue up to 4 KB, trigger/action index | **2-6 KB** | 40 x 4 KB = 0.16 MB |
| Timer / countdown | 1 `scheduleRepeating` + state | ~0.5 KB | ~3 KB |
| KV mirror (home namespaces) | records 144 KB + rules 52 KB + template state 24 KB + hierarchy 10 KB + almanac `run`/`ring`/rest ~110 KB = ~0.35 MB JSON; mirror holds parsed values [V 10 §8], x~3 | | ~1 MB |
| Almanac thread data | run ~600 rows x 12 fields ~250 KB; ring 864 samples ~70 KB; `date-holidays` dataset [GAP, I: several MB] | | ~0.4 MB + dataset |
| Rainwater median | 15 samples x 16 B x 3 | | <1 KB |
| **Home thread, devices + rules + kinds** | | | **~3.6 MB** (of 1 GB: 0.4 %) |

The per-device cost is small. The home thread's baseline (V8, Node worker, matter.js loaded for 19 §6) is [GAP] and probably dominates; `r-process` owns it.

## 3. Where cost multiplies across layers

| # | Multiplier | Arithmetic | Where it grows |
|---|---|---|---|
| M1 | Scan emits per scan (`readAt`) | 454 events/s vs 1-13/s; x2 per extra subscriber of the same address (one event per subscriber per address, 05 §7.1) | per polled field x scan rate |
| M2 | `watchDevice` per source: own `SUBSCRIBE $introspect` + full `GET` | 150 x one full answer of the source driver; onboard/extension answer ~30 KB [I] -> 150 x 30 KB = 4.5 MB cloned at boot and again at each source reload | per source binding |
| M3 | `almanac:outdoor` read by 5 templates, `almanac:forecast` by 3 [V 21-13 §1] | 1 source event -> 5 home emits | per shared source |
| M4 | Ramps: DALI `instant` writes every 200 ms [V 21-01 §3.4]; AO ticks every 100 ms [V 21-01 §3.5] | 1 fade, 20 gear x 5/s = 100 frames/s; each step = SET + response + gear echo + home `level` emit = 4+ messages | per ramping light x fade time |
| M5 | Persistent timer saves every 5 s while elapsing [V 21-05 §3] | 1 timer elapsing = 0.2 KV writes/s; 5 timers 1/s | per running timer |
| M6 | `ctx.state.save` debounce scope unclear (C-home-041) | all-off scene, 30 lights = 30 KV transactions in <=5 s | per device x change |
| M7 | Remote import without limit | see R-home-003 | per remote, per round |
| M8 | Restart: 120 `assemble()`, each GET + SUBSCRIBE + introspect GET + SUBSCRIBE | 150 x 4 = 600 messages, ~50 ms [I] | per source binding |

## 4. Findings

R-home-001 | major | 05 §4 (`subscribe` = upsert, one handler per address), 09 §3.11 (`RemoteEndpoint.subscribe` is sugar over `ctx.messaging.subscribe`), 09 §6 (`watchDevice` = `followIntrospection` = `watch` + `get()`), 19 §3, §5.2, 21-13 §1 | **Several consumers in one driver instance on the same source address replace each other's handler.** [V] Upsert per address in one `MessagingHandle`. [V] `watchDevice` is called once per bound source: ~150 in the reference, all on a few `<driver>:$introspect` addresses (onboard, extension, dali, onewire). [V] 21-13: `almanac:outdoor` is a role of 5 templates, `almanac:forecast` of 3. [I] Only the last `subscribe` per address survives, so 149 of 150 watchers and 4 of 5 `outdoor` templates stop getting events; or the home driver must multiplex, and the docs do not say it does. Cost side [I]: each watcher also does its own full `GET` of the source's introspection: 150 x ~30 KB = 4.5 MB at boot and again after every source reload. [GAP] who multiplexes. | 05 l.106 "subscribing an address already active replaces its handler"; 09 §6 "calls `watch` before `get()`"; 21-13 §1 table (`outdoor` in wind, rain, weather, temperature, humidity) | Say in 09 §3.11 and §6: "one wire `SUBSCRIBE` per address per instance, handlers are a list; `followIntrospection` of one source driver is shared by all `watchDevice` of that driver". Cost then: 1 full `GET` per source driver (4-6), not 150. | Y

R-home-002 | major | 12 §5, §9 (`polled.readAt`), 14 §8, 15 §8, 19 §3, 21-03 §3 | **Emit-per-scan costs 35x to 450x more events than emit-on-change, and nobody owns the rule.** [V] `polled.readAt` is inside every register-backed reading. [GAP] equality for "changed" (fread-001, F-home-003). Numbers: 24 DI + 48 relays + 6 AI + 12 sensors at `fast`/`medium`/`slow` = 454 events/s into the home thread, 36 ms/s (3.6 %) at 80 us per event, 18 % at 5x [I]; clean = 1 to 13/s. Noisy AI is the exception: without a deadband, a 4-20 mA channel changes on most scans, so "clean" can still be 12/s for 6 AI [I]. Verdict: **risk** until 12 §9 says what is compared. | 12 l.129 `polled` struct with `readAt: Values.timestamp()`; 15 l.77 "a fast bitmap/state block" | Rule in 12 §9: compare `(value fields, stale)` without `readAt`; `readAt` is the time of the scan that saw it. Optional `deadband` per `unipi.ai` field. | Y

R-home-003 | major | 19 §2.1 (`exposed` default true), 19 §7 (import of "every device that is `exposed` there, of any origin"; loops "the admin's to avoid"), 22 §6, 21-13 §3.6, b-home H-008, w1-home C-home-007 | **Two PLCs that import each other grow without bound, and the default makes it the normal setup.** [V] An imported device keeps the remote's `exposed` (true) and `exposed = overrides.exposed ?? remote.exposed`. [I] Round k: E(k) = 120 + E(k-1) exposed devices on each side, +120 devices per round, each round one introspection change and one import. Tail length grows ~30 characters per round (`device.remote.B.home.device.remote.A...`). At one round per second: after 10 min 72 000 devices x ~20 KB = 1.4 GB, over the Patron's 1 GB [I]; introspection payload grows O(k^2) (each tail ~k x 30 B). [GAP] no tail length limit, no import depth limit, no count cap. Same cost with a master almanac whose devices are not set `exposed: false` (H-008). Verdict: **risk**. | 19 l.446 "imports every device that is `exposed` there, of any origin — automatically"; 21-13 §3.6 "created with `exposed` false (22 §6)" | One rule in 19 §7: "import skips devices whose `origin` is `remote`" (one hop). Cap imported devices per remote (e.g. 500). `createBundle` takes `exposed` per member. | Y

R-home-004 | major | 21-01 §3.4 (DALI ramps), §3.5 (AO ramps), 18 §1 (~1200 bps, multi-master), 21 §1.3 | **Per-gear ramps of `instant` writes can ask for more frames than a DALI bus carries.** [V] Any fade other than "default" is a ramp of writes every 200 ms (DALI) or 100 ms ticks (AO). [V] DALI is ~1200 bps. [I] One forward frame is 19 bits = 15.8 ms on the wire, so the ceiling is ~55 frames/s with gaps. A fade of all 20 gear = 20 x 5/s = 100 frames/s = 180 % of the bus; 10 gear = 50/s = 90 %. Plus 4 messages per step in the PLC (SET, response, gear echo, `level` emit) = 400 messages/s for 100 steps/s [I]. AO: 4 AO lights x 10/s = 40 Modbus writes/s on the onboard section (fine); on an RS-485 extension the same would be ~12-15 ms per write [I from 19200 baud] = 40-60 % of the line (`r-bus`). [GAP] what the dali driver does with a queue it cannot drain. Verdict: **risk** for scenes that fade many gear. | 21-01 l.169 "a ramp of `instant` writes every 200 ms"; 21-01 l.189 "Every fade is a ramp, 100 ms ticks" | Use the gear's `fadeTime` (hardware fade) whenever the requested time fits a DALI fade value; ramp only otherwise, step >= 500 ms; a ramp over a group uses the group address. Doc must say the AO ramp is onboard-only or step 200 ms. | Y

R-home-005 | minor | 19 §3 (`save` debounced 5 s), 21-05 §3, 21-01 §3.1, 21-06 §3.5, w1-home C-home-041, w1-dev C-dev-001, 10 §9 | **Write rate of template state: bounded per device, not per system.** [V] 5 s debounce; [GAP] per template, per device or global. Steady state: ~400 changes/day -> ~400 KV `set` (each a synchronous sqlite transaction that blocks the KV thread [V 10 l.105]); fine. Bursts: an all-off scene on 30 lights = 30 transactions in 5 s (~30-300 ms of KV thread [I]). Persistent timer: `remainingMs` changes every second, so the saved state differs at every flush: 1 write per 5 s per elapsing timer = 17 280/day for one timer elapsing all day, 4 800/day for 200 two-minute presses [I]. | 21-05 §3 "saves `{state, remainingMs, seq}` via `ctx.state` at most every 5 s" | One flush tick for the whole driver, all dirty states in one `batch` (one transaction). Save a timer's absolute end once at start/pause, not `remainingMs` every 5 s. | Y

R-home-006 | major | 26 §5.2 R6, §5.4 (counts "every 10 min and on stop"), §7, 24 §5.2, w1-hdrv C-hdrv-004, C-hdrv-036 | **The 40-switch budget does not survive a restart, so a restart loop can use up relay life.** [V] R6 limits a relay to 40 switches per rolling 24 h and stretches at 32. [V] KV saves counts, not timestamps; the monotonic clock means nothing after restart (07 §4.1). [I] After a restart the window is empty. Each restart sets relays found off-baseline and counts them: <= 1 switch per relay per restart. A crash loop at 1 restart per 10 s (systemd storm, research/04 §2.7) = 8 640 per relay per day against a budget of 40 (216x); 100 000 switches in 11.6 days [100 000 / 8 640]. 14 relays; heartbeats from rooms need 5 min to come back, so the zones sit in baseline meanwhile (no extra switching), which limits the worst case to the off-baseline relays at each restart. Verdict: **risk** (low probability, hardware wear). | 26 l.244 "`switchesTotal` (saved in KV every 10 min and on stop)"; 26 §5.2 R6 | Persist the last N switch timestamps (wall clock) per relay, N <= 40 (14 x 40 x 8 B = 4.5 kB); on start, rebuild the window and add a minimum time since the last switch. | Y

R-home-007 | minor | 27 §3 (`smoothingS` = `uint32`, no max), §6.2 | **Median window is unbounded in time and samples.** [V] `smoothingS: S(30,...)` is `uint32`, no limits [V 27 l.102,118]; "median over the last `smoothingS`". Reference: 3 sensors x 0.5/s x 30 s = 15 samples, sort ~1 us. [I] If someone sets 3600 s on a source that emits at 10/s (an AI at `fast` 100 ms): 36 000 samples, a sort per emit ~3-6 ms x 10/s = 3-6 % of a core, 0.6 MB per source. Verdict: ok at defaults, **watch** unbounded. | 27 l.290 "median of the source's values over the last `smoothingS`" | `smoothingS` max 600; keep a bounded ring (<= 120 samples, down-sampled). | N

R-home-008 | minor | 20 §5.2 (100 ms deadline), 07 §6 (deadline = `AbortSignal`), 20 §2 (rule kinds are plugins), 01 §3 | **The rule deadline cannot stop a rule that does not return.** [V] 07 §6: a `Deadline` is a value and a signal; [I] a signal cannot interrupt synchronous code in the same thread. One plugin rule kind with a long synchronous loop stalls all 120 devices and 40 rules (the thread is shared). Limit `{10, 1000 ms}` counts triggers, not CPU. Worst legal use: 10 runs/s x 100 ms = 100 % of the thread per rule. Built-in kinds are trivial. Verdict: **watch**; the same applies to any plugin template. | 20 §5.2 "`run` has 100 ms. ... Past the deadline the run counts as an error" | One sentence: the deadline is checked after `run` returns; the daemon's worker watchdog (r-process) is what protects the thread. Or run plugin kinds in a separate `worker_thread` (cost: +10 MB [I]). | Y

R-home-009 | minor | 19 §8 (`listDevices`, `listRules` answer everything with `settings`), w1-home C-home-023, 33 §3 (api sends are not limited) | **No size limit on list calls and counts.** [V] No caps on devices, rules, labels, name length ("No length limits here", 19 §2.1). Reference: 120 x ~1.2 KB = 150 KB for `listDevices`; 40 x 1 KB = 40 KB for `listRules`; at 500 devices ~600 KB. [I] Each Inspector Home refresh (on `hierarchyRev`) re-reads it: 3 clients x 150 KB per change burst. `configure()` replays all records at start: 120 x (record read + bind + watch) [M8]. Verdict: ok at 120, **watch** without a cap. | 19 §2.1 "No length limits here" (per C-home-023) | Caps: name <= 64, <= 16 labels, <= 500 devices, <= 200 rules; `listDevices({ from, count })`. | Y

R-home-010 | minor | 22 §7 (`run` ~50 KB per run, `ring` ~50 KB hourly), 10 §8-9, w1-hdrv C-hdrv-016 | **Almanac KV writes ~6 MB/day (pointer to `r-storage`).** [V] `run` replaced at each new run (96/day at `everyS` 900): 96 x 50 KB = 4.8 MB; `ring` 24 x 50 KB = 1.2 MB; total 6 MB/day = 2.2 GB/year logical [I arithmetic]. Each write is a whole-value sqlite upsert plus a mirror copy [V 10 §9]; physical write is a multiple of that [I]; eMMC endurance [GAP]. The doc says "20-year size: constant" (size, not wear). Verdict: **watch**; `r-storage` owns the verdict. | 22 §7 table "`run` ~50 KB ... at each new run" | Write `run` only when a replica or a restart needs it (keep in RAM; save every 6 h and on stop); `ring` every 6 h and on stop. | Y

R-home-011 | minor | 21-10 §1.1, §3 (PI on room error), 21-10 l.69 (AC compensation) | **PI cadence is not defined.** [V] Xp 5 K / Tn 150 min; request re-sent every 5 min; AC compensation "at most every `minPeriodMin`". [GAP] When is the integral advanced (per sensor event, or on a timer), and what is `dt`? If per sensor event: a noisy sensor (0.0625 K steps) advances the integral faster than Tn assumes; if per timer: 12 timers, no stated period. Cost either way ~0.2 evaluations/s for 12 rooms [I]; the issue is behaviour, not CPU. Restart loses the integral (not saved) [V 21-10 `state` saves `mode`, `setpoint`, `preset`, `policy`]. | 21-10 l.27 "PI on the room error -> `request`" | One line: "the loop runs on a 60 s timer; `dt` is the real elapsed time". | Y

R-home-012 | minor | 21-13 §3.4, 22 §3 (`series`), §4.7 | **`Weather.days` pulls `series` at every new `issuedAt` and at the first tick of a day.** [V] [I] ~600 rows x 12 fields (~120 KB) cloned between threads each 15 min: 96/day x 120 KB = 11.5 MB/day through messaging, ~0.3 ms each. Trivial in CPU; multiplies by the number of `Weather` devices (one in the reference; each flat on the real site has its own replica). The `series` request per `Weather` creation is not shared. Verdict: ok. | 21-13 §3.4 "computed at each new `issuedAt` and at the first tick of a day" | None needed; note "one `series` call per `issuedAt` per driver, shared". | N

R-home-013 | minor | 20 §5.4, 21-03 §1.1, w1-home C-home-039 | **The trigger limit counts events the rule ignores.** [V] `buttons` slot `fields: ['switch']`: every `switch` change (6 events per double press) counts toward `{10, 1000}`. Two quick double presses = 12 triggers in <= 1 s: events over the limit are dropped, including the `multiPressComplete` the rule needs [I]. Cost view: the limit is the only brake for loops, but the same cap throws away real work. | 20 §5.4 "A trigger over the limit is dropped and logged" | Count only runs that did something, or set the built-in button kinds' `limit` to `{ 30, 1000 }`. | Y

## 5. Verdicts at a glance

| Item | Cost | Grows with | Doc limit | Verdict |
|---|---|---|---|---|
| Home thread events, clean | 1-13/s, 0.1 % core | sensors, AI noise | none | ok |
| Home thread events, naive | 454/s, 3.6-18 % core | polled fields x rate | none | **risk** (R-home-002) |
| Device RAM | 12-25 KB each, 2.4 MB total | devices | none | ok |
| Rule RAM | 2-6 KB each, 0.16 MB | rules | queue 16 | ok |
| Rule CPU | 1.3 runs/s idle, 400 runs/s ceiling | rules, triggers | `{10,1000}`, 100 ms | watch (R-home-008, -013) |
| Almanac CPU | 4 s/day | rows, replicas | `everyS` | ok |
| Almanac KV | 6 MB/day | fetch rate | none | watch (R-home-010) |
| Heating loops | 0.04 req/s, 14 relay timers | zones | 40 sw/day | ok; restart gap **risk** (R-home-006) |
| Rainwater median | ~1 us per sample | `smoothingS` x rate | none | ok; watch (R-home-007) |
| `watchDevice` / subscribe | 150 watchers, 4.5 MB at boot | source bindings | none | **risk** (R-home-001) |
| Remote import | +120 devices per round | rounds | none | **risk** (R-home-003) |
| Ramps | 100 frames/s for 20 DALI | gear x fades | none | **risk** (R-home-004) |
| Template saves | ~400/day, bursts 30 | changes | 5 s debounce | watch (R-home-005) |
| List calls | 150 KB at 120 devices | devices | none | watch (R-home-009) |

## Checked and consistent

- Wear table 26 §5.2: R5 gives <= 48 switches/day at 30-min periods, R6 stretches at 32 (80 % of 40); the "worst 40" row is reachable only in the hold state. 100 000 / 6 000 per season = 16 years, 100 000 / 3 600 = 27 years: arithmetic correct [V].
- Heating request heartbeat 5 min (21-10 §3.3) against `requestTimeoutMin` 15 (26 §3): three missed heartbeats before baseline; consistent.
- Rule queue (16, oldest dropped), 100 ms deadline, `{10, 1000}` default: the same in 20 §5 and w1-home T-20-013/-014/-016.
- Snapshot cost 20 §4: values frozen, references only; no copies per run.
- Rainwater median at the reference rate (15 samples) and 2000 ms slow rate of the DS1603DA [V 12 l.394, 15 l.109].
- Almanac minute tick: rescheduled from the clock, never +60 s [V 22 §4.1]; DST rules in 21-13 §1.2. (The missing wall-clock source is b-values V-01, not a cost.)
- Almanac staleness (b-home H-002): no resource consequence; the fix is semantic.
- 22 §7 sizes (`run` ~50 KB, `ring` ~50 KB): the arithmetic in R-home-010 uses them as stated.
